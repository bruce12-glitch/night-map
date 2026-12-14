import Decimal from 'decimal.js';

export type MapBaseType = 'default' | 'satellite' | 'terrain';

export interface MapDetailToggles {
  transit: boolean;
  traffic: boolean;
  bicycling: boolean;
  buildings3d: boolean;
}

export interface PersistedMapLayerState {
  baseType: MapBaseType;
  details: MapDetailToggles;
}

export interface BaseTileConfig {
  id: MapBaseType;
  tileUrl: string;
  labelsOverlayUrl?: string;
  maxZoom: number;
  attribution: string;
  tileClassName: string;
}

export type TrafficFlowLevel = 'free' | 'moderate' | 'heavy';

export interface TrafficFlowSummary {
  level: TrafficFlowLevel;
  color: string;
  estimatedKmh: number;
  label: string;
}

export interface ScreenPoint2D {
  x: number;
  y: number;
}

export interface ExtrudedWallFace {
  points: ScreenPoint2D[];
  shade: 'light' | 'dark';
}

export interface ExtrudedBuildingGeometry {
  base: ScreenPoint2D[];
  roof: ScreenPoint2D[];
  shadow: ScreenPoint2D[];
  walls: ExtrudedWallFace[];
  extrusionPx: number;
}

export const MIN_3D_BUILDINGS_ZOOM = 15;

export const DEFAULT_MAP_LAYER_STATE: PersistedMapLayerState = {
  baseType: 'default',
  details: {
    transit: false,
    traffic: false,
    bicycling: false,
    buildings3d: false,
  },
};

export function getBaseLayerConfig(baseType: MapBaseType): BaseTileConfig {
  if (baseType === 'satellite') {
    return {
      id: 'satellite',
      tileUrl:
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      labelsOverlayUrl:
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 19,
      attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
      tileClassName: 'nightmaps-tile-satellite',
    };
  }

  if (baseType === 'terrain') {
    return {
      id: 'terrain',
      tileUrl: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      maxZoom: 17,
      attribution:
        'Map data: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | Style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a>',
      tileClassName: 'nightmaps-tile-terrain',
    };
  }

  return {
    id: 'default',
    tileUrl:
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 19,
    attribution:
      'Tiles &copy; Esri &mdash; &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    tileClassName: 'nightmaps-tile-default',
  };
}

export function is3DBuildingsSupportedAtZoom(zoom: number): boolean {
  return Number.isFinite(zoom) && zoom >= MIN_3D_BUILDINGS_ZOOM;
}

/**
 * Computes deterministic arterial traffic conditions for Chennai roads based on IST hour
 * and any live road-closure/mishap advisories along the corridor.
 */
export function computeTrafficCondition(
  corridorClass: 'highway' | 'arterial' | 'coastal',
  istHour: number,
  hasActiveIncident = false,
): TrafficFlowSummary {
  const safeHour = Number.isFinite(istHour) ? istHour : 12;
  const normalizedHour = ((Math.floor(safeHour) % 24) + 24) % 24;

  if (hasActiveIncident) {
    return {
      level: 'heavy',
      color: '#EF4444',
      estimatedKmh: 12,
      label: 'Slow (Incident reported)',
    };
  }

  const isMorningPeak = normalizedHour >= 8 && normalizedHour <= 10;
  const isEveningPeak = normalizedHour >= 17 && normalizedHour <= 20;
  const isLateNight = normalizedHour >= 22 || normalizedHour <= 5;

  if (isLateNight) {
    return {
      level: 'free',
      color: '#10B981',
      estimatedKmh: corridorClass === 'highway' ? 48 : 38,
      label: 'Clear flow',
    };
  }

  if (isEveningPeak && corridorClass !== 'coastal') {
    return {
      level: 'heavy',
      color: '#EF4444',
      estimatedKmh: corridorClass === 'highway' ? 18 : 15,
      label: 'Heavy congestion',
    };
  }

  if (isMorningPeak || isEveningPeak || (normalizedHour >= 11 && normalizedHour <= 16 && corridorClass === 'arterial')) {
    return {
      level: 'moderate',
      color: '#F59E0B',
      estimatedKmh: corridorClass === 'highway' ? 30 : 24,
      label: 'Moderate traffic',
    };
  }

  return {
    level: 'free',
    color: '#10B981',
    estimatedKmh: corridorClass === 'highway' ? 44 : 34,
    label: 'Smooth traffic',
  };
}

/**
 * Projects a 2D footprint (in viewport pixel coordinates) into a 2.5D raised isometric building
 * with roof polygon, shaded vertical walls, and soft ground shadow.
 */
export function projectBuilding3DExtrusion(
  basePoints: ScreenPoint2D[],
  heightMeters: number,
  zoom: number,
): ExtrudedBuildingGeometry | null {
  if (
    basePoints.length < 3 ||
    !Number.isFinite(heightMeters) ||
    !Number.isFinite(zoom) ||
    !is3DBuildingsSupportedAtZoom(zoom)
  ) {
    return null;
  }

  const clampedHeight = Math.max(4, Math.min(heightMeters, 140));
  const zoomScale = new Decimal(2).pow(new Decimal(zoom).minus(16));
  // Extrusion in pixels: subtle, architectural, clamped so tall towers never obscure the entire map
  const extrusionPx = Decimal.min(
    new Decimal(84),
    Decimal.max(new Decimal(5), new Decimal(clampedHeight).times(0.85).times(zoomScale)),
  )
    .toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN)
    .toNumber();

  // Isometric camera offset: raised upward (-y) and slightly right (+x)
  const dx = Number((extrusionPx * 0.28).toFixed(2));
  const dy = Number((-extrusionPx).toFixed(2));

  // Cast shadow to bottom-right
  const shadowDx = Number((extrusionPx * 0.42).toFixed(2));
  const shadowDy = Number((extrusionPx * 0.32).toFixed(2));

  const roof: ScreenPoint2D[] = basePoints.map((p) => ({
    x: Number((p.x + dx).toFixed(2)),
    y: Number((p.y + dy).toFixed(2)),
  }));

  const shadow: ScreenPoint2D[] = basePoints.map((p) => ({
    x: Number((p.x + shadowDx).toFixed(2)),
    y: Number((p.y + shadowDy).toFixed(2)),
  }));

  const walls: ExtrudedWallFace[] = [];
  for (let i = 0; i < basePoints.length; i += 1) {
    const a = basePoints[i];
    const b = basePoints[(i + 1) % basePoints.length];
    const ra = roof[i];
    const rb = roof[(i + 1) % roof.length];
    // Shade wall face based on edge orientation for realistic architectural depth
    const edgeDx = b.x - a.x;
    const edgeDy = b.y - a.y;
    const shade: 'light' | 'dark' = edgeDx >= edgeDy ? 'light' : 'dark';
    walls.push({
      points: [a, b, rb, ra],
      shade,
    });
  }

  return {
    base: basePoints,
    roof,
    shadow,
    walls,
    extrusionPx,
  };
}

export function parsePersistedMapLayerState(raw: string | null): PersistedMapLayerState {
  if (!raw) return DEFAULT_MAP_LAYER_STATE;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedMapLayerState>;
    const baseType: MapBaseType =
      parsed.baseType === 'satellite' || parsed.baseType === 'terrain' || parsed.baseType === 'default'
        ? parsed.baseType
        : 'default';
    return {
      baseType,
      details: {
        transit: Boolean(parsed.details?.transit),
        traffic: Boolean(parsed.details?.traffic),
        bicycling: Boolean(parsed.details?.bicycling),
        buildings3d: Boolean(parsed.details?.buildings3d),
      },
    };
  } catch {
    return DEFAULT_MAP_LAYER_STATE;
  }
}

export function countActiveMapDetails(details: MapDetailToggles): number {
  let count = 0;
  if (details.transit) count += 1;
  if (details.traffic) count += 1;
  if (details.bicycling) count += 1;
  if (details.buildings3d) count += 1;
  return count;
}
