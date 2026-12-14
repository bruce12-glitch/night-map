import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Banknote,
  BedDouble,
  Bookmark,
  Building2,
  Check,
  Home,
  Info,
  LocateFixed,
  MapPin,
  PhoneCall,
  Pill,
  PlusCircle,
  Search,
  Shield,
  Sparkles,
  Stethoscope,
  TrainFront,
  Utensils,
  X,
} from 'lucide-react';
import { haversineMetres } from '../domain/commuterRouting';
import {
  commuterApi,
  type NearbyExplorerCategory,
  type UnifiedPlaceResult,
} from '../lib/commuterApi';
import type { SavedPlaceDoc } from '../lib/firestoreService';
import type { LatLng } from '../domain/types';
import { t, type Lang } from '../i18n/translations';
import { GooglePlacesSuggestionsList } from './GooglePlacesSuggestionsList';

export interface SelectedLocation {
  label: string;
  subtitle?: string;
  position: LatLng;
}

type SearchCategoryFilter =
  | 'all'
  | 'transit'
  | 'pharmacy'
  | 'hostel'
  | 'atm'
  | 'food'
  | 'police'
  | 'hospital'
  | 'saved';

interface LocationSearchBarProps {
  lang: Lang;
  origin: SelectedLocation;
  destination: SelectedLocation;
  homePlace: SavedPlaceDoc | null;
  userGps: LatLng | null;
  savedPlaces: SavedPlaceDoc[];
  activeNearbyCategory?: NearbyExplorerCategory | null;
  onChangeOrigin: (loc: SelectedLocation) => void;
  onChangeDestination: (loc: SelectedLocation) => void;
  onSwap: () => void;
  onUseCurrentLocation: () => void;
  onOpenSetHome: () => void;
  onGoHome: () => void;
  onQuickSaveHome: (place: { label: string; address: string; lat: number; lng: number }) => void;
  onOpenContribute: () => void;
  onOpenNearbyCategory?: (category: NearbyExplorerCategory) => void;
  onInspectPlace?: (place: UnifiedPlaceResult) => void;
  onOpenSos?: () => void;
  onOpenAskMaps?: () => void;
  googleMapsActive?: boolean;
  gpsBusy?: boolean;
}

function formatDistanceBrief(from: LatLng | null, to: LatLng): string | null {
  if (!from) return null;
  const m = haversineMetres(from, to).toNumber();
  if (!Number.isFinite(m)) return null;
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

/**
 * Mobile Google Maps Floating Rounded Search Pill + Horizontal White Chips.
 * Desktop uses the docked ExploreDirectionsPanel on the left rail.
 */
export const LocationSearchBar: React.FC<LocationSearchBarProps> = ({
  lang,
  origin,
  destination,
  homePlace,
  userGps,
  savedPlaces,
  activeNearbyCategory = null,
  onChangeOrigin,
  onChangeDestination,
  onSwap,
  onUseCurrentLocation,
  onOpenSetHome,
  onGoHome,
  onQuickSaveHome,
  onOpenContribute,
  onOpenNearbyCategory,
  onInspectPlace,
  onOpenSos,
  onOpenAskMaps,
  googleMapsActive = false,
  gpsBusy = false,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [activeField, setActiveField] = useState<'origin' | 'destination' | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<SearchCategoryFilter>('all');
  const [queryText, setQueryText] = useState('');
  const [queryDirty, setQueryDirty] = useState(false);
  const [results, setResults] = useState<UnifiedPlaceResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [savedHomeId, setSavedHomeId] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const destInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setActiveField(null);
        setExpanded(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveField(null);
        setExpanded(false);
      }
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
      setLoading(true);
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
        if (!cancelled) setLoading(false);
      }
    }, 180);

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
    setExpanded(false);
  };

  const renderCategoryIcon = (cat: UnifiedPlaceResult['category']) => {
    if (cat === 'saved') return <Bookmark className="w-4 h-4 text-[#007B83] shrink-0" />;
    if (cat === 'transit') return <TrainFront className="w-4 h-4 text-[#6B7682] shrink-0" />;
    if (cat === 'police') return <Shield className="w-4 h-4 text-[#007B83] shrink-0" />;
    if (cat === 'hospital') return <Stethoscope className="w-4 h-4 text-[#D93025] shrink-0" />;
    if (cat === 'pharmacy') return <Pill className="w-4 h-4 text-[#146C2E] shrink-0" />;
    if (cat === 'atm') return <Banknote className="w-4 h-4 text-[#5E6AD2] shrink-0" />;
    if (cat === 'food' || cat === 'open_24h') return <Utensils className="w-4 h-4 text-[#E8710A] shrink-0" />;
    if (cat === 'hostel') return <BedDouble className="w-4 h-4 text-[#6B7682] shrink-0" />;
    if (cat === 'campus') return <Building2 className="w-4 h-4 text-[#5E6368] shrink-0" />;
    return <MapPin className="w-4 h-4 text-[#5E6368] shrink-0" />;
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

  return (
    <>
      {(expanded || activeField) && (
        <div
          aria-hidden="true"
          onClick={() => {
            setActiveField(null);
            setExpanded(false);
          }}
          className="md:hidden fixed inset-0 z-[530] bg-black/25 backdrop-blur-[1px]"
        />
      )}
      <div
        ref={wrapperRef}
        aria-label={t(lang, 'searchSectionTitle')}
        className={`md:hidden absolute top-3 left-3 right-3 ${
          expanded || activeField ? 'z-[550]' : 'z-[450]'
        } space-y-2`}
      >
      {/* Floating Google Maps Search Pill */}
      <div
        className={`${
          expanded || activeField ? 'rounded-2xl' : 'rounded-full'
        } bg-white dark:bg-[#282A2D] gmap-shadow overflow-hidden`}
      >
        {!expanded && !activeField ? (
          <div className="h-12 px-2 flex items-center gap-1.5">
            <img src="/icon.svg" alt="" className="w-7 h-7 rounded-full ml-1 shrink-0" />
            <button
              type="button"
              onClick={() => {
                setExpanded(true);
                setActiveField('destination');
                setQueryText(destination.label);
                setQueryDirty(false);
                requestAnimationFrame(() => {
                  destInputRef.current?.focus();
                  destInputRef.current?.select();
                });
              }}
              className="flex-1 min-w-0 px-2 py-1 text-left"
              aria-label={t(lang, 'searchPlaceholder')}
            >
              <div className="text-sm font-medium text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                {destination.label}
              </div>
            </button>
            <button
              type="button"
              onClick={onSwap}
              aria-label={t(lang, 'swapEnds')}
              className="h-9 w-9 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#BDC1C6] shrink-0"
            >
              <ArrowUpDown className="w-4 h-4" aria-hidden="true" />
            </button>
            {onOpenSos && (
              <button
                type="button"
                onClick={onOpenSos}
                aria-label={t(lang, 'sosTitle')}
                className="h-8 px-2.5 mr-0.5 rounded-full bg-[#D93025] text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
              >
                <PhoneCall className="w-3 h-3" aria-hidden="true" />
                {t(lang, 'sosButton')}
              </button>
            )}
          </div>
        ) : (
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#5E6368] dark:text-[#9AA0A6]">
                {t(lang, 'searchSectionTitle')}
              </span>
              <button
                type="button"
                onClick={() => {
                  setActiveField(null);
                  setExpanded(false);
                }}
                aria-label={t(lang, 'close')}
                className="h-7 w-7 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#BDC1C6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex-1 space-y-1.5 min-w-0">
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
                    } rounded-lg border border-[#DDE5E8] dark:border-[#5F6368] bg-white dark:bg-[#1F2022] text-sm text-[#1F1F1F] dark:text-[#E8EAED] focus:outline-none focus:border-[#007B83]`}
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
                        setExpanded(false);
                        onUseCurrentLocation();
                      }}
                      disabled={gpsBusy}
                      aria-label={t(lang, 'useMyLocation')}
                      className="h-7 w-7 rounded-full flex items-center justify-center text-[#007B83] dark:text-[#56C8D0]"
                    >
                      <LocateFixed className={`w-4 h-4 ${gpsBusy ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <input
                    ref={destInputRef}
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
                    className={`w-full h-10 pl-3 ${
                      activeField === 'destination' && queryText ? 'pr-9' : 'pr-3'
                    } rounded-lg border border-[#DDE5E8] dark:border-[#5F6368] bg-white dark:bg-[#1F2022] text-sm text-[#1F1F1F] dark:text-[#E8EAED] focus:outline-none focus:border-[#007B83]`}
                  />
                  {activeField === 'destination' && queryText && (
                    <button
                      type="button"
                      onClick={() => {
                        setQueryText('');
                        setQueryDirty(true);
                      }}
                      aria-label={t(lang, 'clearInput')}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 h-7 w-7 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setActiveField(null);
                  setQueryText('');
                  setQueryDirty(false);
                  onSwap();
                }}
                aria-label={t(lang, 'swapEnds')}
                className="h-9 w-9 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#5E6368] dark:text-[#BDC1C6] shrink-0"
              >
                <ArrowUpDown className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {filterButtons.map((fb) => (
                <button
                  key={fb.id}
                  type="button"
                  onClick={() => setCategoryFilter(fb.id)}
                  className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap ${
                    categoryFilter === fb.id
                      ? 'bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                      : 'bg-[#F2F5F7] dark:bg-[#1F2022] text-[#5E6368] dark:text-[#BDC1C6]'
                  }`}
                >
                  {fb.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {activeField && (
          <div className="border-t border-[#E3E8EC] dark:border-[#3C4043] max-h-64 overflow-y-auto divide-y divide-[#F2F5F7] dark:divide-[#3C4043]">
            {googleMapsActive && queryDirty && queryText.trim().length >= 2 && (
              <GooglePlacesSuggestionsList
                query={queryText}
                biasCenter={userGps ?? origin.position}
                language={lang}
                onSelectResolvedPlace={handleSelectPlace}
                onInspectResolvedPlace={
                  onInspectPlace
                    ? (resolved) => {
                        setActiveField(null);
                        setQueryText('');
                        setQueryDirty(false);
                        setExpanded(false);
                        onInspectPlace(resolved);
                      }
                    : undefined
                }
              />
            )}
            {loading && results.length === 0 && (
              <div className="px-4 py-3 text-xs text-[#5E6368] dark:text-[#9AA0A6]">
                Searching Chennai transit stops &amp; OpenStreetMap...
              </div>
            )}
            {!loading && results.length === 0 && (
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
                  className="px-3.5 py-2.5 flex items-center gap-2 hover:bg-[#F2F5F7] dark:hover:bg-[#35373B]"
                >
                  <button
                    type="button"
                    onClick={() => handleSelectPlace(place)}
                    className="flex-1 min-w-0 flex items-start gap-3 text-left"
                  >
                    <div className="mt-0.5">{renderCategoryIcon(place.category)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                        {lang === 'ta' && place.tamilName ? place.tamilName : place.name}
                      </div>
                      <div className="text-xs text-[#5E6368] dark:text-[#9AA0A6] truncate">
                        {place.subtitle}
                        {distText ? ` · ${distText}` : ''}
                      </div>
                    </div>
                  </button>
                  {onInspectPlace && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveField(null);
                        setQueryText('');
                        setQueryDirty(false);
                        setExpanded(false);
                        onInspectPlace(place);
                      }}
                      aria-label={`${t(lang, 'placeDetailsTooltip')}: ${place.name}`}
                      className="h-8 w-8 rounded-full hover:bg-[#D3F0F4] text-[#5E6368] hover:text-[#004F54] flex items-center justify-center shrink-0"
                    >
                      <Info className="w-3.5 h-3.5" />
                    </button>
                  )}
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
                        setExpanded(false);
                      }, 700);
                    }}
                    aria-label={`Set ${place.name} as Home`}
                    className="h-8 w-8 rounded-full hover:bg-[#D3F0F4] text-[#5E6368] hover:text-[#004F54] flex items-center justify-center shrink-0"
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
      </div>

      {/* Horizontal Google Maps White Action & Nearby Category Chips */}
      {!activeField && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {onOpenAskMaps && (
            <button
              type="button"
              onClick={onOpenAskMaps}
              data-testid="mobile-ask-maps-chip"
              className="h-8 px-3 rounded-full bg-white dark:bg-[#282A2D] border border-[#007B83]/45 dark:border-[#56C8D0]/50 text-[#1F1F1F] dark:text-[#E8EAED] text-xs font-semibold gmap-shadow inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
              <span>Ask Maps</span>
            </button>
          )}
          {homePlace ? (
            <div className="inline-flex items-center rounded-full bg-white dark:bg-[#282A2D] gmap-shadow overflow-hidden shrink-0">
              <button
                type="button"
                onClick={onGoHome}
                className="h-8 pl-3 pr-2.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E8EAED] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Home className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
                {homePlace.label.trim().toLowerCase() === 'home'
                  ? t(lang, 'goHome')
                  : `${t(lang, 'goHome')} · ${homePlace.label}`}
              </button>
              <button
                type="button"
                onClick={onOpenSetHome}
                aria-label={t(lang, 'editHome')}
                className="h-8 px-2 border-l border-[#E3E8EC] dark:border-[#3C4043] text-[11px] font-medium text-[#5E6368] dark:text-[#9AA0A6]"
              >
                {t(lang, 'editHome')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenSetHome}
              className="h-8 px-3 rounded-full bg-white dark:bg-[#282A2D] text-[#1F1F1F] dark:text-[#E8EAED] text-xs font-medium gmap-shadow inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Home className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
              {t(lang, 'setHomeButton')}
            </button>
          )}

          <button
            type="button"
            onClick={onUseCurrentLocation}
            disabled={gpsBusy}
            className="h-8 px-3 rounded-full bg-white dark:bg-[#282A2D] text-[#1F1F1F] dark:text-[#E8EAED] text-xs font-medium gmap-shadow inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <LocateFixed
              className={`w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0] ${gpsBusy ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {userGps ? t(lang, 'currentLocationActive') : t(lang, 'showCurrentLocation')}
          </button>

          {onOpenNearbyCategory &&
            (
              [
                { id: 'hospital', label: t(lang, 'nearbyHospitals'), Icon: Stethoscope },
                { id: 'pharmacy', label: t(lang, 'nearbyPharmacies'), Icon: Pill },
                { id: 'atm', label: t(lang, 'nearbyAtms'), Icon: Banknote },
                { id: 'food', label: t(lang, 'nearbyFood'), Icon: Utensils },
                { id: 'transit', label: t(lang, 'nearbyTransit'), Icon: TrainFront },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = activeNearbyCategory === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onOpenNearbyCategory(id)}
                  className={`h-8 px-3 rounded-full text-xs font-medium gmap-shadow inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#D3F0F4] dark:bg-[#007B83]/85 text-[#004F54] dark:text-white'
                      : 'bg-white dark:bg-[#282A2D] text-[#1F1F1F] dark:text-[#E8EAED]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  {label}
                </button>
              );
            })}

          <button
            type="button"
            onClick={onOpenContribute}
            className="h-8 px-3 rounded-full bg-white dark:bg-[#282A2D] text-[#1F1F1F] dark:text-[#E8EAED] text-xs font-medium gmap-shadow inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <PlusCircle className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
            {t(lang, 'tabContribute')}
          </button>
        </div>
      )}
      </div>
    </>
  );
};
