import crypto from 'node:crypto';
import http from 'node:http';
import { openTransit } from './integration/transit.mjs';
import { openGtfsV2 } from './integration/gtfs-v2.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Decimal from 'decimal.js';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { computeCampusRoutes } from './src/domain/routing.ts';
import { haversineMetres, selectValidatedPickup } from './src/domain/commuterRouting.ts';
import {
  DEMO_PERSONAS,
  issueSessionToken,
  maskIdentifier,
  verifySessionToken,
  type SessionPrincipal,
} from './src/server/auth.ts';
import {
  CHENNAI_FEATURED_PLACES,
  CHENNAI_VERIFIED_INFRASTRUCTURE,
  CHENNAI_VERIFIED_PICKUP_BAYS,
} from './src/server/chennaiVerifiedData.ts';
import {
  askMapsLateNight,
  checkLiveSafeSpotStatus,
  fetchRouteCorridorContext,
} from './src/server/geminiMaps.ts';
import { fetchGroundedNewsSafetyBrief } from './src/server/geminiNews.ts';
import {
  computeOsmPedestrianRoutes,
  fetchChennaiWeather,
  fetchOverpassNearbyPlaces,
  searchChennaiNominatim,
} from './src/server/osmService.ts';
import {
  CHENNAI_CYCLING_ROUTES,
  CHENNAI_TRANSIT_LINES,
  fetchBuildings3DInBbox,
  getTrafficOverlays,
} from './src/server/mapOverlays.ts';
import { buildHazardExclusionPolygons } from './src/domain/geofence.ts';
import { verifyFirebaseIdToken, type FirebaseVerifiedUser } from './src/server/firebaseAuth.ts';
import { dispatchAutomatedSosSms } from './src/server/sosNotifier.ts';
import { PilotStore, StoreError } from './src/server/store.ts';
import { computeValhallaPedestrianRoutes, snapGpsTrackToRoads } from './src/server/valhallaService.ts';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Stateless by default in production or when NIGHTWALK_STATELESS=true so Cloud Run / Render / Railway
// never depend on ephemeral local disk (.nightwalk_data/state.json). User state lives in Firestore.
const STATELESS_MODE =
  process.env.NIGHTWALK_STATELESS === 'true' ||
  (IS_PROD && process.env.NIGHTWALK_PERSIST_DISK !== 'true');
const REQUIRE_AUTH_FOR_PAID_APIS =
  process.env.REQUIRE_AUTH_FOR_PAID_APIS === 'true' ||
  (IS_PROD && process.env.REQUIRE_AUTH_FOR_PAID_APIS !== 'false');
const store = new PilotStore(STATELESS_MODE ? null : path.join(__dirname, '.nightwalk_data'));

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Strict Zod schemas rejecting unexpected fields
const SessionSchema = z
  .object({
    personaId: z.enum(['student-a', 'student-b', 'moderator-1', 'moderator-2']),
  })
  .strict();

const RouteRequestSchema = z
  .object({
    originId: z.string().min(1).max(64),
    destinationId: z.string().min(1).max(64),
    departAtUtc: z.string().datetime({ offset: true }),
    maxExtraMinutes: z.number().int().min(0).max(30),
    stepFreeOnly: z.boolean().optional(),
    gateClosingPreset: z.enum(['20:05', '20:15']).optional(),
    maxExpansions: z.number().int().min(20).max(1000).optional(),
    routePriority: z
      .enum([
        'safest_balanced',
        'residential_guarded',
        'police_hospital_access',
        'restaurants_dining',
        'shopping_commercial',
        'hotels_hospitality',
      ])
      .optional(),
    prioritizePoliceHospitals: z.boolean().optional(),
    prioritizeResidentialGuards: z.boolean().optional(),
    avoidLateNightGatherings: z.boolean().optional(),
    includeNewsRiskFactor: z.boolean().optional(),
  })
  .strict();

const ReportCreateSchema = z
  .object({
    segmentId: z.string().trim().min(1).max(64),
    category: z.enum([
      'lighting_fault',
      'obstruction',
      'damaged_path',
      'perceived_isolation',
    ]),
    observedAtUtc: z.string().datetime({ offset: true }),
    note: z.string().trim().min(6).max(320),
  })
  .strict();

const ReviewActionSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    action: z.enum(['publish_notice', 'link_notice', 'dismiss']),
    reason: z.string().trim().min(4).max(240),
    noticeSummary: z.string().trim().min(6).max(240).optional(),
    expiresInHours: z.number().int().min(1).max(168).optional(),
    existingNoticeId: z.string().trim().min(1).max(64).optional(),
  })
  .strict()
  .refine(
    (data) => data.action !== 'publish_notice' || (typeof data.noticeSummary === 'string' && data.noticeSummary.length >= 6),
    { message: 'Publishing a public notice requires a separate public noticeSummary (minimum 6 characters).' },
  )
  .refine(
    (data) => data.action !== 'link_notice' || (typeof data.existingNoticeId === 'string' && data.existingNoticeId.length >= 1),
    { message: 'Linking a duplicate report requires existingNoticeId.' },
  );

const WithdrawNoticeSchema = z
  .object({
    reason: z.string().trim().min(4).max(240),
  })
  .strict();

const HandoffSchema = z
  .object({
    providerId: z.enum(['uber', 'ola', 'rapido']),
    pickupId: z.string().trim().min(1).max(64),
  })
  .strict();

const LatLngSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .strict();

const AreaRatingSchema = z
  .object({
    zoneId: z.string().trim().min(1).max(64),
    segmentId: z.string().trim().min(1).max(64).nullable().optional(),
    stars: z.number().int().min(1).max(5),
    lightingStars: z.number().int().min(1).max(5),
    residentialPresence: z.enum(['strong_guards', 'moderate_activity', 'isolated']),
    gatheringObserved: z.boolean(),
    comment: z.string().trim().max(320),
  })
  .strict();

const MishapUploadSchema = z
  .object({
    zoneId: z.string().trim().min(1).max(64),
    segmentId: z.string().trim().min(1).max(64).nullable().optional(),
    category: z.enum([
      'late_night_gathering',
      'news_reported_incident',
      'harassment_stalking',
      'theft_snatching',
      'unsafe_lighting',
      'medical_emergency',
      'other_mishap',
    ]),
    severity: z.enum(['advisory', 'high_alert', 'critical']),
    title: z.string().trim().min(2).max(120),
    description: z.string().trim().min(8).max(500),
    position: LatLngSchema,
    occurredAtUtc: z.string().datetime({ offset: true }),
    activeHoursNote: z.string().trim().max(60).optional(),
    attachmentName: z.string().trim().max(120).nullable().optional(),
    attachmentMime: z
      .enum(['image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/mpeg', 'audio/wav'])
      .nullable()
      .optional(),
    attachmentSizeBytes: z.number().int().min(0).max(5_000_000).nullable().optional(),
  })
  .strict();

const NewsSafetySchema = z
  .object({
    areaQuery: z.string().trim().min(2).max(120),
    zoneId: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .strict();

const AskMapsSchema = z
  .object({
    question: z.string().trim().min(2).max(280),
    position: LatLngSchema,
    lang: z.enum(['en', 'ta']).optional(),
    placeContext: z
      .object({
        name: z.string().trim().min(1).max(120),
        address: z.string().trim().max(200).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const OpenStatusSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    address: z.string().trim().max(200).optional(),
    position: LatLngSchema,
    lang: z.enum(['en', 'ta']).optional(),
  })
  .strict();

const CorridorContextSchema = z
  .object({
    originLabel: z.string().trim().min(1).max(120),
    destinationLabel: z.string().trim().min(1).max(120),
    midpoint: LatLngSchema,
    lang: z.enum(['en', 'ta']).optional(),
  })
  .strict();

const StartTripSchema = z
  .object({
    originLabel: z.string().trim().min(2).max(120),
    destinationLabel: z.string().trim().min(2).max(120),
    zoneId: z.string().trim().min(1).max(64),
    routeGeometry: z.array(LatLngSchema).min(2).max(80),
    emergencyContactName: z.string().trim().min(2).max(80),
    emergencyContactPhone: z.string().trim().min(4).max(24),
    microphoneEnabled: z.boolean(),
    voiceTriggerPhrase: z.string().trim().min(3).max(40),
  })
  .strict();

const TripTelemetrySchema = z
  .object({
    position: LatLngSchema,
    stationarySeconds: z.number().int().min(0).max(7200),
  })
  .strict();

const SosTriggerSchema = z
  .object({
    tripId: z.string().trim().min(1).max(64).nullable().optional(),
    triggerType: z.enum(['wrong_turn_auto', 'prolonged_stop_auto', 'voice_command', 'manual_sos']),
    position: LatLngSchema,
    zoneId: z.string().trim().min(1).max(64),
    detail: z.string().trim().min(4).max(300),
  })
  .strict();

const MarketplaceDispatchSchema = z
  .object({
    responderId: z.string().trim().min(1).max(64),
    urgency: z.enum(['safe_haven_checkin', 'escort_request', 'urgent_sos']),
    note: z.string().trim().min(3).max(280),
  })
  .strict();

const MarketplaceEnrollSchema = z
  .object({
    tier: z.enum(['police', 'transit_security', 'shopkeeper_guard']),
    zoneId: z.string().trim().min(1).max(64),
    zoneName: z.string().trim().min(2).max(80),
    name: z.string().trim().min(3).max(100),
    roleTitle: z.string().trim().min(3).max(80),
    openHours: z.string().trim().min(3).max(60),
    phoneDisplay: z.string().trim().min(3).max(40),
    capabilities: z.array(z.string().trim().min(2).max(60)).min(1).max(4),
    position: LatLngSchema,
  })
  .strict();

const OsmRouteSchema = z
  .object({
    origin: LatLngSchema,
    destination: LatLngSchema,
    preferStepFree: z.boolean().optional(),
  })
  .strict();

const ValidatePickupSchema = z
  .object({
    origin: LatLngSchema,
    originLabel: z.string().max(120).optional(),
  })
  .strict();

const SosNotifySchema = z
  .object({
    recipientPhone: z.string().trim().min(7).max(24),
    walkerLabel: z.string().trim().min(1).max(60),
    reason: z.enum(['prolonged_stop', 'voice_sos', 'manual_checkin']),
    coordinates: LatLngSchema,
    destinationLabel: z.string().trim().min(1).max(120),
    trackingUrl: z
      .string()
      .trim()
      .url()
      .max(300)
      .refine((u) => u.startsWith('https://') || u.startsWith('http://'), 'Must be HTTP(S) URL')
      .optional(),
  })
  .strict();

interface TracedRequest extends Request {
  traceId?: string;
  principal?: SessionPrincipal | null;
  firebaseUser?: FirebaseVerifiedUser | null;
}

const ValhallaRouteSchema = z
  .object({
    origin: LatLngSchema,
    destination: LatLngSchema,
    preferStepFree: z.boolean().optional(),
    hazards: z
      .array(
        z
          .object({
            id: z.string().max(64),
            category: z.enum([
              'streetlight_out',
              'road_closure',
              'flooding',
              'obstruction',
              'gathering_hazard',
              'unsafe_footpath',
            ]),
            areaName: z.string().max(80).default('Chennai'),
            description: z.string().max(200).default(''),
            lat: z.number().min(-90).max(90),
            lng: z.number().min(-180).max(180),
            gpsVerified: z.boolean().default(false),
            status: z.enum(['pending', 'verified', 'resolved', 'dismissed']).default('verified'),
            createdAt: z.union([z.number(), z.string()]).optional(),
          })
          .strict(),
      )
      .max(25)
      .optional(),
  })
  .strict();

const TraceRouteSchema = z
  .object({
    points: z.array(LatLngSchema).min(2).max(60),
  })
  .strict();

function requireIdempotencyKey(req: Request): string {
  const raw = req.header('Idempotency-Key')?.trim();
  if (!raw || !UUID_REGEX.test(raw)) {
    throw new StoreError(
      400,
      'MISSING_IDEMPOTENCY_KEY',
      'Mutating requests require a valid UUID Idempotency-Key header.',
    );
  }
  return raw;
}

function getMaskedIp(req: Request): string {
  const ip = req.ip || 'unknown';
  return maskIdentifier(ip);
}

function sendError(
  res: Response,
  statusCode: number,
  code: string,
  message: string,
  traceId?: string,
  details?: Record<string, unknown>,
) {
  res.status(statusCode).json({
    code,
    message,
    traceId,
    ...(details ? { details } : {}),
  });
}

const MAX_RATE_LIMIT_KEYS = 5000;
const TRACE_ID_REGEX = /^[a-zA-Z0-9._:-]{1,64}$/;

function asyncHandler(
  fn: (req: TracedRequest, res: Response, next: NextFunction) => Promise<unknown> | unknown,
) {
  return (req: TracedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function createRateLimiter(options: { windowMs: number; max: number }) {
  const hits = new Map<string, number[]>();
  return (req: TracedRequest, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const recent = (hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return sendError(res, 429, 'RATE_LIMITED', 'Too many requests. Please slow down and try again.', req.traceId);
    }
    recent.push(now);
    // Refresh insertion order for LRU eviction if map reaches cap
    hits.delete(key);
    hits.set(key, recent);
    if (hits.size > MAX_RATE_LIMIT_KEYS) {
      for (const [k, timestamps] of hits) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
          hits.delete(k);
        }
      }
      while (hits.size > MAX_RATE_LIMIT_KEYS) {
        const oldestKey = hits.keys().next().value;
        if (!oldestKey) break;
        hits.delete(oldestKey);
      }
    }
    return next();
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);

  const proxyRateLimit = createRateLimiter({ windowMs: 60_000, max: 45 });
  const writeRateLimit = createRateLimiter({ windowMs: 60_000, max: 20 });
  const sosNotifyRateLimit = createRateLimiter({ windowMs: 60_000, max: 5 });
  const telemetryRateLimit = createRateLimiter({ windowMs: 60_000, max: 60 });

  // Protect paid external endpoints (Gemini / Twilio / MSG91) against unauthenticated quota drain
  const requirePaidApiAuth = async (req: TracedRequest, res: Response, next: NextFunction) => {
    const verified = await verifyFirebaseIdToken(req.header('Authorization'));
    if (verified) {
      req.firebaseUser = verified;
      next();
      return;
    }
    if (!REQUIRE_AUTH_FOR_PAID_APIS) {
      req.firebaseUser = null;
      next();
      return;
    }
    sendError(
      res,
      401,
      'AUTH_REQUIRED',
      'Sign in with a verified account to use live AI or automated SMS endpoints.',
      req.traceId,
    );
  };

  // Attach defensive headers, validated trace_id, & optional Bearer token verification before body parsing
  app.use((req: TracedRequest, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    const incoming = req.header('X-Trace-Id')?.trim();
    const traceId = incoming && TRACE_ID_REGEX.test(incoming) ? incoming : crypto.randomUUID();
    req.traceId = traceId;
    res.setHeader('X-Trace-Id', traceId);
    req.principal = verifySessionToken(req.header('Authorization'));
    next();
  });

  app.use(express.json({ limit: '64kb' }));

  // Independently sourced transit places cannot be passed to the walking router.
  let directory: ReturnType<typeof openTransit> | null = null;
  try {
    directory = openTransit();
  } catch (err) {
    console.error('Transit SQLite directory could not be initialized:', err);
  }
  app.get('/api/v1/transit/stops', proxyRateLimit, (req: Request, res: Response) => {
    if (!directory) {
      res.status(503).json({ error: 'Transit directory unavailable' });
      return;
    }
    directory.handler(req, res);
  });

  // Companion read-only GTFS v0.2.0 directory (6,542 stops, 2,076 Suburban Rail pathways; CMRL calendar expired 2021-12-31).
  let gtfsV2: ReturnType<typeof openGtfsV2> | null = null;
  try {
    gtfsV2 = openGtfsV2();
  } catch (err) {
    console.error('GTFS v2 SQLite directory could not be initialized:', err);
  }
  app.get('/api/v1/transit/pathways', proxyRateLimit, (req: Request, res: Response) => {
    if (!gtfsV2) {
      res.status(503).json({ error: 'GTFS v2 pathways directory unavailable' });
      return;
    }
    gtfsV2.handlerPathways(req, res);
  });
  app.get('/api/v1/transit/gtfs-stops', proxyRateLimit, (req: Request, res: Response) => {
    if (!gtfsV2) {
      res.status(503).json({ error: 'GTFS v2 stops directory unavailable' });
      return;
    }
    gtfsV2.handlerStops(req, res);
  });

  const transitVerifiedDate = directory?.meta?.retrieved
    ? `${directory.meta.retrieved}T00:00:00Z`
    : '2026-12-13T00:00:00Z';

  // --- Production OpenStreetMap Pedestrian Routing, Weather, Infrastructure, Nearby & Search ---
  app.post('/api/v1/osm/route', proxyRateLimit, asyncHandler(async (req: TracedRequest, res: Response) => {
    const parsed = OsmRouteSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Provide valid origin and destination coordinates.', req.traceId);
    }
    const result = await computeOsmPedestrianRoutes(parsed.data.origin, parsed.data.destination, {
      preferStepFree: parsed.data.preferStepFree,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(result);
  }));

  app.get('/api/v1/weather', proxyRateLimit, asyncHandler(async (req: TracedRequest, res: Response) => {
    const lat = Number(req.query.lat ?? 13.0827);
    const lng = Number(req.query.lng ?? 80.2707);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid coordinates for weather query.', req.traceId);
    }
    const weather = await fetchChennaiWeather({ lat, lng });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ weather });
  }));

  app.get('/api/v1/infrastructure', (req: TracedRequest, res: Response) => {
    const hasLat = req.query.lat !== undefined;
    const hasLng = req.query.lng !== undefined;
    const lat = hasLat ? Number(req.query.lat) : 13.0111;
    const lng = hasLng ? Number(req.query.lng) : 80.2358;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid coordinates for infrastructure query.', req.traceId);
    }
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const refPos = { lat, lng };

    const items = CHENNAI_VERIFIED_INFRASTRUCTURE.filter((p) => !category || p.category === category)
      .map((p) => ({
        ...p,
        distanceMetres: haversineMetres(refPos, p.position).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
      }))
      .sort((a, b) => Number(a.distanceMetres) - Number(b.distanceMetres));

    res.setHeader('Cache-Control', 'no-store');
    return res.json({ items });
  });

  app.get('/api/v1/nearby', proxyRateLimit, asyncHandler(async (req: TracedRequest, res: Response) => {
    const lat = Number(req.query.lat ?? 13.0111);
    const lng = Number(req.query.lng ?? 80.2358);
    const rawCat = String(req.query.category ?? 'all').trim().toLowerCase();
    const allowedCats = new Set(['all', 'hospital', 'pharmacy', 'atm', 'food', 'transit', 'police', 'hostel']);
    const category = allowedCats.has(rawCat) ? rawCat : 'all';

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid coordinates for nearby query.', req.traceId);
    }

    const refPos = { lat, lng };
    type NearbyPlaceOut = {
      id: string;
      name: string;
      tamilName?: string;
      subtitle: string;
      address: string;
      phone?: string;
      openHours: string;
      stepFreeEntry?: boolean | null;
      accessibilityNote?: string;
      category:
        | 'transit'
        | 'hospital'
        | 'pharmacy'
        | 'police'
        | 'atm'
        | 'food'
        | 'hostel'
        | 'campus'
        | 'open_24h'
        | 'landmark';
      lat: number;
      lng: number;
      distanceMetres: string;
      walkMinutes: number;
      provenance: {
        source: string;
        lastVerifiedUtc: string;
        reliability: 'official' | 'verified_osm' | 'live_sensor' | 'community_verified' | 'estimated';
      };
    };

    const collected: NearbyPlaceOut[] = [];
    const pushWithDistance = (
      item: Omit<NearbyPlaceOut, 'distanceMetres' | 'walkMinutes'>,
    ) => {
      const dist = haversineMetres(refPos, { lat: item.lat, lng: item.lng });
      const walkMinutes = Math.max(
        1,
        dist.div(new Decimal(75)).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber(),
      );
      collected.push({
        ...item,
        distanceMetres: dist.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toFixed(0),
        walkMinutes,
      });
    };

    // 1. Verified Chennai infrastructure (hospitals, pharmacies, ATMs, food, police, hostels, campus gates)
    const mapInfraCat = (cat: string): NearbyPlaceOut['category'] => {
      if (cat === 'campus_gate') return 'campus';
      if (cat === 'transit_hub') return 'transit';
      if (
        cat === 'hospital' ||
        cat === 'pharmacy' ||
        cat === 'police' ||
        cat === 'atm' ||
        cat === 'food' ||
        cat === 'hostel' ||
        cat === 'open_24h'
      ) {
        return cat;
      }
      return 'landmark';
    };

    for (const p of CHENNAI_VERIFIED_INFRASTRUCTURE) {
      const mapped = mapInfraCat(p.category);
      if (category === 'all' || mapped === category || (category === 'food' && p.category === 'open_24h')) {
        pushWithDistance({
          id: p.id,
          name: p.name,
          tamilName: p.tamilName,
          subtitle: `${p.openHours} · ${p.address}`,
          address: p.address,
          phone: p.phone,
          openHours: p.openHours,
          stepFreeEntry: p.stepFreeEntry,
          accessibilityNote: p.accessibilityNote,
          category: mapped,
          lat: p.position.lat,
          lng: p.position.lng,
          provenance: p.provenance,
        });
      }
    }

    // 2. Real Chennai Transit stops from checksum-verified SQLite DB (4,376 CMRL, Suburban Rail, MTC stops)
    if ((category === 'transit' || category === 'all') && directory) {
      const delta = 0.022; // ~2.4 km radius
      const rows = directory.findNearby(refPos.lat, refPos.lng, delta) as Array<{
        id: string;
        feed: string;
        kind: string;
        name: string;
        description?: string | null;
        lat: number;
        lng: number;
      }>;

      for (const s of rows) {
        const feedLabel =
          s.feed === 'cmrl'
            ? 'Chennai Metro (CMRL)'
            : s.feed === 'suburban'
              ? 'Suburban Railway'
              : 'MTC Bus Stop';
        pushWithDistance({
          id: `transit-${s.id}`,
          name: s.name,
          subtitle: `${feedLabel}${s.kind === 'station' ? ' · Station' : ''}`,
          address: s.description?.trim() || `${feedLabel}, Chennai`,
          phone: s.feed === 'cmrl' ? '1860-425-1515' : s.feed === 'suburban' ? '139' : undefined,
          openHours:
            s.feed === 'cmrl'
              ? '05:00 – 23:00 (CMRL Trains)'
              : s.feed === 'suburban'
                ? '04:30 – 23:45 (Suburban Trains)'
                : '05:00 – 22:30 (MTC Bus Service)',
          stepFreeEntry: s.feed === 'cmrl' ? true : null,
          accessibilityNote:
            s.feed === 'cmrl'
              ? 'CMRL stations provide lifts and tactile paving.'
              : 'Verify platform or curbside step access on site.',
          category: 'transit',
          lat: s.lat,
          lng: s.lng,
          provenance: {
            source: 'Chennai Transit SQLite (CUMTA / CMRL / MTC · ODbL 1.0)',
            lastVerifiedUtc: transitVerifiedDate,
            reliability: 'official',
          },
        });
      }
    } else if (category === 'transit') {
      for (const f of CHENNAI_FEATURED_PLACES.filter((x) => x.category === 'transit')) {
        pushWithDistance({
          id: f.id,
          name: f.name,
          tamilName: f.tamilName,
          subtitle: f.subtitle,
          address: f.address,
          phone: f.phone,
          openHours: f.openHours,
          stepFreeEntry: f.stepFreeEntry,
          accessibilityNote: f.accessibilityNote,
          category: 'transit',
          lat: f.lat,
          lng: f.lng,
          provenance: f.provenance,
        });
      }
    }

    // 3. Optional live Overpass enrichment for ATMs, food, pharmacies, hospitals, police
    if (
      category === 'hospital' ||
      category === 'pharmacy' ||
      category === 'atm' ||
      category === 'food' ||
      category === 'police'
    ) {
      const osmExtras = await fetchOverpassNearbyPlaces(refPos, category);
      for (const p of osmExtras) {
        pushWithDistance({
          id: p.id,
          name: p.name,
          tamilName: p.tamilName,
          subtitle: `${p.openHours} · ${p.address}`,
          address: p.address,
          phone: p.phone,
          openHours: p.openHours,
          stepFreeEntry: p.stepFreeEntry,
          accessibilityNote: p.accessibilityNote,
          category,
          lat: p.position.lat,
          lng: p.position.lng,
          provenance: p.provenance,
        });
      }
    }

    // Deduplicate and sort by exact geodesic distance
    collected.sort((a, b) => new Decimal(a.distanceMetres).comparedTo(new Decimal(b.distanceMetres)));
    const seen = new Set<string>();
    const deduped = collected.filter((item) => {
      const k = `${item.name.toLowerCase().slice(0, 18)}:${item.lat.toFixed(3)},${item.lng.toFixed(3)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      category,
      items: deduped.slice(0, 24),
      totalCount: deduped.length,
    });
  }));

  app.get('/api/v1/search', proxyRateLimit, asyncHandler(async (req: TracedRequest, res: Response) => {
    const q = (typeof req.query.q === 'string' ? req.query.q : '').trim().slice(0, 120);
    const ql = q.toLowerCase();

    const featured = CHENNAI_FEATURED_PLACES.filter((p) => {
      if (!ql) return true;
      return (
        p.name.toLowerCase().includes(ql) ||
        p.tamilName.toLowerCase().includes(ql) ||
        p.subtitle.toLowerCase().includes(ql) ||
        p.address.toLowerCase().includes(ql) ||
        p.category.includes(ql)
      );
    }).slice(0, 8);

    const mapInfraSearchCategory = (cat: string) => {
      if (cat === 'police') return 'police' as const;
      if (cat === 'hospital') return 'hospital' as const;
      if (cat === 'pharmacy') return 'pharmacy' as const;
      if (cat === 'atm') return 'atm' as const;
      if (cat === 'food' || cat === 'open_24h') return 'food' as const;
      if (cat === 'hostel') return 'hostel' as const;
      if (cat === 'campus_gate') return 'campus' as const;
      return 'landmark' as const;
    };

    const infraMatches = ql
      ? CHENNAI_VERIFIED_INFRASTRUCTURE.filter(
          (p) =>
            p.name.toLowerCase().includes(ql) ||
            (p.tamilName?.toLowerCase().includes(ql) ?? false) ||
            p.address.toLowerCase().includes(ql) ||
            p.category.includes(ql),
        )
          .slice(0, 6)
          .map((p) => ({
            id: p.id,
            name: p.name,
            tamilName: p.tamilName ?? '',
            subtitle: `${p.openHours} · ${p.address}`,
            address: p.address,
            phone: p.phone,
            openHours: p.openHours,
            stepFreeEntry: p.stepFreeEntry,
            accessibilityNote: p.accessibilityNote,
            category: mapInfraSearchCategory(p.category),
            lat: p.position.lat,
            lng: p.position.lng,
            provenance: p.provenance,
          }))
      : [];

    const osmMatches = ql.length >= 3 ? await searchChennaiNominatim(q) : [];

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      places: [...featured, ...infraMatches, ...osmMatches].slice(0, 16),
    });
  }));

  app.post('/api/v1/pickups/validate', (req: TracedRequest, res: Response) => {
    const parsed = ValidatePickupSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Provide valid origin coordinates.', req.traceId);
    }
    const result = selectValidatedPickup(
      parsed.data.origin,
      parsed.data.originLabel ?? '',
      CHENNAI_VERIFIED_PICKUP_BAYS,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(result);
  });

  // --- Phase 2: Dynamic Valhalla Pedestrian Routing & GPS Map-Matching (with OSRM/raw fallbacks) ---
  app.post('/api/v1/valhalla/route', proxyRateLimit, asyncHandler(async (req: TracedRequest, res: Response) => {
    const parsed = ValhallaRouteSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Provide valid origin, destination, and hazard reports.', req.traceId);
    }
    const excludePolygons = parsed.data.hazards
      ? buildHazardExclusionPolygons(parsed.data.hazards, Date.now(), 35)
      : [];
    const result = await computeValhallaPedestrianRoutes({
      origin: parsed.data.origin,
      destination: parsed.data.destination,
      preferStepFree: parsed.data.preferStepFree,
      excludePolygons,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(result);
  }));

  app.post('/api/v1/valhalla/trace-route', telemetryRateLimit, asyncHandler(async (req: TracedRequest, res: Response) => {
    const parsed = TraceRouteSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Provide 2-60 valid GPS coordinates.', req.traceId);
    }
    const result = await snapGpsTrackToRoads(parsed.data.points);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(result);
  }));

  // --- Health & Directory ---
  app.get('/api/v1/health', (req: TracedRequest, res: Response) => {
    const graph = store.getGraphSnapshot();
    res.json({
      status: 'ok',
      storageMode: STATELESS_MODE ? 'stateless_memory' : 'local_disk',
      valhallaConfigured: Boolean(process.env.VALHALLA_URL?.trim()),
      paidApiAuthRequired: REQUIRE_AUTH_FOR_PAID_APIS,
      smsGatewayConfigured: Boolean(
        (process.env.TWILIO_ACCOUNT_SID &&
          process.env.TWILIO_AUTH_TOKEN &&
          process.env.TWILIO_FROM_NUMBER) ||
          (process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID),
      ),
      graphRevision: graph.graphRevision,
      conditionRevision: graph.conditionRevision,
      timestampUtc: new Date().toISOString(),
      traceId: req.traceId,
    });
  });

  // --- Automated Emergency SMS Alert (Twilio / MSG91 when configured via server env vars) ---
  app.post('/api/v1/sos/notify', sosNotifyRateLimit, requirePaidApiAuth, asyncHandler(async (req: TracedRequest, res: Response) => {
    const parsed = SosNotifySchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Provide a valid emergency phone number, coordinates, reason, and destination.',
        req.traceId,
      );
    }
    const result = await dispatchAutomatedSosSms({
      recipientPhone: parsed.data.recipientPhone,
      walkerLabel: parsed.data.walkerLabel,
      reason: parsed.data.reason,
      coordinates: parsed.data.coordinates,
      destinationLabel: parsed.data.destinationLabel,
      trackingUrl: parsed.data.trackingUrl,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json(result);
  }));

  app.get('/api/v1/personas', (req: TracedRequest, res: Response) => {
    if (IS_PROD) {
      return sendError(res, 403, 'DEMO_AUTH_DISABLED', 'Demo personas are disabled in production.', req.traceId);
    }
    return res.json({ personas: DEMO_PERSONAS });
  });

  app.post('/api/v1/session', writeRateLimit, (req: TracedRequest, res: Response) => {
    if (IS_PROD) {
      return sendError(res, 403, 'DEMO_AUTH_DISABLED', 'Demo session tokens are disabled in production.', req.traceId);
    }
    const parsed = SessionSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid persona selection.', req.traceId);
    }
    const issued = issueSessionToken(parsed.data.personaId);
    if (!issued) {
      return sendError(res, 404, 'PERSONA_NOT_FOUND', 'Requested demo persona not found.', req.traceId);
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      token: issued.token,
      principal: issued.principal,
    });
  });

  app.get('/api/v1/places', (req: TracedRequest, res: Response) => {
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const graph = store.getGraphSnapshot();
    const matches = graph.nodes
      .filter((n) => {
        if (!q) return true;
        return (
          n.label.toLowerCase().includes(q) ||
          n.tamilLabel.toLowerCase().includes(q) ||
          n.zoneName.toLowerCase().includes(q) ||
          n.aliases.some((a) => a.toLowerCase().includes(q))
        );
      })
      .slice(0, 20);
    return res.json({
      places: matches,
      graphRevision: graph.graphRevision,
      coverageBounds: graph.coverageBounds,
    });
  });

  app.get('/api/v1/graph', (req: TracedRequest, res: Response) => {
    const gateParam = req.query.gateClosingPreset;
    const preset = gateParam === '20:05' || gateParam === '20:15' ? gateParam : undefined;
    const graph = store.getGraphSnapshot(preset);
    const activeNotices = store.getPublicActiveNotices(Date.now());
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      graph,
      activeNotices,
    });
  });

  app.get('/api/v1/help', (_req: TracedRequest, res: Response) => {
    const graph = store.getGraphSnapshot();
    return res.json({
      helpPoints: graph.helpPoints,
      lastCheckedAtUtc: graph.publishedAtUtc,
      disclaimer:
        'Condition reports submitted in Chennai NightWalk enter a student moderation queue and do NOT dispatch campus security or emergency services. Tap a phone number directly for urgent assistance.',
    });
  });

  // --- Route Comparison (Anonymous browsing permitted, uncached per Guide §9) ---
  app.post('/api/v1/routes', (req: TracedRequest, res: Response) => {
    const parsed = RouteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid route request parameters.',
        req.traceId,
        { issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) },
      );
    }

    const graph = store.getGraphSnapshot(parsed.data.gateClosingPreset);
    const allNotices = store.getAllNoticesForRouting();
    const result = computeCampusRoutes(graph, allNotices, parsed.data, {
      ratings: store.getAreaRatings(),
      incidentPins: graph.incidentPins,
      newsBriefs: store.getNewsSafetyBriefs(),
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(result);
  });

  // --- Student Condition Reporting (Private, Idempotent) ---
  app.post('/api/v1/reports', writeRateLimit, async (req: TracedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.principal) {
        return sendError(
          res,
          401,
          'AUTH_REQUIRED',
          'Switch to a Student or Moderator persona to submit condition reports.',
          req.traceId,
        );
      }
      const idempotencyKey = requireIdempotencyKey(req);
      const parsed = ReportCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Please check segment, category, observation time, and description (minimum 6 characters).',
          req.traceId,
        );
      }

      const result = await store.submitReport({
        idempotencyKey,
        actorId: req.principal.memberId,
        actorRole: req.principal.role,
        actorDisplayLabel: req.principal.displayLabel,
        segmentId: parsed.data.segmentId,
        category: parsed.data.category,
        observedAtUtc: parsed.data.observedAtUtc,
        note: parsed.data.note,
        ipAddress: getMaskedIp(req),
        traceId: req.traceId!,
      });

      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(result.statusCode).json(result.body);
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/v1/reports/mine', (req: TracedRequest, res: Response) => {
    if (!req.principal) {
      return sendError(
        res,
        401,
        'AUTH_REQUIRED',
        'Sign in as a Student or Moderator to view your private report receipts.',
        req.traceId,
      );
    }
    const reports = store.getReportsForMember(req.principal.memberId);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ reports });
  });

  // --- Moderation Queue & Notice Lifecycle (Moderator RBAC + Optimistic Concurrency) ---
  app.get('/api/v1/reviews/queue', (req: TracedRequest, res: Response) => {
    if (!req.principal) {
      return sendError(res, 401, 'AUTH_REQUIRED', 'Moderator authentication required.', req.traceId);
    }
    if (req.principal.role !== 'moderator') {
      return sendError(
        res,
        403,
        'FORBIDDEN_ROLE',
        'Moderator permissions are required to view the review queue.',
        req.traceId,
      );
    }
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(store.getModeratorQueue(Date.now()));
  });

  app.post('/api/v1/reviews/:reportId', writeRateLimit, async (req: TracedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.principal) {
        return sendError(res, 401, 'AUTH_REQUIRED', 'Moderator authentication required.', req.traceId);
      }
      if (req.principal.role !== 'moderator') {
        return sendError(
          res,
          403,
          'FORBIDDEN_ROLE',
          'Only moderators can review reports or publish public notices.',
          req.traceId,
        );
      }
      const idempotencyKey = requireIdempotencyKey(req);
      const parsed = ReviewActionSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Invalid review payload. Provide expectedVersion, action, and reason (min 4 chars).',
          req.traceId,
        );
      }

      const result = await store.reviewReport({
        idempotencyKey,
        reportId: req.params.reportId,
        expectedVersion: parsed.data.expectedVersion,
        action: parsed.data.action,
        reason: parsed.data.reason,
        noticeSummary: parsed.data.noticeSummary,
        expiresInHours: parsed.data.expiresInHours,
        existingNoticeId: parsed.data.existingNoticeId,
        actorId: req.principal.memberId,
        actorRole: req.principal.role,
        ipAddress: getMaskedIp(req),
        traceId: req.traceId!,
      });

      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(result.statusCode).json(result.body);
    } catch (err) {
      return next(err);
    }
  });

  app.post(
    '/api/v1/notices/:noticeId/withdraw',
    writeRateLimit,
    async (req: TracedRequest, res: Response, next: NextFunction) => {
      try {
        if (!req.principal) {
          return sendError(res, 401, 'AUTH_REQUIRED', 'Moderator authentication required.', req.traceId);
        }
        if (req.principal.role !== 'moderator') {
          return sendError(
            res,
            403,
            'FORBIDDEN_ROLE',
            'Only moderators can resolve or withdraw published notices.',
            req.traceId,
          );
        }
        const idempotencyKey = requireIdempotencyKey(req);
        const parsed = WithdrawNoticeSchema.safeParse(req.body);
        if (!parsed.success) {
          return sendError(
            res,
            400,
            'VALIDATION_ERROR',
            'Provide a resolution reason (minimum 4 characters).',
            req.traceId,
          );
        }

        const result = await store.withdrawNotice({
          idempotencyKey,
          noticeId: req.params.noticeId,
          reason: parsed.data.reason,
          actorId: req.principal.memberId,
          actorRole: req.principal.role,
          ipAddress: getMaskedIp(req),
          traceId: req.traceId!,
        });

        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(result.statusCode).json(result.body);
      } catch (err) {
        return next(err);
      }
    },
  );

  // --- Ride Handoff Attempt Logging (No coordinates/URLs logged) ---
  app.post('/api/v1/handoffs', writeRateLimit, async (req: TracedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = HandoffSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid handoff payload.', req.traceId);
      }
      const out = await store.recordHandoffAttempt({
        providerId: parsed.data.providerId,
        pickupId: parsed.data.pickupId,
        actorId: req.principal?.memberId ?? 'anonymous',
        actorRole: req.principal?.role ?? 'anonymous',
        ipAddress: getMaskedIp(req),
        traceId: req.traceId!,
      });
      return res.json(out);
    } catch (err) {
      return next(err);
    }
  });

  // --- Post-Trip Area Safety Ratings ---
  app.get('/api/v1/ratings', (req: TracedRequest, res: Response) => {
    const zoneId = typeof req.query.zoneId === 'string' && req.query.zoneId.trim()
      ? req.query.zoneId.trim()
      : undefined;
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ratings: store.getAreaRatings(zoneId) });
  });

  app.post('/api/v1/ratings', writeRateLimit, async (req: TracedRequest, res: Response, next: NextFunction) => {
    try {
      const idempotencyKey = requireIdempotencyKey(req);
      const parsed = AreaRatingSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid area safety rating payload.', req.traceId);
      }
      const out = await store.submitAreaRating({
        idempotencyKey,
        actorId: req.principal?.memberId ?? 'guest-traveler',
        actorRole: req.principal?.role ?? 'anonymous',
        actorDisplayLabel: req.principal?.displayLabel ?? 'Verified Traveler',
        zoneId: parsed.data.zoneId,
        segmentId: parsed.data.segmentId ?? null,
        stars: parsed.data.stars,
        lightingStars: parsed.data.lightingStars,
        residentialPresence: parsed.data.residentialPresence,
        gatheringObserved: parsed.data.gatheringObserved,
        comment: parsed.data.comment,
        ipAddress: getMaskedIp(req),
        traceId: req.traceId!,
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(out.statusCode).json(out.body);
    } catch (err) {
      return next(err);
    }
  });

  // --- Mishap & Geo-Pinned Incident Evidence Upload ---
  app.get('/api/v1/mishaps', (_req: TracedRequest, res: Response) => {
    const graph = store.getGraphSnapshot();
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      mishaps: store.getMishapReports(),
      incidentPins: graph.incidentPins,
    });
  });

  app.post('/api/v1/mishaps', writeRateLimit, async (req: TracedRequest, res: Response, next: NextFunction) => {
    try {
      const idempotencyKey = requireIdempotencyKey(req);
      const parsed = MishapUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Provide a clear incident title (min 2 chars), description (min 8 chars), and valid location.',
          req.traceId,
        );
      }
      // Unauthenticated guest submissions enter as advisories only (never unverified high/critical overrides)
      const effectiveSeverity = req.principal ? parsed.data.severity : 'advisory';
      const out = await store.submitMishapReport({
        idempotencyKey,
        actorId: req.principal?.memberId ?? 'guest-traveler',
        actorRole: req.principal?.role ?? 'anonymous',
        actorDisplayLabel: req.principal?.displayLabel ?? 'Community Traveler',
        zoneId: parsed.data.zoneId,
        segmentId: parsed.data.segmentId ?? null,
        category: parsed.data.category,
        severity: effectiveSeverity,
        title: parsed.data.title,
        description: parsed.data.description,
        position: parsed.data.position,
        occurredAtUtc: parsed.data.occurredAtUtc,
        activeHoursNote: parsed.data.activeHoursNote ?? 'Recent incident',
        attachmentName: parsed.data.attachmentName ?? null,
        attachmentMime: parsed.data.attachmentMime ?? null,
        attachmentSizeBytes: parsed.data.attachmentSizeBytes ?? null,
        ipAddress: getMaskedIp(req),
        traceId: req.traceId!,
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(out.statusCode).json(out.body);
    } catch (err) {
      return next(err);
    }
  });

  // --- News-Report Incident Intelligence (Server-Side Gemini 4 Hydrogen + Google Search Grounding) ---
  app.get('/api/v1/news-safety', (_req: TracedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ briefs: store.getNewsSafetyBriefs() });
  });

  app.post('/api/v1/news-safety', writeRateLimit, requirePaidApiAuth, async (req: TracedRequest, res: Response) => {
    const parsed = NewsSafetySchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Provide a valid Chennai area or corridor name.', req.traceId);
    }
    try {
      const brief = await fetchGroundedNewsSafetyBrief({
        areaQuery: parsed.data.areaQuery,
        zoneId: parsed.data.zoneId ?? null,
      });
      await store.saveNewsSafetyBrief(brief);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({ brief });
    } catch (err: unknown) {
      console.error('News grounding failed:', err instanceof Error ? err.message : err);
      return sendError(
        res,
        502,
        'NEWS_GROUNDING_FAILED',
        'Live grounded safety news check is currently unavailable.',
        req.traceId,
      );
    }
  });

  // --- Ask Maps & Live Maps Grounding (Server-Side Gemini 4 Hydrogen + googleMaps Tool) ---
  const sendGeminiGroundingError = (
    res: Response,
    err: unknown,
    fallbackCode: string,
    fallbackMessage: string,
    traceId?: string,
  ) => {
    const status = (err as { status?: number })?.status;
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
      return sendError(
        res,
        429,
        'GEMINI_QUOTA_EXCEEDED',
        'Live Maps Grounding quota is exhausted on the current Gemini API key. Select a billing-enabled API key in Settings > Secrets to enable Ask Maps, live open-now checks, and corridor context.',
        traceId,
      );
    }
    if (status === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID') || msg.includes('GEMINI_API_KEY')) {
      return sendError(
        res,
        403,
        'GEMINI_KEY_REQUIRED',
        'Check your Gemini API key in Settings > Secrets to use live Ask Maps grounding.',
        traceId,
      );
    }
    if (status === 503 || msg.includes('UNAVAILABLE')) {
      return sendError(
        res,
        503,
        'GEMINI_HIGH_DEMAND',
        'Ask Maps is experiencing brief high demand. Please retry in a few seconds.',
        traceId,
      );
    }
    return sendError(res, 502, fallbackCode, fallbackMessage, traceId);
  };

  app.post('/api/v1/ask-maps', writeRateLimit, requirePaidApiAuth, async (req: TracedRequest, res: Response) => {
    const parsed = AskMapsSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Provide a question (2-280 characters) and valid coordinates.',
        req.traceId,
      );
    }
    try {
      const result = await askMapsLateNight({
        question: parsed.data.question,
        position: parsed.data.position,
        placeContext: parsed.data.placeContext,
        lang: parsed.data.lang ?? 'en',
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(result);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 429 || status === 503) {
        console.warn(`Ask Maps returned HTTP ${status} (traceId=${req.traceId})`);
      } else {
        console.error('Ask Maps grounding failed:', err instanceof Error ? err.message : err);
      }
      return sendGeminiGroundingError(
        res,
        err,
        'ASK_MAPS_FAILED',
        'Ask Maps is temporarily unavailable. Please try again in a moment.',
        req.traceId,
      );
    }
  });

  app.post('/api/v1/maps-grounding/open-status', writeRateLimit, requirePaidApiAuth, async (req: TracedRequest, res: Response) => {
    const parsed = OpenStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Provide a valid place name and coordinates to check live status.',
        req.traceId,
      );
    }
    try {
      const result = await checkLiveSafeSpotStatus({
        name: parsed.data.name,
        address: parsed.data.address,
        position: parsed.data.position,
        lang: parsed.data.lang ?? 'en',
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(result);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 429 || status === 503) {
        console.warn(`Live open-status returned HTTP ${status} (traceId=${req.traceId})`);
      } else {
        console.error('Live open-status grounding failed:', err instanceof Error ? err.message : err);
      }
      return sendGeminiGroundingError(
        res,
        err,
        'OPEN_STATUS_FAILED',
        'Live open-now status check is currently unavailable.',
        req.traceId,
      );
    }
  });

  app.post('/api/v1/maps-grounding/corridor-context', writeRateLimit, requirePaidApiAuth, async (req: TracedRequest, res: Response) => {
    const parsed = CorridorContextSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(
        res,
        400,
        'VALIDATION_ERROR',
        'Provide origin, destination, and midpoint coordinates for corridor context.',
        req.traceId,
      );
    }
    try {
      const result = await fetchRouteCorridorContext({
        originLabel: parsed.data.originLabel,
        destinationLabel: parsed.data.destinationLabel,
        midpoint: parsed.data.midpoint,
        lang: parsed.data.lang ?? 'en',
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(result);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 429 || status === 503) {
        console.warn(`Corridor context returned HTTP ${status} (traceId=${req.traceId})`);
      } else {
        console.error('Corridor context grounding failed:', err instanceof Error ? err.message : err);
      }
      return sendGeminiGroundingError(
        res,
        err,
        'CORRIDOR_CONTEXT_FAILED',
        'Live corridor context is currently unavailable.',
        req.traceId,
      );
    }
  });

  // --- Live SafeWalk Journey Monitoring & Auto-SOS (Authenticated & Isolated per member) ---
  app.get('/api/v1/trips/mine', (req: TracedRequest, res: Response) => {
    if (!req.principal) {
      return sendError(res, 401, 'AUTH_REQUIRED', 'Sign in to view your live journey sessions.', req.traceId);
    }
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({
      trips: store.getTripsForMember(req.principal.memberId),
      recentSos: store.getRecentSosEvents(req.principal.memberId),
    });
  });

  app.post('/api/v1/trips/start', writeRateLimit, async (req: TracedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.principal) {
        return sendError(res, 401, 'AUTH_REQUIRED', 'Sign in to start a monitored journey.', req.traceId);
      }
      const idempotencyKey = requireIdempotencyKey(req);
      const parsed = StartTripSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Provide origin, destination, emergency contact name & phone, and route geometry.',
          req.traceId,
        );
      }
      const out = await store.startLiveTrip({
        idempotencyKey,
        actorId: req.principal.memberId,
        actorRole: req.principal.role,
        originLabel: parsed.data.originLabel,
        destinationLabel: parsed.data.destinationLabel,
        zoneId: parsed.data.zoneId,
        routeGeometry: parsed.data.routeGeometry,
        emergencyContactName: parsed.data.emergencyContactName,
        emergencyContactMaskedPhone: maskIdentifier(parsed.data.emergencyContactPhone),
        microphoneEnabled: parsed.data.microphoneEnabled,
        voiceTriggerPhrase: parsed.data.voiceTriggerPhrase,
        ipAddress: getMaskedIp(req),
        traceId: req.traceId!,
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(out.statusCode).json(out.body);
    } catch (err) {
      return next(err);
    }
  });

  app.post(
    '/api/v1/trips/:tripId/telemetry',
    telemetryRateLimit,
    async (req: TracedRequest, res: Response, next: NextFunction) => {
      try {
        if (!req.principal) {
          return sendError(res, 401, 'AUTH_REQUIRED', 'Sign in to post journey telemetry.', req.traceId);
        }
        const parsed = TripTelemetrySchema.safeParse(req.body);
        if (!parsed.success) {
          return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid GPS telemetry update.', req.traceId);
        }
        const out = await store.recordTripTelemetry({
          tripId: req.params.tripId,
          actorId: req.principal.memberId,
          actorRole: req.principal.role,
          position: parsed.data.position,
          stationarySeconds: parsed.data.stationarySeconds,
          ipAddress: getMaskedIp(req),
          traceId: req.traceId!,
        });
        res.setHeader('Cache-Control', 'private, no-store');
        return res.json(out);
      } catch (err) {
        return next(err);
      }
    },
  );

  app.post(
    '/api/v1/trips/:tripId/complete',
    writeRateLimit,
    async (req: TracedRequest, res: Response, next: NextFunction) => {
      try {
        if (!req.principal) {
          return sendError(res, 401, 'AUTH_REQUIRED', 'Sign in to complete your journey.', req.traceId);
        }
        const trip = await store.completeLiveTripSafe({
          tripId: req.params.tripId,
          actorId: req.principal.memberId,
          actorRole: req.principal.role,
          ipAddress: getMaskedIp(req),
          traceId: req.traceId!,
        });
        res.setHeader('Cache-Control', 'private, no-store');
        return res.json({ trip });
      } catch (err) {
        return next(err);
      }
    },
  );

  app.post('/api/v1/sos', writeRateLimit, async (req: TracedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.principal) {
        return sendError(res, 401, 'AUTH_REQUIRED', 'Sign in to log an SOS event.', req.traceId);
      }
      const idempotencyKey = requireIdempotencyKey(req);
      const parsed = SosTriggerSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid SOS trigger payload.', req.traceId);
      }
      const out = await store.triggerSosEvent({
        idempotencyKey,
        actorId: req.principal.memberId,
        actorRole: req.principal.role,
        tripId: parsed.data.tripId ?? null,
        triggerType: parsed.data.triggerType,
        position: parsed.data.position,
        zoneId: parsed.data.zoneId,
        detail: parsed.data.detail,
        ipAddress: getMaskedIp(req),
        traceId: req.traceId!,
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(out.statusCode).json(out.body);
    } catch (err) {
      return next(err);
    }
  });

  // --- Emergency Response Marketplace (Police, Transit Security & Nearby Shopkeepers) ---
  app.get('/api/v1/marketplace', (_req: TracedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      responders: store.getMarketplaceSnapshot().responders,
      dispatches: [],
    });
  });

  app.post(
    '/api/v1/marketplace/dispatch',
    writeRateLimit,
    async (req: TracedRequest, res: Response, next: NextFunction) => {
      try {
        if (!req.principal) {
          return sendError(res, 401, 'AUTH_REQUIRED', 'Sign in before requesting responder check-in.', req.traceId);
        }
        const idempotencyKey = requireIdempotencyKey(req);
        const parsed = MarketplaceDispatchSchema.safeParse(req.body);
        if (!parsed.success) {
          return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid responder dispatch payload.', req.traceId);
        }
        const out = await store.dispatchMarketplaceResponder({
          idempotencyKey,
          actorId: req.principal.memberId,
          actorRole: req.principal.role,
          responderId: parsed.data.responderId,
          urgency: parsed.data.urgency,
          note: parsed.data.note,
          ipAddress: getMaskedIp(req),
          traceId: req.traceId!,
        });
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(out.statusCode).json(out.body);
      } catch (err) {
        return next(err);
      }
    },
  );

  app.post(
    '/api/v1/marketplace/responders',
    writeRateLimit,
    async (req: TracedRequest, res: Response, next: NextFunction) => {
      try {
        const idempotencyKey = requireIdempotencyKey(req);
        const parsed = MarketplaceEnrollSchema.safeParse(req.body);
        if (!parsed.success) {
          return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid Safe-Haven responder enrollment payload.', req.traceId);
        }
        const out = await store.enrollMarketplaceResponder({
          idempotencyKey,
          actorId: req.principal?.memberId ?? 'guest-traveler',
          actorRole: req.principal?.role ?? 'anonymous',
          // Public/non-moderator nominations cannot self-assign official police or transit security tiers
          tier: req.principal?.role === 'moderator' ? parsed.data.tier : 'shopkeeper_guard',
          zoneId: parsed.data.zoneId,
          zoneName: parsed.data.zoneName,
          name: parsed.data.name,
          roleTitle: parsed.data.roleTitle,
          openHours: parsed.data.openHours,
          phoneDisplay: parsed.data.phoneDisplay,
          capabilities: parsed.data.capabilities,
          position: parsed.data.position,
          ipAddress: getMaskedIp(req),
          traceId: req.traceId!,
        });
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(out.statusCode).json(out.body);
      } catch (err) {
        return next(err);
      }
    },
  );

  // --- Map Detail Overlays (Public Transport, Traffic, Bicycling, 3D Buildings) ---
  app.get('/api/v1/map-overlays/transit', (_req: TracedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({
      lines: CHENNAI_TRANSIT_LINES,
      provenance: 'CUMTA / CMRL / Southern Railway (ODbL 1.0)',
    });
  });

  app.get('/api/v1/map-overlays/traffic', proxyRateLimit, asyncHandler(async (_req: TracedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const cutoffMs = Date.now() - 12 * 60 * 60 * 1000;
    const activeAreas = store
      .getMishapReports()
      .filter(
        (m) =>
          (m.severity === 'critical' || m.severity === 'high_alert') &&
          Date.parse(m.createdAtUtc) >= cutoffMs,
      )
      .map((m) => m.title);
    const data = await getTrafficOverlays(activeAreas);
    return res.json(data);
  }));

  app.get('/api/v1/map-overlays/bicycling', (_req: TracedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({
      routes: CHENNAI_CYCLING_ROUTES,
      provenance: 'Chennai cycling tracks & OpenStreetMap cycleways',
    });
  });

  app.get('/api/v1/map-overlays/buildings', proxyRateLimit, asyncHandler(async (req: TracedRequest, res: Response) => {
    const bboxSchema = z
      .object({
        south: z.coerce.number().min(-90).max(90),
        west: z.coerce.number().min(-180).max(180),
        north: z.coerce.number().min(-90).max(90),
        east: z.coerce.number().min(-180).max(180),
      })
      .refine((v) => v.north > v.south && v.east > v.west, 'Invalid bounding box');

    const parsed = bboxSchema.safeParse(req.query);
    if (!parsed.success) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Valid south, west, north, east bounds required.', req.traceId);
    }

    const result = await fetchBuildings3DInBbox(
      parsed.data.south,
      parsed.data.west,
      parsed.data.north,
      parsed.data.east,
    );
    res.setHeader('Cache-Control', 'public, max-age=120');
    return res.json(result);
  }));

  // Explicit JSON 404 for unmatched API paths so static SPA catch-all never masks missing API routes
  app.use('/api', (req: TracedRequest, res: Response) => {
    return sendError(res, 404, 'NOT_FOUND', 'API endpoint not found.', req.traceId);
  });

  // Centralized error handler (preserves body-parser 400/413 semantics without leaking internals)
  app.use((err: unknown, req: TracedRequest, res: Response, _next: NextFunction) => {
    if (err instanceof StoreError) {
      return sendError(res, err.statusCode, err.code, err.message, req.traceId, err.details);
    }
    const bodyErr = err as { type?: string; status?: number; statusCode?: number };
    if (bodyErr?.type === 'entity.parse.failed' || (err instanceof SyntaxError && bodyErr?.status === 400)) {
      return sendError(res, 400, 'INVALID_JSON', 'Malformed JSON request body.', req.traceId);
    }
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413 || bodyErr?.statusCode === 413) {
      return sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds size limit.', req.traceId);
    }
    return sendError(
      res,
      500,
      'INTERNAL_ERROR',
      'An unexpected server error occurred. Please try again.',
      req.traceId,
    );
  });

  const httpServer = http.createServer(app);
  let viteServer: { close: () => Promise<void> } | null = null;

  // --- Vite dev middleware or production static serving ---
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      // Never serve index.html for missing hashed bundles or static files (prevents text/html ESM MIME errors)
      if (req.path.startsWith('/assets/') || /\.(?:js|mjs|css|map|png|svg|ico|webp|woff2?)$/i.test(req.path)) {
        res.status(404).type('text/plain').send('Asset not found');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const shutdown = () => {
    httpServer.closeIdleConnections?.();
    httpServer.close(() => {
      try {
        directory?.close();
        gtfsV2?.close();
      } catch {
        // Ignore close errors during exit
      }
      if (viteServer) {
        void viteServer.close().finally(() => process.exit(0));
      } else {
        process.exit(0);
      }
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Chennai NightWalk server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal error starting Chennai NightWalk server:', err);
  process.exit(1);
});
