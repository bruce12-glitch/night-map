import Decimal from 'decimal.js';
import { getChennaiTwilightState } from './twilight';
import type { LatLng } from './types';

Decimal.set({ rounding: Decimal.ROUND_HALF_EVEN });

export type DataReliability =
  | 'official'
  | 'verified_osm'
  | 'live_sensor'
  | 'community_verified'
  | 'estimated';

export interface DataProvenance {
  source: string;
  lastVerifiedUtc: string;
  reliability: DataReliability;
  note?: string;
}

export type CommuterRouteChoice = 'fastest' | 'better_lit' | 'balanced';

export type NearbyCategory =
  | 'police'
  | 'hospital'
  | 'pharmacy'
  | 'open_24h'
  | 'transit_hub'
  | 'road_closure'
  | 'atm'
  | 'food'
  | 'hostel'
  | 'campus_gate';

export interface NearbyInfrastructurePoint {
  id: string;
  name: string;
  tamilName?: string;
  category: NearbyCategory;
  address: string;
  phone?: string;
  openHours: string;
  stepFreeEntry?: boolean | null;
  accessibilityNote?: string;
  position: LatLng;
  provenance: DataProvenance;
}

export interface WeatherAdvisory {
  temperatureC: number;
  rainMmPerHour: number;
  precipProbabilityPct: number;
  weatherLabel: string;
  floodRisk: 'none' | 'watch' | 'high';
  advisoryText: string;
  provenance: DataProvenance;
}

export interface RouteAdvisoryItem {
  id: string;
  title: string;
  category: 'lighting' | 'road_closure' | 'flooding' | 'community_report' | 'weather';
  severity: 'info' | 'caution' | 'alert';
  provenance: DataProvenance;
}

export type StepFreeStatus =
  | 'verified_step_free'
  | 'likely_step_free'
  | 'caution_stairs_or_barriers'
  | 'insufficient_data';

export interface RouteAccessibilityInfo {
  status: StepFreeStatus;
  label: string;
  summary: string;
  barrierWarnings: string[];
  stepFreeEvidenceCount: number;
}

export interface CommuterRouteStep {
  instruction: string;
  roadName: string;
  distanceMetres: string;
  durationMinutes: number;
  litStatus: 'documented_lit' | 'unlit' | 'unknown';
  barrierWarning?: string;
  startLocation?: LatLng;
  endLocation?: LatLng;
  maneuver?: string;
}

export interface CommuterRouteCandidate {
  id: string;
  geometry: LatLng[];
  distanceMetres: string;
  durationSeconds: number;
  documentedLitMetres: string;
  unlitMetres: string;
  unknownLitMetres: string;
  stepFreeFriendly: boolean;
  accessibility?: RouteAccessibilityInfo;
  steps: CommuterRouteStep[];
  nearbyPolice: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }>;
  nearbyHospitals: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }>;
  nearbyPharmacies: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }>;
  nearbyOpen24h: Array<{ point: NearbyInfrastructurePoint; distanceMetres: string }>;
  advisories: RouteAdvisoryItem[];
  provenance: DataProvenance;
}

export interface CommuterRouteRecommendation {
  choiceKey: CommuterRouteChoice;
  title: string;
  shortLabel: string;
  summary: string;
  whyRecommended: string[];
  distanceMetres: string;
  durationMinutes: number;
  extraMinutesVsFastest: number;
  lightingStatus: 'well_documented' | 'partially_documented' | 'limited_data';
  lightingSummary: string;
  documentedLitMetres: string;
  unverifiedLitMetres: string;
  stepFreeFriendly: boolean;
  accessibility: RouteAccessibilityInfo;
  supportCounts: {
    police: number;
    hospitals: number;
    pharmacies: number;
    open24h: number;
    nearestPoliceMetres: string | null;
    nearestHospitalMetres: string | null;
  };
  advisories: RouteAdvisoryItem[];
  steps: CommuterRouteStep[];
  geometry: LatLng[];
  provenance: DataProvenance;
}

export interface ValidatedPickupCandidate {
  id: string;
  label: string;
  address: string;
  position: LatLng;
  modes: Array<'auto' | 'cab' | 'bike'>;
  openHours: string;
  provenance: DataProvenance;
}

export interface PickupValidationResult {
  recommendedPickup: ValidatedPickupCandidate;
  distanceMetres: string;
  walkMinutes: number;
  requiresConfirmation: boolean;
  useOriginDirectlyRecommended: boolean;
  warningMessage: string | null;
  alternatives: Array<{
    pickup: ValidatedPickupCandidate;
    distanceMetres: string;
    walkMinutes: number;
  }>;
}

/**
 * Compute geodesic Haversine distance in metres using Decimal.js (ROUND_HALF_EVEN).
 */
export function haversineMetres(a: LatLng, b: LatLng): Decimal {
  const R = new Decimal(6371000);
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(Math.min(1, h)), Math.sqrt(Math.max(0, 1 - h)));
  return R.times(new Decimal(c)).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN);
}

/**
 * Shortest distance in metres from a point to a polyline geometry.
 */
export function distanceToPolylineMetres(point: LatLng, polyline: LatLng[]): Decimal {
  if (polyline.length === 0) return new Decimal(0);
  if (polyline.length === 1) return haversineMetres(point, polyline[0]);

  let minDist: Decimal | null = null;
  for (let i = 0; i < polyline.length - 1; i++) {
    const p1 = polyline[i];
    const p2 = polyline[i + 1];
    // Project onto segment in local equirectangular approximation for speed, then measure exact haversine
    const dx = p2.lng - p1.lng;
    const dy = p2.lat - p1.lat;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, ((point.lng - p1.lng) * dx + (point.lat - p1.lat) * dy) / lenSq));
    }
    const proj: LatLng = {
      lat: p1.lat + t * dy,
      lng: p1.lng + t * dx,
    };
    const d = haversineMetres(point, proj);
    if (!minDist || d.lt(minDist)) {
      minDist = d;
    }
  }
  return minDist ?? new Decimal(0);
}

/**
 * Automatic night/day theme resolver using Asia/Kolkata (IST = UTC+05:30).
 * After dark: 18:15 to 05:59 IST -> 'dark'; Daylight: 06:00 to 18:14 IST -> 'light'.
 */
export function resolveAutoTheme(now: Date = new Date()): 'dark' | 'light' {
  return getChennaiTwilightState(now).theme;
}

function formatDistanceHuman(metresStr: string): string {
  const d = new Decimal(metresStr);
  if (d.gte(1000)) {
    return `${d.div(1000).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN).toFixed(2)} km`;
  }
  return `${d.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0)} m`;
}

function classifyLighting(
  totalMetresStr: string,
  documentedLitStr: string,
  unlitStr: string,
): { status: 'well_documented' | 'partially_documented' | 'limited_data'; summary: string } {
  const total = Decimal.max(new Decimal(totalMetresStr), new Decimal(1));
  const lit = new Decimal(documentedLitStr);
  const unlit = new Decimal(unlitStr);
  const litRatio = lit.div(total);
  const knownRatio = lit.plus(unlit).div(total);

  if (litRatio.gte(new Decimal('0.65'))) {
    return {
      status: 'well_documented',
      summary: `${formatDistanceHuman(documentedLitStr)} along documented lit streets`,
    };
  }
  if (litRatio.gte(new Decimal('0.30')) || (knownRatio.gte(new Decimal('0.50')) && litRatio.gt(0))) {
    return {
      status: 'partially_documented',
      summary: `${formatDistanceHuman(documentedLitStr)} documented lit; remaining stretches unverified`,
    };
  }
  if (unlit.gt(0) && unlit.div(total).gte(new Decimal('0.50'))) {
    return {
      status: 'limited_data',
      summary: `${formatDistanceHuman(unlitStr)} marked unlit on OpenStreetMap along stretches of this corridor`,
    };
  }
  return {
    status: 'limited_data',
    summary: 'Limited streetlight records on OpenStreetMap for parts of this path',
  };
}

/**
 * Evaluates honest step-free accessibility from mapped steps and OpenStreetMap evidence.
 * Explicitly distinguishes verified step-free evidence, likely step-free arterial routes,
 * known stairs/footbridge barriers, and insufficient data.
 */
export function assessRouteAccessibility(
  steps: CommuterRouteStep[],
  stepFreeEvidenceCount = 0,
  knownStepsBarrierCount = 0,
  isEstimatedFallback = false,
): RouteAccessibilityInfo {
  const barrierWarnings: string[] = [];
  for (const st of steps) {
    if (st.barrierWarning) {
      barrierWarnings.push(st.barrierWarning);
    } else if (/(footbridge|stairs|step\b|steps\b|overpass|subway|pedestrian bridge)/i.test(`${st.roadName} ${st.instruction}`)) {
      barrierWarnings.push(`Possible stairs or grade change near ${st.roadName}`);
    }
  }
  if (knownStepsBarrierCount > 0 && barrierWarnings.length === 0) {
    barrierWarnings.push(`${knownStepsBarrierCount} mapped stairway/step segment(s) detected on OpenStreetMap near this corridor.`);
  }

  if (barrierWarnings.length > 0) {
    return {
      status: 'caution_stairs_or_barriers',
      label: 'Stairs or subway noted',
      summary: 'Mapped stairs, footbridge, or subway crossing detected along part of this path.',
      barrierWarnings: Array.from(new Set(barrierWarnings)).slice(0, 4),
      stepFreeEvidenceCount,
    };
  }

  if (isEstimatedFallback) {
    return {
      status: 'insufficient_data',
      label: 'Limited step-free data',
      summary: 'Offline route estimate — verify curb ramps and footpath continuity on the ground.',
      barrierWarnings: [],
      stepFreeEvidenceCount: 0,
    };
  }

  if (stepFreeEvidenceCount >= 2) {
    return {
      status: 'verified_step_free',
      label: 'Step-free data available',
      summary: `No mapped stairs detected and ${stepFreeEvidenceCount} OpenStreetMap wheelchair/step-free segments verified along this corridor.`,
      barrierWarnings: [],
      stepFreeEvidenceCount,
    };
  }

  const hasMappedMajorStreets = steps.some((s) =>
    /(salai|road|rd\b|avenue|ave\b|main|high road|bypass)/i.test(s.roadName),
  );
  if (hasMappedMajorStreets && steps.length > 0) {
    return {
      status: 'likely_step_free',
      label: 'No mapped stairs',
      summary: 'Follows level main streets without mapped stairs; individual kerb cuts may still vary.',
      barrierWarnings: [],
      stepFreeEvidenceCount,
    };
  }

  return {
    status: 'insufficient_data',
    label: 'Limited step-free data',
    summary: 'OpenStreetMap lacks full kerb and surface tags for parts of this path.',
    barrierWarnings: [],
    stepFreeEvidenceCount,
  };
}

function buildRecommendation(
  choiceKey: CommuterRouteChoice,
  candidate: CommuterRouteCandidate,
  fastestMinutes: number,
  preferStepFree = false,
): CommuterRouteRecommendation {
  const durationMinutes = Math.max(
    1,
    new Decimal(candidate.durationSeconds).div(60).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber(),
  );
  const extraMinutesVsFastest = Math.max(0, durationMinutes - fastestMinutes);
  const lighting = classifyLighting(
    candidate.distanceMetres,
    candidate.documentedLitMetres,
    candidate.unlitMetres,
  );
  const unverifiedLitMetres = Decimal.max(
    new Decimal(0),
    new Decimal(candidate.distanceMetres).minus(new Decimal(candidate.documentedLitMetres)),
  )
    .toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN)
    .toFixed(0);

  const accessibility: RouteAccessibilityInfo =
    candidate.accessibility ??
    assessRouteAccessibility(
      candidate.steps,
      candidate.stepFreeFriendly ? 1 : 0,
      0,
      candidate.provenance.reliability === 'estimated',
    );

  const nearestPoliceMetres =
    candidate.nearbyPolice.length > 0 ? candidate.nearbyPolice[0].distanceMetres : null;
  const nearestHospitalMetres =
    candidate.nearbyHospitals.length > 0 ? candidate.nearbyHospitals[0].distanceMetres : null;

  const whyRecommended: string[] = [];

  if (choiceKey === 'fastest') {
    whyRecommended.push(`Shortest walking time (${durationMinutes} min, ${formatDistanceHuman(candidate.distanceMetres)}).`);
  } else if (choiceKey === 'better_lit') {
    whyRecommended.push(
      `Prioritises streets with documented lighting (${formatDistanceHuman(candidate.documentedLitMetres)} marked lit).`,
    );
    if (extraMinutesVsFastest > 0) {
      whyRecommended.push(`Adds ${extraMinutesVsFastest} min compared with the fastest walk.`);
    } else {
      whyRecommended.push('Matches the fastest walking time with better lighting coverage.');
    }
  } else {
    whyRecommended.push(
      preferStepFree
        ? `Prioritises step-free accessibility (${accessibility.label}) alongside walking time (${durationMinutes} min) and nearby assistance.`
        : `Balances walking time (${durationMinutes} min), step-free footpath continuity, and nearby assistance.`,
    );
  }

  if (candidate.nearbyPolice.length > 0 && nearestPoliceMetres) {
    whyRecommended.push(
      `Passes within ${formatDistanceHuman(nearestPoliceMetres)} of ${candidate.nearbyPolice[0].point.name}.`,
    );
  }
  if (candidate.nearbyHospitals.length > 0 && nearestHospitalMetres) {
    whyRecommended.push(
      `${candidate.nearbyHospitals.length} hospital/emergency point(s) nearby (nearest ${formatDistanceHuman(nearestHospitalMetres)}).`,
    );
  }
  const support24hCount = candidate.nearbyOpen24h.length + candidate.nearbyPharmacies.length;
  if (support24hCount > 0) {
    if (candidate.nearbyOpen24h.length > 0 && candidate.nearbyPharmacies.length > 0) {
      whyRecommended.push(
        `${support24hCount} 24h / pharmacy support point(s) along the corridor (${candidate.nearbyOpen24h.length} 24-hour spot(s), ${candidate.nearbyPharmacies.length} pharmacy/pharmacies).`,
      );
    } else if (candidate.nearbyOpen24h.length > 0) {
      whyRecommended.push(
        `${candidate.nearbyOpen24h.length} verified 24-hour establishment(s) along the corridor.`,
      );
    } else {
      whyRecommended.push(
        `${candidate.nearbyPharmacies.length} pharmacy point(s) along the corridor.`,
      );
    }
  }
  if (accessibility.status === 'verified_step_free' || accessibility.status === 'likely_step_free') {
    whyRecommended.push(accessibility.summary);
  } else if (accessibility.status === 'caution_stairs_or_barriers') {
    whyRecommended.push(`Accessibility note: ${accessibility.summary}`);
  }
  if (candidate.advisories.length > 0) {
    whyRecommended.push(`${candidate.advisories.length} active weather or community condition advisory to review.`);
  }

  const titles: Record<CommuterRouteChoice, { title: string; shortLabel: string; summary: string }> = {
    fastest: {
      title: 'Fastest route',
      shortLabel: 'Fastest',
      summary: 'Minimum walking time on mapped footpaths and roads.',
    },
    better_lit: {
      title: 'Better-lit route',
      shortLabel: 'Better-lit',
      summary: 'Prioritises documented streetlighting coverage along main roads.',
    },
    balanced: {
      title: preferStepFree ? 'Accessible balanced route' : 'Balanced route',
      shortLabel: preferStepFree ? 'Step-free' : 'Balanced',
      summary: preferStepFree
        ? 'Prioritises step-free mapped paths, lighting coverage, and nearby assistance.'
        : 'Balances distance, accessibility, nearby assistance, and current conditions.',
    },
  };

  return {
    choiceKey,
    title: titles[choiceKey].title,
    shortLabel: titles[choiceKey].shortLabel,
    summary: titles[choiceKey].summary,
    whyRecommended,
    distanceMetres: new Decimal(candidate.distanceMetres)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN)
      .toFixed(0),
    durationMinutes,
    extraMinutesVsFastest,
    lightingStatus: lighting.status,
    lightingSummary: lighting.summary,
    documentedLitMetres: new Decimal(candidate.documentedLitMetres)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN)
      .toFixed(0),
    unverifiedLitMetres,
    stepFreeFriendly:
      accessibility.status === 'verified_step_free' || accessibility.status === 'likely_step_free',
    accessibility,
    supportCounts: {
      police: candidate.nearbyPolice.length,
      hospitals: candidate.nearbyHospitals.length,
      pharmacies: candidate.nearbyPharmacies.length,
      open24h: candidate.nearbyOpen24h.length,
      nearestPoliceMetres,
      nearestHospitalMetres,
    },
    advisories: candidate.advisories,
    steps: candidate.steps,
    geometry: candidate.geometry,
    provenance: candidate.provenance,
  };
}

/**
 * Classifies real pedestrian route candidates into three meaningful, explainable choices:
 * 1. Balanced (or Step-free prioritised when preferStepFree is enabled)
 * 2. Better-lit route (highest documented streetlight coverage ratio)
 * 3. Fastest route (minimum walking time)
 *
 * Strictly avoids unvalidated numerical safety percentages.
 */
export function classifyCommuterRoutes(
  candidates: CommuterRouteCandidate[],
  options: { preferStepFree?: boolean; lightingWeight?: number; open24hWeight?: number } = {},
): CommuterRouteRecommendation[] {
  if (candidates.length === 0) return [];
  const preferStepFree = Boolean(options.preferStepFree);
  const lightingBoost =
    typeof options.lightingWeight === 'number' && Number.isFinite(options.lightingWeight)
      ? Math.max(0, Math.min(1, options.lightingWeight))
      : 0;
  const supportBoost =
    typeof options.open24hWeight === 'number' && Number.isFinite(options.open24hWeight)
      ? Math.max(1, Math.min(2, options.open24hWeight))
      : 1;

  const byFastest = [...candidates].sort((a, b) => a.durationSeconds - b.durationSeconds);
  const fastest = byFastest[0];
  const fastestMinutes = Math.max(
    1,
    new Decimal(fastest.durationSeconds).div(60).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber(),
  );

  // Choose better-lit candidate by highest documented lit ratio, tie-breaking by documented lit metres then time
  const litRatioOf = (c: CommuterRouteCandidate) =>
    new Decimal(c.documentedLitMetres).div(Decimal.max(new Decimal(c.distanceMetres), 1));

  const byLit = [...candidates].sort((a, b) => {
    const ratioA = litRatioOf(a);
    const ratioB = litRatioOf(b);
    if (!ratioA.eq(ratioB)) return ratioB.comparedTo(ratioA);
    const litDiff = new Decimal(b.documentedLitMetres).comparedTo(new Decimal(a.documentedLitMetres));
    if (litDiff !== 0) return litDiff;
    return a.durationSeconds - b.durationSeconds;
  });
  const topLit = byLit[0];
  const nonFastestLit = byLit.find((c) => c.id !== fastest.id);
  // Only promote an alternative non-fastest route when it genuinely has strong lighting relative to topLit
  const betterLit =
    nonFastestLit &&
    new Decimal(nonFastestLit.documentedLitMetres).gt(0) &&
    litRatioOf(nonFastestLit).gte(litRatioOf(topLit).times('0.9'))
      ? nonFastestLit
      : topLit;

  // Choose balanced candidate using transparent multi-factor rank (internal ordering only, never exposed as a % score)
  const rankBalanced = (c: CommuterRouteCandidate): Decimal => {
    const extraTimeRatio = new Decimal(c.durationSeconds)
      .minus(fastest.durationSeconds)
      .div(Decimal.max(new Decimal(fastest.durationSeconds), 60));
    const litRatio = new Decimal(c.documentedLitMetres).div(Decimal.max(new Decimal(c.distanceMetres), 1));
    const supportCount =
      c.nearbyPolice.length * 2 +
      c.nearbyHospitals.length * 2 +
      c.nearbyPharmacies.length +
      c.nearbyOpen24h.length * supportBoost;
    const alertCount = c.advisories.filter((a) => a.severity === 'alert').length;

    const accStatus = c.accessibility?.status;
    let stepFreeWeight = c.stepFreeFriendly ? new Decimal('0.35') : new Decimal('0');
    if (preferStepFree) {
      if (accStatus === 'verified_step_free') stepFreeWeight = new Decimal('4.0');
      else if (accStatus === 'likely_step_free' || c.stepFreeFriendly) stepFreeWeight = new Decimal('2.4');
      else if (accStatus === 'caution_stairs_or_barriers') stepFreeWeight = new Decimal('-3.5');
    }

    const litMultiplier = new Decimal('1.5').plus(new Decimal(lightingBoost).times('1.4'));
    return litRatio
      .times(litMultiplier)
      .plus(new Decimal(Math.min(supportCount, 12)).times('0.12'))
      .plus(stepFreeWeight)
      .minus(extraTimeRatio.times(preferStepFree ? '0.55' : '0.9'))
      .minus(new Decimal(alertCount).times('1.2'));
  };

  const byBalanced = [...candidates].sort((a, b) => rankBalanced(b).comparedTo(rankBalanced(a)));
  const altBalanced =
    byBalanced.find((c) => c.id !== fastest.id && c.id !== betterLit.id) ??
    byBalanced.find((c) => c.id !== fastest.id) ??
    byBalanced[0];
  const balanced = preferStepFree
    ? byBalanced[0]
    : rankBalanced(byBalanced[0]).minus(rankBalanced(altBalanced)).gt('0.6')
      ? byBalanced[0]
      : altBalanced;

  return [
    buildRecommendation('balanced', balanced, fastestMinutes, preferStepFree),
    buildRecommendation('better_lit', betterLit, fastestMinutes, preferStepFree),
    buildRecommendation('fastest', fastest, fastestMinutes, preferStepFree),
  ];
}

/**
 * Validates and selects the nearest verified pickup point to the user's actual origin.
 * Eliminates the critical bug where the Ride screen blindly defaulted to the first bay in a list.
 */
export function selectValidatedPickup(
  originPos: LatLng,
  originLabel: string,
  candidates: ValidatedPickupCandidate[],
): PickupValidationResult {
  const directOriginFallback: ValidatedPickupCandidate = {
    id: 'direct-origin-pin',
    label: originLabel || 'Your current location',
    address: originLabel || `${originPos.lat.toFixed(5)}, ${originPos.lng.toFixed(5)}`,
    position: originPos,
    modes: ['auto', 'cab', 'bike'],
    openHours: '24/7 street pickup (verify safe curb before boarding)',
    provenance: {
      source: 'User selected origin / device GPS',
      lastVerifiedUtc: new Date().toISOString(),
      reliability: 'live_sensor',
    },
  };

  if (candidates.length === 0) {
    return {
      recommendedPickup: directOriginFallback,
      distanceMetres: '0',
      walkMinutes: 0,
      requiresConfirmation: false,
      useOriginDirectlyRecommended: true,
      warningMessage: 'No mapped pickup bay nearby. Using your selected location directly for ride pickup.',
      alternatives: [],
    };
  }

  const scored = candidates
    .map((pickup) => {
      const dist = haversineMetres(originPos, pickup.position);
      const walkMinutes = Math.max(
        1,
        dist.div(new Decimal(75)).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber(),
      );
      return {
        pickup,
        dist,
        distanceMetres: dist.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
        walkMinutes,
      };
    })
    .sort((a, b) => a.dist.comparedTo(b.dist));

  const nearest = scored[0];
  const requiresConfirmation = nearest.dist.gt(new Decimal(500));
  const useOriginDirectlyRecommended = nearest.dist.gt(new Decimal(1500));

  let warningMessage: string | null = null;
  if (useOriginDirectlyRecommended) {
    warningMessage = `Nearest verified pickup bay (${nearest.pickup.label}) is ${formatDistanceHuman(nearest.distanceMetres)} away. We recommend setting pickup at your exact current location instead.`;
  } else if (requiresConfirmation) {
    warningMessage = `${nearest.pickup.label} is ${formatDistanceHuman(nearest.distanceMetres)} (${nearest.walkMinutes} min walk) from your start point. Confirm this pickup before opening your ride app.`;
  }

  return {
    recommendedPickup: useOriginDirectlyRecommended ? directOriginFallback : nearest.pickup,
    distanceMetres: useOriginDirectlyRecommended ? '0' : nearest.distanceMetres,
    walkMinutes: useOriginDirectlyRecommended ? 0 : nearest.walkMinutes,
    requiresConfirmation,
    useOriginDirectlyRecommended,
    warningMessage,
    alternatives: scored.slice(0, 4).map((s) => ({
      pickup: s.pickup,
      distanceMetres: s.distanceMetres,
      walkMinutes: s.walkMinutes,
    })),
  };
}

/**
 * Evaluates real GPS progress along an active walking route.
 */
export function evaluateLiveGpsProgress(
  currentPos: LatLng,
  routeGeometry: LatLng[],
  destinationPos: LatLng,
  stationarySeconds: number,
): {
  offRouteMetres: string;
  distanceToDestinationMetres: string;
  hasArrived: boolean;
  isOffRoute: boolean;
  isProlongedStop: boolean;
} {
  const offRoute = distanceToPolylineMetres(currentPos, routeGeometry);
  const toDest = haversineMetres(currentPos, destinationPos);

  return {
    offRouteMetres: offRoute.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    distanceToDestinationMetres: toDest.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    hasArrived: toDest.lte(new Decimal(65)),
    isOffRoute: offRoute.gt(new Decimal(120)),
    isProlongedStop: stationarySeconds >= 240,
  };
}

/**
 * Reduced-sensitivity Leaflet scroll & pan tuning for smooth trackpad/mousewheel control.
 * Leaflet defaults to 60px per full zoom level (very jumpy on high-DPI trackpads).
 */
export const MAP_SCROLL_CONFIG = {
  wheelPxPerZoomLevel: 260,
  wheelDebounceTime: 140,
  zoomSnap: 0.25,
  zoomDelta: 0.5,
  inertiaDeceleration: 4200,
  inertiaMaxSpeed: 850,
} as const;

export interface HomePlaceLike {
  id: string;
  category: string;
  label: string;
  address: string;
  lat: number;
  lng: number;
}

export function findHomePlace<T extends HomePlaceLike>(places: T[]): T | null {
  return places.find((p) => p.category === 'home') ?? null;
}

export function upsertHomePlace<T extends HomePlaceLike>(places: T[], nextHome: T): T[] {
  const withoutExistingHome = places.filter((p) => p.category !== 'home' && p.id !== nextHome.id);
  return [nextHome, ...withoutExistingHome];
}

