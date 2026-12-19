import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface FirebaseVerifiedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  projectId: string;
}

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;

export function getFirebaseProjectId(): string {
  const fromEnv = process.env.FIREBASE_PROJECT_ID?.trim();
  if (fromEnv) return fromEnv;
  try {
    const cfgPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../firebase-applet-config.json',
    );
    const parsed = JSON.parse(readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    return (parsed.projectId ?? '').trim();
  } catch {
    return '';
  }
}

function parseMaxAgeMs(cacheControl: string | null): number {
  const match = cacheControl?.match(/max-age=(\d+)/i);
  const seconds = match ? Number.parseInt(match[1], 10) : 3600;
  if (!Number.isFinite(seconds) || seconds <= 0) return 300_000;
  return Math.min(seconds * 1000, 6 * 3_600_000);
}

async function fetchGoogleCerts(): Promise<Record<string, string>> {
  if (certCache && Date.now() < certCache.expiresAtMs) {
    return certCache.certs;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(CERTS_URL, { signal: controller.signal });
    if (!res.ok) throw new Error(`Cert fetch HTTP ${res.status}`);
    const certs = (await res.json()) as Record<string, string>;
    certCache = {
      certs,
      expiresAtMs: Date.now() + parseMaxAgeMs(res.headers.get('cache-control')),
    };
    return certs;
  } finally {
    clearTimeout(timer);
  }
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const decoded = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(decoded) as T;
  } catch {
    return null;
  }
}

export interface VerifyFirebaseTokenOptions {
  projectId?: string;
  certs?: Record<string, string>;
  nowSeconds?: number;
}

/**
 * Verifies a Firebase Auth ID token (RS256 JWT) using Google's public X.509 certs
 * without requiring the heavy `firebase-admin` SDK or service account files.
 * Returns null on any malformed, expired, wrong-audience, or untrusted token.
 */
export async function verifyFirebaseIdToken(
  authHeader: string | undefined,
  options: VerifyFirebaseTokenOptions = {},
): Promise<FirebaseVerifiedUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const projectId = (options.projectId ?? getFirebaseProjectId()).trim();
  if (!projectId) return null;

  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(parts[0]);
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  let certs: Record<string, string>;
  if (options.certs) {
    certs = options.certs;
  } else {
    try {
      certs = await fetchGoogleCerts();
    } catch {
      return null;
    }
  }

  const certPem = certs[header.kid];
  if (!certPem) return null;

  const signedContent = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  let signature: Buffer;
  try {
    signature = Buffer.from(parts[2], 'base64url');
  } catch {
    return null;
  }

  let validSig = false;
  try {
    validSig = crypto.verify('RSA-SHA256', signedContent, certPem, signature);
  } catch {
    return null;
  }
  if (!validSig) return null;

  const payload = decodeBase64UrlJson<{
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>(parts[1]);
  if (!payload) return null;

  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload.iss !== expectedIssuer) return null;
  if (payload.aud !== projectId) return null;
  if (typeof payload.sub !== 'string' || payload.sub.length < 1 || payload.sub.length > 128) {
    return null;
  }
  if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
  if (typeof payload.iat !== 'number' || payload.iat > now + 300) return null;

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : null,
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === 'string' ? payload.name : null,
    projectId,
  };
}
