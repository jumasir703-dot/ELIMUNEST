import { useState } from 'react';
import {
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  FileWarning,
  Lock,
  Pencil,
  Plus,
  Send,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { saasApi } from '../../lib/api';
import {
  formatMinorUnits,
  majorToMinorUnits,
  minorToMajorUnits,
} from '../../lib/financialStatements';
import { downloadFullFinancialStatementsBackupExcel } from '../../lib/financialStatementsExport';
import {
  downloadAccrualStatementsPdf,
  type AccrualStatementPdfScope,
} from '../../lib/pdfDocuments';
import type { FsFinancialYear } from '../../shared/types';
import { TenantDocumentHeader } from '../TenantDocumentHeader';
import type { FsSharedViewProps } from './types';

export function FsReportView({
  tenant,
  currency,
  activeYear,
  activeApproval,
  report,
  canEdit,
  canApprove,
  canReopen,
  isLocked,
  onReload,
  onNotify,
}: FsSharedViewProps) {
  const [scope, setScope] = useState<AccrualStatementPdfScope>('all');
  const [remarks, setRemarks] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [busy, setBusy] = useState(false);
  const fmt = (minor: number) => formatMinorUnits(minor, currency);
  const show = (k: AccrualStatementPdfScope) => scope === 'all' || scope === k;

  const exportPdf = async (isDraft: boolean) => {
    setBusy(true);
    try {
      const f = await downloadAccrualStatementsPdf(tenant, report, scope, {
        isDraft,
        approval: activeApproval,
      });
      onNotify(isDraft ? `Downloaded draft PDF (${f}).` : `Downloaded final PDF (${f}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'PDF export failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePrepare = async () => {
    setBusy(true);
    try {
      await saasApi.prepareFsApproval(tenant.id, { financialYearId: activeYear.id, remarks });
      setRemarks('');
      await onReload();
      onNotify(`Submitted FY ${activeYear.label} for approval.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to submit for approval.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    setBusy(true);
    try {
      await saasApi.approveFsStatements(tenant.id, { financialYearId: activeYear.id, remarks });
      setRemarks('');
      await onReload();
      onNotify(`Approved and locked FY ${activeYear.label} financial statements.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Approval blocked or failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReopen = async () => {
    if (reopenReason.trim().length < 5) {
      onNotify('Provide a clear audit reason (min 5 characters) to reopen.', 'error');
      return;
    }
    setBusy(true);
    try {
      await saasApi.reopenFsStatements(tenant.id, {
        financialYearId: activeYear.id,
        reason: reopenReason.trim(),
      });
      setReopenReason('');
      await onReload();
      onNotify(`Reopened FY ${activeYear.label} for editing.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reopen financial year.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const scopeTitleMap: Record<AccrualStatementPdfScope, string> = {
    all: 'Annual Financial Statements Pack',
    performance: 'Statement of Financial Performance',
    position: 'Statement of Financial Position',
    changes: 'Statement of Changes in Net Assets',
    'cash-flow': 'Statement of Cash Flows (Indirect Method)',
    budget: 'Budget vs Actual Comparison',
    notes: 'Notes to the Financial Statements',
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Ministry-Ready Report Pack &amp; Sign-Off
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Final PDF export and Approval are blocked until all 4 balance checks pass. Draft PDFs include a DRAFT watermark.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 no-print">
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as AccrualStatementPdfScope)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="all">Full Statements Pack</option>
              <option value="performance">Financial Performance</option>
              <option value="position">Financial Position</option>
              <option value="changes">Changes in Net Assets</option>
              <option value="cash-flow">Cash Flows (Indirect)</option>
              <option value="budget">Budget vs Actual</option>
              <option value="notes">Notes &amp; Trackers</option>
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={() => exportPdf(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
            >
              <FileWarning className="h-3.5 w-3.5" />
              Draft PDF
            </button>
            <button
              type="button"
              disabled={busy || !report.allChecksPassed}
              onClick={() => exportPdf(false)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export Final PDF
            </button>
          </div>
        </div>

        {/* Approval workflow card */}
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold">
              {isLocked ? (
                <Lock className="h-4 w-4 text-emerald-600" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-blue-600" />
              )}
              Approval Status: {activeApproval?.status || 'Draft'}
            </div>
            <div className="text-[11px] text-slate-500">
              {activeApproval?.preparedBy ? `Prepared by ${activeApproval.preparedBy}` : 'Not yet submitted'}
              {activeApproval?.approvedBy ? ` · Approved by ${activeApproval.approvedBy}` : ''}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {!isLocked && (canEdit || canApprove) && (
              <input
                type="text"
                placeholder="Optional sign-off remarks..."
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                className="min-w-[200px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            )}
            {!isLocked && canEdit && (
              <button
                type="button"
                disabled={busy}
                onClick={handlePrepare}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Submit as Prepared
              </button>
            )}
            {!isLocked && canApprove && (
              <button
                type="button"
                disabled={busy || !report.allChecksPassed}
                onClick={handleApprove}
                title={!report.allChecksPassed ? 'All 4 balance checks must pass before approval' : ''}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Lock className="h-3.5 w-3.5" />
                Approve &amp; Lock
              </button>
            )}
          </div>

          {isLocked && canReopen && (
            <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-200 pt-3 dark:border-slate-700">
              <input
                type="text"
                placeholder="Audit reason to reopen (required)..."
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                className="min-w-[220px] flex-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs dark:border-amber-800 dark:bg-slate-950"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleReopen}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                <Unlock className="h-3.5 w-3.5" />
                Reopen FY (Admin)
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Full Branded Print Preview */}
      <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <TenantDocumentHeader
          tenant={tenant}
          documentTitle={scopeTitleMap[scope]}
          subtitle={`Financial Year ${activeYear.label} · As at ${report.asAtDate}`}
          rightMeta={[
            { label: 'Currency', value: currency },
            { label: 'Status', value: report.allChecksPassed ? (activeApproval?.status || 'Balanced') : 'Draft' },
          ]}
        />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <div className="text-[11px] text-slate-500">Net Surplus</div>
            <div className="mt-1 font-mono text-sm font-bold">{fmt(report.performance.netSurplus)}</div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <div className="text-[11px] text-slate-500">Total Assets</div>
            <div className="mt-1 font-mono text-sm font-bold">{fmt(report.position.totalAssets)}</div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <div className="text-[11px] text-slate-500">Net Assets</div>
            <div className="mt-1 font-mono text-sm font-bold">{fmt(report.position.netAssets)}</div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <div className="text-[11px] text-slate-500">Closing Cash</div>
            <div className="mt-1 font-mono text-sm font-bold">{fmt(report.cashFlow.closingCash)}</div>
          </div>
        </div>

        {/* Selected Statement Tables */}
        {show('performance') && (
          <div className="overflow-x-auto">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Statement of Financial Performance
            </h4>
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-800">
                <tr><th className="px-3 py-2">Line Item</th><th className="px-2 py-2 text-center">Note</th><th className="px-3 py-2 text-right">Current</th><th className="px-3 py-2 text-right">Comparative</th></tr>
              </thead>
              <tbody>
                {report.performance.revenueLines.map((l) => (
                  <tr key={l.id} className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">{l.label}</td><td className="px-2 py-1.5 text-center font-mono text-slate-400">{l.noteRef || '—'}</td><td className="px-3 py-1.5 text-right font-mono">{fmt(l.currentAmount)}</td><td className="px-3 py-1.5 text-right font-mono text-slate-500">{fmt(l.comparativeAmount)}</td></tr>
                ))}
                <tr className="border-t border-slate-200 bg-slate-50 font-semibold dark:border-slate-700 dark:bg-slate-800/40"><td colSpan={2} className="px-3 py-1.5">Total Revenue</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.performance.totalRevenue)}</td><td className="px-3 py-1.5 text-right font-mono text-slate-500">{fmt(report.performance.comparativeTotalRevenue)}</td></tr>
                {report.performance.expenseLines.concat(report.performance.depreciationLines).map((l) => (
                  <tr key={l.id} className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">{l.label}</td><td className="px-2 py-1.5 text-center font-mono text-slate-400">{l.noteRef || '—'}</td><td className="px-3 py-1.5 text-right font-mono">{fmt(l.currentAmount)}</td><td className="px-3 py-1.5 text-right font-mono text-slate-500">{fmt(l.comparativeAmount)}</td></tr>
                ))}
                <tr className="border-t border-slate-200 bg-slate-50 font-semibold dark:border-slate-700 dark:bg-slate-800/40"><td colSpan={2} className="px-3 py-1.5">Total Expenses</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.performance.totalExpenses)}</td><td className="px-3 py-1.5 text-right font-mono text-slate-500">{fmt(report.performance.comparativeTotalExpenses)}</td></tr>
                <tr className="border-t-2 border-slate-300 bg-blue-50/50 font-bold dark:border-slate-600 dark:bg-blue-950/30"><td colSpan={2} className="px-3 py-2">Net Surplus / (Deficit)</td><td className="px-3 py-2 text-right font-mono">{fmt(report.performance.netSurplus)}</td><td className="px-3 py-2 text-right font-mono text-slate-500">{fmt(report.performance.comparativeNetSurplus)}</td></tr>
              </tbody>
            </table>
          </div>
        )}

        {show('position') && (
          <div className="overflow-x-auto">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Statement of Financial Position
            </h4>
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-800">
                <tr><th className="px-3 py-2">Category</th><th className="px-3 py-2 text-right">Current ({currency})</th></tr>
              </thead>
              <tbody>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Cash &amp; Bank</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.position.cash)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Receivables</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.position.receivables)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Inventory</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.position.inventory)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Other Assets</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.position.otherAssets)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Net Property, Plant &amp; Equipment</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.position.netPpe)}</td></tr>
                <tr className="border-t border-slate-200 bg-blue-50/50 font-bold dark:border-slate-700 dark:bg-blue-950/30"><td className="px-3 py-2">Total Assets</td><td className="px-3 py-2 text-right font-mono">{fmt(report.position.totalAssets)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Total Liabilities</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.position.totalLiabilities)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Net Assets</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.position.netAssets)}</td></tr>
                <tr className="border-t-2 border-slate-300 bg-blue-50/50 font-bold dark:border-slate-600 dark:bg-blue-950/30"><td className="px-3 py-2">Total Liabilities &amp; Net Assets</td><td className="px-3 py-2 text-right font-mono">{fmt(report.position.totalLiabilitiesAndNetAssets)}</td></tr>
              </tbody>
            </table>
          </div>
        )}

        {show('changes') && (
          <div className="overflow-x-auto">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Statement of Changes in Net Assets
            </h4>
            <table className="w-full min-w-[420px] text-left text-xs">
              <tbody>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Opening Net Assets</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.changesInNetAssets.openingNetAssets)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Net Surplus / (Deficit)</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.changesInNetAssets.netSurplus)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Reserve Adjustments</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.changesInNetAssets.reserveAdjustments)}</td></tr>
                <tr className="border-t-2 border-slate-300 bg-blue-50/50 font-bold dark:border-slate-600 dark:bg-blue-950/30"><td className="px-3 py-2">Closing Net Assets</td><td className="px-3 py-2 text-right font-mono">{fmt(report.changesInNetAssets.closingNetAssets)}</td></tr>
              </tbody>
            </table>
          </div>
        )}

        {show('cash-flow') && (
          <div className="overflow-x-auto">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Statement of Cash Flows (Indirect Method)
            </h4>
            <table className="w-full min-w-[420px] text-left text-xs">
              <tbody>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Operating Cash Flow</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.cashFlow.operatingCashFlow)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Investing Cash Flow</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.cashFlow.investingCashFlow)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Financing Cash Flow</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.cashFlow.financingCashFlow)}</td></tr>
                <tr className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">Opening Cash</td><td className="px-3 py-1.5 text-right font-mono">{fmt(report.cashFlow.openingCash)}</td></tr>
                <tr className="border-t-2 border-slate-300 bg-blue-50/50 font-bold dark:border-slate-600 dark:bg-blue-950/30"><td className="px-3 py-2">Closing Cash &amp; Bank</td><td className="px-3 py-2 text-right font-mono">{fmt(report.cashFlow.closingCash)}</td></tr>
              </tbody>
            </table>
          </div>
        )}

        {show('budget') && (
          <div className="overflow-x-auto">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Budget vs Actual by Fund
            </h4>
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-800">
                <tr><th className="px-3 py-2">Fund</th><th className="px-3 py-2 text-right">Budget</th><th className="px-3 py-2 text-right">Actual</th><th className="px-3 py-2 text-right">Variance</th><th className="px-3 py-2 text-right">Util %</th></tr>
              </thead>
              <tbody>
                {report.budgetVsActual.rows.map((r) => (
                  <tr key={r.fundAccountId} className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5">{r.fundName}</td><td className="px-3 py-1.5 text-right font-mono">{fmt(r.effectiveBudget)}</td><td className="px-3 py-1.5 text-right font-mono">{fmt(r.actualSpent)}</td><td className="px-3 py-1.5 text-right font-mono">{fmt(r.variance)}</td><td className="px-3 py-1.5 text-right font-mono">{r.utilizationPct.toFixed(1)}%</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {show('notes') && (
          <div className="overflow-x-auto">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Notes to the Financial Statements
            </h4>
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-800">
                <tr><th className="px-3 py-2">Note</th><th className="px-3 py-2">Title</th><th className="px-3 py-2 text-right">Current</th><th className="px-3 py-2 text-right">Comparative</th></tr>
              </thead>
              <tbody>
                {report.computedNotes.map((n) => (
                  <tr key={n.id} className="border-t border-slate-100 dark:border-slate-800"><td className="px-3 py-1.5 font-mono">{n.noteNumber}</td><td className="px-3 py-1.5">{n.title}</td><td className="px-3 py-1.5 text-right font-mono">{fmt(n.computedAmount)}</td><td className="px-3 py-1.5 text-right font-mono text-slate-500">{fmt(n.comparativeAmount)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 border-t border-slate-200 pt-5 sm:grid-cols-3 dark:border-slate-700">
          <div>
            <div className="text-[11px] font-semibold uppercase text-slate-500">Prepared by (Bursar)</div>
            <div className="mt-6 border-t border-slate-300 pt-1 text-xs">{activeApproval?.preparedBy || '________________'}</div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase text-slate-500">Signed by (Principal)</div>
            <div className="mt-6 border-t border-slate-300 pt-1 text-xs">{activeApproval?.approvedBy || '________________'}</div>
          </div>
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 p-3 text-center text-[11px] font-semibold text-slate-400">
            OFFICIAL SCHOOL STAMP
            <span className="mt-1 font-normal">As at {report.asAtDate}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function FsSettingsView({
  tenant,
  bundle,
  canEdit,
  onReload,
  onNotify,
}: Omit<FsSharedViewProps, 'activeYear' | 'report' | 'activeApproval'>) {
  const [busy, setBusy] = useState(false);
  const [overdueDays, setOverdueDays] = useState(String(bundle.backupOverdueDays ?? tenant.fsBackupOverdueDays ?? 30));
  const [fundForm, setFundForm] = useState({ name: '', code: '', description: '' });
  const [editingFyId, setEditingFyId] = useState<string | null>(null);
  const [fyForm, setFyForm] = useState({
    label: '2026/27',
    startDate: '2026-07-01',
    endDate: '2027-06-30',
    openingCash: '0',
    openingReceivables: '0',
    openingInventory: '0',
    openingOtherAssets: '0',
    openingPpeCost: '0',
    openingAccumDepr: '0',
    openingPayables: '0',
    openingAccruals: '0',
    openingBorrowings: '0',
    openingNetAssets: '0',
  });

  const resetFyForm = () => {
    setEditingFyId(null);
    setFyForm({
      label: '2026/27',
      startDate: '2026-07-01',
      endDate: '2027-06-30',
      openingCash: '0',
      openingReceivables: '0',
      openingInventory: '0',
      openingOtherAssets: '0',
      openingPpeCost: '0',
      openingAccumDepr: '0',
      openingPayables: '0',
      openingAccruals: '0',
      openingBorrowings: '0',
      openingNetAssets: '0',
    });
  };

  const loadFyForEdit = (fy: FsFinancialYear) => {
    setEditingFyId(fy.id);
    setFyForm({
      label: fy.label,
      startDate: fy.startDate,
      endDate: fy.endDate,
      openingCash: String(minorToMajorUnits(fy.openingBalances.cash || 0)),
      openingReceivables: String(minorToMajorUnits(fy.openingBalances.receivables || 0)),
      openingInventory: String(minorToMajorUnits(fy.openingBalances.inventory || 0)),
      openingOtherAssets: String(minorToMajorUnits(fy.openingBalances.otherAssets || 0)),
      openingPpeCost: String(minorToMajorUnits(fy.openingBalances.ppeCost || 0)),
      openingAccumDepr: String(minorToMajorUnits(fy.openingBalances.accumulatedDepreciation || 0)),
      openingPayables: String(minorToMajorUnits(fy.openingBalances.payables || 0)),
      openingAccruals: String(minorToMajorUnits(fy.openingBalances.accruals || 0)),
      openingBorrowings: String(minorToMajorUnits(fy.openingBalances.borrowings || 0)),
      openingNetAssets: String(minorToMajorUnits(fy.openingBalances.netAssets || 0)),
    });
  };

  const handleSaveThreshold = async () => {
    setBusy(true);
    try {
      await saasApi.updateFsSettings(tenant.id, {
        fsBackupOverdueDays: Math.max(1, Math.min(365, Math.round(Number(overdueDays) || 30))),
      });
      await onReload();
      onNotify('Backup reminder threshold saved.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save settings.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExportJsonBackup = async () => {
    setBusy(true);
    try {
      const payload = await saasApi.downloadFsBackup(tenant.id);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${tenant.slug}-financial-statements-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      await onReload();
      onNotify('Downloaded tenant financial statements JSON backup.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'JSON backup export failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExportExcelBackup = async () => {
    setBusy(true);
    try {
      await saasApi.downloadFsBackup(tenant.id);
      const fileName = await downloadFullFinancialStatementsBackupExcel(tenant, bundle);
      await onReload();
      onNotify(`Downloaded Excel backup (${fileName}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Excel backup export failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddFund = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saasApi.upsertFsFundAccount(tenant.id, {
        name: fundForm.name.trim(),
        code: fundForm.code.trim().toUpperCase(),
        description: fundForm.description.trim() || undefined,
        sortOrder: bundle.fundAccounts.length + 1,
      });
      setFundForm({ name: '', code: '', description: '' });
      await onReload();
      onNotify('Fund account added.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to add fund account.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveYear = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saasApi.upsertFsFinancialYear(tenant.id, {
        id: editingFyId || undefined,
        label: fyForm.label.trim(),
        startDate: fyForm.startDate,
        endDate: fyForm.endDate,
        status: 'open',
        openingBalances: {
          cash: majorToMinorUnits(fyForm.openingCash),
          receivables: majorToMinorUnits(fyForm.openingReceivables),
          inventory: majorToMinorUnits(fyForm.openingInventory),
          otherAssets: majorToMinorUnits(fyForm.openingOtherAssets),
          ppeCost: majorToMinorUnits(fyForm.openingPpeCost),
          accumulatedDepreciation: majorToMinorUnits(fyForm.openingAccumDepr),
          payables: majorToMinorUnits(fyForm.openingPayables),
          accruals: majorToMinorUnits(fyForm.openingAccruals),
          borrowings: majorToMinorUnits(fyForm.openingBorrowings),
          netAssets: majorToMinorUnits(fyForm.openingNetAssets),
        },
      });
      const label = fyForm.label;
      resetFyForm();
      await onReload();
      onNotify(editingFyId ? `Updated financial year ${label}.` : `Created financial year ${label}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save financial year.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Backup & threshold */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <DatabaseBackup className="h-4 w-4 text-blue-600" />
              Per-Tenant Backup &amp; Reminder
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Last backup: <span className="font-mono">{bundle.lastBackupAt ? bundle.lastBackupAt.slice(0, 10) : 'Never'}</span>
              {bundle.backupOverdue && (
                <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
                  Overdue
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <>
                <label className="text-xs text-slate-500">Overdue after (days)</label>
                <input
                  type="number"
                  min="1"
                  max="365"
                  value={overdueDays}
                  onChange={(e) => setOverdueDays(e.target.value)}
                  className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveThreshold}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700"
                >
                  Save
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleExportExcelBackup}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Excel Backup
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleExportJsonBackup}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              JSON Backup
            </button>
          </div>
        </div>
      </div>

      {/* Fund Accounts */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Fund Accounts</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {bundle.fundAccounts.map((f) => (
            <div key={f.id} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <span className="font-semibold">{f.name}</span>
              <span className="font-mono text-[10px] text-slate-500">{f.code}</span>
              {canEdit && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await saasApi.deleteFsFundAccount(tenant.id, f.id);
                      await onReload();
                      onNotify(`Deleted fund ${f.name}.`);
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Cannot delete fund in use.', 'error');
                    }
                  }}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        </div>
        {canEdit && (
          <form onSubmit={handleAddFund} className="mt-3 flex flex-wrap gap-2">
            <input required placeholder="Fund name (e.g. Boarding)" value={fundForm.name} onChange={(e) => setFundForm({ ...fundForm, name: e.target.value })} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
            <input required placeholder="Code (e.g. BRD)" value={fundForm.code} onChange={(e) => setFundForm({ ...fundForm, code: e.target.value })} className="w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
            <button type="submit" disabled={busy} className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white dark:bg-slate-700">
              <Plus className="h-3.5 w-3.5" /> Add Fund
            </button>
          </form>
        )}
      </div>

      {/* Manage Financial Years & Opening Balances */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
          Financial Years &amp; Opening Balances
        </h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {bundle.financialYears.map((fy) => (
            <div key={fy.id} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <span className="font-mono font-semibold">{fy.label}</span>
              <span className="text-[10px] text-slate-500">
                {fy.startDate} → {fy.endDate} ({fy.status})
              </span>
              {canEdit && fy.status === 'open' && (
                <button
                  type="button"
                  title="Edit opening balances"
                  onClick={() => loadFyForEdit(fy)}
                  className="text-slate-400 hover:text-blue-600"
                >
                  <Pencil className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        </div>

        {canEdit && (
          <form onSubmit={handleSaveYear} className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/40">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {editingFyId ? `Editing Financial Year (${fyForm.label})` : 'Add New Financial Year'}
              </span>
              {editingFyId && (
                <button type="button" onClick={resetFyForm} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input required placeholder="Label (e.g. 2026/27)" value={fyForm.label} onChange={(e) => setFyForm({ ...fyForm, label: e.target.value })} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input required type="date" value={fyForm.startDate} onChange={(e) => setFyForm({ ...fyForm, startDate: e.target.value })} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input required type="date" value={fyForm.endDate} onChange={(e) => setFyForm({ ...fyForm, endDate: e.target.value })} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                ['openingCash', 'Open Cash'],
                ['openingReceivables', 'Open Receivables'],
                ['openingInventory', 'Open Inventory'],
                ['openingOtherAssets', 'Open Other Assets'],
                ['openingPpeCost', 'Open PPE Cost'],
                ['openingAccumDepr', 'Open Accum. Depr'],
                ['openingPayables', 'Open Payables'],
                ['openingAccruals', 'Open Accruals'],
                ['openingBorrowings', 'Open Borrowings'],
                ['openingNetAssets', 'Open Net Assets'],
              ].map(([key, label]) => (
                <label key={key} className="block text-[10px] text-slate-500">
                  {label}
                  <input
                    type="number"
                    step="0.01"
                    value={fyForm[key as keyof typeof fyForm]}
                    onChange={(e) => setFyForm({ ...fyForm, [key]: e.target.value })}
                    className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </label>
              ))}
            </div>
            <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
              {editingFyId ? 'Save Financial Year Changes' : 'Create Financial Year'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
