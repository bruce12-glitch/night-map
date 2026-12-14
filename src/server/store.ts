import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildGraphSnapshot,
  createInitialMarketplaceResponders,
  createInitialNotices,
  createInitialRatings,
} from '../domain/fixtures';
import { evaluateTripAnomaly } from '../domain/safety';
import type {
  AreaSafetyRating,
  AuditEvent,
  ConditionReport,
  CorridorNotice,
  GeoIncidentPin,
  GraphSnapshot,
  IncidentPinCategory,
  LatLng,
  LiveTripSession,
  MarketplaceDispatch,
  MarketplaceResponder,
  MishapReport,
  NewsSafetyBrief,
  ReportCategory,
  ResponderTier,
  Role,
  SosEvent,
} from '../domain/types';

interface IdempotencyRecord {
  key: string;
  actorId: string;
  endpoint: string;
  payloadHash: string;
  statusCode: number;
  responseBody: unknown;
  createdAtUtc: string;
}

interface PersistedState {
  conditionRevision: number;
  gateClosingPreset: '20:05' | '20:15';
  reports: ConditionReport[];
  notices: CorridorNotice[];
  idempotency: Record<string, IdempotencyRecord>;
  handoffCount: number;
  ratings: AreaSafetyRating[];
  mishaps: MishapReport[];
  extraIncidentPins: GeoIncidentPin[];
  newsBriefs: NewsSafetyBrief[];
  liveTrips: LiveTripSession[];
  sosEvents: SosEvent[];
  marketplaceResponders: MarketplaceResponder[];
  marketplaceDispatches: MarketplaceDispatch[];
}

export class StoreError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function stableHash(payload: unknown): string {
  const canonical = JSON.stringify(payload, (_, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.keys(value as Record<string, unknown>)
        .sort()
        .reduce<Record<string, unknown>>((acc, key) => {
          acc[key] = (value as Record<string, unknown>)[key];
          return acc;
        }, {});
    }
    return value;
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function createSeedReports(): ConditionReport[] {
  return [
    {
      reportId: 'rpt-seed-101',
      memberId: 'stu-potheri-01',
      memberDisplayLabel: 'Student A (Pilot Reviewer)',
      segmentId: 'SEG-P1-AD',
      category: 'lighting_fault',
      observedAtUtc: '2026-12-13T11:45:00.000Z',
      note: 'Three lamps between Central Arch and Rail Overbridge steps are dark.',
      state: 'linked',
      version: 2,
      linkedNoticeId: 'notice-fixture-ad',
      reviewerReason: 'Confirmed with evening check; published lighting advisory.',
      createdAtUtc: '2026-12-13T11:50:00.000Z',
      updatedAtUtc: '2026-12-13T12:00:00.000Z',
    },
    {
      reportId: 'rpt-seed-102',
      memberId: 'stu-tambaram-02',
      memberDisplayLabel: 'Student B (Commuter)',
      segmentId: 'SEG-VEL-12',
      category: 'lighting_fault',
      observedAtUtc: '2026-12-13T10:20:00.000Z',
      note: 'Two streetlight poles flickering along Taramani Link North Shoulder near storm drain.',
      state: 'pending',
      version: 1,
      linkedNoticeId: null,
      reviewerReason: null,
      createdAtUtc: '2026-12-13T10:30:00.000Z',
      updatedAtUtc: '2026-12-13T10:30:00.000Z',
    },
  ];
}

export class PilotStore {
  private readonly dataDir: string | null;
  private readonly statePath: string | null;
  private readonly auditPath: string | null;
  private state: PersistedState;
  private auditMemory: AuditEvent[] = [];
  private mutex: Promise<void> = Promise.resolve();

  constructor(dataDir?: string | null) {
    if (dataDir) {
      this.dataDir = path.resolve(dataDir);
      this.statePath = path.join(this.dataDir, 'state.json');
      this.auditPath = path.join(this.dataDir, 'audit.ndjson');
      fs.mkdirSync(this.dataDir, { recursive: true });
      this.state = this.loadOrSeedFromDisk();
      this.auditMemory = this.loadAuditFromDisk();
    } else {
      this.dataDir = null;
      this.statePath = null;
      this.auditPath = null;
      this.state = this.createInitialState();
    }
  }

  private createInitialState(): PersistedState {
    return {
      conditionRevision: 1,
      gateClosingPreset: '20:15',
      reports: createSeedReports(),
      notices: createInitialNotices(),
      idempotency: {},
      handoffCount: 0,
      ratings: createInitialRatings(),
      mishaps: [],
      extraIncidentPins: [],
      newsBriefs: [],
      liveTrips: [],
      sosEvents: [],
      marketplaceResponders: createInitialMarketplaceResponders(),
      marketplaceDispatches: [],
    };
  }

  private loadOrSeedFromDisk(): PersistedState {
    if (this.statePath && fs.existsSync(this.statePath)) {
      try {
        const raw = fs.readFileSync(this.statePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        if (parsed && Array.isArray(parsed.notices) && Array.isArray(parsed.reports)) {
          const defaults = this.createInitialState();
          return {
            ...defaults,
            ...parsed,
            conditionRevision:
              typeof parsed.conditionRevision === 'number' && Number.isFinite(parsed.conditionRevision)
                ? parsed.conditionRevision
                : defaults.conditionRevision,
            handoffCount:
              typeof parsed.handoffCount === 'number' && Number.isFinite(parsed.handoffCount)
                ? parsed.handoffCount
                : defaults.handoffCount,
            idempotency:
              parsed.idempotency &&
              typeof parsed.idempotency === 'object' &&
              !Array.isArray(parsed.idempotency)
                ? parsed.idempotency
                : {},
            ratings: Array.isArray(parsed.ratings) ? parsed.ratings : defaults.ratings,
            mishaps: Array.isArray(parsed.mishaps) ? parsed.mishaps : [],
            extraIncidentPins: Array.isArray(parsed.extraIncidentPins)
              ? parsed.extraIncidentPins
              : [],
            newsBriefs: Array.isArray(parsed.newsBriefs) ? parsed.newsBriefs : [],
            liveTrips: Array.isArray(parsed.liveTrips) ? parsed.liveTrips : [],
            sosEvents: Array.isArray(parsed.sosEvents) ? parsed.sosEvents : [],
            marketplaceResponders: Array.isArray(parsed.marketplaceResponders)
              ? parsed.marketplaceResponders
              : defaults.marketplaceResponders,
            marketplaceDispatches: Array.isArray(parsed.marketplaceDispatches)
              ? parsed.marketplaceDispatches
              : [],
          };
        }
      } catch {
        // Corrupted file falls back cleanly to initial state
      }
    }
    const seeded = this.createInitialState();
    this.flushStateAtomic(seeded);
    return seeded;
  }

  private loadAuditFromDisk(): AuditEvent[] {
    if (!this.auditPath || !fs.existsSync(this.auditPath)) return [];
    try {
      const lines = fs
        .readFileSync(this.auditPath, 'utf8')
        .split('\n')
        .filter((l) => l.trim().length > 0);
      return lines.slice(-100).map((line) => JSON.parse(line) as AuditEvent);
    } catch {
      return [];
    }
  }

  private flushStateAtomic(nextState: PersistedState): void {
    if (!this.statePath || !this.dataDir) return;
    // Prune expired idempotency records > 24h when cache grows large to bound state.json growth
    const keys = Object.keys(nextState.idempotency);
    if (keys.length > 500) {
      const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
      for (const k of keys) {
        if (Date.parse(nextState.idempotency[k]?.createdAtUtc ?? '') < cutoffMs) {
          delete nextState.idempotency[k];
        }
      }
    }
    const tmpPath = path.join(this.dataDir, `state.${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(nextState, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.statePath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }
  }

  private appendAudit(event: AuditEvent): void {
    this.auditMemory.push(event);
    if (this.auditMemory.length > 200) {
      this.auditMemory = this.auditMemory.slice(-200);
    }
    if (this.auditPath) {
      fs.appendFileSync(this.auditPath, `${JSON.stringify(event)}\n`, 'utf8');
    }
  }

  /**
   * Serialized transaction boundary guaranteeing race-free concurrency control
   * for idempotency checks, optimistic locking, and atomic notice publication.
   */
  private async withTransaction<T>(fn: () => T): Promise<T> {
    let release!: () => void;
    const prev = this.mutex;
    this.mutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return fn();
    } finally {
      release();
    }
  }

  getGraphSnapshot(overrideGatePreset?: '20:05' | '20:15'): GraphSnapshot {
    const preset = overrideGatePreset ?? this.state.gateClosingPreset;
    return buildGraphSnapshot(
      this.state.conditionRevision,
      preset,
      this.state.extraIncidentPins,
    );
  }

  /**
   * Explicit public allowlist for notices — never returns private reporter IDs or notes.
   */
  getPublicActiveNotices(atUtcMs: number = Date.now()): CorridorNotice[] {
    return this.state.notices
      .filter((n) => {
        if (n.status !== 'active') return false;
        const fromMs = Date.parse(n.activeFromUtc);
        const expMs = Date.parse(n.expiresAtUtc);
        return atUtcMs >= fromMs && atUtcMs < expMs;
      })
      .map((n) => ({
        noticeId: n.noticeId,
        segmentId: n.segmentId,
        category: n.category,
        summary: n.summary,
        activeFromUtc: n.activeFromUtc,
        expiresAtUtc: n.expiresAtUtc,
        status: n.status,
        createdAtUtc: n.createdAtUtc,
        updatedAtUtc: n.updatedAtUtc,
        conditionRevision: n.conditionRevision,
        linkedReportCount: n.linkedReportCount,
      }));
  }

  getAllNoticesForRouting(): CorridorNotice[] {
    return this.state.notices.map((n) => ({ ...n }));
  }

  getReportsForMember(memberId: string): ConditionReport[] {
    return this.state.reports
      .filter((r) => r.memberId === memberId)
      .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc));
  }

  getModeratorQueue(nowMs: number = Date.now()): {
    pendingReports: ConditionReport[];
    reviewedReports: ConditionReport[];
    notices: CorridorNotice[];
    oldestPendingAgeMinutes: number | null;
    conditionRevision: number;
    recentAuditEvents: AuditEvent[];
  } {
    const pendingReports = this.state.reports
      .filter((r) => r.state === 'pending')
      .map((r) => ({ ...r }))
      .sort((a, b) => Date.parse(a.createdAtUtc) - Date.parse(b.createdAtUtc));

    const reviewedReports = this.state.reports
      .filter((r) => r.state !== 'pending')
      .map((r) => ({ ...r }))
      .sort((a, b) => Date.parse(b.updatedAtUtc) - Date.parse(a.updatedAtUtc));

    let oldestPendingAgeMinutes: number | null = null;
    if (pendingReports.length > 0) {
      const oldestMs = Date.parse(pendingReports[0].createdAtUtc);
      oldestPendingAgeMinutes = Math.max(0, Math.floor((nowMs - oldestMs) / 60000));
    }

    return {
      pendingReports,
      reviewedReports,
      notices: this.state.notices
        .map((n) => ({ ...n }))
        .sort((a, b) => Date.parse(b.updatedAtUtc) - Date.parse(a.updatedAtUtc)),
      oldestPendingAgeMinutes,
      conditionRevision: this.state.conditionRevision,
      recentAuditEvents: [...this.auditMemory]
        .reverse()
        .slice(0, 30)
        .map((e) => ({ ...e })),
    };
  }

  async submitReport(input: {
    idempotencyKey: string;
    actorId: string;
    actorRole: Role;
    actorDisplayLabel: string;
    segmentId: string;
    category: ReportCategory;
    observedAtUtc: string;
    note: string;
    ipAddress: string;
    traceId: string;
  }): Promise<{ statusCode: number; body: { report: ConditionReport; replayed: boolean } }> {
    return this.withTransaction(() => {
      const idemKey = `report:${input.actorId}:${input.idempotencyKey}`;
      const payloadHash = stableHash({
        segmentId: input.segmentId,
        category: input.category,
        observedAtUtc: input.observedAtUtc,
        note: input.note,
      });

      const existing = this.state.idempotency[idemKey];
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new StoreError(
            422,
            'IDEMPOTENCY_PAYLOAD_MISMATCH',
            'Idempotency-Key was already used with a different report payload.',
          );
        }
        return {
          statusCode: existing.statusCode,
          body: { ...(existing.responseBody as { report: ConditionReport }), replayed: true },
        };
      }

      // Validate segment exists in published graph
      const graph = this.getGraphSnapshot();
      const segmentExists = graph.edges.some((e) => e.segmentId === input.segmentId);
      if (!segmentExists) {
        throw new StoreError(
          400,
          'INVALID_SEGMENT',
          `Segment ${input.segmentId} does not exist in the published corridor graph.`,
        );
      }

      const nowUtc = new Date().toISOString();
      const report: ConditionReport = {
        reportId: `rpt-${crypto.randomUUID().slice(0, 8)}`,
        memberId: input.actorId,
        memberDisplayLabel: input.actorDisplayLabel,
        segmentId: input.segmentId,
        category: input.category,
        observedAtUtc: input.observedAtUtc,
        note: input.note.trim(),
        state: 'pending',
        version: 1,
        linkedNoticeId: null,
        reviewerReason: null,
        createdAtUtc: nowUtc,
        updatedAtUtc: nowUtc,
      };

      const responseBody = { report, replayed: false };
      this.state.reports.push(report);
      this.state.idempotency[idemKey] = {
        key: input.idempotencyKey,
        actorId: input.actorId,
        endpoint: 'POST /api/v1/reports',
        payloadHash,
        statusCode: 201,
        responseBody,
        createdAtUtc: nowUtc,
      };
      this.flushStateAtomic(this.state);

      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'REPORT_SUBMITTED',
        resourceType: 'report',
        resourceId: report.reportId,
        previousState: null,
        newState: { segmentId: report.segmentId, category: report.category, state: report.state },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return { statusCode: 201, body: responseBody };
    });
  }

  async reviewReport(input: {
    idempotencyKey: string;
    reportId: string;
    expectedVersion: number;
    action: 'publish_notice' | 'link_notice' | 'dismiss';
    reason: string;
    noticeSummary?: string;
    expiresInHours?: number;
    existingNoticeId?: string;
    actorId: string;
    actorRole: Role;
    ipAddress: string;
    traceId: string;
  }): Promise<{
    statusCode: number;
    body: {
      report: ConditionReport;
      notice: CorridorNotice | null;
      conditionRevision: number;
      replayed: boolean;
    };
  }> {
    return this.withTransaction(() => {
      const idemKey = `review:${input.actorId}:${input.idempotencyKey}`;
      const payloadHash = stableHash({
        reportId: input.reportId,
        expectedVersion: input.expectedVersion,
        action: input.action,
        reason: input.reason,
        noticeSummary: input.noticeSummary ?? null,
        expiresInHours: input.expiresInHours ?? null,
        existingNoticeId: input.existingNoticeId ?? null,
      });

      const existing = this.state.idempotency[idemKey];
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new StoreError(
            422,
            'IDEMPOTENCY_PAYLOAD_MISMATCH',
            'Idempotency-Key was already used with a different review decision.',
          );
        }
        return {
          statusCode: existing.statusCode,
          body: {
            ...(existing.responseBody as {
              report: ConditionReport;
              notice: CorridorNotice | null;
              conditionRevision: number;
            }),
            replayed: true,
          },
        };
      }

      const report = this.state.reports.find((r) => r.reportId === input.reportId);
      if (!report) {
        throw new StoreError(404, 'REPORT_NOT_FOUND', `Report ${input.reportId} was not found.`);
      }

      if (report.version !== input.expectedVersion) {
        throw new StoreError(
          409,
          'VERSION_CONFLICT',
          `Report ${report.reportId} was already updated (expected version ${input.expectedVersion}, current version ${report.version}). Refresh the moderation queue before retrying.`,
          { currentVersion: report.version, currentState: report.state },
        );
      }

      if (report.state !== 'pending') {
        throw new StoreError(
          409,
          'REPORT_ALREADY_REVIEWED',
          `Report ${report.reportId} is already ${report.state} and cannot be reviewed again.`,
          { currentVersion: report.version, currentState: report.state },
        );
      }

      const prevSnapshot = {
        state: report.state,
        version: report.version,
        linkedNoticeId: report.linkedNoticeId,
      };
      const nowMs = Date.now();
      const nowUtc = new Date(nowMs).toISOString();
      let affectedNotice: CorridorNotice | null = null;

      if (input.action === 'publish_notice') {
        const hours = Math.max(1, Math.min(168, input.expiresInHours ?? 24));
        const todayMidnightMs = Date.parse(`${nowUtc.slice(0, 10)}T00:00:00.000Z`);
        const expiresAtUtc = new Date(
          Math.max(nowMs + hours * 60 * 60 * 1000, todayMidnightMs + 24 * 60 * 60 * 1000),
        ).toISOString();
        this.state.conditionRevision += 1;
        const categoryLabel = report.category.replace(/_/g, ' ');
        affectedNotice = {
          noticeId: `notice-${crypto.randomUUID().slice(0, 8)}`,
          segmentId: report.segmentId,
          category: report.category,
          summary: (
            input.noticeSummary?.trim() ||
            `Verified ${categoryLabel} advisory on ${report.segmentId}.`
          ).slice(0, 240),
          activeFromUtc: new Date(todayMidnightMs).toISOString(),
          expiresAtUtc,
          status: 'active',
          createdAtUtc: nowUtc,
          updatedAtUtc: nowUtc,
          conditionRevision: this.state.conditionRevision,
          linkedReportCount: 1,
        };
        this.state.notices.push(affectedNotice);
        report.state = 'linked';
        report.linkedNoticeId = affectedNotice.noticeId;
      } else if (input.action === 'link_notice') {
        const target = this.state.notices.find(
          (n) =>
            n.noticeId === input.existingNoticeId &&
            n.status === 'active' &&
            Date.parse(n.expiresAtUtc) > nowMs,
        );
        if (!target) {
          throw new StoreError(
            404,
            'NOTICE_NOT_FOUND',
            'Target active notice for duplicate linking was not found.',
          );
        }
        if (target.segmentId !== report.segmentId) {
          throw new StoreError(
            400,
            'SEGMENT_MISMATCH',
            'A duplicate report can only be linked to an active notice on the same segment.',
          );
        }
        target.linkedReportCount += 1;
        target.updatedAtUtc = nowUtc;
        affectedNotice = target;
        report.state = 'linked';
        report.linkedNoticeId = target.noticeId;
      } else {
        report.state = 'dismissed';
      }

      report.version += 1;
      report.reviewerReason = input.reason.trim();
      report.updatedAtUtc = nowUtc;

      const responseBody = {
        report: { ...report },
        notice: affectedNotice ? { ...affectedNotice } : null,
        conditionRevision: this.state.conditionRevision,
        replayed: false,
      };

      this.state.idempotency[idemKey] = {
        key: input.idempotencyKey,
        actorId: input.actorId,
        endpoint: `POST /api/v1/reviews/${input.reportId}`,
        payloadHash,
        statusCode: 200,
        responseBody,
        createdAtUtc: nowUtc,
      };

      this.flushStateAtomic(this.state);

      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: `REVIEW_${input.action.toUpperCase()}`,
        resourceType: 'report',
        resourceId: report.reportId,
        previousState: prevSnapshot,
        newState: {
          state: report.state,
          version: report.version,
          linkedNoticeId: report.linkedNoticeId,
          conditionRevision: this.state.conditionRevision,
        },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return { statusCode: 200, body: responseBody };
    });
  }

  async withdrawNotice(input: {
    idempotencyKey: string;
    noticeId: string;
    reason: string;
    actorId: string;
    actorRole: Role;
    ipAddress: string;
    traceId: string;
  }): Promise<{
    statusCode: number;
    body: { notice: CorridorNotice; conditionRevision: number; replayed: boolean };
  }> {
    return this.withTransaction(() => {
      const idemKey = `withdraw:${input.actorId}:${input.idempotencyKey}`;
      const payloadHash = stableHash({
        noticeId: input.noticeId,
        reason: input.reason,
      });

      const existing = this.state.idempotency[idemKey];
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new StoreError(
            422,
            'IDEMPOTENCY_PAYLOAD_MISMATCH',
            'Idempotency-Key was already used with a different notice withdrawal payload.',
          );
        }
        return {
          statusCode: existing.statusCode,
          body: {
            ...(existing.responseBody as { notice: CorridorNotice; conditionRevision: number }),
            replayed: true,
          },
        };
      }

      const notice = this.state.notices.find((n) => n.noticeId === input.noticeId);
      if (!notice) {
        throw new StoreError(404, 'NOTICE_NOT_FOUND', `Notice ${input.noticeId} was not found.`);
      }
      if (notice.status === 'withdrawn') {
        throw new StoreError(
          409,
          'NOTICE_ALREADY_WITHDRAWN',
          `Notice ${input.noticeId} has already been resolved/withdrawn.`,
        );
      }

      const nowUtc = new Date().toISOString();
      const prevStatus = notice.status;
      notice.status = 'withdrawn';
      notice.updatedAtUtc = nowUtc;
      this.state.conditionRevision += 1;
      notice.conditionRevision = this.state.conditionRevision;

      // Mark linked reports resolved
      for (const r of this.state.reports) {
        if (r.linkedNoticeId === notice.noticeId && r.state === 'linked') {
          r.state = 'resolved';
          r.version += 1;
          r.reviewerReason = `Resolved: ${input.reason.trim()}`;
          r.updatedAtUtc = nowUtc;
        }
      }

      const responseBody = {
        notice: { ...notice },
        conditionRevision: this.state.conditionRevision,
        replayed: false,
      };

      this.state.idempotency[idemKey] = {
        key: input.idempotencyKey,
        actorId: input.actorId,
        endpoint: `POST /api/v1/notices/${input.noticeId}/withdraw`,
        payloadHash,
        statusCode: 200,
        responseBody,
        createdAtUtc: nowUtc,
      };
      this.flushStateAtomic(this.state);

      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'NOTICE_WITHDRAWN',
        resourceType: 'notice',
        resourceId: notice.noticeId,
        previousState: { status: prevStatus },
        newState: {
          status: notice.status,
          conditionRevision: this.state.conditionRevision,
          reason: input.reason.trim(),
        },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return { statusCode: 200, body: responseBody };
    });
  }

  async recordHandoffAttempt(input: {
    providerId: 'uber' | 'ola' | 'rapido';
    pickupId: string;
    actorId: string;
    actorRole: Role;
    ipAddress: string;
    traceId: string;
  }): Promise<{ recordedAtUtc: string; attemptCount: number }> {
    return this.withTransaction(() => {
      const nowUtc = new Date().toISOString();
      this.state.handoffCount += 1;
      this.flushStateAtomic(this.state);

      // Privacy rule (Guide §9): never log precise coordinates or provider URLs
      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'RIDE_HANDOFF_ATTEMPT',
        resourceType: 'ride_handoff',
        resourceId: input.pickupId,
        previousState: null,
        newState: { providerId: input.providerId },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return {
        recordedAtUtc: nowUtc,
        attemptCount: this.state.handoffCount,
      };
    });
  }

  // --- Post-Trip Area Safety Ratings ---
  getAreaRatings(zoneId?: string): AreaSafetyRating[] {
    return this.state.ratings
      .filter((r) => !zoneId || r.zoneId === zoneId)
      .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc));
  }

  async submitAreaRating(input: {
    idempotencyKey: string;
    actorId: string;
    actorRole: Role;
    actorDisplayLabel: string;
    zoneId: string;
    segmentId: string | null;
    stars: number;
    lightingStars: number;
    residentialPresence: 'strong_guards' | 'moderate_activity' | 'isolated';
    gatheringObserved: boolean;
    comment: string;
    ipAddress: string;
    traceId: string;
  }): Promise<{
    statusCode: number;
    body: { rating: AreaSafetyRating; conditionRevision: number; replayed: boolean };
  }> {
    return this.withTransaction(() => {
      const idemKey = `rating:${input.actorId}:${input.idempotencyKey}`;
      const payloadHash = stableHash({
        zoneId: input.zoneId,
        segmentId: input.segmentId,
        stars: input.stars,
        lightingStars: input.lightingStars,
        residentialPresence: input.residentialPresence,
        gatheringObserved: input.gatheringObserved,
        comment: input.comment,
      });

      const existing = this.state.idempotency[idemKey];
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new StoreError(
            422,
            'IDEMPOTENCY_PAYLOAD_MISMATCH',
            'Idempotency-Key was already used with a different area rating payload.',
          );
        }
        return {
          statusCode: existing.statusCode,
          body: {
            ...(existing.responseBody as { rating: AreaSafetyRating; conditionRevision: number }),
            replayed: true,
          },
        };
      }

      const nowUtc = new Date().toISOString();
      const rating: AreaSafetyRating = {
        ratingId: `rat-${crypto.randomUUID().slice(0, 8)}`,
        zoneId: input.zoneId,
        segmentId: input.segmentId,
        memberId: input.actorId,
        memberDisplayLabel: input.actorDisplayLabel,
        stars: input.stars,
        lightingStars: input.lightingStars,
        residentialPresence: input.residentialPresence,
        gatheringObserved: input.gatheringObserved,
        comment: input.comment.trim().slice(0, 320),
        createdAtUtc: nowUtc,
      };

      this.state.ratings.unshift(rating);
      this.state.conditionRevision += 1;

      const responseBody = {
        rating,
        conditionRevision: this.state.conditionRevision,
        replayed: false,
      };
      this.state.idempotency[idemKey] = {
        key: input.idempotencyKey,
        actorId: input.actorId,
        endpoint: 'POST /api/v1/ratings',
        payloadHash,
        statusCode: 201,
        responseBody,
        createdAtUtc: nowUtc,
      };
      this.flushStateAtomic(this.state);

      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'AREA_RATING_SUBMITTED',
        resourceType: 'rating',
        resourceId: rating.ratingId,
        previousState: null,
        newState: { zoneId: rating.zoneId, stars: rating.stars, gatheringObserved: rating.gatheringObserved },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return { statusCode: 201, body: responseBody };
    });
  }

  // --- Mishap & Vicinity Alert Upload (Creates Live Geo-Pinned Alert) ---
  getMishapReports(): MishapReport[] {
    return [...this.state.mishaps].sort(
      (a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc),
    );
  }

  async submitMishapReport(input: {
    idempotencyKey: string;
    actorId: string;
    actorRole: Role;
    actorDisplayLabel: string;
    zoneId: string;
    segmentId: string | null;
    category: IncidentPinCategory;
    severity: 'advisory' | 'high_alert' | 'critical';
    title: string;
    description: string;
    position: LatLng;
    occurredAtUtc: string;
    activeHoursNote: string;
    attachmentName: string | null;
    attachmentMime: string | null;
    attachmentSizeBytes: number | null;
    ipAddress: string;
    traceId: string;
  }): Promise<{
    statusCode: number;
    body: {
      mishap: MishapReport;
      pin: GeoIncidentPin;
      conditionRevision: number;
      replayed: boolean;
    };
  }> {
    return this.withTransaction(() => {
      const idemKey = `mishap:${input.actorId}:${input.idempotencyKey}`;
      const payloadHash = stableHash({
        zoneId: input.zoneId,
        segmentId: input.segmentId,
        category: input.category,
        severity: input.severity,
        title: input.title,
        description: input.description,
        position: input.position,
        occurredAtUtc: input.occurredAtUtc,
        activeHoursNote: input.activeHoursNote,
        attachmentName: input.attachmentName,
      });

      const existing = this.state.idempotency[idemKey];
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new StoreError(
            422,
            'IDEMPOTENCY_PAYLOAD_MISMATCH',
            'Idempotency-Key was already used with a different mishap report.',
          );
        }
        return {
          statusCode: existing.statusCode,
          body: {
            ...(existing.responseBody as {
              mishap: MishapReport;
              pin: GeoIncidentPin;
              conditionRevision: number;
            }),
            replayed: true,
          },
        };
      }

      const nowUtc = new Date().toISOString();
      const mishap: MishapReport = {
        mishapId: `msh-${crypto.randomUUID().slice(0, 8)}`,
        memberId: input.actorId,
        memberDisplayLabel: input.actorDisplayLabel,
        zoneId: input.zoneId,
        segmentId: input.segmentId,
        category: input.category,
        severity: input.severity,
        title: input.title.trim().slice(0, 120),
        description: input.description.trim().slice(0, 500),
        position: input.position,
        occurredAtUtc: input.occurredAtUtc,
        attachmentName: input.attachmentName,
        attachmentMime: input.attachmentMime,
        attachmentSizeBytes: input.attachmentSizeBytes,
        createdAtUtc: nowUtc,
      };

      const pin: GeoIncidentPin = {
        pinId: `pin-${mishap.mishapId}`,
        zoneId: mishap.zoneId,
        segmentId: mishap.segmentId,
        category: mishap.category,
        severity: mishap.severity,
        title: mishap.title,
        description: mishap.description,
        position: mishap.position,
        activeHoursNote: input.activeHoursNote.trim().slice(0, 60) || 'Recent report',
        source: 'community_mishap',
        hasEvidenceAttachment: Boolean(mishap.attachmentName),
        reportedAtUtc: nowUtc,
      };

      this.state.mishaps.unshift(mishap);
      this.state.extraIncidentPins.unshift(pin);
      this.state.conditionRevision += 1;

      const responseBody = {
        mishap,
        pin,
        conditionRevision: this.state.conditionRevision,
        replayed: false,
      };

      this.state.idempotency[idemKey] = {
        key: input.idempotencyKey,
        actorId: input.actorId,
        endpoint: 'POST /api/v1/mishaps',
        payloadHash,
        statusCode: 201,
        responseBody,
        createdAtUtc: nowUtc,
      };
      this.flushStateAtomic(this.state);

      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'MISHAP_UPLOADED',
        resourceType: 'mishap',
        resourceId: mishap.mishapId,
        previousState: null,
        newState: {
          zoneId: mishap.zoneId,
          category: mishap.category,
          severity: mishap.severity,
          hasAttachment: Boolean(mishap.attachmentName),
        },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return { statusCode: 201, body: responseBody };
    });
  }

  // --- News Safety Briefs ---
  getNewsSafetyBriefs(): NewsSafetyBrief[] {
    return [...this.state.newsBriefs].sort(
      (a, b) => Date.parse(b.fetchedAtUtc) - Date.parse(a.fetchedAtUtc),
    );
  }

  async saveNewsSafetyBrief(brief: NewsSafetyBrief): Promise<NewsSafetyBrief> {
    return this.withTransaction(() => {
      // Replace previous brief for same zoneId if present so newest grounded check governs score
      this.state.newsBriefs = [
        brief,
        ...this.state.newsBriefs.filter(
          (b) => !(brief.zoneId && b.zoneId === brief.zoneId),
        ),
      ].slice(0, 12);
      this.state.conditionRevision += 1;
      this.flushStateAtomic(this.state);
      return brief;
    });
  }

  // --- Live SafeWalk Journey Monitoring & Auto-SOS ---
  getTripsForMember(memberId: string): LiveTripSession[] {
    return this.state.liveTrips
      .filter((t) => t.memberId === memberId)
      .sort((a, b) => Date.parse(b.startedAtUtc) - Date.parse(a.startedAtUtc))
      .slice(0, 10);
  }

  getRecentSosEvents(memberId?: string): SosEvent[] {
    const items = memberId
      ? this.state.sosEvents.filter((s) => s.memberId === memberId)
      : this.state.sosEvents;
    return [...items]
      .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc))
      .slice(0, 20);
  }

  async startLiveTrip(input: {
    idempotencyKey: string;
    actorId: string;
    actorRole: Role;
    originLabel: string;
    destinationLabel: string;
    zoneId: string;
    routeGeometry: LatLng[];
    emergencyContactName: string;
    emergencyContactMaskedPhone: string;
    microphoneEnabled: boolean;
    voiceTriggerPhrase: string;
    ipAddress: string;
    traceId: string;
  }): Promise<{ statusCode: number; body: { trip: LiveTripSession; replayed: boolean } }> {
    return this.withTransaction(() => {
      const idemKey = `trip-start:${input.actorId}:${input.idempotencyKey}`;
      const payloadHash = stableHash({
        originLabel: input.originLabel,
        destinationLabel: input.destinationLabel,
        zoneId: input.zoneId,
        emergencyContactName: input.emergencyContactName,
        routeGeometry: input.routeGeometry,
        microphoneEnabled: input.microphoneEnabled,
        voiceTriggerPhrase: input.voiceTriggerPhrase,
      });

      const existing = this.state.idempotency[idemKey];
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new StoreError(
            422,
            'IDEMPOTENCY_PAYLOAD_MISMATCH',
            'Idempotency-Key was already used for another live trip.',
          );
        }
        return {
          statusCode: existing.statusCode,
          body: { ...(existing.responseBody as { trip: LiveTripSession }), replayed: true },
        };
      }

      const nowUtc = new Date().toISOString();
      const startPos = input.routeGeometry[0] ?? { lat: 12.8232, lng: 80.0442 };
      const trip: LiveTripSession = {
        tripId: `trip-${crypto.randomUUID().slice(0, 8)}`,
        memberId: input.actorId,
        originLabel: input.originLabel,
        destinationLabel: input.destinationLabel,
        zoneId: input.zoneId,
        routeGeometry: input.routeGeometry,
        emergencyContactName: input.emergencyContactName.trim(),
        emergencyContactMaskedPhone: input.emergencyContactMaskedPhone,
        microphoneEnabled: input.microphoneEnabled,
        voiceTriggerPhrase: input.voiceTriggerPhrase.trim() || 'help me now',
        status: 'active',
        startedAtUtc: nowUtc,
        lastHeartbeatUtc: nowUtc,
        completedAtUtc: null,
        currentPosition: startPos,
        offRouteMetres: '0.0',
        stationarySeconds: 0,
        anomalyReason: null,
        sosEventId: null,
        checkpointsCount: 1,
      };

      this.state.liveTrips.unshift(trip);
      const responseBody = { trip, replayed: false };
      this.state.idempotency[idemKey] = {
        key: input.idempotencyKey,
        actorId: input.actorId,
        endpoint: 'POST /api/v1/trips/start',
        payloadHash,
        statusCode: 201,
        responseBody,
        createdAtUtc: nowUtc,
      };
      this.flushStateAtomic(this.state);

      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'LIVE_TRIP_STARTED',
        resourceType: 'live_trip',
        resourceId: trip.tripId,
        previousState: null,
        newState: {
          zoneId: trip.zoneId,
          microphoneEnabled: trip.microphoneEnabled,
          status: trip.status,
        },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return { statusCode: 201, body: responseBody };
    });
  }

  async recordTripTelemetry(input: {
    tripId: string;
    actorId: string;
    actorRole: Role;
    position: LatLng;
    stationarySeconds: number;
    ipAddress: string;
    traceId: string;
  }): Promise<{
    trip: LiveTripSession;
    anomaly: 'none' | 'wrong_turn' | 'prolonged_stop';
    reason: string | null;
  }> {
    return this.withTransaction(() => {
      const trip = this.state.liveTrips.find(
        (t) => t.tripId === input.tripId && t.memberId === input.actorId,
      );
      if (!trip) {
        throw new StoreError(404, 'TRIP_NOT_FOUND', 'Live trip session not found.');
      }
      if (trip.status === 'reached_safe') {
        throw new StoreError(409, 'TRIP_ALREADY_COMPLETED', 'This trip is already marked safe.');
      }

      const evalRes = evaluateTripAnomaly({
        point: input.position,
        routeGeometry: trip.routeGeometry,
        stationarySeconds: input.stationarySeconds,
      });

      const nowUtc = new Date().toISOString();
      trip.currentPosition = input.position;
      trip.offRouteMetres = evalRes.offRouteMetres;
      trip.stationarySeconds = input.stationarySeconds;
      trip.lastHeartbeatUtc = nowUtc;
      trip.checkpointsCount += 1;

      if (evalRes.anomaly !== 'none' && trip.status !== 'sos_triggered') {
        trip.status = 'warning_countdown';
        trip.anomalyReason = evalRes.reason;
      } else if (evalRes.anomaly === 'none' && trip.status === 'warning_countdown') {
        trip.status = 'active';
        trip.anomalyReason = null;
      }

      this.flushStateAtomic(this.state);
      return {
        trip: { ...trip },
        anomaly: evalRes.anomaly,
        reason: evalRes.reason,
      };
    });
  }

  async completeLiveTripSafe(input: {
    tripId: string;
    actorId: string;
    actorRole: Role;
    ipAddress: string;
    traceId: string;
  }): Promise<LiveTripSession> {
    return this.withTransaction(() => {
      const trip = this.state.liveTrips.find(
        (t) => t.tripId === input.tripId && t.memberId === input.actorId,
      );
      if (!trip) {
        throw new StoreError(404, 'TRIP_NOT_FOUND', 'Live trip session not found.');
      }
      if (trip.status === 'reached_safe') {
        return { ...trip };
      }
      const nowUtc = new Date().toISOString();
      const prevStatus = trip.status;
      trip.status = 'reached_safe';
      trip.completedAtUtc = nowUtc;
      trip.anomalyReason = null;
      this.flushStateAtomic(this.state);

      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'LIVE_TRIP_REACHED_SAFE',
        resourceType: 'live_trip',
        resourceId: trip.tripId,
        previousState: { status: prevStatus },
        newState: { status: trip.status, checkpointsCount: trip.checkpointsCount },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return { ...trip };
    });
  }

  async triggerSosEvent(input: {
    idempotencyKey: string;
    actorId: string;
    actorRole: Role;
    tripId: string | null;
    triggerType: 'wrong_turn_auto' | 'prolonged_stop_auto' | 'voice_command' | 'manual_sos';
    position: LatLng;
    zoneId: string;
    detail: string;
    ipAddress: string;
    traceId: string;
  }): Promise<{
    statusCode: number;
    body: {
      sos: SosEvent;
      notifiedResponders: MarketplaceResponder[];
      replayed: boolean;
    };
  }> {
    return this.withTransaction(() => {
      const idemKey = `sos:${input.actorId}:${input.idempotencyKey}`;
      const payloadHash = stableHash({
        tripId: input.tripId,
        triggerType: input.triggerType,
        position: input.position,
        zoneId: input.zoneId,
        detail: input.detail,
      });

      const existing = this.state.idempotency[idemKey];
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new StoreError(
            422,
            'IDEMPOTENCY_PAYLOAD_MISMATCH',
            'Idempotency-Key was already used with a different SOS event.',
          );
        }
        return {
          statusCode: existing.statusCode,
          body: {
            ...(existing.responseBody as {
              sos: SosEvent;
              notifiedResponders: MarketplaceResponder[];
            }),
            replayed: true,
          },
        };
      }

      const nowUtc = new Date().toISOString();
      const matchingResponders = this.state.marketplaceResponders
        .filter((r) => r.availableNow && (r.zoneId === input.zoneId || r.tier === 'police'))
        .slice(0, 3);

      let linkedTrip: LiveTripSession | undefined;
      if (input.tripId) {
        linkedTrip = this.state.liveTrips.find(
          (t) => t.tripId === input.tripId && t.memberId === input.actorId,
        );
        if (!linkedTrip) {
          throw new StoreError(404, 'TRIP_NOT_FOUND', 'Linked live journey session not found.');
        }
        if (linkedTrip.status === 'reached_safe') {
          throw new StoreError(409, 'TRIP_ALREADY_COMPLETED', 'Completed live trip cannot be re-opened with SOS.');
        }
      }

      const sos: SosEvent = {
        sosId: `sos-${crypto.randomUUID().slice(0, 8)}`,
        tripId: linkedTrip ? linkedTrip.tripId : null,
        memberId: input.actorId,
        triggerType: input.triggerType,
        position: input.position,
        zoneId: input.zoneId,
        detail: input.detail.trim().slice(0, 300),
        dispatchedResponderIds: matchingResponders.map((r) => r.responderId),
        createdAtUtc: nowUtc,
      };

      this.state.sosEvents.unshift(sos);

      if (linkedTrip) {
        linkedTrip.status = 'sos_triggered';
        linkedTrip.sosEventId = sos.sosId;
        linkedTrip.anomalyReason = sos.detail;
      }

      // Create automatic marketplace dispatches for nearest police/transit/shopkeeper responders
      for (const resp of matchingResponders) {
        this.state.marketplaceDispatches.unshift({
          dispatchId: `dsp-${crypto.randomUUID().slice(0, 8)}`,
          responderId: resp.responderId,
          responderName: resp.name,
          tier: resp.tier,
          requesterId: input.actorId,
          zoneId: input.zoneId,
          urgency: 'urgent_sos',
          note: `Auto-SOS (${input.triggerType}): ${sos.detail}`,
          status: 'acknowledged',
          etaMinutes: resp.responseEtaMinutes,
          createdAtUtc: nowUtc,
        });
      }

      const responseBody = {
        sos,
        notifiedResponders: matchingResponders,
        replayed: false,
      };
      this.state.idempotency[idemKey] = {
        key: input.idempotencyKey,
        actorId: input.actorId,
        endpoint: 'POST /api/v1/sos',
        payloadHash,
        statusCode: 201,
        responseBody,
        createdAtUtc: nowUtc,
      };
      this.flushStateAtomic(this.state);

      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'SOS_TRIGGERED',
        resourceType: 'sos',
        resourceId: sos.sosId,
        previousState: null,
        newState: {
          triggerType: sos.triggerType,
          zoneId: sos.zoneId,
          responderCount: matchingResponders.length,
        },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return { statusCode: 201, body: responseBody };
    });
  }

  // --- Emergency Response Marketplace (Police, Transit Security & Nearby Shopkeepers) ---
  getMarketplaceSnapshot(): {
    responders: MarketplaceResponder[];
    dispatches: MarketplaceDispatch[];
  } {
    return {
      responders: [...this.state.marketplaceResponders],
      dispatches: [...this.state.marketplaceDispatches].slice(0, 20),
    };
  }

  async dispatchMarketplaceResponder(input: {
    idempotencyKey: string;
    actorId: string;
    actorRole: Role;
    responderId: string;
    urgency: 'safe_haven_checkin' | 'escort_request' | 'urgent_sos';
    note: string;
    ipAddress: string;
    traceId: string;
  }): Promise<{ statusCode: number; body: { dispatch: MarketplaceDispatch; replayed: boolean } }> {
    return this.withTransaction(() => {
      const idemKey = `dispatch:${input.actorId}:${input.idempotencyKey}`;
      const payloadHash = stableHash({
        responderId: input.responderId,
        urgency: input.urgency,
        note: input.note,
      });

      const existing = this.state.idempotency[idemKey];
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new StoreError(
            422,
            'IDEMPOTENCY_PAYLOAD_MISMATCH',
            'Idempotency-Key was already used for another responder request.',
          );
        }
        return {
          statusCode: existing.statusCode,
          body: {
            ...(existing.responseBody as { dispatch: MarketplaceDispatch }),
            replayed: true,
          },
        };
      }

      const responder = this.state.marketplaceResponders.find(
        (r) => r.responderId === input.responderId,
      );
      if (!responder) {
        throw new StoreError(404, 'RESPONDER_NOT_FOUND', 'Selected marketplace responder not found.');
      }

      const nowUtc = new Date().toISOString();
      const dispatch: MarketplaceDispatch = {
        dispatchId: `dsp-${crypto.randomUUID().slice(0, 8)}`,
        responderId: responder.responderId,
        responderName: responder.name,
        tier: responder.tier,
        requesterId: input.actorId,
        zoneId: responder.zoneId,
        urgency: input.urgency,
        note: input.note.trim().slice(0, 280),
        status: 'acknowledged',
        etaMinutes: responder.responseEtaMinutes,
        createdAtUtc: nowUtc,
      };

      this.state.marketplaceDispatches.unshift(dispatch);
      const responseBody = { dispatch, replayed: false };
      this.state.idempotency[idemKey] = {
        key: input.idempotencyKey,
        actorId: input.actorId,
        endpoint: 'POST /api/v1/marketplace/dispatch',
        payloadHash,
        statusCode: 201,
        responseBody,
        createdAtUtc: nowUtc,
      };
      this.flushStateAtomic(this.state);

      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'MARKETPLACE_DISPATCH',
        resourceType: 'marketplace_dispatch',
        resourceId: dispatch.dispatchId,
        previousState: null,
        newState: { responderId: responder.responderId, tier: responder.tier, urgency: dispatch.urgency },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return { statusCode: 201, body: responseBody };
    });
  }

  async enrollMarketplaceResponder(input: {
    idempotencyKey: string;
    actorId: string;
    actorRole: Role;
    tier: ResponderTier;
    zoneId: string;
    zoneName: string;
    name: string;
    roleTitle: string;
    openHours: string;
    phoneDisplay: string;
    capabilities: string[];
    position: LatLng;
    ipAddress: string;
    traceId: string;
  }): Promise<{ statusCode: number; body: { responder: MarketplaceResponder; replayed: boolean } }> {
    return this.withTransaction(() => {
      const idemKey = `enroll:${input.actorId}:${input.idempotencyKey}`;
      const payloadHash = stableHash({
        tier: input.tier,
        zoneId: input.zoneId,
        name: input.name,
        roleTitle: input.roleTitle,
        openHours: input.openHours,
        phoneDisplay: input.phoneDisplay,
        capabilities: input.capabilities,
        position: input.position,
      });

      const existing = this.state.idempotency[idemKey];
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new StoreError(422, 'IDEMPOTENCY_PAYLOAD_MISMATCH', 'Duplicate Idempotency-Key with mismatched enrollment.');
        }
        return {
          statusCode: existing.statusCode,
          body: { ...(existing.responseBody as { responder: MarketplaceResponder }), replayed: true },
        };
      }

      const nowUtc = new Date().toISOString();
      const digitsOnly = input.phoneDisplay.replace(/[^+\d]/g, '') || '112';
      const moderatorVerified = input.actorRole === 'moderator';
      const responder: MarketplaceResponder = {
        responderId: `resp-${crypto.randomUUID().slice(0, 8)}`,
        tier: input.tier,
        zoneId: input.zoneId,
        zoneName: input.zoneName,
        name: input.name.trim().slice(0, 100),
        tamilName: input.name.trim().slice(0, 100),
        roleTitle: input.roleTitle.trim().slice(0, 80),
        position: input.position,
        openHours: input.openHours.trim().slice(0, 60),
        responseEtaMinutes: input.tier === 'shopkeeper_guard' ? 1 : 3,
        phoneDisplay: input.phoneDisplay.trim().slice(0, 40),
        phoneDial: digitsOnly,
        capabilities: input.capabilities.slice(0, 4),
        verifiedBadge: moderatorVerified
          ? 'Moderator Verified Safe-Haven'
          : 'Community Nominated · Pending Field Verification',
        availableNow: moderatorVerified,
        isSyntheticPilot: true,
      };

      this.state.marketplaceResponders.push(responder);
      const responseBody = { responder, replayed: false };
      this.state.idempotency[idemKey] = {
        key: input.idempotencyKey,
        actorId: input.actorId,
        endpoint: 'POST /api/v1/marketplace/responders',
        payloadHash,
        statusCode: 201,
        responseBody,
        createdAtUtc: nowUtc,
      };
      this.flushStateAtomic(this.state);

      this.appendAudit({
        auditId: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'MARKETPLACE_RESPONDER_ENROLLED',
        resourceType: 'marketplace_dispatch',
        resourceId: responder.responderId,
        previousState: null,
        newState: { tier: responder.tier, zoneId: responder.zoneId, name: responder.name },
        timestampUtc: nowUtc,
        ipAddress: input.ipAddress,
        traceId: input.traceId,
      });

      return { statusCode: 201, body: responseBody };
    });
  }
}

