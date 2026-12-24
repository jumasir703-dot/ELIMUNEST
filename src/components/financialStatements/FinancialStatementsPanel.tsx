import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpenCheck,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  FileSpreadsheet,
  LayoutDashboard,
  Loader2,
  RefreshCw,
  Scale,
  Settings,
  TrendingUp,
  Waves,
} from 'lucide-react';
import { saasApi } from '../../lib/api';
import { buildFinancialStatementsReport } from '../../lib/financialStatements';
import type { TenantWorkspaceData, UserRole } from '../../shared/types';
import { FsDashboardView } from './FsDashboardView';
import { FsNotesTrackersView } from './FsNotesTrackersView';
import { FsReportView, FsSettingsView } from './FsReportSettingsView';
import { FsStatementsViews } from './FsStatementsViews';
import { FsTrialBalanceView } from './FsTrialBalanceView';
import type { FsBundlePayload, FsTabId } from './types';

interface FinancialStatementsPanelProps {
  workspace: TenantWorkspaceData;
  currentRole: UserRole;
  readOnly?: boolean;
  onNotify: (title: string, tone?: 'success' | 'error') => void;
}

const NAV_ITEMS: Array<{ id: FsTabId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'performance', label: 'Financial Performance', icon: TrendingUp },
  { id: 'position', label: 'Financial Position', icon: Scale },
  { id: 'changes', label: 'Changes in Net Assets', icon: BookOpenCheck },
  { id: 'cash-flow', label: 'Cash Flow', icon: Waves },
  { id: 'budget', label: 'Budget vs Actual', icon: BarChart3 },
  { id: 'notes', label: 'Notes & Trackers', icon: ClipboardList },
  { id: 'trial-balance', label: 'Trial Balance', icon: FileSpreadsheet },
  { id: 'report', label: 'Report', icon: FileCheck2 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function FinancialStatementsPanel({
  workspace,
  currentRole,
  readOnly = false,
  onNotify,
}: FinancialStatementsPanelProps) {
  const { tenant } = workspace;
  const [activeTab, setActiveTab] = useState<FsTabId>('dashboard');
  const [bundle, setBundle] = useState<FsBundlePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedYearId, setSelectedYearId] = useState<string>('');
  const [seeding, setSeeding] = useState(false);

  const canEdit =
    !readOnly &&
    (currentRole === 'Developer' ||
      currentRole === 'Super Admin' ||
      currentRole === 'Admin' ||
      currentRole === 'Bursar');
  const canApprove =
    currentRole === 'Budget Approver' ||
    currentRole === 'Admin' ||
    currentRole === 'Super Admin' ||
    currentRole === 'Developer';
  const canReopen =
    !readOnly &&
    (currentRole === 'Admin' ||
      currentRole === 'Super Admin' ||
      currentRole === 'Developer');

  const loadBundle = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await saasApi.getFinancialStatementsBundle(tenant.id);
      setBundle(data);
      setSelectedYearId((prev) =>
        prev && data.financialYears.some((y) => y.id === prev)
          ? prev
          : data.financialYears[0]?.id || ''
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load financial statements.');
    } finally {
      setLoading(false);
    }
  }, [tenant.id]);

  useEffect(() => {
    loadBundle();
  }, [loadBundle]);

  const activeYear = useMemo(
    () =>
      bundle?.financialYears.find((y) => y.id === selectedYearId) ||
      bundle?.financialYears[0] ||
      null,
    [bundle, selectedYearId]
  );

  const activeApproval = useMemo(
    () =>
      bundle && activeYear
        ? bundle.approvals.find((a) => a.financialYearId === activeYear.id) || null
        : null,
    [bundle, activeYear]
  );

  const report = useMemo(() => {
    if (!bundle || !activeYear) return null;
    return buildFinancialStatementsReport({
      currency: tenant.currency,
      financialYear: activeYear,
      fundAccounts: bundle.fundAccounts,
      trialBalanceLines: bundle.trialBalanceLines,
      depreciationItems: bundle.depreciationItems,
      feeArrears: bundle.feeArrears,
      otherPayables: bundle.otherPayables,
      accruals: bundle.accruals,
      inventoryItems: bundle.inventoryItems,
      notes: bundle.notes,
      approvedBudgets: workspace.budgets || [],
      budgetsAreMinorUnits: false,
    });
  }, [bundle, activeYear, tenant.currency, workspace.budgets]);

  const handleSeedSample = async () => {
    setSeeding(true);
    try {
      await saasApi.seedSampleFinancialStatements(tenant.id);
      await loadBundle();
      onNotify('Loaded sample FY 2025/26 financial statements.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load sample data.', 'error');
    } finally {
      setSeeding(false);
    }
  };

  if (loading && !bundle) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white p-12 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading Financial Statements...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
        <div className="flex items-center gap-2 font-bold">
          <AlertTriangle className="h-4 w-4" />
          {error}
        </div>
        <button
          type="button"
          onClick={loadBundle}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </div>
    );
  }

  if (!bundle || !activeYear || !report) {
    return (
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
          No Financial Year Configured Yet
        </h3>
        <p className="mx-auto max-w-md text-xs text-slate-500 dark:text-slate-400">
          Create your first financial year in Settings, or load the balanced FY 2025/26 sample statements in development/test environments.
        </p>
        {canEdit && (
          <div className="flex justify-center gap-2">
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedSample}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {seeding ? 'Loading...' : 'Load Sample FY 2025/26'}
            </button>
          </div>
        )}
        {bundle && (
          <div className="pt-4 text-left">
            <FsSettingsView
              tenant={tenant}
              currency={tenant.currency}
              currentRole={currentRole}
              bundle={bundle}
              canEdit={canEdit}
              canApprove={canApprove}
              canReopen={canReopen}
              isLocked={false}
              onNavigateTab={setActiveTab}
              onReload={loadBundle}
              onNotify={onNotify}
            />
          </div>
        )}
      </div>
    );
  }

  const isLocked = activeYear.status === 'closed' || Boolean(activeApproval?.locked);
  const failingChecks = report.checks.filter((c) => !c.passed);

  const sharedProps = {
    tenant,
    currency: tenant.currency,
    currentRole,
    bundle,
    activeYear,
    activeApproval,
    report,
    canEdit,
    canApprove,
    canReopen,
    isLocked,
    onNavigateTab: setActiveTab,
    onReload: loadBundle,
    onNotify,
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation & FY selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 no-print dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  activeTab === item.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={activeYear.id}
            onChange={(e) => setSelectedYearId(e.target.value)}
            aria-label="Select financial year"
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
          >
            {bundle.financialYears.map((y) => (
              <option key={y.id} value={y.id}>
                FY {y.label} ({y.status})
              </option>
            ))}
          </select>
          <span
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold ${
              report.allChecksPassed
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
            }`}
          >
            {report.allChecksPassed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            {report.checks.filter((c) => c.passed).length}/4
          </span>
        </div>
      </div>

      {/* Global failed check alert */}
      {failingChecks.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 no-print dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {failingChecks.length} tie-out check(s) out of balance. Approval &amp; Final PDF are blocked until resolved.
          </div>
          <div className="flex flex-wrap gap-2">
            {failingChecks.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setActiveTab(c.targetTab)}
                className="underline hover:no-underline"
              >
                Open {c.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'dashboard' && <FsDashboardView {...sharedProps} />}
      {(activeTab === 'performance' ||
        activeTab === 'position' ||
        activeTab === 'changes' ||
        activeTab === 'cash-flow' ||
        activeTab === 'budget') && <FsStatementsViews {...sharedProps} mode={activeTab} />}
      {activeTab === 'notes' && <FsNotesTrackersView {...sharedProps} />}
      {activeTab === 'trial-balance' && <FsTrialBalanceView {...sharedProps} />}
      {activeTab === 'report' && <FsReportView {...sharedProps} />}
      {activeTab === 'settings' && (
        <FsSettingsView
          tenant={tenant}
          currency={tenant.currency}
          currentRole={currentRole}
          bundle={bundle}
          canEdit={canEdit}
          canApprove={canApprove}
          canReopen={canReopen}
          isLocked={isLocked}
          onNavigateTab={setActiveTab}
          onReload={loadBundle}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
