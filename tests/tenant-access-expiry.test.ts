import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, store } from '../server';

describe('Timed Tenant Access Period & Automatic Kill Switch', () => {
  let devToken = '';

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const devCred = devCredentials.find((c) => c.role === 'Developer')!;
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: devCred.email, password: devCred.password });
    expect(login.status).toBe(200);
    const chg = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ currentPassword: devCred.password, newPassword: 'DevMasterPass2026!' });
    expect(chg.status).toBe(200);
    devToken = chg.body.token;
  });

  it('provisions a timed tenant, auto-freezes all modules when access lapses, and restores after payment', async () => {
    // 1. Onboard a tenant with a 7-day access period and automatic kill switch enabled
    const onboard = await request(app)
      .post('/api/dev/tenants')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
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

    // Also verify /api/admin/tenants supports timed access configuration
    const adminProvision = await request(app)
      .post('/api/admin/tenants')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        name: 'Lamu Coastal School',
        location: 'Lamu, KE',
        accessDurationValue: 14,
        accessDurationUnit: 'days',
        autoFreezeOnExpiry: true,
      });
    expect(adminProvision.status).toBe(201);
    expect(adminProvision.body.tenant.autoFreezeOnExpiry).toBe(true);
    expect(Date.parse(adminProvision.body.tenant.accessExpiresAt)).toBeGreaterThan(Date.now());

    // 2. While active, tenant admin can log in and use modules normally
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'grace.wanjiku@kilimanjaro.ac.ke',
        password: 'KilimanjaroPass2026!',
      });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.token as string;

    const activeWorkspace = await request(app)
      .get(`/api/workspace`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-tenant-id', tenantId);
    expect(activeWorkspace.status).toBe(200);

    // Tenant admin cannot record their own subscription payment
    const unauthorizedPayment = await request(app)
      .post(`/api/dev/tenants/${tenantId}/record-payment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        amount: 340000,
        reference: 'SELF-BYPASS-001',
        durationValue: 1,
        durationUnit: 'years',
      });
    expect(unauthorizedPayment.status).toBe(403);

    // 3. Simulate access period lapsing into the past -> auto kill switch engages cleanly
    const pastIso = new Date(Date.now() - 120_000).toISOString();
    const expireUpdate = await request(app)
      .patch(`/api/dev/tenants/${tenantId}/subscription`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        accessExpiresAt: pastIso,
        autoFreezeOnExpiry: true,
      });
    expect(expireUpdate.status).toBe(200);
    expect(expireUpdate.body.tenant.status).toBe('Suspended');
    expect(expireUpdate.body.tenant.suspendedBy).toBe('system:auto-kill-switch');

    // All school modules & auth routes must now be frozen with TENANT_SUSPENDED
    const frozenWorkspace = await request(app)
      .get(`/api/workspace`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-tenant-id', tenantId);
    expect(frozenWorkspace.status).toBe(403);
    expect(frozenWorkspace.body.code).toBe('TENANT_SUSPENDED');

    const frozenStudentWrite = await request(app)
      .post(`/api/tenants/${tenantId}/students`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-tenant-id', tenantId)
      .send({ fullName: 'Blocked Learner', grade: 'Grade 4', section: 'East' });
    expect(frozenStudentWrite.status).toBe(403);
    expect(frozenStudentWrite.body.code).toBe('TENANT_SUSPENDED');

    const frozenLogin = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'grace.wanjiku@kilimanjaro.ac.ke',
        password: 'KilimanjaroPass2026!',
      });
    expect(frozenLogin.status).toBe(403);
    expect(frozenLogin.body.code).toBe('TENANT_SUSPENDED');

    const frozenRegister = await request(app)
      .post('/api/auth/register')
      .send({
        tenantId,
        fullName: 'Parent Guardian',
        email: 'parent.new@kilimanjaro.ac.ke',
        password: 'ParentPass2026!',
        role: 'Parent',
      });
    expect(frozenRegister.status).toBe(403);
    expect(frozenRegister.body.code).toBe('TENANT_SUSPENDED');

    // Developer control plane telemetry stays up while the tenant is suspended
    const telemetryRes = await request(app)
      .get('/api/dev/telemetry')
      .set('Authorization', `Bearer ${devToken}`);
    expect(telemetryRes.status).toBe(200);

    // 4. Attempting manual kill switch restore while still expired is rejected
    const invalidRestore = await request(app)
      .patch(`/api/dev/tenants/${tenantId}/kill-switch`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ status: 'Active' });
    expect(invalidRestore.status).toBe(400);

    // 5. Developer records subscription payment -> lifts kill switch & extends access
    const payRes = await request(app)
      .post(`/api/dev/tenants/${tenantId}/record-payment`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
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

    // Tenant admin login and modules immediately unlock cleanly
    const restoredLogin = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'grace.wanjiku@kilimanjaro.ac.ke',
        password: 'KilimanjaroPass2026!',
      });
    expect(restoredLogin.status).toBe(200);

    const restoredWorkspace = await request(app)
      .get(`/api/workspace`)
      .set('Authorization', `Bearer ${restoredLogin.body.token}`)
      .set('x-tenant-id', tenantId);
    expect(restoredWorkspace.status).toBe(200);
    expect(restoredWorkspace.body.tenant.status).toBe('Active');
  });
});
