import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import { ST_RAPHAEL_TENANT_ID } from '../server/seedStRaphael';
import {
  loginAs,
  registerParentWithClient,
  type TestSessionClient,
} from './helpers/authTestHelper';

describe('Teacher Lesson Attendance & Learners Progressive Reports', () => {
  let oakridgeTenantId = '';

  let oakAdminClient: TestSessionClient;
  let oakTeacherClient: TestSessionClient;
  let oakPeerTeacherClient: TestSessionClient;
  let oakBursarClient: TestSessionClient;
  let oakRegistrarClient: TestSessionClient;
  let oakParentClient: TestSessionClient;
  let oakStudentId = '';
  let oakStudentCode = '';
  let oakStudentName = '';

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const oakridge = store.listTenants().find((t) => t.id === 'tenant-oakridge')!;
    oakridgeTenantId = oakridge.id;

    const loginSeeded = async (email: string, password: string, nextPermanentPass?: string) => {
      const { client, res } = await loginAs(
        app,
        email,
        password,
        nextPermanentPass || 'OakridgeStrong2026!'
      );
      expect(res.status).toBe(200);
      return client;
    };

    const findCred = (email: string) => devCredentials.find((c) => c.email === email)!;

    const adminCred = findCred('helena.vance@oakridge.ac.ke');
    oakAdminClient = await loginSeeded(adminCred.email, adminCred.password, 'OakAdminPass2026!');

    const teacherCred = findCred('kamau.njoroge@oakridge.ac.ke');
    oakTeacherClient = await loginSeeded(
      teacherCred.email,
      teacherCred.password,
      'OakTeacherPass2026!'
    );

    const bursarCred = findCred('mary.wanjiru@oakridge.ac.ke');
    oakBursarClient = await loginSeeded(bursarCred.email, bursarCred.password, 'OakBursarPass2026!');

    const registrarCred = findCred('grace.admissions@oakridge.ac.ke');
    oakRegistrarClient = await loginSeeded(
      registrarCred.email,
      registrarCred.password,
      'OakRegistrarPass2026!'
    );

    const peerRes = await oakAdminClient.post('/api/auth/users').send({
      fullName: 'Achieng Odhiambo',
      email: 'a.odhiambo@oakridge.ac.ke',
      role: 'Teacher',
      phone: '+254712349901',
    });
    expect(peerRes.status).toBe(201);
    oakPeerTeacherClient = await loginSeeded(
      peerRes.body.user.email,
      peerRes.body.oneTimePassword,
      'OakPeerTeach2026!'
    );

    const childEnroll = await oakAdminClient.post('/api/students/enroll').send({
      fullName: 'Faith Wanjiku',
      dateOfBirth: '2012-06-18',
      gender: 'Female',
      grade: 'Grade 9',
      section: 'A',
      guardianName: 'Peter Wanjiku',
      guardianPhone: '0722999444',
    });
    expect(childEnroll.status).toBe(201);
    oakStudentId = childEnroll.body.student.id;
    oakStudentCode = childEnroll.body.student.studentCode;
    oakStudentName = childEnroll.body.student.fullName;

    const parentReg = await registerParentWithClient(app, {
      tenantId: oakridgeTenantId,
      fullName: 'Peter Wanjiku',
      email: 'peter.wanjiku@oakridge.ac.ke',
      password: 'OakParentPass2026!',
      phone: '+254722999444',
      studentCode: oakStudentCode,
      guardianPhone: '0722999444',
    });
    expect(parentReg.res.status).toBe(201);
    oakParentClient = parentReg.client;
  });

  it('tracks Teacher Lesson Attendance with Delegated mandate and Recovered lesson validation', async () => {
    for (const client of [oakBursarClient, oakRegistrarClient, oakParentClient]) {
      const forbiddenRes = await client.post('/api/attendance/teacher-lessons').send({
        date: '2026-11-24',
        entries: [
          {
            grade: 'Grade 9',
            section: 'A',
            subject: 'Mathematics',
            scheduledTeacherId: 't-oak-1',
            status: 'Attended',
          },
        ],
      });
      expect(forbiddenRes.status).toBe(403);
    }

    const missingDelegateRes = await oakAdminClient.post('/api/attendance/teacher-lessons').send({
      date: '2026-11-24',
      entries: [
        {
          grade: 'Grade 9',
          section: 'A',
          subject: 'Mathematics',
          scheduledTeacherId: 't-oak-1',
          status: 'Delegated',
        },
      ],
    });
    expect(missingDelegateRes.status).toBe(400);

    const sameDelegateRes = await oakAdminClient.post('/api/attendance/teacher-lessons').send({
      date: '2026-11-24',
      entries: [
        {
          grade: 'Grade 9',
          section: 'A',
          subject: 'Mathematics',
          scheduledTeacherId: 't-oak-1',
          status: 'Delegated',
          delegatedTeacherId: 't-oak-1',
        },
      ],
    });
    expect(sameDelegateRes.status).toBe(400);

    const missingMissedDateRes = await oakAdminClient.post('/api/attendance/teacher-lessons').send({
      date: '2026-11-24',
      entries: [
        {
          grade: 'Grade 9',
          section: 'A',
          subject: 'Mathematics',
          scheduledTeacherId: 't-oak-1',
          status: 'Recovered',
          recoveredDate: '2026-11-24',
        },
      ],
    });
    expect(missingMissedDateRes.status).toBe(400);

    const unassignedCohortRes = await oakPeerTeacherClient
      .post('/api/attendance/teacher-lessons')
      .send({
        date: '2026-11-24',
        entries: [
          {
            grade: 'Grade 7',
            section: 'B',
            subject: 'Mathematics',
            scheduledTeacherId: 't-oak-1',
            status: 'Attended',
          },
        ],
      });
    expect(unassignedCohortRes.status).toBe(403);

    const batchRes = await oakAdminClient.post('/api/attendance/teacher-lessons').send({
      date: '2026-11-24',
      entries: [
        {
          periodNumber: 1,
          timeSlot: '08:00 - 08:40',
          grade: 'Grade 9',
          section: 'A',
          subject: 'Mathematics',
          scheduledTeacherId: 't-oak-1',
          status: 'Attended',
          topicCovered: 'Simultaneous equations practice',
        },
        {
          periodNumber: 2,
          timeSlot: '08:40 - 09:20',
          grade: 'Grade 9',
          section: 'A',
          subject: 'Integrated Science',
          scheduledTeacherId: 't-oak-2',
          status: 'Delegated',
          delegatedTeacherId: 't-oak-1',
          delegationNotes: 'Covering lab practical while attending county workshop.',
          topicCovered: 'Acids & Bases Titration',
        },
        {
          periodNumber: 7,
          timeSlot: '15:10 - 15:50',
          grade: 'Grade 9',
          section: 'A',
          subject: 'English',
          scheduledTeacherId: 't-oak-3',
          status: 'Recovered',
          originalMissedDate: '2026-11-19',
          recoveredDate: '2026-11-24',
          recoveredPeriod: 7,
          recoveredByTeacherId: 't-oak-3',
          topicCovered: 'Oral Literature Make-up',
        },
        {
          periodNumber: 4,
          timeSlot: '10:20 - 11:00',
          grade: 'Grade 9',
          section: 'A',
          subject: 'Kiswahili',
          scheduledTeacherId: 't-oak-4',
          status: 'Missed',
          remarks: 'Teacher on emergency medical leave.',
        },
      ],
    });
    expect(batchRes.status).toBe(200);
    expect(batchRes.body.records).toHaveLength(4);

    const delegatedRow = batchRes.body.records.find((r: any) => r.status === 'Delegated');
    expect(delegatedRow).toBeDefined();
    expect(delegatedRow.delegatedTeacherId).toBe('t-oak-1');
    expect(delegatedRow.delegatedTeacherName).toBe('Mr. Kamau Njoroge');
    expect(delegatedRow.delegationNotes).toContain('county workshop');

    const recoveredRow = batchRes.body.records.find((r: any) => r.status === 'Recovered');
    expect(recoveredRow).toBeDefined();
    expect(recoveredRow.originalMissedDate).toBe('2026-11-19');
    expect(recoveredRow.recoveredDate).toBe('2026-11-24');
    expect(recoveredRow.recoveredByTeacherName).toBe('Ms. Chebet Kiprono');

    const teacherSelfLog = await oakTeacherClient.post('/api/attendance/teacher-lessons').send({
      date: '2026-11-24',
      entries: [
        {
          id: delegatedRow.id,
          grade: 'Grade 9',
          section: 'A',
          subject: 'Integrated Science',
          scheduledTeacherId: 't-oak-2',
          status: 'Delegated',
          delegatedTeacherId: 't-oak-1',
          delegationNotes: 'Completed practical mandate on behalf of Mrs. Achieng.',
          topicCovered: 'Acids & Bases Titration',
        },
      ],
    });
    expect(teacherSelfLog.status).toBe(200);

    const parentWs = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWs.status).toBe(200);
    expect(parentWs.body.teacherLessonAttendance).toEqual([]);

    const stRaphReset = await store.resetForTests({ empty: false, includeLargeTenants: true });
    const stRaphAdminPass = stRaphReset.devCredentials.find(
      (c) => c.email === 'juma.j@straphael.ac.ke'
    )!.password;
    const stRaphAdminLogin = await loginAs(
      app,
      'juma.j@straphael.ac.ke',
      stRaphAdminPass,
      'StRaphaelAdminNew2026!'
    );
    expect(stRaphAdminLogin.res.status).toBe(200);
    const stRaphWs = await stRaphAdminLogin.client
      .get('/api/workspace')
      .set('x-tenant-id', ST_RAPHAEL_TENANT_ID);
    expect(stRaphWs.status).toBe(200);
    expect(Array.isArray(stRaphWs.body.teacherLessonAttendance)).toBe(true);
    expect(
      stRaphWs.body.teacherLessonAttendance.some(
        (r: any) => r.status === 'Delegated' && r.delegatedTeacherName
      )
    ).toBe(true);
    expect(
      stRaphWs.body.teacherLessonAttendance.some(
        (r: any) => r.status === 'Recovered' && r.originalMissedDate && r.recoveredDate
      )
    ).toBe(true);
  }, 15000);

  it('supports Learners Progressive Report manual entry, subject merging, spreadsheet import, delete guards, and parent visibility', async () => {
    for (const client of [oakBursarClient, oakRegistrarClient, oakParentClient]) {
      const manualRes = await client.post('/api/exams/progressive-reports').send({
        studentId: oakStudentId,
        assessmentLabel: 'CAT 1',
        assessmentDate: '2026-10-15',
        subjects: [{ subject: 'Mathematics', score: 82 }],
      });
      expect(manualRes.status).toBe(403);

      const importRes = await client.post('/api/exams/progressive-reports/import').send({
        assessmentLabel: 'CAT 1',
        assessmentDate: '2026-10-15',
        rows: [{ studentCode: oakStudentCode, subjects: [{ subject: 'Mathematics', score: 82 }] }],
      });
      expect(importRes.status).toBe(403);
    }

    const unassignedSubjectRes = await oakTeacherClient.post('/api/exams/progressive-reports').send({
      studentId: oakStudentId,
      academicYear: '2026–2027',
      term: 'Term 1',
      assessmentLabel: 'CAT 1',
      assessmentDate: '2026-10-15',
      subjects: [{ subject: 'Integrated Science', score: 75 }],
    });
    expect(unassignedSubjectRes.status).toBe(403);

    const teacherManualRes = await oakTeacherClient.post('/api/exams/progressive-reports').send({
      studentId: oakStudentId,
      academicYear: '2026–2027',
      term: 'Term 1',
      assessmentLabel: 'CAT 1',
      assessmentDate: '2026-10-15',
      subjects: [
        {
          subject: 'Mathematics',
          score: 86,
          remarks: 'Strong mastery of linear equations.',
        },
      ],
      classTeacherRemarks: 'Consistent focus in Term 1.',
    });
    expect(teacherManualRes.status).toBe(201);
    const cat1Id = teacherManualRes.body.entry.id as string;
    expect(teacherManualRes.body.entry.meanScore).toBe(86);
    expect(teacherManualRes.body.entry.subjects[0].masteryLevel).toBe('Exceeding Expectations');

    const adminMergeRes = await oakAdminClient.post('/api/exams/progressive-reports').send({
      studentId: oakStudentId,
      academicYear: '2026–2027',
      term: 'Term 1',
      assessmentLabel: 'CAT 1',
      assessmentDate: '2026-10-15',
      subjects: [{ subject: 'English', score: 74 }],
    });
    expect(adminMergeRes.status).toBe(201);
    expect(adminMergeRes.body.entry.id).toBe(cat1Id);
    expect(adminMergeRes.body.entry.subjects).toHaveLength(2);
    expect(adminMergeRes.body.entry.totalScore).toBe(160);
    expect(adminMergeRes.body.entry.meanScore).toBe(80);

    const teacherBadImport = await oakTeacherClient
      .post('/api/exams/progressive-reports/import')
      .send({
        academicYear: '2026–2027',
        term: 'Term 1',
        assessmentLabel: 'Mid-Term Check',
        assessmentDate: '2026-11-05',
        rows: [
          {
            studentCode: oakStudentCode,
            subjects: [{ subject: 'Integrated Science', score: 77 }],
          },
        ],
      });
    expect(teacherBadImport.status).toBe(403);

    const adminImportRes = await oakAdminClient
      .post('/api/exams/progressive-reports/import')
      .send({
        academicYear: '2026–2027',
        term: 'Term 1',
        assessmentLabel: 'Mid-Term Check',
        assessmentDate: '2026-11-05',
        rows: [
          {
            studentCode: oakStudentCode,
            studentName: oakStudentName,
            subjects: [
              { subject: 'Mathematics', score: 90 },
              { subject: 'English', score: 80 },
            ],
            classTeacherRemarks: 'Marked improvement across STEM and languages.',
          },
          {
            studentCode: 'NON-EXISTENT-999',
            subjects: [{ subject: 'Mathematics', score: 65 }],
          },
        ],
      });
    expect(adminImportRes.status).toBe(200);
    expect(adminImportRes.body.savedCount).toBe(1);
    expect(adminImportRes.body.skippedRows).toBe(1);
    expect(adminImportRes.body.errors[0].identifier).toBe('NON-EXISTENT-999');
    const importedId = adminImportRes.body.entries[0].id as string;
    expect(adminImportRes.body.entries[0].source).toBe('import');
    expect(adminImportRes.body.entries[0].meanScore).toBe(85);

    const peerDeleteRes = await oakPeerTeacherClient.delete(
      `/api/exams/progressive-reports/${cat1Id}`
    );
    expect(peerDeleteRes.status).toBe(403);

    const parentWs = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWs.status).toBe(200);
    const parentEntries = parentWs.body.progressiveReports.filter(
      (p: any) => p.studentId === oakStudentId
    );
    expect(parentEntries).toHaveLength(2);
    for (const entry of parentEntries) {
      expect(entry.recordedByUserId).toBeUndefined();
    }

    const adminDeleteRes = await oakAdminClient.delete(
      `/api/exams/progressive-reports/${importedId}`
    );
    expect(adminDeleteRes.status).toBe(200);
    expect(adminDeleteRes.body.deleted).toBe(true);

    const horizonReset = await store.resetForTests({ empty: false, includeLargeTenants: true });
    const horizonParentPass = horizonReset.devCredentials.find(
      (c) => c.email === 'parent.kamau@mombasahorizon.ac.ke'
    )!.password;
    const horizonParentLogin = await loginAs(
      app,
      'parent.kamau@mombasahorizon.ac.ke',
      horizonParentPass,
      'HorizonParentNew2026!'
    );
    expect(horizonParentLogin.res.status).toBe(200);
    const horizonWs = await horizonParentLogin.client
      .get('/api/workspace')
      .set('x-tenant-id', 'tenant-horizon-coast');
    expect(horizonWs.status).toBe(200);
    expect(Array.isArray(horizonWs.body.progressiveReports)).toBe(true);
    expect(horizonWs.body.progressiveReports.length).toBeGreaterThan(0);
    for (const p of horizonWs.body.progressiveReports) {
      expect(p.recordedByUserId).toBeUndefined();
    }
  }, 15000);

  it('issues Teacher Leave Out Chits with mandatory duties delegation, syncs staff & lesson attendance, enforces RBAC/privacy, and seeds St. Raphael', async () => {
    for (const client of [oakBursarClient, oakRegistrarClient, oakParentClient]) {
      const forbiddenRes = await client.post('/api/attendance/teacher-leave-chits').send({
        teacherId: 't-oak-1',
        startDate: '2026-11-24',
        days: 1,
        reason: 'County Science Fair',
        dutiesDelegations: [
          {
            dutyTitle: 'Grade 9A Mathematics Lesson',
            delegateTeacherId: 't-oak-2',
          },
        ],
      });
      expect(forbiddenRes.status).toBe(403);
    }

    const missingDelegationRes = await oakAdminClient
      .post('/api/attendance/teacher-leave-chits')
      .send({
        teacherId: 't-oak-1',
        startDate: '2026-11-24',
        days: 1,
        reason: 'Medical Appointment',
        dutiesDelegations: [],
      });
    expect(missingDelegationRes.status).toBe(400);

    const selfDelegationRes = await oakAdminClient
      .post('/api/attendance/teacher-leave-chits')
      .send({
        teacherId: 't-oak-1',
        startDate: '2026-11-24',
        days: 1,
        reason: 'Medical Appointment',
        dutiesDelegations: [
          {
            dutyTitle: 'Grade 9A Mathematics Lesson',
            delegateTeacherId: 't-oak-1',
          },
        ],
      });
    expect(selfDelegationRes.status).toBe(400);

    const wrongTeacherRes = await oakTeacherClient
      .post('/api/attendance/teacher-leave-chits')
      .send({
        teacherId: 't-oak-3',
        startDate: '2026-11-24',
        days: 1,
        reason: 'Workshop',
        dutiesDelegations: [
          {
            dutyTitle: 'Grade 9A English',
            delegateTeacherId: 't-oak-1',
          },
        ],
      });
    expect(wrongTeacherRes.status).toBe(403);

    const teacherChitRes = await oakTeacherClient
      .post('/api/attendance/teacher-leave-chits')
      .send({
        teacherId: 't-oak-1',
        startDate: '2026-11-24',
        days: 2,
        reason: 'KNEC Mathematics Panel Moderation Workshop',
        handoverNotes: 'Worksheet folders are on the Mathematics staffroom desk.',
        emergencyContact: '+254711000222',
        dutiesDelegations: [
          {
            dutyTitle: 'Grade 9 A · Mathematics (P2)',
            delegateTeacherId: 't-oak-2',
            grade: 'Grade 9',
            section: 'A',
            subject: 'Mathematics',
            scheduleOrWindow: 'Tuesday · Period 2 (08:40 - 09:20)',
            handoverInstructions: 'Administer simultaneous equations worksheet B.',
          },
          {
            dutyTitle: 'Grade 10 A · Mathematics (P3) & Math Club Duty',
            delegateTeacherId: 't-oak-3',
            grade: 'Grade 10',
            section: 'A',
            subject: 'Mathematics',
            scheduleOrWindow: 'Tuesday · Period 3 & Afternoon Prep',
            handoverInstructions: 'Supervise revision quiz and afternoon prep.',
          },
        ],
      });
    expect(teacherChitRes.status).toBe(201);
    const createdChit = teacherChitRes.body.chit;
    expect(createdChit.teacherId).toBe('t-oak-1');
    expect(createdChit.teacherName).toBe('Mr. Kamau Njoroge');
    expect(createdChit.endDate).toBe('2026-11-25');
    expect(createdChit.dutiesDelegations).toHaveLength(2);
    expect(createdChit.dutiesDelegations[0].delegateTeacherName).toBe('Mrs. Achieng Odhiambo');
    expect(createdChit.dutiesDelegations[1].delegateTeacherName).toBe('Ms. Chebet Kiprono');

    const adminWsAfter = await oakAdminClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(adminWsAfter.status).toBe(200);

    const syncedStaffTue = adminWsAfter.body.staffAttendance.find(
      (r: any) => r.staffId === 't-oak-1' && r.date === '2026-11-24'
    );
    expect(syncedStaffTue).toBeDefined();
    expect(syncedStaffTue.status).toBe('Absent');
    expect(syncedStaffTue.remarks).toContain('Mrs. Achieng Odhiambo');

    const syncedStaffWed = adminWsAfter.body.staffAttendance.find(
      (r: any) => r.staffId === 't-oak-1' && r.date === '2026-11-25'
    );
    expect(syncedStaffWed).toBeDefined();
    expect(syncedStaffWed.status).toBe('Absent');

    const syncedLessonGrade9 = adminWsAfter.body.teacherLessonAttendance.find(
      (r: any) =>
        r.date === '2026-11-24' &&
        r.scheduledTeacherId === 't-oak-1' &&
        r.grade === 'Grade 9' &&
        r.subject === 'Mathematics'
    );
    expect(syncedLessonGrade9).toBeDefined();
    expect(syncedLessonGrade9.status).toBe('Delegated');
    expect(syncedLessonGrade9.delegatedTeacherId).toBe('t-oak-2');
    expect(syncedLessonGrade9.delegatedTeacherName).toBe('Mrs. Achieng Odhiambo');

    const parentWs = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWs.status).toBe(200);
    expect(parentWs.body.teacherLeaveOutChits).toEqual([]);

    const peerDeleteRes = await oakPeerTeacherClient.delete(
      `/api/attendance/teacher-leave-chits/${createdChit.id}`
    );
    expect(peerDeleteRes.status).toBe(403);

    const adminDeleteRes = await oakAdminClient.delete(
      `/api/attendance/teacher-leave-chits/${createdChit.id}`
    );
    expect(adminDeleteRes.status).toBe(200);
    expect(adminDeleteRes.body.deleted).toBe(true);

    const stRaphChitReset = await store.resetForTests({ empty: false, includeLargeTenants: true });
    const stRaphAdminPass = stRaphChitReset.devCredentials.find(
      (c) => c.email === 'juma.j@straphael.ac.ke'
    )!.password;
    const stRaphAdminLogin = await loginAs(
      app,
      'juma.j@straphael.ac.ke',
      stRaphAdminPass,
      'StRaphaelAdminNew2026!'
    );
    expect(stRaphAdminLogin.res.status).toBe(200);
    const stRaphWs = await stRaphAdminLogin.client
      .get('/api/workspace')
      .set('x-tenant-id', ST_RAPHAEL_TENANT_ID);
    expect(stRaphWs.status).toBe(200);
    expect(Array.isArray(stRaphWs.body.teacherLeaveOutChits)).toBe(true);
    const seededChit = stRaphWs.body.teacherLeaveOutChits.find((c: any) => c.id === 'tloc-straph-1');
    expect(seededChit).toBeDefined();
    expect(seededChit.dutiesDelegations.length).toBeGreaterThanOrEqual(2);
  }, 15000);
});
