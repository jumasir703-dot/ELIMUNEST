import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import {
  createUserSessionToken,
  hashPasswordSync,
  resolveDeveloperBootstrapPassword,
} from '../server/middleware/adminAuth';
import {
  readSnapshotsFromDirectory,
  writeSnapshotsToDirectory,
} from '../server/lib/databasePartitions';
import { createEmptyDatabase, createSeedDatabase } from '../server/seed';
import { buildStRaphaelSeedData, upgradeExistingStRaphaelIfNeeded } from '../server/seedStRaphael';
import { distributeStRaphaelIntoThreeTenantsIfNeeded } from '../server/seedThreeTenants';
import { distributeIntoTwelveSchoolsIfNeeded } from '../server/seedTwelveTenants';
import { migrateFlagLegacySeedAccounts } from '../server/store';
import { DEFAULT_ROLE_MODULES, KENYAN_CBC_GRADES } from '../src/shared/types';
import { loginAs, TestSessionClient } from './helpers/authTestHelper';

describe('Security Fix 2: No Hardcoded Passwords, Prod Seed/Snapshot Guards, Legacy Migration & First-Run Setup', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalDevPass = process.env.DEVELOPER_BOOTSTRAP_PASSWORD;
  const originalSetupToken = process.env.FIRST_RUN_SETUP_TOKEN;

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalDevPass === undefined) delete process.env.DEVELOPER_BOOTSTRAP_PASSWORD;
    else process.env.DEVELOPER_BOOTSTRAP_PASSWORD = originalDevPass;
    if (originalSetupToken === undefined) delete process.env.FIRST_RUN_SETUP_TOKEN;
    else process.env.FIRST_RUN_SETUP_TOKEN = originalSetupToken;
  });

  it('throws if any seeder or bundled snapshot loader is called when NODE_ENV=production', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'elimunest-prod-guard-'));
    try {
      const { state } = await createSeedDatabase({ empty: false, includeLargeTenants: false });
      writeSnapshotsToDirectory(state, tmpDir);

      process.env.NODE_ENV = 'production';
      delete process.env.DEVELOPER_BOOTSTRAP_PASSWORD;

      expect(resolveDeveloperBootstrapPassword()).toBeNull();
      await expect(createSeedDatabase({ empty: false })).rejects.toThrow(/NODE_ENV=production/i);
      expect(() => readSnapshotsFromDirectory(tmpDir)).toThrow(/NODE_ENV=production/i);
      expect(() => store.hydrateDevSnapshotsForTesting(tmpDir)).toThrow(/NODE_ENV=production/i);

      await expect(
        buildStRaphaelSeedData({
          periodTimes: {},
          statutorySchedules: [],
          computeStatutoryDeductions: () => ({
            paye: 0,
            nssf: 0,
            shif: 0,
            housingLevy: 0,
            employerNssf: 0,
            employerHousingLevy: 0,
            employerNita: 0,
            scheduleId: 's1',
          }),
          hashWebhook: (s) => s,
          webhookSecret: 'test',
        })
      ).rejects.toThrow(/NODE_ENV=production/i);

      expect(() =>
        upgradeExistingStRaphaelIfNeeded(createEmptyDatabase(), {
          statutorySchedules: [],
          computeStatutoryDeductions: () => ({
            paye: 0,
            nssf: 0,
            shif: 0,
            housingLevy: 0,
            employerNssf: 0,
            employerHousingLevy: 0,
            employerNita: 0,
            scheduleId: 's1',
          }),
        })
      ).toThrow(/NODE_ENV=production/i);

      expect(() =>
        distributeStRaphaelIntoThreeTenantsIfNeeded(createEmptyDatabase(), {
          periodTimes: {},
          statutorySchedules: [],
          computeStatutoryDeductions: () => ({
            paye: 0,
            nssf: 0,
            shif: 0,
            housingLevy: 0,
            employerNssf: 0,
            employerHousingLevy: 0,
            employerNita: 0,
            scheduleId: 's1',
          }),
          hashWebhook: (s) => s,
        })
      ).toThrow(/NODE_ENV=production/i);

      expect(() =>
        distributeIntoTwelveSchoolsIfNeeded(createEmptyDatabase(), {
          periodTimes: {},
          statutorySchedules: [],
          computeStatutoryDeductions: () => ({
            paye: 0,
            nssf: 0,
            shif: 0,
            housingLevy: 0,
            employerNssf: 0,
            employerHousingLevy: 0,
            employerNita: 0,
            scheduleId: 's1',
          }),
          hashWebhook: (s) => s,
        })
      ).toThrow(/NODE_ENV=production/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('migrates legacy snapshot accounts to mustChangePassword=true, invalidates old sessions, and enforces password rotation', async () => {
    await store.resetForTests({ empty: true });

    const legacyState = createEmptyDatabase();
    legacyState.securityMigrations = { flaggedSeedAccountsV1: false };
    legacyState.tenants.push({
      id: 'tenant-oakridge',
      name: 'Oakridge Preparatory Academy',
      slug: 'oakridge-prep',
      emailDomain: 'oakridge.ac.ke',
      curriculum: 'Kenyan CBC',
      academicYear: '2026–2027',
      currentTerm: 'Term 1',
      currency: 'KES',
      plan: 'Premium',
      status: 'Active',
      learnerCap: 2500,
      location: 'Nairobi, KE',
      contactEmail: 'info@oakridge.ac.ke',
      contactPhone: '+254 712 408 100',
      grades: [...KENYAN_CBC_GRADES],
      sections: ['A'],
      subjects: ['Mathematics'],
      rooms: ['Room 101'],
      teachers: [],
      createdAt: '2025-08-12T09:00:00Z',
    });

    const legacyAdmin = {
      id: 'usr-oak-admin',
      tenantId: 'tenant-oakridge',
      fullName: 'Dr. Helena Vance',
      email: 'helena.vance@oakridge.ac.ke',
      phone: '+254 712 408 100',
      role: 'Admin' as const,
      passwordHash: hashPasswordSync('OldSnapshotPass2026!'),
      status: 'Active' as const,
      mustChangePassword: false,
      tokenVersion: 0,
      allowedModules: [...DEFAULT_ROLE_MODULES.Admin],
      createdAt: '2025-08-12T09:00:00Z',
    };
    const realRegisteredUser = {
      id: 'usr-real-customer-99',
      tenantId: 'tenant-oakridge',
      fullName: 'Real Teacher',
      email: 'real.teacher@oakridge.ac.ke',
      phone: '+254 712 408 199',
      role: 'Teacher' as const,
      passwordHash: hashPasswordSync('CustomerSecret2026!'),
      status: 'Active' as const,
      mustChangePassword: false,
      tokenVersion: 0,
      allowedModules: [...DEFAULT_ROLE_MODULES.Teacher],
      createdAt: '2026-01-12T09:00:00Z',
    };
    legacyState.users.push(legacyAdmin, realRegisteredUser);

    // Mint a live cookie session BEFORE migration runs
    const preIssued = createUserSessionToken(legacyAdmin);
    legacyState.activeSessions = [
      {
        sid: preIssued.sid,
        userId: legacyAdmin.id,
        tenantId: legacyAdmin.tenantId,
        createdAt: new Date().toISOString(),
        expiresAt: preIssued.expiresAt,
      },
    ];

    // Restoring or migrating the legacy snapshot runs migrateFlagLegacySeedAccounts
    store.restoreDatabaseState({ state: legacyState }, { mode: 'replace' });

    const migratedAdmin = store.getUserById('usr-oak-admin')!;
    const migratedRealUser = store.getUserById('usr-real-customer-99')!;
    expect(migratedAdmin.mustChangePassword).toBe(true);
    expect(migratedRealUser.mustChangePassword).toBe(false);

    // Pre-migration session cookie is immediately rejected (401)
    const staleClient = new TestSessionClient(app);
    staleClient.cookies.elimunest_session = preIssued.token;
    const staleRes = await staleClient.get('/api/workspace');
    expect(staleRes.status).toBe(401);

    // Logging in succeeds ONLY for forcing a password change; workspace access is blocked until rotated
    const helenaLogin = await loginAs(app, 'helena.vance@oakridge.ac.ke', 'OldSnapshotPass2026!');
    expect(helenaLogin.res.status).toBe(200);
    expect(helenaLogin.res.body.user.mustChangePassword).toBe(true);

    const blockedWs = await helenaLogin.client.get('/api/workspace');
    expect(blockedWs.status).toBe(403);
    expect(blockedWs.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

    // After rotating password, workspace works cleanly
    const rotateRes = await helenaLogin.client.post('/api/auth/change-password').send({
      currentPassword: 'OldSnapshotPass2026!',
      newPassword: 'FreshRotatedPassword2026!',
    });
    expect(rotateRes.status).toBe(200);
    expect(rotateRes.body.user.mustChangePassword).toBe(false);
    helenaLogin.client.absorbCookies(rotateRes);

    const allowedWs = await helenaLogin.client.get('/api/workspace');
    expect(allowedWs.status).toBe(200);

    // Migration is idempotent
    expect(migrateFlagLegacySeedAccounts(store.exportDatabaseState().state)).toBe(0);
  });

  it('enforces one-time production admin setup via FIRST_RUN_SETUP_TOKEN and fails closed when unset or already claimed', async () => {
    const empty = createEmptyDatabase();
    empty.tenants.push({
      id: 'tenant-placeholder',
      name: 'Placeholder School',
      slug: 'placeholder-school',
      emailDomain: 'placeholder.ac.ke',
      curriculum: 'Kenyan CBC',
      academicYear: '2026–2027',
      currentTerm: 'Term 1',
      currency: 'KES',
      plan: 'Basic',
      status: 'Active',
      learnerCap: 250,
      location: 'Nairobi, KE',
      contactEmail: 'info@placeholder.ac.ke',
      contactPhone: '+254 700 000 000',
      grades: [...KENYAN_CBC_GRADES],
      sections: ['A'],
      subjects: ['Mathematics'],
      rooms: ['Room 101'],
      teachers: [],
      createdAt: '2026-01-01T00:00:00Z',
    });
    store.restoreDatabaseState({ state: empty }, { mode: 'replace' });
    expect(store.isFirstRunSetupRequired()).toBe(true);

    delete process.env.FIRST_RUN_SETUP_TOKEN;
    const statusMissing = await request(app).get('/api/auth/setup-status');
    expect(statusMissing.status).toBe(200);
    expect(statusMissing.body.setupRequired).toBe(true);
    expect(statusMissing.body.setupTokenConfigured).toBe(false);

    const noEnvSetup = await request(app).post('/api/auth/setup-admin').send({
      setupToken: 'any-long-token-value-1234567890',
      fullName: 'Lead Prod Admin',
      email: 'lead.admin@elimunest.ac.ke',
      password: 'ProdMasterAdmin2026!',
    });
    expect(noEnvSetup.status).toBe(503);

    process.env.FIRST_RUN_SETUP_TOKEN = 'prod-setup-secret-token-0123456789abcdef';
    const wrongTokenRes = await request(app).post('/api/auth/setup-admin').send({
      setupToken: 'wrong-setup-secret-token-0123456789abcd',
      fullName: 'Attacker Admin',
      email: 'attacker@evil.example',
      password: 'AttackerPass2026!',
    });
    expect(wrongTokenRes.status).toBe(403);

    const okRes = await request(app).post('/api/auth/setup-admin').send({
      setupToken: 'prod-setup-secret-token-0123456789abcdef',
      fullName: 'Lead Prod Admin',
      email: 'lead.admin@elimunest.ac.ke',
      password: 'ProdMasterAdmin2026!',
    });
    expect(okRes.status).toBe(201);
    expect(okRes.body.ok).toBe(true);
    expect(okRes.body.user.role).toBe('Developer');
    expect(store.isFirstRunSetupRequired()).toBe(false);

    const replayRes = await request(app).post('/api/auth/setup-admin').send({
      setupToken: 'prod-setup-secret-token-0123456789abcdef',
      fullName: 'Second Admin',
      email: 'second.admin@elimunest.ac.ke',
      password: 'SecondAdminPass2026!',
    });
    expect(replayRes.status).toBe(409);

    const leadLogin = await loginAs(app, 'lead.admin@elimunest.ac.ke', 'ProdMasterAdmin2026!');
    expect(leadLogin.res.status).toBe(200);
    expect(leadLogin.res.body.user.mustChangePassword).toBe(false);

    const devRes = await leadLogin.client.get('/api/dev/tenants');
    expect(devRes.status).toBe(200);
  });
});
