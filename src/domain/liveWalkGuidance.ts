import Decimal from 'decimal.js';
import {
  distanceToPolylineMetres,
  haversineMetres,
  type CommuterRouteStep,
} from './commuterRouting';
import type { LatLng } from './types';

Decimal.set({ rounding: Decimal.ROUND_HALF_EVEN });

export interface GroundedMapPlaceLink {
  title: string;
  uri: string;
  placeId?: string;
}

export interface GroundedReviewSnippet {
  placeTitle: string;
  snippet: string;
  uri?: string;
}

export interface LiveWalkStepProgress {
  activeStepIndex: number;
  activeStep: CommuterRouteStep | null;
  nextStep: CommuterRouteStep | null;
  distanceToStepEndMetres: string;
  remainingDistanceMetres: string;
  remainingMinutes: number;
  offRouteMetres: string;
  isOffRoute: boolean;
  hasArrived: boolean;
  isProlongedStop: boolean;
  lookAheadLocation: LatLng | null;
  lookAheadHeading: number;
}

/**
 * Validates that a grounding or external URI uses safe HTTP(S) protocols only.
 */
export function isSafeHttpUri(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Computes initial compass bearing in degrees [0, 360) from point A to point B.
 * Used to orient Google Street View panoramas along the pedestrian's walking direction.
 */
export function computeBearingDegrees(from: LatLng, to: LatLng): number {
  if (Math.abs(from.lat - to.lat) < 1e-9 && Math.abs(from.lng - to.lng) < 1e-9) {
    return 0;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const rawDeg = (toDeg(Math.atan2(y, x)) + 360) % 360;
  return new Decimal(rawDeg).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber() % 360;
}

/**
 * Resolves a coordinate for a route step, falling back to proportional interpolation
 * along the route polyline when step start/end locations are absent.
 */
export function resolveStepCoordinate(
  steps: CommuterRouteStep[],
  stepIndex: number,
  geometry: LatLng[],
): LatLng | null {
  const step = steps[stepIndex];
  if (step?.endLocation) return step.endLocation;
  if (step?.startLocation) return step.startLocation;
  if (geometry.length === 0) return null;
  if (geometry.length === 1 || steps.length <= 1) return geometry[geometry.length - 1];
  const ratio = Math.min(1, Math.max(0, (stepIndex + 1) / steps.length));
  const geomIdx = Math.min(geometry.length - 1, Math.round(ratio * (geometry.length - 1)));
  return geometry[geomIdx];
}

/**
 * Evaluates live turn-by-turn walking guidance progress using Decimal.js (ROUND_HALF_EVEN).
 * Advances active step when the pedestrian passes within 32m of the current step's end location.
 */
export function evaluateLiveWalkGuidance(input: {
  currentPos: LatLng;
  steps: CommuterRouteStep[];
  geometry: LatLng[];
  destinationPos: LatLng;
  currentStepIndex: number;
  stationarySeconds: number;
}): LiveWalkStepProgress {
  const { currentPos, steps, geometry, destinationPos, stationarySeconds } = input;
  const clampedStart =
    steps.length === 0
      ? 0
      : Math.max(0, Math.min(input.currentStepIndex, steps.length - 1));

  let activeStepIndex = clampedStart;
  if (steps.length > 0) {
    // Advance forward if pedestrian has already reached the end of the current step (<= 32 m)
    while (activeStepIndex < steps.length - 1) {
      const stepTarget = resolveStepCoordinate(steps, activeStepIndex, geometry);
      if (!stepTarget) break;
      const distToTarget = haversineMetres(currentPos, stepTarget);
      if (distToTarget.lte(new Decimal(32))) {
        activeStepIndex += 1;
      } else {
        break;
      }
    }
  }

  const activeStep = steps[activeStepIndex] ?? null;
  const nextStep = steps[activeStepIndex + 1] ?? null;

  const stepTarget = resolveStepCoordinate(steps, activeStepIndex, geometry) ?? destinationPos;
  const distanceToStepEnd = haversineMetres(currentPos, stepTarget);

  // Sum remaining step distances from active step onward (or direct geodesic to destination)
  let remaining = distanceToStepEnd;
  if (steps.length > 0 && activeStepIndex < steps.length - 1) {
    for (let i = activeStepIndex + 1; i < steps.length; i += 1) {
      const m = new Decimal(steps[i].distanceMetres || '0');
      if (m.isFinite() && m.gt(0)) {
        remaining = remaining.plus(m);
      }
    }
  }
  const directToDest = haversineMetres(currentPos, destinationPos);
  if (remaining.lt(directToDest)) {
    remaining = directToDest;
  }

  const remainingMinutes = Math.max(
    1,
    remaining.div(new Decimal(75)).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber(),
  );

  const offRoute = distanceToPolylineMetres(currentPos, geometry.length > 0 ? geometry : [destinationPos]);

  // Compute Street View look-ahead target & heading along the walking direction
  const lookAheadLocation = stepTarget;
  const headingOrigin = activeStep?.startLocation ?? currentPos;
  const lookAheadHeading = computeBearingDegrees(headingOrigin, lookAheadLocation);

  return {
    activeStepIndex,
    activeStep,
    nextStep,
    distanceToStepEndMetres: distanceToStepEnd.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    remainingDistanceMetres: remaining.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    remainingMinutes,
    offRouteMetres: offRoute.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    isOffRoute: offRoute.gt(new Decimal(120)),
    hasArrived: directToDest.lte(new Decimal(45)),
    isProlongedStop: stationarySeconds >= 240,
    lookAheadLocation,
    lookAheadHeading,
  };
}

export interface RawGroundingChunkLike {
  maps?: {
    uri?: string | null;
    title?: string | null;
    placeId?: string | null;
    placeAnswerSources?: {
      reviewSnippets?: Array<{
        content?: string | null;
        googleMapsUri?: string | null;
        uri?: string | null;
        title?: string | null;
      }> | null;
    } | null;
  } | null;
}

/**
 * Extracts, sanitizes, and deduplicates Google Maps Grounding source links and review snippets
 * from Gemini API `groundingMetadata.groundingChunks`.
 */
export function extractGroundedMapsSources(chunks: RawGroundingChunkLike[] | null | undefined): {
  places: GroundedMapPlaceLink[];
  reviewSnippets: GroundedReviewSnippet[];
} {
  const places: GroundedMapPlaceLink[] = [];
  const reviewSnippets: GroundedReviewSnippet[] = [];
  if (!Array.isArray(chunks)) return { places, reviewSnippets };

  const seenUris = new Set<string>();
  const seenSnippets = new Set<string>();

  for (const chunk of chunks) {
    const maps = chunk?.maps;
    if (!maps) continue;

    const placeTitle = (maps.title ?? '').trim().slice(0, 140) || 'View Place';
    if (isSafeHttpUri(maps.uri)) {
      const normalizedUri = maps.uri.trim();
      if (!seenUris.has(normalizedUri)) {
        seenUris.add(normalizedUri);
        places.push({
          title: placeTitle,
          uri: normalizedUri,
          ...(typeof maps.placeId === 'string' && maps.placeId.trim()
            ? { placeId: maps.placeId.trim().slice(0, 128) }
            : {}),
        });
      }
    }

    const snippets = maps.placeAnswerSources?.reviewSnippets;
    if (Array.isArray(snippets)) {
      for (const rs of snippets) {
        const text = (rs?.content ?? '').trim().slice(0, 260);
        if (!text) continue;
        const snippetKey = `${placeTitle.toLowerCase()}:${text.toLowerCase().slice(0, 60)}`;
        if (seenSnippets.has(snippetKey)) continue;
        seenSnippets.add(snippetKey);
        const candidateUri = rs?.googleMapsUri ?? rs?.uri ?? maps.uri;
        reviewSnippets.push({
          placeTitle: (rs?.title ?? '').trim().slice(0, 120) || placeTitle,
          snippet: text,
          ...(isSafeHttpUri(candidateUri) ? { uri: candidateUri.trim() } : {}),
        });
      }
    }
  }

  return {
    places: places.slice(0, 12),
    reviewSnippets: reviewSnippets.slice(0, 8),
  };
}
