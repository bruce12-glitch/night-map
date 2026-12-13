export type Role = 'anonymous' | 'student' | 'moderator';

export type ReportCategory =
  | 'lighting_fault'
  | 'obstruction'
  | 'damaged_path'
  | 'perceived_isolation';

export type ReportState = 'pending' | 'linked' | 'resolved' | 'dismissed';

export type NoticeStatus = 'active' | 'withdrawn';

export type AccessibilityStatus = 'step_free' | 'stairs' | 'unknown';

export type CoverageStatus = 'verified' | 'limited_info' | 'outside_coverage';

export type VehicleType = 'auto' | 'cab' | 'bike';

export type RoutePriorityMode =
  | 'safest_balanced'
  | 'residential_guarded'
  | 'police_hospital_access'
  | 'restaurants_dining'
  | 'shopping_commercial'
  | 'hotels_hospitality';

export type SafetyAnchorCategory =
  | 'police_station'
  | 'hospital_24x7'
  | 'residential_guard'
  | 'verified_shopkeeper'
  | 'transit_security';

export type IncidentPinCategory =
  | 'late_night_gathering'
  | 'news_reported_incident'
  | 'harassment_stalking'
  | 'theft_snatching'
  | 'unsafe_lighting'
  | 'medical_emergency'
  | 'other_mishap';

export type ResponderTier = 'police' | 'transit_security' | 'shopkeeper_guard';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface AccessWindow {
  /** Local Asia/Kolkata days 0=Sun..6=Sat */
  days: number[];
  /** HH:MM in Asia/Kolkata (e.g., "05:30") */
  openLocal: string;
  /** HH:MM in Asia/Kolkata (e.g., "20:15" or "02:00" for overnight) */
  closeLocal: string;
  source: string;
  verifiedAtUtc: string;
}

export interface ConfirmedClosure {
  id: string;
  startUtc: string;
  endUtc: string;
  reason: string;
  source: string;
}

/**
 * Safety & amenity telemetry attached to each surveyed pedestrian segment.
 * Supports multi-factor safety scoring (police, 24/7 hospitals, residential guards,
 * lighting, gathering risk) and preference routing (restaurants, shopping, hotels).
 */
export interface EdgeSafetyAttributes {
  policeStationsNearby: number;
  /** Nearest police station distance in metres (Decimal string) */
  nearestPoliceMetres: string;
  hospitals24x7Nearby: number;
  /** Nearest 24/7 hospital distance in metres (Decimal string) */
  nearestHospitalMetres: string;
  /** Occupied residential societies & apartment gates with night security guards */
  residentialSocietiesWithGuards: number;
  /** Open late-night shops, pharmacies, or enrolled Safe-Haven shopkeepers */
  openLateShopsCount: number;
  restaurantsCount: number;
  shoppingCentersCount: number;
  hotelsCount: number;
  /** Street lighting baseline index 0–100 */
  lightingIndex: number;
  /** Geographically pinned late-night loitering / drinking risk flag */
  lateNightGatheringRisk: boolean;
  /** Baseline news incident penalty 0–25 before live Gemini news lookup */
  newsRiskBaseline: number;
}

export interface SafetyAnchorPoint {
  id: string;
  zoneId: string;
  zoneName: string;
  category: SafetyAnchorCategory;
  label: string;
  tamilLabel: string;
  position: LatLng;
  openHours: string;
  phoneDisplay: string;
  phoneDial: string;
  detail: string;
  isSyntheticPilot: boolean;
}

export interface GeoIncidentPin {
  pinId: string;
  zoneId: string;
  segmentId: string | null;
  category: IncidentPinCategory;
  severity: 'advisory' | 'high_alert' | 'critical';
  title: string;
  description: string;
  position: LatLng;
  activeHoursNote: string;
  source: 'community_mishap' | 'news_grounded' | 'surveyed_avoidance';
  sourceUrl?: string;
  hasEvidenceAttachment?: boolean;
  reportedAtUtc: string;
}

export interface AreaSafetyRating {
  ratingId: string;
  zoneId: string;
  segmentId: string | null;
  memberId: string;
  memberDisplayLabel: string;
  /** Integer 1 to 5 */
  stars: number;
  lightingStars: number;
  residentialPresence: 'strong_guards' | 'moderate_activity' | 'isolated';
  gatheringObserved: boolean;
  comment: string;
  createdAtUtc: string;
}

export interface MishapReport {
  mishapId: string;
  memberId: string;
  memberDisplayLabel: string;
  zoneId: string;
  segmentId: string | null;
  category: IncidentPinCategory;
  severity: 'advisory' | 'high_alert' | 'critical';
  title: string;
  description: string;
  position: LatLng;
  occurredAtUtc: string;
  attachmentName: string | null;
  attachmentMime: string | null;
  attachmentSizeBytes: number | null;
  createdAtUtc: string;
}

export interface NewsSafetyBrief {
  briefId: string;
  areaQuery: string;
  zoneId: string | null;
  riskPenalty: string;
  summary: string;
  incidents: Array<{
    headline: string;
    riskLevel: 'low' | 'moderate' | 'elevated';
    area: string;
    guidance: string;
  }>;
  sources: Array<{
    title: string;
    uri: string;
  }>;
  fetchedAtUtc: string;
  groundedWithGoogleSearch: boolean;
}

export interface LiveTripCheckpoint {
  lat: number;
  lng: number;
  recordedAtUtc: string;
  offRouteMetres: string;
  stationarySeconds: number;
  anomalyTriggered: 'none' | 'wrong_turn' | 'prolonged_stop';
}

export interface LiveTripSession {
  tripId: string;
  memberId: string;
  originLabel: string;
  destinationLabel: string;
  zoneId: string;
  routeGeometry: LatLng[];
  emergencyContactName: string;
  emergencyContactMaskedPhone: string;
  microphoneEnabled: boolean;
  voiceTriggerPhrase: string;
  status: 'active' | 'warning_countdown' | 'sos_triggered' | 'reached_safe';
  startedAtUtc: string;
  lastHeartbeatUtc: string;
  completedAtUtc: string | null;
  currentPosition: LatLng;
  offRouteMetres: string;
  stationarySeconds: number;
  anomalyReason: string | null;
  sosEventId: string | null;
  checkpointsCount: number;
}

export interface SosEvent {
  sosId: string;
  tripId: string | null;
  memberId: string;
  triggerType: 'wrong_turn_auto' | 'prolonged_stop_auto' | 'voice_command' | 'manual_sos';
  position: LatLng;
  zoneId: string;
  detail: string;
  dispatchedResponderIds: string[];
  createdAtUtc: string;
}

export interface MarketplaceResponder {
  responderId: string;
  tier: ResponderTier;
  zoneId: string;
  zoneName: string;
  name: string;
  tamilName: string;
  roleTitle: string;
  position: LatLng;
  openHours: string;
  responseEtaMinutes: number;
  phoneDisplay: string;
  phoneDial: string;
  capabilities: string[];
  verifiedBadge: string;
  availableNow: boolean;
  isSyntheticPilot: boolean;
}

export interface MarketplaceDispatch {
  dispatchId: string;
  responderId: string;
  responderName: string;
  tier: ResponderTier;
  requesterId: string;
  zoneId: string;
  urgency: 'safe_haven_checkin' | 'escort_request' | 'urgent_sos';
  note: string;
  status: 'acknowledged' | 'en_route' | 'completed';
  etaMinutes: number;
  createdAtUtc: string;
}

export interface GraphNode {
  id: string;
  zoneId: string;
  zoneName: string;
  label: string;
  tamilLabel: string;
  aliases: string[];
  position: LatLng;
  isPickupBay?: boolean;
  isGate?: boolean;
  gateNote?: string;
  isSyntheticPilot: true;
}

export interface GraphEdge {
  id: string;
  segmentId: string;
  zoneId: string;
  fromNodeId: string;
  toNodeId: string;
  label: string;
  /** Exact metres stored as decimal string to prevent float drift */
  metres: string;
  travelSeconds: number;
  accessibility: AccessibilityStatus;
  coverageStatus: 'verified' | 'limited_info';
  lastCheckedAtUtc: string | null;
  lightingExpectedAfterDark: boolean;
  accessWindows?: AccessWindow[];
  closures?: ConfirmedClosure[];
  safetyAttributes?: EdgeSafetyAttributes;
  /** Intermediate polyline coordinates from start to end */
  path: LatLng[];
}

export interface PickupPoint {
  id: string;
  zoneId: string;
  zoneName: string;
  entranceNodeId: string;
  label: string;
  tamilLabel: string;
  addressLine1: string;
  position: LatLng;
  permittedVehicles: VehicleType[];
  openLocal: string;
  closeLocal: string;
  walkInstructions: string;
  verifiedDateUtc: string;
  reviewDueDateUtc: string;
  isSyntheticPilot: true;
}

export interface HelpPoint {
  id: string;
  zoneId: string;
  zoneName: string;
  label: string;
  tamilLabel: string;
  category: 'campus_security_template' | 'transit_desk_template' | 'public_helpline';
  phoneDisplay: string;
  phoneDial: string;
  staffedHours: string;
  directions: string;
  position: LatLng;
  verifiedDateUtc: string;
  reviewDueDateUtc: string;
  isSyntheticPilot: boolean;
  note: string;
}

export interface CorridorNotice {
  noticeId: string;
  segmentId: string;
  category: ReportCategory;
  summary: string;
  activeFromUtc: string;
  expiresAtUtc: string;
  status: NoticeStatus;
  createdAtUtc: string;
  updatedAtUtc: string;
  conditionRevision: number;
  linkedReportCount: number;
}

export interface ConditionReport {
  reportId: string;
  memberId: string;
  memberDisplayLabel: string;
  segmentId: string;
  category: ReportCategory;
  observedAtUtc: string;
  note: string;
  state: ReportState;
  version: number;
  linkedNoticeId: string | null;
  reviewerReason: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface AuditEvent {
  auditId: string;
  actorId: string;
  actorRole: Role;
  action: string;
  resourceType:
    | 'report'
    | 'notice'
    | 'graph_fixture'
    | 'ride_handoff'
    | 'session'
    | 'rating'
    | 'mishap'
    | 'live_trip'
    | 'sos'
    | 'marketplace_dispatch';
  resourceId: string;
  previousState: unknown;
  newState: unknown;
  timestampUtc: string;
  ipAddress: string;
  traceId: string;
}

export interface NoticeSummary {
  noticeId: string;
  segmentId: string;
  category: ReportCategory;
  summary: string;
  expiresAtUtc: string;
}

export interface RouteStep {
  edgeId: string;
  segmentId: string;
  fromLabel: string;
  toLabel: string;
  segmentLabel: string;
  metres: string;
  travelMinutes: number;
  accessibility: AccessibilityStatus;
  coverageStatus: 'verified' | 'limited_info';
  lastCheckedAtUtc: string | null;
  activeNotices: NoticeSummary[];
  path: LatLng[];
}

export interface RouteSafetyBreakdown {
  /** Overall deterministic safety score 0.0–100.0 (Decimal.js ROUND_HALF_EVEN) */
  overallScore: string;
  nearestPoliceMetres: string;
  nearestHospitalMetres: string;
  policeCount: number;
  hospitals24x7Count: number;
  residentialGuardsCount: number;
  openLateShopsCount: number;
  restaurantsCount: number;
  shoppingCentersCount: number;
  hotelsCount: number;
  communityRatingAvg: string | null;
  communityRatingCount: number;
  gatheringRiskSegments: number;
  newsRiskPenalty: string;
  highlights: string[];
}

export interface RouteOption {
  optionId: string;
  title: string;
  subtitle: string;
  edgeIds: string[];
  segmentIds: string[];
  geometry: LatLng[];
  durationMinutes: number;
  durationSeconds: number;
  /** Decimal string in metres (ROUND_HALF_EVEN) */
  distanceMetres: string;
  /** Decimal string in metres affected by active advisories (deduplicated per segment) */
  affectedMetres: string;
  /** Decimal string in metres with limited/unchecked recent info */
  unknownMetres: string;
  /** Percentage of route distance affected (Decimal string, 1 dp) */
  affectedPercent: string;
  lastCheckedAtUtc: string | null;
  notices: NoticeSummary[];
  steps: RouteStep[];
  explanation: string;
  tradeOffWarning: string | null;
  isFastest: boolean;
  safetyBreakdown?: RouteSafetyBreakdown;
}

export interface Coverage {
  status: CoverageStatus;
  zoneId: string | null;
  zoneName: string;
  boundarySummary: string;
  nearestLandmarks?: Array<{
    id: string;
    label: string;
    zoneName: string;
    distanceMetres: string;
  }>;
}

export interface RouteSearchRequest {
  originId: string;
  destinationId: string;
  departAtUtc: string;
  maxExtraMinutes: number;
  stepFreeOnly?: boolean;
  gateClosingPreset?: '20:05' | '20:15';
  maxExpansions?: number;
  routePriority?: RoutePriorityMode;
  prioritizePoliceHospitals?: boolean;
  prioritizeResidentialGuards?: boolean;
  avoidLateNightGatherings?: boolean;
  includeNewsRiskFactor?: boolean;
}

export interface RouteSearchResponse {
  origin: GraphNode | null;
  destination: GraphNode | null;
  departAtUtc: string;
  departAtIst: string;
  afterDarkWindow: boolean;
  graphRevision: number;
  conditionRevision: number;
  validUntilUtc: string;
  partialResult: boolean;
  expansions: number;
  maxExpansions: number;
  coverage: Coverage;
  options: RouteOption[];
  excludedReasons: string[];
  noRouteReason: string | null;
  reachablePickups: Array<{
    pickup: PickupPoint;
    walkMinutes: number;
    walkMetres: string;
    permittedNow: boolean;
    walkSteps: RouteStep[];
    walkGeometry: LatLng[];
  }>;
}

export interface ApiError {
  code: string;
  message: string;
  traceId?: string;
  details?: Record<string, unknown>;
}

export interface GraphSnapshot {
  graphRevision: number;
  conditionRevision: number;
  publishedAtUtc: string;
  gateClosingPreset: '20:05' | '20:15';
  nodes: GraphNode[];
  edges: GraphEdge[];
  pickupPoints: PickupPoint[];
  helpPoints: HelpPoint[];
  safetyAnchors: SafetyAnchorPoint[];
  incidentPins: GeoIncidentPin[];
  coverageBounds: {
    north: number;
    south: number;
    east: number;
    west: number;
  };
}
