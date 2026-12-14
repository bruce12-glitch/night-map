# Security & Audit Guide

This document maps authentication boundaries, Firestore rules, backend APIs, external integrations, and audit targets in **Nightmaps (`night-map`)** so security auditors and automated agents can inspect every surface cleanly.

## Architecture & Trust Boundaries

| Surface | Primary Files | Trust Boundary / Behaviour |
| --- | --- | --- |
| **Firestore Security Rules** | `firestore.rules`, `firebase-blueprint.json`, `security_spec.md`, `eslint.config.mjs` | Default-deny catch-all; owner-isolated `/users/{userId}/private/{docId}` PII; verified email checks; terminal locking on completed `/liveJourneys`; append-only `/areaRatings`; moderator-only report approval. |
| **Firebase Client SDK** | `src/lib/firebase.ts`, `src/lib/firestoreService.ts`, `firebase-applet-config.json` | Google Sign-In (`signInWithPopup`) and Firestore CRUD wrapped with structured error reporting (`handleFirestoreError`). |
| **Express HTTP API** | `server.ts` | 64 KB JSON body limit, strict Zod `.strict()` schemas, `X-Trace-Id` propagation, UUID `Idempotency-Key` checks on mutating endpoints. |
| **Prototype Session & Role Auth** | `src/server/auth.ts`, `server.ts` (`/api/v1/session`) | HMAC-SHA256 Bearer tokens (`8h` TTL) for 4 hardcoded `DEMO_PERSONAS` (`student-a`, `student-b`, `moderator-1`, `moderator-2`). |
| **Operational Persistence** | `src/server/store.ts` | Single-process mutex + atomic JSON persistence in `.nightwalk_data/` (`PilotStore`), optimistic concurrency (`expectedVersion`), and audit trail. |
| **Read-Only Transit Directory** | `integration/transit.mjs`, `data/chennai-transit.sqlite` | Read-only SQLite with `PRAGMA query_only=ON`, `PRAGMA trusted_schema=OFF`, startup SHA-256 verification, and parameterized prepared queries (`/api/v1/transit/stops`, `/api/v1/nearby`). |
| **OSM / Weather / Overlays** | `src/server/osmService.ts`, `src/server/mapOverlays.ts`, `src/server/chennaiVerifiedData.ts` | Server-side requests to OpenStreetMap / Overpass / Nominatim / Open-Meteo with timeouts (`fetchJsonWithTimeout`) and in-memory TTL caches. |
| **Routing & Safety Scoring** | `src/domain/commuterRouting.ts`, `src/domain/routing.ts`, `src/domain/safety.ts`, `src/domain/mapLayers.ts` | Pure deterministic route comparison, Decimal.js distance/scoring, and layer helpers. |
| **Ride Handoffs** | `src/domain/providers.ts`, `src/components/RideHandoffView.tsx` | Allowlists `m.uber.com` and `book.olacabs.com` over HTTPS (`validateApprovedHttpsUrl`), gates Ola on `VITE_OLA_UTM_SOURCE`, keeps Rapido manual-copy only. |
| **External News Grounding** | `src/server/geminiNews.ts`, `server.ts` (`/api/v1/news-safety`) | Server-side `@google/genai` call (`GEMINI_API_KEY`) with Google Search grounding; filters returned URLs via `isSafeHttpUrl` (`http:` / `https:`). |

## Hardened Guardrails & Remaining Audit Surfaces

1. **Firestore Rules vs. Client Code (`firestore.rules`, `src/lib/firebase.ts`, `src/lib/firestoreService.ts`)**
   - Validate all 12 adversarial payloads listed in `security_spec.md` against the Firestore Emulator (`@firebase/rules-unit-testing`).
   - Note that `firestore.rules` (`isAdmin()`) and `src/lib/firebase.ts` (`isBootstrappedModerator()`) include a hardcoded bootstrap admin email check alongside `/admins/{uid}` (remove before broad deployment).

2. **Express Rate Limiting, Auth Gates & Privacy (`server.ts`, `src/server/auth.ts`, `src/server/store.ts`)**
   - `server.ts` applies security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`), sliding-window IP rate limits (`createRateLimiter`), requires authenticated principals on `/api/v1/trips/*`, `/api/v1/sos`, and `/api/v1/marketplace/dispatch`, and hides marketplace dispatches from public `GET /api/v1/marketplace`.
   - `PilotStore.reviewReport()` never falls back to `report.note` when `noticeSummary` is omitted, and `ReviewActionSchema` requires `noticeSummary` on `publish_notice`.
   - `PilotStore.dispatchMarketplaceResponder()` keeps `status: 'acknowledged'` without simulating `'en_route'`.
   - **Remaining prototype risk**: `POST /api/v1/session` still issues demo tokens (`DEMO_PERSONAS`) and `auth.ts` falls back to `EPHEMERAL_FALLBACK_KEY` if `NIGHTWALK_SESSION_SECRET` is unset or `< 16` chars; `/api/v1/mishaps`, `/api/v1/ratings`, and `/api/v1/marketplace/responders` accept rate-limited anonymous submissions for guest contributors; `.nightwalk_data/` remains local JSON persistence pending PostgreSQL/PostGIS or Firebase Admin unification.

## Verification Commands for Auditors

```bash
npm run lint           # TypeScript static check
npm run lint:rules     # ESLint security rules check on firestore.rules
npm test               # Domain, commuter routing, map layers, store, and transit tests
npm run transit:build  # Rebuilds and checksum-verifies transit SQLite + GeoJSON
npm run build          # Production Vite + PWA bundle check
```
