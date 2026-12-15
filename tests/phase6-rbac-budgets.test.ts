import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

describe('Phase 6: Granular Module Access (Read Only vs Read & Edit), Budget Approver & Custom Budgets', () => {
  let tenantId = '';
  let domain = '';
  let adminClient: TestSessionClient;
  let bursarClient: TestSessionClient;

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
    adminClient = await activate(adminCred.email, adminCred.password, 'AdminPhase6!');

    const bursarRes = await adminClient.post('/api/auth/users').send({
      fullName: 'Bursar Maker',
      email: `bursar.p6@${domain}`,
      role: 'Bursar',
      phone: '+254712000601',
    });
    expect(bursarRes.status).toBe(201);
    bursarClient = await activate(
      bursarRes.body.user.email,
      bursarRes.body.oneTimePassword,
      'BursarPhase6!'
    );
  });

  it('enforces Read Only vs Read & Edit per module on staff accounts and custom roles', async () => {
    const regCreate = await adminClient.post('/api/auth/users').send({
      fullName: 'ReadOnly Registrar',
      email: `ro.reg@${domain}`,
      role: 'Registrar',
      moduleAccess: {
        analytics: 'read',
        admissions: 'read',
        communications: 'edit',
      },
    });
    expect(regCreate.status).toBe(201);
    expect(regCreate.body.user.moduleAccess).toEqual({
      analytics: 'read',
      admissions: 'read',
      communications: 'edit',
    });

    const regClient = await activate(
      regCreate.body.user.email,
      regCreate.body.oneTimePassword,
      'RegReadOnly2026!'
    );

    const wsRes = await regClient.get('/api/workspace').set('x-tenant-id', tenantId);
    expect(wsRes.status).toBe(200);
    expect(wsRes.body.students.length).toBeGreaterThan(0);

    const enrolBlocked = await regClient
      .post('/api/students/enroll')
      .set('x-tenant-id', tenantId)
      .send({
        fullName: 'Blocked Learner',
        studentCode: 'BLK-001',
        upi: 'UPI-BLK-001',
        dateOfBirth: '2014-03-10',
        gender: 'Female',
        grade: 'Grade 4',
        section: 'A',
        guardianName: 'Guardian One',
        guardianPhone: '+254712000699',
        enrolledAt: '2026-09-01',
      });
    expect(enrolBlocked.status).toBe(403);
    expect(String(enrolBlocked.body.error || '')).toMatch(/read-only/i);

    const annAllowed = await regClient
      .post('/api/communications/announcements')
      .set('x-tenant-id', tenantId)
      .send({
        title: 'Admissions Open Day',
        body: 'Welcome parents this Friday.',
        audience: 'All School',
        priority: 'Normal',
      });
    expect(annAllowed.status).toBe(201);

    const customRoleRes = await adminClient.post('/api/auth/roles/custom').send({
      name: 'Admissions Editor',
      baseRole: 'Registrar',
      defaultModules: ['analytics', 'admissions', 'communications'],
      defaultModuleAccess: {
        analytics: 'read',
        admissions: 'edit',
        communications: 'read',
      },
      syncExistingUsers: false,
    });
    expect(customRoleRes.status).toBe(201);
    const customRoleId = customRoleRes.body.customRole.id;

    const patchRes = await adminClient
      .patch(`/api/auth/users/${regCreate.body.user.id}/access`)
      .send({
        role: 'Registrar',
        customRoleId,
        moduleAccess: {
          analytics: 'read',
          admissions: 'edit',
          communications: 'read',
        },
      });
    expect(patchRes.status).toBe(200);

    const enrolAllowed = await regClient
      .post('/api/students/enroll')
      .set('x-tenant-id', tenantId)
      .send({
        fullName: 'Permitted Learner',
        studentCode: 'PRM-001',
        upi: 'UPI-PRM-001',
        dateOfBirth: '2014-03-10',
        gender: 'Female',
        grade: 'Grade 4',
        section: 'A',
        guardianName: 'Guardian Two',
        guardianPhone: '+254712000698',
        enrolledAt: '2026-09-01',
      });
    expect(enrolAllowed.status).toBe(201);

    const annBlocked = await regClient
      .post('/api/communications/announcements')
      .set('x-tenant-id', tenantId)
      .send({
        title: 'Blocked Notice',
        body: 'Should fail read-only',
        audience: 'All School',
        priority: 'Normal',
      });
    expect(annBlocked.status).toBe(403);
  });

  it('supports creating custom departmental budgets and signing them off via Budget Approver role', async () => {
    const approverCreate = await adminClient.post('/api/auth/users').send({
      fullName: 'BOM Finance Chair',
      email: `approver.p6@${domain}`,
      role: 'Budget Approver',
      phone: '+254712000602',
    });
    expect(approverCreate.status).toBe(201);
    expect(approverCreate.body.user.role).toBe('Budget Approver');
    expect(approverCreate.body.user.moduleAccess?.fees).toBe('read');

    const approverClient = await activate(
      approverCreate.body.user.email,
      approverCreate.body.oneTimePassword,
      'ApproverPhase6!'
    );

    const createBudget = await bursarClient
      .post('/api/finance/budgets')
      .set('x-tenant-id', tenantId)
      .send({
        category: 'Robotics & STEM Club',
        allocatedAmount: 275000,
        fiscalYear: '2026–2027',
        term: 'Term 1',
        notes: 'National science fair & Arduino kits',
      });
    expect(createBudget.status).toBe(200);
    expect(createBudget.body.budget.category).toBe('Robotics & STEM Club');
    expect(createBudget.body.budget.status).toBe('Pending Approval');
    const budgetId = createBudget.body.budget.id;

    const approverWs = await approverClient.get('/api/workspace').set('x-tenant-id', tenantId);
    expect(approverWs.status).toBe(200);
    expect(approverWs.body.budgets.some((b: { id: string }) => b.id === budgetId)).toBe(true);

    const blockedBudgetCreate = await approverClient
      .post('/api/finance/budgets')
      .set('x-tenant-id', tenantId)
      .send({
        category: 'Unauthorized Line',
        allocatedAmount: 50000,
      });
    expect(blockedBudgetCreate.status).toBe(403);

    const blockedExpense = await approverClient
      .post('/api/finance/expenses')
      .set('x-tenant-id', tenantId)
      .send({
        title: 'Blocked Voucher',
        category: 'Utilities & Bills',
        vendor: 'Kenya Power',
        amount: 12000,
        paymentMethod: 'Bank Transfer',
        reference: 'BLK-REF',
        expenseDate: '2026-11-20',
      });
    expect(blockedExpense.status).toBe(403);

    const selfApprove = await bursarClient
      .patch('/api/finance/budgets/approval')
      .set('x-tenant-id', tenantId)
      .send({
        budgetId,
        status: 'Approved',
      });
    expect(selfApprove.status).toBe(403);

    const approved = await approverClient
      .patch('/api/finance/budgets/approval')
      .set('x-tenant-id', tenantId)
      .send({
        budgetId,
        status: 'Approved',
        approvalNotes: 'Cleared by BOM Finance Committee MIN/07',
      });
    expect(approved.status).toBe(200);
    expect(approved.body.budget.status).toBe('Approved');
    expect(approved.body.budget.approvedBy).toBe('BOM Finance Chair');
  });
});
