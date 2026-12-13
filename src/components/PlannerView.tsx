import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Car,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Crosshair,
  ExternalLink,
  Flag,
  Newspaper,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Star,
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
import { api } from '../lib/api';
import { CampusMap, type LiveGoogleRouteSummary } from './CampusMap';
import { FeaturesShowcase } from './FeaturesShowcase';

interface CorridorPreset {
  id: string;
  label: string;
  zoneLabel: string;
  originId: string;
  destinationId: string;
  description: string;
}

const CORRIDOR_PRESETS: CorridorPreset[] = [
  {
    id: 'potheri-fixture',
    label: 'Potheri / SRM KTR (S → D)',
    zoneLabel: 'Pilot Fixture',
    originId: 'node-S',
    destinationId: 'node-D',
    description: 'Walk A (9 min, lighting fault) vs Walk B (12 min, 120m limited check, gate at B)',
  },
  {
    id: 'tambaram-corridor',
    label: 'Tambaram Station → Sanatorium',
    zoneLabel: 'South Chennai',
    originId: 'node-T1',
    destinationId: 'node-T4',
    description: 'Compare market shortcut with drain excavation vs lit arterial promenade',
  },
  {
    id: 'guindy-adyar',
    label: 'Guindy Metro → Madhya Kailash',
    zoneLabel: 'IT Corridor',
    originId: 'node-G1',
    destinationId: 'node-G4',
    description: 'Compare Sardar Patel direct path vs Gandhi Mandapam avenue',
  },
  {
    id: 'velachery-omr',
    label: 'Velachery MRTS → OMR Taramani',
    zoneLabel: 'OMR Link',
    originId: 'node-V1',
    destinationId: 'node-V4',
    description: 'Compare 100ft road shoulder vs Baby Nagar residential lit route',
  },
  {
    id: 'disconnected-x',
    label: 'Disconnected Landmark X Test',
    zoneLabel: 'Coverage Edge',
    originId: 'node-S',
    destinationId: 'node-X',
    description: 'Verify no-route explanation and pickup bay fallback when a path is unlinked',
  },
];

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
    destinationPos: { lat: number; lng: number } | null,
  ) => void;
  onStartSafeWalk: (ctx: {
    originLabel: string;
    destinationLabel: string;
    zoneId: string;
    routeGeometry: LatLng[];
  }) => void;
  onOpenResponseMarketplace: () => void;
  onOpenReportForSegment: (segmentId: string) => void;
  onOpenReport: () => void;
  onOpenModerate: () => void;
  onOpenHelp: () => void;
  onConditionsUpdated: () => Promise<void>;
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
  onOpenResponseMarketplace,
  onOpenReportForSegment,
  onOpenReport,
  onOpenModerate,
  onOpenHelp,
  onConditionsUpdated,
}: PlannerViewProps) {
  const [searchMode, setSearchMode] = useState<'surveyed' | 'chennai_live'>('surveyed');
  const [originId, setOriginId] = useState<string>('node-S');
  const [destinationId, setDestinationId] = useState<string>('node-D');
  const [directoryFilter, setDirectoryFilter] = useState<string>('');
  const [departPreset, setDepartPreset] = useState<'20:00_ist' | '22:30_ist' | '10:00_ist'>('20:00_ist');
  const [gateClosingPreset, setGateClosingPreset] = useState<'20:15' | '20:05'>('20:15');
  const [maxExtraMinutes, setMaxExtraMinutes] = useState<number>(3);
  const [stepFreeOnly, setStepFreeOnly] = useState<boolean>(false);

  // Multi-factor safety & custom route preference parameters
  const [routePriority, setRoutePriority] = useState<RoutePriorityMode>('safest_balanced');
  const [prioritizePoliceHospitals, setPrioritizePoliceHospitals] = useState<boolean>(true);
  const [prioritizeResidentialGuards, setPrioritizeResidentialGuards] = useState<boolean>(true);
  const [avoidLateNightGatherings, setAvoidLateNightGatherings] = useState<boolean>(true);
  const [includeNewsRiskFactor, setIncludeNewsRiskFactor] = useState<boolean>(true);

  // Live Gemini Search Grounded News Safety Brief state
  const [newsBrief, setNewsBrief] = useState<NewsSafetyBrief | null>(null);
  const [newsLoading, setNewsLoading] = useState<boolean>(false);
  const [newsError, setNewsError] = useState<string | null>(null);

  const [routeResult, setRouteResult] = useState<RouteSearchResponse | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [expandedItineraryId, setExpandedItineraryId] = useState<string | null>(null);
  const [isLoadingRoutes, setIsLoadingRoutes] = useState<boolean>(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  // Live Chennai Google Places search state
  const [liveOriginQuery, setLiveOriginQuery] = useState<string>('');
  const [liveDestQuery, setLiveDestQuery] = useState<string>('');
  const [liveOriginPlace, setLiveOriginPlace] = useState<ResolvedGooglePlace | null>(null);
  const [liveDestPlace, setLiveDestPlace] = useState<ResolvedGooglePlace | null>(null);
  const [liveRouteSummary, setLiveRouteSummary] = useState<LiveGoogleRouteSummary | null>(null);
  const [liveRouteError, setLiveRouteError] = useState<string | null>(null);

  const originAuto = useChennaiAutocomplete(searchMode === 'chennai_live' && !liveOriginPlace ? liveOriginQuery : '');
  const destAuto = useChennaiAutocomplete(searchMode === 'chennai_live' && !liveDestPlace ? liveDestQuery : '');

  const departAtUtc = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    if (departPreset === '20:00_ist') return `${today}T14:30:00.000Z`; // 20:00 IST today
    if (departPreset === '22:30_ist') return `${today}T17:00:00.000Z`; // 22:30 IST today
    return `${today}T04:30:00.000Z`; // 10:00 IST today
  }, [departPreset]);

  const filteredNodes = useMemo(() => {
    if (!graph) return [];
    const q = directoryFilter.trim().toLowerCase();
    if (!q) return graph.nodes;
    return graph.nodes.filter(
      (n) =>
        n.label.toLowerCase().includes(q) ||
        n.tamilLabel.toLowerCase().includes(q) ||
        n.zoneName.toLowerCase().includes(q) ||
        n.aliases.some((a) => a.toLowerCase().includes(q)),
    );
  }, [graph, directoryFilter]);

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

  // Refetch routes whenever parameters or moderator conditionRevision changes
  useEffect(() => {
    void fetchRoutes();
    return () => {
      abortRef.current?.abort();
    };
  }, [fetchRoutes, conditionRevision]);

  // Refresh when tab returns to foreground (Guide §4)
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible' && searchMode === 'surveyed') {
        void fetchRoutes();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [fetchRoutes, searchMode]);

  const handleUseGps = () => {
    setGpsNotice(null);
    if (!navigator.geolocation) {
      setGpsNotice('Location services are unavailable in this browser. Continue with manual landmark search.');
      return;
    }
    setGpsNotice('Checking location locally to match the nearest surveyed Chennai landmark…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!graph) return;
        const userLat = pos.coords.latitude;
        const userLng = pos.coords.longitude;
        let closest: GraphNode | null = null;
        let bestSq = Infinity;
        for (const node of graph.nodes) {
          const dLat = node.position.lat - userLat;
          const dLng = node.position.lng - userLng;
          const sq = dLat * dLat + dLng * dLng;
          if (sq < bestSq) {
            bestSq = sq;
            closest = node;
          }
        }
        const approxKm = Math.sqrt(bestSq) * 111;
        if (closest && approxKm <= 1.5) {
          setOriginId(closest.id);
          setGpsNotice(`Snapped locally to nearest surveyed node: ${closest.label}.`);
        } else if (closest) {
          setGpsNotice(
            `Current location is ~${approxKm.toFixed(1)} km outside surveyed night corridors. Closest surveyed node is ${closest.label} — select manually or use Live Chennai Places.`,
          );
        }
      },
      () => {
        setGpsNotice('Location permission declined or unavailable. Manual search remains fully active.');
      },
      { enableHighAccuracy: false, timeout: 6000 },
    );
  };

  const originNode = useMemo(
    () => graph?.nodes.find((n) => n.id === originId) ?? null,
    [graph, originId],
  );
  const destinationNode = useMemo(
    () => graph?.nodes.find((n) => n.id === destinationId) ?? null,
    [graph, destinationId],
  );
  const nearestPickup = routeResult?.reachablePickups[0]?.pickup ?? null;

  const handleLiveRouteResult = useCallback(
    (summary: LiveGoogleRouteSummary | null, error: string | null) => {
      setLiveRouteSummary(summary);
      setLiveRouteError(error);
    },
    [],
  );

  const scrollToPlanner = () => {
    const el = document.getElementById('planner-workspace');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-12">
      {/* Primary Interactive Route Planner + Live Chennai Map Split */}
      <div
        id="planner-workspace"
        className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start scroll-mt-20"
      >
        {/* Left Column: Manual Search, Detour & Schedule Controls, Route Comparison */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          {/* Search Mode & Corridor Presets */}
          <section
            aria-label="Route search controls"
            className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-col gap-3">
              <h1 className="font-display text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                Compare Night Walks
              </h1>
              <div
                role="tablist"
                aria-label="Search source"
                className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-[#09090B] border border-zinc-200/80 dark:border-white/[0.08] w-full"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={searchMode === 'surveyed'}
                  onClick={() => setSearchMode('surveyed')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap text-center ${
                    searchMode === 'surveyed'
                      ? 'bg-white dark:bg-[#1C1E24] text-zinc-950 dark:text-zinc-50 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                  }`}
                >
                  Surveyed Corridors
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={searchMode === 'chennai_live'}
                  onClick={() => setSearchMode('chennai_live')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap text-center ${
                    searchMode === 'chennai_live'
                      ? 'bg-white dark:bg-[#1C1E24] text-zinc-950 dark:text-zinc-50 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200'
                  }`}
                >
                  Chennai Places
                </button>
              </div>
            </div>

            {searchMode === 'surveyed' ? (
              <>
                {/* Quick Corridor Presets */}
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-500 dark:text-zinc-400 block">
                    Quick Chennai pilot corridors
                  </label>
                  <div className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
                    {CORRIDOR_PRESETS.map((preset) => {
                      const active =
                        originId === preset.originId && destinationId === preset.destinationId;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setOriginId(preset.originId);
                            setDestinationId(preset.destinationId);
                          }}
                          className={`shrink-0 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-amber-500/12 border-amber-500/70 text-amber-800 dark:text-amber-300'
                              : 'bg-zinc-50 dark:bg-[#09090B] border-zinc-200 dark:border-white/[0.08] text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-white/25'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Manual Directory Search Filter */}
                <div className="relative">
                  <Search
                    className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    aria-label="Filter surveyed Chennai landmarks by English or Tamil name"
                    value={directoryFilter}
                    onChange={(e) => setDirectoryFilter(e.target.value)}
                    placeholder="Filter landmarks (Potheri, Tambaram, Guindy, Velachery)"
                    className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                  />
                </div>

                {/* Origin & Destination Selectors */}
                <div className="grid grid-cols-1 gap-2.5">
                  <div>
                    <label
                      htmlFor="origin-select"
                      className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1"
                    >
                      Origin landmark
                    </label>
                    <select
                      id="origin-select"
                      value={originId}
                      onChange={(e) => setOriginId(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                    >
                      {filteredNodes.map((node) => (
                        <option key={node.id} value={node.id}>
                          {node.label.replace(/\s*\(Pilot Fixture\)|\s*\(Pilot\)/g, '')}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="destination-select"
                      className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1"
                    >
                      Destination landmark
                    </label>
                    <select
                      id="destination-select"
                      value={destinationId}
                      onChange={(e) => setDestinationId(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                    >
                      {filteredNodes.map((node) => (
                        <option key={node.id} value={node.id}>
                          {node.label.replace(/\s*\(Pilot Fixture\)|\s*\(Pilot\)/g, '')}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Time, Gate Schedule Fixture & Detour Allowance */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label
                      htmlFor="depart-time-select"
                      className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1"
                    >
                      Departure time (IST)
                    </label>
                    <select
                      id="depart-time-select"
                      value={departPreset}
                      onChange={(e) =>
                        setDepartPreset(e.target.value as '20:00_ist' | '22:30_ist' | '10:00_ist')
                      }
                      className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                    >
                      <option value="20:00_ist">20:00 IST (After dark · Pilot)</option>
                      <option value="22:30_ist">22:30 IST (Late night)</option>
                      <option value="10:00_ist">10:00 IST (Daylight check)</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="gate-preset-select"
                      className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1"
                    >
                      Gate B closing schedule
                    </label>
                    <select
                      id="gate-preset-select"
                      value={gateClosingPreset}
                      onChange={(e) => setGateClosingPreset(e.target.value as '20:15' | '20:05')}
                      className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                    >
                      <option value="20:15">Closes 20:15 IST (Open for Walk B)</option>
                      <option value="20:05">Closes 20:05 IST (Blocks Walk B)</option>
                    </select>
                  </div>
                </div>

                {/* Detour Slider + Step-Free + Optional GPS */}
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="detour-slider"
                      className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Maximum extra walk time
                    </label>
                    <span className="font-mono tabular-nums text-xs font-medium text-amber-700 dark:text-amber-400">
                      +{maxExtraMinutes} min detour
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
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={stepFreeOnly}
                        onChange={(e) => setStepFreeOnly(e.target.checked)}
                        className="rounded border-zinc-300 dark:border-zinc-700 accent-amber-500 focus:ring-amber-500"
                      />
                      Step-free segments only
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleUseGps}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#181A20] transition-colors whitespace-nowrap"
                      >
                        <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                        Use GPS (optional)
                      </button>
                      <button
                        type="button"
                        onClick={() => void fetchRoutes()}
                        aria-label="Refresh route conditions"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#181A20] transition-colors whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        Refresh
                      </button>
                    </div>
                  </div>
                  {gpsNotice && (
                    <p role="status" className="text-xs text-zinc-600 dark:text-zinc-400">
                      {gpsNotice}
                    </p>
                  )}
                </div>

                {/* Custom Route Priority & Multi-Factor Safety Parameters */}
                <div className="pt-3 border-t border-zinc-200 dark:border-white/[0.08] space-y-3">
                  <div>
                    <label
                      htmlFor="route-priority-select"
                      className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1"
                    >
                      Route preference &amp; discovery mode
                    </label>
                    <select
                      id="route-priority-select"
                      value={routePriority}
                      onChange={(e) => setRoutePriority(e.target.value as RoutePriorityMode)}
                      className="w-full min-h-[40px] px-3 py-2 text-xs font-medium rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                    >
                      <option value="safest_balanced">Safest Overall (Police + 24/7 ER + Guards + Lighting)</option>
                      <option value="residential_guarded">Guarded Residential Societies (Best after shops close)</option>
                      <option value="police_hospital_access">Closest Police Stations &amp; 24/7 Hospitals</option>
                      <option value="restaurants_dining">Route with Most Restaurants &amp; Open Eateries</option>
                      <option value="shopping_commercial">Route with Most Shopping Centers &amp; Plazas</option>
                      <option value="hotels_hospitality">Route with Most 24/7 Hotels &amp; Staffed Lobbies</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs text-zinc-700 dark:text-zinc-300">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={prioritizePoliceHospitals}
                        onChange={(e) => setPrioritizePoliceHospitals(e.target.checked)}
                        className="rounded border-zinc-300 dark:border-zinc-700 accent-amber-500"
                      />
                      Police &amp; 24/7 ER
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={prioritizeResidentialGuards}
                        onChange={(e) => setPrioritizeResidentialGuards(e.target.checked)}
                        className="rounded border-zinc-300 dark:border-zinc-700 accent-amber-500"
                      />
                      Residential guards
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={avoidLateNightGatherings}
                        onChange={(e) => setAvoidLateNightGatherings(e.target.checked)}
                        className="rounded border-zinc-300 dark:border-zinc-700 accent-amber-500"
                      />
                      Avoid gathering pins
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeNewsRiskFactor}
                        onChange={(e) => setIncludeNewsRiskFactor(e.target.checked)}
                        className="rounded border-zinc-300 dark:border-zinc-700 accent-amber-500"
                      />
                      News incident factor
                    </label>
                  </div>

                  {/* Live Gemini Search Grounded Local News Factor */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      Factor recent local news into safety score
                    </span>
                    <button
                      type="button"
                      disabled={newsLoading}
                      onClick={() => void handleScanLocalNews()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      <Newspaper className="w-3.5 h-3.5" aria-hidden="true" />
                      {newsLoading ? 'Scanning news…' : 'Scan Local News'}
                    </button>
                  </div>

                  {newsError && (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                      {newsError}
                    </p>
                  )}

                  {newsBrief && (
                    <div className="rounded-xl bg-zinc-50 dark:bg-[#0B0C0F] border border-zinc-200 dark:border-white/[0.07] p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-zinc-950 dark:text-zinc-100">
                          News Safety Brief · {newsBrief.areaQuery}
                        </span>
                        <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          -{newsBrief.riskPenalty} pts risk
                        </span>
                      </div>
                      <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        {newsBrief.summary}
                      </p>
                      {newsBrief.sources.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {newsBrief.sources.slice(0, 3).map((src) => (
                            <a
                              key={src.uri}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400 hover:underline"
                            >
                              {src.title.slice(0, 32)}
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            ) : (
              /* Live Chennai Google Places (New) Search */
              <div className="space-y-3.5">
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  Search any real-world location across Chennai using Google Places (New) and compute walking directions via Google Routes API.
                </p>

                {/* Origin Autocomplete */}
                <div className="space-y-1">
                  <label
                    htmlFor="live-origin-input"
                    className="block text-xs font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    Chennai starting point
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
                      placeholder="e.g. Guindy Metro Station, Anna Nagar Tower"
                      className="flex-1 min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                    />
                    {liveOriginPlace && (
                      <button
                        type="button"
                        onClick={() => {
                          setLiveOriginPlace(null);
                          setLiveOriginQuery('');
                        }}
                        className="px-3 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {originAuto.error && (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                      Place search unavailable.{' '}
                      <button type="button" onClick={originAuto.retry} className="underline">
                        Retry
                      </button>
                    </p>
                  )}
                  {originAuto.suggestions.length > 0 && !liveOriginPlace && (
                    <ul
                      aria-label="Origin suggestions"
                      className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#09090B] divide-y divide-zinc-100 dark:divide-white/[0.06] max-h-44 overflow-y-auto"
                    >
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
                              className="w-full text-left px-3 py-2 text-xs text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20]"
                            >
                              {pred.text.text}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Destination Autocomplete */}
                <div className="space-y-1">
                  <label
                    htmlFor="live-dest-input"
                    className="block text-xs font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    Chennai destination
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
                      placeholder="e.g. Adyar Depot, Velachery Bus Stand, T. Nagar"
                      className="flex-1 min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-amber-500/70"
                    />
                    {liveDestPlace && (
                      <button
                        type="button"
                        onClick={() => {
                          setLiveDestPlace(null);
                          setLiveDestQuery('');
                        }}
                        className="px-3 text-xs font-medium rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {destAuto.error && (
                    <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                      Place search unavailable.{' '}
                      <button type="button" onClick={destAuto.retry} className="underline">
                        Retry
                      </button>
                    </p>
                  )}
                  {destAuto.suggestions.length > 0 && !liveDestPlace && (
                    <ul
                      aria-label="Destination suggestions"
                      className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#09090B] divide-y divide-zinc-100 dark:divide-white/[0.06] max-h-44 overflow-y-auto"
                    >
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
                              className="w-full text-left px-3 py-2 text-xs text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20]"
                            >
                              {pred.text.text}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {liveRouteError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
                  >
                    {liveRouteError}
                  </div>
                )}

                {liveRouteSummary && (
                  <div className="pt-3 border-t border-zinc-200 dark:border-white/[0.08] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                        Google Maps Walking Route
                      </h3>
                      <span className="font-mono tabular-nums text-xs text-amber-700 dark:text-amber-400">
                        {liveRouteSummary.durationMinutes} min ·{' '}
                        {(liveRouteSummary.distanceMeters / 1000).toFixed(2)} km
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400">
                      Note: Open-city Chennai streets outside surveyed pilot corridors have unverified night lighting conditions.
                    </p>
                    {liveDestPlace && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenRideWithContext(
                            null,
                            liveDestPlace.formattedAddress,
                            liveDestPlace.position,
                          )
                        }
                        className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline"
                      >
                        <Car className="w-3.5 h-3.5" aria-hidden="true" />
                        Plan a ride to {liveDestPlace.displayName}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Surveyed Route Comparison Results (Flat hairline list — zero card-within-card noise) */}
          {searchMode === 'surveyed' && (
            <section
              aria-label="Route comparison results"
              aria-live="polite"
              className="flex-1 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-5 space-y-4"
            >
              <div className="flex items-baseline justify-between gap-2 border-b border-zinc-200 dark:border-white/[0.08] pb-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50">
                    Route Options
                  </h2>
                  {routeResult && (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 font-mono tabular-nums">
                      {routeResult.departAtIst} · Rev {routeResult.graphRevision}.{routeResult.conditionRevision} ·{' '}
                      {routeResult.afterDarkWindow ? 'After-dark lighting check active' : 'Daylight window'}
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
                <div className="space-y-3" aria-label="Loading route comparison">
                  <div className="h-24 rounded-xl bg-zinc-100 dark:bg-white/[0.04] animate-pulse" />
                  <div className="h-24 rounded-xl bg-zinc-100 dark:bg-white/[0.04] animate-pulse" />
                </div>
              )}

              {!isLoadingRoutes && routeError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-4 text-sm text-rose-800 dark:text-rose-200 space-y-2"
                >
                  <p>{routeError}</p>
                  <button
                    type="button"
                    onClick={() => void fetchRoutes()}
                    className="text-xs font-semibold underline"
                  >
                    Try again
                  </button>
                </div>
              )}

              {!isLoadingRoutes && routeResult && routeResult.noRouteReason && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert
                      className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                        No direct surveyed walk available
                      </p>
                      <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                        {routeResult.noRouteReason}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {nearestPickup && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenRideWithContext(
                            nearestPickup,
                            destinationNode?.label ?? 'Destination',
                            destinationNode?.position ?? null,
                          )
                        }
                        className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-amber-400 transition-colors"
                      >
                        Walk {routeResult.reachablePickups[0].walkMinutes} min to Pickup Bay
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenHelp}
                      className="px-3.5 py-2 text-xs font-medium rounded-lg border border-amber-400 dark:border-amber-500/40 text-amber-950 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-500/15"
                    >
                      Open Help Directory
                    </button>
                  </div>
                </div>
              )}

              {/* Excluded Paths Explanation */}
              {!isLoadingRoutes && routeResult && routeResult.excludedReasons.length > 0 && (
                <div className="py-2.5 border-b border-zinc-200 dark:border-white/[0.08] text-xs text-zinc-700 dark:text-zinc-300 space-y-1">
                  <p className="font-medium text-zinc-950 dark:text-zinc-100 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                    Schedule exclusions applied
                  </p>
                  {routeResult.excludedReasons.map((reason) => (
                    <p key={reason} className="text-zinc-600 dark:text-zinc-400">
                      {reason}
                    </p>
                  ))}
                </div>
              )}

              {/* Route Option Rows (Clean surface selection, no nested bordered clutter) */}
              {!isLoadingRoutes && routeResult && routeResult.options.length > 0 && (
                <div className="divide-y divide-zinc-200 dark:divide-white/[0.07]" data-testid="route-options-list">
                  {routeResult.options.map((opt) => {
                    const isSelected = opt.optionId === selectedOptionId;
                    const isExpanded = opt.optionId === expandedItineraryId;
                    const hasNotice = Number(opt.affectedMetres) > 0;
                    const hasUnknown = Number(opt.unknownMetres) > 0;

                    return (
                      <article
                        key={opt.optionId}
                        data-testid="route-option-card"
                        className={`first:pt-0 py-3.5 last:pb-0 transition-colors ${
                          isSelected
                            ? 'bg-amber-50/60 dark:bg-amber-500/[0.06] -mx-3 px-3 rounded-xl'
                            : ''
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
                              <h3 className="font-display text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                                {opt.title}
                              </h3>
                              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                                {opt.subtitle}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-display tabular-nums text-base font-semibold text-zinc-950 dark:text-zinc-50 whitespace-nowrap block">
                                {opt.durationMinutes} min
                              </span>
                              {opt.safetyBreakdown && (
                                <span
                                  className={`font-mono tabular-nums text-[11px] font-semibold ${
                                    Number(opt.safetyBreakdown.overallScore) >= 75
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : Number(opt.safetyBreakdown.overallScore) >= 55
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : 'text-rose-700 dark:text-rose-400'
                                  }`}
                                >
                                  Safety {opt.safetyBreakdown.overallScore}/100
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Unboxed tabular metadata strip */}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                            <span>{Number(opt.distanceMetres).toFixed(0)} m</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                hasNotice
                                  ? 'text-amber-700 dark:text-amber-400 font-medium'
                                  : 'text-emerald-700 dark:text-emerald-400 font-medium'
                              }
                            >
                              {hasNotice
                                ? `${Number(opt.affectedMetres).toFixed(0)} m notice`
                                : '0 m notice'}
                            </span>
                            {opt.safetyBreakdown && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Police {opt.safetyBreakdown.nearestPoliceMetres} m</span>
                                <span aria-hidden="true">·</span>
                                <span>24/7 ER {opt.safetyBreakdown.nearestHospitalMetres} m</span>
                                <span aria-hidden="true">·</span>
                                <span>{opt.safetyBreakdown.residentialGuardsCount} guarded gates</span>
                              </>
                            )}
                          </div>

                          {/* Live Ratings, Amenities & Risk Highlights */}
                          {opt.safetyBreakdown && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-600 dark:text-zinc-400">
                              {opt.safetyBreakdown.communityRatingAvg && (
                                <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-700 dark:text-amber-400">
                                  <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                                  {opt.safetyBreakdown.communityRatingAvg} ({opt.safetyBreakdown.communityRatingCount})
                                </span>
                              )}
                              <span>
                                {opt.safetyBreakdown.restaurantsCount} eateries · {opt.safetyBreakdown.shoppingCentersCount} shops · {opt.safetyBreakdown.hotelsCount} hotels
                              </span>
                              {opt.safetyBreakdown.gatheringRiskSegments > 0 && (
                                <span className="text-rose-600 dark:text-rose-400 font-medium">
                                  Gathering alert nearby
                                </span>
                              )}
                            </div>
                          )}

                          <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                            {opt.explanation}
                          </p>

                          {opt.tradeOffWarning && (
                            <p className="text-xs text-amber-800 dark:text-amber-300 flex items-start gap-1.5 pt-0.5">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                              <span>{opt.tradeOffWarning}</span>
                            </p>
                          )}
                        </button>

                        {/* Action Row: Itinerary + Start Live SafeWalk */}
                        <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedItineraryId(isExpanded ? null : opt.optionId)
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline"
                          >
                            {isExpanded ? (
                              <>
                                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                                Hide step-by-step itinerary
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                                Read step-by-step itinerary ({opt.steps.length} segments)
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              onStartSafeWalk({
                                originLabel: originNode?.label ?? 'Origin',
                                destinationLabel: destinationNode?.label ?? 'Destination',
                                zoneId: originNode?.zoneId ?? 'potheri-pilot',
                                routeGeometry: opt.geometry,
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-amber-400 transition-colors whitespace-nowrap"
                          >
                            <Radio className="w-3 h-3" aria-hidden="true" />
                            Start Live SafeWalk
                          </button>
                        </div>

                        <div>
                          {isExpanded && (
                            <ol className="mt-3 space-y-2.5 border-t border-zinc-200/80 dark:border-white/[0.06] pt-3">
                              {opt.steps.map((step, i) => (
                                <li key={step.edgeId} className="text-xs space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                      {i + 1}. {step.segmentLabel}
                                    </span>
                                    <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                                      {step.segmentId} · {step.travelMinutes} min · {Number(step.metres).toFixed(0)} m
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-zinc-600 dark:text-zinc-400">
                                    <span>
                                      {step.coverageStatus === 'limited_info'
                                        ? 'Limited recent check'
                                        : 'Verified'}{' '}
                                      · {step.accessibility.replace('_', ' ')}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => onOpenReportForSegment(step.segmentId)}
                                      className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 hover:underline"
                                    >
                                      <Flag className="w-3 h-3" aria-hidden="true" />
                                      Report segment
                                    </button>
                                  </div>
                                  {step.activeNotices.map((n) => (
                                    <p
                                      key={n.noticeId}
                                      className="text-amber-700 dark:text-amber-400 font-medium"
                                    >
                                      {formatCategory(n.category)}: {n.summary}
                                    </p>
                                  ))}
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {/* Third Option: Walk to Verified Pickup Bay + Ride Handoff */}
              {!isLoadingRoutes && routeResult && routeResult.reachablePickups.length > 0 && (
                <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.08] space-y-2.5">
                  <h3 className="text-xs font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                    <Car className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                    Ride option from reachable pickup bay
                  </h3>
                  {routeResult.reachablePickups.map((item) => (
                    <div
                      key={item.pickup.id}
                      className="flex items-center justify-between gap-3 pt-1"
                    >
                      <div className="space-y-0.5">
                        <p className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
                          {item.pickup.label}
                        </p>
                        <p className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                          {item.walkMinutes} min walk ({Number(item.walkMetres).toFixed(0)} m) ·{' '}
                          {item.pickup.permittedVehicles.join(' / ')} ·{' '}
                          {item.permittedNow ? 'Open at arrival' : 'Closed at arrival'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenRideWithContext(
                            item.pickup,
                            destinationNode?.label ?? 'Destination',
                            destinationNode?.position ?? null,
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
                      >
                        Plan Ride
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Vicinity Alerts & Emergency Marketplace Quick Strip */}
              {graph && (graph.incidentPins?.length ?? 0) > 0 && (
                <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.08] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-rose-500" aria-hidden="true" />
                      Geo-pinned vicinity alerts &amp; gathering zones
                    </h3>
                    <button
                      type="button"
                      onClick={onOpenResponseMarketplace}
                      className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap"
                    >
                      Response Marketplace →
                    </button>
                  </div>
                  <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.06]">
                    {graph.incidentPins
                      .filter((p) => !originNode || p.zoneId === originNode.zoneId)
                      .slice(0, 3)
                      .map((pin) => (
                        <div key={pin.pinId} className="py-2 first:pt-0 last:pb-0 space-y-0.5">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-zinc-900 dark:text-zinc-100">
                              {pin.title}
                            </span>
                            <span className="font-mono text-[11px] text-rose-600 dark:text-rose-400 whitespace-nowrap">
                              {pin.activeHoursNote}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                            {pin.description}
                          </p>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* Partial search indicator */}
              {routeResult?.partialResult && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Search expansion budget ({routeResult.maxExpansions}) reached — partial results shown.
                </p>
              )}
            </section>
          )}
        </div>

        {/* Right Column: Interactive Google Map / Accessible Text Itinerary */}
        <div className="lg:col-span-7 flex flex-col gap-3 lg:sticky lg:top-20 lg:h-[calc(100vh-7.5rem)]">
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

          {/* Coverage & Synthetic Pilot Transparency Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-zinc-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              Surveyed pilot corridors use synthetic fixture data for verification · Live search uses Google Places (New)
            </span>
            <a
              href="https://cloud.google.com/maps-platform/terms?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 hover:underline"
            >
              Google Maps Terms
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>

      {/* Signature Redesigned Features Bento Showcase */}
      <FeaturesShowcase
        activeNoticeCount={activeNotices.length}
        conditionRevision={conditionRevision}
        onTryPotheriComparison={() => {
          setSearchMode('surveyed');
          setOriginId('node-S');
          setDestinationId('node-D');
          setDepartPreset('20:00_ist');
          setGateClosingPreset('20:15');
          setMaxExtraMinutes(3);
          scrollToPlanner();
        }}
        onTryGateClosureCheck={() => {
          setSearchMode('surveyed');
          setOriginId('node-S');
          setDestinationId('node-D');
          setDepartPreset('20:00_ist');
          setGateClosingPreset('20:05');
          setMaxExtraMinutes(3);
          scrollToPlanner();
        }}
        onOpenRide={() =>
          onOpenRideWithContext(
            nearestPickup,
            destinationNode?.label ?? 'Destination',
            destinationNode?.position ?? null,
          )
        }
        onOpenReport={onOpenReport}
        onOpenModerate={onOpenModerate}
        onOpenHelp={onOpenHelp}
        onToggleTextOnly={() => {
          onToggleTextOnly();
          scrollToPlanner();
        }}
      />
    </div>
  );
}
