import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, store } from '../server';
import { setEmailSenderForTests } from '../server/lib/email';
import { setTurnstileVerifierForTests } from '../server/lib/turnstile';
import { loginAs, TestSessionClient } from './helpers/authTestHelper';

describe('Fix 1: Hardened Tenant Registration (/api/auth/register-tenant)', () => {
  let devClient: TestSessionClient;
  let adminClient: TestSessionClient;
  const sentEmails: Array<{ to: string; subject: string; text: string }> = [];

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    sentEmails.length = 0;
    setEmailSenderForTests(async (msg) => {
      sentEmails.push({ to: msg.to, subject: msg.subject, text: msg.text });
      return { provider: 'custom' };
    });
    setTurnstileVerifierForTests(async (token) => ({
      success: token === 'valid-turnstile-token',
    }));

    const { devCredentials } = await store.resetForTests({ empty: false });
    const devCred = devCredentials.find((c) => c.role === 'Developer')!;
    const devLogin = await loginAs(app, devCred.email, devCred.password, 'DevStrongPass2026!');
    expect(devLogin.res.status).toBe(200);
    devClient = devLogin.client;

    const adminCred = devCredentials.find((c) => c.role === 'Admin')!;
    const adminLogin = await loginAs(app, adminCred.email, adminCred.password, 'AdminStrongPass2026!');
    expect(adminLogin.res.status).toBe(200);
    adminClient = adminLogin.client;
  });

  afterEach(() => {
    setEmailSenderForTests(null);
    setTurnstileVerifierForTests(null);
    delete process.env.TURNSTILE_SECRET_KEY;
  });

  function extractVerifyTokenFromEmail(): string {
    const emailText = sentEmails[sentEmails.length - 1]?.text || '';
    const match = /verifyTenantToken=([A-Za-z0-9_-]+)/.exec(emailText);
    expect(match?.[1]).toBeTruthy();
    return match![1];
  }

  it('forces Pending + Basic tier, rejects Premium/Active escalation, and never returns an auth token', async () => {
    const res = await request(app).post('/api/auth/register-tenant').send({
      schoolName: 'Savanna Heights Academy',
      emailDomain: 'savannaheights.ac.ke',
      fullName: 'Wanjiku Mwangi',
      email: 'wanjiku@savannaheights.ac.ke',
      plan: 'Premium',
      status: 'Active',
      password: 'AttackerPassword123',
      captchaToken: 'valid-turnstile-token',
    });

    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.status).toBe('Pending');
    expect(res.body.plan).toBe('Basic');
    expect(res.body.emailVerificationRequired).toBe(true);
    expect(res.body.token).toBeUndefined();
    expect(res.body.user).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();

    const dir = await request(app).get('/api/auth/schools');
    expect(dir.status).toBe(200);
    expect(dir.body.schools.some((s: { id: string }) => s.id === res.body.tenantId)).toBe(false);

    expect(sentEmails.length).toBe(1);
    expect(sentEmails[0].to).toBe('wanjiku@savannaheights.ac.ke');
    expect(JSON.stringify(res.body)).not.toContain(extractVerifyTokenFromEmail());
  });

  it('rejects missing/invalid zod fields, public email domains, and failed Turnstile CAPTCHA', async () => {
    const missingCaptcha = await request(app).post('/api/auth/register-tenant').send({
      schoolName: 'Kibera Prep School',
      emailDomain: 'kiberaprep.ac.ke',
      fullName: 'Peter Otieno',
      email: 'peter@kiberaprep.ac.ke',
    });
    expect(missingCaptcha.status).toBe(400);

    const badCaptcha = await request(app).post('/api/auth/register-tenant').send({
      schoolName: 'Kibera Prep School',
      emailDomain: 'kiberaprep.ac.ke',
      fullName: 'Peter Otieno',
      email: 'peter@kiberaprep.ac.ke',
      captchaToken: 'forged-captcha-token',
    });
    expect(badCaptcha.status).toBe(403);

    const publicDomain = await request(app).post('/api/auth/register-tenant').send({
      schoolName: 'Gmail School',
      emailDomain: 'gmail.com',
      fullName: 'Jane Doe',
      email: 'jane@gmail.com',
      captchaToken: 'valid-turnstile-token',
    });
    expect(publicDomain.status).toBe(400);
  });

  it('fails closed (503) in production if TURNSTILE_SECRET_KEY is not configured', async () => {
    const prevEnv = process.env.NODE_ENV;
    setTurnstileVerifierForTests(null);
    delete process.env.TURNSTILE_SECRET_KEY;
    process.env.NODE_ENV = 'production';
    try {
      const res = await request(app).post('/api/auth/register-tenant').send({
        schoolName: 'Fail Closed Academy',
        emailDomain: 'failclosed.ac.ke',
        fullName: 'Grace Njeri',
        email: 'grace@failclosed.ac.ke',
        captchaToken: 'some-token-value',
      });
      expect(res.status).toBe(503);
      expect(store.listTenants().some((t) => t.name === 'Fail Closed Academy')).toBe(false);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('requires email verification to set password and blocks login until Developer approves', async () => {
    const reg = await request(app).post('/api/auth/register-tenant').send({
      schoolName: 'Eldoret Sunrise Academy',
      emailDomain: 'eldoretsunrise.ac.ke',
      fullName: 'Daniel Kiprop',
      email: 'daniel@eldoretsunrise.ac.ke',
      captchaToken: 'valid-turnstile-token',
    });
    expect(reg.status).toBe(201);
    const tenantId = reg.body.tenantId as string;
    const token = extractVerifyTokenFromEmail();

    const preVerifyLogin = await request(app).post('/api/auth/login').send({
      email: 'daniel@eldoretsunrise.ac.ke',
      password: 'AnyPassword123',
    });
    expect(preVerifyLogin.status).toBe(401);

    const badVerify = await request(app).post('/api/auth/register-tenant/verify').send({
      token: 'tampered-token-1234567890',
      password: 'SunriseStrong2026!',
    });
    expect(badVerify.status).toBe(400);

    const verify = await request(app).post('/api/auth/register-tenant/verify').send({
      token,
      password: 'SunriseStrong2026!',
    });
    expect(verify.status).toBe(200);
    expect(verify.body.emailVerified).toBe(true);
    expect(verify.body.status).toBe('Pending');
    expect(verify.body.token).toBeUndefined();

    const reuse = await request(app).post('/api/auth/register-tenant/verify').send({
      token,
      password: 'AnotherStrong2026!',
    });
    expect(reuse.status).toBe(400);

    const pendingLogin = await request(app).post('/api/auth/login').send({
      email: 'daniel@eldoretsunrise.ac.ke',
      password: 'SunriseStrong2026!',
    });
    expect(pendingLogin.status).toBe(403);
    expect(pendingLogin.body.code).toBe('TENANT_PENDING');

    const nonDevApprove = await adminClient
      .post(`/api/dev/tenants/${tenantId}/approve`)
      .send({ plan: 'Premium' });
    expect(nonDevApprove.status).toBe(403);

    const listRes = await devClient.get('/api/dev/tenants/self-registered');
    expect(listRes.status).toBe(200);
    expect(
      listRes.body.tenants.some(
        (t: { id: string; status: string }) => t.id === tenantId && t.status === 'Pending'
      )
    ).toBe(true);

    const approveRes = await devClient
      .post(`/api/dev/tenants/${tenantId}/approve`)
      .send({ notes: 'Verified KNEC school code' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.tenant.status).toBe('Active');
    expect(approveRes.body.tenant.plan).toBe('Basic');

    const activeLogin = await loginAs(app, 'daniel@eldoretsunrise.ac.ke', 'SunriseStrong2026!');
    expect(activeLogin.res.status).toBe(200);
    expect(activeLogin.res.body.user.role).toBe('Admin');
  });

  it('allows Developer to bulk-suspend fake self-registered tenants and enforces registration rate limiting', async () => {
    const fakeReg = await request(app).post('/api/auth/register-tenant').send({
      schoolName: 'Fake Test School 99',
      emailDomain: 'faketest99.ac.ke',
      fullName: 'Spam Bot',
      email: 'bot@faketest99.ac.ke',
      captchaToken: 'valid-turnstile-token',
    });
    expect(fakeReg.status).toBe(201);

    const suspendRes = await devClient.post('/api/dev/tenants/bulk-suspend').send({
      tenantIds: [fakeReg.body.tenantId],
      reason: 'Suspected automated fake registration',
    });
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.suspendedIds).toEqual([fakeReg.body.tenantId]);
    expect(store.getTenantById(fakeReg.body.tenantId).status).toBe('Suspended');

    let hit429 = false;
    for (let i = 0; i < 12; i += 1) {
      const r = await request(app).post('/api/auth/register-tenant').send({
        schoolName: `Flood School ${i}`,
        emailDomain: `flood${i}.ac.ke`,
        fullName: 'Flood Admin',
        email: `admin@flood${i}.ac.ke`,
        captchaToken: 'valid-turnstile-token',
      });
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);
  });
});
