import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import { ST_RAPHAEL_TENANT_ID } from '../server/seedStRaphael';
import {
  loginAs,
  registerParentWithClient,
  type TestSessionClient,
} from './helpers/authTestHelper';

describe('Teacher Academics: Schemes of Work, Lesson Plans, Submission Tracking & Parent Visibility', () => {
  let oakridgeTenantId = '';

  let oakAdminClient: TestSessionClient;
  let oakTeacherClient: TestSessionClient;
  let oakPeerTeacherClient: TestSessionClient;
  let oakBursarClient: TestSessionClient;
  let oakRegistrarClient: TestSessionClient;
  let oakParentClient: TestSessionClient;

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const tenants = store.listTenants();
    const oakridge = tenants.find((t) => t.id === 'tenant-oakridge')!;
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
      fullName: 'Brian Kamau',
      dateOfBirth: '2012-04-11',
      gender: 'Male',
      grade: 'Grade 9',
      section: 'A',
      guardianName: 'Esther Kamau',
      guardianPhone: '0722111888',
    });
    expect(childEnroll.status).toBe(201);

    const parentReg = await registerParentWithClient(app, {
      tenantId: oakridgeTenantId,
      fullName: 'Esther Kamau',
      email: 'esther.kamau@oakridge.ac.ke',
      password: 'OakParentPass2026!',
      phone: '+254722111888',
      studentCode: childEnroll.body.student.studentCode,
      guardianPhone: '0722111888',
    });
    expect(parentReg.res.status).toBe(201);
    oakParentClient = parentReg.client;
  });

  it('enforces RBAC, cohort ownership, and forbids teacher self-approval or cross-teacher edits', async () => {
    for (const client of [oakBursarClient, oakRegistrarClient, oakParentClient]) {
      const res = await client.post('/api/academics/schemes').send({
        grade: 'Grade 9',
        section: 'A',
        subject: 'Mathematics',
        weeksCount: 4,
        autoFillWeeks: true,
      });
      expect(res.status).toBe(403);
    }

    const unassignedRes = await oakTeacherClient.post('/api/academics/schemes').send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Integrated Science',
      weeksCount: 4,
      autoFillWeeks: true,
    });
    expect(unassignedRes.status).toBe(403);

    const createRes = await oakTeacherClient.post('/api/academics/schemes').send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Mathematics',
      title: 'Grade 9 A Mathematics — Term 1 Custom Scheme',
      weeksCount: 6,
      autoFillWeeks: true,
      parentSummary: 'Term coverage on Algebra, Trigonometry, and Consumer Arithmetic.',
    });
    expect(createRes.status).toBe(201);
    const schemeId = createRes.body.scheme.id;
    expect(createRes.body.scheme.status).toBe('Draft');
    expect(createRes.body.scheme.weeks).toHaveLength(6);

    const peerEdit = await oakPeerTeacherClient.put(`/api/academics/schemes/${schemeId}`).send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Mathematics',
      title: 'Tampered Scheme',
      weeks: createRes.body.scheme.weeks,
    });
    expect(peerEdit.status).toBe(403);

    const peerDelete = await oakPeerTeacherClient.delete(`/api/academics/schemes/${schemeId}`);
    expect(peerDelete.status).toBe(403);

    const submitRes = await oakTeacherClient.post(`/api/academics/schemes/${schemeId}/submit`);
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.scheme.status).toBe('Submitted');

    const selfApproveRes = await oakTeacherClient
      .post(`/api/academics/schemes/${schemeId}/review`)
      .send({ decision: 'Approved', parentVisible: true });
    expect(selfApproveRes.status).toBe(403);
  });

  it('enforces approval-gated parent visibility, strips internal fields, and resets status when an Approved scheme is edited', async () => {
    const createSchemeRes = await oakTeacherClient.post('/api/academics/schemes').send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Mathematics',
      title: 'Grade 9 A Math — Parent Gate Test',
      parentSummary: 'Algebra and Measurement roadmap for Grade 9 learners.',
      weeksCount: 5,
      autoFillWeeks: true,
      parentVisible: true,
      submitNow: true,
    });
    expect(createSchemeRes.status).toBe(201);
    const schemeId = createSchemeRes.body.scheme.id;
    expect(createSchemeRes.body.scheme.status).toBe('Submitted');
    expect(createSchemeRes.body.scheme.parentVisible).toBe(false);

    const createLpRes = await oakTeacherClient.post('/api/academics/lesson-plans').send({
      schemeOfWorkId: schemeId,
      grade: 'Grade 9',
      section: 'A',
      subject: 'Mathematics',
      weekNumber: 8,
      lessonDate: '2026-11-18',
      periodNumber: 2,
      durationMinutes: 40,
      strand: 'Algebra',
      subStrand: 'Simultaneous Linear Equations',
      lessonTitle: 'Solving Simultaneous Equations by Elimination',
      learningOutcomes: 'Solve 2-variable linear systems using elimination.',
      learningResources: 'KICD Grade 9 Book, algebra cards',
      introductionActivity: '5 min recap on balancing equations.',
      lessonDevelopment: '25 min worked examples and paired practice.',
      conclusionActivity: '10 min plenary check.',
      extendedHomework: 'Complete Exercise 4B numbers 1 to 6.',
      teacherReflection: 'INTERNAL NOTE: Two learners need remedial coaching on sign flips.',
      parentVisible: true,
      submitNow: true,
    });
    expect(createLpRes.status).toBe(201);
    const lpId = createLpRes.body.lessonPlan.id;
    expect(createLpRes.body.lessonPlan.status).toBe('Submitted');
    expect(createLpRes.body.lessonPlan.parentVisible).toBe(false);

    const parentWsBefore = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWsBefore.status).toBe(200);
    expect(parentWsBefore.body.schemesOfWork.some((s: any) => s.id === schemeId)).toBe(false);
    expect(parentWsBefore.body.lessonPlans.some((l: any) => l.id === lpId)).toBe(false);

    const revRes = await oakAdminClient.post(`/api/academics/schemes/${schemeId}/review`).send({
      decision: 'Revision Requested',
      reviewFeedback: 'Please add Week 5 assessment rubric details.',
    });
    expect(revRes.status).toBe(200);
    expect(revRes.body.scheme.status).toBe('Revision Requested');
    expect(revRes.body.scheme.parentVisible).toBe(false);

    const approveHiddenRes = await oakAdminClient
      .post(`/api/academics/schemes/${schemeId}/review`)
      .send({
        decision: 'Approved',
        reviewFeedback: 'Well aligned to KICD strand outcomes.',
        parentVisible: false,
      });
    expect(approveHiddenRes.status).toBe(200);
    expect(approveHiddenRes.body.scheme.status).toBe('Approved');
    expect(approveHiddenRes.body.scheme.parentVisible).toBe(false);

    const parentWsStillHidden = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWsStillHidden.body.schemesOfWork.some((s: any) => s.id === schemeId)).toBe(false);

    const toggleVisRes = await oakTeacherClient
      .patch(`/api/academics/schemes/${schemeId}/parent-visibility`)
      .send({ parentVisible: true });
    expect(toggleVisRes.status).toBe(200);
    expect(toggleVisRes.body.scheme.parentVisible).toBe(true);

    const approveLpRes = await oakAdminClient
      .post(`/api/academics/lesson-plans/${lpId}/review`)
      .send({
        decision: 'Approved',
        reviewFeedback: 'Clear lesson pacing; ready for class & parents.',
        parentVisible: true,
      });
    expect(approveLpRes.status).toBe(200);

    const parentWsVisible = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWsVisible.status).toBe(200);

    const visibleScheme = parentWsVisible.body.schemesOfWork.find((s: any) => s.id === schemeId);
    expect(visibleScheme).toBeDefined();
    expect(visibleScheme.reviewFeedback).toBeUndefined();
    expect(visibleScheme.reviewedByUserId).toBeUndefined();
    expect(visibleScheme.createdByUserId).toBeUndefined();

    const visibleLp = parentWsVisible.body.lessonPlans.find((l: any) => l.id === lpId);
    expect(visibleLp).toBeDefined();
    expect(visibleLp.extendedHomework).toBe('Complete Exercise 4B numbers 1 to 6.');
    expect(visibleLp.teacherReflection).toBeUndefined();
    expect(visibleLp.reviewFeedback).toBeUndefined();
    expect(visibleLp.reviewedByUserId).toBeUndefined();

    const teacherEditRes = await oakTeacherClient.put(`/api/academics/schemes/${schemeId}`).send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Mathematics',
      title: 'Grade 9 A Math — Updated Post-Approval',
      weeks: visibleScheme.weeks,
      parentVisible: true,
    });
    expect(teacherEditRes.status).toBe(200);
    expect(teacherEditRes.body.scheme.status).toBe('Draft');
    expect(teacherEditRes.body.scheme.parentVisible).toBe(false);

    const parentWsAfterEdit = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWsAfterEdit.body.schemesOfWork.some((s: any) => s.id === schemeId)).toBe(false);
  });

  it('updates submission deadlines, dispatches submission reminders, and scopes St. Raphael parent curriculum view', async () => {
    const cfgRes = await oakAdminClient.put('/api/academics/submission-config').send({
      schemeDueDate: '2026-09-14',
      lessonPlanLeadDays: 2,
      lessonPlanCadence: 'Weekly',
      currentWeekNumber: 9,
      requireApprovalForParentVisibility: true,
    });
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.body.config.currentWeekNumber).toBe(9);
    expect(cfgRes.body.config.schemeDueDate).toBe('2026-09-14');

    const remRes = await oakAdminClient
      .post('/api/academics/submission-reminders')
      .send({ targetLabel: 'All Junior School Staff' });
    expect(remRes.status).toBe(200);
    expect(remRes.body.ok).toBe(true);
    expect(remRes.body.notification.category).toBe('academics');
    expect(remRes.body.notification.targetModule).toBe('academics');

    const largeReset = await store.resetForTests({ empty: false, includeLargeTenants: true });
    const horizonTenantId = 'tenant-horizon-coast';
    const horizonParentPass = largeReset.devCredentials.find(
      (c) => c.email === 'parent.kamau@mombasahorizon.ac.ke'
    )!.password;
    const horizonParentLogin = await loginAs(
      app,
      'parent.kamau@mombasahorizon.ac.ke',
      horizonParentPass,
      'HorizonParentNew2026!'
    );
    expect(horizonParentLogin.res.status).toBe(200);
    expect(horizonParentLogin.res.body.user.role).toBe('Parent');
    expect(horizonParentLogin.res.body.user.moduleAccess.academics).toBe('read');

    const horizonWs = await horizonParentLogin.client
      .get('/api/workspace')
      .set('x-tenant-id', horizonTenantId);
    expect(horizonWs.status).toBe(200);
    expect(horizonWs.body.students.length).toBeGreaterThanOrEqual(2);
    expect(horizonWs.body.schemesOfWork.length).toBeGreaterThan(0);
    for (const s of horizonWs.body.schemesOfWork) {
      expect(s.status).toBe('Approved');
      expect(s.parentVisible).toBe(true);
      expect(s.reviewFeedback).toBeUndefined();
    }
    for (const lp of horizonWs.body.lessonPlans) {
      expect(lp.status).toBe('Approved');
      expect(lp.parentVisible).toBe(true);
      expect(lp.teacherReflection).toBeUndefined();
    }
    expect(Array.isArray(horizonWs.body.recordsOfWork)).toBe(true);
    expect(horizonWs.body.recordsOfWork.length).toBeGreaterThan(0);
    for (const row of horizonWs.body.recordsOfWork) {
      expect(row.status).toBe('Approved');
      expect(row.parentVisible).toBe(true);
      expect(row.challengesAndRemediation).toBeUndefined();
      expect(row.reviewFeedback).toBeUndefined();
      expect(row.reviewedByUserId).toBeUndefined();
      expect(row.createdByUserId).toBeUndefined();
    }
  }, 15000);

  it('manages Record of Work RBAC, cohort ownership, Admin sign-off, parent field stripping, and re-approval resets', async () => {
    for (const client of [oakBursarClient, oakRegistrarClient, oakParentClient]) {
      const res = await client.post('/api/academics/records-of-work').send({
        grade: 'Grade 9',
        section: 'A',
        subject: 'Mathematics',
        weekNumber: 8,
        dateCovered: '2026-11-20',
        strand: 'Algebra',
        subStrand: 'Quadratic Expressions',
        workCovered: 'Covered expansion and factorisation of quadratics.',
        lessonsTaughtCount: 4,
        lessonsPlannedCount: 4,
        learnerMastery: 'Meeting Expectations',
        coverageStatus: 'Completed',
      });
      expect(res.status).toBe(403);
    }

    const unassignedRowRes = await oakTeacherClient.post('/api/academics/records-of-work').send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Integrated Science',
      weekNumber: 8,
      dateCovered: '2026-11-20',
      strand: 'Living Things',
      subStrand: 'Nutrition',
      workCovered: 'Attempted unauthorized subject log.',
    });
    expect(unassignedRowRes.status).toBe(403);

    const createRowRes = await oakTeacherClient.post('/api/academics/records-of-work').send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Mathematics',
      weekNumber: 8,
      dateCovered: '2026-11-20',
      strand: 'Algebra',
      subStrand: 'Simultaneous Linear Equations',
      workCovered: 'Completed graphical and elimination methods with worked examples.',
      lessonsTaughtCount: 4,
      lessonsPlannedCount: 5,
      learnerMastery: 'Meeting Expectations',
      coverageStatus: 'Partially Covered',
      challengesAndRemediation: 'INTERNAL REMEDIATION: 4 learners scheduled for Tuesday clinic.',
      remarks: 'Substitution method carried forward to Week 9.',
      parentSummary: 'Class covered solving simultaneous equations via graphs and elimination.',
      parentVisible: true,
      submitNow: true,
    });
    expect(createRowRes.status).toBe(201);
    const rowId = createRowRes.body.recordOfWork.id as string;
    expect(createRowRes.body.recordOfWork.status).toBe('Submitted');
    expect(createRowRes.body.recordOfWork.parentVisible).toBe(false);

    const peerEditRes = await oakPeerTeacherClient
      .put(`/api/academics/records-of-work/${rowId}`)
      .send({
        grade: 'Grade 9',
        section: 'A',
        subject: 'Mathematics',
        weekNumber: 8,
        dateCovered: '2026-11-20',
        strand: 'Algebra',
        subStrand: 'Simultaneous Linear Equations',
        workCovered: 'Peer tampered work covered.',
      });
    expect(peerEditRes.status).toBe(403);

    const peerDeleteRes = await oakPeerTeacherClient.delete(
      `/api/academics/records-of-work/${rowId}`
    );
    expect(peerDeleteRes.status).toBe(403);

    const selfApproveRes = await oakTeacherClient
      .post(`/api/academics/records-of-work/${rowId}/review`)
      .send({ decision: 'Approved', parentVisible: true });
    expect(selfApproveRes.status).toBe(403);

    const parentWsPending = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWsPending.status).toBe(200);
    expect(parentWsPending.body.recordsOfWork.some((r: any) => r.id === rowId)).toBe(false);

    const revRes = await oakAdminClient
      .post(`/api/academics/records-of-work/${rowId}/review`)
      .send({
        decision: 'Revision Requested',
        reviewFeedback: 'Clarify which exercise numbers were assigned.',
      });
    expect(revRes.status).toBe(200);
    expect(revRes.body.recordOfWork.status).toBe('Revision Requested');

    const resubmitRes = await oakTeacherClient.post(
      `/api/academics/records-of-work/${rowId}/submit`
    );
    expect(resubmitRes.status).toBe(200);
    expect(resubmitRes.body.recordOfWork.status).toBe('Submitted');

    const approveHiddenRes = await oakAdminClient
      .post(`/api/academics/records-of-work/${rowId}/review`)
      .send({
        decision: 'Approved',
        reviewFeedback: 'Signed off by Dean of Studies.',
        parentVisible: false,
      });
    expect(approveHiddenRes.status).toBe(200);
    expect(approveHiddenRes.body.recordOfWork.status).toBe('Approved');
    expect(approveHiddenRes.body.recordOfWork.parentVisible).toBe(false);

    const parentWsStillHidden = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWsStillHidden.body.recordsOfWork.some((r: any) => r.id === rowId)).toBe(false);

    const teacherDeleteApproved = await oakTeacherClient.delete(
      `/api/academics/records-of-work/${rowId}`
    );
    expect(teacherDeleteApproved.status).toBe(409);

    const publishRes = await oakTeacherClient
      .patch(`/api/academics/records-of-work/${rowId}/parent-visibility`)
      .send({ parentVisible: true });
    expect(publishRes.status).toBe(200);
    expect(publishRes.body.recordOfWork.parentVisible).toBe(true);

    const parentWsVisible = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWsVisible.status).toBe(200);
    const visibleRow = parentWsVisible.body.recordsOfWork.find((r: any) => r.id === rowId);
    expect(visibleRow).toBeDefined();
    expect(visibleRow.parentSummary).toBe(
      'Class covered solving simultaneous equations via graphs and elimination.'
    );
    expect(visibleRow.challengesAndRemediation).toBeUndefined();
    expect(visibleRow.reviewFeedback).toBeUndefined();
    expect(visibleRow.reviewedByUserId).toBeUndefined();
    expect(visibleRow.createdByUserId).toBeUndefined();

    const editApprovedRes = await oakTeacherClient
      .put(`/api/academics/records-of-work/${rowId}`)
      .send({
        grade: 'Grade 9',
        section: 'A',
        subject: 'Mathematics',
        weekNumber: 8,
        dateCovered: '2026-11-21',
        strand: 'Algebra',
        subStrand: 'Simultaneous Linear Equations',
        workCovered: 'Updated after remedial completion.',
        lessonsTaughtCount: 5,
        lessonsPlannedCount: 5,
        learnerMastery: 'Meeting Expectations',
        coverageStatus: 'Completed',
        parentVisible: true,
      });
    expect(editApprovedRes.status).toBe(200);
    expect(editApprovedRes.body.recordOfWork.status).toBe('Draft');
    expect(editApprovedRes.body.recordOfWork.parentVisible).toBe(false);

    const parentWsAfterEdit = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWsAfterEdit.body.recordsOfWork.some((r: any) => r.id === rowId)).toBe(false);
  });

  it('manages Lesson Notes two-state submission (Submitted / Not Submitted) with short remarks, RBAC, isolation, and St. Raphael seeds', async () => {
    for (const client of [oakBursarClient, oakRegistrarClient, oakParentClient]) {
      const res = await client.post('/api/academics/lesson-notes').send({
        grade: 'Grade 9',
        section: 'A',
        subject: 'Mathematics',
        weekNumber: 8,
        lessonDate: '2026-11-24',
        submissionStatus: 'Submitted',
        remarks: 'Checked and filed.',
      });
      expect(res.status).toBe(403);
    }

    const unassignedNoteRes = await oakTeacherClient.post('/api/academics/lesson-notes').send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Integrated Science',
      weekNumber: 8,
      lessonDate: '2026-11-24',
      submissionStatus: 'Submitted',
      remarks: 'Checked.',
    });
    expect(unassignedNoteRes.status).toBe(403);

    const invalidStatusRes = await oakTeacherClient.post('/api/academics/lesson-notes').send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Mathematics',
      weekNumber: 8,
      lessonDate: '2026-11-24',
      submissionStatus: 'Approved',
      remarks: 'Invalid status test.',
    });
    expect(invalidStatusRes.status).toBe(400);

    const createNoteRes = await oakTeacherClient.post('/api/academics/lesson-notes').send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Mathematics',
      weekNumber: 8,
      lessonDate: '2026-11-24',
      submissionStatus: 'Not Submitted',
      remarks: 'Pending worked examples sheet.',
    });
    expect(createNoteRes.status).toBe(201);
    const noteId = createNoteRes.body.lessonNote.id as string;
    expect(createNoteRes.body.lessonNote.submissionStatus).toBe('Not Submitted');
    expect(createNoteRes.body.lessonNote.status).toBe('Draft');
    expect(createNoteRes.body.lessonNote.remarks).toBe('Pending worked examples sheet.');
    expect(createNoteRes.body.lessonNote.parentVisible).toBe(false);

    const peerEditRes = await oakPeerTeacherClient
      .put(`/api/academics/lesson-notes/${noteId}`)
      .send({
        grade: 'Grade 9',
        section: 'A',
        subject: 'Mathematics',
        weekNumber: 8,
        lessonDate: '2026-11-24',
        submissionStatus: 'Submitted',
        remarks: 'Tampered remark',
      });
    expect(peerEditRes.status).toBe(403);

    const peerDeleteRes = await oakPeerTeacherClient.delete(
      `/api/academics/lesson-notes/${noteId}`
    );
    expect(peerDeleteRes.status).toBe(403);

    const updateRes = await oakTeacherClient.put(`/api/academics/lesson-notes/${noteId}`).send({
      grade: 'Grade 9',
      section: 'A',
      subject: 'Mathematics',
      weekNumber: 8,
      lessonDate: '2026-11-24',
      submissionStatus: 'Submitted',
      remarks: 'Completed and signed by HOD.',
    });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.lessonNote.submissionStatus).toBe('Submitted');
    expect(updateRes.body.lessonNote.status).toBe('Submitted');
    expect(updateRes.body.lessonNote.remarks).toBe('Completed and signed by HOD.');
    expect(updateRes.body.lessonNote.submittedAt).toBeTruthy();

    const parentWs = await oakParentClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(parentWs.status).toBe(200);
    expect(parentWs.body.lessonNotes).toEqual([]);

    const peerWs = await oakPeerTeacherClient
      .get('/api/workspace')
      .set('x-tenant-id', oakridgeTenantId);
    expect(peerWs.status).toBe(200);
    expect(peerWs.body.lessonNotes.some((n: any) => n.id === noteId)).toBe(false);

    const teacherDeleteRes = await oakTeacherClient.delete(`/api/academics/lesson-notes/${noteId}`);
    expect(teacherDeleteRes.status).toBe(200);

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

    const stRaphAdminWs = await stRaphAdminLogin.client
      .get('/api/workspace')
      .set('x-tenant-id', ST_RAPHAEL_TENANT_ID);
    expect(stRaphAdminWs.status).toBe(200);
    expect(Array.isArray(stRaphAdminWs.body.lessonNotes)).toBe(true);
    expect(stRaphAdminWs.body.lessonNotes.length).toBeGreaterThan(0);
    for (const note of stRaphAdminWs.body.lessonNotes) {
      expect(['Submitted', 'Not Submitted']).toContain(note.submissionStatus);
      expect(typeof note.remarks).toBe('string');
      expect((note.remarks as string).length).toBeGreaterThan(0);
    }

    const stRaphParentPass = stRaphReset.devCredentials.find(
      (c) => c.email === 'parent.kamau@straphael.ac.ke'
    )!.password;
    const stRaphParentLogin = await loginAs(
      app,
      'parent.kamau@straphael.ac.ke',
      stRaphParentPass,
      'StRaphaelParentNew2026!'
    );
    expect(stRaphParentLogin.res.status).toBe(200);
    const stRaphParentWs = await stRaphParentLogin.client
      .get('/api/workspace')
      .set('x-tenant-id', ST_RAPHAEL_TENANT_ID);
    expect(stRaphParentWs.status).toBe(200);
    expect(stRaphParentWs.body.lessonNotes).toEqual([]);
  }, 15000);
});
