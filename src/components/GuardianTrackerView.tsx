import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Compass,
  Navigation,
  PhoneCall,
  Radio,
  ShieldAlert,
} from 'lucide-react';
import {
  subscribeGuardianSession,
  type GuardianSessionDoc,
} from '../lib/firestoreService';

interface GuardianTrackerViewProps {
  token: string;
  onExitToApp: () => void;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDist(metres: number): string {
  if (!Number.isFinite(metres)) return '0 m';
  return metres >= 1000 ? `${(metres / 1000).toFixed(2)} km` : `${Math.round(metres)} m`;
}

function formatRelativeAgo(tsMillis: number | null, nowMs: number): string {
  if (!tsMillis) return 'Just now';
  const diffSec = Math.max(0, Math.floor((nowMs - tsMillis) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

/**
 * Standalone real-time Guardian Tracking View mounted when opening `/?track=<token>`.
 * Uses Firestore onSnapshot on the single unguessable token doc + Leaflet OSM tiles
 * so parents/friends can track the walk live on any phone without signing in or needing Maps API keys.
 */
export const GuardianTrackerView: React.FC<GuardianTrackerViewProps> = ({
  token,
  onExitToApp,
}) => {
  const [session, setSession] = useState<GuardianSessionDoc | null>(null);
  const [statusState, setStatusState] = useState<'loading' | 'live' | 'expired'>('loading');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const polylineRef = useRef<L.Polyline | null>(null);
  const walkerMarkerRef = useRef<L.CircleMarker | null>(null);
  const walkerPulseRef = useRef<L.CircleMarker | null>(null);
  const destMarkerRef = useRef<L.CircleMarker | null>(null);
  const hasFittedBoundsRef = useRef(false);

  // Relative timestamp ticker
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, []);

  // Subscribe to real-time Firestore guardian session
  useEffect(() => {
    setStatusState('loading');
    const unsub = subscribeGuardianSession(
      token,
      (docData) => {
        if (!docData) {
          setSession(null);
          setStatusState('expired');
          return;
        }
        const expMs = docData.expiresAt?.toMillis?.() ?? null;
        if (expMs !== null && expMs <= Date.now()) {
          setSession(null);
          setStatusState('expired');
          return;
        }
        setSession(docData);
        setStatusState('live');
      },
      () => {
        setSession(null);
        setStatusState('expired');
      },
    );
    return () => unsub();
  }, [token]);

  // Initialize Leaflet OSM map once session is live
  useEffect(() => {
    if (statusState !== 'live' || !session || !mapContainerRef.current) return;

    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current, {
        center: [session.currentLat, session.currentLng],
        zoom: 16,
        zoomControl: true,
        attributionControl: true,
      });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);
      mapRef.current = map;
      hasFittedBoundsRef.current = false;
    }

    const map = mapRef.current;
    const pathCoords: [number, number][] = (session.routePath ?? [])
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .map((p) => [p.lat, p.lng]);

    if (polylineRef.current) {
      polylineRef.current.setLatLngs(pathCoords);
    } else if (pathCoords.length >= 2) {
      polylineRef.current = L.polyline(pathCoords, {
        color: session.status === 'sos_alert' ? '#D93025' : '#007B83',
        weight: 5,
        opacity: 0.88,
      }).addTo(map);
    }

    const walkerLatLng: [number, number] = [session.currentLat, session.currentLng];
    const destLatLng: [number, number] = [session.destinationLat, session.destinationLng];
    const markerColor =
      session.status === 'sos_alert'
        ? '#D93025'
        : session.status === 'arrived_safe'
          ? '#146C2E'
          : '#007B83';

    if (walkerPulseRef.current) {
      walkerPulseRef.current.setLatLng(walkerLatLng);
      walkerPulseRef.current.setStyle({ color: markerColor, fillColor: markerColor });
    } else {
      walkerPulseRef.current = L.circleMarker(walkerLatLng, {
        radius: 16,
        color: markerColor,
        weight: 1.5,
        fillColor: markerColor,
        fillOpacity: 0.2,
      }).addTo(map);
    }

    if (walkerMarkerRef.current) {
      walkerMarkerRef.current.setLatLng(walkerLatLng);
      walkerMarkerRef.current.setStyle({ fillColor: markerColor });
    } else {
      walkerMarkerRef.current = L.circleMarker(walkerLatLng, {
        radius: 8,
        color: '#FFFFFF',
        weight: 3,
        fillColor: markerColor,
        fillOpacity: 1,
      })
        .bindTooltip(`${escapeHtml(session.walkerLabel)} (Live)`, { permanent: false })
        .addTo(map);
    }

    if (destMarkerRef.current) {
      destMarkerRef.current.setLatLng(destLatLng);
    } else {
      destMarkerRef.current = L.circleMarker(destLatLng, {
        radius: 7,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: '#1F1F1F',
        fillOpacity: 0.95,
      })
        .bindTooltip(`Destination: ${escapeHtml(session.destinationLabel)}`)
        .addTo(map);
    }

    if (!hasFittedBoundsRef.current) {
      const boundsPts = pathCoords.length >= 2 ? pathCoords : [walkerLatLng, destLatLng];
      map.fitBounds(L.latLngBounds(boundsPts), { padding: [48, 48], maxZoom: 16 });
      hasFittedBoundsRef.current = true;
    } else {
      map.panTo(walkerLatLng, { animate: true, duration: 0.6 });
    }
  }, [
    statusState,
    session?.currentLat,
    session?.currentLng,
    session?.destinationLat,
    session?.destinationLng,
    session?.status,
    session?.routePath?.length,
  ]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        polylineRef.current = null;
        walkerMarkerRef.current = null;
        walkerPulseRef.current = null;
        destMarkerRef.current = null;
      }
    };
  }, []);

  const updatedMs = session?.updatedAt?.toMillis?.() ?? session?.createdAt?.toMillis?.() ?? null;
  const expiresMs = session?.expiresAt?.toMillis?.() ?? null;

  return (
    <div
      data-testid="guardian-tracker-view"
      className="min-h-dvh w-screen bg-[#F2F5F7] dark:bg-[#1F2022] text-[#1F1F1F] dark:text-[#E8EAED] flex flex-col"
    >
      {/* Top Bar */}
      <header className="px-4 py-3 bg-[#004F54] text-white flex items-center justify-between gap-3 shrink-0 shadow-sm">
        <div className="flex items-center gap-2.5 min-w-0">
          <img src="/icon.svg" alt="Nightmaps" className="w-7 h-7 rounded-lg shrink-0" />
          <div className="min-w-0">
            <h1 className="text-[15px] font-bold leading-tight truncate">
              Nightmaps Guardian Live View
            </h1>
            <p className="text-[11px] text-[#B9E8EC] truncate">
              Real-time pedestrian walk status · Chennai
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onExitToApp}
          className="h-8 px-3 rounded-full bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Open Map</span>
        </button>
      </header>

      {statusState === 'loading' && (
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] p-6 text-center space-y-3 shadow-sm">
            <Radio className="w-8 h-8 text-[#007B83] dark:text-[#56C8D0] mx-auto animate-pulse" />
            <h2 className="text-base font-semibold">Connecting to live walk stream...</h2>
            <p className="text-xs text-[#5E6368] dark:text-[#9AA0A6]">
              Verifying time-limited guardian link and loading current GPS location.
            </p>
          </div>
        </main>
      )}

      {statusState === 'expired' && (
        <main className="flex-1 flex items-center justify-center p-6">
          <div
            data-testid="guardian-expired-card"
            className="max-w-md w-full rounded-2xl bg-white dark:bg-[#282A2D] border border-[#DDE5E8] dark:border-[#3C4043] p-6 space-y-4 shadow-sm"
          >
            <div className="w-11 h-11 rounded-full bg-[#FEF7E0] dark:bg-[#F9AB00]/15 text-[#B06000] dark:text-[#FDD663] flex items-center justify-center">
              <Clock className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-[17px] font-semibold">Tracking link ended or unavailable</h2>
              <p className="text-[13px] text-[#5E6368] dark:text-[#9AA0A6] leading-relaxed">
                For privacy, Nightmaps guardian links automatically expire after a walk finishes or
                when the time window closes. Ask your contact for a fresh link if they are still
                walking.
              </p>
            </div>
            <div className="pt-1 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onExitToApp}
                className="h-9 px-4 rounded-full bg-[#007B83] hover:bg-[#00636A] text-white text-xs font-semibold transition-colors"
              >
                Open Nightmaps Chennai
              </button>
              <a
                href="tel:112"
                className="h-9 px-4 rounded-full bg-[#FCE8E6] text-[#C5221F] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                Emergency 112
              </a>
            </div>
          </div>
        </main>
      )}

      {statusState === 'live' && session && (
        <main className="flex-1 flex flex-col md:flex-row min-h-0">
          {/* Live Map Canvas */}
          <div className="relative flex-1 min-h-[52dvh] md:min-h-0">
            <div ref={mapContainerRef} className="w-full h-full" />

            {/* Floating Live Status Badge */}
            <div className="absolute top-3 left-3 z-[450]">
              {session.status === 'sos_alert' ? (
                <span className="px-3 py-1.5 rounded-full bg-[#D93025] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-md animate-pulse">
                  <ShieldAlert className="w-4 h-4" />
                  SOS ALERT ACTIVE
                </span>
              ) : session.status === 'arrived_safe' ? (
                <span className="px-3 py-1.5 rounded-full bg-[#146C2E] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-md">
                  <CheckCircle2 className="w-4 h-4" />
                  Arrived Safe
                </span>
              ) : (
                <span className="px-3 py-1.5 rounded-full bg-[#004F54] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-md">
                  <Radio className="w-3.5 h-3.5 text-[#8CE0E5] animate-pulse" />
                  Walking Live
                </span>
              )}
            </div>
          </div>

          {/* Side / Bottom Live Telemetry Panel */}
          <aside className="w-full md:w-[390px] bg-white dark:bg-[#1F2022] border-t md:border-t-0 md:border-l border-[#DDE5E8] dark:border-[#3C4043] p-4 space-y-4 overflow-y-auto shrink-0">
            {session.status === 'sos_alert' && (
              <div
                role="alert"
                className="rounded-xl bg-[#FCE8E6] dark:bg-[#D93025]/20 border border-[#D93025]/40 p-3.5 text-[#A50E0E] dark:text-[#F28B82] space-y-1.5"
              >
                <div className="text-xs font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Emergency Check-In / SOS Triggered
                </div>
                <p className="text-xs leading-relaxed">
                  {session.walkerLabel} triggered an SOS alert at{' '}
                  <span className="font-mono font-semibold">
                    {session.currentLat.toFixed(5)}, {session.currentLng.toFixed(5)}
                  </span>
                  . Try calling them immediately or contact Chennai Police (112 / 100).
                </p>
              </div>
            )}

            {session.status === 'arrived_safe' && (
              <div className="rounded-xl bg-[#E6F4EA] dark:bg-[#146C2E]/25 border border-[#146C2E]/30 p-3.5 text-[#146C2E] dark:text-[#6DD58C] flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="text-xs leading-relaxed">
                  <div className="font-bold text-[13px]">
                    {session.walkerLabel} confirmed Arrived Safe
                  </div>
                  <p className="mt-0.5">
                    Destination reached: {session.destinationLabel}. This tracking link will expire
                    automatically shortly.
                  </p>
                </div>
              </div>
            )}

            {/* Route & Progress Summary */}
            <div className="space-y-2.5">
              <div>
                <div className="text-[11px] uppercase tracking-wide font-semibold text-[#5E6368] dark:text-[#9AA0A6]">
                  Walker
                </div>
                <div className="text-[16px] font-bold">{session.walkerLabel}</div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-[#F2F5F7] dark:bg-[#282A2D] p-3">
                  <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">Remaining</div>
                  <div className="text-[15px] font-bold tabular-nums mt-0.5">
                    {session.status === 'arrived_safe'
                      ? 'Arrived'
                      : `${session.etaMinutes} min · ${formatDist(session.remainingMetres)}`}
                  </div>
                </div>
                <div className="rounded-xl bg-[#F2F5F7] dark:bg-[#282A2D] p-3">
                  <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">Last GPS ping</div>
                  <div className="text-[15px] font-bold tabular-nums mt-0.5">
                    {formatRelativeAgo(updatedMs, nowMs)}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#E3E8EC] dark:border-[#3C4043] p-3 space-y-2 text-xs">
                <div className="flex items-start gap-2">
                  <Compass className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">From → To</div>
                    <div className="font-medium">
                      {session.originLabel} → {session.destinationLabel}
                    </div>
                  </div>
                </div>
                {session.currentStep && (
                  <div className="flex items-start gap-2 pt-2 border-t border-[#E3E8EC] dark:border-[#3C4043]">
                    <Navigation className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6]">
                        Current turn guidance
                      </div>
                      <div className="font-medium">{session.currentStep}</div>
                    </div>
                  </div>
                )}
              </div>

              <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] flex items-center justify-between tabular-nums">
                <span>
                  GPS: {session.currentLat.toFixed(5)}, {session.currentLng.toFixed(5)}
                </span>
                {expiresMs && (
                  <span>Expires {new Date(expiresMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                )}
              </div>
            </div>

            {/* Emergency Quick Dial */}
            <div className="pt-2 border-t border-[#E3E8EC] dark:border-[#3C4043] space-y-2">
              <div className="text-xs font-semibold text-[#5E6368] dark:text-[#9AA0A6]">
                Chennai Emergency Helplines
              </div>
              <div className="grid grid-cols-3 gap-2">
                <a
                  href="tel:112"
                  className="h-9 rounded-lg bg-[#D93025] hover:bg-[#B31412] text-white text-xs font-bold flex items-center justify-center gap-1"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  112
                </a>
                <a
                  href="tel:100"
                  className="h-9 rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] hover:bg-[#E3E8EC] text-xs font-semibold flex items-center justify-center gap-1"
                >
                  <PhoneCall className="w-3.5 h-3.5 text-[#007B83]" />
                  Police 100
                </a>
                <a
                  href="tel:1091"
                  className="h-9 rounded-lg bg-[#F2F5F7] dark:bg-[#282A2D] hover:bg-[#E3E8EC] text-xs font-semibold flex items-center justify-center gap-1"
                >
                  <PhoneCall className="w-3.5 h-3.5 text-[#007B83]" />
                  Women 1091
                </a>
              </div>
            </div>
          </aside>
        </main>
      )}
    </div>
  );
};
