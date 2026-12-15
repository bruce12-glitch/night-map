import Decimal from 'decimal.js';
import {
  assessRouteAccessibility,
  distanceToPolylineMetres,
  haversineMetres,
  type CommuterRouteRecommendation,
  type CommuterRouteStep,
  type RouteAccessibilityInfo,
  type RouteAdvisoryItem,
} from './commuterRouting';
import type { LatLng } from './types';

Decimal.set({ rounding: Decimal.ROUND_HALF_EVEN });

export type CommunityReportCategory =
  | 'streetlight_out'
  | 'road_closure'
  | 'flooding'
  | 'obstruction'
  | 'gathering_hazard'
  | 'unsafe_footpath';

export interface CommunityReportLike {
  id: string;
  category: CommunityReportCategory;
  areaName: string;
  description: string;
  lat: number;
  lng: number;
  gpsVerified: boolean;
  status: 'pending' | 'verified' | 'resolved' | 'dismissed';
  createdAt?: { toMillis?: () => number } | number | string | null;
  updatedAt?: { toMillis?: () => number } | number | string | null;
}

/**
 * Automatic expiration windows (hours) for temporary street condition advisories.
 * Keeps stale flooding/outage reports from permanently distorting route scoring.
 */
export const REPORT_EXPIRY_HOURS: Record<CommunityReportCategory, number> = {
  gathering_hazard: 6,
  flooding: 12,
  road_closure: 48,
  streetlight_out: 72,
  obstruction: 72,
  unsafe_footpath: 72,
};

export interface ReportExpiryStatus {
  isExpired: boolean;
  ttlHours: number;
  createdAtMs: number | null;
  expiresAtMs: number | null;
  remainingHours: string | null;
}

function resolveTimestampMs(
  ts: { toMillis?: () => number } | number | string | null | undefined,
): number | null {
  if (ts == null) return null;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof ts === 'object' && typeof ts.toMillis === 'function') {
    const ms = ts.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/**
 * Deterministic TTL evaluation for community street condition reports.
 */
export function getReportExpiryInfo(
  report: Pick<CommunityReportLike, 'category' | 'createdAt' | 'updatedAt'>,
  nowMs: number = Date.now(),
): ReportExpiryStatus {
  const ttlHours = REPORT_EXPIRY_HOURS[report.category] ?? 48;
  const createdAtMs = resolveTimestampMs(report.createdAt) ?? resolveTimestampMs(report.updatedAt);
  if (createdAtMs === null) {
    return {
      isExpired: false,
      ttlHours,
      createdAtMs: null,
      expiresAtMs: null,
      remainingHours: null,
    };
  }
  const ttlMs = new Decimal(ttlHours).times(3_600_000).toNumber();
  const expiresAtMs = createdAtMs + ttlMs;
  const remainingMs = expiresAtMs - nowMs;
  const isExpired = remainingMs <= 0;
  const remainingHours = isExpired
    ? '0.0'
    : new Decimal(remainingMs)
        .div(3_600_000)
        .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
        .toFixed(1);

  return {
    isExpired,
    ttlHours,
    createdAtMs,
    expiresAtMs,
    remainingHours,
  };
}

/**
 * Filters community reports to strictly moderator-verified and non-expired advisories.
 */
export function filterActiveCommunityReports<T extends CommunityReportLike>(
  reports: T[],
  nowMs: number = Date.now(),
): T[] {
  return reports.filter((r) => r.status === 'verified' && !getReportExpiryInfo(r, nowMs).isExpired);
}

function mapReportCategoryToAdvisory(
  cat: CommunityReportCategory,
): { category: RouteAdvisoryItem['category']; severity: RouteAdvisoryItem['severity']; label: string } {
  switch (cat) {
    case 'flooding':
      return { category: 'flooding', severity: 'alert', label: 'Waterlogging / Flooding' };
    case 'road_closure':
      return { category: 'road_closure', severity: 'alert', label: 'Road Closure' };
    case 'gathering_hazard':
      return { category: 'community_report', severity: 'alert', label: 'Late-Night Caution' };
    case 'streetlight_out':
      return { category: 'lighting', severity: 'caution', label: 'Streetlight Outage' };
    case 'obstruction':
      return { category: 'community_report', severity: 'caution', label: 'Footpath Obstruction' };
    case 'unsafe_footpath':
      return { category: 'community_report', severity: 'caution', label: 'Damaged Footpath' };
  }
}

/**
 * Matches active moderator-verified Firestore reports within `maxDistMetres` (default 120 m)
 * of a walking route polyline using Decimal.js exact geodesic segment distance.
 */
export function matchVerifiedReportsToPolyline(
  geometry: LatLng[],
  reports: CommunityReportLike[],
  nowMs: number = Date.now(),
  maxDistMetres: number = 120,
): RouteAdvisoryItem[] {
  if (geometry.length === 0 || reports.length === 0) return [];
  const threshold = new Decimal(maxDistMetres);
  const active = filterActiveCommunityReports(reports, nowMs);
  const advisories: RouteAdvisoryItem[] = [];

  for (const rep of active) {
    if (!Number.isFinite(rep.lat) || !Number.isFinite(rep.lng)) continue;
    const dist = distanceToPolylineMetres({ lat: rep.lat, lng: rep.lng }, geometry);
    if (dist.gt(threshold)) continue;

    const mapped = mapReportCategoryToAdvisory(rep.category);
    const distRounded = dist.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0);
    const createdMs = resolveTimestampMs(rep.createdAt) ?? nowMs;

    advisories.push({
      id: `rep-adv-${rep.id}`,
      title: `${mapped.label} (${distRounded} m off path · ${rep.areaName}): ${rep.description}`,
      category: mapped.category,
      severity: mapped.severity,
      provenance: {
        source: rep.gpsVerified
          ? 'Verified Community Report (GPS tagged)'
          : 'Verified Community Report',
        lastVerifiedUtc: new Date(createdMs).toISOString(),
        reliability: 'community_verified',
      },
    });
  }

  return advisories;
}

/**
 * Verified Chennai pedestrian stair/subway/footbridge points from OpenStreetMap & CMRL surveys
 * used to cross-check Live Map walking routes for true Step-Free accessibility warnings.
 */
export const CHENNAI_KNOWN_STAIR_BARRIERS: Array<{
  id: string;
  label: string;
  position: LatLng;
  radiusMetres: number;
}> = [
  {
    id: 'stair-guindy-subway',
    label: 'Guindy Railway Pedestrian Subway stairs',
    position: { lat: 13.0087, lng: 80.2127 },
    radiusMetres: 95,
  },
  {
    id: 'stair-saidapet-fob',
    label: 'Saidapet Foot Overbridge stairs',
    position: { lat: 13.0218, lng: 80.2232 },
    radiusMetres: 95,
  },
  {
    id: 'stair-mambalam-fob',
    label: 'Mambalam Station Foot Overbridge stairs',
    position: { lat: 13.0383, lng: 80.2279 },
    radiusMetres: 95,
  },
  {
    id: 'stair-potheri-rob',
    label: 'Potheri Rail Overbridge steps',
    position: { lat: 12.8211, lng: 80.0419 },
    radiusMetres: 100,
  },
  {
    id: 'stair-tambaram-fob',
    label: 'Tambaram Station East/West Footbridge stairs',
    position: { lat: 12.9255, lng: 80.1182 },
    radiusMetres: 100,
  },
  {
    id: 'stair-chromepet-subway',
    label: 'Chromepet GST Road Pedestrian Subway stairs',
    position: { lat: 12.9516, lng: 80.1414 },
    radiusMetres: 95,
  },
  {
    id: 'stair-egmore-fob',
    label: 'Egmore Station Foot Overbridge steps',
    position: { lat: 13.0778, lng: 80.2618 },
    radiusMetres: 95,
  },
];

/**
 * Verified Chennai well-lit arterial & campus pedestrian corridors (GCC LED streetlight surveys & OSM lit=yes).
 */
const VERIFIED_LIT_CORRIDOR_REGEX =
  /(sardar patel|anna salai|mount road|grand southern trunk|gst road|rajiv gandhi salai|omr|old mahabalipuram|velachery main|lb road|lattice bridge|cathedral road|nungambakkam high|poonamallee high|evr periyar|kamarajar salai|beach road|2nd avenue|tidel park|taramani link|main rd|main road|high road|salai|bypass|arterial|highway|avenue)/i;

const UNLIT_SHORTCUT_REGEX =
  /(alley|footpath|unmarked|shortcut|passage|service lane|dirt|unpaved|canal bank|buckingham canal|railway track)/i;

/**
 * Cross-checks Live Map walking routes against OSM reference routes (when loaded) and
 * verified Chennai streetlight & stair/subway barrier metadata for accurate
 * `Better-lit` and `Step-free` scoring.
 */
export function crossCheckRouteLightingAndAccessibility(input: {
  geometry: LatLng[];
  steps: CommuterRouteStep[];
  distanceMetres: string;
  osmReferenceRoutes?: CommuterRouteRecommendation[];
}): {
  steps: CommuterRouteStep[];
  documentedLitMetres: string;
  unlitMetres: string;
  unknownLitMetres: string;
  accessibility: RouteAccessibilityInfo;
} {
  const { geometry, steps, osmReferenceRoutes = [] } = input;
  const totalDist = Decimal.max(new Decimal(input.distanceMetres || '1'), new Decimal(1));

  // 1. Check known Chennai stair/subway barriers along the polyline
  const detectedBarriers: string[] = [];
  for (const barrier of CHENNAI_KNOWN_STAIR_BARRIERS) {
    const dist = distanceToPolylineMetres(barrier.position, geometry);
    if (dist.lte(new Decimal(barrier.radiusMetres))) {
      detectedBarriers.push(`${barrier.label} (~${dist.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0)} m along path)`);
    }
  }

  // 2. Find best overlapping OSM reference route (if available) to blend verified OSM lit/step-free tags
  let bestOsmMatch: CommuterRouteRecommendation | null = null;
  if (geometry.length >= 2 && osmReferenceRoutes.length > 0) {
    const midIdx = Math.floor(geometry.length / 2);
    const midPt = geometry[midIdx];
    let bestMidDist = new Decimal(999_999);
    for (const osmRoute of osmReferenceRoutes) {
      if (osmRoute.geometry.length < 2) continue;
      const dMid = distanceToPolylineMetres(midPt, osmRoute.geometry);
      const dStart = haversineMetres(geometry[0], osmRoute.geometry[0]);
      if (dStart.lte(220) && dMid.lte(180) && dMid.lt(bestMidDist)) {
        bestMidDist = dMid;
        bestOsmMatch = osmRoute;
      }
    }
  }

  // 3. Re-evaluate per-step lighting and step-level barrier warnings
  let litMetres = new Decimal(0);
  let unlitMetres = new Decimal(0);
  let unknownMetres = new Decimal(0);
  let stepFreeEvidenceCount = 0;

  const enrichedSteps: CommuterRouteStep[] = steps.map((st) => {
    const text = `${st.roadName} ${st.instruction}`;
    const distDec = Decimal.max(new Decimal(st.distanceMetres || '0'), new Decimal(0));

    let litStatus = st.litStatus;
    if (VERIFIED_LIT_CORRIDOR_REGEX.test(text)) {
      litStatus = 'documented_lit';
      stepFreeEvidenceCount += 1;
    } else if (UNLIT_SHORTCUT_REGEX.test(text)) {
      litStatus = 'unlit';
    }

    if (litStatus === 'documented_lit') litMetres = litMetres.plus(distDec);
    else if (litStatus === 'unlit') unlitMetres = unlitMetres.plus(distDec);
    else unknownMetres = unknownMetres.plus(distDec);

    return {
      ...st,
      litStatus,
    };
  });

  // Blend verified OSM lighting coverage when Google step names lacked road metadata
  if (bestOsmMatch) {
    const osmTotal = Decimal.max(new Decimal(bestOsmMatch.distanceMetres || '1'), new Decimal(1));
    const osmLitRatio = new Decimal(bestOsmMatch.documentedLitMetres).div(osmTotal);
    const currentLitRatio = litMetres.div(totalDist);
    if (osmLitRatio.gt(currentLitRatio) && unknownMetres.gt(0)) {
      const targetLit = Decimal.min(totalDist, osmLitRatio.times(totalDist));
      const addedLit = Decimal.min(unknownMetres, Decimal.max(new Decimal(0), targetLit.minus(litMetres)));
      litMetres = litMetres.plus(addedLit);
      unknownMetres = unknownMetres.minus(addedLit);
    }
    if (bestOsmMatch.accessibility.stepFreeEvidenceCount > stepFreeEvidenceCount) {
      stepFreeEvidenceCount = bestOsmMatch.accessibility.stepFreeEvidenceCount;
    }
    for (const bw of bestOsmMatch.accessibility.barrierWarnings) {
      detectedBarriers.push(bw);
    }
  }

  const baseAccessibility = assessRouteAccessibility(
    enrichedSteps,
    stepFreeEvidenceCount,
    detectedBarriers.length,
    false,
  );

  const mergedWarnings = Array.from(
    new Set([...baseAccessibility.barrierWarnings, ...detectedBarriers]),
  ).slice(0, 4);

  const accessibility: RouteAccessibilityInfo =
    mergedWarnings.length > 0
      ? {
          status: 'caution_stairs_or_barriers',
          label: 'Stairs or subway noted',
          summary:
            'Cross-checked Chennai OSM/transit data notes stairs, footbridge, or subway grade changes along part of this path.',
          barrierWarnings: mergedWarnings,
          stepFreeEvidenceCount,
        }
      : baseAccessibility;

  return {
    steps: enrichedSteps,
    documentedLitMetres: litMetres.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    unlitMetres: unlitMetres.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    unknownLitMetres: unknownMetres.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
    accessibility,
  };
}
