import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  MapPin,
  Navigation,
  Radio,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import {
  evaluateLiveGpsProgress,
  type CommuterRouteRecommendation,
  type PickupValidationResult,
  type ValidatedPickupCandidate,
} from '../domain/commuterRouting';
import { computeBearingDegrees, resolveStepCoordinate } from '../domain/liveWalkGuidance';
import { buildProviderHandoff } from '../domain/providers';
import type { LatLng } from '../domain/types';
import { copyTextWithFallback } from '../lib/clipboard';
import { commuterApi } from '../lib/commuterApi';
import { formatUserFacingError } from '../lib/firebase';
import {
  startCloudJourney,
  submitAreaRating,
  subscribeMyJourneys,
  updateCloudJourneyPosition,
  type LiveJourneyDoc,
} from '../lib/firestoreService';
import { t, type Lang } from '../i18n/translations';
import type { SelectedLocation } from './LocationSearchBar';
import type { StreetViewTarget } from './StreetViewModal';

interface JourneysViewProps {
  lang: Lang;
  user: User | null;
  initialSubTab?: 'live' | 'ride';
  origin: SelectedLocation;
  destination: SelectedLocation;
  activeRoute: CommuterRouteRecommendation | null;
  userGps: LatLng | null;
  onUpdateUserGps: (pos: LatLng) => void;
  onOpenEmergency: () => void;
  onLaunchLiveWalkHud?: () => void;
  onOpenStreetView?: (target: StreetViewTarget) => void;
}

const UBER_CLIENT_ID = (import.meta.env.VITE_UBER_CLIENT_ID as string | undefined)?.trim();
const OLA_UTM_SOURCE = (import.meta.env.VITE_OLA_UTM_SOURCE as string | undefined)?.trim();

const INPUT_CLASS =
  'w-full h-10 rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] px-3 text-[13px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0]';

function formatDist(metres: string): string {
  const n = Number(metres);
  return n >= 1000 ? `${(n / 1000).toFixed(2)} km` : `${Math.round(n)} m`;
}

export const JourneysView: React.FC<JourneysViewProps> = ({
  lang,
  user,
  initialSubTab = 'live',
  origin,
  destination,
  activeRoute,
  userGps,
  onUpdateUserGps,
  onOpenEmergency,
  onLaunchLiveWalkHud,
  onOpenStreetView,
}) => {
  const [subTab, setSubTab] = useState<'live' | 'ride'>(initialSubTab);

  // Real GPS Journey Monitoring State (ZERO synthetic simulation controls)
  const [isTracking, setIsTracking] = useState(false);
  const [activeJourneyId, setActiveJourneyId] = useState<string | null>(null);
  const [shareCode, setShareCode] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [livePos, setLivePos] = useState<LatLng | null>(userGps);
  const [stationarySeconds, setStationarySeconds] = useState(0);
  const [journeyHistory, setJourneyHistory] = useState<LiveJourneyDoc[]>([]);
  const [shareCopied, setShareCopied] = useState(false);
  const [showPostTripRating, setShowPostTripRating] = useState(false);
  const [ratingLighting, setRatingLighting] = useState<'well_lit' | 'partial' | 'dark'>('well_lit');
  const [ratingFootpath, setRatingFootpath] = useState<'good' | 'uneven' | 'blocked'>('good');
  const [ratingCrowd, setRatingCrowd] = useState<'active' | 'moderate' | 'quiet'>('moderate');
  const [ratingNote, setRatingNote] = useState('');
  const [ratingSaved, setRatingSaved] = useState(false);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [ratingError, setRatingError] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const lastMovePosRef = useRef<LatLng | null>(null);
  const lastMoveAtRef = useRef<number>(Date.now());
  const lastCloudSyncRef = useRef<number>(0);
  const trackingSessionRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      trackingSessionRef.current += 1;
    };
  }, []);

  // Validated Ride Pickup State
  const [pickupCheck, setPickupCheck] = useState<PickupValidationResult | null>(null);
  const [selectedPickup, setSelectedPickup] = useState<ValidatedPickupCandidate | null>(null);
  const [confirmedDistant, setConfirmedDistant] = useState(false);
  const [pickupLoading, setPickupLoading] = useState(false);
  const [pickupError, setPickupError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  // Subscribe to cloud journeys when authenticated
  useEffect(() => {
    if (!user?.uid) {
      setJourneyHistory([]);
      return;
    }
    return subscribeMyJourneys(user.uid, setJourneyHistory, () => {
      // Errors on live feed listener do not break local tracking
    });
  }, [user?.uid]);

  // Validate pickup bay nearest to actual start/GPS coordinate whenever origin changes
  useEffect(() => {
    let cancelled = false;
    const refOrigin = userGps ?? origin.position;
    const refLabel = userGps ? 'Your current GPS location' : origin.label;
    setPickupLoading(true);
    setPickupError(null);
    setConfirmedDistant(false);
    commuterApi
      .validateRidePickup(refOrigin, refLabel)
      .then((res) => {
        if (!cancelled) {
          setPickupCheck(res);
          setSelectedPickup(res.recommendedPickup);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPickupError(formatUserFacingError(err, 'Unable to validate nearby ride pickups right now.'));
        }
      })
      .finally(() => {
        if (!cancelled) setPickupLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [origin.position.lat, origin.position.lng, origin.label, userGps?.lat, userGps?.lng]);

  // Stationary timer while live GPS tracking is active
  useEffect(() => {
    if (!isTracking) return;
    const interval = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - lastMoveAtRef.current) / 1000);
      setStationarySeconds(elapsed);
    }, 5000);
    return () => window.clearInterval(interval);
  }, [isTracking]);

  // Clean up geolocation watch on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const clearActiveWatch = () => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  };

  const startLiveTracking = async () => {
    setGpsError(null);
    setShowPostTripRating(false);
    setRatingSaved(false);
    setRatingError(null);

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Your browser does not support GPS geolocation.');
      return;
    }

    clearActiveWatch();
    const sessionToken = ++trackingSessionRef.current;

    const startCoord = userGps ?? origin.position;
    setLivePos(startCoord);
    lastMovePosRef.current = startCoord;
    lastMoveAtRef.current = Date.now();
    setStationarySeconds(0);
    setIsTracking(true);

    let cloudId: string | null = null;
    if (user?.emailVerified) {
      try {
        const created = await startCloudJourney({
          originLabel: origin.label,
          destinationLabel: destination.label,
          routeChoice: activeRoute?.choiceKey ?? 'balanced',
          currentLat: startCoord.lat,
          currentLng: startCoord.lng,
          destinationLat: destination.position.lat,
          destinationLng: destination.position.lng,
        });
        if (!isMountedRef.current || trackingSessionRef.current !== sessionToken) {
          void updateCloudJourneyPosition(created.id, startCoord.lat, startCoord.lng, 'completed').catch(() => {});
          return;
        }
        cloudId = created.id;
        setActiveJourneyId(created.id);
        setShareCode(created.shareCode);
      } catch {
        // Continue local real GPS tracking even if cloud sync fails
      }
    } else {
      setShareCode(`NW-${Date.now().toString(36).toUpperCase().slice(-6)}`);
    }

    if (!isMountedRef.current || trackingSessionRef.current !== sessionToken) {
      return;
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        if (!isMountedRef.current || trackingSessionRef.current !== sessionToken) return;
        const next: LatLng = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setLivePos(next);
        onUpdateUserGps(next);
        setGpsError(null);

        if (lastMovePosRef.current) {
          const dLat = Math.abs(next.lat - lastMovePosRef.current.lat);
          const dLng = Math.abs(next.lng - lastMovePosRef.current.lng);
          if (dLat > 0.00014 || dLng > 0.00014) {
            lastMovePosRef.current = next;
            lastMoveAtRef.current = Date.now();
            setStationarySeconds(0);
          }
        }

        const now = Date.now();
        if (cloudId && now - lastCloudSyncRef.current >= 15000) {
          lastCloudSyncRef.current = now;
          void updateCloudJourneyPosition(cloudId, next.lat, next.lng);
        }
      },
      (err) => {
        if (!isMountedRef.current || trackingSessionRef.current !== sessionToken) return;
        setGpsError(
          err.code === 1
            ? 'Location permission denied. Enable browser location access to track your walk.'
            : 'Waiting for a clear GPS signal...',
        );
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
  };

  const stopArrivedSafe = async () => {
    trackingSessionRef.current += 1;
    clearActiveWatch();
    setIsTracking(false);
    const finalPos = livePos ?? destination.position;
    if (activeJourneyId && user?.emailVerified) {
      try {
        await updateCloudJourneyPosition(activeJourneyId, finalPos.lat, finalPos.lng, 'completed');
      } catch {
        // Non-blocking
      }
    }
    setActiveJourneyId(null);
    setShowPostTripRating(true);
  };

  const handleShareLiveStatus = async () => {
    const pos = livePos ?? origin.position;
    const mapUrl = `https://www.openstreetmap.org/?mlat=${pos.lat.toFixed(6)}&mlon=${pos.lng.toFixed(6)}#map=17/${pos.lat.toFixed(6)}/${pos.lng.toFixed(6)}`;
    const text = `I'm walking from ${origin.label} to ${destination.label} via Nightmaps Chennai.${shareCode ? ` Tracking ref: ${shareCode}.` : ''} Live position: ${mapUrl}`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: 'Nightmaps Live Walk', text, url: mapUrl });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    const ok = await copyTextWithFallback(text);
    if (ok) {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    }
  };

  const handleSubmitAreaRating = async (e: React.FormEvent) => {
    e.preventDefault();
    setRatingError(null);
    if (!user?.emailVerified) {
      setRatingError('Sign in with a verified account to submit a street rating.');
      return;
    }
    setRatingBusy(true);
    try {
      await submitAreaRating({
        areaName: destination.label,
        lightingQuality: ratingLighting,
        footpathQuality: ratingFootpath,
        crowdPresence: ratingCrowd,
        note: ratingNote,
        lat: destination.position.lat,
        lng: destination.position.lng,
      });
      setRatingSaved(true);
      setRatingNote('');
    } catch (err) {
      setRatingError(formatUserFacingError(err, 'Unable to submit area rating right now.'));
    } finally {
      setRatingBusy(false);
    }
  };

  const progress =
    isTracking && livePos
      ? evaluateLiveGpsProgress(
          livePos,
          activeRoute?.geometry ?? [origin.position, destination.position],
          destination.position,
          stationarySeconds,
        )
      : null;

  const rideEndpointPickup = selectedPickup
    ? {
        label: selectedPickup.label,
        addressLine1: selectedPickup.address,
        position: selectedPickup.position,
      }
    : null;

  const rideEndpointDropoff = {
    label: destination.label,
    addressLine1: destination.subtitle ? `${destination.label}, ${destination.subtitle}` : destination.label,
    position: destination.position,
  };

  let uberPreview = null;
  let olaPreview = null;
  let rapidoPreview = null;
  let handoffError: string | null = null;
  if (rideEndpointPickup) {
    try {
      uberPreview = buildProviderHandoff('uber', rideEndpointPickup, rideEndpointDropoff, {
        uberClientId: UBER_CLIENT_ID,
      });
      olaPreview = buildProviderHandoff('ola', rideEndpointPickup, rideEndpointDropoff, {
        olaUtmSource: OLA_UTM_SOURCE,
      });
      rapidoPreview = buildProviderHandoff('rapido', rideEndpointPickup, rideEndpointDropoff);
    } catch (err) {
      handoffError = err instanceof Error ? err.message : 'Choose a distinct destination for ride handoff.';
    }
  }

  const requiresGate = Boolean(
    pickupCheck?.requiresConfirmation &&
      selectedPickup?.id !== 'direct-origin-pin' &&
      !confirmedDistant,
  );

  const copyText = async (label: string, text: string) => {
    const ok = await copyTextWithFallback(text);
    if (ok) {
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 2000);
    }
  };

  return (
    <div className="bg-white dark:bg-[#1F2022] text-[#1F1F1F] dark:text-[#E8EAED] divide-y divide-[#E3E8EC] dark:divide-[#3C4043] pb-24 md:pb-6">
      {/* Header */}
      <header className="px-4 pt-4 pb-3 space-y-1">
        <h1 className="text-[19px] font-semibold tracking-[-0.01em] text-[#1F1F1F] dark:text-[#E8EAED]">
          {t(lang, 'journeysTitle')}
        </h1>
        <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] truncate">
          {origin.label} → {destination.label}
        </p>
      </header>

      {/* Google Maps Underlined Sub-Tabs */}
      <div
        role="tablist"
        aria-label="Journey mode"
        className="grid grid-cols-2 px-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'live'}
          onClick={() => setSubTab('live')}
          className={`h-11 px-3 text-[13px] font-medium flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
            subTab === 'live'
              ? 'border-[#007B83] dark:border-[#56C8D0] text-[#007B83] dark:text-[#56C8D0]'
              : 'border-transparent text-[#5E6368] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-[#E8EAED]'
          }`}
        >
          <Radio className="w-4 h-4" />
          {t(lang, 'subTabLiveWalk')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'ride'}
          onClick={() => setSubTab('ride')}
          className={`h-11 px-3 text-[13px] font-medium flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
            subTab === 'ride'
              ? 'border-[#007B83] dark:border-[#56C8D0] text-[#007B83] dark:text-[#56C8D0]'
              : 'border-transparent text-[#5E6368] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-[#E8EAED]'
          }`}
        >
          <Car className="w-4 h-4" />
          {t(lang, 'subTabRide')}
        </button>
      </div>

      {/* LIVE WALK MONITORING */}
      {subTab === 'live' && (
        <div className="divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
          <section className="px-4 py-4 space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <h2 className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] flex items-center gap-1.5">
                  <Navigation className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0]" />
                  {t(lang, 'subTabLiveWalk')}
                </h2>
                <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6] leading-relaxed">
                  {t(lang, 'liveWalkDesc')}
                </p>
              </div>
              {isTracking && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5] text-[11px] font-medium shrink-0">
                  <Radio className="w-3 h-3" />
                  {t(lang, 'gpsActive')}
                </span>
              )}
            </div>

            {gpsError && (
              <div className="rounded-lg bg-[#FEF7E0] dark:bg-[#F9AB00]/15 border border-[#FDD663] dark:border-[#F9AB00]/30 p-3 text-[12px] text-[#B06000] dark:text-[#FDD663]">
                {gpsError}
              </div>
            )}

            {progress && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] p-2.5">
                    <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">Remaining</div>
                    <div className="text-[15px] font-semibold tabular-nums text-[#1F1F1F] dark:text-[#E8EAED]">
                      {formatDist(progress.distanceToDestinationMetres)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] p-2.5">
                    <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">Offset</div>
                    <div className="text-[15px] font-semibold tabular-nums text-[#1F1F1F] dark:text-[#E8EAED]">
                      {formatDist(progress.offRouteMetres)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] p-2.5">
                    <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">Stopped</div>
                    <div className="text-[15px] font-semibold tabular-nums text-[#1F1F1F] dark:text-[#E8EAED]">
                      {Math.floor(stationarySeconds / 60)}m {stationarySeconds % 60}s
                    </div>
                  </div>
                </div>

                {progress.isOffRoute && (
                  <div className="rounded-lg bg-[#FEF7E0] dark:bg-[#F9AB00]/15 border border-[#FDD663] dark:border-[#F9AB00]/30 p-3 flex items-center justify-between gap-2 text-[12px] text-[#B06000] dark:text-[#FDD663]">
                    <span className="font-medium">{t(lang, 'offRouteWarning')}</span>
                    <button
                      type="button"
                      onClick={onOpenEmergency}
                      className="px-3 py-1 rounded-full bg-[#D93025] text-white font-medium text-[12px] shrink-0"
                    >
                      {t(lang, 'sosButton')}
                    </button>
                  </div>
                )}

                {progress.isProlongedStop && (
                  <div className="rounded-lg bg-[#FCE8E6] dark:bg-[#D93025]/20 border border-[#F28B82] dark:border-[#D93025]/40 p-3 flex items-center justify-between gap-2 text-[12px] text-[#C5221F] dark:text-[#F28B82]">
                    <span className="font-medium">{t(lang, 'stationaryWarning')}</span>
                    <button
                      type="button"
                      onClick={onOpenEmergency}
                      className="px-3 py-1 rounded-full bg-[#D93025] text-white font-medium text-[12px] shrink-0"
                    >
                      {t(lang, 'sosButton')}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {!isTracking ? (
                <button
                  type="button"
                  onClick={() => void startLiveTracking()}
                  className="h-10 px-5 rounded-full bg-[#007B83] hover:bg-[#00636A] dark:bg-[#56C8D0] dark:hover:bg-[#3BB5BE] text-white dark:text-[#0A2225] font-medium text-[13px] flex items-center gap-2 transition-colors"
                >
                  <Navigation className="w-4 h-4" />
                  {t(lang, 'startTracking')}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void stopArrivedSafe()}
                    className="h-10 px-5 rounded-full bg-[#007B83] hover:bg-[#00636A] dark:bg-[#56C8D0] dark:hover:bg-[#3BB5BE] text-white dark:text-[#0A2225] font-medium text-[13px] flex items-center gap-2 transition-colors"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {t(lang, 'stopArrivedSafe')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShareLiveStatus()}
                    className="h-10 px-4 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#264C51] text-[#004F54] dark:text-[#8CE0E5] font-medium text-[12px] flex items-center gap-1.5 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    {shareCopied ? t(lang, 'shareGpsCopied') : t(lang, 'shareLiveLink')}
                  </button>
                </>
              )}

              {onLaunchLiveWalkHud && activeRoute && (
                <button
                  type="button"
                  onClick={onLaunchLiveWalkHud}
                  className="h-10 px-4 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#264C51] text-[#004F54] dark:text-[#8CE0E5] font-medium text-[12px] flex items-center gap-1.5 transition-colors"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  <span>Open Map HUD</span>
                </button>
              )}

              {onOpenStreetView && activeRoute && (
                <button
                  type="button"
                  onClick={() => {
                    const firstPos =
                      resolveStepCoordinate(activeRoute.steps, 0, activeRoute.geometry) ??
                      destination.position;
                    const heading = computeBearingDegrees(origin.position, firstPos);
                    onOpenStreetView({
                      position: firstPos,
                      title: activeRoute.steps[0]
                        ? `Step 1: ${activeRoute.steps[0].instruction}`
                        : `Preview toward ${destination.label}`,
                      subtitle: activeRoute.steps[0]?.roadName ?? destination.label,
                      heading,
                      stepIndex: activeRoute.steps.length > 0 ? 0 : undefined,
                    });
                  }}
                  className="h-10 px-4 rounded-full border border-[#DDE5E8] dark:border-[#5F6368] hover:bg-[#F2F5F7] dark:hover:bg-[#282A2D] text-[#1F1F1F] dark:text-[#E8EAED] font-medium text-[12px] flex items-center gap-1.5 transition-colors"
                >
                  <Eye className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" />
                  <span>Street View Turns</span>
                </button>
              )}
            </div>
          </section>

          {/* Post-Journey Street Condition Rating */}
          {showPostTripRating && (
            <form onSubmit={(e) => void handleSubmitAreaRating(e)} className="px-4 py-4 space-y-3">
              <div className="flex items-center gap-1.5 text-[#007B83] dark:text-[#56C8D0] font-semibold text-[13px]">
                <CheckCircle2 className="w-4 h-4" />
                {t(lang, 'rateAreaTitle')}
              </div>
              {ratingSaved ? (
                <p className="text-[12px] text-[#007B83] dark:text-[#56C8D0]">
                  Thank you — your street condition note has been saved to help Chennai commuters.
                </p>
              ) : !user?.emailVerified ? (
                <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
                  Sign in with a verified account on the Profile tab to submit post-walk street condition notes.
                </p>
              ) : (
                <>
                  <div className="space-y-2.5 text-[12px]">
                    <label className="block space-y-1">
                      <span className="font-medium text-[#5E6368] dark:text-[#9AA0A6]">Lighting</span>
                      <select
                        value={ratingLighting}
                        onChange={(e) => setRatingLighting(e.target.value as 'well_lit' | 'partial' | 'dark')}
                        className={INPUT_CLASS}
                      >
                        <option value="well_lit">Well lit</option>
                        <option value="partial">Partially lit</option>
                        <option value="dark">Dark / outages</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="font-medium text-[#5E6368] dark:text-[#9AA0A6]">Footpath</span>
                      <select
                        value={ratingFootpath}
                        onChange={(e) => setRatingFootpath(e.target.value as 'good' | 'uneven' | 'blocked')}
                        className={INPUT_CLASS}
                      >
                        <option value="good">Clear &amp; walkable</option>
                        <option value="uneven">Uneven / wet</option>
                        <option value="blocked">Blocked / encroached</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="font-medium text-[#5E6368] dark:text-[#9AA0A6]">Activity</span>
                      <select
                        value={ratingCrowd}
                        onChange={(e) => setRatingCrowd(e.target.value as 'active' | 'moderate' | 'quiet')}
                        className={INPUT_CLASS}
                      >
                        <option value="active">Active shops / commuters</option>
                        <option value="moderate">Moderate presence</option>
                        <option value="quiet">Quiet stretch</option>
                      </select>
                    </label>
                  </div>
                  <textarea
                    rows={2}
                    maxLength={240}
                    value={ratingNote}
                    onChange={(e) => setRatingNote(e.target.value)}
                    placeholder="Optional note about streetlighting, open shops, or footpath status..."
                    className="w-full rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] p-2.5 text-[12px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#5E6368] focus:outline-none focus:border-[#007B83] dark:focus:border-[#56C8D0]"
                  />
                  {ratingError && (
                    <p className="text-[12px] text-[#D93025] dark:text-[#F28B82]">{ratingError}</p>
                  )}
                  <button
                    type="submit"
                    disabled={ratingBusy}
                    className="h-9 px-4 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white font-medium text-[12px] disabled:opacity-50"
                  >
                    {ratingBusy ? 'Saving...' : t(lang, 'rateAreaSubmit')}
                  </button>
                </>
              )}
            </form>
          )}

          {/* Cloud-Synced Recent Journeys */}
          {journeyHistory.length > 0 && (
            <section className="px-4 py-4 space-y-2.5">
              <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#5E6368] dark:text-[#9AA0A6]">
                Recent Tracked Journeys
              </h3>
              <div className="divide-y divide-[#E3E8EC] dark:divide-[#3C4043]">
                {journeyHistory.slice(0, 5).map((j) => (
                  <div key={j.id} className="py-2.5 flex items-center justify-between gap-2 text-[12px]">
                    <div className="min-w-0">
                      <div className="font-medium text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                        {j.originLabel} → {j.destinationLabel}
                      </div>
                      <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">
                        Ref: {j.shareCode} · {j.routeChoice.replace('_', ' ')}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full font-medium text-[11px] capitalize shrink-0 ${
                        j.status === 'completed'
                          ? 'bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                          : j.status === 'sos_alert'
                            ? 'bg-[#FCE8E6] dark:bg-[#D93025]/20 text-[#C5221F] dark:text-[#F28B82]'
                            : 'bg-[#FEF7E0] dark:bg-[#F9AB00]/15 text-[#B06000] dark:text-[#FDD663]'
                      }`}
                    >
                      {j.status.replace('_', ' ')}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* VALIDATED RIDE PICKUP HANDOFF */}
      {subTab === 'ride' && (
        <section className="px-4 py-4 space-y-4">
          <div className="space-y-1">
            <h2 className="text-[14px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0]" />
              {t(lang, 'ridePickupTitle')}
            </h2>
            <p className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
              {t(lang, 'ridePickupDesc')}
            </p>
          </div>

          {pickupLoading && (
            <div className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">
              Checking nearest verified Chennai pickup bays...
            </div>
          )}

          {pickupCheck && selectedPickup && (
            <>
              {pickupCheck.warningMessage && (
                <div className="rounded-lg bg-[#FEF7E0] dark:bg-[#F9AB00]/15 border border-[#FDD663] dark:border-[#F9AB00]/30 p-3 text-[12px] text-[#B06000] dark:text-[#FDD663] space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{pickupCheck.warningMessage}</span>
                  </div>
                  {selectedPickup.id !== 'direct-origin-pin' && (
                    <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                      <label className="inline-flex items-center gap-2 font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={confirmedDistant}
                          onChange={(e) => setConfirmedDistant(e.target.checked)}
                          className="accent-[#007B83] w-4 h-4"
                        />
                        {t(lang, 'confirmDistantPickup')}
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPickup({
                            id: 'direct-origin-pin',
                            label: userGps ? 'Your current GPS location' : origin.label,
                            address: origin.label,
                            position: userGps ?? origin.position,
                            modes: ['auto', 'cab', 'bike'],
                            openHours: '24/7 street curb pickup',
                            provenance: {
                              source: 'Selected origin / device GPS',
                              lastVerifiedUtc: new Date().toISOString(),
                              reliability: 'live_sensor',
                            },
                          });
                        }}
                        className="underline font-semibold"
                      >
                        {t(lang, 'useExactPin')}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Active Validated Pickup Summary */}
              {(() => {
                const selectedAlt = pickupCheck.alternatives.find(
                  (a) => a.pickup.id === selectedPickup.id,
                );
                const activeDistanceMetres = selectedAlt?.distanceMetres ?? pickupCheck.distanceMetres;
                const activeWalkMinutes = selectedAlt?.walkMinutes ?? pickupCheck.walkMinutes;
                return (
                  <div className="rounded-xl bg-[#EEF4FA] dark:bg-[#24323F] p-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[#007B83] dark:text-[#56C8D0]">
                        Selected Pickup
                      </span>
                      <span className="text-[11px] font-medium tabular-nums text-[#5E6368] dark:text-[#9AA0A6]">
                        {selectedPickup.id === 'direct-origin-pin'
                          ? '0 m (At your location)'
                          : `${formatDist(activeDistanceMetres)} · ${activeWalkMinutes} min walk`}
                      </span>
                    </div>
                    <div className="text-[14px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0" />
                      {selectedPickup.label}
                    </div>
                    <div className="text-[12px] text-[#5E6368] dark:text-[#9AA0A6]">{selectedPickup.address}</div>
                    <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">
                      Source: {selectedPickup.provenance.source} ({selectedPickup.provenance.reliability.replace('_', ' ')})
                    </div>
                  </div>
                );
              })()}

              {/* Nearby Verified Bay Alternatives */}
              {pickupCheck.alternatives.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#5E6368] dark:text-[#9AA0A6]">
                    Nearest verified Chennai pickup bays
                  </div>
                  <div className="divide-y divide-[#E3E8EC] dark:divide-[#3C4043] border-y border-[#E3E8EC] dark:border-[#3C4043]">
                    {pickupCheck.alternatives.slice(0, 4).map((alt) => {
                      const active = selectedPickup.id === alt.pickup.id;
                      return (
                        <button
                          key={alt.pickup.id}
                          type="button"
                          onClick={() => {
                            setSelectedPickup(alt.pickup);
                            setConfirmedDistant(Number(alt.distanceMetres) <= 500);
                          }}
                          className={`w-full py-2.5 px-2 text-left text-[12px] flex items-center justify-between gap-2 transition-colors ${
                            active
                              ? 'bg-[#D3F0F4]/60 dark:bg-[#007B83]/25'
                              : 'hover:bg-[#F2F5F7] dark:hover:bg-[#282A2D]'
                          }`}
                        >
                          <span className="font-medium text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                            {alt.pickup.label}
                          </span>
                          <span className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] tabular-nums shrink-0">
                            {formatDist(alt.distanceMetres)} · {alt.walkMinutes} min
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {(handoffError || pickupError) && (
                <div className="rounded-lg bg-[#FCE8E6] dark:bg-[#D93025]/20 p-3 text-[12px] text-[#C5221F] dark:text-[#F28B82]">
                  {handoffError || pickupError}
                </div>
              )}

              {/* Provider Handoff Actions */}
              {uberPreview && olaPreview && rapidoPreview && (
                <div className="space-y-2 pt-1">
                  <a
                    href={requiresGate ? undefined : uberPreview.handoffUrl ?? undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-disabled={requiresGate}
                    onClick={(e) => {
                      if (requiresGate) e.preventDefault();
                    }}
                    className={`w-full h-10 rounded-full font-medium text-[13px] px-4 flex items-center justify-center gap-2 transition-colors ${
                      requiresGate
                        ? 'bg-[#F2F5F7] dark:bg-[#282A2D] text-[#5E6368] cursor-not-allowed'
                        : 'bg-[#1F1F1F] dark:bg-[#E8EAED] text-white dark:text-[#1F1F1F] hover:opacity-90'
                    }`}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {t(lang, 'openUber')}
                  </a>

                  <div className="grid grid-cols-2 gap-2">
                    {olaPreview.available && olaPreview.handoffUrl ? (
                      <a
                        href={requiresGate ? undefined : olaPreview.handoffUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-disabled={requiresGate}
                        onClick={(e) => {
                          if (requiresGate) e.preventDefault();
                        }}
                        className={`h-9 rounded-full font-medium text-[12px] px-3 flex items-center justify-center gap-1.5 transition-colors ${
                          requiresGate
                            ? 'bg-[#F2F5F7] dark:bg-[#282A2D] text-[#5E6368] cursor-not-allowed'
                            : 'bg-[#007B83] hover:bg-[#00636A] text-white'
                        }`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        {t(lang, 'openOla')}
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void copyText('pickup', rapidoPreview.pickupCopyText)}
                        className="h-9 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] dark:hover:bg-[#264C51] text-[#004F54] dark:text-[#8CE0E5] font-medium text-[12px] px-3 flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        {copiedField === 'pickup' ? 'Copied pickup!' : t(lang, 'copyPickup')}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void copyText('dropoff', rapidoPreview.dropoffCopyText)}
                      className="h-9 rounded-full border border-[#DDE5E8] dark:border-[#3C4043] hover:bg-[#F2F5F7] dark:hover:bg-[#303134] text-[#1F1F1F] dark:text-[#E8EAED] font-medium text-[12px] px-3 flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedField === 'dropoff' ? 'Copied!' : t(lang, 'copyDropoff')}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
};
