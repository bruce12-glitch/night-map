import React, { useMemo, useRef, useState } from 'react';
import {
  Accessibility,
  AlertTriangle,
  ArrowUp,
  Car,
  Check,
  ChevronDown,
  ChevronUp,
  CloudRain,
  CornerUpLeft,
  CornerUpRight,
  Database,
  Eye,
  Flag,
  Footprints,
  Lightbulb,
  List,
  Navigation,
  RotateCcw,
  Share2,
  Shield,
  Zap,
} from 'lucide-react';
import type {
  CommuterRouteChoice,
  CommuterRouteRecommendation,
  WeatherAdvisory,
} from '../domain/commuterRouting';
import {
  coalesceRouteSteps,
  computeBearingDegrees,
  getManeuverKind,
  resolveStepCoordinate,
  type ManeuverKind,
} from '../domain/liveWalkGuidance';
import { t, type Lang } from '../i18n/translations';
import {
  formatLocalizedDuration,
  getLocalizedAccessibilityInfo,
  getLocalizedLightingLabel,
  getLocalizedOfflineLabel,
  getLocalizedRouteChoiceShortLabel,
  getLocalizedRouteChoiceTitle,
  getLocalizedSupportCountsLine,
  getLocalizedWhyRecommended,
} from '../i18n/routeLocalization';
import { CorridorSafetyContextCard } from './CorridorSafetyContextCard';
import type { StreetViewTarget } from './StreetViewModal';

interface RouteBottomSheetProps {
  lang: Lang;
  originLabel?: string;
  destinationLabel?: string;
  routes: CommuterRouteRecommendation[];
  selectedChoice: CommuterRouteChoice;
  preferStepFree: boolean;
  onSelectChoice: (choice: CommuterRouteChoice) => void;
  onTogglePreferStepFree: () => void;
  onShareRoute: () => Promise<boolean> | boolean;
  weather: WeatherAdvisory | null;
  loading: boolean;
  error: string | null;
  fromOfflineCache?: boolean;
  onStartLiveJourney: (route: CommuterRouteRecommendation) => void;
  onBookRide: () => void;
  onOpenStreetView?: (target: StreetViewTarget) => void;
}

type SheetLevel = 'collapsed' | 'half' | 'expanded';

function formatDist(metres: string): string {
  const n = Number(metres);
  if (!Number.isFinite(n)) return `${metres} m`;
  return n >= 1000 ? `${(n / 1000).toFixed(2)} km` : `${Math.round(n)} m`;
}

function TurnArrowIcon({ kind, className }: { kind: ManeuverKind; className?: string }) {
  if (kind === 'left' || kind === 'slight-left') return <CornerUpLeft className={className} aria-hidden="true" />;
  if (kind === 'right' || kind === 'slight-right') return <CornerUpRight className={className} aria-hidden="true" />;
  if (kind === 'uturn') return <RotateCcw className={className} aria-hidden="true" />;
  if (kind === 'arrive') return <Flag className={className} aria-hidden="true" />;
  return <ArrowUp className={className} aria-hidden="true" />;
}

export const RouteBottomSheet: React.FC<RouteBottomSheetProps> = ({
  lang,
  originLabel = 'Start',
  destinationLabel = 'Destination',
  routes,
  selectedChoice,
  preferStepFree,
  onSelectChoice,
  onTogglePreferStepFree,
  onShareRoute,
  weather,
  loading,
  error,
  fromOfflineCache = false,
  onStartLiveJourney,
  onBookRide,
  onOpenStreetView,
}) => {
  const [sheetLevel, setSheetLevel] = useState<SheetLevel>('half');
  const [showSources, setShowSources] = useState(false);
  const [routeShared, setRouteShared] = useState(false);
  const stepsSectionRef = useRef<HTMLDivElement | null>(null);

  const activeRoute = routes.find((r) => r.choiceKey === selectedChoice) ?? routes[0] ?? null;
  const cleanSteps = useMemo(
    () => (activeRoute ? coalesceRouteSteps(activeRoute.steps) : []),
    [activeRoute],
  );

  const handleOpenSteps = () => {
    setSheetLevel('expanded');
    window.setTimeout(() => {
      stepsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  };

  const choiceLabel = (key: CommuterRouteChoice) =>
    getLocalizedRouteChoiceTitle(lang, key, preferStepFree);

  const activeAccInfo = activeRoute
    ? getLocalizedAccessibilityInfo(lang, activeRoute.accessibility, activeRoute.stepFreeFriendly)
    : null;
  const activeReasons = activeRoute
    ? getLocalizedWhyRecommended(lang, activeRoute, activeRoute.shortLabel === 'Step-free')
    : [];

  const choiceIcon = (key: CommuterRouteChoice) => {
    if (key === 'better_lit') return <Lightbulb className="w-3.5 h-3.5" />;
    if (key === 'fastest') return <Zap className="w-3.5 h-3.5" />;
    return preferStepFree ? <Accessibility className="w-3.5 h-3.5" /> : <Shield className="w-3.5 h-3.5" />;
  };

  const cycleSheet = () => {
    setSheetLevel((prev) => (prev === 'collapsed' ? 'half' : prev === 'half' ? 'expanded' : 'collapsed'));
  };

  const handleShareClick = async () => {
    const ok = await onShareRoute();
    if (ok) {
      setRouteShared(true);
      window.setTimeout(() => setRouteShared(false), 2600);
    }
  };

  return (
    <section
      aria-label={t(lang, 'routesSheetTitle')}
      data-testid="route-bottom-sheet"
      className={`md:hidden absolute left-0 right-0 bottom-0 z-[440] transition-all duration-200 ${
        sheetLevel === 'expanded'
          ? 'max-h-[76dvh]'
          : sheetLevel === 'half'
            ? 'max-h-[47dvh]'
            : 'max-h-[78px]'
      } flex flex-col rounded-t-[26px] bg-white dark:bg-[#1F2022] border-t border-[#DDE5E8] dark:border-[#3C4043] gmap-shadow-lg overflow-hidden`}
    >
      {/* Google Maps Mobile Drag Handle & Route Summary */}
      <button
        type="button"
        onClick={cycleSheet}
        aria-label={sheetLevel === 'expanded' ? t(lang, 'collapseSheet') : t(lang, 'expandSheet')}
        className="w-full px-4 pt-2 pb-2.5 flex flex-col items-center gap-1.5 border-b border-[#E3E8EC] dark:border-[#3C4043] shrink-0 text-left"
      >
        <span className="w-9 h-1 rounded-full bg-[#DDE5E8] dark:bg-[#5F6368]" />
        <div className="w-full flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-bold text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                {activeRoute ? (
                  <>
                    <span className="text-[#007B83] dark:text-[#56C8D0] tabular-nums">
                      {formatLocalizedDuration(lang, activeRoute.durationMinutes)}
                    </span>{' '}
                    <span className="font-normal text-[#5E6368] dark:text-[#9AA0A6] tabular-nums">
                      ({formatDist(activeRoute.distanceMetres)})
                    </span>
                  </>
                ) : (
                  t(lang, 'routesSheetTitle')
                )}
              </h2>
              {fromOfflineCache && (
                <span className="text-[11px] font-medium text-[#007B83] dark:text-[#56C8D0]">
                  {getLocalizedOfflineLabel(lang)}
                </span>
              )}
            </div>
            {activeRoute && (
              <p className="text-xs text-[#5E6368] dark:text-[#9AA0A6] truncate">
                {choiceLabel(activeRoute.choiceKey)} ·{' '}
                {activeAccInfo?.label || getLocalizedLightingLabel(lang, activeRoute.lightingStatus)}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {weather && weather.floodRisk !== 'none' && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B06000] dark:text-[#FDD663]">
                <CloudRain className="w-3.5 h-3.5" aria-hidden="true" />
                {weather.rainMmPerHour} mm
              </span>
            )}
            <span className="h-8 w-8 rounded-full bg-[#F2F5F7] dark:bg-[#282A2D] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6]">
              {sheetLevel === 'expanded' ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronUp className="w-4 h-4" />
              )}
            </span>
          </div>
        </div>
      </button>

      {/* Scrollable Sheet Body */}
      {sheetLevel !== 'collapsed' && (
        <div className="flex-1 overflow-y-auto px-4 py-3 pb-5 space-y-3">
          {loading && (
            <div className="py-5 text-center text-xs font-medium text-[#5E6368] dark:text-[#9AA0A6]">
              {t(lang, 'computingRoutes')}
            </div>
          )}

          {error && !loading && (
            <div className="rounded-xl bg-[#FCE8E6] dark:bg-[#D93025]/15 p-3 text-xs text-[#C5221F] dark:text-[#F28B82]">
              {error}
            </div>
          )}

          {/* Clean Underlined Route Tabs */}
          {!loading && routes.length > 0 && (
            <div
              role="radiogroup"
              aria-label={t(lang, 'routesSheetTitle')}
              className="grid grid-cols-3 border-b border-[#E3E8EC] dark:border-[#3C4043] -mx-4 px-2"
            >
              {routes.map((route) => {
                const selected = route.choiceKey === selectedChoice;
                return (
                  <button
                    key={route.choiceKey}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => onSelectChoice(route.choiceKey)}
                    className={`pb-2.5 pt-1 flex flex-col items-center gap-0.5 border-b-2 transition-colors ${
                      selected
                        ? 'border-[#007B83] dark:border-[#56C8D0] text-[#007B83] dark:text-[#56C8D0]'
                        : 'border-transparent text-[#5E6368] dark:text-[#9AA0A6]'
                    }`}
                  >
                    <div className="flex items-center gap-1 text-xs font-semibold">
                      {choiceIcon(route.choiceKey)}
                      <span className="truncate">
                        {getLocalizedRouteChoiceShortLabel(lang, route.choiceKey, route.shortLabel === 'Step-free')}
                      </span>
                    </div>
                    <span className="text-[11px] tabular-nums">
                      {formatLocalizedDuration(lang, route.durationMinutes)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {activeRoute && !loading && (
            <>
              {/* Google Maps 2025 Pill Action Buttons (Solid Teal Start + Tonal Steps + Ride + Share) */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onStartLiveJourney(activeRoute)}
                  aria-label={t(lang, 'startLiveWalk')}
                  data-testid="mobile-start-walk-btn"
                  className="flex-1 min-w-0 h-10 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white font-semibold text-xs px-3 flex items-center justify-center gap-1.5 shadow-sm"
                >
                  <Navigation className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{lang === 'ta' ? 'தொடங்கு' : 'Start'}</span>
                </button>
                {cleanSteps.length > 0 && (
                  <button
                    type="button"
                    onClick={handleOpenSteps}
                    data-testid="mobile-steps-btn"
                    className="h-10 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] text-[#004F54] dark:text-[#8CE0E5] font-semibold text-xs px-3 flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                  >
                    <List className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="tabular-nums">Steps ({cleanSteps.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onBookRide}
                  aria-label={t(lang, 'bookRideInstead')}
                  title={t(lang, 'bookRideInstead')}
                  className="h-10 w-10 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#282A2D] text-[#1F1F1F] dark:text-[#E8EAED] flex items-center justify-center shrink-0"
                >
                  <Car className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareClick()}
                  aria-label={t(lang, 'shareRouteAction')}
                  className="h-10 w-10 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#282A2D] text-[#1F1F1F] dark:text-[#E8EAED] flex items-center justify-center shrink-0"
                >
                  {routeShared ? <Check className="w-4 h-4 text-[#007B83]" /> : <Share2 className="w-4 h-4" />}
                </button>
              </div>

              {/* Step-free Toggle & Honest Accessibility Status */}
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  aria-pressed={preferStepFree}
                  onClick={onTogglePreferStepFree}
                  className={`h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                    preferStepFree
                      ? 'bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5] border border-[#007B83]/35'
                      : 'border border-[#DDE5E8] dark:border-[#5F6368] text-[#1F1F1F] dark:text-[#E8EAED]'
                  }`}
                >
                  <Accessibility className="w-3.5 h-3.5" aria-hidden="true" />
                  {t(lang, 'stepFreeToggle')}
                </button>
                {routeShared && (
                  <span role="status" className="text-[11px] font-medium text-[#007B83] dark:text-[#56C8D0]">
                    {t(lang, 'linkCopiedShort')}
                  </span>
                )}
              </div>

              {activeRoute.accessibility && (
                <div
                  className={`rounded-2xl px-3.5 py-2.5 text-xs flex items-start gap-2.5 ${
                    activeRoute.accessibility.status === 'caution_stairs_or_barriers'
                      ? 'bg-[#FEF7E0] dark:bg-[#F9AB00]/15 text-[#B06000] dark:text-[#FDD663]'
                      : 'bg-[#EEF4FA] dark:bg-[#24323F] text-[#1F1F1F] dark:text-[#D9E7F5]'
                  }`}
                >
                  {activeRoute.accessibility.status === 'caution_stairs_or_barriers' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <Accessibility className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold">{activeAccInfo?.label}</div>
                    <div className="mt-0.5 text-[#5E6368] dark:text-[#BDC1C6]">{activeAccInfo?.summary}</div>
                  </div>
                </div>
              )}

              {/* Support Counts + Expand Details Trigger in Half State (Zero Mid-Bullet Clipping) */}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-0.5 text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">
                <span>
                  {getLocalizedSupportCountsLine(lang, activeRoute.supportCounts)}
                </span>
                {sheetLevel === 'half' && (
                  <button
                    type="button"
                    onClick={() => setSheetLevel('expanded')}
                    className="ml-auto shrink-0 inline-flex items-center gap-1 font-semibold text-[#007B83] dark:text-[#56C8D0]"
                  >
                    <span>{t(lang, 'viewDetailsAndSteps')}</span>
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {/* Expanded Route Highlights & Turn-by-Turn Steps */}
              {sheetLevel === 'expanded' && (
                <>
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#5E6368] dark:text-[#9AA0A6]">
                        {t(lang, 'whyRecommended')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSheetLevel('half')}
                        className="text-[11px] font-medium text-[#007B83] dark:text-[#56C8D0] inline-flex items-center gap-0.5"
                      >
                        {t(lang, 'hideDetails')}
                        <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <ul className="space-y-1 text-xs text-[#1F1F1F] dark:text-[#BDC1C6] leading-relaxed">
                      {activeReasons.map((reason, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="text-[#007B83] dark:text-[#56C8D0] font-bold">·</span>
                          <span>{reason}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {activeRoute.geometry.length > 0 && (
                    <CorridorSafetyContextCard
                      lang={lang}
                      originLabel={originLabel}
                      destinationLabel={destinationLabel}
                      midpoint={
                        activeRoute.geometry[Math.floor(activeRoute.geometry.length / 2)] ??
                        activeRoute.geometry[0]
                      }
                    />
                  )}

                  {cleanSteps.length > 0 && (
                    <div
                      ref={stepsSectionRef}
                      className="space-y-2 pt-2 border-t border-[#E3E8EC] dark:border-[#3C4043]"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#5E6368] dark:text-[#9AA0A6]">
                        <span className="inline-flex items-center gap-1.5">
                          <Footprints className="w-3.5 h-3.5" aria-hidden="true" />
                          {t(lang, 'turnByTurn')} ({cleanSteps.length})
                        </span>
                      </div>
                      <ol className="divide-y divide-[#F0F3F5] dark:divide-[#2A3036]">
                        {cleanSteps.map((step, i) => {
                          const stepPos = resolveStepCoordinate(
                            cleanSteps,
                            i,
                            activeRoute.geometry,
                          );
                          const stepHeading =
                            step.startLocation && stepPos
                              ? computeBearingDegrees(step.startLocation, stepPos)
                              : 0;
                          const kind = getManeuverKind(step.instruction, step.maneuver);
                          return (
                            <li key={i} className="py-2.5 flex items-start gap-2.5 text-xs">
                              <span className="w-7 h-7 rounded-full bg-[#F2F5F7] dark:bg-[#282A2D] text-[#004F54] dark:text-[#8CE0E5] flex items-center justify-center shrink-0 mt-0.5">
                                <TurnArrowIcon kind={kind} className="w-4 h-4" />
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-[#1F1F1F] dark:text-[#E8EAED] leading-snug">
                                  {step.instruction}
                                </div>
                                <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] tabular-nums mt-0.5">
                                  {formatDist(step.distanceMetres)}
                                </div>
                                {step.barrierWarning && (
                                  <div className="text-[11px] font-medium text-[#B06000] dark:text-[#FDD663] mt-0.5">
                                    {step.barrierWarning}
                                  </div>
                                )}
                              </div>
                              {onOpenStreetView && stepPos && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenStreetView({
                                      position: stepPos,
                                      title: `Step ${i + 1}: ${step.instruction}`,
                                      subtitle: step.roadName,
                                      heading: stepHeading,
                                      stepIndex: i,
                                    })
                                  }
                                  aria-label={`Preview step ${i + 1} in Street View`}
                                  className="w-8 h-8 rounded-full hover:bg-[#D3F0F4] dark:hover:bg-[#1E3B3F] text-[#007B83] dark:text-[#56C8D0] flex items-center justify-center shrink-0"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  )}

                  {/* Data Sources */}
                  <div className="pt-2 border-t border-[#E3E8EC] dark:border-[#3C4043]">
                    <button
                      type="button"
                      onClick={() => setShowSources((p) => !p)}
                      aria-expanded={showSources}
                      className="w-full flex items-center justify-between text-xs font-medium text-[#5E6368] dark:text-[#9AA0A6] py-1"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Database className="w-3.5 h-3.5" aria-hidden="true" />
                        {t(lang, 'dataSources')}
                      </span>
                      {showSources ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                    {showSources && (
                      <div className="mt-1.5 text-[11px] text-[#5E6368] dark:text-[#9AA0A6] space-y-1">
                        <div>
                          <strong>Routing:</strong> {activeRoute.provenance.source}
                        </div>
                        <div>{t(lang, 'transitAttribution')}</div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
