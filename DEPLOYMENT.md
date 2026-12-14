# Deployment & Production Readiness Notes

Checklist for deploying **Chennai NightWalk** outside AI Studio onto a production server.

## 1. What Stays the Same Automatically

- **Full UI, PWA, Bilingual EN/TA & Live Walk HUD:** All frontend screens (`Explore`, `Contribute`, `Journeys`, `Safety`, `Profile`), accessibility toggles (`Step-free route`), share links, and offline Service Worker caching work identically.
- **OSM Offline Map & Chennai Transit Directory:** The Leaflet + OpenStreetMap fallback map (`src/components/CommuterMap.tsx`), server-side OSRM walking directions (`src/server/osmService.ts`), Chennai verified hospitals/police infrastructure (`src/server/chennaiVerifiedData.ts`), weather/Overpass overlays (`src/server/mapOverlays.ts`), and bundled read-only SQLite transit directory (`data/chennai-transit.sqlite` via `integration/transit.mjs`) work anywhere with no paid API keys.
- **Firebase Auth & Firestore Sync:** Saved places, emergency contacts, and user-scoped data keep working while your Firebase project remains active (with your production domain added to Firebase Auth Authorized Domains below).

## 2. What Stops Working or Changes Without Reconfiguration

- **Google Maps Canvas, Places Autocomplete, Routes API & 360° Street View:**
  - When configured (`VITE_GOOGLE_MAPS_API_KEY`), `GoogleCommuterMap.tsx`, `useGooglePlaceAutocomplete.ts`, `useGoogleWalkingRoutes.ts`, and `StreetViewModal.tsx` use the Maps JS API, Places API (New), Routes API, and Street View API (with `DEMO_MAP_ID` fallback unless `VITE_GOOGLE_MAPS_MAP_ID` is set).
  - Without your own billing-enabled Google Cloud API key (or if omitted/quota-exhausted), the app automatically falls back to Leaflet + OpenStreetMap mode (`useGoogleMaps = false`), and Street View requires a billing-enabled Maps JS key without watermark.
- **Ask Maps Q&A, Live Open-Now Checks, Corridor Safety Context & News Briefs:**
  - Powered server-side (`src/server/geminiMaps.ts` and `src/server/geminiNews.ts`) via `GEMINI_API_KEY` (`gemini-4-hydrogen`).
  - Without a billing-enabled `GEMINI_API_KEY` configured on the server, `/api/v1/ask-maps`, `/api/v1/maps-grounding/open-status`, `/api/v1/maps-grounding/corridor-context`, and `/api/v1/news-safety` return API key/quota/grounding errors (`403` / `429` / `502`).
- **Demo Persona Quick-Login (`GET /api/v1/personas`, `POST /api/v1/session`):**
  - When `NODE_ENV=production`, `server.ts` intentionally blocks demo persona endpoints (`403 DEMO_AUTH_DISABLED`) so only real authentication is permitted.
- **Server-Side Hazard Reports, Notices & Journey Logs (`.nightwalk_data/state.json`):**
  - `PilotStore` (`server.ts` -> `src/server/store.ts`) persists reports, corridor notices, live trips, SOS dispatches, and audit logs to **`.nightwalk_data/state.json`** (note: `data/` only holds the read-only transit SQLite database and CSVs).
  - On stateless hosts (Cloud Run, Render, Railway, etc.), local disk resets on restart/redeploy unless you attach a persistent volume at `.nightwalk_data/` or migrate `PilotStore` to Firestore/PostgreSQL.

## 3. Production Server Checklist

1. **Set server environment variables:**
   - `NODE_ENV=production`
   - `PORT=3000` (or the port assigned by your host)
   - `TRUST_PROXY=true` (required behind Nginx, Cloudflare, Cloud Run, Render, etc. so rate-limiting and client IP logging work accurately)
   - `NIGHTWALK_SESSION_SECRET` — strong random secret (enforced **minimum 16 characters** by `src/server/auth.ts`; **32+ random chars** recommended)
   - `GEMINI_API_KEY` — billing-enabled Gemini API key (server-side only)
2. **Set Vite build-time environment variables (export before `npm run build`):**
   - `VITE_GOOGLE_MAPS_API_KEY` — Google Cloud key with **Maps JavaScript API**, **Places API (New)**, and **Routes API** enabled, restricted by HTTP referrer to your domain
   - `VITE_GOOGLE_MAPS_MAP_ID` — real Map ID created in Google Cloud Console → Maps Management (overrides `DEMO_MAP_ID` in `src/components/GoogleCommuterMap.tsx`)
   - *(Optional)* `VITE_UBER_CLIENT_ID` and `VITE_OLA_UTM_SOURCE` to enable partner ride-booking deep links (`JourneysView.tsx`, `src/domain/providers.ts`)
3. **Build and serve cleanly:**
   - Require **Node.js 24+** (`node:sqlite`).
   - Run `npm run build` (with `VITE_*` variables present), then start the server with `npm start`.
4. **Update Firebase Authorized Domains & Rules:**
   - In **Firebase Console → Authentication → Settings → Authorized domains**, add your production domain so Google Sign-In works.
   - To move to your own Firebase project, update `firebase-applet-config.json` and deploy `firestore.rules`.
5. **Serve over HTTPS:**
   - Real browser GPS tracking (`My Location` / `Live Walk HUD`) and PWA installation require HTTPS on non-`localhost` origins.
6. **Attach persistent storage (or migrate `PilotStore`):**
   - Mount a persistent disk for the server's `.nightwalk_data/` directory—or migrate `PilotStore` to Firestore/SQL—before deploying to ephemeral containers.
