import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

describe('Financial Statements tenant isolation & unauthorized roles', () => {
  let tenantAId = '';
  let tenantBId = '';
  let domainA = '';
  let adminAClient: TestSessionClient;
  let adminBClient: TestSessionClient;

  const activate = async (email: string, tempPass: string, permPass: string) => {
    const { client, res } = await loginAs(app, email, tempPass, permPass);
    expect(res.status).toBe(200);
    return client;
  };

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const tenants = store.listTenants();
    tenantAId = tenants[0].id;
    tenantBId = tenants[1].id;
    domainA = tenants[0].emailDomain || 'oakridge.ac.ke';

    store.setTenantAccrualStatementsEnabled(tenantAId, true, { id: 'sys', fullName: 'Test Dev', email: 'dev@platform.test', role: 'Developer' });
    store.setTenantAccrualStatementsEnabled(tenantBId, true, { id: 'sys', fullName: 'Test Dev', email: 'dev@platform.test', role: 'Developer' });

    const devCred = devCredentials.find((c) => c.role === 'Developer')!;
    const devClient = await activate(devCred.email, devCred.password, 'DevIso2026!');

    // Create Admin for School A and Admin for School B via Developer endpoints
    const adminARes = await devClient
      .post('/api/auth/users')
      .set('x-tenant-id', tenantAId)
      .send({ fullName: 'Admin A', email: `admin.a.iso@${domainA}`, role: 'Admin', phone: '+254700111001' });
    expect(adminARes.status).toBe(201);
    adminAClient = await activate(adminARes.body.user.email, adminARes.body.oneTimePassword, 'AdminAIso2026!');

    const domainB = tenants[1].emailDomain || 'schoolb.ac.ke';
    const adminBRes = await devClient
      .post('/api/auth/users')
      .set('x-tenant-id', tenantBId)
      .send({ fullName: 'Admin B', email: `admin.b.iso@${domainB}`, role: 'Admin', phone: '+254700111002' });
    expect(adminBRes.status).toBe(201);
    adminBClient = await activate(adminBRes.body.user.email, adminBRes.body.oneTimePassword, 'AdminBIso2026!');
  });

  it('prevents School A from reading, writing, importing or backing up School B data', async () => {
    await adminBClient.post('/api/finance/statements/seed-sample').set('x-tenant-id', tenantBId).send({});
    const bBundle = await adminBClient.get('/api/finance/statements').set('x-tenant-id', tenantBId);
    expect(bBundle.status).toBe(200);
    const bFyId = bBundle.body.financialYears[0].id as string;
    const bLineId = bBundle.body.trialBalanceLines[0].id as string;

    // School A tries to read School B
    const crossRead = await adminAClient.get('/api/finance/statements').set('x-tenant-id', tenantBId);
    expect(crossRead.status).toBe(403);

    // School A tries to delete School B line inside its own session
    const crossDel = await adminAClient
      .delete(`/api/finance/statements/trial-balance/${bLineId}`)
      .set('x-tenant-id', tenantAId);
    expect(crossDel.status).toBe(404);

    // School A tries to import into School B's financial year
    const crossImport = await adminAClient
      .post('/api/finance/statements/trial-balance/import')
      .set('x-tenant-id', tenantAId)
      .send({
        financialYearId: bFyId,
        mode: 'commit',
        csvText: 'AccountCode,Description,Category,Debit,Credit\n5010,Cross Tenant,expense,100,0',
      });
    expect([404, 409]).toContain(crossImport.status);

    // School A backup contains zero School B records
    const backupA = await adminAClient.get('/api/finance/statements/backup').set('x-tenant-id', tenantAId);
    expect(backupA.status).toBe(200);
    expect(backupA.body.tenantId).toBe(tenantAId);
    expect((backupA.body.collections?.fsFinancialYears || []).some((y: { id: string }) => y.id === bFyId)).toBe(false);
  });

  it('returns 403 on routes and empty arrays in workspace payload for Teacher, Parent, and Registrar', async () => {
    for (const role of ['Teacher', 'Parent', 'Registrar'] as const) {
      const uRes = await adminAClient.post('/api/auth/users').send({
        fullName: `${role} User`,
        email: `${role.toLowerCase()}.iso@${domainA}`,
        role,
        phone: '+254700222000',
      });
      expect(uRes.status).toBe(201);
      const client = await activate(uRes.body.user.email, uRes.body.oneTimePassword, 'RolePass2026!');

      const apiRes = await client.get('/api/finance/statements').set('x-tenant-id', tenantAId);
      expect(apiRes.status).toBe(403);

      const wsRes = await client.get('/api/workspace').set('x-tenant-id', tenantAId);
      expect(wsRes.status).toBe(200);
      expect(wsRes.body.fsFinancialYears || []).toEqual([]);
      expect(wsRes.body.fsTrialBalanceLines || []).toEqual([]);
    }
  });
});
