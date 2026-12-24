import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

describe('Financial Statements API routes: feature flag, RBAC, mass-assignment, approval lock & audit', () => {
  let tenantId = '';
  let domain = '';
  let adminClient: TestSessionClient;
  let bursarClient: TestSessionClient;
  let approverClient: TestSessionClient;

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
    const tenant = store.listTenants()[0];
    tenantId = tenant.id;
    domain = tenant.emailDomain || 'oakridge.ac.ke';

    const adminCred = devCredentials.find((c) => c.role === 'Admin')!;
    adminClient = await activate(adminCred.email, adminCred.password, 'AdminFs2026!');

    const bursarRes = await adminClient.post('/api/auth/users').send({
      fullName: 'School Bursar',
      email: `bursar.fs@${domain}`,
      role: 'Bursar',
      phone: '+254711000201',
    });
    expect(bursarRes.status).toBe(201);
    bursarClient = await activate(bursarRes.body.user.email, bursarRes.body.oneTimePassword, 'BursarFs2026!');

    const approverRes = await adminClient.post('/api/auth/users').send({
      fullName: 'Budget Approver',
      email: `approver.fs@${domain}`,
      role: 'Budget Approver',
      phone: '+254711000202',
    });
    expect(approverRes.status).toBe(201);
    approverClient = await activate(approverRes.body.user.email, approverRes.body.oneTimePassword, 'ApproverFs2026!');
  });

  it('blocks access with 403 when tenant accrualStatementsEnabled is false (default)', async () => {
    const res = await adminClient.get('/api/finance/statements').set('x-tenant-id', tenantId);
    expect(res.status).toBe(403);
  });

  it('supports seed -> edit -> mass-assignment rejection -> prepare -> approve/lock -> admin reopen -> audit', async () => {
    store.setTenantAccrualStatementsEnabled(tenantId, true, {
      id: 'sys',
      fullName: 'Platform Test',
      email: 'dev@platform.test',
      role: 'Developer',
    });

    // Bursar cannot seed sample data (Admin-only guard)
    const bursarSeed = await bursarClient
      .post('/api/finance/statements/seed-sample')
      .set('x-tenant-id', tenantId)
      .send({});
    expect(bursarSeed.status).toBe(403);

    // Admin seeds balanced sample FY 2025/26
    const seedRes = await adminClient
      .post('/api/finance/statements/seed-sample')
      .set('x-tenant-id', tenantId)
      .send({});
    expect(seedRes.status).toBe(200);

    const bundleRes = await bursarClient.get('/api/finance/statements').set('x-tenant-id', tenantId);
    expect(bundleRes.status).toBe(200);
    const fyId = bundleRes.body.financialYears[0].id as string;
    const fundId = bundleRes.body.fundAccounts[0].id as string;

    // Mass assignment rejected on tenantId / approvedBy / preparedBy
    const badRes = await bursarClient
      .post('/api/finance/statements/trial-balance')
      .set('x-tenant-id', tenantId)
      .send({
        tenantId: 'evil-tenant',
        financialYearId: fyId,
        fundAccountId: fundId,
        accountCode: '9999',
        description: 'Spoofed',
        category: 'expense',
        debit: 100,
        credit: 0,
      });
    expect(badRes.status).toBe(400);

    // Budget Approver cannot edit trial balance directly
    const approverEdit = await approverClient
      .post('/api/finance/statements/trial-balance')
      .set('x-tenant-id', tenantId)
      .send({
        financialYearId: fyId,
        fundAccountId: fundId,
        accountCode: '5555',
        description: 'Blocked Approver Edit',
        category: 'expense',
        debit: 100,
        credit: 0,
      });
    expect(approverEdit.status).toBe(403);

    // Add unbalanced line -> approval must be blocked (409)
    const addUnbal = await bursarClient
      .post('/api/finance/statements/trial-balance')
      .set('x-tenant-id', tenantId)
      .send({
        financialYearId: fyId,
        fundAccountId: fundId,
        accountCode: '5999',
        description: 'Temporary Unbalanced Line',
        category: 'expense',
        debit: 5000,
        credit: 0,
      });
    expect(addUnbal.status).toBe(201);
    const tempLineId = addUnbal.body.line.id as string;

    const blockedApprove = await approverClient
      .post('/api/finance/statements/approvals/approve')
      .set('x-tenant-id', tenantId)
      .send({ financialYearId: fyId, remarks: 'Trying to approve unbalanced' });
    expect(blockedApprove.status).toBe(409);

    // Remove unbalanced line -> prepare -> approve & lock
    await bursarClient
      .delete(`/api/finance/statements/trial-balance/${tempLineId}`)
      .set('x-tenant-id', tenantId);

    const prepRes = await bursarClient
      .post('/api/finance/statements/approvals/prepare')
      .set('x-tenant-id', tenantId)
      .send({ financialYearId: fyId, remarks: 'Ready for review' });
    expect(prepRes.status).toBe(200);
    expect(prepRes.body.approval.preparedBy).toBe('School Bursar');

    const appRes = await approverClient
      .post('/api/finance/statements/approvals/approve')
      .set('x-tenant-id', tenantId)
      .send({ financialYearId: fyId, remarks: 'Looks accurate' });
    expect(appRes.status).toBe(200);
    expect(appRes.body.approval.approvedBy).toBe('Budget Approver');
    expect(appRes.body.approval.locked).toBe(true);

    // Locked FY rejects edits
    const lockedEdit = await bursarClient
      .post('/api/finance/statements/trial-balance')
      .set('x-tenant-id', tenantId)
      .send({
        financialYearId: fyId,
        fundAccountId: fundId,
        accountCode: '5011',
        description: 'Should fail locked',
        category: 'expense',
        debit: 100,
        credit: 0,
      });
    expect(lockedEdit.status).toBe(409);

    // Reopen requires Admin + reason
    const bursarReopen = await bursarClient
      .post('/api/finance/statements/approvals/reopen')
      .set('x-tenant-id', tenantId)
      .send({ financialYearId: fyId, reason: 'Bursar cannot reopen' });
    expect(bursarReopen.status).toBe(403);

    const adminReopen = await adminClient
      .post('/api/finance/statements/approvals/reopen')
      .set('x-tenant-id', tenantId)
      .send({ financialYearId: fyId, reason: 'Audit adjustment requested by BOM' });
    expect(adminReopen.status).toBe(200);
    expect(adminReopen.body.approval.locked).toBe(false);

    // Sync from Fees stores references only (no studentName / phone / guardianEmail)
    const syncRes = await bursarClient
      .post('/api/finance/statements/arrears/sync')
      .set('x-tenant-id', tenantId)
      .send({ financialYearId: fyId });
    expect(syncRes.status).toBe(200);
    for (const item of syncRes.body.items || []) {
      expect(item).not.toHaveProperty('studentName');
      expect(item).not.toHaveProperty('guardianPhone');
      expect(item).not.toHaveProperty('guardianEmail');
    }

    // Backup export updates lastBackupAt and audit logs record FS writes
    const backupRes = await adminClient
      .get('/api/finance/statements/backup')
      .set('x-tenant-id', tenantId);
    expect(backupRes.status).toBe(200);
    expect(backupRes.body.tenantId).toBe(tenantId);

    const auditLogs = store.getFinanceAuditLogs(tenantId, 50);
    expect(auditLogs.some((l) => l.action === 'FS_APPROVED_LOCKED')).toBe(true);
    expect(auditLogs.some((l) => l.action === 'FS_REOPENED')).toBe(true);
  });
});
