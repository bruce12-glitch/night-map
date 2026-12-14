import Decimal from 'decimal.js';
import type {
  AreaSafetyRating,
  GeoIncidentPin,
  GraphEdge,
  LatLng,
  NewsSafetyBrief,
  RoutePriorityMode,
  RouteSafetyBreakdown,
} from './types';
import { haversineMetres } from './routing';

Decimal.set({ rounding: Decimal.ROUND_HALF_EVEN });

export const OFF_ROUTE_ALERT_METRES = new Decimal('90.0');
export const PROLONGED_STOP_ALERT_SECONDS = 240; // 4 minutes stationary triggers check-in / auto-SOS

export interface SafetyEvaluationContext {
  ratings: AreaSafetyRating[];
  incidentPins: GeoIncidentPin[];
  newsBriefs: NewsSafetyBrief[];
  prioritizePoliceHospitals: boolean;
  prioritizeResidentialGuards: boolean;
  avoidLateNightGatherings: boolean;
  includeNewsRiskFactor: boolean;
  routePriority: RoutePriorityMode;
}

/**
 * Pure deterministic safety & preference scoring engine (Decimal.js ROUND_HALF_EVEN).
 * Computes an auditable 0.0–100.0 route score incorporating:
 * - Police stations & 24/7 hospitals proximity
 * - Guarded residential societies & occupied apartment entrances (critical after shops close)
 * - Active lighting / obstruction notices
 * - Live community post-trip area safety ratings
 * - Geographically pinned late-night gathering / mishap avoidance
 * - News-report incident risk penalty
 * - Custom route priority (safest, residential guards, police/hospital, restaurants, shopping, hotels)
 */
export function evaluateRouteSafetyBreakdown(
  edges: GraphEdge[],
  affectedMetresStr: string,
  totalMetresStr: string,
  ctx: SafetyEvaluationContext,
): RouteSafetyBreakdown {
  if (edges.length === 0) {
    return {
      overallScore: '0.0',
      nearestPoliceMetres: '9999.0',
      nearestHospitalMetres: '9999.0',
      policeCount: 0,
      hospitals24x7Count: 0,
      residentialGuardsCount: 0,
      openLateShopsCount: 0,
      restaurantsCount: 0,
      shoppingCentersCount: 0,
      hotelsCount: 0,
      communityRatingAvg: null,
      communityRatingCount: 0,
      gatheringRiskSegments: 0,
      newsRiskPenalty: '0.0',
      highlights: [],
    };
  }

  let minPolice = new Decimal('9999.0');
  let minHospital = new Decimal('9999.0');
  let policeCount = 0;
  let hospitals24x7Count = 0;
  let residentialGuardsCount = 0;
  let openLateShopsCount = 0;
  let restaurantsCount = 0;
  let shoppingCentersCount = 0;
  let hotelsCount = 0;
  let lightingSum = new Decimal(0);
  let gatheringRiskSegments = 0;
  let newsBaselineMax = new Decimal(0);

  const segmentIdSet = new Set<string>();
  const zoneIdSet = new Set<string>();

  for (const edge of edges) {
    segmentIdSet.add(edge.segmentId);
    zoneIdSet.add(edge.zoneId);
    const attr = edge.safetyAttributes;
    if (!attr) {
      lightingSum = lightingSum.plus(65);
      continue;
    }
    const pDist = new Decimal(attr.nearestPoliceMetres);
    const hDist = new Decimal(attr.nearestHospitalMetres);
    if (pDist.lt(minPolice)) minPolice = pDist;
    if (hDist.lt(minHospital)) minHospital = hDist;
    policeCount += attr.policeStationsNearby;
    hospitals24x7Count += attr.hospitals24x7Nearby;
    residentialGuardsCount += attr.residentialSocietiesWithGuards;
    openLateShopsCount += attr.openLateShopsCount;
    restaurantsCount += attr.restaurantsCount;
    shoppingCentersCount += attr.shoppingCentersCount;
    hotelsCount += attr.hotelsCount;
    lightingSum = lightingSum.plus(attr.lightingIndex);
    if (attr.lateNightGatheringRisk) gatheringRiskSegments += 1;
    const nb = new Decimal(attr.newsRiskBaseline);
    if (nb.gt(newsBaselineMax)) newsBaselineMax = nb;
  }

  // Check geo-pinned vicinity alerts & community mishaps tied to any traversed segment
  let dynamicGatheringOrMishapPenalty = new Decimal(0);
  for (const pin of ctx.incidentPins) {
    if (pin.segmentId && segmentIdSet.has(pin.segmentId)) {
      if (pin.category === 'late_night_gathering') {
        if (ctx.avoidLateNightGatherings) {
          dynamicGatheringOrMishapPenalty = dynamicGatheringOrMishapPenalty.plus(10);
        }
      } else if (pin.severity === 'critical') {
        dynamicGatheringOrMishapPenalty = dynamicGatheringOrMishapPenalty.plus(16);
      } else if (pin.severity === 'high_alert') {
        dynamicGatheringOrMishapPenalty = dynamicGatheringOrMishapPenalty.plus(10);
      } else {
        dynamicGatheringOrMishapPenalty = dynamicGatheringOrMishapPenalty.plus(5);
      }
    }
  }

  // Aggregate live community area safety ratings: segment-specific ratings apply only to their matching segment
  const relevantRatings = ctx.ratings.filter((r) =>
    r.segmentId ? segmentIdSet.has(r.segmentId) : zoneIdSet.has(r.zoneId),
  );
  let communityRatingAvg: string | null = null;
  let communityAdjustment = new Decimal(0);
  if (relevantRatings.length > 0) {
    const sumStars = relevantRatings.reduce((acc, r) => acc.plus(r.stars), new Decimal(0));
    const avg = sumStars.div(relevantRatings.length);
    communityRatingAvg = avg.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1);
    // Shift score by (avg - 3.5) * 4.5 (range roughly -11.25 to +6.75)
    communityAdjustment = avg.minus(new Decimal('3.5')).mul(new Decimal('4.5'));
  }

  // News incident risk penalty (combines edge baseline + latest Gemini Search Grounded news brief for zone)
  let newsPenalty = new Decimal(0);
  if (ctx.includeNewsRiskFactor) {
    newsPenalty = newsBaselineMax;
    for (const brief of ctx.newsBriefs) {
      if (brief.zoneId && zoneIdSet.has(brief.zoneId)) {
        const bp = new Decimal(brief.riskPenalty);
        if (bp.gt(newsPenalty)) newsPenalty = bp;
      }
    }
  }

  // Start from lighting baseline scaled to 0..55
  const avgLighting = lightingSum.div(edges.length); // 0..100
  let score = avgLighting.mul(new Decimal('0.55'));

  // Police & 24/7 Hospital proximity bonus (up to +20)
  const emergencyMultiplier =
    ctx.routePriority === 'police_hospital_access'
      ? new Decimal('1.45')
      : ctx.prioritizePoliceHospitals
        ? new Decimal('1.0')
        : new Decimal('0.3');

  const policeBonus = minPolice.lte(400)
    ? new Decimal(10)
    : minPolice.lte(800)
      ? new Decimal(6)
      : minPolice.lte(1400)
        ? new Decimal(3)
        : new Decimal(0);

  const hospitalBonus = minHospital.lte(500)
    ? new Decimal(10)
    : minHospital.lte(1000)
      ? new Decimal(6)
      : minHospital.lte(1600)
        ? new Decimal(3)
        : new Decimal(0);

  score = score.plus(policeBonus.plus(hospitalBonus).mul(emergencyMultiplier));

  // Guarded residential societies & open late shops bonus (up to +20)
  const residentialMultiplier =
    ctx.routePriority === 'residential_guarded'
      ? new Decimal('1.5')
      : ctx.prioritizeResidentialGuards
        ? new Decimal('1.0')
        : new Decimal('0.35');

  const resBonus = Decimal.min(new Decimal(14), new Decimal(residentialGuardsCount).mul(4));
  const shopBonus = Decimal.min(new Decimal(8), new Decimal(openLateShopsCount).mul(1.5));
  score = score.plus(resBonus.plus(shopBonus).mul(residentialMultiplier));

  // Amenity preference bonuses when user wants specific corridors
  if (ctx.routePriority === 'restaurants_dining') {
    score = score.plus(Decimal.min(new Decimal(18), new Decimal(restaurantsCount).mul(3)));
  } else if (ctx.routePriority === 'shopping_commercial') {
    score = score.plus(Decimal.min(new Decimal(18), new Decimal(shoppingCentersCount).mul(4.5)));
  } else if (ctx.routePriority === 'hotels_hospitality') {
    score = score.plus(Decimal.min(new Decimal(18), new Decimal(hotelsCount).mul(4.5)));
  }

  // Deduct active corridor notices proportionally (up to -28)
  const totalDist = new Decimal(totalMetresStr);
  const affectedDist = new Decimal(affectedMetresStr);
  if (totalDist.gt(0) && affectedDist.gt(0)) {
    const ratio = affectedDist.div(totalDist);
    const noticePenalty = Decimal.min(new Decimal(28), ratio.mul(40).plus(6));
    score = score.minus(noticePenalty);
  }

  // Deduct late-night gathering segments & dynamic mishap pins
  if (ctx.avoidLateNightGatherings && gatheringRiskSegments > 0) {
    score = score.minus(new Decimal(gatheringRiskSegments).mul(12));
  }
  score = score.minus(Decimal.min(new Decimal(22), dynamicGatheringOrMishapPenalty));

  // Apply news risk penalty & community rating adjustment
  score = score.minus(Decimal.min(new Decimal(20), newsPenalty));
  score = score.plus(communityAdjustment);

  // Clamp cleanly to [5.0, 99.0]
  const clamped = Decimal.max(new Decimal('5.0'), Decimal.min(new Decimal('99.0'), score));

  const highlights: string[] = [];
  if (minPolice.lte(750)) {
    highlights.push(`Police ${minPolice.toFixed(0)} m`);
  }
  if (minHospital.lte(850)) {
    highlights.push(`24/7 Hospital ${minHospital.toFixed(0)} m`);
  }
  if (residentialGuardsCount > 0) {
    highlights.push(`${residentialGuardsCount} guarded residential entrance${residentialGuardsCount > 1 ? 's' : ''}`);
  }
  if (openLateShopsCount > 0) {
    highlights.push(`${openLateShopsCount} late-open shop${openLateShopsCount > 1 ? 's' : ''}`);
  }
  if (ctx.routePriority === 'restaurants_dining' && restaurantsCount > 0) {
    highlights.push(`${restaurantsCount} restaurants en route`);
  }
  if (ctx.routePriority === 'shopping_commercial' && shoppingCentersCount > 0) {
    highlights.push(`${shoppingCentersCount} shopping centers`);
  }
  if (ctx.routePriority === 'hotels_hospitality' && hotelsCount > 0) {
    highlights.push(`${hotelsCount} 24/7 hotels`);
  }
  if (gatheringRiskSegments > 0) {
    highlights.push(`Late-night gathering alert on ${gatheringRiskSegments} segment`);
  }

  return {
    overallScore: clamped.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
    nearestPoliceMetres: minPolice.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    nearestHospitalMetres: minHospital.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    policeCount,
    hospitals24x7Count,
    residentialGuardsCount,
    openLateShopsCount,
    restaurantsCount,
    shoppingCentersCount,
    hotelsCount,
    communityRatingAvg,
    communityRatingCount: relevantRatings.length,
    gatheringRiskSegments,
    newsRiskPenalty: newsPenalty.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1),
    highlights: highlights.slice(0, 4),
  };
}

/**
 * Compute continuous minimum Haversine distance (metres) from a live GPS point to any segment along a route polyline.
 */
export function computeMinDistanceToRouteMetres(point: LatLng, routeGeometry: LatLng[]): string {
  if (routeGeometry.length === 0) return '0.0';
  let best: Decimal | null = null;

  for (let i = 0; i < routeGeometry.length; i++) {
    const a = routeGeometry[i];
    const dVertex = new Decimal(haversineMetres(point, a));
    if (!best || dVertex.lt(best)) best = dVertex;

    if (i < routeGeometry.length - 1) {
      const b = routeGeometry[i + 1];
      const cosLat = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
      const dx = (b.lng - a.lng) * cosLat;
      const dy = b.lat - a.lat;
      const lenSq = dx * dx + dy * dy;
      if (lenSq > 0) {
        const px = (point.lng - a.lng) * cosLat;
        const py = point.lat - a.lat;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq));
        if (t > 0 && t < 1) {
          const proj: LatLng = {
            lat: a.lat + (b.lat - a.lat) * t,
            lng: a.lng + (b.lng - a.lng) * t,
          };
          const dSeg = new Decimal(haversineMetres(point, proj));
          if (!best || dSeg.lt(best)) best = dSeg;
        }
      }
    }
  }

  return (best ?? new Decimal(0)).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1);
}

/**
 * Pure anomaly evaluator for Live Safe-Walk journey tracking:
 * Detects wrong turns (> 90 m off corridor) or prolonged unscheduled stops (>= 240 s).
 */
export function evaluateTripAnomaly(input: {
  point: LatLng;
  routeGeometry: LatLng[];
  stationarySeconds: number;
}): {
  offRouteMetres: string;
  anomaly: 'none' | 'wrong_turn' | 'prolonged_stop';
  reason: string | null;
} {
  const offRouteStr = computeMinDistanceToRouteMetres(input.point, input.routeGeometry);
  const offRoute = new Decimal(offRouteStr);

  if (offRoute.gt(OFF_ROUTE_ALERT_METRES)) {
    return {
      offRouteMetres: offRouteStr,
      anomaly: 'wrong_turn',
      reason: `Off-route deviation detected (${offRoute.toFixed(0)} m away from planned corridor — exceeds ${OFF_ROUTE_ALERT_METRES.toFixed(0)} m threshold).`,
    };
  }

  if (input.stationarySeconds >= PROLONGED_STOP_ALERT_SECONDS) {
    const mins = new Decimal(input.stationarySeconds)
      .div(60)
      .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
      .toFixed(1);
    return {
      offRouteMetres: offRouteStr,
      anomaly: 'prolonged_stop',
      reason: `Unscheduled prolonged stop detected (${mins} min stationary without reaching destination).`,
    };
  }

  return {
    offRouteMetres: offRouteStr,
    anomaly: 'none',
    reason: null,
  };
}

/**
 * Pure voice-command classifier for hands-free emergency SOS activation.
 */
export function matchVoiceEmergencyCommand(
  transcript: string,
  customPhrase: string = 'help me now',
): {
  matched: boolean;
  action: 'dial_police_112' | 'dial_women_181' | 'dial_emergency_contact' | 'none';
  matchedKeyword: string | null;
} {
  const norm = transcript.trim().toLowerCase();
  if (!norm) return { matched: false, action: 'none', matchedKeyword: null };

  const customNorm = customPhrase.trim().toLowerCase();
  if (customNorm.length >= 3 && norm.includes(customNorm)) {
    return { matched: true, action: 'dial_police_112', matchedKeyword: customPhrase.trim() };
  }

  const policeKeywords = ['call police', 'dial police', 'police 112', 'help police', 'sos emergency'];
  for (const kw of policeKeywords) {
    if (norm.includes(kw)) {
      return { matched: true, action: 'dial_police_112', matchedKeyword: kw };
    }
  }

  const womenKeywords = ['women helpline', 'call 181', 'dial 181'];
  for (const kw of womenKeywords) {
    if (norm.includes(kw)) {
      return { matched: true, action: 'dial_women_181', matchedKeyword: kw };
    }
  }

  const contactKeywords = ['call emergency contact', 'call home', 'call mom', 'call dad', 'alert family', 'send sos'];
  for (const kw of contactKeywords) {
    if (norm.includes(kw)) {
      return { matched: true, action: 'dial_emergency_contact', matchedKeyword: kw };
    }
  }

  return { matched: false, action: 'none', matchedKeyword: null };
}
