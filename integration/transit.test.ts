import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openTransit } from './transit.mjs';

function callHandler(handler: (req: any, res: any) => void, method: string, url: string) {
  return new Promise<{ status: number; body: any }>((resolve) => {
    const res = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) {
        this.headers[k] = v;
      },
      end(raw: string) {
        resolve({ status: this.statusCode, body: JSON.parse(raw) });
      },
    };
    handler({ method, url }, res);
  });
}

test('SQLite transit database passes integrity_check, foreign_key_check, and pilot counts', () => {
  const db = new DatabaseSync('./data/chennai-transit.sqlite', { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
    assert.equal(integrity.length, 1);
    assert.equal(integrity[0].integrity_check, 'ok');

    const fk = db.prepare('PRAGMA foreign_key_check').all();
    assert.equal(fk.length, 0);

    const totalPlaces = db.prepare('SELECT COUNT(*) AS c FROM places').get() as { c: number };
    assert.equal(totalPlaces.c, 4376);

    const byArea = db
      .prepare('SELECT area, COUNT(*) AS c FROM pilot_index GROUP BY area ORDER BY area')
      .all() as Array<{ area: string; c: number }>;
    assert.deepEqual(
      byArea.map((r) => ({ area: r.area, c: r.c })),
      [
        { area: 'Guindy', c: 27 },
        { area: 'Tambaram', c: 15 },
        { area: 'Velachery', c: 12 },
      ],
    );
  } finally {
    db.close();
  }
});

test('places.geojson parses cleanly and matches 4,376 features', () => {
  const geo = JSON.parse(readFileSync('./data/places.geojson', 'utf8')) as {
    type: string;
    features: unknown[];
  };
  assert.equal(geo.type, 'FeatureCollection');
  assert.equal(geo.features.length, 4376);
});

test('openTransit verifies checksum and serves /api/v1/transit/stops queries', async () => {
  const transit = openTransit();
  try {
    const guindy = await callHandler(transit.handler, 'GET', '/api/v1/transit/stops?area=Guindy&limit=30');
    assert.equal(guindy.status, 200);
    assert.equal(guindy.body.places.length, 27);
    assert.equal(guindy.body.hasMore, false);

    const a1 = await callHandler(transit.handler, 'GET', '/api/v1/transit/stops?area=Guindy&q=A1');
    assert.equal(a1.status, 200);
    assert.ok(a1.body.places.some((p: { id: string }) => p.id === 'suburban:ENT_GDY_1'));

    const tooShort = await callHandler(transit.handler, 'GET', '/api/v1/transit/stops?q=a');
    assert.equal(tooShort.status, 400);

    const methodNotAllowed = await callHandler(transit.handler, 'POST', '/api/v1/transit/stops?area=Guindy');
    assert.equal(methodNotAllowed.status, 405);

    assert.equal(transit.meta.retrieved, '2026-12-13');
    const nearby = transit.findNearby(13.00828, 80.21249, 0.01) as Array<{ id: string }>;
    assert.ok(nearby.length > 0);
    assert.ok(nearby.some((p) => p.id === 'suburban:STN_GDY'));

    // Regression: Central/North Chennai queries (Panagal Park 13.0418, 80.2341) must return nearest stops in all directions, not southern edge cutoffs
    const panagal = transit.findNearby(13.0418, 80.2341, 0.022) as Array<{
      id: string;
      lat: number;
      lng: number;
    }>;
    assert.ok(panagal.length > 0);
    assert.ok(
      Math.abs(panagal[0].lat - 13.0418) < 0.006 && Math.abs(panagal[0].lng - 80.2341) < 0.006,
      'First returned transit stop must be closest to query point',
    );
    assert.ok(panagal.some((p) => p.lat >= 13.0418), 'Must include stops at or north of center latitude');
  } finally {
    transit.close();
  }
});
