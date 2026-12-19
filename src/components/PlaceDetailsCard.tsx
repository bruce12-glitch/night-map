import React, { useEffect, useRef, useState } from 'react';
import {
  Accessibility,
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Building2,
  Check,
  Clock,
  Copy,
  Database,
  ExternalLink,
  Eye,
  Home,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  Share2,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { haversineMetres } from '../domain/commuterRouting';
import { encodeDigipin } from '../domain/digipin';
import { isSafeHttpUri } from '../domain/liveWalkGuidance';
import { buildPlaceShareUrl } from '../domain/shareLinks';
import type { LatLng } from '../domain/types';
import { t, type Lang } from '../i18n/translations';
import { copyTextWithFallback } from '../lib/clipboard';
import {
  commuterApi,
  type LiveOpenStatusResult,
  type UnifiedPlaceResult,
} from '../lib/commuterApi';
import { formatUserFacingError } from '../lib/firebase';
import type { SavedPlaceCategory, SavedPlaceDoc } from '../lib/firestoreService';
import type { StreetViewTarget } from './StreetViewModal';

interface PlaceDetailsCardProps {
  lang: Lang;
  place: UnifiedPlaceResult;
  userOrigin: LatLng;
  savedMatch: SavedPlaceDoc | null;
  onClose: () => void;
  onDirectionsTo: (place: UnifiedPlaceResult) => void;
  onSetAsStart: (place: UnifiedPlaceResult) => void;
  onSavePlace: (place: {
    label: string;
    category: SavedPlaceCategory;
    address: string;
    lat: number;
    lng: number;
  }) => Promise<void> | void;
  onRemoveSavedPlace: (id: string) => Promise<void> | void;
  onAskPlace?: (ctx: { name: string; address?: string; position: LatLng }) => void;
  onOpenStreetView?: (target: StreetViewTarget) => void;
}

function formatCategoryLabel(category: UnifiedPlaceResult['category'], lang: Lang): string {
  const map: Record<UnifiedPlaceResult['category'], string> = {
    hospital: t(lang, 'nearbyHospitals'),
    pharmacy: t(lang, 'nearbyPharmacies'),
    atm: t(lang, 'nearbyAtms'),
    food: t(lang, 'nearbyFood'),
    transit: t(lang, 'nearbyTransit'),
    police: t(lang, 'filterPolice'),
    hostel: t(lang, 'nearbyHostels'),
    campus: t(lang, 'campusGateLabel'),
    open_24h: t(lang, 'layerPharmacies'),
    saved: t(lang, 'savedPlacesQuick'),
    landmark: lang === 'ta' ? 'அடையாளம்' : 'Landmark',
    osm_place: 'OpenStreetMap',
  };
  return map[category] ?? category;
}

export const PlaceDetailsCard: React.FC<PlaceDetailsCardProps> = ({
  lang,
  place,
  userOrigin,
  savedMatch,
  onClose,
  onDirectionsTo,
  onSetAsStart,
  onSavePlace,
  onRemoveSavedPlace,
  onAskPlace,
  onOpenStreetView,
}) => {
  const [shareStatus, setShareStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const [sharedUrl, setSharedUrl] = useState<string | null>(null);
  const [addrCopied, setAddrCopied] = useState(false);
  const [savePickerOpen, setSavePickerOpen] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<LiveOpenStatusResult | null>(null);
  const [liveStatusBusy, setLiveStatusBusy] = useState(false);
  const [liveStatusError, setLiveStatusError] = useState<string | null>(null);
  const [pathwayInfo, setPathwayInfo] = useState<{
    stopId: string;
    count: number;
    cmrlCalendarExpired: boolean;
    realtimeAvailable: boolean;
  } | null>(null);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    if (place.category !== 'transit') {
      setPathwayInfo(null);
      return;
    }
    const controller = new AbortController();
    void commuterApi
      .fetchTransitPathways({
        stopId: place.id,
        stopName: place.name,
        signal: controller.signal,
      })
      .then((res) => {
        if (!res || controller.signal.aborted) return;
        setPathwayInfo({
          stopId: res.stopId,
          count: res.pathways.length,
          cmrlCalendarExpired: res.cmrlCalendarExpired,
          realtimeAvailable: res.realtimeAvailable,
        });
      });
    return () => controller.abort();
  }, [place.id, place.name, place.category]);

  useEffect(() => {
    return () => {
      for (const timer of timersRef.current) window.clearTimeout(timer);
      timersRef.current = [];
    };
  }, []);

  const scheduleTimeout = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
  };

  const distMetres = place.distanceMetres
    ? Number(place.distanceMetres)
    : haversineMetres(userOrigin, { lat: place.lat, lng: place.lng }).toNumber();
  const distText =
    Number.isFinite(distMetres) && distMetres >= 1000
      ? `${(distMetres / 1000).toFixed(2)} km`
      : `${Math.max(1, Math.round(distMetres || 0))} m`;
  const walkMin = place.walkMinutes ?? Math.max(1, Math.round((distMetres || 0) / 75));

  const displayAddress = place.address?.trim() || place.subtitle || `${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}`;
  const displayName = lang === 'ta' && place.tamilName ? place.tamilName : place.name;

  const handleShare = async () => {
    const shareUrl = buildPlaceShareUrl(window.location.origin + window.location.pathname, {
      name: place.name,
      address: displayAddress,
      lat: place.lat,
      lng: place.lng,
      category: place.category,
      phone: place.phone,
      openHours: place.openHours,
    });
    setSharedUrl(shareUrl);

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: `${place.name} · Nightmaps Chennai`,
          text: `${place.name} — ${displayAddress}`,
          url: shareUrl,
        });
        setShareStatus('copied');
        scheduleTimeout(() => setShareStatus('idle'), 3000);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }

    const copied = await copyTextWithFallback(shareUrl);
    setShareStatus(copied ? 'copied' : 'error');
    scheduleTimeout(() => setShareStatus('idle'), 3000);
  };

  const handleCopyAddress = async () => {
    const ok = await copyTextWithFallback(`${place.name}, ${displayAddress}`);
    if (ok) {
      setAddrCopied(true);
      scheduleTimeout(() => setAddrCopied(false), 2000);
    }
  };

  const handleQuickSaveCategory = async (category: SavedPlaceCategory) => {
    setSaveError(null);
    setSaveBusy(true);
    try {
      await onSavePlace({
        label: place.name,
        category,
        address: displayAddress,
        lat: place.lat,
        lng: place.lng,
      });
      setSavePickerOpen(false);
    } catch (err) {
      setSaveError(formatUserFacingError(err, 'Unable to save this place right now.'));
    } finally {
      setSaveBusy(false);
    }
  };

  const handleToggleSaveClick = async () => {
    setSaveError(null);
    if (savedMatch) {
      setSaveBusy(true);
      try {
        await onRemoveSavedPlace(savedMatch.id);
      } catch (err) {
        setSaveError(formatUserFacingError(err, 'Unable to remove this saved place.'));
      } finally {
        setSaveBusy(false);
      }
    } else {
      setSavePickerOpen((p) => !p);
    }
  };

  const handleCheckLiveOpenStatus = async () => {
    if (liveStatusBusy) return;
    setLiveStatusBusy(true);
    setLiveStatusError(null);
    try {
      const res = await commuterApi.checkSafeSpotOpenStatus({
        name: place.name,
        address: displayAddress,
        position: { lat: place.lat, lng: place.lng },
        lang,
      });
      setLiveStatus(res);
    } catch (err) {
      setLiveStatusError(
        err instanceof Error ? err.message : 'Unable to verify live open-now status right now.',
      );
    } finally {
      setLiveStatusBusy(false);
    }
  };

  const liveBadgeStyle =
    liveStatus?.statusBadge === 'open_24h' || liveStatus?.statusBadge === 'open_now'
      ? 'bg-[#E6F4EA] dark:bg-[#146C2E]/25 text-[#146C2E] dark:text-[#6DD58C]'
      : liveStatus?.statusBadge === 'closed'
        ? 'bg-[#FCE8E6] dark:bg-[#D93025]/25 text-[#C5221F] dark:text-[#F28B82]'
        : 'bg-[#FEF7E0] dark:bg-[#F9AB00]/20 text-[#B06000] dark:text-[#FDD663]';

  const liveBadgeLabel =
    liveStatus?.statusBadge === 'open_24h'
      ? 'Open 24 Hours'
      : liveStatus?.statusBadge === 'open_now'
        ? 'Open Now'
        : liveStatus?.statusBadge === 'closed'
          ? 'Likely Closed Now'
          : 'Verify Hours On Site';

  return (
    <div
      data-testid="place-details-card"
      className="flex flex-col h-full bg-white dark:bg-[#1F2022] text-[#1F1F1F] dark:text-[#E8EAED]"
    >
      {/* Top Bar */}
      <div className="px-3.5 py-2.5 border-b border-[#E3E8EC] dark:border-[#3C4043] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="h-9 px-2.5 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] inline-flex items-center gap-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E8EAED] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>{t(lang, 'backToDirections')}</span>
        </button>

        {/* Circular Misty-Grey Utility Icon Buttons (matching Screenshot 2 top-right Bookmark, Share, Close) */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleToggleSaveClick()}
            disabled={saveBusy}
            aria-label={savedMatch ? t(lang, 'savedAction') : t(lang, 'saveAction')}
            aria-pressed={Boolean(savedMatch)}
            className={`h-8 w-8 rounded-full flex items-center justify-center transition-colors ${
              savedMatch
                ? 'bg-[#D3F0F4] text-[#004F54] dark:bg-[#007B83]/35 dark:text-[#8CE0E5]'
                : 'bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#2D2F31] dark:hover:bg-[#3C4043] text-[#1F1F1F] dark:text-[#E8EAED]'
            }`}
          >
            {savedMatch ? <BookmarkCheck className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => void handleShare()}
            aria-label={t(lang, 'shareAction')}
            className="h-8 w-8 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#2D2F31] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#1F1F1F] dark:text-[#E8EAED] transition-colors"
          >
            {shareStatus === 'copied' ? <Check className="w-4 h-4 text-[#007B83]" /> : <Share2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(lang, 'close')}
            className="h-8 w-8 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#2D2F31] dark:hover:bg-[#3C4043] flex items-center justify-center text-[#1F1F1F] dark:text-[#E8EAED] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
        {/* Hero Title, Subtitle, Walk Distance, Open Hours & Tonal Pill Row */}
        <div className="px-4 py-4 space-y-3">
          <div className="space-y-1">
            <h2 className="text-[20px] font-bold leading-snug text-[#1F1F1F] dark:text-[#E8EAED]">
              {displayName}
            </h2>
            {place.tamilName && lang === 'en' && (
              <div className="text-xs text-[#5E6368] dark:text-[#9AA0A6]">{place.tamilName}</div>
            )}
            {typeof place.rating === 'number' && Number.isFinite(place.rating) && (
              <div className="flex items-center gap-1.5 text-xs pt-0.5">
                <span className="font-semibold text-[#1F1F1F] dark:text-[#E8EAED] tabular-nums">
                  {place.rating.toFixed(1)}
                </span>
                <Star className="w-3.5 h-3.5 fill-[#FBBC04] text-[#FBBC04]" aria-hidden="true" />
                {typeof place.userRatingCount === 'number' && (
                  <span className="text-[#5E6368] dark:text-[#9AA0A6] tabular-nums">
                    ({place.userRatingCount.toLocaleString()})
                  </span>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#5E6368] dark:text-[#9AA0A6] pt-0.5">
              <span className="font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                {formatCategoryLabel(place.category, lang)}
              </span>
              <span>·</span>
              <span className="tabular-nums">
                {walkMin} min walk ({distText})
              </span>
            </div>
            {place.openHours && (
              <div className="text-xs font-semibold text-[#146C2E] dark:text-[#6DD58C] pt-0.5">
                {place.openHours}
              </div>
            )}
          </div>

          {/* Live Google Maps Open-Now Grounding Checker */}
          <div className="rounded-2xl bg-[#EEF4FA] dark:bg-[#24323F] px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0] shrink-0" aria-hidden="true" />
                {liveStatus ? (
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${liveBadgeStyle}`}>
                    {liveBadgeLabel}
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                    Live Open-Now Check
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleCheckLiveOpenStatus()}
                disabled={liveStatusBusy}
                data-testid="check-live-open-status-btn"
                className="h-7 px-2.5 rounded-full bg-white dark:bg-[#1F2022] border border-[#DDE5E8] dark:border-[#5F6368] hover:border-[#007B83] text-[11px] font-semibold text-[#004F54] dark:text-[#8CE0E5] inline-flex items-center gap-1 shrink-0 transition-colors disabled:opacity-50"
              >
                {liveStatusBusy ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                <span>{liveStatus ? 'Refresh' : 'Check Live'}</span>
              </button>
            </div>
            {liveStatus && (
              <div className="space-y-1.5 text-xs text-[#1F1F1F] dark:text-[#D9E7F5] leading-relaxed">
                <p>{liveStatus.statusSummary}</p>
                {liveStatus.places.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {liveStatus.places.slice(0, 3).map((src, idx) => (
                      <a
                        key={`${src.uri}-${idx}`}
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#007B83] dark:text-[#8CE0E5] hover:underline"
                      >
                        <span>{src.title}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ))}
                  </div>
                )}
                {liveStatus.groundingNotice && (
                  <p className="text-[10.5px] text-[#5E6368] dark:text-[#9AA0A6] pt-0.5">
                    {liveStatus.groundingNotice}
                  </p>
                )}
              </div>
            )}
            {liveStatusError && (
              <div className="text-[11.5px] text-[#C5221F] dark:text-[#F28B82]">{liveStatusError}</div>
            )}
          </div>

          {/* Wrapped Pill Strip (Google Maps Solid #007B83 Directions + Ice-Cyan #D3F0F4 tonal pills, zero clipping at 404px) */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onDirectionsTo(place)}
              className="h-10 px-4 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-sm transition-colors"
            >
              <Navigation className="w-4 h-4" aria-hidden="true" />
              <span>{t(lang, 'directionsAction')}</span>
            </button>

            <button
              type="button"
              onClick={() => onSetAsStart(place)}
              className="h-10 px-4 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#274B50] text-[#004F54] dark:text-[#8CE0E5] font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t(lang, 'startHereAction')}</span>
            </button>

            {onAskPlace && (
              <button
                type="button"
                onClick={() =>
                  onAskPlace({
                    name: place.name,
                    address: displayAddress,
                    position: { lat: place.lat, lng: place.lng },
                  })
                }
                data-testid="place-ask-btn"
                className="h-10 px-4 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#274B50] text-[#004F54] dark:text-[#8CE0E5] font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{lang === 'ta' ? 'கேளுங்கள்' : 'Ask'}</span>
              </button>
            )}

            {onOpenStreetView && (
              <button
                type="button"
                onClick={() =>
                  onOpenStreetView({
                    position: { lat: place.lat, lng: place.lng },
                    title: displayName,
                    subtitle: displayAddress,
                  })
                }
                data-testid="place-streetview-btn"
                className="h-10 px-4 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#274B50] text-[#004F54] dark:text-[#8CE0E5] font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Street View</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleToggleSaveClick()}
              disabled={saveBusy}
              aria-pressed={Boolean(savedMatch)}
              className="h-10 px-4 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#274B50] text-[#004F54] dark:text-[#8CE0E5] font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {savedMatch ? (
                <BookmarkCheck className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{savedMatch ? t(lang, 'savedAction') : t(lang, 'saveAction')}</span>
            </button>

            {place.phone && (
              <a
                href={`tel:${place.phone}`}
                className="h-10 px-4 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#274B50] text-[#004F54] dark:text-[#8CE0E5] font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t(lang, 'callAction')}</span>
              </a>
            )}
          </div>

          {/* Inline Save Category Picker */}
          {savePickerOpen && !savedMatch && (
            <div className="pt-2.5 border-t border-[#E3E8EC] dark:border-[#2D2F31] space-y-2">
              <div className="text-xs font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                {t(lang, 'saveAsPrompt')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={saveBusy}
                  onClick={() => void handleQuickSaveCategory('home')}
                  className="h-8 px-3 rounded-full border border-[#DDE5E8] dark:border-[#5F6368] hover:bg-[#D3F0F4] dark:hover:bg-[#007B83]/25 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <Home className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" />
                  {t(lang, 'homeOrHostelLabel')}
                </button>
                <button
                  type="button"
                  disabled={saveBusy}
                  onClick={() => void handleQuickSaveCategory('campus')}
                  className="h-8 px-3 rounded-full border border-[#DDE5E8] dark:border-[#5F6368] hover:bg-[#D3F0F4] dark:hover:bg-[#007B83]/25 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <Building2 className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" />
                  {t(lang, 'campusGateLabel')}
                </button>
                <button
                  type="button"
                  disabled={saveBusy}
                  onClick={() => void handleQuickSaveCategory('favorite')}
                  className="h-8 px-3 rounded-full border border-[#DDE5E8] dark:border-[#5F6368] hover:bg-[#D3F0F4] dark:hover:bg-[#007B83]/25 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <Star className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" />
                  {t(lang, 'favoritePlaceLabel')}
                </button>
              </div>
            </div>
          )}

          {/* Soft Ice-Lavender "Know before you go" Accessibility Callout Card (matching Screenshot 2) */}
          <div className="rounded-2xl bg-[#EEF4FA] dark:bg-[#24323F] px-3.5 py-3 flex items-start gap-2.5 text-xs">
            <Accessibility className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 leading-relaxed">
              <span className="font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                {t(lang, 'accessibilityLabel')}:{' '}
              </span>
              <span className="text-[#1F1F1F] dark:text-[#D9E7F5]">
                {place.stepFreeEntry === true
                  ? t(lang, 'stepFreeEntryConfirmed')
                  : place.stepFreeEntry === false
                    ? t(lang, 'stepFreeEntryCaution')
                    : t(lang, 'stepFreeEntryUnknown')}
              </span>
              {place.accessibilityNote && (
                <div className="text-[11.5px] text-[#5E6368] dark:text-[#BDC1C6] mt-0.5">
                  {place.accessibilityNote}
                </div>
              )}
            </div>
          </div>

          {saveError && (
            <div className="rounded-xl bg-[#FCE8E6] dark:bg-[#D93025]/20 px-3 py-2 text-xs text-[#C5221F] dark:text-[#F28B82]">
              {saveError}
            </div>
          )}

          {shareStatus === 'copied' && (
            <div
              role="status"
              className="rounded-2xl bg-[#D3F0F4] dark:bg-[#007B83]/25 px-3.5 py-2.5 text-xs text-[#004F54] dark:text-[#8CE0E5] space-y-1"
            >
              <div className="font-semibold">{t(lang, 'placeLinkCopied')}</div>
              {sharedUrl && (
                <div className="text-[11px] text-[#004F54]/80 dark:text-[#BDC1C6] truncate select-all">
                  {sharedUrl}
                </div>
              )}
            </div>
          )}

          {shareStatus === 'error' && (
            <div className="rounded-2xl bg-[#FCE8E6] dark:bg-[#D93025]/20 px-3.5 py-2 text-xs text-[#C5221F] dark:text-[#F28B82]">
              Unable to copy share link to clipboard on this browser.
            </div>
          )}
        </div>

        {/* Hairline-Divided Place Details Metadata */}
        <div className="divide-y divide-[#F2F5F7] dark:divide-[#2D2F31]">
          {/* Address */}
          <div className="px-4 py-3 flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <MapPin className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                  {t(lang, 'addressLabel')}
                </div>
                <div className="text-[13.5px] text-[#1F1F1F] dark:text-[#E8EAED] leading-snug">
                  {displayAddress}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyAddress()}
              aria-label="Copy address"
              title="Copy address"
              className="h-8 w-8 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#2D2F31] dark:hover:bg-[#35373B] flex items-center justify-center text-[#5E6368] dark:text-[#9AA0A6] shrink-0"
            >
              {addrCopied ? <Check className="w-4 h-4 text-[#007B83]" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Opening Hours */}
          <div className="px-4 py-3 flex items-start gap-3">
            <Clock className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                {t(lang, 'openingHoursLabel')}
              </div>
              <div className={`text-[13.5px] ${place.openHours ? 'font-medium text-[#146C2E] dark:text-[#6DD58C]' : 'text-[#5E6368] dark:text-[#9AA0A6]'}`}>
                {place.openHours || t(lang, 'hoursNotListed')}
              </div>
            </div>
          </div>

          {/* Phone / Contact */}
          <div className="px-4 py-3 flex items-start gap-3">
            <Phone className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                {t(lang, 'contactLabel')}
              </div>
              {place.phone ? (
                <a
                  href={`tel:${place.phone}`}
                  className="text-[13.5px] font-medium text-[#007B83] dark:text-[#56C8D0] hover:underline tabular-nums"
                >
                  {place.phone}
                </a>
              ) : (
                <div className="text-[13px] text-[#5E6368] dark:text-[#9AA0A6]">
                  {t(lang, 'phoneNotListed')}
                </div>
              )}
            </div>
          </div>

          {/* Data Source Provenance */}
          <div className="px-4 py-3 flex items-start gap-3">
            <Database className="w-4 h-4 text-[#5E6368] dark:text-[#9AA0A6] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 text-[11.5px] text-[#5E6368] dark:text-[#9AA0A6] space-y-0.5">
              <div>
                <span className="font-medium text-[#1F1F1F] dark:text-[#E8EAED]">Source:</span>{' '}
                {place.provenance.source}
              </div>
              <div>
                <span className="font-medium text-[#1F1F1F] dark:text-[#E8EAED]">Verified:</span>{' '}
                {new Date(place.provenance.lastVerifiedUtc).toLocaleDateString()} ·{' '}
                {place.provenance.reliability.replace('_', ' ')}
              </div>
              <div className="tabular-nums opacity-80">
                {place.lat.toFixed(5)}, {place.lng.toFixed(5)}
                {(() => {
                  const digipin = encodeDigipin(place.lat, place.lng);
                  return digipin ? ` · DIGIPIN ${digipin}` : '';
                })()}
              </div>
              {isSafeHttpUri(place.googleMapsUri) && (
                <a
                  href={place.googleMapsUri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 pt-1 font-semibold text-[#007B83] dark:text-[#56C8D0] hover:underline"
                >
                  <span>Open in Maps</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {pathwayInfo && (
                <div className="pt-1 text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">
                  <span className="font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                    Station pathways ({pathwayInfo.stopId}):
                  </span>{' '}
                  {pathwayInfo.count > 0
                    ? `${pathwayInfo.count} entrance/platform link(s)`
                    : 'No pathway links recorded'}
                  {pathwayInfo.cmrlCalendarExpired
                    ? ' · CMRL calendar expired 2021-12-31 (structural only)'
                    : ''}
                  {!pathwayInfo.realtimeAvailable ? ' · No live vehicle feed' : ''}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
