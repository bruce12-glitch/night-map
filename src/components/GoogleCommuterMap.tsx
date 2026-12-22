import React, { useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Crosshair, Eye, Home, Layers, Search } from 'lucide-react';
import type {
  CommuterRouteChoice,
  CommuterRouteRecommendation,
  NearbyInfrastructurePoint,
} from '../domain/commuterRouting';
import {
  countActiveMapDetails,
  parsePersistedMapLayerState,
  type MapBaseType,
  type MapDetailToggles,
} from '../domain/mapLayers';
import type { LatLng } from '../domain/types';
import type { UnifiedPlaceResult } from '../lib/commuterApi';
import type { CommunityReportDoc, SavedPlaceDoc } from '../lib/firestoreService';
import { t, type Lang } from '../i18n/translations';
import { MapLayersPanel } from './MapLayersPanel';

export interface GoogleCommuterMapProps {
  theme: 'dark' | 'light';
  lang: Lang;
  origin: { label: string; position: LatLng } | null;
  destination: { label: string; position: LatLng } | null;
  homePlace: SavedPlaceDoc | null;
  userGps: LatLng | null;
  userGpsAccuracyMetres?: number | null;
  gpsFocusSeq?: number;
  gpsNotice?: string | null;
  routes: CommuterRouteRecommendation[];
  selectedChoice: CommuterRouteChoice;
  onSelectChoice: (choice: CommuterRouteChoice) => void;
  infrastructure: NearbyInfrastructurePoint[];
  nearbyPlaces?: UnifiedPlaceResult[];
  selectedPlace?: UnifiedPlaceResult | null;
  onInspectPlace?: (place: UnifiedPlaceResult) => void;
  onOpenStreetView?: (target: { position: LatLng; title: string; heading?: number }) => void;
  verifiedReports: CommunityReportDoc[];
  onRequestGps: () => void;
  gpsBusy?: boolean;
  showPolice?: boolean;
  showHospitals?: boolean;
  showPharmacies?: boolean;
  onTogglePolice?: (v: boolean) => void;
  onToggleHospitals?: (v: boolean) => void;
  onTogglePharmacies?: (v: boolean) => void;
  onMapCenterChange?: (center: LatLng) => void;
  showSearchAreaButton?: boolean;
  onSearchThisArea?: () => void;
  hasActivePlaceFocus?: boolean;
  bottomClearance?: 'sheet' | 'hud' | 'none';
}

const LAYER_STORAGE_KEY = 'nightmaps_map_layers_v1';
const SELECTED_ROUTE_COLOR = '#007B83';
const ALTERNATIVE_ROUTE_COLOR = '#A8B5C0';
const GOOGLE_MAPS_MAP_ID =
  (import.meta.env.VITE_GOOGLE_MAPS_MAP_ID as string | undefined)?.trim() || 'DEMO_MAP_ID';

function mapBaseTypeToGoogleMapTypeId(baseType: MapBaseType): string {
  if (baseType === 'satellite') return 'hybrid';
  if (baseType === 'terrain') return 'terrain';
  return 'roadmap';
}

/**
 * Imperative Google Maps SDK overlays manager (TrafficLayer, TransitLayer, BicyclingLayer,
 * Route Polylines, GPS Accuracy Circle, Camera Sync) stored strictly in useRef.
 */
const GoogleMapOverlays: React.FC<{
  theme: 'dark' | 'light';
  baseType: MapBaseType;
  details: MapDetailToggles;
  routes: CommuterRouteRecommendation[];
  selectedChoice: CommuterRouteChoice;
  onSelectChoice: (choice: CommuterRouteChoice) => void;
  userGps: LatLng | null;
  userGpsAccuracyMetres: number | null;
  gpsFocusSeq: number;
  selectedPlace: UnifiedPlaceResult | null;
  hasActivePlaceFocus: boolean;
  homeFocusTarget: { lat: number; lng: number; seq: number } | null;
}> = ({
  theme,
  baseType,
  details,
  routes,
  selectedChoice,
  onSelectChoice,
  userGps,
  userGpsAccuracyMetres,
  gpsFocusSeq,
  selectedPlace,
  hasActivePlaceFocus,
  homeFocusTarget,
}) => {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');

  const trafficLayerRef = useRef<google.maps.TrafficLayer | null>(null);
  const transitLayerRef = useRef<google.maps.TransitLayer | null>(null);
  const bikeLayerRef = useRef<google.maps.BicyclingLayer | null>(null);
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const gpsCircleRef = useRef<google.maps.Circle | null>(null);
  const lastGpsFocusSeqRef = useRef(0);
  const lastHomeSeqRef = useRef(0);
  const lastFittedSigRef = useRef('');
  const onSelectChoiceRef = useRef(onSelectChoice);
  onSelectChoiceRef.current = onSelectChoice;

  // Sync Traffic, Transit, Bicycling, and 3D tilt layers
  useEffect(() => {
    if (!map || !mapsLib) return;

    if (details.traffic) {
      if (!trafficLayerRef.current) trafficLayerRef.current = new mapsLib.TrafficLayer();
      trafficLayerRef.current.setMap(map);
    } else if (trafficLayerRef.current) {
      trafficLayerRef.current.setMap(null);
    }

    if (details.transit) {
      if (!transitLayerRef.current) transitLayerRef.current = new mapsLib.TransitLayer();
      transitLayerRef.current.setMap(map);
    } else if (transitLayerRef.current) {
      transitLayerRef.current.setMap(null);
    }

    if (details.bicycling) {
      if (!bikeLayerRef.current) bikeLayerRef.current = new mapsLib.BicyclingLayer();
      bikeLayerRef.current.setMap(map);
    } else if (bikeLayerRef.current) {
      bikeLayerRef.current.setMap(null);
    }

    if (details.buildings3d) {
      if ((map.getZoom() ?? 14) < 16) {
        map.setZoom(16);
      }
      map.setTilt(45);
    } else {
      map.setTilt(0);
    }

    return () => {
      trafficLayerRef.current?.setMap(null);
      transitLayerRef.current?.setMap(null);
      bikeLayerRef.current?.setMap(null);
    };
  }, [map, mapsLib, details.traffic, details.transit, details.bicycling, details.buildings3d, baseType]);

  // Draw walking route polylines (white halo + teal selected / slate alternatives)
  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];
    if (!map || !mapsLib || routes.length === 0) {
      lastFittedSigRef.current = '';
      return;
    }

    const ordered = [...routes].sort((a, b) =>
      a.choiceKey === selectedChoice ? 1 : b.choiceKey === selectedChoice ? -1 : 0,
    );

    const bounds = new google.maps.LatLngBounds();
    let pointCount = 0;

    for (const route of ordered) {
      if (route.geometry.length < 2) continue;
      const isSelected = route.choiceKey === selectedChoice;
      const path = route.geometry.map((pt) => ({ lat: pt.lat, lng: pt.lng }));
      for (const pt of path) {
        bounds.extend(pt);
        pointCount += 1;
      }

      const casing = new mapsLib.Polyline({
        path,
        strokeColor: theme === 'dark' ? '#0F172A' : '#FFFFFF',
        strokeOpacity: isSelected ? 0.92 : 0.78,
        strokeWeight: isSelected ? 10 : 7.5,
        zIndex: isSelected ? 40 : 20,
        map,
      });
      const mainLine = new mapsLib.Polyline({
        path,
        strokeColor: isSelected ? SELECTED_ROUTE_COLOR : ALTERNATIVE_ROUTE_COLOR,
        strokeOpacity: isSelected ? 0.98 : 0.9,
        strokeWeight: isSelected ? 6 : 4.5,
        zIndex: isSelected ? 41 : 21,
        clickable: true,
        map,
      });
      mainLine.addListener('click', () => onSelectChoiceRef.current(route.choiceKey));
      polylinesRef.current.push(casing, mainLine);
    }

    const firstPt = routes[0]?.geometry[0];
    const lastPt = routes[0]?.geometry[routes[0].geometry.length - 1];
    const sig =
      firstPt && lastPt
        ? `${firstPt.lat.toFixed(4)},${firstPt.lng.toFixed(4)}->${lastPt.lat.toFixed(4)},${lastPt.lng.toFixed(4)}:${routes.length}`
        : '';

    if (pointCount >= 2 && !hasActivePlaceFocus && sig && sig !== lastFittedSigRef.current) {
      lastFittedSigRef.current = sig;
      map.fitBounds(bounds, { top: 110, bottom: 160, left: 48, right: 48 });
    }

    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [map, mapsLib, routes, selectedChoice, theme, hasActivePlaceFocus]);

  // GPS accuracy circle
  useEffect(() => {
    if (gpsCircleRef.current) {
      gpsCircleRef.current.setMap(null);
      gpsCircleRef.current = null;
    }
    if (!map || !mapsLib || !userGps) return;
    const radius = Math.min(Math.max(userGpsAccuracyMetres ?? 45, 20), 250);
    gpsCircleRef.current = new mapsLib.Circle({
      center: userGps,
      radius,
      strokeColor: '#1A73E8',
      strokeOpacity: 0.5,
      strokeWeight: 1.5,
      fillColor: '#4285F4',
      fillOpacity: 0.16,
      clickable: false,
      map,
    });
    return () => {
      gpsCircleRef.current?.setMap(null);
      gpsCircleRef.current = null;
    };
  }, [map, mapsLib, userGps?.lat, userGps?.lng, userGpsAccuracyMetres]);

  // Focus on GPS when explicitly requested
  useEffect(() => {
    if (!map || !userGps || !gpsFocusSeq || gpsFocusSeq === lastGpsFocusSeqRef.current) return;
    lastGpsFocusSeqRef.current = gpsFocusSeq;
    map.panTo(userGps);
    map.setZoom(16);
  }, [map, userGps, gpsFocusSeq]);

  // Focus on Home button press
  useEffect(() => {
    if (!map || !homeFocusTarget || homeFocusTarget.seq === lastHomeSeqRef.current) return;
    lastHomeSeqRef.current = homeFocusTarget.seq;
    map.panTo({ lat: homeFocusTarget.lat, lng: homeFocusTarget.lng });
    map.setZoom(16);
  }, [map, homeFocusTarget]);

  // Focus on selected Place Details pin
  useEffect(() => {
    if (!map || !selectedPlace) return;
    map.panTo({ lat: selectedPlace.lat, lng: selectedPlace.lng });
    if ((map.getZoom() ?? 14) < 15) {
      map.setZoom(16);
    }
  }, [map, selectedPlace?.id, selectedPlace?.lat, selectedPlace?.lng]);

  return null;
};

/**
 * Primary interactive Google Maps Platform canvas using @vis.gl/react-google-maps,
 * AdvancedMarker, native Traffic/Transit/Bicycling layers, and mandatory usage attribution.
 */
export const GoogleCommuterMap: React.FC<GoogleCommuterMapProps> = ({
  theme,
  lang,
  origin,
  destination,
  homePlace,
  userGps,
  userGpsAccuracyMetres = null,
  gpsFocusSeq = 0,
  gpsNotice = null,
  routes,
  selectedChoice,
  onSelectChoice,
  infrastructure,
  nearbyPlaces = [],
  selectedPlace = null,
  onInspectPlace,
  onOpenStreetView,
  verifiedReports,
  onRequestGps,
  gpsBusy = false,
  showPolice: controlledPolice,
  showHospitals: controlledHospitals,
  showPharmacies: controlledPharmacies,
  onTogglePolice: onControlledPolice,
  onToggleHospitals: onControlledHospitals,
  onTogglePharmacies: onControlledPharmacies,
  onMapCenterChange,
  showSearchAreaButton = false,
  onSearchThisArea,
  hasActivePlaceFocus = false,
  bottomClearance = 'none',
}) => {
  const layersWrapRef = useRef<HTMLDivElement | null>(null);
  const initialLayerState = useRef(
    parsePersistedMapLayerState(
      typeof window !== 'undefined' ? window.localStorage.getItem(LAYER_STORAGE_KEY) : null,
    ),
  );

  const [baseType, setBaseType] = useState<MapBaseType>(initialLayerState.current.baseType);
  const [details, setDetails] = useState<MapDetailToggles>(initialLayerState.current.details);
  const [currentZoom, setCurrentZoom] = useState<number>(14);
  const [layersOpen, setLayersOpen] = useState(false);

  const [localPolice, setLocalPolice] = useState(true);
  const [localHospitals, setLocalHospitals] = useState(true);
  const [localPharmacies, setLocalPharmacies] = useState(false);
  const [showReports, setShowReports] = useState(true);

  const [activeInfoPin, setActiveInfoPin] = useState<{
    title: string;
    subtitle: string;
    detail?: string;
    phone?: string;
    position: LatLng;
  } | null>(null);

  const [homeFocusTarget, setHomeFocusTarget] = useState<{ lat: number; lng: number; seq: number } | null>(null);

  const showPolice = controlledPolice ?? localPolice;
  const showHospitals = controlledHospitals ?? localHospitals;
  const showPharmacies = controlledPharmacies ?? localPharmacies;
  const setShowPolice = onControlledPolice ?? setLocalPolice;
  const setShowHospitals = onControlledHospitals ?? setLocalHospitals;
  const setShowPharmacies = onControlledPharmacies ?? setLocalPharmacies;

  useEffect(() => {
    try {
      window.localStorage.setItem(LAYER_STORAGE_KEY, JSON.stringify({ baseType, details }));
    } catch {
      // Ignore storage quota errors
    }
  }, [baseType, details]);

  useEffect(() => {
    if (!layersOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (layersWrapRef.current && !layersWrapRef.current.contains(e.target as Node)) {
        setLayersOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLayersOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [layersOpen]);

  const activeDetailsCount = countActiveMapDetails(details);
  const activeDetailsList = Object.entries(details)
    .filter(([, on]) => on)
    .map(([k]) => k)
    .join(',');

  const visibleInfra = infrastructure.filter((pt) => {
    if (pt.category === 'police' && !showPolice) return false;
    if (pt.category === 'hospital' && !showHospitals) return false;
    if ((pt.category === 'pharmacy' || pt.category === 'open_24h') && !showPharmacies) return false;
    return true;
  });

  const nearbyToPlot = [...nearbyPlaces];
  if (selectedPlace && !nearbyToPlot.some((p) => p.id === selectedPlace.id)) {
    nearbyToPlot.push(selectedPlace);
  }

  const streetViewQuickTarget = selectedPlace
    ? { position: { lat: selectedPlace.lat, lng: selectedPlace.lng }, title: selectedPlace.name }
    : destination
      ? { position: destination.position, title: destination.label }
      : null;

  return (
    <div
      className="relative w-full h-full"
      data-testid="commuter-map-root"
      data-map-engine="google-maps"
      data-zoom={String(currentZoom)}
      data-base-type={baseType}
      data-active-details={activeDetailsList}
    >
      <GoogleMap
        mapId={GOOGLE_MAPS_MAP_ID}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        defaultCenter={{ lat: 13.0111, lng: 80.2358 }}
        defaultZoom={14}
        mapTypeId={mapBaseTypeToGoogleMapTypeId(baseType)}
        colorScheme={theme === 'dark' ? 'DARK' : 'LIGHT'}
        gestureHandling="greedy"
        disableDefaultUI
        zoomControl
        streetViewControl={false}
        style={{ width: '100%', height: '100%' }}
        onCameraChanged={(ev) => {
          const z = ev.detail.zoom;
          if (typeof z === 'number' && Number.isFinite(z)) {
            setCurrentZoom(Number(z.toFixed(2)));
          }
          const c = ev.detail.center;
          if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
            onMapCenterChange?.({ lat: c.lat, lng: c.lng });
          }
        }}
      >
        <GoogleMapOverlays
          theme={theme}
          baseType={baseType}
          details={details}
          routes={routes}
          selectedChoice={selectedChoice}
          onSelectChoice={onSelectChoice}
          userGps={userGps}
          userGpsAccuracyMetres={userGpsAccuracyMetres}
          gpsFocusSeq={gpsFocusSeq}
          selectedPlace={selectedPlace}
          hasActivePlaceFocus={hasActivePlaceFocus}
          homeFocusTarget={homeFocusTarget}
        />

        {/* Home Pin */}
        {homePlace && (
          <AdvancedMarker
            position={{ lat: homePlace.lat, lng: homePlace.lng }}
            title={`${homePlace.label} (Home)`}
            onClick={() =>
              setActiveInfoPin({
                title: `${homePlace.label} (Home)`,
                subtitle: homePlace.address,
                position: { lat: homePlace.lat, lng: homePlace.lng },
              })
            }
          >
            <div className="w-7 h-7 rounded-[10px] bg-[#007B83] text-white text-xs font-extrabold flex items-center justify-center border-2 border-white shadow-md">
              H
            </div>
          </AdvancedMarker>
        )}

        {/* Origin Ring */}
        {origin && (
          <AdvancedMarker
            position={origin.position}
            title={`Start: ${origin.label}`}
            onClick={() =>
              setActiveInfoPin({
                title: 'Start',
                subtitle: origin.label,
                position: origin.position,
              })
            }
          >
            <div className="w-[18px] h-[18px] rounded-full bg-white border-[4px] border-[#007B83] shadow-md" />
          </AdvancedMarker>
        )}

        {/* Destination Coral-Red Teardrop */}
        {destination && (
          <AdvancedMarker
            position={destination.position}
            title={`Destination: ${destination.label}`}
            zIndex={650}
            onClick={() =>
              setActiveInfoPin({
                title: 'Destination',
                subtitle: destination.label,
                position: destination.position,
              })
            }
          >
            <div className="w-[26px] h-[32px] flex items-center justify-center drop-shadow-md">
              <svg viewBox="0 0 24 30" width="24" height="30" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path
                  d="M12 1C5.9 1 1 5.9 1 12c0 8.2 11 17 11 17s11-8.8 11-17c0-6.1-4.9-11-11-11z"
                  fill="#EA4335"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
                <circle cx="12" cy="11.5" r="4" fill="#960A0A" />
              </svg>
            </div>
          </AdvancedMarker>
        )}

        {/* Live GPS Blue Dot */}
        {userGps && (
          <AdvancedMarker
            position={userGps}
            title={t(lang, 'currentLocationPin')}
            zIndex={700}
          >
            <div className="relative w-7 h-7 flex items-center justify-center">
              <span className="absolute inset-0 rounded-full bg-[#1A73E8]/25" />
              <span className="w-3.5 h-3.5 rounded-full bg-[#1A73E8] border-[3px] border-white shadow" />
            </div>
          </AdvancedMarker>
        )}

        {/* Verified Police / Hospital / 24h Pharmacy Pins */}
        {visibleInfra.map((pt) => {
          const bg =
            pt.category === 'police'
              ? 'bg-[#007B83]'
              : pt.category === 'hospital'
                ? 'bg-[#D93025]'
                : 'bg-[#146C2E]';
          const symbol = pt.category === 'police' ? 'P' : pt.category === 'hospital' ? '+' : '24';
          return (
            <AdvancedMarker
              key={pt.id}
              position={pt.position}
              title={pt.name}
              onClick={() =>
                setActiveInfoPin({
                  title: pt.name,
                  subtitle: pt.address,
                  detail: pt.openHours,
                  phone: pt.phone,
                  position: pt.position,
                })
              }
            >
              <div
                className={`w-6 h-6 rounded-full ${bg} text-white text-[11px] font-extrabold flex items-center justify-center border-2 border-white shadow-md`}
              >
                {symbol}
              </div>
            </AdvancedMarker>
          );
        })}

        {/* Verified Community Advisory Pins */}
        {showReports &&
          verifiedReports.map((rep) => (
            <AdvancedMarker
              key={rep.id}
              position={{ lat: rep.lat, lng: rep.lng }}
              title={`Verified Advisory · ${rep.areaName}`}
              onClick={() =>
                setActiveInfoPin({
                  title: `Verified Advisory · ${rep.areaName}`,
                  subtitle: rep.description,
                  position: { lat: rep.lat, lng: rep.lng },
                })
              }
            >
              <div className="w-[22px] h-[22px] rounded-full bg-[#D97706] text-white text-xs font-extrabold flex items-center justify-center border-2 border-white shadow-md">
                !
              </div>
            </AdvancedMarker>
          ))}

        {/* Nearby Explorer & Selected Place Pins */}
        {nearbyToPlot.map((place) => {
          const isFocused = selectedPlace?.id === place.id;
          const catBg =
            place.category === 'hospital'
              ? 'bg-[#D93025]'
              : place.category === 'pharmacy'
                ? 'bg-[#146C2E]'
                : place.category === 'atm'
                  ? 'bg-[#5E6AD2]'
                  : place.category === 'food' || place.category === 'open_24h'
                    ? 'bg-[#E8710A]'
                    : place.category === 'transit'
                      ? 'bg-[#6B7682]'
                      : 'bg-[#007B83]';
          const catSym =
            place.category === 'hospital'
              ? 'H'
              : place.category === 'pharmacy'
                ? 'Rx'
                : place.category === 'atm'
                  ? '₹'
                  : place.category === 'food' || place.category === 'open_24h'
                    ? 'F'
                    : place.category === 'transit'
                      ? 'T'
                      : place.category === 'police'
                        ? 'P'
                        : '•';
          return (
            <AdvancedMarker
              key={place.id}
              position={{ lat: place.lat, lng: place.lng }}
              title={place.name}
              zIndex={isFocused ? 800 : 350}
              onClick={() => onInspectPlace?.(place)}
            >
              {isFocused ? (
                <div className="w-7 h-9 flex items-center justify-center drop-shadow-md">
                  <svg viewBox="0 0 24 30" width="26" height="33" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                    <path
                      d="M12 1C5.9 1 1 5.9 1 12c0 8.2 11 17 11 17s11-8.8 11-17c0-6.1-4.9-11-11-11z"
                      fill="#EA4335"
                      stroke="#FFFFFF"
                      strokeWidth="2"
                    />
                    <circle cx="12" cy="11.5" r="4.2" fill="#960A0A" />
                  </svg>
                </div>
              ) : (
                <div
                  className={`w-[26px] h-[26px] rounded-full ${catBg} text-white text-[11px] font-extrabold flex items-center justify-center border-2 border-white shadow-md`}
                >
                  {catSym}
                </div>
              )}
            </AdvancedMarker>
          );
        })}

        {/* Active InfoWindow */}
        {activeInfoPin && (
          <InfoWindow
            position={activeInfoPin.position}
            maxWidth={240}
            onCloseClick={() => setActiveInfoPin(null)}
          >
            <div className="text-xs text-[#1F1F1F] space-y-1 p-0.5">
              <div className="font-bold leading-snug">{activeInfoPin.title}</div>
              <div className="text-[#5E6368] leading-snug">{activeInfoPin.subtitle}</div>
              {activeInfoPin.detail && (
                <div className="text-[#146C2E] font-medium">{activeInfoPin.detail}</div>
              )}
              {activeInfoPin.phone && (
                <a
                  href={`tel:${activeInfoPin.phone.replace(/[^+\d]/g, '')}`}
                  className="inline-block text-[#007B83] font-semibold underline"
                >
                  Call {activeInfoPin.phone}
                </a>
              )}
              {onOpenStreetView && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenStreetView({
                        position: activeInfoPin.position,
                        title: activeInfoPin.title,
                      })
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#007B83] hover:underline"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Preview in Street View
                  </button>
                </div>
              )}
            </div>
          </InfoWindow>
        )}
      </GoogleMap>

      {/* Non-blocking GPS Notice */}
      {gpsNotice && (
        <div
          role="status"
          className="absolute top-[118px] md:top-16 left-1/2 -translate-x-1/2 z-[430] max-w-xs sm:max-w-md px-4 py-2 rounded-full bg-[#1F1F1F]/92 dark:bg-[#282A2D]/95 text-white text-xs font-medium gmap-shadow-lg text-center"
        >
          {gpsNotice}
        </div>
      )}

      {/* Floating "Search this area" Pill */}
      {showSearchAreaButton && onSearchThisArea && !gpsNotice && (
        <button
          type="button"
          onClick={onSearchThisArea}
          data-testid="search-this-area-btn"
          className="absolute top-[116px] md:top-[52px] left-1/2 -translate-x-1/2 z-[435] h-8 px-3.5 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#007B83] dark:text-[#56C8D0] text-xs font-semibold gmap-shadow-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
        >
          <Search className="w-3.5 h-3.5" aria-hidden="true" />
          {t(lang, 'searchThisArea')}
        </button>
      )}

      {/* Floating Street View Quick-Preview Pill (Desktop bottom-left next to Layers, Mobile bottom-left above sheet; hidden during HUD) */}
      {onOpenStreetView && streetViewQuickTarget && (
        <button
          type="button"
          onClick={() => onOpenStreetView(streetViewQuickTarget)}
          data-testid="map-streetview-btn"
          aria-label={`Open Street View for ${streetViewQuickTarget.title}`}
          className={`${bottomClearance === 'hud' ? 'hidden md:flex ' : 'flex '}absolute left-3 bottom-[56dvh] md:bottom-6 md:left-[100px] z-[425] h-10 md:h-[74px] px-3.5 md:px-3 rounded-xl bg-white/95 dark:bg-[#282A2D]/95 hover:bg-[#D3F0F4] dark:hover:bg-[#1E3B3F] border-2 border-white dark:border-[#3C4043] gmap-shadow-lg md:flex-col items-center justify-center gap-1.5 md:gap-1 text-[#004F54] dark:text-[#8CE0E5] transition-colors`}
        >
          <span className="w-6 h-6 md:w-8 md:h-8 rounded-lg bg-[#D3F0F4] dark:bg-[#007B83]/35 flex items-center justify-center text-[#007B83] dark:text-[#8CE0E5]">
            <Eye className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="text-[11px] font-semibold leading-none whitespace-nowrap">
            Street View
          </span>
        </button>
      )}

      {/* Iconic Google Maps Bottom-Left Square "Layers" Thumbnail (Desktop) & Top-Right Circular Button (Mobile; hidden during HUD) */}
      <div
        ref={layersWrapRef}
        className={`${bottomClearance === 'hud' ? 'hidden md:block ' : ''}absolute right-3 top-[116px] md:right-auto md:top-auto md:left-4 md:bottom-6 ${
          layersOpen ? 'z-[720]' : 'z-[430]'
        }`}
      >
        <button
          type="button"
          onClick={() => setLayersOpen((prev) => !prev)}
          aria-expanded={layersOpen}
          aria-label={t(lang, 'layersButton')}
          data-testid="layers-thumbnail-btn"
          className="hidden md:block relative w-[74px] h-[74px] rounded-xl overflow-hidden border-2 border-white dark:border-[#3C4043] gmap-shadow-lg group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007B83]"
        >
          <div
            className={`absolute inset-0 transition-transform duration-200 group-hover:scale-105 ${
              baseType === 'satellite'
                ? 'bg-gradient-to-br from-[#162C20] via-[#274636] to-[#1A2930]'
                : baseType === 'terrain'
                  ? 'bg-gradient-to-br from-[#B9E8C4] via-[#E5F2E8] to-[#E3DFCA]'
                  : 'bg-[#F1F3F4]'
            }`}
          >
            <svg viewBox="0 0 74 74" className="w-full h-full" aria-hidden="true">
              {baseType === 'default' && (
                <>
                  <path d="M46 -4 L 78 -4 L 78 36 Q 60 32, 52 18 Z" fill="#89D4EC" />
                  <rect x="6" y="42" width="24" height="22" rx="6" fill="#B9E8C4" />
                </>
              )}
              <path
                d="M18 -4 L 30 78"
                stroke={baseType === 'satellite' ? '#E8EAED' : '#FFFFFF'}
                strokeWidth="4.5"
                fill="none"
              />
              <path
                d="M-4 18 L 78 54"
                stroke={baseType === 'satellite' ? '#BDC1C6' : '#FFFFFF'}
                strokeWidth="3.5"
                fill="none"
              />
              <path d="M-4 52 Q 24 44, 46 48 T 78 36" stroke="#A8B5C0" strokeWidth="2.5" fill="none" />
              <path
                d="M-4 46 Q 22 34, 42 40 T 78 24"
                stroke={baseType === 'satellite' ? '#56C8D0' : '#007B83'}
                strokeWidth="3.5"
                fill="none"
              />
            </svg>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/80 via-black/45 to-transparent flex items-end justify-center pb-1.5 gap-1">
            <Layers className="w-3.5 h-3.5 text-white shrink-0" aria-hidden="true" />
            <span className="text-[11px] font-semibold text-white leading-none">
              {lang === 'ta' ? 'அடுக்கு' : 'Layers'}
            </span>
          </div>
          {(baseType !== 'default' || activeDetailsCount > 0) && (
            <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-[#007B83] text-white text-[9.5px] font-bold tabular-nums shadow">
              {activeDetailsCount > 0 ? activeDetailsCount : baseType === 'satellite' ? 'SAT' : 'TER'}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setLayersOpen((prev) => !prev)}
          aria-expanded={layersOpen}
          aria-label={t(lang, 'layersButton')}
          className={`md:hidden relative w-11 h-11 rounded-full gmap-shadow flex items-center justify-center transition-colors ${
            layersOpen || baseType !== 'default' || activeDetailsCount > 0
              ? 'bg-[#007B83] text-white'
              : 'bg-[#C8ECF0] hover:bg-[#B8E5EA] dark:bg-[#1E3B3F] text-[#004F54] dark:text-[#8CE0E5]'
          }`}
        >
          <Layers className="w-5 h-5" aria-hidden="true" />
          {activeDetailsCount > 0 && (
            <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#004F54] text-white text-[9px] font-bold flex items-center justify-center border border-white">
              {activeDetailsCount}
            </span>
          )}
        </button>

        {layersOpen && (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setLayersOpen(false);
            }}
            className="fixed inset-0 z-[720] bg-black/40 backdrop-blur-[2px] flex items-start justify-center pt-16 px-3 md:absolute md:inset-auto md:bottom-[86px] md:left-0 md:z-[720] md:bg-transparent md:backdrop-blur-none md:p-0 md:block"
          >
            <MapLayersPanel
              lang={lang}
              baseType={baseType}
              details={details}
              currentZoom={currentZoom}
              buildingsCount={0}
              showPolice={showPolice}
              showHospitals={showHospitals}
              showPharmacies={showPharmacies}
              showReports={showReports}
              onChangeBaseType={setBaseType}
              onToggleDetail={(key) => setDetails((prev) => ({ ...prev, [key]: !prev[key] }))}
              onTogglePolice={setShowPolice}
              onToggleHospitals={setShowHospitals}
              onTogglePharmacies={setShowPharmacies}
              onToggleReports={setShowReports}
              onClose={() => setLayersOpen(false)}
            />
          </div>
        )}
      </div>

      {/* Bottom-Right My Location & Home Stack (Lifted cleanly above mobile bottom sheet / HUD bar) */}
      <div
        className={`absolute right-3 ${
          bottomClearance === 'hud'
            ? 'bottom-[96px]'
            : bottomClearance === 'sheet'
              ? 'bottom-[48dvh]'
              : 'bottom-6'
        } md:bottom-[132px] z-[420] flex flex-col items-center gap-1.5 md:gap-2 transition-all duration-200`}
      >
        {homePlace && (
          <button
            type="button"
            onClick={() =>
              setHomeFocusTarget({ lat: homePlace.lat, lng: homePlace.lng, seq: Date.now() })
            }
            aria-label={`Center map on ${homePlace.label}`}
            title={`Center map on ${homePlace.label}`}
            className="w-10 h-10 md:w-9 md:h-9 rounded-full md:rounded-lg bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#007B83] dark:text-[#56C8D0] gmap-shadow flex items-center justify-center transition-colors"
          >
            <Home className="w-4 h-4" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={onRequestGps}
          disabled={gpsBusy}
          aria-label={t(lang, 'recenterGps')}
          title={t(lang, 'recenterGps')}
          className="w-10 h-10 md:w-9 md:h-9 rounded-full md:rounded-lg bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#5E6368] dark:text-[#E8EAED] gmap-shadow flex items-center justify-center transition-colors"
        >
          <Crosshair
            className={`w-4.5 h-4.5 md:w-4 md:h-4 ${userGps ? 'text-[#1A73E8] dark:text-[#60A5FA]' : ''} ${gpsBusy ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
        </button>
      </div>
    </div>
  );
};
