# Chennai NightWalk (`night-map`)

After-dark pedestrian route comparison, transit location search, verified ride handoff, help directory, SafeWalk monitoring, and community condition reporting prototype for Chennai and the SRM KTR (Potheri) pilot corridor.

## Prerequisites

- **Node.js 24+** (required for built-in `node:sqlite` in `integration/transit.mjs` and `integration/build-transit.mjs`)
- **npm** (or compatible Node package manager)

## Quick Start

```bash
npm install
cp .env.example .env   # optional: add GEMINI_API_KEY / VITE_GOOGLE_MAPS_API_KEY
npm run dev            # starts Express API + Vite dev server on http://localhost:3000
```

## Available Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Express API + Vite middleware on `PORT` (default `3000`) |
| `npm run start` | Start server via `tsx server.ts` |
| `npm run build` | Build production frontend into `dist/` |
| `npm run lint` | Run TypeScript type-checking (`tsc --noEmit`) |
| `npm test` | Run domain, store, and SQLite transit integration tests (`tsx --test`) |
| `npm run transit:build` | Deterministically rebuild `data/chennai-transit.sqlite` and `data/places.geojson` from `data/*.csv` and `data/provenance.json` |

## Repository Layout

```text
.
├── server.ts                  # Express API server + Vite/static entry point
├── index.html                 # Web app shell
├── vite.config.ts             # Vite + Tailwind CSS configuration
├── tsconfig.json              # TypeScript configuration
├── package.json               # Dependencies and scripts
├── .env.example               # Documented environment variables
├── .gitattributes             # Enforces binary handling for *.sqlite / *.db
├── .gitignore                 # Excludes node_modules, dist, .env, .nightwalk_data
├── SECURITY.md                # Threat model, trust boundaries, and audit guide
├── data/
│   ├── chennai-transit.sqlite # Read-only Chennai transit directory (4,376 places, 54 pilot rows)
│   ├── places.csv             # Cleaned station, entrance, and bus stop records
│   ├── pilot.csv              # 1 km straight-line shortlist for Guindy, Tambaram, Velachery
│   ├── excluded-ids.csv       # Excluded platform / ambiguous stop IDs (160 rows)
│   ├── places.geojson         # GeoJSON FeatureCollection derived from places.csv
│   └── provenance.json        # Source commits, SHA-256 hashes, and ODbL 1.0 metadata
├── integration/
│   ├── ATTRIBUTION.md         # Reclaim Chennai / ChennaiGTFS & CUMTA attribution + licence notes
│   ├── build-transit.mjs      # Reproducible SQLite + GeoJSON builder and integrity verifier
│   ├── transit.mjs            # Checksum-verified read-only SQLite handler (/api/v1/transit/stops)
│   └── transit.test.ts        # Database integrity, GeoJSON, and search API tests
└── src/
    ├── App.tsx                # Root React app with 7 views + accessibility toggles
    ├── components/            # UI views (Planner, SafeWalk, Marketplace, Ride, Report, Moderate, Help)
    ├── domain/                # Pure routing, safety scoring, provider handoff, fixtures, and unit tests
    ├── hooks/                 # Google Places (New) Chennai autocomplete hook
    ├── lib/                   # Typed frontend API client (src/lib/api.ts)
    └── server/                # Demo auth (auth.ts), file store (store.ts), Gemini news brief (geminiNews.ts)
```

## Transit Data & Attribution

The static transit directory in `data/` is derived from **Reclaim Chennai / ChennaiGTFS (Chennai One collection)** and **CUMTA** station/entrance records under **ODbL 1.0** and **GODL-India**. See [integration/ATTRIBUTION.md](integration/ATTRIBUTION.md) and [data/provenance.json](data/provenance.json) for full source hashes and release checks.

> **Note:** Independently sourced transit records in `data/chennai-transit.sqlite` are exposed read-only via `GET /api/v1/transit/stops` and are intentionally kept separate from the surveyed walking graph in `src/domain/fixtures.ts`.
