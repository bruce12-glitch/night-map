import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openGtfsV2 } from './gtfs-v2.mjs';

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

test('chennai-gtfs-v2.sqlite passes integrity, counts, XSS filtering, and expiry flags', () => {
  const db = new DatabaseSync('./data/chennai-gtfs-v2.sqlite', { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
    assert.equal(integrity.length, 1);
    assert.equal(integrity[0].integrity_check, 'ok');

    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM stops').get() as { c: number }).c, 6542);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM routes').get() as { c: number }).c, 5402);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM pathways').get() as { c: number }).c, 2076);

    const xssRow = db
      .prepare("SELECT COUNT(*) AS c FROM calendar WHERE service_id LIKE '%<script%'")
      .get() as { c: number };
    assert.equal(xssRow.c, 0, 'Upstream XSS probe service_id must be excluded');
  } finally {
    db.close();
  }
});

test('openGtfsV2 verifies checksum and serves pathways and stops with caveats', async () => {
  const gtfs = openGtfsV2();
  try {
    assert.equal(gtfs.meta.source_release, 'ungalsoththu/ChennaiGTFS');
    assert.equal(gtfs.meta.cmrl_calendar_expired, '1');
    assert.equal(gtfs.meta.cmrl_calendar_end, '2021-12-31');
    assert.equal(gtfs.meta.realtime_available, '0');

    const pwOk = await callHandler(gtfs.handlerPathways, 'GET', '/api/v1/transit/pathways?stopId=SRR-PV_1');
    assert.equal(pwOk.status, 200);
    assert.ok(pwOk.body.pathways.length >= 1);

    const pwMissing = await callHandler(gtfs.handlerPathways, 'GET', '/api/v1/transit/pathways?stopId=nonexistent-id');
    assert.equal(pwMissing.status, 200);
    assert.deepEqual(pwMissing.body.pathways, []);

    const pwBad = await callHandler(gtfs.handlerPathways, 'GET', '/api/v1/transit/pathways?stopId=<script>');
    assert.equal(pwBad.status, 400);

    const stops = await callHandler(gtfs.handlerStops, 'GET', '/api/v1/transit/gtfs-stops?q=Guindy&limit=10');
    assert.equal(stops.status, 200);
    assert.ok(stops.body.stops.length > 0);
  } finally {
    gtfs.close();
  }
});
