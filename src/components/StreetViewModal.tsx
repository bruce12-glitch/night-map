import React, { useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  ExternalLink,
  EyeOff,
  Loader2,
  MapPin,
  X,
} from 'lucide-react';
import type { CommuterRouteStep } from '../domain/commuterRouting';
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Street View preview for ${target.title}`}
      data-testid="street-view-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[840] bg-black/65 backdrop-blur-xs flex items-end md:items-center justify-center md:p-6"
    >
      <div className="w-full md:max-w-[820px] h-[82dvh] md:h-[78vh] rounded-t-[26px] md:rounded-3xl bg-white dark:bg-[#1F2022] border border-[#DDE5E8] dark:border-[#3C4043] gmap-shadow-lg flex flex-col overflow-hidden">
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-[#E3E8EC] dark:border-[#3C4043] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#007B83] dark:text-[#56C8D0]">
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              <span>360° Street View Look-Ahead</span>
              <span className="text-[#5E6368] dark:text-[#9AA0A6] font-normal normal-case tabular-nums">
                · {heading}° heading
              </span>
            </div>
            <h2 className="text-[15px] font-bold text-[#1F1F1F] dark:text-[#E8EAED] truncate">
              {target.title}
            </h2>
            {(panoDesc || target.subtitle) && (
              <p className="text-xs text-[#5E6368] dark:text-[#9AA0A6] truncate">
                {panoDesc || target.subtitle}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={externalStreetViewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-8 px-3 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#2D2F31] dark:hover:bg-[#3C4043] text-[11.5px] font-semibold text-[#004F54] dark:text-[#8CE0E5] inline-flex items-center gap-1 transition-colors"
            >
              <span>Open Map</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Street View"
              className="w-8 h-8 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#2D2F31] dark:hover:bg-[#3C4043] text-[#1F1F1F] dark:text-[#E8EAED] flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Interactive Panorama Host */}
        <div className="relative flex-1 min-h-[360px] bg-[#16191D]">
          {googleMapsActive && (
            <StreetViewPanoramaCanvas
              position={target.position}
              heading={heading}
              onStatusChange={(nextStatus, desc) => {
                setStatus(nextStatus);
                if (desc) setPanoDesc(desc);
              }}
            />
          )}

          {status === 'loading' && googleMapsActive && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#16191D]/85 text-white text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-[#56C8D0]" />
              <span>Loading 360° Street View imagery...</span>
            </div>
          )}

          {(status === 'unavailable' || !googleMapsActive) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#F2F5F7] dark:bg-[#1F2022] space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#D3F0F4] dark:bg-[#007B83]/30 text-[#007B83] dark:text-[#8CE0E5] flex items-center justify-center">
                <EyeOff className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="space-y-1 max-w-sm">
                <h3 className="text-sm font-bold text-[#1F1F1F] dark:text-[#E8EAED]">
                  {!googleMapsActive
                    ? 'Street View unavailable in Offline / OSM fallback mode'
                    : 'No 360° Street View imagery at this exact spot'}
                </h3>
                <p className="text-xs text-[#5E6368] dark:text-[#9AA0A6] leading-relaxed">
                  {!googleMapsActive
                    ? 'Switch back to Live Map when quota or connectivity is restored, or open this pin directly in your map app.'
                    : 'Some campus gates and narrow footpaths in Chennai do not have street-level panoramas yet.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <a
                  href={externalStreetViewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-4 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Open in Maps
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Optional Turn-by-Turn Look-Ahead Stepper */}
        {hasStepStepper && (
          <div className="px-4 py-2.5 border-t border-[#E3E8EC] dark:border-[#3C4043] bg-white dark:bg-[#1F2022] flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              disabled={currentStepIdx <= 0}
              onClick={() => onSelectStepIndex(Math.max(0, currentStepIdx - 1))}
              className="h-8 px-3 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#282A2D] disabled:opacity-40 text-xs font-semibold text-[#1F1F1F] dark:text-[#E8EAED] inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev turn
            </button>
            <div className="text-xs text-[#5E6368] dark:text-[#9AA0A6] font-medium tabular-nums truncate">
              Step {currentStepIdx + 1} of {routeSteps.length}
            </div>
            <button
              type="button"
              disabled={currentStepIdx >= routeSteps.length - 1}
              onClick={() => onSelectStepIndex(Math.min(routeSteps.length - 1, currentStepIdx + 1))}
              className="h-8 px-3 rounded-full bg-[#D3F0F4] hover:bg-[#C2E8EE] dark:bg-[#1E3B3F] disabled:opacity-40 text-xs font-semibold text-[#004F54] dark:text-[#8CE0E5] inline-flex items-center gap-1"
            >
              Next turn
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
