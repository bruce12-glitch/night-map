import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProviderHandoff, validateApprovedHttpsUrl } from './providers';

const PICKUP = {
  label: 'GST Bay P1',
  addressLine1: 'GST Road Service Layby, Potheri & Gate 1',
  position: { lat: 12.8211, lng: 80.0424 },
};

const DROPOFF_TAMIL = {
  label: 'Tambaram Station',
  addressLine1: 'தாம்பரம் ரயில் நிலையம் & West Bus Stand',
  position: { lat: 12.9258, lng: 80.1182 },
};

test('Uber handoff encodes Tamil characters, spaces, and ampersands safely once', () => {
  const preview = buildProviderHandoff('uber', PICKUP, DROPOFF_TAMIL, {
    uberClientId: 'pilot_client_123',
  });

  assert.equal(preview.available, true);
  assert.ok(preview.handoffUrl);
  const parsed = new URL(preview.handoffUrl);
  assert.equal(parsed.protocol, 'https:');
  assert.equal(parsed.hostname, 'm.uber.com');
  assert.equal(parsed.searchParams.get('client_id'), 'pilot_client_123');

  const decodedDrop = JSON.parse(parsed.searchParams.get('drop[0]') || '{}') as {
    addressLine1: string;
    latitude: number;
    longitude: number;
  };
  assert.equal(decodedDrop.addressLine1, 'தாம்பரம் ரயில் நிலையம் & West Bus Stand');
  assert.equal(decodedDrop.latitude, 12.9258);
  assert.equal(decodedDrop.longitude, 80.1182);
  assert.equal(preview.capabilities.confirmsBooking, false);
});

test('Ola is gated behind configured utm_source and falls back to manual copy when unset', () => {
  const unconfigured = buildProviderHandoff('ola', PICKUP, DROPOFF_TAMIL, {});
  assert.equal(unconfigured.available, false);
  assert.equal(unconfigured.mode, 'manual_copy_only');
  assert.equal(unconfigured.handoffUrl, null);

  const configured = buildProviderHandoff('ola', PICKUP, DROPOFF_TAMIL, {
    olaUtmSource: 'chennai_pilot_01',
  });
  assert.equal(configured.available, true);
  assert.equal(configured.mode, 'deep_link');
  assert.ok(configured.handoffUrl?.startsWith('https://book.olacabs.com/'));
});

test('Rapido provides manual copy strings without fabricating a deep link', () => {
  const rapido = buildProviderHandoff('rapido', PICKUP, DROPOFF_TAMIL, {});
  assert.equal(rapido.mode, 'manual_copy_only');
  assert.equal(rapido.handoffUrl, null);
  assert.ok(rapido.pickupCopyText.includes('12.82110'));
  assert.ok(rapido.dropoffCopyText.includes('தாம்பரம்'));
});

test('Invalid coordinates and unapproved hosts are strictly rejected', () => {
  assert.throws(() =>
    buildProviderHandoff(
      'uber',
      { ...PICKUP, position: { lat: 95, lng: 80.04 } },
      DROPOFF_TAMIL,
    ),
  );

  assert.throws(() =>
    buildProviderHandoff('uber', PICKUP, { ...PICKUP }),
  );

  assert.throws(() => validateApprovedHttpsUrl('http://m.uber.com/looking'));
  assert.throws(() => validateApprovedHttpsUrl('https://evil.example.com/looking'));
});
