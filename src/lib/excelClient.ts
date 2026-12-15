import ExcelJS from 'exceljs';

export const CLIENT_MAX_EXCEL_BYTES = 5 * 1024 * 1024;
export const CLIENT_MAX_EXCEL_ROWS = 5_000;
export const CLIENT_MAX_EXCEL_COLS = 50;

export interface BrandedWorksheetData {
  rows: Array<Array<string | number>>;
  colWidths?: Array<{ wch: number }>;
}

export interface BrandedWorkbookSheet extends BrandedWorksheetData {
  name: string;
}

function sanitizeSheetName(rawName: string): string {
  const clean = (rawName || 'Sheet1')
    .replace(/[\[\]\*\?\/\\:]/g, ' ')
    .trim()
    .slice(0, 31);
  return clean || 'Sheet1';
}

function normalizeCellForExport(val: unknown): string | number {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return Number.isFinite(val) ? val : '';
  const text = String(val);
  // Mitigate spreadsheet formula injection when opened in desktop Excel
  if (/^[=+\-@\t\r]/.test(text) && typeof val === 'string') {
    return `'${text}`;
  }
  return text;
}

function normalizeCellFromImport(val: ExcelJS.CellValue): string | number | boolean {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? '' : val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined) {
      return normalizeCellFromImport(val.result as ExcelJS.CellValue);
    }
    if ('text' in val && typeof val.text === 'string') return val.text;
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('');
    }
    if ('hyperlink' in val && typeof val.hyperlink === 'string') {
      return typeof val.text === 'string' ? val.text : val.hyperlink;
    }
  }
  return String(val);
}

export async function downloadExcelWorkbook(
  sheets: BrandedWorkbookSheet[],
  fileName: string
): Promise<string> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'elimuNest';
  wb.created = new Date();

  const usedNames = new Set<string>();
  for (const sheet of sheets) {
    let sheetName = sanitizeSheetName(sheet.name);
    let suffix = 2;
    while (usedNames.has(sheetName.toLowerCase())) {
      const tag = ` ${suffix++}`;
      sheetName = `${sheetName.slice(0, 31 - tag.length)}${tag}`;
    }
    usedNames.add(sheetName.toLowerCase());

    const ws = wb.addWorksheet(sheetName);
    for (let rIdx = 0; rIdx < sheet.rows.length; rIdx += 1) {
      const rowData = sheet.rows[rIdx].map((cell) =>
        typeof cell === 'number' ? cell : normalizeCellForExport(cell)
      );
      const addedRow = ws.addRow(rowData);
      if (rIdx === 0) {
        addedRow.font = { bold: true, size: 12 };
      }
    }

    if (sheet.colWidths && sheet.colWidths.length > 0) {
      ws.columns = sheet.colWidths.map((w, idx) => ({
        key: `col_${idx}`,
        width: Math.max(8, Math.min(60, w.wch)),
      }));
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  const safeFileName = fileName.toLowerCase().endsWith('.xlsx')
    ? fileName
    : `${fileName}.xlsx`;

  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeFileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return safeFileName;
}

function parseCsvMatrix(text: string): string[][] {
  if (/^\s*<(?:!doctype|html|svg|\?xml|script)\b/i.test(text)) {
    throw new Error('Disallowed HTML/SVG payload rejected.');
  }
  const normalized = text.replace(/^\uFEFF/, '');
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
      if (row.length > CLIENT_MAX_EXCEL_COLS) {
        throw new Error(`Spreadsheet exceeds maximum ${CLIENT_MAX_EXCEL_COLS} columns.`);
      }
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && normalized[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.length > CLIENT_MAX_EXCEL_COLS) {
        throw new Error(`Spreadsheet exceeds maximum ${CLIENT_MAX_EXCEL_COLS} columns.`);
      }
      if (row.some((c) => c.trim() !== '')) {
        matrix.push(row);
        if (matrix.length > CLIENT_MAX_EXCEL_ROWS + 15) {
          throw new Error(`Spreadsheet exceeds maximum ${CLIENT_MAX_EXCEL_ROWS} rows.`);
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
    if (row.some((c) => c.trim() !== '')) {
      matrix.push(row);
    }
  }
  return matrix;
}

/**
 * Safely reads an `.xlsx` (OOXML ZIP signature) or `.csv` File into object records
 * with automatic school-letterhead header detection, file size, row, and column bounds.
 */
export async function readSpreadsheetFileSmart(
  file: File,
  headerHints: string[] = ['student', 'invoice', 'reference', 'adm', 'channel', 'amount']
): Promise<Array<Record<string, unknown>>> {
  if (file.size > CLIENT_MAX_EXCEL_BYTES) {
    throw new Error('Uploaded spreadsheet exceeds the 5 MB file size limit.');
  }
  if (/\.xls$/i.test(file.name)) {
    throw new Error('Legacy .xls files are not supported. Save the workbook as .xlsx or .csv.');
  }

  const isCsv = file.name.toLowerCase().endsWith('.csv') || file.type === 'text/csv';
  let matrix: Array<Array<string | number | boolean>> = [];

  if (isCsv) {
    const text = await file.text();
    matrix = parseCsvMatrix(text);
  } else {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const isZip =
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      bytes[2] === 0x03 &&
      bytes[3] === 0x04;
    if (!isZip) {
      throw new Error('Invalid .xlsx file signature. Please upload a valid Excel (.xlsx) or CSV file.');
    }

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.worksheets[0];
    if (!ws) {
      throw new Error('The uploaded Excel workbook contains no sheets.');
    }
    if (ws.columnCount > CLIENT_MAX_EXCEL_COLS) {
      throw new Error(`Worksheet exceeds the ${CLIENT_MAX_EXCEL_COLS}-column limit.`);
    }
    if (ws.rowCount > CLIENT_MAX_EXCEL_ROWS + 15) {
      throw new Error(`Worksheet exceeds the ${CLIENT_MAX_EXCEL_ROWS}-row limit.`);
    }

    for (let r = 1; r <= ws.rowCount; r += 1) {
      const row = ws.getRow(r);
      const colLimit = Math.min(CLIENT_MAX_EXCEL_COLS, Math.max(row.cellCount, ws.columnCount));
      const rowVals: Array<string | number | boolean> = [];
      for (let c = 1; c <= colLimit; c += 1) {
        rowVals.push(normalizeCellFromImport(row.getCell(c).value));
      }
      matrix.push(rowVals);
    }
  }

  if (matrix.length === 0) return [];

  let headerRowIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(12, matrix.length);
  for (let i = 0; i < maxScan; i += 1) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    const cells = row.map((c) => String(c || '').trim().toLowerCase()).filter(Boolean);
    if (cells.length < 2) continue;
    let score = 0;
    for (const hint of headerHints) {
      if (cells.some((c) => c.includes(hint.toLowerCase()))) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx = i;
    }
  }

  const headers = (matrix[headerRowIdx] || []).map((h) => String(h || '').trim());
  const records: Array<Record<string, unknown>> = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r += 1) {
    const line = matrix[r] || [];
    const rec: Record<string, unknown> = {};
    let hasValue = false;
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      const val = line[c] ?? '';
      if (String(val).trim() !== '') hasValue = true;
      rec[key] = val;
    }
    if (hasValue) records.push(rec);
  }
  return records;
}
