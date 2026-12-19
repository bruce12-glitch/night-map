import buffer from '@turf/buffer';
import { lineString, point } from '@turf/helpers';
import nearestPointOnLine from '@turf/nearest-point-on-line';
import Decimal from 'decimal.js';
import { filterActiveCommunityReports, type CommunityReportLike } from './routeEnrichment.ts';
import type { LatLng } from './types';

Decimal.set({ rounding: Decimal.ROUND_HALF_EVEN });

/** Closed GeoJSON linear ring in `[lng, lat]` order expected by Valhalla `exclude_polygons`. */
export type ValhallaPolygonRing = Array<[number, number]>;

function isValidCoord(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Buffers active, moderator-verified, non-expired community hazard reports into closed
 * `[lng, lat]` GeoJSON polygon rings ready for Valhalla's top-level `exclude_polygons`.
 */
export function buildHazardExclusionPolygons(
  reports: CommunityReportLike[],
  nowMs: number = Date.now(),
  radiusMetres: number = 35,
): ValhallaPolygonRing[] {
  const safeRadius = Number.isFinite(radiusMetres)
    ? Math.max(15, Math.min(100, radiusMetres))
    : 35;

  const active = filterActiveCommunityReports(reports, nowMs);
  const polygons: ValhallaPolygonRing[] = [];

  for (const rep of active) {
    if (!isValidCoord(rep.lat, rep.lng)) continue;
    const buffered = buffer(point([rep.lng, rep.lat]), safeRadius, {
      units: 'meters',
      steps: 8,
    });
    const geom = buffered?.geometry;
    const rawRing = geom?.type === 'Polygon' ? geom.coordinates?.[0] : undefined;
    if (!Array.isArray(rawRing) || rawRing.length < 4) continue;

    const ring: ValhallaPolygonRing = rawRing.map((pos) => [
      Number(Number(pos[0]).toFixed(6)),
      Number(Number(pos[1]).toFixed(6)),
    ]);
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ring.push([first[0], first[1]]);
    }
    polygons.push(ring);
  }

  return polygons;
}

/**
 * Snaps a candidate ride pickup bay onto the nearest vertex/edge along a main-road polyline
 * when within `maxSnapMetres` (default 120 m), avoiding jumps across tracks or canals.
 */
export function snapPickupBayToMainRoad(
  candidate: LatLng,
  corridorPolyline: LatLng[],
  maxSnapMetres: number = 120,
): { snapped: LatLng; snapDistanceMetres: string; wasSnapped: boolean } {
  const validLine = corridorPolyline.filter((p) => isValidCoord(p.lat, p.lng));
  if (!isValidCoord(candidate.lat, candidate.lng) || validLine.length < 2) {
    return {
      snapped: { lat: candidate.lat, lng: candidate.lng },
      snapDistanceMetres: '0',
      wasSnapped: false,
    };
  }

  const line = lineString(validLine.map((p) => [p.lng, p.lat]));
  const snappedFeature = nearestPointOnLine(line, point([candidate.lng, candidate.lat]), {
    units: 'meters',
  });
  const distM = new Decimal(snappedFeature.properties.dist ?? 0);
  const threshold = new Decimal(
    Number.isFinite(maxSnapMetres) && maxSnapMetres > 0 ? maxSnapMetres : 120,
  );

  if (!distM.isFinite() || distM.gt(threshold)) {
    return {
      snapped: { lat: candidate.lat, lng: candidate.lng },
      snapDistanceMetres: distM.isFinite()
        ? distM.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0)
        : '0',
      wasSnapped: false,
    };
  }

  const [snapLng, snapLat] = snappedFeature.geometry.coordinates;
  return {
    snapped: {
      lat: Number(snapLat.toFixed(6)),
      lng: Number(snapLng.toFixed(6)),
    },
    snapDistanceMetres: distM.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    wasSnapped: true,
  };
}
