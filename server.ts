import crypto from 'node:crypto';
import { openTransit } from './integration/transit.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { computeCampusRoutes } from './src/domain/routing.ts';
import {
  DEMO_PERSONAS,
  issueSessionToken,
  maskIdentifier,
  verifySessionToken,
  type SessionPrincipal,
} from './src/server/auth.ts';
import { fetchGroundedNewsSafetyBrief } from './src/server/geminiNews.ts';
import { PilotStore, StoreError } from './src/server/store.ts';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const store = new PilotStore(path.join(__dirname, '.nightwalk_data'));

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
    segmentId: z.string().min(1).max(64),
    category: z.enum([
      'lighting_fault',
      'obstruction',
      'damaged_path',
      'perceived_isolation',
    ]),
    observedAtUtc: z.string().datetime({ offset: true }),
    note: z.string().min(6).max(320),
  })
  .strict();

const ReviewActionSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    action: z.enum(['publish_notice', 'link_notice', 'dismiss']),
    reason: z.string().min(4).max(240),
    noticeSummary: z.string().min(6).max(240).optional(),
    expiresInHours: z.number().int().min(1).max(168).optional(),
    existingNoticeId: z.string().min(1).max(64).optional(),
  })
  .strict();

const WithdrawNoticeSchema = z
  .object({
    reason: z.string().min(4).max(240),
  })
  .strict();

const HandoffSchema = z
  .object({
    providerId: z.enum(['uber', 'ola', 'rapido']),
    pickupId: z.string().min(1).max(64),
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
    zoneId: z.string().min(1).max(64),
    segmentId: z.string().min(1).max(64).nullable().optional(),
    stars: z.number().int().min(1).max(5),
    lightingStars: z.number().int().min(1).max(5),
    residentialPresence: z.enum(['strong_guards', 'moderate_activity', 'isolated']),
    gatheringObserved: z.boolean(),
    comment: z.string().max(320),
  })
  .strict();

const MishapUploadSchema = z
  .object({
    zoneId: z.string().min(1).max(64),
    segmentId: z.string().min(1).max(64).nullable().optional(),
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
    title: z.string().min(4).max(120),
    description: z.string().min(8).max(500),
    position: LatLngSchema,
    occurredAtUtc: z.string().datetime({ offset: true }),
    activeHoursNote: z.string().max(60).optional(),
    attachmentName: z.string().max(120).nullable().optional(),
    attachmentMime: z
      .enum(['image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/mpeg', 'audio/wav'])
      .nullable()
      .optional(),
    attachmentSizeBytes: z.number().int().min(0).max(5_000_000).nullable().optional(),
  })
  .strict();

const NewsSafetySchema = z
  .object({
    areaQuery: z.string().min(2).max(120),
    zoneId: z.string().min(1).max(64).nullable().optional(),
  })
  .strict();

const StartTripSchema = z
  .object({
    originLabel: z.string().min(2).max(120),
    destinationLabel: z.string().min(2).max(120),
    zoneId: z.string().min(1).max(64),
    routeGeometry: z.array(LatLngSchema).min(2).max(80),
    emergencyContactName: z.string().min(2).max(80),
    emergencyContactPhone: z.string().min(4).max(24),
    microphoneEnabled: z.boolean(),
    voiceTriggerPhrase: z.string().min(3).max(40),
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
    tripId: z.string().min(1).max(64).nullable().optional(),
    triggerType: z.enum(['wrong_turn_auto', 'prolonged_stop_auto', 'voice_command', 'manual_sos']),
    position: LatLngSchema,
    zoneId: z.string().min(1).max(64),
    detail: z.string().min(4).max(300),
  })
  .strict();

const MarketplaceDispatchSchema = z
  .object({
    responderId: z.string().min(1).max(64),
    urgency: z.enum(['safe_haven_checkin', 'escort_request', 'urgent_sos']),
    note: z.string().min(3).max(280),
  })
  .strict();

const MarketplaceEnrollSchema = z
  .object({
    tier: z.enum(['police', 'transit_security', 'shopkeeper_guard']),
    zoneId: z.string().min(1).max(64),
    zoneName: z.string().min(2).max(80),
    name: z.string().min(3).max(100),
    roleTitle: z.string().min(3).max(80),
    openHours: z.string().min(3).max(60),
    phoneDisplay: z.string().min(3).max(40),
    capabilities: z.array(z.string().min(2).max(60)).min(1).max(4),
    position: LatLngSchema,
  })
  .strict();

interface TracedRequest extends Request {
  traceId?: string;
  principal?: SessionPrincipal | null;
}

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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  // Attach trace_id & verify optional Bearer token on every request
  app.use((req: TracedRequest, res: Response, next: NextFunction) => {
    const incoming = req.header('X-Trace-Id')?.trim();
    const traceId = incoming && incoming.length <= 64 ? incoming : crypto.randomUUID();
    req.traceId = traceId;
    res.setHeader('X-Trace-Id', traceId);
    req.principal = verifySessionToken(req.header('Authorization'));
    next();
  });

  // Independently sourced transit places cannot be passed to the walking router.
  const directory = openTransit();
  app.get('/api/v1/transit/stops', directory.handler);

  // --- Health & Directory ---
  app.get('/api/v1/health', (req: TracedRequest, res: Response) => {
    const graph = store.getGraphSnapshot();
    res.json({
      status: 'ok',
      graphRevision: graph.graphRevision,
      conditionRevision: graph.conditionRevision,
      timestampUtc: new Date().toISOString(),
      traceId: req.traceId,
    });
  });

  app.get('/api/v1/personas', (_req: Request, res: Response) => {
    res.json({ personas: DEMO_PERSONAS });
  });

  app.post('/api/v1/session', (req: TracedRequest, res: Response) => {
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
  app.post('/api/v1/reports', async (req: TracedRequest, res: Response, next: NextFunction) => {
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

  app.post('/api/v1/reviews/:reportId', async (req: TracedRequest, res: Response, next: NextFunction) => {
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
  app.post('/api/v1/handoffs', async (req: TracedRequest, res: Response, next: NextFunction) => {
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

  app.post('/api/v1/ratings', async (req: TracedRequest, res: Response, next: NextFunction) => {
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

  app.post('/api/v1/mishaps', async (req: TracedRequest, res: Response, next: NextFunction) => {
    try {
      const idempotencyKey = requireIdempotencyKey(req);
      const parsed = MishapUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Provide a clear incident title (min 4 chars), description (min 8 chars), and valid location.',
          req.traceId,
        );
      }
      const out = await store.submitMishapReport({
        idempotencyKey,
        actorId: req.principal?.memberId ?? 'guest-traveler',
        actorRole: req.principal?.role ?? 'anonymous',
        actorDisplayLabel: req.principal?.displayLabel ?? 'Community Traveler',
        zoneId: parsed.data.zoneId,
        segmentId: parsed.data.segmentId ?? null,
        category: parsed.data.category,
        severity: parsed.data.severity,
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

  app.post('/api/v1/news-safety', async (req: TracedRequest, res: Response) => {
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
      const msg = err instanceof Error ? err.message : 'Unable to fetch grounded local safety news.';
      return sendError(res, 502, 'NEWS_GROUNDING_FAILED', msg, req.traceId);
    }
  });

  // --- Live SafeWalk Journey Monitoring & Auto-SOS ---
  app.get('/api/v1/trips/mine', (req: TracedRequest, res: Response) => {
    const memberId = req.principal?.memberId ?? 'guest-traveler';
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({
      trips: store.getTripsForMember(memberId),
      recentSos: store.getRecentSosEvents(),
    });
  });

  app.post('/api/v1/trips/start', async (req: TracedRequest, res: Response, next: NextFunction) => {
    try {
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
        actorId: req.principal?.memberId ?? 'guest-traveler',
        actorRole: req.principal?.role ?? 'anonymous',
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
    async (req: TracedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = TripTelemetrySchema.safeParse(req.body);
        if (!parsed.success) {
          return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid GPS telemetry update.', req.traceId);
        }
        const out = await store.recordTripTelemetry({
          tripId: req.params.tripId,
          actorId: req.principal?.memberId ?? 'guest-traveler',
          actorRole: req.principal?.role ?? 'anonymous',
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
    async (req: TracedRequest, res: Response, next: NextFunction) => {
      try {
        const trip = await store.completeLiveTripSafe({
          tripId: req.params.tripId,
          actorId: req.principal?.memberId ?? 'guest-traveler',
          actorRole: req.principal?.role ?? 'anonymous',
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

  app.post('/api/v1/sos', async (req: TracedRequest, res: Response, next: NextFunction) => {
    try {
      const idempotencyKey = requireIdempotencyKey(req);
      const parsed = SosTriggerSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid SOS trigger payload.', req.traceId);
      }
      const out = await store.triggerSosEvent({
        idempotencyKey,
        actorId: req.principal?.memberId ?? 'guest-traveler',
        actorRole: req.principal?.role ?? 'anonymous',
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
    return res.json(store.getMarketplaceSnapshot());
  });

  app.post(
    '/api/v1/marketplace/dispatch',
    async (req: TracedRequest, res: Response, next: NextFunction) => {
      try {
        const idempotencyKey = requireIdempotencyKey(req);
        const parsed = MarketplaceDispatchSchema.safeParse(req.body);
        if (!parsed.success) {
          return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid responder dispatch payload.', req.traceId);
        }
        const out = await store.dispatchMarketplaceResponder({
          idempotencyKey,
          actorId: req.principal?.memberId ?? 'guest-traveler',
          actorRole: req.principal?.role ?? 'anonymous',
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
          tier: parsed.data.tier,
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

  // Centralized error handler (never leaks stack traces or sensitive data)
  app.use((err: unknown, req: TracedRequest, res: Response, _next: NextFunction) => {
    if (err instanceof StoreError) {
      return sendError(res, err.statusCode, err.code, err.message, req.traceId, err.details);
    }
    return sendError(
      res,
      500,
      'INTERNAL_ERROR',
      'An unexpected server error occurred. Please try again.',
      req.traceId,
    );
  });

  // --- Vite dev middleware or production static serving ---
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Chennai NightWalk server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
