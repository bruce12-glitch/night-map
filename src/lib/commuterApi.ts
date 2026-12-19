import type {
  CommuterRouteRecommendation,
  DataProvenance,
  NearbyInfrastructurePoint,
  PickupValidationResult,
  WeatherAdvisory,
} from '../domain/commuterRouting';
import type {
  GroundedMapPlaceLink,
  GroundedReviewSnippet,
} from '../domain/liveWalkGuidance';
import type { LatLng } from '../domain/types';
import { auth } from './firebase';

async function getPaidApiHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Allow server to return 401 when auth is required
  }
  return headers;
}

export type NearbyExplorerCategory =
  | 'all'
  | 'hospital'
  | 'pharmacy'
  | 'atm'
  | 'food'
  | 'transit'
  | 'police'
  | 'hostel';

export interface UnifiedPlaceResult {
  id: string;
  placeId?: string;
  name: string;
  tamilName?: string;
  subtitle: string;
  address?: string;
  phone?: string;
  openHours?: string;
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  stepFreeEntry?: boolean | null;
  accessibilityNote?: string;
  distanceMetres?: string;
  walkMinutes?: number;
  category:
    | 'saved'
    | 'transit'
    | 'landmark'
    | 'hospital'
    | 'pharmacy'
    | 'police'
    | 'campus'
    | 'atm'
    | 'food'
    | 'hostel'
    | 'open_24h'
    | 'osm_place';
  lat: number;
  lng: number;
  provenance: DataProvenance;
}

export type GroundingMode = 'google_maps' | 'verified_local_directory';

export interface AskMapsResult {
  answerMarkdown: string;
  places: GroundedMapPlaceLink[];
  reviewSnippets: GroundedReviewSnippet[];
  verifiedAtUtc: string;
  groundedWithGoogleMaps: boolean;
  groundingMode?: GroundingMode;
  groundingNotice?: string;
}

export type LiveOpenStatusBadge = 'open_24h' | 'open_now' | 'closed' | 'verify_on_site';

export interface LiveOpenStatusResult {
  statusBadge: LiveOpenStatusBadge;
  statusSummary: string;
  answerMarkdown: string;
  places: GroundedMapPlaceLink[];
  reviewSnippets: GroundedReviewSnippet[];
  verifiedAtUtc: string;
  groundedWithGoogleMaps: boolean;
  groundingMode?: GroundingMode;
  groundingNotice?: string;
}

export interface CorridorContextResult {
  summaryMarkdown: string;
  places: GroundedMapPlaceLink[];
  reviewSnippets: GroundedReviewSnippet[];
  verifiedAtUtc: string;
  groundedWithGoogleMaps: boolean;
  groundingMode?: GroundingMode;
  groundingNotice?: string;
}

export interface OsmRouteResponse {
  routes: CommuterRouteRecommendation[];
  weather: WeatherAdvisory;
  nearbyInfrastructure: NearbyInfrastructurePoint[];
  engine: 'valhalla' | 'osrm_fallback' | 'osrm_osm' | 'offline_estimate';
  fromOfflineCache?: boolean;
}

const ROUTE_CACHE_KEY = 'nightmaps_offline_routes_v1';

interface StoredOfflineRoute {
  key: string;
  savedAtUtc: string;
  originName: string;
  destinationName: string;
  data: OsmRouteResponse;
}

function getStoredRoutes(): StoredOfflineRoute[] {
  try {
    const raw = window.localStorage.getItem(ROUTE_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getCachedRoutesCount(): number {
  return getStoredRoutes().length;
}

function saveRouteOffline(
  key: string,
  originName: string,
  destinationName: string,
  data: OsmRouteResponse,
): void {
  try {
    const existing = getStoredRoutes().filter((r) => r.key !== key);
    const updated = [
      { key, savedAtUtc: new Date().toISOString(), originName, destinationName, data },
      ...existing,
    ].slice(0, 12);
    window.localStorage.setItem(ROUTE_CACHE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors
  }
}

function makeRouteKey(origin: LatLng, destination: LatLng, preferStepFree = false): string {
  return `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}|sf:${preferStepFree ? 1 : 0}`;
}

export const commuterApi = {
  async searchLocations(queryText: string): Promise<UnifiedPlaceResult[]> {
    const q = queryText.trim();
    const searchResults: UnifiedPlaceResult[] = [];
    const sqliteResults: UnifiedPlaceResult[] = [];

    const tasks: Promise<void>[] = [];

    // 1. Unified search (featured Chennai places + emergency/student infrastructure + Nominatim)
    tasks.push(
      fetch(`/api/v1/search?q=${encodeURIComponent(q)}`)
        .then((r) => (r.ok ? r.json() : { places: [] }))
        .then((data: { places?: UnifiedPlaceResult[] }) => {
          for (const p of data.places ?? []) {
            searchResults.push(p);
          }
        })
        .catch(() => {}),
    );

    // 2. Real Chennai Transit SQLite DB (4,376 Metro, Suburban Rail, MTC stops) when query >= 2 chars
    if (q.length >= 2) {
      tasks.push(
        fetch(`/api/v1/transit/stops?q=${encodeURIComponent(q)}&limit=8`)
          .then((r) => (r.ok ? r.json() : { places: [] }))
          .then(
            (data: {
              metadata?: { generated_at?: string };
              places?: Array<{
                id: string;
                feed: string;
                kind: string;
                name: string;
                description?: string | null;
                lat: number;
                lng: number;
                pilotArea?: string | null;
              }>;
            }) => {
              const verifiedDate = data.metadata?.generated_at ?? '2026-01-01T00:00:00Z';
              for (const s of data.places ?? []) {
                const feedLabel =
                  s.feed === 'cmrl'
                    ? 'Chennai Metro (CMRL)'
                    : s.feed === 'suburban'
                      ? 'Suburban Railway'
                      : 'MTC Bus Stop';
                sqliteResults.push({
                  id: `transit-${s.id}`,
                  name: s.name,
                  subtitle: `${feedLabel}${s.pilotArea ? ` · ${s.pilotArea}` : ''}`,
                  address: s.description?.trim() || `${feedLabel}, Chennai`,
                  phone: s.feed === 'cmrl' ? '1860-425-1515' : s.feed === 'suburban' ? '139' : undefined,
                  openHours:
                    s.feed === 'cmrl'
                      ? '05:00 – 23:00 (CMRL Trains)'
                      : s.feed === 'suburban'
                        ? '04:30 – 23:45 (Suburban Trains)'
                        : '05:00 – 22:30 (MTC Bus Service)',
                  stepFreeEntry: s.feed === 'cmrl' ? true : null,
                  accessibilityNote:
                    s.feed === 'cmrl' ? 'CMRL stations provide lifts and tactile paving.' : undefined,
                  category: 'transit',
                  lat: s.lat,
                  lng: s.lng,
                  provenance: {
                    source: 'Chennai Transit SQLite (CUMTA / CMRL / MTC · ODbL 1.0)',
                    lastVerifiedUtc: verifiedDate,
                    reliability: 'official',
                  },
                });
              }
            },
          )
          .catch(() => {}),
      );
    }

    await Promise.all(tasks);

    // Merge deterministically so local SQLite latency never shuffles featured Chennai entries down
    const merged = [...searchResults, ...sqliteResults];
    const seen = new Set<string>();
    return merged.filter((item) => {
      const k = `${item.name.toLowerCase().slice(0, 20)}:${item.lat.toFixed(3)},${item.lng.toFixed(3)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  },

  async fetchRoutes(
    origin: LatLng,
    destination: LatLng,
    originName = 'Start',
    destinationName = 'Destination',
    preferStepFree = false,
    hazards: Array<{
      id: string;
      category: 'streetlight_out' | 'road_closure' | 'flooding' | 'obstruction' | 'gathering_hazard' | 'unsafe_footpath';
      areaName: string;
      description: string;
      lat: number;
      lng: number;
      gpsVerified: boolean;
      status: 'pending' | 'verified' | 'resolved' | 'dismissed';
      createdAt?: number | string;
    }> = [],
  ): Promise<OsmRouteResponse> {
    const key = makeRouteKey(origin, destination, preferStepFree);
    try {
      let data: OsmRouteResponse | null = null;
      // Prefer Phase 2 Valhalla endpoint (applies SunCalc twilight weights + hazard exclude_polygons, falls back to OSRM server-side)
      try {
        const vRes = await fetch('/api/v1/valhalla/route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin,
            destination,
            preferStepFree,
            ...(hazards.length > 0 ? { hazards: hazards.slice(0, 25) } : {}),
          }),
        });
        if (vRes.ok) {
          const vJson = (await vRes.json()) as Partial<OsmRouteResponse> & { engine?: string };
          if (Array.isArray(vJson.routes) && vJson.routes.length > 0) {
            data = {
              routes: vJson.routes,
              weather: vJson.weather as WeatherAdvisory,
              nearbyInfrastructure: vJson.nearbyInfrastructure ?? [],
              engine: (vJson.engine as OsmRouteResponse['engine']) ?? 'valhalla',
            };
          }
        }
      } catch {
        // Fall through cleanly to /api/v1/osm/route
      }

      if (!data) {
        const res = await fetch('/api/v1/osm/route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ origin, destination, preferStepFree }),
        });
        if (!res.ok) {
          if (res.status >= 400 && res.status < 500) {
            throw new Error('Could not calculate walking routes for those coordinates.');
          }
          throw new Error('Route fetch failed');
        }
        data = (await res.json()) as OsmRouteResponse;
      }

      if (data.engine === 'osrm_osm' || data.engine === 'valhalla' || data.engine === 'osrm_fallback') {
        saveRouteOffline(key, originName, destinationName, data);
      }
      return data;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Could not calculate walking routes')) {
        throw err;
      }
      const cached = getStoredRoutes().find((r) => r.key === key);
      if (cached) {
        return { ...cached.data, fromOfflineCache: true };
      }
      throw new Error('Unable to load routes while offline and no cached route matches this pair.');
    }
  },

  async fetchNearbyPlaces(
    pos: LatLng,
    category: NearbyExplorerCategory = 'all',
    signal?: AbortSignal,
  ): Promise<UnifiedPlaceResult[]> {
    const q = new URLSearchParams({
      lat: pos.lat.toFixed(5),
      lng: pos.lng.toFixed(5),
      category,
    });
    const res = await fetch(`/api/v1/nearby?${q.toString()}`, signal ? { signal } : undefined);
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: UnifiedPlaceResult[] };
    return data.items ?? [];
  },

  async fetchWeather(pos: LatLng): Promise<WeatherAdvisory> {
    const res = await fetch(`/api/v1/weather?lat=${pos.lat.toFixed(4)}&lng=${pos.lng.toFixed(4)}`);
    if (!res.ok) throw new Error('Weather unavailable');
    const data = (await res.json()) as { weather: WeatherAdvisory };
    return data.weather;
  },

  async fetchNearbyInfrastructure(
    pos: LatLng,
    category?: string,
  ): Promise<Array<NearbyInfrastructurePoint & { distanceMetres: string }>> {
    const q = new URLSearchParams({
      lat: pos.lat.toFixed(5),
      lng: pos.lng.toFixed(5),
      ...(category ? { category } : {}),
    });
    const res = await fetch(`/api/v1/infrastructure?${q.toString()}`);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      items: Array<NearbyInfrastructurePoint & { distanceMetres: string }>;
    };
    return data.items ?? [];
  },

  async validateRidePickup(origin: LatLng, originLabel: string): Promise<PickupValidationResult> {
    const res = await fetch('/api/v1/pickups/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin, originLabel }),
    });
    if (!res.ok) throw new Error('Pickup validation failed');
    return (await res.json()) as PickupValidationResult;
  },

  async fetchTransitOverlay(): Promise<{
    lines: Array<{
      id: string;
      name: string;
      operator: string;
      mode: 'metro' | 'suburban_rail' | 'mrts';
      color: string;
      stations: Array<{ name: string; lat: number; lng: number }>;
    }>;
    provenance: string;
  }> {
    try {
      const res = await fetch('/api/v1/map-overlays/transit');
      if (!res.ok) return { lines: [], provenance: '' };
      return await res.json();
    } catch {
      return { lines: [], provenance: '' };
    }
  },

  async fetchTrafficOverlay(): Promise<{
    corridors: Array<{
      id: string;
      name: string;
      corridorClass: 'highway' | 'arterial' | 'coastal';
      flow: 'free' | 'moderate' | 'heavy';
      color: string;
      estimatedKmh: number;
      label: string;
      geometry: LatLng[];
    }>;
    istHour: number;
    updatedAtUtc: string;
    provenance: string;
  }> {
    try {
      const res = await fetch('/api/v1/map-overlays/traffic');
      if (!res.ok) {
        return { corridors: [], istHour: 20, updatedAtUtc: new Date().toISOString(), provenance: '' };
      }
      return await res.json();
    } catch {
      return { corridors: [], istHour: 20, updatedAtUtc: new Date().toISOString(), provenance: '' };
    }
  },

  async fetchBicyclingOverlay(): Promise<{
    routes: Array<{
      id: string;
      name: string;
      surface: string;
      lightingNote: string;
      kind: 'dedicated_track' | 'bike_lane' | 'green_corridor';
      geometry: LatLng[];
    }>;
    provenance: string;
  }> {
    try {
      const res = await fetch('/api/v1/map-overlays/bicycling');
      if (!res.ok) return { routes: [], provenance: '' };
      return await res.json();
    } catch {
      return { routes: [], provenance: '' };
    }
  },

  async fetchBuildings3DOverlay(bounds: {
    south: number;
    west: number;
    north: number;
    east: number;
  }): Promise<{
    buildings: Array<{
      id: string;
      name?: string;
      heightMeters: number;
      footprint: LatLng[];
    }>;
    source: string;
  }> {
    const q = new URLSearchParams({
      south: bounds.south.toFixed(5),
      west: bounds.west.toFixed(5),
      north: bounds.north.toFixed(5),
      east: bounds.east.toFixed(5),
    });
    try {
      const res = await fetch(`/api/v1/map-overlays/buildings?${q.toString()}`);
      if (!res.ok) return { buildings: [], source: '' };
      return await res.json();
    } catch {
      return { buildings: [], source: '' };
    }
  },

  async askMaps(input: {
    question: string;
    position: LatLng;
    lang: 'en' | 'ta';
    placeContext?: { name: string; address?: string };
  }): Promise<AskMapsResult> {
    const res = await fetch('/api/v1/ask-maps', {
      method: 'POST',
      headers: await getPaidApiHeaders(),
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errData.message || 'Ask Maps is temporarily unavailable.');
    }
    return (await res.json()) as AskMapsResult;
  },

  async checkSafeSpotOpenStatus(input: {
    name: string;
    address?: string;
    position: LatLng;
    lang: 'en' | 'ta';
  }): Promise<LiveOpenStatusResult> {
    const res = await fetch('/api/v1/maps-grounding/open-status', {
      method: 'POST',
      headers: await getPaidApiHeaders(),
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errData.message || 'Unable to verify live open-now status.');
    }
    return (await res.json()) as LiveOpenStatusResult;
  },

  async fetchCorridorContext(input: {
    originLabel: string;
    destinationLabel: string;
    midpoint: LatLng;
    lang: 'en' | 'ta';
  }): Promise<CorridorContextResult> {
    const res = await fetch('/api/v1/maps-grounding/corridor-context', {
      method: 'POST',
      headers: await getPaidApiHeaders(),
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errData.message || 'Unable to fetch live corridor context.');
    }
    return (await res.json()) as CorridorContextResult;
  },

  async traceRoutePoints(points: LatLng[]): Promise<{
    matched: boolean;
    engine: 'valhalla_trace_route' | 'raw_fallback';
    snappedPoints: LatLng[];
  }> {
    if (points.length < 2) {
      return { matched: false, engine: 'raw_fallback', snappedPoints: points };
    }
    try {
      const res = await fetch('/api/v1/valhalla/trace-route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ points: points.slice(-60) }),
      });
      if (!res.ok) {
        return { matched: false, engine: 'raw_fallback', snappedPoints: points };
      }
      return (await res.json()) as {
        matched: boolean;
        engine: 'valhalla_trace_route' | 'raw_fallback';
        snappedPoints: LatLng[];
      };
    } catch {
      return { matched: false, engine: 'raw_fallback', snappedPoints: points };
    }
  },

  async fetchTransitPathways(input: {
    stopId?: string;
    stopName?: string;
    signal?: AbortSignal;
  }): Promise<{
    stopId: string;
    pathways: Array<{
      pathwayId: string;
      fromStopId: string;
      toStopId: string;
      pathwayMode: number;
      isBidirectional: number;
    }>;
    cmrlCalendarExpired: boolean;
    realtimeAvailable: boolean;
  } | null> {
    try {
      let resolvedId = input.stopId?.trim() ?? '';
      if (!/^(SRR|CMRL|MTC)-/.test(resolvedId) && input.stopName && input.stopName.trim().length >= 2) {
        const cleanQuery = input.stopName.replace(/\s*\(.*?\)\s*/g, '').trim().slice(0, 60);
        const searchRes = await fetch(
          `/api/v1/transit/gtfs-stops?q=${encodeURIComponent(cleanQuery)}&feed=suburban&limit=1`,
          input.signal ? { signal: input.signal } : undefined,
        );
        if (searchRes.ok) {
          const sj = (await searchRes.json()) as { stops?: Array<{ stopId: string }> };
          resolvedId = sj.stops?.[0]?.stopId ?? '';
        }
      }
      if (!resolvedId || !/^[A-Za-z0-9_.:-]{1,80}$/.test(resolvedId)) return null;
      const res = await fetch(
        `/api/v1/transit/pathways?stopId=${encodeURIComponent(resolvedId)}`,
        input.signal ? { signal: input.signal } : undefined,
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        stopId: string;
        pathways?: Array<{
          pathwayId: string;
          fromStopId: string;
          toStopId: string;
          pathwayMode: number;
          isBidirectional: number;
        }>;
        metadata?: { cmrl_calendar_expired?: string; realtime_available?: string };
      };
      return {
        stopId: data.stopId,
        pathways: data.pathways ?? [],
        cmrlCalendarExpired: data.metadata?.cmrl_calendar_expired === '1',
        realtimeAvailable: data.metadata?.realtime_available === '1',
      };
    } catch {
      return null;
    }
  },
};
