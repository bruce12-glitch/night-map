import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  crossCheckRouteLightingAndAccessibility,
  filterActiveCommunityReports,
  getReportExpiryInfo,
  matchVerifiedReportsToPolyline,
  type CommunityReportLike,
} from './routeEnrichment';
import type { CommuterRouteStep } from './commuterRouting';

describe('routeEnrichment — report TTL auto-expiration and hazard matching', () => {
  const nowMs = Date.UTC(2026, 11, 15, 18, 0, 0);

  it('auto-expires flooding reports after 12h while keeping recent ones active', () => {
    const freshFlood: CommunityReportLike = {
      id: 'rep-fresh',
      category: 'flooding',
      areaName: 'Velachery Main Rd',
      description: 'Knee-deep water near Vijayanagar bus stand.',
      lat: 12.978,
      lng: 80.221,
      gpsVerified: true,
      status: 'verified',
      createdAt: nowMs - 4 * 3_600_000, // 4h ago
    };
    const staleFlood: CommunityReportLike = {
      ...freshFlood,
      id: 'rep-stale',
      createdAt: nowMs - 14 * 3_600_000, // 14h ago (> 12h TTL)
    };

    const freshInfo = getReportExpiryInfo(freshFlood, nowMs);
    const staleInfo = getReportExpiryInfo(staleFlood, nowMs);

    assert.equal(freshInfo.isExpired, false);
    assert.equal(freshInfo.remainingHours, '8.0');
    assert.equal(staleInfo.isExpired, true);
    assert.equal(staleInfo.remainingHours, '0.0');

    const active = filterActiveCommunityReports([freshFlood, staleFlood], nowMs);
    assert.deepEqual(
      active.map((r) => r.id),
      ['rep-fresh'],
    );
  });

  it('ignores pending/resolved/dismissed reports and only attaches active verified hazards within 120m of route', () => {
    const polyline = [
      { lat: 13.0111, lng: 80.2358 },
      { lat: 13.0102, lng: 80.225 },
      { lat: 13.0091, lng: 80.2131 },
    ];
    const reports: CommunityReportLike[] = [
      {
        id: 'on-route-verified',
        category: 'streetlight_out',
        areaName: 'Sardar Patel Rd',
        description: 'Four streetlamps out opposite CLRI gate.',
        lat: 13.01025,
        lng: 80.225,
        gpsVerified: true,
        status: 'verified',
        createdAt: nowMs - 2 * 3_600_000,
      },
      {
        id: 'on-route-pending',
        category: 'road_closure',
        areaName: 'Sardar Patel Rd',
        description: 'Unverified closure claim.',
        lat: 13.01025,
        lng: 80.225,
        gpsVerified: true,
        status: 'pending',
        createdAt: nowMs - 1 * 3_600_000,
      },
      {
        id: 'far-away-verified',
        category: 'flooding',
        areaName: 'Anna Nagar',
        description: 'Far from Guindy route.',
        lat: 13.085,
        lng: 80.21,
        gpsVerified: true,
        status: 'verified',
        createdAt: nowMs - 1 * 3_600_000,
      },
    ];

    const advisories = matchVerifiedReportsToPolyline(polyline, reports, nowMs, 120);
    assert.equal(advisories.length, 1);
    assert.equal(advisories[0].category, 'lighting');
    assert.equal(advisories[0].severity, 'caution');
    assert.match(advisories[0].title, /Sardar Patel Rd/);
  });

  it('cross-checks Live Map routes against Chennai stair barriers and verified lit arterials', () => {
    const steps: CommuterRouteStep[] = [
      {
        instruction: 'Head west on Sardar Patel Road',
        roadName: 'Sardar Patel Road',
        distanceMetres: '850',
        durationMinutes: 11,
        litStatus: 'unknown',
      },
      {
        instruction: 'Continue toward Guindy Station',
        roadName: 'Guindy Railway Approach',
        distanceMetres: '250',
        durationMinutes: 3,
        litStatus: 'unknown',
      },
    ];
    const geometryPassingGuindySubway = [
      { lat: 13.0111, lng: 80.2358 },
      { lat: 13.0087, lng: 80.2127 }, // Guindy Railway Pedestrian Subway stairs
    ];

    const enriched = crossCheckRouteLightingAndAccessibility({
      geometry: geometryPassingGuindySubway,
      steps,
      distanceMetres: '1100',
    });

    assert.equal(enriched.documentedLitMetres, '850');
    assert.equal(enriched.accessibility.status, 'caution_stairs_or_barriers');
    assert.ok(enriched.accessibility.barrierWarnings.some((w) => /Guindy Railway Pedestrian Subway/i.test(w)));
  });
});
