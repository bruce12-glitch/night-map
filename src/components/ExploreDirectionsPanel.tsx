import React, { useEffect, useRef, useState } from 'react';
import {
  Accessibility,
  AlertTriangle,
  ArrowUp,
  ArrowUpDown,
  Banknote,
  BedDouble,
  Bookmark,
  Building2,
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
  Home,
  Info,
  Lightbulb,
  LocateFixed,
  MapPin,
  Navigation,
  Pill,
  RotateCcw,
  Search,
  Share2,
  Shield,
  Sparkles,
  Star,
  Stethoscope,
  TrainFront,
  Utensils,
  X,
  Zap,
} from 'lucide-react';
import {
  haversineMetres,
  type CommuterRouteChoice,
  type CommuterRouteRecommendation,
  type WeatherAdvisory,
} from '../domain/commuterRouting';
import {
  coalesceRouteSteps,
  computeBearingDegrees,
  getManeuverKind,
  resolveStepCoordinate,
  type ManeuverKind,
} from '../domain/liveWalkGuidance';
import type { LatLng } from '../domain/types';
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
import { commuterApi, type UnifiedPlaceResult } from '../lib/commuterApi';
import type { SavedPlaceDoc } from '../lib/firestoreService';
import { CorridorSafetyContextCard } from './CorridorSafetyContextCard';
import { GooglePlacesSuggestionsList } from './GooglePlacesSuggestionsList';
import type { SelectedLocation } from './LocationSearchBar';
import type { StreetViewTarget } from './StreetViewModal';

type SearchCategoryFilter =
  | 'all'
  | 'transit'
  | 'pharmacy'
  | 'hostel'
  | 'atm'
  | 'food'
  | 'hospital'
  | 'police'
  | 'saved';

interface ExploreDirectionsPanelProps {
  lang: Lang;
  origin: SelectedLocation;
  destination: SelectedLocation;
  homePlace: SavedPlaceDoc | null;
  userGps: LatLng | null;
  savedPlaces: SavedPlaceDoc[];
  routes: CommuterRouteRecommendation[];
  selectedChoice: CommuterRouteChoice;
  preferStepFree: boolean;
  weather: WeatherAdvisory | null;
  loading: boolean;
  error: string | null;
  fromOfflineCache?: boolean;
  gpsBusy?: boolean;
  onChangeOrigin: (loc: SelectedLocation) => void;
  onChangeDestination: (loc: SelectedLocation) => void;
  onSwap: () => void;
  onUseCurrentLocation: () => void;
  onQuickSaveHome: (place: { label: string; address: string; lat: number; lng: number }) => void;
  onSelectChoice: (choice: CommuterRouteChoice) => void;
  onTogglePreferStepFree: () => void;
  onShareRoute: () => Promise<boolean> | boolean;
  onInspectPlace: (place: UnifiedPlaceResult) => void;
  onOpenSetHome: () => void;
  onStartLiveJourney: (route: CommuterRouteRecommendation) => void;
  onBookRide: () => void;
  googleMapsActive?: boolean;
  onOpenAskMaps?: () => void;
  onOpenStreetView?: (target: StreetViewTarget) => void;
}

function formatDist(metres: string): string {
  const n = Number(metres);
  if (!Number.isFinite(n)) return `${metres} m`;
  return n >= 1000 ? `${(n / 1000).toFixed(2)} km` : `${Math.round(n)} m`;
}

function formatDistanceBrief(from: LatLng | null, to: LatLng): string | null {
  if (!from) return null;
  const m = haversineMetres(from, to).toNumber();
  if (!Number.isFinite(m)) return null;
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

export const ExploreDirectionsPanel: React.FC<ExploreDirectionsPanelProps> = ({
  lang,
  origin,
  destination,
  homePlace,
  userGps,
  savedPlaces,
  routes,
  selectedChoice,
  preferStepFree,
  weather,
  loading,
  error,
  fromOfflineCache = false,
  gpsBusy = false,
  onChangeOrigin,
  onChangeDestination,
  onSwap,
  onUseCurrentLocation,
  onQuickSaveHome,
  onSelectChoice,
  onTogglePreferStepFree,
  onShareRoute,
  onInspectPlace,
  onOpenSetHome,
  onStartLiveJourney,
  onBookRide,
  googleMapsActive = false,
  onOpenAskMaps,
  onOpenStreetView,
}) => {
  const [activeField, setActiveField] = useState<'origin' | 'destination' | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<SearchCategoryFilter>('all');
  const [queryText, setQueryText] = useState('');
  const [queryDirty, setQueryDirty] = useState(false);
  const [results, setResults] = useState<UnifiedPlaceResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [routeShared, setRouteShared] = useState(false);
  const [savedHomeId, setSavedHomeId] = useState<string | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setActiveField(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveField(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!activeField) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const searchTerm = queryDirty ? queryText.trim() : '';
        const effectiveQuery =
          searchTerm ||
          (categoryFilter === 'police'
            ? 'police'
            : categoryFilter === 'hospital'
              ? 'hospital'
              : categoryFilter === 'pharmacy'
                ? 'pharmacy'
                : categoryFilter === 'hostel'
                  ? 'hostel'
                  : categoryFilter === 'atm'
                    ? 'atm'
                    : categoryFilter === 'food'
                      ? 'food'
                      : categoryFilter === 'transit'
                        ? 'bus'
                        : '');
        const fetched = await commuterApi.searchLocations(effectiveQuery);
        if (!cancelled) {
          const ql = searchTerm.toLowerCase();
          const savedMatches: UnifiedPlaceResult[] = savedPlaces
            .filter(
              (sp) =>
                !ql ||
                sp.label.toLowerCase().includes(ql) ||
                sp.address.toLowerCase().includes(ql),
            )
            .map((sp) => ({
              id: `saved-${sp.id}`,
              name: sp.label,
              subtitle: sp.address,
              address: sp.address,
              category: 'saved',
              lat: sp.lat,
              lng: sp.lng,
              provenance: {
                source: 'Your Saved Destinations',
                lastVerifiedUtc: new Date().toISOString(),
                reliability: 'official',
              },
            }));

          const merged = [...savedMatches, ...fetched];
          const filtered =
            categoryFilter === 'all'
              ? merged
              : merged.filter((p) => p.category === categoryFilter);
          setResults(filtered.slice(0, 12));
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 160);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [queryText, queryDirty, activeField, savedPlaces, categoryFilter]);

  const handleSelectPlace = (place: UnifiedPlaceResult) => {
    const chosen: SelectedLocation = {
      label: lang === 'ta' && place.tamilName ? place.tamilName : place.name,
      subtitle: place.subtitle,
      position: { lat: place.lat, lng: place.lng },
    };
    if (activeField === 'origin') {
      onChangeOrigin(chosen);
    } else {
      onChangeDestination(chosen);
    }
    setActiveField(null);
    setQueryText('');
    setQueryDirty(false);
  };

  const handleShareClick = async () => {
    const ok = await onShareRoute();
    if (ok) {
      setRouteShared(true);
      window.setTimeout(() => setRouteShared(false), 2600);
    }
  };

  const renderCategoryIcon = (cat: UnifiedPlaceResult['category']) => {
    if (cat === 'saved') return <Bookmark className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0" />;
    if (cat === 'transit') return <TrainFront className="w-4 h-4 text-[#6B7682] dark:text-[#9AA0A6] shrink-0" />;
    if (cat === 'police') return <Shield className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0" />;
    if (cat === 'hospital') return <Stethoscope className="w-4 h-4 text-[#D93025] dark:text-[#F28B82] shrink-0" />;
    if (cat === 'pharmacy') return <Pill className="w-4 h-4 text-[#146C2E] dark:text-[#34D399] shrink-0" />;
    if (cat === 'atm') return <Banknote className="w-4 h-4 text-[#5E6AD2] dark:text-[#93A0FF] shrink-0" />;
    if (cat === 'food' || cat === 'open_24h') return <Utensils className="w-4 h-4 text-[#E8710A] dark:text-[#FDD663] shrink-0" />;
    if (cat === 'hostel') return <BedDouble className="w-4 h-4 text-[#6B7682] dark:text-[#9AA0A6] shrink-0" />;
    if (cat === 'campus') return <Building2 className="w-4 h-4 text-[#5E6368] dark:text-[#9AA0A6] shrink-0" />;
    return <MapPin className="w-4 h-4 text-[#5E6368] dark:text-[#9AA0A6] shrink-0" />;
  };

  const activeRoute = routes.find((r) => r.choiceKey === selectedChoice) ?? routes[0] ?? null;

  const choiceLabel = (key: CommuterRouteChoice) =>
    getLocalizedRouteChoiceTitle(lang, key, preferStepFree);

  const choiceIcon = (key: CommuterRouteChoice) => {
    if (key === 'better_lit') return <Lightbulb className="w-4 h-4" aria-hidden="true" />;
    if (key === 'fastest') return <Zap className="w-4 h-4" aria-hidden="true" />;
    return preferStepFree ? <Accessibility className="w-4 h-4" aria-hidden="true" /> : <Shield className="w-4 h-4" aria-hidden="true" />;
  };

  const filterButtons: Array<{ id: SearchCategoryFilter; label: string }> = [
    { id: 'all', label: t(lang, 'filterAll') },
    { id: 'transit', label: t(lang, 'filterTransit') },
    { id: 'pharmacy', label: t(lang, 'nearbyPharmacies') },
    { id: 'hostel', label: t(lang, 'nearbyHostels') },
    { id: 'atm', label: t(lang, 'nearbyAtms') },
    { id: 'food', label: t(lang, 'nearbyFood') },
    { id: 'hospital', label: t(lang, 'filterHospital') },
    { id: 'police', label: t(lang, 'filterPolice') },
    { id: 'saved', label: t(lang, 'savedPlacesQuick') },
  ];

  // Compact saved places strip: user's Home/Hostel + up to 4 saved campus gates/favorites
  const quickSavedChips = savedPlaces.slice(0, 4);

  return (
    <div
      className="flex flex-col h-full bg-white dark:bg-[#1F2022] text-[#1F1F1F] dark:text-[#E8EAED]"
      data-testid="explore-directions-panel"
    >
      {/* Top Google Maps Directions Input Header */}
      <div
        ref={searchBoxRef}
        className="px-4 pt-3.5 pb-2 border-b border-[#E3E8EC] dark:border-[#3C4043] shrink-0"
      >
        <div className="flex items-center gap-2.5">
          {/* Vertical Origin → Destination connector (Classic Google Maps: teal origin ring + coral-red dest pin) */}
          <div className="flex flex-col items-center gap-1 pt-0.5 shrink-0" aria-hidden="true">
            <span className="w-3 h-3 rounded-full border-2 border-[#007B83] dark:border-[#56C8D0] bg-white dark:bg-[#1F2022]" />
            <span className="w-0.5 h-1.5 rounded-full bg-[#A8B5C0]" />
            <span className="w-0.5 h-1.5 rounded-full bg-[#A8B5C0]" />
            <MapPin className="w-4 h-4 text-[#EA4335]" />
          </div>

          {/* Stacked Inputs */}
          <div className="flex-1 min-w-0 space-y-2">
            <div className="relative">
              <input
                type="text"
                aria-label={t(lang, 'originPlaceholder')}
                placeholder={t(lang, 'originPlaceholder')}
                value={activeField === 'origin' ? queryText : origin.label}
                onFocus={(e) => {
                  setActiveField('origin');
                  setQueryText(origin.label);
                  setQueryDirty(false);
                  const el = e.currentTarget;
                  requestAnimationFrame(() => el.select());
                }}
                onChange={(e) => {
                  setQueryText(e.target.value);
                  setQueryDirty(true);
                }}
                className={`w-full h-10 pl-3 ${
                  activeField === 'origin' && queryText ? 'pr-16' : 'pr-9'
                } rounded-lg border border-[#DDE5E8] dark:border-[#5F6368] bg-white dark:bg-[#282A2D] text-[13.5px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] dark:placeholder:text-[#9AA0A6] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0] focus:ring-1 focus:ring-[#007B83] dark:focus:ring-[#56C8D0] transition-colors`}
              />
              <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                {activeField === 'origin' && queryText && (
                  <button
                    type="button"
                    onClick={() => {
                      setQueryText('');
                      setQueryDirty(true);
                    }}
                    aria-label={t(lang, 'clearInput')}
                    title={t(lang, 'clearInput')}
                    className="h-7 w-7 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6] transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveField(null);
                    setQueryText('');
                    setQueryDirty(false);
                    onUseCurrentLocation();
                  }}
                  disabled={gpsBusy}
                  aria-label={t(lang, 'useMyLocation')}
                  title={t(lang, 'useMyLocation')}
                  className="h-7 w-7 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#007B83] dark:text-[#56C8D0] transition-colors"
                >
                  <LocateFixed className={`w-4 h-4 ${gpsBusy ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="relative">
              <input
                type="text"
                aria-label={t(lang, 'searchPlaceholder')}
                placeholder={t(lang, 'searchPlaceholder')}
                value={activeField === 'destination' ? queryText : destination.label}
                onFocus={(e) => {
                  setActiveField('destination');
                  setQueryText(destination.label);
                  setQueryDirty(false);
                  const el = e.currentTarget;
                  requestAnimationFrame(() => el.select());
                }}
                onChange={(e) => {
                  setQueryText(e.target.value);
                  setQueryDirty(true);
                }}
                className="w-full h-10 pl-3 pr-14 rounded-lg border border-[#DDE5E8] dark:border-[#5F6368] bg-white dark:bg-[#282A2D] text-[13.5px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] dark:placeholder:text-[#9AA0A6] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0] focus:ring-1 focus:ring-[#007B83] dark:focus:ring-[#56C8D0] transition-colors"
              />
              {activeField ? (
                <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                  {activeField === 'destination' && queryText && (
                    <button
                      type="button"
                      onClick={() => {
                        setQueryText('');
                        setQueryDirty(true);
                      }}
                      aria-label={t(lang, 'clearInput')}
                      title={t(lang, 'clearInput')}
                      className="h-7 w-7 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveField(null);
                      setQueryText('');
                      setQueryDirty(false);
                    }}
                    aria-label={t(lang, 'close')}
                    title={t(lang, 'close')}
                    className="h-7 w-7 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <Search
                  className="w-4 h-4 text-[#5E6368] dark:text-[#9AA0A6] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
              )}
            </div>
          </div>

          {/* Swap origin & destination */}
          <button
            type="button"
            onClick={() => {
              setActiveField(null);
              setQueryText('');
              setQueryDirty(false);
              onSwap();
            }}
            aria-label={t(lang, 'swapEnds')}
            title={t(lang, 'swapEnds')}
            className="h-9 w-9 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6] shrink-0 transition-colors"
          >
            <ArrowUpDown className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Saved Places Quick-Access Strip & Step-free / Share Controls (when not searching) */}
        {!activeField && (
          <div className="mt-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {onOpenAskMaps && (
                <button
                  type="button"
                  onClick={onOpenAskMaps}
                  data-testid="desktop-ask-maps-chip"
                  className="h-7 px-2.5 rounded-full border border-[#007B83]/45 bg-[#D3F0F4]/60 dark:bg-[#007B83]/25 hover:bg-[#D3F0F4] text-[11.5px] font-semibold text-[#004F54] dark:text-[#8CE0E5] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Sparkles className="w-3 h-3 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
                  <span>Ask Maps</span>
                </button>
              )}
              {!homePlace && (
                <button
                  type="button"
                  onClick={onOpenSetHome}
                  className="h-7 px-2.5 rounded-full border border-[#DDE5E8] dark:border-[#5F6368] hover:bg-[#F2F5F7] dark:hover:bg-[#282A2D] text-[11.5px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Home className="w-3 h-3 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
                  {t(lang, 'setHomeButton')}
                </button>
              )}
              {quickSavedChips.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() =>
                    onChangeDestination({
                      label: sp.label,
                      subtitle: sp.address,
                      position: { lat: sp.lat, lng: sp.lng },
                    })
                  }
                  className="h-7 px-2.5 rounded-full border border-[#DDE5E8] dark:border-[#5F6368] hover:bg-[#D3F0F4] dark:hover:bg-[#007B83]/25 text-[11.5px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] inline-flex items-center gap-1 whitespace-nowrap shrink-0 max-w-[155px] transition-colors"
                >
                  {sp.category === 'home' ? (
                    <Home className="w-3 h-3 text-[#007B83] dark:text-[#56C8D0] shrink-0" aria-hidden="true" />
                  ) : sp.category === 'campus' ? (
                    <Building2 className="w-3 h-3 text-[#007B83] dark:text-[#56C8D0] shrink-0" aria-hidden="true" />
                  ) : (
                    <Star className="w-3 h-3 text-[#007B83] dark:text-[#56C8D0] shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">{sp.label}</span>
                </button>
              ))}

              {/* Accessible / Step-free Route Toggle */}
              <button
                type="button"
                aria-pressed={preferStepFree}
                onClick={onTogglePreferStepFree}
                className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                  preferStepFree
                    ? 'bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5] border border-[#007B83]/35'
                    : 'border border-[#DDE5E8] dark:border-[#5F6368] text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-[#F2F5F7] dark:hover:bg-[#282A2D]'
                }`}
              >
                <Accessibility className="w-3.5 h-3.5" aria-hidden="true" />
                {t(lang, 'stepFreeToggle')}
              </button>

              {/* Share Route Link Button */}
              <button
                type="button"
                onClick={() => void handleShareClick()}
                className="h-7 px-2.5 rounded-full border border-[#DDE5E8] dark:border-[#5F6368] hover:bg-[#F2F5F7] dark:hover:bg-[#282A2D] text-[11.5px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
              >
                {routeShared ? (
                  <Check className="w-3 h-3 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
                ) : (
                  <Share2 className="w-3 h-3 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
                )}
                {routeShared ? t(lang, 'linkCopiedShort') : t(lang, 'shareRouteAction')}
              </button>
            </div>
            {routeShared && (
              <div role="status" className="text-[11px] font-medium text-[#007B83] dark:text-[#56C8D0]">
                {t(lang, 'routeLinkCopied')}
              </div>
            )}
          </div>
        )}

        {/* Category Filter Tabs when actively searching */}
        {activeField && (
          <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {filterButtons.map((fb) => (
              <button
                key={fb.id}
                type="button"
                onClick={() => setCategoryFilter(fb.id)}
                className={`h-7 px-3 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                  categoryFilter === fb.id
                    ? 'bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                    : 'bg-[#F2F5F7] dark:bg-[#282A2D] text-[#5E6368] dark:text-[#BDC1C6] hover:bg-[#E3E8EC] dark:hover:bg-[#3C4043]'
                }`}
              >
                {fb.label}
              </button>
            ))}
          </div>
        )}

        {/* Autocomplete List (replaces route list while typing, exact Google Maps behavior) */}
        {activeField && (
          <div className="mt-2 -mx-4 border-t border-[#E3E8EC] dark:border-[#3C4043] max-h-[55vh] overflow-y-auto divide-y divide-[#F2F5F7] dark:divide-[#2D2F31]">
            {googleMapsActive && queryDirty && queryText.trim().length >= 2 && (
              <GooglePlacesSuggestionsList
                query={queryText}
                biasCenter={userGps ?? origin.position}
                language={lang}
                onSelectResolvedPlace={handleSelectPlace}
                onInspectResolvedPlace={(resolved) => {
                  setActiveField(null);
                  setQueryText('');
                  setQueryDirty(false);
                  onInspectPlace(resolved);
                }}
              />
            )}
            {searching && results.length === 0 && (
              <div className="px-4 py-3 text-xs text-[#5E6368] dark:text-[#9AA0A6]">
                Searching Chennai transit stops &amp; OpenStreetMap...
              </div>
            )}
            {!searching && results.length === 0 && (
              <div className="px-4 py-3 text-xs text-[#5E6368] dark:text-[#9AA0A6]">
                No matching places found in Chennai.
              </div>
            )}
            {results.map((place) => {
              const distText = formatDistanceBrief(userGps ?? origin.position, {
                lat: place.lat,
                lng: place.lng,
              });
              return (
                <div
                  key={place.id}
                  className="px-4 py-2.5 flex items-center gap-1.5 hover:bg-[#F2F5F7] dark:hover:bg-[#282A2D] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => handleSelectPlace(place)}
                    className="flex-1 min-w-0 flex items-start gap-3 text-left"
                  >
                    <div className="mt-0.5">{renderCategoryIcon(place.category)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13.5px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                        {lang === 'ta' && place.tamilName ? place.tamilName : place.name}
                      </div>
                      <div className="text-xs text-[#5E6368] dark:text-[#9AA0A6] truncate">
                        {place.subtitle}
                        {distText ? ` · ${distText}` : ''}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveField(null);
                      setQueryText('');
                      onInspectPlace(place);
                    }}
                    aria-label={`${t(lang, 'placeDetailsTooltip')}: ${place.name}`}
                    title={t(lang, 'placeDetailsTooltip')}
                    className="h-8 w-8 rounded-full hover:bg-[#D3F0F4] dark:hover:bg-[#007B83]/25 text-[#5E6368] hover:text-[#004F54] dark:text-[#9AA0A6] dark:hover:text-[#56C8D0] flex items-center justify-center shrink-0 transition-colors"
                  >
                    <Info className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onQuickSaveHome({
                        label: 'Home',
                        address: `${place.name}${place.subtitle ? `, ${place.subtitle}` : ''}`,
                        lat: place.lat,
                        lng: place.lng,
                      });
                      setSavedHomeId(place.id);
                      window.setTimeout(() => {
                        setSavedHomeId(null);
                        setActiveField(null);
                        setQueryText('');
                        setQueryDirty(false);
                      }, 700);
                    }}
                    aria-label={`Set ${place.name} as Home`}
                    title="Set as Home"
                    className="h-8 w-8 rounded-full hover:bg-[#D3F0F4] dark:hover:bg-[#007B83]/25 text-[#5E6368] hover:text-[#004F54] dark:text-[#9AA0A6] dark:hover:text-[#56C8D0] flex items-center justify-center shrink-0 transition-colors"
                  >
                    {savedHomeId === place.id ? (
                      <Check className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" />
                    ) : (
                      <Home className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Underlined Google Maps Mode Strip (Balanced / Better-lit / Fastest) */}
        {!activeField && routes.length > 0 && (
          <div
            role="radiogroup"
            aria-label={t(lang, 'routesSheetTitle')}
            className="mt-2.5 -mx-4 px-2 grid grid-cols-3 border-t border-[#F2F5F7] dark:border-[#2D2F31]"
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
                  className={`py-2.5 px-1 flex flex-col items-center gap-0.5 border-b-2 transition-colors ${
                    selected
                      ? 'border-[#007B83] dark:border-[#56C8D0] text-[#007B83] dark:text-[#56C8D0]'
                      : 'border-transparent text-[#5E6368] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-[#E8EAED]'
                  }`}
                >
                  <div className="flex items-center gap-1 text-xs font-semibold">
                    {choiceIcon(route.choiceKey)}
                    <span className="truncate">
                      {getLocalizedRouteChoiceShortLabel(lang, route.choiceKey, route.shortLabel === 'Step-free')}
                    </span>
                  </div>
                  <span className="text-[11px] tabular-nums font-medium">
                    {formatLocalizedDuration(lang, route.durationMinutes)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Scrollable Route Comparison & Details Body */}
      {!activeField && (
        <div className="flex-1 overflow-y-auto divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
          {loading && (
            <div className="px-4 py-10 text-center text-xs font-medium text-[#5E6368] dark:text-[#9AA0A6]">
              {t(lang, 'computingRoutes')}
            </div>
          )}

          {error && !loading && (
            <div className="m-4 rounded-xl bg-[#FCE8E6] dark:bg-[#D93025]/15 px-3.5 py-3 text-xs text-[#C5221F] dark:text-[#F28B82]">
              {error}
            </div>
          )}

          {/* Clean Google Maps Flat Route List */}
          {!loading &&
            routes.map((route) => {
              const isSelected = route.choiceKey === selectedChoice;
              const accInfo = getLocalizedAccessibilityInfo(
                lang,
                route.accessibility,
                route.stepFreeFriendly,
              );
              const localizedReasons = getLocalizedWhyRecommended(
                lang,
                route,
                route.shortLabel === 'Step-free',
              );
              return (
                <div
                  key={route.choiceKey}
                  className={
                    isSelected
                      ? 'bg-[#F2F5F7]/75 dark:bg-[#007B83]/12'
                      : 'hover:bg-[#F2F5F7]/55 dark:hover:bg-[#282A2D]/70 transition-colors'
                  }
                >
                  <button
                    type="button"
                    onClick={() => onSelectChoice(route.choiceKey)}
                    className="w-full px-4 py-3.5 text-left flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={
                            isSelected
                              ? 'text-[#007B83] dark:text-[#56C8D0]'
                              : 'text-[#5E6368] dark:text-[#9AA0A6]'
                          }
                        >
                          {choiceIcon(route.choiceKey)}
                        </span>
                        <span className="text-sm font-semibold text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                          {choiceLabel(route.choiceKey)}
                        </span>
                        {fromOfflineCache && isSelected && (
                          <span className="text-[11px] font-medium text-[#007B83] dark:text-[#56C8D0]">
                            {getLocalizedOfflineLabel(lang)}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#5E6368] dark:text-[#9AA0A6] pl-6">
                        {getLocalizedLightingLabel(lang, route.lightingStatus)}
                        {' · '}
                        {accInfo.label}
                      </div>
                      <div className="text-[11.5px] text-[#5E6368] dark:text-[#9AA0A6] pl-6">
                        {getLocalizedSupportCountsLine(lang, route.supportCounts)}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div
                        className={`text-base font-bold tabular-nums leading-tight ${
                          isSelected
                            ? 'text-[#007B83] dark:text-[#56C8D0]'
                            : 'text-[#1F1F1F] dark:text-[#E8EAED]'
                        }`}
                      >
                        {formatLocalizedDuration(lang, route.durationMinutes)}
                      </div>
                      <div className="text-xs text-[#5E6368] dark:text-[#9AA0A6] tabular-nums">
                        {formatDist(route.distanceMetres)}
                      </div>
                    </div>
                  </button>

                  {/* Expanded Inline Details for Selected Route */}
                  {isSelected && (
                    <div className="px-4 pb-4 space-y-3.5">
                      {/* Primary Deep Teal CTA + Ice-Cyan Tonal Secondary Pill (Google Maps 2025 style) */}
                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => onStartLiveJourney(route)}
                          className="flex-1 h-10 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white font-semibold text-[13px] px-4 inline-flex items-center justify-center gap-1.5 transition-colors shadow-sm"
                        >
                          <Navigation className="w-4 h-4" aria-hidden="true" />
                          <span className="truncate">{t(lang, 'startLiveWalk')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={onBookRide}
                          className="h-10 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#274B50] text-[#004F54] dark:text-[#8CE0E5] font-semibold text-[13px] px-4 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Car className="w-4 h-4" aria-hidden="true" />
                          <span>{t(lang, 'bookRideInstead')}</span>
                        </button>
                      </div>

                      {/* Soft Ice-Lavender Info Callout Card for Step-Free Accessibility */}
                      {route.accessibility && (
                        <div
                          className={`rounded-2xl px-3.5 py-2.5 text-xs flex items-start gap-2.5 ${
                            route.accessibility.status === 'caution_stairs_or_barriers'
                              ? 'bg-[#FEF7E0] dark:bg-[#F9AB00]/15 text-[#B06000] dark:text-[#FDD663]'
                              : 'bg-[#EEF4FA] dark:bg-[#24323F] text-[#1F1F1F] dark:text-[#D9E7F5]'
                          }`}
                        >
                          {route.accessibility.status === 'caution_stairs_or_barriers' ? (
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          ) : (
                            <Accessibility className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0 mt-0.5" aria-hidden="true" />
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold">{accInfo.label}</div>
                            <div className="mt-0.5 text-[#5E6368] dark:text-[#BDC1C6] leading-snug">{accInfo.summary}</div>
                          </div>
                        </div>
                      )}

                      {/* Why Recommended (Clean unboxed list) */}
                      <div className="space-y-1.5 pt-1">
                        <div className="text-xs font-semibold text-[#5E6368] dark:text-[#9AA0A6]">
                          {t(lang, 'whyRecommended')}
                        </div>
                        <ul className="space-y-1 text-[12.5px] text-[#1F1F1F] dark:text-[#BDC1C6] leading-relaxed">
                          {localizedReasons.map((reason, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="text-[#007B83] dark:text-[#56C8D0] font-bold">·</span>
                              <span>{reason}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Weather / Flood Advisory if active */}
                      {weather && weather.floodRisk !== 'none' && (
                        <div className="flex items-center gap-2 text-xs text-[#B06000] dark:text-[#FDD663]">
                          <CloudRain className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>
                            {weather.weatherLabel} ({weather.rainMmPerHour} mm/h)
                          </span>
                        </div>
                      )}

                      {route.advisories.length > 0 && (
                        <div className="space-y-1.5">
                          {route.advisories.map((adv) => (
                            <div
                              key={adv.id}
                              className="rounded-xl bg-[#FEF7E0] dark:bg-[#F9AB00]/15 px-3 py-2 text-xs text-[#B06000] dark:text-[#FDD663]"
                            >
                              <div className="font-semibold">{adv.title}</div>
                              <div className="mt-0.5 text-[11px] opacity-80">
                                {adv.provenance.source} · {adv.provenance.reliability.replace('_', ' ')}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Live Google Maps-Grounded Route Corridor Safety & Crowd Context */}
                      <CorridorSafetyContextCard
                        lang={lang}
                        originLabel={origin.label}
                        destinationLabel={destination.label}
                        midpoint={
                          route.geometry[Math.floor(route.geometry.length / 2)] ??
                          destination.position
                        }
                      />

                      {/* Turn-by-Turn Walking Steps Disclosure */}
                      {(() => {
                        const cleanSteps = coalesceRouteSteps(route.steps);
                        if (cleanSteps.length === 0) return null;
                        const renderStepIcon = (kind: ManeuverKind) => {
                          if (kind === 'left' || kind === 'slight-left') return <CornerUpLeft className="w-3.5 h-3.5" aria-hidden="true" />;
                          if (kind === 'right' || kind === 'slight-right') return <CornerUpRight className="w-3.5 h-3.5" aria-hidden="true" />;
                          if (kind === 'uturn') return <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />;
                          if (kind === 'arrive') return <Flag className="w-3.5 h-3.5" aria-hidden="true" />;
                          return <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />;
                        };
                        return (
                          <div className="pt-1 border-t border-[#E3E8EC] dark:border-[#3C4043]">
                            <button
                              type="button"
                              onClick={() => setShowSteps((p) => !p)}
                              aria-expanded={showSteps}
                              className="w-full py-1.5 flex items-center justify-between text-xs font-semibold text-[#007B83] dark:text-[#56C8D0] hover:underline"
                            >
                              <span className="inline-flex items-center gap-1.5">
                                <Footprints className="w-3.5 h-3.5" aria-hidden="true" />
                                {t(lang, 'turnByTurn')} ({cleanSteps.length})
                              </span>
                              {showSteps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                            </button>

                            {showSteps && (
                              <ol className="mt-2 divide-y divide-[#F0F3F5] dark:divide-[#2A3036]">
                                {cleanSteps.map((step, i) => {
                                  const stepPos = resolveStepCoordinate(cleanSteps, i, route.geometry);
                                  const stepHeading =
                                    step.startLocation && stepPos
                                      ? computeBearingDegrees(step.startLocation, stepPos)
                                      : 0;
                                  const kind = getManeuverKind(step.instruction, step.maneuver);
                                  return (
                                    <li key={i} className="py-2 flex items-start gap-2.5 text-xs">
                                      <span className="w-6 h-6 rounded-full bg-[#F2F5F7] dark:bg-[#282A2D] text-[#004F54] dark:text-[#8CE0E5] flex items-center justify-center shrink-0 mt-0.5">
                                        {renderStepIcon(kind)}
                                      </span>
                                      <div className="min-w-0 flex-1">
                                        <div className="font-medium text-[#1F1F1F] dark:text-[#E8EAED] leading-snug">
                                          {step.instruction}
                                        </div>
                                        <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] tabular-nums">
                                          {formatDist(step.distanceMetres)} ·{' '}
                                          {step.litStatus === 'documented_lit'
                                            ? 'Documented lit'
                                            : step.litStatus === 'unlit'
                                              ? 'Unlit / narrow stretch'
                                              : 'Lighting unverified'}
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
                                          title="Preview turn in Street View"
                                          className="w-7 h-7 rounded-full hover:bg-[#D3F0F4] dark:hover:bg-[#007B83]/25 text-[#007B83] dark:text-[#56C8D0] flex items-center justify-center shrink-0 transition-colors"
                                        >
                                          <Eye className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </li>
                                  );
                                })}
                              </ol>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}

          {/* Footer Data Sources & Provenance Disclosure */}
          {activeRoute && !loading && (
            <div className="px-4 py-3">
              <button
                type="button"
                onClick={() => setShowSources((p) => !p)}
                aria-expanded={showSources}
                className="w-full flex items-center justify-between text-xs font-medium text-[#5E6368] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-[#E8EAED]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5" aria-hidden="true" />
                  {t(lang, 'dataSources')}
                </span>
                {showSources ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
              {showSources && (
                <div className="mt-2 space-y-1 text-[11px] text-[#5E6368] dark:text-[#9AA0A6] leading-relaxed">
                  <div>
                    <strong className="text-[#1F1F1F] dark:text-[#E8EAED]">Routing:</strong>{' '}
                    {activeRoute.provenance.source}
                  </div>
                  <div>
                    <strong className="text-[#1F1F1F] dark:text-[#E8EAED]">Verified:</strong>{' '}
                    {new Date(activeRoute.provenance.lastVerifiedUtc).toLocaleString()}
                  </div>
                  {weather && (
                    <div>
                      <strong className="text-[#1F1F1F] dark:text-[#E8EAED]">Weather:</strong>{' '}
                      {weather.provenance.source} ({weather.temperatureC}°C, {weather.weatherLabel})
                    </div>
                  )}
                  <div>{t(lang, 'transitAttribution')}</div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
