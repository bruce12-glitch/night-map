import type {
  ApiError,
  AreaSafetyRating,
  AuditEvent,
  ConditionReport,
  CorridorNotice,
  GeoIncidentPin,
  GraphNode,
  GraphSnapshot,
  HelpPoint,
  IncidentPinCategory,
  LatLng,
  LiveTripSession,
  MarketplaceDispatch,
  MarketplaceResponder,
  MishapReport,
  NewsSafetyBrief,
  ReportCategory,
  ResponderTier,
  RouteSearchRequest,
  RouteSearchResponse,
  SosEvent,
} from '../domain/types';

export interface SessionInfo {
  token: string | null;
  memberId: string | null;
  displayLabel: string;
  role: 'anonymous' | 'student' | 'moderator';
  personaId: string;
}

export interface DemoPersonaDto {
  id: string;
  memberId: string;
  displayLabel: string;
  role: 'student' | 'moderator';
  description: string;
}

export interface ModeratorQueueResponse {
  pendingReports: ConditionReport[];
  reviewedReports: ConditionReport[];
  notices: CorridorNotice[];
  oldestPendingAgeMinutes: number | null;
  conditionRevision: number;
  recentAuditEvents: AuditEvent[];
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, body: ApiError) {
    super(body.message || 'Request failed');
    this.status = status;
    this.code = body.code || 'REQUEST_FAILED';
    this.details = body.details;
  }
}

export function createUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function requestJson<T>(
  url: string,
  options: RequestInit & { token?: string | null; idempotencyKey?: string } = {},
): Promise<T> {
  const { token, idempotencyKey, headers, ...rest } = options;
  const mergedHeaders = new Headers(headers);
  if (!mergedHeaders.has('Content-Type') && rest.body) {
    mergedHeaders.set('Content-Type', 'application/json');
  }
  if (token) {
    mergedHeaders.set('Authorization', `Bearer ${token}`);
  }
  if (idempotencyKey) {
    mergedHeaders.set('Idempotency-Key', idempotencyKey);
  }

  const res = await fetch(url, {
    ...rest,
    headers: mergedHeaders,
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { code: 'INVALID_JSON', message: text };
    }
  }

  if (!res.ok) {
    const errBody = (parsed as ApiError) ?? {
      code: `HTTP_${res.status}`,
      message: `Server returned status ${res.status}`,
    };
    throw new ApiClientError(res.status, errBody);
  }

  return parsed as T;
}

export type TransitPlace = {
  id: string;
  feed: 'mtc' | 'suburban' | 'cmrl';
  kind: 'station' | 'entrance' | 'bus_stop';
  name: string;
  description: string;
  code: string;
  parentId: string | null;
  lat: number;
  lng: number;
  pilotArea: string | null;
  metresFromReferenceStation: number | null;
};

export const api = {
  searchTransit(filters: {
    q?: string;
    area?: 'Tambaram' | 'Guindy' | 'Velachery';
    feed?: TransitPlace['feed'];
    kind?: TransitPlace['kind'];
    limit?: number;
  }, signal?: AbortSignal): Promise<{
    metadata: Record<string, string>;
    hasMore: boolean;
    places: TransitPlace[];
  }> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined) params.set(key, String(value));
    }
    return requestJson('/api/v1/transit/stops?' + params.toString(), {signal});
  },

  getPersonas(): Promise<{ personas: DemoPersonaDto[] }> {
    return requestJson('/api/v1/personas');
  },

  createSession(personaId: string): Promise<{
    token: string;
    principal: {
      memberId: string;
      displayLabel: string;
      role: 'student' | 'moderator';
    };
  }> {
    return requestJson('/api/v1/session', {
      method: 'POST',
      body: JSON.stringify({ personaId }),
    });
  },

  getGraph(
    gateClosingPreset?: '20:05' | '20:15',
    signal?: AbortSignal,
  ): Promise<{ graph: GraphSnapshot; activeNotices: CorridorNotice[] }> {
    const qs = gateClosingPreset ? `?gateClosingPreset=${encodeURIComponent(gateClosingPreset)}` : '';
    return requestJson(`/api/v1/graph${qs}`, { signal });
  },

  searchPlaces(q: string, signal?: AbortSignal): Promise<{ places: GraphNode[]; graphRevision: number }> {
    return requestJson(`/api/v1/places?q=${encodeURIComponent(q)}`, { signal });
  },

  searchRoutes(
    payload: RouteSearchRequest,
    signal?: AbortSignal,
  ): Promise<RouteSearchResponse> {
    return requestJson('/api/v1/routes', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    });
  },

  getHelp(signal?: AbortSignal): Promise<{
    helpPoints: HelpPoint[];
    lastCheckedAtUtc: string;
    disclaimer: string;
  }> {
    return requestJson('/api/v1/help', { signal });
  },

  submitReport(
    payload: {
      segmentId: string;
      category: ReportCategory;
      observedAtUtc: string;
      note: string;
    },
    token: string,
    idempotencyKey: string,
  ): Promise<{ report: ConditionReport; replayed: boolean }> {
    return requestJson('/api/v1/reports', {
      method: 'POST',
      body: JSON.stringify(payload),
      token,
      idempotencyKey,
    });
  },

  getMyReports(token: string, signal?: AbortSignal): Promise<{ reports: ConditionReport[] }> {
    return requestJson('/api/v1/reports/mine', { token, signal });
  },

  getModerationQueue(token: string, signal?: AbortSignal): Promise<ModeratorQueueResponse> {
    return requestJson('/api/v1/reviews/queue', { token, signal });
  },

  reviewReport(
    reportId: string,
    payload: {
      expectedVersion: number;
      action: 'publish_notice' | 'link_notice' | 'dismiss';
      reason: string;
      noticeSummary?: string;
      expiresInHours?: number;
      existingNoticeId?: string;
    },
    token: string,
    idempotencyKey: string,
  ): Promise<{
    report: ConditionReport;
    notice: CorridorNotice | null;
    conditionRevision: number;
    replayed: boolean;
  }> {
    return requestJson(`/api/v1/reviews/${encodeURIComponent(reportId)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
      token,
      idempotencyKey,
    });
  },

  withdrawNotice(
    noticeId: string,
    reason: string,
    token: string,
    idempotencyKey: string,
  ): Promise<{
    notice: CorridorNotice;
    conditionRevision: number;
    replayed: boolean;
  }> {
    return requestJson(`/api/v1/notices/${encodeURIComponent(noticeId)}/withdraw`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
      token,
      idempotencyKey,
    });
  },

  recordHandoff(
    providerId: 'uber' | 'ola' | 'rapido',
    pickupId: string,
    token: string | null,
  ): Promise<{ recordedAtUtc: string; attemptCount: number }> {
    return requestJson('/api/v1/handoffs', {
      method: 'POST',
      body: JSON.stringify({ providerId, pickupId }),
      token,
    });
  },

  getAreaRatings(zoneId?: string, signal?: AbortSignal): Promise<{ ratings: AreaSafetyRating[] }> {
    const qs = zoneId ? `?zoneId=${encodeURIComponent(zoneId)}` : '';
    return requestJson(`/api/v1/ratings${qs}`, { signal });
  },

  submitAreaRating(
    payload: {
      zoneId: string;
      segmentId?: string | null;
      stars: number;
      lightingStars: number;
      residentialPresence: 'strong_guards' | 'moderate_activity' | 'isolated';
      gatheringObserved: boolean;
      comment: string;
    },
    token: string | null,
    idempotencyKey: string,
  ): Promise<{ rating: AreaSafetyRating; conditionRevision: number; replayed: boolean }> {
    return requestJson('/api/v1/ratings', {
      method: 'POST',
      body: JSON.stringify(payload),
      token,
      idempotencyKey,
    });
  },

  getMishaps(signal?: AbortSignal): Promise<{ mishaps: MishapReport[]; incidentPins: GeoIncidentPin[] }> {
    return requestJson('/api/v1/mishaps', { signal });
  },

  submitMishap(
    payload: {
      zoneId: string;
      segmentId?: string | null;
      category: IncidentPinCategory;
      severity: 'advisory' | 'high_alert' | 'critical';
      title: string;
      description: string;
      position: LatLng;
      occurredAtUtc: string;
      activeHoursNote?: string;
      attachmentName?: string | null;
      attachmentMime?: string | null;
      attachmentSizeBytes?: number | null;
    },
    token: string | null,
    idempotencyKey: string,
  ): Promise<{
    mishap: MishapReport;
    pin: GeoIncidentPin;
    conditionRevision: number;
    replayed: boolean;
  }> {
    return requestJson('/api/v1/mishaps', {
      method: 'POST',
      body: JSON.stringify(payload),
      token,
      idempotencyKey,
    });
  },

  getNewsSafetyBriefs(signal?: AbortSignal): Promise<{ briefs: NewsSafetyBrief[] }> {
    return requestJson('/api/v1/news-safety', { signal });
  },

  fetchNewsSafetyBrief(payload: {
    areaQuery: string;
    zoneId?: string | null;
  }): Promise<{ brief: NewsSafetyBrief }> {
    return requestJson('/api/v1/news-safety', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getMyTrips(
    token: string | null,
    signal?: AbortSignal,
  ): Promise<{ trips: LiveTripSession[]; recentSos: SosEvent[] }> {
    return requestJson('/api/v1/trips/mine', { token, signal });
  },

  startLiveTrip(
    payload: {
      originLabel: string;
      destinationLabel: string;
      zoneId: string;
      routeGeometry: LatLng[];
      emergencyContactName: string;
      emergencyContactPhone: string;
      microphoneEnabled: boolean;
      voiceTriggerPhrase: string;
    },
    token: string | null,
    idempotencyKey: string,
  ): Promise<{ trip: LiveTripSession; replayed: boolean }> {
    return requestJson('/api/v1/trips/start', {
      method: 'POST',
      body: JSON.stringify(payload),
      token,
      idempotencyKey,
    });
  },

  sendTripTelemetry(
    tripId: string,
    payload: { position: LatLng; stationarySeconds: number },
    token: string | null,
  ): Promise<{
    trip: LiveTripSession;
    anomaly: 'none' | 'wrong_turn' | 'prolonged_stop';
    reason: string | null;
  }> {
    return requestJson(`/api/v1/trips/${encodeURIComponent(tripId)}/telemetry`, {
      method: 'POST',
      body: JSON.stringify(payload),
      token,
    });
  },

  completeLiveTripSafe(tripId: string, token: string | null): Promise<{ trip: LiveTripSession }> {
    return requestJson(`/api/v1/trips/${encodeURIComponent(tripId)}/complete`, {
      method: 'POST',
      token,
    });
  },

  triggerSos(
    payload: {
      tripId?: string | null;
      triggerType: 'wrong_turn_auto' | 'prolonged_stop_auto' | 'voice_command' | 'manual_sos';
      position: LatLng;
      zoneId: string;
      detail: string;
    },
    token: string | null,
    idempotencyKey: string,
  ): Promise<{
    sos: SosEvent;
    notifiedResponders: MarketplaceResponder[];
    replayed: boolean;
  }> {
    return requestJson('/api/v1/sos', {
      method: 'POST',
      body: JSON.stringify(payload),
      token,
      idempotencyKey,
    });
  },

  getMarketplace(signal?: AbortSignal): Promise<{
    responders: MarketplaceResponder[];
    dispatches: MarketplaceDispatch[];
  }> {
    return requestJson('/api/v1/marketplace', { signal });
  },

  dispatchResponder(
    payload: {
      responderId: string;
      urgency: 'safe_haven_checkin' | 'escort_request' | 'urgent_sos';
      note: string;
    },
    token: string | null,
    idempotencyKey: string,
  ): Promise<{ dispatch: MarketplaceDispatch; replayed: boolean }> {
    return requestJson('/api/v1/marketplace/dispatch', {
      method: 'POST',
      body: JSON.stringify(payload),
      token,
      idempotencyKey,
    });
  },

  enrollResponder(
    payload: {
      tier: ResponderTier;
      zoneId: string;
      zoneName: string;
      name: string;
      roleTitle: string;
      openHours: string;
      phoneDisplay: string;
      capabilities: string[];
      position: LatLng;
    },
    token: string | null,
    idempotencyKey: string,
  ): Promise<{ responder: MarketplaceResponder; replayed: boolean }> {
    return requestJson('/api/v1/marketplace/responders', {
      method: 'POST',
      body: JSON.stringify(payload),
      token,
      idempotencyKey,
    });
  },
};

