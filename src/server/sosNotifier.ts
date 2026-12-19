import { formatDigipinHint } from '../domain/digipin';
import { maskIdentifier } from './auth';

export interface SosSmsPayload {
  recipientPhone: string;
  walkerLabel: string;
  reason: 'prolonged_stop' | 'voice_sos' | 'manual_checkin';
  coordinates: { lat: number; lng: number };
  destinationLabel: string;
  trackingUrl?: string;
}

export interface SosNotifyResult {
  dispatched: boolean;
  configured: boolean;
  provider: 'twilio' | 'msg91' | null;
  message: string;
  providerReferenceId?: string;
}

/**
 * Normalizes a phone string into E.164 format (defaulting 10-digit Indian mobile numbers to +91).
 * Returns null if the number is invalid or too short.
 */
export function normalizeE164Phone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `+91${digits}`;
  }
  if (digits.length === 11 && /^0[6-9]/.test(digits)) {
    return `+91${digits.slice(1)}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export function buildServerSosSmsBody(payload: SosSmsPayload): string {
  const reasonLabel =
    payload.reason === 'voice_sos'
      ? 'Voice SOS'
      : payload.reason === 'prolonged_stop'
        ? 'Unanswered 4m stop check-in'
        : 'Manual safety check-in';
  const coords = `${payload.coordinates.lat.toFixed(5)},${payload.coordinates.lng.toFixed(5)}`;
  const digipinHint = formatDigipinHint(payload.coordinates);
  const digipinPart = digipinHint ? ` ${digipinHint}` : '';
  const linkPart = payload.trackingUrl ? ` Live: ${payload.trackingUrl}` : '';
  return `NIGHTMAPS SOS (${reasonLabel}): ${payload.walkerLabel} heading to ${payload.destinationLabel}. GPS ${coords}${digipinPart}.${linkPart}`.slice(
    0,
    300,
  );
}

/**
 * Dispatches a real server-side emergency SMS via Twilio or MSG91 when credentials are
 * configured via environment variables. Never fakes or mocks delivery when unset.
 */
export async function dispatchAutomatedSosSms(
  payload: SosSmsPayload,
  env: NodeJS.ProcessEnv = process.env,
): Promise<SosNotifyResult> {
  const e164 = normalizeE164Phone(payload.recipientPhone);
  if (!e164) {
    return {
      dispatched: false,
      configured: Boolean(
        (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM_NUMBER) ||
          env.MSG91_AUTH_KEY,
      ),
      provider: null,
      message: 'Emergency contact phone number must be a valid 10–15 digit phone number.',
    };
  }

  const smsBody = buildServerSosSmsBody(payload);
  const maskedRecipient = maskIdentifier(e164);

  // 1. Real Twilio REST API integration
  const twilioSid = env.TWILIO_ACCOUNT_SID?.trim();
  const twilioToken = env.TWILIO_AUTH_TOKEN?.trim();
  const twilioFrom = env.TWILIO_FROM_NUMBER?.trim();
  if (twilioSid && twilioToken && twilioFrom) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const form = new URLSearchParams({
        To: e164,
        From: twilioFrom,
        Body: smsBody,
      });
      const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`, 'utf8').toString('base64');
      const resp = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
          signal: controller.signal,
        },
      );
      if (!resp.ok) {
        console.warn(`Twilio SOS SMS failed (HTTP ${resp.status}) for ${maskedRecipient}`);
        return {
          dispatched: false,
          configured: true,
          provider: 'twilio',
          message: 'Twilio gateway rejected the SMS request. Use WhatsApp or direct SMS immediately.',
        };
      }
      const data = (await resp.json()) as { sid?: string };
      return {
        dispatched: true,
        configured: true,
        provider: 'twilio',
        providerReferenceId: data.sid,
        message: 'Automated SOS SMS dispatched via Twilio.',
      };
    } catch {
      console.warn(`Twilio SOS SMS network/timeout error for ${maskedRecipient}`);
      return {
        dispatched: false,
        configured: true,
        provider: 'twilio',
        message: 'Twilio gateway timed out. Use WhatsApp or direct SMS immediately.',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  // 2. Real MSG91 Flow/SMS API integration (popular in India/Chennai)
  const msg91Key = env.MSG91_AUTH_KEY?.trim();
  const msg91TemplateId = env.MSG91_TEMPLATE_ID?.trim();
  if (msg91Key && msg91TemplateId) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch('https://control.msg91.com/api/v5/flow/', {
        method: 'POST',
        headers: {
          authkey: msg91Key,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          template_id: msg91TemplateId,
          short_url: '0',
          recipients: [
            {
              mobiles: e164.replace(/^\+/, ''),
              walker: payload.walkerLabel,
              destination: payload.destinationLabel,
              coords: `${payload.coordinates.lat.toFixed(5)},${payload.coordinates.lng.toFixed(5)}`,
              tracking_url: payload.trackingUrl ?? '',
            },
          ],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        console.warn(`MSG91 SOS SMS failed (HTTP ${resp.status}) for ${maskedRecipient}`);
        return {
          dispatched: false,
          configured: true,
          provider: 'msg91',
          message: 'MSG91 gateway rejected the SMS request. Use WhatsApp or direct SMS immediately.',
        };
      }
      const data = (await resp.json()) as { request_id?: string };
      return {
        dispatched: true,
        configured: true,
        provider: 'msg91',
        providerReferenceId: data.request_id,
        message: 'Automated SOS SMS dispatched via MSG91.',
      };
    } catch {
      console.warn(`MSG91 SOS SMS network/timeout error for ${maskedRecipient}`);
      return {
        dispatched: false,
        configured: true,
        provider: 'msg91',
        message: 'MSG91 gateway timed out. Use WhatsApp or direct SMS immediately.',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  // Honest unconfigured response — never pretends an SMS was sent
  return {
    dispatched: false,
    configured: false,
    provider: null,
    message:
      'Automated server SMS is not configured (set TWILIO_* or MSG91_* env vars). Use one-tap WhatsApp or SMS alert.',
  };
}
