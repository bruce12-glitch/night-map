import assert from 'node:assert/strict';
import test from 'node:test';
import { haversineMetres } from './commuterRouting.ts';
import { decodeDigipin, encodeDigipin, formatDigipinHint } from './digipin.ts';
import { buildEmergencyAlertMessage } from './liveWalkGuidance.ts';
import { buildServerSosSmsBody } from '../server/sosNotifier.ts';

test('encodeDigipin / decodeDigipin round-trips Chennai Guindy within 5 m', () => {
  const lat = 13.0111;
  const lng = 80.2358;
  const code = encodeDigipin(lat, lng);
  assert.ok(code);
  assert.match(code, /^[FC98J327K456LMPT]{3}-[FC98J327K456LMPT]{3}-[FC98J327K456LMPT]{4}$/);

  const decoded = decodeDigipin(code);
  assert.ok(decoded);
  const driftM = haversineMetres({ lat, lng }, { lat: decoded.lat, lng: decoded.lng }).toNumber();
  assert.ok(driftM <= 5, `Expected <= 5m drift, got ${driftM.toFixed(2)}m`);
  assert.equal(decodeDigipin(code.replace(/-/g, '').toLowerCase())?.lat, decoded.lat);
});

test('encodeDigipin handles exact India bounds and rejects invalid / out-of-bounds coords', () => {
  assert.ok(encodeDigipin(2.5, 63.5));
  assert.ok(encodeDigipin(38.5, 99.5));
  assert.equal(encodeDigipin(2.49, 80.2), null);
  assert.equal(encodeDigipin(38.51, 80.2), null);
  assert.equal(encodeDigipin(13.0, 63.49), null);
  assert.equal(encodeDigipin(13.0, 99.51), null);
  assert.equal(encodeDigipin(Number.NaN, 80.2), null);
  assert.equal(encodeDigipin(13.0, Number.POSITIVE_INFINITY), null);
});

test('decodeDigipin rejects ambiguous symbols and wrong lengths', () => {
  assert.equal(decodeDigipin('000-000-0000'), null);
  assert.equal(decodeDigipin('111-III-OOOO'), null);
  assert.equal(decodeDigipin('FC9-8J3-27K'), null);
  assert.equal(decodeDigipin('FC9-8J3-27K45'), null);
  assert.equal(decodeDigipin(''), null);
});

test('SOS message builders include DIGIPIN for Chennai coordinates within SMS bounds', () => {
  const coords = { lat: 13.0111, lng: 80.2358 };
  const expectedHint = formatDigipinHint(coords);
  assert.ok(expectedHint);

  const clientMsg = buildEmergencyAlertMessage({
    walkerLabel: 'Ananya',
    originLabel: 'Anna University Main Gate',
    destinationLabel: 'Guindy Metro Station',
    coordinates: coords,
    reason: 'manual_checkin',
  });
  assert.ok(clientMsg.includes(expectedHint));

  const serverSms = buildServerSosSmsBody({
    recipientPhone: '+919876543210',
    walkerLabel: 'Ananya',
    reason: 'voice_sos',
    coordinates: coords,
    destinationLabel: 'Guindy Metro Station',
  });
  assert.ok(serverSms.includes(expectedHint));
  assert.ok(serverSms.length <= 300);

  // Outside India bounds: omits DIGIPIN cleanly without throwing
  const foreignSms = buildServerSosSmsBody({
    recipientPhone: '+447700900123',
    walkerLabel: 'Guest',
    reason: 'manual_checkin',
    coordinates: { lat: 51.5074, lng: -0.1278 },
    destinationLabel: 'Station',
  });
  assert.ok(!foreignSms.includes('DIGIPIN'));
});
