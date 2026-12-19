// Requires Node 24+. Read-only companion directory built from ungalsoththu/ChennaiGTFS v0.2.0.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const expectedSha256 = 'f630b01edb5577c15fd4b9a6ff53c1c4013331035a735195eb4d96d33967a62d';
const validFeeds = new Set(['mtc', 'cmrl', 'suburban']);
const stopIdRegex = /^[A-Za-z0-9_.:-]{1,80}$/;

export function openGtfsV2(
  dbPath = fileURLToPath(new URL('../data/chennai-gtfs-v2.sqlite', import.meta.url)),
) {
  if (createHash('sha256').update(readFileSync(dbPath)).digest('hex') !== expectedSha256) {
    throw new Error('GTFS v2 SQLite checksum mismatch.');
  }

  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');

  const meta = Object.fromEntries(
    db.prepare('SELECT key, value FROM metadata').all().map((r) => [r.key, r.value]),
  );

  const pathwayStmt = db.prepare(
    'SELECT pathway_id AS pathwayId, from_stop_id AS fromStopId, to_stop_id AS toStopId, ' +
      'pathway_mode AS pathwayMode, is_bidirectional AS isBidirectional ' +
      'FROM pathways WHERE from_stop_id = $id OR to_stop_id = $id LIMIT 100',
  );

  const stopSearchStmt = db.prepare(
    'SELECT stop_id AS stopId, feed, stop_name AS stopName, stop_desc AS stopDesc, ' +
      'zone_id AS zoneId, location_type AS locationType, parent_station AS parentStation, ' +
      'platform_code AS platformCode, stop_code AS stopCode, lat, lng ' +
      "FROM stops WHERE ($feed = '' OR feed = $feed) " +
      'AND (instr(lower(stop_name), $q) > 0 OR lower(stop_id) = $q OR lower(stop_code) = $q) ' +
      'ORDER BY CASE WHEN lower(stop_code) = $q AND $q != \'\' THEN 0 WHEN instr(lower(stop_name), $q) = 1 THEN 1 ELSE 2 END, ' +
      'stop_name COLLATE NOCASE, stop_id LIMIT $limit',
  );

  const findPathways = (stopId) => pathwayStmt.all({ $id: stopId });
  const searchStops = (q, feed = '', limit = 20) =>
    stopSearchStmt.all({ $q: q.toLowerCase(), $feed: feed, $limit: limit });

  const send = (res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(JSON.stringify(body));
  };

  const handlerPathways = (req, res) => {
    if (req.method !== 'GET') return send(res, 405, { error: 'GET only' });
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const stopId = (params.get('stopId') ?? '').trim();
      if (!stopIdRegex.test(stopId)) {
        return send(res, 400, { error: 'Provide a valid stopId (1-80 safe characters).' });
      }
      return send(res, 200, {
        metadata: meta,
        stopId,
        pathways: findPathways(stopId),
      });
    } catch {
      return send(res, 503, { error: 'GTFS v2 pathways directory unavailable' });
    }
  };

  const handlerStops = (req, res) => {
    if (req.method !== 'GET') return send(res, 405, { error: 'GET only' });
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const q = (params.get('q') ?? '').trim();
      const feed = (params.get('feed') ?? '').trim().toLowerCase();
      const rawLimit = params.get('limit') ?? '20';
      if (q.length < 2 || q.length > 80 || /[\u0000-\u001f]/.test(q) || (feed && !validFeeds.has(feed)) || !/^(?:[1-9]|[1-4]\d|50)$/.test(rawLimit)) {
        return send(res, 400, { error: 'Provide q (2-80 chars), optional feed (mtc|cmrl|suburban), and limit 1-50.' });
      }
      const limit = Number(rawLimit);
      const rows = searchStops(q, feed, limit + 1);
      return send(res, 200, {
        metadata: meta,
        hasMore: rows.length > limit,
        stops: rows.slice(0, limit),
      });
    } catch {
      return send(res, 503, { error: 'GTFS v2 stops directory unavailable' });
    }
  };

  return {
    meta,
    findPathways,
    searchStops,
    handlerPathways,
    handlerStops,
    close: () => db.close(),
  };
}
