import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { computeCampusRoutes } from '../domain/routing';
import { PilotStore, StoreError } from './store';

const DEPART_2000_IST_UTC = '2026-12-13T14:30:00.000Z';

test('Idempotency-Key prevents duplicate reports on double-tap and rejects payload mismatch (422)', async () => {
  const store = new PilotStore(null); // in-memory isolated test store
  const key = crypto.randomUUID();

  const first = await store.submitReport({
    idempotencyKey: key,
    actorId: 'stu-potheri-01',
    actorRole: 'student',
    actorDisplayLabel: 'Student A',
    segmentId: 'SEG-P1-SA',
    category: 'lighting_fault',
    observedAtUtc: DEPART_2000_IST_UTC,
    note: 'Two overhead poles dark near south curve.',
    ipAddress: '****0001',
    traceId: 'trace-1',
  });
  assert.equal(first.statusCode, 201);
  assert.equal(first.body.replayed, false);

  // Exact replay with same Idempotency-Key returns same report ID without creating duplicate
  const replay = await store.submitReport({
    idempotencyKey: key,
    actorId: 'stu-potheri-01',
    actorRole: 'student',
    actorDisplayLabel: 'Student A',
    segmentId: 'SEG-P1-SA',
    category: 'lighting_fault',
    observedAtUtc: DEPART_2000_IST_UTC,
    note: 'Two overhead poles dark near south curve.',
    ipAddress: '****0001',
    traceId: 'trace-2',
  });
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.report.reportId, first.body.report.reportId);

  // Mismatched payload with same key throws 422
  await assert.rejects(
    () =>
      store.submitReport({
        idempotencyKey: key,
        actorId: 'stu-potheri-01',
        actorRole: 'student',
        actorDisplayLabel: 'Student A',
        segmentId: 'SEG-P1-SA',
        category: 'obstruction',
        observedAtUtc: DEPART_2000_IST_UTC,
        note: 'Different payload reusing the same key.',
        ipAddress: '****0001',
        traceId: 'trace-3',
      }),
    (err: unknown) =>
      err instanceof StoreError &&
      err.statusCode === 422 &&
      err.code === 'IDEMPOTENCY_PAYLOAD_MISMATCH',
  );
});

test('Concurrent moderator reviews trigger 409 Conflict on stale expectedVersion', async () => {
  const store = new PilotStore(null);
  const queueBefore = store.getModeratorQueue();
  const pending = queueBefore.pendingReports[0];
  assert.ok(pending);

  const [r1, r2] = await Promise.allSettled([
    store.reviewReport({
      idempotencyKey: crypto.randomUUID(),
      reportId: pending.reportId,
      expectedVersion: pending.version,
      action: 'publish_notice',
      reason: 'Moderator 1 verified flickering lamps.',
      expiresInHours: 24,
      actorId: 'mod-chennai-01',
      actorRole: 'moderator',
      ipAddress: '****0001',
      traceId: 'trace-mod-1',
    }),
    store.reviewReport({
      idempotencyKey: crypto.randomUUID(),
      reportId: pending.reportId,
      expectedVersion: pending.version,
      action: 'dismiss',
      reason: 'Moderator 2 stale concurrent attempt.',
      actorId: 'mod-chennai-02',
      actorRole: 'moderator',
      ipAddress: '****0002',
      traceId: 'trace-mod-2',
    }),
  ]);

  const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
  const rejected = [r1, r2].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.ok(rejected[0].reason instanceof StoreError);
  assert.equal((rejected[0].reason as StoreError).statusCode, 409);
  assert.equal((rejected[0].reason as StoreError).code, 'VERSION_CONFLICT');
});

test('Pending report stays hidden from routes until published, then disappears after notice withdrawal', async () => {
  const store = new PilotStore(null);

  // Submit pending report on clean Velachery segment SEG-VEL-12
  const created = await store.submitReport({
    idempotencyKey: crypto.randomUUID(),
    actorId: 'stu-potheri-01',
    actorRole: 'student',
    actorDisplayLabel: 'Student A',
    segmentId: 'SEG-VEL-12',
    category: 'lighting_fault',
    observedAtUtc: DEPART_2000_IST_UTC,
    note: 'Complete outage along 100ft road shoulder.',
    ipAddress: '****0001',
    traceId: 'trace-vel-1',
  });

  // Before moderation: route V1 -> V4 has 0 m affected
  const beforeRoutes = computeCampusRoutes(
    store.getGraphSnapshot(),
    store.getAllNoticesForRouting(),
    {
      originId: 'node-V1',
      destinationId: 'node-V4',
      departAtUtc: DEPART_2000_IST_UTC,
      maxExtraMinutes: 5,
    },
  );
  assert.equal(beforeRoutes.options[0].affectedMetres, '0.0');

  // Moderator publishes notice
  const published = await store.reviewReport({
    idempotencyKey: crypto.randomUUID(),
    reportId: created.body.report.reportId,
    expectedVersion: 1,
    action: 'publish_notice',
    reason: 'Confirmed outage on SEG-VEL-12.',
    expiresInHours: 12,
    actorId: 'mod-chennai-01',
    actorRole: 'moderator',
    ipAddress: '****0001',
    traceId: 'trace-vel-2',
  });
  assert.ok(published.body.notice);
  assert.equal(published.body.conditionRevision, 2);

  // Use timestamp inside active window for route check
  const activeNowIso = '2026-12-13T14:30:00.000Z';
  const activeNotice = published.body.notice!;
  // Ensure test checks after activeFromUtc by simulating evening inside notice validity
  const checkAtUtc = new Date(Date.parse(activeNotice.activeFromUtc) + 60_000).toISOString();
  // Set departAt to after-dark IST inside active notice validity (20:00 IST on same UTC day or next)
  const checkDate = new Date(checkAtUtc);
  checkDate.setUTCHours(14, 35, 0, 0);
  if (checkDate.getTime() < Date.parse(activeNotice.activeFromUtc)) {
    checkDate.setUTCDate(checkDate.getUTCDate() + 1);
  }

  const afterPublish = computeCampusRoutes(
    store.getGraphSnapshot(),
    store.getAllNoticesForRouting(),
    {
      originId: 'node-V1',
      destinationId: 'node-V4',
      departAtUtc: checkDate.toISOString(),
      maxExtraMinutes: 5,
    },
  );
  assert.equal(afterPublish.options[0].affectedMetres, '1240.0');
  assert.equal(afterPublish.options.length, 2);
  assert.equal(afterPublish.options[1].affectedMetres, '0.0');

  // Withdraw notice and confirm route explanation changes back
  await store.withdrawNotice({
    idempotencyKey: crypto.randomUUID(),
    noticeId: activeNotice.noticeId,
    reason: 'Lighting restored by municipal crew.',
    actorId: 'mod-chennai-01',
    actorRole: 'moderator',
    ipAddress: '****0001',
    traceId: 'trace-vel-3',
  });

  const afterWithdraw = computeCampusRoutes(
    store.getGraphSnapshot(),
    store.getAllNoticesForRouting(),
    {
      originId: 'node-V1',
      destinationId: 'node-V4',
      departAtUtc: activeNowIso,
      maxExtraMinutes: 5,
    },
  );
  assert.equal(afterWithdraw.options[0].affectedMetres, '0.0');
});

test('Private isolation ensures Student A cannot view Student B reports', () => {
  const store = new PilotStore(null);
  const stuA = store.getReportsForMember('stu-potheri-01');
  const stuB = store.getReportsForMember('stu-tambaram-02');

  assert.ok(stuA.every((r) => r.memberId === 'stu-potheri-01'));
  assert.ok(stuB.every((r) => r.memberId === 'stu-tambaram-02'));
  assert.ok(stuA.length > 0 && stuB.length > 0);
});

test('Publishing a notice without noticeSummary never leaks private report.note', async () => {
  const store = new PilotStore(null);
  const privateText = 'PRIVATE_REPORTER_NOTE_DO_NOT_PUBLISH_12345';
  const created = await store.submitReport({
    idempotencyKey: crypto.randomUUID(),
    actorId: 'stu-potheri-01',
    actorRole: 'student',
    actorDisplayLabel: 'Student A',
    segmentId: 'SEG-VEL-12',
    category: 'obstruction',
    observedAtUtc: DEPART_2000_IST_UTC,
    note: privateText,
    ipAddress: '****0001',
    traceId: 'trace-privacy-1',
  });

  const reviewed = await store.reviewReport({
    idempotencyKey: crypto.randomUUID(),
    reportId: created.body.report.reportId,
    expectedVersion: 1,
    action: 'publish_notice',
    reason: 'Confirmed by field team.',
    expiresInHours: 12,
    actorId: 'mod-chennai-01',
    actorRole: 'moderator',
    ipAddress: '****0001',
    traceId: 'trace-privacy-2',
  });

  assert.ok(reviewed.body.notice);
  assert.equal(reviewed.body.notice!.summary.includes(privateText), false);
});

test('Responder dispatch does not fabricate en_route status without confirmation', async () => {
  const store = new PilotStore(null);
  const { responders } = store.getMarketplaceSnapshot();
  assert.ok(responders.length > 0);

  const out = await store.dispatchMarketplaceResponder({
    idempotencyKey: crypto.randomUUID(),
    actorId: 'stu-potheri-01',
    actorRole: 'student',
    responderId: responders[0].responderId,
    urgency: 'urgent_sos',
    note: 'Testing unconfirmed dispatch state',
    ipAddress: '****0001',
    traceId: 'trace-dispatch-1',
  });

  assert.equal(out.body.dispatch.status, 'acknowledged');
});

test('Re-reviewing reviewed reports fails 409, SOS dispatches stay acknowledged, and community safe-havens start unverified', async () => {
  const store = new PilotStore(null);
  const queue = store.getModeratorQueue();
  const pending = queue.pendingReports[0];
  const initialVersion = pending.version;

  await store.reviewReport({
    idempotencyKey: crypto.randomUUID(),
    reportId: pending.reportId,
    expectedVersion: initialVersion,
    action: 'dismiss',
    reason: 'Duplicate entry',
    actorId: 'mod-chennai-01',
    actorRole: 'moderator',
    ipAddress: '****0001',
    traceId: 't-rev-1',
  });

  await assert.rejects(
    () =>
      store.reviewReport({
        idempotencyKey: crypto.randomUUID(),
        reportId: pending.reportId,
        expectedVersion: initialVersion + 1,
        action: 'publish_notice',
        reason: 'Attempt to re-open reviewed report',
        noticeSummary: 'Should fail cleanly',
        actorId: 'mod-chennai-01',
        actorRole: 'moderator',
        ipAddress: '****0001',
        traceId: 't-rev-2',
      }),
    (err: unknown) => err instanceof StoreError && err.statusCode === 409 && err.code === 'REPORT_ALREADY_REVIEWED',
  );

  // Community enrollment must never hijack active SOS auto-dispatch ahead of verified responders
  const enrolled = await store.enrollMarketplaceResponder({
    idempotencyKey: crypto.randomUUID(),
    actorId: 'guest-traveler',
    actorRole: 'anonymous',
    tier: 'shopkeeper_guard',
    zoneId: 'zone-potheri',
    zoneName: 'Potheri',
    name: 'Community Tea Stall',
    roleTitle: '24/7 Watch',
    openHours: '24/7',
    phoneDisplay: '044-27451234',
    capabilities: ['Well-lit shopfront'],
    position: { lat: 12.823, lng: 80.044 },
    ipAddress: '****0001',
    traceId: 't-enroll-1',
  });
  assert.equal(enrolled.body.responder.availableNow, false);

  const sos = await store.triggerSosEvent({
    idempotencyKey: crypto.randomUUID(),
    actorId: 'stu-potheri-01',
    actorRole: 'student',
    tripId: null,
    triggerType: 'manual_sos',
    position: { lat: 12.823, lng: 80.044 },
    zoneId: 'zone-potheri',
    detail: 'Need escort near Potheri gate',
    ipAddress: '****0001',
    traceId: 't-sos-1',
  });
  assert.ok(!sos.body.notifiedResponders.some((r) => r.responderId === enrolled.body.responder.responderId));
  const dispatches = store.getMarketplaceSnapshot().dispatches;
  assert.ok(dispatches.length > 0);
  assert.equal(dispatches[0].status, 'acknowledged');
});
