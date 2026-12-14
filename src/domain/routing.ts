import Decimal from 'decimal.js';
import type {
  AccessWindow,
  AreaSafetyRating,
  CorridorNotice,
  Coverage,
  GeoIncidentPin,
  GraphEdge,
  GraphNode,
  GraphSnapshot,
  LatLng,
  NewsSafetyBrief,
  NoticeSummary,
  RouteOption,
  RouteSearchRequest,
  RouteSearchResponse,
  RouteStep,
} from './types';
import { evaluateRouteSafetyBreakdown } from './safety';

// Enforce Banker's Rounding (Round Half to Even) across all financial/metric decimal calculations.
Decimal.set({ rounding: Decimal.ROUND_HALF_EVEN });

const IST_OFFSET_MINUTES = 330; // Asia/Kolkata = UTC+05:30 (fixed, no DST)
const DEFAULT_MAX_EXPANSIONS = 400;
const AFTER_DARK_START_MINUTE = 18 * 60; // 18:00 IST
const AFTER_DARK_END_MINUTE = 6 * 60; // 06:00 IST

export interface IstClock {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number; // 0=Sun..6=Sat
  hour: number;
  minute: number;
  minuteOfDay: number;
  formatted: string;
}

/**
 * Convert UTC epoch milliseconds to Asia/Kolkata local clock components.
 * Asia/Kolkata has a fixed +05:30 offset with no daylight saving transitions.
 */
export function utcMsToIstClock(utcMs: number): IstClock {
  const istMs = utcMs + IST_OFFSET_MINUTES * 60 * 1000;
  const d = new Date(istMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const dayOfWeek = d.getUTCDay();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    year,
    month,
    day,
    dayOfWeek,
    hour,
    minute,
    minuteOfDay: hour * 60 + minute,
    formatted: `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)} IST`,
  };
}

export function isAfterDarkIst(utcMs: number): boolean {
  const { minuteOfDay } = utcMsToIstClock(utcMs);
  return minuteOfDay >= AFTER_DARK_START_MINUTE || minuteOfDay < AFTER_DARK_END_MINUTE;
}

function parseHhMm(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number.parseInt(hStr ?? '0', 10);
  const m = Number.parseInt(mStr ?? '0', 10);
  return h * 60 + m;
}

/**
 * Check if a local IST minute-of-day falls within an access window (supports overnight wrap, e.g., 22:00–05:00).
 */
export function isWithinAccessWindow(window: AccessWindow, utcMs: number): boolean {
  const clock = utcMsToIstClock(utcMs);
  const openMin = parseHhMm(window.openLocal);
  const closeMin = parseHhMm(window.closeLocal);

  if (openMin <= closeMin) {
    // Same-day window [openMin, closeMin]
    return (
      window.days.includes(clock.dayOfWeek) &&
      clock.minuteOfDay >= openMin &&
      clock.minuteOfDay <= closeMin
    );
  }

  // Overnight window (e.g., 22:00 to 05:00)
  if (clock.minuteOfDay >= openMin) {
    return window.days.includes(clock.dayOfWeek);
  }
  if (clock.minuteOfDay <= closeMin) {
    const prevDay = (clock.dayOfWeek + 6) % 7;
    return window.days.includes(prevDay);
  }
  return false;
}

/**
 * Evaluate edge eligibility across the ENTIRE traversal interval [startUtcMs, endUtcMs],
 * checking minute-by-minute so no edge is allowed if a gate closes mid-traversal or at arrival.
 * Confirmed closures strictly override opening hours (Guide §6).
 */
export function evaluateEdgeEligibility(
  edge: GraphEdge,
  startUtcMs: number,
  endUtcMs: number,
  stepFreeOnly: boolean,
): { allowed: boolean; reason: string | null } {
  if (stepFreeOnly && edge.accessibility !== 'step_free') {
    return {
      allowed: false,
      reason: `${edge.label} excluded (accessibility is ${edge.accessibility.replace('_', ' ')})`,
    };
  }

  // Confirmed closures override everything (fail closed on unparseable closure windows)
  if (edge.closures && edge.closures.length > 0) {
    for (const closure of edge.closures) {
      const cStart = Date.parse(closure.startUtc);
      const cEnd = Date.parse(closure.endUtc);
      if (!Number.isFinite(cStart) || !Number.isFinite(cEnd) || (startUtcMs < cEnd && endUtcMs > cStart)) {
        return {
          allowed: false,
          reason: `${edge.label} closed (${closure.reason})`,
        };
      }
    }
  }

  // Access windows evaluated across entire traversal in 1-minute steps (inclusive of start and arrival)
  if (edge.accessWindows && edge.accessWindows.length > 0) {
    const stepMs = 60 * 1000;
    for (let t = startUtcMs; t <= endUtcMs; t += stepMs) {
      const openAtT = edge.accessWindows.some((w) => isWithinAccessWindow(w, t));
      if (!openAtT) {
        const atClock = utcMsToIstClock(t);
        const beforeOpen = edge.accessWindows.some((w) => {
          const openMin = parseHhMm(w.openLocal);
          const closeMin = parseHhMm(w.closeLocal);
          return openMin <= closeMin && atClock.minuteOfDay < openMin;
        });
        const timesLabel = edge.accessWindows
          .map((w) => (beforeOpen ? w.openLocal : w.closeLocal))
          .join('/');
        const timeStr = `${atClock.hour.toString().padStart(2, '0')}:${atClock.minute.toString().padStart(2, '0')} IST`;
        return {
          allowed: false,
          reason: beforeOpen
            ? `${edge.label} closed before ${timesLabel} IST opening (reached at ${timeStr})`
            : `${edge.label} closed before arrival (${timeStr} exceeds ${timesLabel} IST gate closing)`,
        };
      }
    }
    // Check exact endUtcMs if not aligned to minute step
    const openAtEnd = edge.accessWindows.some((w) => isWithinAccessWindow(w, endUtcMs));
    if (!openAtEnd) {
      const closeTimes = edge.accessWindows.map((w) => w.closeLocal).join('/');
      return {
        allowed: false,
        reason: `${edge.label} reaches gate after ${closeTimes} IST closing`,
      };
    }
  }

  return { allowed: true, reason: null };
}

/**
 * Filter active public notices dynamically at query time without requiring a background expiry job.
 * Lighting notices are surfaced during configured after-dark IST windows (18:00–06:00 IST)
 * while non-lighting notices (obstructions, damaged path, perceived isolation) apply whenever active.
 */
export function getActiveNoticesForSegment(
  notices: CorridorNotice[],
  segmentId: string,
  atUtcMs: number,
  afterDark: boolean,
): NoticeSummary[] {
  const seenNoticeIds = new Set<string>();
  const active: NoticeSummary[] = [];

  for (const n of notices) {
    if (n.segmentId !== segmentId) continue;
    if (n.status !== 'active') continue;
    if (seenNoticeIds.has(n.noticeId)) continue;

    const fromMs = Date.parse(n.activeFromUtc);
    const expMs = Date.parse(n.expiresAtUtc);
    if (!Number.isFinite(fromMs) || !Number.isFinite(expMs)) continue;
    if (atUtcMs < fromMs || atUtcMs >= expMs) continue;

    if (n.category === 'lighting_fault' && !afterDark) continue;

    seenNoticeIds.add(n.noticeId);
    active.push({
      noticeId: n.noticeId,
      segmentId: n.segmentId,
      category: n.category,
      summary: n.summary,
      expiresAtUtc: n.expiresAtUtc,
    });
  }

  return active;
}

/**
 * Haversine distance in metres using Decimal.js precision for nearest-landmark snapping.
 */
export function haversineMetres(a: LatLng, b: LatLng): string {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  const dist = 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  return new Decimal(dist).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1);
}

export function evaluatePointCoverage(point: LatLng, snapshot: GraphSnapshot): Coverage {
  const { north, south, east, west } = snapshot.coverageBounds;
  const insideBox =
    point.lat <= north && point.lat >= south && point.lng <= east && point.lng >= west;

  const ranked = snapshot.nodes
    .map((node) => ({
      id: node.id,
      label: node.label,
      zoneId: node.zoneId,
      zoneName: node.zoneName,
      distanceMetres: haversineMetres(point, node.position),
    }))
    .sort((a, b) => new Decimal(a.distanceMetres).comparedTo(new Decimal(b.distanceMetres)));

  const closest = ranked[0];
  if (insideBox && closest && new Decimal(closest.distanceMetres).lte(1200)) {
    return {
      status: 'verified',
      zoneId: closest.zoneId,
      zoneName: closest.zoneName,
      boundarySummary: `Within surveyed pilot corridor (${closest.zoneName})`,
      nearestLandmarks: ranked.slice(0, 3).map(({ id, label, zoneName, distanceMetres }) => ({
        id,
        label,
        zoneName,
        distanceMetres,
      })),
    };
  }

  return {
    status: 'outside_coverage',
    zoneId: null,
    zoneName: 'Outside Surveyed Corridors',
    boundarySummary:
      'Selected location is outside surveyed night corridors. Select a nearby known landmark or use live Google Maps walking directions.',
    nearestLandmarks: ranked.slice(0, 3).map(({ id, label, zoneName, distanceMetres }) => ({
      id,
      label,
      zoneName,
      distanceMetres,
    })),
  };
}

interface SearchState {
  nodeId: string;
  elapsedMinutes: number;
  elapsedSeconds: number;
  affectedMetres: Decimal;
  unknownMetres: Decimal;
  totalMetres: Decimal;
  visitedNodes: string[];
  edgeIds: string[];
  /** Track segmentIds already counted as affected so overlapping notices never double-count metres */
  countedAffectedSegments: Set<string>;
}

/**
 * Pure time-expanded pedestrian route planner (Guide §5 & §12C).
 *
 * 1. Computes fastest available arrival time T using earliest-arrival priority expansion.
 * 2. Searches simple paths within T + maxExtraMinutes, tracking visited nodes to prevent
 *    gate-waiting loops, preferring lower affectedMetres then lower unknownMetres at equal time.
 * 3. Deduplicates affected metres per segment even when multiple notices overlap.
 * 4. Caps search expansions and surfaces partialResult explicitly.
 */
export interface RouteSafetyInputs {
  ratings?: AreaSafetyRating[];
  incidentPins?: GeoIncidentPin[];
  newsBriefs?: NewsSafetyBrief[];
}

export function computeCampusRoutes(
  snapshot: GraphSnapshot,
  notices: CorridorNotice[],
  req: RouteSearchRequest,
  safetyInputs?: RouteSafetyInputs,
): RouteSearchResponse {
  const departAtMs = Date.parse(req.departAtUtc);
  const validDepartMs = Number.isFinite(departAtMs) ? departAtMs : Date.now();
  const departIst = utcMsToIstClock(validDepartMs);
  const afterDark = isAfterDarkIst(validDepartMs);
  const rawExtraMinutes = Number.isFinite(req.maxExtraMinutes) ? req.maxExtraMinutes : 0;
  const maxExtraMinutes = Math.max(0, Math.min(30, Math.floor(rawExtraMinutes)));
  const maxExpansions = Math.max(20, req.maxExpansions ?? DEFAULT_MAX_EXPANSIONS);
  const stepFreeOnly = Boolean(req.stepFreeOnly);
  const routePriority = req.routePriority ?? 'safest_balanced';
  const safetyCtx = {
    ratings: safetyInputs?.ratings ?? [],
    incidentPins: safetyInputs?.incidentPins ?? snapshot.incidentPins ?? [],
    newsBriefs: safetyInputs?.newsBriefs ?? [],
    prioritizePoliceHospitals: req.prioritizePoliceHospitals ?? true,
    prioritizeResidentialGuards: req.prioritizeResidentialGuards ?? true,
    avoidLateNightGatherings: req.avoidLateNightGatherings ?? true,
    includeNewsRiskFactor: req.includeNewsRiskFactor ?? true,
    routePriority,
  };

  const nodeMap = new Map<string, GraphNode>();
  for (const n of snapshot.nodes) nodeMap.set(n.id, n);

  const edgeMap = new Map<string, GraphEdge>();
  const adjacency = new Map<string, GraphEdge[]>();
  for (const e of snapshot.edges) {
    edgeMap.set(e.id, e);
    const list = adjacency.get(e.fromNodeId) ?? [];
    list.push(e);
    adjacency.set(e.fromNodeId, list);
  }

  const origin = nodeMap.get(req.originId) ?? null;
  const destination = nodeMap.get(req.destinationId) ?? null;
  const validUntilUtc = new Date(validDepartMs + 15 * 60 * 1000).toISOString();

  if (!origin || !destination) {
    return {
      origin,
      destination,
      departAtUtc: new Date(validDepartMs).toISOString(),
      departAtIst: departIst.formatted,
      afterDarkWindow: afterDark,
      graphRevision: snapshot.graphRevision,
      conditionRevision: snapshot.conditionRevision,
      validUntilUtc,
      partialResult: false,
      expansions: 0,
      maxExpansions,
      coverage: {
        status: 'outside_coverage',
        zoneId: null,
        zoneName: 'Unknown Landmark',
        boundarySummary: 'Select both a known origin and destination from the directory.',
      },
      options: [],
      excludedReasons: [],
      noRouteReason: 'Origin or destination landmark could not be found in the current graph revision.',
      reachablePickups: [],
    };
  }

  if (origin.id === destination.id) {
    return {
      origin,
      destination,
      departAtUtc: new Date(validDepartMs).toISOString(),
      departAtIst: departIst.formatted,
      afterDarkWindow: afterDark,
      graphRevision: snapshot.graphRevision,
      conditionRevision: snapshot.conditionRevision,
      validUntilUtc,
      partialResult: false,
      expansions: 0,
      maxExpansions,
      coverage: evaluatePointCoverage(origin.position, snapshot),
      options: [],
      excludedReasons: [],
      noRouteReason: 'Origin and destination are the same landmark. Choose a different destination to compare walks.',
      reachablePickups: [],
    };
  }

  const excludedReasonsSet = new Set<string>();

  // --- Phase 1: Find fastest available walk T (Dijkstra earliest arrival, 1-min rounded up) ---
  let fastestMinutes: number | null = null;
  {
    const bestTime = new Map<string, number>();
    const queue: Array<{ nodeId: string; elapsedMinutes: number; elapsedSeconds: number }> = [
      { nodeId: origin.id, elapsedMinutes: 0, elapsedSeconds: 0 },
    ];
    bestTime.set(origin.id, 0);

    while (queue.length > 0) {
      queue.sort((a, b) => a.elapsedMinutes - b.elapsedMinutes || a.elapsedSeconds - b.elapsedSeconds);
      const curr = queue.shift()!;
      if (curr.nodeId === destination.id) {
        fastestMinutes = curr.elapsedMinutes;
        break;
      }
      if (curr.elapsedMinutes > (bestTime.get(curr.nodeId) ?? Infinity)) continue;

      for (const edge of adjacency.get(curr.nodeId) ?? []) {
        const edgeMinutes = Math.ceil(edge.travelSeconds / 60);
        const startMs = validDepartMs + curr.elapsedMinutes * 60 * 1000;
        const endMs = validDepartMs + (curr.elapsedMinutes + edgeMinutes) * 60 * 1000;
        const check = evaluateEdgeEligibility(edge, startMs, endMs, stepFreeOnly);
        if (!check.allowed) {
          if (check.reason) excludedReasonsSet.add(check.reason);
          continue;
        }
        const nextMin = curr.elapsedMinutes + edgeMinutes;
        if (nextMin < (bestTime.get(edge.toNodeId) ?? Infinity)) {
          bestTime.set(edge.toNodeId, nextMin);
          queue.push({
            nodeId: edge.toNodeId,
            elapsedMinutes: nextMin,
            elapsedSeconds: curr.elapsedSeconds + edge.travelSeconds,
          });
        }
      }
    }
  }

  // Compute reachable pickup points from origin regardless of whether destination is reachable
  const reachablePickups = computeReachablePickups(
    origin,
    snapshot,
    notices,
    adjacency,
    nodeMap,
    validDepartMs,
    afterDark,
    stepFreeOnly,
  );

  if (fastestMinutes === null) {
    const excludedReasons = Array.from(excludedReasonsSet);
    const noRouteReason =
      excludedReasons.length > 0
        ? `No open surveyed route available at ${departIst.formatted}: ${excludedReasons[0]}.`
        : `${destination.label} is not connected to ${origin.label} in the current surveyed network. Never cut across unmapped land—choose a connected landmark, a ride pickup bay, or Help.`;

    return {
      origin,
      destination,
      departAtUtc: new Date(validDepartMs).toISOString(),
      departAtIst: departIst.formatted,
      afterDarkWindow: afterDark,
      graphRevision: snapshot.graphRevision,
      conditionRevision: snapshot.conditionRevision,
      validUntilUtc,
      partialResult: false,
      expansions: 0,
      maxExpansions,
      coverage: evaluatePointCoverage(origin.position, snapshot),
      options: [],
      excludedReasons,
      noRouteReason,
      reachablePickups,
    };
  }

  // --- Phase 2: Bounded simple-path alternative search within T + maxExtraMinutes ---
  const timeBudgetMinutes = fastestMinutes + maxExtraMinutes;
  const frontier: SearchState[] = [
    {
      nodeId: origin.id,
      elapsedMinutes: 0,
      elapsedSeconds: 0,
      affectedMetres: new Decimal(0),
      unknownMetres: new Decimal(0),
      totalMetres: new Decimal(0),
      visitedNodes: [origin.id],
      edgeIds: [],
      countedAffectedSegments: new Set<string>(),
    },
  ];

  // Dominance table keyed by (nodeId, elapsedMinutes, visitedSignature)
  const dominance = new Map<string, { affected: Decimal; unknown: Decimal }>();
  const candidateStates: SearchState[] = [];
  let expansions = 0;
  let partialResult = false;

  while (frontier.length > 0) {
    if (expansions >= maxExpansions) {
      partialResult = true;
      break;
    }

    // Priority: earliest arrival, then least affected metres, then least unknown metres
    frontier.sort(
      (a, b) =>
        a.elapsedMinutes - b.elapsedMinutes ||
        a.affectedMetres.comparedTo(b.affectedMetres) ||
        a.unknownMetres.comparedTo(b.unknownMetres),
    );

    const curr = frontier.shift()!;
    expansions++;

    if (curr.nodeId === destination.id) {
      candidateStates.push(curr);
      continue;
    }

    for (const edge of adjacency.get(curr.nodeId) ?? []) {
      // Prevent loops (including waiting loops at gates)
      if (curr.visitedNodes.includes(edge.toNodeId)) continue;

      const edgeMinutes = Math.ceil(edge.travelSeconds / 60);
      const nextMinutes = curr.elapsedMinutes + edgeMinutes;
      if (nextMinutes > timeBudgetMinutes) continue;

      const startMs = validDepartMs + curr.elapsedMinutes * 60 * 1000;
      const endMs = validDepartMs + nextMinutes * 60 * 1000;
      const check = evaluateEdgeEligibility(edge, startMs, endMs, stepFreeOnly);
      if (!check.allowed) {
        if (check.reason) excludedReasonsSet.add(check.reason);
        continue;
      }

      const edgeMetres = new Decimal(edge.metres);
      const activeNotices = getActiveNoticesForSegment(
        notices,
        edge.segmentId,
        startMs,
        isAfterDarkIst(startMs),
      );

      const nextCounted = new Set(curr.countedAffectedSegments);
      let nextAffected = curr.affectedMetres;
      if (activeNotices.length > 0 && !nextCounted.has(edge.segmentId)) {
        nextCounted.add(edge.segmentId);
        nextAffected = nextAffected.plus(edgeMetres);
      }

      const nextUnknown =
        edge.coverageStatus === 'limited_info'
          ? curr.unknownMetres.plus(edgeMetres)
          : curr.unknownMetres;

      const nextVisited = [...curr.visitedNodes, edge.toNodeId];
      const visitedKey = [...nextVisited].sort().join(',');
      const domKey = `${edge.toNodeId}|${nextMinutes}|${visitedKey}`;
      const existing = dominance.get(domKey);
      if (
        existing &&
        (existing.affected.lt(nextAffected) ||
          (existing.affected.eq(nextAffected) && existing.unknown.lte(nextUnknown)))
      ) {
        continue;
      }
      dominance.set(domKey, { affected: nextAffected, unknown: nextUnknown });

      frontier.push({
        nodeId: edge.toNodeId,
        elapsedMinutes: nextMinutes,
        elapsedSeconds: curr.elapsedSeconds + edge.travelSeconds,
        affectedMetres: nextAffected,
        unknownMetres: nextUnknown,
        totalMetres: curr.totalMetres.plus(edgeMetres),
        visitedNodes: nextVisited,
        edgeIds: [...curr.edgeIds, edge.id],
        countedAffectedSegments: nextCounted,
      });
    }
  }

  // Deduplicate by edge sequence and build RouteOptions
  const seenSignatures = new Set<string>();
  const rawOptions: RouteOption[] = [];

  for (const state of candidateStates) {
    const sig = state.edgeIds.join('>');
    if (seenSignatures.has(sig)) continue;
    seenSignatures.add(sig);

    const steps: RouteStep[] = [];
    const geometry: LatLng[] = [];
    const noticeMap = new Map<string, NoticeSummary>();
    let oldestCheckMs: number | null = null;
    let currentMin = 0;

    for (const edgeId of state.edgeIds) {
      const edge = edgeMap.get(edgeId)!;
      const edgeMin = Math.ceil(edge.travelSeconds / 60);
      const startMs = validDepartMs + currentMin * 60 * 1000;
      const segNotices = getActiveNoticesForSegment(
        notices,
        edge.segmentId,
        startMs,
        isAfterDarkIst(startMs),
      );
      for (const n of segNotices) noticeMap.set(n.noticeId, n);

      if (edge.lastCheckedAtUtc) {
        const ms = Date.parse(edge.lastCheckedAtUtc);
        if (oldestCheckMs === null || ms < oldestCheckMs) oldestCheckMs = ms;
      }

      const fromNode = nodeMap.get(edge.fromNodeId)!;
      const toNode = nodeMap.get(edge.toNodeId)!;
      steps.push({
        edgeId: edge.id,
        segmentId: edge.segmentId,
        fromLabel: fromNode.label,
        toLabel: toNode.label,
        segmentLabel: edge.label,
        metres: new Decimal(edge.metres).toDecimalPlaces(1).toFixed(1),
        travelMinutes: edgeMin,
        accessibility: edge.accessibility,
        coverageStatus: edge.coverageStatus,
        lastCheckedAtUtc: edge.lastCheckedAtUtc,
        activeNotices: segNotices,
        path: edge.path,
      });

      for (const pt of edge.path) {
        const prev = geometry[geometry.length - 1];
        if (!prev || prev.lat !== pt.lat || prev.lng !== pt.lng) {
          geometry.push(pt);
        }
      }
      currentMin += edgeMin;
    }

    const totalDist = state.totalMetres.toDecimalPlaces(1);
    const affectedDist = state.affectedMetres.toDecimalPlaces(1);
    const unknownDist = state.unknownMetres.toDecimalPlaces(1);
    const affectedPct = totalDist.gt(0)
      ? affectedDist.div(totalDist).mul(100).toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN).toFixed(1)
      : '0.0';

    const traversedEdges = state.edgeIds.map((eid) => edgeMap.get(eid)!);
    const safetyBreakdown = evaluateRouteSafetyBreakdown(
      traversedEdges,
      affectedDist.toFixed(1),
      totalDist.toFixed(1),
      safetyCtx,
    );

    rawOptions.push({
      optionId: `opt-${rawOptions.length + 1}-${state.edgeIds.join('_')}`,
      title: '',
      subtitle: '',
      edgeIds: state.edgeIds,
      segmentIds: steps.map((s) => s.segmentId),
      geometry,
      durationMinutes: state.elapsedMinutes,
      durationSeconds: state.elapsedSeconds,
      distanceMetres: totalDist.toFixed(1),
      affectedMetres: affectedDist.toFixed(1),
      unknownMetres: unknownDist.toFixed(1),
      affectedPercent: affectedPct,
      lastCheckedAtUtc: oldestCheckMs ? new Date(oldestCheckMs).toISOString() : null,
      notices: Array.from(noticeMap.values()),
      steps,
      explanation: '',
      tradeOffWarning: null,
      isFastest: state.elapsedMinutes === fastestMinutes,
      safetyBreakdown,
    });
  }

  // Sort: fastest first, then higher safety score, then lower affected metres, then lower unknown metres
  rawOptions.sort((a, b) => {
    if (a.durationMinutes !== b.durationMinutes) return a.durationMinutes - b.durationMinutes;
    const scoreCmp = new Decimal(b.safetyBreakdown?.overallScore ?? '0').comparedTo(
      new Decimal(a.safetyBreakdown?.overallScore ?? '0'),
    );
    if (scoreCmp !== 0) return scoreCmp;
    const affCmp = new Decimal(a.affectedMetres).comparedTo(new Decimal(b.affectedMetres));
    if (affCmp !== 0) return affCmp;
    return new Decimal(a.unknownMetres).comparedTo(new Decimal(b.unknownMetres));
  });

  // Select Pareto-meaningful options (fastest + distinct safer/higher-priority alternatives)
  const selectedOptions: RouteOption[] = [];
  if (rawOptions.length > 0) {
    const fastest = rawOptions[0];
    selectedOptions.push(fastest);

    let bestAffectedSoFar = new Decimal(fastest.affectedMetres);
    let bestScoreSoFar = new Decimal(fastest.safetyBreakdown?.overallScore ?? '0');
    for (let i = 1; i < rawOptions.length; i++) {
      const cand = rawOptions[i];
      const candAffected = new Decimal(cand.affectedMetres);
      const candScore = new Decimal(cand.safetyBreakdown?.overallScore ?? '0');
      const isDistinctExposure = candAffected.lt(bestAffectedSoFar);
      const isBetterSafetyOrPreference = candScore.gt(bestScoreSoFar);
      const isBetterCoverage =
        candAffected.eq(bestAffectedSoFar) &&
        new Decimal(cand.unknownMetres).lt(new Decimal(fastest.unknownMetres));
      if (isDistinctExposure || isBetterSafetyOrPreference || isBetterCoverage) {
        selectedOptions.push(cand);
        bestAffectedSoFar = Decimal.min(bestAffectedSoFar, candAffected);
        bestScoreSoFar = Decimal.max(bestScoreSoFar, candScore);
      }
      if (selectedOptions.length >= 3) break;
    }
  }

  // Populate clear, human-readable titles, explanations, and trade-off warnings (Guide §5)
  const fastestRef = selectedOptions[0];
  selectedOptions.forEach((opt, idx) => {
    const aff = new Decimal(opt.affectedMetres);
    const unk = new Decimal(opt.unknownMetres);
    const viaNames = opt.steps.map((s) => s.segmentLabel).join(' → ');

    if (idx === 0) {
      opt.title = `Walk A · Fastest (${opt.durationMinutes} min)`;
      opt.subtitle = viaNames;
      if (aff.gt(0)) {
        const categories = Array.from(new Set(opt.notices.map((n) => formatCategory(n.category)))).join(', ');
        opt.explanation = `Fastest path at ${opt.durationMinutes} min, but passes ${aff.toFixed(0)} m under active ${categories.toLowerCase()} notice.`;
      } else if (unk.gt(0)) {
        opt.explanation = `Fastest path at ${opt.durationMinutes} min with no active notices; includes ${unk.toFixed(0)} m with limited recent verification.`;
      } else {
        opt.explanation = `Fastest path at ${opt.durationMinutes} min with no active notices across verified segments.`;
      }
    } else {
      const extraMin = opt.durationMinutes - fastestRef.durationMinutes;
      const letter = String.fromCharCode(65 + idx);
      opt.title =
        aff.eq(0) && new Decimal(fastestRef.affectedMetres).gt(0)
          ? `Walk ${letter} · Avoids active notice (+${extraMin} min)`
          : `Walk ${letter} · Alternative (+${extraMin} min)`;
      opt.subtitle = viaNames;

      const avoided = new Decimal(fastestRef.affectedMetres).minus(aff);
      const parts: string[] = [];
      if (avoided.gt(0)) {
        parts.push(`Avoids ${avoided.toFixed(0)} m of active advisories for ${extraMin} extra min`);
      } else {
        parts.push(`Takes ${extraMin} extra min via alternate segments`);
      }
      if (unk.gt(0)) {
        parts.push(`includes ${unk.toFixed(0)} m with limited recent information`);
      } else {
        parts.push('all segments recently verified');
      }
      opt.explanation = `${parts.join('; ')}.`;

      const extraUnknown = unk.minus(new Decimal(fastestRef.unknownMetres));
      if (extraUnknown.gte(80)) {
        opt.tradeOffWarning = `Trade-off: avoids active notices but uses ${extraUnknown.toFixed(0)} m more path with limited recent verification.`;
      }
    }
  });

  return {
    origin,
    destination,
    departAtUtc: new Date(validDepartMs).toISOString(),
    departAtIst: departIst.formatted,
    afterDarkWindow: afterDark,
    graphRevision: snapshot.graphRevision,
    conditionRevision: snapshot.conditionRevision,
    validUntilUtc,
    partialResult,
    expansions,
    maxExpansions,
    coverage: evaluatePointCoverage(origin.position, snapshot),
    options: selectedOptions,
    excludedReasons: Array.from(excludedReasonsSet),
    noRouteReason: null,
    reachablePickups,
  };
}

function computeReachablePickups(
  origin: GraphNode,
  snapshot: GraphSnapshot,
  notices: CorridorNotice[],
  adjacency: Map<string, GraphEdge[]>,
  nodeMap: Map<string, GraphNode>,
  departAtMs: number,
  afterDark: boolean,
  stepFreeOnly: boolean,
) {
  const results: RouteSearchResponse['reachablePickups'] = [];

  for (const pickup of snapshot.pickupPoints) {
    if (pickup.zoneId !== origin.zoneId) continue;

    // Short BFS/Dijkstra from origin to pickup.entranceNodeId
    const best = new Map<string, { min: number; edgeIds: string[]; metres: Decimal }>();
    const queue: Array<{ nodeId: string; min: number; edgeIds: string[]; metres: Decimal }> = [
      { nodeId: origin.id, min: 0, edgeIds: [], metres: new Decimal(0) },
    ];
    best.set(origin.id, { min: 0, edgeIds: [], metres: new Decimal(0) });

    let found: { min: number; edgeIds: string[]; metres: Decimal } | null = null;
    while (queue.length > 0) {
      queue.sort((a, b) => a.min - b.min);
      const curr = queue.shift()!;
      if (curr.nodeId === pickup.entranceNodeId) {
        found = curr;
        break;
      }
      for (const edge of adjacency.get(curr.nodeId) ?? []) {
        const edgeMin = Math.ceil(edge.travelSeconds / 60);
        const startMs = departAtMs + curr.min * 60 * 1000;
        const endMs = departAtMs + (curr.min + edgeMin) * 60 * 1000;
        const check = evaluateEdgeEligibility(edge, startMs, endMs, stepFreeOnly);
        if (!check.allowed) continue;
        const nextMin = curr.min + edgeMin;
        const prev = best.get(edge.toNodeId);
        if (!prev || nextMin < prev.min) {
          const nextState = {
            nodeId: edge.toNodeId,
            min: nextMin,
            edgeIds: [...curr.edgeIds, edge.id],
            metres: curr.metres.plus(new Decimal(edge.metres)),
          };
          best.set(edge.toNodeId, nextState);
          queue.push(nextState);
        }
      }
    }

    if (!found) continue;

    const arrivalMs = departAtMs + found.min * 60 * 1000;
    const permittedNow = isWithinAccessWindow(
      {
        days: [0, 1, 2, 3, 4, 5, 6],
        openLocal: pickup.openLocal,
        closeLocal: pickup.closeLocal,
        source: 'Pickup schedule',
        verifiedAtUtc: pickup.verifiedDateUtc,
      },
      arrivalMs,
    );

    const edgeById = new Map(snapshot.edges.map((e) => [e.id, e]));
    const walkSteps: RouteStep[] = [];
    const walkGeometry: LatLng[] = [];
    let tMin = 0;

    for (const eid of found.edgeIds) {
      const e = edgeById.get(eid)!;
      const eMin = Math.ceil(e.travelSeconds / 60);
      const segStartMs = departAtMs + tMin * 60 * 1000;
      walkSteps.push({
        edgeId: e.id,
        segmentId: e.segmentId,
        fromLabel: nodeMap.get(e.fromNodeId)!.label,
        toLabel: nodeMap.get(e.toNodeId)!.label,
        segmentLabel: e.label,
        metres: new Decimal(e.metres).toDecimalPlaces(1).toFixed(1),
        travelMinutes: eMin,
        accessibility: e.accessibility,
        coverageStatus: e.coverageStatus,
        lastCheckedAtUtc: e.lastCheckedAtUtc,
        activeNotices: getActiveNoticesForSegment(
          notices,
          e.segmentId,
          segStartMs,
          isAfterDarkIst(segStartMs),
        ),
        path: e.path,
      });
      for (const pt of e.path) walkGeometry.push(pt);
      tMin += eMin;
    }

    results.push({
      pickup,
      walkMinutes: found.min,
      walkMetres: found.metres.toDecimalPlaces(1).toFixed(1),
      permittedNow,
      walkSteps,
      walkGeometry,
    });
  }

  return results.sort((a, b) => a.walkMinutes - b.walkMinutes);
}

export function formatCategory(category: string): string {
  switch (category) {
    case 'lighting_fault':
      return 'Lighting fault';
    case 'obstruction':
      return 'Obstruction';
    case 'damaged_path':
      return 'Damaged path';
    case 'perceived_isolation':
      return 'Perceived isolation';
    default:
      return category;
  }
}
