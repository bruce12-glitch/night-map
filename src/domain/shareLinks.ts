import type { CommuterRouteChoice } from './commuterRouting.ts';
import type { LatLng } from './types.ts';

export interface ShareablePlacePayload {
  name: string;
  address?: string;
  lat: number;
  lng: number;
  category?: string;
  phone?: string;
  openHours?: string;
}

export interface ShareableRoutePayload {
  originLabel: string;
  origin: LatLng;
  destinationLabel: string;
  destination: LatLng;
  choice?: CommuterRouteChoice;
  preferStepFree?: boolean;
}

export type ParsedSharedLink =
  | {
      kind: 'place';
      place: ShareablePlacePayload;
    }
  | {
      kind: 'route';
      route: ShareableRoutePayload;
    };

function isValidCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function cleanText(val: string | undefined, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

/**
 * Builds a shareable Nightmaps deep-link URL for a specific place.
 */
export function buildPlaceShareUrl(baseUrl: string, place: ShareablePlacePayload): string {
  if (!isValidCoord(place.lat, place.lng)) {
    throw new Error('Cannot share place with invalid coordinates.');
  }
  const url = new URL(baseUrl);
  url.search = '';
  url.searchParams.set('share', 'place');
  url.searchParams.set('name', cleanText(place.name, 100) || 'Chennai Place');
  url.searchParams.set('lat', place.lat.toFixed(6));
  url.searchParams.set('lng', place.lng.toFixed(6));
  const addr = cleanText(place.address, 160);
  if (addr) url.searchParams.set('addr', addr);
  const cat = cleanText(place.category, 32);
  if (cat) url.searchParams.set('cat', cat);
  const phone = cleanText(place.phone, 32);
  if (phone) url.searchParams.set('phone', phone);
  const hours = cleanText(place.openHours, 64);
  if (hours) url.searchParams.set('hours', hours);
  return url.toString();
}

/**
 * Builds a shareable Nightmaps deep-link URL for a complete walking route.
 */
export function buildRouteShareUrl(baseUrl: string, route: ShareableRoutePayload): string {
  if (!isValidCoord(route.origin.lat, route.origin.lng) || !isValidCoord(route.destination.lat, route.destination.lng)) {
    throw new Error('Cannot share route with invalid coordinates.');
  }
  const url = new URL(baseUrl);
  url.search = '';
  url.searchParams.set('share', 'route');
  url.searchParams.set('from', cleanText(route.originLabel, 100) || 'Start');
  url.searchParams.set('olat', route.origin.lat.toFixed(6));
  url.searchParams.set('olng', route.origin.lng.toFixed(6));
  url.searchParams.set('to', cleanText(route.destinationLabel, 100) || 'Destination');
  url.searchParams.set('dlat', route.destination.lat.toFixed(6));
  url.searchParams.set('dlng', route.destination.lng.toFixed(6));
  if (route.choice) url.searchParams.set('mode', route.choice);
  if (route.preferStepFree) url.searchParams.set('stepFree', '1');
  return url.toString();
}

function parseCoordParam(raw: string | null): number {
  if (raw === null || raw.trim().length === 0) return NaN;
  return Number(raw);
}

/**
 * Safely parses URL query parameters back into a shared place or shared route.
 * Returns null if no valid shared link is present.
 */
export function parseSharedUrlParams(search: string): ParsedSharedLink | null {
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const kind = params.get('share');
    if (kind === 'place') {
      const lat = parseCoordParam(params.get('lat'));
      const lng = parseCoordParam(params.get('lng'));
      const name = cleanText(params.get('name') ?? '', 100);
      if (!name || !isValidCoord(lat, lng)) return null;
      return {
        kind: 'place',
        place: {
          name,
          lat,
          lng,
          address: cleanText(params.get('addr') ?? '', 160) || undefined,
          category: cleanText(params.get('cat') ?? '', 32) || undefined,
          phone: cleanText(params.get('phone') ?? '', 32) || undefined,
          openHours: cleanText(params.get('hours') ?? '', 64) || undefined,
        },
      };
    }

    if (kind === 'route') {
      const olat = parseCoordParam(params.get('olat'));
      const olng = parseCoordParam(params.get('olng'));
      const dlat = parseCoordParam(params.get('dlat'));
      const dlng = parseCoordParam(params.get('dlng'));
      const from = cleanText(params.get('from') ?? '', 100);
      const to = cleanText(params.get('to') ?? '', 100);
      if (!from || !to || !isValidCoord(olat, olng) || !isValidCoord(dlat, dlng)) return null;

      const rawMode = params.get('mode');
      const choice: CommuterRouteChoice | undefined =
        rawMode === 'balanced' || rawMode === 'better_lit' || rawMode === 'fastest'
          ? rawMode
          : undefined;
      const preferStepFree = params.get('stepFree') === '1';

      return {
        kind: 'route',
        route: {
          originLabel: from,
          origin: { lat: olat, lng: olng },
          destinationLabel: to,
          destination: { lat: dlat, lng: dlng },
          choice,
          preferStepFree,
        },
      };
    }
    return null;
  } catch {
    return null;
  }
}
