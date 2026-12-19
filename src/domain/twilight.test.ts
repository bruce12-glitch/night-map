import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyCommuterRoutes,
  resolveAutoTheme,
  type CommuterRouteCandidate,
} from './commuterRouting.ts';
import { getChennaiTwilightState } from './twilight.ts';

function makeCandidate(overrides: Partial<CommuterRouteCandidate> & { id: string }): CommuterRouteCandidate {
  return {
    geometry: [
      { lat: 13.01, lng: 80.23 },
      { lat: 13.015, lng: 80.235 },
    ],
    distanceMetres: '1000',
    durationSeconds: 720,
    documentedLitMetres: '0',
    unlitMetres: '1000',
    unknownLitMetres: '0',
    stepFreeFriendly: true,
    steps: [],
    nearbyPolice: [],
    nearbyHospitals: [],
    nearbyPharmacies: [],
    nearbyOpen24h: [],
    advisories: [],
    provenance: {
      source: 'test',
      lastVerifiedUtc: '2026-12-19T00:00:00Z',
      reliability: 'verified_osm',
    },
    ...overrides,
  };
}

test('getChennaiTwilightState classifies midday, twilight, and night accurately for Chennai', () => {
  // 12:00 IST (06:30 UTC)
  const noon = getChennaiTwilightState(new Date('2026-12-19T06:30:00Z'));
  assert.equal(noon.phase, 'daylight');
  assert.equal(noon.theme, 'light');
  assert.equal(noon.lightingWeight, 0);
  assert.ok(noon.civilDuskUtc);

  // Midpoint between sunset and dusk computed for that date -> civil_twilight
  const duskStartMs = new Date(noon.civilDuskUtc!).getTime() - 10 * 60_000;
  const twilight = getChennaiTwilightState(new Date(duskStartMs));
  assert.equal(twilight.phase, 'civil_twilight');
  assert.equal(twilight.theme, 'dark');
  assert.equal(twilight.lightingWeight, 0.45);
  assert.ok(twilight.open24hWeight > noon.open24hWeight);

  // 22:00 IST (16:30 UTC)
  const night = getChennaiTwilightState(new Date('2026-12-19T16:30:00Z'));
  assert.equal(night.phase, 'nautical_or_night');
  assert.equal(night.theme, 'dark');
  assert.equal(night.lightingWeight, 0.85);
  assert.equal(resolveAutoTheme(new Date('2026-12-19T16:30:00Z')), 'dark');
  assert.equal(resolveAutoTheme(new Date('2026-12-19T06:30:00Z')), 'light');
});

test('classifyCommuterRoutes shifts balanced choice toward well-lit corridor under night lightingWeight', () => {
  const fastDark = makeCandidate({
    id: 'fast-dark',
    durationSeconds: 600,
    documentedLitMetres: '0',
    unlitMetres: '1000',
  });
  const slightlySlowerLit = makeCandidate({
    id: 'slower-lit',
    durationSeconds: 840, // +40% time
    documentedLitMetres: '950',
    unlitMetres: '50',
  });

  const nightRecs = classifyCommuterRoutes([fastDark, slightlySlowerLit], {
    lightingWeight: 0.85,
  });
  assert.equal(nightRecs[0].choiceKey, 'balanced');
  assert.equal(nightRecs[0].summary.length > 0, true);
  assert.equal(nightRecs.find((r) => r.choiceKey === 'better_lit')?.distanceMetres, '1000');
  assert.equal(nightRecs.find((r) => r.choiceKey === 'balanced')?.durationMinutes, 14);
});
