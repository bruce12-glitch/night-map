import L from 'leaflet';
import {
  is3DBuildingsSupportedAtZoom,
  projectBuilding3DExtrusion,
  type MapBaseType,
} from '../domain/mapLayers';
import type { LatLng } from '../domain/types';

export interface BuildingFootprintItem {
  id: string;
  name?: string;
  heightMeters: number;
  footprint: LatLng[];
}

/**
 * Custom Leaflet Canvas layer that renders real 2.5D extruded raised buildings
 * using painter's-algorithm depth sorting, soft cast shadows, shaded walls, and crisp roofs.
 */
export class Buildings3DOverlay extends L.Layer {
  private mapInstance: L.Map | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private buildings: BuildingFootprintItem[] = [];
  private theme: 'dark' | 'light' = 'dark';
  private baseType: MapBaseType = 'default';

  constructor(theme: 'dark' | 'light', baseType: MapBaseType) {
    super();
    this.theme = theme;
    this.baseType = baseType;
  }

  public setData(buildings: BuildingFootprintItem[]): void {
    this.buildings = buildings;
    this.redraw();
  }

  public setAppearance(theme: 'dark' | 'light', baseType: MapBaseType): void {
    this.theme = theme;
    this.baseType = baseType;
    this.redraw();
  }

  override onAdd(map: L.Map): this {
    this.mapInstance = map;
    const canvas = L.DomUtil.create('canvas', 'leaflet-layer nightmaps-3d-buildings-canvas');
    canvas.style.pointerEvents = 'none';
    canvas.style.position = 'absolute';
    canvas.style.top = '0';
    canvas.style.left = '0';
    canvas.style.zIndex = '350';
    canvas.setAttribute('data-testid', 'buildings-3d-canvas');
    this.canvas = canvas;

    const pane = map.getPanes().overlayPane;
    pane.appendChild(canvas);

    map.on('move zoom viewreset resize zoomend moveend', this.redraw, this);
    this.redraw();
    return this;
  }

  override onRemove(map: L.Map): this {
    map.off('move zoom viewreset resize zoomend moveend', this.redraw, this);
    if (this.canvas && this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas);
    }
    this.canvas = null;
    this.mapInstance = null;
    return this;
  }

  public redraw = (): void => {
    const map = this.mapInstance;
    const canvas = this.canvas;
    if (!map || !canvas) return;

    const size = map.getSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(canvas, topLeft);

    const targetW = Math.max(1, Math.round(size.x * dpr));
    const targetH = Math.max(1, Math.round(size.y * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);

    const zoom = map.getZoom();
    if (!is3DBuildingsSupportedAtZoom(zoom) || this.buildings.length === 0) {
      return;
    }

    // Palette tuned to Nightmaps green theme (high-contrast architectural extrusion in day, night, and satellite)
    const isDarkOrSat = this.theme === 'dark' || this.baseType === 'satellite';
    const shadowFill = isDarkOrSat ? 'rgba(2, 12, 8, 0.50)' : 'rgba(6, 52, 34, 0.24)';
    const wallDarkFill = isDarkOrSat ? 'rgba(10, 74, 52, 0.92)' : 'rgba(16, 118, 82, 0.84)';
    const wallLightFill = isDarkOrSat ? 'rgba(20, 116, 82, 0.92)' : 'rgba(52, 168, 124, 0.84)';
    const roofFill = isDarkOrSat ? 'rgba(42, 168, 118, 0.92)' : 'rgba(209, 250, 229, 0.95)';
    const edgeStroke = isDarkOrSat ? 'rgba(167, 243, 208, 0.72)' : 'rgba(4, 120, 87, 0.68)';
    const labelColor = isDarkOrSat ? '#ECFDF5' : '#052E1E';
    const labelHalo = isDarkOrSat ? 'rgba(6, 20, 14, 0.86)' : 'rgba(255, 255, 255, 0.92)';

    // Painter's algorithm: sort back-to-front (highest latitude drawn first, lowest drawn last)
    const sorted = [...this.buildings]
      .map((b) => {
        let minLat = Infinity;
        for (const p of b.footprint) {
          if (p.lat < minLat) minLat = p.lat;
        }
        return { b, minLat };
      })
      .sort((a, b) => b.minLat - a.minLat);

    const drawPoly = (pts: Array<{ x: number; y: number }>) => {
      if (pts.length < 3) return;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.closePath();
    };

    const labelsToDraw: Array<{ text: string; x: number; y: number }> = [];

    for (const { b } of sorted) {
      const screenPts = b.footprint.map((pt) => {
        const cp = map.latLngToContainerPoint([pt.lat, pt.lng]);
        return { x: cp.x, y: cp.y };
      });

      // Quick viewport cull
      let inView = false;
      for (const p of screenPts) {
        if (p.x >= -100 && p.x <= size.x + 100 && p.y >= -100 && p.y <= size.y + 100) {
          inView = true;
          break;
        }
      }
      if (!inView) continue;

      const extruded = projectBuilding3DExtrusion(screenPts, b.heightMeters, zoom);
      if (!extruded) continue;

      // 1. Cast shadow
      drawPoly(extruded.shadow);
      ctx.fillStyle = shadowFill;
      ctx.fill();

      // 2. Shaded walls
      for (const wall of extruded.walls) {
        drawPoly(wall.points);
        ctx.fillStyle = wall.shade === 'light' ? wallLightFill : wallDarkFill;
        ctx.fill();
        ctx.strokeStyle = edgeStroke;
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }

      // 3. Raised roof face
      drawPoly(extruded.roof);
      ctx.fillStyle = roofFill;
      ctx.fill();
      ctx.strokeStyle = edgeStroke;
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // 4. Optional landmark label at zoom >= 16
      if (b.name && zoom >= 15.75) {
        let cx = 0;
        let cy = 0;
        for (const p of extruded.roof) {
          cx += p.x;
          cy += p.y;
        }
        labelsToDraw.push({
          text: b.name,
          x: cx / extruded.roof.length,
          y: cy / extruded.roof.length,
        });
      }
    }

    if (labelsToDraw.length > 0) {
      ctx.font = '600 10.5px "Manrope", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const lbl of labelsToDraw.slice(0, 14)) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = labelHalo;
        ctx.strokeText(lbl.text, lbl.x, lbl.y);
        ctx.fillStyle = labelColor;
        ctx.fillText(lbl.text, lbl.x, lbl.y);
      }
    }
  };
}
