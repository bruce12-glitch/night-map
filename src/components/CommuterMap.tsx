import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, Home, Layers, Search } from 'lucide-react';
import {
  MAP_SCROLL_CONFIG,
  type CommuterRouteChoice,
  type CommuterRouteRecommendation,
  type NearbyInfrastructurePoint,
} from '../domain/commuterRouting';
import {
  countActiveMapDetails,
  getBaseLayerConfig,
  is3DBuildingsSupportedAtZoom,
  parsePersistedMapLayerState,
  type MapBaseType,
  type MapDetailToggles,
} from '../domain/mapLayers';
import type { LatLng } from '../domain/types';
import { commuterApi, type UnifiedPlaceResult } from '../lib/commuterApi';
import type { CommunityReportDoc, SavedPlaceDoc } from '../lib/firestoreService';
import { t, type Lang } from '../i18n/translations';
import {
  formatLocalizedDuration,
  getLocalizedRouteChoiceShortLabel,
} from '../i18n/routeLocalization';
import { Buildings3DOverlay, type BuildingFootprintItem } from './Buildings3DOverlay';
import { MapLayersPanel } from './MapLayersPanel';

export interface CommuterMapProps {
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
  focusStep?: { position: LatLng; heading?: number; label?: string; seq: number } | null;
  bottomClearance?: 'sheet' | 'hud' | 'none';
}

const LAYER_STORAGE_KEY = 'nightmaps_map_layers_v1';

const SELECTED_ROUTE_COLOR = '#007B83';
const ALTERNATIVE_ROUTE_COLOR = '#A8B5C0';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const CommuterMap: React.FC<CommuterMapProps> = ({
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
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const layersWrapRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const onInspectPlaceRef = useRef(onInspectPlace);
  onInspectPlaceRef.current = onInspectPlace;
  const onMapCenterChangeRef = useRef(onMapCenterChange);
  onMapCenterChangeRef.current = onMapCenterChange;
  const lastGpsFocusSeqRef = useRef(0);
  const lastFittedRouteSigRef = useRef('');
  const buildingsReqSeqRef = useRef(0);

  const baseTileLayerRef = useRef<L.TileLayer | null>(null);
  const baseLabelsLayerRef = useRef<L.TileLayer | null>(null);
  const bikeTileLayerRef = useRef<L.TileLayer | null>(null);

  const transitLayerRef = useRef<L.LayerGroup | null>(null);
  const trafficLayerRef = useRef<L.LayerGroup | null>(null);
  const cyclingLayerRef = useRef<L.LayerGroup | null>(null);
  const buildings3DLayerRef = useRef<Buildings3DOverlay | null>(null);

  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const infraLayerRef = useRef<L.LayerGroup | null>(null);
  const nearbyLayerRef = useRef<L.LayerGroup | null>(null);
  const focusStepLayerRef = useRef<L.LayerGroup | null>(null);

  const initialLayerState = useRef(
    parsePersistedMapLayerState(
      typeof window !== 'undefined' ? window.localStorage.getItem(LAYER_STORAGE_KEY) : null,
    ),
  );

  const [baseType, setBaseType] = useState<MapBaseType>(initialLayerState.current.baseType);
  const [details, setDetails] = useState<MapDetailToggles>(initialLayerState.current.details);
  const [currentZoom, setCurrentZoom] = useState<number>(14);
  const [buildingsCount, setBuildingsCount] = useState<number>(0);

  const [layersOpen, setLayersOpen] = useState(false);
  const [localPolice, setLocalPolice] = useState(true);
  const [localHospitals, setLocalHospitals] = useState(true);
  const [localPharmacies, setLocalPharmacies] = useState(false);
  const [showReports, setShowReports] = useState(true);

  const showPolice = controlledPolice ?? localPolice;
  const showHospitals = controlledHospitals ?? localHospitals;
  const showPharmacies = controlledPharmacies ?? localPharmacies;
  const setShowPolice = onControlledPolice ?? setLocalPolice;
  const setShowHospitals = onControlledHospitals ?? setLocalHospitals;
  const setShowPharmacies = onControlledPharmacies ?? setLocalPharmacies;

  // Persist chosen Map Type & Map Details
  useEffect(() => {
    try {
      window.localStorage.setItem(LAYER_STORAGE_KEY, JSON.stringify({ baseType, details }));
    } catch {
      // Ignore storage quota errors
    }
  }, [baseType, details]);

  // Dismiss layers drawer on outside click or Escape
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

  // Initialize Leaflet map once with reduced-sensitivity scroll & smooth pan inertia
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [13.0111, 80.2358], // Chennai Guindy / Adyar center
      zoom: 14,
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: true,
      wheelPxPerZoomLevel: MAP_SCROLL_CONFIG.wheelPxPerZoomLevel,
      wheelDebounceTime: MAP_SCROLL_CONFIG.wheelDebounceTime,
      zoomSnap: MAP_SCROLL_CONFIG.zoomSnap,
      zoomDelta: MAP_SCROLL_CONFIG.zoomDelta,
      inertia: true,
      inertiaDeceleration: MAP_SCROLL_CONFIG.inertiaDeceleration,
      inertiaMaxSpeed: MAP_SCROLL_CONFIG.inertiaMaxSpeed,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);
    trafficLayerRef.current = L.layerGroup().addTo(map);
    cyclingLayerRef.current = L.layerGroup().addTo(map);
    transitLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    infraLayerRef.current = L.layerGroup().addTo(map);
    nearbyLayerRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);
    focusStepLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const handleZoom = () => setCurrentZoom(Number(map.getZoom().toFixed(2)));
    const handleMoveEnd = () => {
      const center = map.getCenter();
      onMapCenterChangeRef.current?.({ lat: center.lat, lng: center.lng });
    };
    map.on('zoomend', handleZoom);
    map.on('moveend', handleMoveEnd);

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      map.off('zoomend', handleZoom);
      map.off('moveend', handleMoveEnd);
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Switch Base Map Type cleanly (Default, Satellite + Labels, Terrain)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (baseTileLayerRef.current) {
      map.removeLayer(baseTileLayerRef.current);
      baseTileLayerRef.current = null;
    }
    if (baseLabelsLayerRef.current) {
      map.removeLayer(baseLabelsLayerRef.current);
      baseLabelsLayerRef.current = null;
    }

    const cfg = getBaseLayerConfig(baseType);
    if (map.getZoom() > cfg.maxZoom) {
      map.setZoom(cfg.maxZoom);
    }

    const baseLayer = L.tileLayer(cfg.tileUrl, {
      maxZoom: cfg.maxZoom,
      attribution: cfg.attribution,
      className: cfg.tileClassName,
    });
    baseLayer.addTo(map);
    baseLayer.bringToBack();
    baseTileLayerRef.current = baseLayer;

    if (cfg.labelsOverlayUrl) {
      const labelsLayer = L.tileLayer(cfg.labelsOverlayUrl, {
        maxZoom: cfg.maxZoom,
        opacity: 0.9,
        className: 'nightmaps-tile-labels',
      });
      labelsLayer.addTo(map);
      baseLabelsLayerRef.current = labelsLayer;
    }
  }, [baseType, theme]);

  // Overlay 1: Public Transport Lines & Stations
  useEffect(() => {
    const group = transitLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!details.transit) return;

    let cancelled = false;
    commuterApi
      .fetchTransitOverlay()
      .then((data) => {
        if (cancelled || !transitLayerRef.current) return;
        const target = transitLayerRef.current;
        target.clearLayers();

        for (const line of data.lines) {
          const coords: L.LatLngExpression[] = line.stations.map((s) => [s.lat, s.lng]);
          if (coords.length < 2) continue;

          // Contrast halo
          L.polyline(coords, {
            color: theme === 'dark' ? '#06140E' : '#FFFFFF',
            weight: 7,
            opacity: 0.72,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(target);

          const polyline = L.polyline(coords, {
            color: line.color,
            weight: 4,
            opacity: 0.94,
            dashArray: line.mode === 'suburban_rail' ? '8 6' : undefined,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(target);

          polyline.bindTooltip(`${escapeHtml(line.name)} · ${escapeHtml(line.operator)}`, {
            sticky: true,
          });

          for (const st of line.stations) {
            L.circleMarker([st.lat, st.lng], {
              radius: 4.5,
              color: line.color,
              weight: 2,
              fillColor: '#FFFFFF',
              fillOpacity: 1,
            })
              .bindPopup(
                `<div style="font-size:12px;">
                  <div style="font-weight:700;">${escapeHtml(st.name)}</div>
                  <div style="opacity:0.82;">${escapeHtml(line.name)}</div>
                  <div style="margin-top:3px;font-size:10px;opacity:0.65;">${escapeHtml(data.provenance)}</div>
                </div>`,
              )
              .addTo(target);
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [details.transit, theme]);

  // Overlay 2: Live Traffic Conditions where available
  useEffect(() => {
    const group = trafficLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!details.traffic) return;

    let cancelled = false;
    commuterApi
      .fetchTrafficOverlay()
      .then((data) => {
        if (cancelled || !trafficLayerRef.current) return;
        const target = trafficLayerRef.current;
        target.clearLayers();

        for (const corridor of data.corridors) {
          const coords: L.LatLngExpression[] = corridor.geometry.map((p) => [p.lat, p.lng]);
          if (coords.length < 2) continue;

          L.polyline(coords, {
            color: theme === 'dark' ? '#040F0A' : '#FFFFFF',
            weight: 9,
            opacity: 0.65,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(target);

          const line = L.polyline(coords, {
            color: corridor.color,
            weight: 5,
            opacity: 0.92,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(target);

          line.bindTooltip(
            `${escapeHtml(corridor.name)} · ${escapeHtml(corridor.label)} (~${corridor.estimatedKmh} km/h)`,
            { sticky: true },
          );
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [details.traffic, theme]);

  // Overlay 3: Bicycling Routes & Lanes (Chennai tracks + Waymarked Trails cycling tiles)
  useEffect(() => {
    const map = mapRef.current;
    const group = cyclingLayerRef.current;
    if (!map || !group) return;
    group.clearLayers();

    if (bikeTileLayerRef.current) {
      map.removeLayer(bikeTileLayerRef.current);
      bikeTileLayerRef.current = null;
    }

    if (!details.bicycling) return;

    // Transparent OSM cycling network tile overlay
    const bikeTiles = L.tileLayer('https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png', {
      maxZoom: 18,
      opacity: 0.85,
      className: 'nightmaps-tile-bicycling',
      attribution: '&copy; Waymarked Trails (Cycling)',
    });
    bikeTiles.addTo(map);
    bikeTileLayerRef.current = bikeTiles;

    let cancelled = false;
    commuterApi
      .fetchBicyclingOverlay()
      .then((data) => {
        if (cancelled || !cyclingLayerRef.current) return;
        const target = cyclingLayerRef.current;
        target.clearLayers();

        for (const route of data.routes) {
          const coords: L.LatLngExpression[] = route.geometry.map((p) => [p.lat, p.lng]);
          if (coords.length < 2) continue;

          const color =
            route.kind === 'dedicated_track'
              ? '#16A34A'
              : route.kind === 'green_corridor'
                ? '#84CC16'
                : '#10B981';

          const line = L.polyline(coords, {
            color,
            weight: 5,
            opacity: 0.9,
            dashArray: route.kind === 'dedicated_track' ? undefined : '10 6',
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(target);

          line.bindPopup(
            `<div style="min-width:170px;font-size:12px;">
              <div style="font-weight:700;">${escapeHtml(route.name)}</div>
              <div style="margin-top:3px;opacity:0.85;">${escapeHtml(route.surface)}</div>
              <div style="margin-top:2px;opacity:0.75;">${escapeHtml(route.lightingNote)}</div>
            </div>`,
          );
          line.bindTooltip(escapeHtml(route.name), { sticky: true });
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (bikeTileLayerRef.current && mapRef.current) {
        mapRef.current.removeLayer(bikeTileLayerRef.current);
        bikeTileLayerRef.current = null;
      }
    };
  }, [details.bicycling]);

  // Overlay 4: Raised 3D Buildings at supported locations & zoom levels (15+)
  const loadVisibleBuildings = useCallback(async () => {
    const map = mapRef.current;
    const layer = buildings3DLayerRef.current;
    if (!map || !layer) return;

    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0) return;

    const zoom = map.getZoom();
    if (!is3DBuildingsSupportedAtZoom(zoom)) {
      buildingsReqSeqRef.current += 1;
      layer.setData([]);
      setBuildingsCount(0);
      return;
    }

    const bounds = map.getBounds();
    const south = bounds.getSouth();
    const west = bounds.getWest();
    const north = bounds.getNorth();
    const east = bounds.getEast();
    if (!(north > south + 0.00002 && east > west + 0.00002)) {
      return;
    }

    const reqSeq = ++buildingsReqSeqRef.current;
    try {
      const res = await commuterApi.fetchBuildings3DOverlay({
        south,
        west,
        north,
        east,
      });
      if (reqSeq !== buildingsReqSeqRef.current || !buildings3DLayerRef.current || !mapRef.current) {
        return;
      }
      if (!is3DBuildingsSupportedAtZoom(mapRef.current.getZoom())) {
        buildings3DLayerRef.current.setData([]);
        setBuildingsCount(0);
        return;
      }
      buildings3DLayerRef.current.setData(res.buildings as BuildingFootprintItem[]);
      setBuildingsCount(res.buildings.length);
    } catch {
      // Transient fetch failures leave current buildings intact
    }
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!details.buildings3d) {
      buildingsReqSeqRef.current += 1;
      if (buildings3DLayerRef.current) {
        map.removeLayer(buildings3DLayerRef.current);
        buildings3DLayerRef.current = null;
      }
      setBuildingsCount(0);
      return;
    }

    const layer = new Buildings3DOverlay(theme, baseType);
    layer.addTo(map);
    buildings3DLayerRef.current = layer;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleLoad = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void loadVisibleBuildings();
      }, 240);
    };

    void loadVisibleBuildings();
    map.on('moveend zoomend', scheduleLoad);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      map.off('moveend zoomend', scheduleLoad);
      if (buildings3DLayerRef.current) {
        try {
          if (map.hasLayer(buildings3DLayerRef.current)) {
            map.removeLayer(buildings3DLayerRef.current);
          }
        } catch {
          // Map may already be torn down on unmount
        }
        buildings3DLayerRef.current = null;
      }
    };
  }, [details.buildings3d, loadVisibleBuildings]);

  // Keep 3D buildings appearance synced on theme/baseType change
  useEffect(() => {
    if (buildings3DLayerRef.current) {
      buildings3DLayerRef.current.setAppearance(theme, baseType);
    }
  }, [theme, baseType]);

  // Smoothly focus map on user GPS only when explicitly requested (gpsFocusSeq increments)
  useEffect(() => {
    if (!gpsFocusSeq || gpsFocusSeq === lastGpsFocusSeqRef.current || !userGps || !mapRef.current) {
      return;
    }
    lastGpsFocusSeqRef.current = gpsFocusSeq;
    mapRef.current.flyTo([userGps.lat, userGps.lng], 15.5, {
      duration: 0.75,
    });
  }, [gpsFocusSeq, userGps]);

  // Draw real pedestrian routes
  useEffect(() => {
    const map = mapRef.current;
    const group = routeLayerRef.current;
    if (!map || !group) return;
    group.clearLayers();

    if (routes.length === 0) {
      lastFittedRouteSigRef.current = '';
      return;
    }

    const ordered = [...routes].sort((a, b) =>
      a.choiceKey === selectedChoice ? 1 : b.choiceKey === selectedChoice ? -1 : 0,
    );

    const boundsPoints: L.LatLngExpression[] = [];

    for (const route of ordered) {
      const coords: L.LatLngExpression[] = route.geometry.map((p) => [p.lat, p.lng]);
      if (coords.length < 2) continue;
      for (const c of coords) boundsPoints.push(c);

      const isSelected = route.choiceKey === selectedChoice;
      const color = isSelected ? SELECTED_ROUTE_COLOR : ALTERNATIVE_ROUTE_COLOR;

      // Subtle white casing keeps both selected teal (#007B83) and muted slate (#A8B5C0) routes crisp over white roads
      L.polyline(coords, {
        color: theme === 'dark' ? '#0F172A' : '#FFFFFF',
        weight: isSelected ? 10 : 7.5,
        opacity: isSelected ? 0.92 : 0.78,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);

      const line = L.polyline(coords, {
        color,
        weight: isSelected ? 6 : 4.5,
        opacity: isSelected ? 0.98 : 0.92,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);

      line.on('click', () => onSelectChoice(route.choiceKey));
      const label = getLocalizedRouteChoiceShortLabel(
        lang,
        route.choiceKey,
        route.shortLabel === 'Step-free',
      );
      line.bindTooltip(
        `${escapeHtml(label)} · ${escapeHtml(formatLocalizedDuration(lang, route.durationMinutes))}`,
        {
          sticky: true,
          direction: 'top',
        },
      );
    }

    const primaryGeom = routes[0]?.geometry ?? [];
    const firstPt = primaryGeom[0];
    const lastPt = primaryGeom[primaryGeom.length - 1];
    const routeSig =
      firstPt && lastPt
        ? `${firstPt.lat.toFixed(4)},${firstPt.lng.toFixed(4)}->${lastPt.lat.toFixed(4)},${lastPt.lng.toFixed(4)}:${routes.length}`
        : '';

    if (
      boundsPoints.length >= 2 &&
      !hasActivePlaceFocus &&
      routeSig &&
      routeSig !== lastFittedRouteSigRef.current
    ) {
      lastFittedRouteSigRef.current = routeSig;
      map.fitBounds(L.latLngBounds(boundsPoints), {
        paddingTopLeft: [48, 150],
        paddingBottomRight: [48, 220],
        maxZoom: 16,
      });
    }
  }, [routes, selectedChoice, theme, lang, onSelectChoice, hasActivePlaceFocus]);

  // Draw origin, destination, home pin, and live GPS location + accuracy halo
  useEffect(() => {
    const group = markersLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (homePlace) {
      const homeIcon = L.divIcon({
        className: 'nightmaps-home-pin',
        html: `<div style="width:28px;height:28px;border-radius:10px;background:#007B83;color:#FFFFFF;font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2.5px solid #FFFFFF;box-shadow:0 3px 12px rgba(0,123,131,0.42);">H</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      L.marker([homePlace.lat, homePlace.lng], { icon: homeIcon })
        .bindPopup(
          `<div style="font-size:12px;"><strong>${escapeHtml(homePlace.label)} (Home)</strong><br/>${escapeHtml(homePlace.address)}</div>`,
        )
        .addTo(group);
    }

    if (origin) {
      const icon = L.divIcon({
        className: 'nightmaps-pin',
        html: `<div style="width:18px;height:18px;border-radius:9999px;background:#FFFFFF;border:4px solid #007B83;box-shadow:0 2px 8px rgba(31,31,31,0.28);"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      L.marker([origin.position.lat, origin.position.lng], { icon })
        .bindPopup(`<strong>Start</strong><br/>${escapeHtml(origin.label)}`)
        .addTo(group);
    }

    if (destination) {
      const icon = L.divIcon({
        className: 'nightmaps-pin',
        html: `<div style="width:26px;height:32px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 3px 6px rgba(217,48,37,0.45));">
          <svg viewBox="0 0 24 30" width="24" height="30" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 1C5.9 1 1 5.9 1 12c0 8.2 11 17 11 17s11-8.8 11-17c0-6.1-4.9-11-11-11z" fill="#EA4335" stroke="#FFFFFF" stroke-width="2"/>
            <circle cx="12" cy="11.5" r="4" fill="#960A0A"/>
          </svg>
        </div>`,
        iconSize: [26, 32],
        iconAnchor: [13, 30],
      });
      L.marker([destination.position.lat, destination.position.lng], { icon })
        .bindPopup(`<strong>Destination</strong><br/>${escapeHtml(destination.label)}`)
        .addTo(group);
    }

    if (userGps) {
      const accuracyRadius = Math.min(Math.max(userGpsAccuracyMetres ?? 45, 20), 250);
      L.circle([userGps.lat, userGps.lng], {
        radius: accuracyRadius,
        color: '#1A73E8',
        weight: 1.5,
        fillColor: '#4285F4',
        fillOpacity: 0.16,
      }).addTo(group);

      const gpsIcon = L.divIcon({
        className: 'nightmaps-gps-dot',
        html: `<div style="position:relative;width:28px;height:28px;display:flex;align-items:center;justify-content:center;">
          <span style="position:absolute;inset:0;border-radius:9999px;background:rgba(26,115,232,0.22);"></span>
          <span style="width:14px;height:14px;border-radius:9999px;background:#1A73E8;border:3px solid #FFFFFF;box-shadow:0 0 10px rgba(26,115,232,0.75);"></span>
        </div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      L.marker([userGps.lat, userGps.lng], { icon: gpsIcon })
        .bindPopup(
          `<div style="font-size:12px;"><strong>${escapeHtml(t(lang, 'currentLocationPin'))}</strong><br/>${userGps.lat.toFixed(5)}, ${userGps.lng.toFixed(5)}</div>`,
        )
        .addTo(group);
    }
  }, [origin, destination, homePlace, userGps, userGpsAccuracyMetres, lang]);

  // Draw verified infrastructure & verified community report pins
  useEffect(() => {
    const group = infraLayerRef.current;
    if (!group) return;
    group.clearLayers();

    for (const pt of infrastructure) {
      if (pt.category === 'police' && !showPolice) continue;
      if (pt.category === 'hospital' && !showHospitals) continue;
      if ((pt.category === 'pharmacy' || pt.category === 'open_24h') && !showPharmacies) continue;

      const bg =
        pt.category === 'police'
          ? '#007B83'
          : pt.category === 'hospital'
            ? '#D93025'
            : '#146C2E';
      const symbol = pt.category === 'police' ? 'P' : pt.category === 'hospital' ? '+' : '24';

      const icon = L.divIcon({
        className: 'nightmaps-infra-pin',
        html: `<div style="width:24px;height:24px;border-radius:9999px;background:${bg};color:#FFFFFF;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2px solid rgba(255,255,255,0.95);box-shadow:0 2px 8px rgba(0,0,0,0.32);">${symbol}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      const cleanDial = pt.phone ? pt.phone.replace(/[^+\d]/g, '') : '';
      const phoneLink =
        pt.phone && cleanDial
          ? `<div style="margin-top:6px;"><a href="tel:${escapeHtml(cleanDial)}" style="color:#007B83;font-weight:700;text-decoration:underline;">Call ${escapeHtml(pt.phone)}</a></div>`
          : '';

      L.marker([pt.position.lat, pt.position.lng], { icon })
        .bindPopup(
          `<div style="min-width:180px;font-size:12px;line-height:1.45;">
            <div style="font-weight:700;margin-bottom:2px;">${escapeHtml(pt.name)}</div>
            <div style="opacity:0.8;">${escapeHtml(pt.address)}</div>
            <div style="margin-top:4px;opacity:0.85;">${escapeHtml(pt.openHours)}</div>
            ${phoneLink}
            <div style="margin-top:6px;font-size:10px;opacity:0.65;">Source: ${escapeHtml(pt.provenance.source)}</div>
          </div>`,
        )
        .addTo(group);
    }

    if (showReports) {
      for (const rep of verifiedReports) {
        const icon = L.divIcon({
          className: 'nightmaps-report-pin',
          html: `<div style="width:22px;height:22px;border-radius:9999px;background:#D97706;color:#FFFFFF;font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2px solid #FFFFFF;box-shadow:0 2px 8px rgba(0,0,0,0.45);">!</div>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        });
        L.marker([rep.lat, rep.lng], { icon })
          .bindPopup(
            `<div style="min-width:170px;font-size:12px;">
              <div style="font-weight:700;color:#FBBF24;">Verified Advisory · ${escapeHtml(rep.areaName)}</div>
              <div style="margin-top:4px;">${escapeHtml(rep.description)}</div>
            </div>`,
          )
          .addTo(group);
      }
    }
  }, [infrastructure, verifiedReports, showPolice, showHospitals, showPharmacies, showReports]);

  // Draw interactive Nearby Places Explorer markers & selected Place Details focus pin
  useEffect(() => {
    const group = nearbyLayerRef.current;
    if (!group) return;
    group.clearLayers();

    const catStyle = (cat: UnifiedPlaceResult['category']) => {
      if (cat === 'hospital') return { bg: '#D93025', sym: 'H' };
      if (cat === 'pharmacy') return { bg: '#146C2E', sym: 'Rx' };
      if (cat === 'atm') return { bg: '#5E6AD2', sym: '₹' };
      if (cat === 'food' || cat === 'open_24h') return { bg: '#E8710A', sym: 'F' };
      if (cat === 'transit') return { bg: '#6B7682', sym: 'T' };
      if (cat === 'police') return { bg: '#007B83', sym: 'P' };
      if (cat === 'hostel') return { bg: '#6B7682', sym: 'B' };
      return { bg: '#007B83', sym: '•' };
    };

    const itemsToPlot = [...nearbyPlaces];
    if (selectedPlace && !itemsToPlot.some((p) => p.id === selectedPlace.id)) {
      itemsToPlot.push(selectedPlace);
    }

    for (const place of itemsToPlot) {
      const isFocused = selectedPlace?.id === place.id;
      const { bg, sym } = catStyle(place.category);
      const icon = isFocused
        ? L.divIcon({
            className: 'nightmaps-nearby-pin',
            html: `<div style="width:28px;height:36px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 3px 8px rgba(217,48,37,0.48));">
              <svg viewBox="0 0 24 30" width="26" height="33" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 1C5.9 1 1 5.9 1 12c0 8.2 11 17 11 17s11-8.8 11-17c0-6.1-4.9-11-11-11z" fill="#EA4335" stroke="#FFFFFF" stroke-width="2"/>
                <circle cx="12" cy="11.5" r="4.2" fill="#960A0A"/>
              </svg>
            </div>`,
            iconSize: [28, 36],
            iconAnchor: [14, 34],
          })
        : L.divIcon({
            className: 'nightmaps-nearby-pin',
            html: `<div style="width:26px;height:26px;border-radius:9999px;background:${bg};color:#FFFFFF;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2px solid #FFFFFF;box-shadow:0 2px 8px rgba(0,0,0,0.32);">${sym}</div>`,
            iconSize: [26, 26],
            iconAnchor: [13, 13],
          });

      const marker = L.marker([place.lat, place.lng], {
        icon,
        zIndexOffset: isFocused ? 700 : 300,
      });
      marker.bindTooltip(escapeHtml(place.name), { direction: 'top', offset: [0, -12] });
      marker.on('click', () => {
        onInspectPlaceRef.current?.(place);
      });
      marker.addTo(group);
    }
  }, [nearbyPlaces, selectedPlace]);

  // Smoothly pan map to focused place when opened in PlaceDetailsCard
  useEffect(() => {
    if (!selectedPlace || !mapRef.current) return;
    mapRef.current.flyTo([selectedPlace.lat, selectedPlace.lng], Math.max(mapRef.current.getZoom(), 15), {
      duration: 0.6,
    });
  }, [selectedPlace?.id, selectedPlace?.lat, selectedPlace?.lng]);

  // Smoothly follow active turn step & render highlight ring during Live Walk HUD
  useEffect(() => {
    const map = mapRef.current;
    const group = focusStepLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!map || !focusStep) return;

    const { position, label } = focusStep;
    const ring = L.circleMarker([position.lat, position.lng], {
      radius: 10,
      color: '#FFFFFF',
      weight: 3,
      fillColor: '#007B83',
      fillOpacity: 1,
      interactive: Boolean(label),
    });
    if (label) {
      ring.bindTooltip(escapeHtml(label), { direction: 'top', offset: [0, -10] });
    }
    ring.addTo(group);

    map.flyTo([position.lat, position.lng], Math.max(map.getZoom(), 16.5), {
      duration: 0.45,
    });
  }, [focusStep?.seq]);

  const handleToggleDetail = (key: keyof MapDetailToggles) => {
    const nextValue = !details[key];
    setDetails((prev) => ({ ...prev, [key]: nextValue }));
    if (key === 'buildings3d' && nextValue && mapRef.current && mapRef.current.getZoom() < 16) {
      const targetCenter = userGps
        ? ([userGps.lat, userGps.lng] as [number, number])
        : mapRef.current.getCenter();
      mapRef.current.flyTo(targetCenter, 16, { duration: 0.65 });
    }
  };

  const handleRecenter = () => {
    if (userGps && mapRef.current) {
      mapRef.current.flyTo([userGps.lat, userGps.lng], 15.5, { duration: 0.7 });
    } else {
      onRequestGps();
    }
  };

  const activeDetailsCount = countActiveMapDetails(details);
  const activeDetailsList = Object.entries(details)
    .filter(([, on]) => on)
    .map(([k]) => k)
    .join(',');
  const mobileBottomClass =
    bottomClearance === 'hud'
      ? 'bottom-[96px]'
      : bottomClearance === 'sheet'
        ? 'bottom-[48dvh]'
        : 'bottom-6';

  return (
    <div
      className="relative w-full h-full"
      data-testid="commuter-map-root"
      data-map-engine="leaflet"
      data-zoom={String(currentZoom)}
      data-base-type={baseType}
      data-active-details={activeDetailsList}
    >
      <div
        ref={containerRef}
        className="w-full h-full"
        aria-label="Interactive Chennai street map"
      />

      {/* Non-blocking GPS Notice */}
      {gpsNotice && (
        <div
          role="status"
          className="absolute top-[118px] md:top-16 left-1/2 -translate-x-1/2 z-[430] max-w-xs sm:max-w-md px-4 py-2 rounded-full bg-[#1F1F1F]/92 dark:bg-[#282A2D]/95 text-white text-xs font-medium gmap-shadow-lg text-center"
        >
          {gpsNotice}
        </div>
      )}

      {/* Google Maps-style Floating "Search this area" Pill after panning in Nearby Explorer */}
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

      {/* Iconic Google Maps Bottom-Left Square "Layers" Thumbnail (Desktop) & Top-Right Ice-Cyan Circular Button (Mobile) */}
      <div
        ref={layersWrapRef}
        className={`${bottomClearance === 'hud' ? 'hidden md:block ' : ''}absolute right-3 top-[116px] md:right-auto md:top-auto md:left-4 md:bottom-6 ${
          layersOpen ? 'z-[720]' : 'z-[430]'
        }`}
      >
        {/* Desktop Square Thumbnail Button */}
        <button
          type="button"
          onClick={() => setLayersOpen((prev) => !prev)}
          aria-expanded={layersOpen}
          aria-label={t(lang, 'layersButton')}
          data-testid="layers-thumbnail-btn"
          className="hidden md:block relative w-[74px] h-[74px] rounded-xl overflow-hidden border-2 border-white dark:border-[#3C4043] gmap-shadow-lg group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007B83]"
        >
          {/* Miniature cartographic preview matching active base layer */}
          <div
            className={`absolute inset-0 transition-transform duration-200 group-hover:scale-105 ${
              baseType === 'satellite'
                ? 'bg-gradient-to-br from-[#162C20] via-[#274636] to-[#1A2930]'
                : baseType === 'terrain'
                  ? 'bg-gradient-to-br from-[#B9E8C4] via-[#E5F2E8] to-[#E3DFCA]'
                  : 'bg-[#F1F3F4]'
            }`}
          >
            {/* Stylized land (#F1F3F4), sky-cyan water (#89D4EC), mint park (#B9E8C4), white roads (#FFFFFF), and teal route (#007B83 / #A8B5C0) */}
            <svg viewBox="0 0 74 74" className="w-full h-full" aria-hidden="true">
              {baseType === 'default' && (
                <>
                  <path d="M46 -4 L 78 -4 L 78 36 Q 60 32, 52 18 Z" fill="#89D4EC" />
                  <rect x="6" y="42" width="24" height="22" rx="6" fill="#B9E8C4" />
                </>
              )}
              <path d="M18 -4 L 30 78" stroke={baseType === 'satellite' ? '#E8EAED' : '#FFFFFF'} strokeWidth="4.5" fill="none" />
              <path d="M-4 18 L 78 54" stroke={baseType === 'satellite' ? '#BDC1C6' : '#FFFFFF'} strokeWidth="3.5" fill="none" />
              <path d="M-4 52 Q 24 44, 46 48 T 78 36" stroke="#A8B5C0" strokeWidth="2.5" fill="none" />
              <path d="M-4 46 Q 22 34, 42 40 T 78 24" stroke={baseType === 'satellite' ? '#56C8D0' : '#007B83'} strokeWidth="3.5" fill="none" />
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

        {/* Mobile Circular Ice-Cyan Layers Button (matching Google Maps 2025 reference) */}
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

        {/* Layers Drawer Popover (Anchored above thumbnail on desktop, centered modal on mobile) */}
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
              buildingsCount={buildingsCount}
              showPolice={showPolice}
              showHospitals={showHospitals}
              showPharmacies={showPharmacies}
              showReports={showReports}
              onChangeBaseType={setBaseType}
              onToggleDetail={handleToggleDetail}
              onTogglePolice={setShowPolice}
              onToggleHospitals={setShowHospitals}
              onTogglePharmacies={setShowPharmacies}
              onToggleReports={setShowReports}
              onClose={() => setLayersOpen(false)}
            />
          </div>
        )}
      </div>

      {/* Iconic Google Maps Bottom-Right My Location & Home Stack (Lifted above mobile sheet / HUD, above desktop Zoom +/-) */}
      <div className={`absolute right-3 ${mobileBottomClass} md:bottom-[132px] z-[420] flex flex-col items-center gap-1.5 md:gap-2 transition-all duration-200`}>
        {homePlace && (
          <button
            type="button"
            onClick={() => {
              if (mapRef.current) {
                mapRef.current.flyTo([homePlace.lat, homePlace.lng], 15.5, { duration: 0.7 });
              }
            }}
            aria-label={`Center map on ${homePlace.label}`}
            title={`Center map on ${homePlace.label}`}
            className="w-10 h-10 md:w-9 md:h-9 rounded-full md:rounded-lg bg-white dark:bg-[#282A2D] hover:bg-[#F2F5F7] dark:hover:bg-[#35373B] text-[#007B83] dark:text-[#56C8D0] gmap-shadow flex items-center justify-center transition-colors"
          >
            <Home className="w-4 h-4" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={handleRecenter}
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
