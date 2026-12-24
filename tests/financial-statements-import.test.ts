import ExcelJS from 'exceljs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

describe('Financial Statements Trial Balance Excel/CSV import', () => {
  let tenantId = '';
  let adminClient: TestSessionClient;
  let fyId = '';
  let fundId = '';

  beforeAll(async () => {
    await store.ensureInitialized();
  });

  beforeEach(async () => {
    const { devCredentials } = await store.resetForTests({ empty: false });
    const tenant = store.listTenants()[0];
    tenantId = tenant.id;
    store.setTenantAccrualStatementsEnabled(tenantId, true, {
      id: 'sys',
      fullName: 'Platform Test',
      email: 'dev@platform.test',
      role: 'Developer',
    });

    const adminCred = devCredentials.find((c) => c.role === 'Admin')!;
    const { client, res } = await loginAs(app, adminCred.email, adminCred.password, 'AdminImport2026!');
    expect(res.status).toBe(200);
    adminClient = client;

    await adminClient.post('/api/finance/statements/seed-sample').set('x-tenant-id', tenantId).send({});
    const bundle = await adminClient.get('/api/finance/statements').set('x-tenant-id', tenantId);
    fyId = bundle.body.financialYears[0].id;
    fundId = bundle.body.fundAccounts[0].id;
  });

  it('previews and commits valid CSV rows idempotently without duplicating on re-import', async () => {
    const csvText = [
      'AccountCode,Description,Category,NoteRef,OriginalBudget,Debit,Credit,ComparativeAmount,CapitationPct,Commitment',
      '5220,Lab Reagents Import,expense,3,50000,45000,0,40000,0,2000',
      '4220,Donation Grant Import,revenue,1,0,0,45000,0,0,0',
    ].join('\n');

    const preview = await adminClient
      .post('/api/finance/statements/trial-balance/import')
      .set('x-tenant-id', tenantId)
      .send({ financialYearId: fyId, defaultFundAccountId: fundId, mode: 'preview', csvText });
    expect(preview.status).toBe(200);
    expect(preview.body.validCount).toBe(2);
    expect(preview.body.errorCount).toBe(0);

    const firstCommit = await adminClient
      .post('/api/finance/statements/trial-balance/import')
      .set('x-tenant-id', tenantId)
      .send({ financialYearId: fyId, defaultFundAccountId: fundId, mode: 'commit', csvText });
    expect(firstCommit.status).toBe(200);
    expect(firstCommit.body.inserted).toBe(2);
    expect(firstCommit.body.updated).toBe(0);

    // Second identical import updates instead of duplicating
    const secondCommit = await adminClient
      .post('/api/finance/statements/trial-balance/import')
      .set('x-tenant-id', tenantId)
      .send({ financialYearId: fyId, defaultFundAccountId: fundId, mode: 'commit', csvText });
    expect(secondCommit.status).toBe(200);
    expect(secondCommit.body.inserted).toBe(0);
    expect(secondCommit.body.updated).toBe(2);
  });

  it('reports row-level validation errors for invalid category and missing description', async () => {
    const csvText = [
      'AccountCode,Description,Category,Debit,Credit',
      '5001,,expense,1000,0',
      '5002,Bad Category Row,not_a_category,1000,0',
      '5003,Valid Row,expense,500,0',
    ].join('\n');

    const res = await adminClient
      .post('/api/finance/statements/trial-balance/import')
      .set('x-tenant-id', tenantId)
      .send({ financialYearId: fyId, defaultFundAccountId: fundId, mode: 'preview', csvText });
    expect(res.status).toBe(200);
    expect(res.body.validCount).toBe(1);
    expect(res.body.errorCount).toBeGreaterThanOrEqual(2);
  });

  it('parses valid .xlsx uploads and rejects disguised HTML payloads', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Trial Balance');
    ws.addRow(['AccountCode', 'Description', 'Category', 'Debit', 'Credit']);
    ws.addRow(['5330', 'XLSX Maintenance Line', 'expense', 12000, 0]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const okRes = await adminClient
      .post('/api/finance/statements/trial-balance/import')
      .set('x-tenant-id', tenantId)
      .send({
        financialYearId: fyId,
        defaultFundAccountId: fundId,
        mode: 'commit',
        fileBase64: buf.toString('base64'),
      });
    expect(okRes.status).toBe(200);
    expect(okRes.body.inserted).toBe(1);

    // Reject HTML disguised as CSV
    const htmlRes = await adminClient
      .post('/api/finance/statements/trial-balance/import')
      .set('x-tenant-id', tenantId)
      .send({
        financialYearId: fyId,
        defaultFundAccountId: fundId,
        mode: 'preview',
        csvText: '<html><script>alert(1)</script></html>',
      });
    expect(htmlRes.status).toBe(400);
  });
});
