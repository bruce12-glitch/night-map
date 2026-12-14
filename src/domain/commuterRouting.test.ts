import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessRouteAccessibility,
  classifyCommuterRoutes,
  evaluateLiveGpsProgress,
  findHomePlace,
  MAP_SCROLL_CONFIG,
  resolveAutoTheme,
  selectValidatedPickup,
  upsertHomePlace,
  type CommuterRouteCandidate,
  type ValidatedPickupCandidate,
} from './commuterRouting';
import {
  buildPlaceShareUrl,
  buildRouteShareUrl,
  parseSharedUrlParams,
} from './shareLinks';
import { TRANSLATIONS } from '../i18n/translations';
import {
  formatLocalizedDuration,
  getLocalizedAccessibilityInfo,
  getLocalizedLightingLabel,
  getLocalizedRouteChoiceShortLabel,
  getLocalizedSupportCountsLine,
  getLocalizedWhyRecommended,
} from '../i18n/routeLocalization';

const SAMPLE_PROVENANCE = {
  source: 'OpenStreetMap Pedestrian Routing (OSRM)',
  lastVerifiedUtc: '2026-03-01T00:00:00Z',
  reliability: 'verified_osm' as const,
};

test('classifyCommuterRoutes returns Balanced, Better-lit, and Fastest without unvalidated safety %', () => {
  const candidates: CommuterRouteCandidate[] = [
    {
      id: 'c-fast',
      geometry: [
        { lat: 13.0111, lng: 80.2358 },
        { lat: 13.0091, lng: 80.2131 },
      ],
      distanceMetres: '1400',
      durationSeconds: 900, // 15 min
      documentedLitMetres: '500',
      unlitMetres: '400',
      unknownLitMetres: '500',
      stepFreeFriendly: false,
      steps: [],
      nearbyPolice: [],
      nearbyHospitals: [],
      nearbyPharmacies: [],
      nearbyOpen24h: [],
      advisories: [],
      provenance: SAMPLE_PROVENANCE,
    },
    {
      id: 'c-lit',
      geometry: [
        { lat: 13.0111, lng: 80.2358 },
        { lat: 13.012, lng: 80.224 },
        { lat: 13.0091, lng: 80.2131 },
      ],
      distanceMetres: '1750',
      durationSeconds: 1200, // 20 min
      documentedLitMetres: '1600',
      unlitMetres: '0',
      unknownLitMetres: '150',
      stepFreeFriendly: true,
      steps: [],
      nearbyPolice: [],
      nearbyHospitals: [],
      nearbyPharmacies: [],
      nearbyOpen24h: [],
      advisories: [],
      provenance: SAMPLE_PROVENANCE,
    },
    {
      id: 'c-balanced',
      geometry: [
        { lat: 13.0111, lng: 80.2358 },
        { lat: 13.01, lng: 80.225 },
        { lat: 13.0091, lng: 80.2131 },
      ],
      distanceMetres: '1550',
      durationSeconds: 1020, // 17 min
      documentedLitMetres: '1200',
      unlitMetres: '50',
      unknownLitMetres: '300',
      stepFreeFriendly: true,
      steps: [],
      nearbyPolice: [
        {
          distanceMetres: '210',
          point: {
            id: 'p1',
            name: 'J-3 Guindy Police Station',
            category: 'police',
            address: 'GST Road',
            openHours: '24/7',
            position: { lat: 13.0089, lng: 80.2134 },
            provenance: SAMPLE_PROVENANCE,
          },
        },
      ],
      nearbyHospitals: [],
      nearbyPharmacies: [],
      nearbyOpen24h: [],
      advisories: [],
      provenance: SAMPLE_PROVENANCE,
    },
  ];

  const out = classifyCommuterRoutes(candidates);
  assert.equal(out.length, 3);
  const fastest = out.find((r) => r.choiceKey === 'fastest')!;
  const betterLit = out.find((r) => r.choiceKey === 'better_lit')!;
  const balanced = out.find((r) => r.choiceKey === 'balanced')!;

  assert.equal(fastest.durationMinutes, 15);
  assert.equal(betterLit.documentedLitMetres, '1600');
  assert.equal(betterLit.extraMinutesVsFastest, 5);
  assert.equal(balanced.supportCounts.police, 1);

  // Verify no unvalidated numerical safety percentages leak into any explanation text
  for (const r of out) {
    assert.ok(r.whyRecommended.length >= 1);
    for (const line of r.whyRecommended) {
      assert.equal(/safety.*\d+%|\d+\/100/i.test(line), false);
    }
  }
});

test('selectValidatedPickup picks nearest bay and never blindly defaults to index 0', () => {
  const bays: ValidatedPickupCandidate[] = [
    {
      id: 'far-bay',
      label: 'SRM Potheri Bay',
      address: 'Potheri',
      position: { lat: 12.8232, lng: 80.0414 },
      modes: ['auto', 'cab'],
      openHours: '24/7',
      provenance: SAMPLE_PROVENANCE,
    },
    {
      id: 'near-bay',
      label: 'Guindy Metro Forecourt',
      address: 'Guindy',
      position: { lat: 13.0091, lng: 80.2131 },
      modes: ['auto', 'cab'],
      openHours: '24/7',
      provenance: SAMPLE_PROVENANCE,
    },
  ];

  // User standing right near Guindy Metro (~120m away)
  const nearResult = selectValidatedPickup({ lat: 13.0098, lng: 80.2139 }, 'Guindy', bays);
  assert.equal(nearResult.recommendedPickup.id, 'near-bay');
  assert.equal(nearResult.requiresConfirmation, false);
  assert.equal(nearResult.useOriginDirectlyRecommended, false);

  // User standing far away in Chennai Central (~10 km from both bays) -> recommends direct pin instead of distant bay
  const farResult = selectValidatedPickup({ lat: 13.0827, lng: 80.2752 }, 'Chennai Central', bays);
  assert.equal(farResult.recommendedPickup.id, 'direct-origin-pin');
  assert.equal(farResult.useOriginDirectlyRecommended, true);
  assert.equal(farResult.requiresConfirmation, true);
});

test('resolveAutoTheme switches accurately on Asia/Kolkata sunset and sunrise', () => {
  // 21:30 IST = 16:00 UTC -> dark
  assert.equal(resolveAutoTheme(new Date('2026-03-01T16:00:00Z')), 'dark');
  // 04:00 IST = 22:30 UTC -> dark
  assert.equal(resolveAutoTheme(new Date('2026-03-01T22:30:00Z')), 'dark');
  // 11:30 IST = 06:00 UTC -> light
  assert.equal(resolveAutoTheme(new Date('2026-03-01T06:00:00Z')), 'light');
});

test('evaluateLiveGpsProgress detects arrival, off-route, and prolonged stop accurately', () => {
  const path = [
    { lat: 13.0111, lng: 80.2358 },
    { lat: 13.0111, lng: 80.225 },
  ];
  const dest = { lat: 13.0111, lng: 80.225 };

  const arrived = evaluateLiveGpsProgress({ lat: 13.0112, lng: 80.2251 }, path, dest, 10);
  assert.equal(arrived.hasArrived, true);
  assert.equal(arrived.isOffRoute, false);

  const offRoute = evaluateLiveGpsProgress({ lat: 13.0135, lng: 80.23 }, path, dest, 300);
  assert.equal(offRoute.isOffRoute, true);
  assert.equal(offRoute.isProlongedStop, true);
});

test('Tamil localization covers every English UI key', () => {
  const enKeys = Object.keys(TRANSLATIONS.en);
  for (const key of enKeys) {
    assert.ok(
      typeof TRANSLATIONS.ta[key] === 'string' && TRANSLATIONS.ta[key].trim().length > 0,
      `Missing Tamil translation for key: ${key}`,
    );
  }
});

test('MAP_SCROLL_CONFIG enforces reduced scroll sensitivity and gentle fractional zoom steps', () => {
  assert.ok(MAP_SCROLL_CONFIG.wheelPxPerZoomLevel >= 200);
  assert.ok(MAP_SCROLL_CONFIG.wheelDebounceTime >= 120);
  assert.ok(MAP_SCROLL_CONFIG.zoomDelta <= 0.5);
  assert.ok(MAP_SCROLL_CONFIG.zoomSnap <= 0.5);
});

test('findHomePlace and upsertHomePlace replace previous Home cleanly without duplicating', () => {
  const initial = [
    { id: 'w1', category: 'work', label: 'Office', address: 'Tidel Park', lat: 12.9896, lng: 80.2486 },
    { id: 'h1', category: 'home', label: 'Old Home', address: 'Guindy', lat: 13.01, lng: 80.22 },
  ];
  assert.equal(findHomePlace(initial)?.id, 'h1');

  const updated = upsertHomePlace(initial, {
    id: 'h2',
    category: 'home',
    label: 'Adyar Home',
    address: 'Gandhi Nagar, Adyar',
    lat: 13.0067,
    lng: 80.2565,
  });

  assert.equal(updated.length, 2);
  assert.equal(findHomePlace(updated)?.id, 'h2');
  assert.equal(findHomePlace(updated)?.label, 'Adyar Home');
  assert.ok(updated.some((p) => p.id === 'w1'));
});

test('shareLinks round-trips place and route URLs and rejects invalid coordinates', () => {
  const placeUrl = buildPlaceShareUrl('https://nightmaps.chennai.app/', {
    name: 'Anna University CEG Hostels',
    address: 'Kotturpuram, Chennai 600025',
    lat: 13.0156,
    lng: 80.2392,
    category: 'hostel',
    phone: '044-22358405',
    openHours: '24/7 Guarded Hostel Gate',
  });
  const parsedPlace = parseSharedUrlParams(new URL(placeUrl).search);
  assert.equal(parsedPlace?.kind, 'place');
  if (parsedPlace?.kind === 'place') {
    assert.equal(parsedPlace.place.name, 'Anna University CEG Hostels');
    assert.equal(parsedPlace.place.lat, 13.0156);
    assert.equal(parsedPlace.place.lng, 80.2392);
    assert.equal(parsedPlace.place.phone, '044-22358405');
  }

  const routeUrl = buildRouteShareUrl('https://nightmaps.chennai.app/', {
    originLabel: 'Anna University Main Gate',
    origin: { lat: 13.0111, lng: 80.2358 },
    destinationLabel: 'Guindy Metro Station',
    destination: { lat: 13.0091, lng: 80.2131 },
    choice: 'balanced',
    preferStepFree: true,
  });
  const parsedRoute = parseSharedUrlParams(new URL(routeUrl).search);
  assert.equal(parsedRoute?.kind, 'route');
  if (parsedRoute?.kind === 'route') {
    assert.equal(parsedRoute.route.originLabel, 'Anna University Main Gate');
    assert.equal(parsedRoute.route.destinationLabel, 'Guindy Metro Station');
    assert.equal(parsedRoute.route.choice, 'balanced');
    assert.equal(parsedRoute.route.preferStepFree, true);
  }

  assert.throws(() =>
    buildPlaceShareUrl('https://nightmaps.chennai.app/', { name: 'Bad', lat: 999, lng: 80 }),
  );
  assert.equal(parseSharedUrlParams('?share=place&name=Bad&lat=95&lng=80'), null);
  assert.equal(parseSharedUrlParams('?share=route&from=A&to=B&olat=NaN&olng=80&dlat=13&dlng=80'), null);
});

test('assessRouteAccessibility distinguishes verified step-free, stairs barrier, and offline fallback', () => {
  const verified = assessRouteAccessibility(
    [
      {
        instruction: 'Walk along Sardar Patel Road',
        roadName: 'Sardar Patel Road',
        distanceMetres: '450',
        durationMinutes: 6,
        litStatus: 'documented_lit',
      },
    ],
    3,
    0,
    false,
  );
  assert.equal(verified.status, 'verified_step_free');
  assert.equal(verified.barrierWarnings.length, 0);

  const stairs = assessRouteAccessibility(
    [
      {
        instruction: 'Cross Guindy Pedestrian Footbridge',
        roadName: 'Guindy Footbridge',
        distanceMetres: '120',
        durationMinutes: 2,
        litStatus: 'documented_lit',
      },
    ],
    1,
    1,
    false,
  );
  assert.equal(stairs.status, 'caution_stairs_or_barriers');
  assert.ok(stairs.barrierWarnings.length >= 1);

  const offline = assessRouteAccessibility([], 0, 0, true);
  assert.equal(offline.status, 'insufficient_data');
});

test('classifyCommuterRoutes prioritises verified step-free route when preferStepFree is enabled', () => {
  const stairShortcut: CommuterRouteCandidate = {
    id: 'c-stairs',
    geometry: [
      { lat: 13.0111, lng: 80.2358 },
      { lat: 13.0091, lng: 80.2131 },
    ],
    distanceMetres: '1200',
    durationSeconds: 780,
    documentedLitMetres: '1100',
    unlitMetres: '0',
    unknownLitMetres: '100',
    stepFreeFriendly: false,
    accessibility: {
      status: 'caution_stairs_or_barriers',
      label: 'Stairs or subway noted',
      summary: 'Footbridge stairs detected.',
      barrierWarnings: ['Mapped stairs along Footbridge'],
      stepFreeEvidenceCount: 0,
    },
    steps: [],
    nearbyPolice: [],
    nearbyHospitals: [],
    nearbyPharmacies: [],
    nearbyOpen24h: [],
    advisories: [],
    provenance: SAMPLE_PROVENANCE,
  };

  const stepFreeArterial: CommuterRouteCandidate = {
    id: 'c-stepfree',
    geometry: [
      { lat: 13.0111, lng: 80.2358 },
      { lat: 13.0105, lng: 80.224 },
      { lat: 13.0091, lng: 80.2131 },
    ],
    distanceMetres: '1480',
    durationSeconds: 960,
    documentedLitMetres: '1250',
    unlitMetres: '0',
    unknownLitMetres: '230',
    stepFreeFriendly: true,
    accessibility: {
      status: 'verified_step_free',
      label: 'Step-free data available',
      summary: 'OSM wheelchair=yes verified along arterial.',
      barrierWarnings: [],
      stepFreeEvidenceCount: 3,
    },
    steps: [],
    nearbyPolice: [],
    nearbyHospitals: [],
    nearbyPharmacies: [],
    nearbyOpen24h: [],
    advisories: [],
    provenance: SAMPLE_PROVENANCE,
  };

  const routes = classifyCommuterRoutes([stairShortcut, stepFreeArterial], { preferStepFree: true });
  const balanced = routes.find((r) => r.choiceKey === 'balanced')!;
  assert.equal(balanced.shortLabel, 'Step-free');
  assert.equal(balanced.stepFreeFriendly, true);
  assert.equal(balanced.accessibility.status, 'verified_step_free');
});

test('whyRecommended aligns 24h and pharmacy support totals and routeLocalization renders full Tamil copy', () => {
  const candidate: CommuterRouteCandidate = {
    id: 'c-support',
    geometry: [
      { lat: 13.0111, lng: 80.2358 },
      { lat: 13.0091, lng: 80.2131 },
    ],
    distanceMetres: '1600',
    durationSeconds: 1080,
    documentedLitMetres: '1400',
    unlitMetres: '0',
    unknownLitMetres: '200',
    stepFreeFriendly: true,
    steps: [],
    nearbyPolice: [
      {
        distanceMetres: '180',
        point: {
          id: 'p1',
          name: 'Guindy Police',
          category: 'police',
          address: 'GST Rd',
          openHours: '24/7',
          position: { lat: 13.009, lng: 80.213 },
          provenance: SAMPLE_PROVENANCE,
        },
      },
    ],
    nearbyHospitals: [],
    nearbyPharmacies: [
      {
        distanceMetres: '140',
        point: {
          id: 'rx1',
          name: 'MedPlus 24x7',
          category: 'pharmacy',
          address: 'Guindy',
          openHours: '24/7',
          position: { lat: 13.01, lng: 80.22 },
          provenance: SAMPLE_PROVENANCE,
        },
      },
    ],
    nearbyOpen24h: [
      {
        distanceMetres: '210',
        point: {
          id: 'o1',
          name: 'Guindy 24h Tea',
          category: 'open_24h',
          address: 'Guindy',
          openHours: '24/7',
          position: { lat: 13.01, lng: 80.221 },
          provenance: SAMPLE_PROVENANCE,
        },
      },
    ],
    advisories: [],
    provenance: SAMPLE_PROVENANCE,
  };

  const routes = classifyCommuterRoutes([candidate]);
  const balanced = routes.find((r) => r.choiceKey === 'balanced')!;
  assert.equal(balanced.supportCounts.open24h + balanced.supportCounts.pharmacies, 2);
  assert.ok(balanced.whyRecommended.some((line) => line.includes('2 24h / pharmacy support point(s)')));

  assert.equal(getLocalizedRouteChoiceShortLabel('ta', 'balanced', false), 'சமநிலை');
  assert.equal(getLocalizedRouteChoiceShortLabel('ta', 'better_lit', false), 'விளக்கு வழி');
  assert.equal(getLocalizedRouteChoiceShortLabel('ta', 'fastest', false), 'விரைவு');
  assert.equal(formatLocalizedDuration('ta', balanced.durationMinutes), `${balanced.durationMinutes} நிமி`);
  assert.equal(getLocalizedLightingLabel('ta', 'well_documented'), 'நல்ல தெருவிளக்கு வசதி');
  assert.ok(getLocalizedAccessibilityInfo('ta', balanced.accessibility, true).label.length > 0);
  const taCounts = getLocalizedSupportCountsLine('ta', balanced.supportCounts);
  assert.ok(taCounts.includes('காவல்') && taCounts.includes('2 24மணி / மருந்தகம்'));
  const taReasons = getLocalizedWhyRecommended('ta', balanced, false);
  assert.ok(taReasons.some((line) => line.includes('2 24மணி / மருந்தக உதவி மையங்கள்')));
});

test('parseSharedUrlParams rejects missing/blank coords and classifyCommuterRoutes preserves honest lighting & accessibility', () => {
  assert.equal(parseSharedUrlParams('?share=place&name=Adyar'), null);
  assert.equal(parseSharedUrlParams('?share=place&name=Adyar&lat=&lng='), null);
  assert.equal(parseSharedUrlParams('?share=route&from=A&to=B'), null);
  assert.equal(parseSharedUrlParams('?share=route&from=A&to=B&olat=%20&olng=80&dlat=13&dlng=80'), null);

  // If fastest route has all lighting while slower alternatives are 0% lit, better_lit must not recommend a 0% lit path
  const litFast: CommuterRouteCandidate = {
    id: 'c-fast-lit',
    geometry: [
      { lat: 13.01, lng: 80.23 },
      { lat: 13.009, lng: 80.213 },
    ],
    distanceMetres: '1400',
    durationSeconds: 900,
    documentedLitMetres: '1300',
    unlitMetres: '0',
    unknownLitMetres: '100',
    stepFreeFriendly: false,
    steps: [],
    nearbyPolice: [],
    nearbyHospitals: [],
    nearbyPharmacies: [],
    nearbyOpen24h: [],
    advisories: [],
    provenance: SAMPLE_PROVENANCE,
  };
  const darkSlow: CommuterRouteCandidate = {
    ...litFast,
    id: 'c-slow-dark',
    durationSeconds: 1300,
    documentedLitMetres: '0',
    unknownLitMetres: '1400',
  };
  const routes = classifyCommuterRoutes([litFast, darkSlow]);
  const betterLit = routes.find((r) => r.choiceKey === 'better_lit')!;
  const fastest = routes.find((r) => r.choiceKey === 'fastest')!;
  assert.equal(betterLit.documentedLitMetres, '1300');
  // Without mapped stairs or explicit accessibility, never fabricate caution_stairs_or_barriers
  assert.notEqual(fastest.accessibility.status, 'caution_stairs_or_barriers');
});
