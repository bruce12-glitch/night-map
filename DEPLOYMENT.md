# Deployment & Production Readiness Notes

Checklist for deploying **Chennai NightWalk** outside AI Studio onto a production server.

## 1. Your Own Accounts, Keys & Deployment Setup (Required Outside AI Studio)

- **Maps & Street View keys:** Plug in your own billing-enabled `VITE_GOOGLE_MAPS_API_KEY` and `VITE_GOOGLE_MAPS_MAP_ID` at **build time** (before `npm run build`) for watermark-free Live Map rendering, Places Autocomplete, Routes API walking directions, and 360° Street View. Without billing-enabled Maps keys, the app falls back to Leaflet + OpenStreetMap mode and Street View displays watermarked or fails.
- **AI key with billing/quota:** Set your own billing-enabled `GEMINI_API_KEY` on the server so **Ask Maps Q&A**, **Live Open-Now checks**, **Corridor Context**, and **Safety News** do not hit free-tier `429` quota limits (if omitted or exhausted, grounding falls back to the verified local Chennai directory where supported).

## 2. What Stays the Same Automatically

- **Full UI, PWA, Bilingual EN/TA & Live Walk HUD:** All frontend screens (`Explore`, `Contribute`, `Journeys`, `Safety`, `Profile`), accessibility toggles (`Step-free route`), share links, and offline Service Worker caching work identically.
- **OSM Offline Map & Chennai Transit Directory:** The Leaflet + OpenStreetMap fallback map (`src/components/CommuterMap.tsx`), MapLibre GL JS + Protomaps `.pmtiles` vector map (`src/components/MapLibreCommuterMap.tsx`, configured via optional `VITE_PMTILES_URL` and `VITE_MAP_ENGINE`), server-side OSRM walking directions (`src/server/osmService.ts`), Chennai verified hospitals/police infrastructure (`src/server/chennaiVerifiedData.ts`), weather/Overpass overlays (`src/server/mapOverlays.ts`), bundled read-only SQLite transit directory (`data/chennai-transit.sqlite`, 4,376 pilot-indexed places), and companion GTFS v0.2.0 directory (`data/chennai-gtfs-v2.sqlite` from `ungalsoththu/ChennaiGTFS`: 6,542 stops, 5,402 routes, 2,076 Suburban Rail `pathways.txt` rows; **CMRL calendar ended `2021-12-31` so structural-only, and zero live GTFS-RT**) work anywhere with no paid API keys.
- **Firebase Auth & Firestore Sync:** Saved places, emergency contacts, and user-scoped data keep working while your Firebase project remains active (with your production domain added to Firebase Auth Authorized Domains below).

## 3. What Stops Working or Changes Without Reconfiguration

- **Google Maps Canvas, Places Autocomplete, Routes API & 360° Street View:**
  - When configured (`VITE_GOOGLE_MAPS_API_KEY`), `GoogleCommuterMap.tsx`, `useGooglePlaceAutocomplete.ts`, `useGoogleWalkingRoutes.ts`, and `StreetViewModal.tsx` use the Maps JS API, Places API (New), Routes API, and Street View API (with `DEMO_MAP_ID` fallback unless `VITE_GOOGLE_MAPS_MAP_ID` is set).
  - Without your own billing-enabled Google Cloud API key (or if omitted/quota-exhausted), the app automatically falls back to Leaflet + OpenStreetMap mode (`useGoogleMaps = false`), and Street View requires a billing-enabled Maps JS key without watermark.
- **Ask Maps Q&A, Live Open-Now Checks, Corridor Safety Context & News Briefs:**
  - Powered server-side (`src/server/geminiMaps.ts` and `src/server/geminiNews.ts`) via `GEMINI_API_KEY` (`gemini-4-hydrogen`).
  - Without a billing-enabled `GEMINI_API_KEY` configured on the server, `/api/v1/ask-maps`, `/api/v1/maps-grounding/open-status`, `/api/v1/maps-grounding/corridor-context`, and `/api/v1/news-safety` return API key/quota/grounding errors (`403` / `429` / `502`).
- **Demo Persona Quick-Login (`GET /api/v1/personas`, `POST /api/v1/session`):**
  - When `NODE_ENV=production`, `server.ts` intentionally blocks demo persona endpoints (`403 DEMO_AUTH_DISABLED`) so only real authentication is permitted.
- **Stateless Production Server Mode (Zero Local Disk Dependency):**
  - Community hazard reports, saved places, user profiles, and Real-Time Guardian Tracking Links (`/?track=<token>`) are persisted directly in **Firebase Firestore**.
  - When `NODE_ENV=production` or `NIGHTWALK_STATELESS=true`, `server.ts` runs `PilotStore` purely in memory (`storageMode: "stateless_memory"`) without writing `.nightwalk_data/state.json` to ephemeral disk — ready out of the box for Cloud Run, Render, Railway, or Fly.io.
- **Automated Server-Sent SOS SMS Alerts (`POST /api/v1/sos/notify`):**
  - If an unanswered 60-second check-in countdown reaches `0s`, the server can automatically dispatch a real SMS via **Twilio** (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`) or **MSG91** (`MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`).
  - When those keys are omitted, the endpoint honestly returns `{ configured: false }` and the Live Walk HUD prompts one-tap prefilled **WhatsApp** (`wa.me`) and **SMS** (`sms:`) alerts instead.

## 4. Production Server Checklist

1. **Set server environment variables:**
   - `NODE_ENV=production`
   - `PORT=3000` (or the port assigned by your host)
   - `TRUST_PROXY=true` (required behind Nginx, Cloudflare, Cloud Run, Render, etc. so rate-limiting and client IP logging work accurately)
   - `NIGHTWALK_STATELESS=true` (enabled by default in production so no local disk volume is needed)
   - `REQUIRE_AUTH_FOR_PAID_APIS=true` (enabled by default in production; verifies Firebase ID tokens via RS256 on `/api/v1/sos/notify`, `/api/v1/ask-maps`, `/api/v1/maps-grounding/*`, and `/api/v1/news-safety`)
   - *(Optional)* `VALHALLA_URL=http://127.0.0.1:8002` — self-hosted Valhalla pedestrian engine (`deploy/valhalla/docker-compose.yml`); falls back cleanly to OSRM and raw GPS when unset
   - `NIGHTWALK_SESSION_SECRET` — strong random secret (enforced **minimum 16 characters** by `src/server/auth.ts`; **32+ random chars** recommended)
   - `GEMINI_API_KEY` — billing-enabled Gemini API key (server-side only; falls back cleanly to Chennai verified directory if omitted)
   - *(Optional)* `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN` + `TWILIO_FROM_NUMBER` **or** `MSG91_AUTH_KEY` + `MSG91_TEMPLATE_ID` for automated background SMS on unanswered check-in countdowns
2. **Set Vite build-time environment variables (export before `npm run build`):**
   - `VITE_GOOGLE_MAPS_API_KEY` — billing-enabled Maps JS + Places (New) + Routes API key restricted by HTTP referrer to your domain
   - `VITE_GOOGLE_MAPS_MAP_ID` — real Map ID for vector map & Advanced Markers
   - *(Optional)* `VITE_UBER_CLIENT_ID` and `VITE_OLA_UTM_SOURCE` to enable partner ride-booking deep links (`JourneysView.tsx`, `src/domain/providers.ts`)
3. **Build and serve cleanly:**
   - Require **Node.js 24+** (`node:sqlite`).
   - Run `npm run build` (with `VITE_*` variables present), then start the server with `npm start`.
4. **Update Firebase Authorized Domains & Rules:**
   - In **Firebase Console → Authentication → Settings → Authorized domains**, add your production domain so Sign-In works.
   - To move to your own Firebase project, update `firebase-applet-config.json` and deploy `firestore.rules` (including `/guardianSessions/{token}`).
5. **Serve over HTTPS:**
   - Real browser GPS tracking (`My Location` / `Live Walk HUD`), Eyes-Free Voice SOS microphone detection (`SpeechRecognition`), Screen Wake Lock, and PWA installation require HTTPS on non-`localhost` origins.
