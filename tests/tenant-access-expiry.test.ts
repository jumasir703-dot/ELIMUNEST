import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, store } from '../server';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

describe('Timed Tenant Access Period & Automatic Kill Switch', () => {
  let devClient: TestSessionClient;

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const devCred = devCredentials.find((c) => c.role === 'Developer')!;
    const login = await loginAs(app, devCred.email, devCred.password, 'DevMasterPass2026!');
    expect(login.res.status).toBe(200);
    devClient = login.client;
  });

  it('provisions a timed tenant, auto-freezes all modules when access lapses, and restores after payment', async () => {
    const onboard = await devClient.post('/api/dev/tenants').send({
      name: 'Kilimanjaro Ridge Academy',
      emailDomain: 'kilimanjaro.ac.ke',
      plan: 'Growth',
      currency: 'KES',
      subscriptionCycle: 'Annual',
      accessDurationValue: 7,
      accessDurationUnit: 'days',
      autoFreezeOnExpiry: true,
      adminFullName: 'Grace Wanjiku',
      adminEmail: 'grace.wanjiku@kilimanjaro.ac.ke',
      adminPassword: 'KilimanjaroPass2026!',
    });
    expect(onboard.status).toBe(201);
    const tenantId = onboard.body.tenant.id as string;
    expect(onboard.body.tenant.status).toBe('Active');
    expect(onboard.body.tenant.autoFreezeOnExpiry).toBe(true);
    expect(Date.parse(onboard.body.tenant.accessExpiresAt)).toBeGreaterThan(Date.now());
    expect(onboard.body.tenant.renewalDate).toBe(
      String(onboard.body.tenant.accessExpiresAt).slice(0, 10)
    );

    const adminProvision = await devClient.post('/api/admin/tenants').send({
      name: 'Lamu Coastal School',
      location: 'Lamu, KE',
      accessDurationValue: 14,
      accessDurationUnit: 'days',
      autoFreezeOnExpiry: true,
    });
    expect(adminProvision.status).toBe(201);
    expect(adminProvision.body.tenant.autoFreezeOnExpiry).toBe(true);
    expect(Date.parse(adminProvision.body.tenant.accessExpiresAt)).toBeGreaterThan(Date.now());

    const adminLogin = await loginAs(
      app,
      'grace.wanjiku@kilimanjaro.ac.ke',
      'KilimanjaroPass2026!'
    );
    expect(adminLogin.res.status).toBe(200);
    const adminClient = adminLogin.client;

    const activeWorkspace = await adminClient.get('/api/workspace').set('x-tenant-id', tenantId);
    expect(activeWorkspace.status).toBe(200);

    const unauthorizedPayment = await adminClient
      .post(`/api/dev/tenants/${tenantId}/record-payment`)
      .send({
        amount: 340000,
        reference: 'SELF-BYPASS-001',
        durationValue: 1,
        durationUnit: 'years',
      });
    expect(unauthorizedPayment.status).toBe(403);

    const pastIso = new Date(Date.now() - 120_000).toISOString();
    const expireUpdate = await devClient
      .patch(`/api/dev/tenants/${tenantId}/subscription`)
      .send({
        accessExpiresAt: pastIso,
        autoFreezeOnExpiry: true,
      });
    expect(expireUpdate.status).toBe(200);
    expect(expireUpdate.body.tenant.status).toBe('Suspended');
    expect(expireUpdate.body.tenant.suspendedBy).toBe('system:auto-kill-switch');

    const frozenWorkspace = await adminClient.get('/api/workspace').set('x-tenant-id', tenantId);
    expect(frozenWorkspace.status).toBe(403);
    expect(frozenWorkspace.body.code).toBe('TENANT_SUSPENDED');

    const frozenStudentWrite = await adminClient
      .post(`/api/tenants/${tenantId}/students`)
      .set('x-tenant-id', tenantId)
      .send({ fullName: 'Blocked Learner', grade: 'Grade 4', section: 'East' });
    expect(frozenStudentWrite.status).toBe(403);
    expect(frozenStudentWrite.body.code).toBe('TENANT_SUSPENDED');

    const frozenLogin = await request(app).post('/api/auth/login').send({
      email: 'grace.wanjiku@kilimanjaro.ac.ke',
      password: 'KilimanjaroPass2026!',
    });
    expect(frozenLogin.status).toBe(403);
    expect(frozenLogin.body.code).toBe('TENANT_SUSPENDED');

    const frozenRegister = await request(app).post('/api/auth/register').send({
      tenantId,
      fullName: 'Parent Guardian',
      email: 'parent.new@kilimanjaro.ac.ke',
      password: 'ParentPass2026!',
      role: 'Parent',
    });
    expect(frozenRegister.status).toBe(403);
    expect(frozenRegister.body.code).toBe('TENANT_SUSPENDED');

    const telemetryRes = await devClient.get('/api/dev/telemetry');
    expect(telemetryRes.status).toBe(200);

    const invalidRestore = await devClient
      .patch(`/api/dev/tenants/${tenantId}/kill-switch`)
      .send({ status: 'Active' });
    expect(invalidRestore.status).toBe(400);

    const payRes = await devClient.post(`/api/dev/tenants/${tenantId}/record-payment`).send({
      amount: 340000,
      currency: 'KES',
      method: 'Mobile Money',
      reference: 'MPESA-KILI-2026-881',
      durationValue: 1,
      durationUnit: 'years',
      notes: 'Annual Growth renewal settled',
    });
    expect(payRes.status).toBe(200);
    expect(payRes.body.tenant.status).toBe('Active');
    expect(payRes.body.tenant.lastPaymentAmount).toBe(340000);
    expect(payRes.body.tenant.lastPaymentReference).toBe('MPESA-KILI-2026-881');
    expect(payRes.body.tenant.paymentHistory).toHaveLength(1);
    expect(Date.parse(payRes.body.tenant.accessExpiresAt)).toBeGreaterThan(
      Date.now() + 300 * 86_400_000
    );
    expect(payRes.body.auditEntry.action).toBe('SUBSCRIPTION_PAYMENT_RESTORE');

    const restoredLogin = await loginAs(
      app,
      'grace.wanjiku@kilimanjaro.ac.ke',
      'KilimanjaroPass2026!'
    );
    expect(restoredLogin.res.status).toBe(200);

    const restoredWorkspace = await restoredLogin.client
      .get('/api/workspace')
      .set('x-tenant-id', tenantId);
    expect(restoredWorkspace.status).toBe(200);
    expect(restoredWorkspace.body.tenant.status).toBe('Active');
  });
});
