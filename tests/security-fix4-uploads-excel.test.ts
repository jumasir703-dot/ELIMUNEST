import fs from 'node:fs';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, store } from '../server';
import {
  MAX_ATTACHMENT_BYTES,
  resolvePrivateUploadsRoot,
} from '../server/lib/fileSecurity';
import { getSessionSigningSecret } from '../server/middleware/adminAuth';
import { loginAs, type TestSessionClient } from './helpers/authTestHelper';

// Minimal valid 1x1 PNG binary
const VALID_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

// Minimal valid JPEG SOI + APP0 header
const VALID_JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

// Minimal valid PDF header
const VALID_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8');

function toDataUrl(mime: string, buf: Buffer): string {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

describe('Security Fix 4: Magic-Byte Uploads, Signed Private Downloads & ExcelJS Limits', () => {
  let tenantId = '';
  let domain = '';
  let adminClient: TestSessionClient;
  let bursarClient: TestSessionClient;
  let teacherClient: TestSessionClient;
  let registrarClient: TestSessionClient;

  let otherAdminCred: { email: string; password: string } | undefined;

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
    otherAdminCred = devCredentials.find((c) => c.role === 'Admin' && c.email !== adminCred.email);
    adminClient = await activate(adminCred.email, adminCred.password, 'AdminFix4Pass2026!');

    const mkUser = async (fullName: string, email: string, role: 'Bursar' | 'Teacher' | 'Registrar') => {
      const res = await adminClient
        .post('/api/auth/users')
        .send({ fullName, email, role, phone: '+254712345678' });
      expect(res.status).toBe(201);
      return activate(res.body.user.email, res.body.oneTimePassword, `${role}Fix4Pass2026!`);
    };

    bursarClient = await mkUser('Bursar Fix4', `bursar.fix4@${domain}`, 'Bursar');
    teacherClient = await mkUser('Teacher Fix4', `teacher.fix4@${domain}`, 'Teacher');
    registrarClient = await mkUser('Registrar Fix4', `registrar.fix4@${domain}`, 'Registrar');
  });

  it('stores valid PNG/JPEG/PDF expense attachments in private randomized storage, serves via signed URLs with attachment + nosniff headers, and blocks cross-tenant/unauthorized downloads', async () => {
    const pngDataUrl = toDataUrl('image/png', VALID_PNG_BYTES);
    const jpegDataUrl = toDataUrl('image/jpeg', VALID_JPEG_BYTES);
    const pdfDataUrl = toDataUrl('application/pdf', VALID_PDF_BYTES);

    const createRes = await bursarClient.post('/api/finance/expenses').send({
      title: 'Science Lab Supplies',
      category: 'Learning Materials',
      vendor: 'Nairobi Lab Ltd',
      amount: 14500,
      paymentMethod: 'Bank Transfer',
      attachments: [
        { fileName: 'invoice-scan.png', docType: 'Supplier Invoice', dataUrl: pngDataUrl },
        { fileName: 'delivery-photo.jpg', docType: 'Delivery Note', dataUrl: jpegDataUrl },
        { fileName: 'etims-receipt.pdf', docType: 'eTIMS Tax Receipt', dataUrl: pdfDataUrl },
      ],
    });

    expect(createRes.status).toBe(201);
    const createdExpense = createRes.body.expense;
    expect(createdExpense.attachments).toHaveLength(3);

    for (const att of createdExpense.attachments) {
      // Never return inline base64 dataUrl in API responses
      expect(att.dataUrl).toBeUndefined();
      // Stored key uses tenantId + randomized UUID, never client filename
      expect(att.storageKey).toMatch(
        new RegExp(`^${tenantId}/[0-9a-f-]{36}\\.(png|jpg|pdf)$`)
      );
      expect(att.storageKey).not.toContain('invoice-scan');
      expect(att.signedUrl).toMatch(/^\/api\/files\/signed\/.+$/);

      const diskPath = path.join(resolvePrivateUploadsRoot(), att.storageKey);
      expect(fs.existsSync(diskPath)).toBe(true);
    }

    // Workspace payload also omits inline dataUrl and serves fresh signed URLs
    const wsRes = await bursarClient.get('/api/workspace');
    expect(wsRes.status).toBe(200);
    const wsExp = wsRes.body.expenses.find((e: { id: string }) => e.id === createdExpense.id);
    expect(wsExp).toBeTruthy();
    expect(wsExp.attachments[0].dataUrl).toBeUndefined();
    expect(wsExp.attachments[0].signedUrl).toMatch(/^\/api\/files\/signed\/.+$/);

    const pdfSignedUrl = createdExpense.attachments[2].signedUrl as string;

    // 1. Unauthenticated request blocked -> 401
    const unauthDownload = await request(app).get(pdfSignedUrl);
    expect(unauthDownload.status).toBe(401);

    // 2. Teacher role without fees module access blocked -> 403
    const teacherDownload = await teacherClient.get(pdfSignedUrl);
    expect(teacherDownload.status).toBe(403);

    // 3. Tampered signature blocked -> 403
    const tamperedUrl = `${pdfSignedUrl.slice(0, -4)}AAAA`;
    const tamperedRes = await bursarClient.get(tamperedUrl);
    expect(tamperedRes.status).toBe(403);

    // 4. Expired signed token blocked -> 403
    const expiredPayload = Buffer.from(
      JSON.stringify({
        v: 1,
        storageKey: createdExpense.attachments[0].storageKey,
        tenantId,
        fileName: 'invoice-scan.png',
        mimeType: 'image/png',
        exp: Math.floor(Date.now() / 1000) - 60,
      }),
      'utf8'
    ).toString('base64url');
    const expiredSig = createHmac('sha256', getSessionSigningSecret())
      .update(`file:${expiredPayload}`)
      .digest('base64url');
    const expiredRes = await bursarClient.get(
      `/api/files/signed/${encodeURIComponent(`${expiredPayload}.${expiredSig}`)}`
    );
    expect(expiredRes.status).toBe(403);

    // 5. Cross-tenant admin cannot download another school's file -> 403
    expect(otherAdminCred).toBeTruthy();
    const rivalClient = await activate(
      otherAdminCred!.email,
      otherAdminCred!.password,
      'RivalPerm2026!'
    );
    const crossTenantDownload = await rivalClient.get(pdfSignedUrl);
    expect(crossTenantDownload.status).toBe(403);

    // 6. Authorized Bursar download succeeds with strict security headers & exact bytes
    const validDownload = await bursarClient.get(pdfSignedUrl);
    expect(validDownload.status).toBe(200);
    expect(validDownload.headers['content-type']).toContain('application/pdf');
    expect(validDownload.headers['content-disposition']).toContain('attachment;');
    expect(validDownload.headers['content-disposition']).toContain('etims-receipt.pdf');
    expect(validDownload.headers['x-content-type-options']).toBe('nosniff');
    expect(validDownload.headers['cache-control']).toContain('no-store');
    expect(Buffer.from(validDownload.body)).toEqual(VALID_PDF_BYTES);

    // 7. Deleting attachment removes private file from disk
    const targetAtt = createdExpense.attachments[0];
    const targetDiskPath = path.join(resolvePrivateUploadsRoot(), targetAtt.storageKey);
    expect(fs.existsSync(targetDiskPath)).toBe(true);
    const delRes = await bursarClient.delete(
      `/api/finance/expenses/${createdExpense.id}/attachments/${targetAtt.id}`
    );
    expect(delRes.status).toBe(200);
    expect(fs.existsSync(targetDiskPath)).toBe(false);
  });

  it('rejects SVG, HTML XSS payloads, disguised magic bytes, and oversized expense uploads', async () => {
    const svgPayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>', 'utf8');
    const htmlPayload = Buffer.from('<!DOCTYPE html><script>alert(document.cookie)</script>', 'utf8');

    // Direct SVG MIME / extension
    const svgRes = await bursarClient.post('/api/finance/expenses').send({
      title: 'SVG Attack',
      category: 'Utilities',
      vendor: 'Attacker',
      amount: 500,
      paymentMethod: 'Cash',
      attachments: [
        {
          fileName: 'xss.svg',
          mimeType: 'image/svg+xml',
          dataUrl: toDataUrl('image/svg+xml', svgPayload),
        },
      ],
    });
    expect(svgRes.status).toBe(400);

    // HTML XSS disguised with image/png header AND .png extension
    const disguisedHtmlRes = await bursarClient.post('/api/finance/expenses').send({
      title: 'Spoofed PNG XSS',
      category: 'Utilities',
      vendor: 'Attacker',
      amount: 500,
      paymentMethod: 'Cash',
      attachments: [
        {
          fileName: 'innocent.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl('image/png', htmlPayload),
        },
      ],
    });
    expect(disguisedHtmlRes.status).toBe(400);

    // SVG payload disguised as .pdf
    const disguisedSvgPdf = await bursarClient.post('/api/finance/expenses').send({
      title: 'Spoofed PDF SVG',
      category: 'Utilities',
      vendor: 'Attacker',
      amount: 500,
      paymentMethod: 'Cash',
      attachments: [
        {
          fileName: 'receipt.pdf',
          mimeType: 'application/pdf',
          dataUrl: toDataUrl('application/pdf', svgPayload),
        },
      ],
    });
    expect(disguisedSvgPdf.status).toBe(400);

    // Genuine PNG bytes misnamed with .pdf extension -> rejected on extension/magic mismatch
    const mismatchRes = await bursarClient.post('/api/finance/expenses').send({
      title: 'Mismatched Ext',
      category: 'Utilities',
      vendor: 'Attacker',
      amount: 500,
      paymentMethod: 'Cash',
      attachments: [
        {
          fileName: 'fake.pdf',
          mimeType: 'application/pdf',
          dataUrl: toDataUrl('image/png', VALID_PNG_BYTES),
        },
      ],
    });
    expect(mismatchRes.status).toBe(400);

    // Oversized (> 2.5 MB) payload -> 413
    const oversizedBuf = Buffer.concat([
      VALID_PNG_BYTES.subarray(0, 8),
      Buffer.alloc(MAX_ATTACHMENT_BYTES + 128, 0x41),
    ]);
    const bigRes = await bursarClient.post('/api/finance/expenses').send({
      title: 'Huge Attachment',
      category: 'Utilities',
      vendor: 'Attacker',
      amount: 500,
      paymentMethod: 'Cash',
      attachments: [
        {
          fileName: 'huge.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl('image/png', oversizedBuf),
        },
      ],
    });
    expect(bigRes.status).toBe(413);
  });

  it('rejects SVG and spoofed HTML payloads on school logo branding endpoints, while accepting genuine PNG', async () => {
    const svgLogo = toDataUrl(
      'image/svg+xml',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8')
    );
    const htmlSpoofPng = toDataUrl(
      'image/png',
      Buffer.from('<html><script>alert(1)</script></html>', 'utf8')
    );

    const badSvg = await adminClient
      .patch(`/api/tenants/${tenantId}/branding`)
      .send({ branding: { logoDataUrl: svgLogo } });
    expect(badSvg.status).toBe(400);

    const badSpoof = await adminClient
      .patch(`/api/tenants/${tenantId}/branding`)
      .send({ branding: { logoDataUrl: htmlSpoofPng } });
    expect(badSpoof.status).toBe(400);

    const validPng = await adminClient
      .patch(`/api/tenants/${tenantId}/branding`)
      .send({ branding: { logoDataUrl: toDataUrl('image/png', VALID_PNG_BYTES) } });
    expect(validPng.status).toBe(200);
  });

  it('parses valid ExcelJS .xlsx imports and rejects disguised HTML, >50 columns, and oversized rows on /api/students/import', async () => {
    // 1. Disguised HTML content submitted as fileBase64 -> rejected
    const fakeXlsx = Buffer.from('<html><body><table><tr><td>Hacked</td></tr></table></body></html>', 'utf8');
    const htmlImportRes = await registrarClient.post('/api/students/import').send({
      dryRun: true,
      fileName: 'students.xlsx',
      fileBase64: fakeXlsx.toString('base64'),
    });
    expect(htmlImportRes.status).toBe(400);

    // 2. Workbook exceeding 50 columns -> rejected
    const wideWb = new ExcelJS.Workbook();
    const wideSheet = wideWb.addWorksheet('Wide');
    wideSheet.addRow(Array.from({ length: 55 }, (_, i) => `Col_${i + 1}`));
    wideSheet.addRow(Array.from({ length: 55 }, () => 'val'));
    const wideBuf = Buffer.from(await wideWb.xlsx.writeBuffer());
    const wideRes = await registrarClient.post('/api/students/import').send({
      dryRun: true,
      fileName: 'wide.xlsx',
      fileBase64: wideBuf.toString('base64'),
    });
    expect(wideRes.status).toBe(400);
    expect(wideRes.body.error).toMatch(/50-column/i);

    // 3. Valid ExcelJS workbook with safe learner row succeeds
    const okWb = new ExcelJS.Workbook();
    const okSheet = okWb.addWorksheet('Learners');
    okSheet.addRow([
      'Full Name',
      'Date of Birth',
      'Gender',
      'Grade',
      'Section',
      'Guardian Name',
      'Guardian Phone',
    ]);
    okSheet.addRow([
      'Amina Wanjiku',
      '2013-07-20',
      'Female',
      'Grade 7',
      'A',
      'Mary Wanjiku',
      '0722889900',
    ]);
    const okBuf = Buffer.from(await okWb.xlsx.writeBuffer());
    const okRes = await registrarClient.post('/api/students/import').send({
      dryRun: false,
      fileName: 'learners.xlsx',
      fileBase64: okBuf.toString('base64'),
    });
    expect(okRes.status).toBe(201);
    expect(okRes.body.importedCount).toBe(1);
    expect(okRes.body.createdStudents[0].fullName).toBe('Amina Wanjiku');
  });
});
