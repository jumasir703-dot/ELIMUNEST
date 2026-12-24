import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Lock,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { saasApi } from '../../lib/api';
import {
  formatMinorUnits,
  majorToMinorUnits,
  minorToMajorUnits,
} from '../../lib/financialStatements';
import { readSpreadsheetFileSmart } from '../../lib/excelClient';
import { downloadTrialBalanceTemplateExcel } from '../../lib/financialStatementsExport';
import {
  FS_ACCOUNT_CATEGORIES,
  type FsAccountCategory,
  type FsTrialBalanceLine,
} from '../../shared/types';
import type { FsSharedViewProps } from './types';

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function FsTrialBalanceView({
  tenant,
  currency,
  bundle,
  activeYear,
  activeApproval,
  report,
  canEdit,
  isLocked,
  onReload,
  onNotify,
}: FsSharedViewProps) {
  const funds = useMemo(
    () =>
      bundle.fundAccounts
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [bundle.fundAccounts]
  );

  const [activeFundId, setActiveFundId] = useState<string>(funds[0]?.id || '');
  const selectedFundId = funds.some((f) => f.id === activeFundId) ? activeFundId : funds[0]?.id || '';
  const writable = canEdit && !isLocked;

  const lines = useMemo(
    () =>
      bundle.trialBalanceLines.filter(
        (l) => l.financialYearId === activeYear.id && (!selectedFundId || l.fundAccountId === selectedFundId)
      ),
    [bundle.trialBalanceLines, activeYear.id, selectedFundId]
  );

  const [savingId, setSavingId] = useState<string | null>(null);
  const [newLineOpen, setNewLineOpen] = useState(false);
  const [draft, setDraft] = useState({
    accountCode: '',
    description: '',
    noteRef: '',
    category: 'expense' as FsAccountCategory,
    originalBudget: '0',
    debit: '0',
    credit: '0',
    capitationPct: '0',
    commitment: '0',
    comparativeAmount: '0',
  });

  // Inline edits map keyed by line id
  type EditableField =
    | 'accountCode'
    | 'category'
    | 'debit'
    | 'credit'
    | 'originalBudget'
    | 'commitment'
    | 'comparativeAmount'
    | 'noteRef'
    | 'description'
    | 'capitationPct';
  const [edits, setEdits] = useState<Record<string, Partial<Record<EditableField, string>>>>({});

  // Excel / CSV Import modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importHeaders, setImportHeaders] = useState<string[]>([]);
  const [importColumnMap, setImportColumnMap] = useState<Record<string, string>>({});
  const [importPayload, setImportPayload] = useState<{ fileBase64?: string; csvText?: string } | null>(null);
  const [importPreview, setImportPreview] = useState<Awaited<ReturnType<typeof saasApi.importFsTrialBalance>> | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const fmt = (minor: number) => formatMinorUnits(minor, currency);

  const getFieldValue = (line: FsTrialBalanceLine, field: EditableField): string => {
    const edited = edits[line.id]?.[field];
    if (edited !== undefined) return edited;
    if (field === 'noteRef' || field === 'description' || field === 'accountCode' || field === 'category') {
      return String(line[field] || '');
    }
    if (field === 'capitationPct') return String(line.capitationPct || 0);
    return String(minorToMajorUnits(line[field] || 0));
  };

  const setFieldValue = (lineId: string, field: EditableField, value: string) => {
    setEdits((prev) => ({
      ...prev,
      [lineId]: { ...prev[lineId], [field]: value },
    }));
  };

  const saveRow = async (line: FsTrialBalanceLine) => {
    if (!writable) return;
    setSavingId(line.id);
    try {
      await saasApi.upsertFsTrialBalanceLine(tenant.id, {
        id: line.id,
        financialYearId: line.financialYearId,
        fundAccountId: line.fundAccountId,
        accountCode: getFieldValue(line, 'accountCode').trim() || line.accountCode,
        description: getFieldValue(line, 'description').trim() || line.description,
        noteRef: getFieldValue(line, 'noteRef').trim(),
        category: (getFieldValue(line, 'category') as FsAccountCategory) || line.category,
        originalBudget: majorToMinorUnits(getFieldValue(line, 'originalBudget')),
        debit: majorToMinorUnits(getFieldValue(line, 'debit')),
        credit: majorToMinorUnits(getFieldValue(line, 'credit')),
        capitationPct: Math.max(0, Math.min(100, Number(getFieldValue(line, 'capitationPct')) || 0)),
        commitment: majorToMinorUnits(getFieldValue(line, 'commitment')),
        comparativeAmount: majorToMinorUnits(getFieldValue(line, 'comparativeAmount')),
      });
      setEdits((prev) => {
        const next = { ...prev };
        delete next[line.id];
        return next;
      });
      await onReload();
      onNotify(`Saved "${line.description}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save trial balance line.', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const deleteRow = async (line: FsTrialBalanceLine) => {
    if (!writable) return;
    setSavingId(line.id);
    try {
      await saasApi.deleteFsTrialBalanceLine(tenant.id, line.id);
      await onReload();
      onNotify(`Removed "${line.description}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete line.', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const addNewLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!writable || !selectedFundId) return;
    setSavingId('__new__');
    try {
      await saasApi.upsertFsTrialBalanceLine(tenant.id, {
        financialYearId: activeYear.id,
        fundAccountId: selectedFundId,
        accountCode: draft.accountCode.trim() || '0000',
        description: draft.description.trim(),
        noteRef: draft.noteRef.trim(),
        category: draft.category,
        originalBudget: majorToMinorUnits(draft.originalBudget),
        debit: majorToMinorUnits(draft.debit),
        credit: majorToMinorUnits(draft.credit),
        capitationPct: Math.max(0, Math.min(100, Number(draft.capitationPct) || 0)),
        commitment: majorToMinorUnits(draft.commitment),
        comparativeAmount: majorToMinorUnits(draft.comparativeAmount),
      });
      setDraft({
        accountCode: '',
        description: '',
        noteRef: '',
        category: 'expense',
        originalBudget: '0',
        debit: '0',
        credit: '0',
        capitationPct: '0',
        commitment: '0',
        comparativeAmount: '0',
      });
      setNewLineOpen(false);
      await onReload();
      onNotify('Trial balance line added.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to add trial balance line.', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      const f = await downloadTrialBalanceTemplateExcel(tenant, funds);
      onNotify(`Downloaded template ${f}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to generate template.', 'error');
    }
  };

  const runPreview = async (
    payload: { fileBase64?: string; csvText?: string },
    colMap: Record<string, string>
  ) => {
    const cleanMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(colMap)) {
      if (v) cleanMap[k] = v;
    }
    const preview = await saasApi.importFsTrialBalance(tenant.id, {
      financialYearId: activeYear.id,
      defaultFundAccountId: selectedFundId || undefined,
      mode: 'preview',
      columnMap: Object.keys(cleanMap).length > 0 ? cleanMap : undefined,
      ...payload,
    });
    setImportPreview(preview);
  };

  const handleSelectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      onNotify('File exceeds the 5 MB limit.', 'error');
      return;
    }
    setImportBusy(true);
    setImportFileName(file.name);
    setImportPreview(null);
    setImportHeaders([]);
    setImportColumnMap({});
    try {
      const isCsv = file.name.toLowerCase().endsWith('.csv') || file.type === 'text/csv';
      const payload = isCsv
        ? { csvText: await file.text() }
        : { fileBase64: await readFileAsBase64(file) };
      setImportPayload(payload);
      try {
        const parsedRows = await readSpreadsheetFileSmart(file, [
          'account',
          'description',
          'category',
          'debit',
          'credit',
          'budget',
          'note',
        ]);
        if (parsedRows.length > 0) {
          setImportHeaders(Object.keys(parsedRows[0]));
        }
      } catch {
        // Server preview will surface the structured validation error
      }
      await runPreview(payload, {});
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to parse spreadsheet.', 'error');
      setImportPayload(null);
    } finally {
      setImportBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleRemapColumn = async (targetField: string, sourceHeader: string) => {
    const nextMap = { ...importColumnMap, [targetField]: sourceHeader };
    setImportColumnMap(nextMap);
    if (!importPayload) return;
    setImportBusy(true);
    try {
      await runPreview(importPayload, nextMap);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to re-run preview.', 'error');
    } finally {
      setImportBusy(false);
    }
  };

  const handleCommitImport = async () => {
    if (!importPayload || !importPreview) return;
    setImportBusy(true);
    try {
      const cleanMap: Record<string, string> = {};
      for (const [k, v] of Object.entries(importColumnMap)) {
        if (v) cleanMap[k] = v;
      }
      const res = await saasApi.importFsTrialBalance(tenant.id, {
        financialYearId: activeYear.id,
        defaultFundAccountId: selectedFundId || undefined,
        mode: 'commit',
        columnMap: Object.keys(cleanMap).length > 0 ? cleanMap : undefined,
        ...importPayload,
      });
      setImportOpen(false);
      setImportPreview(null);
      setImportPayload(null);
      setImportHeaders([]);
      setImportColumnMap({});
      await onReload();
      onNotify(`Imported ${res.inserted || 0} new and updated ${res.updated || 0} existing lines.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Import commit failed.', 'error');
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Trial Balance — {activeYear.label}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Enter figures once here; all five financial statements update automatically. Amounts in major units ({currency}).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          <div
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold ${
              report.trialBalanceTotals.balanced
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300'
            }`}
          >
            {report.trialBalanceTotals.balanced ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            Dr {fmt(report.trialBalanceTotals.totalDebits)} / Cr {fmt(report.trialBalanceTotals.totalCredits)}
          </div>
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Download className="h-3.5 w-3.5" />
            Template
          </button>
          {writable && (
            <>
              <button
                type="button"
                onClick={() => {
                  setImportOpen(true);
                  setImportPreview(null);
                  setImportPayload(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-800/70 dark:bg-blue-950/40 dark:text-blue-300"
              >
                <Upload className="h-3.5 w-3.5" />
                Import from Excel
              </button>
              <button
                type="button"
                onClick={() => setNewLineOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Line
              </button>
            </>
          )}
        </div>
      </div>

      {isLocked && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-300">
          <Lock className="h-4 w-4 shrink-0" />
          Financial year {activeYear.label} is approved and locked. Reopen in Report / Approvals as Admin to edit.
        </div>
      )}

      {/* Fund Account Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {funds.map((fund) => (
          <button
            key={fund.id}
            type="button"
            onClick={() => setActiveFundId(fund.id)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              selectedFundId === fund.id
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {fund.name} <span className="ml-1 font-mono text-[10px] opacity-80">{fund.code}</span>
          </button>
        ))}
      </div>

      {newLineOpen && writable && (
        <form
          onSubmit={addNewLine}
          className="grid grid-cols-1 gap-3 rounded-lg border border-blue-200 bg-blue-50/40 p-4 sm:grid-cols-2 lg:grid-cols-5 dark:border-blue-900/60 dark:bg-blue-950/20"
        >
          <input
            type="text"
            placeholder="Code (e.g. 5010)"
            value={draft.accountCode}
            onChange={(e) => setDraft({ ...draft, accountCode: e.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="text"
            required
            placeholder="Account description"
            value={draft.description}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs lg:col-span-2 dark:border-slate-700 dark:bg-slate-950"
          />
          <select
            value={draft.category}
            onChange={(e) => setDraft({ ...draft, category: e.target.value as FsAccountCategory })}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
          >
            {FS_ACCOUNT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Note Ref"
            value={draft.noteRef}
            onChange={(e) => setDraft({ ...draft, noteRef: e.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="number"
            step="0.01"
            placeholder="Original Budget"
            value={draft.originalBudget}
            onChange={(e) => setDraft({ ...draft, originalBudget: e.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="number"
            step="0.01"
            placeholder="Debit"
            value={draft.debit}
            onChange={(e) => setDraft({ ...draft, debit: e.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="number"
            step="0.01"
            placeholder="Credit"
            value={draft.credit}
            onChange={(e) => setDraft({ ...draft, credit: e.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="number"
            step="0.01"
            placeholder="Commitment"
            value={draft.commitment}
            onChange={(e) => setDraft({ ...draft, commitment: e.target.value })}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={savingId === '__new__'}
              className="flex-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setNewLineOpen(false)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs dark:border-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Editable Grid */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1060px] text-left">
          <thead>
            <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <th className="px-3 py-2.5">Code</th>
              <th className="px-3 py-2.5">Description</th>
              <th className="px-3 py-2.5">Category</th>
              <th className="px-2 py-2.5 text-center">Note</th>
              <th className="px-2 py-2.5 text-right">Budget</th>
              <th className="px-2 py-2.5 text-right">Debit</th>
              <th className="px-2 py-2.5 text-right">Credit</th>
              <th className="px-2 py-2.5 text-right">Comp. Yr</th>
              <th className="px-2 py-2.5 text-right">Cap. %</th>
              <th className="px-2 py-2.5 text-right">Commitment</th>
              {writable && <th className="px-3 py-2.5 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="text-xs">
            {lines.length === 0 ? (
              <tr>
                <td colSpan={writable ? 11 : 10} className="px-4 py-8 text-center text-slate-500">
                  No trial balance lines for this fund yet. Click &ldquo;Add Line&rdquo; or &ldquo;Import from Excel&rdquo;.
                </td>
              </tr>
            ) : (
              lines.map((line) => {
                const isDirty = Boolean(edits[line.id]);
                return (
                  <tr key={line.id} className="border-t border-slate-100 dark:border-slate-800/70">
                    <td className="px-2 py-1.5 font-mono text-[11px]">
                      {writable ? (
                        <input
                          type="text"
                          value={getFieldValue(line, 'accountCode')}
                          onChange={(e) => setFieldValue(line.id, 'accountCode', e.target.value)}
                          className="w-16 rounded border border-transparent bg-transparent px-1 py-1 font-mono text-[11px] text-slate-600 focus:border-blue-400 focus:bg-white dark:text-slate-300 dark:focus:bg-slate-950"
                        />
                      ) : (
                        <span className="text-slate-500">{line.accountCode}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      {writable ? (
                        <input
                          type="text"
                          value={getFieldValue(line, 'description')}
                          onChange={(e) => setFieldValue(line.id, 'description', e.target.value)}
                          className="w-full rounded border border-transparent bg-transparent px-1.5 py-1 text-xs focus:border-blue-400 focus:bg-white dark:focus:bg-slate-950"
                        />
                      ) : (
                        line.description
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-[11px]">
                      {writable ? (
                        <select
                          value={getFieldValue(line, 'category')}
                          onChange={(e) => setFieldValue(line.id, 'category', e.target.value)}
                          className="rounded border border-slate-200 bg-white px-1 py-1 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                        >
                          {FS_ACCOUNT_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c.replace(/_/g, ' ')}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-slate-500">{line.category.replace(/_/g, ' ')}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      {writable ? (
                        <input
                          type="text"
                          value={getFieldValue(line, 'noteRef')}
                          onChange={(e) => setFieldValue(line.id, 'noteRef', e.target.value)}
                          className="w-12 rounded border border-slate-200 bg-white px-1.5 py-1 text-center font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                      ) : (
                        line.noteRef || '—'
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {writable ? (
                        <input
                          type="number"
                          step="0.01"
                          value={getFieldValue(line, 'originalBudget')}
                          onChange={(e) => setFieldValue(line.id, 'originalBudget', e.target.value)}
                          className="w-24 rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                        />
                      ) : (
                        <span className="font-mono tabular-nums">{fmt(line.originalBudget)}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {writable ? (
                        <input
                          type="number"
                          step="0.01"
                          value={getFieldValue(line, 'debit')}
                          onChange={(e) => setFieldValue(line.id, 'debit', e.target.value)}
                          className="w-24 rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                        />
                      ) : (
                        <span className="font-mono tabular-nums">{fmt(line.debit)}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {writable ? (
                        <input
                          type="number"
                          step="0.01"
                          value={getFieldValue(line, 'credit')}
                          onChange={(e) => setFieldValue(line.id, 'credit', e.target.value)}
                          className="w-24 rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                        />
                      ) : (
                        <span className="font-mono tabular-nums">{fmt(line.credit)}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {writable ? (
                        <input
                          type="number"
                          step="0.01"
                          value={getFieldValue(line, 'comparativeAmount')}
                          onChange={(e) => setFieldValue(line.id, 'comparativeAmount', e.target.value)}
                          className="w-24 rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                        />
                      ) : (
                        <span className="font-mono tabular-nums text-slate-500">{fmt(line.comparativeAmount || 0)}</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {writable ? (
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={getFieldValue(line, 'capitationPct')}
                          onChange={(e) => setFieldValue(line.id, 'capitationPct', e.target.value)}
                          className="w-14 rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                        />
                      ) : (
                        <span className="font-mono tabular-nums">{line.capitationPct}%</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {writable ? (
                        <input
                          type="number"
                          step="0.01"
                          value={getFieldValue(line, 'commitment')}
                          onChange={(e) => setFieldValue(line.id, 'commitment', e.target.value)}
                          className="w-24 rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                        />
                      ) : (
                        <span className="font-mono tabular-nums">{fmt(line.commitment)}</span>
                      )}
                    </td>
                    {writable && (
                      <td className="px-3 py-1.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {isDirty && (
                            <button
                              type="button"
                              disabled={savingId === line.id}
                              onClick={() => saveRow(line)}
                              title="Save changes"
                              className="rounded bg-blue-600 p-1.5 text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                              <Save className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={savingId === line.id}
                            onClick={() => deleteRow(line)}
                            title="Delete line"
                            className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Signature lines */}
      <div className="grid grid-cols-1 gap-6 border-t border-slate-200 pt-5 sm:grid-cols-2 dark:border-slate-800">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Prepared by (Bursar / Acc. Clerk)
          </p>
          <div className="mt-4 border-b border-dashed border-slate-300 pb-1 text-xs font-medium text-slate-800 dark:border-slate-600 dark:text-slate-200">
            {activeApproval?.preparedBy || 'Pending submission'}
          </div>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Signed by (Principal / Approver)
          </p>
          <div className="mt-4 border-b border-dashed border-slate-300 pb-1 text-xs font-medium text-slate-800 dark:border-slate-600 dark:text-slate-200">
            {activeApproval?.approvedBy || 'Pending approval'}
          </div>
        </div>
      </div>

      {/* Import Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between pb-3">
              <h4 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Import Trial Balance (.xlsx / .csv)
              </h4>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Maximum 5 MB. Re-importing the same account code and description updates the existing row cleanly without creating duplicates.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.csv"
                onChange={handleSelectFile}
                className="text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-blue-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-blue-700"
              />
              {importFileName && (
                <span className="text-xs text-slate-600 dark:text-slate-300">{importFileName}</span>
              )}
            </div>

            {importHeaders.length > 0 && (
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/40">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Optional Column Mapping (leave Auto to match headers automatically)
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ['fundCode', 'Fund Code'],
                    ['accountCode', 'Account Code'],
                    ['description', 'Description'],
                    ['category', 'Category'],
                    ['noteRef', 'Note Ref'],
                    ['originalBudget', 'Budget'],
                    ['debit', 'Debit'],
                    ['credit', 'Credit'],
                    ['comparativeAmount', 'Comparative Yr'],
                    ['capitationPct', 'Capitation %'],
                    ['commitment', 'Commitment'],
                  ].map(([fieldKey, label]) => (
                    <label key={fieldKey} className="block text-[10px] font-medium text-slate-600 dark:text-slate-400">
                      {label}
                      <select
                        disabled={importBusy}
                        value={importColumnMap[fieldKey] || ''}
                        onChange={(e) => handleRemapColumn(fieldKey, e.target.value)}
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-200"
                      >
                        <option value="">Auto</option>
                        {importHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {importPreview && (
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-lg bg-slate-50 p-2.5 dark:bg-slate-800">
                    <div className="font-mono font-bold">{importPreview.totalRows}</div>
                    <div className="text-[11px] text-slate-500">Total rows</div>
                  </div>
                  <div className="rounded-lg bg-emerald-50 p-2.5 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                    <div className="font-mono font-bold">{importPreview.validCount}</div>
                    <div className="text-[11px]">Valid</div>
                  </div>
                  <div className="rounded-lg bg-rose-50 p-2.5 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                    <div className="font-mono font-bold">{importPreview.errorCount}</div>
                    <div className="text-[11px]">Errors</div>
                  </div>
                </div>

                {importPreview.errors.length > 0 && (
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-rose-200 bg-rose-50/70 p-3 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                    {importPreview.errors.map((err, idx) => (
                      <div key={idx}>
                        Row {err.rowNumber} ({err.field}): {err.message}
                      </div>
                    ))}
                  </div>
                )}

                {importPreview.preview && importPreview.preview.length > 0 && (
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-50 dark:bg-slate-800">
                        <tr>
                          <th className="px-2 py-1.5">Code</th>
                          <th className="px-2 py-1.5">Description</th>
                          <th className="px-2 py-1.5">Category</th>
                          <th className="px-2 py-1.5 text-right">Debit</th>
                          <th className="px-2 py-1.5 text-right">Credit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importPreview.preview.slice(0, 20).map((r) => (
                          <tr key={r.rowNumber} className="border-t border-slate-100 dark:border-slate-800">
                            <td className="px-2 py-1 font-mono">{r.accountCode}</td>
                            <td className="px-2 py-1">{r.description}</td>
                            <td className="px-2 py-1">{r.category}</td>
                            <td className="px-2 py-1 text-right font-mono">{fmt(r.debit)}</td>
                            <td className="px-2 py-1 text-right font-mono">{fmt(r.credit)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold dark:border-slate-700"
              >
                Close
              </button>
              <button
                type="button"
                disabled={importBusy || !importPreview || importPreview.validCount === 0}
                onClick={handleCommitImport}
                className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {importBusy ? 'Processing...' : `Commit ${importPreview?.validCount || 0} Valid Rows`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
