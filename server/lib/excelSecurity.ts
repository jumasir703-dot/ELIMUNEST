import ExcelJS from 'exceljs';

export class ExcelSecurityError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = 'EXCEL_SECURITY_ERROR') {
    super(message);
    this.name = 'ExcelSecurityError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const MAX_EXCEL_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_EXCEL_ROWS = 5_000;
export const MAX_EXCEL_COLUMNS = 50;

const ZIP_OOXML_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04
const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function sanitizeRecordKey(key: string): string {
  const clean = key.trim();
  if (!clean || UNSAFE_OBJECT_KEYS.has(clean)) return '';
  return clean;
}

function normalizeCellValue(val: ExcelJS.CellValue): string | number | boolean {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? '' : val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined) {
      return normalizeCellValue(val.result as ExcelJS.CellValue);
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text;
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('');
    }
    if ('hyperlink' in val && typeof val.hyperlink === 'string') {
      return typeof val.text === 'string' ? val.text : val.hyperlink;
    }
  }
  return String(val);
}

/**
 * RFC-4180 compliant CSV parser with row/column limits and HTML/SVG payload rejection.
 */
export function parseCsvTextWithLimits(
  csvText: string,
  limits: { maxBytes?: number; maxRows?: number; maxCols?: number } = {}
): Array<Record<string, unknown>> {
  const maxBytes = limits.maxBytes ?? MAX_EXCEL_FILE_BYTES;
  const maxRows = limits.maxRows ?? MAX_EXCEL_ROWS;
  const maxCols = limits.maxCols ?? MAX_EXCEL_COLUMNS;

  if (typeof csvText !== 'string' || !csvText.trim()) {
    throw new ExcelSecurityError('CSV input contains no readable rows.', 400);
  }
  if (Buffer.byteLength(csvText, 'utf8') > maxBytes) {
    throw new ExcelSecurityError(
      `CSV payload exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
      413,
      'EXCEL_FILE_TOO_LARGE'
    );
  }
  if (/^\s*<(?:!doctype|html|svg|\?xml|script)\b/i.test(csvText)) {
    throw new ExcelSecurityError(
      'HTML, XML, and SVG content is rejected on CSV/Excel import endpoints.',
      400,
      'INVALID_SPREADSHEET_FORMAT'
    );
  }

  const normalized = csvText.replace(/^\uFEFF/, '');
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
      if (row.length > maxCols) {
        throw new ExcelSecurityError(
          `CSV import supports at most ${maxCols} columns per row.`,
          400,
          'EXCEL_COLUMN_LIMIT_EXCEEDED'
        );
      }
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && normalized[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.length > maxCols) {
        throw new ExcelSecurityError(
          `CSV import supports at most ${maxCols} columns per row.`,
          400,
          'EXCEL_COLUMN_LIMIT_EXCEEDED'
        );
      }
      if (row.some((c) => c.trim() !== '')) {
        matrix.push(row);
        if (matrix.length > maxRows + 1) {
          throw new ExcelSecurityError(
            `CSV import supports at most ${maxRows} data rows per file.`,
            400,
            'EXCEL_ROW_LIMIT_EXCEEDED'
          );
        }
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.length > maxCols) {
      throw new ExcelSecurityError(
        `CSV import supports at most ${maxCols} columns per row.`,
        400,
        'EXCEL_COLUMN_LIMIT_EXCEEDED'
      );
    }
    if (row.some((c) => c.trim() !== '')) {
      matrix.push(row);
      if (matrix.length > maxRows + 1) {
        throw new ExcelSecurityError(
          `CSV import supports at most ${maxRows} data rows per file.`,
          400,
          'EXCEL_ROW_LIMIT_EXCEEDED'
        );
      }
    }
  }

  if (matrix.length < 2) {
    return [];
  }

  const headers = matrix[0].map((h) => sanitizeRecordKey(String(h)));
  const records: Array<Record<string, unknown>> = [];
  for (let r = 1; r < matrix.length; r += 1) {
    const line = matrix[r];
    const obj: Record<string, unknown> = Object.create(null);
    let hasValue = false;
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key) continue;
      const val = line[c] ?? '';
      if (String(val).trim() !== '') hasValue = true;
      obj[key] = val;
    }
    if (hasValue) records.push(obj);
  }
  return records;
}

/**
 * Parses an `.xlsx` workbook buffer using ExcelJS with strict magic-byte checks,
 * size bounds, row/column limits, and prototype-safe key handling.
 */
export async function parseXlsxBufferWithLimits(
  buffer: Buffer,
  limits: {
    maxBytes?: number;
    maxRows?: number;
    maxCols?: number;
    headerHints?: string[];
  } = {}
): Promise<Array<Record<string, unknown>>> {
  const maxBytes = limits.maxBytes ?? MAX_EXCEL_FILE_BYTES;
  const maxRows = limits.maxRows ?? MAX_EXCEL_ROWS;
  const maxCols = limits.maxCols ?? MAX_EXCEL_COLUMNS;

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ExcelSecurityError('Uploaded workbook is empty.', 400);
  }
  if (buffer.length > maxBytes) {
    throw new ExcelSecurityError(
      `Excel file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
      413,
      'EXCEL_FILE_TOO_LARGE'
    );
  }

  const isOoxmlZip =
    buffer.length >= 4 &&
    ZIP_OOXML_MAGIC.every((byte, idx) => buffer[idx] === byte);
  if (!isOoxmlZip) {
    throw new ExcelSecurityError(
      'Invalid Excel workbook signature. Only genuine .xlsx files are accepted.',
      400,
      'INVALID_SPREADSHEET_FORMAT'
    );
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]);
  } catch {
    throw new ExcelSecurityError('Uploaded .xlsx workbook could not be parsed.', 400);
  }

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new ExcelSecurityError('Uploaded workbook contains no readable worksheet.', 400);
  }

  if (worksheet.columnCount > maxCols) {
    throw new ExcelSecurityError(
      `Worksheet exceeds the ${maxCols}-column import limit.`,
      400,
      'EXCEL_COLUMN_LIMIT_EXCEEDED'
    );
  }
  if (worksheet.rowCount > maxRows + 15) {
    throw new ExcelSecurityError(
      `Worksheet exceeds the ${maxRows}-row import limit.`,
      400,
      'EXCEL_ROW_LIMIT_EXCEEDED'
    );
  }

  const matrix: Array<Array<string | number | boolean>> = [];
  const totalRows = worksheet.rowCount;
  for (let r = 1; r <= totalRows; r += 1) {
    const sheetRow = worksheet.getRow(r);
    const colLimit = Math.min(maxCols, Math.max(sheetRow.cellCount, worksheet.columnCount));
    if (sheetRow.cellCount > maxCols) {
      throw new ExcelSecurityError(
        `Row ${r} exceeds the ${maxCols}-column import limit.`,
        400,
        'EXCEL_COLUMN_LIMIT_EXCEEDED'
      );
    }
    const rowValues: Array<string | number | boolean> = [];
    for (let c = 1; c <= colLimit; c += 1) {
      rowValues.push(normalizeCellValue(sheetRow.getCell(c).value));
    }
    matrix.push(rowValues);
  }

  if (matrix.length === 0) return [];

  let headerRowIdx = 0;
  if (limits.headerHints && limits.headerHints.length > 0) {
    let bestScore = -1;
    const maxScan = Math.min(12, matrix.length);
    for (let i = 0; i < maxScan; i += 1) {
      const cells = matrix[i].map((c) => String(c || '').trim().toLowerCase()).filter(Boolean);
      if (cells.length < 3) continue;
      let score = 0;
      for (const hint of limits.headerHints) {
        if (cells.some((c) => c.includes(hint.toLowerCase()))) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        headerRowIdx = i;
      }
    }
  } else {
    // Default: first non-empty row is header row
    while (
      headerRowIdx < matrix.length &&
      matrix[headerRowIdx].every((v) => String(v || '').trim() === '')
    ) {
      headerRowIdx += 1;
    }
  }

  if (headerRowIdx >= matrix.length) return [];
  const headers = matrix[headerRowIdx].map((h) => sanitizeRecordKey(String(h)));
  const dataRowCount = matrix.length - (headerRowIdx + 1);
  if (dataRowCount > maxRows) {
    throw new ExcelSecurityError(
      `Bulk import supports at most ${maxRows} data rows per file.`,
      400,
      'EXCEL_ROW_LIMIT_EXCEEDED'
    );
  }

  const records: Array<Record<string, unknown>> = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r += 1) {
    const line = matrix[r];
    const rec: Record<string, unknown> = Object.create(null);
    let hasValue = false;
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key) continue;
      const val = line[c] ?? '';
      if (String(val).trim() !== '') hasValue = true;
      rec[key] = val;
    }
    if (hasValue) records.push(rec);
  }
  return records;
}

export async function parseBase64XlsxWithLimits(
  fileBase64: string,
  limits: { maxBytes?: number; maxRows?: number; maxCols?: number; headerHints?: string[] } = {}
): Promise<Array<Record<string, unknown>>> {
  const maxBytes = limits.maxBytes ?? MAX_EXCEL_FILE_BYTES;
  const cleanBase64 = fileBase64.replace(/^data:[^;]+;base64,/, '').trim();
  const approxBytes = Math.ceil((cleanBase64.length * 3) / 4);
  if (approxBytes > maxBytes + 64) {
    throw new ExcelSecurityError(
      `Excel file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
      413,
      'EXCEL_FILE_TOO_LARGE'
    );
  }
  const buffer = Buffer.from(cleanBase64, 'base64');
  return parseXlsxBufferWithLimits(buffer, limits);
}
