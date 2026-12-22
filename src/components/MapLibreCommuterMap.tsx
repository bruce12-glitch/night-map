import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';
import { Crosshair, Home, Layers, Search } from 'lucide-react';
import type { CommuterRouteChoice } from '../domain/commuterRouting';
import {
  countActiveMapDetails,
  parsePersistedMapLayerState,
  type MapBaseType,
  type MapDetailToggles,
} from '../domain/mapLayers';
import { resolveVectorMapConfig } from '../domain/vectorMapStyle';
import type { LatLng } from '../domain/types';
import { t } from '../i18n/translations';
import type { CommuterMapProps } from './CommuterMap';
import { MapLayersPanel } from './MapLayersPanel';

const LAYER_STORAGE_KEY = 'nightmaps_map_layers_v1';
const SELECTED_ROUTE_COLOR = '#007B83';
const ALTERNATIVE_ROUTE_COLOR = '#8E9AA6';
const PMTILES_URL = (import.meta.env.VITE_PMTILES_URL as string | undefined)?.trim() || '';

let pmtilesRegistered = false;
function ensurePmtilesProtocol(): void {
  if (pmtilesRegistered) return;
  maplibregl.setWorkerUrl(maplibreWorkerUrl);
  const protocol = new Protocol();
  maplibregl.addProtocol('pmtiles', protocol.tile);
  pmtilesRegistered = true;
}

function makeDotMarker(color: string, size: number, title: string, border = '#FFFFFF'): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.style.width = `${size}px`;
  btn.style.height = `${size}px`;
  btn.style.borderRadius = '9999px';
  btn.style.backgroundColor = color;
  btn.style.border = `2.5px solid ${border}`;
  btn.style.boxShadow = '0 1px 4px rgba(0,0,0,0.32)';
  btn.style.cursor = 'pointer';
  btn.style.padding = '0';
  return btn;
}

export interface MapLibreCommuterMapProps extends CommuterMapProps {
  onFallbackToLeaflet?: () => void;
}

/**
 * Hardware-accelerated MapLibre GL JS vector map supporting Protomaps `.pmtiles` archives,
 * dynamic 3D `fill-extrusion` buildings, and instant light/dark style transitions.
 * Falls back cleanly to Leaflet `CommuterMap` only on WebGL failure or context loss.
 */
export const MapLibreCommuterMap: React.FC<MapLibreCommuterMapProps> = ({
  theme,
  lang,
  origin,
  destination,
  homePlace,
  userGps,
  gpsFocusSeq = 0,
  gpsNotice = null,
  routes,
  selectedChoice,
  onSelectChoice,
  infrastructure,
  nearbyPlaces = [],
  selectedPlace = null,
  onInspectPlace,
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
  focusStep = null,
  bottomClearance = 'none',
  onFallbackToLeaflet,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const layersWrapRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const stepMarkerRef = useRef<maplibregl.Marker | null>(null);
  const styleLoadedRef = useRef(false);
  const lastGpsFocusSeqRef = useRef(0);
  const lastStepFocusSeqRef = useRef(0);
  const lastFittedSigRef = useRef('');
  const lastStyleSigRef = useRef('');
  const onSelectChoiceRef = useRef(onSelectChoice);
  onSelectChoiceRef.current = onSelectChoice;
  const onInspectPlaceRef = useRef(onInspectPlace);
  onInspectPlaceRef.current = onInspectPlace;
  const onMapCenterChangeRef = useRef(onMapCenterChange);
  onMapCenterChangeRef.current = onMapCenterChange;
  const onFallbackRef = useRef(onFallbackToLeaflet);
  onFallbackRef.current = onFallbackToLeaflet;
  const routesRef = useRef(routes);
  routesRef.current = routes;
  const selectedChoiceRef = useRef(selectedChoice);
  selectedChoiceRef.current = selectedChoice;

  const initialLayerState = useRef(
    parsePersistedMapLayerState(
      typeof window !== 'undefined' ? window.localStorage.getItem(LAYER_STORAGE_KEY) : null,
    ),
  );
  const [baseType, setBaseType] = useState<MapBaseType>(initialLayerState.current.baseType);
  const [details, setDetails] = useState<MapDetailToggles>(initialLayerState.current.details);
  const [currentZoom, setCurrentZoom] = useState<number>(14);
  const [layersOpen, setLayersOpen] = useState(false);
  const [internalPolice, setInternalPolice] = useState(true);
  const [internalHospitals, setInternalHospitals] = useState(true);
  const [internalPharmacies, setInternalPharmacies] = useState(false);
  const [showReports, setShowReports] = useState(true);
  const [styleReadySeq, setStyleReadySeq] = useState(0);

  const showPolice = controlledPolice ?? internalPolice;
  const showHospitals = controlledHospitals ?? internalHospitals;
  const showPharmacies = controlledPharmacies ?? internalPharmacies;
  const setShowPolice = onControlledPolice ?? setInternalPolice;
  const setShowHospitals = onControlledHospitals ?? setInternalHospitals;
  const setShowPharmacies = onControlledPharmacies ?? setInternalPharmacies;

  useEffect(() => {
    try {
      window.localStorage.setItem(LAYER_STORAGE_KEY, JSON.stringify({ baseType, details }));
    } catch {
      // Ignore storage quota errors
    }
  }, [baseType, details]);

  // Close Map Layers popover on outside click or Escape
  useEffect(() => {
    if (!layersOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLayersOpen(false);
    };
    const onDocClick = (e: MouseEvent) => {
      if (layersWrapRef.current && !layersWrapRef.current.contains(e.target as Node)) {
        setLayersOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDocClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDocClick);
    };
  }, [layersOpen]);

  const syncRouteLayers = useCallback(
    (map: maplibregl.Map, currentRoutes: typeof routes, choice: CommuterRouteChoice) => {
      if (!styleLoadedRef.current) return;
      const features = [...currentRoutes]
        .sort((a, b) => (a.choiceKey === choice ? 1 : b.choiceKey === choice ? -1 : 0))
        .filter((r) => r.geometry.length >= 2)
        .map((r) => ({
          type: 'Feature' as const,
          properties: {
            choiceKey: r.choiceKey,
            selected: r.choiceKey === choice ? 1 : 0,
          },
          geometry: {
            type: 'LineString' as const,
            coordinates: r.geometry.map((p) => [p.lng, p.lat]),
          },
        }));

      const data = { type: 'FeatureCollection' as const, features };
      const existing = map.getSource('nightmaps-routes') as maplibregl.GeoJSONSource | undefined;
      if (existing) {
        existing.setData(data);
        return;
      }

      try {
        map.addSource('nightmaps-routes', { type: 'geojson', data });
        map.addLayer({
          id: 'nightmaps-routes-casing',
          type: 'line',
          source: 'nightmaps-routes',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': ['case', ['==', ['get', 'selected'], 1], 10, 6],
            'line-opacity': 0.92,
          },
        });
        map.addLayer({
          id: 'nightmaps-routes-line',
          type: 'line',
          source: 'nightmaps-routes',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': [
              'case',
              ['==', ['get', 'selected'], 1],
              SELECTED_ROUTE_COLOR,
              ALTERNATIVE_ROUTE_COLOR,
            ],
            'line-width': ['case', ['==', ['get', 'selected'], 1], 6, 4],
            'line-opacity': ['case', ['==', ['get', 'selected'], 1], 0.98, 0.85],
          },
        });
        map.on('click', 'nightmaps-routes-line', (e: maplibregl.MapLayerMouseEvent) => {
          const picked = e.features?.[0]?.properties?.choiceKey as CommuterRouteChoice | undefined;
          if (picked) onSelectChoiceRef.current(picked);
        });
        map.on('mouseenter', 'nightmaps-routes-line', () => {
          map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', 'nightmaps-routes-line', () => {
          map.getCanvas().style.cursor = '';
        });
      } catch {
        // Style may still be transitioning; style.load retries immediately
      }
    },
    [],
  );

  const syncBuildings3dLayer = useCallback(
    (map: maplibregl.Map, enabled: boolean, isDark: boolean) => {
      if (!styleLoadedRef.current || !map.getSource('chennai_vector')) return;
      const hasLayer = Boolean(map.getLayer('buildings-3d'));
      if (enabled && !hasLayer) {
        try {
          map.addLayer({
            id: 'buildings-3d',
            type: 'fill-extrusion',
            source: 'chennai_vector',
            'source-layer': 'buildings',
            minzoom: 15,
            paint: {
              'fill-extrusion-color': isDark ? '#2E4348' : '#CFE6E8',
              'fill-extrusion-height': ['coalesce', ['to-number', ['get', 'height']], 12],
              'fill-extrusion-base': 0,
              'fill-extrusion-opacity': 0.85,
            },
          });
        } catch {
          // Ignore duplicate layer race
        }
      } else if (!enabled && hasLayer) {
        try {
          map.removeLayer('buildings-3d');
        } catch {
          // Ignore missing layer race
        }
      }
    },
    [],
  );

  // Initialize MapLibre once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    ensurePmtilesProtocol();
    const initialCfg = resolveVectorMapConfig({
      pmtilesUrl: PMTILES_URL,
      baseType,
      theme,
      buildings3d: details.buildings3d,
      zoom: 14,
    });
    lastStyleSigRef.current = `${baseType}|${theme}`;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: initialCfg.style,
        center: [80.2358, 13.0111],
        zoom: 14,
        pitch: details.buildings3d ? 35 : 0,
        attributionControl: { compact: true },
      });
    } catch {
      onFallbackRef.current?.();
      return;
    }

    const onStyleReady = () => {
      styleLoadedRef.current = true;
      // Immediately restore routes & 3D buildings whenever initial load or setStyle completes
      syncRouteLayers(map, routesRef.current, selectedChoiceRef.current);
      syncBuildings3dLayer(map, details.buildings3d && map.getZoom() >= 15, theme === 'dark');
      setStyleReadySeq((n) => n + 1);
    };

    if (typeof window !== 'undefined' && window.matchMedia?.('(min-width: 768px)').matches) {
      map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    }
    map.on('load', onStyleReady);
    map.on('style.load', onStyleReady);
    map.on('zoomend', () => {
      setCurrentZoom(Number(map.getZoom().toFixed(2)));
    });
    map.on('moveend', () => {
      const c = map.getCenter();
      if (Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
        onMapCenterChangeRef.current?.({ lat: c.lat, lng: c.lng });
      }
    });
    map.getCanvas().addEventListener('webglcontextlost', (ev: Event) => {
      ev.preventDefault();
      onFallbackRef.current?.();
    });

    mapRef.current = map;
    return () => {
      styleLoadedRef.current = false;
      stepMarkerRef.current?.remove();
      stepMarkerRef.current = null;
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [syncRouteLayers, syncBuildings3dLayer]);

  // Only call setStyle when baseType or theme actually changes (never mid-zoom!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const sig = `${baseType}|${theme}`;
    if (lastStyleSigRef.current === sig) return;
    lastStyleSigRef.current = sig;
    styleLoadedRef.current = false;
    const cfg = resolveVectorMapConfig({
      pmtilesUrl: PMTILES_URL,
      baseType,
      theme,
      buildings3d: details.buildings3d,
      zoom: map.getZoom(),
    });
    map.setStyle(cfg.style, { diff: false });
  }, [baseType, theme]);

  // Toggle 3D extrusion layer dynamically on pmtiles vector maps without reloading tiles
  const showBuildings3d = details.buildings3d && currentZoom >= 15;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current) return;
    syncBuildings3dLayer(map, showBuildings3d, theme === 'dark');
    if (map.getSource('chennai_vector')) {
      map.easeTo({ pitch: showBuildings3d ? 45 : 0, duration: 220 });
    }
  }, [showBuildings3d, theme, styleReadySeq, syncBuildings3dLayer]);

  // Sync routes & camera fit (padding respects mobile sheet / HUD)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current) return;
    syncRouteLayers(map, routes, selectedChoice);

    const active = routes.find((r) => r.choiceKey === selectedChoice) ?? routes[0];
    if (!active || active.geometry.length < 2 || hasActivePlaceFocus || focusStep) return;
    const sig = `${active.geometry[0].lat.toFixed(4)},${active.geometry[0].lng.toFixed(4)}->${active.geometry[active.geometry.length - 1].lat.toFixed(4)},${active.geometry[active.geometry.length - 1].lng.toFixed(4)}`;
    if (lastFittedSigRef.current === sig) return;
    lastFittedSigRef.current = sig;

    const bounds = new maplibregl.LngLatBounds();
    active.geometry.forEach((p) => bounds.extend([p.lng, p.lat]));
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    map.fitBounds(bounds, {
      padding: isMobile
        ? { top: 120, right: 44, bottom: bottomClearance === 'sheet' ? 300 : 120, left: 44 }
        : { top: 72, right: 72, bottom: 72, left: 72 },
      maxZoom: 16,
      duration: 420,
    });
  }, [routes, selectedChoice, styleReadySeq, hasActivePlaceFocus, focusStep, bottomClearance, syncRouteLayers]);

  // Smoothly focus active navigation turn with highlighted maneuver ring
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!focusStep) {
      stepMarkerRef.current?.remove();
      stepMarkerRef.current = null;
      return;
    }
    const { position, heading, seq } = focusStep;
    if (!Number.isFinite(position.lat) || !Number.isFinite(position.lng)) return;

    if (!stepMarkerRef.current) {
      const el = makeDotMarker('#004F54', 22, focusStep.label || 'Next turn', '#8CE0E5');
      stepMarkerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([position.lng, position.lat])
        .addTo(map);
    } else {
      stepMarkerRef.current.setLngLat([position.lng, position.lat]);
    }

    if (seq !== lastStepFocusSeqRef.current) {
      lastStepFocusSeqRef.current = seq;
      map.easeTo({
        center: [position.lng, position.lat],
        zoom: Math.max(map.getZoom(), 16.5),
        bearing: typeof heading === 'number' && Number.isFinite(heading) ? heading : map.getBearing(),
        pitch: 35,
        duration: 500,
      });
    }
  }, [focusStep]);

  // Sync markers (DOM textContent/title only — zero HTML interpolation)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    const pushMarker = (
      pos: LatLng,
      el: HTMLElement,
      popupText?: string,
      onClick?: () => void,
    ) => {
      if (!Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) return;
      if (onClick) el.addEventListener('click', onClick);
      const marker = new maplibregl.Marker({ element: el }).setLngLat([pos.lng, pos.lat]);
      if (popupText) {
        const popupEl = document.createElement('div');
        popupEl.style.fontSize = '12px';
        popupEl.style.color = '#1F1F1F';
        popupEl.textContent = popupText;
        marker.setPopup(new maplibregl.Popup({ offset: 14 }).setDOMContent(popupEl));
      }
      marker.addTo(map);
      markersRef.current.push(marker);
    };

    if (homePlace) {
      pushMarker(
        { lat: homePlace.lat, lng: homePlace.lng },
        makeDotMarker('#004F54', 18, `${homePlace.label} (Home)`),
        `${homePlace.label} (Home)`,
      );
    }
    if (origin) {
      pushMarker(origin.position, makeDotMarker('#007B83', 14, origin.label), origin.label);
    }
    if (destination) {
      pushMarker(destination.position, makeDotMarker('#D93025', 18, destination.label), destination.label);
    }
    if (userGps) {
      pushMarker(userGps, makeDotMarker('#1A73E8', 15, 'Your Location'));
    }

    for (const pt of infrastructure) {
      if (pt.category === 'police' && !showPolice) continue;
      if (pt.category === 'hospital' && !showHospitals) continue;
      if (pt.category === 'pharmacy' && !showPharmacies) continue;
      const color =
        pt.category === 'police'
          ? '#1A73E8'
          : pt.category === 'hospital'
            ? '#D93025'
            : '#146C2E';
      pushMarker(pt.position, makeDotMarker(color, 11, pt.name), pt.name);
    }

    for (const p of nearbyPlaces) {
      pushMarker(
        { lat: p.lat, lng: p.lng },
        makeDotMarker('#007B83', 12, p.name),
        undefined,
        () => onInspectPlaceRef.current?.(p),
      );
    }

    if (showReports) {
      for (const rep of verifiedReports) {
        pushMarker(
          { lat: rep.lat, lng: rep.lng },
          makeDotMarker('#E8710A', 12, `${rep.areaName}: ${rep.description}`),
          `${rep.areaName}: ${rep.description}`,
        );
      }
    }
  }, [
    homePlace,
    origin,
    destination,
    userGps,
    infrastructure,
    nearbyPlaces,
    verifiedReports,
    showPolice,
    showHospitals,
    showPharmacies,
    showReports,
  ]);

  // Focus selected place or explicit GPS button press
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedPlace) return;
    map.flyTo({ center: [selectedPlace.lng, selectedPlace.lat], zoom: Math.max(map.getZoom(), 16) });
  }, [selectedPlace?.id]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !userGps || gpsFocusSeq <= lastGpsFocusSeqRef.current) return;
    lastGpsFocusSeqRef.current = gpsFocusSeq;
    map.flyTo({ center: [userGps.lng, userGps.lat], zoom: 16 });
  }, [userGps, gpsFocusSeq]);

  const activeDetailsCount = countActiveMapDetails(details);
  const activeMode = resolveVectorMapConfig({ pmtilesUrl: PMTILES_URL, baseType, theme }).mode;
  const mobileBottomClass =
    bottomClearance === 'hud'
      ? 'bottom-[104px]'
      : bottomClearance === 'sheet'
        ? 'bottom-[48dvh]'
        : 'bottom-6';

  return (
    <div
      className="relative w-full h-full"
      data-testid="commuter-map-root"
      data-map-engine="maplibre"
      data-vector-mode={activeMode}
      data-zoom={String(currentZoom)}
      data-base-type={baseType}
    >
      <div ref={containerRef} className="w-full h-full" />

      {showSearchAreaButton && onSearchThisArea && (
        <div className="absolute top-[116px] md:top-14 left-1/2 -translate-x-1/2 z-[460]">
          <button
            type="button"
            onClick={onSearchThisArea}
            className="h-9 px-4 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#007B83] dark:text-[#8CE0E5] text-xs font-semibold gmap-shadow inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Search className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t(lang, 'searchThisArea')}</span>
          </button>
        </div>
      )}

      {gpsNotice && (
        <div
          role="status"
          className="absolute top-[118px] md:top-16 left-1/2 -translate-x-1/2 z-[460] max-w-[90vw] px-3.5 py-2 rounded-full bg-[#1F1F1F]/92 dark:bg-[#282A2D]/95 text-[11.5px] font-medium text-white gmap-shadow text-center"
        >
          {gpsNotice}
        </div>
      )}

      {/* Map Layers Popover Trigger — hidden on mobile during Live Walk HUD so right rail stays unobstructed */}
      <div
        ref={layersWrapRef}
        className={`${bottomClearance === 'hud' ? 'hidden md:block ' : ''}absolute right-3 top-[116px] md:right-auto md:top-auto md:left-4 md:bottom-6 ${
          layersOpen ? 'z-[720]' : 'z-[435]'
        }`}
      >
        <button
          type="button"
          onClick={() => setLayersOpen((prev) => !prev)}
          aria-expanded={layersOpen}
          data-testid="map-layers-btn"
          className={`relative h-10 md:h-11 px-3 rounded-full md:rounded-xl gmap-shadow inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
            layersOpen
              ? 'bg-[#007B83] text-white'
              : 'bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#1F1F1F] dark:text-[#E8EAED]'
          }`}
        >
          <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="hidden md:inline">{t(lang, 'layersTitle')}</span>
          {activeDetailsCount > 0 && (
            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#004F54] text-white text-[10px] font-bold inline-flex items-center justify-center">
              {activeDetailsCount}
            </span>
          )}
        </button>
        {layersOpen && (
          <div className="absolute right-0 top-full mt-2 md:right-auto md:top-auto md:left-0 md:bottom-full md:mt-0 md:mb-2">
            <MapLayersPanel
              lang={lang}
              baseType={baseType}
              details={details}
              currentZoom={currentZoom}
              buildingsCount={0}
              showPolice={showPolice}
              showHospitals={showHospitals}
              showPharmacies={showPharmacies}
              onChangeBaseType={setBaseType}
              onToggleDetail={(key) =>
                setDetails((prev) => ({ ...prev, [key]: !prev[key] }))
              }
              onTogglePolice={setShowPolice}
              onToggleHospitals={setShowHospitals}
              onTogglePharmacies={setShowPharmacies}
              showReports={showReports}
              onToggleReports={setShowReports}
              onClose={() => setLayersOpen(false)}
            />
          </div>
        )}
      </div>

      {/* Home & GPS Focus Buttons (lifted cleanly above mobile bottom sheet / HUD bar and desktop NavigationControl) */}
      <div className={`absolute right-3 ${mobileBottomClass} md:bottom-[140px] z-[435] flex flex-col gap-2 transition-all duration-200`}>
        {homePlace && (
          <button
            type="button"
            onClick={() =>
              mapRef.current?.flyTo({ center: [homePlace.lng, homePlace.lat], zoom: 16 })
            }
            aria-label={t(lang, 'goHome')}
            title={t(lang, 'goHome')}
            className="w-10 h-10 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#007B83] dark:text-[#56C8D0] gmap-shadow flex items-center justify-center"
          >
            <Home className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={onRequestGps}
          disabled={gpsBusy}
          aria-label={t(lang, 'myLocation')}
          title={t(lang, 'myLocation')}
          className="w-10 h-10 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#1A73E8] gmap-shadow flex items-center justify-center disabled:opacity-60"
        >
          <Crosshair className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
