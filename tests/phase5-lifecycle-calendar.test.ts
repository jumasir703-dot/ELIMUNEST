import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { app, store } from '../server';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

describe('Phase 5: Student Lifecycle, Academic Calendar, Bulk Import & Student Portal', () => {
  let tenantId = '';
  let domain = '';
  let adminClient: TestSessionClient;
  let registrarClient: TestSessionClient;
  let teacherClient: TestSessionClient;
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
    adminClient = await activate(adminCred.email, adminCred.password, 'AdminLife2026!');

    const createStaff = async (
      fullName: string,
      email: string,
      role: 'Registrar' | 'Teacher' | 'Bursar'
    ) => {
      const res = await adminClient
        .post('/api/auth/users')
        .send({ fullName, email, role, phone: '+254712000100' });
      expect(res.status).toBe(201);
      return activate(res.body.user.email, res.body.oneTimePassword, `${role}Life2026!`);
    };

    registrarClient = await createStaff('Registrar One', `registrar.life@${domain}`, 'Registrar');
    teacherClient = await createStaff('Teacher One', `teacher.life@${domain}`, 'Teacher');
    bursarClient = await createStaff('Bursar One', `bursar.life@${domain}`, 'Bursar');
  });

  it('1 & 4. Manages academic years/terms, links termId to entities, and enforces Term Close / Reopen locks', async () => {
    const forbiddenYear = await bursarClient
      .post('/api/academic-calendar/years')
      .send({ name: '2027', startDate: '2027-01-05', endDate: '2027-12-01' });
    expect(forbiddenYear.status).toBe(403);

    const calRes = await adminClient.get('/api/academic-calendar');
    expect(calRes.status).toBe(200);
    expect(calRes.body.academicYears.length).toBeGreaterThanOrEqual(1);
    expect(calRes.body.academicTerms.length).toBeGreaterThanOrEqual(1);

    const yrRes = await adminClient.post('/api/academic-calendar/years').send({
      name: '2027',
      startDate: '2027-01-04',
      endDate: '2027-11-30',
      setAsCurrent: true,
    });
    expect(yrRes.status).toBe(201);
    const year2027 = yrRes.body.year;
    expect(year2027.isCurrent).toBe(true);

    const termRes = await adminClient.post('/api/academic-calendar/terms').send({
      academicYearId: year2027.id,
      name: 'Term 1 2027',
      startDate: '2027-01-04',
      endDate: '2027-04-09',
      setAsCurrent: true,
    });
    expect(termRes.status).toBe(201);
    const term1 = termRes.body.term;
    expect(term1.status).toBe('Open');
    expect(term1.isCurrent).toBe(true);

    const enroll = await registrarClient.post('/api/students/enroll').send({
      fullName: 'Brian Kiprop',
      dateOfBirth: '2013-05-12',
      gender: 'Male',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Peter Kiprop',
      guardianPhone: '0722334455',
    });
    expect(enroll.status).toBe(201);
    expect(enroll.body.invoice.termId).toBe(term1.id);
    const studentId = enroll.body.student.id;
    const invoiceId = enroll.body.invoice.id;

    const cycleRes = await adminClient.post('/api/exams/cycles').send({
      title: 'Mid-Term 2027',
      term: 'Term 1 2027',
      startDate: '2027-02-15',
      endDate: '2027-02-19',
    });
    expect(cycleRes.status).toBe(201);
    expect(cycleRes.body.cycle.termId).toBe(term1.id);
    const cycleId = cycleRes.body.cycle.id;

    const closeRes = await adminClient
      .post(`/api/academic-calendar/terms/${term1.id}/close`)
      .send({});
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.term.status).toBe('Closed');

    const scoreLock = await adminClient.post('/api/exams/scores').send({
      examCycleId: cycleId,
      studentId,
      subject: 'Mathematics',
      score: 82,
    });
    expect(scoreLock.status).toBe(409);

    const cycleLock = await adminClient.post('/api/exams/cycles').send({
      title: 'End-Term 2027',
      term: 'Term 1 2027',
      startDate: '2027-03-22',
      endDate: '2027-03-26',
    });
    expect(cycleLock.status).toBe(409);

    const attLock = await adminClient.post('/api/attendance/batch').send({
      date: '2027-02-10',
      grade: 'Grade 6',
      section: 'A',
      entries: [{ studentId, status: 'Present' }],
    });
    expect(attLock.status).toBe(409);

    const chitLock = await adminClient.post('/api/attendance/leave-chits').send({
      studentId,
      startDate: '2027-02-10',
      days: 2,
      reason: 'Medical appointment',
    });
    expect(chitLock.status).toBe(409);

    const invLock = await bursarClient.post('/api/fees/invoices').send({
      studentId,
      term: 'Term 1 2027',
      dueDate: '2027-02-28',
      totalAmount: 15000,
    });
    expect(invLock.status).toBe(409);

    const payLock = await bursarClient.post(`/api/fees/invoices/${invoiceId}/payments`).send({
      amount: 5000,
      method: 'Cash',
      recordedBy: 'Bursar One',
      paidAt: '2027-02-10',
    });
    expect(payLock.status).toBe(409);

    const waiverLock = await bursarClient.post('/api/fees/waivers').send({
      studentId,
      term: 'Term 1 2027',
      kind: 'Bursary',
      mode: 'Fixed',
      value: 2000,
      reason: 'CDF Bursary',
    });
    expect(waiverLock.status).toBe(409);

    const reopenBad = await adminClient
      .post(`/api/academic-calendar/terms/${term1.id}/reopen`)
      .send({ reason: '' });
    expect(reopenBad.status).toBe(400);

    const reopenOk = await adminClient
      .post(`/api/academic-calendar/terms/${term1.id}/reopen`)
      .send({ reason: 'Late parent bursary posting correction' });
    expect(reopenOk.status).toBe(200);
    expect(reopenOk.body.term.status).toBe('Open');

    const attOk = await adminClient.post('/api/attendance/batch').send({
      date: '2027-02-10',
      grade: 'Grade 6',
      section: 'A',
      entries: [{ studentId, status: 'Present' }],
    });
    expect(attOk.status).toBe(200);
    expect(attOk.body.records[0].termId).toBe(term1.id);

    const auditLogs = await adminClient.get('/api/students/audit-logs');
    expect(auditLogs.status).toBe(200);
    expect(auditLogs.body.logs.some((l: { action: string }) => l.action === 'TERM_REOPENED')).toBe(
      true
    );
  });

  it('2. Edits student details, transitions lifecycle (transfer/withdraw/graduate), and soft-deletes while preserving financial & exam audit trail', async () => {
    const enroll = await registrarClient.post('/api/students/enroll').send({
      fullName: 'Mercy Wanjiku',
      dateOfBirth: '2012-08-20',
      gender: 'Female',
      grade: 'Grade 7',
      section: 'A',
      guardianName: 'Grace Wanjiku',
      guardianPhone: '0711223344',
      guardianEmail: 'grace.wanjiku@example.com',
    });
    expect(enroll.status).toBe(201);
    const stu = enroll.body.student;
    const inv = enroll.body.invoice;

    const today = new Date().toISOString().slice(0, 10);
    const payRes = await bursarClient.post(`/api/fees/invoices/${inv.id}/payments`).send({
      amount: 5000,
      method: 'Mobile Money',
      reference: 'MPESA-SOFTDEL-01',
      recordedBy: 'Bursar One',
      paidAt: today,
    });
    expect(payRes.status).toBe(200);

    const editRes = await registrarClient.patch(`/api/students/${stu.id}`).send({
      fullName: 'Mercy Wanjiku Kamau',
      section: 'B',
      guardianPhone: '0799887766',
    });
    expect(editRes.status).toBe(200);
    expect(editRes.body.student.fullName).toBe('Mercy Wanjiku Kamau');
    expect(editRes.body.student.section).toBe('B');
    expect(editRes.body.student.guardianPhone).toBe('+254799887766');

    const existingOther = store.getWorkspace(tenantId).students.find((s) => s.id !== stu.id)!;
    const dupPatch = await registrarClient
      .patch(`/api/students/${stu.id}`)
      .send({ studentCode: existingOther.studentCode });
    expect(dupPatch.status).toBe(409);

    const badTrans = await registrarClient
      .post(`/api/students/${stu.id}/lifecycle`)
      .send({ status: 'Transferred', reason: '', statusDate: today });
    expect(badTrans.status).toBe(400);

    const transRes = await registrarClient.post(`/api/students/${stu.id}/lifecycle`).send({
      status: 'Transferred',
      reason: 'Relocated to Nakuru County',
      statusDate: today,
    });
    expect(transRes.status).toBe(200);
    expect(transRes.body.student.status).toBe('Transferred');
    expect(transRes.body.student.statusReason).toBe('Relocated to Nakuru County');

    const badDel = await adminClient.delete(`/api/students/${stu.id}`).send({ reason: '' });
    expect(badDel.status).toBe(400);

    const countBefore = store
      .getWorkspace(tenantId)
      .students.filter((s) => !s.deleted).length;

    const delRes = await adminClient
      .delete(`/api/students/${stu.id}`)
      .send({ reason: 'Duplicate trial admission' });
    expect(delRes.status).toBe(200);
    expect(delRes.body.student.deleted).toBe(true);

    const ws = store.getWorkspace(tenantId);
    expect(ws.students.some((s) => s.id === stu.id)).toBe(false);
    expect(ws.students.filter((s) => !s.deleted).length).toBe(countBefore - 1);
    const preservedInv = ws.invoices.find((i) => i.id === inv.id);
    expect(preservedInv).toBeDefined();
    expect(preservedInv?.paidAmount).toBe(5000);

    const logsRes = await adminClient.get('/api/students/audit-logs');
    expect(logsRes.status).toBe(200);
    const actions = logsRes.body.logs.map((l: { action: string }) => l.action);
    expect(actions).toContain('STUDENT_EDITED');
    expect(actions).toContain('STUDENT_TRANSFERRED');
    expect(actions).toContain('STUDENT_SOFT_DELETED');
  });

  it('3. Previews and executes Year-End Promotion (Promote / Hold Back / Graduate) with balance carry-forward', async () => {
    const e1 = await adminClient.post('/api/students/enroll').send({
      fullName: 'Learner Promote',
      dateOfBirth: '2013-03-10',
      gender: 'Female',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Parent Promote',
      guardianPhone: '0722001101',
    });
    const e2 = await adminClient.post('/api/students/enroll').send({
      fullName: 'Learner HoldBack',
      dateOfBirth: '2013-04-11',
      gender: 'Male',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Parent Hold',
      guardianPhone: '0722001102',
    });
    const e3 = await adminClient.post('/api/students/enroll').send({
      fullName: 'Learner Graduate',
      dateOfBirth: '2010-02-18',
      gender: 'Male',
      grade: 'Grade 9',
      section: 'A',
      guardianName: 'Parent Grad',
      guardianPhone: '0722001103',
    });
    expect(e1.status).toBe(201);
    expect(e2.status).toBe(201);
    expect(e3.status).toBe(201);

    const s1 = e1.body.student;
    const s2 = e2.body.student;
    const s3 = e3.body.student;
    const arrears1 = e1.body.invoice.balance;

    const preview6 = await adminClient
      .post('/api/students/promotions/preview')
      .send({ grade: 'Grade 6', section: 'A' });
    expect(preview6.status).toBe(200);
    expect(preview6.body.fromGrade).toBe('Grade 6');
    expect(preview6.body.nextGrade).toBe('Grade 7');
    const row1 = preview6.body.rows.find((r: { studentId: string }) => r.studentId === s1.id);
    expect(row1).toBeDefined();
    expect(row1.outstandingFeeBalance).toBe(arrears1);

    const yr = await adminClient
      .post('/api/academic-calendar/years')
      .send({ name: '2027', startDate: '2027-01-05', endDate: '2027-11-28', setAsCurrent: true });
    expect(yr.status).toBe(201);
    const nextTermRes = await adminClient.post('/api/academic-calendar/terms').send({
      academicYearId: yr.body.year.id,
      name: 'Term 1 2027',
      startDate: '2027-01-05',
      endDate: '2027-04-02',
      setAsCurrent: true,
    });
    expect(nextTermRes.status).toBe(201);

    const exec6 = await adminClient.post('/api/students/promotions/execute').send({
      fromGrade: 'Grade 6',
      carryForwardFees: true,
      toTerm: 'Term 1 2027',
      toTermId: nextTermRes.body.term.id,
      items: [
        { studentId: s1.id, action: 'Promote', targetSection: 'B' },
        { studentId: s2.id, action: 'Hold Back', targetSection: 'A' },
      ],
    });
    expect(exec6.status).toBe(200);
    expect(exec6.body.promotedCount).toBe(1);
    expect(exec6.body.heldBackCount).toBe(1);
    expect(exec6.body.carriedForwardCount).toBeGreaterThanOrEqual(2);

    const wsAfter = store.getWorkspace(tenantId);
    const updated1 = wsAfter.students.find((s) => s.id === s1.id)!;
    const updated2 = wsAfter.students.find((s) => s.id === s2.id)!;
    expect(updated1.grade).toBe('Grade 7');
    expect(updated1.section).toBe('B');
    expect(updated2.grade).toBe('Grade 6');

    const carriedInv1 = wsAfter.invoices.find(
      (i) => i.studentId === s1.id && i.term === 'Term 1 2027'
    );
    expect(carriedInv1).toBeDefined();
    expect(carriedInv1?.carriedForwardFromAmount).toBe(arrears1);

    const exec9 = await adminClient.post('/api/students/promotions/execute').send({
      fromGrade: 'Grade 9',
      carryForwardFees: false,
      items: [{ studentId: s3.id, action: 'Graduate' }],
    });
    expect(exec9.status).toBe(200);
    expect(exec9.body.graduatedCount).toBe(1);
    const updated3 = store.getWorkspace(tenantId).students.find((s) => s.id === s3.id)!;
    expect(updated3.status).toBe('Graduated');
  });

  it('5. Supports bulk CSV and Excel student import with dry-run validation, per-row errors, and learnerCap enforcement', async () => {
    const csvBad = [
      'fullName,dateOfBirth,gender,grade,section,guardianName,guardianPhone,guardianEmail',
      'Valid Dry Student,2014-05-01,Female,Grade 5,A,Mary Dry,0722998877,mary.dry@example.com',
      'Bad Phone Student,2014-05-01,Male,Grade 5,A,John Bad,12345,bad@example.com',
      'Bad Grade Student,2014-05-01,Male,Grade 99,A,Paul Bad,0722998866,paul@example.com',
    ].join('\n');

    const dryRes = await registrarClient
      .post('/api/students/import')
      .send({ dryRun: true, csvText: csvBad });
    expect(dryRes.status).toBe(200);
    expect(dryRes.body.dryRun).toBe(true);
    expect(dryRes.body.totalRows).toBe(3);
    expect(dryRes.body.validCount).toBe(1);
    expect(dryRes.body.errorCount).toBe(2);
    expect(dryRes.body.importedCount).toBe(0);

    expect(
      store.getWorkspace(tenantId).students.some((s) => s.fullName === 'Valid Dry Student')
    ).toBe(false);

    const activeCount = store
      .getWorkspace(tenantId)
      .students.filter(
        (s) =>
          !s.deleted &&
          s.status !== 'Graduated' &&
          s.status !== 'Transferred' &&
          s.status !== 'Withdrawn'
      ).length;
    const tenantObj = store.listTenants().find((t) => t.id === tenantId)!;
    tenantObj.learnerCap = activeCount + 1;

    const capExceedCsv = [
      'fullName,dateOfBirth,gender,grade,section,guardianName,guardianPhone',
      'Cap Student One,2014-06-01,Female,Grade 5,A,Guardian One,0722100001',
      'Cap Student Two,2014-06-02,Male,Grade 5,A,Guardian Two,0722100002',
    ].join('\n');

    const capCommit = await registrarClient
      .post('/api/students/import')
      .send({ dryRun: false, csvText: capExceedCsv });
    expect(capCommit.status).toBe(409);

    tenantObj.learnerCap = activeCount + 20;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Students');
    ws.addRow([
      'fullName',
      'dateOfBirth',
      'gender',
      'grade',
      'section',
      'guardianName',
      'guardianPhone',
      'guardianEmail',
    ]);
    ws.addRow([
      'Excel Imported Learner',
      '2013-09-14',
      'Female',
      'Grade 6',
      'A',
      'Esther Excel',
      '0733445566',
      'esther.excel@example.com',
    ]);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const fileBase64 = xlsxBuf.toString('base64');

    const xlsxRes = await registrarClient
      .post('/api/students/import')
      .send({ dryRun: false, fileBase64, fileName: 'intake.xlsx' });
    expect(xlsxRes.status).toBe(201);
    expect(xlsxRes.body.importedCount).toBe(1);
    expect(xlsxRes.body.createdStudents[0].guardianPhone).toBe('+254733445566');
    const importedId = xlsxRes.body.createdStudents[0].id;
    expect(
      store.getWorkspace(tenantId).invoices.some((i) => i.studentId === importedId)
    ).toBe(true);
  });

  it('6. Supports optional Student Portal role with strict read-only data scoping and instant disablement', async () => {
    const e1 = await adminClient.post('/api/students/enroll').send({
      fullName: 'Zainab Ali',
      dateOfBirth: '2011-04-12',
      gender: 'Female',
      grade: 'Grade 8',
      section: 'A',
      guardianName: 'Ali Omar',
      guardianPhone: '0722556677',
    });
    const e2 = await adminClient.post('/api/students/enroll').send({
      fullName: 'Other Class Student',
      dateOfBirth: '2013-04-12',
      gender: 'Male',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Other Parent',
      guardianPhone: '0722556688',
    });
    expect(e1.status).toBe(201);
    expect(e2.status).toBe(201);
    const zainab = e1.body.student;
    const otherStu = e2.body.student;

    const disabledProvision = await adminClient
      .post(`/api/students/${zainab.id}/portal-account`)
      .send({});
    expect(disabledProvision.status).toBe(403);

    const bursarToggle = await bursarClient
      .put(`/api/tenants/${tenantId}/student-portal`)
      .send({ enabled: true });
    expect(bursarToggle.status).toBe(403);

    const enableRes = await adminClient
      .put(`/api/tenants/${tenantId}/student-portal`)
      .send({ enabled: true });
    expect(enableRes.status).toBe(200);
    expect(enableRes.body.tenant.studentPortalEnabled).toBe(true);

    const provRes = await adminClient
      .post(`/api/students/${zainab.id}/portal-account`)
      .send({ email: `zainab.ali@${domain}` });
    expect(provRes.status).toBe(201);
    expect(provRes.body.user.role).toBe('Student');
    const studentClient = await activate(
      provRes.body.user.email,
      provRes.body.oneTimePassword,
      'StudentPass2026!'
    );

    const draftCycleRes = await adminClient.post('/api/exams/cycles').send({
      title: 'Secret Draft Exam',
      term: store.listTenants().find((t) => t.id === tenantId)!.currentTerm,
      startDate: '2026-11-18',
      endDate: '2026-11-22',
    });
    expect(draftCycleRes.status).toBe(201);
    const draftCycleId = draftCycleRes.body.cycle.id;

    await adminClient.post('/api/exams/scores').send({
      examCycleId: draftCycleId,
      studentId: zainab.id,
      subject: 'Mathematics',
      score: 88,
    });

    await adminClient.post('/api/attendance/batch').send({
      date: '2026-11-14',
      grade: 'Grade 8',
      section: 'A',
      entries: [{ studentId: zainab.id, status: 'Present' }],
    });
    await adminClient.post('/api/attendance/batch').send({
      date: '2026-11-14',
      grade: 'Grade 6',
      section: 'A',
      entries: [{ studentId: otherStu.id, status: 'Absent' }],
    });

    await adminClient.post('/api/communications/announcements').send({
      title: 'Staff Meeting',
      body: 'Teachers only confidential briefing',
      audience: 'Teachers Only',
      priority: 'Normal',
    });
    await adminClient.post('/api/communications/announcements').send({
      title: 'Science Fair',
      body: 'All learners gather at assembly hall',
      audience: 'Students',
      priority: 'Normal',
    });

    const stuWsRes = await studentClient.get('/api/workspace');
    expect(stuWsRes.status).toBe(200);
    const ws = stuWsRes.body;

    expect(ws.students.length).toBe(1);
    expect(ws.students[0].id).toBe(zainab.id);

    expect(
      ws.timetable.every(
        (slot: { grade: string; section: string }) =>
          slot.grade === zainab.grade && slot.section === zainab.section
      )
    ).toBe(true);

    expect(ws.attendance.every((a: { studentId: string }) => a.studentId === zainab.id)).toBe(true);
    expect(ws.attendance.some((a: { studentId: string }) => a.studentId === otherStu.id)).toBe(
      false
    );

    expect(ws.examCycles.every((c: { status: string }) => c.status === 'Published')).toBe(true);
    expect(ws.examResults.every((r: { studentId: string }) => r.studentId === zainab.id)).toBe(
      true
    );
    expect(
      ws.examResults.some((r: { examCycleId: string }) => r.examCycleId === draftCycleId)
    ).toBe(false);

    expect(
      ws.announcements.every(
        (a: { audience: string }) => a.audience === 'All School' || a.audience === 'Students'
      )
    ).toBe(true);
    expect(ws.announcements.some((a: { title: string }) => a.title === 'Science Fair')).toBe(true);

    expect(ws.invoices).toEqual([]);
    expect(ws.expenses).toEqual([]);
    expect(ws.payrollEntries).toEqual([]);
    expect(ws.budgets).toEqual([]);
    expect(ws.reconciliationLines).toEqual([]);
    expect(ws.mpesaTransactions).toEqual([]);
    expect(ws.admissions).toEqual([]);
    expect(ws.staffAttendance).toEqual([]);

    const writeAttempts = await Promise.all([
      studentClient
        .post('/api/students/enroll')
        .send({ fullName: 'Hack', grade: 'Grade 8', dateOfBirth: '2011-01-01', guardianName: 'X', guardianPhone: '0722000000' }),
      studentClient
        .post('/api/exams/scores')
        .send({ examCycleId: draftCycleId, studentId: zainab.id, subject: 'Mathematics', score: 100 }),
      studentClient
        .post('/api/attendance/batch')
        .send({ date: '2026-11-14', grade: 'Grade 8', section: 'A', entries: [] }),
      studentClient
        .post('/api/fees/invoices')
        .send({ studentId: zainab.id, term: 'Term 1', dueDate: '2026-12-01', totalAmount: 1 }),
      studentClient
        .post('/api/communications/announcements')
        .send({ title: 'X', body: 'Y', audience: 'All School' }),
      studentClient
        .post('/api/communications/messages')
        .send({ channel: 'Staff & Faculty', body: 'Hi' }),
    ]);
    for (const attempt of writeAttempts) {
      expect(attempt.status).toBe(403);
    }

    const disableRes = await adminClient
      .put(`/api/tenants/${tenantId}/student-portal`)
      .send({ enabled: false });
    expect(disableRes.status).toBe(200);

    const blockedWs = await studentClient.get('/api/workspace');
    expect([401, 403]).toContain(blockedWs.status);

    const blockedLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: `zainab.ali@${domain}`, password: 'StudentPass2026!' });
    expect(blockedLogin.status).toBe(403);
    expect(teacherClient.sessionCookie).toBeTruthy();
  });
});
