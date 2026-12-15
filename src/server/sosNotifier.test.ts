import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildServerSosSmsBody,
  dispatchAutomatedSosSms,
  normalizeE164Phone,
} from './sosNotifier';

test('normalizeE164Phone handles Indian 10-digit, 0-prefixed, international, and invalid numbers', () => {
  assert.equal(normalizeE164Phone('98401 23456'), '+919840123456');
  assert.equal(normalizeE164Phone('09840123456'), '+919840123456');
  assert.equal(normalizeE164Phone('+91 98401-23456'), '+919840123456');
  assert.equal(normalizeE164Phone('123'), null);
  assert.equal(normalizeE164Phone(''), null);
});

test('dispatchAutomatedSosSms honestly returns configured=false when Twilio/MSG91 env vars are unset', async () => {
  const res = await dispatchAutomatedSosSms(
    {
      recipientPhone: '9840123456',
      walkerLabel: 'Ananya',
      reason: 'prolonged_stop',
      coordinates: { lat: 13.0111, lng: 80.2358 },
      destinationLabel: 'Guindy Metro',
      trackingUrl: 'https://nightmaps.in/?track=AbCdEfGhIjKlMnOpQrStUvWx12345678',
    },
    {},
  );
  assert.equal(res.dispatched, false);
  assert.equal(res.configured, false);
  assert.equal(res.provider, null);

  const body = buildServerSosSmsBody({
    recipientPhone: '9840123456',
    walkerLabel: 'Ananya',
    reason: 'voice_sos',
    coordinates: { lat: 13.0111, lng: 80.2358 },
    destinationLabel: 'Guindy Metro',
  });
  assert.match(body, /NIGHTMAPS SOS \(Voice SOS\)/);
  assert.ok(body.length <= 300);
});
