import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { verifyFirebaseIdToken } from './firebaseAuth.ts';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const kid = 'test-kid-1';
const projectId = 'test-nightmaps-proj';

function signJwt(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', kid },
): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

test('verifyFirebaseIdToken accepts valid RS256 token and rejects tampered/invalid claims', async () => {
  const now = 1_760_000_000;
  const certs = { [kid]: publicPem };
  const basePayload = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: 'uid-chennai-student-01',
    iat: now - 60,
    exp: now + 3600,
    email: 'student@example.edu',
    email_verified: true,
    name: 'Ananya',
  };

  const valid = signJwt(basePayload);
  const user = await verifyFirebaseIdToken(`Bearer ${valid}`, { projectId, certs, nowSeconds: now });
  assert.deepEqual(user, {
    uid: 'uid-chennai-student-01',
    email: 'student@example.edu',
    emailVerified: true,
    name: 'Ananya',
    projectId,
  });

  // Wrong audience
  assert.equal(
    await verifyFirebaseIdToken(`Bearer ${signJwt({ ...basePayload, aud: 'other-proj' })}`, {
      projectId,
      certs,
      nowSeconds: now,
    }),
    null,
  );
  // Wrong issuer
  assert.equal(
    await verifyFirebaseIdToken(`Bearer ${signJwt({ ...basePayload, iss: 'https://evil.example' })}`, {
      projectId,
      certs,
      nowSeconds: now,
    }),
    null,
  );
  // Expired
  assert.equal(
    await verifyFirebaseIdToken(`Bearer ${signJwt({ ...basePayload, exp: now - 1 })}`, {
      projectId,
      certs,
      nowSeconds: now,
    }),
    null,
  );
  // Wrong alg / none
  assert.equal(
    await verifyFirebaseIdToken(`Bearer ${signJwt(basePayload, { alg: 'none', kid })}`, {
      projectId,
      certs,
      nowSeconds: now,
    }),
    null,
  );
  // Tampered payload
  const [h, , s] = valid.split('.');
  const forged = Buffer.from(JSON.stringify({ ...basePayload, sub: 'admin' })).toString('base64url');
  assert.equal(
    await verifyFirebaseIdToken(`Bearer ${h}.${forged}.${s}`, { projectId, certs, nowSeconds: now }),
    null,
  );
  // Missing / non-Bearer header
  assert.equal(await verifyFirebaseIdToken(undefined, { projectId, certs, nowSeconds: now }), null);
  assert.equal(await verifyFirebaseIdToken(`Basic ${valid}`, { projectId, certs, nowSeconds: now }), null);
});
