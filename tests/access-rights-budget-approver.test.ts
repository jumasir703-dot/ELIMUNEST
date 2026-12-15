import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

describe('Per-Module Read/Edit Access Rights, Custom Budget Creation & Budget Approver Role', () => {
  let devClient: TestSessionClient;
  let tenantId = '';
  let adminClient: TestSessionClient;

  async function loginAndRotate(email: string, tempPassword: string, newPassword: string) {
    const { client, res } = await loginAs(app, email, tempPassword, newPassword);
    expect(res.status).toBe(200);
    return client;
  }

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const devCred = devCredentials.find((c) => c.role === 'Developer')!;
    devClient = await loginAndRotate(devCred.email, devCred.password, 'DevMasterPass2026!');

    const onboard = await devClient.post('/api/dev/tenants').send({
      name: 'Highland Crest Academy',
      emailDomain: 'highlandcrest.ac.ke',
      adminFullName: 'Miriam Wanjiku',
      adminEmail: 'miriam.wanjiku@highlandcrest.ac.ke',
      adminPassword: 'HighlandAdmin2026!',
    });
    expect(onboard.status).toBe(201);
    tenantId = onboard.body.tenant.id;
    adminClient = await loginAndRotate(
      'miriam.wanjiku@highlandcrest.ac.ke',
      'HighlandAdmin2026!',
      'HighlandAdmin2026!'
    );
  });

  it('enforces Read Only vs Read & Edit per assigned module and persists built-in & custom role moduleAccess', async () => {
    const createRegistrar = await adminClient
      .post('/api/auth/users')
      .set('x-tenant-id', tenantId)
      .send({
        fullName: 'Grace Chebet',
        email: 'grace.chebet@highlandcrest.ac.ke',
        role: 'Registrar',
        moduleAccess: {
          analytics: 'read',
          admissions: 'read',
          communications: 'edit',
        },
      });
    expect(createRegistrar.status).toBe(201);
    expect(createRegistrar.body.user.moduleAccess).toEqual({
      analytics: 'read',
      admissions: 'read',
      communications: 'edit',
    });

    const registrarClient = await loginAndRotate(
      'grace.chebet@highlandcrest.ac.ke',
      createRegistrar.body.oneTimePassword,
      'RegistrarPass2026!'
    );

    const wsRes = await registrarClient.get('/api/workspace').set('x-tenant-id', tenantId);
    expect(wsRes.status).toBe(200);

    const blockedAdmission = await registrarClient
      .post('/api/admissions')
      .set('x-tenant-id', tenantId)
      .send({
        studentName: 'Test Applicant',
        dateOfBirth: '2016-05-10',
        gender: 'Female',
        targetGrade: 'Grade 4',
        assignedSection: 'A',
        guardianName: 'Parent Applicant',
        guardianEmail: 'parent.applicant@example.com',
        guardianPhone: '+254711000111',
        previousSchool: 'St Marys Primary',
        notes: 'Initial application',
      });
    expect(blockedAdmission.status).toBe(403);
    expect(blockedAdmission.body.error).toMatch(/Read-only access/i);

    const allowedAnnouncement = await registrarClient
      .post('/api/communications/announcements')
      .set('x-tenant-id', tenantId)
      .send({
        title: 'Admissions Office Hours',
        body: 'Registrar desk open 8am to 4pm.',
        audience: 'All School',
        priority: 'Normal',
      });
    expect(allowedAnnouncement.status).toBe(201);

    const updateAccess = await adminClient
      .patch(`/api/auth/users/${createRegistrar.body.user.id}/access`)
      .set('x-tenant-id', tenantId)
      .send({
        moduleAccess: {
          analytics: 'read',
          admissions: 'edit',
          communications: 'read',
        },
      });
    expect(updateAccess.status).toBe(200);
    expect(updateAccess.body.user.moduleAccess.admissions).toBe('edit');
    expect(updateAccess.body.user.moduleAccess.communications).toBe('read');

    const nowAllowedAdmission = await registrarClient
      .post('/api/admissions')
      .set('x-tenant-id', tenantId)
      .send({
        studentName: 'Test Applicant Allowed',
        dateOfBirth: '2016-06-12',
        gender: 'Male',
        targetGrade: 'Grade 4',
        assignedSection: 'A',
        guardianName: 'Parent Applicant',
        guardianEmail: 'parent.allowed@example.com',
        guardianPhone: '+254711000112',
        previousSchool: 'St Marys Primary',
        notes: 'Approved test application',
      });
    expect(nowAllowedAdmission.status).toBe(201);

    const nowBlockedAnnouncement = await registrarClient
      .post('/api/communications/announcements')
      .set('x-tenant-id', tenantId)
      .send({
        title: 'Should Be Blocked',
        body: 'Cannot post with read-only access.',
        audience: 'All School',
        priority: 'Normal',
      });
    expect(nowBlockedAnnouncement.status).toBe(403);

    const customizeTeacher = await adminClient
      .put('/api/auth/roles/builtin/Teacher')
      .set('x-tenant-id', tenantId)
      .send({
        defaultModuleAccess: {
          analytics: 'read',
          timetable: 'read',
          attendance: 'edit',
          exams: 'read',
          communications: 'read',
        },
      });
    expect(customizeTeacher.status).toBe(200);
    expect(customizeTeacher.body.tenant.roleModuleAccessOverrides.Teacher).toEqual({
      analytics: 'read',
      timetable: 'read',
      attendance: 'edit',
      exams: 'read',
      communications: 'read',
    });

    const newTeacher = await adminClient
      .post('/api/auth/users')
      .set('x-tenant-id', tenantId)
      .send({
        fullName: 'Samuel Kiprop',
        email: 'samuel.kiprop@highlandcrest.ac.ke',
        role: 'Teacher',
      });
    expect(newTeacher.status).toBe(201);
    expect(newTeacher.body.user.moduleAccess).toEqual({
      analytics: 'read',
      timetable: 'read',
      attendance: 'edit',
      exams: 'read',
      communications: 'read',
    });

    const createCustomRole = await adminClient
      .post('/api/auth/roles/custom')
      .set('x-tenant-id', tenantId)
      .send({
        name: 'Finance Committee Reviewer',
        baseRole: 'Budget Approver',
        defaultModuleAccess: {
          analytics: 'read',
          fees: 'read',
          communications: 'edit',
        },
        description: 'Reviews financial ledgers and signs off budgets',
      });
    expect(createCustomRole.status).toBe(201);
    expect(createCustomRole.body.customRole.defaultModuleAccess).toEqual({
      analytics: 'read',
      fees: 'read',
      communications: 'edit',
    });
  });

  it('supports Budget Approver role, custom budget creation, and enforces Maker-Checker & Read-Only safeguards', async () => {
    const createBursar = await adminClient
      .post('/api/auth/users')
      .set('x-tenant-id', tenantId)
      .send({
        fullName: 'Daniel Njoroge',
        email: 'daniel.njoroge@highlandcrest.ac.ke',
        role: 'Bursar',
      });
    expect(createBursar.status).toBe(201);
    const bursarClient = await loginAndRotate(
      'daniel.njoroge@highlandcrest.ac.ke',
      createBursar.body.oneTimePassword,
      'BursarPass2026!'
    );

    const createApprover = await adminClient
      .post('/api/auth/users')
      .set('x-tenant-id', tenantId)
      .send({
        fullName: 'Beatrice Otieno',
        email: 'beatrice.otieno@highlandcrest.ac.ke',
        role: 'Budget Approver',
      });
    expect(createApprover.status).toBe(201);
    expect(createApprover.body.user.role).toBe('Budget Approver');
    expect(createApprover.body.user.moduleAccess).toEqual({
      analytics: 'read',
      fees: 'read',
      communications: 'read',
    });
    const approverClient = await loginAndRotate(
      'beatrice.otieno@highlandcrest.ac.ke',
      createApprover.body.oneTimePassword,
      'ApproverPass2026!'
    );

    const createBudget = await bursarClient
      .post('/api/finance/budgets')
      .set('x-tenant-id', tenantId)
      .send({
        category: 'Science Lab Equipment Upgrade',
        fiscalYear: '2026–2027',
        term: 'Term 1',
        allocatedAmount: 450000,
        notes: 'STEM lab microscopes and glassware',
      });
    expect(createBudget.status).toBe(200);
    expect(createBudget.body.budget.category).toBe('Science Lab Equipment Upgrade');
    expect(createBudget.body.budget.status).toBe('Pending Approval');
    const budgetId = createBudget.body.budget.id;

    const selfApprove = await bursarClient
      .patch('/api/finance/budgets/approval')
      .set('x-tenant-id', tenantId)
      .send({
        budgetId,
        category: 'Science Lab Equipment Upgrade',
        fiscalYear: '2026–2027',
        term: 'Term 1',
        status: 'Approved',
      });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.error).toMatch(/Maker-checker violation/i);

    const approverCreateBlocked = await approverClient
      .post('/api/finance/budgets')
      .set('x-tenant-id', tenantId)
      .send({
        category: 'Sports Gear',
        allocatedAmount: 100000,
      });
    expect(approverCreateBlocked.status).toBe(403);

    const approverExpenseBlocked = await approverClient
      .post('/api/finance/expenses')
      .set('x-tenant-id', tenantId)
      .send({
        title: 'Unauthorized expense',
        category: 'Utilities & Bills',
        vendor: 'Kenya Power',
        amount: 5000,
        paymentMethod: 'Bank Transfer',
      });
    expect(approverExpenseBlocked.status).toBe(403);

    const approveRes = await approverClient
      .patch('/api/finance/budgets/approval')
      .set('x-tenant-id', tenantId)
      .send({
        budgetId,
        category: 'Science Lab Equipment Upgrade',
        fiscalYear: '2026–2027',
        term: 'Term 1',
        status: 'Approved',
        approvedBy: 'Budget Approver Office',
        approvalNotes: 'Approved under MIN/FIN/2026-04',
      });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.budget.status).toBe('Approved');
    expect(approveRes.body.budget.approvedBy).toBe('Beatrice Otieno');
    expect(approveRes.body.budget.approvalNotes).toBe('Approved under MIN/FIN/2026-04');

    const readOnlyBursar = await adminClient
      .post('/api/auth/users')
      .set('x-tenant-id', tenantId)
      .send({
        fullName: 'Audit Assistant Bursar',
        email: 'audit.bursar@highlandcrest.ac.ke',
        role: 'Bursar',
        moduleAccess: {
          analytics: 'read',
          fees: 'read',
          communications: 'read',
        },
      });
    expect(readOnlyBursar.status).toBe(201);
    const readOnlyBursarClient = await loginAndRotate(
      'audit.bursar@highlandcrest.ac.ke',
      readOnlyBursar.body.oneTimePassword,
      'ReadOnlyBursar2026!'
    );

    const readOnlyApproveBlocked = await readOnlyBursarClient
      .patch('/api/finance/budgets/approval')
      .set('x-tenant-id', tenantId)
      .send({
        budgetId,
        status: 'Rejected',
      });
    expect(readOnlyApproveBlocked.status).toBe(403);
    expect(readOnlyApproveBlocked.body.error).toMatch(/Read-only access/i);
  });
});
