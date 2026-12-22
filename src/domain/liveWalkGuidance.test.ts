import assert from 'node:assert/strict';
import test from 'node:test';
import type { CommuterRouteStep } from './commuterRouting';
import {
  buildEmergencyAlertMessage,
  buildGuardianTrackingUrl,
  buildSmsAlertUrl,
  buildWhatsAppAlertUrl,
  coalesceRouteSteps,
  computeBearingDegrees,
  evaluateLiveWalkGuidance,
  extractGroundedMapsSources,
  formatVoiceTurnInstruction,
  getManeuverKind,
  isSafeHttpUri,
  parseGuardianTrackParam,
  sanitizePhoneForWhatsApp,
  shouldAutoReroute,
} from './liveWalkGuidance';

test('computeBearingDegrees returns accurate cardinal compass bearings', () => {
  const origin = { lat: 13.0111, lng: 80.2358 };
  assert.equal(computeBearingDegrees(origin, { lat: 13.0211, lng: 80.2358 }), 0); // North
  assert.equal(computeBearingDegrees(origin, { lat: 13.0111, lng: 80.2458 }), 90); // East
  assert.equal(computeBearingDegrees(origin, { lat: 13.0011, lng: 80.2358 }), 180); // South
  assert.equal(computeBearingDegrees(origin, { lat: 13.0111, lng: 80.2258 }), 270); // West
  assert.equal(computeBearingDegrees(origin, origin), 0); // Zero-distance edge case
});

test('evaluateLiveWalkGuidance advances step when pedestrian reaches step end within 32m', () => {
  const steps: CommuterRouteStep[] = [
    {
      instruction: 'Head west on Sardar Patel Rd',
      roadName: 'Sardar Patel Rd',
      distanceMetres: '420',
      durationMinutes: 6,
      litStatus: 'documented_lit',
      startLocation: { lat: 13.0111, lng: 80.2358 },
      endLocation: { lat: 13.0111, lng: 80.2318 },
    },
    {
      instruction: 'Turn left toward Guindy Metro',
      roadName: 'GST Road',
      distanceMetres: '600',
      durationMinutes: 8,
      litStatus: 'documented_lit',
      startLocation: { lat: 13.0111, lng: 80.2318 },
      endLocation: { lat: 13.0091, lng: 80.2131 },
    },
  ];
  const geometry = [
    { lat: 13.0111, lng: 80.2358 },
    { lat: 13.0111, lng: 80.2318 },
    { lat: 13.0091, lng: 80.2131 },
  ];

  // Still near start -> remains on step 0
  const atStart = evaluateLiveWalkGuidance({
    currentPos: { lat: 13.0111, lng: 80.2355 },
    steps,
    geometry,
    destinationPos: { lat: 13.0091, lng: 80.2131 },
    currentStepIndex: 0,
    stationarySeconds: 0,
  });
  assert.equal(atStart.activeStepIndex, 0);
  assert.equal(atStart.isOffRoute, false);
  assert.equal(atStart.hasArrived, false);
  assert.equal(atStart.lookAheadHeading, 270);

  // Within 15m of step 0 end -> advances to step 1
  const atTurn = evaluateLiveWalkGuidance({
    currentPos: { lat: 13.0111, lng: 80.2319 },
    steps,
    geometry,
    destinationPos: { lat: 13.0091, lng: 80.2131 },
    currentStepIndex: 0,
    stationarySeconds: 0,
  });
  assert.equal(atTurn.activeStepIndex, 1);
  assert.equal(atTurn.activeStep?.instruction, 'Turn left toward Guindy Metro');
});

test('evaluateLiveWalkGuidance detects off-route, arrival, and prolonged stop thresholds', () => {
  const geometry = [
    { lat: 13.0111, lng: 80.2358 },
    { lat: 13.0091, lng: 80.2131 },
  ];

  const offRoute = evaluateLiveWalkGuidance({
    currentPos: { lat: 13.025, lng: 80.2358 },
    steps: [],
    geometry,
    destinationPos: { lat: 13.0091, lng: 80.2131 },
    currentStepIndex: 0,
    stationarySeconds: 300,
  });
  assert.equal(offRoute.isOffRoute, true);
  assert.equal(offRoute.isProlongedStop, true);
  assert.equal(offRoute.hasArrived, false);

  const arrived = evaluateLiveWalkGuidance({
    currentPos: { lat: 13.00915, lng: 80.21315 },
    steps: [],
    geometry,
    destinationPos: { lat: 13.0091, lng: 80.2131 },
    currentStepIndex: 0,
    stationarySeconds: 10,
  });
  assert.equal(arrived.hasArrived, true);
  assert.equal(arrived.isOffRoute, false);
  assert.equal(arrived.isProlongedStop, false);
});

test('extractGroundedMapsSources sanitizes unsafe URIs, deduplicates places, and collects review snippets', () => {
  assert.equal(isSafeHttpUri('https://maps.google.com/?cid=123'), true);
  assert.equal(isSafeHttpUri('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUri('data:text/html,hi'), false);
  assert.equal(isSafeHttpUri(''), false);

  const out = extractGroundedMapsSources([
    {
      maps: {
        title: 'Apollo Pharmacy Guindy',
        uri: 'https://maps.google.com/?cid=111',
        placeId: 'places/ChIJ123',
        placeAnswerSources: {
          reviewSnippets: [
            {
              content: 'Open 24 hours with bright frontage right on the main road.',
              googleMapsUri: 'https://maps.google.com/?cid=111&review=1',
            },
            {
              content: 'Open 24 hours with bright frontage right on the main road.', // duplicate
              googleMapsUri: 'https://maps.google.com/?cid=111&review=1',
            },
          ],
        },
      },
    },
    {
      maps: {
        title: 'Apollo Pharmacy Guindy Duplicate',
        uri: 'https://maps.google.com/?cid=111',
      },
    },
    {
      maps: {
        title: 'Malicious Link',
        uri: 'javascript:alert(1)',
      },
    },
  ]);

  assert.equal(out.places.length, 1);
  assert.equal(out.places[0].title, 'Apollo Pharmacy Guindy');
  assert.equal(out.places[0].placeId, 'places/ChIJ123');
  assert.equal(out.reviewSnippets.length, 1);
  assert.equal(out.reviewSnippets[0].uri, 'https://maps.google.com/?cid=111&review=1');
});

test('shouldAutoReroute enforces 30s cooldown, GPS active state, and arrival guard', () => {
  assert.equal(
    shouldAutoReroute({
      isOffRoute: true,
      hasArrived: false,
      gpsTrackingActive: true,
      lastRerouteAtMs: 0,
      nowMs: 60_000,
    }),
    true,
  );
  // Blocked during cooldown
  assert.equal(
    shouldAutoReroute({
      isOffRoute: true,
      hasArrived: false,
      gpsTrackingActive: true,
      lastRerouteAtMs: 50_000,
      nowMs: 60_000,
      cooldownMs: 30_000,
    }),
    false,
  );
  // Blocked when arrived or GPS inactive
  assert.equal(
    shouldAutoReroute({
      isOffRoute: true,
      hasArrived: true,
      gpsTrackingActive: true,
      lastRerouteAtMs: 0,
      nowMs: 60_000,
    }),
    false,
  );
});

test('guardian tracking URL parsing and WhatsApp/SMS alert builders sanitize inputs cleanly', () => {
  const validToken = 'AbCdEfGhIjKlMnOpQrStUvWx12345678';
  assert.equal(parseGuardianTrackParam(`?track=${validToken}`), validToken);
  assert.equal(parseGuardianTrackParam('?track=too-short'), null);
  assert.equal(parseGuardianTrackParam('?track=bad$chars!123456789012345678'), null);

  const trackUrl = buildGuardianTrackingUrl('https://nightmaps.in/', validToken);
  assert.equal(trackUrl, `https://nightmaps.in/?track=${validToken}`);

  assert.equal(sanitizePhoneForWhatsApp('98401 23456'), '919840123456');
  assert.equal(sanitizePhoneForWhatsApp('09840123456'), '919840123456');
  assert.equal(sanitizePhoneForWhatsApp('+91 98401-23456'), '919840123456');
  assert.equal(sanitizePhoneForWhatsApp(''), '');

  const msg = buildEmergencyAlertMessage({
    walkerLabel: 'Karthik',
    originLabel: 'Anna University',
    destinationLabel: 'Guindy Metro',
    coordinates: { lat: 13.0111, lng: 80.2358 },
    guardianTrackingUrl: trackUrl,
    reason: 'prolonged_stop',
  });
  assert.match(msg, /NIGHTMAPS SOS/);
  assert.match(msg, /13\.01110, 80\.23580/);
  assert.ok(msg.includes(trackUrl));

  const wa = buildWhatsAppAlertUrl('9840123456', msg);
  assert.ok(wa.startsWith('https://wa.me/919840123456?text='));
  const sms = buildSmsAlertUrl('+91 98401-23456', msg);
  assert.ok(sms.startsWith('sms:+919840123456?body='));
});

test('formatVoiceTurnInstruction outputs concise English and Tamil turn prompts', () => {
  const en = formatVoiceTurnInstruction({
    instruction: 'Turn left onto Sardar Patel Road',
    distanceMetres: '80',
    hasArrived: false,
    destinationLabel: 'Guindy Metro',
    lang: 'en',
  });
  assert.equal(en, 'In 80 metres, Turn left onto Sardar Patel Road');

  const ta = formatVoiceTurnInstruction({
    instruction: 'Turn left onto Sardar Patel Road',
    distanceMetres: '80',
    hasArrived: false,
    destinationLabel: 'Guindy Metro',
    lang: 'ta',
  });
  assert.match(ta, /80 மீட்டரில்/);
});

test('coalesceRouteSteps collapses consecutive micro-segments while preserving turns and warnings', () => {
  const raw: CommuterRouteStep[] = [
    { instruction: 'Start walking along Anna Salai', roadName: 'Anna Salai', distanceMetres: '120', durationMinutes: 2, litStatus: 'documented_lit', maneuver: 'depart' },
    { instruction: 'Continue onto Anna Salai', roadName: 'Anna Salai', distanceMetres: '20', durationMinutes: 1, litStatus: 'unknown', maneuver: 'continue' },
    { instruction: 'Continue along the mapped path', roadName: 'Mapped footpath / street', distanceMetres: '12', durationMinutes: 1, litStatus: 'unknown', maneuver: 'continue' },
    { instruction: 'Turn left onto Sardar Patel Road', roadName: 'Sardar Patel Road', distanceMetres: '300', durationMinutes: 4, litStatus: 'documented_lit', maneuver: 'turn-left' },
    { instruction: 'Continue onto Footbridge', roadName: 'Footbridge', distanceMetres: '50', durationMinutes: 1, litStatus: 'unlit', barrierWarning: 'Stairs ahead' },
    { instruction: 'Arrive at destination', roadName: 'Guindy Metro', distanceMetres: '0', durationMinutes: 1, litStatus: 'unknown', maneuver: 'arrive' },
  ];
  const merged = coalesceRouteSteps(raw);
  assert.equal(merged.length, 4);
  assert.equal(merged[0].distanceMetres, '152');
  assert.equal(getManeuverKind(merged[1].instruction, merged[1].maneuver), 'left');
  assert.equal(merged[2].barrierWarning, 'Stairs ahead');
  assert.equal(getManeuverKind(merged[3].instruction, merged[3].maneuver), 'arrive');
});

