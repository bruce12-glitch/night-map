import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowUp,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  CornerUpLeft,
  CornerUpRight,
  Eye,
  Flag,
  Link2,
  MessageSquare,
  Mic,
  MicOff,
  PhoneCall,
  Radio,
  RefreshCw,
  RotateCcw,
  Share2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { distanceToPolylineMetres, type CommuterRouteRecommendation } from '../domain/commuterRouting';
import {
  buildEmergencyAlertMessage,
  buildGuardianTrackingUrl,
  buildSmsAlertUrl,
  buildWhatsAppAlertUrl,
  coalesceRouteSteps,
  evaluateLiveWalkGuidance,
  formatVoiceTurnInstruction,
  getManeuverKind,
  resolveStepCoordinate,
  shouldAutoReroute,
  type ManeuverKind,
} from '../domain/liveWalkGuidance';
import { matchVoiceEmergencyCommand } from '../domain/safety';
import type { LatLng } from '../domain/types';
import type { Lang } from '../i18n/translations';
import { copyTextWithFallback } from '../lib/clipboard';
import { commuterApi } from '../lib/commuterApi';
import {
  createGuardianSession,
  finishGuardianSession,
  updateGuardianHeartbeat,
  type GuardianSessionDoc,
} from '../lib/firestoreService';
import type { SelectedLocation } from './LocationSearchBar';
import type { StreetViewTarget } from './StreetViewModal';

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface LiveWalkHudProps {
  lang: Lang;
  user: User | null;
  origin: SelectedLocation;
  destination: SelectedLocation;
  route: CommuterRouteRecommendation;
  userGps: LatLng | null;
  emergencyContactName: string;
  emergencyContactPhone: string;
  onUpdateUserGps: (pos: LatLng) => void;
  onRerouteFromCurrentPos: (pos: LatLng) => void;
  onOpenStreetView: (target: StreetViewTarget) => void;
  onFocusStep?: (step: { position: LatLng; heading?: number; label?: string } | null) => void;
  onOpenSos: () => void;
  onArrivedSafe: () => void;
  onStopHud: () => void;
}

function TurnArrowIcon({ kind, className }: { kind: ManeuverKind; className?: string }) {
  if (kind === 'left' || kind === 'slight-left') return <CornerUpLeft className={className} aria-hidden="true" />;
  if (kind === 'right' || kind === 'slight-right') return <CornerUpRight className={className} aria-hidden="true" />;
  if (kind === 'uturn') return <RotateCcw className={className} aria-hidden="true" />;
  if (kind === 'arrive') return <Flag className={className} aria-hidden="true" />;
  return <ArrowUp className={className} aria-hidden="true" />;
}

function formatDist(metres: string): string {
  const n = Number(metres);
  if (!Number.isFinite(n)) return `${metres} m`;
  return n >= 1000 ? `${(n / 1000).toFixed(2)} km` : `${Math.round(n)} m`;
}

function playCheckInChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(784, ctx.currentTime);
    osc.frequency.setValueAtTime(988, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.44);
    window.setTimeout(() => void ctx.close().catch(() => {}), 550);
  } catch {
    // Audio playback blocked without user gesture
  }
}

/**
 * Full-featured Live Walking Guidance HUD:
 * - Real GPS watchPosition + Screen Wake Lock API
 * - Automatic off-route (> 90 m) rerouting with cooldown
 * - Real-time Firestore Guardian Tracking Link (`/?track=<token>`) with throttled GPS heartbeats
 * - Eyes-Free Voice Turn-by-Turn Navigation (Web Speech Synthesis EN/TA)
 * - Hands-Free Voice SOS Phrase Detection (Web Speech Recognition -> matchVoiceEmergencyCommand)
 * - 60s Prolonged-Stop / Voice SOS Check-In Countdown with vibration, chime, prefilled WhatsApp/SMS,
 *   and optional automated server-sent SMS dispatch via `/api/v1/sos/notify`
 */
export const LiveWalkHud: React.FC<LiveWalkHudProps> = ({
  lang,
  user,
  origin,
  destination,
  route,
  userGps,
  emergencyContactName,
  emergencyContactPhone,
  onUpdateUserGps,
  onRerouteFromCurrentPos,
  onOpenStreetView,
  onFocusStep,
  onOpenSos,
  onArrivedSafe,
  onStopHud,
}) => {
  const cleanSteps = useMemo(() => coalesceRouteSteps(route.steps), [route.steps]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [livePos, setLivePos] = useState<LatLng>(userGps ?? origin.position);
  const [manualStepIndex, setManualStepIndex] = useState<number>(0);
  const [stationarySeconds, setStationarySeconds] = useState<number>(0);
  const [gpsStatus, setGpsStatus] = useState<'tracking' | 'fallback'>('tracking');
  const [shareCopied, setShareCopied] = useState(false);

  // Voice Turn-by-Turn (Speech Synthesis) & Voice SOS (Speech Recognition)
  const [voiceNavEnabled, setVoiceNavEnabled] = useState(false);
  const [voiceSosEnabled, setVoiceSosEnabled] = useState(false);
  const [voiceSosHeard, setVoiceSosHeard] = useState<string | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [reroutingNotice, setReroutingNotice] = useState<string | null>(null);

  // Real-time Guardian Tracking Session
  const [guardianSession, setGuardianSession] = useState<GuardianSessionDoc | null>(null);
  const [guardianStatusNote, setGuardianStatusNote] = useState<string | null>(null);

  // 60-second Check-In Countdown (prolonged stop, voice SOS, or manual trigger)
  const [checkInReason, setCheckInReason] = useState<
    'prolonged_stop' | 'voice_sos' | 'manual_checkin' | null
  >(null);
  const [checkInSecondsLeft, setCheckInSecondsLeft] = useState<number>(60);
  const [serverSmsNote, setServerSmsNote] = useState<string | null>(null);

  const lastMovePosRef = useRef<LatLng>(userGps ?? origin.position);
  const recentGpsTrailRef = useRef<LatLng[]>(userGps ? [userGps] : [origin.position]);
  const lastMoveAtRef = useRef<number>(Date.now());
  const watchIdRef = useRef<number | null>(null);
  const lastRerouteAtRef = useRef<number>(0);
  const lastHeartbeatAtRef = useRef<number>(0);
  const lastSpokenStepKeyRef = useRef<string>('');
  const prolongedPromptDismissedAtRef = useRef<number>(0);
  const serverSmsDispatchedRef = useRef<boolean>(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const onUpdateUserGpsRef = useRef(onUpdateUserGps);
  onUpdateUserGpsRef.current = onUpdateUserGps;
  const onRerouteRef = useRef(onRerouteFromCurrentPos);
  onRerouteRef.current = onRerouteFromCurrentPos;

  const speechSynthSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;
  const speechRecSupported = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  useEffect(() => {
    if (userGps) {
      setLivePos(userGps);
    }
  }, [userGps?.lat, userGps?.lng]);

  // Reset step index when route changes (e.g. after auto-reroute or destination switch)
  useEffect(() => {
    setManualStepIndex(0);
  }, [route.geometry.length, route.distanceMetres, destination.label]);

  // Screen Wake Lock API: keep screen lit while Live Walk HUD is open
  useEffect(() => {
    let sentinel: { release?: () => Promise<void> } | null = null;
    let disposed = false;

    const acquireWakeLock = async () => {
      try {
        const wl = (
          navigator as unknown as {
            wakeLock?: { request: (t: 'screen') => Promise<{ release?: () => Promise<void> }> };
          }
        ).wakeLock;
        if (!wl) return;
        sentinel = await wl.request('screen');
        if (!disposed) setWakeLockActive(true);
      } catch {
        if (!disposed) setWakeLockActive(false);
      }
    };

    void acquireWakeLock();
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisChange);
      if (sentinel?.release) {
        void sentinel.release().catch(() => {});
      }
    };
  }, []);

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
        recentGpsTrailRef.current = [...recentGpsTrailRef.current.slice(-5), next];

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
    steps: cleanSteps,
    geometry: route.geometry,
    destinationPos: destination.position,
    currentStepIndex: manualStepIndex,
    stationarySeconds,
  });

  // Keep map camera smoothly centered on the active turn (Google Maps-style navigation follow)
  const onFocusStepRef = useRef(onFocusStep);
  onFocusStepRef.current = onFocusStep;
  useEffect(() => {
    const pos =
      guidance.lookAheadLocation ??
      resolveStepCoordinate(cleanSteps, guidance.activeStepIndex, route.geometry) ??
      destination.position;
    onFocusStepRef.current?.({
      position: pos,
      heading: guidance.lookAheadHeading,
      label: guidance.activeStep?.instruction || destination.label,
    });
  }, [guidance.activeStepIndex, cleanSteps.length, destination.label, destination.position.lat, destination.position.lng]);

  // Sync automatic forward step progression when GPS advances past a turn
  useEffect(() => {
    if (guidance.activeStepIndex > manualStepIndex) {
      setManualStepIndex(guidance.activeStepIndex);
    }
  }, [guidance.activeStepIndex, manualStepIndex]);

  // Automatic off-route rerouting with 30s cooldown & Valhalla /trace_route GPS map-matching guard
  useEffect(() => {
    const nowMs = Date.now();
    if (
      shouldAutoReroute({
        isOffRoute: guidance.isOffRoute,
        hasArrived: guidance.hasArrived,
        gpsTrackingActive: gpsStatus === 'tracking',
        lastRerouteAtMs: lastRerouteAtRef.current,
        nowMs,
        cooldownMs: 30_000,
      })
    ) {
      let cancelled = false;
      let hideTimer: number | null = null;
      lastRerouteAtRef.current = nowMs;
      const trail = [...recentGpsTrailRef.current];
      void commuterApi.traceRoutePoints(trail).then((traced) => {
        if (cancelled) return;
        const effectivePos =
          traced.matched && traced.snappedPoints.length > 0
            ? traced.snappedPoints[traced.snappedPoints.length - 1]
            : livePos;
        if (traced.matched && route.geometry.length >= 2) {
          const snappedDrift = distanceToPolylineMetres(effectivePos, route.geometry).toNumber();
          if (snappedDrift <= 120) {
            return;
          }
        }
        setReroutingNotice('Off route detected (> 90 m) — recalculating walking route...');
        onRerouteRef.current(effectivePos);
        hideTimer = window.setTimeout(() => setReroutingNotice(null), 5000);
      });
      return () => {
        cancelled = true;
        if (hideTimer !== null) window.clearTimeout(hideTimer);
      };
    }
  }, [guidance.isOffRoute, guidance.hasArrived, gpsStatus, livePos.lat, livePos.lng, route.geometry]);

  // Eyes-Free Voice Turn-by-Turn Navigation (Web Speech Synthesis)
  useEffect(() => {
    if (!voiceNavEnabled || !speechSynthSupported) return;
    const stepText = guidance.activeStep?.instruction || `Head toward ${destination.label}`;
    const speakKey = guidance.hasArrived
      ? 'arrived'
      : `${guidance.activeStepIndex}:${stepText}`;
    if (lastSpokenStepKeyRef.current === speakKey) return;
    lastSpokenStepKeyRef.current = speakKey;

    const spoken = formatVoiceTurnInstruction({
      instruction: stepText,
      distanceMetres: guidance.distanceToStepEndMetres,
      hasArrived: guidance.hasArrived,
      destinationLabel: destination.label,
      lang,
    });
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(spoken);
      utter.lang = lang === 'ta' ? 'ta-IN' : 'en-IN';
      utter.rate = 0.98;
      window.speechSynthesis.speak(utter);
    } catch {
      // Speech synthesis failed silently
    }
  }, [
    voiceNavEnabled,
    speechSynthSupported,
    guidance.activeStepIndex,
    guidance.activeStep?.instruction,
    guidance.hasArrived,
    guidance.distanceToStepEndMetres,
    destination.label,
    lang,
  ]);

  useEffect(() => {
    return () => {
      if (speechSynthSupported) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore
        }
      }
    };
  }, [speechSynthSupported]);

  // Trigger 60s Check-In Countdown helper
  const launchCheckInCountdown = useCallback(
    (reason: 'prolonged_stop' | 'voice_sos' | 'manual_checkin') => {
      setCheckInReason(reason);
      setCheckInSecondsLeft(60);
      setServerSmsNote(null);
      serverSmsDispatchedRef.current = false;
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([220, 120, 220, 120, 320]);
      }
      playCheckInChime();
    },
    [],
  );

  // Trigger check-in automatically on prolonged 4+ min stationary stop
  useEffect(() => {
    if (
      guidance.isProlongedStop &&
      !guidance.hasArrived &&
      !checkInReason &&
      Date.now() - prolongedPromptDismissedAtRef.current > 180_000
    ) {
      launchCheckInCountdown('prolonged_stop');
    }
  }, [guidance.isProlongedStop, guidance.hasArrived, checkInReason, launchCheckInCountdown]);

  // Hands-Free Voice SOS Phrase Detection (Web Speech Recognition -> matchVoiceEmergencyCommand)
  useEffect(() => {
    if (!voiceSosEnabled || !speechRecSupported) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore
        }
        recognitionRef.current = null;
      }
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;

    let active = true;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = lang === 'ta' ? 'ta-IN' : 'en-IN';

    rec.onresult = (event) => {
      for (let i = 0; i < event.results.length; i += 1) {
        const transcript = event.results[i]?.[0]?.transcript ?? '';
        const match = matchVoiceEmergencyCommand(transcript, 'help me now');
        if (match.matched) {
          setVoiceSosHeard(`Heard "${match.matchedKeyword}" — Check-In SOS started`);
          launchCheckInCountdown('voice_sos');
          break;
        }
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        setVoiceSosEnabled(false);
        setVoiceSosHeard('Microphone permission denied — enable mic to use Voice SOS.');
      }
    };

    rec.onend = () => {
      if (active) {
        try {
          rec.start();
        } catch {
          // Ignore restart errors
        }
      }
    };

    try {
      rec.start();
      recognitionRef.current = rec;
    } catch {
      setVoiceSosEnabled(false);
    }

    return () => {
      active = false;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    };
  }, [voiceSosEnabled, speechRecSupported, lang, launchCheckInCountdown]);

  // Create real-time Firestore Guardian Tracking Session automatically for verified signed-in walkers
  useEffect(() => {
    if (!user?.uid || !user.emailVerified || guardianSession) return;
    let cancelled = false;
    createGuardianSession({
      walkerLabel: user.displayName?.split(' ')[0] || 'Chennai Commuter',
      originLabel: origin.label,
      destinationLabel: destination.label,
      currentLat: livePos.lat,
      currentLng: livePos.lng,
      destinationLat: destination.position.lat,
      destinationLng: destination.position.lng,
      remainingMetres: Number(guidance.remainingDistanceMetres) || 0,
      etaMinutes: guidance.remainingMinutes,
      currentStep: guidance.activeStep?.instruction || `Head toward ${destination.label}`,
      routePath: route.geometry,
      ttlHours: 2,
    })
      .then((created) => {
        if (!cancelled) {
          setGuardianSession(created);
          lastHeartbeatAtRef.current = Date.now();
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGuardianStatusNote('Live tracking link unavailable offline — coordinate share ready.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid, user?.emailVerified]);

  // Debounced/throttled live GPS heartbeat to Firestore (>= 6s interval)
  useEffect(() => {
    if (!guardianSession?.token) return;
    const nowMs = Date.now();
    if (nowMs - lastHeartbeatAtRef.current < 6000) return;
    lastHeartbeatAtRef.current = nowMs;
    void updateGuardianHeartbeat(guardianSession.token, {
      currentLat: livePos.lat,
      currentLng: livePos.lng,
      remainingMetres: Number(guidance.remainingDistanceMetres) || 0,
      etaMinutes: guidance.remainingMinutes,
      currentStep: guidance.activeStep?.instruction || `Head toward ${destination.label}`,
      routePath: route.geometry,
    }).catch(() => {});
  }, [
    guardianSession?.token,
    livePos.lat,
    livePos.lng,
    guidance.activeStepIndex,
    route.geometry.length,
  ]);

  const guardianTrackingUrl = useMemo(() => {
    if (!guardianSession?.token || typeof window === 'undefined') return null;
    return buildGuardianTrackingUrl(
      window.location.origin + window.location.pathname,
      guardianSession.token,
    );
  }, [guardianSession?.token]);

  const emergencyAlertMessage = useMemo(
    () =>
      buildEmergencyAlertMessage({
        walkerLabel: user?.displayName?.split(' ')[0] || 'Chennai Commuter',
        originLabel: origin.label,
        destinationLabel: destination.label,
        coordinates: livePos,
        guardianTrackingUrl,
        reason: checkInReason ?? 'manual_checkin',
      }),
    [
      user?.displayName,
      origin.label,
      destination.label,
      livePos.lat,
      livePos.lng,
      guardianTrackingUrl,
      checkInReason,
    ],
  );

  const whatsAppUrl = useMemo(
    () => buildWhatsAppAlertUrl(emergencyContactPhone, emergencyAlertMessage),
    [emergencyContactPhone, emergencyAlertMessage],
  );
  const smsUrl = useMemo(
    () => buildSmsAlertUrl(emergencyContactPhone, emergencyAlertMessage),
    [emergencyContactPhone, emergencyAlertMessage],
  );

  // 60-second Check-In Countdown ticker + optional server-sent SMS escalation at 0s
  useEffect(() => {
    if (!checkInReason) return;
    const id = window.setInterval(() => {
      setCheckInSecondsLeft((prev) => {
        if (prev <= 1) {
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [checkInReason]);

  useEffect(() => {
    if (!checkInReason || checkInSecondsLeft > 0 || serverSmsDispatchedRef.current) return;
    serverSmsDispatchedRef.current = true;

    // 1. Mark Guardian Tracking Session as SOS Alert in real time
    if (guardianSession?.token) {
      void finishGuardianSession(guardianSession.token, 'sos_alert', {
        currentLat: livePos.lat,
        currentLng: livePos.lng,
        remainingMetres: Number(guidance.remainingDistanceMetres) || 0,
        etaMinutes: guidance.remainingMinutes,
        currentStep: 'SOS ALERT — Unanswered Check-In',
        currentExpiresAt: guardianSession.expiresAt,
      }).catch(() => {});
    }

    // 2. Attempt real server-sent SMS alert if Twilio/MSG91 is configured on the server
    if (emergencyContactPhone.trim().length >= 8) {
      Promise.resolve(user?.getIdToken().catch(() => undefined))
        .then((idToken) => {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (idToken) headers.Authorization = `Bearer ${idToken}`;
          return fetch('/api/v1/sos/notify', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              recipientPhone: emergencyContactPhone.trim(),
              walkerLabel: user?.displayName?.split(' ')[0] || 'Chennai Commuter',
              reason: checkInReason,
              coordinates: livePos,
              trackingUrl: guardianTrackingUrl ?? undefined,
              destinationLabel: destination.label,
            }),
          });
        })
        .then((r) => r.json())
        .then((data: { dispatched?: boolean; configured?: boolean; provider?: string; message?: string }) => {
          if (data.dispatched) {
            setServerSmsNote(
              `Automated SMS sent to ${emergencyContactName || 'your emergency contact'} via ${data.provider}.`,
            );
          } else if (data.configured === false) {
            setServerSmsNote(
              'Tap WhatsApp or SMS below to send your live GPS & guardian link immediately.',
            );
          } else {
            setServerSmsNote(data.message || 'Tap WhatsApp or SMS below to notify your contact.');
          }
        })
        .catch(() => {
          setServerSmsNote('Tap WhatsApp or SMS below to send your alert right away.');
        });
    } else {
      setServerSmsNote('No emergency phone saved in Profile — tap WhatsApp, SMS, or Call 112 below.');
    }
  }, [
    checkInReason,
    checkInSecondsLeft,
    guardianSession,
    emergencyContactPhone,
    emergencyContactName,
    livePos,
    guidance.remainingDistanceMetres,
    guidance.remainingMinutes,
    guardianTrackingUrl,
    destination.label,
    user?.displayName,
  ]);

  const totalSteps = cleanSteps.length;
  const activeStep = guidance.activeStep;
  const activeKind = guidance.hasArrived
    ? 'arrive'
    : getManeuverKind(activeStep?.instruction || '', activeStep?.maneuver);
  const etaClockLabel = new Date(Date.now() + guidance.remainingMinutes * 60_000).toLocaleTimeString(
    [],
    { hour: 'numeric', minute: '2-digit' },
  );

  const handlePreviewCurrentTurn = () => {
    const pos =
      guidance.lookAheadLocation ??
      resolveStepCoordinate(cleanSteps, guidance.activeStepIndex, route.geometry) ??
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

  const handleShareGuardianLink = async () => {
    const fallbackPinUrl = `https://www.openstreetmap.org/?mlat=${livePos.lat.toFixed(6)}&mlon=${livePos.lng.toFixed(6)}#map=17/${livePos.lat.toFixed(6)}/${livePos.lng.toFixed(6)}`;
    const shareUrl = guardianTrackingUrl ?? fallbackPinUrl;
    const text = guardianTrackingUrl
      ? `Track my live walk from ${origin.label} to ${destination.label} (~${guidance.remainingMinutes} min left) on Nightmaps Chennai: ${shareUrl}`
      : `I'm walking from ${origin.label} to ${destination.label} (~${guidance.remainingMinutes} min left) on Nightmaps Chennai. Current GPS pin: ${shareUrl}`;

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: 'Nightmaps Live Guardian Link', text, url: shareUrl });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    const ok = await copyTextWithFallback(shareUrl);
    if (ok) {
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2600);
    }
  };

  const handleConfirmArrivedSafe = async () => {
    if (guardianSession?.token) {
      await finishGuardianSession(guardianSession.token, 'arrived_safe', {
        currentLat: livePos.lat,
        currentLng: livePos.lng,
        remainingMetres: 0,
        etaMinutes: 0,
        currentStep: 'Arrived safe at destination',
        currentExpiresAt: guardianSession.expiresAt,
      }).catch(() => {});
    }
    onArrivedSafe();
  };

  const handleImOkay = () => {
    setCheckInReason(null);
    setCheckInSecondsLeft(60);
    setServerSmsNote(null);
    lastMoveAtRef.current = Date.now();
    prolongedPromptDismissedAtRef.current = Date.now();
    setStationarySeconds(0);
  };

  const handleManualReroute = () => {
    lastRerouteAtRef.current = Date.now();
    setReroutingNotice('Recalculating fresh walking route from your current position...');
    onRerouteRef.current(livePos);
    window.setTimeout(() => setReroutingNotice(null), 4000);
  };

  return (
    <>
      {/* 1. Compact Google Maps-style Top Maneuver Banner + Auto-Flowing Right Action Rail */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 md:left-4 md:right-4 z-[520] flex flex-col gap-2.5 md:block">
      <section
        aria-label="Live walking guidance"
        data-testid="live-walk-hud"
        className="pointer-events-auto w-full md:w-[396px] rounded-2xl overflow-hidden gmap-shadow-lg text-white"
      >
        <div className="bg-[#004F54] px-3.5 py-3 flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#007B83] flex items-center justify-center shrink-0">
            <TurnArrowIcon kind={activeKind} className="w-6 h-6 text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[19px] font-bold leading-tight tabular-nums">
              {guidance.hasArrived
                ? `Arrived`
                : formatDist(guidance.distanceToStepEndMetres)}
            </div>
            <div className="text-[13px] font-medium text-[#E5F7F8] leading-snug line-clamp-2">
              {guidance.hasArrived
                ? `Near ${destination.label}`
                : activeStep?.instruction || `Head toward ${destination.label}`}
            </div>
          </div>
          {totalSteps > 1 && (
            <div className="flex flex-col gap-1 shrink-0">
              <button
                type="button"
                disabled={guidance.activeStepIndex >= totalSteps - 1}
                onClick={() => setManualStepIndex(Math.min(totalSteps - 1, guidance.activeStepIndex + 1))}
                aria-label="Next walking step"
                className="w-7 h-7 rounded-lg bg-white/12 hover:bg-white/22 disabled:opacity-35 flex items-center justify-center"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={guidance.activeStepIndex <= 0}
                onClick={() => setManualStepIndex(Math.max(0, guidance.activeStepIndex - 1))}
                aria-label="Previous walking step"
                className="w-7 h-7 rounded-lg bg-white/12 hover:bg-white/22 disabled:opacity-35 flex items-center justify-center"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <div className="bg-[#003B3F] px-3.5 py-1.5 flex items-center justify-between gap-2 text-[11.5px] text-[#B9E8EC]">
          <span className="truncate inline-flex items-center gap-1.5 min-w-0">
            <Compass className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {guidance.nextStep
                ? `Then: ${guidance.nextStep.instruction}`
                : `Toward ${destination.label}`}
            </span>
          </span>
          <span className="tabular-nums shrink-0 text-white/80">
            {totalSteps > 0 ? `${guidance.activeStepIndex + 1}/${totalSteps}` : 'Live'}
            {gpsStatus === 'tracking' ? ' · GPS' : ' · Preview'}
            {wakeLockActive ? ' · Awake' : ''}
          </span>
        </div>

        {(reroutingNotice || guidance.isOffRoute) && (
          <div className="px-3.5 py-2 bg-[#FEF7E0] text-[#7A4100] text-xs font-semibold flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {reroutingNotice || `Off route (${formatDist(guidance.offRouteMetres)})`}
              </span>
            </span>
            <button
              type="button"
              onClick={handleManualReroute}
              className="shrink-0 h-6 px-2.5 rounded-full bg-[#7A4100] text-white text-[11px] font-semibold inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              Reroute
            </button>
          </div>
        )}

        {checkInReason && (
          <div
            role="alertdialog"
            aria-label="Safety check-in countdown"
            data-testid="hud-checkin-countdown"
            className="px-3.5 py-3 bg-[#FCE8E6] text-[#7A120D] space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-bold flex items-center gap-1.5">
                  <BellRing className="w-4 h-4 text-[#D93025] animate-bounce" />
                  {checkInSecondsLeft > 0
                    ? `Check-in: ${checkInSecondsLeft}s left`
                    : 'Send SOS Alert Now'}
                </div>
                <p className="text-[11px] text-[#7A120D]/85 mt-0.5">
                  {checkInReason === 'prolonged_stop'
                    ? 'Stationary for 4+ minutes.'
                    : checkInReason === 'voice_sos'
                      ? 'Emergency voice phrase detected.'
                      : 'Safety countdown active.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleImOkay}
                data-testid="hud-im-okay-btn"
                className="h-8 px-3 rounded-full bg-[#146C2E] text-white text-xs font-bold shrink-0"
              >
                I'm Okay
              </button>
            </div>
            {serverSmsNote && (
              <div className="text-[11px] font-medium bg-white/80 rounded-lg px-2.5 py-1.5 text-[#5F2120]">
                {serverSmsNote}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              <a
                href={whatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="hud-whatsapp-alert-link"
                className="h-8 px-3 rounded-full bg-[#128C7E] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                WhatsApp
              </a>
              <a
                href={smsUrl}
                data-testid="hud-sms-alert-link"
                className="h-8 px-3 rounded-full bg-[#1F1F1F] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                SMS
              </a>
              <a
                href="tel:112"
                className="h-8 px-3 rounded-full bg-[#D93025] text-white text-xs font-bold inline-flex items-center gap-1"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                112
              </a>
            </div>
          </div>
        )}
      </section>

      {/* 2. Minimal Right-Side Action Rail (flows cleanly below banner on mobile; below utility bar on desktop) */}
      <div className="pointer-events-auto self-end md:absolute md:right-0 md:top-[48px] flex flex-col gap-2">
        {speechSynthSupported && (
          <button
            type="button"
            onClick={() => {
              setVoiceNavEnabled((prev) => {
                const next = !prev;
                if (!next) {
                  try {
                    window.speechSynthesis.cancel();
                  } catch {
                    // Ignore
                  }
                } else {
                  lastSpokenStepKeyRef.current = '';
                }
                return next;
              });
            }}
            aria-pressed={voiceNavEnabled}
            aria-label={voiceNavEnabled ? 'Mute voice guidance' : 'Enable voice guidance'}
            data-testid="hud-voice-nav-btn"
            className={`w-11 h-11 rounded-full gmap-shadow flex items-center justify-center transition-colors ${
              voiceNavEnabled
                ? 'bg-[#007B83] text-white'
                : 'bg-white dark:bg-[#1F2022] text-[#1F1F1F] dark:text-[#E8EAED]'
            }`}
          >
            {voiceNavEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
          </button>
        )}
        <button
          type="button"
          onClick={handlePreviewCurrentTurn}
          aria-label="Preview current turn"
          data-testid="hud-streetview-btn"
          className="w-11 h-11 rounded-full bg-white dark:bg-[#1F2022] text-[#007B83] dark:text-[#56C8D0] gmap-shadow flex items-center justify-center"
        >
          <Eye className="w-5 h-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onOpenSos}
          aria-label="Emergency SOS"
          className="w-11 h-11 rounded-full bg-[#D93025] hover:bg-[#B31412] text-white gmap-shadow flex items-center justify-center font-bold text-[11px]"
        >
          SOS
        </button>
      </div>
      </div>

      {/* 3. Compact Bottom ETA Bar + Expandable Steps & Safety Drawer */}
      <div className="absolute left-0 right-0 bottom-0 md:left-4 md:right-auto md:bottom-4 md:w-[396px] z-[520] rounded-t-3xl md:rounded-2xl bg-white dark:bg-[#16191D] border-t md:border border-[#E2E8EC] dark:border-[#2A3036] gmap-shadow-lg overflow-hidden text-[#1F1F1F] dark:text-[#F1F3F4]">
        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setDrawerOpen((p) => !p)}
            aria-expanded={drawerOpen}
            className="min-w-0 flex-1 text-left flex items-center gap-2.5"
          >
            <div className="min-w-0">
              <div className="text-[18px] font-bold leading-tight tabular-nums text-[#007B83] dark:text-[#56C8D0]">
                {guidance.hasArrived ? 'Arrived' : `${guidance.remainingMinutes} min`}
                {!guidance.hasArrived && (
                  <span className="ml-2 text-xs font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                    {formatDist(guidance.remainingDistanceMetres)} · {etaClockLabel}
                  </span>
                )}
              </div>
              <div className="text-[11.5px] text-[#5E6368] dark:text-[#9AA0A6] truncate">
                {destination.label}
                {guardianTrackingUrl ? ' · Live link active' : ''}
              </div>
            </div>
            {drawerOpen ? (
              <ChevronDown className="w-4 h-4 text-[#5E6368] shrink-0" />
            ) : (
              <ChevronUp className="w-4 h-4 text-[#5E6368] shrink-0" />
            )}
          </button>
          <button
            type="button"
            onClick={onStopHud}
            aria-label="Exit live walking guidance"
            className="h-9 px-3.5 rounded-full bg-[#F2F5F7] hover:bg-[#E3E8EC] dark:bg-[#24292F] text-xs font-semibold inline-flex items-center gap-1 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>Exit</span>
          </button>
        </div>

        {drawerOpen && (
          <div className="px-4 pb-4 pt-2 border-t border-[#E2E8EC] dark:border-[#2A3036] space-y-3 max-h-[48dvh] overflow-y-auto">
            {/* Safety Actions Row */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => void handleShareGuardianLink()}
                data-testid="hud-share-guardian-btn"
                className="h-8 px-3 rounded-full bg-[#D3F0F4] dark:bg-[#1E3B3F] text-[#004F54] dark:text-[#8CE0E5] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>{shareCopied ? 'Copied' : guardianTrackingUrl ? 'Share live link' : 'Share pin'}</span>
              </button>
              {speechRecSupported && (
                <button
                  type="button"
                  onClick={() => {
                    setVoiceSosHeard(null);
                    setVoiceSosEnabled((prev) => !prev);
                  }}
                  aria-pressed={voiceSosEnabled}
                  data-testid="hud-voice-sos-btn"
                  className={`h-8 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 ${
                    voiceSosEnabled
                      ? 'bg-[#FCE8E6] text-[#A50E0E]'
                      : 'bg-[#F2F5F7] dark:bg-[#24292F] text-[#1F1F1F] dark:text-[#E8EAED]'
                  }`}
                >
                  {voiceSosEnabled ? <Mic className="w-3.5 h-3.5 animate-pulse" /> : <MicOff className="w-3.5 h-3.5" />}
                  <span>{voiceSosEnabled ? 'Listening SOS' : 'Voice SOS'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => launchCheckInCountdown('manual_checkin')}
                data-testid="hud-checkin-btn"
                className="h-8 px-3 rounded-full bg-[#F2F5F7] dark:bg-[#24292F] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <BellRing className="w-3.5 h-3.5 text-[#007B83]" />
                <span>Check-in</span>
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmArrivedSafe()}
                className="h-8 px-3 rounded-full bg-[#007B83] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Arrived safe</span>
              </button>
            </div>

            {voiceSosHeard && (
              <div className="text-[11px] bg-[#FEF7E0] text-[#7A4100] rounded-lg px-2.5 py-1.5">
                {voiceSosHeard}
              </div>
            )}
            {guardianStatusNote && (
              <div className="text-[11px] text-[#5E6368] dark:text-[#9AA0A6] flex items-center gap-1">
                <Radio className="w-3 h-3 text-[#007B83]" />
                <span>{guardianStatusNote}</span>
                {guardianTrackingUrl && <Link2 className="w-3 h-3 text-[#007B83]" />}
              </div>
            )}

            {/* Turn-by-Turn Steps List */}
            {cleanSteps.length > 0 && (
              <ol className="divide-y divide-[#F0F3F5] dark:divide-[#24292F]">
                {cleanSteps.map((step, i) => {
                  const isCurrent = i === guidance.activeStepIndex;
                  const kind = getManeuverKind(step.instruction, step.maneuver);
                  return (
                    <li key={i}>
                      <button
                        type="button"
                        onClick={() => {
                          setManualStepIndex(i);
                          setDrawerOpen(false);
                        }}
                        className={`w-full py-2.5 flex items-start gap-2.5 text-left text-xs ${
                          isCurrent
                            ? 'text-[#004F54] dark:text-[#8CE0E5] font-semibold'
                            : 'text-[#3C4043] dark:text-[#D2D5D9]'
                        }`}
                      >
                        <TurnArrowIcon
                          kind={kind}
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            isCurrent ? 'text-[#007B83] dark:text-[#56C8D0]' : 'text-[#80868B]'
                          }`}
                        />
                        <span className="flex-1 min-w-0">
                          <span className="block leading-snug">{step.instruction}</span>
                          {step.barrierWarning && (
                            <span className="block text-[11px] text-[#B06000] dark:text-[#FDD663]">
                              {step.barrierWarning}
                            </span>
                          )}
                        </span>
                        <span className="text-[11px] tabular-nums text-[#5E6368] dark:text-[#9AA0A6] shrink-0">
                          {formatDist(step.distanceMetres)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        )}
      </div>
    </>
  );
};
