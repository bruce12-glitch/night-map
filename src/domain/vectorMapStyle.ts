import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { MapBaseType } from './mapLayers';

export interface VectorMapConfig {
  mode: 'pmtiles' | 'raster_style';
  style: StyleSpecification;
  buildingsExtrusionEnabled: boolean;
}

export function sanitizePmtilesUrl(rawUrl: string | undefined): string | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? null : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

export function isWebGLSupported(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

/**
 * Builds a MapLibre GL JS style specification supporting:
 * - Zero-server Protomaps `.pmtiles` vector archives (when `VITE_PMTILES_URL` is configured)
 * - Fast raster fallback style (OSM / Esri Satellite / OpenTopoMap) with native dark/light canvas paint
 */
export function resolveVectorMapConfig(input: {
  pmtilesUrl?: string;
  baseType: MapBaseType;
  theme: 'light' | 'dark';
  buildings3d?: boolean;
  zoom?: number;
}): VectorMapConfig {
  const safePmtiles = sanitizePmtilesUrl(input.pmtilesUrl);
  const isDark = input.theme === 'dark';
  const zoom = typeof input.zoom === 'number' && Number.isFinite(input.zoom) ? input.zoom : 14;
  const buildingsExtrusionEnabled = Boolean(input.buildings3d) && zoom >= 15;

  if (safePmtiles && input.baseType === 'default') {
    const layers: LayerSpecification[] = [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': isDark ? '#181A1D' : '#F2F5F7' },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'chennai_vector',
        'source-layer': 'water',
        paint: { 'fill-color': isDark ? '#1C2E3F' : '#B9DCF2' },
      },
      {
        id: 'landuse-parks',
        type: 'fill',
        source: 'chennai_vector',
        'source-layer': 'landuse',
        paint: { 'fill-color': isDark ? '#1E2C24' : '#D5E8D4' },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'chennai_vector',
        'source-layer': 'roads',
        paint: {
          'line-color': isDark ? '#32363C' : '#FFFFFF',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 16, 5],
        },
      },
      {
        id: 'buildings-2d',
        type: 'fill',
        source: 'chennai_vector',
        'source-layer': 'buildings',
        paint: { 'fill-color': isDark ? '#252930' : '#DFE4E8', 'fill-opacity': 0.85 },
      },
    ];
    if (buildingsExtrusionEnabled) {
      layers.push({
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
    }
    const style: StyleSpecification = {
      version: 8,
      sources: {
        chennai_vector: {
          type: 'vector',
          url: `pmtiles://${safePmtiles}`,
          attribution: '&copy; OpenStreetMap contributors &copy; Protomaps',
        },
      },
      layers,
    };
    return { mode: 'pmtiles', style, buildingsExtrusionEnabled };
  }

  let tileUrl = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  let attribution = '&copy; OpenStreetMap contributors';
  let maxzoom = 19;
  if (input.baseType === 'satellite') {
    tileUrl =
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
    attribution = 'Tiles &copy; Esri';
  } else if (input.baseType === 'terrain') {
    tileUrl = 'https://tile.opentopomap.org/{z}/{x}/{y}.png';
    attribution = '&copy; OpenTopoMap (CC-BY-SA)';
    maxzoom = 17;
  }

  const style: StyleSpecification = {
    version: 8,
    sources: {
      base_raster: {
        type: 'raster',
        tiles: [tileUrl],
        tileSize: 256,
        attribution,
        maxzoom,
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': isDark ? '#181A1D' : '#F2F5F7' },
      },
      {
        id: 'base-tiles',
        type: 'raster',
        source: 'base_raster',
        paint:
          isDark && input.baseType === 'default'
            ? {
                'raster-brightness-max': 0.72,
                'raster-saturation': -0.35,
                'raster-contrast': 0.15,
              }
            : { 'raster-opacity': 1 },
      },
    ],
  };
  return { mode: 'raster_style', style, buildingsExtrusionEnabled };
}
