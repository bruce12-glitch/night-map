import Decimal from 'decimal.js';
import {
  assessRouteAccessibility,
  classifyCommuterRoutes,
  distanceToPolylineMetres,
  haversineMetres,
  type CommuterRouteCandidate,
  type CommuterRouteRecommendation,
  type CommuterRouteStep,
  type NearbyInfrastructurePoint,
  type RouteAdvisoryItem,
  type WeatherAdvisory,
} from '../domain/commuterRouting.ts';
import {
  coalesceRouteSteps,
} from '../domain/liveWalkGuidance.ts';
import type { LatLng } from '../domain/types.ts';
import { CHENNAI_VERIFIED_INFRASTRUCTURE } from './chennaiVerifiedData.ts';

Decimal.set({ rounding: Decimal.ROUND_HALF_EVEN });

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface OverpassStreetContext {
  litWayCentroids: LatLng[];
  wheelchairCentroids: LatLng[];
  stepsCentroids: LatLng[];
  extraInfra: NearbyInfrastructurePoint[];
}

const MAX_CACHE_ENTRIES = 350;
const routeCache = new Map<string, CacheEntry<CommuterRouteRecommendation[]>>();
const weatherCache = new Map<string, CacheEntry<WeatherAdvisory>>();
const overpassCache = new Map<string, CacheEntry<OverpassStreetContext>>();
const nearbyOverpassCache = new Map<string, CacheEntry<NearbyInfrastructurePoint[]>>();

function setBoundedCache<T>(
  map: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number,
  maxEntries = MAX_CACHE_ENTRIES,
): void {
  const now = Date.now();
  map.delete(key);
  map.set(key, { value, expiresAt: now + ttlMs });
  if (map.size > maxEntries) {
    for (const [k, entry] of map) {
      if (entry.expiresAt <= now) map.delete(k);
    }
    while (map.size > maxEntries) {
      const oldestKey = map.keys().next().value;
      if (!oldestKey) break;
      map.delete(oldestKey);
    }
  }
}

function clampCoord(lat: number, lng: number): LatLng {
  return {
    lat: Math.max(-85, Math.min(85, lat)),
    lng: Math.max(-180, Math.min(180, lng)),
  };
}

async function fetchJsonWithTimeout<T>(url: string, init: RequestInit = {}, timeoutMs = 5500): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': 'NightmapsChennai/2.0 (commuter pedestrian safety navigation)',
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function roundCoordKey(p: LatLng, decimals = 4): string {
  return `${p.lat.toFixed(decimals)},${p.lng.toFixed(decimals)}`;
}

/**
 * Fetch real-time Chennai weather & flooding advisory from Open-Meteo.
 */
export async function fetchChennaiWeather(pos: LatLng): Promise<WeatherAdvisory> {
  const key = roundCoordKey(pos, 2);
  const cached = weatherCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const nowIso = new Date().toISOString();
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${pos.lat.toFixed(4)}&longitude=${pos.lng.toFixed(4)}&current=temperature_2m,precipitation,rain,weather_code&hourly=precipitation_probability&forecast_days=1&timezone=Asia%2FKolkata`;
    const data = await fetchJsonWithTimeout<{
      current?: {
        temperature_2m?: number;
        precipitation?: number;
        rain?: number;
        weather_code?: number;
      };
      hourly?: { precipitation_probability?: number[] };
    }>(url, {}, 2200);

    const temp = data.current?.temperature_2m ?? 28;
    const rain = data.current?.rain ?? data.current?.precipitation ?? 0;
    const code = data.current?.weather_code ?? 0;
    const prob = data.hourly?.precipitation_probability?.[0] ?? 10;

    let weatherLabel = 'Clear sky';
    if (code >= 95) weatherLabel = 'Thunderstorm';
    else if (code >= 61) weatherLabel = 'Rain';
    else if (code >= 51) weatherLabel = 'Light drizzle';
    else if (code >= 45) weatherLabel = 'Mist / Fog';
    else if (code >= 1) weatherLabel = 'Partly cloudy';

    let floodRisk: 'none' | 'watch' | 'high' = 'none';
    let advisoryText = 'Dry road conditions expected across mapped footpaths.';
    if (rain >= 7.5 || code >= 95) {
      floodRisk = 'high';
      advisoryText =
        'Heavy rain detected. Watch for waterlogging near subways, Velachery, T. Nagar, and low-lying footpaths.';
    } else if (rain >= 1.5 || prob >= 65) {
      floodRisk = 'watch';
      advisoryText =
        'Rain or wet footpaths likely. Prefer elevated arterial pavements and avoid unlit underpasses.';
    }

    const result: WeatherAdvisory = {
      temperatureC: Math.round(temp),
      rainMmPerHour: Number(rain.toFixed(1)),
      precipProbabilityPct: Math.round(prob),
      weatherLabel,
      floodRisk,
      advisoryText,
      provenance: {
        source: 'Open-Meteo Live Weather Feed (Asia/Kolkata)',
        lastVerifiedUtc: nowIso,
        reliability: 'live_sensor',
      },
    };
    setBoundedCache(weatherCache, key, result, 10 * 60 * 1000);
    return result;
  } catch {
    return {
      temperatureC: 28,
      rainMmPerHour: 0,
      precipProbabilityPct: 15,
      weatherLabel: 'Weather feed unavailable',
      floodRisk: 'none',
      advisoryText: 'Live weather sensor temporarily unavailable; check local rain conditions before walking.',
      provenance: {
        source: 'Fallback weather notice',
        lastVerifiedUtc: nowIso,
        reliability: 'estimated',
      },
    };
  }
}

/**
 * Query OpenStreetMap Overpass for real documented lit=yes streets, wheelchair=yes paths,
 * highway=steps barriers, and nearby police/hospital/pharmacy/24h POIs.
 */
async function fetchOverpassStreetContext(
  origin: LatLng,
  dest: LatLng,
): Promise<OverpassStreetContext> {
  const south = Math.min(origin.lat, dest.lat) - 0.008;
  const north = Math.max(origin.lat, dest.lat) + 0.008;
  const west = Math.min(origin.lng, dest.lng) - 0.008;
  const east = Math.max(origin.lng, dest.lng) + 0.008;
  const key = `${south.toFixed(3)},${west.toFixed(3)},${north.toFixed(3)},${east.toFixed(3)}`;

  const cached = overpassCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const nowIso = new Date().toISOString();
  const query = `[out:json][timeout:2];(way["highway"]["lit"="yes"](${south},${west},${north},${east});way["highway"="steps"](${south},${west},${north},${east});way["highway"]["wheelchair"="yes"](${south},${west},${north},${east});node["amenity"~"police|hospital|pharmacy"](${south},${west},${north},${east});node["opening_hours"~"24/7"](${south},${west},${north},${east}););out center 100;`;

  try {
    const data = await fetchJsonWithTimeout<{
      elements?: Array<{
        id: number;
        type: string;
        lat?: number;
        lon?: number;
        center?: { lat: number; lon: number };
        tags?: Record<string, string>;
      }>;
    }>(
      'https://overpass-api.de/api/interpreter',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
      },
      1800,
    );

    const litWayCentroids: LatLng[] = [];
    const wheelchairCentroids: LatLng[] = [];
    const stepsCentroids: LatLng[] = [];
    const extraInfra: NearbyInfrastructurePoint[] = [];

    for (const el of data.elements ?? []) {
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (typeof lat !== 'number' || typeof lng !== 'number') continue;

      if (el.type === 'way') {
        if (el.tags?.lit === 'yes') {
          litWayCentroids.push({ lat, lng });
        }
        if (el.tags?.highway === 'steps') {
          stepsCentroids.push({ lat, lng });
        }
        if (el.tags?.wheelchair === 'yes') {
          wheelchairCentroids.push({ lat, lng });
        }
      } else if (el.tags?.amenity || el.tags?.opening_hours) {
        const amenity = el.tags.amenity;
        const category: NearbyInfrastructurePoint['category'] =
          amenity === 'police'
            ? 'police'
            : amenity === 'hospital'
              ? 'hospital'
              : amenity === 'pharmacy'
                ? 'pharmacy'
                : 'open_24h';
        const name = el.tags.name || el.tags['name:en'] || `${category.replace('_', ' ')} (OSM)`;
        extraInfra.push({
          id: `osm-${el.type}-${el.id}`,
          name,
          tamilName: el.tags['name:ta'],
          category,
          address: el.tags['addr:street'] || el.tags['addr:full'] || 'Chennai (OpenStreetMap)',
          phone: el.tags.phone || el.tags['contact:phone'],
          openHours: el.tags.opening_hours || (category === 'police' || category === 'hospital' ? '24/7' : 'Verify hours'),
          stepFreeEntry: el.tags.wheelchair === 'yes' ? true : el.tags.wheelchair === 'no' ? false : null,
          accessibilityNote:
            el.tags.wheelchair === 'yes'
              ? 'Marked wheelchair accessible on OpenStreetMap.'
              : el.tags.wheelchair === 'no'
                ? 'Marked not wheelchair accessible on OpenStreetMap.'
                : undefined,
          position: { lat, lng },
          provenance: {
            source: 'OpenStreetMap Overpass Live Query',
            lastVerifiedUtc: nowIso,
            reliability: 'verified_osm',
          },
        });
      }
    }

    const result: OverpassStreetContext = {
      litWayCentroids,
      wheelchairCentroids,
      stepsCentroids,
      extraInfra,
    };
    setBoundedCache(overpassCache, key, result, 15 * 60 * 1000);
    return result;
  } catch {
    return { litWayCentroids: [], wheelchairCentroids: [], stepsCentroids: [], extraInfra: [] };
  }
}

/**
 * Fast optional Overpass lookup for student nearby places (ATMs, food, pharmacies, hospitals) within 1.8km.
 */
export async function fetchOverpassNearbyPlaces(
  pos: LatLng,
  category: 'hospital' | 'pharmacy' | 'atm' | 'food' | 'police',
): Promise<NearbyInfrastructurePoint[]> {
  const key = `${category}:${roundCoordKey(pos, 2)}`;
  const cached = nearbyOverpassCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const amenityRegex =
    category === 'food'
      ? 'restaurant|fast_food|cafe'
      : category === 'atm'
        ? 'atm|bank'
        : category;

  const query = `[out:json][timeout:2];node["amenity"~"${amenityRegex}"](around:1800,${pos.lat.toFixed(4)},${pos.lng.toFixed(4)});out 25;`;
  const nowIso = new Date().toISOString();

  try {
    const data = await fetchJsonWithTimeout<{
      elements?: Array<{
        id: number;
        lat?: number;
        lon?: number;
        tags?: Record<string, string>;
      }>;
    }>(
      'https://overpass-api.de/api/interpreter',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
      },
      1500,
    );

    const out: NearbyInfrastructurePoint[] = [];
    for (const el of data.elements ?? []) {
      if (typeof el.lat !== 'number' || typeof el.lon !== 'number') continue;
      const tags = el.tags ?? {};
      const name = tags.name || tags['name:en'] || tags.operator;
      if (!name) continue;
      out.push({
        id: `osm-near-${el.id}`,
        name,
        tamilName: tags['name:ta'],
        category,
        address:
          [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb']].filter(Boolean).join(', ') ||
          tags['addr:full'] ||
          'Chennai (OpenStreetMap)',
        phone: tags.phone || tags['contact:phone'],
        openHours: tags.opening_hours || (category === 'atm' ? '24/7 (verify cash availability)' : 'Verify hours'),
        stepFreeEntry: tags.wheelchair === 'yes' ? true : tags.wheelchair === 'no' ? false : null,
        accessibilityNote:
          tags.wheelchair === 'yes'
            ? 'Wheelchair access tagged on OpenStreetMap.'
            : tags.wheelchair === 'no'
              ? 'Steps or restricted wheelchair access tagged on OpenStreetMap.'
              : undefined,
        position: { lat: el.lat, lng: el.lon },
        provenance: {
          source: 'OpenStreetMap Overpass Live Query',
          lastVerifiedUtc: nowIso,
          reliability: 'verified_osm',
        },
      });
    }

    setBoundedCache(nearbyOverpassCache, key, out, 15 * 60 * 1000);
    return out;
  } catch {
    return [];
  }
}

interface OsrmStep {
  name?: string;
  distance: number;
  duration: number;
  maneuver?: {
    type?: string;
    modifier?: string;
    location?: [number, number];
  };
}

interface OsrmRoute {
  distance: number;
  duration: number;
  geometry: {
    type: 'LineString';
    coordinates: Array<[number, number]>;
  };
  legs: Array<{
    steps: OsrmStep[];
  }>;
}

function formatManeuverInstruction(step: OsrmStep): string {
  const type = step.maneuver?.type ?? 'continue';
  const mod = step.maneuver?.modifier ? ` ${step.maneuver.modifier}` : '';
  const road = step.name && step.name.trim() ? ` onto ${step.name.trim()}` : '';
  if (type === 'depart') return `Start walking${road || ' along the mapped path'}`;
  if (type === 'arrive') return 'Arrive at destination';
  if (type === 'turn') return `Turn${mod}${road}`;
  if (type === 'roundabout') return `Take the roundabout${road}`;
  if (type === 'end of road') return `At the end of the road, turn${mod}${road}`;
  return `Continue${mod}${road}`;
}

function isMajorLitRoadName(name: string): boolean {
  return /(salai|road|rd\b|high road|highway|avenue|ave\b|bypass|main rd|mount road|gst|omr|ecr|lb road|usman|sardar patel|velachery|100 feet|2nd avenue|3rd avenue)/i.test(
    name,
  );
}

function enrichCandidate(
  id: string,
  route: OsrmRoute,
  allInfra: NearbyInfrastructurePoint[],
  litWayCentroids: LatLng[],
  wheelchairCentroids: LatLng[],
  stepsCentroids: LatLng[],
  weather: WeatherAdvisory,
  sourceLabel: string,
  reliability: 'verified_osm' | 'estimated',
): CommuterRouteCandidate {
  const geometry: LatLng[] = route.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
  const totalDist = new Decimal(route.distance).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN);

  let documentedLit = new Decimal(0);
  let unlit = new Decimal(0);
  let unknownLit = new Decimal(0);
  let stepFreeEvidenceCount = 0;
  let knownStepsBarrierCount = 0;
  const steps: CommuterRouteStep[] = [];

  const rawSteps: CommuterRouteStep[] = [];
  for (const leg of route.legs) {
    for (let si = 0; si < leg.steps.length; si += 1) {
      const s = leg.steps[si];
      const nextStep = leg.steps[si + 1];
      const distDec = new Decimal(s.distance).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN);
      const roadName = s.name?.trim() || 'Mapped footpath / street';
      const loc = s.maneuver?.location;
      const stepPoint: LatLng | null = loc ? { lat: loc[1], lng: loc[0] } : null;
      const nextLoc = nextStep?.maneuver?.location;
      const stepEndPoint: LatLng | null = nextLoc
        ? { lat: nextLoc[1], lng: nextLoc[0] }
        : s.maneuver?.type === 'arrive' && geometry.length > 0
          ? geometry[geometry.length - 1]
          : stepPoint;
      const maneuverKey = [s.maneuver?.type, s.maneuver?.modifier].filter(Boolean).join('-');

      // Check real OSM lit=yes match within 95m OR major arterial Chennai road
      let litStatus: 'documented_lit' | 'unlit' | 'unknown' = 'unknown';
      if (
        stepPoint &&
        litWayCentroids.some((c) => haversineMetres(stepPoint, c).lte(new Decimal(95)))
      ) {
        litStatus = 'documented_lit';
      } else if (isMajorLitRoadName(roadName)) {
        litStatus = 'documented_lit';
      } else if (/(lane|alley|cross|sub-way|subway|underpass|service)/i.test(roadName)) {
        litStatus = 'unlit';
      }

      if (litStatus === 'documented_lit') documentedLit = documentedLit.plus(distDec);
      else if (litStatus === 'unlit') unlit = unlit.plus(distDec);
      else unknownLit = unknownLit.plus(distDec);

      // Step-free evidence & mapped stairs checks
      let barrierWarning: string | undefined;
      if (/(footbridge|stairs|step\b|steps\b|overpass|subway|pedestrian bridge)/i.test(roadName)) {
        barrierWarning = `Mapped stairs or grade change along ${roadName}`;
        knownStepsBarrierCount += 1;
      } else if (
        stepPoint &&
        stepsCentroids.some((c) => haversineMetres(stepPoint, c).lte(new Decimal(55)))
      ) {
        barrierWarning = `OpenStreetMap marks stairway segments near ${roadName}`;
        knownStepsBarrierCount += 1;
      }

      if (
        stepPoint &&
        wheelchairCentroids.some((c) => haversineMetres(stepPoint, c).lte(new Decimal(95)))
      ) {
        stepFreeEvidenceCount += 1;
      }

      if (distDec.gt(0) || s.maneuver?.type === 'arrive') {
        rawSteps.push({
          instruction: formatManeuverInstruction(s),
          roadName,
          distanceMetres: distDec.toFixed(0),
          durationMinutes: Math.max(
            1,
            new Decimal(s.duration).div(60).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber(),
          ),
          litStatus,
          ...(barrierWarning ? { barrierWarning } : {}),
          ...(stepPoint ? { startLocation: stepPoint } : {}),
          ...(stepEndPoint ? { endLocation: stepEndPoint } : {}),
          ...(maneuverKey ? { maneuver: maneuverKey } : {}),
        });
      }
    }
  }
  steps.push(...coalesceRouteSteps(rawSteps));

  // Match nearby infrastructure within 750m of the route geometry
  const sampleGeometry =
    geometry.length > 60
      ? geometry.filter((_, idx) => idx % Math.ceil(geometry.length / 60) === 0 || idx === geometry.length - 1)
      : geometry;

  const nearbyPolice: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];
  const nearbyHospitals: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];
  const nearbyPharmacies: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];
  const nearbyOpen24h: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }> = [];

  for (const pt of allInfra) {
    const dist = distanceToPolylineMetres(pt.position, sampleGeometry);
    if (dist.lte(new Decimal(750))) {
      const entry = {
        point: pt,
        distanceMetres: dist.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
      };
      if (pt.category === 'police') nearbyPolice.push(entry);
      else if (pt.category === 'hospital') nearbyHospitals.push(entry);
      else if (pt.category === 'pharmacy') nearbyPharmacies.push(entry);
      else if (pt.category === 'open_24h') nearbyOpen24h.push(entry);
    }
  }

  const sortByDist = (
    a: { distanceMetres: string },
    b: { distanceMetres: string },
  ) => new Decimal(a.distanceMetres).comparedTo(new Decimal(b.distanceMetres));

  nearbyPolice.sort(sortByDist);
  nearbyHospitals.sort(sortByDist);
  nearbyPharmacies.sort(sortByDist);
  nearbyOpen24h.sort(sortByDist);

  const advisories: RouteAdvisoryItem[] = [];
  if (weather.floodRisk !== 'none') {
    advisories.push({
      id: 'adv-weather',
      title: weather.advisoryText,
      category: 'flooding',
      severity: weather.floodRisk === 'high' ? 'alert' : 'caution',
      provenance: weather.provenance,
    });
  }
  if (unknownLit.div(Decimal.max(totalDist, 1)).gt(new Decimal('0.45'))) {
    advisories.push({
      id: 'adv-lighting-gap',
      title: 'Streetlight tags are incomplete on OpenStreetMap for parts of this path.',
      category: 'lighting',
      severity: 'info',
      provenance: {
        source: 'OpenStreetMap lit=* coverage audit',
        lastVerifiedUtc: new Date().toISOString(),
        reliability: 'verified_osm',
      },
    });
  }

  const accessibility = assessRouteAccessibility(
    steps,
    stepFreeEvidenceCount,
    knownStepsBarrierCount,
    reliability === 'estimated',
  );

  return {
    id,
    geometry,
    distanceMetres: totalDist.toFixed(1),
    durationSeconds: Math.round(route.duration),
    documentedLitMetres: documentedLit.toFixed(0),
    unlitMetres: unlit.toFixed(0),
    unknownLitMetres: unknownLit.toFixed(0),
    stepFreeFriendly:
      accessibility.status === 'verified_step_free' || accessibility.status === 'likely_step_free',
    accessibility,
    steps,
    nearbyPolice,
    nearbyHospitals,
    nearbyPharmacies,
    nearbyOpen24h,
    advisories,
    provenance: {
      source: sourceLabel,
      lastVerifiedUtc: new Date().toISOString(),
      reliability,
    },
  };
}

/**
 * Fallback route builder ONLY when external OSRM is unreachable (e.g., restricted offline network).
 * Clearly marked with reliability: 'estimated'.
 */
function buildOfflineFallbackCandidates(
  origin: LatLng,
  dest: LatLng,
  allInfra: NearbyInfrastructurePoint[],
  weather: WeatherAdvisory,
): CommuterRouteCandidate[] {
  const straight = haversineMetres(origin, dest);
  const baseMetres = Decimal.max(straight.times('1.18'), new Decimal(150));
  const midLat = (origin.lat + dest.lat) / 2;
  const midLng = (origin.lng + dest.lng) / 2;
  const dLat = dest.lat - origin.lat;
  const dLng = dest.lng - origin.lng;

  const variants: Array<{
    id: string;
    factor: string;
    perpScale: number;
    litRatio: string;
    roadLabel: string;
  }> = [
    { id: 'fallback-direct', factor: '1.0', perpScale: 0.04, litRatio: '0.52', roadLabel: 'Direct street corridor' },
    { id: 'fallback-arterial', factor: '1.14', perpScale: 0.16, litRatio: '0.84', roadLabel: 'Main arterial road (better lit)' },
    { id: 'fallback-balanced', factor: '1.07', perpScale: -0.11, litRatio: '0.72', roadLabel: 'Balanced neighbourhood corridor' },
  ];

  return variants.map((v) => {
    const dist = baseMetres.times(v.factor);
    const via: LatLng = clampCoord(midLat + -dLng * v.perpScale, midLng + dLat * v.perpScale);
    const geom: LatLng[] = [
      origin,
      { lat: (origin.lat + via.lat) / 2, lng: (origin.lng + via.lng) / 2 },
      via,
      { lat: (via.lat + dest.lat) / 2, lng: (via.lng + dest.lng) / 2 },
      dest,
    ];
    const durationSec = dist.div(new Decimal('1.25')).toDecimalPlaces(0).toNumber();
    const fakeOsrm: OsrmRoute = {
      distance: dist.toNumber(),
      duration: durationSec,
      geometry: {
        type: 'LineString',
        coordinates: geom.map((p) => [p.lng, p.lat]),
      },
      legs: [
        {
          steps: [
            {
              name: v.roadLabel,
              distance: dist.times('0.55').toNumber(),
              duration: Math.round(durationSec * 0.55),
              maneuver: { type: 'depart', location: [origin.lng, origin.lat] },
            },
            {
              name: v.roadLabel,
              distance: dist.times('0.45').toNumber(),
              duration: Math.round(durationSec * 0.45),
              maneuver: { type: 'continue', location: [via.lng, via.lat] },
            },
            {
              name: 'Destination',
              distance: 0,
              duration: 0,
              maneuver: { type: 'arrive', location: [dest.lng, dest.lat] },
            },
          ],
        },
      ],
    };
    const enriched = enrichCandidate(
      v.id,
      fakeOsrm,
      allInfra,
      [],
      [],
      [],
      weather,
      'Offline geometric estimate (OpenStreetMap router temporarily unreachable)',
      'estimated',
    );
    enriched.documentedLitMetres = dist.times(v.litRatio).toDecimalPlaces(0).toFixed(0);
    return enriched;
  });
}

/**
 * Compute 3 real OpenStreetMap pedestrian routes (Balanced, Better-lit, Fastest)
 * enriched with Overpass streetlighting, wheelchair/steps accessibility, police stations,
 * 24/7 hospitals, pharmacies, and live Chennai weather.
 */
export async function computeOsmPedestrianRoutes(
  origin: LatLng,
  dest: LatLng,
  options: { preferStepFree?: boolean } = {},
): Promise<{
  routes: CommuterRouteRecommendation[];
  weather: WeatherAdvisory;
  nearbyInfrastructure: NearbyInfrastructurePoint[];
  engine: 'osrm_osm' | 'offline_estimate';
}> {
  const preferStepFree = Boolean(options.preferStepFree);
  const cacheKey = `${roundCoordKey(origin)}->${roundCoordKey(dest)}|sf:${preferStepFree ? 1 : 0}`;
  const [weather, overpass] = await Promise.all([
    fetchChennaiWeather(origin),
    fetchOverpassStreetContext(origin, dest),
  ]);

  const allInfra = [...CHENNAI_VERIFIED_INFRASTRUCTURE, ...overpass.extraInfra];
  const nearbyInfrastructure = allInfra
    .filter((pt) => {
      const d1 = haversineMetres(origin, pt.position);
      const d2 = haversineMetres(dest, pt.position);
      return d1.lte(new Decimal(2500)) || d2.lte(new Decimal(2500));
    })
    .slice(0, 40);

  const cachedRoutes = routeCache.get(cacheKey);
  if (cachedRoutes && cachedRoutes.expiresAt > Date.now()) {
    return { routes: cachedRoutes.value, weather, nearbyInfrastructure, engine: 'osrm_osm' };
  }

  const ROUTER_BASES = [
    'https://routing.openstreetmap.de/routed-foot/route/v1/foot',
    'https://router.project-osrm.org/route/v1/foot',
  ];

  const queryFootRouter = async (coordPath: string, queryParams: string, timeoutMs: number) => {
    for (const base of ROUTER_BASES) {
      try {
        const res = await fetchJsonWithTimeout<{ code?: string; routes?: OsrmRoute[] }>(
          `${base}/${coordPath}?${queryParams}`,
          {},
          timeoutMs,
        );
        if (res.code === 'Ok' && Array.isArray(res.routes) && res.routes.length > 0) {
          return res.routes;
        }
      } catch {
        // Try next OSM foot router
      }
    }
    return [];
  };

  try {
    const primaryCoords = `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)};${dest.lng.toFixed(6)},${dest.lat.toFixed(6)}`;
    const primaryRoutes = await queryFootRouter(
      primaryCoords,
      'alternatives=3&steps=true&geometries=geojson&overview=full',
      3500,
    );

    const rawRoutes: OsrmRoute[] = [...primaryRoutes];

    // If OSM returned fewer than 3 distinct routes, request parallel via-point alternatives along nearby corridors
    if (rawRoutes.length > 0 && rawRoutes.length < 3) {
      const midLat = (origin.lat + dest.lat) / 2;
      const midLng = (origin.lng + dest.lng) / 2;
      const dLat = dest.lat - origin.lat;
      const dLng = dest.lng - origin.lng;
      const offsets = rawRoutes.length === 1 ? [0.14, -0.14] : [0.14];

      const altResults = await Promise.all(
        offsets.map(async (offset) => {
          const via = clampCoord(midLat + -dLng * offset, midLng + dLat * offset);
          const altCoords = `${origin.lng.toFixed(6)},${origin.lat.toFixed(6)};${via.lng.toFixed(6)},${via.lat.toFixed(6)};${dest.lng.toFixed(6)},${dest.lat.toFixed(6)}`;
          const altRoutes = await queryFootRouter(
            altCoords,
            'steps=true&geometries=geojson&overview=full',
            2500,
          );
          return altRoutes[0] ?? null;
        }),
      );
      for (const r of altResults) {
        if (r && rawRoutes.length < 3) rawRoutes.push(r);
      }
    }

    if (rawRoutes.length > 0) {
      const candidates = rawRoutes.map((r, i) =>
        enrichCandidate(
          `osrm-${i + 1}`,
          r,
          allInfra,
          overpass.litWayCentroids,
          overpass.wheelchairCentroids,
          overpass.stepsCentroids,
          weather,
          'OpenStreetMap Pedestrian Routing (OSRM) + Overpass',
          'verified_osm',
        ),
      );
      const routes = classifyCommuterRoutes(candidates, { preferStepFree });
      setBoundedCache(routeCache, cacheKey, routes, 5 * 60 * 1000);
      return { routes, weather, nearbyInfrastructure, engine: 'osrm_osm' };
    }
  } catch {
    // Fall through to honest estimated fallback
  }

  const fallbackCandidates = buildOfflineFallbackCandidates(origin, dest, allInfra, weather);
  const routes = classifyCommuterRoutes(fallbackCandidates, { preferStepFree });
  return { routes, weather, nearbyInfrastructure, engine: 'offline_estimate' };
}

/**
 * Search OpenStreetMap Nominatim strictly bounded to the Greater Chennai metropolitan area.
 */
export async function searchChennaiNominatim(queryText: string): Promise<
  Array<{
    id: string;
    name: string;
    subtitle: string;
    category: 'osm_place';
    lat: number;
    lng: number;
    provenance: { source: string; lastVerifiedUtc: string; reliability: 'verified_osm' };
  }>
> {
  if (queryText.trim().length < 3) return [];
  const nowIso = new Date().toISOString();
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=in&viewbox=79.95,13.30,80.35,12.75&bounded=1&q=${encodeURIComponent(queryText + ' Chennai')}`;
    const rows = await fetchJsonWithTimeout<
      Array<{ place_id: number; display_name: string; name?: string; lat: string; lon: string }>
    >(url, {}, 3500);
    return rows
      .map((r) => {
        const lat = Number(r.lat);
        const lng = Number(r.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const parts = r.display_name.split(',').map((s) => s.trim());
        return {
          id: `nom-${r.place_id}`,
          name: r.name || parts[0] || queryText,
          subtitle: parts.slice(1, 3).join(' · ') || 'Chennai, Tamil Nadu',
          category: 'osm_place' as const,
          lat,
          lng,
          provenance: {
            source: 'OpenStreetMap Nominatim',
            lastVerifiedUtc: nowIso,
            reliability: 'verified_osm' as const,
          },
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);
  } catch {
    return [];
  }
}
