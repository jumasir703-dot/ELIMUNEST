import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, store } from '../server';
import { loginAs, TestSessionClient } from './helpers/authTestHelper';

describe('Developer Portal Account & Tenant Credential Management', () => {
  let devClient: TestSessionClient;

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const devCred = devCredentials.find((c) => c.role === 'Developer')!;
    const login = await loginAs(app, devCred.email, devCred.password, 'DevMasterPass2026!');
    expect(login.res.status).toBe(200);
    devClient = login.client;
  });

  it('onboards a tenant with a custom initial admin password and maintains accounts & password resets', async () => {
    const onboard = await devClient.post('/api/dev/tenants').send({
      name: 'Rift Valley High',
      emailDomain: 'riftvalley.ac.ke',
      adminFullName: 'Joyce Mutai',
      adminEmail: 'joyce.mutai@riftvalley.ac.ke',
      adminPassword: 'RiftAdmin2026!',
    });
    expect(onboard.status).toBe(201);
    expect(onboard.body.adminUser.email).toBe('joyce.mutai@riftvalley.ac.ke');
    expect(onboard.body.adminUser.oneTimePassword).toBe('RiftAdmin2026!');
    expect(onboard.body.adminUser.mustChangePassword).toBe(false);

    const newTenantId = onboard.body.tenant.id;

    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'joyce.mutai@riftvalley.ac.ke', password: 'RiftAdmin2026!' });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.mustChangePassword).toBe(false);

    const listRes = await devClient.get(`/api/dev/tenants/${newTenantId}/users`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.users).toHaveLength(1);

    const addBursar = await devClient.post(`/api/dev/tenants/${newTenantId}/users`).send({
      fullName: 'Bursar Rift',
      email: 'bursar@riftvalley.ac.ke',
      role: 'Bursar',
      password: 'BursarRift2026!',
    });
    expect(addBursar.status).toBe(201);
    expect(addBursar.body.oneTimePassword).toBe('BursarRift2026!');

    const resetRes = await devClient
      .post(`/api/dev/tenants/${newTenantId}/users/${addBursar.body.user.id}/reset-password`)
      .send({ newPassword: 'NewBursarPass2026!' });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.oneTimePassword).toBe('NewBursarPass2026!');

    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'bursar@riftvalley.ac.ke', password: 'BursarRift2026!' });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'bursar@riftvalley.ac.ke', password: 'NewBursarPass2026!' });
    expect(newLogin.status).toBe(200);

    const disableRes = await devClient
      .patch(`/api/dev/tenants/${newTenantId}/users/${addBursar.body.user.id}/status`)
      .send({ status: 'Disabled' });
    expect(disableRes.status).toBe(200);
    expect(disableRes.body.user.status).toBe('Disabled');

    const disabledLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'bursar@riftvalley.ac.ke', password: 'NewBursarPass2026!' });
    expect(disabledLogin.status).toBe(403);
  });

  it('supports creating custom roles, customizing built-in roles, and provisioning staff with custom roles', async () => {
    const onboard = await devClient.post('/api/dev/tenants').send({
      name: 'Savanna View Academy',
      emailDomain: 'savannaview.ac.ke',
      adminFullName: 'Grace Achieng',
      adminEmail: 'grace.achieng@savannaview.ac.ke',
      adminPassword: 'SavannaAdmin2026!',
    });
    expect(onboard.status).toBe(201);
    const tenantId = onboard.body.tenant.id;

    const adminLogin = await loginAs(
      app,
      'grace.achieng@savannaview.ac.ke',
      'SavannaAdmin2026!'
    );
    expect(adminLogin.res.status).toBe(200);
    const adminClient = adminLogin.client;

    const createRole = await adminClient
      .post('/api/auth/roles/custom')
      .set('x-tenant-id', tenantId)
      .send({
        name: 'Deputy Principal',
        baseRole: 'Teacher',
        defaultModules: ['analytics', 'attendance', 'timetable', 'exams'],
        description: 'Academic & discipline supervision',
      });
    expect(createRole.status).toBe(201);
    const customRoleId = createRole.body.customRole.id;
    expect(createRole.body.customRole.name).toBe('Deputy Principal');

    const createStaff = await adminClient
      .post('/api/auth/users')
      .set('x-tenant-id', tenantId)
      .send({
        fullName: 'Peter Kamau',
        email: 'peter.kamau@savannaview.ac.ke',
        role: 'Teacher',
        customRoleId,
      });
    expect(createStaff.status).toBe(201);
    expect(createStaff.body.user.role).toBe('Teacher');
    expect(createStaff.body.user.customRoleId).toBe(customRoleId);
    expect(createStaff.body.user.roleLabel).toBe('Deputy Principal');
    expect(createStaff.body.user.allowedModules).toEqual([
      'analytics',
      'attendance',
      'timetable',
      'exams',
    ]);

    const deleteBlocked = await adminClient
      .delete(`/api/auth/roles/custom/${customRoleId}`)
      .set('x-tenant-id', tenantId);
    expect(deleteBlocked.status).toBe(409);

    const updateRole = await adminClient
      .post('/api/auth/roles/custom')
      .set('x-tenant-id', tenantId)
      .send({
        id: customRoleId,
        name: 'Senior Deputy Principal',
        baseRole: 'Teacher',
        defaultModules: ['analytics', 'attendance', 'timetable', 'exams', 'admissions'],
        syncExistingUsers: true,
      });
    expect(updateRole.status).toBe(200);
    expect(updateRole.body.updatedUsersCount).toBe(1);

    const listUsers = await adminClient.get('/api/auth/users').set('x-tenant-id', tenantId);
    expect(listUsers.status).toBe(200);
    const peter = listUsers.body.users.find(
      (u: { email: string }) => u.email === 'peter.kamau@savannaview.ac.ke'
    );
    expect(peter.roleLabel).toBe('Senior Deputy Principal');
    expect(peter.allowedModules).toContain('admissions');

    const customizeBursar = await adminClient
      .put('/api/auth/roles/builtin/Bursar')
      .set('x-tenant-id', tenantId)
      .send({
        defaultModules: ['analytics', 'fees', 'communications', 'admissions'],
      });
    expect(customizeBursar.status).toBe(200);
    expect(customizeBursar.body.tenant.roleModuleOverrides.Bursar).toContain('admissions');

    const customizeAdmin = await adminClient
      .put('/api/auth/roles/builtin/Admin')
      .set('x-tenant-id', tenantId)
      .send({
        defaultModules: ['analytics'],
      });
    expect(customizeAdmin.status).toBe(200);
    expect(customizeAdmin.body.tenant.roleModuleOverrides.Admin).toContain('settings');

    const tempRole = await adminClient
      .post('/api/auth/roles/custom')
      .set('x-tenant-id', tenantId)
      .send({
        name: 'Temporary Coordinator',
        baseRole: 'Registrar',
        defaultModules: ['analytics', 'admissions'],
      });
    expect(tempRole.status).toBe(201);

    const deleteTemp = await adminClient
      .delete(`/api/auth/roles/custom/${tempRole.body.customRole.id}`)
      .set('x-tenant-id', tenantId);
    expect(deleteTemp.status).toBe(200);
  });
});
