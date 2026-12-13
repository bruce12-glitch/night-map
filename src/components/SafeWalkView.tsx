import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Mic,
  MicOff,
  Navigation,
  PhoneCall,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Star,
  Volume2,
} from 'lucide-react';
import { matchVoiceEmergencyCommand } from '../domain/safety';
import type {
  GraphSnapshot,
  LatLng,
  LiveTripSession,
  MarketplaceResponder,
  SosEvent,
} from '../domain/types';
import { api, ApiClientError, createUuidV4, type SessionInfo } from '../lib/api';

interface SafeWalkContext {
  originLabel: string;
  destinationLabel: string;
  zoneId: string;
  routeGeometry: LatLng[];
}

interface SafeWalkViewProps {
  graph: GraphSnapshot | null;
  session: SessionInfo;
  initialContext: SafeWalkContext | null;
  onOpenMarketplace: () => void;
  onOpenHelp: () => void;
  onConditionsUpdated: () => Promise<void>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const FALLBACK_CORRIDORS: Array<{ id: string; label: string; ctx: SafeWalkContext }> = [
  {
    id: 'potheri',
    label: 'Potheri: Main Academic Spine → South Hostel Gate',
    ctx: {
      originLabel: 'Academic Block North Entrance (Potheri)',
      destinationLabel: 'South Hostel Main Gate (Potheri)',
      zoneId: 'potheri-pilot',
      routeGeometry: [
        { lat: 12.8231, lng: 80.0444 },
        { lat: 12.8214, lng: 80.0458 },
        { lat: 12.8195, lng: 80.0471 },
        { lat: 12.8178, lng: 80.0484 },
      ],
    },
  },
  {
    id: 'tambaram',
    label: 'Tambaram: Sanatorium Station → Residential Colony Gate',
    ctx: {
      originLabel: 'Tambaram Sanatorium Suburban Station',
      destinationLabel: 'East Tambaram Residential Colony Gate',
      zoneId: 'tambaram-pilot',
      routeGeometry: [
        { lat: 12.9369, lng: 80.1304 },
        { lat: 12.9336, lng: 80.1282 },
        { lat: 12.9298, lng: 80.1259 },
      ],
    },
  },
  {
    id: 'guindy',
    label: 'Guindy–Adyar: Anna University Gate → Kasturba Nagar MRTS',
    ctx: {
      originLabel: 'Anna University Guindy Main Gate',
      destinationLabel: 'Kasturba Nagar MRTS Concourse',
      zoneId: 'guindy-adyar-pilot',
      routeGeometry: [
        { lat: 13.0109, lng: 80.2354 },
        { lat: 13.0081, lng: 80.2421 },
        { lat: 13.0056, lng: 80.2498 },
      ],
    },
  },
  {
    id: 'velachery',
    label: 'Velachery–OMR: Taramani IT Park → Perungudi Residences',
    ctx: {
      originLabel: 'Taramani IT Corridor Gate',
      destinationLabel: 'Perungudi Residential Society Gate',
      zoneId: 'velachery-omr-pilot',
      routeGeometry: [
        { lat: 12.9862, lng: 80.2435 },
        { lat: 12.9765, lng: 80.2458 },
        { lat: 12.9672, lng: 80.2471 },
      ],
    },
  },
];

export function SafeWalkView({
  graph,
  session,
  initialContext,
  onOpenMarketplace,
  onOpenHelp,
  onConditionsUpdated,
}: SafeWalkViewProps) {
  const [selectedCorridorId, setSelectedCorridorId] = useState<string>('potheri');
  const activeRoutePlan = useMemo<SafeWalkContext>(() => {
    if (initialContext && initialContext.routeGeometry.length >= 2) {
      return initialContext;
    }
    return (
      FALLBACK_CORRIDORS.find((c) => c.id === selectedCorridorId)?.ctx ?? FALLBACK_CORRIDORS[0].ctx
    );
  }, [initialContext, selectedCorridorId]);

  const [emergencyContactName, setEmergencyContactName] = useState<string>('Amma / Home Contact');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState<string>('+91 98401 22410');
  const [microphoneEnabled, setMicrophoneEnabled] = useState<boolean>(true);
  const [voiceTriggerPhrase, setVoiceTriggerPhrase] = useState<string>('help me now');

  const [activeTrip, setActiveTrip] = useState<LiveTripSession | null>(null);
  const [recentTrips, setRecentTrips] = useState<LiveTripSession[]>([]);
  const [recentSosEvents, setRecentSosEvents] = useState<SosEvent[]>([]);
  const [activeSosResult, setActiveSosResult] = useState<{
    sos: SosEvent;
    notifiedResponders: MarketplaceResponder[];
  } | null>(null);

  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Live microphone & voice command state
  const [micActive, setMicActive] = useState<boolean>(false);
  const [micStatus, setMicStatus] = useState<string>('Microphone standby');
  const [lastTranscript, setLastTranscript] = useState<string>('');
  const [testVoiceInput, setTestVoiceInput] = useState<string>('call police');
  const [voiceActionBanner, setVoiceActionBanner] = useState<{
    action: 'dial_police_112' | 'dial_women_181' | 'dial_emergency_contact';
    keyword: string;
  } | null>(null);

  // 15-second auto-SOS countdown when wrong turn or prolonged stop is detected
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [pendingAnomalyType, setPendingAnomalyType] = useState<
    'wrong_turn_auto' | 'prolonged_stop_auto' | null
  >(null);
  const [pendingAnomalyReason, setPendingAnomalyReason] = useState<string | null>(null);

  // Post-trip inline area safety rating state (shown immediately after "I Reached Safely")
  const [showPostTripRating, setShowPostTripRating] = useState<boolean>(false);
  const [completedZoneId, setCompletedZoneId] = useState<string>('potheri-pilot');
  const [ratingStars, setRatingStars] = useState<number>(4);
  const [lightingStars, setLightingStars] = useState<number>(4);
  const [residentialPresence, setResidentialPresence] = useState<
    'strong_guards' | 'moderate_activity' | 'isolated'
  >('strong_guards');
  const [gatheringObserved, setGatheringObserved] = useState<boolean>(false);
  const [ratingComment, setRatingComment] = useState<string>('');
  const [ratingSubmitted, setRatingSubmitted] = useState<boolean>(false);
  const [ratingBusy, setRatingBusy] = useState<boolean>(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const geoWatchIdRef = useRef<number | null>(null);
  const stepIndexRef = useRef<number>(0);

  const loadTrips = useCallback(async () => {
    try {
      const res = await api.getMyTrips(session.token);
      setRecentTrips(res.trips);
      setRecentSosEvents(res.recentSos);
      const running = res.trips.find(
        (t) => t.status === 'active' || t.status === 'warning_countdown',
      );
      if (running && !activeTrip) {
        setActiveTrip(running);
      }
    } catch {
      // Keep last known state
    }
  }, [session.token, activeTrip]);

  useEffect(() => {
    void loadTrips();
  }, [loadTrips]);

  const stopHardwareListeners = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore browser stop errors
      }
      recognitionRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (geoWatchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
      geoWatchIdRef.current = null;
    }
    setMicActive(false);
    setMicStatus('Microphone stopped');
  }, []);

  useEffect(() => {
    return () => {
      stopHardwareListeners();
    };
  }, [stopHardwareListeners]);

  const executeSos = useCallback(
    async (
      triggerType: 'wrong_turn_auto' | 'prolonged_stop_auto' | 'voice_command' | 'manual_sos',
      detail: string,
      tripOverride?: LiveTripSession | null,
    ) => {
      const targetTrip = tripOverride ?? activeTrip;
      const position = targetTrip?.currentPosition ?? activeRoutePlan.routeGeometry[0];
      const zoneId = targetTrip?.zoneId ?? activeRoutePlan.zoneId;

      setCountdownSeconds(null);
      setPendingAnomalyType(null);
      setPendingAnomalyReason(null);
      setBusy(true);
      setErrorMsg(null);
      try {
        const res = await api.triggerSos(
          {
            tripId: targetTrip?.tripId ?? null,
            triggerType,
            position,
            zoneId,
            detail,
          },
          session.token,
          createUuidV4(),
        );
        setActiveSosResult({
          sos: res.sos,
          notifiedResponders: res.notifiedResponders,
        });
        if (targetTrip) {
          setActiveTrip({
            ...targetTrip,
            status: 'sos_triggered',
            sosEventId: res.sos.sosId,
            anomalyReason: detail,
          });
        }
        await loadTrips();
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to send SOS alert.');
      } finally {
        setBusy(false);
      }
    },
    [activeTrip, activeRoutePlan, session.token, loadTrips],
  );

  // Auto-SOS countdown tick effect
  useEffect(() => {
    if (countdownSeconds === null || !pendingAnomalyType) return;
    if (countdownSeconds <= 0) {
      void executeSos(
        pendingAnomalyType,
        pendingAnomalyReason ?? 'Unacknowledged safety anomaly triggered automatic SOS.',
      );
      return;
    }
    const timer = window.setTimeout(() => {
      setCountdownSeconds((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [countdownSeconds, pendingAnomalyType, pendingAnomalyReason, executeSos]);

  const processVoiceTranscript = useCallback(
    (transcript: string) => {
      setLastTranscript(transcript);
      const match = matchVoiceEmergencyCommand(transcript, voiceTriggerPhrase);
      if (match.matched && match.action !== 'none') {
        setVoiceActionBanner({
          action: match.action,
          keyword: match.matchedKeyword ?? voiceTriggerPhrase,
        });
        const actionLabel =
          match.action === 'dial_police_112'
            ? 'Voice SOS triggered: Dial Police 112'
            : match.action === 'dial_women_181'
              ? 'Voice SOS triggered: Dial Women Helpline 181'
              : `Voice SOS triggered: Alert ${emergencyContactName}`;
        void executeSos('voice_command', `${actionLabel} (phrase: "${match.matchedKeyword}")`);
      }
    },
    [voiceTriggerPhrase, emergencyContactName, executeSos],
  );

  const startVoiceMonitoring = useCallback(async () => {
    if (!microphoneEnabled) {
      setMicStatus('Microphone disabled by traveler');
      return;
    }

    try {
      if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        setMicActive(true);
        setMicStatus('Audio monitor live — listening for emergency voice phrases');
      }
    } catch {
      setMicStatus('Browser microphone permission unavailable — manual voice test ready below');
    }

    const SpeechCtor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike })
        .SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike })
        .webkitSpeechRecognition;

    if (SpeechCtor) {
      try {
        const recognition = new SpeechCtor();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = 'en-IN';
        recognition.onresult = (event) => {
          const lastIdx = event.results.length - 1;
          const phrase = event.results[lastIdx]?.[0]?.transcript ?? '';
          if (phrase.trim()) {
            processVoiceTranscript(phrase);
          }
        };
        recognition.onerror = () => {
          setMicStatus('Speech recognizer paused — use Voice Test or SOS button');
        };
        recognitionRef.current = recognition;
        recognition.start();
        setMicActive(true);
      } catch {
        setMicStatus('Voice recognition unavailable in this browser — use Voice Test below');
      }
    }
  }, [microphoneEnabled, processVoiceTranscript]);

  const handleStartSafeWalk = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setActiveSosResult(null);
    setVoiceActionBanner(null);
    setShowPostTripRating(false);
    setRatingSubmitted(false);

    if (emergencyContactName.trim().length < 2 || emergencyContactPhone.trim().length < 7) {
      setErrorMsg('Please enter an emergency contact name and valid phone number.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.startLiveTrip(
        {
          originLabel: activeRoutePlan.originLabel,
          destinationLabel: activeRoutePlan.destinationLabel,
          zoneId: activeRoutePlan.zoneId,
          routeGeometry: activeRoutePlan.routeGeometry,
          emergencyContactName: emergencyContactName.trim(),
          emergencyContactPhone: emergencyContactPhone.trim(),
          microphoneEnabled,
          voiceTriggerPhrase: voiceTriggerPhrase.trim() || 'help me now',
        },
        session.token,
        createUuidV4(),
      );
      setActiveTrip(res.trip);
      stepIndexRef.current = 0;

      if (microphoneEnabled) {
        void startVoiceMonitoring();
      } else {
        setMicStatus('Microphone opt-in turned off');
      }

      if ('geolocation' in navigator) {
        geoWatchIdRef.current = navigator.geolocation.watchPosition(
          (pos) => {
            void api
              .sendTripTelemetry(
                res.trip.tripId,
                {
                  position: { lat: pos.coords.latitude, lng: pos.coords.longitude },
                  stationarySeconds: 0,
                },
                session.token,
              )
              .then((tRes) => {
                setActiveTrip(tRes.trip);
              })
              .catch(() => {});
          },
          () => {
            // Silent fallback when geolocation is denied in desktop browser
          },
          { enableHighAccuracy: true, maximumAge: 10000 },
        );
      }

      await loadTrips();
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        setErrorMsg(`${err.message} (${err.code})`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to start SafeWalk session.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSendSimulatedTelemetry = async (mode: 'on_route' | 'wrong_turn' | 'prolonged_stop') => {
    if (!activeTrip) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      const geom = activeTrip.routeGeometry;
      let nextPos: LatLng;
      let stationarySeconds = 0;

      if (mode === 'on_route') {
        stepIndexRef.current = (stepIndexRef.current + 1) % geom.length;
        nextPos = geom[stepIndexRef.current];
      } else if (mode === 'wrong_turn') {
        const base = geom[Math.min(1, geom.length - 1)];
        // Shift ~155 metres off-corridor (~0.0014 deg lat)
        nextPos = { lat: base.lat + 0.0014, lng: base.lng + 0.0005 };
      } else {
        nextPos = activeTrip.currentPosition;
        stationarySeconds = 270; // 4.5 minutes stationary -> exceeds 240 s threshold
      }

      const res = await api.sendTripTelemetry(
        activeTrip.tripId,
        { position: nextPos, stationarySeconds },
        session.token,
      );
      setActiveTrip(res.trip);

      if (res.anomaly === 'wrong_turn') {
        setPendingAnomalyType('wrong_turn_auto');
        setPendingAnomalyReason(res.reason);
        setCountdownSeconds(15);
      } else if (res.anomaly === 'prolonged_stop') {
        setPendingAnomalyType('prolonged_stop_auto');
        setPendingAnomalyReason(res.reason);
        setCountdownSeconds(15);
      } else {
        setCountdownSeconds(null);
        setPendingAnomalyType(null);
        setPendingAnomalyReason(null);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update live telemetry.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelAnomalyCountdown = async () => {
    setCountdownSeconds(null);
    setPendingAnomalyType(null);
    setPendingAnomalyReason(null);
    if (!activeTrip) return;
    try {
      const res = await api.sendTripTelemetry(
        activeTrip.tripId,
        { position: activeTrip.routeGeometry[0], stationarySeconds: 0 },
        session.token,
      );
      setActiveTrip(res.trip);
    } catch {
      // Non-blocking
    }
  };

  const handleMarkReachedSafe = async () => {
    if (!activeTrip) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.completeLiveTripSafe(activeTrip.tripId, session.token);
      stopHardwareListeners();
      setCountdownSeconds(null);
      setPendingAnomalyType(null);
      setPendingAnomalyReason(null);
      setCompletedZoneId(res.trip.zoneId);
      setActiveTrip(null);
      setShowPostTripRating(true);
      await loadTrips();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete trip.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitPostTripRating = async (e: FormEvent) => {
    e.preventDefault();
    setRatingBusy(true);
    try {
      await api.submitAreaRating(
        {
          zoneId: completedZoneId,
          segmentId: null,
          stars: ratingStars,
          lightingStars,
          residentialPresence,
          gatheringObserved,
          comment:
            ratingComment.trim() ||
            'Completed late-night journey safely; residential security visibility noted.',
        },
        session.token,
        createUuidV4(),
      );
      setRatingSubmitted(true);
      setRatingComment('');
      await onConditionsUpdated();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save post-trip rating.');
    } finally {
      setRatingBusy(false);
    }
  };

  const sanitizedDialPhone = emergencyContactPhone.replace(/[^+\d]/g, '');
  const zoneOptions = useMemo(() => {
    if (!graph) {
      return [
        { zoneId: 'potheri-pilot', zoneName: 'Potheri / SRM KTR Pilot Corridor' },
        { zoneId: 'tambaram-pilot', zoneName: 'Tambaram Sanatorium Corridor' },
        { zoneId: 'guindy-adyar-pilot', zoneName: 'Guindy – Adyar Corridor' },
        { zoneId: 'velachery-omr-pilot', zoneName: 'Velachery – OMR Corridor' },
      ];
    }
    const map = new Map<string, string>();
    for (const n of graph.nodes) {
      if (!map.has(n.zoneId)) map.set(n.zoneId, n.zoneName);
    }
    return Array.from(map.entries()).map(([zoneId, zoneName]) => ({ zoneId, zoneName }));
  }, [graph]);

  return (
    <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left 7 Cols: Live SafeWalk Monitor & Setup */}
      <section
        aria-label="Live SafeWalk Journey Monitor"
        className="lg:col-span-7 bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 flex items-center gap-2">
              <Radio className="w-5 h-5 text-amber-500" aria-hidden="true" />
              Live SafeWalk Companion
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
              Continuous location monitoring until you reach home safely, with optional microphone voice-SOS and automatic alerts for wrong turns (&gt;90 m) or prolonged stops (&ge;4 min).
            </p>
          </div>
          {activeTrip && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-300">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              LIVE · {activeTrip.tripId}
            </span>
          )}
        </div>

        {/* Auto-SOS Countdown Alert Banner */}
        {countdownSeconds !== null && pendingAnomalyType && (
          <div
            role="alert"
            data-testid="anomaly-countdown-banner"
            className="rounded-xl border-2 border-rose-500 bg-rose-50 dark:bg-rose-500/15 p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="font-display text-base font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
                  Are you okay? Auto-SOS in{' '}
                  <span className="font-mono tabular-nums text-lg">{countdownSeconds}s</span>
                </p>
                <p className="text-xs text-rose-700 dark:text-rose-300">{pendingAnomalyReason}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleCancelAnomalyCountdown()}
                className="min-h-[42px] px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 transition-colors"
              >
                I&apos;m Okay — Resume Monitoring
              </button>
              <button
                type="button"
                onClick={() =>
                  void executeSos(
                    pendingAnomalyType,
                    pendingAnomalyReason ?? 'Traveler escalated anomaly warning to immediate SOS.',
                  )
                }
                className="min-h-[42px] px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 transition-colors"
              >
                Send SOS Immediately
              </button>
            </div>
          </div>
        )}

        {/* Voice Command Triggered Banner */}
        {voiceActionBanner && (
          <div
            role="status"
            data-testid="voice-sos-banner"
            className="rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-500/10 p-3.5 text-xs text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2 font-medium">
              <Volume2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              Voice trigger matched (&ldquo;{voiceActionBanner.keyword}&rdquo;) — SOS dispatched!
            </span>
            <div className="flex items-center gap-2">
              <a
                href={
                  voiceActionBanner.action === 'dial_police_112'
                    ? 'tel:112'
                    : voiceActionBanner.action === 'dial_women_181'
                      ? 'tel:181'
                      : `tel:${sanitizedDialPhone}`
                }
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-500"
              >
                {voiceActionBanner.action === 'dial_police_112'
                  ? 'Dial Police 112'
                  : voiceActionBanner.action === 'dial_women_181'
                    ? 'Dial Women Helpline 181'
                    : `Call ${emergencyContactName}`}
              </a>
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Active SOS Dispatch Confirmation */}
        {activeSosResult && (
          <div
            role="alert"
            data-testid="sos-dispatched-panel"
            className="rounded-xl border border-rose-500/50 bg-rose-50 dark:bg-rose-500/10 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                SOS Dispatched ({activeSosResult.sos.sosId})
              </h2>
              <span className="text-[11px] font-mono text-rose-700 dark:text-rose-300">
                {activeSosResult.sos.triggerType.replace(/_/g, ' ')}
              </span>
            </div>
            <p className="text-xs text-rose-800 dark:text-rose-200">{activeSosResult.sos.detail}</p>

            {/* One-Tap Emergency Dials */}
            <div className="flex flex-wrap gap-2">
              <a
                href="tel:112"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500"
              >
                <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                Call Police 112
              </a>
              <a
                href="tel:181"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-900 dark:bg-white/[0.12] text-white text-xs font-semibold hover:bg-zinc-800"
              >
                <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                Women Helpline 181
              </a>
              {sanitizedDialPhone && (
                <a
                  href={`tel:${sanitizedDialPhone}`}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-400/50 text-rose-900 dark:text-rose-100 text-xs font-semibold hover:bg-rose-500/10"
                >
                  <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                  Call {emergencyContactName}
                </a>
              )}
            </div>

            {activeSosResult.notifiedResponders.length > 0 && (
              <div className="pt-2 border-t border-rose-300/60 dark:border-rose-500/20 space-y-1.5">
                <p className="text-[11px] font-mono uppercase tracking-wider text-rose-700 dark:text-rose-300">
                  Nearest Marketplace Responders Notified Automatically
                </p>
                <ul className="divide-y divide-rose-200/70 dark:divide-rose-500/20">
                  {activeSosResult.notifiedResponders.map((resp) => (
                    <li
                      key={resp.responderId}
                      className="py-1.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="text-zinc-900 dark:text-zinc-100 font-medium">
                        {resp.name} ·{' '}
                        <span className="text-zinc-600 dark:text-zinc-400 font-normal">
                          ETA {resp.responseEtaMinutes} min
                        </span>
                      </span>
                      <a
                        href={`tel:${resp.phoneDial}`}
                        className="font-mono text-rose-700 dark:text-rose-300 underline shrink-0"
                      >
                        {resp.phoneDisplay}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Active Trip Dashboard OR Setup Form */}
        {activeTrip ? (
          <div className="space-y-5 pt-2 border-t border-zinc-200 dark:border-white/[0.08]">
            <div className="space-y-1">
              <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Monitored Corridor
              </p>
              <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                {activeTrip.originLabel} → {activeTrip.destinationLabel}
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Emergency contact: {activeTrip.emergencyContactName} ({activeTrip.emergencyContactMaskedPhone}) · Voice trigger: &ldquo;{activeTrip.voiceTriggerPhrase}&rdquo;
              </p>
            </div>

            {/* Live Telemetry Metrics Row */}
            <div className="grid grid-cols-3 gap-3 py-3 border-y border-zinc-200 dark:border-white/[0.08] font-mono tabular-nums">
              <div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Off-Route</p>
                <p
                  className={`text-lg font-semibold ${
                    Number(activeTrip.offRouteMetres) > 90
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {activeTrip.offRouteMetres} m
                </p>
              </div>
              <div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Stationary</p>
                <p
                  className={`text-lg font-semibold ${
                    activeTrip.stationarySeconds >= 240
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-zinc-900 dark:text-zinc-100'
                  }`}
                >
                  {activeTrip.stationarySeconds}s
                </p>
              </div>
              <div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">GPS Pings</p>
                <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                  {activeTrip.checkpointsCount}
                </p>
              </div>
            </div>

            {/* Microphone & Voice-Activated SOS Controls */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                  {micActive ? (
                    <Mic className="w-4 h-4 text-amber-500" aria-hidden="true" />
                  ) : (
                    <MicOff className="w-4 h-4 text-zinc-400" aria-hidden="true" />
                  )}
                  {micStatus}
                </span>
                {!micActive && microphoneEnabled && (
                  <button
                    type="button"
                    onClick={() => void startVoiceMonitoring()}
                    className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline"
                  >
                    Enable Mic Listening
                  </button>
                )}
              </div>

              {lastTranscript && (
                <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                  Heard: &ldquo;{lastTranscript}&rdquo;
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  aria-label="Test voice command phrase"
                  value={testVoiceInput}
                  onChange={(e) => setTestVoiceInput(e.target.value)}
                  placeholder='Try "call police", "call 181", or "call home"'
                  className="flex-1 min-w-[200px] min-h-[40px] px-3 py-1.5 text-xs rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-900 dark:text-zinc-100"
                />
                <button
                  type="button"
                  onClick={() => processVoiceTranscript(testVoiceInput)}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-lg border border-amber-500/40 text-amber-800 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/10"
                >
                  Trigger Voice Phrase
                </button>
              </div>
            </div>

            {/* Live Anomaly Simulation Controls (for verification & walkthrough) */}
            <div className="pt-3 border-t border-zinc-200 dark:border-white/[0.08] space-y-2">
              <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Live GPS &amp; Anomaly Detection Controls
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSendSimulatedTelemetry('on_route')}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.12] text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-[#181A20]"
                >
                  Log On-Route Step
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSendSimulatedTelemetry('wrong_turn')}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-amber-400/50 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-500/10"
                >
                  Simulate Wrong Turn (&gt;90 m)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSendSimulatedTelemetry('prolonged_stop')}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-amber-400/50 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-500/10"
                >
                  Simulate Prolonged Stop (4.5 min)
                </button>
              </div>
            </div>

            {/* Primary Trip Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleMarkReachedSafe()}
                className="min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-500 transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                I Reached Safely
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void executeSos('manual_sos', 'Traveler tapped Manual Emergency SOS during SafeWalk.')
                }
                className="min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-500 transition-colors"
              >
                <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                Trigger SOS Now
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleStartSafeWalk}
            className="space-y-4 pt-2 border-t border-zinc-200 dark:border-white/[0.08]"
          >
            {!initialContext ? (
              <div>
                <label
                  htmlFor="safewalk-corridor-select"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                >
                  Select corridor to monitor (or start from any planned route)
                </label>
                <select
                  id="safewalk-corridor-select"
                  value={selectedCorridorId}
                  onChange={(e) => setSelectedCorridorId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                >
                  {FALLBACK_CORRIDORS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="text-xs text-zinc-700 dark:text-zinc-300 flex items-center gap-2">
                <Navigation className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
                <span>
                  Loaded planned route: <strong>{initialContext.originLabel}</strong> →{' '}
                  <strong>{initialContext.destinationLabel}</strong>
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="emergency-contact-name"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                >
                  Emergency contact name
                </label>
                <input
                  id="emergency-contact-name"
                  type="text"
                  value={emergencyContactName}
                  onChange={(e) => setEmergencyContactName(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                />
              </div>
              <div>
                <label
                  htmlFor="emergency-contact-phone"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                >
                  Emergency contact phone (masked in logs)
                </label>
                <input
                  id="emergency-contact-phone"
                  type="tel"
                  value={emergencyContactPhone}
                  onChange={(e) => setEmergencyContactPhone(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-mono rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <label className="flex items-start gap-2.5 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={microphoneEnabled}
                  onChange={(e) => setMicrophoneEnabled(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-300 text-amber-500 focus:ring-amber-500"
                />
                <span>
                  <strong className="text-zinc-950 dark:text-zinc-100">
                    Optional microphone &amp; voice-SOS
                  </strong>
                  <span className="block text-zinc-500 dark:text-zinc-400">
                    Say &ldquo;call police&rdquo;, &ldquo;call 181&rdquo;, &ldquo;call home&rdquo;, or your custom phrase hands-free.
                  </span>
                </span>
              </label>

              <div>
                <label
                  htmlFor="voice-trigger-phrase"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                >
                  Custom voice trigger phrase
                </label>
                <input
                  id="voice-trigger-phrase"
                  type="text"
                  value={voiceTriggerPhrase}
                  onChange={(e) => setVoiceTriggerPhrase(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.09] text-zinc-950 dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                Auto-SOS threshold: &gt;90 m off-route or &ge;4 min stop
              </span>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[46px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 text-sm font-semibold hover:bg-zinc-800 dark:hover:bg-amber-400 disabled:opacity-60 transition-colors"
              >
                <Radio className="w-4 h-4" aria-hidden="true" />
                {busy ? 'Starting monitor…' : 'Start Live SafeWalk'}
              </button>
            </div>
          </form>
        )}

        {/* Inline Post-Trip Area Safety Rating (immediately after marking safe) */}
        {showPostTripRating && (
          <div
            data-testid="post-trip-rating-card"
            className="pt-5 border-t border-zinc-200 dark:border-white/[0.08] space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  Glad you reached safely — Rate this corridor
                </h2>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  Your post-trip rating updates live Chennai safety scores for other late-night travelers.
                </p>
              </div>
            </div>

            {ratingSubmitted ? (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                Thank you! Area safety rating saved and active route scores refreshed.
              </p>
            ) : (
              <form onSubmit={handleSubmitPostTripRating} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="post-trip-zone"
                      className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                    >
                      Area rated
                    </label>
                    <select
                      id="post-trip-zone"
                      value={completedZoneId}
                      onChange={(e) => setCompletedZoneId(e.target.value)}
                      className="w-full min-h-[40px] px-2.5 py-1.5 text-xs rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-900 dark:text-zinc-100"
                    >
                      {zoneOptions.map((z) => (
                        <option key={z.zoneId} value={z.zoneId}>
                          {z.zoneName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                      Overall safety ({ratingStars}/5)
                    </span>
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setRatingStars(n)}
                          aria-label={`Rate ${n} stars`}
                          className={`p-1.5 rounded ${
                            n <= ratingStars ? 'text-amber-500' : 'text-zinc-300 dark:text-zinc-600'
                          }`}
                        >
                          <Star className="w-4 h-4 fill-current" />
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="post-trip-guards"
                      className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                    >
                      Residential / Guard activity
                    </label>
                    <select
                      id="post-trip-guards"
                      value={residentialPresence}
                      onChange={(e) =>
                        setResidentialPresence(
                          e.target.value as 'strong_guards' | 'moderate_activity' | 'isolated',
                        )
                      }
                      className="w-full min-h-[40px] px-2.5 py-1.5 text-xs rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-900 dark:text-zinc-100"
                    >
                      <option value="strong_guards">Active residential guards</option>
                      <option value="moderate_activity">Moderate foot traffic</option>
                      <option value="isolated">Isolated / dark stretch</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                    <input
                      type="checkbox"
                      checked={gatheringObserved}
                      onChange={(e) => setGatheringObserved(e.target.checked)}
                      className="rounded border-zinc-300 text-amber-500 focus:ring-amber-500"
                    />
                    Late-night drinking / loitering group observed
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-zinc-500">Lighting {lightingStars}/5:</span>
                    <input
                      type="range"
                      min={1}
                      max={5}
                      value={lightingStars}
                      onChange={(e) => setLightingStars(Number(e.target.value))}
                      className="w-20 accent-amber-500"
                    />
                  </div>
                </div>

                <input
                  type="text"
                  value={ratingComment}
                  onChange={(e) => setRatingComment(e.target.value)}
                  placeholder="Optional note (e.g., apartment gate guards alert along main road)"
                  className="w-full min-h-[40px] px-3 py-1.5 text-xs rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.1] text-zinc-900 dark:text-zinc-100"
                />

                <button
                  type="submit"
                  disabled={ratingBusy}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-zinc-950 dark:bg-amber-500 text-white dark:text-zinc-950 text-xs font-semibold hover:bg-zinc-800 dark:hover:bg-amber-400"
                >
                  {ratingBusy ? 'Updating safety score…' : 'Submit Area Safety Rating'}
                </button>
              </form>
            )}
          </div>
        )}
      </section>

      {/* Right 5 Cols: Quick Voice Emergency Dial + Recent Trips & Marketplace Link */}
      <aside className="lg:col-span-5 space-y-6">
        <section className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50">
            Hands-Free Voice Commands
          </h2>
          <ul className="divide-y divide-zinc-200 dark:divide-white/[0.07] text-xs">
            <li className="py-2.5 flex items-center justify-between gap-2">
              <span className="font-mono text-amber-700 dark:text-amber-400">&ldquo;Call police&rdquo;</span>
              <span className="text-zinc-600 dark:text-zinc-400">Dials Police 112 + SOS dispatch</span>
            </li>
            <li className="py-2.5 flex items-center justify-between gap-2">
              <span className="font-mono text-amber-700 dark:text-amber-400">&ldquo;Women helpline&rdquo;</span>
              <span className="text-zinc-600 dark:text-zinc-400">Dials 181 + notifies guards</span>
            </li>
            <li className="py-2.5 flex items-center justify-between gap-2">
              <span className="font-mono text-amber-700 dark:text-amber-400">&ldquo;Call home&rdquo; / &ldquo;Send SOS&rdquo;</span>
              <span className="text-zinc-600 dark:text-zinc-400">Alerts emergency contact + GPS</span>
            </li>
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={onOpenMarketplace}
              className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
            >
              Open Emergency Response Marketplace →
            </button>
            <span className="text-zinc-400">·</span>
            <button
              type="button"
              onClick={onOpenHelp}
              className="text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:underline"
            >
              Verified Helplines
            </button>
          </div>
        </section>

        <section className="bg-white dark:bg-[#111216] border border-zinc-200 dark:border-white/[0.08] rounded-2xl p-6 space-y-4">
          <h2 className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50">
            Recent Monitored Journeys &amp; SOS Log
          </h2>
          {recentTrips.length === 0 && recentSosEvents.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 py-4">
              No monitored journeys recorded in this session yet. Start Live SafeWalk before heading out.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-200 dark:divide-white/[0.07] text-xs">
              {recentTrips.slice(0, 4).map((t) => (
                <li key={t.tripId} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                      {t.tripId}
                    </span>
                    <span
                      className={`font-medium capitalize ${
                        t.status === 'reached_safe'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : t.status === 'sos_triggered'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {t.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-zinc-700 dark:text-zinc-300 truncate">
                    {t.originLabel} → {t.destinationLabel}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                    Contact: {t.emergencyContactMaskedPhone} · {t.startedAtUtc.slice(11, 16)} UTC
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}
