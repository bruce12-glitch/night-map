# SRM KTR Campus Walk
## Development guide • Pilot release • 8 March 2027
A student leaving campus after dark should be able to compare two walks, see what is known about each path, find a pickup point and continue to a ride provider. The app should remain useful if the map, location permission or ride link fails.

**Recommended architecture** • Installable React web app, one FastAPI service and PostgreSQL with PostGIS. Keep the campus network small enough to inspect every path. Give the same segment ID to the map, planner and moderation screens.

**First delivery** • Demonstrate one complete journey using synthetic locations. A moderator publishes a lighting notice, the route comparison changes, and the student opens a ride preview with the correct pickup. Resolve the notice and confirm the route explanation changes back.

## How to use this guide
- Product and campus leads — sections 1–2 define the launch experience and the information to collect.
- Engineering leads — sections 3–7 cover technology choices, routing, data and interfaces.
- Release leads — sections 8–10 cover cost, privacy, reliability and launch decisions.
- Coding agents — use the common brief in section 11 with one assignment from sections 12–14. Section 15 lists official references.

**Planning basis** • Prepared 13 December 2026 for a student-led pilot. Dates, budgets, thresholds and staffing are proposals. No campus endorsement, verified gate schedule, transport partnership or production credentials are assumed. All examples are fictional.

# 1. What students can do
## Launch scope
**Find a destination.** Search familiar campus names and aliases. Support manual selection before requesting GPS. Show the boundary of mapped coverage. If a pin is outside it, offer nearby known landmarks for explicit selection.

**Compare walks.** Show time, distance, relevant notices, stretches with limited information and the last check date. Offer a text itinerary alongside the map. Give students control over the extra time they will accept.

**Plan a ride.** Show the walk to a pickup point, both vehicle endpoints and the final walk. Let students change the pickup and copy either address. The provider confirms vehicle availability, price and booking.

**Find help.** Put a Help action on every trip screen. Show verified contacts, staffed hours, directions and verification date. Open the phone dialler on an explicit tap. Explain that reports enter a review queue and do not dispatch assistance.

**Report a condition.** A verified student selects a segment, category and observation time. Show a private receipt and status. Start with lighting faults, obstructions, damaged paths and perceived isolation. Provide a separate verified support channel for sensitive incidents.

## Example decision at 8 pm
A 9-minute walk passes a lighting fault. A 12-minute walk avoids it but includes 120 metres with limited recent information. A third option requires a 4-minute walk to a pickup bay. Show these differences together. Students decide which trade-off suits them.

# 2. Campus data and future features
## Build a useful map before inviting reports
Choose three journeys with women students who travel after dark, including hostel residents and commuters. Suggested corridors include an academic building to a hostel, a gate to a transport stop and a station approach to a pickup point. These are survey candidates.

For each walk, record entrances, connected paths, legal crossings, stairs, lighting observations, access restrictions and vehicle stopping points. Verify gate schedules with the responsible campus contact. Record the date, source and next check. Use pairs for field visits and collect no personal journeys.

A second reviewer should walk the route in reverse. Check that the pickup pin is on the correct side of the road. Photograph landmarks without identifiable people or vehicle plates. Publish only reviewed segments. Recheck after construction, access changes or contradictory reports.

## Updates after the pilot
- **First update** • Add Tamil labels, landmark photos, pinned destinations stored locally and step-free routes where every relevant segment has been surveyed. Keep unknown accessibility visible.
- **Next update** • Add a user-initiated message with destination and expected arrival, followed by a manual arrival check-in. Automatic missed-arrival alerts need a reliable scheduler, consent, cancellation and delivery monitoring.
- **With campus partners** • Add shuttle stops and timetable comparisons once an owner can update them. Give facilities staff a queue for recurring lighting faults and a way to record repairs.
- **After evidence of demand** • Consider native Expo apps for dependable device-specific features. Evaluate direct booking after partner approval. Keep student identities and live journeys private.

Measure which journeys fail, which pickup pins need correction and how long reports wait. Use these findings to choose the next release.

# 3. Framework decisions
## Recommended stack for a small team
**Web • React + TypeScript + Vite.** Use one responsive progressive web app for students and reviewers. Split moderator and map code into separate downloads. A shared web release lets students open a QR link immediately. Adopt Next.js if server-rendered public content becomes a major requirement.

**Interface • Astryx + MapLibre GL JS.** Use Astryx for layout, forms, dialogs and status. Isolate the map in a component with a text alternative. Render path geometry as GeoJSON. Keep map styles and tile sources configurable. MapLibre draws the map and overlays. The team supplies map data and hosting. [1]

**Server • FastAPI + Pydantic + SQLAlchemy + Alembic.** Reuse Python skills for graph algorithms and data imports. Generate TypeScript types from OpenAPI so both sides agree on fields. Put transactions in service methods and schema changes in reviewed migrations. [2]

**Data • PostgreSQL + PostGIS.** Store connected paths, access rules and reports together. Use spatial indexes for nearby segments and ordinary indexes for status and expiry. Supabase is a practical managed starting point. Keep SQL migrations portable and isolate authentication behind a small interface.

**Routing • Python adjacency lists and a priority queue.** A small campus graph makes time restrictions and route explanations easy to inspect. Benchmark before moving to a dedicated routing engine. For expansion beyond surveyed paths, evaluate Valhalla for pedestrian candidates and validate local restrictions separately. [3]

## Maintenance rules
Use one repository with web, API, data imports and generated contracts. Pin dependencies, commit lockfiles, document upgrades and assign ownership by module. Add a second deployed service only when measurements show a specific bottleneck.

# 4. System boundaries and data flow
## Deployment map
1. Student and moderator browsers load the web app from a static host. The browser requests map tiles separately and talks to the API over HTTPS.
2. The identity provider issues a signed token for reporting or moderation. FastAPI checks the signature, issuer, audience and expiry, then reads current permissions.
3. FastAPI runs separate modules for the campus directory, route search, reports, moderation and provider configuration. Only the API accesses private database tables.
4. PostgreSQL stores the published network and current conditions. Each API process holds a read-only copy of the graph keyed by its published revision.
5. The student taps a provider button. The browser constructs an approved provider URL with the selected endpoints. No reporting data travels with the ride request.

## One report changes a route
A student selects path P7. Submission creates a private pending report. A reviewer links it to a lighting notice and sets its validity. One database transaction writes the decision, audit event and new condition revision. The next route request reads the updated conditions.

On any open trip, refresh when the app returns to the foreground and before starting directions. If a closure affects the chosen route, explain the change and offer a new route. Preserve the old selection until the student sees why it changed.

## Suggested repository
- `apps/web` — trip planner, accessible list, help, reporting, moderation and ride links.
- `apps/api` — entry point, identity, directory, routing, reports, moderation and configuration.
- `db/migrations` and `data/pilot` — versioned schema, survey templates and reviewed imports.
- `packages/contracts` — generated API types, examples and error codes.
- `ops` — release checklist, backup procedures, alerts and incident contacts.

# 5. Route selection algorithm
## Represent paths as a graph
A node is a point where a student can change direction. A directed edge is one walkable stretch. Store distance, travel seconds and access restrictions for each direction. Connect paths only at real junctions. Lines crossing on a map may be at different levels.

**Find the fastest walk.** Start with the departure time. Expand the earliest arrival first. Check the schedule for the entire traversal of each edge, including overnight hours and temporary closures. Keep time in UTC and evaluate local schedules in Asia/Kolkata. Exclude restricted edges with unknown access. For the pilot, use a time-expanded graph with one-minute steps, rounded up, and no waiting at closed gates. Bound searches to the pilot journey horizon.

**Find an alternative.** Let T be the fastest available time. Search paths within T plus the student’s chosen detour. Keep states by node and elapsed minute. At equal time and node, prefer less distance affected by active advisories, then less unchecked distance. Prevent loops used to wait for gates. If using simple-path search, include visited nodes in dominance checks. Cap exploration and label incomplete searches.

**Explain the comparison.** Count each affected metre once even when reports overlap. Show lighting concerns after dark using configured local time windows. Keep the length with unknown conditions separate. Suppress duplicate paths. If the only improvement uses substantially more unchecked path, show that trade-off explicitly.

## Worked example
Walk A takes 9 minutes with 180 m under a lighting notice. Walk B takes 12 minutes with 0 m affected and 120 m unchecked. A 2-minute allowance excludes B. A 3-minute allowance includes it. If B reaches a gate after closing, exclude B in both cases.

When no route exists, show the reason and accessible choices such as another landmark or help. When the search limit is reached, return a partial-result status. Never infer a direct walking line across unmapped land.

# 6. Database and API contracts
## Minimum schema
- **nodes, landmarks** — UUID, campus ID, point, label, aliases and publication revision. Link each landmark to an entrance node.
- **edges** — UUID, from and to node IDs, LineString, metres, travel seconds, accessibility, checked time and graph revision. Validate positive costs and connected endpoints.
- **access_windows, closures** — edge ID, local days and hours or UTC interval, source, reviewer and verification time. Confirmed closures override opening hours.
- **pickup_points, help_points** — entrance node, coordinates, label, vehicle rules or contact, hours, instructions, verified date and review due date.
- **members, reports** — identity subject, role and campus membership in members. Store report ID, member ID, edge ID, category, observed time, state and version privately.
- **notices, report_links, decisions** — public condition and active interval, private evidence links and append-only reviewer actions. Never return evidence joins in public responses.

Create spatial GiST indexes on path and point geometry. Use geography or a local metric projection for metres. Index reports by state and submission time. Enforce unique submission keys per member and valid time intervals.

## API version 1
- `GET /v1/places?q=` — public landmark matches and aliases. Limit result size.
- `POST /v1/routes` — originId, destinationId, departAt, maxExtraMinutes and optional accessibility preference. Return options, edgeIds, geometry, duration, affectedMetres, unknownMetres, notices, graphRevision and validUntil.
- `GET /v1/help` — verified directory, hours and lastCheckedAt.
- `POST /v1/reports` — member token and Idempotency-Key. Return receipt and pending status. `GET /v1/reports/mine` returns only the caller’s records.
- `POST /v1/reviews/{id}` — moderator token, expectedVersion, action, reason and expiry. Return 409 for stale edits. Repeat submissions with the same key and body return the original result.

# 7. Ride booking and other travel
## From a campus route to a ride
1. Find pickup points reachable on foot and permitted for the chosen vehicle at arrival. Check access at the destination too. Show walking directions on both sides where coverage exists.
2. Let the student review names, pins and addresses. Indicate when the last walk lies beyond coverage. If no verified pickup is available, offer a manual provider search.
3. Build a link only on explicit selection. Use a fixed provider host and validated coordinates. Encode once. Send just the necessary endpoint data and provider identifiers.
4. On return, preserve the itinerary. A link click means the provider was opened. Only a confirmed provider response can establish booking status.

## Provider adapters
**Uber • first integration.** Use the documented mobile web handoff at https://m.uber.com/looking with configured client_id, pickup and drop[0] as encoded location objects. Include latitude, longitude and addressLine1 for each. Check both pins on physical devices. Uber chooses the driving route. Direct in-app requests require OAuth and privileged production access. [4–5]

**Ola • conditional integration.** The documented affiliate link uses utm_source, lat, lng, drop_lat and drop_lng. Enable it after receiving the required identifier and confirming production access. The developer programme describes invite-only onboarding. [6–7]

**Rapido • manual fallback.** Provide separate copy buttons for pickup and destination. Official Chennai guidance describes entry in the app. A supported public prefill link was not verified. [8]

**Future direct bookings.** Require a fresh quote and explicit fare confirmation. Persist a unique request ID before sending. Reconcile timeouts with provider status before retrying. Distinguish requested, assigned, cancelled and completed. Verify webhook signatures where supported. Keep provider secrets server-side.

# 8. Free services and launch costs
## What the free options cover
Provider terms checked 13 December 2026. Recheck before launch. A free allowance is a budget input, not a promise of availability.

**Static hosting.** Cloudflare Pages offers a free plan. Use it for the built web app. Keep API hosting separate. Check current deployment and file limits before adding large map assets. [9]

**Database and authentication.** Supabase Free lists a 500 MB database, 5 GB egress and 50,000 monthly active users. Free projects can pause after a week of inactivity. Default email delivery only supports project team addresses. Use a tested external SMTP service or approved identity provider for student access. Verify membership separately if campus eligibility matters. [10–11]

**API hosting.** Render Free offers 750 instance hours per workspace per month. Idle services sleep after 15 minutes and can take about a minute to restart. Use free hosting for development. Budget for an always-on API for the pilot. [12]

**Maps and search.** OpenStreetMap supplies map data with attribution obligations. Public tiles have usage restrictions and no service guarantee. Choose a tile plan that permits the intended traffic or host a licensed campus extract. Public Nominatim caps use at one request per second across the application and prohibits autocomplete. Search the campus directory locally. [13–15]

**Routing and travel.** Running the campus graph removes a per-request directions fee. CPU and database costs remain. A ride link does not include the fare. Confirm provider terms before assuming access to quotes, ride updates or commissions.

## Example capacity calculation
Assume 500 daily users, 3 plans each and 30 days. That gives 45,000 plans. At 40 KB per response, API output is roughly 1.8 GB before compression. At 20 tile requests per plan, allow 900,000 requests before caching. Measure tile traffic, database egress and API traffic separately. Obtain quotes for hosting, backups, tile delivery, email and domain renewal before committing funds.

# 9. Privacy, reliability and performance
## Keep private information out of the map
Allow anonymous route browsing. Request location only when selected. Snap locally to a known node where possible. Keep trip history off by default. Omit precise coordinates, request bodies, tokens and provider links from logs, analytics and crash reports. A tile provider can infer the viewed area. Disclose that in the privacy notice.

Use server-side role checks, restricted database roles, moderator MFA and separate public schemas. Disable public access to raw tables. Rate-limit reports per account. Review duplicates together. Reject personal accusations in public text. Start with structured categories. Agree on a deletion schedule, access requests and incident handling with the campus owner before collecting personal data.

## Keep the app usable during failures
- **Tile failure** — show the written itinerary and verified landmark instructions.
- **Stale conditions** — show the last update time. Stop making live comparisons when closure data cannot be refreshed. Expired advisories drop out at query time.
- **Lost connectivity** — retain an opt-in copy of directions and help details with timestamps. Keep private responses outside the service worker cache. Show unsent reports clearly.
- **Provider failure** — copy addresses and keep the route on screen. Never mark a ride booked on link launch.

## Proposed performance targets
Aim for 95% of warm route requests under 800 ms at 10 requests per second with a representative graph. Load map code on demand, compress geometry and avoid downloading all reports. Cache static assets by content hash. Keep route responses private and uncached.

Monitor route latency, no-route reasons, stale graph versions, failed handoffs and oldest pending review. If slow, inspect database query plans and graph expansions first. Scale stateless API replicas with bounded connection pools. Introduce shared caching only after a measured need. Invalidate by graph and conditions revision.

# 10. Release plan and ownership
## Target • Monday, 8 March 2027
- **13–27 December** — product lead interviews students, chooses three candidate journeys and recruits reviewers. Engineering lead freezes the API examples and synthetic network.
- **28 December–17 January** — campus team surveys paths. Engineers ship one working journey, a text itinerary and manual pickup selection in staging.
- **18 January–7 February** — add authentication, moderation, closure handling, provider links, verified help and privacy controls.
- **8–21 February** — run a closed pilot with a proposed 20–30 volunteers across Android and iPhone. Include students who use screen readers and students who travel after dark. Record route errors without collecting location histories.
- **22 February–7 March** — correct data, verify help contacts, confirm staffing, rehearse recovery and freeze release scope. Check provider pricing and credentials.
- **8 March** — release a QR link for the reviewed area. Assign a monitoring shift and record issues. Review findings after 24 hours and again after one week.

## Release decisions
The data lead signs off each published corridor. Remove any corridor with a known invalid crossing or uncertain restricted access. The moderation lead posts review hours and holds a backup rota. If coverage lapses, pause submissions and show the help directory.

Use separate staging and production projects. Build immutable releases, check generated contracts and apply backward-compatible migrations before deploying the API and web app. Retain the previous release. Rehearse restoring a backup to a separate database and confirm data freshness before switching traffic.

## Acceptance scenarios
A closed gate disappears from routes at its effective time. An expired lighting notice no longer changes suggestions. A duplicate tap creates one report. A student cannot read another report. A revoked moderator loses access. A missing map still leaves usable directions. A cancelled provider handoff preserves the selected trip. No critical access or privacy defects remain open at release.

# 11. Common prompt for every coding agent
## Paste this brief above one assignment
You are implementing SRM KTR Campus Walk for a student pilot on 8 March 2027. Read AGENTS.md, the assigned sections of this guide and the existing repository. Identify affected files, existing patterns and dependencies. State a short architecture plan before editing. Own only the module assigned below. Propose contract changes to the integration owner before editing shared schemas.

Use React, TypeScript, Vite, Astryx and MapLibre on the web. Use FastAPI, Pydantic, SQLAlchemy, Alembic and PostgreSQL with PostGIS on the server. Reuse compatible existing modules. Keep synthetic data clearly labelled and isolated from production. Do not invent campus contacts, verified conditions, provider credentials or official partnerships.

Respect anonymous browsing and the public/private boundary. Keep coordinates, identity tokens and sensitive reports out of analytics. Every request needs loading, empty, error and permission states where applicable. Support keyboard navigation, screen readers and small screens. Use explicit time zones and documented units.

Deliver the implementation with a concise handoff covering changed files, contract impact, assumptions, checks performed, remaining risks and rollback. Distinguish observed results from proposed acceptance checks. Use staging fixtures and simulated providers for verification. Never trigger a paid ride, real notification or public deployment during development.

## Assignment order
Give A to the integration owner first. After interface agreement, B and C can start with the same synthetic fixtures. D and E can work against generated contracts. F needs B’s private schema. G integrates the route and provider flows. H handles release readiness. One person can perform each role in sequence.

## Shared fixture
Use nodes S and D plus branches S–A–D and S–B–D with travel times 4+5 and 6+6 minutes. Add a lighting notice to A–D and a gate at B. Start at 20:00 IST with the gate closing at 20:05. Repeat with closing at 20:15. Add a pickup node accessible from S and a disconnected landmark X.

# 12. Agent prompts • platform and routing
## A / Integration owner
Own repository layout, API contracts, configuration and fixture definitions. Read sections 3–6. Establish one reproducible local startup sequence and typed environment validation. Generate the frontend client from OpenAPI. Define RouteOption, NoticeSummary, Coverage, PickupPoint and ApiError. Include units, nullable fields, revisions, time zones and a stable error code.

Publish example payloads for a route with two options, a single option, an out-of-area pin, a partial search and a stale revision. Include an environment example with dummy values. Ensure development data cannot load in production. Handoff must identify the migration owner and the command for regenerating types.

## B / Geospatial data engineer
Own migrations and imports. Implement section 6 with explicit foreign keys, constraints, spatial indexes and private roles. Build a repeatable import that validates coordinates, disconnected segments, impossible lengths, unreviewed gates and missing references. Stage the data first. Publish a graph revision atomically only after review.

Produce a rejection report with source row numbers. Demonstrate how the previous revision is restored. Preserve links to open reports when geometry changes. Flag split or retired edges for review instead of silently moving reports to the nearest path.

## C / Routing engineer
Own the pure routing module and routes endpoint. Implement section 5 using A’s fixture. Separate eligibility, traversal time, notice exposure and explanation generation. Evaluate each edge at the predicted traversal time. Return deterministic alternatives and explicit incomplete-search status. Expose a search budget and record aggregate expansion counts.

Provide a trace showing why the 20:05 gate excludes B and why 20:15 allows it with three extra minutes. Include disconnected X, expiry boundaries, reversed edges, overnight schedules and overlapping reports. Compare small fixtures against exhaustive simple paths before performance tuning.

# 13. Agent prompts • student experience
## D / Student web engineer
Own the planner, route list, map and help screens. Follow the repository’s Astryx discovery workflow. Start with npx astryx build "mobile campus walking directions and route comparison". Read layout and token guidance, inspect relevant templates and query every component used. Apply the required reset and core styles. Use component layout and theme tokens.

Make manual search the first usable action. Lazy-load MapLibre. Keep list and map selections synchronized by option ID. Abort superseded fetches and reject late responses. Display an understandable reason for each option, limited coverage and time since verification. Provide equivalent navigation without map tiles, GPS or colour cues. Deliver keyboard and mobile interaction notes.

## E / Ride integration engineer
Own the provider adapter interface and trip preview. Accept only validated endpoints and a configured provider. Return a preview, supported capabilities and an action. Implement Uber from reference 4, gate Ola behind its configured source identifier and give Rapido manual copy actions. Allow only approved HTTPS hosts. Preserve the final walk and the address text if app switching fails.

Use fictional locations to show encoding of Tamil characters, spaces, ampersands, invalid coordinates and reversed pins. Verify behaviour with the provider installed and absent where devices are available. Describe any unverified combination. Report clicks as handoff attempts. Do not infer fare, assignment or trip completion.

## F / Reporting and moderation engineer
Own submissions, private receipts, reviewer queue and notice lifecycle. Enforce role and campus scope at the API. Add idempotency, version checks, duplicate linking and audit records. Write notice changes and revision increments in one transaction. Use explicit allowlists for every public response.

Show the result of two reviewers acting on one report concurrently. Verify that a pending report is absent from route responses, that expiry works without a scheduled job, and that a withdrawn notice disappears after refresh. Expose the age of the oldest pending report without revealing the reporter.

# 14. Agent prompts • integration and operations
## G / Quality and accessibility engineer
Own cross-module acceptance in staging. Work from sections 1, 5, 9 and 10. Use the shared fixture to cover manual search, route comparison, pickup selection, provider cancellation, submission, moderation and withdrawal. Exercise missing GPS, lost connectivity, stale tabs, expired tokens and map failure.

Check the rendered public response and network activity for unintended personal fields. Review focus order, screen reader labels, large text, contrast and tap targets. Create a defect list with reproduction steps, expected and observed behaviour, severity and owner. Record any real-device behaviour that still requires confirmation.

## H / Release and reliability engineer
Own deployment configuration, monitoring and recovery. Compare the selected hosting plans against section 8 using measured staging usage. Create separate secrets and databases per environment. Configure HTTPS, restricted origins, request limits, connection budgets, health checks and redacted logging.

Prepare a staged release with rollback instructions. Demonstrate recovery from an invalid map revision, failed API deploy and unavailable provider. Measure warm and cold response times separately. Estimate monthly spend for 100, 500 and 2,000 daily users using actual response sizes and tile counts. Return a go, limited release or hold decision with named blockers.

## Handoff example
“Route comparison now accepts a maximum detour in minutes. The fixture returns the second route when the gate remains open. The physical pickup pin still needs field verification. Disable that pickup in the directory until the campus lead approves it.”

## Scope control
If time runs short, reduce the number of published corridors. Keep accurate access rules, private reports, the written itinerary and verified help. Defer direct booking, automatic alerts and shuttle prediction until the responsible teams can support them.

# 15. Official references
## Frameworks and routing

[1] MapLibre GL JS — https://maplibre.org/maplibre-gl-js/docs/

[2] FastAPI features and OpenAPI — https://fastapi.tiangolo.com/features/

[3] Valhalla routing options — https://valhalla.github.io/valhalla/api/route/api-reference/
## Travel providers

[4] Uber deep links — https://developer.uber.com/docs/riders/ride-requests/tutorials/deep-links/introduction

[5] Uber access scopes — https://developer.uber.com/docs/riders/guides/scopes

[6] Ola developer access — https://developers.olacabs.com/docs/overview

[7] Ola link parameters — https://developers.olacabs.com/docs/deep-linking

[8] Rapido Chennai booking — https://rapido.bike/chennai/main-page
## Hosting and identity

[9] Cloudflare Pages limits — https://developers.cloudflare.com/pages/platform/limits/

[10] Supabase plans — https://supabase.com/pricing

[11] Supabase email restrictions — https://supabase.com/docs/guides/auth/auth-smtp

[12] Render free services — https://render.com/docs/free
## Map data and public services

[13] Attribution — https://osmfoundation.org/wiki/Attribution_Guidelines

[14] Tile usage — https://operations.osmfoundation.org/policies/tiles/

[15] Nominatim policy — https://operations.osmfoundation.org/policies/nominatim/

Provider terms can change. Record the next review date, account owner and confirmed production access in the release checklist.
