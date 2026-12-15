import express from 'express';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  app,
  createProductionSecurityMiddleware,
  getMissingProductionSecuritySecrets,
  store,
} from '../server';
import {
  assertProductionSessionSecret,
  isSessionSecretConfigured,
  setSessionCookies,
} from '../server/middleware/adminAuth';
import { loginAs } from './helpers/authTestHelper';

describe('Security Fix 3: Cookie Sessions, CSRF, Mandatory AUTH_SESSION_SECRET, Revocation & Scoped Dev Tokens', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalSessionSecret = process.env.AUTH_SESSION_SECRET;

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    await store.resetForTests({ empty: false });
  });

  const originalEncryptionKey = process.env.FIELD_ENCRYPTION_KEY;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalSessionSecret === undefined) {
      delete process.env.AUTH_SESSION_SECRET;
    } else {
      process.env.AUTH_SESSION_SECRET = originalSessionSecret;
    }
    if (originalEncryptionKey === undefined) {
      delete process.env.FIELD_ENCRYPTION_KEY;
    } else {
      process.env.FIELD_ENCRYPTION_KEY = originalEncryptionKey;
    }
  });

  it('enforces AUTH_SESSION_SECRET >= 32 chars in production and fails closed (503) on protected routes while keeping /api/health responsive', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.AUTH_SESSION_SECRET;
    delete process.env.FIELD_ENCRYPTION_KEY;
    expect(isSessionSecretConfigured()).toBe(false);
    expect(() => assertProductionSessionSecret()).toThrow(/AUTH_SESSION_SECRET/i);
    expect(getMissingProductionSecuritySecrets()).toEqual([
      'AUTH_SESSION_SECRET',
      'FIELD_ENCRYPTION_KEY',
    ]);

    process.env.AUTH_SESSION_SECRET = 'too-short-secret-under-32';
    expect(isSessionSecretConfigured()).toBe(false);
    expect(() => assertProductionSessionSecret()).toThrow(/32 characters/i);

    const gatedApp = express();
    gatedApp.get('/api/health', (_req, res) => {
      const missing = getMissingProductionSecuritySecrets();
      res.json({ status: missing.length === 0 ? 'ok' : 'degraded', ready: missing.length === 0 });
    });
    gatedApp.use('/api', createProductionSecurityMiddleware({ enforceInTest: true }));
    gatedApp.post('/api/auth/login', (_req, res) => res.json({ ok: true }));

    const healthMissing = await request(gatedApp).get('/api/health');
    expect(healthMissing.status).toBe(200);
    expect(healthMissing.body.ready).toBe(false);

    const blockedLogin = await request(gatedApp).post('/api/auth/login');
    expect(blockedLogin.status).toBe(503);
    expect(blockedLogin.body.code).toBe('SERVER_MISCONFIGURED');

    process.env.AUTH_SESSION_SECRET = 'a'.repeat(32);
    process.env.FIELD_ENCRYPTION_KEY = 'b'.repeat(32);
    expect(isSessionSecretConfigured()).toBe(true);
    expect(() => assertProductionSessionSecret()).not.toThrow();

    const healthReady = await request(gatedApp).get('/api/health');
    expect(healthReady.status).toBe(200);
    expect(healthReady.body.ready).toBe(true);
    expect((await request(gatedApp).post('/api/auth/login')).status).toBe(200);
  });

  it('issues HttpOnly + SameSite=Lax (+ Secure in prod/HTTPS) cookies, never returns auth tokens in JSON, and rejects Bearer session JWTs', async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const adminCred = devCredentials.find((c) => c.role === 'Admin')!;

    // Simulate HTTPS / Vercel proxy so Secure flag is emitted cleanly
    const loginRes = await request(app)
      .post('/api/auth/login')
      .set('x-forwarded-proto', 'https')
      .send({ email: adminCred.email, password: adminCred.password });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeUndefined();
    expect(JSON.stringify(loginRes.body)).not.toContain('elimunest_v1.');

    const cookies = loginRes.headers['set-cookie'];
    const arr = Array.isArray(cookies) ? cookies : cookies ? [cookies] : [];
    const sessionCookieHeader = arr.find((c) => c.startsWith('elimunest_session='));
    const csrfCookieHeader = arr.find((c) => c.startsWith('elimunest_csrf='));

    expect(sessionCookieHeader).toBeTruthy();
    expect(sessionCookieHeader).toMatch(/HttpOnly/i);
    expect(sessionCookieHeader).toMatch(/SameSite=Lax/i);
    expect(sessionCookieHeader).toMatch(/Secure/i);

    expect(csrfCookieHeader).toBeTruthy();
    expect(csrfCookieHeader).not.toMatch(/HttpOnly/i);
    expect(csrfCookieHeader).toMatch(/SameSite=Lax/i);

    // Extracting raw cookie value and sending it as Authorization: Bearer must be rejected (401)
    const rawCookieVal = decodeURIComponent(
      (sessionCookieHeader!.split(';')[0] || '').replace(/^elimunest_session=/, '')
    );
    const bearerReject = await request(app)
      .get('/api/auth/session')
      .set('Authorization', `Bearer ${rawCookieVal}`);
    expect(bearerReject.status).toBe(401);

    // Verify HTTPS dev-preview cookies use SameSite=None; Secure; Partitioned for iframe compatibility
    const devCookieApp = express();
    devCookieApp.post('/dev-cookies', (req, res) => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevVitest = process.env.VITEST;
      process.env.NODE_ENV = 'development';
      delete process.env.VITEST;
      try {
        setSessionCookies(req, res, 'test-token', new Date(Date.now() + 60_000).toISOString());
      } finally {
        process.env.NODE_ENV = prevNodeEnv;
        if (prevVitest === undefined) delete process.env.VITEST;
        else process.env.VITEST = prevVitest;
      }
      res.json({ ok: true });
    });
    const devCookieRes = await request(devCookieApp)
      .post('/dev-cookies')
      .set('x-forwarded-proto', 'https');
    const devCookies = Array.isArray(devCookieRes.headers['set-cookie'])
      ? devCookieRes.headers['set-cookie']
      : [];
    expect(devCookies.find((c) => c.startsWith('elimunest_session='))).toMatch(/SameSite=None/i);
    expect(devCookies.find((c) => c.startsWith('elimunest_session='))).toMatch(/Partitioned/i);
    expect(devCookies.find((c) => c.startsWith('elimunest_csrf='))).toMatch(/SameSite=None/i);
    expect(devCookies.find((c) => c.startsWith('elimunest_csrf='))).toMatch(/Partitioned/i);
  });

  it('enforces CSRF double-submit token and Origin/Referer checks on state-changing requests', async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const adminCred = devCredentials.find((c) => c.role === 'Admin')!;
    const { client } = await loginAs(app, adminCred.email, adminCred.password, 'AdminCsrf2026!');

    // Missing x-csrf-token header -> 403 CSRF_INVALID
    const missingCsrf = await client
      .post('/api/students/enroll', { skipCsrf: true })
      .send({
        fullName: 'CSRF Blocked',
        dateOfBirth: '2014-05-05',
        gender: 'Female',
        grade: 'Grade 6',
        section: 'A',
        guardianName: 'Parent CSRF',
        guardianPhone: '0722111000',
      });
    expect(missingCsrf.status).toBe(403);
    expect(missingCsrf.body.code).toBe('CSRF_INVALID');

    // Mismatched x-csrf-token -> 403 CSRF_INVALID
    const wrongCsrf = await client
      .post('/api/students/enroll', { skipCsrf: true })
      .set('x-csrf-token', 'forged-csrf-token-value')
      .send({
        fullName: 'CSRF Blocked 2',
        dateOfBirth: '2014-05-05',
        gender: 'Female',
        grade: 'Grade 6',
        section: 'A',
        guardianName: 'Parent CSRF',
        guardianPhone: '0722111000',
      });
    expect(wrongCsrf.status).toBe(403);
    expect(wrongCsrf.body.code).toBe('CSRF_INVALID');

    // Cross-site Origin even with CSRF token -> 403 (CORS/Origin rejection)
    const evilOrigin = await client
      .post('/api/students/enroll')
      .set('Origin', 'https://evil-attacker.example')
      .send({
        fullName: 'Evil Origin Blocked',
        dateOfBirth: '2014-05-05',
        gender: 'Female',
        grade: 'Grade 6',
        section: 'A',
        guardianName: 'Parent CSRF',
        guardianPhone: '0722111000',
      });
    expect(evilOrigin.status).toBe(403);

    // Cross-site Referer -> 403 CSRF_INVALID
    const evilReferer = await client
      .post('/api/students/enroll')
      .set('Referer', 'https://evil-attacker.example/exploit.html')
      .send({
        fullName: 'Evil Referer Blocked',
        dateOfBirth: '2014-05-05',
        gender: 'Female',
        grade: 'Grade 6',
        section: 'A',
        guardianName: 'Parent CSRF',
        guardianPhone: '0722111000',
      });
    expect(evilReferer.status).toBe(403);
    expect(evilReferer.body.code).toBe('CSRF_INVALID');

    // Valid CSRF token succeeds
    const allowed = await client.post('/api/students/enroll').send({
      fullName: 'CSRF Validated Student',
      dateOfBirth: '2014-05-05',
      gender: 'Female',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Parent Valid',
      guardianPhone: '0722111999',
    });
    expect(allowed.status).toBe(201);
  });

  it('revokes individual sessions on /logout and revokes all devices on /logout-all', async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const adminCred = devCredentials.find((c) => c.role === 'Admin')!;
    const device1 = await loginAs(app, adminCred.email, adminCred.password, 'AdminDevices2026!');
    expect(device1.res.status).toBe(200);

    const device2 = await loginAs(app, adminCred.email, 'AdminDevices2026!');
    expect(device2.res.status).toBe(200);

    const device3 = await loginAs(app, adminCred.email, 'AdminDevices2026!');
    expect(device3.res.status).toBe(200);

    // Logout on device 1 revokes device 1 only; device 2 stays active
    const device1Copy = device1.client.clone();
    const out1 = await device1.client.post('/api/auth/logout');
    expect(out1.status).toBe(200);

    expect((await device1Copy.get('/api/auth/session')).status).toBe(401);
    expect((await device2.client.get('/api/auth/session')).status).toBe(200);

    // Logout-all from device 2 revokes device 2 AND device 3 immediately
    const device2Copy = device2.client.clone();
    const outAll = await device2.client.post('/api/auth/logout-all');
    expect(outAll.status).toBe(200);
    expect(outAll.body.revokedAll).toBe(true);

    expect((await device2Copy.get('/api/auth/session')).status).toBe(401);
    expect((await device3.client.get('/api/auth/session')).status).toBe(401);
  });

  it('stores only SHA-256 hashes for Developer API tokens and enforces scopes, expiry, and revocation', async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const devCred = devCredentials.find((c) => c.role === 'Developer')!;
    const { client: devClient } = await loginAs(
      app,
      devCred.email,
      devCred.password,
      'DevApiTokenPass2026!'
    );

    // Create telemetry-only API token
    const createRes = await devClient.post('/api/dev/api-tokens').send({
      name: 'CI Telemetry Poller',
      scopes: ['dev:telemetry'],
      ttlDays: 30,
    });
    expect(createRes.status).toBe(201);
    const plaintextToken = createRes.body.plaintextToken as string;
    const tokenId = createRes.body.apiToken.id as string;
    expect(plaintextToken).toMatch(/^en_dev_/);

    // Server persistence must store only tokenHash, never plaintextToken
    const exportedJson = JSON.stringify(store.exportDatabaseState().state.developerApiTokens || []);
    expect(exportedJson).not.toContain(plaintextToken);
    expect(createRes.body.apiToken.tokenHash).toBeUndefined();

    // Listing tokens never discloses hash or plaintext
    const listRes = await devClient.get('/api/dev/api-tokens');
    expect(listRes.status).toBe(200);
    expect(JSON.stringify(listRes.body)).not.toContain(plaintextToken);

    // Scope enforcement: telemetry succeeds (200), tenants fails (403)
    const okTelemetry = await request(app)
      .get('/api/dev/telemetry')
      .set('Authorization', `Bearer ${plaintextToken}`);
    expect(okTelemetry.status).toBe(200);

    const blockedTenants = await request(app)
      .get('/api/dev/tenants')
      .set('Authorization', `Bearer ${plaintextToken}`);
    expect(blockedTenants.status).toBe(403);
    expect(blockedTenants.body.error).toMatch(/dev:tenants/i);

    // Expiry enforcement
    const storedRecord = store
      .exportDatabaseState()
      .state.developerApiTokens?.find((t) => t.id === tokenId);
    expect(storedRecord).toBeDefined();
    // Mutate live record expiry via internal store state for deterministic expiry verification
    const internalRecord = (store as any).state.developerApiTokens.find(
      (t: { id: string }) => t.id === tokenId
    );
    const savedExpiry = internalRecord.expiresAt;
    internalRecord.expiresAt = new Date(Date.now() - 60_000).toISOString();
    const expiredRes = await request(app)
      .get('/api/dev/telemetry')
      .set('Authorization', `Bearer ${plaintextToken}`);
    expect(expiredRes.status).toBe(401);

    // Restore expiry, then verify explicit revocation via DELETE /api/dev/api-tokens/:id
    internalRecord.expiresAt = savedExpiry;
    const okAgain = await request(app)
      .get('/api/dev/telemetry')
      .set('Authorization', `Bearer ${plaintextToken}`);
    expect(okAgain.status).toBe(200);

    const revokeRes = await devClient.delete(`/api/dev/api-tokens/${tokenId}`);
    expect(revokeRes.status).toBe(200);

    const afterRevoke = await request(app)
      .get('/api/dev/telemetry')
      .set('Authorization', `Bearer ${plaintextToken}`);
    expect(afterRevoke.status).toBe(401);
  });
});
