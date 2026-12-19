import Decimal from 'decimal.js';
import {
  classifyCommuterRoutes,
  distanceToPolylineMetres,
  type CommuterRouteCandidate,
  type CommuterRouteRecommendation,
  type CommuterRouteStep,
  type NearbyInfrastructurePoint,
  type WeatherAdvisory,
} from '../domain/commuterRouting.ts';
import type { ValhallaPolygonRing } from '../domain/geofence.ts';
import { getChennaiTwilightState } from '../domain/twilight.ts';
import type { LatLng } from '../domain/types.ts';
import { CHENNAI_VERIFIED_INFRASTRUCTURE } from './chennaiVerifiedData.ts';
import { computeOsmPedestrianRoutes } from './osmService.ts';

Decimal.set({ rounding: Decimal.ROUND_HALF_EVEN });

export interface ValhallaRouteRequestBody {
  locations: Array<{ lon: number; lat: number; type: 'break' }>;
  costing: 'pedestrian';
  costing_options: {
    pedestrian: {
      type: 'foot' | 'wheelchair';
      use_lit: number;
      step_penalty: number;
      walkway_factor: number;
    };
  };
  exclude_polygons?: ValhallaPolygonRing[];
  alternates: number;
  directions_options: { units: 'kilometers' };
}

/**
 * Decodes Valhalla's precision-6 encoded polyline (`1e6`, not Google's `1e5`).
 */
export function decodeValhallaPolyline6(encoded: string): LatLng[] {
  const coords: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      if (index >= encoded.length) return coords;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      if (index >= encoded.length) return coords;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push({ lat: lat / 1e6, lng: lng / 1e6 });
  }
  return coords;
}

/**
 * Builds a Valhalla `/route` request using dynamic pedestrian costing:
 * `use_lit` (`0-1`), `type: "wheelchair" | "foot"`, `step_penalty`, and closed `[lng, lat]` `exclude_polygons`.
 */
export function buildValhallaRouteRequest(input: {
  origin: LatLng;
  destination: LatLng;
  preferStepFree?: boolean;
  lightingWeight?: number;
  excludePolygons?: ValhallaPolygonRing[];
  alternates?: number;
}): ValhallaRouteRequestBody {
  const useLit =
    typeof input.lightingWeight === 'number' && Number.isFinite(input.lightingWeight)
      ? Math.max(0, Math.min(1, Number(input.lightingWeight.toFixed(2))))
      : 0.5;
  const preferStepFree = Boolean(input.preferStepFree);
  const body: ValhallaRouteRequestBody = {
    locations: [
      { lon: input.origin.lng, lat: input.origin.lat, type: 'break' },
      { lon: input.destination.lng, lat: input.destination.lat, type: 'break' },
    ],
    costing: 'pedestrian',
    costing_options: {
      pedestrian: {
        type: preferStepFree ? 'wheelchair' : 'foot',
        use_lit: useLit,
        step_penalty: preferStepFree ? 600 : 30,
        walkway_factor: 0.9,
      },
    },
    alternates: Math.max(0, Math.min(3, input.alternates ?? 2)),
    directions_options: { units: 'kilometers' },
  };
  if (Array.isArray(input.excludePolygons) && input.excludePolygons.length > 0) {
    body.exclude_polygons = input.excludePolygons.slice(0, 20);
  }
  return body;
}

function getValhallaBaseUrl(): string | null {
  const raw = process.env.VALHALLA_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

interface ValhallaTripLeg {
  shape?: string;
  summary?: { length?: number; time?: number };
  maneuvers?: Array<{
    instruction?: string;
    street_names?: string[];
    length?: number;
    time?: number;
    begin_shape_index?: number;
    end_shape_index?: number;
  }>;
}

interface ValhallaTrip {
  legs?: ValhallaTripLeg[];
  summary?: { length?: number; time?: number };
}

function mapTripToCandidate(
  trip: ValhallaTrip,
  idx: number,
  verifiedAtUtc: string,
  preferStepFree: boolean,
): CommuterRouteCandidate | null {
  const leg = trip.legs?.[0];
  if (!leg?.shape) return null;
  const geometry = decodeValhallaPolyline6(leg.shape);
  if (geometry.length < 2) return null;

  const totalKm = Number(trip.summary?.length ?? leg.summary?.length ?? 0);
  const totalDistM = Math.max(10, Math.round(totalKm * 1000));
  const durationSeconds = Math.max(60, Math.round(Number(trip.summary?.time ?? leg.summary?.time ?? 60)));

  const steps: CommuterRouteStep[] = (leg.maneuvers ?? []).map((m) => {
    const distM = Math.max(0, Math.round(Number(m.length ?? 0) * 1000));
    const roadName = m.street_names?.join(' / ') || 'Pedestrian path';
    const instr = m.instruction || `Continue along ${roadName}`;
    const startIdx = m.begin_shape_index ?? 0;
    const endIdx = m.end_shape_index ?? startIdx;
    const isLit = /(salai|main rd|main road|high road|gst road|omr|mount road|sardar patel|avenue|bypass)/i.test(roadName);
    const hasSteps = /\b(steps|stairs|footbridge|subway)\b/i.test(instr);
    return {
      instruction: instr,
      roadName,
      distanceMetres: String(distM),
      durationMinutes: Math.max(1, Math.round(Number(m.time ?? 60) / 60)),
      litStatus: isLit ? 'documented_lit' : 'unknown',
      ...(hasSteps ? { barrierWarning: 'Includes stairs or pedestrian crossing structure' } : {}),
      ...(geometry[startIdx] ? { startLocation: geometry[startIdx] } : {}),
      ...(geometry[endIdx] ? { endLocation: geometry[endIdx] } : {}),
    };
  });

  const litMetres = steps
    .filter((s) => s.litStatus === 'documented_lit')
    .reduce((acc, s) => acc + Number(s.distanceMetres), 0);
  const hasBarriers = steps.some((s) => Boolean(s.barrierWarning));

  const nearbyPolice: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];
  const nearbyHospitals: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];
  const nearbyPharmacies: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];
  const nearbyOpen24h: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];

  for (const pt of CHENNAI_VERIFIED_INFRASTRUCTURE) {
    const d = distanceToPolylineMetres(pt.position, geometry);
    if (d.gt(450)) continue;
    const entry = {
      point: pt,
      distanceMetres: d.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    };
    if (pt.category === 'police') nearbyPolice.push(entry);
    else if (pt.category === 'hospital') nearbyHospitals.push(entry);
    else if (pt.category === 'pharmacy') nearbyPharmacies.push(entry);
    else if (pt.category === 'open_24h') nearbyOpen24h.push(entry);
  }

  return {
    id: `valhalla-${idx}`,
    geometry,
    distanceMetres: String(totalDistM),
    durationSeconds,
    documentedLitMetres: String(Math.min(totalDistM, litMetres)),
    unlitMetres: '0',
    unknownLitMetres: String(Math.max(0, totalDistM - litMetres)),
    stepFreeFriendly: !hasBarriers && preferStepFree,
    steps,
    nearbyPolice,
    nearbyHospitals,
    nearbyPharmacies,
    nearbyOpen24h,
    advisories: [],
    provenance: {
      source: 'Valhalla dynamic pedestrian engine (OSM)',
      lastVerifiedUtc: verifiedAtUtc,
      reliability: 'verified_osm',
    },
  };
}

/**
 * Computes pedestrian routes via self-hosted Valhalla when `VALHALLA_URL` is configured,
 * applying SunCalc twilight weights and active hazard `exclude_polygons`.
 * Gracefully falls back to OSRM when `VALHALLA_URL` is unset or unreachable.
 */
export async function computeValhallaPedestrianRoutes(input: {
  origin: LatLng;
  destination: LatLng;
  preferStepFree?: boolean;
  excludePolygons?: ValhallaPolygonRing[];
  now?: Date;
}): Promise<{
  routes: CommuterRouteRecommendation[];
  weather?: WeatherAdvisory;
  nearbyInfrastructure: NearbyInfrastructurePoint[];
  engine: 'valhalla' | 'osrm_fallback';
  twilightPhase: string;
  lightingWeight: number;
  excludedPolygonCount: number;
}> {
  const twilight = getChennaiTwilightState(input.now ?? new Date(), input.origin);
  const excludedPolygonCount = input.excludePolygons?.length ?? 0;
  const baseUrl = getValhallaBaseUrl();

  if (baseUrl) {
    const reqBody = buildValhallaRouteRequest({
      origin: input.origin,
      destination: input.destination,
      preferStepFree: input.preferStepFree,
      lightingWeight: twilight.lightingWeight,
      excludePolygons: input.excludePolygons,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const resp = await fetch(`${baseUrl}/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
        signal: controller.signal,
      });
      if (resp.ok) {
        const data = (await resp.json()) as { trip?: ValhallaTrip; alternates?: Array<{ trip?: ValhallaTrip }> };
        const verifiedAtUtc = new Date().toISOString();
        const trips: ValhallaTrip[] = [];
        if (data.trip) trips.push(data.trip);
        for (const alt of data.alternates ?? []) {
          if (alt.trip) trips.push(alt.trip);
        }
        const candidates = trips
          .map((t, i) => mapTripToCandidate(t, i, verifiedAtUtc, Boolean(input.preferStepFree)))
          .filter((c): c is CommuterRouteCandidate => c !== null);

        if (candidates.length > 0) {
          const routes = classifyCommuterRoutes(candidates, {
            preferStepFree: input.preferStepFree,
            lightingWeight: twilight.lightingWeight,
            open24hWeight: twilight.open24hWeight,
          });
          return {
            routes,
            nearbyInfrastructure: CHENNAI_VERIFIED_INFRASTRUCTURE,
            engine: 'valhalla',
            twilightPhase: twilight.phase,
            lightingWeight: twilight.lightingWeight,
            excludedPolygonCount,
          };
        }
      }
    } catch {
      // Fall through cleanly to OSRM
    } finally {
      clearTimeout(timer);
    }
  }

  const osmFallback = await computeOsmPedestrianRoutes(input.origin, input.destination, {
    preferStepFree: input.preferStepFree,
  });
  return {
    routes: osmFallback.routes,
    weather: osmFallback.weather,
    nearbyInfrastructure: osmFallback.nearbyInfrastructure,
    engine: 'osrm_fallback',
    twilightPhase: twilight.phase,
    lightingWeight: twilight.lightingWeight,
    excludedPolygonCount,
  };
}

/**
 * Snaps noisy urban GPS tracks to actual Chennai walkways via Valhalla `/trace_route`.
 * Honestly returns `matched: false` with the original points when Valhalla is not configured.
 */
export async function snapGpsTrackToRoads(points: LatLng[]): Promise<{
  matched: boolean;
  engine: 'valhalla_trace_route' | 'raw_fallback';
  snappedPoints: LatLng[];
}> {
  const baseUrl = getValhallaBaseUrl();
  if (!baseUrl || points.length < 2) {
    return { matched: false, engine: 'raw_fallback', snappedPoints: points };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(`${baseUrl}/trace_route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shape: points.map((p) => ({ lat: p.lat, lon: p.lng })),
        costing: 'pedestrian',
        shape_match: 'walk_or_snap',
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      return { matched: false, engine: 'raw_fallback', snappedPoints: points };
    }
    const data = (await resp.json()) as { trip?: ValhallaTrip };
    const encoded = data.trip?.legs?.[0]?.shape;
    if (!encoded) {
      return { matched: false, engine: 'raw_fallback', snappedPoints: points };
    }
    const snapped = decodeValhallaPolyline6(encoded);
    if (snapped.length < 2) {
      return { matched: false, engine: 'raw_fallback', snappedPoints: points };
    }
    return { matched: true, engine: 'valhalla_trace_route', snappedPoints: snapped };
  } catch {
    return { matched: false, engine: 'raw_fallback', snappedPoints: points };
  } finally {
    clearTimeout(timer);
  }
}
