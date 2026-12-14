import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraphSnapshot, createInitialNotices } from './fixtures';
import { computeCampusRoutes, isWithinAccessWindow } from './routing';
import type { CorridorNotice } from './types';

// 20:00 IST on 2026-12-13 == 14:30:00Z
const DEPART_2000_IST_UTC = '2026-12-13T14:30:00.000Z';
// 10:00 IST on 2026-12-13 == 04:30:00Z
const DEPART_1000_IST_UTC = '2026-12-13T04:30:00.000Z';

test('Section 11 fixture: 20:15 gate with +2 min excludes Walk B, +3 min includes Walk B', () => {
  const snapshot = buildGraphSnapshot(1, '20:15');
  const notices = createInitialNotices();

  const res2 = computeCampusRoutes(snapshot, notices, {
    originId: 'node-S',
    destinationId: 'node-D',
    departAtUtc: DEPART_2000_IST_UTC,
    maxExtraMinutes: 2,
  });

  assert.equal(res2.options.length, 1);
  assert.equal(res2.options[0].durationMinutes, 9);
  assert.equal(res2.options[0].affectedMetres, '180.0');

  const res3 = computeCampusRoutes(snapshot, notices, {
    originId: 'node-S',
    destinationId: 'node-D',
    departAtUtc: DEPART_2000_IST_UTC,
    maxExtraMinutes: 3,
  });

  assert.equal(res3.options.length, 2);
  assert.equal(res3.options[0].durationMinutes, 9);
  assert.equal(res3.options[0].affectedMetres, '180.0');
  assert.equal(res3.options[1].durationMinutes, 12);
  assert.equal(res3.options[1].affectedMetres, '0.0');
  assert.equal(res3.options[1].unknownMetres, '120.0');
  assert.ok(res3.options[1].tradeOffWarning?.includes('120 m'));
});

test('Section 11 fixture: 20:05 gate excludes Walk B even with +3 min detour', () => {
  const snapshot = buildGraphSnapshot(1, '20:05');
  const notices = createInitialNotices();

  const res = computeCampusRoutes(snapshot, notices, {
    originId: 'node-S',
    destinationId: 'node-D',
    departAtUtc: DEPART_2000_IST_UTC,
    maxExtraMinutes: 5,
  });

  assert.equal(res.options.length, 1);
  assert.equal(res.options[0].durationMinutes, 9);
  assert.ok(
    res.excludedReasons.some((r) => r.includes('20:05')),
    'Expected gate closing exclusion reason for 20:05 IST',
  );
});

test('Disconnected landmark X returns explicit no-route explanation and reachable pickup bay', () => {
  const snapshot = buildGraphSnapshot(1, '20:15');
  const notices = createInitialNotices();

  const res = computeCampusRoutes(snapshot, notices, {
    originId: 'node-S',
    destinationId: 'node-X',
    departAtUtc: DEPART_2000_IST_UTC,
    maxExtraMinutes: 5,
  });

  assert.equal(res.options.length, 0);
  assert.ok(res.noRouteReason && res.noRouteReason.includes('not connected'));
  assert.equal(res.reachablePickups.length, 1);
  assert.equal(res.reachablePickups[0].walkMinutes, 4);
});

test('Overlapping active notices on the same segment never double-count affected metres', () => {
  const snapshot = buildGraphSnapshot(2, '20:15');
  const notices: CorridorNotice[] = [
    ...createInitialNotices(),
    {
      noticeId: 'notice-overlap-ad-2',
      segmentId: 'SEG-P1-AD',
      category: 'obstruction',
      summary: 'Duplicate/overlapping obstruction notice on A-D',
      activeFromUtc: '2026-12-13T12:00:00.000Z',
      expiresAtUtc: '2027-06-01T18:30:00.000Z',
      status: 'active',
      createdAtUtc: '2026-12-13T12:00:00.000Z',
      updatedAtUtc: '2026-12-13T12:00:00.000Z',
      conditionRevision: 2,
      linkedReportCount: 1,
    },
  ];

  const res = computeCampusRoutes(snapshot, notices, {
    originId: 'node-S',
    destinationId: 'node-D',
    departAtUtc: DEPART_2000_IST_UTC,
    maxExtraMinutes: 0,
  });

  assert.equal(res.options[0].affectedMetres, '180.0');
  assert.equal(res.options[0].notices.length, 2);
});

test('Expired notices drop out automatically at query time without a background job', () => {
  const snapshot = buildGraphSnapshot(1, '20:15');
  const expiredNotices: CorridorNotice[] = [
    {
      noticeId: 'notice-expired',
      segmentId: 'SEG-P1-AD',
      category: 'lighting_fault',
      summary: 'Already expired lighting notice',
      activeFromUtc: '2026-12-13T10:00:00.000Z',
      expiresAtUtc: '2026-12-13T14:30:00.000Z', // Exactly equals departAtUtc -> expired
      status: 'active',
      createdAtUtc: '2026-12-13T10:00:00.000Z',
      updatedAtUtc: '2026-12-13T10:00:00.000Z',
      conditionRevision: 1,
      linkedReportCount: 1,
    },
  ];

  const res = computeCampusRoutes(snapshot, expiredNotices, {
    originId: 'node-S',
    destinationId: 'node-D',
    departAtUtc: DEPART_2000_IST_UTC,
    maxExtraMinutes: 3,
  });

  assert.equal(res.options[0].affectedMetres, '0.0');
  assert.equal(res.options[0].notices.length, 0);
});

test('Daylight window suppresses lighting_fault advisories while keeping obstructions active', () => {
  const snapshot = buildGraphSnapshot(1, '20:15');
  const notices = createInitialNotices();

  const potheriDay = computeCampusRoutes(snapshot, notices, {
    originId: 'node-S',
    destinationId: 'node-D',
    departAtUtc: DEPART_1000_IST_UTC,
    maxExtraMinutes: 3,
  });
  assert.equal(potheriDay.afterDarkWindow, false);
  assert.equal(potheriDay.options[0].affectedMetres, '0.0');

  const tambaramDay = computeCampusRoutes(snapshot, notices, {
    originId: 'node-T1',
    destinationId: 'node-T4',
    departAtUtc: DEPART_1000_IST_UTC,
    maxExtraMinutes: 5,
  });
  assert.equal(tambaramDay.options[0].affectedMetres, '520.0');
});

test('Overnight schedule window wraps accurately across midnight in Asia/Kolkata', () => {
  const overnightWindow = {
    days: [0], // Sunday night into Monday 05:00
    openLocal: '22:00',
    closeLocal: '05:00',
    source: 'Test',
    verifiedAtUtc: '2026-12-13T00:00:00.000Z',
  };

  // Sunday 2026-12-13 23:00 IST == 2026-12-13T17:30:00Z
  assert.equal(isWithinAccessWindow(overnightWindow, Date.parse('2026-12-13T17:30:00.000Z')), true);
  // Monday 2026-12-14 02:30 IST == 2026-12-13T21:00:00Z
  assert.equal(isWithinAccessWindow(overnightWindow, Date.parse('2026-12-13T21:00:00.000Z')), true);
  // Monday 2026-12-14 06:00 IST == 2026-12-14T00:30:00Z
  assert.equal(isWithinAccessWindow(overnightWindow, Date.parse('2026-12-14T00:30:00.000Z')), false);
});

test('NaN maxExtraMinutes and pre-opening gate times fail safely', () => {
  const snapshot = buildGraphSnapshot(1, '20:15');
  const notices = createInitialNotices();

  // NaN maxExtraMinutes must default cleanly to 0 rather than bypassing budget bounds
  const resNaN = computeCampusRoutes(snapshot, notices, {
    originId: 'node-S',
    destinationId: 'node-D',
    departAtUtc: DEPART_2000_IST_UTC,
    maxExtraMinutes: Number.NaN,
  });
  assert.equal(resNaN.options.length, 1);
  assert.equal(resNaN.options[0].durationMinutes, 9);

  // Walking at 04:00 IST (22:30Z prior UTC day) hits 05:30 IST gate opening message rather than "gate closing"
  const earlyRes = computeCampusRoutes(snapshot, notices, {
    originId: 'node-S',
    destinationId: 'node-D',
    departAtUtc: '2026-12-12T22:30:00.000Z',
    maxExtraMinutes: 5,
  });
  assert.ok(earlyRes.excludedReasons.some((r) => r.includes('opening')));
});
