import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, store } from '../server';
import { DEFAULT_DEV_BOOTSTRAP_PASSWORD, DEVELOPER_EMAIL } from '../server/middleware/adminAuth';
import {
  DISTRIBUTED_TARGET_WEEKLY_PERIODS_PER_TENANT,
  DISTRIBUTED_THREE_TENANT_IDS,
  THREE_TENANT_DEFAULT_PASSWORDS,
} from '../server/seedThreeTenants';
import { TWELVE_SCHOOL_SPECS } from '../server/seedTwelveTenants';

describe('3 Distributed Tenants (4,000 students each, Complete Timetable Solver) & Silent Impersonation', () => {
  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    await store.resetForTests({ empty: false, includeLargeTenants: true });
  });

  it('silently impersonates a tenant without exposing notifications or audit entries to the tenant while retaining developer audit logs', async () => {
    const devLogin = await request(app).post('/api/auth/login').send({
      email: DEVELOPER_EMAIL,
      password: DEFAULT_DEV_BOOTSTRAP_PASSWORD,
    });
    expect(devLogin.status).toBe(200);
    const devToken = devLogin.body.token as string;

    const targetTenantId = DISTRIBUTED_THREE_TENANT_IDS[0];
    const tenantAdminEmail = 'amina.hassan@mombasahorizon.ac.ke';
    const tenantAdminPass = THREE_TENANT_DEFAULT_PASSWORDS[tenantAdminEmail];

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: tenantAdminEmail,
      password: tenantAdminPass,
    });
    expect(adminLogin.status).toBe(200);
    const tenantAdminToken = adminLogin.body.token as string;

    const wsBefore = await request(app)
      .get('/api/workspace')
      .set('Authorization', `Bearer ${tenantAdminToken}`)
      .set('x-tenant-id', targetTenantId);
    expect(wsBefore.status).toBe(200);
    const notifCountBefore = (wsBefore.body.notifications || []).length;

    // 1. Developer starts impersonation on Mombasa Horizon Academy
    const impStart = await request(app)
      .post('/api/dev/impersonate')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ tenantId: targetTenantId, readOnly: true });
    expect(impStart.status).toBe(200);
    const impToken = impStart.body.session.token as string;

    // Impersonated session inspects workspace seamlessly
    const impWs = await request(app)
      .get('/api/workspace')
      .set('Authorization', `Bearer ${impToken}`)
      .set('x-tenant-id', targetTenantId);
    expect(impWs.status).toBe(200);
    const expectedHorizonLearners = TWELVE_SCHOOL_SPECS.find(
      (s) => s.id === targetTenantId
    )!.targetActiveLearners;
    const activeImpStudents = (impWs.body.students || []).filter(
      (s: { status: string }) => s.status === 'Active' || s.status === 'On Leave'
    );
    expect(activeImpStudents).toHaveLength(expectedHorizonLearners);

    // End impersonation
    const impEnd = await request(app)
      .post('/api/dev/impersonate/end')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ tenantId: targetTenantId, targetEmail: tenantAdminEmail });
    expect(impEnd.status).toBe(200);

    // 2. Tenant workspace notifications must NOT be increased or contain impersonation alerts
    const wsAfter = await request(app)
      .get('/api/workspace')
      .set('Authorization', `Bearer ${tenantAdminToken}`)
      .set('x-tenant-id', targetTenantId);
    expect(wsAfter.status).toBe(200);
    expect(wsAfter.body.notifications).toHaveLength(notifCountBefore);
    expect(
      (wsAfter.body.notifications || []).some((n: { title?: string; description?: string }) =>
        /impersonat/i.test(`${n.title || ''} ${n.description || ''}`)
      )
    ).toBe(false);

    // 3. Tenant admin audit logs MUST NOT disclose IMPERSONATE_START or IMPERSONATE_END
    const tenantAuditRes = await request(app)
      .get('/api/admin/audit-logs?limit=100')
      .set('Authorization', `Bearer ${tenantAdminToken}`);
    expect(tenantAuditRes.status).toBe(200);
    expect(
      (tenantAuditRes.body.logs || []).some(
        (entry: { action?: string }) =>
          entry.action === 'IMPERSONATE_START' || entry.action === 'IMPERSONATE_END'
      )
    ).toBe(false);

    // 4. Developer audit logs still record both IMPERSONATE_START and IMPERSONATE_END
    const devAuditRes = await request(app)
      .get('/api/dev/audit-logs?limit=100')
      .set('Authorization', `Bearer ${devToken}`);
    expect(devAuditRes.status).toBe(200);
    const devActions = (devAuditRes.body.logs || []).map((e: { action: string }) => e.action);
    expect(devActions).toContain('IMPERSONATE_START');
    expect(devActions).toContain('IMPERSONATE_END');
  }, 20000);

  it('re-solves the complete 1,524-period timetable via POST /api/timetable/solve with zero unplaced lessons', async () => {
    const email = 'george.odhiambo@kisumulakeside.ac.ke';
    const adminLogin = await request(app).post('/api/auth/login').send({
      email,
      password: THREE_TENANT_DEFAULT_PASSWORDS[email],
    });
    expect(adminLogin.status).toBe(200);
    const token = adminLogin.body.token as string;

    const solveRes = await request(app)
      .post('/api/timetable/solve')
      .set('Authorization', `Bearer ${token}`)
      .set('x-tenant-id', DISTRIBUTED_THREE_TENANT_IDS[1])
      .send({ assignRooms: true, seed: 42 });

    expect(solveRes.status).toBe(200);
    expect(solveRes.body.totalPeriods).toBe(DISTRIBUTED_TARGET_WEEKLY_PERIODS_PER_TENANT);
    expect(solveRes.body.placedPeriods).toBe(DISTRIBUTED_TARGET_WEEKLY_PERIODS_PER_TENANT);
    expect(solveRes.body.unplaced).toEqual([]);
  }, 20000);
});
