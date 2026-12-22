import React, { useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Compass,
  CornerUpLeft,
  CornerUpRight,
  ExternalLink,
  Flag,
  Loader2,
  MapPin,
  RotateCcw,
  X,
} from 'lucide-react';
import type { CommuterRouteStep } from '../domain/commuterRouting';
import { encodeDigipin } from '../domain/digipin';
import { getManeuverKind } from '../domain/liveWalkGuidance';
import type { LatLng } from '../domain/types';

export interface StreetViewTarget {
  position: LatLng;
  title: string;
  subtitle?: string;
  heading?: number;
  stepIndex?: number;
}

interface StreetViewModalProps {
  open: boolean;
  target: StreetViewTarget | null;
  googleMapsActive: boolean;
  routeSteps?: CommuterRouteStep[];
  onSelectStepIndex?: (index: number) => void;
  onClose: () => void;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('QuotaExceeded') ||
    msg.includes('429')
  );
}

/**
 * Inner panorama host rendered ONLY when inside <APIProvider> (googleMapsActive === true).
 */
const StreetViewPanoramaCanvas: React.FC<{
  position: LatLng;
  heading: number;
  onStatusChange: (status: 'loading' | 'ready' | 'unavailable', description?: string) => void;
}> = ({ position, heading, onStatusChange }) => {
  const streetViewLib = useMapsLibrary('streetView');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panoramaRef = useRef<google.maps.StreetViewPanorama | null>(null);
  const onStatusRef = useRef(onStatusChange);
  onStatusRef.current = onStatusChange;

  const latKey = position.lat.toFixed(6);
  const lngKey = position.lng.toFixed(6);

  useEffect(() => {
    if (!streetViewLib || !containerRef.current) return;

    let cancelled = false;
    onStatusRef.current('loading');

    const service = new streetViewLib.StreetViewService();
    const targetLatLng = { lat: Number(latKey), lng: Number(lngKey) };

    service
      .getPanorama({
        location: targetLatLng,
        radius: 80,
        preference: streetViewLib.StreetViewPreference.NEAREST,
      })
      .then((res) => {
        if (cancelled || !containerRef.current) return;
        const panoId = res.data.location?.pano;
        if (!panoId) {
          onStatusRef.current('unavailable');
          return;
        }

        if (!panoramaRef.current) {
          panoramaRef.current = new streetViewLib.StreetViewPanorama(containerRef.current, {
            pano: panoId,
            pov: { heading, pitch: 2 },
            zoom: 1,
            addressControl: true,
            linksControl: true,
            panControl: true,
            enableCloseButton: false,
            fullscreenControl: false,
            motionTracking: false,
            motionTrackingControl: false,
          });
        } else {
          panoramaRef.current.setPano(panoId);
          panoramaRef.current.setPov({ heading, pitch: 2 });
          panoramaRef.current.setVisible(true);
        }

        const desc = res.data.location?.shortDescription || res.data.location?.description || undefined;
        onStatusRef.current('ready', desc);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (isQuotaError(err) && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onStatusRef.current('unavailable');
      });

    return () => {
      cancelled = true;
    };
  }, [streetViewLib, latKey, lngKey, heading]);

  useEffect(() => {
    return () => {
      if (panoramaRef.current) {
        panoramaRef.current.setVisible(false);
        panoramaRef.current = null;
      }
    };
  }, []);

  return <div ref={containerRef} className="w-full h-full min-h-[360px]" />;
};

export const StreetViewModal: React.FC<StreetViewModalProps> = ({
  open,
  target,
  googleMapsActive,
  routeSteps = [],
  onSelectStepIndex,
  onClose,
}) => {
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [panoDesc, setPanoDesc] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !target) return;
    setStatus(googleMapsActive ? 'loading' : 'unavailable');
    setPanoDesc(undefined);
  }, [open, target?.position.lat, target?.position.lng, googleMapsActive]);

  if (!open || !target) return null;

  const heading = Number.isFinite(target.heading) ? Math.round(target.heading!) : 0;
  const externalStreetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${target.position.lat.toFixed(6)},${target.position.lng.toFixed(6)}&heading=${heading}`;

  const hasStepStepper =
    typeof target.stepIndex === 'number' &&
    routeSteps.length > 1 &&
    typeof onSelectStepIndex === 'function';
  const currentStepIdx = target.stepIndex ?? 0;
  const activeStep = hasStepStepper ? routeSteps[currentStepIdx] : undefined;
  const maneuverKind = getManeuverKind(target.title, activeStep?.maneuver);
  const digipin = encodeDigipin(target.position.lat, target.position.lng);
  const showCompactOfflineSheet = !googleMapsActive || status === 'unavailable';

  const TurnIcon =
    maneuverKind === 'left' || maneuverKind === 'slight-left'
      ? CornerUpLeft
      : maneuverKind === 'right' || maneuverKind === 'slight-right'
        ? CornerUpRight
        : maneuverKind === 'uturn'
          ? RotateCcw
          : maneuverKind === 'arrive'
            ? Flag
            : ArrowUp;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Turn preview for ${target.title}`}
      data-testid="street-view-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[840] bg-black/55 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-6"
    >
      <div
        className={`w-full md:max-w-[780px] ${
          showCompactOfflineSheet ? 'max-h-[85dvh] md:max-w-[460px]' : 'h-[82dvh] md:h-[78vh]'
        } rounded-t-3xl md:rounded-3xl bg-white dark:bg-[#16191D] border border-[#E2E8EC] dark:border-[#2A3036] gmap-shadow-lg flex flex-col overflow-hidden`}
      >
        {/* Clean single-row header — no wrapped ALL-CAPS eyebrows or duplicate Open buttons */}
        <div className="px-4 py-3.5 border-b border-[#E2E8EC] dark:border-[#2A3036] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-[15px] font-bold text-[#1F1F1F] dark:text-[#F1F3F4] leading-snug line-clamp-2">
              {target.title}
            </h2>
            <p className="text-xs text-[#5E6368] dark:text-[#9AA0A6] truncate tabular-nums">
              {panoDesc || target.subtitle || 'Turn location'} · Heading {heading}°
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close turn preview"
            className="w-8 h-8 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#24292F] dark:hover:bg-[#30363D] text-[#1F1F1F] dark:text-[#E8EAED] flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live 360° panorama when active; sleek compact turn card otherwise (no empty void) */}
        {googleMapsActive && status !== 'unavailable' ? (
          <div className="relative flex-1 min-h-[340px] bg-[#16191D]">
            <StreetViewPanoramaCanvas
              position={target.position}
              heading={heading}
              onStatusChange={(nextStatus, desc) => {
                setStatus(nextStatus);
                if (desc) setPanoDesc(desc);
              }}
            />
            {status === 'loading' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#16191D]/85 text-white text-xs">
                <Loader2 className="w-6 h-6 animate-spin text-[#56C8D0]" />
                <span>Loading 360° Street View...</span>
              </div>
            )}
          </div>
        ) : (
          <div className="px-5 py-6 flex flex-col items-center text-center gap-4 bg-[#F7F9FA] dark:bg-[#1B2025]">
            <div className="w-14 h-14 rounded-2xl bg-[#004F54] text-[#8CE0E5] flex items-center justify-center shadow-sm">
              <TurnIcon className="w-7 h-7" aria-hidden="true" />
            </div>
            <div className="space-y-1 max-w-xs">
              <p className="text-sm font-semibold text-[#1F1F1F] dark:text-[#F1F3F4]">
                {!googleMapsActive
                  ? '360° preview opens in Google Maps'
                  : 'No street-level panorama at this spot'}
              </p>
              <p className="text-xs text-[#5E6368] dark:text-[#9AA0A6] leading-relaxed">
                {!googleMapsActive
                  ? 'In-app Street View requires a billing-enabled Maps key. Open this exact heading externally.'
                  : 'Narrow lanes and campus paths may not have Street View imagery yet.'}
              </p>
            </div>
            <div className="w-full rounded-xl bg-white dark:bg-[#16191D] border border-[#E2E8EC] dark:border-[#2A3036] px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs tabular-nums">
              <span className="inline-flex items-center gap-1.5 text-[#5E6368] dark:text-[#9AA0A6]">
                <Compass className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" />
                {target.position.lat.toFixed(5)}, {target.position.lng.toFixed(5)}
              </span>
              {digipin && (
                <span className="font-semibold text-[#004F54] dark:text-[#8CE0E5]">
                  {digipin}
                </span>
              )}
            </div>
            <a
              href={externalStreetViewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full h-11 px-4 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <MapPin className="w-4 h-4" />
              <span>Open in Google Street View</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {/* Optional Turn-by-Turn Stepper */}
        {hasStepStepper && (
          <div className="px-4 py-3 border-t border-[#E2E8EC] dark:border-[#2A3036] bg-white dark:bg-[#16191D] flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              disabled={currentStepIdx <= 0}
              onClick={() => onSelectStepIndex(Math.max(0, currentStepIdx - 1))}
              className="h-9 px-3.5 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#24292F] disabled:opacity-40 text-xs font-semibold text-[#1F1F1F] dark:text-[#E8EAED] inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-4 h-4" />
              Prev
            </button>
            <div className="text-xs text-[#5E6368] dark:text-[#9AA0A6] font-medium tabular-nums">
              {currentStepIdx + 1} / {routeSteps.length}
            </div>
            <button
              type="button"
              disabled={currentStepIdx >= routeSteps.length - 1}
              onClick={() => onSelectStepIndex(Math.min(routeSteps.length - 1, currentStepIdx + 1))}
              className="h-9 px-3.5 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] disabled:opacity-40 text-xs font-semibold text-[#004F54] dark:text-[#8CE0E5] inline-flex items-center gap-1"
            >
              Next
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
