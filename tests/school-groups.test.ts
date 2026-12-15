import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import { partitionDatabaseState, reassembleDatabaseState } from '../server/lib/databasePartitions';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

describe('School Groups Layer, Group Directors & Strict Multi-Tenant Isolation', () => {
  let devClient: TestSessionClient;
  let oakAdminCred = { email: 'helena.vance@oakridge.ac.ke', password: '' };

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false, includeLargeTenants: false });
    const devCred = devCredentials.find((c) => c.role === 'Developer')!;
    const foundOak = devCredentials.find((c) => c.email === 'helena.vance@oakridge.ac.ke')!;
    oakAdminCred = { email: foundOak.email, password: foundOak.password };
    const login = await loginAs(app, devCred.email, devCred.password, 'DevGroupsPass2026!');
    expect(login.res.status).toBe(200);
    devClient = login.client;
  });

  it('creates editable non-tenant school groups, assigns schools, computes fees dynamically, and logs all changes', async () => {
    const createRes = await devClient.post('/api/dev/groups').send({
      name: 'Savanna Education Trust',
      headquarters: 'Upper Hill, Nairobi',
      description: 'East Africa network holding group',
      tenantIds: ['tenant-oakridge', 'tenant-westfield'],
      pricing: {
        currency: 'KES',
        billingCycle: 'Annual',
        baseFee: 10000,
        perSchoolFee: 15000,
        perViewerFee: 5000,
        paymentStatus: 'Paid',
      },
    });
    expect(createRes.status).toBe(201);
    const groupId = createRes.body.summary.group.id;
    expect(createRes.body.summary.group.name).toBe('Savanna Education Trust');
    expect(createRes.body.summary.schools).toHaveLength(2);
    expect(createRes.body.summary.feeBreakdown.totalFee).toBe(40000);

    const dupRes = await devClient.post('/api/dev/groups').send({ name: 'Savanna Education Trust' });
    expect(dupRes.status).toBe(409);

    const patchRes = await devClient.patch(`/api/dev/groups/${groupId}`).send({
      name: 'Amani Horizon Schools Group',
      pricing: { perSchoolFee: 20000 },
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.summary.group.name).toBe('Amani Horizon Schools Group');
    expect(patchRes.body.summary.feeBreakdown.totalFee).toBe(50000);

    const billingPatch = await devClient.patch(`/api/dev/groups/${groupId}`).send({
      pricing: { paymentStatus: 'Pending' },
    });
    expect(billingPatch.status).toBe(200);
    expect(billingPatch.body.auditEntry.action).toBe('GROUP_BILLING_UPDATED');

    const dir1Res = await devClient.post(`/api/dev/groups/${groupId}/directors`).send({
      fullName: 'Dr. Grace Muthoni',
      email: 'grace.muthoni@amanitrust.org',
      requirePasswordChange: true,
    });
    expect(dir1Res.status).toBe(201);
    expect(dir1Res.body.director.role).toBe('Group Director');
    expect(dir1Res.body.director.tenantId).toBe('group');
    expect(dir1Res.body.summary.feeBreakdown.activeViewerCount).toBe(1);
    expect(dir1Res.body.summary.feeBreakdown.totalFee).toBe(55000);

    const dir2Res = await devClient.post(`/api/dev/groups/${groupId}/directors`).send({
      fullName: 'Samuel Kiprop',
      email: 'samuel.kiprop@amanitrust.org',
      password: 'DirectorPass2026!',
      requirePasswordChange: false,
    });
    expect(dir2Res.status).toBe(201);
    expect(dir2Res.body.summary.feeBreakdown.activeViewerCount).toBe(2);
    expect(dir2Res.body.summary.feeBreakdown.totalFee).toBe(60000);

    const disableDir2 = await devClient
      .patch(`/api/dev/groups/directors/${dir2Res.body.director.id}/status`)
      .send({ status: 'Disabled' });
    expect(disableDir2.status).toBe(200);

    const tenantsUpdate = await devClient.put(`/api/dev/groups/${groupId}/tenants`).send({
      tenantIds: ['tenant-oakridge', 'tenant-westfield', 'tenant-stjude'],
    });
    expect(tenantsUpdate.status).toBe(200);
    expect(tenantsUpdate.body.summary.schools).toHaveLength(3);
    expect(tenantsUpdate.body.summary.feeBreakdown.totalFee).toBe(75000);

    const overviewRes = await devClient.get('/api/dev/groups');
    expect(overviewRes.status).toBe(200);
    const actions = overviewRes.body.auditLogs.map((a: { action: string }) => a.action);
    expect(actions).toContain('GROUP_CREATED');
    expect(actions).toContain('GROUP_UPDATED');
    expect(actions).toContain('GROUP_BILLING_UPDATED');
    expect(actions).toContain('DIRECTOR_INVITED');
    expect(actions).toContain('DIRECTOR_STATUS_CHANGED');
    expect(actions).toContain('GROUP_SCHOOLS_UPDATED');

    const devAuditRes = await devClient.get('/api/dev/audit-logs');
    expect(devAuditRes.status).toBe(200);
    const devActions = devAuditRes.body.logs.map((l: { action: string }) => l.action);
    expect(devActions).toContain('CREATE_SCHOOL_GROUP');
    expect(devActions).toContain('INVITE_GROUP_DIRECTOR');
  });

  it('provides strictly read-only group-scoped analytics to Group Directors and enforces airtight tenant isolation', async () => {
    const grpA = await devClient.post('/api/dev/groups').send({
      name: 'Highland Group Alpha',
      tenantIds: ['tenant-oakridge', 'tenant-westfield'],
    });
    expect(grpA.status).toBe(201);
    const grpAId = grpA.body.summary.group.id;

    const grpB = await devClient.post('/api/dev/groups').send({
      name: 'Coastal Group Beta',
      tenantIds: ['tenant-stjude'],
    });
    expect(grpB.status).toBe(201);
    const grpBId = grpB.body.summary.group.id;

    const inviteRes = await devClient.post(`/api/dev/groups/${grpAId}/directors`).send({
      fullName: 'Beatrice Wanjiku',
      email: 'beatrice.director@highlandalpha.org',
      requirePasswordChange: true,
    });
    expect(inviteRes.status).toBe(201);
    const otp = inviteRes.body.oneTimePassword;

    const dirInitLogin = await loginAs(app, 'beatrice.director@highlandalpha.org', otp);
    expect(dirInitLogin.res.status).toBe(200);
    expect(dirInitLogin.res.body.user.mustChangePassword).toBe(true);
    const dirClient = dirInitLogin.client;

    const blockedBeforeOtp = await dirClient.get('/api/group-director/analytics');
    expect(blockedBeforeOtp.status).toBe(403);

    const rotRes = await dirClient
      .post('/api/auth/change-password')
      .send({ currentPassword: otp, newPassword: 'BeatriceStrong2026!' });
    expect(rotRes.status).toBe(200);
    dirClient.absorbCookies(rotRes);

    const analyticsRes = await dirClient.get('/api/group-director/analytics');
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.readOnly).toBe(true);
    expect(analyticsRes.body.selectedGroup.id).toBe(grpAId);
    expect(analyticsRes.body.schools).toHaveLength(2);
    const returnedIds = analyticsRes.body.schools.map((s: { tenantId: string }) => s.tenantId);
    expect(returnedIds).toContain('tenant-oakridge');
    expect(returnedIds).toContain('tenant-westfield');
    expect(returnedIds).not.toContain('tenant-stjude');

    expect(analyticsRes.body.consolidated.schoolCount).toBe(2);
    expect(analyticsRes.body.consolidated.totalActiveLearners).toBeGreaterThan(0);
    expect(analyticsRes.body.consolidated.totalBilled).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(analyticsRes.body.consolidated.gradeMeans)).toBe(true);
    expect(analyticsRes.body.consolidated.gradeMeans.length).toBeGreaterThan(0);
    expect(analyticsRes.body.consolidated.gradeMeans[0]).toHaveProperty('grade');
    expect(analyticsRes.body.consolidated.gradeMeans[0]).toHaveProperty('meanPct');
    expect(analyticsRes.body.consolidated.gradeMeans[0]).toHaveProperty('masteryDistribution');
    expect(Array.isArray(analyticsRes.body.consolidated.expenseByCategory)).toBe(true);
    expect(Array.isArray(analyticsRes.body.consolidated.attendanceTrend)).toBe(true);

    const firstSchool = analyticsRes.body.schools[0];
    expect(firstSchool.attendance).toHaveProperty('studentAttendanceRatePct');
    expect(Array.isArray(firstSchool.attendance.dailyTrend)).toBe(true);
    expect(firstSchool.performance).toHaveProperty('meanScorePct');
    expect(Array.isArray(firstSchool.performance.gradeMeans)).toBe(true);
    expect(firstSchool.finance).toHaveProperty('collectionRatePct');
    expect(firstSchool.finance).toHaveProperty('invoiceStatusCounts');
    expect(Array.isArray(firstSchool.finance.expenseByCategory)).toBe(true);
    expect(firstSchool.readOnlyRecords).toBeDefined();
    expect(firstSchool.readOnlyRecords.students.length).toBeGreaterThan(0);
    expect(firstSchool.readOnlyRecords.teachers.length).toBeGreaterThan(0);
    expect(Array.isArray(firstSchool.readOnlyRecords.nonTeachingStaff)).toBe(true);
    expect(Array.isArray(firstSchool.readOnlyRecords.admissions)).toBe(true);
    expect(Array.isArray(firstSchool.readOnlyRecords.examCycles)).toBe(true);
    expect(Array.isArray(firstSchool.readOnlyRecords.feeStructures)).toBe(true);
    expect(Array.isArray(firstSchool.readOnlyRecords.invoices)).toBe(true);
    expect(Array.isArray(firstSchool.readOnlyRecords.expenses)).toBe(true);
    expect(Array.isArray(firstSchool.readOnlyRecords.timetableSlots)).toBe(true);
    expect(Array.isArray(firstSchool.readOnlyRecords.announcements)).toBe(true);
    expect(firstSchool.readOnlyRecords.students[0]).not.toHaveProperty('passwordHash');

    const dirSchoolWs = await dirClient.get(
      `/api/group-director/schools/tenant-oakridge/workspace?groupId=${grpAId}`
    );
    expect(dirSchoolWs.status).toBe(200);
    expect(dirSchoolWs.body.tenant.id).toBe('tenant-oakridge');
    expect(Array.isArray(dirSchoolWs.body.tenants)).toBe(true);
    expect(dirSchoolWs.body.tenants).toHaveLength(1);
    expect(dirSchoolWs.body.tenants[0].id).toBe('tenant-oakridge');
    if (dirSchoolWs.body.tenant.mpesaConfig) {
      expect(dirSchoolWs.body.tenant.mpesaConfig).not.toHaveProperty('callbackUrl');
      expect(dirSchoolWs.body.tenant.mpesaConfig).not.toHaveProperty('updatedBy');
    }
    expect(Array.isArray(dirSchoolWs.body.students)).toBe(true);
    expect(Array.isArray(dirSchoolWs.body.timetable)).toBe(true);
    expect(Array.isArray(dirSchoolWs.body.attendance)).toBe(true);
    expect(Array.isArray(dirSchoolWs.body.staffAttendance)).toBe(true);
    expect(Array.isArray(dirSchoolWs.body.teacherLessonAttendance)).toBe(true);
    expect(Array.isArray(dirSchoolWs.body.examCycles)).toBe(true);
    expect(Array.isArray(dirSchoolWs.body.invoices)).toBe(true);
    expect(Array.isArray(dirSchoolWs.body.expenses)).toBe(true);
    expect(Array.isArray(dirSchoolWs.body.schemesOfWork)).toBe(true);
    expect(Array.isArray(dirSchoolWs.body.announcements)).toBe(true);
    expect(Array.isArray(dirSchoolWs.body.financeAuditLogs)).toBe(true);

    const forbiddenGroupB = await dirClient.get(`/api/group-director/analytics?groupId=${grpBId}`);
    expect(forbiddenGroupB.status).toBe(403);

    const forbiddenCrossSchool = await dirClient.get(
      `/api/group-director/schools/tenant-hillcrest/workspace?groupId=${grpAId}`
    );
    expect(forbiddenCrossSchool.status).toBe(403);

    const devBlocked = await dirClient.get('/api/dev/telemetry');
    expect(devBlocked.status).toBe(403);

    const wsBlocked = await dirClient.get('/api/workspace?tenantId=tenant-oakridge');
    expect(wsBlocked.status).toBe(403);

    const writeStudentBlocked = await dirClient.post('/api/students/enroll').send({
      tenantId: 'tenant-oakridge',
      fullName: 'Unauthorized Insert',
      grade: 'Grade 4',
      section: 'East',
      guardianName: 'Test',
      guardianPhone: '+254700000001',
    });
    expect(writeStudentBlocked.status).toBe(403);

    const invoiceWriteBlocked = await dirClient.post('/api/fees/invoices').send({
      tenantId: 'tenant-oakridge',
      studentId: 'any',
      term: 'Term 1',
      tuition: 10000,
    });
    expect(invoiceWriteBlocked.status).toBe(403);

    const suspendGroup = await devClient
      .patch(`/api/dev/groups/${grpAId}`)
      .send({ status: 'Suspended' });
    expect(suspendGroup.status).toBe(200);

    const suspendedAnalytics = await dirClient.get(`/api/group-director/analytics?groupId=${grpAId}`);
    expect(suspendedAnalytics.status).toBe(403);
    expect(suspendedAnalytics.body.code).toBe('GROUP_SUSPENDED');

    const suspendedSchoolWs = await dirClient.get(
      `/api/group-director/schools/tenant-oakridge/workspace?groupId=${grpAId}`
    );
    expect(suspendedSchoolWs.status).toBe(403);
    expect(suspendedSchoolWs.body.code).toBe('GROUP_SUSPENDED');

    const oakAdminLogin = await loginAs(
      app,
      oakAdminCred.email,
      oakAdminCred.password,
      'OakridgeGroupsAdmin2026!'
    );
    expect(oakAdminLogin.res.status).toBe(200);
    const oakClient = oakAdminLogin.client;

    const oakWs = await oakClient.get('/api/workspace?tenantId=tenant-oakridge');
    expect(oakWs.status).toBe(200);

    const oakGroupBlocked = await oakClient.get('/api/group-director/analytics');
    expect(oakGroupBlocked.status).toBe(403);

    const oakSchoolWsBlocked = await oakClient.get(
      '/api/group-director/schools/tenant-oakridge/workspace'
    );
    expect(oakSchoolWsBlocked.status).toBe(403);

    const oakDevGroupsBlocked = await oakClient.get('/api/dev/groups');
    expect(oakDevGroupsBlocked.status).toBe(403);

    const impStart = await devClient
      .post('/api/dev/impersonate')
      .send({ tenantId: 'tenant-oakridge', readOnly: true });
    expect(impStart.status).toBe(200);

    const impClient = devClient.clone().absorbCookies(impStart);
    const impGroupBlocked = await impClient.get('/api/group-director/analytics');
    expect(impGroupBlocked.status).toBe(403);

    const snapshot = store.exportDatabaseState().state;
    const { platform, tenants } = partitionDatabaseState(snapshot);
    expect((platform.schoolGroups || []).length).toBeGreaterThanOrEqual(2);
    expect((platform.groupAuditLogs || []).length).toBeGreaterThanOrEqual(3);
    const reassembled = reassembleDatabaseState(platform, tenants.values());
    expect(reassembled.schoolGroups?.length).toBe(snapshot.schoolGroups?.length);
    expect(reassembled.groupAuditLogs?.length).toBe(snapshot.groupAuditLogs?.length);
  });
});
