# Security & Audit Guide

This document maps authentication boundaries, data stores, external integrations, and known pre-pilot prototype risks in **Chennai NightWalk** so security auditors and automated agents can locate and inspect every surface cleanly.

## Architecture & Trust Boundaries

| Surface | Primary Files | Trust Boundary / Behaviour |
| --- | --- | --- |
| **HTTP API & Schema Validation** | `server.ts` | Express server with 64 KB JSON limit, strict Zod schemas, `X-Trace-Id` propagation, and UUID `Idempotency-Key` enforcement on mutating endpoints. |
| **Session & Role Auth** | `src/server/auth.ts`, `server.ts` (`/api/v1/session`) | Issues HMAC-SHA256 Bearer tokens (`8h` TTL) for 4 hardcoded `DEMO_PERSONAS` (`student-a`, `student-b`, `moderator-1`, `moderator-2`). |
| **Operational Persistence** | `src/server/store.ts` | Single-process mutex + atomic JSON persistence in `.nightwalk_data/` (`PilotStore`), optimistic concurrency (`expectedVersion`), and audit log generation. |
| **Read-Only Transit Directory** | `integration/transit.mjs`, `data/chennai-transit.sqlite` | Opens SQLite with `{ readOnly: true }`, `PRAGMA query_only=ON`, `PRAGMA trusted_schema=OFF`, strict SHA-256 verification on startup, and parameterized prepared statements for `GET /api/v1/transit/stops`. |
| **Routing & Safety Scoring** | `src/domain/routing.ts`, `src/domain/safety.ts`, `src/domain/fixtures.ts` | Pure deterministic route comparison and `Decimal.js` safety scoring over synthetic/fixture graph segments. |
| **Ride Handoffs** | `src/domain/providers.ts`, `src/components/RideHandoffView.tsx` | Allowlists `m.uber.com` and `book.olacabs.com` over HTTPS (`validateApprovedHttpsUrl`), gates Ola on `VITE_OLA_UTM_SOURCE`, and keeps Rapido manual-copy only. |
| **External News Grounding** | `src/server/geminiNews.ts`, `server.ts` (`/api/v1/news-safety`) | Server-side `@google/genai` call (`GEMINI_API_KEY`) with Google Search grounding; filters returned URLs with `isSafeHttpUrl` (`http:` / `https:`). |
| **Client Map & Places** | `src/App.tsx`, `src/hooks/useChennaiAutocomplete.ts`, `src/components/CampusMap.tsx` | Uses `VITE_GOOGLE_MAPS_API_KEY` in the browser; `index.html` includes defensive error/fetch wrappers for browser extensions. |

## Known Prototype / Pre-Pilot Findings to Audit

These items reflect the current prototype implementation and should be evaluated before any public pilot deployment:

1. **Demo Persona Login & Ephemeral Fallback Secret (`src/server/auth.ts`, `server.ts`)**
   - `POST /api/v1/session` issues valid signed tokens solely from a selectable `personaId` (`DEMO_PERSONAS`) with no password, OAuth/OIDC verification, or MFA.
   - If `NIGHTWALK_SESSION_SECRET` is unset or shorter than 16 characters, `getSigningSecret()` falls back to an in-memory `EPHEMERAL_FALLBACK_KEY`.
   - Moderator permissions (`req.principal.role === 'moderator'`) are global rather than scoped by assigned pilot area (`Guindy`, `Tambaram`, `Velachery`).

2. **Anonymous Guest Identity Sharing & Cross-User SOS Visibility (`server.ts`, `src/server/store.ts`)**
   - Unauthenticated calls to `POST /api/v1/trips/start`, `POST /api/v1/trips/:tripId/telemetry`, `POST /api/v1/trips/:tripId/complete`, `POST /api/v1/sos`, `POST /api/v1/ratings`, and `POST /api/v1/mishaps` default `actorId` to `'guest-traveler'`.
   - `GET /api/v1/trips/mine` returns `store.getTripsForMember('guest-traveler')` and calls `store.getRecentSosEvents()` without filtering by authenticated `memberId`, exposing recent SOS events across callers.

3. **Simulated Emergency Responder Dispatch & Unauthenticated Enrollment (`server.ts`, `src/server/store.ts`)**
   - `POST /api/v1/marketplace/dispatch` records a `MarketplaceDispatch` and sets `status: 'en_route'` for `urgent_sos` without responder confirmation or caller authentication.
   - `POST /api/v1/marketplace/responders` permits unauthenticated callers to enroll new marketplace responders.

4. **Public Notice Fallback to Private Report Text (`src/server/store.ts`)**
   - In `PilotStore.reviewReport()`, if `input.noticeSummary` is omitted when publishing a notice, `summary` falls back to `report.note`, which can expose private user-submitted report wording publicly.

5. **Unauthenticated Cost / Quota Triggers (`server.ts`)**
   - `POST /api/v1/news-safety` triggers server-side Gemini API calls (`fetchGroundedNewsSafetyBrief`) without authentication or rate limiting.

6. **Local File Store & No Database Row-Level Security (`src/server/store.ts`)**
   - State is persisted in a local JSON store (`.nightwalk_data/`) rather than PostgreSQL/PostGIS with SQL migrations and row-level access controls.
   - `POST /api/v1/mishaps` accepts attachment metadata (`attachmentName`, `attachmentMime`, `attachmentSizeBytes`) without binary upload scanning or signed object storage.

7. **Synthetic Coverage & Pickup Assumptions (`src/domain/fixtures.ts`, `src/domain/routing.ts`, `src/domain/safety.ts`)**
   - `src/domain/fixtures.ts` holds synthetic pilot corridor nodes/edges and coverage thresholds rather than field-verified Guindy, Tambaram, and Velachery walking networks.
   - Route responses include numerical safety scores and news-based risk penalties (`evaluateRouteSafetyBreakdown`) alongside plain-language metrics.

## Verification Commands for Auditors

```bash
npm run lint           # TypeScript static check
npm test               # Domain, store, and SQLite/GeoJSON transit tests
npm run transit:build  # Rebuilds and checksum-verifies transit SQLite + GeoJSON
npm run build          # Production Vite bundle check
```
