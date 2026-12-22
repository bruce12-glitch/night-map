import Decimal from 'decimal.js';
import {
  distanceToPolylineMetres,
  haversineMetres,
  type CommuterRouteStep,
} from './commuterRouting';
import { formatDigipinHint } from './digipin';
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

export type ManeuverKind =
  | 'left'
  | 'right'
  | 'slight-left'
  | 'slight-right'
  | 'uturn'
  | 'arrive'
  | 'depart'
  | 'straight';

/**
 * Classifies a walking step into a clear directional icon kind for turn-by-turn banners.
 */
export function getManeuverKind(instruction: string, maneuver?: string): ManeuverKind {
  const src = `${maneuver ?? ''} ${instruction}`.toLowerCase();
  if (src.includes('arrive') || src.includes('destination')) return 'arrive';
  if (src.includes('uturn') || src.includes('u-turn') || src.includes('make a u')) return 'uturn';
  if (src.includes('slight left') || src.includes('slight-left') || src.includes('bear left')) return 'slight-left';
  if (src.includes('slight right') || src.includes('slight-right') || src.includes('bear right')) return 'slight-right';
  if (src.includes('left')) return 'left';
  if (src.includes('right')) return 'right';
  if (src.includes('depart') || src.includes('start walking')) return 'depart';
  return 'straight';
}

function isRealTurn(step: CommuterRouteStep): boolean {
  const kind = getManeuverKind(step.instruction, step.maneuver);
  if (kind === 'depart' || kind === 'arrive' || kind === 'uturn' || kind === 'left' || kind === 'right') {
    return true;
  }
  return /roundabout|fork|end of road|stair|footbridge|subway/i.test(step.instruction);
}

/**
 * Coalesces noisy consecutive OSRM/OSM micro-segments (e.g. 151 fragments on one road)
 * into clean, readable pedestrian turn-by-turn directions without dropping turns or stair warnings.
 */
export function coalesceRouteSteps(rawSteps: CommuterRouteStep[]): CommuterRouteStep[] {
  if (rawSteps.length <= 1) return rawSteps;
  const out: CommuterRouteStep[] = [];

  for (const step of rawSteps) {
    const prev = out[out.length - 1];
    const distM = Number(step.distanceMetres) || 0;
    const sameRoad =
      prev &&
      prev.roadName.trim().toLowerCase() === step.roadName.trim().toLowerCase();
    const isUnnamedMicro =
      step.roadName.trim().toLowerCase() === 'mapped footpath / street' && distM < 40;
    const canMerge =
      prev &&
      !isRealTurn(step) &&
      !step.barrierWarning &&
      !prev.barrierWarning &&
      getManeuverKind(prev.instruction, prev.maneuver) !== 'arrive' &&
      (sameRoad || isUnnamedMicro || (distM < 18 && !isRealTurn(prev)));

    if (canMerge && prev) {
      const mergedDist = (Number(prev.distanceMetres) || 0) + distM;
      prev.distanceMetres = String(Math.round(mergedDist));
      prev.durationMinutes = Math.max(1, prev.durationMinutes + step.durationMinutes);
      if (step.endLocation) prev.endLocation = step.endLocation;
      if (prev.litStatus === 'unknown' && step.litStatus !== 'unknown') {
        prev.litStatus = step.litStatus;
      }
      continue;
    }

    out.push({ ...step });
  }

  return out;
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
    isOffRoute: offRoute.gt(new Decimal(90)),
    hasArrived: directToDest.lte(new Decimal(45)),
    isProlongedStop: stationarySeconds >= 240,
    lookAheadLocation,
    lookAheadHeading,
  };
}

/**
 * Determines whether Live Walk HUD should automatically trigger a fresh walking route
 * recalculation when GPS drifts > 90 m off-route, enforcing a deterministic cooldown.
 */
export function shouldAutoReroute(input: {
  isOffRoute: boolean;
  hasArrived: boolean;
  gpsTrackingActive: boolean;
  lastRerouteAtMs: number;
  nowMs: number;
  cooldownMs?: number;
}): boolean {
  if (!input.gpsTrackingActive || !input.isOffRoute || input.hasArrived) {
    return false;
  }
  const cooldown = input.cooldownMs ?? 30_000;
  return input.nowMs - input.lastRerouteAtMs >= cooldown;
}

/**
 * Formats a concise, natural spoken turn instruction for Web Speech Synthesis (English / Tamil).
 */
export function formatVoiceTurnInstruction(input: {
  instruction: string;
  distanceMetres: string;
  hasArrived: boolean;
  destinationLabel: string;
  lang: 'en' | 'ta';
}): string {
  const distNum = Math.max(0, Math.round(Number(input.distanceMetres) || 0));
  if (input.hasArrived) {
    return input.lang === 'ta'
      ? `${input.destinationLabel} அருகே வந்துவிட்டீர்கள். பாதுகாப்பாக உள்ளீர்கள்.`
      : `You have arrived near ${input.destinationLabel}. Stay safe.`;
  }
  const distText =
    distNum >= 1000
      ? `${new Decimal(distNum).div(1000).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1)} kilometres`
      : `${distNum} metres`;
  if (input.lang === 'ta') {
    return `அடுத்த ${distNum} மீட்டரில்: ${input.instruction}`;
  }
  return `In ${distText}, ${input.instruction}`;
}

/**
 * Parses and validates `?track=<token>` from a URL search string.
 */
export function parseGuardianTrackParam(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('track')?.trim() ?? '';
    if (!/^[a-zA-Z0-9_-]{24,64}$/.test(raw)) return null;
    return raw;
  } catch {
    return null;
  }
}

/**
 * Builds a real shareable guardian tracking link for any origin (`https://domain/?track=<token>`).
 */
export function buildGuardianTrackingUrl(baseOriginAndPath: string, token: string): string {
  const cleanBase = baseOriginAndPath.split('?')[0].split('#')[0];
  return `${cleanBase}?track=${encodeURIComponent(token)}`;
}

/**
 * Sanitizes an emergency phone number for WhatsApp (`wa.me`) links.
 * Defaults 10-digit Indian mobile numbers to +91 country code.
 */
export function sanitizePhoneForWhatsApp(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `91${digits}`;
  }
  if (digits.startsWith('0') && digits.length === 11 && /^0[6-9]/.test(digits)) {
    return `91${digits.slice(1)}`;
  }
  return digits.slice(0, 15);
}

/**
 * Builds a standardized, PII-minimal emergency check-in message with live coordinates
 * and real-time guardian tracking link.
 */
export function buildEmergencyAlertMessage(input: {
  walkerLabel: string;
  originLabel: string;
  destinationLabel: string;
  coordinates: LatLng;
  guardianTrackingUrl?: string | null;
  reason: 'prolonged_stop' | 'voice_sos' | 'manual_checkin';
}): string {
  const reasonLabel =
    input.reason === 'voice_sos'
      ? 'Voice SOS triggered'
      : input.reason === 'prolonged_stop'
        ? 'Unanswered 4-minute stop check-in'
        : 'Safety check-in alert';
  const coords = `${input.coordinates.lat.toFixed(5)}, ${input.coordinates.lng.toFixed(5)}`;
  const digipinHint = formatDigipinHint(input.coordinates);
  const digipinPart = digipinHint ? ` (${digipinHint})` : '';
  const mapPin = `https://www.openstreetmap.org/?mlat=${input.coordinates.lat.toFixed(6)}&mlon=${input.coordinates.lng.toFixed(6)}#map=17/${input.coordinates.lat.toFixed(6)}/${input.coordinates.lng.toFixed(6)}`;
  const liveLinkLine = input.guardianTrackingUrl
    ? `Live tracker: ${input.guardianTrackingUrl}`
    : `Location pin: ${mapPin}`;
  return `NIGHTMAPS SOS (${reasonLabel}) — ${input.walkerLabel || 'Commuter'} walking from ${input.originLabel} to ${input.destinationLabel}. Live GPS: ${coords}${digipinPart}. ${liveLinkLine}`;
}

/**
 * Builds a safe one-tap WhatsApp prefilled emergency message link (`https://wa.me/...`).
 */
export function buildWhatsAppAlertUrl(phone: string, message: string): string {
  const cleanDigits = sanitizePhoneForWhatsApp(phone);
  const encoded = encodeURIComponent(message);
  return cleanDigits
    ? `https://wa.me/${cleanDigits}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}

/**
 * Builds a safe one-tap SMS prefilled emergency message link (`sms:...`).
 */
export function buildSmsAlertUrl(phone: string, message: string): string {
  const clean = phone.replace(/[^+\d]/g, '').slice(0, 16);
  return `sms:${clean}?body=${encodeURIComponent(message)}`;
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
 * Extracts, sanitizes, and deduplicates Maps Grounding source links and review snippets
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
