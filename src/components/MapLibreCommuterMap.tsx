import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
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
import { t, type Lang } from '../i18n/translations';
import type { CommuterMapProps } from './CommuterMap';
import { MapLayersPanel } from './MapLayersPanel';

const LAYER_STORAGE_KEY = 'nightmaps_map_layers_v1';
const SELECTED_ROUTE_COLOR = '#007B83';
const ALTERNATIVE_ROUTE_COLOR = '#A8B5C0';
const PMTILES_URL = (import.meta.env.VITE_PMTILES_URL as string | undefined)?.trim() || '';

let pmtilesRegistered = false;
function ensurePmtilesProtocol(): void {
  if (pmtilesRegistered) return;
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
  btn.style.boxShadow = '0 1px 4px rgba(0,0,0,0.28)';
  btn.style.cursor = 'pointer';
  btn.style.padding = '0';
  return btn;
}

export interface MapLibreCommuterMapProps extends CommuterMapProps {
  onFallbackToLeaflet?: () => void;
}

/**
 * Hardware-accelerated MapLibre GL JS vector map supporting Protomaps `.pmtiles` archives,
 * native 3D `fill-extrusion` buildings, and instant light/dark style transitions.
 * Falls back cleanly to Leaflet `CommuterMap` on WebGL context loss or unrecoverable error.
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
  onFallbackToLeaflet,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const layersWrapRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const lastGpsFocusSeqRef = useRef(0);
  const lastFittedSigRef = useRef('');
  const onSelectChoiceRef = useRef(onSelectChoice);
  onSelectChoiceRef.current = onSelectChoice;
  const onInspectPlaceRef = useRef(onInspectPlace);
  onInspectPlaceRef.current = onInspectPlace;
  const onMapCenterChangeRef = useRef(onMapCenterChange);
  onMapCenterChangeRef.current = onMapCenterChange;
  const onFallbackRef = useRef(onFallbackToLeaflet);
  onFallbackRef.current = onFallbackToLeaflet;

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

      map.addSource('nightmaps-routes', { type: 'geojson', data });
      map.addLayer({
        id: 'nightmaps-routes-casing',
        type: 'line',
        source: 'nightmaps-routes',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': ['case', ['==', ['get', 'selected'], 1], 9, 6],
          'line-opacity': 0.9,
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
          'line-width': ['case', ['==', ['get', 'selected'], 1], 5.5, 4],
          'line-opacity': ['case', ['==', ['get', 'selected'], 1], 0.96, 0.85],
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

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: initialCfg.style,
        center: [80.2358, 13.0111],
        zoom: 14,
        pitch: details.buildings3d ? 40 : 0,
        attributionControl: { compact: true },
      });
    } catch {
      onFallbackRef.current?.();
      return;
    }

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    map.on('load', () => {
      setStyleReadySeq((n) => n + 1);
    });
    map.on('style.load', () => {
      setStyleReadySeq((n) => n + 1);
    });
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
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const lastStyleSigRef = useRef<string>('');
  const showBuildings3d = details.buildings3d && currentZoom >= 15;
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const sig = `${baseType}|${theme}|${showBuildings3d ? 1 : 0}`;
    if (!lastStyleSigRef.current) {
      lastStyleSigRef.current = sig;
      return;
    }
    if (lastStyleSigRef.current === sig) return;
    lastStyleSigRef.current = sig;
    const cfg = resolveVectorMapConfig({
      pmtilesUrl: PMTILES_URL,
      baseType,
      theme,
      buildings3d: details.buildings3d,
      zoom: currentZoom,
    });
    map.setStyle(cfg.style, { diff: false });
    map.easeTo({ pitch: showBuildings3d ? 45 : 0, duration: 220 });
  }, [baseType, theme, showBuildings3d]);

  // Sync routes & camera fit
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    syncRouteLayers(map, routes, selectedChoice);

    const active = routes.find((r) => r.choiceKey === selectedChoice) ?? routes[0];
    if (!active || active.geometry.length < 2 || hasActivePlaceFocus) return;
    const sig = `${active.geometry[0].lat.toFixed(4)},${active.geometry[0].lng.toFixed(4)}->${active.geometry[active.geometry.length - 1].lat.toFixed(4)},${active.geometry[active.geometry.length - 1].lng.toFixed(4)}`;
    if (lastFittedSigRef.current === sig) return;
    lastFittedSigRef.current = sig;

    const bounds = new maplibregl.LngLatBounds();
    active.geometry.forEach((p) => bounds.extend([p.lng, p.lat]));
    map.fitBounds(bounds, { padding: 56, maxZoom: 16, duration: 400 });
  }, [routes, selectedChoice, styleReadySeq, hasActivePlaceFocus, syncRouteLayers]);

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
      pushMarker(destination.position, makeDotMarker('#D93025', 16, destination.label), destination.label);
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
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-[460]">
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
          className="absolute bottom-24 left-1/2 -translate-x-1/2 z-[460] max-w-[90vw] px-3.5 py-2 rounded-full bg-white/95 dark:bg-[#282A2D]/95 text-[11.5px] font-medium text-[#1F1F1F] dark:text-[#E8EAED] gmap-shadow"
        >
          {gpsNotice}
        </div>
      )}

      {/* Map Layers Popover Trigger */}
      <div ref={layersWrapRef} className="absolute bottom-4 left-3 z-[470]">
        <button
          type="button"
          onClick={() => setLayersOpen((prev) => !prev)}
          aria-expanded={layersOpen}
          data-testid="map-layers-btn"
          className="relative h-11 px-3 rounded-xl bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#1F1F1F] dark:text-[#E8EAED] gmap-shadow inline-flex items-center gap-1.5 text-xs font-semibold"
        >
          <Layers className="w-4 h-4 text-[#007B83] dark:text-[#56C8D0]" aria-hidden="true" />
          <span>{t(lang, 'layersTitle')}</span>
          {activeDetailsCount > 0 && (
            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#007B83] text-white text-[10px] font-bold inline-flex items-center justify-center">
              {activeDetailsCount}
            </span>
          )}
        </button>
        {layersOpen && (
          <div className="mt-2">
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

      {/* Home & GPS Focus Buttons */}
      <div className="absolute bottom-28 right-2.5 z-[460] flex flex-col gap-2">
        {homePlace && (
          <button
            type="button"
            onClick={() =>
              mapRef.current?.flyTo({ center: [homePlace.lng, homePlace.lat], zoom: 16 })
            }
            aria-label={t(lang, 'goHome')}
            title={t(lang, 'goHome')}
            className="w-9 h-9 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#007B83] dark:text-[#56C8D0] gmap-shadow flex items-center justify-center"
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
          className="w-9 h-9 rounded-full bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#1A73E8] gmap-shadow flex items-center justify-center disabled:opacity-60"
        >
          <Crosshair className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
