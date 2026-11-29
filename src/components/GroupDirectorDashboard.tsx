import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  CheckSquare,
  Eye,
  GraduationCap,
  Landmark,
  Lock,
  LogOut,
  Moon,
  Network,
  RefreshCw,
  Search,
  Sun,
  Users,
} from 'lucide-react';
import { saasApi } from '../lib/api';
import type {
  AuthSessionInfo,
  CurrencyCode,
  GroupDirectorAnalyticsPayload,
  GroupSchoolAnalyticsRow,
} from '../shared/types';

interface GroupDirectorDashboardProps {
  authSession: AuthSessionInfo;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSignOut: () => Promise<void>;
}

function formatMoney(amount: number, currency: CurrencyCode = 'KES'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${currency} ${Math.round(safe).toLocaleString()}`;
}

export function GroupDirectorDashboard({
  authSession,
  darkMode,
  onToggleDarkMode,
  onSignOut,
}: GroupDirectorDashboardProps) {
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [payload, setPayload] = useState<GroupDirectorAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'consolidated' | 'school'>('consolidated');
  const [selectedSchoolTenantId, setSelectedSchoolTenantId] = useState<string>('');
  const [schoolSearch, setSchoolSearch] = useState<string>('');

  const loadAnalytics = useCallback(async (groupIdOverride?: string) => {
    setLoading(true);
    setError(null);
    try {
      const targetGroupId =
        groupIdOverride !== undefined ? groupIdOverride : selectedGroupId || undefined;
      const data = await saasApi.getGroupDirectorAnalytics(targetGroupId);
      setPayload(data);
      if (data.selectedGroup?.id && data.selectedGroup.id !== selectedGroupId) {
        setSelectedGroupId(data.selectedGroup.id);
      }
      if (data.schools.length > 0) {
        setSelectedSchoolTenantId((prev) =>
          prev && data.schools.some((s) => s.tenantId === prev) ? prev : data.schools[0].tenantId
        );
      } else {
        setSelectedSchoolTenantId('');
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load School Group executive analytics.'
      );
    } finally {
      setLoading(false);
    }
  }, [selectedGroupId]);

  useEffect(() => {
    loadAnalytics(selectedGroupId || undefined);
  }, [selectedGroupId, loadAnalytics]);

  const filteredSchools = useMemo(() => {
    const rows = payload?.schools || [];
    const q = schoolSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.location.toLowerCase().includes(q) ||
        s.curriculum.toLowerCase().includes(q) ||
        s.plan.toLowerCase().includes(q)
    );
  }, [payload, schoolSearch]);

  const selectedSchool: GroupSchoolAnalyticsRow | undefined = useMemo(
    () =>
      payload?.schools.find((s) => s.tenantId === selectedSchoolTenantId) || payload?.schools[0],
    [payload, selectedSchoolTenantId]
  );

  const selectedGroup = payload?.selectedGroup || null;
  const consolidated = payload?.consolidated || null;

  const totalMasteryCount = consolidated
    ? consolidated.masteryDistribution.EE +
      consolidated.masteryDistribution.ME +
      consolidated.masteryDistribution.AE +
      consolidated.masteryDistribution.BE
    : 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Executive Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex min-h-16 max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Network className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate font-display text-sm font-bold tracking-tight sm:text-base">
                  {selectedGroup ? selectedGroup.name : 'Group Director Analytics Portal'}
                </span>
                <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  <Eye className="h-3 w-3" />
                  Read-Only
                </span>
              </div>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {authSession.user.fullName} ({authSession.user.email}) · Group Director Scope
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {payload && payload.assignedGroups.length > 0 && (
              <select
                aria-label="Select assigned school group"
                value={selectedGroup?.id || ''}
                onChange={(e) => {
                  setSelectedGroupId(e.target.value);
                  setViewMode('consolidated');
                }}
                className="h-9 max-w-[240px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {payload.assignedGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.schoolCount} schools){g.status === 'Suspended' ? ' [Suspended]' : ''}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => loadAnalytics(selectedGroup?.id || undefined)}
              disabled={loading}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => onSignOut()}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] space-y-6 p-4 sm:p-8">
        {error && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <div>
                <p className="font-semibold">Group Portal Access Restricted</p>
                <p className="mt-0.5">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => loadAnalytics(selectedGroupId || undefined)}
              className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold text-red-800 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-200"
            >
              Retry
            </button>
          </div>
        )}

        {loading && !payload && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
              />
            ))}
          </div>
        )}

        {!loading && payload && payload.assignedGroups.length === 0 && (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
            <Lock className="mx-auto h-9 w-9 text-slate-400" />
            <h1 className="mt-3 font-display text-lg font-bold">No Active School Groups Assigned</h1>
            <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500 dark:text-slate-400">
              Your Group Director account does not currently have an active School Group assigned.
              Ask your platform administrator to assign one or more school groups to your account.
            </p>
          </div>
        )}

        {payload && selectedGroup && consolidated && (
          <>
            {/* Strict Read-Only & Group Layer Governance Header */}
            <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-display text-lg font-bold tracking-tight">
                    {selectedGroup.name}
                  </h1>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {selectedGroup.headquarters || 'Multi-School Network'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedGroup.description ||
                    'Centralized executive visibility across member campuses. All individual school records, student enrollments, and ledgers remain strictly read-only.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-xs tabular-nums sm:border-t-0 sm:pt-0 dark:border-slate-800">
                <div>
                  <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    Group Layer Fee
                  </div>
                  <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                    {formatMoney(selectedGroup.feeBreakdown.totalFee, selectedGroup.feeBreakdown.currency)} /{' '}
                    {selectedGroup.feeBreakdown.billingCycle}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    Scope &amp; Viewers
                  </div>
                  <div className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                    {selectedGroup.schoolCount} schools · {selectedGroup.activeViewerCount} active viewers
                  </div>
                </div>
                <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
                  <button
                    type="button"
                    onClick={() => setViewMode('consolidated')}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      viewMode === 'consolidated'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    Consolidated View
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('school')}
                    disabled={payload.schools.length === 0}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
                      viewMode === 'school'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    Individual School View
                  </button>
                </div>
              </div>
            </div>

            {viewMode === 'consolidated' ? (
              <div className="space-y-6">
                {/* 4 Executive KPI Cards */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Consolidated Enrollment
                      </span>
                      <Users className="h-4 w-4 text-blue-600" />
                    </div>
                    <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                      {consolidated.totalActiveLearners.toLocaleString()}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-xs text-slate-500 tabular-nums dark:text-slate-400">
                      <span>Capacity {consolidated.totalLearnerCap.toLocaleString()}</span>
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {consolidated.utilizationPct}% utilized
                      </span>
                    </div>
                    <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-blue-600"
                        style={{ width: `${Math.min(100, consolidated.utilizationPct)}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Network Attendance Rate
                      </span>
                      <CheckSquare className="h-4 w-4 text-emerald-600" />
                    </div>
                    <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                      {consolidated.studentAttendanceRatePct}%
                    </div>
                    <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                      Learners ({consolidated.studentTotalRecords.toLocaleString()} logs)
                    </div>
                    <div className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600 tabular-nums dark:border-slate-800 dark:text-slate-300">
                      Staff attendance:{' '}
                      <span className="font-mono font-semibold">
                        {consolidated.staffAttendanceRatePct}%
                      </span>{' '}
                      ({consolidated.totalTeachers} teachers · {consolidated.totalNonTeachingStaff}{' '}
                      support)
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Academic Performance Mean
                      </span>
                      <GraduationCap className="h-4 w-4 text-violet-600" />
                    </div>
                    <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                      {consolidated.meanScorePct}%
                    </div>
                    <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                      Across {consolidated.totalExamResults.toLocaleString()} graded results
                    </div>
                    <div className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600 tabular-nums dark:border-slate-800 dark:text-slate-300">
                      Exam cycles:{' '}
                      <span className="font-mono font-semibold">
                        {consolidated.publishedExamCycles}/{consolidated.totalExamCycles}
                      </span>{' '}
                      published
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Fee Collection &amp; Recovery
                      </span>
                      <Landmark className="h-4 w-4 text-amber-600" />
                    </div>
                    <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                      {consolidated.collectionRatePct}%
                    </div>
                    <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                      {formatMoney(consolidated.totalCollected, consolidated.primaryCurrency)} of{' '}
                      {formatMoney(consolidated.totalBilled, consolidated.primaryCurrency)}
                    </div>
                    <div className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600 tabular-nums dark:border-slate-800 dark:text-slate-300">
                      Outstanding:{' '}
                      <span className="font-mono font-semibold text-red-600 dark:text-red-400">
                        {formatMoney(consolidated.totalOutstanding, consolidated.primaryCurrency)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Consolidated Mastery & Financial Position */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                      <div className="flex items-center gap-2">
                        <BookOpen className="h-4 w-4 text-blue-600" />
                        <h2 className="font-display text-sm font-bold">
                          Consolidated CBC Mastery &amp; Top Subjects
                        </h2>
                      </div>
                      <span className="font-mono text-xs text-slate-500 tabular-nums">
                        {totalMasteryCount.toLocaleString()} assessed scores
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {[
                        {
                          key: 'EE',
                          label: 'Exceeding',
                          count: consolidated.masteryDistribution.EE,
                          bar: 'bg-emerald-600',
                        },
                        {
                          key: 'ME',
                          label: 'Meeting',
                          count: consolidated.masteryDistribution.ME,
                          bar: 'bg-blue-600',
                        },
                        {
                          key: 'AE',
                          label: 'Approaching',
                          count: consolidated.masteryDistribution.AE,
                          bar: 'bg-amber-500',
                        },
                        {
                          key: 'BE',
                          label: 'Below',
                          count: consolidated.masteryDistribution.BE,
                          bar: 'bg-red-600',
                        },
                      ].map((band) => {
                        const pct =
                          totalMasteryCount > 0
                            ? Math.round((band.count / totalMasteryCount) * 1000) / 10
                            : 0;
                        return (
                          <div
                            key={band.key}
                            className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                          >
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold">{band.label}</span>
                              <span className="font-mono text-[11px] text-slate-500">{band.key}</span>
                            </div>
                            <div className="mt-1.5 font-mono text-lg font-bold tabular-nums">
                              {pct}%
                            </div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              {band.count.toLocaleString()} results
                            </div>
                            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div className={`h-full ${band.bar}`} style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {consolidated.topSubjects.length > 0 && (
                      <div className="pt-1">
                        <div className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Top Performing Subjects Across Group
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {consolidated.topSubjects.slice(0, 6).map((subj) => (
                            <div
                              key={subj.subject}
                              className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                            >
                              <div className="min-w-0">
                                <span className="block truncate font-medium">{subj.subject}</span>
                                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                                  {subj.entries.toLocaleString()} entries
                                </span>
                              </div>
                              <span className="ml-3 shrink-0 font-mono text-sm font-bold text-blue-700 tabular-nums dark:text-blue-400">
                                {subj.meanPct}%
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                      <BarChart3 className="h-4 w-4 text-emerald-600" />
                      <h2 className="font-display text-sm font-bold">
                        Group Financial &amp; Admissions Roll-Up
                      </h2>
                    </div>

                    <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600 dark:text-slate-400">Total Fee Billed</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {formatMoney(consolidated.totalBilled, consolidated.primaryCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600 dark:text-slate-400">
                          Total Fee Collected
                        </span>
                        <span className="font-mono font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                          {formatMoney(consolidated.totalCollected, consolidated.primaryCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600 dark:text-slate-400">
                          Outstanding Receivables
                        </span>
                        <span className="font-mono font-semibold text-red-600 tabular-nums dark:text-red-400">
                          {formatMoney(consolidated.totalOutstanding, consolidated.primaryCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600 dark:text-slate-400">
                          Approved Waivers &amp; Credit Notes
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatMoney(
                            consolidated.totalWaivers + consolidated.totalCreditNotes,
                            consolidated.primaryCurrency
                          )}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600 dark:text-slate-400">
                          Operating Expenses
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatMoney(consolidated.totalExpenses, consolidated.primaryCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2.5 font-semibold">
                        <span>Net Group Cash Position</span>
                        <span
                          className={`font-mono tabular-nums ${
                            consolidated.netPosition >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {formatMoney(consolidated.netPosition, consolidated.primaryCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600 dark:text-slate-400">
                          Admissions Pipeline
                        </span>
                        <span className="font-mono tabular-nums">
                          {consolidated.totalAdmissionsEnrolled} enrolled ·{' '}
                          {consolidated.totalAdmissionsPending} pending
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Member Schools Comparative Table */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                    <div>
                      <h2 className="font-display text-sm font-bold">
                        Individual School Performance, Enrollment, Attendance &amp; Fees (
                        {filteredSchools.length})
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Select any school campus to open its full read-only analytics breakdown.
                        Individual tenant administration remains autonomous.
                      </p>
                    </div>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={schoolSearch}
                        onChange={(e) => setSchoolSearch(e.target.value)}
                        placeholder="Filter member schools..."
                        className="rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  {filteredSchools.length === 0 ? (
                    <p className="py-10 text-center text-xs text-slate-500">
                      No schools assigned to this group match your search filter.
                    </p>
                  ) : (
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                          <tr>
                            <th className="py-2.5 pr-4">School &amp; Independent Plan</th>
                            <th className="py-2.5 pr-4">Enrollment</th>
                            <th className="py-2.5 pr-4">Attendance</th>
                            <th className="py-2.5 pr-4">Exam Mean</th>
                            <th className="py-2.5 pr-4">Fee Collected</th>
                            <th className="py-2.5 pr-4">Outstanding</th>
                            <th className="py-2.5 text-right">Drill-Down</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredSchools.map((s) => (
                            <tr
                              key={s.tenantId}
                              onClick={() => {
                                setSelectedSchoolTenantId(s.tenantId);
                                setViewMode('school');
                              }}
                              className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                            >
                              <td className="py-3 pr-4">
                                <div className="font-semibold text-slate-900 dark:text-slate-100">
                                  {s.name}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                  {s.location} · {s.plan} ({s.status})
                                </div>
                              </td>
                              <td className="py-3 pr-4 font-mono tabular-nums">
                                <div className="font-semibold">
                                  {s.enrollment.activeLearners.toLocaleString()} /{' '}
                                  {s.enrollment.learnerCap.toLocaleString()}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {s.enrollment.teachersCount} teachers ·{' '}
                                  {s.enrollment.utilizationPct}%
                                </div>
                              </td>
                              <td className="py-3 pr-4 font-mono tabular-nums">
                                <div className="font-semibold">
                                  {s.attendance.studentAttendanceRatePct}%
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  Staff {s.attendance.staffAttendanceRatePct}%
                                </div>
                              </td>
                              <td className="py-3 pr-4 font-mono tabular-nums">
                                <div className="font-semibold">{s.performance.meanScorePct}%</div>
                                <div className="text-[11px] text-slate-500">
                                  {s.performance.examResultsCount.toLocaleString()} results
                                </div>
                              </td>
                              <td className="py-3 pr-4 font-mono tabular-nums">
                                <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                                  {formatMoney(s.finance.totalCollected, s.currency)}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {s.finance.collectionRatePct}% of{' '}
                                  {formatMoney(s.finance.totalBilled, s.currency)}
                                </div>
                              </td>
                              <td className="py-3 pr-4 font-mono font-semibold text-red-600 tabular-nums dark:text-red-400">
                                {formatMoney(s.finance.totalOutstanding, s.currency)}
                              </td>
                              <td className="py-3 text-right">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedSchoolTenantId(s.tenantId);
                                    setViewMode('school');
                                  }}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                                >
                                  Inspect
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* Individual School Read-Only Drill-Down */
              selectedSchool && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setViewMode('consolidated')}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        Back to Group Overview
                      </button>
                      <select
                        aria-label="Inspect individual school"
                        value={selectedSchool.tenantId}
                        onChange={(e) => setSelectedSchoolTenantId(e.target.value)}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {payload.schools.map((s) => (
                          <option key={s.tenantId} value={s.tenantId}>
                            {s.name} ({s.enrollment.activeLearners} learners)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                      <Building2 className="h-4 w-4 text-blue-600" />
                      <span>
                        Independent Tenant Plan:{' '}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {selectedSchool.plan}
                        </strong>{' '}
                        · Status:{' '}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {selectedSchool.status}
                        </strong>
                      </span>
                    </div>
                  </div>

                  {/* School KPIs */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        School Enrollment
                      </div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                        {selectedSchool.enrollment.activeLearners.toLocaleString()}
                      </div>
                      <div className="mt-1 text-xs text-slate-500 tabular-nums">
                        Cap {selectedSchool.enrollment.learnerCap.toLocaleString()} (
                        {selectedSchool.enrollment.utilizationPct}%) · Boys{' '}
                        {selectedSchool.enrollment.maleCount} / Girls{' '}
                        {selectedSchool.enrollment.femaleCount}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Staffing &amp; Timetable
                      </div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                        {selectedSchool.enrollment.teachersCount +
                          selectedSchool.enrollment.nonTeachingCount}
                      </div>
                      <div className="mt-1 text-xs text-slate-500 tabular-nums">
                        {selectedSchool.enrollment.teachersCount} teachers ·{' '}
                        {selectedSchool.enrollment.nonTeachingCount} non-teaching ·{' '}
                        {selectedSchool.enrollment.timetableSlotsCount} slots
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Attendance (Learners / Staff)
                      </div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                        {selectedSchool.attendance.studentAttendanceRatePct}% /{' '}
                        {selectedSchool.attendance.staffAttendanceRatePct}%
                      </div>
                      <div className="mt-1 text-xs text-slate-500 tabular-nums">
                        Present {selectedSchool.attendance.studentPresent} · Late{' '}
                        {selectedSchool.attendance.studentLate} · Absent{' '}
                        {selectedSchool.attendance.studentAbsent}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Academic Mean &amp; Fee Collection
                      </div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                        {selectedSchool.performance.meanScorePct}% ·{' '}
                        {selectedSchool.finance.collectionRatePct}%
                      </div>
                      <div className="mt-1 text-xs text-slate-500 tabular-nums">
                        {selectedSchool.academicYear} ({selectedSchool.currentTerm})
                      </div>
                    </div>
                  </div>

                  {/* School Detailed Breakdowns */}
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                    {/* Enrollment by Grade */}
                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <h3 className="border-b border-slate-200 pb-3 font-display text-sm font-bold dark:border-slate-800">
                        Grade-Level Enrollment Distribution
                      </h3>
                      {selectedSchool.enrollment.gradeBreakdown.length === 0 ? (
                        <p className="py-6 text-center text-xs text-slate-500">
                          No active learners enrolled yet.
                        </p>
                      ) : (
                        <div className="mt-3 max-h-80 space-y-2.5 overflow-y-auto pr-1">
                          {selectedSchool.enrollment.gradeBreakdown.map((g) => {
                            const maxCount = Math.max(
                              1,
                              ...selectedSchool.enrollment.gradeBreakdown.map((x) => x.count)
                            );
                            const widthPct = Math.round((g.count / maxCount) * 100);
                            return (
                              <div key={g.grade} className="space-y-1 text-xs">
                                <div className="flex items-center justify-between">
                                  <span className="font-medium">{g.grade}</span>
                                  <span className="font-mono font-semibold tabular-nums">
                                    {g.count.toLocaleString()}
                                  </span>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                  <div
                                    className="h-full rounded-full bg-blue-600"
                                    style={{ width: `${widthPct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Subject & Grade Exam Performance */}
                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <h3 className="border-b border-slate-200 pb-3 font-display text-sm font-bold dark:border-slate-800">
                        Subject Performance &amp; Mastery
                      </h3>
                      <div className="mt-3 grid grid-cols-4 gap-2 text-center font-mono text-xs tabular-nums">
                        <div className="rounded-lg border border-slate-200 p-2 dark:border-slate-800">
                          <div className="text-[10px] text-slate-500">EE</div>
                          <div className="font-bold text-emerald-600">
                            {selectedSchool.performance.masteryDistribution.EE}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-2 dark:border-slate-800">
                          <div className="text-[10px] text-slate-500">ME</div>
                          <div className="font-bold text-blue-600">
                            {selectedSchool.performance.masteryDistribution.ME}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-2 dark:border-slate-800">
                          <div className="text-[10px] text-slate-500">AE</div>
                          <div className="font-bold text-amber-600">
                            {selectedSchool.performance.masteryDistribution.AE}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-200 p-2 dark:border-slate-800">
                          <div className="text-[10px] text-slate-500">BE</div>
                          <div className="font-bold text-red-600">
                            {selectedSchool.performance.masteryDistribution.BE}
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 max-h-60 space-y-2 overflow-y-auto pr-1">
                        {selectedSchool.performance.subjectMeans.length === 0 ? (
                          <p className="py-4 text-center text-xs text-slate-500">
                            No subject exam records available.
                          </p>
                        ) : (
                          selectedSchool.performance.subjectMeans.map((subj) => (
                            <div
                              key={subj.subject}
                              className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-xs dark:border-slate-800"
                            >
                              <span className="truncate font-medium">{subj.subject}</span>
                              <span className="ml-2 shrink-0 font-mono font-semibold text-blue-700 tabular-nums dark:text-blue-400">
                                {subj.meanPct}% ({subj.entries})
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* Fee Analytics (Read-Only) */}
                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <h3 className="border-b border-slate-200 pb-3 font-display text-sm font-bold dark:border-slate-800">
                        Campus Fee &amp; Financial Ledger (Read-Only)
                      </h3>
                      <div className="mt-2 divide-y divide-slate-100 text-xs dark:divide-slate-800">
                        <div className="flex items-center justify-between py-2.5">
                          <span className="text-slate-600 dark:text-slate-400">Total Billed</span>
                          <span className="font-mono font-semibold tabular-nums">
                            {formatMoney(selectedSchool.finance.totalBilled, selectedSchool.currency)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-2.5">
                          <span className="text-slate-600 dark:text-slate-400">Total Collected</span>
                          <span className="font-mono font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                            {formatMoney(
                              selectedSchool.finance.totalCollected,
                              selectedSchool.currency
                            )}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-2.5">
                          <span className="text-slate-600 dark:text-slate-400">
                            Outstanding Fees
                          </span>
                          <span className="font-mono font-semibold text-red-600 tabular-nums dark:text-red-400">
                            {formatMoney(
                              selectedSchool.finance.totalOutstanding,
                              selectedSchool.currency
                            )}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-2.5">
                          <span className="text-slate-600 dark:text-slate-400">Collection Rate</span>
                          <span className="font-mono font-semibold tabular-nums">
                            {selectedSchool.finance.collectionRatePct}%
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-2.5">
                          <span className="text-slate-600 dark:text-slate-400">Waivers Applied</span>
                          <span className="font-mono tabular-nums">
                            {formatMoney(
                              selectedSchool.finance.waiversTotal,
                              selectedSchool.currency
                            )}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-2.5">
                          <span className="text-slate-600 dark:text-slate-400">Credit Notes</span>
                          <span className="font-mono tabular-nums">
                            {formatMoney(
                              selectedSchool.finance.creditNotesTotal,
                              selectedSchool.currency
                            )}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-2.5">
                          <span className="text-slate-600 dark:text-slate-400">
                            Recorded Expenses
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatMoney(
                              selectedSchool.finance.expensesTotal,
                              selectedSchool.currency
                            )}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-2.5 font-semibold">
                          <span>Campus Net Position</span>
                          <span
                            className={`font-mono tabular-nums ${
                              selectedSchool.finance.netPosition >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {formatMoney(selectedSchool.finance.netPosition, selectedSchool.currency)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )
            )}
          </>
        )}
      </main>
    </div>
  );
}
