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

## Key Surfaces to Audit

1. **Firestore Rules vs. Client Code (`firestore.rules`, `src/lib/firebase.ts`, `src/lib/firestoreService.ts`)**
   - Validate all 12 adversarial payloads listed in `security_spec.md`.
   - Note that `firestore.rules` (`isAdmin()`) and `src/lib/firebase.ts` (`isBootstrappedModerator()`) include a hardcoded bootstrap admin email check alongside `/admins/{uid}`.

2. **Express Demo Auth & Ephemeral Signing Secret (`src/server/auth.ts`, `server.ts`)**
   - `POST /api/v1/session` issues tokens from selectable `DEMO_PERSONAS` without credential verification; if `NIGHTWALK_SESSION_SECRET` is unset or `< 16` chars, `getSigningSecret()` falls back to `EPHEMERAL_FALLBACK_KEY`.

3. **Express Guest Fallbacks & Unauthenticated Endpoints (`server.ts`, `src/server/store.ts`)**
   - Unauthenticated calls to `/api/v1/trips/*`, `/api/v1/sos`, `/api/v1/ratings`, and `/api/v1/mishaps` fall back to `actorId = 'guest-traveler'`.
   - `GET /api/v1/trips/mine` returns `store.getRecentSosEvents()` without filtering by authenticated `memberId`.
   - `POST /api/v1/marketplace/dispatch` and `POST /api/v1/marketplace/responders` operate without authentication or responder confirmation.
   - `POST /api/v1/news-safety` and `POST /api/v1/osm/route` / `GET /api/v1/nearby` are unauthenticated and unthrottled externally facing endpoints.

4. **Public Notice Fallback (`src/server/store.ts`)**
   - `PilotStore.reviewReport()` falls back to `report.note` when `input.noticeSummary` is omitted during `publish_notice`.

## Verification Commands for Auditors

```bash
npm run lint           # TypeScript static check
npm run lint:rules     # ESLint security rules check on firestore.rules
npm test               # Domain, commuter routing, map layers, store, and transit tests
npm run transit:build  # Rebuilds and checksum-verifies transit SQLite + GeoJSON
npm run build          # Production Vite + PWA bundle check
```
