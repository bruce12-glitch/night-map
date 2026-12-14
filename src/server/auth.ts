import crypto from 'node:crypto';
import type { Role } from '../domain/types';

export interface SessionPrincipal {
  memberId: string;
  displayLabel: string;
  role: Role;
  campusScope: 'chennai-pilot';
  issuedAtUtc: string;
  expiresAtMs: number;
}

export interface DemoPersona {
  id: string;
  memberId: string;
  displayLabel: string;
  role: Exclude<Role, 'anonymous'>;
  description: string;
}

export const DEMO_PERSONAS: DemoPersona[] = [
  {
    id: 'student-a',
    memberId: 'stu-potheri-01',
    displayLabel: 'Student A (Pilot Reviewer)',
    role: 'student',
    description: 'Submit condition reports and track private receipts',
  },
  {
    id: 'student-b',
    memberId: 'stu-tambaram-02',
    displayLabel: 'Student B (Commuter)',
    role: 'student',
    description: 'Verify private report isolation across student accounts',
  },
  {
    id: 'moderator-1',
    memberId: 'mod-chennai-01',
    displayLabel: 'Moderator 1 (Lead Reviewer)',
    role: 'moderator',
    description: 'Review reports, publish lighting notices, and resolve advisories',
  },
  {
    id: 'moderator-2',
    memberId: 'mod-chennai-02',
    displayLabel: 'Moderator 2 (Backup Rota)',
    role: 'moderator',
    description: 'Test concurrent moderation conflict detection (409)',
  },
];

// Ephemeral fallback key only in non-production environments — never written to disk
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32).toString('hex');

function getConfiguredSigningSecret(): string | null {
  const configured = process.env.NIGHTWALK_SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : null;
}

function getSigningSecret(): string {
  const configured = getConfiguredSigningSecret();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('NIGHTWALK_SESSION_SECRET (min 16 chars) must be configured in production.');
  }
  return EPHEMERAL_FALLBACK_KEY;
}

function base64UrlEncode(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function signPayload(encodedPayload: string): string {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');
}

export function issueSessionToken(personaId: string): {
  token: string;
  principal: SessionPrincipal;
} | null {
  const persona = DEMO_PERSONAS.find((p) => p.id === personaId);
  if (!persona) return null;

  const now = Date.now();
  const principal: SessionPrincipal = {
    memberId: persona.memberId,
    displayLabel: persona.displayLabel,
    role: persona.role,
    campusScope: 'chennai-pilot',
    issuedAtUtc: new Date(now).toISOString(),
    expiresAtMs: now + 8 * 60 * 60 * 1000, // 8-hour pilot shift token
  };

  const encoded = base64UrlEncode(JSON.stringify(principal));
  const signature = signPayload(encoded);
  return {
    token: `${encoded}.${signature}`,
    principal,
  };
}

export function verifySessionToken(authHeader: string | undefined): SessionPrincipal | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  if (process.env.NODE_ENV === 'production' && !getConfiguredSigningSecret()) {
    return null;
  }
  const raw = authHeader.slice('Bearer '.length).trim();
  const parts = raw.split('.');
  if (parts.length !== 2) return null;

  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = signPayload(encoded);
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(encoded)) as SessionPrincipal;
    if (!parsed || typeof parsed.memberId !== 'string' || typeof parsed.expiresAtMs !== 'number') {
      return null;
    }
    if (Date.now() > parsed.expiresAtMs) return null;
    if (parsed.role !== 'student' && parsed.role !== 'moderator') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function maskIdentifier(id: string): string {
  if (id.length <= 4) return '****';
  return `****${id.slice(-4)}`;
}
