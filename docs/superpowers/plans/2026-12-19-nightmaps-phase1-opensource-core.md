# Nightmaps Phase 1 (Zero-Cost Open-Source Core) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the zero-cost open-source upgrades for Chennai NightWalk—offline India Post DIGIPIN encoding, SunCalc twilight-aware safety weights, Turf.js hazard polygons & pickup-bay snapping, `ungalsoththu/ChennaiGTFS` transit + `pathways.txt` ingestion, and MapLibre GL JS + Protomaps `.pmtiles` vector map rendering—without breaking existing Leaflet/Google Maps dual-engine fallbacks or any of the 58 passing tests.

**Architecture:** All new pure spatial/time/encoding logic lives in isolated, dependency-light modules under `src/domain/` with `node:test` (`tsx --test`) coverage, keeping `data/chennai-transit.sqlite` checksum-verified and read-only. Map rendering adds `MapLibreCommuterMap.tsx` implementing the shared `CommuterMapProps` contract so the existing Leaflet `CommuterMap.tsx` and `GoogleCommuterMap.tsx` remain intact as fallbacks. Phase 2 (Valhalla dynamic routing) and Phase 3 (Mappls APIs, RealView, MCP, and offline WASM voice SOS) are separated into follow-on plans listed at the end of this document.

**Tech Stack:** TypeScript 7, React 19, Vite 8, Node.js 24+ (`node:sqlite`, `node:test`), `decimal.js`, `suncalc`, `@turf/buffer` / `@turf/helpers` / `@turf/nearest-point-on-line`, `maplibre-gl`, `pmtiles`, `ungalsoththu/ChennaiGTFS`.

**Spec:** User-supplied Nightmaps Upgrade Architecture (2026-12-19) covering Walking Routes, Maps & Street View, Chennai Transit & Search, AI Context, Live Walk & Tracking, SOS & Safe Rides, Community Hazards, and Profile & Theming.

## Global Constraints

- **Node.js 24+ & read-only SQLite:** Keep `PRAGMA query_only=ON; PRAGMA trusted_schema=OFF` and SHA-256 verification in `integration/transit.mjs`.
- **CMRL stale-calendar & realtime caveats:** Flag `ungalsoththu/ChennaiGTFS` CMRL records as structural-only (source calendar expired `2021-12-31`) and mark `realtime_available=0` for MTC, CMRL, and Southern Railway Suburban Rail.
- **Coordinate order safety:** Valhalla `exclude_polygons` and GeoJSON/Turf geometries use **`[lng, lat]`** closed rings; app domain types (`LatLng`) use `{ lat, lng }`. Convert explicitly at module boundaries.
- **Google Maps ToS & Mappls MCP License isolation:** Never render Google Maps data on Leaflet/MapLibre canvases. In Phase 3, never cache Mappls MCP tool outputs in vector DBs, RAG stores, or training sets (volatile single-turn memory only per `mappls-api/mappls-map-mcp` `LICENSE.md`).
- **Bundle & fallback hygiene:** Import only scoped `@turf/*` sub-packages (not monolithic `@turf/turf`), split `maplibre-gl` + `pmtiles` into their own `vite.config.ts` `codeSplitting` group, and retain automatic fallback to `CommuterMap.tsx` when WebGL or `.pmtiles` fails.
- **HTML escaping:** Escape all dynamic text passed to MapLibre/Leaflet marker tooltips or popups (`escapeHtml`).
- **Deterministic math:** Keep `Decimal.ROUND_HALF_EVEN` for distance/safety outputs where existing domain modules use `decimal.js`.

## Review Focus

1. **Coordinates outside India bounds (`lat < 2.5 || lat > 38.5 || lng < 63.5 || lng > 99.5`) or `NaN`/`Infinity`:** `encodeDigipin` must return `null` instead of clamping to a wrong Indian grid cell or throwing into SOS builders (`Task 1`).
2. **Boundary equality (`lat === 38.5`, `lng === 99.5`) and lowercase/unhyphenated DIGIPIN codes:** `encodeDigipin` must clamp cell indices cleanly to `[0, 3]`, and `decodeDigipin` must accept hyphenated or bare codes while rejecting ambiguous/invalid symbols like `0`, `1`, `I`, `O` (`Task 1`).
3. **Closed-ring `[lng, lat]` order & expired/unverified hazards:** `buildHazardExclusionPolygons` must skip `pending`/`resolved`/`dismissed` or TTL-expired reports, emit rings whose first and last vertex match exactly, and use `[lng, lat]` ordering so Valhalla never excludes an ocean/wrong-hemisphere polygon (`Task 3`).
4. **Empty/single-point route polylines & Chennai pickup snapping beyond threshold:** `snapPickupBayToMainRoad` must return `wasSnapped: false` and the original coordinate when the polyline has `< 2` valid vertices or distance exceeds `maxSnapMetres`, preventing jumps across railway tracks or canals (`Task 3`).
5. **Missing `.pmtiles` URL / WebGL unsupported / corrupted GTFS checksum:** `resolveVectorMapConfig` must degrade cleanly to a valid fallback mode without unhandled promise rejections, and `integration/build-transit.mjs` must never overwrite `data/chennai-transit.sqlite` unless integrity and checksum validation succeed (`Task 4`, `Task 5`).

---

## File Structure

- **Create:** `src/domain/digipin.ts`, `src/domain/digipin.test.ts` — Pure offline India Post DIGIPIN encoder/decoder & formatter.
- **Create:** `src/domain/twilight.ts`, `src/domain/twilight.test.ts` — `suncalc`-based Chennai twilight phase & lighting weight calculator.
- **Create:** `src/domain/geofence.ts`, `src/domain/geofence.test.ts` — Scoped `@turf/*` hazard exclusion polygon generator (`[lng, lat]`) and main-road pickup-bay snapper.
- **Create:** `src/domain/vectorMapStyle.ts`, `src/domain/vectorMapStyle.test.ts` — MapLibre style/source builder (light/dark, `pmtiles://` protocol URI check, 3D `fill-extrusion` layer spec).
- **Create:** `src/components/MapLibreCommuterMap.tsx` — Hardware-accelerated WebGL vector map implementing `CommuterMapProps`.
- **Modify:** `src/domain/liveWalkGuidance.ts`, `src/server/sosNotifier.ts`, `src/components/PlaceDetailsCard.tsx` — Include offline DIGIPIN in SOS alerts & place details.
- **Modify:** `src/domain/commuterRouting.ts` — Export `resolveAutoTheme` backed by `twilight.ts` and accept optional `lightingWeight` override in `classifyCommuterRoutes`.
- **Modify:** `integration/build-transit.mjs`, `integration/transit.mjs`, `integration/transit.test.ts`, `data/provenance.json`, `server.ts` — Ingest `ungalsoththu/ChennaiGTFS` (`stops`, `routes`, `trips`, Suburban Rail `pathways.txt`) with `calendar_expired` and `realtime_available=0` metadata + `/api/v1/transit/pathways`.
- **Modify:** `src/components/CommuterMap.tsx` (export `CommuterMapProps`), `src/App.tsx` (select `MapLibreCommuterMap` with Leaflet fallback), `vite.config.ts` (`maplibre-vendor` chunk), `package.json` (`test` script & deps), `DEPLOYMENT.md` (`VITE_PMTILES_URL`, `VITE_MAP_ENGINE`).

---

### Task 1: Offline India Post DIGIPIN Codec & SOS/Place Integration

**Files:**
- Create: `src/domain/digipin.ts`
- Test: `src/domain/digipin.test.ts`
- Modify: `src/domain/liveWalkGuidance.ts` (`buildEmergencyAlertMessage`)
- Modify: `src/server/sosNotifier.ts` (`buildServerSosSmsBody`)
- Modify: `src/components/PlaceDetailsCard.tsx`
- Modify: `package.json` (add `src/domain/digipin.test.ts` to `test` script)

**Interfaces:**
- Consumes: `LatLng` from `src/domain/types.ts`.
- Produces:
  - `DIGIPIN_BOUNDS` (`{ minLat: 2.5, maxLat: 38.5, minLng: 63.5, maxLng: 99.5 }`)
  - `encodeDigipin(lat: number, lng: number): string | null` (returns `XXX-XXX-XXXX` or `null` when non-finite / out of India bounds)
  - `decodeDigipin(code: string): { lat: number; lng: number; bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number } } | null`
  - `formatDigipinHint(pos: LatLng): string | null`

- [ ] **Step 1: Write failing tests in `src/domain/digipin.test.ts`**
  - Round-trip Chennai Guindy (`13.0111, 80.2358`) -> `XXX-XXX-XXXX` format, decode center within `<= 5 m` of original.
  - Known New Delhi reference (`28.6139, 77.2090`) encodes to `39J-49L-L8T4` (confirm exact 10-char official India Post grid result during test run and pin verbatim—never hardcode unverified guess).
  - Exact boundary clamping (`lat = 38.5, lng = 99.5` and `lat = 2.5, lng = 63.5`) returns valid 10-char codes.
  - Out-of-bounds (`lat = 1.0`, `lng = 120.0`, `NaN`, `Infinity`) returns `null`.
  - `decodeDigipin` accepts lowercase / unhyphenated valid codes and returns `null` for `'0'`, `'1'`, `'I'`, `'O'`, or wrong length.
  - `buildEmergencyAlertMessage` and `buildServerSosSmsBody` include `DIGIPIN <code >` for Chennai coordinates while staying within SMS character bounds (`<= 300` chars in `buildServerSosSmsBody`).

- [ ] **Step 2: Run test to verify it fails**
  - Run: `npx tsx --test src/domain/digipin.test.ts`
  - Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `./digipin.ts`).

- [ ] **Step 3: Implement `src/domain/digipin.ts`**
  - Pure zero-dependency codec using the official India Post 4×4 matrix `[['F','C','9','8'],['J','3','2','7'],['K','4','5','6'],['L','M','P','T']]`, inverted row index `row = 3 - Math.floor(...)`, 10 subdivision levels, hyphens inserted after levels 3 and 6.

- [ ] **Step 4: Wire `encodeDigipin` into `buildEmergencyAlertMessage`, `buildServerSosSmsBody`, and `PlaceDetailsCard.tsx`**
  - Append `DIGIPIN: <code>` only when `encodeDigipin` returns non-null.
  - Show a compact copyable DIGIPIN row under coordinates in `PlaceDetailsCard.tsx`.

- [ ] **Step 5: Run tests & typecheck**
  - Run: `npm run lint ; npx tsx --test src/domain/digipin.test.ts src/domain/liveWalkGuidance.test.ts src/server/sosNotifier.test.ts`
  - Expected: PASS (0 failures, 0 TS errors).

- [ ] **Step 6: Commit**
  - Commit `src/domain/digipin.ts`, `src/domain/digipin.test.ts`, modified SOS/place files, and `package.json`.

---

### Task 2: SunCalc Twilight-Aware Safety Weighting

**Files:**
- Modify: `package.json` (install `suncalc` + `@types/suncalc`)
- Create: `src/domain/twilight.ts`
- Test: `src/domain/twilight.test.ts`
- Modify: `src/domain/commuterRouting.ts` (`resolveAutoTheme` and optional `lightingWeight` param on `classifyCommuterRoutes`)

**Interfaces:**
- Consumes: `LatLng` from `src/domain/types.ts`.
- Produces:
  - `export type TwilightPhase = 'daylight' | 'civil_twilight' | 'nautical_or_night'`
  - `export interface TwilightState { phase: TwilightPhase; isAfterDark: boolean; theme: 'light' | 'dark'; lightingWeight: number; open24hWeight: number; civilDuskUtc: string | null; civilDawnUtc: string | null }`
  - `getChennaiTwilightState(now?: Date, pos?: LatLng): TwilightState` (defaults `pos` to `{ lat: 13.0827, lng: 80.2707 }`)

- [ ] **Step 1: Install `suncalc` and `@types/suncalc`**
  - Run: `npm install suncalc ; npm install -D @types/suncalc`

- [ ] **Step 2: Write failing tests in `src/domain/twilight.test.ts`**
  - Midday IST (`2026-12-19T06:30:00Z` / 12:00 IST) -> `phase: 'daylight'`, `theme: 'light'`, `lightingWeight: 0`.
  - Civil dusk window (~17:50 IST in December Chennai) -> `phase: 'civil_twilight'`, `theme: 'dark'`, `lightingWeight: 0.45`, `open24hWeight` elevated vs daylight.
  - Late night (`2026-12-19T16:30:00Z` / 22:00 IST) -> `phase: 'nautical_or_night'`, `theme: 'dark'`, `lightingWeight: 0.85`.
  - Existing `resolveAutoTheme` test in `src/domain/commuterRouting.test.ts` remains green.
  - `classifyCommuterRoutes` prefers a well-lit route over a slightly faster unlit route when `lightingWeight >= 0.45` (within normal detour margin).

- [ ] **Step 3: Run test to verify it fails**
  - Run: `npx tsx --test src/domain/twilight.test.ts`
  - Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 4: Implement `src/domain/twilight.ts` and delegate `resolveAutoTheme` in `src/domain/commuterRouting.ts`**
  - Compute solar times using `SunCalc.getTimes(now, pos.lat, pos.lng)` (`dawn`, `sunrise`, `sunset`, `dusk`), handling invalid/missing dates cleanly by falling back to existing IST hour bounds.
  - Keep `lightingWeight` optional in `classifyCommuterRoutes` (defaulting to current behavior when omitted) so existing tests stay 100% compatible.

- [ ] **Step 5: Run tests & typecheck**
  - Run: `npm run lint ; npx tsx --test src/domain/twilight.test.ts src/domain/commuterRouting.test.ts`
  - Expected: PASS.

- [ ] **Step 6: Commit**
  - Commit `package.json`, `package-lock.json`, `src/domain/twilight.ts`, `src/domain/twilight.test.ts`, and `src/domain/commuterRouting.ts`.

---

### Task 3: Turf.js Hazard Exclusion Polygons & Pickup-Bay Main-Road Snapping

**Files:**
- Modify: `package.json` (install `@turf/buffer`, `@turf/helpers`, `@turf/nearest-point-on-line`)
- Create: `src/domain/geofence.ts`
- Test: `src/domain/geofence.test.ts`
- Modify: `src/domain/commuterRouting.ts` (optional `snappedToRoute` metadata helper used by `selectValidatedPickup` callers)

**Interfaces:**
- Consumes: `CommunityReportLike`, `filterActiveCommunityReports` from `src/domain/routeEnrichment.ts`; `LatLng` from `src/domain/types.ts`.
- Produces:
  - `export type ValhallaPolygonRing = Array<[number, number]>` (`[lng, lat]`, closed ring)
  - `buildHazardExclusionPolygons(reports: CommunityReportLike[], nowMs?: number, radiusMetres?: number): ValhallaPolygonRing[]` (clamps `radiusMetres` to `[15, 100]`, default `35`, uses `steps: 8` for compact Valhalla payloads)
  - `snapPickupBayToMainRoad(candidate: LatLng, corridorPolyline: LatLng[], maxSnapMetres?: number): { snapped: LatLng; snapDistanceMetres: string; wasSnapped: boolean }` (default `maxSnapMetres = 120`)

- [ ] **Step 1: Install scoped Turf packages**
  - Run: `npm install @turf/buffer @turf/helpers @turf/nearest-point-on-line`

- [ ] **Step 2: Write failing tests in `src/domain/geofence.test.ts`**
  - Verified active flooding report produces a closed ring (`first[0] === last[0] && first[1] === last[1]`), coordinates in **`[lng, lat]`** order (`ring[0][0] > 79 && ring[0][0] < 81`, `ring[0][1] > 12 && ring[0][1] < 14`).
  - Pending, resolved, dismissed, and TTL-expired flooding reports (>12h) produce `[]`.
  - Non-finite `lat`/`lng` reports are skipped safely.
  - `snapPickupBayToMainRoad` snaps a bay 40 m off an Anna Salai segment onto the segment (`wasSnapped: true`, distance ≈ 40 m).
  - Bay 300 m away (`> 120 m`) or polyline with `< 2` points returns original coord with `wasSnapped: false`.

- [ ] **Step 3: Run test to verify it fails**
  - Run: `npx tsx --test src/domain/geofence.test.ts`
  - Expected: FAIL.

- [ ] **Step 4: Implement `src/domain/geofence.ts`**
  - Use `point([lng, lat])` + `buffer(..., radiusMetres, { units: 'meters', steps: 8 })` and `nearestPointOnLine(lineString(...), point([lng, lat]), { units: 'meters' })`. Format `snapDistanceMetres` with `Decimal.ROUND_HALF_EVEN`.

- [ ] **Step 5: Run tests & typecheck**
  - Run: `npm run lint ; npx tsx --test src/domain/geofence.test.ts src/domain/routeEnrichment.test.ts src/domain/commuterRouting.test.ts`
  - Expected: PASS.

- [ ] **Step 6: Commit**
  - Commit `package.json`, `package-lock.json`, `src/domain/geofence.ts`, and `src/domain/geofence.test.ts`.

---

### Task 4: Upgrade Chennai Transit Database to `ungalsoththu/ChennaiGTFS` (`pathways.txt` + Expiry Metadata)

**Files:**
- Modify: `integration/build-transit.mjs`
- Modify: `integration/transit.mjs`
- Modify: `integration/transit.test.ts`
- Modify: `server.ts` (add `GET /api/v1/transit/pathways`)
- Modify: `data/provenance.json`, `data/chennai-transit.sqlite` (only after verified local build from downloaded release zip!)

**Interfaces:**
- Consumes: Local extracted `ungalsoththu/ChennaiGTFS` `chennai-unified-gtfs.zip` release (MTC, CMRL, Southern Railway Suburban Rail; `stops.txt`, `routes.txt`, `trips.txt`, `pathways.txt`).
- Produces:
  - SQLite tables: existing `places`, `pilot_index`, `metadata` **plus** `routes`, `pathways (id, from_stop_id, to_stop_id, pathway_mode, is_bidirectional, traversal_time, stair_count, signposted_as, feed)` and metadata keys `cmrl_calendar_expired='1'`, `cmrl_calendar_end='2021-12-31'`, `realtime_available='0'`, `source_release='ungalsoththu/ChennaiGTFS'`.
  - `openTransit().findPathways(stopId: string)` and read-only HTTP `GET /api/v1/transit/pathways?stopId=<id>`.

- [ ] **Step 1: Add failing pathway & stale-calendar metadata assertions in `integration/transit.test.ts`**
  - Verify existing tests still pass while new `findPathways` / metadata tests fail cleanly until migration runs.
  - Assert `GET /api/v1/transit/pathways?stopId=missing` returns `200` with `pathways: []`, invalid `stopId` returns `400`, and `metadata.cmrl_calendar_expired === '1'`, `metadata.realtime_available === '0'`.

- [ ] **Step 2: Stage `chennai-unified-gtfs.zip` locally and update `integration/build-transit.mjs`**
  - Parse `stops.txt`, `routes.txt`, `pathways.txt` with strict numeric/WGS84 checks and blank-string guards (preserving existing validation from commit `d525737`).
  - Run `PRAGMA integrity_check; PRAGMA foreign_key_check;`, compute SHA-256 of the built `data/chennai-transit.sqlite`, and only update `expected` in `integration/transit.mjs` + `data/provenance.json` after verifying counts match the downloaded zip.
  - *(Gate: if offline / zip not yet fetched locally, stop this task cleanly with existing 4,376-stop SQLite intact rather than modifying `expected`.)*

- [ ] **Step 3: Wire `findPathways` in `integration/transit.mjs` and `GET /api/v1/transit/pathways` in `server.ts`**
  - Apply `proxyRateLimit`, strict `stopId` regex (`<= 80` chars, no control chars), `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.

- [ ] **Step 4: Run transit tests & full test suite**
  - Run: `npm run lint ; npx tsx --test integration/transit.test.ts`
  - Expected: PASS (integrity_check, foreign_key_check, pathway lookup, stale-calendar metadata).

- [ ] **Step 5: Commit**
  - Commit `integration/*`, `data/*`, `server.ts`.

---

### Task 5: MapLibre GL JS + Protomaps `.pmtiles` Vector Map Engine (with Leaflet Fallback)

**Files:**
- Modify: `package.json` (install `maplibre-gl`, `pmtiles`; add `src/domain/vectorMapStyle.test.ts` to `test` script)
- Create: `src/domain/vectorMapStyle.ts`
- Test: `src/domain/vectorMapStyle.test.ts`
- Create: `src/components/MapLibreCommuterMap.tsx`
- Modify: `src/components/CommuterMap.tsx` (export `CommuterMapProps`)
- Modify: `src/App.tsx` (engine selection: `google-maps` -> `maplibre` when WebGL supported & `VITE_MAP_ENGINE !== 'leaflet'` -> `leaflet` fallback)
- Modify: `vite.config.ts` (add `maplibre-vendor` chunk group)
- Modify: `DEPLOYMENT.md` & `.env.example` (document optional `VITE_PMTILES_URL` and `VITE_MAP_ENGINE`)

**Interfaces:**
- Consumes: Exported `CommuterMapProps` from `src/components/CommuterMap.tsx`; `MapBaseType`, `MapDetailToggles`, `parsePersistedMapLayerState` from `src/domain/mapLayers.ts`.
- Produces:
  - `resolveVectorMapConfig(env: { pmtilesUrl?: string; baseType: MapBaseType; theme: 'light' | 'dark' }): { mode: 'pmtiles' | 'raster_style'; style: StyleSpecification; buildingsExtrusionEnabled: boolean }`
  - `isWebGLSupported(): boolean`
  - `MapLibreCommuterMap: React.FC<CommuterMapProps>` (`data-map-engine="maplibre"`)

- [ ] **Step 1: Install `maplibre-gl` and `pmtiles`**
  - Run: `npm install maplibre-gl pmtiles`

- [ ] **Step 2: Write failing tests in `src/domain/vectorMapStyle.test.ts`**
  - Valid `https://.../chennai.pmtiles` or `/tiles/chennai.pmtiles` produces `mode: 'pmtiles'` with `pmtiles://` source URL.
  - Missing, empty, or unsafe (`javascript:`, `ftp:`) `pmtilesUrl` falls back safely to `mode: 'raster_style'` (zero crash).
  - Switching `theme: 'light'` -> `'dark'` updates paint colors deterministically without throwing.
  - `buildingsExtrusionEnabled` is `true` only when `details.buildings3d` and zoom `>= 15`.

- [ ] **Step 3: Run test to verify it fails**
  - Run: `npx tsx --test src/domain/vectorMapStyle.test.ts`
  - Expected: FAIL.

- [ ] **Step 4: Implement `src/domain/vectorMapStyle.ts` and `src/components/MapLibreCommuterMap.tsx`**
  - Register `pmtiles` protocol once per module lifetime (`maplibregl.addProtocol('pmtiles', protocol.tile)`).
  - Render route polylines (halo + selected `#007B83` / alternatives `#A8B5C0`), native `fill-extrusion` 3D buildings when zoomed in, infrastructure/place/home/GPS markers using DOM nodes (`textContent`) or `escapeHtml(...)`.
  - Cleanly call `map.remove()` on unmount (React StrictMode safe).
  - Update `src/App.tsx` to render `MapLibreCommuterMap` when `!useGoogleMaps && isWebGLSupported() && preferVectorMap`, falling back to `CommuterMap` (Leaflet) on `webglcontextlost` or style error.
  - Add `{ name: 'maplibre-vendor', test: /node_modules[\\/](maplibre-gl|pmtiles)/ }` to `vite.config.ts`.

- [ ] **Step 5: Run full verification & live browser smoke check**
  - Run: `npm run lint ; npm run lint:rules ; npm test ; npm run build`
  - Start local server and verify in browser at `1440x900` and `390x844`: `data-map-engine="maplibre"` renders, light/dark toggle switches instantly with zero tile-reload flicker, 3D buildings toggle cleanly, Tamil labels render, fallback to Leaflet works if WebGL disabled, and `0` console/page errors.

- [ ] **Step 6: Commit**
  - Commit Phase 1 Task 5 changes.

---

## Follow-On Subsystem Plans (Out of Scope for Phase 1 Plan)

- **Phase 2 (`docs/superpowers/plans/valhalla-dynamic-routing.md`):**
  - Self-hosted Valhalla Docker container on a lightweight Linux VPS loaded with Tamil Nadu / Chennai OSM PBF extract.
  - Express `POST /api/v1/valhalla/route` passing `costing: "pedestrian"`, `costing_options.pedestrian.{ use_lit, type: "wheelchair" | "foot", step_penalty }`, and top-level `exclude_polygons` from Task 3's `buildHazardExclusionPolygons`. (Layer Nightmaps' verified arterial scoring alongside `use_lit` where OSM `lit=*` tags are sparse.)
  - Valhalla `/trace_route` GPS map-matching before triggering off-route rerouting in `LiveWalkHud.tsx`.
  - Scheduled Overpass OSM barrier/lighting refresh (`lit=yes`, `highway=steps`, `footway=crossing`, `wheelchair=yes`, `surface=*`), plus optional OpenTripPlanner multimodal wrapper using Task 4's `chennai-unified-gtfs.zip`.
- **Phase 3 (`docs/superpowers/plans/mappls-india-layer-and-mcp.md`):**
  - Mappls Auth Console keys (`MAPPLS_*`, server-side only where applicable), Pedestrian Routing (`profile: 'walking'`), `POST /search/places/along-route` corridor safe-spot counting, Mappls RealView (`mappls.realView`) turn previews, and Panoramax (`maplibre-gl-panoramax`) / Mapillary open-imagery fallback.
  - Mappls Pin / eLoc storage on `savedPlaces` (optional field, update `firestore.rules` + `firebase-blueprint.json`).
  - Connect `mappls-api/mappls-map-mcp` (v1.3.0) to server-side Gemini orchestrator (`mappls_find_places`, `mappls_plan_route`, `mappls_find_along_route`, `mappls_trip_info`, `mappls_place_lookup`, `mappls_where_am_i`) with **strict zero-persistent-cache compliance** per `LICENSE.md`, plus DuckDB/PostGIS local spatial fallback and Firebase ID token auth on paid server endpoints.
  - Evaluate on-device `openWakeWord` (WASM/ONNX) or `Vosk` offline voice SOS replacement behind a feature flag.
