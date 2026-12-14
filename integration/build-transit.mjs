// Rebuilds data/chennai-transit.sqlite and data/places.geojson from the reviewed CSV + provenance files.
// Requires Node 24+ (uses built-in node:sqlite).
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../data');

function parseCsv(rawText) {
  const clean = rawText.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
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
      // ignore CR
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
  return records.map((vals, idx) => {
    if (vals.length !== header.length) {
      throw new Error(`CSV column mismatch at row ${idx + 2}: expected ${header.length}, got ${vals.length}`);
    }
    const obj = {};
    for (let c = 0; c < header.length; c++) {
      obj[header[c]] = vals[c];
    }
    return obj;
  });
}

const provenance = JSON.parse(readFileSync(path.join(dataDir, 'provenance.json'), 'utf8'));
const places = parseCsv(readFileSync(path.join(dataDir, 'places.csv'), 'utf8'));
const pilot = parseCsv(readFileSync(path.join(dataDir, 'pilot.csv'), 'utf8'));
const excluded = parseCsv(readFileSync(path.join(dataDir, 'excluded-ids.csv'), 'utf8'));

// Verify excluded IDs do not appear in places.csv
const placeKeys = new Set(places.map((p) => `${p.feed}:${p.source_id}`));
for (const ex of excluded) {
  if (placeKeys.has(`${ex.feed}:${ex.source_id}`)) {
    throw new Error(`Excluded record ${ex.feed}:${ex.source_id} unexpectedly present in places.csv`);
  }
}

const tmpDbPath = path.join(dataDir, 'chennai-transit.sqlite.tmp');
const outDbPath = path.join(dataDir, 'chennai-transit.sqlite');
rmSync(tmpDbPath, { force: true });

const db = new DatabaseSync(tmpDbPath);
db.exec(`
  PRAGMA page_size = 4096;
  PRAGMA journal_mode = DELETE;
  PRAGMA foreign_keys = ON;

  CREATE TABLE sources(
    feed TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    git_blob TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    source_rows INTEGER NOT NULL
  );

  CREATE TABLE metadata(
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE places(
    id TEXT PRIMARY KEY,
    feed TEXT NOT NULL REFERENCES sources,
    source_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('bus_stop','station','entrance')),
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    code TEXT NOT NULL,
    parent_id TEXT REFERENCES places DEFERRABLE INITIALLY DEFERRED,
    lat REAL NOT NULL CHECK(lat BETWEEN -90 AND 90),
    lng REAL NOT NULL CHECK(lng BETWEEN -180 AND 180),
    UNIQUE(feed, source_id),
    CHECK((kind='entrance')=(parent_id IS NOT NULL))
  );

  CREATE INDEX by_name ON places(name COLLATE NOCASE);
  CREATE INDEX by_coords ON places(lat, lng);
  CREATE INDEX by_parent ON places(parent_id);

  CREATE TABLE pilot_index(
    area TEXT NOT NULL,
    place_id TEXT NOT NULL REFERENCES places,
    straight_line_m REAL NOT NULL,
    PRIMARY KEY(area, place_id)
  );

  CREATE INDEX by_place ON pilot_index(place_id);

  CREATE VIEW pilot_places AS
    SELECT i.area, i.straight_line_m, p.*
    FROM pilot_index i
    JOIN places p ON p.id = i.place_id;
`);

const insertSource = db.prepare(
  'INSERT INTO sources(feed, url, git_blob, sha256, source_rows) VALUES (?, ?, ?, ?, ?)',
);
const insertMeta = db.prepare('INSERT INTO metadata(key, value) VALUES (?, ?)');
const insertPlace = db.prepare(
  'INSERT INTO places(id, feed, source_id, kind, name, description, code, parent_id, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
);
const insertPilot = db.prepare(
  'INSERT INTO pilot_index(area, place_id, straight_line_m) VALUES (?, ?, ?)',
);

db.exec('BEGIN IMMEDIATE');
for (const file of provenance.files) {
  insertSource.run(file.feed, file.url, file.git_blob, file.sha256, file.source_rows);
}

const metaKeys = ['attribution', 'source', 'revision', 'licence', 'licenceUrl', 'scope', 'pilot', 'retrieved'];
for (const key of metaKeys) {
  insertMeta.run(key, String(provenance[key]));
}

for (const row of places) {
  const rawLat = typeof row.lat === 'string' ? row.lat.trim() : '';
  const rawLng = typeof row.lng === 'string' ? row.lng.trim() : '';
  const lat = rawLat ? Number(rawLat) : NaN;
  const lng = rawLng ? Number(rawLng) : NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new Error(`Invalid coordinates on place ${row.id}: ${row.lat}, ${row.lng}`);
  }
  const parentId = row.parent_id && row.parent_id.trim() !== '' ? row.parent_id.trim() : null;
  insertPlace.run(
    row.id,
    row.feed,
    row.source_id,
    row.kind,
    row.name,
    row.description ?? '',
    row.code ?? '',
    parentId,
    lat,
    lng,
  );
}

for (const row of pilot) {
  const rawDist = typeof row.straight_line_m === 'string' ? row.straight_line_m.trim() : '';
  const dist = rawDist ? Number(rawDist) : NaN;
  if (!Number.isFinite(dist) || dist < 0) {
    throw new Error(`Invalid straight_line_m for ${row.area} / ${row.id}`);
  }
  insertPilot.run(row.area, row.id, dist);
}
db.exec('COMMIT');

const integrity = db.prepare('PRAGMA integrity_check').all();
if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
  throw new Error(`SQLite integrity_check failed: ${JSON.stringify(integrity)}`);
}
const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
if (fkViolations.length > 0) {
  throw new Error(`SQLite foreign_key_check failed: ${JSON.stringify(fkViolations)}`);
}

db.exec('VACUUM');
db.close();

renameSync(tmpDbPath, outDbPath);

const dbBytes = readFileSync(outDbPath);
const sha256 = createHash('sha256').update(dbBytes).digest('hex');

// Rebuild places.geojson cleanly
const geoMetadata = Object.fromEntries(metaKeys.map((k) => [k, provenance[k]]));
const featureCollection = {
  type: 'FeatureCollection',
  metadata: geoMetadata,
  features: places.map((row) => ({
    type: 'Feature',
    id: row.id,
    properties: {
      id: row.id,
      feed: row.feed,
      source_id: row.source_id,
      kind: row.kind,
      name: row.name,
      description: row.description ?? '',
      code: row.code ?? '',
      parent_id: row.parent_id && row.parent_id.trim() !== '' ? row.parent_id.trim() : null,
    },
    geometry: {
      type: 'Point',
      coordinates: [Number(row.lng), Number(row.lat)],
    },
  })),
};

const geoJsonPath = path.join(dataDir, 'places.geojson');
const serializedGeo = JSON.stringify(featureCollection);
JSON.parse(serializedGeo);
writeFileSync(geoJsonPath, serializedGeo, 'utf8');

console.log(
  JSON.stringify(
    {
      sqliteBytes: dbBytes.length,
      sqliteSha256: sha256,
      placesCount: places.length,
      pilotCount: pilot.length,
      excludedCount: excluded.length,
      geojsonFeatures: featureCollection.features.length,
      geojsonBytes: Buffer.byteLength(serializedGeo, 'utf8'),
    },
    null,
    2,
  ),
);
