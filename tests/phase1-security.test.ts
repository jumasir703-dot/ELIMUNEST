import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';
import { app, httpServer, store } from '../server';
import { setSmsSenderForTests } from '../server/lib/sms';
import {
  loginAs,
  registerParentWithClient,
  TestSessionClient,
} from './helpers/authTestHelper';

describe('Phase 1: Security Blockers & Tenant Isolation', () => {
  let tenantId = '';
  let adminEmail = '';
  let adminPassword = '';
  let adminClient: TestSessionClient;
  let teacherClient: TestSessionClient;
  let bursarClient: TestSessionClient;
  let parentClient: TestSessionClient;
  let parentUserId = '';
  let childCode = '';
  let domainName = '';
  let devClient: TestSessionClient | null = null;

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    setSmsSenderForTests(null);
    const { devCredentials } = await store.resetForTests({ empty: false });
    const tenants = store.listTenants();
    tenantId = tenants[0].id;

    const findCred = (role: string) => devCredentials.find((c) => c.role === role);
    const adminCred = findCred('Admin')!;
    adminEmail = adminCred.email;
    adminPassword = adminCred.password;

    const adminLogin = await loginAs(app, adminEmail, adminPassword, 'AdminPass2026!');
    expect(adminLogin.res.status).toBe(200);
    adminClient = adminLogin.client;
    if (adminLogin.initialLoginRes.body.user?.mustChangePassword) {
      adminPassword = 'AdminPass2026!';
    }

    const domain = tenants[0].emailDomain || 'oakridge.ac.ke';
    const teacherRes = await adminClient.post('/api/auth/users').send({
      fullName: 'Grace Wanjiku',
      email: `teacher.sec@${domain}`,
      role: 'Teacher',
      phone: '+254712340001',
    });
    expect(teacherRes.status).toBe(201);
    const teacherLogin = await loginAs(
      app,
      teacherRes.body.user.email,
      teacherRes.body.oneTimePassword,
      'TeacherPass2026!'
    );
    expect(teacherLogin.res.status).toBe(200);
    teacherClient = teacherLogin.client;

    const bursarRes = await adminClient.post('/api/auth/users').send({
      fullName: 'Samuel Kiprop',
      email: `bursar.sec@${domain}`,
      role: 'Bursar',
      phone: '+254712340002',
    });
    expect(bursarRes.status).toBe(201);
    const bursarLogin = await loginAs(
      app,
      bursarRes.body.user.email,
      bursarRes.body.oneTimePassword,
      'BursarPass2026!'
    );
    expect(bursarLogin.res.status).toBe(200);
    bursarClient = bursarLogin.client;

    domainName = domain;
    const childEnroll = await adminClient.post('/api/students/enroll').send({
      fullName: 'Achieng Junior',
      dateOfBirth: '2014-03-02',
      gender: 'Female',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Mary Achieng',
      guardianPhone: '0712340003',
    });
    expect(childEnroll.status).toBe(201);
    childCode = childEnroll.body.student.studentCode;

    const parentReg = await registerParentWithClient(app, {
      tenantId,
      fullName: 'Mary Achieng',
      email: `parent.sec@${domain}`,
      password: 'ParentPass2026!',
      phone: '+254712340003',
      studentCode: childCode,
      guardianPhone: '0712340003',
    });
    expect(parentReg.res.status).toBe(201);
    expect(parentReg.res.body.user.role).toBe('Parent');
    parentClient = parentReg.client;
    parentUserId = parentReg.res.body.user.id;

    const devCred = findCred('Developer');
    if (devCred) {
      const devLogin = await loginAs(app, devCred.email, devCred.password, 'DevMasterPass2026!');
      if (devLogin.res.status === 200) {
        devClient = devLogin.client;
      }
    }
  });

  afterEach(() => {
    setSmsSenderForTests(null);
  });

  it('enforces Parent-only public self-signup, school domain check, and 10-char password policy', async () => {
    const tenant = store.listTenants()[0];
    const domain = tenant.emailDomain || 'oakridge.ac.ke';

    const weakRes = await request(app).post('/api/auth/register').send({
      tenantId,
      fullName: 'Weak Pass User',
      email: `weak@${domain}`,
      password: 'short1',
    });
    expect(weakRes.status).toBe(400);

    const badDomainRes = await request(app).post('/api/auth/register').send({
      tenantId,
      fullName: 'Wrong Domain',
      email: 'outsider@gmail.com',
      password: 'ValidPass2026!',
    });
    expect(badDomainRes.status).toBe(400);

    const escalatedRes = await request(app).post('/api/auth/register').send({
      tenantId,
      fullName: 'Blocked Staff Signup',
      email: `blocked.admin@${domain}`,
      password: 'ValidPass2026!',
      role: 'Admin',
    });
    expect(escalatedRes.status).toBe(403);

    const noProofRes = await request(app).post('/api/auth/register').send({
      tenantId,
      fullName: 'Honest Guardian',
      email: `guardian.new@${domain}`,
      password: 'ValidPass2026!',
    });
    expect(noProofRes.status).toBe(403);

    const second = await adminClient.post('/api/students/enroll').send({
      fullName: 'Second Learner',
      dateOfBirth: '2014-06-02',
      gender: 'Male',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Honest Guardian',
      guardianPhone: '0712340077',
    });
    expect(second.status).toBe(201);
    const okRes = await request(app).post('/api/auth/register').send({
      tenantId,
      fullName: 'Honest Guardian',
      email: `guardian.new@${domain}`,
      password: 'ValidPass2026!',
      studentCode: second.body.student.studentCode,
      guardianPhone: '0712340077',
    });
    expect(okRes.status).toBe(201);
    expect(okRes.body.user.role).toBe('Parent');
  });

  it('verifies parent ownership: wrong phone / unknown code get the same generic 403, and a linked child cannot be re-claimed', async () => {
    const wrongPhone = await request(app).post('/api/auth/register').send({
      tenantId,
      fullName: 'Intruder',
      email: `intruder.a@${domainName}`,
      password: 'ValidPass2026!',
      studentCode: childCode,
      guardianPhone: '0799999999',
    });
    const unknownCode = await request(app).post('/api/auth/register').send({
      tenantId,
      fullName: 'Intruder',
      email: `intruder.b@${domainName}`,
      password: 'ValidPass2026!',
      studentCode: 'NOPE-0000',
      guardianPhone: '0712340003',
    });
    expect(wrongPhone.status).toBe(403);
    expect(unknownCode.status).toBe(403);
    expect(wrongPhone.body.error).toBe(unknownCode.body.error);

    const reclaim = await request(app).post('/api/auth/register').send({
      tenantId,
      fullName: 'Other Guardian',
      email: `other.guardian@${domainName}`,
      password: 'ValidPass2026!',
      studentCode: childCode,
      guardianPhone: '0712340003',
    });
    expect(reclaim.status).toBe(409);
    const ws = await parentClient.get('/api/workspace');
    expect(ws.body.students.map((s: { studentCode: string }) => s.studentCode)).toEqual([childCode]);
  });

  it('does not grant a parent access to a learner just because guardianEmail matches their email', async () => {
    const victim = (store as any).state.students.find(
      (st: { tenantId: string; id: string }) => st.tenantId === tenantId
    );
    const before = victim.parentUserId;
    victim.guardianEmail = `parent.sec@${domainName}`;
    delete victim.parentUserId;
    const ws = await parentClient.get('/api/workspace');
    expect(ws.status).toBe(200);
    expect(ws.body.students.some((s: { id: string }) => s.id === victim.id)).toBe(false);
    victim.parentUserId = before;
  });

  it('lets a parent link another child with proof, and lets an admin relink / unlink', async () => {
    const other = await adminClient.post('/api/students/enroll').send({
      fullName: 'Third Learner',
      dateOfBirth: '2013-02-02',
      gender: 'Male',
      grade: 'Grade 7',
      section: 'A',
      guardianName: 'Mary Achieng',
      guardianPhone: '0712340003',
    });
    expect(other.status).toBe(201);

    const bad = await parentClient
      .post('/api/parent/link-child')
      .send({ studentCode: other.body.student.studentCode, guardianPhone: '0700000000' });
    expect(bad.status).toBe(403);

    const good = await parentClient
      .post('/api/parent/link-child')
      .send({ studentCode: other.body.student.studentCode, guardianPhone: '0712340003' });
    expect(good.status).toBe(200);

    let ws = await parentClient.get('/api/workspace');
    expect(ws.body.students).toHaveLength(2);

    const unlink = await adminClient
      .patch(`/api/students/${other.body.student.id}/parent`)
      .send({ parentUserId: null });
    expect(unlink.status).toBe(200);
    ws = await parentClient.get('/api/workspace');
    expect(ws.body.students).toHaveLength(1);

    const forbidden = await parentClient
      .patch(`/api/students/${other.body.student.id}/parent`)
      .send({ parentUserId });
    expect(forbidden.status).toBe(403);
  });

  it('scopes teacher workspace to assigned cohorts and ignores client-supplied attendance identity', async () => {
    let ws = await teacherClient.get('/api/workspace');
    expect(ws.status).toBe(200);
    expect(ws.body.students).toEqual([]);
    expect(ws.body.admissions).toEqual([]);

    const spoof = await teacherClient.post('/api/attendance/batch').send({
      date: '2026-11-20',
      grade: 'Grade 6',
      section: 'A',
      recordedBy: 'Someone Else',
      teacherId: store.listTenants()[0].teachers[0]?.id,
      entries: [],
    });
    expect(spoof.status).toBe(403);

    const add = await adminClient.post(`/api/tenants/${tenantId}/teachers`).send({
      name: 'Grace Wanjiku',
      email: `teacher.sec@${domainName}`,
      phone: '+254712340001',
      department: 'Sciences',
      subjects: ['Mathematics'],
      assignedClasses: [{ grade: 'Grade 6', section: 'A' }],
    });
    expect(add.status).toBe(201);

    ws = await teacherClient.get('/api/workspace');
    expect(ws.body.students.length).toBeGreaterThan(0);
    expect(
      ws.body.students.every(
        (s: { grade: string; section: string }) => s.grade === 'Grade 6' && s.section === 'A'
      )
    ).toBe(true);
    const ids = new Set(ws.body.students.map((s: { id: string }) => s.id));
    expect(ws.body.attendance.every((a: { studentId: string }) => ids.has(a.studentId))).toBe(true);
    expect(ws.body.examResults.every((r: { studentId: string }) => ids.has(r.studentId))).toBe(true);

    const own = await teacherClient
      .post('/api/attendance/batch')
      .send({ date: '2026-11-20', grade: 'Grade 6', section: 'A', recordedBy: 'x', entries: [] });
    expect(own.status).toBe(200);
  });

  it('revokes the session server-side on logout', async () => {
    const staleCopy = parentClient.clone();
    const out = await parentClient.post('/api/auth/logout');
    expect(out.status).toBe(200);
    parentClient.absorbCookies(out);
    const after = await staleCopy.get('/api/workspace');
    expect(after.status).toBe(401);
  });

  it('hides suspended schools from the public directory', async () => {
    const res = await request(app).get('/api/auth/schools');
    expect(res.status).toBe(200);
    expect(res.body.schools.every((s: { status: string }) => s.status !== 'Suspended')).toBe(true);
  });

  it('enforces server-side RBAC, module authorization, and Parent/Teacher/Bursar workspace scoping', async () => {
    const enrollRes = await adminClient.post('/api/students/enroll').send({
      fullName: 'Baby Achieng',
      dateOfBirth: '2014-05-12',
      gender: 'Female',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Mary Achieng',
      guardianPhone: '0712340003',
      guardianEmail: `parent.sec@${store.listTenants()[0].emailDomain || 'oakridge.ac.ke'}`,
    });
    expect(enrollRes.status).toBe(201);

    const parentFeePost = await parentClient
      .post('/api/fees/invoices')
      .send({ studentId: enrollRes.body.student.id, term: 'Term 1', dueDate: '2026-12-01', totalAmount: 5000 });
    expect(parentFeePost.status).toBe(403);

    const parentExamWrite = await parentClient
      .post('/api/exams/scores')
      .send({ examCycleId: 'c1', studentId: enrollRes.body.student.id, subject: 'Mathematics', score: 90 });
    expect(parentExamWrite.status).toBe(403);

    const parentAdmissions = await parentClient
      .post('/api/students/enroll')
      .send({ fullName: 'Blocked', dateOfBirth: '2014-01-01', gender: 'Male', grade: 'Grade 6', section: 'A', guardianName: 'X', guardianPhone: '+254711111111' });
    expect(parentAdmissions.status).toBe(403);

    const parentWs = await parentClient.get('/api/workspace');
    expect(parentWs.status).toBe(200);
    expect(parentWs.body.payrollEntries).toEqual([]);
    expect(parentWs.body.expenses).toEqual([]);
    expect(parentWs.body.budgets).toEqual([]);
    expect(parentWs.body.reconciliationLines).toEqual([]);
    expect(parentWs.body.mpesaTransactions).toEqual([]);

    const teacherWs = await teacherClient.get('/api/workspace');
    expect(teacherWs.status).toBe(200);
    expect(teacherWs.body.payrollEntries).toEqual([]);
    expect(teacherWs.body.budgets).toEqual([]);
    expect(teacherWs.body.reconciliationLines).toEqual([]);

    const teacherFeeRes = await teacherClient
      .post('/api/fees/structures')
      .send({ grade: 'Grade 6', term: 'Term 1', votelines: [{ name: 'Tuition', amount: 10000 }] });
    expect(teacherFeeRes.status).toBe(403);

    const teacherPublishRes = await teacherClient.post('/api/exams/cycles/non-existent/publish');
    expect(teacherPublishRes.status).toBe(403);

    const bursarEnrollRes = await bursarClient
      .post('/api/students/enroll')
      .send({ fullName: 'Blocked', dateOfBirth: '2014-01-01', gender: 'Male', grade: 'Grade 6', section: 'A', guardianName: 'X', guardianPhone: '+254711111111' });
    expect(bursarEnrollRes.status).toBe(403);
  });

  it('delivers password reset code via SMS only (never in HTTP response), returns generic messages, and invalidates after 5 wrong guesses', async () => {
    const sentMessages: Array<{ phone: string; text: string }> = [];
    setSmsSenderForTests(async (phone, text) => {
      sentMessages.push({ phone, text });
      return { provider: 'custom' };
    });

    const unknownReq = await request(app)
      .post('/api/auth/forgot-password/request')
      .send({ email: 'nobody@oakridge.ac.ke', phone: '+254700000000' });
    expect(unknownReq.status).toBe(200);
    expect(unknownReq.body.code).toBeUndefined();
    expect(unknownReq.body.verificationCode).toBeUndefined();
    expect(sentMessages.length).toBe(0);

    const domain = store.listTenants()[0].emailDomain || 'oakridge.ac.ke';
    const validReq = await request(app)
      .post('/api/auth/forgot-password/request')
      .send({ email: `parent.sec@${domain}`, phone: '0712340003' });
    expect(validReq.status).toBe(200);
    expect(validReq.body.message).toBe(unknownReq.body.message);
    expect(JSON.stringify(validReq.body)).not.toMatch(/\b\d{6}\b/);
    expect(sentMessages.length).toBe(1);

    const codeMatch = sentMessages[0].text.match(/\b(\d{6})\b/);
    expect(codeMatch).toBeTruthy();
    const realCode = codeMatch![1];

    for (let i = 0; i < 5; i += 1) {
      const badTry = await request(app)
        .post('/api/auth/forgot-password/verify')
        .send({
          email: `parent.sec@${domain}`,
          phone: '+254712340003',
          code: '000000',
          newPassword: 'ResetValidPass2026!',
        });
      expect(badTry.status).toBe(i < 4 ? 400 : 429);
    }

    const afterLockRes = await request(app)
      .post('/api/auth/forgot-password/verify')
      .send({
        email: `parent.sec@${domain}`,
        phone: '+254712340003',
        code: realCode,
        newPassword: 'ResetValidPass2026!',
      });
    expect(afterLockRes.status).toBe(400);
  });

  it('invalidates prior tokens on password change via tokenVersion and validates tenant M-Pesa webhook secret + TransID deduplication', async () => {
    const oldClient = adminClient.clone();
    const chgRes = await adminClient
      .post('/api/auth/change-password')
      .send({ currentPassword: adminPassword, newPassword: 'RotatedPass2026!' });
    expect(chgRes.status).toBe(200);
    expect(chgRes.body.token).toBeUndefined();
    adminClient.absorbCookies(chgRes);

    const oldSessionCheck = await oldClient.get('/api/auth/session');
    expect(oldSessionCheck.status).toBe(401);

    const newSessionCheck = await adminClient.get('/api/auth/session');
    expect(newSessionCheck.status).toBe(200);

    const cfgRes = await adminClient.put('/api/finance/mpesa/config').send({
      enabled: true,
      environment: 'Production',
      paybillNumber: '522533',
      accountName: 'Oakridge Fees',
      accountReferenceFormat: 'ADM-CODE',
      regenerateSecret: true,
    });
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.body.webhookCallbackUrl).toBeTruthy();
    expect(cfgRes.body.mpesaConfig.consumerKey).toBeUndefined();
    const secret = String(cfgRes.body.webhookCallbackUrl).split('/').pop()!;

    const badHook = await request(app)
      .post('/api/mpesa/c2b-callback/wrong-secret-token')
      .send({ TransID: 'TXN100', TransAmount: 5000, BillRefNumber: 'STU-999' });
    expect(badHook.status).toBe(401);

    const enrollRes = await adminClient.post('/api/students/enroll').send({
      fullName: 'Daniel Mwangi',
      dateOfBirth: '2013-03-11',
      gender: 'Male',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Peter Mwangi',
      guardianPhone: '+254712349999',
    });
    expect(enrollRes.status).toBe(201);
    const studentCode = enrollRes.body.student.studentCode;
    const initialBalance = enrollRes.body.invoice.balance;

    const hook1 = await request(app)
      .post(`/api/mpesa/c2b-callback/${secret}`)
      .send({
        BusinessShortCode: '522533',
        TransID: 'UBC99DEDUP1',
        TransAmount: 2500,
        BillRefNumber: studentCode,
        MSISDN: '254712349999',
      });
    expect(hook1.status).toBe(200);
    expect(hook1.body).toEqual({ ResultCode: 0, ResultDesc: 'Accepted' });

    const hook2 = await request(app)
      .post(`/api/mpesa/c2b-callback/${secret}`)
      .send({
        BusinessShortCode: '522533',
        TransID: 'UBC99DEDUP1',
        TransAmount: 2500,
        BillRefNumber: studentCode,
        MSISDN: '254712349999',
      });
    expect(hook2.status).toBe(200);
    expect(hook2.body).toEqual({ ResultCode: 0, ResultDesc: 'Accepted' });

    const wsAfter = await adminClient.get('/api/workspace');
    const updatedInvoice = wsAfter.body.invoices.find(
      (i: { id: string }) => i.id === enrollRes.body.invoice.id
    );
    expect(updatedInvoice.paidAmount).toBe(2500);
    expect(updatedInvoice.balance).toBe(Math.max(0, initialBalance - 2500));

    const dupLog = wsAfter.body.mpesaTransactions.find(
      (m: { mpesaReceipt: string; status: string }) =>
        m.mpesaReceipt === 'UBC99DEDUP1' && m.status === 'Duplicate'
    );
    expect(dupLog).toBeTruthy();
    expect(devClient?.sessionCookie).toBeTruthy();
  });

  it('rejects unauthenticated WebSocket connections and binds tenantId server-side via HttpOnly session cookie', async () => {
    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address() as AddressInfo;
    const baseWsUrl = `ws://127.0.0.1:${addr.port}/ws`;

    try {
      // Unauthenticated connection must close immediately with 4401
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(baseWsUrl);
        const timer = setTimeout(() => {
          ws.terminate();
          reject(new Error('Expected unauthenticated socket to close'));
        }, 3000);
        ws.on('close', (code) => {
          clearTimeout(timer);
          expect(code).toBe(4401);
          resolve();
        });
      });

      // Authenticated socket via HttpOnly session cookie receives server-assigned tenantId
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(baseWsUrl, {
          headers: { Cookie: adminClient.cookieHeader },
        });
        const timer = setTimeout(() => {
          ws.terminate();
          reject(new Error('Expected authenticated socket connected frame'));
        }, 3000);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'connected') {
            expect(msg.tenantId).toBe(tenantId);
            ws.send(JSON.stringify({ type: 'subscribe', tenantId: 'spoofed-tenant-id' }));
          } else if (msg.type === 'subscribed') {
            expect(msg.tenantId).toBe(tenantId);
            clearTimeout(timer);
            ws.close();
            resolve();
          }
        });
      });

      // A token in the URL query string without cookie is rejected with 4401
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${baseWsUrl}?token=${encodeURIComponent(adminClient.sessionCookie)}`);
        const timer = setTimeout(() => {
          ws.terminate();
          reject(new Error('Expected URL-token socket to be closed'));
        }, 3000);
        ws.on('close', (code) => {
          clearTimeout(timer);
          expect(code).toBe(4401);
          resolve();
        });
      });
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });
});
