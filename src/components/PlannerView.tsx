import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Car,
  ChevronDown,
  ChevronUp,
  Clock,
  Crosshair,
  Flag,
  Newspaper,
  Radio,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Train,
} from 'lucide-react';
import { formatCategory } from '../domain/routing';
import type {
  CorridorNotice,
  GraphNode,
  GraphSnapshot,
  LatLng,
  NewsSafetyBrief,
  PickupPoint,
  RoutePriorityMode,
  RouteSearchResponse,
} from '../domain/types';
import { useChennaiAutocomplete, type ResolvedGooglePlace } from '../hooks/useChennaiAutocomplete';
import { api, type TransitPlace } from '../lib/api';
import { CampusMap, type LiveGoogleRouteSummary } from './CampusMap';

interface CorridorPreset {
  id: string;
  label: string;
  originId: string;
  destinationId: string;
}

const CORRIDOR_PRESETS: CorridorPreset[] = [
  { id: 'potheri-fixture', label: 'Potheri (S → D)', originId: 'node-S', destinationId: 'node-D' },
  { id: 'guindy-adyar', label: 'Guindy → Adyar', originId: 'node-G1', destinationId: 'node-G4' },
  { id: 'tambaram-corridor', label: 'Tambaram → Sanatorium', originId: 'node-T1', destinationId: 'node-T4' },
  { id: 'velachery-omr', label: 'Velachery → OMR', originId: 'node-V1', destinationId: 'node-V4' },
  { id: 'disconnected-x', label: 'Disconnected test (X)', originId: 'node-S', destinationId: 'node-X' },
];

const PILOT_AREA_TO_PRESET: Record<string, CorridorPreset> = {
  Guindy: CORRIDOR_PRESETS[1],
  Tambaram: CORRIDOR_PRESETS[2],
  Velachery: CORRIDOR_PRESETS[3],
};

interface PlannerViewProps {
  graph: GraphSnapshot | null;
  activeNotices: CorridorNotice[];
  conditionRevision: number;
  theme: 'dark' | 'light';
  hasMapsApiKey: boolean;
  textOnlyMode: boolean;
  onToggleTextOnly: () => void;
  onOpenRideWithContext: (
    pickup: PickupPoint | null,
    destinationLabel: string,
    destinationPos: LatLng | null,
  ) => void;
  onStartSafeWalk: (ctx: {
    originLabel: string;
    destinationLabel: string;
    zoneId: string;
    routeGeometry: LatLng[];
  }) => void;
  onOpenReportForSegment: (segmentId: string) => void;
  onOpenHelp: () => void;
  onConditionsUpdated: () => Promise<void>;
}

function cleanNodeLabel(label: string): string {
  return label.replace(/\s*\(Pilot Fixture\)|\s*\(Pilot\)/g, '');
}

export function PlannerView({
  graph,
  activeNotices,
  conditionRevision,
  theme,
  hasMapsApiKey,
  textOnlyMode,
  onToggleTextOnly,
  onOpenRideWithContext,
  onStartSafeWalk,
  onOpenReportForSegment,
  onOpenHelp,
  onConditionsUpdated,
}: PlannerViewProps) {
  const [searchMode, setSearchMode] = useState<'surveyed' | 'transit' | 'chennai_live'>('surveyed');

  // Surveyed night walks state
  const [originId, setOriginId] = useState<string>('node-S');
  const [destinationId, setDestinationId] = useState<string>('node-D');
  const [departPreset, setDepartPreset] = useState<'20:00_ist' | '22:30_ist' | '10:00_ist'>('20:00_ist');
  const [gateClosingPreset, setGateClosingPreset] = useState<'20:15' | '20:05'>('20:15');
  const [maxExtraMinutes, setMaxExtraMinutes] = useState<number>(3);
  const [stepFreeOnly, setStepFreeOnly] = useState<boolean>(false);
  const [showFilters, setShowFilters] = useState<boolean>(false);

  const [routePriority, setRoutePriority] = useState<RoutePriorityMode>('safest_balanced');
  const [prioritizePoliceHospitals, setPrioritizePoliceHospitals] = useState<boolean>(true);
  const [prioritizeResidentialGuards, setPrioritizeResidentialGuards] = useState<boolean>(true);
  const [avoidLateNightGatherings, setAvoidLateNightGatherings] = useState<boolean>(true);
  const [includeNewsRiskFactor, setIncludeNewsRiskFactor] = useState<boolean>(true);

  const [newsBrief, setNewsBrief] = useState<NewsSafetyBrief | null>(null);
  const [newsLoading, setNewsLoading] = useState<boolean>(false);
  const [newsError, setNewsError] = useState<string | null>(null);

  const [routeResult, setRouteResult] = useState<RouteSearchResponse | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [expandedItineraryId, setExpandedItineraryId] = useState<string | null>(null);
  const [isLoadingRoutes, setIsLoadingRoutes] = useState<boolean>(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  // Chennai Transit SQLite directory state
  const [transitQuery, setTransitQuery] = useState<string>('');
  const [transitArea, setTransitArea] = useState<'Guindy' | 'Tambaram' | 'Velachery' | ''>('Guindy');
  const [transitFeed, setTransitFeed] = useState<'cmrl' | 'suburban' | 'mtc' | ''>('');
  const [transitResults, setTransitResults] = useState<TransitPlace[]>([]);
  const [transitHasMore, setTransitHasMore] = useState<boolean>(false);
  const [transitLoading, setTransitLoading] = useState<boolean>(false);
  const [transitError, setTransitError] = useState<string | null>(null);
  const [selectedTransitPlace, setSelectedTransitPlace] = useState<TransitPlace | null>(null);

  // Live Google Places state
  const [liveOriginQuery, setLiveOriginQuery] = useState<string>('');
  const [liveDestQuery, setLiveDestQuery] = useState<string>('');
  const [liveOriginPlace, setLiveOriginPlace] = useState<ResolvedGooglePlace | null>(null);
  const [liveDestPlace, setLiveDestPlace] = useState<ResolvedGooglePlace | null>(null);
  const [liveRouteSummary, setLiveRouteSummary] = useState<LiveGoogleRouteSummary | null>(null);
  const [liveRouteError, setLiveRouteError] = useState<string | null>(null);

  const originAuto = useChennaiAutocomplete(
    searchMode === 'chennai_live' && !liveOriginPlace ? liveOriginQuery : '',
  );
  const destAuto = useChennaiAutocomplete(
    searchMode === 'chennai_live' && !liveDestPlace ? liveDestQuery : '',
  );

  const departAtUtc = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    if (departPreset === '20:00_ist') return `${today}T14:30:00.000Z`;
    if (departPreset === '22:30_ist') return `${today}T17:00:00.000Z`;
    return `${today}T04:30:00.000Z`;
  }, [departPreset]);

  const abortRef = useRef<AbortController | null>(null);

  const fetchRoutes = useCallback(async () => {
    if (searchMode !== 'surveyed') return;
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoadingRoutes(true);
    setRouteError(null);

    try {
      const res = await api.searchRoutes(
        {
          originId,
          destinationId,
          departAtUtc,
          maxExtraMinutes,
          stepFreeOnly,
          gateClosingPreset,
          routePriority,
          prioritizePoliceHospitals,
          prioritizeResidentialGuards,
          avoidLateNightGatherings,
          includeNewsRiskFactor,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setRouteResult(res);
      setSelectedOptionId((prev) =>
        prev && res.options.some((o) => o.optionId === prev)
          ? prev
          : res.options[0]?.optionId ?? null,
      );
      setExpandedItineraryId((prev) =>
        prev && res.options.some((o) => o.optionId === prev)
          ? prev
          : res.options[0]?.optionId ?? null,
      );
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') return;
      setRouteError(err instanceof Error ? err.message : 'Unable to compute walking options.');
    } finally {
      if (!controller.signal.aborted) {
        setIsLoadingRoutes(false);
      }
    }
  }, [
    searchMode,
    originId,
    destinationId,
    departAtUtc,
    maxExtraMinutes,
    stepFreeOnly,
    gateClosingPreset,
    routePriority,
    prioritizePoliceHospitals,
    prioritizeResidentialGuards,
    avoidLateNightGatherings,
    includeNewsRiskFactor,
  ]);

  useEffect(() => {
    void fetchRoutes();
    return () => {
      abortRef.current?.abort();
    };
  }, [fetchRoutes, conditionRevision]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible' && searchMode === 'surveyed') {
        void fetchRoutes();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [fetchRoutes, searchMode]);

  // Query Chennai Transit SQLite directory when Transit tab is active
  useEffect(() => {
    if (searchMode !== 'transit') return;
    const trimmed = transitQuery.trim();
    if (!transitArea && trimmed.length < 2) {
      setTransitResults([]);
      setTransitHasMore(false);
      setTransitError(null);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setTransitLoading(true);
      setTransitError(null);
      try {
        const res = await api.searchTransit(
          {
            q: trimmed || undefined,
            area: transitArea || undefined,
            feed: transitFeed || undefined,
            limit: 30,
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setTransitResults(res.places);
        setTransitHasMore(res.hasMore);
        setSelectedTransitPlace((prev) =>
          prev && res.places.some((p) => p.id === prev.id) ? prev : res.places[0] ?? null,
        );
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') return;
        setTransitError(err instanceof Error ? err.message : 'Transit directory unavailable.');
      } finally {
        if (!controller.signal.aborted) {
          setTransitLoading(false);
        }
      }
    }, 180);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [searchMode, transitQuery, transitArea, transitFeed]);

  const originNode = useMemo(
    () => graph?.nodes.find((n) => n.id === originId) ?? null,
    [graph, originId],
  );
  const destinationNode = useMemo(
    () => graph?.nodes.find((n) => n.id === destinationId) ?? null,
    [graph, destinationId],
  );
  const nearestPickup = routeResult?.reachablePickups[0]?.pickup ?? null;

  const handleScanLocalNews = async () => {
    const activeZone = originNode?.zoneId ?? 'potheri-pilot';
    const areaQuery = originNode?.zoneName ?? 'Potheri SRM Chennai';
    setNewsLoading(true);
    setNewsError(null);
    try {
      const res = await api.fetchNewsSafetyBrief({ areaQuery, zoneId: activeZone });
      setNewsBrief(res.brief);
      await onConditionsUpdated();
      await fetchRoutes();
    } catch (err: unknown) {
      setNewsError(
        err instanceof Error ? err.message : 'Could not fetch live news safety report right now.',
      );
    } finally {
      setNewsLoading(false);
    }
  };

  const handleUseGps = () => {
    setGpsNotice(null);
    if (!navigator.geolocation) {
      setGpsNotice('Location services unavailable. Select a landmark manually.');
      return;
    }
    setGpsNotice('Checking nearest surveyed Chennai landmark…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!graph) return;
        let closest: GraphNode | null = null;
        let bestSq = Infinity;
        for (const node of graph.nodes) {
          const dLat = node.position.lat - pos.coords.latitude;
          const dLng = node.position.lng - pos.coords.longitude;
          const sq = dLat * dLat + dLng * dLng;
          if (sq < bestSq) {
            bestSq = sq;
            closest = node;
          }
        }
        const approxKm = Math.sqrt(bestSq) * 111;
        if (closest && approxKm <= 1.5) {
          setOriginId(closest.id);
          setGpsNotice(`Matched nearest landmark: ${cleanNodeLabel(closest.label)}.`);
        } else if (closest) {
          setGpsNotice(
            `~${approxKm.toFixed(1)} km outside surveyed corridors. Closest landmark: ${cleanNodeLabel(closest.label)}.`,
          );
        }
      },
      () => {
        setGpsNotice('Location access denied. Manual search remains active.');
      },
      { enableHighAccuracy: false, timeout: 6000 },
    );
  };

  const handleLiveRouteResult = useCallback(
    (summary: LiveGoogleRouteSummary | null, error: string | null) => {
      setLiveRouteSummary(summary);
      setLiveRouteError(error);
    },
    [],
  );

  return (
    <div id="planner-workspace" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Column: Search + Route Comparison / Transit Results */}
      <div className="lg:col-span-5 flex flex-col gap-4">
        <section
          aria-label="Route and transit search"
          className="bg-white dark:bg-[#131820] border border-slate-200 dark:border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-4"
        >
          <div className="space-y-3">
            <h1 className="font-display text-lg font-semibold tracking-tight text-slate-950 dark:text-slate-50">
              Plan After-Dark Travel
            </h1>

            <div
              role="tablist"
              aria-label="Planner mode"
              className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0C0F14] border border-slate-200/80 dark:border-white/[0.08]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={searchMode === 'surveyed'}
                onClick={() => {
                  setSearchMode('surveyed');
                  setSelectedTransitPlace(null);
                }}
                className={`px-2 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap text-center ${
                  searchMode === 'surveyed'
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-amber-500/15 dark:text-amber-300 dark:ring-1 dark:ring-amber-500/40'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-200'
                }`}
              >
                Night Walks
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={searchMode === 'transit'}
                onClick={() => setSearchMode('transit')}
                className={`px-2 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap text-center ${
                  searchMode === 'transit'
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-amber-500/15 dark:text-amber-300 dark:ring-1 dark:ring-amber-500/40'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-200'
                }`}
              >
                Chennai Transit
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={searchMode === 'chennai_live'}
                onClick={() => {
                  setSearchMode('chennai_live');
                  setSelectedTransitPlace(null);
                }}
                className={`px-2 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap text-center ${
                  searchMode === 'chennai_live'
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-amber-500/15 dark:text-amber-300 dark:ring-1 dark:ring-amber-500/40'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-200'
                }`}
              >
                Places Search
              </button>
            </div>
          </div>

          {searchMode === 'surveyed' && (
            <div className="space-y-3.5">
              {/* Quick Pilot Corridors */}
              <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
                {CORRIDOR_PRESETS.map((preset) => {
                  const active = originId === preset.originId && destinationId === preset.destinationId;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setOriginId(preset.originId);
                        setDestinationId(preset.destinationId);
                      }}
                      className={`shrink-0 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-amber-500/12 border-amber-500/70 text-amber-800 dark:text-amber-300'
                          : 'bg-slate-50 dark:bg-[#0C0F14] border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-white/20'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              {/* Origin & Destination */}
              <div className="grid grid-cols-1 gap-2.5">
                <div>
                  <label
                    htmlFor="origin-select"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Start
                  </label>
                  <select
                    id="origin-select"
                    value={originId}
                    onChange={(e) => setOriginId(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm rounded-lg bg-slate-50 dark:bg-[#0C0F14] border border-slate-200 dark:border-white/[0.09] text-slate-950 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                  >
                    {(graph?.nodes ?? []).map((node) => (
                      <option key={node.id} value={node.id}>
                        {cleanNodeLabel(node.label)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="destination-select"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Destination
                  </label>
                  <select
                    id="destination-select"
                    value={destinationId}
                    onChange={(e) => setDestinationId(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm rounded-lg bg-slate-50 dark:bg-[#0C0F14] border border-slate-200 dark:border-white/[0.09] text-slate-950 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                  >
                    {(graph?.nodes ?? []).map((node) => (
                      <option key={node.id} value={node.id}>
                        {cleanNodeLabel(node.label)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Departure Time & Detour Allowance */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label
                    htmlFor="depart-time-select"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Departure (IST)
                  </label>
                  <select
                    id="depart-time-select"
                    value={departPreset}
                    onChange={(e) =>
                      setDepartPreset(e.target.value as '20:00_ist' | '22:30_ist' | '10:00_ist')
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm rounded-lg bg-slate-50 dark:bg-[#0C0F14] border border-slate-200 dark:border-white/[0.09] text-slate-950 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                  >
                    <option value="20:00_ist">20:00 IST (Evening)</option>
                    <option value="22:30_ist">22:30 IST (Late night)</option>
                    <option value="10:00_ist">10:00 IST (Daylight)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="detour-slider" className="font-medium text-slate-600 dark:text-slate-400">
                      Max extra walk
                    </label>
                    <span className="font-mono tabular-nums font-medium text-amber-700 dark:text-amber-400">
                      +{maxExtraMinutes} min
                    </span>
                  </div>
                  <input
                    id="detour-slider"
                    type="range"
                    min={0}
                    max={10}
                    step={1}
                    value={maxExtraMinutes}
                    onChange={(e) => setMaxExtraMinutes(Number(e.target.value))}
                    className="w-full nightwalk-slider"
                  />
                </div>
              </div>

              {/* Collapsible Advanced Filters (keeps primary screen calm) */}
              <div className="pt-1">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-expanded={showFilters}
                    onClick={() => setShowFilters((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                    {showFilters ? 'Hide options' : 'More options (gate, step-free, GPS)'}
                  </button>
                  <button
                    type="button"
                    onClick={handleUseGps}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline"
                  >
                    <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                    Use GPS
                  </button>
                </div>

                {gpsNotice && (
                  <p role="status" className="text-xs text-slate-600 dark:text-slate-400 mt-2">
                    {gpsNotice}
                  </p>
                )}

                {showFilters && (
                  <div className="mt-3 pt-3 border-t border-slate-200 dark:border-white/[0.08] space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="gate-preset-select"
                          className="block font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Gate B closing time
                        </label>
                        <select
                          id="gate-preset-select"
                          value={gateClosingPreset}
                          onChange={(e) => setGateClosingPreset(e.target.value as '20:15' | '20:05')}
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0C0F14] border border-slate-200 dark:border-white/[0.09] text-slate-950 dark:text-slate-100"
                        >
                          <option value="20:15">20:15 IST (Open)</option>
                          <option value="20:05">20:05 IST (Closed)</option>
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="route-priority-select"
                          className="block font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Corridor preference
                        </label>
                        <select
                          id="route-priority-select"
                          value={routePriority}
                          onChange={(e) => setRoutePriority(e.target.value as RoutePriorityMode)}
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0C0F14] border border-slate-200 dark:border-white/[0.09] text-slate-950 dark:text-slate-100"
                        >
                          <option value="safest_balanced">Balanced lighting &amp; patrols</option>
                          <option value="residential_guarded">Guarded residential gates</option>
                          <option value="police_hospital_access">Near police &amp; 24/7 hospitals</option>
                          <option value="restaurants_dining">Open eateries along route</option>
                          <option value="shopping_commercial">Commercial &amp; well-lit streets</option>
                          <option value="hotels_hospitality">24/7 staffed hotels</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-slate-700 dark:text-slate-300">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={stepFreeOnly}
                          onChange={(e) => setStepFreeOnly(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-700 accent-amber-500"
                        />
                        Step-free only
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prioritizePoliceHospitals}
                          onChange={(e) => setPrioritizePoliceHospitals(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-700 accent-amber-500"
                        />
                        Show Police &amp; ER
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prioritizeResidentialGuards}
                          onChange={(e) => setPrioritizeResidentialGuards(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-700 accent-amber-500"
                        />
                        Show Guarded gates
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={avoidLateNightGatherings}
                          onChange={(e) => setAvoidLateNightGatherings(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-700 accent-amber-500"
                        />
                        Flag gathering zones
                      </label>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeNewsRiskFactor}
                          onChange={(e) => setIncludeNewsRiskFactor(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-700 accent-amber-500"
                        />
                        Include news advisories
                      </label>
                      <button
                        type="button"
                        disabled={newsLoading}
                        onClick={() => void handleScanLocalNews()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                      >
                        <Newspaper className="w-3.5 h-3.5" aria-hidden="true" />
                        {newsLoading ? 'Checking…' : 'Check local news'}
                      </button>
                    </div>

                    {newsError && <p className="text-rose-600 dark:text-rose-400">{newsError}</p>}
                    {newsBrief && (
                      <div className="rounded-lg bg-slate-50 dark:bg-[#0C0F14] border border-slate-200 dark:border-white/[0.08] p-2.5 space-y-1">
                        <p className="font-medium text-slate-900 dark:text-slate-100">
                          {newsBrief.areaQuery}
                        </p>
                        <p className="text-slate-600 dark:text-slate-400">{newsBrief.summary}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {searchMode === 'transit' && (
            <div className="space-y-3.5">
              <div className="relative">
                <Search
                  className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search Chennai transit stops, Metro stations, or railway entrances"
                  value={transitQuery}
                  onChange={(e) => setTransitQuery(e.target.value)}
                  placeholder="Search Guindy, A1, Tambaram, Velachery…"
                  className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm rounded-lg bg-slate-50 dark:bg-[#0C0F14] border border-slate-200 dark:border-white/[0.09] text-slate-950 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'Guindy', label: 'Guindy (27)' },
                    { id: 'Tambaram', label: 'Tambaram (15)' },
                    { id: 'Velachery', label: 'Velachery (12)' },
                    { id: '', label: 'All Chennai (4,376)' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => setTransitArea(item.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors ${
                      transitArea === item.id
                        ? 'bg-amber-500/12 border-amber-500/70 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-50 dark:bg-[#0C0F14] border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: '', label: 'All feeds' },
                    { id: 'cmrl', label: 'Metro' },
                    { id: 'suburban', label: 'Suburban' },
                    { id: 'mtc', label: 'MTC Bus' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.label}
                    type="button"
                    onClick={() => setTransitFeed(f.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                      transitFeed === f.id
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-transparent'
                        : 'bg-transparent border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Source: Reclaim Chennai / ChennaiGTFS (ODbL 1.0). Shows static station, entrance, and bus stop coordinates only — confirm footpaths and pickup bays on site.
              </p>
            </div>
          )}

          {searchMode === 'chennai_live' && (
            <div className="space-y-3">
              {!hasMapsApiKey && (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Google Places search requires <code className="font-mono">VITE_GOOGLE_MAPS_API_KEY</code>. Use{' '}
                  <button
                    type="button"
                    onClick={() => setSearchMode('transit')}
                    className="underline font-medium text-amber-700 dark:text-amber-400"
                  >
                    Chennai Transit
                  </button>{' '}
                  for offline stop search across 4,376 Chennai locations.
                </p>
              )}

              <div className="space-y-1">
                <label htmlFor="live-origin-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Starting point
                </label>
                <div className="flex gap-2">
                  <input
                    id="live-origin-input"
                    type="text"
                    value={liveOriginPlace ? liveOriginPlace.displayName : liveOriginQuery}
                    onChange={(e) => {
                      setLiveOriginPlace(null);
                      setLiveOriginQuery(e.target.value);
                    }}
                    placeholder="e.g. Guindy Metro Station"
                    className="flex-1 min-h-[40px] px-3 py-2 text-sm rounded-lg bg-slate-50 dark:bg-[#0C0F14] border border-slate-200 dark:border-white/[0.09] text-slate-950 dark:text-slate-100"
                  />
                  {liveOriginPlace && (
                    <button
                      type="button"
                      onClick={() => {
                        setLiveOriginPlace(null);
                        setLiveOriginQuery('');
                      }}
                      className="px-3 text-xs rounded-lg border border-slate-200 dark:border-white/[0.1]"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {originAuto.error && (
                  <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                    Place search unavailable.
                  </p>
                )}
                {originAuto.suggestions.length > 0 && !liveOriginPlace && (
                  <ul className="rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0C0F14] divide-y divide-slate-100 dark:divide-white/[0.06] max-h-40 overflow-y-auto">
                    {originAuto.suggestions.map((s) => {
                      const pred = s.placePrediction;
                      if (!pred) return null;
                      return (
                        <li key={pred.placeId || pred.text.text}>
                          <button
                            type="button"
                            onClick={async () => {
                              const resolved = await originAuto.selectSuggestion(s);
                              if (resolved) setLiveOriginPlace(resolved);
                            }}
                            className="w-full text-left px-3 py-2 text-xs hover:bg-slate-100 dark:hover:bg-[#1B222D]"
                          >
                            {pred.text.text}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="space-y-1">
                <label htmlFor="live-dest-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Destination
                </label>
                <div className="flex gap-2">
                  <input
                    id="live-dest-input"
                    type="text"
                    value={liveDestPlace ? liveDestPlace.displayName : liveDestQuery}
                    onChange={(e) => {
                      setLiveDestPlace(null);
                      setLiveDestQuery(e.target.value);
                    }}
                    placeholder="e.g. Adyar Depot"
                    className="flex-1 min-h-[40px] px-3 py-2 text-sm rounded-lg bg-slate-50 dark:bg-[#0C0F14] border border-slate-200 dark:border-white/[0.09] text-slate-950 dark:text-slate-100"
                  />
                  {liveDestPlace && (
                    <button
                      type="button"
                      onClick={() => {
                        setLiveDestPlace(null);
                        setLiveDestQuery('');
                      }}
                      className="px-3 text-xs rounded-lg border border-slate-200 dark:border-white/[0.1]"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {destAuto.suggestions.length > 0 && !liveDestPlace && (
                  <ul className="rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0C0F14] divide-y divide-slate-100 dark:divide-white/[0.06] max-h-40 overflow-y-auto">
                    {destAuto.suggestions.map((s) => {
                      const pred = s.placePrediction;
                      if (!pred) return null;
                      return (
                        <li key={pred.placeId || pred.text.text}>
                          <button
                            type="button"
                            onClick={async () => {
                              const resolved = await destAuto.selectSuggestion(s);
                              if (resolved) setLiveDestPlace(resolved);
                            }}
                            className="w-full text-left px-3 py-2 text-xs hover:bg-slate-100 dark:hover:bg-[#1B222D]"
                          >
                            {pred.text.text}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {liveRouteError && <p className="text-xs text-amber-700 dark:text-amber-300">{liveRouteError}</p>}
              {liveRouteSummary && (
                <div className="pt-3 border-t border-slate-200 dark:border-white/[0.08] space-y-2 text-xs">
                  <div className="flex items-center justify-between font-medium">
                    <span>Google Walking Route</span>
                    <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {liveRouteSummary.durationMinutes} min · {(liveRouteSummary.distanceMeters / 1000).toFixed(2)} km
                    </span>
                  </div>
                  {liveDestPlace && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenRideWithContext(null, liveDestPlace.formattedAddress, liveDestPlace.position)
                      }
                      className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400 hover:underline"
                    >
                      <Car className="w-3.5 h-3.5" aria-hidden="true" />
                      Plan ride to {liveDestPlace.displayName}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Results Panel: Night Walks OR Chennai Transit Stops */}
        {searchMode === 'surveyed' && (
          <section
            aria-label="Route comparison results"
            aria-live="polite"
            className="bg-white dark:bg-[#131820] border border-slate-200 dark:border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-baseline justify-between gap-2 border-b border-slate-200 dark:border-white/[0.08] pb-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-950 dark:text-slate-50">
                  Route Options
                </h2>
                {routeResult && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {routeResult.departAtIst} ·{' '}
                    {routeResult.afterDarkWindow ? 'After-dark check active' : 'Daylight window'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onOpenHelp}
                className="text-xs font-medium text-rose-700 dark:text-rose-400 hover:underline whitespace-nowrap"
              >
                Help contacts
              </button>
            </div>

            {isLoadingRoutes && (
              <div className="space-y-3">
                <div className="h-20 rounded-xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
                <div className="h-20 rounded-xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
              </div>
            )}

            {!isLoadingRoutes && routeError && (
              <div role="alert" className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3.5 text-xs text-rose-800 dark:text-rose-200 space-y-2">
                <p>{routeError}</p>
                <button type="button" onClick={() => void fetchRoutes()} className="font-semibold underline">
                  Try again
                </button>
              </div>
            )}

            {!isLoadingRoutes && routeResult && routeResult.noRouteReason && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                      No direct surveyed walk available
                    </p>
                    <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                      {routeResult.noRouteReason}
                    </p>
                  </div>
                </div>
                {nearestPickup && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenRideWithContext(
                        nearestPickup,
                        destinationNode ? cleanNodeLabel(destinationNode.label) : 'Destination',
                        destinationNode?.position ?? null,
                      )
                    }
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-950 dark:bg-amber-500 text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-amber-400 transition-colors"
                  >
                    Walk {routeResult.reachablePickups[0].walkMinutes} min to Pickup Bay
                  </button>
                )}
              </div>
            )}

            {!isLoadingRoutes && routeResult && routeResult.excludedReasons.length > 0 && (
              <div className="pb-3 border-b border-slate-200 dark:border-white/[0.08] text-xs space-y-1">
                <p className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                  Gate closures at arrival
                </p>
                {routeResult.excludedReasons.map((reason) => (
                  <p key={reason} className="text-slate-600 dark:text-slate-400">
                    {reason}
                  </p>
                ))}
              </div>
            )}

            {!isLoadingRoutes && routeResult && routeResult.options.length > 0 && (
              <div className="divide-y divide-slate-200 dark:divide-white/[0.07]" data-testid="route-options-list">
                {routeResult.options.map((opt) => {
                  const isSelected = opt.optionId === selectedOptionId;
                  const isExpanded = opt.optionId === expandedItineraryId;
                  const affected = Number(opt.affectedMetres);
                  const unknown = Number(opt.unknownMetres);

                  return (
                    <article
                      key={opt.optionId}
                      data-testid="route-option-card"
                      className={`first:pt-0 py-3.5 last:pb-0 transition-colors ${
                        isSelected ? 'bg-amber-50/70 dark:bg-amber-500/[0.06] -mx-3 px-3 rounded-xl' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedOptionId(opt.optionId);
                          setExpandedItineraryId(opt.optionId);
                        }}
                        aria-pressed={isSelected}
                        className="w-full text-left py-1 space-y-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded-lg"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-slate-50">
                              {opt.title}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {opt.subtitle}
                            </p>
                          </div>
                          <span className="font-display tabular-nums text-base font-semibold text-slate-950 dark:text-slate-50 whitespace-nowrap shrink-0">
                            {opt.durationMinutes} min
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {Number(opt.distanceMetres).toFixed(0)} m
                          </span>
                          <span
                            className={
                              affected > 0
                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                : 'text-emerald-700 dark:text-emerald-400 font-medium'
                            }
                          >
                            {affected > 0 ? `${affected.toFixed(0)} m active notice` : 'Clear path'}
                          </span>
                          {unknown > 0 && (
                            <span className="text-slate-600 dark:text-slate-400">
                              {unknown.toFixed(0)} m unchecked
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                          {opt.explanation}
                        </p>

                        {opt.tradeOffWarning && (
                          <p className="text-xs text-amber-800 dark:text-amber-300 flex items-start gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                            <span>{opt.tradeOffWarning}</span>
                          </p>
                        )}
                      </button>

                      <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedItineraryId(isExpanded ? null : opt.optionId)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline"
                        >
                          {isExpanded ? (
                            <>
                              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                              Hide directions
                            </>
                          ) : (
                            <>
                              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                              Read directions ({opt.steps.length})
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            onStartSafeWalk({
                              originLabel: originNode ? cleanNodeLabel(originNode.label) : 'Origin',
                              destinationLabel: destinationNode
                                ? cleanNodeLabel(destinationNode.label)
                                : 'Destination',
                              zoneId: originNode?.zoneId ?? 'potheri-pilot',
                              routeGeometry: opt.geometry,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-950 dark:bg-amber-500 text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-amber-400 transition-colors whitespace-nowrap"
                        >
                          <Radio className="w-3 h-3" aria-hidden="true" />
                          Start SafeWalk
                        </button>
                      </div>

                      {isExpanded && (
                        <ol className="mt-3 space-y-2 border-t border-slate-200/80 dark:border-white/[0.06] pt-3">
                          {opt.steps.map((step, i) => (
                            <li key={step.edgeId} className="text-xs space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-slate-900 dark:text-slate-100">
                                  {i + 1}. {step.segmentLabel}
                                </span>
                                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {step.travelMinutes} min · {Number(step.metres).toFixed(0)} m
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600 dark:text-slate-400">
                                <span>
                                  {step.coverageStatus === 'limited_info' ? 'Unchecked section' : 'Checked'} ·{' '}
                                  {step.accessibility.replace('_', ' ')}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onOpenReportForSegment(step.segmentId)}
                                  className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 hover:underline"
                                >
                                  <Flag className="w-3 h-3" aria-hidden="true" />
                                  Report
                                </button>
                              </div>
                              {step.activeNotices.map((n) => (
                                <p key={n.noticeId} className="text-amber-700 dark:text-amber-400 font-medium">
                                  {formatCategory(n.category)}: {n.summary}
                                </p>
                              ))}
                            </li>
                          ))}
                        </ol>
                      )}
                    </article>
                  );
                })}
              </div>
            )}

            {/* Reachable Pickup Bay */}
            {!isLoadingRoutes && routeResult && routeResult.reachablePickups.length > 0 && (
              <div className="pt-3.5 border-t border-slate-200 dark:border-white/[0.08] space-y-2">
                <h3 className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Car className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                  Pickup bay option
                </h3>
                {routeResult.reachablePickups.map((item) => (
                  <div key={item.pickup.id} className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-950 dark:text-slate-50">
                        {item.pickup.label}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {item.walkMinutes} min walk · {item.pickup.permittedVehicles.join(' / ')} ·{' '}
                        {item.permittedNow ? 'Open at arrival' : 'Closed at arrival'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenRideWithContext(
                          item.pickup,
                          destinationNode ? cleanNodeLabel(destinationNode.label) : 'Destination',
                          destinationNode?.position ?? null,
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-950 dark:bg-amber-500 text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
                    >
                      Plan Ride
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {searchMode === 'transit' && (
          <section
            aria-label="Chennai transit directory results"
            aria-live="polite"
            className="bg-white dark:bg-[#131820] border border-slate-200 dark:border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-3"
          >
            <div className="flex items-baseline justify-between gap-2 border-b border-slate-200 dark:border-white/[0.08] pb-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-950 dark:text-slate-50">
                  Chennai Transit Stops
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {transitArea ? `${transitArea} pilot shortlist` : 'All Chennai directory'}
                  {transitResults.length > 0 ? ` · ${transitResults.length}${transitHasMore ? '+' : ''} shown` : ''}
                </p>
              </div>
              {transitArea && PILOT_AREA_TO_PRESET[transitArea] && (
                <button
                  type="button"
                  onClick={() => {
                    const preset = PILOT_AREA_TO_PRESET[transitArea];
                    setOriginId(preset.originId);
                    setDestinationId(preset.destinationId);
                    setSelectedTransitPlace(null);
                    setSearchMode('surveyed');
                  }}
                  className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap"
                >
                  Open {transitArea} walks
                </button>
              )}
            </div>

            {transitLoading && (
              <div className="space-y-2">
                <div className="h-14 rounded-xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
                <div className="h-14 rounded-xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
              </div>
            )}

            {!transitLoading && transitError && (
              <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                {transitError}
              </p>
            )}

            {!transitLoading && !transitError && !transitArea && transitQuery.trim().length < 2 && (
              <p className="text-xs text-slate-600 dark:text-slate-400 py-4">
                Enter at least 2 characters to search across all 4,376 Chennai stations, entrances, and bus stops.
              </p>
            )}

            {!transitLoading && !transitError && transitResults.length === 0 && (transitArea || transitQuery.trim().length >= 2) && (
              <p className="text-xs text-slate-600 dark:text-slate-400 py-4">
                No matching stops found. Try another station name or switch feed filters.
              </p>
            )}

            {!transitLoading && transitResults.length > 0 && (
              <ul className="divide-y divide-slate-200 dark:divide-white/[0.07] max-h-[460px] overflow-y-auto pr-1">
                {transitResults.map((place) => {
                  const selected = selectedTransitPlace?.id === place.id;
                  return (
                    <li key={place.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedTransitPlace(place)}
                        className={`w-full text-left py-2.5 px-2.5 rounded-lg transition-colors flex items-start justify-between gap-3 ${
                          selected
                            ? 'bg-amber-50/80 dark:bg-amber-500/[0.08]'
                            : 'hover:bg-slate-50 dark:hover:bg-white/[0.03]'
                        }`}
                      >
                        <div className="space-y-0.5 min-w-0">
                          <p className="text-sm font-medium text-slate-950 dark:text-slate-50 truncate">
                            {place.name}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {place.feed.toUpperCase()} · {place.kind.replace('_', ' ')}
                            {place.code ? ` · ${place.code}` : ''}
                            {place.description ? ` · ${place.description}` : ''}
                          </p>
                        </div>
                        <div className="text-right shrink-0 space-y-0.5">
                          {place.metresFromReferenceStation !== null && (
                            <span className="font-mono tabular-nums text-xs text-amber-700 dark:text-amber-400 block">
                              {Math.round(place.metresFromReferenceStation)} m
                            </span>
                          )}
                          <Train className="w-3.5 h-3.5 text-slate-400 ml-auto" aria-hidden="true" />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {selectedTransitPlace && (
              <div className="pt-3 border-t border-slate-200 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-600 dark:text-slate-400 truncate">
                  Selected: <strong className="text-slate-950 dark:text-slate-100">{selectedTransitPlace.name}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const pickups = graph?.pickupPoints ?? [];
                    let closestPickup: PickupPoint | null = null;
                    let bestDist = Infinity;
                    for (const bay of pickups) {
                      const dLat = bay.position.lat - selectedTransitPlace.lat;
                      const dLng = bay.position.lng - selectedTransitPlace.lng;
                      const d2 = dLat * dLat + dLng * dLng;
                      if (d2 < bestDist) {
                        bestDist = d2;
                        closestPickup = bay;
                      }
                    }
                    onOpenRideWithContext(
                      closestPickup,
                      selectedTransitPlace.name,
                      { lat: selectedTransitPlace.lat, lng: selectedTransitPlace.lng },
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-950 dark:bg-amber-500 text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-amber-400 transition-colors whitespace-nowrap"
                >
                  <Car className="w-3.5 h-3.5" aria-hidden="true" />
                  Plan Ride
                </button>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Right Column: Interactive Map or Written Directions */}
      <div className="lg:col-span-7 flex flex-col gap-2.5 lg:sticky lg:top-20 lg:h-[calc(100vh-7rem)]">
        <div className="flex-1 min-h-[380px] lg:min-h-0">
          <CampusMap
            graph={graph}
            activeNotices={activeNotices}
            routeOptions={searchMode === 'surveyed' ? routeResult?.options ?? [] : []}
            selectedOptionId={selectedOptionId}
            originNode={originNode}
            destinationNode={destinationNode}
            selectedPickup={nearestPickup}
            liveGoogleOrigin={
              searchMode === 'chennai_live' && liveOriginPlace
                ? { label: liveOriginPlace.displayName, position: liveOriginPlace.position }
                : null
            }
            liveGoogleDestination={
              searchMode === 'chennai_live' && liveDestPlace
                ? { label: liveDestPlace.displayName, position: liveDestPlace.position }
                : null
            }
            selectedTransitPlace={searchMode === 'transit' ? selectedTransitPlace : null}
            onLiveRouteComputed={handleLiveRouteResult}
            theme={theme}
            textOnlyMode={textOnlyMode}
            onToggleTextOnly={onToggleTextOnly}
            hasApiKey={hasMapsApiKey}
            onSelectSegmentForReport={onOpenReportForSegment}
            showEmergencyAnchors={prioritizePoliceHospitals}
            showResidentialGuards={prioritizeResidentialGuards}
            showIncidentPins={avoidLateNightGatherings}
          />
        </div>
      </div>
    </div>
  );
}
