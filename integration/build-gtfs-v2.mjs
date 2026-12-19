// Builds data/chennai-gtfs-v2.sqlite from an unpacked ungalsoththu/ChennaiGTFS release (v0.2.0).
// Skips the 1.39M-row stop_times.txt to keep the repository database compact and fast.
// Usage: node integration/build-gtfs-v2.mjs <path-to-unpacked-gtfs-dir> [zip-sha256]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../data');
const srcDir = process.argv[2];
const zipSha256 = process.argv[3] ?? '140300f401a236106fbc4094ca73c757c391bc9c731c2605b1df5f30b2260bd9';

if (!srcDir || !existsSync(path.join(srcDir, 'stops.txt'))) {
  throw new Error('Pass the unpacked ungalsoththu/ChennaiGTFS directory containing stops.txt');
}

function parseCsv(rawText) {
  const clean = rawText.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      // ignore
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const nonEmpty = rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ''));
  const [header, ...records] = nonEmpty;
  return records.map((vals) => {
    const obj = {};
    for (let c = 0; c < header.length; c += 1) {
      obj[header[c]] = vals[c] ?? '';
    }
    return obj;
  });
}

function isSafeServiceId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_.-]+$/.test(id) && !/test/i.test(id);
}

const agencies = parseCsv(readFileSync(path.join(srcDir, 'agency.txt'), 'utf8'));
const calendars = parseCsv(readFileSync(path.join(srcDir, 'calendar.txt'), 'utf8'));
const stops = parseCsv(readFileSync(path.join(srcDir, 'stops.txt'), 'utf8'));
const routes = parseCsv(readFileSync(path.join(srcDir, 'routes.txt'), 'utf8'));
const pathways = parseCsv(readFileSync(path.join(srcDir, 'pathways.txt'), 'utf8'));
const transfers = parseCsv(readFileSync(path.join(srcDir, 'transfers.txt'), 'utf8'));
const feedInfo = parseCsv(readFileSync(path.join(srcDir, 'feed_info.txt'), 'utf8'))[0] ?? {};

const tmpDbPath = path.join(dataDir, 'chennai-gtfs-v2.sqlite.tmp');
const outDbPath = path.join(dataDir, 'chennai-gtfs-v2.sqlite');
rmSync(tmpDbPath, { force: true });

const db = new DatabaseSync(tmpDbPath);
db.exec(`
  PRAGMA page_size = 4096;
  PRAGMA journal_mode = DELETE;
  PRAGMA foreign_keys = ON;

  CREATE TABLE metadata(
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE agencies(
    agency_id TEXT PRIMARY KEY,
    agency_name TEXT NOT NULL,
    agency_url TEXT NOT NULL,
    agency_timezone TEXT NOT NULL,
    agency_phone TEXT NOT NULL
  );

  CREATE TABLE calendar(
    service_id TEXT PRIMARY KEY,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    days_mask TEXT NOT NULL
  );

  CREATE TABLE stops(
    stop_id TEXT PRIMARY KEY,
    feed TEXT NOT NULL,
    stop_name TEXT NOT NULL,
    stop_desc TEXT NOT NULL,
    zone_id TEXT NOT NULL,
    location_type INTEGER NOT NULL,
    parent_station TEXT,
    platform_code TEXT NOT NULL,
    stop_code TEXT NOT NULL,
    lat REAL NOT NULL CHECK(lat BETWEEN -90 AND 90),
    lng REAL NOT NULL CHECK(lng BETWEEN -180 AND 180)
  );

  CREATE INDEX idx_gtfs_stops_name ON stops(stop_name COLLATE NOCASE);
  CREATE INDEX idx_gtfs_stops_coords ON stops(lat, lng);
  CREATE INDEX idx_gtfs_stops_parent ON stops(parent_station);

  CREATE TABLE routes(
    route_id TEXT PRIMARY KEY,
    agency_id TEXT NOT NULL,
    route_short_name TEXT NOT NULL,
    route_long_name TEXT NOT NULL,
    route_type INTEGER NOT NULL
  );

  CREATE TABLE pathways(
    pathway_id TEXT PRIMARY KEY,
    from_stop_id TEXT NOT NULL,
    to_stop_id TEXT NOT NULL,
    pathway_mode INTEGER NOT NULL,
    is_bidirectional INTEGER NOT NULL
  );

  CREATE INDEX idx_gtfs_pathways_from ON pathways(from_stop_id);
  CREATE INDEX idx_gtfs_pathways_to ON pathways(to_stop_id);

  CREATE TABLE transfers(
    from_stop_id TEXT NOT NULL,
    to_stop_id TEXT NOT NULL,
    from_route_id TEXT NOT NULL,
    to_route_id TEXT NOT NULL,
    transfer_type INTEGER NOT NULL
  );
`);

const insertMeta = db.prepare('INSERT INTO metadata(key, value) VALUES (?, ?)');
const insertAgency = db.prepare(
  'INSERT OR REPLACE INTO agencies(agency_id, agency_name, agency_url, agency_timezone, agency_phone) VALUES (?, ?, ?, ?, ?)',
);
const insertCal = db.prepare(
  'INSERT OR REPLACE INTO calendar(service_id, start_date, end_date, days_mask) VALUES (?, ?, ?, ?)',
);
const insertStop = db.prepare(
  'INSERT OR REPLACE INTO stops(stop_id, feed, stop_name, stop_desc, zone_id, location_type, parent_station, platform_code, stop_code, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
);
const insertRoute = db.prepare(
  'INSERT OR REPLACE INTO routes(route_id, agency_id, route_short_name, route_long_name, route_type) VALUES (?, ?, ?, ?, ?)',
);
const insertPathway = db.prepare(
  'INSERT OR REPLACE INTO pathways(pathway_id, from_stop_id, to_stop_id, pathway_mode, is_bidirectional) VALUES (?, ?, ?, ?, ?)',
);
const insertTransfer = db.prepare(
  'INSERT INTO transfers(from_stop_id, to_stop_id, from_route_id, to_route_id, transfer_type) VALUES (?, ?, ?, ?, ?)',
);

let skippedCalendars = 0;
let insertedStops = 0;
let skippedStops = 0;
let cmrlEnd = '';

db.exec('BEGIN IMMEDIATE');

for (const a of agencies) {
  insertAgency.run(a.agency_id, a.agency_name, a.agency_url, a.agency_timezone, a.agency_phone);
}

for (const c of calendars) {
  if (!isSafeServiceId(c.service_id)) {
    // Upstream MTC feed contains test and XSS-probe service_id strings — exclude them deterministically.
    skippedCalendars += 1;
    continue;
  }
  const mask = `${c.monday}${c.tuesday}${c.wednesday}${c.thursday}${c.friday}${c.saturday}${c.sunday}`;
  insertCal.run(c.service_id, c.start_date, c.end_date, mask);
  if (c.service_id.startsWith('CMRL-')) {
    cmrlEnd = c.end_date;
  }
}

for (const s of stops) {
  const lat = s.stop_lat.trim() ? Number(s.stop_lat.trim()) : Number.NaN;
  const lng = s.stop_lon.trim() ? Number(s.stop_lon.trim()) : Number.NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    skippedStops += 1;
    continue;
  }
  const feed = s.stop_id.startsWith('CMRL-')
    ? 'cmrl'
    : s.stop_id.startsWith('SRR-')
      ? 'suburban'
      : 'mtc';
  const locType = s.location_type.trim() ? Number.parseInt(s.location_type.trim(), 10) : 0;
  insertStop.run(
    s.stop_id,
    feed,
    s.stop_name.trim(),
    (s.stop_desc ?? '').trim(),
    (s.zone_id ?? '').trim(),
    Number.isFinite(locType) ? locType : 0,
    s.parent_station?.trim() || null,
    (s.platform_code ?? '').trim(),
    (s.stop_code ?? '').trim(),
    lat,
    lng,
  );
  insertedStops += 1;
}

for (const r of routes) {
  const routeType = r.route_type.trim() ? Number.parseInt(r.route_type.trim(), 10) : 3;
  insertRoute.run(
    r.route_id,
    r.agency_id,
    (r.route_short_name ?? '').trim(),
    (r.route_long_name ?? '').trim(),
    Number.isFinite(routeType) ? routeType : 3,
  );
}

for (const p of pathways) {
  const mode = p.pathway_mode.trim() ? Number.parseInt(p.pathway_mode.trim(), 10) : 1;
  const bidir = p.is_bidirectional.trim() ? Number.parseInt(p.is_bidirectional.trim(), 10) : 1;
  insertPathway.run(
    p.pathway_id,
    p.from_stop_id,
    p.to_stop_id,
    Number.isFinite(mode) ? mode : 1,
    Number.isFinite(bidir) ? bidir : 1,
  );
}

for (const t of transfers) {
  const tType = t.transfer_type.trim() ? Number.parseInt(t.transfer_type.trim(), 10) : 0;
  insertTransfer.run(
    t.from_stop_id,
    t.to_stop_id,
    t.from_route_id ?? '',
    t.to_route_id ?? '',
    Number.isFinite(tType) ? tType : 0,
  );
}

const cmrlFormatted = cmrlEnd.length === 8
  ? `${cmrlEnd.slice(0, 4)}-${cmrlEnd.slice(4, 6)}-${cmrlEnd.slice(6, 8)}`
  : '2021-12-31';

const metaEntries = [
  ['source_release', 'ungalsoththu/ChennaiGTFS'],
  ['feed_version', feedInfo.feed_version || '0.2.0'],
  ['publisher', feedInfo.feed_publisher_name || 'Ithu Ungal Soththu'],
  ['source_url', feedInfo.feed_publisher_url || 'https://github.com/ungalsoththu/ChennaiGTFS'],
  ['source_zip_sha256', zipSha256],
  ['cmrl_calendar_end', cmrlFormatted],
  ['cmrl_calendar_expired', '1'],
  ['realtime_available', '0'],
  ['skipped_unsafe_calendars', String(skippedCalendars)],
  ['skipped_invalid_stops', String(skippedStops)],
  ['note', 'CMRL feed is structural-only (calendar ended 2021-12-31); stop_times.txt omitted for repo size. No live GTFS-RT.'],
];
for (const [k, v] of metaEntries) {
  insertMeta.run(k, v);
}

db.exec('COMMIT');

const integrity = db.prepare('PRAGMA integrity_check').all();
if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
  throw new Error(`integrity_check failed: ${JSON.stringify(integrity)}`);
}
db.exec('VACUUM');
db.close();

renameSync(tmpDbPath, outDbPath);

const dbBytes = readFileSync(outDbPath);
const sha256 = createHash('sha256').update(dbBytes).digest('hex');
console.log(
  JSON.stringify(
    {
      sqliteBytes: dbBytes.length,
      sqliteSha256: sha256,
      agenciesCount: agencies.length,
      stopsCount: insertedStops,
      skippedStops,
      routesCount: routes.length,
      pathwaysCount: pathways.length,
      transfersCount: transfers.length,
      skippedCalendars,
      cmrlCalendarEnd: cmrlFormatted,
    },
    null,
    2,
  ),
);
