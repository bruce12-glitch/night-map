# Nightmaps — Chennai After-Dark Navigation (`night-map`)

Location-aware after-dark pedestrian routing, transit directory lookup, verified ride pickup handoff, live GPS journey sharing, Tamil/English localization, and emergency assistance across Chennai.

## Prerequisites

- **Node.js 24+** (required for built-in `node:sqlite` in `integration/transit.mjs` and `integration/build-transit.mjs`)
- **npm**

## Quick Start

```bash
npm install
cp .env.example .env   # optional: add GEMINI_API_KEY, VITE_GOOGLE_MAPS_API_KEY, VITE_GOOGLE_MAPS_MAP_ID
npm run dev            # starts Express API + Vite dev server on http://localhost:3000
```

See [DEPLOYMENT.md](DEPLOYMENT.md) for production environment variables, billing-enabled Google Maps/Gemini setup, Firebase Authorized Domains, and stateless hosting notes.

## Available Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Express API + Vite middleware on `PORT` (default `3000`) |
| `npm run start` | Start server via `tsx server.ts` |
| `npm run build` | Build production PWA frontend into `dist/` |
| `npm run lint` | Run TypeScript type-checking (`tsc --noEmit`) |
| `npm run lint:rules` | Run ESLint Firebase security-rules checks on `firestore.rules` |
| `npm test` | Run domain, commuter routing, map layers, store, and transit integration tests (`tsx --test`) |
| `npm run transit:build` | Deterministically rebuild `data/chennai-transit.sqlite` and `data/places.geojson` from `data/*.csv` and `data/provenance.json` |

## Repository Layout

```text
.
├── server.ts                  # Express API (transit, OSM routing, weather, overlays, reports, journeys)
├── index.html                 # PWA shell (EN/TA typography, viewport & mobile web app metadata)
├── vite.config.ts             # Vite + Tailwind CSS + VitePWA service-worker configuration
├── tsconfig.json              # TypeScript configuration
├── package.json               # Dependencies and scripts
├── eslint.config.mjs          # ESLint config for @firebase/eslint-plugin-security-rules
├── firestore.rules            # Hardened Firestore security rules (PII isolation, schema & role checks)
├── firebase-blueprint.json    # Firestore entity schema blueprint
├── firebase-applet-config.json# Client Firebase Web SDK configuration
├── security_spec.md           # Phase 0 Firestore security invariants & adversarial payload specification
├── SECURITY.md                # Full-stack threat model, trust boundaries, and audit guide
├── .env.example               # Documented environment variables
├── .gitattributes             # Enforces binary handling for *.sqlite / *.db and image assets
├── .gitignore                 # Excludes node_modules, dist, dev-dist, .aistudio, .env, .nightwalk_data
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
    ├── App.tsx                # Root commuter navigation shell (Explore, Contribute, Journeys, Safety, Profile)
    ├── components/            # Map (Leaflet/3D buildings/layers), Explorer, Safety, Journeys, Ride, Moderation UI
    ├── domain/                # Routing, commuterRouting, mapLayers, safety scoring, provider handoffs, unit tests
    ├── hooks/                 # Places autocomplete & PWA install hooks
    ├── i18n/                  # English & Tamil translations (translations.ts)
    ├── lib/                   # API clients (api.ts, commuterApi.ts), Firebase/Firestore, clipboard helpers
    └── server/                # Auth, PilotStore, Gemini news grounding, OSM/weather/verified Chennai services
```

## Transit Data & Attribution

The static transit directory in `data/` is derived from **Reclaim Chennai / ChennaiGTFS (Chennai One collection)** and **CUMTA** station/entrance records under **ODbL 1.0** and **GODL-India**. See [integration/ATTRIBUTION.md](integration/ATTRIBUTION.md) and [data/provenance.json](data/provenance.json) for source hashes and release checks.
