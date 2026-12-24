import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  ClipboardCheck,
  DatabaseBackup,
  Landmark,
  PieChart,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { formatMinorUnits } from '../../lib/financialStatements';
import type { FsSharedViewProps } from './types';

export function FsDashboardView({
  tenant,
  currency,
  currentRole,
  bundle,
  activeYear,
  activeApproval,
  report,
  onNavigateTab,
}: FsSharedViewProps) {
  const fmt = (minor: number) => formatMinorUnits(minor, currency);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const cashCheck = report.checks.find((c) => c.id === 'cash_tie_out');
  const netAssetsCheck = report.checks.find((c) => c.id === 'net_assets_tie_out');
  const backupOverdue = Boolean(bundle.backupOverdue);
  const trackersCount =
    bundle.depreciationItems.filter((i) => i.financialYearId === activeYear.id).length +
    bundle.feeArrears.filter((i) => i.financialYearId === activeYear.id).length +
    bundle.otherPayables.filter((i) => i.financialYearId === activeYear.id).length +
    bundle.accruals.filter((i) => i.financialYearId === activeYear.id).length +
    bundle.inventoryItems.filter((i) => i.financialYearId === activeYear.id).length;

  const cards = [
    {
      label: 'Net Surplus / (Deficit)',
      value: fmt(report.performance.netSurplus),
      sub: `Revenue + Gains less Expenses (${activeYear.label})`,
      icon: TrendingUp,
      accent: report.performance.netSurplus >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400',
      tab: 'performance' as const,
    },
    {
      label: 'Net Assets',
      value: fmt(report.position.netAssets),
      sub: `Total Assets ${fmt(report.position.totalAssets)}`,
      icon: Landmark,
      accent: 'text-blue-600 dark:text-blue-400',
      tab: 'position' as const,
    },
    {
      label: 'Closing Fund Balance',
      value: fmt(report.changesInNetAssets.closingNetAssets),
      sub: `Opening ${fmt(report.changesInNetAssets.openingNetAssets)}`,
      icon: Wallet,
      accent: 'text-slate-900 dark:text-slate-100',
      tab: 'changes' as const,
    },
    {
      label: 'Closing Cash & Bank',
      value: fmt(report.cashFlow.closingCash),
      sub: `Operating CF ${fmt(report.cashFlow.operatingCashFlow)}`,
      icon: Banknote,
      accent: 'text-emerald-600 dark:text-emerald-400',
      tab: 'cash-flow' as const,
    },
    {
      label: 'Budget Utilisation',
      value: `${report.budgetVsActual.overallUtilizationPct.toFixed(1)}%`,
      sub: `${fmt(report.budgetVsActual.totalActual)} of ${fmt(report.budgetVsActual.totalBudget)}`,
      icon: PieChart,
      accent:
        report.budgetVsActual.overallUtilizationPct > 100
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-indigo-600 dark:text-indigo-400',
      tab: 'budget' as const,
    },
    {
      label: 'Notes & Trackers',
      value: `${report.computedNotes.length} notes`,
      sub: `${trackersCount} supporting schedule lines`,
      icon: ClipboardCheck,
      accent: 'text-slate-900 dark:text-slate-100',
      tab: 'notes' as const,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
            {greeting}, {currentRole}
          </p>
          <h2 className="mt-0.5 text-lg font-bold text-slate-900 dark:text-slate-100">
            {tenant.name} — Financial Statements ({activeYear.label})
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Accrual-based reporting as at <span className="font-mono">{report.asAtDate}</span> · Status:{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {activeApproval?.status || (activeYear.status === 'closed' ? 'Approved' : 'Draft')}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigateTab(cashCheck?.targetTab || 'cash-flow')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
              cashCheck?.passed
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300'
            }`}
          >
            {cashCheck?.passed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            Cash tie-out: {cashCheck?.passed ? 'Balanced' : `Diff ${fmt(cashCheck?.difference || 0)}`}
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab(netAssetsCheck?.targetTab || 'changes')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
              netAssetsCheck?.passed
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-300'
            }`}
          >
            {netAssetsCheck?.passed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            Net assets tie-out: {netAssetsCheck?.passed ? 'Balanced' : `Diff ${fmt(netAssetsCheck?.difference || 0)}`}
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('settings')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
              backupOverdue
                ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300'
                : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            <DatabaseBackup className="h-3.5 w-3.5" />
            {backupOverdue ? 'Backup overdue' : 'Backup current'}
          </button>
        </div>
      </div>

      {/* Six summary cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={() => onNavigateTab(card.tab)}
              className="group rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-700"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{card.label}</span>
                <Icon className="h-4 w-4 text-slate-400 group-hover:text-blue-500" />
              </div>
              <div className={`mt-2 font-mono text-2xl font-bold tabular-nums ${card.accent}`}>
                {card.value}
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>{card.sub}</span>
                <ArrowRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
              </div>
            </button>
          );
        })}
      </div>

      {/* Live balance checks grid */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-2 pb-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Statement Integrity &amp; Tie-Out Checks
          </h3>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            TB Dr {fmt(report.trialBalanceTotals.totalDebits)} · Cr {fmt(report.trialBalanceTotals.totalCredits)}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {report.checks.map((chk) => (
            <button
              key={chk.id}
              type="button"
              onClick={() => onNavigateTab(chk.targetTab)}
              className={`flex items-start justify-between gap-3 rounded-lg border p-3.5 text-left transition-colors ${
                chk.passed
                  ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/20'
                  : 'border-rose-200 bg-rose-50/60 hover:bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/30'
              }`}
            >
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                  {chk.passed ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                  )}
                  {chk.label}
                </div>
                <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">{chk.formula}</p>
              </div>
              <div className="text-right font-mono text-xs font-semibold tabular-nums">
                {chk.passed ? (
                  <span className="text-emerald-700 dark:text-emerald-300">Balanced</span>
                ) : (
                  <span className="text-rose-700 dark:text-rose-300">
                    Diff: {fmt(chk.difference)}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
