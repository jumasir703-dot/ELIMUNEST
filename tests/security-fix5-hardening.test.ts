import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import {
  assertProductionEncryptionKey,
  decryptFieldValue,
  decryptSensitiveStateFromStorage,
  encryptFieldValue,
  encryptSensitiveStateForStorage,
  isEncryptedFieldValue,
} from '../server/lib/fieldCrypto';
import {
  createDistributedRateLimiter,
  resetInMemoryRateLimitersForTests,
  type KvPipelineExecutor,
} from '../server/lib/rateLimit';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

describe('Fix 5: Role Allowlists, Distributed Rate Limiting, M-Pesa Hardening, AES-256-GCM PII Encryption & Mass-Assignment Guards', () => {
  let tenantId: string;
  let adminClient: TestSessionClient;
  let devClient: TestSessionClient;
  let teacherEmail = '';

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    resetInMemoryRateLimitersForTests();
    delete process.env.ENABLE_RATE_LIMIT_IN_TEST;
    delete process.env.MPESA_ALLOWED_IPS;
    const { devCredentials } = await store.resetForTests({ empty: false });
    const adminCred = devCredentials.find((c) => c.role === 'Admin')!;
    const devCred = devCredentials.find((c) => c.role === 'Developer')!;
    const adminLogin = await loginAs(app, adminCred.email, adminCred.password, 'AdminStrong2026!');
    expect(adminLogin.res.status).toBe(200);
    adminClient = adminLogin.client;
    tenantId = adminLogin.res.body.user.tenantId;

    const devLogin = await loginAs(app, devCred.email, devCred.password, 'DevStrongPass2026!');
    expect(devLogin.res.status).toBe(200);
    devClient = devLogin.client;

    const tCred = devCredentials.find(
      (c) => c.role === 'Teacher' && c.email.endsWith('@oakridge.ac.ke')
    );
    teacherEmail = tCred?.email || '';
  });

  afterEach(() => {
    delete process.env.ENABLE_RATE_LIMIT_IN_TEST;
    delete process.env.MPESA_ALLOWED_IPS;
    process.env.NODE_ENV = 'test';
  });

  async function provisionUserAndLogin(payload: {
    fullName: string;
    email: string;
    role: string;
  }): Promise<TestSessionClient> {
    const created = await adminClient
      .post('/api/auth/users')
      .set('x-tenant-id', tenantId)
      .send(payload);
    expect(created.status).toBe(201);
    const logged = await loginAs(
      app,
      created.body.user.email,
      created.body.oneTimePassword,
      'UserStrongPass2026!'
    );
    expect(logged.res.status).toBe(200);
    return logged.client;
  }

  it('enforces server-side field allowlists per role so lower roles never receive payroll, staff PII, or M-Pesa config', async () => {
    // Seed sensitive non-teaching staff, M-Pesa config, and payroll entries
    await adminClient.post(`/api/tenants/${tenantId}/non-teaching-staff`).send({
      name: 'Wanjiku Caretaker',
      role: 'Caretaker',
      department: 'Estates & Facilities',
      phone: '+254712340001',
      email: 'caretaker@oakridge.ac.ke',
    });
    await adminClient.put('/api/finance/mpesa/config').send({
      enabled: true,
      environment: 'sandbox',
      paybillNumber: '522533',
      accountName: 'Oakridge Fees',
      accountReferenceFormat: 'ADM-CODE',
      regenerateSecret: true,
    });
    const bursarClient = await provisionUserAndLogin({
      fullName: 'Grace Bursar',
      email: 'grace.bursar@oakridge.ac.ke',
      role: 'Bursar',
    });
    const payrollGen = await bursarClient.post('/api/finance/payroll/generate').send({
      payPeriod: '2026-10',
    });
    expect(payrollGen.status).toBe(201);
    expect(payrollGen.body.entries.length).toBeGreaterThan(0);

    const approverClient = await provisionUserAndLogin({
      fullName: 'Daniel Approver',
      email: 'daniel.approver@oakridge.ac.ke',
      role: 'Budget Approver',
    });
    const registrarClient = await provisionUserAndLogin({
      fullName: 'Rose Registrar',
      email: 'rose.registrar@oakridge.ac.ke',
      role: 'Registrar',
    });

    const enrollRes = await adminClient.post('/api/students/enroll').send({
      fullName: 'Amani Learner',
      dateOfBirth: '2014-06-15',
      gender: 'Female',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Mercy Parent',
      guardianPhone: '+254722112233',
      guardianEmail: 'mercy.parent@gmail.com',
    });
    expect(enrollRes.status).toBe(201);

    const wsAdmin = await adminClient.get('/api/workspace');
    expect(wsAdmin.status).toBe(200);
    expect(wsAdmin.body.payrollEntries.length).toBeGreaterThan(0);
    expect(wsAdmin.body.tenant.nonTeachingStaff.length).toBeGreaterThan(0);
    expect(wsAdmin.body.tenant.mpesaConfig?.paybillNumber).toBe('522533');

    const wsBursar = await bursarClient.get('/api/workspace');
    expect(wsBursar.status).toBe(200);
    expect(wsBursar.body.payrollEntries.length).toBeGreaterThan(0);

    // Budget Approver gets budgets/expenses for sign-off, ZERO payroll/staff PII/M-Pesa config
    const wsApprover = await approverClient.get('/api/workspace');
    expect(wsApprover.status).toBe(200);
    expect(wsApprover.body.payrollEntries).toEqual([]);
    expect(wsApprover.body.statutoryRateSchedules).toBeUndefined();
    expect(wsApprover.body.mpesaTransactions).toEqual([]);
    expect(wsApprover.body.tenant.nonTeachingStaff).toEqual([]);
    expect(wsApprover.body.tenant.mpesaConfig).toBeUndefined();
    expect(wsApprover.body.tenant.paymentHistory).toBeUndefined();
    expect(wsApprover.body.tenant.teachers.every((t: { email: string; phone: string }) => t.email === '' && t.phone === '')).toBe(true);

    // Registrar gets ZERO payroll, ZERO finance tables, ZERO non-teaching staff, ZERO teacher contact PII
    const wsRegistrar = await registrarClient.get('/api/workspace');
    expect(wsRegistrar.status).toBe(200);
    expect(wsRegistrar.body.payrollEntries).toEqual([]);
    expect(wsRegistrar.body.expenses).toEqual([]);
    expect(wsRegistrar.body.budgets).toEqual([]);
    expect(wsRegistrar.body.invoices).toEqual([]);
    expect(wsRegistrar.body.mpesaTransactions).toEqual([]);
    expect(wsRegistrar.body.tenant.nonTeachingStaff).toEqual([]);
    expect(wsRegistrar.body.tenant.mpesaConfig).toBeUndefined();
    expect(wsRegistrar.body.tenant.teachers.every((t: { email: string; phone: string }) => t.email === '' && t.phone === '')).toBe(true);

    // Teacher sees zero payroll/nonTeachingStaff and no colleague emails/phones
    if (teacherEmail) {
      const domain = wsAdmin.body.tenant.emailDomain;
      const teacher2 = await provisionUserAndLogin({
        fullName: 'Peer Teacher',
        email: `peer.teacher@${domain}`,
        role: 'Teacher',
      });
      const wsTeacher = await teacher2.get('/api/workspace');
      expect(wsTeacher.status).toBe(200);
      expect(wsTeacher.body.payrollEntries).toEqual([]);
      expect(wsTeacher.body.expenses).toEqual([]);
      expect(wsTeacher.body.tenant.nonTeachingStaff).toEqual([]);
      expect(wsTeacher.body.tenant.mpesaConfig).toBeUndefined();
      const otherTeachers = wsTeacher.body.tenant.teachers.filter(
        (t: { email: string }) => t.email && t.email.toLowerCase() !== `peer.teacher@${domain}`
      );
      expect(otherTeachers).toEqual([]);
    }
  });

  it('coordinates rate limiting across multiple instances via shared KV pipeline and enforces 429 on auth/reset routes', async () => {
    const sharedCounts = new Map<string, number>();
    const sharedKvExecutor: KvPipelineExecutor = {
      async incrWithExpiry(key: string, windowMs: number) {
        const next = (sharedCounts.get(key) || 0) + 1;
        sharedCounts.set(key, next);
        return { count: next, ttlMs: windowMs };
      },
    };

    const instanceA = express();
    instanceA.post(
      '/test-limit',
      createDistributedRateLimiter({
        name: 'shared-test',
        windowMs: 60_000,
        max: 3,
        message: 'Shared limit exceeded',
        kvExecutor: sharedKvExecutor,
      }),
      (_req, res) => res.json({ ok: true })
    );
    const instanceB = express();
    instanceB.post(
      '/test-limit',
      createDistributedRateLimiter({
        name: 'shared-test',
        windowMs: 60_000,
        max: 3,
        message: 'Shared limit exceeded',
        kvExecutor: sharedKvExecutor,
      }),
      (_req, res) => res.json({ ok: true })
    );

    expect((await request(instanceA).post('/test-limit')).status).toBe(200);
    expect((await request(instanceB).post('/test-limit')).status).toBe(200);
    expect((await request(instanceA).post('/test-limit')).status).toBe(200);
    const blocked = await request(instanceB).post('/test-limit');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeTruthy();

    // Enforce live login + password-reset brute-force throttling on Express app
    process.env.ENABLE_RATE_LIMIT_IN_TEST = '1';
    let loginHit429 = false;
    for (let i = 0; i < 22; i += 1) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'missing@oakridge.ac.ke', password: 'WrongPassword123!' });
      if (res.status === 429) {
        loginHit429 = true;
        expect(res.headers['retry-after']).toBeTruthy();
        break;
      }
    }
    expect(loginHit429).toBe(true);

    let resetHit429 = false;
    for (let i = 0; i < 12; i += 1) {
      const res = await request(app)
        .post('/api/auth/forgot-password/request')
        .send({ phone: '+254700000001' });
      if (res.status === 429) {
        resetHit429 = true;
        break;
      }
    }
    expect(resetHit429).toBe(true);
  });

  it('hardens M-Pesa Daraja webhook: fail-closed in prod without MPESA_ALLOWED_IPS, blocks non-allowlisted IPs & wrong ShortCodes, validates schema, and masks MSISDN', async () => {
    const cfgRes = await adminClient.put('/api/finance/mpesa/config').send({
      enabled: true,
      environment: 'sandbox',
      paybillNumber: '522533',
      accountName: 'Oakridge Fees',
      accountReferenceFormat: 'ADM-CODE',
      regenerateSecret: true,
    });
    expect(cfgRes.status).toBe(200);
    const secret = String(cfgRes.body.webhookCallbackUrl).split('/').pop()!;

    const enrollRes = await adminClient.post('/api/students/enroll').send({
      fullName: 'Kibet Webhook',
      dateOfBirth: '2013-08-20',
      gender: 'Male',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Sarah Kibet',
      guardianPhone: '+254712345678',
    });
    expect(enrollRes.status).toBe(201);
    const studentCode = enrollRes.body.student.studentCode;

    // 1. Fail closed in production when MPESA_ALLOWED_IPS is unset
    process.env.NODE_ENV = 'production';
    delete process.env.MPESA_ALLOWED_IPS;
    const unconfiguredProd = await request(app)
      .post(`/api/mpesa/c2b-callback/${secret}`)
      .send({
        BusinessShortCode: '522533',
        TransID: 'TXN_UNSET_IP',
        TransAmount: 1000,
        BillRefNumber: studentCode,
        MSISDN: '254712345678',
      });
    expect(unconfiguredProd.status).toBe(503);
    expect(unconfiguredProd.body.code).toBe('MPESA_IPS_NOT_CONFIGURED');

    // 2. Reject spoofed non-allowlisted source IP
    process.env.MPESA_ALLOWED_IPS = '196.201.214.200';
    const nonAllowlistedIp = await request(app)
      .post(`/api/mpesa/c2b-callback/${secret}`)
      .set('X-Forwarded-For', '198.51.100.44')
      .send({
        BusinessShortCode: '522533',
        TransID: 'TXN_BAD_IP',
        TransAmount: 1000,
        BillRefNumber: studentCode,
        MSISDN: '254712345678',
      });
    expect(nonAllowlistedIp.status).toBe(403);

    // 3. Allowlisted IP with mismatched Paybill ShortCode -> rejected 403
    const badShortCode = await request(app)
      .post(`/api/mpesa/c2b-callback/${secret}`)
      .set('X-Forwarded-For', '196.201.214.200')
      .send({
        BusinessShortCode: '999999',
        TransID: 'TXN_BAD_SC',
        TransAmount: 1000,
        BillRefNumber: studentCode,
        MSISDN: '254712345678',
      });
    expect(badShortCode.status).toBe(403);

    // 4. Negative amount rejected by Zod schema (400)
    const negativeAmt = await request(app)
      .post(`/api/mpesa/c2b-callback/${secret}`)
      .set('X-Forwarded-For', '196.201.214.200')
      .send({
        BusinessShortCode: '522533',
        TransID: 'TXN_NEG',
        TransAmount: -500,
        BillRefNumber: studentCode,
        MSISDN: '254712345678',
      });
    expect(negativeAmt.status).toBe(400);

    // 5. Valid allowlisted webhook credits invoice cleanly and masks stored MSISDN PII
    const okHook = await request(app)
      .post(`/api/mpesa/c2b-callback/${secret}`)
      .set('X-Forwarded-For', '196.201.214.200')
      .send({
        BusinessShortCode: '522533',
        TransID: 'MPESA_OK_555',
        TransAmount: 3000,
        BillRefNumber: studentCode,
        MSISDN: '254712345678',
      });
    expect(okHook.status).toBe(200);
    expect(okHook.body).toEqual({ ResultCode: 0, ResultDesc: 'Accepted' });

    process.env.NODE_ENV = 'test';
    const ws = await adminClient.get('/api/workspace');
    expect(ws.status).toBe(200);
    const savedTxn = ws.body.mpesaTransactions.find(
      (m: { mpesaReceipt: string }) => m.mpesaReceipt === 'MPESA_OK_555'
    );
    expect(savedTxn).toBeTruthy();
    expect(savedTxn.msisdn).not.toBe('254712345678');
    expect(savedTxn.msisdn).toContain('****');
  });

  it('encrypts sensitive PII fields at rest with AES-256-GCM, fails closed in prod without key, and supports key rotation', async () => {
    expect(() => assertProductionEncryptionKey({ NODE_ENV: 'production' })).toThrow(/FIELD_ENCRYPTION_KEY/);
    expect(() =>
      assertProductionEncryptionKey({ NODE_ENV: 'production', FIELD_ENCRYPTION_KEY: 'too-short' })
    ).toThrow(/FIELD_ENCRYPTION_KEY/);

    const keyA = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const keyB = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

    const envA: NodeJS.ProcessEnv = { NODE_ENV: 'production', FIELD_ENCRYPTION_KEY: keyA };
    assertProductionEncryptionKey(envA);

    const sampleSnap = await devClient.get('/api/dev/database/export');
    expect(sampleSnap.status).toBe(200);
    const dbState = JSON.parse(
      JSON.stringify({
        tenants: [
          {
            id: 't1',
            name: 'Test',
            teachers: [
              {
                id: 'tc1',
                name: 'Jane Doe',
                email: 'jane@school.ac.ke',
                phone: '+254700111222',
                department: 'STEM',
                subjects: ['Math'],
              },
            ],
            nonTeachingStaff: [
              {
                id: 'nts1',
                name: 'John Guard',
                role: 'Security',
                department: 'Security',
                phone: '+254700333444',
                email: 'guard@school.ac.ke',
              },
            ],
          },
        ],
        students: [
          {
            id: 's1',
            tenantId: 't1',
            studentCode: 'TST-01',
            upi: 'KEN-UPI-SECRET-99',
            fullName: 'Minor Child',
            grade: 'Grade 6',
            section: 'A',
            guardianName: 'Mary Guardian',
            guardianPhone: '+254799887766',
            guardianEmail: 'mary@guardian.co.ke',
            gender: 'Female',
            dateOfBirth: '2014-05-12',
            enrolledAt: '2026-01-10',
            status: 'Active',
          },
        ],
        payrollEntries: [
          {
            id: 'p1',
            tenantId: 't1',
            payPeriod: '2026-10',
            staffName: 'Classified Bursar Name',
            designation: 'Senior Bursar',
          },
        ],
        mpesaTransactions: [{ id: 'm1', tenantId: 't1', msisdn: '254711223344' }],
      })
    );

    const encryptedState = encryptSensitiveStateForStorage(dbState, envA);
    const serialized = JSON.stringify(encryptedState);
    expect(serialized).not.toContain('KEN-UPI-SECRET-99');
    expect(serialized).not.toContain('2014-05-12');
    expect(serialized).not.toContain('+254799887766');
    expect(serialized).not.toContain('Classified Bursar Name');
    expect(serialized).not.toContain('guard@school.ac.ke');
    expect(isEncryptedFieldValue(encryptedState.students[0].upi)).toBe(true);
    expect(isEncryptedFieldValue(encryptedState.students[0].dateOfBirth)).toBe(true);
    expect(isEncryptedFieldValue(encryptedState.payrollEntries[0].staffName)).toBe(true);

    // Key rotation: Key B active, Key A in FIELD_ENCRYPTION_PREVIOUS_KEYS
    const envRotated: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      FIELD_ENCRYPTION_KEY: keyB,
      FIELD_ENCRYPTION_PREVIOUS_KEYS: keyA,
    };
    const decryptedState = decryptSensitiveStateFromStorage(encryptedState, envRotated);
    expect(decryptedState.students[0].upi).toBe('KEN-UPI-SECRET-99');
    expect(decryptedState.students[0].dateOfBirth).toBe('2014-05-12');
    expect(decryptedState.payrollEntries[0].staffName).toBe('Classified Bursar Name');
    expect(decryptedState.tenants[0].nonTeachingStaff[0].email).toBe('guard@school.ac.ke');

    // Wrong key without previous key fails closed
    const cipherVal = encryptFieldValue('Secret Student Record', envA);
    expect(() =>
      decryptFieldValue(cipherVal, { NODE_ENV: 'production', FIELD_ENCRYPTION_KEY: keyB })
    ).toThrow(/Unable to decrypt/);
  });

  it('blocks mass-assignment fields, enforces server-side approver identity, resists forged CORS host headers, and emits security headers & safe sw.js', async () => {
    // 1. Mass-assignment on staff creation & enrollment & expenses
    const massStaff = await adminClient
      .post('/api/auth/users')
      .set('x-tenant-id', tenantId)
      .send({
        fullName: 'Attacker User',
        email: 'attacker@oakridge.ac.ke',
        role: 'Teacher',
        isAdmin: true,
      });
    expect(massStaff.status).toBe(400);

    const massEnroll = await adminClient.post('/api/students/enroll').send({
      fullName: 'Injected Learner',
      dateOfBirth: '2014-03-02',
      gender: 'Female',
      grade: 'Grade 6',
      section: 'A',
      guardianName: 'Guardian',
      guardianPhone: '+254712340088',
      tenantId: 'tenant-other-school',
    });
    expect(massEnroll.status).toBe(400);

    const massExpenseVoided = await adminClient.post('/api/finance/expenses').send({
      title: 'Voided Injection',
      category: 'Utilities & Bills',
      vendor: 'Fake Vendor',
      amount: 50000,
      paymentMethod: 'Bank Transfer',
      voided: true,
    });
    expect(massExpenseVoided.status).toBe(400);

    const massExpenseStatus = await adminClient.post('/api/finance/expenses').send({
      title: 'Self Approved Fraud',
      category: 'Utilities & Bills',
      vendor: 'Fake Vendor',
      amount: 50000,
      paymentMethod: 'Bank Transfer',
      status: 'Approved',
    });
    expect(massExpenseStatus.status).toBe(201);
    expect(massExpenseStatus.body.expense.status).toBe('Pending Approval');

    // 2. Spoofed Origin + X-Forwarded-Host must not bypass CORS
    const forgedCors = await request(app)
      .get('/api/health')
      .set('Origin', 'https://evil-phish.example')
      .set('X-Forwarded-Host', 'evil-phish.example');
    expect(forgedCors.status).toBe(403);

    // 3. Budget approval ignores client-spoofed approvedBy and records authenticated user fullName
    const bursar = await provisionUserAndLogin({
      fullName: 'Budget Maker',
      email: 'maker.bursar@oakridge.ac.ke',
      role: 'Bursar',
    });
    const approver = await provisionUserAndLogin({
      fullName: 'Genuine Approver',
      email: 'genuine.approver@oakridge.ac.ke',
      role: 'Budget Approver',
    });
    const budgetCreate = await bursar.post('/api/finance/budgets').send({
      category: 'ICT & Lab Hardware',
      fiscalYear: '2026-2027',
      term: 'Term 1',
      allocatedAmount: 150000,
    });
    expect(budgetCreate.status).toBe(200);
    const approveRes = await approver.patch('/api/finance/budgets/approval').send({
      budgetId: budgetCreate.body.budget.id,
      status: 'Approved',
      approvedBy: 'Spoofed Principal Name',
    });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.budget.approvedBy).toBe('Genuine Approver');

    // 4. Security headers & Cache-Control: no-store on private API routes
    const wsHeaders = await adminClient.get('/api/workspace');
    expect(wsHeaders.status).toBe(200);
    expect(wsHeaders.headers['x-content-type-options']).toBe('nosniff');
    expect(wsHeaders.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(wsHeaders.headers['permissions-policy']).toContain('camera=()');
    expect(wsHeaders.headers['cache-control']).toContain('no-store');

    // 5. Verify sw.js never caches /api/* and _headers / vercel.json ship strict directives
    const swContent = fs.readFileSync(path.resolve(process.cwd(), 'public', 'sw.js'), 'utf8');
    expect(swContent).toContain("url.pathname.startsWith('/api/')");
    expect(swContent).toContain('caches.delete');

    const headersFile = fs.readFileSync(path.resolve(process.cwd(), 'public', '_headers'), 'utf8');
    expect(headersFile).toContain('Strict-Transport-Security');
    expect(headersFile).toContain('Content-Security-Policy');
    expect(headersFile).toContain('no-store');
  });
});
