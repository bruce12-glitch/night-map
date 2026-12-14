# Nightmaps Security Specification (Phase 0 — Payload-First Security TDD)

## 1. Data Invariants
1. **PII Isolation**: User email addresses and emergency contact phone numbers live exclusively in `/users/{userId}/private/{docId}` and are readable/writable ONLY by `userId == request.auth.uid`.
2. **Master Gate on Subcollections**: Creating `/users/{userId}/savedPlaces/{placeId}` or `/users/{userId}/private/{docId}` requires the parent `/users/{userId}` document to exist.
3. **Self-Verification Prevention**: Commuters creating a `/communityReports/{reportId}` document MUST set `status: 'pending'`, `reliabilityTier: 'community_unverified'`, and `moderatorNote: ''`. Only verified admins/moderators can transition reports to `'verified'`, `'resolved'`, or `'dismissed'`.
4. **Terminal State Locking**: Once a `/liveJourneys/{journeyId}` reaches `status: 'completed'`, non-admin updates are permanently blocked.
5. **Immutable Audit & Ratings**: `/areaRatings/{ratingId}` is strictly append-only; non-admins cannot update or delete submitted ratings.
6. **Temporal Integrity**: All `createdAt` on create and `updatedAt` on update must equal `request.time`.
7. **Verified Identity**: All standard client writes require `request.auth.token.email_verified == true` and strict ownership (`authorId`/`ownerId == request.auth.uid`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on CommunityReport**: `{ ..., "isVerified": true }` -> Blocked by `keys().hasOnly(...)`.
2. **Self-Approved CommunityReport**: `{ ..., "status": "verified", "reliabilityTier": "moderator_verified" }` by non-admin -> Blocked on create.
3. **Identity Spoofing on SavedPlace**: `{ "ownerId": "victim_uid", ... }` by attacker -> Blocked by `data.ownerId == request.auth.uid`.
4. **PII Cross-User Read**: `GET /users/victim_uid/private/contact` by authenticated non-owner -> Blocked by `isOwner(userId)`.
5. **Unverified Email Admin Spoof**: Admin email with `email_verified: false` -> Blocked by `request.auth.token.email_verified == true`.
6. **Orphaned SavedPlace Creation**: Create `/users/{uid}/savedPlaces/p1` without parent `/users/{uid}` -> Blocked by `exists(...)`.
7. **Terminal Journey Mutation**: Update `/liveJourneys/{id}` after `status == 'completed'` -> Blocked by terminal state guard.
8. **Backdated Timestamp Forgery**: Create report with `createdAt: Timestamp(2020-01-01)` -> Blocked by `incoming().createdAt == request.time`.
9. **ID Poisoning Attack**: Document ID with 200+ characters or `../` -> Blocked by `isValidId()`.
10. **Value Poisoning on Update**: Update `currentLat` on `liveJourneys` to a 1MB string or `999` -> Blocked by `isValidLiveJourney(incoming())` coordinate bounds.
11. **Blanket List Scraping on LiveJourneys**: Unfiltered `list /liveJourneys` without `where('ownerId', '==', uid)` -> Blocked by `resource.data.ownerId == request.auth.uid`.
12. **Immutable Field Overwrite**: Update `createdAt` or `authorId` on `communityReports` -> Blocked by `affectedKeys().hasOnly(...)` and immortal field check.
