import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, store } from '../server';
import { partitionDatabaseState, reassembleDatabaseState } from '../server/lib/databasePartitions';

describe('School Groups Layer, Group Directors & Strict Multi-Tenant Isolation', () => {
  let devToken = '';

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false, includeLargeTenants: false });
    const devCred = devCredentials.find((c) => c.role === 'Developer')!;
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: devCred.email, password: devCred.password });
    expect(login.status).toBe(200);
    const chg = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ currentPassword: devCred.password, newPassword: 'DevGroupsPass2026!' });
    expect(chg.status).toBe(200);
    devToken = chg.body.token;
  });

  it('creates editable non-tenant school groups, assigns schools, computes fees dynamically, and logs all changes', async () => {
    // 1. Create a group with custom non-tenant name and 2 schools
    const createRes = await request(app)
      .post('/api/dev/groups')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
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
    // 10000 base + (2 * 15000) + (0 * 5000) = 40000
    expect(createRes.body.summary.feeBreakdown.totalFee).toBe(40000);

    // Reject duplicate group name
    const dupRes = await request(app)
      .post('/api/dev/groups')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ name: 'Savanna Education Trust' });
    expect(dupRes.status).toBe(409);

    // 2. Rename group & verify independent tenant names stay intact
    const patchRes = await request(app)
      .patch(`/api/dev/groups/${groupId}`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        name: 'Amani Horizon Schools Group',
        pricing: { perSchoolFee: 20000 },
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.summary.group.name).toBe('Amani Horizon Schools Group');
    // 10000 + (2 * 20000) = 50000
    expect(patchRes.body.summary.feeBreakdown.totalFee).toBe(50000);

    const billingPatch = await request(app)
      .patch(`/api/dev/groups/${groupId}`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        pricing: { paymentStatus: 'Pending' },
      });
    expect(billingPatch.status).toBe(200);
    expect(billingPatch.body.auditEntry.action).toBe('GROUP_BILLING_UPDATED');

    // 3. Invite 2 Group Directors -> active viewers scale fee automatically
    const dir1Res = await request(app)
      .post(`/api/dev/groups/${groupId}/directors`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        fullName: 'Dr. Grace Muthoni',
        email: 'grace.muthoni@amanitrust.org',
        requirePasswordChange: true,
      });
    expect(dir1Res.status).toBe(201);
    expect(dir1Res.body.director.role).toBe('Group Director');
    expect(dir1Res.body.director.tenantId).toBe('group');
    // 10000 + 40000 + (1 * 5000) = 55000
    expect(dir1Res.body.summary.feeBreakdown.activeViewerCount).toBe(1);
    expect(dir1Res.body.summary.feeBreakdown.totalFee).toBe(55000);

    const dir2Res = await request(app)
      .post(`/api/dev/groups/${groupId}/directors`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        fullName: 'Samuel Kiprop',
        email: 'samuel.kiprop@amanitrust.org',
        password: 'DirectorPass2026!',
        requirePasswordChange: false,
      });
    expect(dir2Res.status).toBe(201);
    // 10000 + 40000 + (2 * 5000) = 60000
    expect(dir2Res.body.summary.feeBreakdown.activeViewerCount).toBe(2);
    expect(dir2Res.body.summary.feeBreakdown.totalFee).toBe(60000);

    // 4. Disable 2nd director -> active billable viewers drops back to 1
    const disableDir2 = await request(app)
      .patch(`/api/dev/groups/directors/${dir2Res.body.director.id}/status`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ status: 'Disabled' });
    expect(disableDir2.status).toBe(200);

    // 5. Assign 3rd school tenant -> fee increases by +20000
    const tenantsUpdate = await request(app)
      .put(`/api/dev/groups/${groupId}/tenants`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        tenantIds: ['tenant-oakridge', 'tenant-westfield', 'tenant-stjude'],
      });
    expect(tenantsUpdate.status).toBe(200);
    expect(tenantsUpdate.body.summary.schools).toHaveLength(3);
    // 10000 + (3 * 20000) + (1 active viewer * 5000) = 75000
    expect(tenantsUpdate.body.summary.feeBreakdown.totalFee).toBe(75000);

    // 6. Verify audit logs recorded every action cleanly
    const overviewRes = await request(app)
      .get('/api/dev/groups')
      .set('Authorization', `Bearer ${devToken}`);
    expect(overviewRes.status).toBe(200);
    const actions = overviewRes.body.auditLogs.map((a: { action: string }) => a.action);
    expect(actions).toContain('GROUP_CREATED');
    expect(actions).toContain('GROUP_UPDATED');
    expect(actions).toContain('GROUP_BILLING_UPDATED');
    expect(actions).toContain('DIRECTOR_INVITED');
    expect(actions).toContain('DIRECTOR_STATUS_CHANGED');
    expect(actions).toContain('GROUP_SCHOOLS_UPDATED');

    const devAuditRes = await request(app)
      .get('/api/dev/audit-logs')
      .set('Authorization', `Bearer ${devToken}`);
    expect(devAuditRes.status).toBe(200);
    const devActions = devAuditRes.body.logs.map((l: { action: string }) => l.action);
    expect(devActions).toContain('CREATE_SCHOOL_GROUP');
    expect(devActions).toContain('INVITE_GROUP_DIRECTOR');
  });

  it('provides strictly read-only group-scoped analytics to Group Directors and enforces airtight tenant isolation', async () => {
    // Provision Group A (Oakridge + Brookhill) and Group B (Kiamunyi)
    const grpA = await request(app)
      .post('/api/dev/groups')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        name: 'Highland Group Alpha',
        tenantIds: ['tenant-oakridge', 'tenant-westfield'],
      });
    expect(grpA.status).toBe(201);
    const grpAId = grpA.body.summary.group.id;

    const grpB = await request(app)
      .post('/api/dev/groups')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        name: 'Coastal Group Beta',
        tenantIds: ['tenant-stjude'],
      });
    expect(grpB.status).toBe(201);
    const grpBId = grpB.body.summary.group.id;

    // Invite Director exclusively to Group A with 1-time password
    const inviteRes = await request(app)
      .post(`/api/dev/groups/${grpAId}/directors`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        fullName: 'Beatrice Wanjiku',
        email: 'beatrice.director@highlandalpha.org',
        requirePasswordChange: true,
      });
    expect(inviteRes.status).toBe(201);
    const otp = inviteRes.body.oneTimePassword;

    // Log in as Group Director & complete forced 1-time password change
    const dirLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'beatrice.director@highlandalpha.org', password: otp });
    expect(dirLogin.status).toBe(200);
    expect(dirLogin.body.user.mustChangePassword).toBe(true);

    // Must rotate password before analytics route grants access
    const blockedBeforeOtp = await request(app)
      .get('/api/group-director/analytics')
      .set('Authorization', `Bearer ${dirLogin.body.token}`);
    expect(blockedBeforeOtp.status).toBe(403);

    const rotRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${dirLogin.body.token}`)
      .send({ currentPassword: otp, newPassword: 'BeatriceStrong2026!' });
    expect(rotRes.status).toBe(200);
    const dirToken = rotRes.body.token;

    // Group Director fetches consolidated + individual school analytics
    const analyticsRes = await request(app)
      .get('/api/group-director/analytics')
      .set('Authorization', `Bearer ${dirToken}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.readOnly).toBe(true);
    expect(analyticsRes.body.selectedGroup.id).toBe(grpAId);
    expect(analyticsRes.body.schools).toHaveLength(2);
    const returnedIds = analyticsRes.body.schools.map((s: { tenantId: string }) => s.tenantId);
    expect(returnedIds).toContain('tenant-oakridge');
    expect(returnedIds).toContain('tenant-westfield');
    expect(returnedIds).not.toContain('tenant-stjude');

    // Consolidated per-grade exam analytics, expense categories & attendance trend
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

    // Individual school analytics + read-only datasets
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

    // Director can fetch full read-only school workspace for an assigned active campus (isolated single tenant)
    const dirSchoolWs = await request(app)
      .get(`/api/group-director/schools/tenant-oakridge/workspace?groupId=${grpAId}`)
      .set('Authorization', `Bearer ${dirToken}`);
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

    // Cross-group and unassigned school access is strictly forbidden
    const forbiddenGroupB = await request(app)
      .get(`/api/group-director/analytics?groupId=${grpBId}`)
      .set('Authorization', `Bearer ${dirToken}`);
    expect(forbiddenGroupB.status).toBe(403);

    const forbiddenCrossSchool = await request(app)
      .get(`/api/group-director/schools/tenant-hillcrest/workspace?groupId=${grpAId}`)
      .set('Authorization', `Bearer ${dirToken}`);
    expect(forbiddenCrossSchool.status).toBe(403);

    // Strict isolation: Group Director cannot enter /dev, /api/workspace, or mutate any school data
    const devBlocked = await request(app)
      .get('/api/dev/telemetry')
      .set('Authorization', `Bearer ${dirToken}`);
    expect(devBlocked.status).toBe(403);

    const wsBlocked = await request(app)
      .get('/api/workspace?tenantId=tenant-oakridge')
      .set('Authorization', `Bearer ${dirToken}`);
    expect(wsBlocked.status).toBe(403);

    const writeStudentBlocked = await request(app)
      .post('/api/students/enroll')
      .set('Authorization', `Bearer ${dirToken}`)
      .send({
        tenantId: 'tenant-oakridge',
        fullName: 'Unauthorized Insert',
        grade: 'Grade 4',
        section: 'East',
        guardianName: 'Test',
        guardianPhone: '+254700000001',
      });
    expect(writeStudentBlocked.status).toBe(403);

    const invoiceWriteBlocked = await request(app)
      .post('/api/fees/invoices')
      .set('Authorization', `Bearer ${dirToken}`)
      .send({
        tenantId: 'tenant-oakridge',
        studentId: 'any',
        term: 'Term 1',
        tuition: 10000,
      });
    expect(invoiceWriteBlocked.status).toBe(403);

    // Suspending the group blocks Group Director analytics while Oakridge school Admin remains completely independent!
    const suspendGroup = await request(app)
      .patch(`/api/dev/groups/${grpAId}`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ status: 'Suspended' });
    expect(suspendGroup.status).toBe(200);

    const suspendedAnalytics = await request(app)
      .get(`/api/group-director/analytics?groupId=${grpAId}`)
      .set('Authorization', `Bearer ${dirToken}`);
    expect(suspendedAnalytics.status).toBe(403);
    expect(suspendedAnalytics.body.code).toBe('GROUP_SUSPENDED');

    const suspendedSchoolWs = await request(app)
      .get(`/api/group-director/schools/tenant-oakridge/workspace?groupId=${grpAId}`)
      .set('Authorization', `Bearer ${dirToken}`);
    expect(suspendedSchoolWs.status).toBe(403);
    expect(suspendedSchoolWs.body.code).toBe('GROUP_SUSPENDED');

    // Oakridge Admin continues operating independently & cannot call group-director or dev routes
    const oakAdminLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'helena.vance@oakridge.ac.ke', password: 'OakridgeAdmin2026!' });
    expect(oakAdminLogin.status).toBe(200);
    const oakToken = oakAdminLogin.body.token;

    const oakWs = await request(app)
      .get('/api/workspace?tenantId=tenant-oakridge')
      .set('Authorization', `Bearer ${oakToken}`);
    expect(oakWs.status).toBe(200);

    const oakGroupBlocked = await request(app)
      .get('/api/group-director/analytics')
      .set('Authorization', `Bearer ${oakToken}`);
    expect(oakGroupBlocked.status).toBe(403);

    const oakSchoolWsBlocked = await request(app)
      .get('/api/group-director/schools/tenant-oakridge/workspace')
      .set('Authorization', `Bearer ${oakToken}`);
    expect(oakSchoolWsBlocked.status).toBe(403);

    const oakDevGroupsBlocked = await request(app)
      .get('/api/dev/groups')
      .set('Authorization', `Bearer ${oakToken}`);
    expect(oakDevGroupsBlocked.status).toBe(403);

    // Developer impersonating Oakridge Admin cannot view /api/group-director/analytics
    const impStart = await request(app)
      .post('/api/dev/impersonate')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ tenantId: 'tenant-oakridge', readOnly: true });
    expect(impStart.status).toBe(200);

    const impGroupBlocked = await request(app)
      .get('/api/group-director/analytics')
      .set('Authorization', `Bearer ${impStart.body.session.token}`);
    expect(impGroupBlocked.status).toBe(403);

    // Verify lossless partition & reassembly preserves schoolGroups & groupAuditLogs
    const snapshot = store.exportDatabaseState().state;
    const { platform, tenants } = partitionDatabaseState(snapshot);
    expect((platform.schoolGroups || []).length).toBeGreaterThanOrEqual(2);
    expect((platform.groupAuditLogs || []).length).toBeGreaterThanOrEqual(3);
    const reassembled = reassembleDatabaseState(platform, tenants.values());
    expect(reassembled.schoolGroups?.length).toBe(snapshot.schoolGroups?.length);
    expect(reassembled.groupAuditLogs?.length).toBe(snapshot.groupAuditLogs?.length);
  });
});
