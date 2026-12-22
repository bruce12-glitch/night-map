import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Banknote,
  ChevronLeft,
  ChevronRight,
  Compass,
  Globe,
  Home,
  LocateFixed,
  Map as MapIcon,
  Moon,
  Navigation,
  PhoneCall,
  Pill,
  PlusCircle,
  Shield,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  Sun,
  TrainFront,
  UserCircle2,
  Utensils,
} from 'lucide-react';
import {
  findHomePlace,
  haversineMetres,
  resolveAutoTheme,
  upsertHomePlace,
  type CommuterRouteChoice,
  type CommuterRouteRecommendation,
  type NearbyInfrastructurePoint,
  type WeatherAdvisory,
} from './domain/commuterRouting';
import {
  coalesceRouteSteps,
  computeBearingDegrees,
  parseGuardianTrackParam,
  resolveStepCoordinate,
} from './domain/liveWalkGuidance';
import {
  filterActiveCommunityReports,
  matchVerifiedReportsToPolyline,
} from './domain/routeEnrichment';
import { buildRouteShareUrl, parseSharedUrlParams } from './domain/shareLinks';
import type { LatLng } from './domain/types';
import { t, type Lang } from './i18n/translations';
import { copyTextWithFallback } from './lib/clipboard';
import {
  commuterApi,
  type NearbyExplorerCategory,
  type UnifiedPlaceResult,
} from './lib/commuterApi';
import {
  checkIsModerator,
  formatUserFacingError,
  isBootstrappedModerator,
  signInWithGoogle,
  signOutUser,
  subscribeAuth,
  testConnection,
} from './lib/firebase';
import {
  createSavedPlace,
  ensureUserProfile,
  listSavedPlaces,
  listVerifiedCommunityReports,
  loadPrivateContact,
  removeSavedPlace,
  savePrivateContact,
  updateUserPreferences,
  type CommunityReportDoc,
  type LanguageCode,
  type SavedPlaceCategory,
  type SavedPlaceDoc,
  type ThemePreference,
} from './lib/firestoreService';
import { isWebGLSupported } from './domain/vectorMapStyle';
import { useGoogleWalkingRoutes } from './hooks/useGoogleWalkingRoutes';
import { AskMapsDrawer, type AskMapsPlaceContext } from './components/AskMapsDrawer';
import { CommuterMap } from './components/CommuterMap';
import { ExploreDirectionsPanel } from './components/ExploreDirectionsPanel';
import { GoogleCommuterMap } from './components/GoogleCommuterMap';
import { LiveWalkHud } from './components/LiveWalkHud';
import { LocationSearchBar, type SelectedLocation } from './components/LocationSearchBar';
import { NearbyPlacesDrawer } from './components/NearbyPlacesDrawer';
import { OfflineIndicator } from './components/PWAInstallButton';
import { PlaceDetailsCard } from './components/PlaceDetailsCard';
import { RouteBottomSheet } from './components/RouteBottomSheet';
import { StreetViewModal, type StreetViewTarget } from './components/StreetViewModal';

const ContributeView = lazy(() =>
  import('./components/ContributeView').then((m) => ({ default: m.ContributeView })),
);
const MapLibreCommuterMap = lazy(() =>
  import('./components/MapLibreCommuterMap').then((m) => ({ default: m.MapLibreCommuterMap })),
);
const JourneysView = lazy(() =>
  import('./components/JourneysView').then((m) => ({ default: m.JourneysView })),
);
const SafetyView = lazy(() =>
  import('./components/SafetyView').then((m) => ({ default: m.SafetyView })),
);
const ProfileView = lazy(() =>
  import('./components/ProfileView').then((m) => ({ default: m.ProfileView })),
);
const EmergencyModal = lazy(() =>
  import('./components/EmergencyModal').then((m) => ({ default: m.EmergencyModal })),
);
const SetHomeModal = lazy(() =>
  import('./components/SetHomeModal').then((m) => ({ default: m.SetHomeModal })),
);
const GuardianTrackerView = lazy(() =>
  import('./components/GuardianTrackerView').then((m) => ({ default: m.GuardianTrackerView })),
);

type PrimaryTab = 'explore' | 'contribute' | 'journeys' | 'safety' | 'profile';

const DEFAULT_ORIGIN: SelectedLocation = {
  label: 'Anna University Main Gate',
  subtitle: 'Guindy · Sardar Patel Rd',
  position: { lat: 13.0111, lng: 80.2358 },
};

const DEFAULT_DESTINATION: SelectedLocation = {
  label: 'Guindy Metro Station',
  subtitle: 'CMRL Blue Line & Suburban Rail',
  position: { lat: 13.0091, lng: 80.2131 },
};

const LOCAL_SAVED_KEY = 'nightmaps_local_saved_places_v1';
const LOCAL_CONTACT_KEY = 'nightmaps_local_contact_v1';

function loadLocalSavedPlaces(): SavedPlaceDoc[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_SAVED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadLocalContact(): { name: string; phone: string } {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LOCAL_CONTACT_KEY) || '{}');
    return {
      name: typeof parsed.name === 'string' ? parsed.name : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
    };
  } catch {
    return { name: '', phone: '' };
  }
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : true,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = () => setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

const GOOGLE_MAPS_API_KEY =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';

/**
 * Headless bridge mounted strictly inside <APIProvider> to compute modern Google Routes API
 * walking directions without invoking useMapsLibrary outside APIProvider.
 */
function GoogleRoutesBridge({
  origin,
  destination,
  preferStepFree,
  infrastructure,
  verifiedReports,
  osmReferenceRoutes,
  onUpdate,
}: {
  origin: LatLng;
  destination: LatLng;
  preferStepFree: boolean;
  infrastructure: NearbyInfrastructurePoint[];
  verifiedReports: CommunityReportDoc[];
  osmReferenceRoutes: CommuterRouteRecommendation[];
  onUpdate: (state: {
    routes: CommuterRouteRecommendation[] | null;
    loading: boolean;
    error: string | null;
  }) => void;
}) {
  const result = useGoogleWalkingRoutes({
    origin,
    destination,
    preferStepFree,
    enabled: true,
    infrastructure,
    verifiedReports,
    osmReferenceRoutes,
  });

  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  useEffect(() => {
    onUpdateRef.current({
      routes: result.routes,
      loading: result.loading,
      error: result.error,
    });
  }, [result.routes, result.loading, result.error]);

  return null;
}

export default function App() {
  const [guardianTrackToken, setGuardianTrackToken] = useState<string | null>(() =>
    typeof window !== 'undefined' ? parseGuardianTrackParam(window.location.search) : null,
  );
  const isDesktop = useIsDesktop();
  const [activeTab, setActiveTab] = useState<PrimaryTab>('explore');
  const [desktopPanelOpen, setDesktopPanelOpen] = useState(true);
  const [journeysSubTab, setJourneysSubTab] = useState<'live' | 'ride'>('live');
  const [sosOpen, setSosOpen] = useState(false);
  const [setHomeOpen, setSetHomeOpen] = useState(false);

  // Google Maps Platform dual-engine state & Case A demo-key quota defense
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(
    () =>
      typeof window !== 'undefined' &&
      Boolean((window as unknown as { __gmpQuotaExceeded?: boolean }).__gmpQuotaExceeded),
  );
  const [preferOfflineOsm, setPreferOfflineOsm] = useState(false);
  const [mapLibreFallbackToLeaflet, setMapLibreFallbackToLeaflet] = useState(
    () => (import.meta.env.VITE_MAP_ENGINE as string | undefined)?.trim().toLowerCase() === 'leaflet' || !isWebGLSupported(),
  );
  const [googleRouteState, setGoogleRouteState] = useState<{
    routes: CommuterRouteRecommendation[] | null;
    loading: boolean;
    error: string | null;
  }>({ routes: null, loading: false, error: null });

  // Ask Maps Q&A, Street View 360 modal, and Live Walking Guidance HUD
  const [askMapsOpen, setAskMapsOpen] = useState(false);
  const [askMapsPlaceContext, setAskMapsPlaceContext] = useState<AskMapsPlaceContext | null>(null);
  const [streetViewTarget, setStreetViewTarget] = useState<StreetViewTarget | null>(null);
  const [liveWalkHudActive, setLiveWalkHudActive] = useState(false);
  const [hudFocusStep, setHudFocusStep] = useState<{
    position: LatLng;
    heading?: number;
    label?: string;
    seq: number;
  } | null>(null);

  const useGoogleMaps = Boolean(GOOGLE_MAPS_API_KEY) && !gmpQuotaExceeded && !preferOfflineOsm;

  useEffect(() => {
    const onQuotaExceeded = () => {
      setGmpQuotaExceeded(true);
      setGoogleRouteState({ routes: null, loading: false, error: null });
      // Strict ToS isolation: clear any Google Places item before switching to Leaflet/OSM fallback
      setSelectedPlace((prev) => (prev?.id.startsWith('gplace-') ? null : prev));
    };
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Quick map category pin toggles (synced between floating Google Maps chips & Map Layers drawer)
  const [showPolice, setShowPolice] = useState(true);
  const [showHospitals, setShowHospitals] = useState(true);
  const [showPharmacies, setShowPharmacies] = useState(false);

  // Language (English / Tamil)
  const [lang, setLang] = useState<Lang>(() => {
    try {
      return window.localStorage.getItem('nightmaps_lang') === 'ta' ? 'ta' : 'en';
    } catch {
      return 'en';
    }
  });

  // Daylight template default + Automatic time-of-day & Night toggle
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => {
    try {
      const saved = window.localStorage.getItem('nightmaps_theme_pref');
      if (saved === 'dark' || saved === 'light' || saved === 'auto') return saved;
    } catch {
      // Ignore
    }
    return 'light';
  });
  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>(() =>
    themePreference === 'auto' ? resolveAutoTheme() : themePreference,
  );

  // Firebase Auth state (Zero demo personas)
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [isModerator, setIsModerator] = useState(false);

  // Saved destinations (including Home) & emergency contact
  const [savedPlaces, setSavedPlaces] = useState<SavedPlaceDoc[]>(() => loadLocalSavedPlaces());
  const homePlace = useMemo(() => findHomePlace(savedPlaces), [savedPlaces]);

  const [emergencyContactName, setEmergencyContactName] = useState<string>(
    () => loadLocalContact().name,
  );
  const [emergencyContactPhone, setEmergencyContactPhone] = useState<string>(
    () => loadLocalContact().phone,
  );
  const gpsNoticeTimerRef = useRef<number | null>(null);

  // Map, Current Location & Routing state
  const [origin, setOrigin] = useState<SelectedLocation>(DEFAULT_ORIGIN);
  const [destination, setDestination] = useState<SelectedLocation>(DEFAULT_DESTINATION);
  const [preferStepFree, setPreferStepFree] = useState(false);
  const [userGps, setUserGps] = useState<LatLng | null>(null);
  const [userGpsAccuracy, setUserGpsAccuracy] = useState<number | null>(null);
  const [gpsFocusSeq, setGpsFocusSeq] = useState(0);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);

  // Nearby Places Explorer & Place Details state
  const [mapCenter, setMapCenter] = useState<LatLng>({ lat: 13.0111, lng: 80.2358 });
  const [nearbyCategory, setNearbyCategory] = useState<NearbyExplorerCategory | null>(null);
  const [nearbyAnchor, setNearbyAnchor] = useState<LatLng | null>(null);
  const [nearbyPlaces, setNearbyPlaces] = useState<UnifiedPlaceResult[]>([]);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState<UnifiedPlaceResult | null>(null);

  const [routes, setRoutes] = useState<CommuterRouteRecommendation[]>([]);
  const [selectedChoice, setSelectedChoice] = useState<CommuterRouteChoice>('balanced');
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [fromOfflineCache, setFromOfflineCache] = useState(false);

  const [weather, setWeather] = useState<WeatherAdvisory | null>(null);
  const [infrastructure, setInfrastructure] = useState<NearbyInfrastructurePoint[]>([]);
  const [nearbyHelp, setNearbyHelp] = useState<
    Array<NearbyInfrastructurePoint & { distanceMetres: string }>
  >([]);
  const [verifiedReports, setVerifiedReports] = useState<CommunityReportDoc[]>([]);

  // Restore shared Place or Route deep-link from URL query params on initial mount
  useEffect(() => {
    const parsed = parseSharedUrlParams(window.location.search);
    if (!parsed) return;
    if (parsed.kind === 'place') {
      const p = parsed.place;
      const validCat = (
        ['saved', 'transit', 'landmark', 'hospital', 'pharmacy', 'police', 'campus', 'atm', 'food', 'hostel', 'open_24h', 'osm_place'] as const
      ).find((c) => c === p.category) ?? 'landmark';
      setSelectedPlace({
        id: `shared-${p.lat.toFixed(5)}-${p.lng.toFixed(5)}`,
        name: p.name,
        subtitle: p.address || 'Shared Chennai location',
        address: p.address,
        phone: p.phone,
        openHours: p.openHours,
        category: validCat,
        lat: p.lat,
        lng: p.lng,
        provenance: {
          source: 'Shared Nightmaps link',
          lastVerifiedUtc: new Date().toISOString(),
          reliability: 'verified_osm',
        },
      });
      setActiveTab('explore');
      setDesktopPanelOpen(true);
    } else if (parsed.kind === 'route') {
      setOrigin({
        label: parsed.route.originLabel,
        position: parsed.route.origin,
      });
      setDestination({
        label: parsed.route.destinationLabel,
        position: parsed.route.destination,
      });
      if (parsed.route.choice) setSelectedChoice(parsed.route.choice);
      if (parsed.route.preferStepFree) setPreferStepFree(true);
      setActiveTab('explore');
      setDesktopPanelOpen(true);
    }
  }, []);

  // Boot Firestore connection check & Auth subscription
  useEffect(() => {
    void testConnection();
    return subscribeAuth((u) => {
      setUser(u);
      setAuthReady(true);
    });
  }, []);

  // Resolve Auto theme on Chennai IST clock every minute
  useEffect(() => {
    const apply = () => {
      const next = themePreference === 'auto' ? resolveAutoTheme() : themePreference;
      setResolvedTheme(next);
      document.documentElement.classList.toggle('dark', next === 'dark');
    };
    apply();
    try {
      window.localStorage.setItem('nightmaps_theme_pref', themePreference);
    } catch {
      // Ignore
    }
    if (themePreference !== 'auto') return;
    const timer = window.setInterval(apply, 60_000);
    return () => window.clearInterval(timer);
  }, [themePreference]);

  // Persist language selection
  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      window.localStorage.setItem('nightmaps_lang', lang);
    } catch {
      // Ignore
    }
  }, [lang]);

  // Load verified community reports from Firestore
  const refreshVerifiedReports = useCallback(async () => {
    try {
      const list = await listVerifiedCommunityReports();
      setVerifiedReports(list);
    } catch {
      // Non-fatal if offline or not yet populated
    }
  }, []);

  useEffect(() => {
    if (!authReady) return;
    void refreshVerifiedReports();
  }, [authReady, refreshVerifiedReports]);

  // Sync user profile, isolated private contact & saved places when signed in with Google
  useEffect(() => {
    if (!authReady || !user?.uid) return;
    let cancelled = false;
    (async () => {
      try {
        const profile = await ensureUserProfile(
          user.uid,
          user.displayName || 'Chennai Commuter',
          user.email || '',
          lang,
          themePreference,
        );
        if (!cancelled && profile) {
          if (profile.preferredLanguage) setLang(profile.preferredLanguage);
          if (profile.themePreference) setThemePreference(profile.themePreference);
        }
        const [priv, places] = await Promise.all([
          loadPrivateContact(user.uid),
          listSavedPlaces(user.uid),
        ]);
        if (!cancelled) {
          if (priv) {
            setEmergencyContactName(priv.emergencyContactName || '');
            setEmergencyContactPhone(priv.emergencyContactPhone || '');
          }
          setSavedPlaces(places);
        }
      } catch {
        // Keep local fallback state on transient failure
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid]);

  useEffect(() => {
    let cancelled = false;
    setIsModerator(isBootstrappedModerator(user));
    if (!user?.emailVerified) {
      return;
    }
    void checkIsModerator(user).then((ok) => {
      if (!cancelled) setIsModerator(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.uid, user?.emailVerified]);

  const showGpsNotice = useCallback((msg: string, durationMs: number) => {
    setGpsNotice(msg);
    if (gpsNoticeTimerRef.current !== null) {
      window.clearTimeout(gpsNoticeTimerRef.current);
    }
    gpsNoticeTimerRef.current = window.setTimeout(() => {
      gpsNoticeTimerRef.current = null;
      setGpsNotice(null);
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (gpsNoticeTimerRef.current !== null) window.clearTimeout(gpsNoticeTimerRef.current);
    };
  }, []);

  // Request live GPS location (with clear user feedback & map focus)
  const handleRequestGps = useCallback((setAsOrigin = false, silent = false) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (!silent) {
        showGpsNotice('Location access is not supported by this browser.', 4000);
      }
      return;
    }
    setGpsBusy(true);
    if (!silent) {
      if (gpsNoticeTimerRef.current !== null) {
        window.clearTimeout(gpsNoticeTimerRef.current);
        gpsNoticeTimerRef.current = null;
      }
      setGpsNotice(null);
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next: LatLng = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserGps(next);
        setUserGpsAccuracy(Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 45);
        if (!silent) {
          setGpsFocusSeq((s) => s + 1);
          showGpsNotice(`Current location detected (${next.lat.toFixed(4)}, ${next.lng.toFixed(4)})`, 3500);
        }
        if (setAsOrigin) {
          setOrigin({
            label: 'Your current location',
            subtitle: `${next.lat.toFixed(4)}, ${next.lng.toFixed(4)}`,
            position: next,
          });
        }
        setGpsBusy(false);
      },
      (err) => {
        setGpsBusy(false);
        if (!silent) {
          showGpsNotice(
            err.code === 1
              ? 'Location permission blocked — enable GPS in browser settings to show your live pin.'
              : 'Could not determine your GPS signal right now. Showing Chennai map center.',
            4500,
          );
        }
      },
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 30000 },
    );
  }, [showGpsNotice]);

  useEffect(() => {
    handleRequestGps(false, true);
  }, [handleRequestGps]);

  // Fetch walking routes via Valhalla (when VALHALLA_URL configured, applying hazard exclude_polygons) with OSRM fallback
  const activeHazardPayload = useMemo(
    () =>
      filterActiveCommunityReports(verifiedReports)
        .slice(0, 25)
        .map((r) => ({
          id: r.id,
          category: r.category,
          areaName: r.areaName,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          gpsVerified: r.gpsVerified,
          status: r.status,
          createdAt: r.createdAt?.toMillis?.() ?? undefined,
        })),
    [verifiedReports],
  );
  const hazardSig = activeHazardPayload.map((h) => h.id).join(',');

  useEffect(() => {
    let cancelled = false;
    setRouteLoading(true);
    setRouteError(null);
    commuterApi
      .fetchRoutes(
        origin.position,
        destination.position,
        origin.label,
        destination.label,
        preferStepFree,
        activeHazardPayload,
      )
      .then((res) => {
        if (cancelled) return;
        setRoutes(res.routes);
        setWeather(res.weather);
        setInfrastructure(res.nearbyInfrastructure);
        setFromOfflineCache(Boolean(res.fromOfflineCache));
      })
      .catch((err) => {
        if (cancelled) return;
        setRoutes([]);
        setFromOfflineCache(false);
        setRouteError(formatUserFacingError(err, 'Unable to calculate routes right now.'));
      })
      .finally(() => {
        if (!cancelled) setRouteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    origin.position.lat,
    origin.position.lng,
    destination.position.lat,
    destination.position.lng,
    preferStepFree,
    hazardSig,
  ]);

  // Load nearby student places whenever a Nearby Explorer category or search anchor is active
  useEffect(() => {
    if (!nearbyCategory) {
      setNearbyPlaces([]);
      setNearbyLoading(false);
      return;
    }
    const refPos = nearbyAnchor ?? mapCenter;
    const controller = new AbortController();
    let cancelled = false;
    setNearbyLoading(true);
    commuterApi
      .fetchNearbyPlaces(refPos, nearbyCategory, controller.signal)
      .then((items) => {
        if (!cancelled) setNearbyPlaces(items);
      })
      .catch((err) => {
        if (!cancelled && (err as { name?: string })?.name !== 'AbortError') {
          setNearbyPlaces([]);
        }
      })
      .finally(() => {
        if (!cancelled) setNearbyLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [nearbyCategory, nearbyAnchor?.lat, nearbyAnchor?.lng]);

  // Keep nearest verified Police Stations & 24/7 Hospitals sorted around current GPS or origin
  useEffect(() => {
    const refPos = userGps ?? origin.position;
    let cancelled = false;
    commuterApi
      .fetchNearbyInfrastructure(refPos)
      .then((items) => {
        if (!cancelled) {
          setNearbyHelp(items.filter((i) => i.category === 'police' || i.category === 'hospital'));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [origin.position.lat, origin.position.lng, userGps?.lat, userGps?.lng]);

  const handleSwapEnds = () => {
    setOrigin(destination);
    setDestination(origin);
  };

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    try {
      await signInWithGoogle();
    } catch {
      // User dismissed popup
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOutUser();
      setSavedPlaces(loadLocalSavedPlaces());
      const localContact = loadLocalContact();
      setEmergencyContactName(localContact.name);
      setEmergencyContactPhone(localContact.phone);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleChangeLanguage = (nextLang: LanguageCode) => {
    setLang(nextLang);
    if (user?.uid && user.emailVerified) {
      void updateUserPreferences(user.uid, { preferredLanguage: nextLang }).catch(() => {});
    }
  };

  const handleChangeThemePreference = (nextPref: ThemePreference) => {
    setThemePreference(nextPref);
    if (user?.uid && user.emailVerified) {
      void updateUserPreferences(user.uid, { themePreference: nextPref }).catch(() => {});
    }
  };

  const handleSaveEmergencyContact = async (name: string, phone: string) => {
    setEmergencyContactName(name);
    setEmergencyContactPhone(phone);
    try {
      window.localStorage.setItem(LOCAL_CONTACT_KEY, JSON.stringify({ name, phone }));
    } catch {
      // Ignore
    }
    if (user?.uid && user.emailVerified) {
      await savePrivateContact(user.uid, user.email || '', name, phone);
    }
  };

  const persistLocalSaved = (list: SavedPlaceDoc[]) => {
    try {
      window.localStorage.setItem(LOCAL_SAVED_KEY, JSON.stringify(list));
    } catch {
      // Ignore
    }
  };

  const handleAddSavedPlace = async (place: {
    label: string;
    category: SavedPlaceCategory;
    address: string;
    lat: number;
    lng: number;
  }) => {
    if (user?.uid && user.emailVerified) {
      const created = await createSavedPlace(user.uid, place);
      setSavedPlaces((prev) =>
        place.category === 'home' ? upsertHomePlace(prev, created) : [created, ...prev],
      );
    } else {
      const localItem: SavedPlaceDoc = {
        id: `local-${Date.now()}`,
        ownerId: 'local',
        ...place,
      };
      setSavedPlaces((prev) => {
        const updated =
          place.category === 'home' ? upsertHomePlace(prev, localItem) : [localItem, ...prev];
        persistLocalSaved(updated);
        return updated;
      });
    }
  };

  const handleSaveHome = async (home: {
    label: string;
    address: string;
    lat: number;
    lng: number;
  }) => {
    if (user?.uid && user.emailVerified) {
      const priorHomes = savedPlaces.filter(
        (p) => p.category === 'home' && !p.id.startsWith('local-'),
      );
      await Promise.allSettled(priorHomes.map((h) => removeSavedPlace(user.uid, h.id)));
    }
    await handleAddSavedPlace({
      label: home.label || 'Home',
      category: 'home',
      address: home.address,
      lat: home.lat,
      lng: home.lng,
    });
  };

  const handleDeleteSavedPlace = async (id: string) => {
    if (user?.uid && user.emailVerified && !id.startsWith('local-')) {
      await removeSavedPlace(user.uid, id);
    }
    setSavedPlaces((prev) => {
      const updated = prev.filter((p) => p.id !== id);
      if (!user?.uid) persistLocalSaved(updated);
      return updated;
    });
  };

  const handleNavigateHome = (targetHome: SavedPlaceDoc) => {
    if (userGps) {
      setOrigin({
        label: 'Your current location',
        subtitle: `${userGps.lat.toFixed(4)}, ${userGps.lng.toFixed(4)}`,
        position: userGps,
      });
    }
    setDestination({
      label: targetHome.label,
      subtitle: targetHome.address,
      position: { lat: targetHome.lat, lng: targetHome.lng },
    });
    setActiveTab('explore');
    setDesktopPanelOpen(true);
  };

  const handleSelectNavTab = (tab: PrimaryTab) => {
    if (tab === 'explore') {
      setSelectedPlace(null);
      setNearbyCategory(null);
      setNearbyAnchor(null);
    }
    if (tab === activeTab) {
      setDesktopPanelOpen((prev) => !prev);
    } else {
      setActiveTab(tab);
      setDesktopPanelOpen(true);
    }
  };

  const handleOpenNearbyCategory = (cat: NearbyExplorerCategory) => {
    if (nearbyCategory === cat && !selectedPlace) {
      setNearbyCategory(null);
      setNearbyAnchor(null);
      return;
    }
    setSelectedPlace(null);
    if (!nearbyAnchor) {
      setNearbyAnchor(mapCenter);
    }
    setNearbyCategory(cat);
    setActiveTab('explore');
    setDesktopPanelOpen(true);
    if (cat === 'police') setShowPolice(true);
    if (cat === 'hospital') setShowHospitals(true);
    if (cat === 'pharmacy') setShowPharmacies(true);
  };

  const handleInspectPlace = (place: UnifiedPlaceResult) => {
    setSelectedPlace(place);
    setActiveTab('explore');
    setDesktopPanelOpen(true);
  };

  const handleDirectionsToPlace = (place: UnifiedPlaceResult) => {
    setDestination({
      label: lang === 'ta' && place.tamilName ? place.tamilName : place.name,
      subtitle: place.address || place.subtitle,
      position: { lat: place.lat, lng: place.lng },
    });
    setSelectedPlace(null);
    setNearbyCategory(null);
    setNearbyAnchor(null);
    setActiveTab('explore');
    setDesktopPanelOpen(true);
  };

  const handleSetPlaceAsStart = (place: UnifiedPlaceResult) => {
    setOrigin({
      label: lang === 'ta' && place.tamilName ? place.tamilName : place.name,
      subtitle: place.address || place.subtitle,
      position: { lat: place.lat, lng: place.lng },
    });
    setSelectedPlace(null);
    setNearbyCategory(null);
    setNearbyAnchor(null);
    setActiveTab('explore');
    setDesktopPanelOpen(true);
  };

  const handleShareActiveRoute = async (): Promise<boolean> => {
    const shareUrl = buildRouteShareUrl(window.location.origin + window.location.pathname, {
      originLabel: origin.label,
      origin: origin.position,
      destinationLabel: destination.label,
      destination: destination.position,
      choice: selectedChoice,
      preferStepFree,
    });
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: `${origin.label} → ${destination.label} · Nightmaps`,
          text: `Walking route from ${origin.label} to ${destination.label} in Chennai`,
          url: shareUrl,
        });
        return true;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return false;
        }
      }
    }
    return copyTextWithFallback(shareUrl);
  };

  const selectedPlaceSavedMatch = useMemo(() => {
    if (!selectedPlace) return null;
    return (
      savedPlaces.find(
        (sp) =>
          sp.label.toLowerCase() === selectedPlace.name.toLowerCase() ||
          haversineMetres(
            { lat: sp.lat, lng: sp.lng },
            { lat: selectedPlace.lat, lng: selectedPlace.lng },
          ).lte(45),
      ) ?? null
    );
  }, [selectedPlace, savedPlaces]);

  const activeVerifiedReports = useMemo(
    () => filterActiveCommunityReports(verifiedReports),
    [verifiedReports],
  );

  // Enrich OSM routes with active moderator-verified Firestore community advisories
  const enrichedOsmRoutes = useMemo(() => {
    if (activeVerifiedReports.length === 0) return routes;
    const nowMs = Date.now();
    return routes.map((r) => {
      const matched = matchVerifiedReportsToPolyline(r.geometry, activeVerifiedReports, nowMs);
      if (matched.length === 0) return r;
      const existingIds = new Set(r.advisories.map((a) => a.id));
      const mergedAdvisories = [
        ...r.advisories,
        ...matched.filter((m) => !existingIds.has(m.id)),
      ];
      return {
        ...r,
        advisories: mergedAdvisories,
      };
    });
  }, [routes, activeVerifiedReports]);

  // Strict ToS engine routing: Leaflet/OSM fallback NEVER receives Google Routes API results
  const displayedRoutes = useMemo(() => {
    if (useGoogleMaps) {
      if (googleRouteState.routes && googleRouteState.routes.length > 0) {
        return googleRouteState.routes;
      }
      return enrichedOsmRoutes;
    }
    return enrichedOsmRoutes;
  }, [useGoogleMaps, googleRouteState.routes, enrichedOsmRoutes]);

  const effectiveRouteLoading = useGoogleMaps
    ? googleRouteState.loading && displayedRoutes.length === 0
    : routeLoading;

  const effectiveRouteError = useGoogleMaps
    ? displayedRoutes.length === 0
      ? googleRouteState.error || routeError
      : null
    : routeError;

  const activeRoute =
    displayedRoutes.find((r) => r.choiceKey === selectedChoice) ?? displayedRoutes[0] ?? null;

  const coalescedActiveSteps = useMemo(
    () => (activeRoute ? coalesceRouteSteps(activeRoute.steps) : []),
    [activeRoute],
  );

  const handleOpenAskMapsGlobal = useCallback(() => {
    setAskMapsPlaceContext(null);
    setAskMapsOpen(true);
  }, []);

  const handleOpenAskMapsPlace = useCallback((ctx: AskMapsPlaceContext) => {
    setAskMapsPlaceContext(ctx);
    setAskMapsOpen(true);
  }, []);

  const handleSelectStreetViewStep = useCallback(
    (stepIdx: number) => {
      if (!activeRoute || stepIdx < 0 || stepIdx >= coalescedActiveSteps.length) return;
      const step = coalescedActiveSteps[stepIdx];
      const pos =
        resolveStepCoordinate(coalescedActiveSteps, stepIdx, activeRoute.geometry) ??
        destination.position;
      const heading = step.startLocation
        ? computeBearingDegrees(step.startLocation, pos)
        : 0;
      setStreetViewTarget({
        position: pos,
        title: `Step ${stepIdx + 1}: ${step.instruction}`,
        subtitle: step.roadName,
        heading,
        stepIndex: stepIdx,
      });
    },
    [activeRoute, coalescedActiveSteps, destination.position],
  );

  const handleLaunchLiveWalk = useCallback((route: CommuterRouteRecommendation) => {
    setSelectedChoice(route.choiceKey);
    setLiveWalkHudActive(true);
    setActiveTab('explore');
  }, []);

  const handleRerouteFromCurrentPos = useCallback((pos: LatLng) => {
    setOrigin({
      label: 'Current GPS location',
      subtitle: `${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}`,
      position: pos,
    });
  }, []);

  const navTabs: Array<{ id: PrimaryTab; label: string; icon: typeof Compass }> = [
    { id: 'explore', label: t(lang, 'tabExplore'), icon: Compass },
    { id: 'contribute', label: t(lang, 'tabContribute'), icon: PlusCircle },
    { id: 'journeys', label: t(lang, 'tabJourneys'), icon: Navigation },
    { id: 'safety', label: t(lang, 'tabSafety'), icon: ShieldAlert },
    { id: 'profile', label: t(lang, 'tabProfile'), icon: UserCircle2 },
  ];

  const renderSecondaryDrawerContent = () => {
    const fallback = (
      <div className="p-6 space-y-3" aria-label="Loading panel">
        <div className="h-20 rounded-2xl bg-black/5 dark:bg-white/5 animate-pulse" />
        <div className="h-32 rounded-2xl bg-black/5 dark:bg-white/5 animate-pulse" />
      </div>
    );

    if (activeTab === 'contribute') {
      return (
        <Suspense fallback={fallback}>
          <ContributeView
            lang={lang}
            user={user}
            currentPos={userGps ?? origin.position}
            userGps={userGps}
            gpsBusy={gpsBusy}
            verifiedReports={verifiedReports}
            onRequestGps={() => handleRequestGps(false, false)}
            onReportsChanged={() => void refreshVerifiedReports()}
            onGoToProfile={() => {
              setActiveTab('profile');
              setDesktopPanelOpen(true);
            }}
          />
        </Suspense>
      );
    }
    if (activeTab === 'journeys') {
      return (
        <Suspense fallback={fallback}>
          <JourneysView
            lang={lang}
            user={user}
            initialSubTab={journeysSubTab}
            origin={origin}
            destination={destination}
            activeRoute={activeRoute}
            userGps={userGps}
            onUpdateUserGps={setUserGps}
            onOpenEmergency={() => setSosOpen(true)}
            onLaunchLiveWalkHud={() => {
              setLiveWalkHudActive(true);
              setActiveTab('explore');
            }}
            onOpenStreetView={(target) => setStreetViewTarget(target)}
          />
        </Suspense>
      );
    }
    if (activeTab === 'safety') {
      return (
        <Suspense fallback={fallback}>
          <SafetyView
            lang={lang}
            user={user}
            isModerator={isModerator}
            weather={weather}
            nearbyHelp={nearbyHelp}
            verifiedReports={verifiedReports}
            currentPos={userGps ?? origin.position}
            onReportsChanged={() => void refreshVerifiedReports()}
            onGoToProfile={() => {
              setActiveTab('profile');
              setDesktopPanelOpen(true);
            }}
          />
        </Suspense>
      );
    }
    return (
      <Suspense fallback={fallback}>
        <ProfileView
          lang={lang}
          themePreference={themePreference}
          resolvedTheme={resolvedTheme}
          user={user}
          authBusy={authBusy}
          isModerator={isModerator}
          emergencyContactName={emergencyContactName}
          emergencyContactPhone={emergencyContactPhone}
          savedPlaces={savedPlaces}
          currentMapCenter={mapCenter}
          onSignInGoogle={() => void handleGoogleSignIn()}
          onSignOut={() => void handleSignOut()}
          onSaveEmergencyContact={handleSaveEmergencyContact}
          onAddSavedPlace={handleAddSavedPlace}
          onDeleteSavedPlace={handleDeleteSavedPlace}
          onChangeLanguage={handleChangeLanguage}
          onChangeThemePreference={handleChangeThemePreference}
          onSelectSavedDestination={(sp) => {
            setDestination({
              label: sp.label,
              subtitle: sp.address,
              position: { lat: sp.lat, lng: sp.lng },
            });
            setActiveTab('explore');
            setDesktopPanelOpen(true);
          }}
          onOpenSetHome={() => setSetHomeOpen(true)}
        />
      </Suspense>
    );
  };

  const appShell = (
    <div className="h-dvh w-screen overflow-hidden flex flex-col bg-[#F2F5F7] text-[#1F1F1F] dark:bg-[#1F2022] dark:text-[#E8EAED]">
      {/* Mandatory Case A Demo-Key Quota Exceeded Sticky Amber Banner */}
      {gmpQuotaExceeded && (
        <div
          role="alert"
          data-testid="gmp-quota-banner"
          className="sticky top-0 z-[900] w-full bg-[#FEF7E0] dark:bg-[#3A2B05] border-b border-[#F9AB00] px-4 py-2 text-xs text-[#7A4100] dark:text-[#FDD663] flex flex-wrap items-center justify-between gap-2 shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Live map quota reached</strong> — Switched automatically to Offline /
              OpenStreetMap mode until quota resets. If you are the app owner, visit the{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        </div>
      )}

      {useGoogleMaps && (
        <GoogleRoutesBridge
          origin={origin.position}
          destination={destination.position}
          preferStepFree={preferStepFree}
          infrastructure={infrastructure}
          verifiedReports={activeVerifiedReports}
          osmReferenceRoutes={enrichedOsmRoutes}
          onUpdate={setGoogleRouteState}
        />
      )}

      <div className="flex-1 min-h-0 w-full overflow-hidden flex flex-col md:flex-row">
      <OfflineIndicator lang={lang} />

      {/* =================================================================== */}
      {/* DESKTOP ZONE 1: Authentic Google Maps Left Icon Rail (72px)         */}
      {/* =================================================================== */}
      <aside
        aria-label="Primary navigation"
        className="hidden md:flex w-[72px] h-full shrink-0 flex-col items-center justify-between py-3 bg-[#F2F5F7] dark:bg-[#1F2022] border-r border-[#DDE5E8] dark:border-[#3C4043] z-[470]"
      >
        <div className="flex flex-col items-center gap-3 w-full">
          <button
            type="button"
            onClick={() => {
              setActiveTab('explore');
              setDesktopPanelOpen(true);
            }}
            aria-label={t(lang, 'brandName')}
            title={t(lang, 'brandName')}
            className="w-10 h-10 rounded-xl hover:bg-[#E3E8EC] dark:hover:bg-[#35373B] flex items-center justify-center transition-colors"
          >
            <img src="/icon.svg" alt="Nightmaps" className="w-7 h-7 rounded-lg" />
          </button>

          <nav className="flex flex-col items-center gap-1.5 w-full px-1.5">
            {navTabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id && desktopPanelOpen;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectNavTab(tab.id)}
                  aria-current={active ? 'page' : undefined}
                  className="group w-full py-1 flex flex-col items-center gap-1 focus-visible:outline-none"
                >
                  <span
                    className={`w-12 h-8 rounded-full flex items-center justify-center transition-colors ${
                      active
                        ? 'bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                        : 'text-[#5E6368] dark:text-[#9AA0A6] group-hover:bg-[#E3E8EC] dark:group-hover:bg-[#35373B] group-hover:text-[#1F1F1F] dark:group-hover:text-[#E8EAED]'
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
                  </span>
                  <span
                    className={`text-[10.5px] leading-none font-medium truncate max-w-[64px] ${
                      active
                        ? 'text-[#004F54] dark:text-[#8CE0E5] font-semibold'
                        : 'text-[#5E6368] dark:text-[#9AA0A6]'
                    }`}
                  >
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Rail Utilities: Theme & Tamil/English */}
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => handleChangeThemePreference(resolvedTheme === 'dark' ? 'light' : 'dark')}
            aria-label={resolvedTheme === 'dark' ? 'Switch to daylight map' : 'Switch to night map'}
            title={resolvedTheme === 'dark' ? 'Daylight map' : 'Night map'}
            className="w-10 h-10 rounded-full hover:bg-[#E3E8EC] dark:hover:bg-[#35373B] text-[#5E6368] dark:text-[#BDC1C6] flex items-center justify-center transition-colors"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="w-4 h-4 text-[#56C8D0]" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => handleChangeLanguage(lang === 'en' ? 'ta' : 'en')}
            aria-label="Switch language between English and Tamil"
            title="Switch language between English and Tamil"
            className="w-10 h-8 rounded-full hover:bg-[#E3E8EC] dark:hover:bg-[#35373B] text-[11px] font-bold text-[#1F1F1F] dark:text-[#E8EAED] flex items-center justify-center transition-colors"
          >
            {lang === 'en' ? 'தமிழ்' : 'EN'}
          </button>
        </div>
      </aside>

      {/* =================================================================== */}
      {/* DESKTOP ZONE 2: Collapsible Google Maps Left Side Panel (404px)     */}
      {/* =================================================================== */}
      <div
        className={`hidden md:flex relative h-full shrink-0 z-[460] bg-white dark:bg-[#1F2022] border-r border-[#DDE5E8] dark:border-[#3C4043] gmap-shadow-lg transition-[width] duration-200 ${
          desktopPanelOpen ? 'w-[404px]' : 'w-0 border-r-0'
        }`}
      >
        <div
          inert={!desktopPanelOpen ? true : undefined}
          aria-hidden={!desktopPanelOpen}
          className={`w-[404px] h-full overflow-hidden flex flex-col ${
            desktopPanelOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {isDesktop &&
            (activeTab === 'explore' ? (
              selectedPlace ? (
                <PlaceDetailsCard
                  key={selectedPlace.id}
                  lang={lang}
                  place={selectedPlace}
                  userOrigin={userGps ?? origin.position}
                  savedMatch={selectedPlaceSavedMatch}
                  onClose={() => setSelectedPlace(null)}
                  onDirectionsTo={handleDirectionsToPlace}
                  onSetAsStart={handleSetPlaceAsStart}
                  onSavePlace={handleAddSavedPlace}
                  onRemoveSavedPlace={handleDeleteSavedPlace}
                  onAskPlace={handleOpenAskMapsPlace}
                  onOpenStreetView={(target) => setStreetViewTarget(target)}
                />
              ) : nearbyCategory ? (
                <NearbyPlacesDrawer
                  lang={lang}
                  category={nearbyCategory}
                  places={nearbyPlaces}
                  loading={nearbyLoading}
                  onChangeCategory={setNearbyCategory}
                  onSelectPlace={handleInspectPlace}
                  onDirectionsTo={handleDirectionsToPlace}
                  onClose={() => {
                    setNearbyCategory(null);
                    setNearbyAnchor(null);
                  }}
                />
              ) : (
                <ExploreDirectionsPanel
                  lang={lang}
                  origin={origin}
                  destination={destination}
                  homePlace={homePlace}
                  userGps={userGps}
                  savedPlaces={savedPlaces}
                  routes={displayedRoutes}
                  selectedChoice={selectedChoice}
                  preferStepFree={preferStepFree}
                  weather={weather}
                  loading={effectiveRouteLoading}
                  error={effectiveRouteError}
                  fromOfflineCache={!useGoogleMaps && fromOfflineCache}
                  gpsBusy={gpsBusy}
                  onChangeOrigin={setOrigin}
                  onChangeDestination={setDestination}
                  onSwap={handleSwapEnds}
                  onUseCurrentLocation={() => handleRequestGps(true, false)}
                  onQuickSaveHome={(place) => void handleSaveHome(place)}
                  onSelectChoice={setSelectedChoice}
                  onTogglePreferStepFree={() => setPreferStepFree((p) => !p)}
                  onShareRoute={handleShareActiveRoute}
                  onInspectPlace={handleInspectPlace}
                  onOpenSetHome={() => setSetHomeOpen(true)}
                  onStartLiveJourney={handleLaunchLiveWalk}
                  onBookRide={() => {
                    setJourneysSubTab('ride');
                    setActiveTab('journeys');
                    setDesktopPanelOpen(true);
                  }}
                  googleMapsActive={useGoogleMaps}
                  onOpenAskMaps={handleOpenAskMapsGlobal}
                  onOpenStreetView={(target) => setStreetViewTarget(target)}
                />
              )
            ) : (
              <div className="flex-1 overflow-y-auto bg-white dark:bg-[#1F2022]">
                {renderSecondaryDrawerContent()}
              </div>
            ))}
        </div>

        {/* Classic Google Maps Side-Panel Collapse / Expand Tongue */}
        <button
          type="button"
          onClick={() => setDesktopPanelOpen((prev) => !prev)}
          aria-label={desktopPanelOpen ? 'Collapse side panel' : 'Expand side panel'}
          title={desktopPanelOpen ? 'Collapse side panel' : 'Expand side panel'}
          className="absolute top-1/2 -translate-y-1/2 -right-6 w-6 h-12 rounded-r-lg bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] border border-l-0 border-[#DDE5E8] dark:border-[#3C4043] gmap-shadow flex items-center justify-center text-[#5E6368] dark:text-[#BDC1C6] z-[465]"
        >
          {desktopPanelOpen ? (
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          ) : (
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* =================================================================== */}
      {/* ZONE 3: Full-Bleed Interactive Map Canvas (+ Mobile Screen Router)  */}
      {/* =================================================================== */}
      <main className="flex-1 relative h-full overflow-hidden">
        {/* Live Interactive Map (Always visible on Desktop; visible in Explore on Mobile) */}
        <div
          className={`${
            activeTab === 'explore' ? 'block' : 'hidden md:block'
          } relative w-full h-[calc(100dvh-64px)] md:h-full`}
        >
          {useGoogleMaps ? (
            <GoogleCommuterMap
              theme={resolvedTheme}
              lang={lang}
              origin={origin}
              destination={destination}
              homePlace={homePlace}
              userGps={userGps}
              userGpsAccuracyMetres={userGpsAccuracy}
              gpsFocusSeq={gpsFocusSeq}
              gpsNotice={gpsNotice}
              routes={displayedRoutes}
              selectedChoice={selectedChoice}
              onSelectChoice={setSelectedChoice}
              infrastructure={infrastructure}
              nearbyPlaces={nearbyPlaces}
              selectedPlace={selectedPlace}
              onInspectPlace={handleInspectPlace}
              onOpenStreetView={(target) => setStreetViewTarget(target)}
              verifiedReports={verifiedReports}
              onRequestGps={() => handleRequestGps(false, false)}
              gpsBusy={gpsBusy}
              showPolice={showPolice}
              showHospitals={showHospitals}
              showPharmacies={showPharmacies}
              onTogglePolice={setShowPolice}
              onToggleHospitals={setShowHospitals}
              onTogglePharmacies={setShowPharmacies}
              onMapCenterChange={setMapCenter}
              showSearchAreaButton={Boolean(
                nearbyCategory &&
                  nearbyAnchor &&
                  haversineMetres(mapCenter, nearbyAnchor).toNumber() > 350,
              )}
              onSearchThisArea={() => setNearbyAnchor(mapCenter)}
              hasActivePlaceFocus={Boolean(selectedPlace)}
              bottomClearance={liveWalkHudActive ? 'hud' : 'sheet'}
            />
          ) : !mapLibreFallbackToLeaflet ? (
            <Suspense
              fallback={
                <div className="w-full h-full flex items-center justify-center bg-[#F2F5F7] dark:bg-[#181A1D] text-xs font-medium text-[#5E6368] dark:text-[#9AA0A6]">
                  Loading vector map...
                </div>
              }
            >
              <MapLibreCommuterMap
                theme={resolvedTheme}
                lang={lang}
                origin={origin}
                destination={destination}
                homePlace={homePlace}
                userGps={userGps}
                userGpsAccuracyMetres={userGpsAccuracy}
                gpsFocusSeq={gpsFocusSeq}
                gpsNotice={gpsNotice}
                routes={routes}
                selectedChoice={selectedChoice}
                onSelectChoice={setSelectedChoice}
                infrastructure={infrastructure}
                nearbyPlaces={nearbyPlaces}
                selectedPlace={selectedPlace?.id.startsWith('gplace-') ? null : selectedPlace}
                onInspectPlace={handleInspectPlace}
                verifiedReports={verifiedReports}
                onRequestGps={() => handleRequestGps(false, false)}
                gpsBusy={gpsBusy}
                showPolice={showPolice}
                showHospitals={showHospitals}
                showPharmacies={showPharmacies}
                onTogglePolice={setShowPolice}
                onToggleHospitals={setShowHospitals}
                onTogglePharmacies={setShowPharmacies}
                onMapCenterChange={setMapCenter}
                showSearchAreaButton={Boolean(
                  nearbyCategory &&
                    nearbyAnchor &&
                    haversineMetres(mapCenter, nearbyAnchor).toNumber() > 350,
                )}
                onSearchThisArea={() => setNearbyAnchor(mapCenter)}
                hasActivePlaceFocus={Boolean(selectedPlace)}
                focusStep={liveWalkHudActive ? hudFocusStep : null}
                bottomClearance={liveWalkHudActive ? 'hud' : 'sheet'}
                onFallbackToLeaflet={() => setMapLibreFallbackToLeaflet(true)}
              />
            </Suspense>
          ) : (
            <CommuterMap
              theme={resolvedTheme}
              lang={lang}
              origin={origin}
              destination={destination}
              homePlace={homePlace}
              userGps={userGps}
              userGpsAccuracyMetres={userGpsAccuracy}
              gpsFocusSeq={gpsFocusSeq}
              gpsNotice={gpsNotice}
              routes={routes}
              selectedChoice={selectedChoice}
              onSelectChoice={setSelectedChoice}
              infrastructure={infrastructure}
              nearbyPlaces={nearbyPlaces}
              selectedPlace={selectedPlace?.id.startsWith('gplace-') ? null : selectedPlace}
              onInspectPlace={handleInspectPlace}
              verifiedReports={verifiedReports}
              onRequestGps={() => handleRequestGps(false, false)}
              gpsBusy={gpsBusy}
              showPolice={showPolice}
              showHospitals={showHospitals}
              showPharmacies={showPharmacies}
              onTogglePolice={setShowPolice}
              onToggleHospitals={setShowHospitals}
              onTogglePharmacies={setShowPharmacies}
              onMapCenterChange={setMapCenter}
              showSearchAreaButton={Boolean(
                nearbyCategory &&
                  nearbyAnchor &&
                  haversineMetres(mapCenter, nearbyAnchor).toNumber() > 350,
              )}
              onSearchThisArea={() => setNearbyAnchor(mapCenter)}
              hasActivePlaceFocus={Boolean(selectedPlace)}
              focusStep={liveWalkHudActive ? hudFocusStep : null}
              bottomClearance={liveWalkHudActive ? 'hud' : 'sheet'}
            />
          )}

          {/* Live Walking Guidance Turn-by-Turn HUD Overlay */}
          {liveWalkHudActive && activeRoute && (
            <LiveWalkHud
              lang={lang}
              user={user}
              origin={origin}
              destination={destination}
              route={activeRoute}
              userGps={userGps}
              emergencyContactName={emergencyContactName}
              emergencyContactPhone={emergencyContactPhone}
              onUpdateUserGps={setUserGps}
              onRerouteFromCurrentPos={handleRerouteFromCurrentPos}
              onOpenStreetView={(target) => setStreetViewTarget(target)}
              onFocusStep={(s) => setHudFocusStep(s ? { ...s, seq: Date.now() } : null)}
              onOpenSos={() => setSosOpen(true)}
              onArrivedSafe={() => {
                setLiveWalkHudActive(false);
                setHudFocusStep(null);
                setJourneysSubTab('live');
                setActiveTab('journeys');
                setDesktopPanelOpen(true);
              }}
              onStopHud={() => {
                setLiveWalkHudActive(false);
                setHudFocusStep(null);
              }}
            />
          )}

          {/* Desktop Floating Google Maps Category & Action Chips (Top-Left of Map) */}
          {!liveWalkHudActive && (
            <div className="hidden md:flex absolute top-3 left-3 z-[430] items-center gap-1.5 max-w-[calc(100%-250px)] overflow-x-auto no-scrollbar pb-1">
              <button
                type="button"
                onClick={handleOpenAskMapsGlobal}
                data-testid="map-ask-maps-chip"
                className="h-8 px-3 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#D3F0F4]/60 dark:hover:bg-[#1E3B3F] border border-[#007B83]/45 dark:border-[#56C8D0]/50 text-[#1F1F1F] dark:text-[#E8EAED] text-[12px] font-semibold gmap-shadow inline-flex items-center gap-1.5 whitespace-nowrap transition-colors shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
                <span>Ask Maps</span>
              </button>

              {homePlace ? (
                <div className="inline-flex items-center rounded-full bg-white dark:bg-[#282A2D] gmap-shadow overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => handleNavigateHome(homePlace)}
                    className="h-8 pl-2.5 pr-2 text-[12px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                  >
                    <Home className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
                    {homePlace.label.trim().toLowerCase() === 'home'
                      ? t(lang, 'goHome')
                      : `${t(lang, 'goHome')} · ${homePlace.label}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSetHomeOpen(true)}
                    aria-label={t(lang, 'editHome')}
                    className="h-8 px-2 border-l border-[#E3E8EC] dark:border-[#3C4043] text-[11px] font-medium text-[#5E6368] dark:text-[#9AA0A6] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] transition-colors"
                  >
                    {t(lang, 'editHome')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setSetHomeOpen(true)}
                  className="h-8 px-2.5 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#1F1F1F] dark:text-[#E8EAED] text-[12px] font-medium gmap-shadow inline-flex items-center gap-1 whitespace-nowrap transition-colors shrink-0"
                >
                  <Home className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
                  {t(lang, 'setHomeButton')}
                </button>
              )}

              <button
                type="button"
                onClick={() => handleRequestGps(true, false)}
                disabled={gpsBusy}
                className="h-8 px-2.5 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#1F1F1F] dark:text-[#E8EAED] text-[12px] font-medium gmap-shadow inline-flex items-center gap-1 whitespace-nowrap transition-colors shrink-0"
              >
                <LocateFixed
                  className={`w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0] ${gpsBusy ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {userGps ? t(lang, 'currentLocationActive') : t(lang, 'showCurrentLocation')}
              </button>

              {(
                [
                  { id: 'hospital', label: t(lang, 'nearbyHospitals'), Icon: Stethoscope },
                  { id: 'pharmacy', label: t(lang, 'nearbyPharmacies'), Icon: Pill },
                  { id: 'atm', label: t(lang, 'nearbyAtms'), Icon: Banknote },
                  { id: 'food', label: t(lang, 'nearbyFood'), Icon: Utensils },
                  { id: 'transit', label: t(lang, 'nearbyTransit'), Icon: TrainFront },
                  { id: 'police', label: t(lang, 'filterPolice'), Icon: Shield },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = nearbyCategory === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleOpenNearbyCategory(id)}
                    aria-pressed={active}
                    className={`h-8 px-2.5 rounded-full text-[12px] font-medium gmap-shadow inline-flex items-center gap-1 whitespace-nowrap transition-colors shrink-0 ${
                      active
                        ? 'bg-[#D3F0F4] dark:bg-[#007B83]/85 text-[#004F54] dark:text-white'
                        : 'bg-white dark:bg-[#282A2D] text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Desktop Top-Right Floating Utility Cluster (Offline OSM Toggle + Persistent SOS + Account Avatar) */}
          <div className="hidden md:flex absolute top-3 right-3 z-[430] items-center gap-2">
            {Boolean(GOOGLE_MAPS_API_KEY) && !gmpQuotaExceeded && (
              <button
                type="button"
                onClick={() => {
                  setPreferOfflineOsm((prev) => {
                    const next = !prev;
                    if (next) {
                      setSelectedPlace((sp) => (sp?.id.startsWith('gplace-') ? null : sp));
                    }
                    return next;
                  });
                }}
                aria-pressed={preferOfflineOsm}
                title={
                  preferOfflineOsm
                    ? 'Switch back to Live Map'
                    : 'Switch to isolated Offline / OpenStreetMap mode'
                }
                data-testid="map-engine-toggle-btn"
                className="h-9 px-3 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#1F1F1F] dark:text-[#E8EAED] font-medium text-xs inline-flex items-center gap-1.5 gmap-shadow transition-colors whitespace-nowrap"
              >
                <MapIcon className="w-3.5 h-3.5 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
                <span>{preferOfflineOsm ? 'Live Map' : 'OSM Offline'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setSosOpen(true)}
              className="h-9 px-3.5 rounded-full bg-[#D93025] hover:bg-[#B31412] text-white font-semibold text-xs inline-flex items-center gap-1.5 gmap-shadow transition-colors whitespace-nowrap"
            >
              <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
              {t(lang, 'sosButton')}
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('profile');
                setDesktopPanelOpen(true);
              }}
              aria-label={t(lang, 'tabProfile')}
              title={user?.displayName || t(lang, 'tabProfile')}
              className="w-9 h-9 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] gmap-shadow flex items-center justify-center overflow-hidden text-[#5E6368] dark:text-[#E8EAED] transition-colors"
            >
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName ?? 'Profile'}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <UserCircle2 className="w-5 h-5" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Mobile-only Floating Search Pill & Draggable Bottom Sheet / Nearby / Place Details */}
          {!isDesktop && (
            <>
              {!liveWalkHudActive && (
                <LocationSearchBar
                  lang={lang}
                  origin={origin}
                  destination={destination}
                  homePlace={homePlace}
                  userGps={userGps}
                  savedPlaces={savedPlaces}
                  activeNearbyCategory={nearbyCategory}
                  onChangeOrigin={(loc) => {
                    setOrigin(loc);
                    setSelectedPlace(null);
                    setNearbyCategory(null);
                    setNearbyAnchor(null);
                  }}
                  onChangeDestination={(loc) => {
                    setDestination(loc);
                    setSelectedPlace(null);
                    setNearbyCategory(null);
                    setNearbyAnchor(null);
                  }}
                  onSwap={handleSwapEnds}
                  onUseCurrentLocation={() => handleRequestGps(true, false)}
                  onOpenSetHome={() => setSetHomeOpen(true)}
                  onGoHome={() => {
                    if (homePlace) handleNavigateHome(homePlace);
                    else setSetHomeOpen(true);
                  }}
                  onQuickSaveHome={(place) => void handleSaveHome(place)}
                  onOpenContribute={() => setActiveTab('contribute')}
                  onOpenNearbyCategory={handleOpenNearbyCategory}
                  onInspectPlace={handleInspectPlace}
                  onOpenSos={() => setSosOpen(true)}
                  onOpenAskMaps={handleOpenAskMapsGlobal}
                  googleMapsActive={useGoogleMaps}
                  gpsBusy={gpsBusy}
                />
              )}

              {selectedPlace ? (
                <div className="md:hidden absolute left-0 right-0 bottom-0 z-[450] max-h-[60dvh] h-[54dvh] rounded-t-[26px] overflow-hidden border-t border-[#DADCE0] dark:border-[#3C4043] gmap-shadow-lg bg-white dark:bg-[#1F2022]">
                  <PlaceDetailsCard
                    key={selectedPlace.id}
                    lang={lang}
                    place={selectedPlace}
                    userOrigin={userGps ?? origin.position}
                    savedMatch={selectedPlaceSavedMatch}
                    onClose={() => setSelectedPlace(null)}
                    onDirectionsTo={handleDirectionsToPlace}
                    onSetAsStart={handleSetPlaceAsStart}
                    onSavePlace={handleAddSavedPlace}
                    onRemoveSavedPlace={handleDeleteSavedPlace}
                    onAskPlace={handleOpenAskMapsPlace}
                    onOpenStreetView={(target) => setStreetViewTarget(target)}
                  />
                </div>
              ) : nearbyCategory ? (
                <div className="md:hidden absolute left-0 right-0 bottom-0 z-[450] max-h-[56dvh] h-[50dvh] rounded-t-[26px] overflow-hidden border-t border-[#DADCE0] dark:border-[#3C4043] gmap-shadow-lg bg-white dark:bg-[#1F2022]">
                  <NearbyPlacesDrawer
                    lang={lang}
                    category={nearbyCategory}
                    places={nearbyPlaces}
                    loading={nearbyLoading}
                    onChangeCategory={setNearbyCategory}
                    onSelectPlace={handleInspectPlace}
                    onDirectionsTo={handleDirectionsToPlace}
                    onClose={() => {
                      setNearbyCategory(null);
                      setNearbyAnchor(null);
                    }}
                  />
                </div>
              ) : !liveWalkHudActive ? (
                <RouteBottomSheet
                  lang={lang}
                  originLabel={origin.label}
                  destinationLabel={destination.label}
                  routes={displayedRoutes}
                  selectedChoice={selectedChoice}
                  preferStepFree={preferStepFree}
                  onSelectChoice={setSelectedChoice}
                  onTogglePreferStepFree={() => setPreferStepFree((p) => !p)}
                  onShareRoute={handleShareActiveRoute}
                  weather={weather}
                  loading={effectiveRouteLoading}
                  error={effectiveRouteError}
                  fromOfflineCache={!useGoogleMaps && fromOfflineCache}
                  onStartLiveJourney={handleLaunchLiveWalk}
                  onBookRide={() => {
                    setJourneysSubTab('ride');
                    setActiveTab('journeys');
                  }}
                  onOpenStreetView={(target) => setStreetViewTarget(target)}
                />
              ) : null}
            </>
          )}
        </div>

        {/* Mobile-only Full-Screen Container for Contribute / Journeys / Safety / Profile */}
        {!isDesktop && activeTab !== 'explore' && (
          <div className="md:hidden h-[calc(100dvh-64px)] overflow-y-auto bg-[#F2F5F7] dark:bg-[#1F2022]">
            {/* Compact Mobile Top Bar for non-map screens (with Theme, Tamil & SOS) */}
            <div className="sticky top-0 z-20 h-13 px-4 bg-white/95 dark:bg-[#1F2022]/95 backdrop-blur-md border-b border-[#E3E8EC] dark:border-[#3C4043] flex items-center justify-between">
              <span className="font-display font-bold text-base text-[#1F1F1F] dark:text-[#E8EAED]">
                {t(lang, 'brandName')}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    handleChangeThemePreference(resolvedTheme === 'dark' ? 'light' : 'dark')
                  }
                  aria-label={resolvedTheme === 'dark' ? 'Switch to daylight' : 'Switch to night'}
                  className="h-9 w-9 rounded-full hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] flex items-center justify-center text-[#5E6368] dark:text-[#BDC1C6]"
                >
                  {resolvedTheme === 'dark' ? (
                    <Sun className="w-4 h-4 text-[#56C8D0]" />
                  ) : (
                    <Moon className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeLanguage(lang === 'en' ? 'ta' : 'en')}
                  className="h-8 px-2.5 rounded-full border border-[#DDE5E8] dark:border-[#5F6368] text-[11px] font-bold text-[#1F1F1F] dark:text-[#E8EAED] inline-flex items-center gap-1"
                >
                  <Globe className="w-3 h-3 text-[#007B83] dark:text-[#56C8D0]" />
                  {lang === 'en' ? 'தமிழ்' : 'EN'}
                </button>
                <button
                  type="button"
                  onClick={() => setSosOpen(true)}
                  className="h-8 px-3 rounded-full bg-[#D93025] text-white text-xs font-bold inline-flex items-center gap-1"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  {t(lang, 'sosButton')}
                </button>
              </div>
            </div>
            {renderSecondaryDrawerContent()}
          </div>
        )}
      </main>

      {/* Mobile Bottom 5-Tab Primary Navigation (Google Maps 2025 Material You Ice-Cyan Active Pill) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-[500] h-16 bg-[#F2F5F7] dark:bg-[#1F2022] border-t border-[#DDE5E8] dark:border-[#3C4043] grid grid-cols-5 items-center"
      >
        {navTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={active ? 'page' : undefined}
              className="h-full flex flex-col items-center justify-center gap-1"
            >
              <span
                className={`w-14 h-7 rounded-full flex items-center justify-center transition-colors ${
                  active
                    ? 'bg-[#D3F0F4] dark:bg-[#007B83]/35 text-[#004F54] dark:text-[#8CE0E5]'
                    : 'text-[#5E6368] dark:text-[#9AA0A6]'
                }`}
              >
                <Icon className="w-[19px] h-[19px]" aria-hidden="true" />
              </span>
              <span
                className={`text-[10.5px] leading-none truncate max-w-[68px] ${
                  active
                    ? 'text-[#1F1F1F] dark:text-[#8CE0E5] font-semibold'
                    : 'text-[#5E6368] dark:text-[#9AA0A6] font-medium'
                }`}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Set Home Modal */}
      {setHomeOpen && (
        <Suspense fallback={null}>
          <SetHomeModal
            open={setHomeOpen}
            onClose={() => setSetHomeOpen(false)}
            lang={lang}
            homePlace={homePlace}
            userGps={userGps}
            currentCenter={userGps ?? origin.position}
            gpsBusy={gpsBusy}
            onRequestGps={() => handleRequestGps(false, false)}
            onSaveHome={handleSaveHome}
            onDeleteHome={handleDeleteSavedPlace}
            onNavigateHome={handleNavigateHome}
          />
        </Suspense>
      )}

      {/* Ask Maps Conversational Late-Night Assistant Drawer */}
      <AskMapsDrawer
        open={askMapsOpen}
        lang={lang}
        referencePosition={userGps ?? mapCenter}
        referenceLabel={destination.label}
        placeContext={askMapsPlaceContext}
        onClose={() => setAskMapsOpen(false)}
      />

      {/* Interactive 360 Street View Look-Ahead Modal */}
      <StreetViewModal
        open={Boolean(streetViewTarget)}
        target={streetViewTarget}
        googleMapsActive={useGoogleMaps}
        routeSteps={coalescedActiveSteps}
        onSelectStepIndex={handleSelectStreetViewStep}
        onClose={() => setStreetViewTarget(null)}
      />

      {/* Persistent Emergency Assistance Modal */}
      {sosOpen && (
        <Suspense fallback={null}>
          <EmergencyModal
            open={sosOpen}
            onClose={() => setSosOpen(false)}
            lang={lang}
            currentPos={userGps ?? origin.position}
            emergencyContactName={emergencyContactName}
            emergencyContactPhone={emergencyContactPhone}
            nearbyHelp={nearbyHelp}
          />
        </Suspense>
      )}
      </div>
    </div>
  );

  if (guardianTrackToken) {
    return (
      <Suspense
        fallback={
          <div className="h-dvh w-screen flex items-center justify-center bg-[#F2F5F7] dark:bg-[#1F2022] text-sm text-[#5E6368]">
            Loading live guardian tracker...
          </div>
        }
      >
        <GuardianTrackerView
          token={guardianTrackToken}
          onExitToApp={() => {
            setGuardianTrackToken(null);
            if (typeof window !== 'undefined' && window.history?.replaceState) {
              const url = new URL(window.location.href);
              url.searchParams.delete('track');
              window.history.replaceState({}, '', url.pathname + url.search);
            }
          }}
        />
      </Suspense>
    );
  }

  if (useGoogleMaps) {
    return (
      <APIProvider
        apiKey={GOOGLE_MAPS_API_KEY}
        language={lang === 'ta' ? 'ta' : 'en'}
        region="IN"
        libraries={['places', 'routes', 'marker', 'streetView']}
      >
        {appShell}
      </APIProvider>
    );
  }

  return appShell;
}
