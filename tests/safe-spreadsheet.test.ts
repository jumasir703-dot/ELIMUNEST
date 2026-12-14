import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  MAX_UPLOAD_BYTES,
  SpreadsheetRejectedError,
  parseCsvText,
  parseUploadedWorkbook,
} from '../server/lib/safeSpreadsheet';

function workbookBase64(rows: unknown[][]): string {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Students');
  return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
}

describe('safe spreadsheet parsing', () => {
  it('reads a normal xlsx upload, with or without a data-URL prefix', () => {
    const b64 = workbookBase64([['Name', 'Class'], ['Amina', 'Grade 4']]);
    expect(parseUploadedWorkbook(b64)).toEqual([{ Name: 'Amina', Class: 'Grade 4' }]);
    expect(parseUploadedWorkbook(`data:application/octet-stream;base64,${b64}`)).toHaveLength(1);
  });

  it('reads CSV text', () => {
    expect(parseCsvText('Name,Class\nJuma,Grade 5')).toEqual([{ Name: 'Juma', Class: 'Grade 5' }]);
  });

  it('rejects files that are not real spreadsheets', () => {
    const fake = Buffer.from('<html>not a workbook</html>').toString('base64');
    expect(() => parseUploadedWorkbook(fake)).toThrow(SpreadsheetRejectedError);
  });

  it('rejects oversized uploads before parsing', () => {
    const big = Buffer.alloc(MAX_UPLOAD_BYTES + 1024, 0x50).toString('base64');
    expect(() => parseUploadedWorkbook(big)).toThrow(/too large|larger than/i);
    expect(() => parseCsvText('a'.repeat(2 * 1024 * 1024 + 1))).toThrow(SpreadsheetRejectedError);
  });

  it('strips dangerous header names so they cannot reach application objects', () => {
    const rows = parseCsvText('Name,__proto__,constructor\nAmina,polluted,x');
    expect(rows[0]).toEqual({ Name: 'Amina' });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('caps the number of parsed rows', () => {
    const csv = 'N\n' + Array.from({ length: 5000 }, (_, i) => `r${i}`).join('\n');
    expect(parseCsvText(csv).length).toBeLessThanOrEqual(2000);
  });
});
