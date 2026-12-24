import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Printer,
  Search,
} from 'lucide-react';
import { formatMinorUnits, type FsStatementLine } from '../../lib/financialStatements';
import { downloadFinancialStatementExcel } from '../../lib/financialStatementsExport';
import { downloadAccrualStatementsPdf } from '../../lib/pdfDocuments';
import type { FsSharedViewProps } from './types';

interface StatementViewProps extends FsSharedViewProps {
  mode: 'performance' | 'position' | 'changes' | 'cash-flow' | 'budget';
}

function StatementToolbar({
  title,
  subtitle,
  filter,
  onFilterChange,
  onExportExcel,
  onExportPdf,
  showFilter = true,
}: {
  title: string;
  subtitle: string;
  filter: string;
  onFilterChange: (v: string) => void;
  onExportExcel: () => void;
  onExportPdf: () => void;
  showFilter?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
      <div>
        <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">{title}</h3>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 no-print">
        {showFilter && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={filter}
              onChange={(e) => onFilterChange(e.target.value)}
              placeholder="Filter lines..."
              className="rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        )}
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <Printer className="h-3.5 w-3.5" />
          Print
        </button>
        <button
          type="button"
          onClick={onExportExcel}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          Excel
        </button>
        <button
          type="button"
          onClick={onExportPdf}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Download className="h-3.5 w-3.5" />
          PDF
        </button>
      </div>
    </div>
  );
}

function BalanceRow({
  label,
  passed,
  diffFormatted,
}: {
  label: string;
  passed: boolean;
  diffFormatted: string;
}) {
  return (
    <tr
      className={
        passed
          ? 'bg-emerald-50/70 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
          : 'bg-rose-50/80 text-rose-800 dark:bg-rose-950/30 dark:text-rose-300'
      }
    >
      <td colSpan={2} className="px-4 py-2.5 text-xs font-semibold">
        <span className="inline-flex items-center gap-1.5">
          {passed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
          {label}
        </span>
      </td>
      <td colSpan={2} className="px-4 py-2.5 text-right font-mono text-xs font-bold tabular-nums">
        {passed ? 'Balanced' : `Variance: ${diffFormatted}`}
      </td>
    </tr>
  );
}

export function FsStatementsViews({
  mode,
  tenant,
  currency,
  activeYear,
  activeApproval,
  report,
  onNotify,
}: StatementViewProps) {
  const [filter, setFilter] = useState('');
  const fmt = (minor: number) => formatMinorUnits(minor, currency);
  const q = filter.trim().toLowerCase();

  const matches = (line: FsStatementLine) =>
    !q ||
    line.label.toLowerCase().includes(q) ||
    line.noteRef.toLowerCase().includes(q) ||
    line.fundName.toLowerCase().includes(q) ||
    line.accountCode.toLowerCase().includes(q);

  const exportExcel = async () => {
    try {
      const f = await downloadFinancialStatementExcel(tenant, report, mode);
      onNotify(`Exported ${f}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Excel export failed.', 'error');
    }
  };

  const exportPdf = async () => {
    try {
      const isDraft = !report.allChecksPassed || activeApproval?.status !== 'Approved';
      const f = await downloadAccrualStatementsPdf(tenant, report, mode, {
        isDraft,
        approval: activeApproval,
      });
      onNotify(isDraft ? `Exported DRAFT PDF (${f}).` : `Exported final PDF (${f}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'PDF export failed.', 'error');
    }
  };

  const perfCheck = report.checks.find((c) => c.id === 'surplus_tie_out');
  const posCheck = report.checks.find((c) => c.id === 'position_tie_out');
  const cashCheck = report.checks.find((c) => c.id === 'cash_tie_out');
  const netAssetsCheck = report.checks.find((c) => c.id === 'net_assets_tie_out');

  const renderLines = (lines: FsStatementLine[]) =>
    lines.filter(matches).map((l) => (
      <tr key={l.id} className="border-t border-slate-100 dark:border-slate-800/70">
        <td className="px-4 py-2 text-xs text-slate-800 dark:text-slate-200">
          {l.label}
          <span className="ml-2 text-[10px] text-slate-400">{l.fundName}</span>
        </td>
        <td className="px-3 py-2 text-center font-mono text-xs text-slate-500 dark:text-slate-400">
          {l.noteRef || '—'}
        </td>
        <td className="px-4 py-2 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
          {fmt(l.currentAmount)}
        </td>
        <td className="px-4 py-2 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
          {fmt(l.comparativeAmount)}
        </td>
      </tr>
    ));

  const filteredBudgetRows = useMemo(
    () =>
      report.budgetVsActual.rows.filter(
        (r) => !q || r.fundName.toLowerCase().includes(q) || r.fundCode.toLowerCase().includes(q)
      ),
    [report.budgetVsActual.rows, q]
  );

  if (mode === 'performance') {
    return (
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <StatementToolbar
          title="Statement of Financial Performance"
          subtitle={`Financial Year ${activeYear.label} · Revenue, Gains & Expenses (${currency})`}
          filter={filter}
          onFilterChange={setFilter}
          onExportExcel={exportExcel}
          onExportPdf={exportPdf}
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                <th className="px-4 py-2.5">Description</th>
                <th className="px-3 py-2.5 text-center">Note</th>
                <th className="px-4 py-2.5 text-right">Current ({currency})</th>
                <th className="px-4 py-2.5 text-right">Comparative ({currency})</th>
              </tr>
            </thead>
            <tbody>
              <tr className="bg-slate-50/60 text-xs font-bold text-slate-700 dark:bg-slate-800/30 dark:text-slate-300">
                <td colSpan={4} className="px-4 py-2">REVENUE</td>
              </tr>
              {renderLines(report.performance.revenueLines)}
              <tr className="border-t border-slate-200 bg-slate-50/80 text-xs font-bold dark:border-slate-700 dark:bg-slate-800/40">
                <td colSpan={2} className="px-4 py-2">Total Revenue</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{fmt(report.performance.totalRevenue)}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">{fmt(report.performance.comparativeTotalRevenue)}</td>
              </tr>
              {report.performance.gainLines.length > 0 && (
                <>
                  <tr className="bg-slate-50/60 text-xs font-bold text-slate-700 dark:bg-slate-800/30 dark:text-slate-300">
                    <td colSpan={4} className="px-4 py-2">GAINS</td>
                  </tr>
                  {renderLines(report.performance.gainLines)}
                </>
              )}
              <tr className="bg-slate-50/60 text-xs font-bold text-slate-700 dark:bg-slate-800/30 dark:text-slate-300">
                <td colSpan={4} className="px-4 py-2">EXPENSES &amp; DEPRECIATION</td>
              </tr>
              {renderLines(report.performance.expenseLines)}
              {renderLines(report.performance.depreciationLines)}
              <tr className="border-t border-slate-200 bg-slate-50/80 text-xs font-bold dark:border-slate-700 dark:bg-slate-800/40">
                <td colSpan={2} className="px-4 py-2">Total Expenses</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{fmt(report.performance.totalExpenses)}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">{fmt(report.performance.comparativeTotalExpenses)}</td>
              </tr>
              <tr className="border-t-2 border-slate-300 bg-blue-50/60 text-xs font-bold text-slate-900 dark:border-slate-600 dark:bg-blue-950/30 dark:text-slate-100">
                <td colSpan={2} className="px-4 py-3">Net Surplus / (Deficit) for the Year</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{fmt(report.performance.netSurplus)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">{fmt(report.performance.comparativeNetSurplus)}</td>
              </tr>
              <BalanceRow
                label="Check 1: Revenue + Gains - Expenses = Net Surplus"
                passed={Boolean(perfCheck?.passed)}
                diffFormatted={fmt(perfCheck?.difference || 0)}
              />
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'position') {
    return (
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <StatementToolbar
          title="Statement of Financial Position"
          subtitle={`As at ${report.asAtDate} · Assets, Liabilities & Net Assets (${currency})`}
          filter={filter}
          onFilterChange={setFilter}
          onExportExcel={exportExcel}
          onExportPdf={exportPdf}
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                <th className="px-4 py-2.5">Description</th>
                <th className="px-3 py-2.5 text-center">Note</th>
                <th className="px-4 py-2.5 text-right">Current ({currency})</th>
                <th className="px-4 py-2.5 text-right">Comparative ({currency})</th>
              </tr>
            </thead>
            <tbody>
              <tr className="bg-slate-50/60 text-xs font-bold text-slate-700 dark:bg-slate-800/30 dark:text-slate-300">
                <td colSpan={4} className="px-4 py-2">CURRENT ASSETS</td>
              </tr>
              {renderLines(report.position.cashLines)}
              {renderLines(report.position.receivableLines)}
              {renderLines(report.position.inventoryLines)}
              {renderLines(report.position.otherAssetLines)}
              <tr className="border-t border-slate-200 bg-slate-50/80 text-xs font-bold dark:border-slate-700 dark:bg-slate-800/40">
                <td colSpan={2} className="px-4 py-2">Total Current Assets</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{fmt(report.position.totalCurrentAssets)}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-400">—</td>
              </tr>
              <tr className="bg-slate-50/60 text-xs font-bold text-slate-700 dark:bg-slate-800/30 dark:text-slate-300">
                <td colSpan={4} className="px-4 py-2">NON-CURRENT ASSETS</td>
              </tr>
              <tr className="border-t border-slate-100 text-xs dark:border-slate-800/70">
                <td className="px-4 py-2">Property, Plant &amp; Equipment (Cost)</td>
                <td className="px-3 py-2 text-center font-mono text-slate-400">—</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{fmt(report.position.ppeCost)}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-400">—</td>
              </tr>
              <tr className="border-t border-slate-100 text-xs dark:border-slate-800/70">
                <td className="px-4 py-2">Less: Accumulated Depreciation</td>
                <td className="px-3 py-2 text-center font-mono text-slate-400">—</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{fmt(-report.position.accumulatedDepreciation)}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-400">—</td>
              </tr>
              <tr className="border-t border-slate-200 bg-blue-50/60 text-xs font-bold dark:border-slate-700 dark:bg-blue-950/30">
                <td colSpan={2} className="px-4 py-2.5">TOTAL ASSETS</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(report.position.totalAssets)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">{fmt(report.position.comparativeTotalAssets)}</td>
              </tr>
              <tr className="bg-slate-50/60 text-xs font-bold text-slate-700 dark:bg-slate-800/30 dark:text-slate-300">
                <td colSpan={4} className="px-4 py-2">LIABILITIES</td>
              </tr>
              {renderLines(report.position.payableLines)}
              {renderLines(report.position.accrualLines)}
              {renderLines(report.position.borrowingLines)}
              <tr className="border-t border-slate-200 bg-slate-50/80 text-xs font-bold dark:border-slate-700 dark:bg-slate-800/40">
                <td colSpan={2} className="px-4 py-2">Total Liabilities</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{fmt(report.position.totalLiabilities)}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">{fmt(report.position.comparativeTotalLiabilities)}</td>
              </tr>
              <tr className="border-t border-slate-200 text-xs font-bold dark:border-slate-700">
                <td colSpan={2} className="px-4 py-2">Net Assets / Accumulated Fund</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{fmt(report.position.netAssets)}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">{fmt(report.position.comparativeNetAssets)}</td>
              </tr>
              <tr className="border-t-2 border-slate-300 bg-blue-50/60 text-xs font-bold dark:border-slate-600 dark:bg-blue-950/30">
                <td colSpan={2} className="px-4 py-2.5">TOTAL LIABILITIES &amp; NET ASSETS</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(report.position.totalLiabilitiesAndNetAssets)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">{fmt(report.position.comparativeTotalAssets)}</td>
              </tr>
              <BalanceRow
                label="Check 2: Total Assets = Total Liabilities + Net Assets"
                passed={Boolean(posCheck?.passed)}
                diffFormatted={fmt(posCheck?.difference || 0)}
              />
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'changes') {
    return (
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <StatementToolbar
          title="Statement of Changes in Net Assets"
          subtitle={`Financial Year ${activeYear.label} (${currency})`}
          filter={filter}
          onFilterChange={setFilter}
          onExportExcel={exportExcel}
          onExportPdf={exportPdf}
          showFilter={false}
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                <th className="px-4 py-2.5">Component</th>
                <th className="px-3 py-2.5 text-center">Ref</th>
                <th className="px-4 py-2.5 text-right">Current ({currency})</th>
                <th className="px-4 py-2.5 text-right">Comparative ({currency})</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-slate-100 text-xs dark:border-slate-800/70">
                <td className="px-4 py-2.5 font-medium">Opening Net Assets Balance</td>
                <td className="px-3 py-2.5 text-center font-mono text-slate-400">—</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(report.changesInNetAssets.openingNetAssets)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-400">—</td>
              </tr>
              <tr className="border-t border-slate-100 text-xs dark:border-slate-800/70">
                <td className="px-4 py-2.5 font-medium">Net Surplus / (Deficit) for the Year</td>
                <td className="px-3 py-2.5 text-center font-mono text-slate-400">Perf</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(report.changesInNetAssets.netSurplus)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">{fmt(report.performance.comparativeNetSurplus)}</td>
              </tr>
              <tr className="border-t border-slate-100 text-xs dark:border-slate-800/70">
                <td className="px-4 py-2.5 font-medium">Reserve / Prior-Year Adjustments</td>
                <td className="px-3 py-2.5 text-center font-mono text-slate-400">—</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(report.changesInNetAssets.reserveAdjustments)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-400">—</td>
              </tr>
              <tr className="border-t-2 border-slate-300 bg-blue-50/60 text-xs font-bold dark:border-slate-600 dark:bg-blue-950/30">
                <td colSpan={2} className="px-4 py-3">Closing Net Assets</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{fmt(report.changesInNetAssets.closingNetAssets)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">{fmt(report.changesInNetAssets.comparativeClosingNetAssets)}</td>
              </tr>
              <BalanceRow
                label="Check 4: Closing Net Assets = Net Assets on Financial Position"
                passed={Boolean(netAssetsCheck?.passed)}
                diffFormatted={fmt(netAssetsCheck?.difference || 0)}
              />
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'cash-flow') {
    const cf = report.cashFlow;
    return (
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <StatementToolbar
          title="Statement of Cash Flows (Indirect Method)"
          subtitle={`Financial Year ${activeYear.label} · Starts from Net Surplus and reconciles non-cash & working-capital changes`}
          filter={filter}
          onFilterChange={setFilter}
          onExportExcel={exportExcel}
          onExportPdf={exportPdf}
          showFilter={false}
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                <th className="px-4 py-2.5" colSpan={2}>Cash Flow Line Item</th>
                <th className="px-4 py-2.5 text-right" colSpan={2}>Amount ({currency})</th>
              </tr>
            </thead>
            <tbody className="text-xs">
              <tr className="border-t border-slate-100 font-semibold dark:border-slate-800/70">
                <td colSpan={2} className="px-4 py-2">Net Surplus for the Year</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(cf.netSurplus)}</td>
              </tr>
              <tr className="border-t border-slate-100 dark:border-slate-800/70">
                <td colSpan={2} className="px-4 py-2">Add back: Non-cash Depreciation</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(cf.nonCashDepreciation)}</td>
              </tr>
              <tr className="border-t border-slate-100 dark:border-slate-800/70">
                <td colSpan={2} className="px-4 py-2">(Increase) / Decrease in Fee Receivables</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(-cf.deltaReceivables)}</td>
              </tr>
              <tr className="border-t border-slate-100 dark:border-slate-800/70">
                <td colSpan={2} className="px-4 py-2">(Increase) / Decrease in Inventory</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(-cf.deltaInventory)}</td>
              </tr>
              <tr className="border-t border-slate-100 dark:border-slate-800/70">
                <td colSpan={2} className="px-4 py-2">(Increase) / Decrease in Other Assets</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(-cf.deltaOtherAssets)}</td>
              </tr>
              <tr className="border-t border-slate-100 dark:border-slate-800/70">
                <td colSpan={2} className="px-4 py-2">Increase / (Decrease) in Payables</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(cf.deltaPayables)}</td>
              </tr>
              <tr className="border-t border-slate-100 dark:border-slate-800/70">
                <td colSpan={2} className="px-4 py-2">Increase / (Decrease) in Accruals</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(cf.deltaAccruals)}</td>
              </tr>
              <tr className="border-t border-slate-200 bg-slate-50 font-bold dark:border-slate-700 dark:bg-slate-800/40">
                <td colSpan={2} className="px-4 py-2.5">Net Cash Flows from Operating Activities</td>
                <td colSpan={2} className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(cf.operatingCashFlow)}</td>
              </tr>
              <tr className="border-t border-slate-100 dark:border-slate-800/70">
                <td colSpan={2} className="px-4 py-2">Investing Activities (PPE Additions)</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(cf.investingCashFlow)}</td>
              </tr>
              <tr className="border-t border-slate-100 dark:border-slate-800/70">
                <td colSpan={2} className="px-4 py-2">Financing Activities (Borrowings &amp; Reserves)</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(cf.financingCashFlow)}</td>
              </tr>
              <tr className="border-t border-slate-200 font-semibold dark:border-slate-700">
                <td colSpan={2} className="px-4 py-2">Net Change in Cash &amp; Equivalents</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(cf.netChangeInCash)}</td>
              </tr>
              <tr className="border-t border-slate-100 dark:border-slate-800/70">
                <td colSpan={2} className="px-4 py-2">Cash &amp; Bank at Start of Year</td>
                <td colSpan={2} className="px-4 py-2 text-right font-mono tabular-nums">{fmt(cf.openingCash)}</td>
              </tr>
              <tr className="border-t-2 border-slate-300 bg-blue-50/60 font-bold dark:border-slate-600 dark:bg-blue-950/30">
                <td colSpan={2} className="px-4 py-3">Closing Cash &amp; Bank at End of Year</td>
                <td colSpan={2} className="px-4 py-3 text-right font-mono tabular-nums">{fmt(cf.closingCash)}</td>
              </tr>
              <BalanceRow
                label="Check 3: Closing Cash (Cash Flow) = Cash (Financial Position)"
                passed={Boolean(cashCheck?.passed)}
                diffFormatted={fmt(cashCheck?.difference || 0)}
              />
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Budget vs Actual
  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <StatementToolbar
        title="Budget vs Actual by Fund Account"
        subtitle="Automatically incorporates matching approved budgets from Finance → Budgets where present"
        filter={filter}
        onFilterChange={setFilter}
        onExportExcel={exportExcel}
        onExportPdf={exportPdf}
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-left">
          <thead>
            <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <th className="px-4 py-2.5">Fund Account</th>
              <th className="px-4 py-2.5 text-right">Budget</th>
              <th className="px-4 py-2.5 text-right">Actual</th>
              <th className="px-4 py-2.5 text-right">Commitments</th>
              <th className="px-4 py-2.5 text-right">Variance</th>
              <th className="px-4 py-2.5 text-right">Utilisation</th>
            </tr>
          </thead>
          <tbody className="text-xs">
            {filteredBudgetRows.map((row) => (
              <tr key={row.fundAccountId} className="border-t border-slate-100 dark:border-slate-800/70">
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                  {row.fundName}
                  <span className="ml-2 font-mono text-[10px] text-slate-400">{row.fundCode}</span>
                  {row.approvedModuleBudget > 0 && (
                    <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                      Linked Budget
                    </span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(row.effectiveBudget)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{fmt(row.actualSpent)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">{fmt(row.commitments)}</td>
                <td
                  className={`px-4 py-2.5 text-right font-mono font-semibold tabular-nums ${
                    row.variance >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {fmt(row.variance)}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <div className="inline-flex items-center gap-2">
                    <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                      <div
                        className={`h-full rounded-full ${
                          row.utilizationPct > 100 ? 'bg-rose-500' : 'bg-blue-600'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, row.utilizationPct))}%` }}
                      />
                    </div>
                    <span className="font-mono font-semibold tabular-nums">
                      {row.utilizationPct.toFixed(1)}%
                    </span>
                  </div>
                </td>
              </tr>
            ))}
            <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold dark:border-slate-600 dark:bg-slate-800/50">
              <td className="px-4 py-3">Total All Funds</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">{fmt(report.budgetVsActual.totalBudget)}</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">{fmt(report.budgetVsActual.totalActual)}</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">{fmt(report.budgetVsActual.totalCommitments)}</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">{fmt(report.budgetVsActual.totalVariance)}</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">
                {report.budgetVsActual.overallUtilizationPct.toFixed(1)}%
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
