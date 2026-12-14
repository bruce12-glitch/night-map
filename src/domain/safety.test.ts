import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildGraphSnapshot, createInitialIncidentPins, createInitialRatings } from './fixtures';
import { computeCampusRoutes } from './routing';
import {
  computeMinDistanceToRouteMetres,
  evaluateRouteSafetyBreakdown,
  evaluateTripAnomaly,
  matchVoiceEmergencyCommand,
} from './safety';
import type { AreaSafetyRating, NewsSafetyBrief } from './types';

describe('Multi-factor route safety scoring (Decimal.js ROUND_HALF_EVEN)', () => {
  const snapshot = buildGraphSnapshot(1, '20:15');

  it('scores guarded residential + police/24x7 hospital corridors higher than isolated gathering-risk corridors', () => {
    const guardedEdge = snapshot.edges.find((e) => e.segmentId === 'SEG-P1-SB');
    const gatheringEdge = snapshot.edges.find((e) => e.segmentId === 'SEG-P1-AD');
    assert.ok(guardedEdge, 'Expected guarded segment SEG-P1-SB');
    assert.ok(gatheringEdge, 'Expected gathering-risk segment SEG-P1-AD');

    const baseCtx = {
      ratings: createInitialRatings(),
      incidentPins: createInitialIncidentPins(),
      newsBriefs: [] as NewsSafetyBrief[],
      prioritizePoliceHospitals: true,
      prioritizeResidentialGuards: true,
      avoidLateNightGatherings: true,
      includeNewsRiskFactor: true,
      routePriority: 'safest_balanced' as const,
    };

    const guardedBreakdown = evaluateRouteSafetyBreakdown(
      [guardedEdge],
      '0.0',
      guardedEdge.metres,
      baseCtx,
    );
    const riskyBreakdown = evaluateRouteSafetyBreakdown(
      [gatheringEdge],
      '0.0',
      gatheringEdge.metres,
      baseCtx,
    );

    assert.ok(
      Number(guardedBreakdown.overallScore) > Number(riskyBreakdown.overallScore),
      `Expected guarded score (${guardedBreakdown.overallScore}) > risky score (${riskyBreakdown.overallScore})`,
    );
    assert.ok(guardedBreakdown.residentialGuardsCount >= 2);
    assert.ok(riskyBreakdown.gatheringRiskSegments >= 1);
  });

  it('applies Gemini news-brief risk penalty deterministically when includeNewsRiskFactor is enabled', () => {
    const edge = snapshot.edges.find((e) => e.segmentId === 'SEG-P1-SA')!;
    const newsBrief: NewsSafetyBrief = {
      briefId: 'news-test-1',
      areaQuery: 'Potheri Chennai',
      zoneId: edge.zoneId,
      riskPenalty: '15.0',
      summary: 'Recent late-night chain snatching advisory reported near GST service lane.',
      incidents: [
        {
          headline: 'Late-night advisory along service road',
          riskLevel: 'elevated',
          area: 'Potheri',
          guidance: 'Stick to guarded residential roads.',
        },
      ],
      sources: [{ title: 'Chennai News', uri: 'https://example.com/news' }],
      fetchedAtUtc: new Date().toISOString(),
      groundedWithGoogleSearch: true,
    };

    const withoutNews = evaluateRouteSafetyBreakdown([edge], '0.0', edge.metres, {
      ratings: [],
      incidentPins: [],
      newsBriefs: [newsBrief],
      prioritizePoliceHospitals: true,
      prioritizeResidentialGuards: true,
      avoidLateNightGatherings: true,
      includeNewsRiskFactor: false,
      routePriority: 'safest_balanced',
    });

    const withNews = evaluateRouteSafetyBreakdown([edge], '0.0', edge.metres, {
      ratings: [],
      incidentPins: [],
      newsBriefs: [newsBrief],
      prioritizePoliceHospitals: true,
      prioritizeResidentialGuards: true,
      avoidLateNightGatherings: true,
      includeNewsRiskFactor: true,
      routePriority: 'safest_balanced',
    });

    assert.equal(withoutNews.newsRiskPenalty, '0.0');
    assert.equal(withNews.newsRiskPenalty, '15.0');
    assert.ok(
      Number(withNews.overallScore) < Number(withoutNews.overallScore),
      'News risk penalty must reduce the route safety score',
    );
  });

  it('attaches safetyBreakdown and supports custom routePriority (restaurants, shopping, hotels, residential_guarded)', () => {
    const modes = [
      'safest_balanced',
      'residential_guarded',
      'police_hospital_access',
      'restaurants_dining',
      'shopping_commercial',
      'hotels_hospitality',
    ] as const;

    for (const mode of modes) {
      const res = computeCampusRoutes(
        snapshot,
        [],
        {
          originId: 'node-S',
          destinationId: 'node-D',
          departAtUtc: '2026-12-13T14:30:00.000Z',
          maxExtraMinutes: 5,
          routePriority: mode,
          prioritizePoliceHospitals: true,
          prioritizeResidentialGuards: true,
          avoidLateNightGatherings: true,
          includeNewsRiskFactor: true,
        },
        {
          ratings: createInitialRatings(),
          incidentPins: createInitialIncidentPins(),
          newsBriefs: [],
        },
      );
      assert.ok(res.options.length > 0, `Expected at least 1 route option for mode ${mode}`);
      for (const opt of res.options) {
        assert.ok(opt.safetyBreakdown, `Expected safetyBreakdown on route ${opt.optionId}`);
        assert.ok(Number(opt.safetyBreakdown.overallScore) >= 5.0);
        assert.ok(Number(opt.safetyBreakdown.overallScore) <= 99.0);
      }
    }
  });
});

describe('Live SafeWalk anomaly detection & hands-free voice emergency triggers', () => {
  const corridor = [
    { lat: 12.8231, lng: 80.0444 },
    { lat: 12.8214, lng: 80.0458 },
    { lat: 12.8195, lng: 80.0471 },
  ];

  it('reports no anomaly when walking on corridor with normal movement', () => {
    const dist = computeMinDistanceToRouteMetres({ lat: 12.8214, lng: 80.0458 }, corridor);
    assert.equal(dist, '0.0');

    const res = evaluateTripAnomaly({
      point: { lat: 12.8215, lng: 80.0458 },
      routeGeometry: corridor,
      stationarySeconds: 30,
    });
    assert.equal(res.anomaly, 'none');
    assert.equal(res.reason, null);
  });

  it('triggers wrong_turn anomaly when traveler deviates > 90 m off corridor', () => {
    const res = evaluateTripAnomaly({
      point: { lat: 12.8230, lng: 80.0475 }, // ~250 m off planned line
      routeGeometry: corridor,
      stationarySeconds: 0,
    });
    assert.equal(res.anomaly, 'wrong_turn');
    assert.ok(Number(res.offRouteMetres) > 90);
    assert.ok(res.reason?.includes('Off-route deviation'));
  });

  it('triggers prolonged_stop anomaly when stationary >= 240 seconds', () => {
    const res = evaluateTripAnomaly({
      point: { lat: 12.8214, lng: 80.0458 },
      routeGeometry: corridor,
      stationarySeconds: 260,
    });
    assert.equal(res.anomaly, 'prolonged_stop');
    assert.ok(res.reason?.includes('prolonged stop'));
  });

  it('matches police, women helpline, emergency contact, and custom phrases accurately', () => {
    const police = matchVoiceEmergencyCommand('please call police right now');
    assert.equal(police.matched, true);
    assert.equal(police.action, 'dial_police_112');

    const women = matchVoiceEmergencyCommand('dial 181 immediately');
    assert.equal(women.matched, true);
    assert.equal(women.action, 'dial_women_181');

    const family = matchVoiceEmergencyCommand('please call home');
    assert.equal(family.matched, true);
    assert.equal(family.action, 'dial_emergency_contact');

    const custom = matchVoiceEmergencyCommand('code amber alpha', 'code amber');
    assert.equal(custom.matched, true);
    assert.equal(custom.action, 'dial_police_112');

    const benign = matchVoiceEmergencyCommand('walking past the pharmacy now');
    assert.equal(benign.matched, false);
    assert.equal(benign.action, 'none');
  });

  it('uses continuous point-to-segment distance on long segments and scopes segment-specific ratings', () => {
    // 2.2 km straight segment: 0.375 along the centerline must measure ~0.0 m (no false off-route alarm)
    const longSeg = [
      { lat: 13.0000, lng: 80.2200 },
      { lat: 13.0200, lng: 80.2200 },
    ];
    const pointOnLine = { lat: 13.0075, lng: 80.2200 };
    const distStr = computeMinDistanceToRouteMetres(pointOnLine, longSeg);
    assert.ok(Number(distStr) < 1.0, `Expected < 1 m on centerline, got ${distStr}`);
    const anomaly = evaluateTripAnomaly({
      point: pointOnLine,
      routeGeometry: longSeg,
      stationarySeconds: 10,
    });
    assert.equal(anomaly.anomaly, 'none');

    // Segment-specific 1-star rating on SEG-P1-AD must not degrade SEG-P1-SB in the same zone
    const snap = buildGraphSnapshot(1, '20:15');
    const guarded = snap.edges.find((e) => e.segmentId === 'SEG-P1-SB')!;
    const segSpecificRating: AreaSafetyRating = {
      ratingId: 'rat-seg-only',
      zoneId: guarded.zoneId,
      segmentId: 'SEG-P1-AD',
      memberId: 'stu-test',
      memberDisplayLabel: 'Test Student',
      stars: 1,
      lightingStars: 1,
      residentialPresence: 'isolated',
      gatheringObserved: true,
      comment: 'Dark underpass on AD only',
      createdAtUtc: '2026-12-13T15:00:00.000Z',
    };
    const breakdown = evaluateRouteSafetyBreakdown([guarded], '0.0', guarded.metres, {
      ratings: [segSpecificRating],
      incidentPins: [],
      newsBriefs: [],
      prioritizePoliceHospitals: true,
      prioritizeResidentialGuards: true,
      avoidLateNightGatherings: true,
      includeNewsRiskFactor: true,
      routePriority: 'safest_balanced',
    });
    assert.equal(breakdown.communityRatingCount, 0);
  });
});
