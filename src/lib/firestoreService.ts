import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

export type LanguageCode = 'en' | 'ta';
export type ThemePreference = 'auto' | 'dark' | 'light';
export type SavedPlaceCategory = 'home' | 'work' | 'campus' | 'favorite';
export type RouteChoiceKey = 'fastest' | 'better_lit' | 'balanced';
export type JourneyStatus = 'active' | 'sos_alert' | 'completed';
export type ReportKind =
  | 'streetlight_out'
  | 'road_closure'
  | 'flooding'
  | 'obstruction'
  | 'gathering_hazard'
  | 'unsafe_footpath';
export type ReportStatus = 'pending' | 'verified' | 'resolved' | 'dismissed';

export interface UserProfileDoc {
  uid: string;
  displayName: string;
  preferredLanguage: LanguageCode;
  themePreference: ThemePreference;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserPrivateDoc {
  ownerId: string;
  email: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  updatedAt?: Timestamp;
}

export interface SavedPlaceDoc {
  id: string;
  ownerId: string;
  label: string;
  category: SavedPlaceCategory;
  address: string;
  lat: number;
  lng: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LiveJourneyDoc {
  id: string;
  ownerId: string;
  shareCode: string;
  originLabel: string;
  destinationLabel: string;
  routeChoice: RouteChoiceKey;
  status: JourneyStatus;
  currentLat: number;
  currentLng: number;
  destinationLat: number;
  destinationLng: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CommunityReportDoc {
  id: string;
  authorId: string;
  authorLabel: string;
  category: ReportKind;
  areaName: string;
  description: string;
  lat: number;
  lng: number;
  gpsVerified: boolean;
  reliabilityTier: 'community_unverified' | 'moderator_verified';
  status: ReportStatus;
  moderatorNote: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AreaRatingDoc {
  id: string;
  authorId: string;
  areaName: string;
  lightingQuality: 'well_lit' | 'partial' | 'dark';
  footpathQuality: 'good' | 'uneven' | 'blocked';
  crowdPresence: 'active' | 'moderate' | 'quiet';
  note: string;
  lat: number;
  lng: number;
  createdAt?: Timestamp;
}

function makeDocId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function makeShareCode(): string {
  const raw =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()
      : Math.random().toString(36).slice(2, 10).toUpperCase();
  return `NW-${raw}`;
}

function clampStr(v: string, max: number): string {
  return v.trim().slice(0, max);
}

function requireVerifiedUid(actionLabel: string): string {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error(`Sign in with a verified account to ${actionLabel}.`);
  }
  return user.uid;
}

export async function ensureUserProfile(
  uid: string,
  displayName: string,
  email: string,
  preferredLanguage: LanguageCode,
  themePreference: ThemePreference,
): Promise<UserProfileDoc> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const payload = {
        uid,
        displayName: clampStr(displayName, 80) || 'Commuter',
        preferredLanguage,
        themePreference,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(ref, payload);
      // Create isolated private PII doc
      const privRef = doc(db, 'users', uid, 'private', 'contact');
      await setDoc(privRef, {
        ownerId: uid,
        email: clampStr(email || '', 160),
        emergencyContactName: '',
        emergencyContactPhone: '',
        updatedAt: serverTimestamp(),
      });
      return {
        uid,
        displayName: payload.displayName,
        preferredLanguage,
        themePreference,
      };
    }
    return snap.data() as UserProfileDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: { displayName?: string; preferredLanguage?: LanguageCode; themePreference?: ThemePreference },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) {
      payload.displayName = clampStr(updates.displayName, 80) || 'Commuter';
    }
    if (updates.preferredLanguage !== undefined) payload.preferredLanguage = updates.preferredLanguage;
    if (updates.themePreference !== undefined) payload.themePreference = updates.themePreference;
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadPrivateContact(uid: string): Promise<UserPrivateDoc | null> {
  const path = `users/${uid}/private/contact`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'contact'));
    return snap.exists() ? (snap.data() as UserPrivateDoc) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function savePrivateContact(
  _uid: string,
  email: string,
  emergencyContactName: string,
  emergencyContactPhone: string,
): Promise<void> {
  const uid = requireVerifiedUid('save private emergency contacts');
  const path = `users/${uid}/private/contact`;
  try {
    const ref = doc(db, 'users', uid, 'private', 'contact');
    const snap = await getDoc(ref);
    const payload = {
      ownerId: uid,
      email: clampStr(email, 160),
      emergencyContactName: clampStr(emergencyContactName, 80),
      emergencyContactPhone: clampStr(emergencyContactPhone, 24),
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, {
        email: payload.email,
        emergencyContactName: payload.emergencyContactName,
        emergencyContactPhone: payload.emergencyContactPhone,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listSavedPlaces(uid: string): Promise<SavedPlaceDoc[]> {
  const path = `users/${uid}/savedPlaces`;
  try {
    const q = query(
      collection(db, 'users', uid, 'savedPlaces'),
      where('ownerId', '==', uid),
      limit(30),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SavedPlaceDoc, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createSavedPlace(
  _uid: string,
  place: { label: string; category: SavedPlaceCategory; address: string; lat: number; lng: number },
): Promise<SavedPlaceDoc> {
  const uid = requireVerifiedUid('save places to your account');
  const placeId = makeDocId('place');
  const path = `users/${uid}/savedPlaces/${placeId}`;
  try {
    const payload = {
      ownerId: uid,
      label: clampStr(place.label, 80),
      category: place.category,
      address: clampStr(place.address, 180),
      lat: place.lat,
      lng: place.lng,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'users', uid, 'savedPlaces', placeId), payload);
    return {
      id: placeId,
      ownerId: uid,
      label: payload.label,
      category: payload.category,
      address: payload.address,
      lat: payload.lat,
      lng: payload.lng,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removeSavedPlace(_uid: string, placeId: string): Promise<void> {
  const uid = requireVerifiedUid('remove saved places');
  const path = `users/${uid}/savedPlaces/${placeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'savedPlaces', placeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function startCloudJourney(input: {
  originLabel: string;
  destinationLabel: string;
  routeChoice: RouteChoiceKey;
  currentLat: number;
  currentLng: number;
  destinationLat: number;
  destinationLng: number;
}): Promise<LiveJourneyDoc> {
  const uid = requireVerifiedUid('start cloud-synced live journey tracking');
  const journeyId = makeDocId('jrn');
  const shareCode = makeShareCode();
  const path = `liveJourneys/${journeyId}`;
  try {
    const payload = {
      ownerId: uid,
      shareCode,
      originLabel: clampStr(input.originLabel, 120),
      destinationLabel: clampStr(input.destinationLabel, 120),
      routeChoice: input.routeChoice,
      status: 'active' as JourneyStatus,
      currentLat: input.currentLat,
      currentLng: input.currentLng,
      destinationLat: input.destinationLat,
      destinationLng: input.destinationLng,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'liveJourneys', journeyId), payload);
    return { id: journeyId, ...payload } as unknown as LiveJourneyDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCloudJourneyPosition(
  journeyId: string,
  lat: number,
  lng: number,
  status?: JourneyStatus,
): Promise<void> {
  requireVerifiedUid('update your live journey status');
  const path = `liveJourneys/${journeyId}`;
  try {
    const payload: Record<string, unknown> = {
      currentLat: lat,
      currentLng: lng,
      updatedAt: serverTimestamp(),
    };
    if (status) payload.status = status;
    await updateDoc(doc(db, 'liveJourneys', journeyId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeMyJourneys(
  uid: string,
  onData: (journeys: LiveJourneyDoc[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const path = 'liveJourneys';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(20));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<LiveJourneyDoc, 'id'>) }))
        .sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0));
      onData(list);
    },
    (error) => {
      console.error('Firestore liveJourneys listener error:', error.message);
      onError?.(error);
    },
  );
}

export async function listVerifiedCommunityReports(): Promise<CommunityReportDoc[]> {
  const path = 'communityReports';
  try {
    const q = query(collection(db, path), where('status', '==', 'verified'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CommunityReportDoc, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listMyCommunityReports(uid: string): Promise<CommunityReportDoc[]> {
  const path = 'communityReports';
  try {
    const q = query(collection(db, path), where('authorId', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CommunityReportDoc, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listAllReportsForModerator(): Promise<CommunityReportDoc[]> {
  const path = 'communityReports';
  try {
    const q = query(collection(db, path), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CommunityReportDoc, 'id'>) }))
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function submitCommunityReport(input: {
  category: ReportKind;
  areaName: string;
  description: string;
  lat: number;
  lng: number;
  gpsVerified: boolean;
}): Promise<CommunityReportDoc> {
  const uid = requireVerifiedUid('submit a verified community report');
  const reportId = makeDocId('rep');
  const path = `communityReports/${reportId}`;
  try {
    const payload = {
      authorId: uid,
      authorLabel: clampStr(auth.currentUser?.displayName ?? '', 80) || 'Chennai Commuter',
      category: input.category,
      areaName: clampStr(input.areaName, 120),
      description: clampStr(input.description, 400),
      lat: input.lat,
      lng: input.lng,
      gpsVerified: input.gpsVerified,
      reliabilityTier: 'community_unverified' as const,
      status: 'pending' as const,
      moderatorNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'communityReports', reportId), payload);
    return { id: reportId, ...payload } as unknown as CommunityReportDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function moderateCommunityReport(
  reportId: string,
  status: ReportStatus,
  moderatorNote: string,
): Promise<void> {
  const path = `communityReports/${reportId}`;
  try {
    await updateDoc(doc(db, 'communityReports', reportId), {
      status,
      reliabilityTier: status === 'verified' ? 'moderator_verified' : 'community_unverified',
      moderatorNote: clampStr(moderatorNote, 240),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function submitAreaRating(input: {
  areaName: string;
  lightingQuality: 'well_lit' | 'partial' | 'dark';
  footpathQuality: 'good' | 'uneven' | 'blocked';
  crowdPresence: 'active' | 'moderate' | 'quiet';
  note: string;
  lat: number;
  lng: number;
}): Promise<AreaRatingDoc> {
  const uid = requireVerifiedUid('rate street conditions');
  const ratingId = makeDocId('rat');
  const path = `areaRatings/${ratingId}`;
  try {
    const payload = {
      authorId: uid,
      areaName: clampStr(input.areaName, 120),
      lightingQuality: input.lightingQuality,
      footpathQuality: input.footpathQuality,
      crowdPresence: input.crowdPresence,
      note: clampStr(input.note, 240),
      lat: input.lat,
      lng: input.lng,
      createdAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'areaRatings', ratingId), payload);
    return { id: ratingId, ...payload } as unknown as AreaRatingDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export type GuardianSessionStatus = 'active' | 'sos_alert' | 'arrived_safe';

export interface GuardianSessionDoc {
  token: string;
  ownerId: string;
  walkerLabel: string;
  originLabel: string;
  destinationLabel: string;
  status: GuardianSessionStatus;
  currentLat: number;
  currentLng: number;
  destinationLat: number;
  destinationLng: number;
  remainingMetres: number;
  etaMinutes: number;
  currentStep: string;
  routePath: Array<{ lat: number; lng: number }>;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
  expiresAt?: Timestamp;
}

function generateGuardianToken(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  const bytes = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let token = '';
  for (let i = 0; i < bytes.length; i += 1) {
    token += alphabet[bytes[i] % alphabet.length];
  }
  return token;
}

/**
 * Downsamples a walking route polyline to <= 50 vertices (min 2) to stay strictly within
 * Firestore security rule array bounds while preserving start, end, and corridor shape.
 */
export function downsampleRoutePath(
  geometry: Array<{ lat: number; lng: number }>,
  fallbackStart: { lat: number; lng: number },
  fallbackEnd: { lat: number; lng: number },
  maxPoints = 50,
): Array<{ lat: number; lng: number }> {
  const valid = geometry
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
    .map((p) => ({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) }));

  if (valid.length < 2) {
    return [
      { lat: Number(fallbackStart.lat.toFixed(6)), lng: Number(fallbackStart.lng.toFixed(6)) },
      { lat: Number(fallbackEnd.lat.toFixed(6)), lng: Number(fallbackEnd.lng.toFixed(6)) },
    ];
  }
  if (valid.length <= maxPoints) return valid;

  const out: Array<{ lat: number; lng: number }> = [valid[0]];
  const step = (valid.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i += 1) {
    out.push(valid[Math.round(i * step)]);
  }
  out.push(valid[valid.length - 1]);
  return out;
}

export async function createGuardianSession(input: {
  walkerLabel: string;
  originLabel: string;
  destinationLabel: string;
  currentLat: number;
  currentLng: number;
  destinationLat: number;
  destinationLng: number;
  remainingMetres: number;
  etaMinutes: number;
  currentStep: string;
  routePath: Array<{ lat: number; lng: number }>;
  ttlHours?: number;
}): Promise<GuardianSessionDoc> {
  const uid = requireVerifiedUid('create a live guardian tracking link');
  const token = generateGuardianToken();
  const path = `guardianSessions/${token}`;
  const hours = Math.max(0.5, Math.min(3.5, input.ttlHours ?? 2));
  const expiresAt = Timestamp.fromMillis(Date.now() + Math.round(hours * 3_600_000));
  const boundedPath = downsampleRoutePath(
    input.routePath,
    { lat: input.currentLat, lng: input.currentLng },
    { lat: input.destinationLat, lng: input.destinationLng },
    50,
  );
  const payload = {
    ownerId: uid,
    walkerLabel: clampStr(input.walkerLabel, 60) || 'Chennai Commuter',
    originLabel: clampStr(input.originLabel, 120) || 'Start point',
    destinationLabel: clampStr(input.destinationLabel, 120) || 'Destination',
    status: 'active' as GuardianSessionStatus,
    currentLat: input.currentLat,
    currentLng: input.currentLng,
    destinationLat: input.destinationLat,
    destinationLng: input.destinationLng,
    remainingMetres: Math.max(0, Math.min(50000, Math.round(input.remainingMetres))),
    etaMinutes: Math.max(0, Math.min(360, Math.round(input.etaMinutes))),
    currentStep: clampStr(input.currentStep, 180),
    routePath: boundedPath,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    expiresAt,
  };
  try {
    await setDoc(doc(db, 'guardianSessions', token), payload);
    return {
      token,
      ownerId: uid,
      walkerLabel: payload.walkerLabel,
      originLabel: payload.originLabel,
      destinationLabel: payload.destinationLabel,
      status: 'active',
      currentLat: payload.currentLat,
      currentLng: payload.currentLng,
      destinationLat: payload.destinationLat,
      destinationLng: payload.destinationLng,
      remainingMetres: payload.remainingMetres,
      etaMinutes: payload.etaMinutes,
      currentStep: payload.currentStep,
      routePath: boundedPath,
      expiresAt,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateGuardianHeartbeat(
  token: string,
  input: {
    currentLat: number;
    currentLng: number;
    remainingMetres: number;
    etaMinutes: number;
    currentStep: string;
    routePath?: Array<{ lat: number; lng: number }>;
  },
): Promise<void> {
  requireVerifiedUid('update your live guardian tracking session');
  const path = `guardianSessions/${token}`;
  try {
    const payload: Record<string, unknown> = {
      currentLat: input.currentLat,
      currentLng: input.currentLng,
      remainingMetres: Math.max(0, Math.min(50000, Math.round(input.remainingMetres))),
      etaMinutes: Math.max(0, Math.min(360, Math.round(input.etaMinutes))),
      currentStep: clampStr(input.currentStep, 180),
      updatedAt: serverTimestamp(),
    };
    if (input.routePath && input.routePath.length >= 2) {
      payload.routePath = downsampleRoutePath(
        input.routePath,
        { lat: input.currentLat, lng: input.currentLng },
        input.routePath[input.routePath.length - 1],
        50,
      );
    }
    await updateDoc(doc(db, 'guardianSessions', token), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function finishGuardianSession(
  token: string,
  status: 'arrived_safe' | 'sos_alert',
  input: {
    currentLat: number;
    currentLng: number;
    remainingMetres: number;
    etaMinutes: number;
    currentStep: string;
    currentExpiresAt?: Timestamp;
  },
): Promise<void> {
  requireVerifiedUid('update your live guardian tracking status');
  const path = `guardianSessions/${token}`;
  try {
    // When arrived safe, shorten expiry to 15 minutes so guardians see confirmation before auto-expiry
    const shortExpMs = Date.now() + 15 * 60 * 1000;
    const prevExpMs = input.currentExpiresAt?.toMillis?.() ?? shortExpMs;
    const nextExpiresAt =
      status === 'arrived_safe'
        ? Timestamp.fromMillis(Math.min(prevExpMs, shortExpMs))
        : input.currentExpiresAt ?? Timestamp.fromMillis(prevExpMs);

    await updateDoc(doc(db, 'guardianSessions', token), {
      status,
      currentLat: input.currentLat,
      currentLng: input.currentLng,
      remainingMetres: status === 'arrived_safe' ? 0 : Math.max(0, Math.min(50000, Math.round(input.remainingMetres))),
      etaMinutes: status === 'arrived_safe' ? 0 : Math.max(0, Math.min(360, Math.round(input.etaMinutes))),
      currentStep: clampStr(
        status === 'arrived_safe' ? 'Arrived safe at destination' : input.currentStep,
        180,
      ),
      expiresAt: nextExpiresAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function revokeGuardianSession(token: string): Promise<void> {
  requireVerifiedUid('expire your guardian tracking link');
  const path = `guardianSessions/${token}`;
  try {
    await deleteDoc(doc(db, 'guardianSessions', token));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeGuardianSession(
  token: string,
  onData: (session: GuardianSessionDoc | null) => void,
  onError?: (err: Error) => void,
): () => void {
  if (!/^[a-zA-Z0-9_-]{24,64}$/.test(token)) {
    onData(null);
    return () => {};
  }
  const ref = doc(db, 'guardianSessions', token);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData({ token: snap.id, ...(snap.data() as Omit<GuardianSessionDoc, 'token'>) });
    },
    (error) => {
      onError?.(error);
    },
  );
}

