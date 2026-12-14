import type { LatLng } from './types';

export type ProviderId = 'uber' | 'ola' | 'rapido';

export interface RideEndpoint {
  label: string;
  addressLine1: string;
  position: LatLng;
}

export interface ProviderConfig {
  uberClientId?: string;
  olaUtmSource?: string;
}

export interface ProviderHandoffPreview {
  providerId: ProviderId;
  providerName: string;
  mode: 'deep_link' | 'manual_copy_only';
  available: boolean;
  availabilityReason: string;
  handoffUrl: string | null;
  pickupCopyText: string;
  dropoffCopyText: string;
  disclaimer: string;
  capabilities: {
    prefillsPickup: boolean;
    prefillsDropoff: boolean;
    showsLiveFare: false;
    confirmsBooking: false;
  };
}

const ALLOWED_PROVIDER_HOSTS = new Set(['m.uber.com', 'book.olacabs.com']);

export function isValidCoordinate(pos: LatLng | null | undefined): pos is LatLng {
  if (!pos) return false;
  return (
    typeof pos.lat === 'number' &&
    typeof pos.lng === 'number' &&
    Number.isFinite(pos.lat) &&
    Number.isFinite(pos.lng) &&
    pos.lat >= -90 &&
    pos.lat <= 90 &&
    pos.lng >= -180 &&
    pos.lng <= 180
  );
}

export function validateApprovedHttpsUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS provider handoff URLs are permitted.');
  }
  if (!ALLOWED_PROVIDER_HOSTS.has(parsed.hostname)) {
    throw new Error(`Provider host "${parsed.hostname}" is not on the approved allowlist.`);
  }
  if (parsed.port !== '' || parsed.username !== '' || parsed.password !== '') {
    throw new Error('Provider URLs cannot specify custom ports or credentials.');
  }
  return parsed.toString();
}

function sanitizeLine(input: string): string {
  return input.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 180);
}

/**
 * Build validated ride handoff previews per Pilot Guide §7 & §13E:
 * - Uber: https://m.uber.com/looking with single-encoded JSON pickup & drop[0] objects
 * - Ola: Gated behind configured utm_source affiliate identifier
 * - Rapido: Manual copy actions for pickup and drop-off (per Chennai guidance)
 */
export function buildProviderHandoff(
  providerId: ProviderId,
  pickup: RideEndpoint,
  dropoff: RideEndpoint,
  config: ProviderConfig = {},
): ProviderHandoffPreview {
  if (!isValidCoordinate(pickup.position) || !isValidCoordinate(dropoff.position)) {
    throw new Error('Both pickup and destination coordinates must be valid WGS84 latitude/longitude values.');
  }

  const samePoint =
    Math.abs(pickup.position.lat - dropoff.position.lat) < 0.00001 &&
    Math.abs(pickup.position.lng - dropoff.position.lng) < 0.00001;
  if (samePoint) {
    throw new Error('Pickup and destination coordinates cannot be identical.');
  }

  const pickupAddress = sanitizeLine(pickup.addressLine1) || sanitizeLine(pickup.label);
  const dropoffAddress = sanitizeLine(dropoff.addressLine1) || sanitizeLine(dropoff.label);
  const pickupCopyText = `${pickupAddress} (${pickup.position.lat.toFixed(5)}, ${pickup.position.lng.toFixed(5)})`;
  const dropoffCopyText = `${dropoffAddress} (${dropoff.position.lat.toFixed(5)}, ${dropoff.position.lng.toFixed(5)})`;

  if (providerId === 'uber') {
    const url = new URL('https://m.uber.com/looking');
    if (config.uberClientId && config.uberClientId.trim()) {
      url.searchParams.set('client_id', config.uberClientId.trim());
    }
    // Single-encoded JSON location objects supporting Tamil script, spaces, and ampersands
    url.searchParams.set(
      'pickup',
      JSON.stringify({
        latitude: Number(pickup.position.lat.toFixed(6)),
        longitude: Number(pickup.position.lng.toFixed(6)),
        addressLine1: pickupAddress,
      }),
    );
    url.searchParams.set(
      'drop[0]',
      JSON.stringify({
        latitude: Number(dropoff.position.lat.toFixed(6)),
        longitude: Number(dropoff.position.lng.toFixed(6)),
        addressLine1: dropoffAddress,
      }),
    );

    const validated = validateApprovedHttpsUrl(url.toString());
    return {
      providerId: 'uber',
      providerName: 'Uber',
      mode: 'deep_link',
      available: true,
      availabilityReason: 'Opens Uber mobile web handoff with prefilled pickup and destination pins.',
      handoffUrl: validated,
      pickupCopyText,
      dropoffCopyText,
      disclaimer:
        'Opening Uber records a handoff attempt only. Uber confirms driver availability, fare, and booking inside their app.',
      capabilities: {
        prefillsPickup: true,
        prefillsDropoff: true,
        showsLiveFare: false,
        confirmsBooking: false,
      },
    };
  }

  if (providerId === 'ola') {
    const utmSource = config.olaUtmSource?.trim();
    if (!utmSource) {
      return {
        providerId: 'ola',
        providerName: 'Ola',
        mode: 'manual_copy_only',
        available: false,
        availabilityReason:
          'Ola affiliate identifier (VITE_OLA_UTM_SOURCE) is not configured in this pilot environment. Copy addresses below to enter in the Ola app.',
        handoffUrl: null,
        pickupCopyText,
        dropoffCopyText,
        disclaimer: 'Manual copy fallback active. Ola confirms availability and fare directly in their app.',
        capabilities: {
          prefillsPickup: false,
          prefillsDropoff: false,
          showsLiveFare: false,
          confirmsBooking: false,
        },
      };
    }

    const url = new URL('https://book.olacabs.com/');
    url.searchParams.set('utm_source', utmSource);
    url.searchParams.set('lat', pickup.position.lat.toFixed(6));
    url.searchParams.set('lng', pickup.position.lng.toFixed(6));
    url.searchParams.set('drop_lat', dropoff.position.lat.toFixed(6));
    url.searchParams.set('drop_lng', dropoff.position.lng.toFixed(6));
    url.searchParams.set('landing_page', 'bk');

    const validated = validateApprovedHttpsUrl(url.toString());
    return {
      providerId: 'ola',
      providerName: 'Ola',
      mode: 'deep_link',
      available: true,
      availabilityReason: 'Opens Ola web booking handoff using configured affiliate identifier.',
      handoffUrl: validated,
      pickupCopyText,
      dropoffCopyText,
      disclaimer: 'Opening Ola records a handoff attempt only. Ola confirms vehicle availability and fare.',
      capabilities: {
        prefillsPickup: true,
        prefillsDropoff: true,
        showsLiveFare: false,
        confirmsBooking: false,
      },
    };
  }

  // Rapido: manual copy fallback per Guide §7 (no verified public prefill link for Chennai)
  return {
    providerId: 'rapido',
    providerName: 'Rapido',
    mode: 'manual_copy_only',
    available: true,
    availabilityReason:
      'Use separate copy buttons below to paste pickup and destination directly into the Rapido app (Chennai manual workflow).',
    handoffUrl: null,
    pickupCopyText,
    dropoffCopyText,
    disclaimer: 'No automated link is sent to Rapido. Copy both addresses and confirm fare inside Rapido.',
    capabilities: {
      prefillsPickup: false,
      prefillsDropoff: false,
      showsLiveFare: false,
      confirmsBooking: false,
    },
  };
}
