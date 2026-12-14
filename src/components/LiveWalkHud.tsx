import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  Navigation,
  PhoneCall,
  Radio,
  Share2,
  X,
} from 'lucide-react';
import type { CommuterRouteRecommendation } from '../domain/commuterRouting';
import { evaluateLiveWalkGuidance, resolveStepCoordinate } from '../domain/liveWalkGuidance';
import type { LatLng } from '../domain/types';
import type { Lang } from '../i18n/translations';
import { copyTextWithFallback } from '../lib/clipboard';
import type { SelectedLocation } from './LocationSearchBar';
import type { StreetViewTarget } from './StreetViewModal';

interface LiveWalkHudProps {
  lang: Lang;
  origin: SelectedLocation;
  destination: SelectedLocation;
  route: CommuterRouteRecommendation;
  userGps: LatLng | null;
  onUpdateUserGps: (pos: LatLng) => void;
  onOpenStreetView: (target: StreetViewTarget) => void;
  onOpenSos: () => void;
  onArrivedSafe: () => void;
  onStopHud: () => void;
}

function formatDist(metres: string): string {
  const n = Number(metres);
  if (!Number.isFinite(n)) return `${metres} m`;
  return n >= 1000 ? `${(n / 1000).toFixed(2)} km` : `${Math.round(n)} m`;
}

/**
 * Live turn-by-turn walking guidance HUD overlay with real GPS progression,
 * Street View turn look-ahead previews, off-route alerts, and instant SOS access.
 */
export const LiveWalkHud: React.FC<LiveWalkHudProps> = ({
  lang,
  origin,
  destination,
  route,
  userGps,
  onUpdateUserGps,
  onOpenStreetView,
  onOpenSos,
  onArrivedSafe,
  onStopHud,
}) => {
  const [livePos, setLivePos] = useState<LatLng>(userGps ?? origin.position);
  const [manualStepIndex, setManualStepIndex] = useState<number>(0);
  const [stationarySeconds, setStationarySeconds] = useState<number>(0);
  const [gpsStatus, setGpsStatus] = useState<'tracking' | 'fallback'>('tracking');
  const [shareCopied, setShareCopied] = useState(false);

  const lastMovePosRef = useRef<LatLng>(userGps ?? origin.position);
  const lastMoveAtRef = useRef<number>(Date.now());
  const watchIdRef = useRef<number | null>(null);
  const onUpdateUserGpsRef = useRef(onUpdateUserGps);
  onUpdateUserGpsRef.current = onUpdateUserGps;

  useEffect(() => {
    if (userGps) {
      setLivePos(userGps);
    }
  }, [userGps?.lat, userGps?.lng]);

  // Live high-accuracy GPS watcher while HUD is mounted
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('fallback');
      return;
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const next: LatLng = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setLivePos(next);
        setGpsStatus('tracking');
        onUpdateUserGpsRef.current(next);

        const dLat = Math.abs(next.lat - lastMovePosRef.current.lat);
        const dLng = Math.abs(next.lng - lastMovePosRef.current.lng);
        if (dLat > 0.00014 || dLng > 0.00014) {
          lastMovePosRef.current = next;
          lastMoveAtRef.current = Date.now();
          setStationarySeconds(0);
        }
      },
      () => {
        setGpsStatus('fallback');
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 12000 },
    );

    const timer = window.setInterval(() => {
      setStationarySeconds(Math.floor((Date.now() - lastMoveAtRef.current) / 1000));
    }, 5000);

    return () => {
      window.clearInterval(timer);
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  const guidance = evaluateLiveWalkGuidance({
    currentPos: livePos,
    steps: route.steps,
    geometry: route.geometry,
    destinationPos: destination.position,
    currentStepIndex: manualStepIndex,
    stationarySeconds,
  });

  // Sync automatic forward step progression when GPS advances past a turn
  useEffect(() => {
    if (guidance.activeStepIndex > manualStepIndex) {
      setManualStepIndex(guidance.activeStepIndex);
    }
  }, [guidance.activeStepIndex, manualStepIndex]);

  const totalSteps = route.steps.length;
  const activeStep = guidance.activeStep;

  const handlePreviewCurrentTurn = () => {
    const pos =
      guidance.lookAheadLocation ??
      resolveStepCoordinate(route.steps, guidance.activeStepIndex, route.geometry) ??
      destination.position;

    onOpenStreetView({
      position: pos,
      title: activeStep
        ? `Step ${guidance.activeStepIndex + 1}: ${activeStep.instruction}`
        : `Walking toward ${destination.label}`,
      subtitle: activeStep?.roadName || destination.label,
      heading: guidance.lookAheadHeading,
      stepIndex: totalSteps > 0 ? guidance.activeStepIndex : undefined,
    });
  };

  const handleShareLocation = async () => {
    const url = `https://www.google.com/maps/search/?api=1&query=${livePos.lat.toFixed(6)},${livePos.lng.toFixed(6)}`;
    const text = `I'm walking from ${origin.label} to ${destination.label} (~${guidance.remainingMinutes} min remaining) on Nightmaps Chennai. Live pin: ${url}`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: 'Nightmaps Live Walk', text, url });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    const ok = await copyTextWithFallback(text);
    if (ok) {
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2400);
    }
  };

  return (
    <section
      aria-label="Live walking guidance"
      data-testid="live-walk-hud"
      className="absolute top-3 left-3 right-3 md:left-4 md:right-auto md:w-[410px] z-[520] rounded-2xl bg-[#004F54] text-white gmap-shadow-lg border border-white/15 overflow-hidden"
    >
      {/* Top Turn-by-Turn Banner */}
      <div className="px-4 py-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8CE0E5]">
            <Radio className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
            <span>
              {gpsStatus === 'tracking'
                ? lang === 'ta'
                  ? 'நேரடி நடை வழிகாட்டி'
                  : 'Live Walk Guidance'
                : 'Route Preview Mode'}
            </span>
            {totalSteps > 0 && (
              <span className="text-white/75 normal-case tabular-nums">
                · Step {guidance.activeStepIndex + 1}/{totalSteps}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onStopHud}
            aria-label="Exit live walking guidance"
            className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Active Maneuver */}
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#007B83] flex items-center justify-center shrink-0 mt-0.5 shadow-inner">
            <Navigation className="w-5 h-5 text-white" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-bold leading-snug">
              {guidance.hasArrived
                ? `Arrived near ${destination.label}`
                : activeStep?.instruction || `Head toward ${destination.label}`}
            </div>
            <div className="mt-0.5 text-xs text-[#C8ECF0] flex flex-wrap items-center gap-2 tabular-nums">
              <span>{formatDist(guidance.distanceToStepEndMetres)} to turn</span>
              <span>·</span>
              <span>
                {guidance.remainingMinutes} min ({formatDist(guidance.remainingDistanceMetres)}) left
              </span>
            </div>
          </div>
        </div>

        {/* Next Turn Preview + Manual Step Look-Ahead Controls */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/15">
          <div className="min-w-0 text-[11.5px] text-white/80 truncate flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5 text-[#8CE0E5] shrink-0" aria-hidden="true" />
            <span className="truncate">
              {guidance.nextStep
                ? `Then: ${guidance.nextStep.instruction}`
                : `Destination: ${destination.label}`}
            </span>
          </div>

          {totalSteps > 1 && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={guidance.activeStepIndex <= 0}
                onClick={() => setManualStepIndex(Math.max(0, guidance.activeStepIndex - 1))}
                aria-label="Previous walking step"
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-35 flex items-center justify-center"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={guidance.activeStepIndex >= totalSteps - 1}
                onClick={() =>
                  setManualStepIndex(Math.min(totalSteps - 1, guidance.activeStepIndex + 1))
                }
                aria-label="Next walking step"
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-35 flex items-center justify-center"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Off-route / Prolonged Stop Alerts */}
      {(guidance.isOffRoute || guidance.isProlongedStop) && (
        <div className="px-4 py-2 bg-[#FEF7E0] text-[#7A4100] text-xs font-semibold flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {guidance.isOffRoute
              ? `Off route by ${formatDist(guidance.offRouteMetres)} — check Street View or return to main road.`
              : 'Stationary for 4+ minutes — tap SOS if you need assistance.'}
          </span>
        </div>
      )}

      {/* Action Footer: Street View Turn Preview, Share, Arrived Safe, SOS */}
      <div className="px-3 py-2.5 bg-white dark:bg-[#1F2022] text-[#1F1F1F] dark:text-[#E8EAED] flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={handlePreviewCurrentTurn}
          data-testid="hud-streetview-btn"
          className="h-8 px-3 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] text-[#004F54] dark:text-[#8CE0E5] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
        >
          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Street View</span>
        </button>

        <button
          type="button"
          onClick={() => void handleShareLocation()}
          className="h-8 px-3 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#282A2D] text-[#1F1F1F] dark:text-[#E8EAED] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
        >
          <Share2 className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
          <span>{shareCopied ? 'Copied!' : 'Share'}</span>
        </button>

        <button
          type="button"
          onClick={onArrivedSafe}
          className="h-8 px-3 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
        >
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Arrived</span>
        </button>

        <button
          type="button"
          onClick={onOpenSos}
          className="ml-auto h-8 px-3 rounded-full bg-[#D93025] hover:bg-[#B31412] text-white text-xs font-bold inline-flex items-center gap-1 transition-colors"
        >
          <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
          <span>SOS</span>
        </button>
      </div>
    </section>
  );
};
