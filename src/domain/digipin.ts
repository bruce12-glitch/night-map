import type { LatLng } from './types';

export const DIGIPIN_BOUNDS = {
  minLat: 2.5,
  maxLat: 38.5,
  minLng: 63.5,
  maxLng: 99.5,
} as const;

const DIGIPIN_GRID: ReadonlyArray<ReadonlyArray<string>> = [
  ['F', 'C', '9', '8'],
  ['J', '3', '2', '7'],
  ['K', '4', '5', '6'],
  ['L', 'M', 'P', 'T'],
];

const CHAR_TO_CELL = new Map<string, { row: number; col: number }>();
for (let row = 0; row < 4; row += 1) {
  for (let col = 0; col < 4; col += 1) {
    CHAR_TO_CELL.set(DIGIPIN_GRID[row][col], { row, col });
  }
}

export interface DigipinDecodeResult {
  lat: number;
  lng: number;
  bounds: {
    minLat: number;
    maxLat: number;
    minLng: number;
    maxLng: number;
  };
}

/**
 * Encodes WGS84 coordinates within India into the official India Post 10-character
 * DIGIPIN (`XXX-XXX-XXXX`, ~4 m × 4 m cell) purely offline using deterministic 4×4 grid math.
 */
export function encodeDigipin(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (
    lat < DIGIPIN_BOUNDS.minLat ||
    lat > DIGIPIN_BOUNDS.maxLat ||
    lng < DIGIPIN_BOUNDS.minLng ||
    lng > DIGIPIN_BOUNDS.maxLng
  ) {
    return null;
  }

  let minLat: number = DIGIPIN_BOUNDS.minLat;
  let maxLat: number = DIGIPIN_BOUNDS.maxLat;
  let minLng: number = DIGIPIN_BOUNDS.minLng;
  let maxLng: number = DIGIPIN_BOUNDS.maxLng;
  let code = '';

  for (let level = 1; level <= 10; level += 1) {
    const latDiv = (maxLat - minLat) / 4;
    const lngDiv = (maxLng - minLng) / 4;

    // Row 0 is northernmost band; clamp handles exact upper-bound equality (38.5 / 99.5).
    const row = Math.max(0, Math.min(3, 3 - Math.floor((lat - minLat) / latDiv)));
    const col = Math.max(0, Math.min(3, Math.floor((lng - minLng) / lngDiv)));

    code += DIGIPIN_GRID[row][col];
    if (level === 3 || level === 6) {
      code += '-';
    }

    maxLat = minLat + latDiv * (4 - row);
    minLat = minLat + latDiv * (3 - row);
    minLng = minLng + lngDiv * col;
    maxLng = minLng + lngDiv;
  }

  return code;
}

/**
 * Decodes a 10-character India Post DIGIPIN (hyphenated or bare, case-insensitive)
 * back to the geographic center and bounding box of its 4 m × 4 m grid cell.
 */
export function decodeDigipin(rawCode: string): DigipinDecodeResult | null {
  if (typeof rawCode !== 'string') return null;
  const clean = rawCode.replace(/-/g, '').trim().toUpperCase();
  if (clean.length !== 10) return null;

  let minLat: number = DIGIPIN_BOUNDS.minLat;
  let maxLat: number = DIGIPIN_BOUNDS.maxLat;
  let minLng: number = DIGIPIN_BOUNDS.minLng;
  let maxLng: number = DIGIPIN_BOUNDS.maxLng;

  for (let i = 0; i < clean.length; i += 1) {
    const cell = CHAR_TO_CELL.get(clean[i]);
    if (!cell) return null;

    const latDiv = (maxLat - minLat) / 4;
    const lngDiv = (maxLng - minLng) / 4;

    maxLat = minLat + latDiv * (4 - cell.row);
    minLat = minLat + latDiv * (3 - cell.row);
    minLng = minLng + lngDiv * cell.col;
    maxLng = minLng + lngDiv;
  }

  return {
    lat: (minLat + maxLat) / 2,
    lng: (minLng + maxLng) / 2,
    bounds: { minLat, maxLat, minLng, maxLng },
  };
}

export function formatDigipinHint(pos: LatLng): string | null {
  const code = encodeDigipin(pos.lat, pos.lng);
  return code ? `DIGIPIN ${code}` : null;
}
