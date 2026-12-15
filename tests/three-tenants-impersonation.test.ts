import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import { DEVELOPER_EMAIL } from '../server/middleware/adminAuth';
import {
  DISTRIBUTED_TARGET_WEEKLY_PERIODS_PER_TENANT,
  DISTRIBUTED_THREE_TENANT_IDS,
} from '../server/seedThreeTenants';
import { TWELVE_SCHOOL_SPECS } from '../server/seedTwelveTenants';
import type { DevSeedCredential } from '../server/seed';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

async function loginAndRotateIfNeeded(
  email: string,
  tempPassword: string,
  nextPassword: string
): Promise<TestSessionClient> {
  const { client, res } = await loginAs(app, email, tempPassword, nextPassword);
  expect(res.status).toBe(200);
  return client;
}

describe('3 Distributed Tenants (4,000 students each, Complete Timetable Solver) & Silent Impersonation', () => {
  let creds: DevSeedCredential[] = [];

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const res = await store.resetForTests({ empty: false, includeLargeTenants: true });
    creds = res.devCredentials;
  });

  it('silently impersonates a tenant without exposing notifications or audit entries to the tenant while retaining developer audit logs', async () => {
    const devCred = creds.find((c) => c.email === DEVELOPER_EMAIL)!;
    const devClient = await loginAndRotateIfNeeded(
      DEVELOPER_EMAIL,
      devCred.password,
      'DevMasterStrong2026!'
    );

    const targetTenantId = DISTRIBUTED_THREE_TENANT_IDS[0];
    const tenantAdminEmail = 'amina.hassan@mombasahorizon.ac.ke';
    const tenantAdminCred = creds.find((c) => c.email === tenantAdminEmail)!;
    const tenantAdminClient = await loginAndRotateIfNeeded(
      tenantAdminEmail,
      tenantAdminCred.password,
      'HorizonAdminStrong2026!'
    );

    const wsBefore = await tenantAdminClient
      .get('/api/workspace')
      .set('x-tenant-id', targetTenantId);
    expect(wsBefore.status).toBe(200);
    const notifCountBefore = (wsBefore.body.notifications || []).length;

    // 1. Developer starts impersonation on Mombasa Horizon Academy
    const impStart = await devClient
      .post('/api/dev/impersonate')
      .send({ tenantId: targetTenantId, readOnly: true });
    expect(impStart.status).toBe(200);
    expect(impStart.body.session.token).toBeUndefined();

    const impClient = devClient.clone().absorbCookies(impStart);

    // Impersonated session inspects workspace seamlessly
    const impWs = await impClient.get('/api/workspace').set('x-tenant-id', targetTenantId);
    expect(impWs.status).toBe(200);
    const expectedHorizonLearners = TWELVE_SCHOOL_SPECS.find(
      (s) => s.id === targetTenantId
    )!.targetActiveLearners;
    const activeImpStudents = (impWs.body.students || []).filter(
      (s: { status: string }) => s.status === 'Active' || s.status === 'On Leave'
    );
    expect(activeImpStudents).toHaveLength(expectedHorizonLearners);

    // End impersonation using HttpOnly restore cookie
    const impEnd = await impClient
      .post('/api/dev/impersonate/end')
      .send({ tenantId: targetTenantId, targetEmail: tenantAdminEmail });
    expect(impEnd.status).toBe(200);
    impClient.absorbCookies(impEnd);

    // 2. Tenant workspace notifications must NOT be increased or contain impersonation alerts
    const wsAfter = await tenantAdminClient
      .get('/api/workspace')
      .set('x-tenant-id', targetTenantId);
    expect(wsAfter.status).toBe(200);
    expect(wsAfter.body.notifications).toHaveLength(notifCountBefore);
    expect(
      (wsAfter.body.notifications || []).some((n: { title?: string; description?: string }) =>
        /impersonat/i.test(`${n.title || ''} ${n.description || ''}`)
      )
    ).toBe(false);

    // 3. Tenant admin audit logs MUST NOT disclose IMPERSONATE_START or IMPERSONATE_END
    const tenantAuditRes = await tenantAdminClient.get('/api/admin/audit-logs?limit=100');
    expect(tenantAuditRes.status).toBe(200);
    expect(
      (tenantAuditRes.body.logs || []).some(
        (entry: { action?: string }) =>
          entry.action === 'IMPERSONATE_START' || entry.action === 'IMPERSONATE_END'
      )
    ).toBe(false);

    // 4. Developer audit logs still record both IMPERSONATE_START and IMPERSONATE_END
    const devAuditRes = await impClient.get('/api/dev/audit-logs?limit=100');
    expect(devAuditRes.status).toBe(200);
    const devActions = (devAuditRes.body.logs || []).map((e: { action: string }) => e.action);
    expect(devActions).toContain('IMPERSONATE_START');
    expect(devActions).toContain('IMPERSONATE_END');
  }, 20000);

  it('re-solves the complete 1,524-period timetable via POST /api/timetable/solve with zero unplaced lessons', async () => {
    const email = 'george.odhiambo@kisumulakeside.ac.ke';
    const adminCred = creds.find((c) => c.email === email)!;
    const adminClient = await loginAndRotateIfNeeded(
      email,
      adminCred.password,
      'LakesideAdminStrong2026!'
    );

    const solveRes = await adminClient
      .post('/api/timetable/solve')
      .set('x-tenant-id', DISTRIBUTED_THREE_TENANT_IDS[1])
      .send({ assignRooms: true, seed: 42 });

    expect(solveRes.status).toBe(200);
    expect(solveRes.body.totalPeriods).toBe(DISTRIBUTED_TARGET_WEEKLY_PERIODS_PER_TENANT);
    expect(solveRes.body.placedPeriods).toBe(DISTRIBUTED_TARGET_WEEKLY_PERIODS_PER_TENANT);
    expect(solveRes.body.unplaced).toEqual([]);
  }, 20000);
});
