import assert from 'node:assert/strict';
import test from 'node:test';
import { buildHazardExclusionPolygons, snapPickupBayToMainRoad } from './geofence.ts';
import type { CommunityReportLike } from './routeEnrichment.ts';

const NOW_MS = Date.parse('2026-12-19T16:00:00Z');

function makeReport(overrides: Partial<CommunityReportLike>): CommunityReportLike {
  return {
    id: 'r-1',
    category: 'flooding',
    areaName: 'Guindy',
    description: 'Knee-deep water near subway',
    lat: 13.0087,
    lng: 80.2127,
    gpsVerified: true,
    status: 'verified',
    createdAt: NOW_MS - 3_600_000, // 1h ago
    updatedAt: NOW_MS - 3_600_000,
    ...overrides,
  };
}

test('buildHazardExclusionPolygons emits closed [lng, lat] rings only for active verified reports', () => {
  const reports: CommunityReportLike[] = [
    makeReport({ id: 'active-1' }),
    makeReport({ id: 'pending-1', status: 'pending' }),
    makeReport({ id: 'resolved-1', status: 'resolved' }),
    makeReport({ id: 'expired-1', createdAt: NOW_MS - 13 * 3_600_000 }), // > 12h flooding TTL
    makeReport({ id: 'nan-1', lat: Number.NaN }),
  ];

  const rings = buildHazardExclusionPolygons(reports, NOW_MS, 35);
  assert.equal(rings.length, 1);

  const ring = rings[0];
  assert.ok(ring.length >= 4);
  assert.deepEqual(ring[0], ring[ring.length - 1], 'Polygon ring must be closed');
  // Verify [lng, lat] order (Chennai lng ~80.2, lat ~13.0)
  assert.ok(ring[0][0] > 79 && ring[0][0] < 81);
  assert.ok(ring[0][1] > 12 && ring[0][1] < 14);
});

test('snapPickupBayToMainRoad snaps nearby bays and rejects distant or degenerate polylines', () => {
  const corridor = [
    { lat: 13.01, lng: 80.22 },
    { lat: 13.01, lng: 80.23 },
  ];

  // ~40 m north of horizontal corridor line
  const near = snapPickupBayToMainRoad({ lat: 13.01036, lng: 80.225 }, corridor, 120);
  assert.equal(near.wasSnapped, true);
  assert.ok(Math.abs(near.snapped.lat - 13.01) < 0.0001);
  assert.ok(Number(near.snapDistanceMetres) >= 35 && Number(near.snapDistanceMetres) <= 45);

  // ~300 m away -> unchanged
  const far = snapPickupBayToMainRoad({ lat: 13.0127, lng: 80.225 }, corridor, 120);
  assert.equal(far.wasSnapped, false);
  assert.equal(far.snapped.lat, 13.0127);

  // Single-point polyline -> unchanged
  const short = snapPickupBayToMainRoad({ lat: 13.0102, lng: 80.225 }, [corridor[0]], 120);
  assert.equal(short.wasSnapped, false);
  assert.equal(short.snapDistanceMetres, '0');
});
