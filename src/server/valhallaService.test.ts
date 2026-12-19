import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildValhallaRouteRequest,
  decodeValhallaPolyline6,
  snapGpsTrackToRoads,
} from './valhallaService.ts';

function encodePolyline6(coords: Array<{ lat: number; lng: number }>): string {
  const encodeSigned = (val: number) => {
    let v = val < 0 ? ~(val << 1) : val << 1;
    let out = '';
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
    return out;
  };
  let prevLat = 0;
  let prevLng = 0;
  let str = '';
  for (const c of coords) {
    const lat = Math.round(c.lat * 1e6);
    const lng = Math.round(c.lng * 1e6);
    str += encodeSigned(lat - prevLat) + encodeSigned(lng - prevLng);
    prevLat = lat;
    prevLng = lng;
  }
  return str;
}

test('buildValhallaRouteRequest maps wheelchair, use_lit, step_penalty, and top-level exclude_polygons', () => {
  const ring: Array<[number, number]> = [
    [80.22, 13.01],
    [80.221, 13.01],
    [80.221, 13.011],
    [80.22, 13.01],
  ];
  const req = buildValhallaRouteRequest({
    origin: { lat: 13.0111, lng: 80.2358 },
    destination: { lat: 13.0087, lng: 80.2127 },
    preferStepFree: true,
    lightingWeight: 0.85,
    excludePolygons: [ring],
  });

  assert.equal(req.costing, 'pedestrian');
  assert.equal(req.costing_options.pedestrian.type, 'wheelchair');
  assert.equal(req.costing_options.pedestrian.use_lit, 0.85);
  assert.equal(req.costing_options.pedestrian.step_penalty, 600);
  assert.deepEqual(req.exclude_polygons, [ring]);
  assert.equal(req.locations[0].lon, 80.2358);
  assert.equal(req.locations[0].lat, 13.0111);
});

test('decodeValhallaPolyline6 round-trips Chennai coordinates at 1e6 precision', () => {
  const sample = [
    { lat: 13.011123, lng: 80.235812 },
    { lat: 13.008745, lng: 80.212734 },
  ];
  const decoded = decodeValhallaPolyline6(encodePolyline6(sample));
  assert.equal(decoded.length, 2);
  assert.ok(Math.abs(decoded[0].lat - sample[0].lat) < 1e-5);
  assert.ok(Math.abs(decoded[1].lng - sample[1].lng) < 1e-5);
});

test('snapGpsTrackToRoads returns honest raw_fallback when VALHALLA_URL is unset', async () => {
  const prev = process.env.VALHALLA_URL;
  delete process.env.VALHALLA_URL;
  try {
    const pts = [
      { lat: 13.01, lng: 80.23 },
      { lat: 13.011, lng: 80.231 },
    ];
    const res = await snapGpsTrackToRoads(pts);
    assert.equal(res.matched, false);
    assert.equal(res.engine, 'raw_fallback');
    assert.deepEqual(res.snappedPoints, pts);
  } finally {
    if (prev !== undefined) process.env.VALHALLA_URL = prev;
  }
});
