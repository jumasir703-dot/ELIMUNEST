import * as XLSX from 'xlsx';

/**
 * Defensive wrapper around SheetJS for user-uploaded files.
 *
 * The npm `xlsx` build (0.18.x) has known prototype-pollution and ReDoS advisories and no fixed npm release.
 * Until it is replaced with SheetJS 0.20.x (cdn.sheetjs.com build), uploads are constrained here:
 *  - hard size caps before parsing,
 *  - only real spreadsheet containers accepted (ZIP for .xlsx, OLE2 for .xls),
 *  - risky features switched off (formulas, HTML, styles, VBA, embedded files),
 *  - row count capped while parsing,
 *  - dangerous keys stripped from the parsed rows.
 */

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB decoded
export const MAX_CSV_CHARS = 2 * 1024 * 1024; // 2 MB of text
export const MAX_ROWS = 2001; // header + 2,000 data rows

// Matches the dangerous names themselves and the renamed forms SheetJS produces (e.g. "__proto___NaN").
const FORBIDDEN_KEY = /^(__proto__|constructor|prototype)(_\w*)?$/i;
const isForbiddenKey = (k: string): boolean => FORBIDDEN_KEY.test(k.trim());

export class SpreadsheetRejectedError extends Error {}

function hasSpreadsheetMagic(buf: Buffer): boolean {
  const zip = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  const ole =
    buf.length > 8 &&
    buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0 &&
    buf[4] === 0xa1 && buf[5] === 0xb1 && buf[6] === 0x1a && buf[7] === 0xe1;
  return zip || ole;
}

const SAFE_READ_OPTIONS = {
  cellDates: false,
  cellFormula: false,
  cellHTML: false,
  cellStyles: false,
  cellNF: false,
  bookVBA: false,
  bookFiles: false,
  bookProps: false,
  sheetRows: MAX_ROWS,
} as const;

function sanitizeRows(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const clean: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [key, value] of Object.entries(row)) {
      if (isForbiddenKey(key)) continue;
      clean[key] = value;
    }
    // Plain object for the rest of the app.
    return { ...clean };
  });
}

function firstSheetRows(wb: XLSX.WorkBook, emptyMessage: string): Array<Record<string, unknown>> {
  const names = wb.SheetNames.filter((n) => !isForbiddenKey(n));
  const first = names[0];
  if (!first) throw new SpreadsheetRejectedError(emptyMessage);
  const sheet = wb.Sheets[first];
  if (!sheet) throw new SpreadsheetRejectedError(emptyMessage);
  return sanitizeRows(XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' }));
}

/** Parse a base64 (optionally data-URL) .xlsx/.xls upload into rows of the first sheet. */
export function parseUploadedWorkbook(fileBase64: string): Array<Record<string, unknown>> {
  const clean = fileBase64.replace(/^data:[^;]+;base64,/, '').trim();
  // Reject before decoding: base64 inflates size by ~4/3.
  if (clean.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 8) {
    throw new SpreadsheetRejectedError('Uploaded file is too large. Maximum size is 5 MB.');
  }
  const buf = Buffer.from(clean, 'base64');
  if (buf.length === 0 || buf.length > MAX_UPLOAD_BYTES) {
    throw new SpreadsheetRejectedError('Uploaded file is empty or larger than 5 MB.');
  }
  if (!hasSpreadsheetMagic(buf)) {
    throw new SpreadsheetRejectedError('Uploaded file is not a valid Excel workbook (.xlsx or .xls).');
  }
  try {
    const wb = XLSX.read(buf, { type: 'buffer', ...SAFE_READ_OPTIONS });
    return firstSheetRows(wb, 'Uploaded workbook contains no readable worksheet.');
  } catch (err) {
    if (err instanceof SpreadsheetRejectedError) throw err;
    throw new SpreadsheetRejectedError('Uploaded workbook could not be read. Check the file and try again.');
  }
}

/** Parse pasted/uploaded CSV text into rows. */
export function parseCsvText(csvText: string): Array<Record<string, unknown>> {
  if (csvText.length > MAX_CSV_CHARS) {
    throw new SpreadsheetRejectedError('CSV input is too large. Maximum size is 2 MB.');
  }
  try {
    const wb = XLSX.read(csvText, { type: 'string', raw: true, ...SAFE_READ_OPTIONS });
    return firstSheetRows(wb, 'CSV input contains no readable rows.');
  } catch (err) {
    if (err instanceof SpreadsheetRejectedError) throw err;
    throw new SpreadsheetRejectedError('CSV input could not be read. Check the file and try again.');
  }
}
