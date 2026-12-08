import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  BookOpenCheck,
  Building2,
  Calendar,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  GraduationCap,
  Landmark,
  LayoutGrid,
  Lock,
  LogOut,
  Megaphone,
  Moon,
  Network,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  Sun,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { saasApi } from '../lib/api';
import {
  type AuthSessionInfo,
  type CurrencyCode,
  type DayOfWeek,
  type GroupDirectorAnalyticsPayload,
  type GroupSchoolAnalyticsRow,
  type TenantWorkspaceData,
} from '../shared/types';

const DAYS_OF_WEEK: DayOfWeek[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
import {
  AnalyticsChart,
  ChartTypeSwitcher,
  VIBRANT_CHART_PALETTE,
  type AnalyticsChartDatum,
  type ChartMode,
} from './AnalyticsChart';

const AnalyticsDashboard = lazy(() =>
  import('./AnalyticsDashboard').then((m) => ({ default: m.AnalyticsDashboard }))
);
const AdmissionsModule = lazy(() =>
  import('./AdmissionsModule').then((m) => ({ default: m.AdmissionsModule }))
);
const TimetableModule = lazy(() =>
  import('./TimetableModule').then((m) => ({ default: m.TimetableModule }))
);
const AttendanceModule = lazy(() =>
  import('./AttendanceModule').then((m) => ({ default: m.AttendanceModule }))
);
const ExamsModule = lazy(() =>
  import('./ExamsModule').then((m) => ({ default: m.ExamsModule }))
);
const TeacherAcademicsModule = lazy(() =>
  import('./TeacherAcademicsModule').then((m) => ({ default: m.TeacherAcademicsModule }))
);
const FinanceModule = lazy(() =>
  import('./FinanceModule').then((m) => ({ default: m.FinanceModule }))
);
const CommunicationsModule = lazy(() =>
  import('./CommunicationsModule').then((m) => ({ default: m.CommunicationsModule }))
);
const SettingsModule = lazy(() =>
  import('./SettingsModule').then((m) => ({ default: m.SettingsModule }))
);

interface GroupDirectorDashboardProps {
  authSession: AuthSessionInfo;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSignOut: () => Promise<void>;
}

type SchoolInspectionTab = 'academics' | 'finance' | 'students' | 'staff';

type SchoolModuleView =
  | 'overview'
  | 'analytics'
  | 'admissions'
  | 'timetable'
  | 'attendance'
  | 'exams'
  | 'academics'
  | 'fees'
  | 'communications'
  | 'settings';

const VALID_SCHOOL_MODULES: ReadonlySet<string> = new Set<string>([
  'analytics',
  'admissions',
  'timetable',
  'attendance',
  'exams',
  'academics',
  'fees',
  'communications',
  'settings',
]);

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

  // Chart Type Switchers (Bar, Pie, Line) - Theme-independent vibrant colors
  const [masterChartMode, setMasterChartMode] = useState<ChartMode>('bar');
  const [consGradeExamMode, setConsGradeExamMode] = useState<ChartMode>('bar');
  const [consSubjectMode, setConsSubjectMode] = useState<ChartMode>('bar');
  const [consAttendanceMode, setConsAttendanceMode] = useState<ChartMode>('line');
  const [consFeeMode, setConsFeeMode] = useState<ChartMode>('pie');
  const [consExpenseCatMode, setConsExpenseCatMode] = useState<ChartMode>('pie');
  const [consSchoolCompareMode, setConsSchoolCompareMode] = useState<ChartMode>('bar');
  const [consCompareMetric, setConsCompareMetric] = useState<
    'collected' | 'expenses' | 'outstanding' | 'meanScore'
  >('collected');

  const [schoolGradeExamMode, setSchoolGradeExamMode] = useState<ChartMode>('bar');
  const [schoolSubjectMode, setSchoolSubjectMode] = useState<ChartMode>('bar');
  const [schoolEnrollmentMode, setSchoolEnrollmentMode] = useState<ChartMode>('bar');
  const [schoolFeeChartMode, setSchoolFeeChartMode] = useState<ChartMode>('pie');
  const [schoolExpenseCatMode, setSchoolExpenseCatMode] = useState<ChartMode>('pie');
  const [schoolAttTrendMode, setSchoolAttTrendMode] = useState<ChartMode>('line');

  // Individual School Read-Only Inspection State
  const [schoolModuleView, setSchoolModuleView] = useState<SchoolModuleView>('overview');
  const [schoolTab, setSchoolTab] = useState<SchoolInspectionTab>('academics');
  const [schoolWorkspacesByKey, setSchoolWorkspacesByKey] = useState<
    Record<string, TenantWorkspaceData>
  >({});
  const [schoolWorkspaceLoading, setSchoolWorkspaceLoading] = useState<boolean>(false);
  const [schoolWorkspaceError, setSchoolWorkspaceError] = useState<string | null>(null);
  const [directorNotice, setDirectorNotice] = useState<{
    title: string;
    tone: 'success' | 'error' | 'info';
  } | null>(null);

  const [studentQuery, setStudentQuery] = useState('');
  const [studentGradeFilter, setStudentGradeFilter] = useState('All');
  const [studentPage, setStudentPage] = useState(1);

  const [invoiceQuery, setInvoiceQuery] = useState('');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState('All');
  const [invoicePage, setInvoicePage] = useState(1);

  const [expenseQuery, setExpenseQuery] = useState('');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState('All');
  const [expensePage, setExpensePage] = useState(1);

  const [staffQuery, setStaffQuery] = useState('');
  const [timetableDayFilter, setTimetableDayFilter] = useState<DayOfWeek | 'All'>('Monday');

  const pushDirectorNotice = useCallback(
    (title: string, tone: 'success' | 'error' | 'info' = 'success') => {
      setDirectorNotice({ title, tone });
    },
    []
  );

  useEffect(() => {
    if (!directorNotice) return;
    const timer = window.setTimeout(() => setDirectorNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [directorNotice]);

  const handleMasterChartModeChange = (mode: ChartMode) => {
    setMasterChartMode(mode);
    setConsGradeExamMode(mode);
    setConsSubjectMode(mode);
    setConsAttendanceMode(mode);
    setConsFeeMode(mode);
    setConsExpenseCatMode(mode);
    setConsSchoolCompareMode(mode);
    setSchoolGradeExamMode(mode);
    setSchoolSubjectMode(mode);
    setSchoolEnrollmentMode(mode);
    setSchoolFeeChartMode(mode);
    setSchoolExpenseCatMode(mode);
    setSchoolAttTrendMode(mode);
  };

  const resetSchoolFilters = () => {
    setStudentQuery('');
    setStudentGradeFilter('All');
    setStudentPage(1);
    setInvoiceQuery('');
    setInvoiceStatusFilter('All');
    setInvoicePage(1);
    setExpenseQuery('');
    setExpenseCategoryFilter('All');
    setExpensePage(1);
    setStaffQuery('');
    setTimetableDayFilter('Monday');
  };

  const loadAnalytics = useCallback(
    async (groupIdOverride?: string) => {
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
    },
    [selectedGroupId]
  );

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

  const activeSchoolWorkspaceKey =
    selectedSchool && selectedGroup
      ? `${selectedGroup.id}::${selectedSchool.tenantId}`
      : selectedSchool
      ? `default::${selectedSchool.tenantId}`
      : '';
  const activeSchoolWorkspace = activeSchoolWorkspaceKey
    ? schoolWorkspacesByKey[activeSchoolWorkspaceKey] || null
    : null;

  const loadSchoolWorkspace = useCallback(
    async (tenantId: string, groupId?: string, force = false) => {
      if (!tenantId) return;
      const cacheKey = `${groupId || 'default'}::${tenantId}`;
      if (!force && schoolWorkspacesByKey[cacheKey]) return;
      setSchoolWorkspaceLoading(true);
      setSchoolWorkspaceError(null);
      try {
        const ws = await saasApi.getGroupDirectorSchoolWorkspace(tenantId, groupId);
        setSchoolWorkspacesByKey((prev) => ({ ...prev, [cacheKey]: ws }));
      } catch (err) {
        setSchoolWorkspaceError(
          err instanceof Error ? err.message : 'Unable to load read-only school module workspace.'
        );
      } finally {
        setSchoolWorkspaceLoading(false);
      }
    },
    [schoolWorkspacesByKey]
  );

  useEffect(() => {
    if (viewMode !== 'school' || !selectedSchool?.tenantId) return;
    if (!activeSchoolWorkspace) {
      void loadSchoolWorkspace(selectedSchool.tenantId, selectedGroup?.id);
    }
  }, [viewMode, selectedSchool?.tenantId, selectedGroup?.id, activeSchoolWorkspace, loadSchoolWorkspace]);

  const handleModuleNavigate = useCallback((moduleName: string) => {
    const clean = (moduleName || '').split(':')[0];
    if (clean === 'overview') {
      setSchoolModuleView('overview');
      return;
    }
    if (VALID_SCHOOL_MODULES.has(clean)) {
      setSchoolModuleView(clean as SchoolModuleView);
    }
  }, []);

  const totalMasteryCount = consolidated
    ? consolidated.masteryDistribution.EE +
      consolidated.masteryDistribution.ME +
      consolidated.masteryDistribution.AE +
      consolidated.masteryDistribution.BE
    : 0;

  // Consolidated Chart Datasets (Theme-Independent Vibrant Colors)
  const consolidatedGradeExamChartData: AnalyticsChartDatum[] = useMemo(() => {
    if (!consolidated) return [];
    return consolidated.gradeMeans.map((g, idx) => ({
      id: g.grade,
      label: g.grade,
      shortLabel: g.grade.replace('Grade ', 'G'),
      value: g.meanPct,
      secondaryLabel: `${g.entries.toLocaleString()} results`,
      color: VIBRANT_CHART_PALETTE[idx % VIBRANT_CHART_PALETTE.length],
    }));
  }, [consolidated]);

  const consolidatedSubjectChartData: AnalyticsChartDatum[] = useMemo(() => {
    if (!consolidated) return [];
    return consolidated.topSubjects.slice(0, 8).map((s, idx) => ({
      id: s.subject,
      label: s.subject,
      shortLabel: s.subject.length > 10 ? `${s.subject.slice(0, 9)}…` : s.subject,
      value: s.meanPct,
      secondaryLabel: `${s.entries.toLocaleString()} entries`,
      color: VIBRANT_CHART_PALETTE[(idx + 2) % VIBRANT_CHART_PALETTE.length],
    }));
  }, [consolidated]);

  const consolidatedAttendanceChartData: AnalyticsChartDatum[] = useMemo(() => {
    if (!consolidated) return [];
    return consolidated.attendanceTrend.map((pt, idx) => ({
      id: pt.date,
      label: pt.date,
      shortLabel: pt.date.slice(5),
      value: pt.ratePct,
      secondaryLabel: `${pt.present.toLocaleString()}/${pt.total.toLocaleString()}`,
      color: VIBRANT_CHART_PALETTE[(idx + 4) % VIBRANT_CHART_PALETTE.length],
    }));
  }, [consolidated]);

  const consolidatedFeeChartData: AnalyticsChartDatum[] = useMemo(() => {
    if (!consolidated) return [];
    return [
      {
        id: 'collected',
        label: 'Fee Collected',
        shortLabel: 'Collected',
        value: consolidated.totalCollected,
        secondaryLabel: `${consolidated.collectionRatePct}% recovery`,
        color: '#10B981',
      },
      {
        id: 'outstanding',
        label: 'Outstanding Fees',
        shortLabel: 'Outstanding',
        value: consolidated.totalOutstanding,
        secondaryLabel: 'Unpaid balances',
        color: '#E11D48',
      },
      {
        id: 'expenses',
        label: 'Operating Expenses',
        shortLabel: 'Expenses',
        value: consolidated.totalExpenses,
        secondaryLabel: 'Approved spend',
        color: '#F59E0B',
      },
      {
        id: 'waivers',
        label: 'Waivers & Credit Notes',
        shortLabel: 'Waivers/CN',
        value: consolidated.totalWaivers + consolidated.totalCreditNotes,
        secondaryLabel: 'Relief granted',
        color: '#8B5CF6',
      },
    ];
  }, [consolidated]);

  const consolidatedExpenseCategoryData: AnalyticsChartDatum[] = useMemo(() => {
    if (!consolidated) return [];
    return consolidated.expenseByCategory.map((cat, idx) => ({
      id: cat.category,
      label: cat.category,
      shortLabel: cat.category.split(' ')[0],
      value: cat.amount,
      secondaryLabel: `${cat.count} vouchers`,
      color: VIBRANT_CHART_PALETTE[(idx + 5) % VIBRANT_CHART_PALETTE.length],
    }));
  }, [consolidated]);

  const consolidatedSchoolComparisonData: AnalyticsChartDatum[] = useMemo(() => {
    const schoolsList = payload?.schools || [];
    return schoolsList.map((s, idx) => {
      let value = s.finance.totalCollected;
      let secondary = `${s.finance.collectionRatePct}% rate`;
      if (consCompareMetric === 'expenses') {
        value = s.finance.expensesTotal;
        secondary = `${s.finance.expenseByCategory.length} categories`;
      } else if (consCompareMetric === 'outstanding') {
        value = s.finance.totalOutstanding;
        secondary = `Billed ${formatMoney(s.finance.totalBilled, s.currency)}`;
      } else if (consCompareMetric === 'meanScore') {
        value = s.performance.meanScorePct;
        secondary = `${s.performance.examResultsCount.toLocaleString()} results`;
      }
      return {
        id: s.tenantId,
        label: s.name,
        shortLabel: s.name.length > 12 ? `${s.name.slice(0, 11)}…` : s.name,
        value,
        secondaryLabel: secondary,
        color: VIBRANT_CHART_PALETTE[idx % VIBRANT_CHART_PALETTE.length],
      };
    });
  }, [payload, consCompareMetric]);

  // Individual School Chart Datasets
  const schoolGradeExamChartData: AnalyticsChartDatum[] = useMemo(() => {
    if (!selectedSchool) return [];
    return selectedSchool.performance.gradeMeans.map((g, idx) => ({
      id: g.grade,
      label: g.grade,
      shortLabel: g.grade.replace('Grade ', 'G'),
      value: g.meanPct,
      secondaryLabel: `${g.entries} entries`,
      color: VIBRANT_CHART_PALETTE[idx % VIBRANT_CHART_PALETTE.length],
    }));
  }, [selectedSchool]);

  const schoolSubjectChartData: AnalyticsChartDatum[] = useMemo(() => {
    if (!selectedSchool) return [];
    return selectedSchool.performance.subjectMeans.map((s, idx) => ({
      id: s.subject,
      label: s.subject,
      shortLabel: s.subject.length > 10 ? `${s.subject.slice(0, 9)}…` : s.subject,
      value: s.meanPct,
      secondaryLabel: `${s.entries} marks`,
      color: VIBRANT_CHART_PALETTE[(idx + 2) % VIBRANT_CHART_PALETTE.length],
    }));
  }, [selectedSchool]);

  const schoolEnrollmentChartData: AnalyticsChartDatum[] = useMemo(() => {
    if (!selectedSchool) return [];
    return selectedSchool.enrollment.gradeBreakdown.map((g, idx) => ({
      id: g.grade,
      label: g.grade,
      shortLabel: g.grade.replace('Grade ', 'G'),
      value: g.count,
      secondaryLabel: 'Learners',
      color: VIBRANT_CHART_PALETTE[(idx + 4) % VIBRANT_CHART_PALETTE.length],
    }));
  }, [selectedSchool]);

  const schoolFeeChartData: AnalyticsChartDatum[] = useMemo(() => {
    if (!selectedSchool) return [];
    return [
      {
        id: 'collected',
        label: 'Fee Collected',
        shortLabel: 'Collected',
        value: selectedSchool.finance.totalCollected,
        secondaryLabel: `${selectedSchool.finance.collectionRatePct}% of billed`,
        color: '#10B981',
      },
      {
        id: 'pending',
        label: 'Pending Balance',
        shortLabel: 'Pending',
        value: selectedSchool.finance.pendingInvoicesAmount,
        secondaryLabel: `${selectedSchool.finance.invoiceStatusCounts.pending + selectedSchool.finance.invoiceStatusCounts.partial} invoices`,
        color: '#F59E0B',
      },
      {
        id: 'overdue',
        label: 'Overdue Arrears',
        shortLabel: 'Overdue',
        value: selectedSchool.finance.overdueInvoicesAmount,
        secondaryLabel: `${selectedSchool.finance.invoiceStatusCounts.overdue} overdue`,
        color: '#E11D48',
      },
      {
        id: 'expenses',
        label: 'Expenses',
        shortLabel: 'Expenses',
        value: selectedSchool.finance.expensesTotal,
        secondaryLabel: 'Non-voided spend',
        color: '#8B5CF6',
      },
      {
        id: 'waivers',
        label: 'Waivers & Credit Notes',
        shortLabel: 'Waivers/CN',
        value: selectedSchool.finance.waiversTotal + selectedSchool.finance.creditNotesTotal,
        secondaryLabel: 'Adjustments',
        color: '#06B6D4',
      },
    ];
  }, [selectedSchool]);

  const schoolExpenseCategoryData: AnalyticsChartDatum[] = useMemo(() => {
    if (!selectedSchool) return [];
    return selectedSchool.finance.expenseByCategory.map((cat, idx) => ({
      id: cat.category,
      label: cat.category,
      shortLabel: cat.category.split(' ')[0],
      value: cat.amount,
      secondaryLabel: `${cat.count} vouchers`,
      color: VIBRANT_CHART_PALETTE[(idx + 1) % VIBRANT_CHART_PALETTE.length],
    }));
  }, [selectedSchool]);

  const schoolAttTrendData: AnalyticsChartDatum[] = useMemo(() => {
    if (!selectedSchool) return [];
    return selectedSchool.attendance.dailyTrend.map((d, idx) => ({
      id: d.date,
      label: d.date,
      shortLabel: d.date.slice(5),
      value: d.ratePct,
      secondaryLabel: `${d.present}/${d.total} present`,
      color: VIBRANT_CHART_PALETTE[(idx + 3) % VIBRANT_CHART_PALETTE.length],
    }));
  }, [selectedSchool]);

  // Read-only filtered lists for Individual School view
  const PAGE_SIZE = 25;

  const schoolStudentGrades = useMemo(() => {
    if (!selectedSchool) return [];
    return Array.from(new Set(selectedSchool.readOnlyRecords.students.map((s) => s.grade)));
  }, [selectedSchool]);

  const filteredSchoolStudents = useMemo(() => {
    if (!selectedSchool) return [];
    const q = studentQuery.trim().toLowerCase();
    return selectedSchool.readOnlyRecords.students.filter((s) => {
      if (studentGradeFilter !== 'All' && s.grade !== studentGradeFilter) return false;
      if (!q) return true;
      return (
        s.fullName.toLowerCase().includes(q) ||
        s.studentCode.toLowerCase().includes(q) ||
        s.upi.toLowerCase().includes(q) ||
        s.guardianName.toLowerCase().includes(q)
      );
    });
  }, [selectedSchool, studentQuery, studentGradeFilter]);

  const pagedStudents = useMemo(() => {
    const start = (studentPage - 1) * PAGE_SIZE;
    return filteredSchoolStudents.slice(start, start + PAGE_SIZE);
  }, [filteredSchoolStudents, studentPage]);

  const filteredSchoolInvoices = useMemo(() => {
    if (!selectedSchool) return [];
    const q = invoiceQuery.trim().toLowerCase();
    return selectedSchool.readOnlyRecords.invoices.filter((inv) => {
      if (invoiceStatusFilter !== 'All' && inv.status !== invoiceStatusFilter) return false;
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.studentName.toLowerCase().includes(q) ||
        inv.studentCode.toLowerCase().includes(q) ||
        inv.grade.toLowerCase().includes(q)
      );
    });
  }, [selectedSchool, invoiceQuery, invoiceStatusFilter]);

  const pagedInvoices = useMemo(() => {
    const start = (invoicePage - 1) * PAGE_SIZE;
    return filteredSchoolInvoices.slice(start, start + PAGE_SIZE);
  }, [filteredSchoolInvoices, invoicePage]);

  const expenseCategoriesForSchool = useMemo(() => {
    if (!selectedSchool) return [];
    return Array.from(new Set(selectedSchool.readOnlyRecords.expenses.map((e) => e.category)));
  }, [selectedSchool]);

  const filteredSchoolExpenses = useMemo(() => {
    if (!selectedSchool) return [];
    const q = expenseQuery.trim().toLowerCase();
    return selectedSchool.readOnlyRecords.expenses.filter((exp) => {
      if (expenseCategoryFilter !== 'All' && exp.category !== expenseCategoryFilter) return false;
      if (!q) return true;
      return (
        exp.voucherNumber.toLowerCase().includes(q) ||
        exp.title.toLowerCase().includes(q) ||
        exp.vendor.toLowerCase().includes(q) ||
        exp.category.toLowerCase().includes(q)
      );
    });
  }, [selectedSchool, expenseQuery, expenseCategoryFilter]);

  const pagedExpenses = useMemo(() => {
    const start = (expensePage - 1) * PAGE_SIZE;
    return filteredSchoolExpenses.slice(start, start + PAGE_SIZE);
  }, [filteredSchoolExpenses, expensePage]);

  const filteredTeachers = useMemo(() => {
    if (!selectedSchool) return [];
    const q = staffQuery.trim().toLowerCase();
    if (!q) return selectedSchool.readOnlyRecords.teachers;
    return selectedSchool.readOnlyRecords.teachers.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.department.toLowerCase().includes(q) ||
        t.subjects.some((sub) => sub.toLowerCase().includes(q))
    );
  }, [selectedSchool, staffQuery]);

  const filteredTimetable = useMemo(() => {
    if (!selectedSchool) return [];
    return selectedSchool.readOnlyRecords.timetableSlots
      .filter((sl) => timetableDayFilter === 'All' || sl.day === timetableDayFilter)
      .slice(0, 60);
  }, [selectedSchool, timetableDayFilter]);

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
              onClick={() => {
                void loadAnalytics(selectedGroup?.id || undefined);
                if (viewMode === 'school' && selectedSchool?.tenantId) {
                  void loadSchoolWorkspace(selectedSchool.tenantId, selectedGroup?.id, true);
                }
              }}
              disabled={loading || schoolWorkspaceLoading}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading || schoolWorkspaceLoading ? 'animate-spin' : ''}`}
              />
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
        {directorNotice && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
              directorNotice.tone === 'error'
                ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200'
                : directorNotice.tone === 'info'
                ? 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
            }`}
          >
            <span>{directorNotice.title}</span>
            <button
              type="button"
              onClick={() => setDirectorNotice(null)}
              className="text-[11px] font-semibold underline opacity-80 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}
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
            <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800 dark:bg-slate-900">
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
                    'Centralized executive visibility across member campuses. All individual school records, learners, exams, fees, and expenses remain strictly read-only.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-xs tabular-nums lg:border-t-0 lg:pt-0 dark:border-slate-800">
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

                <ChartTypeSwitcher
                  mode={masterChartMode}
                  onChange={handleMasterChartModeChange}
                  size="md"
                  label="Graphs"
                />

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
                    onClick={() => {
                      resetSchoolFilters();
                      setViewMode('school');
                    }}
                    disabled={payload.schools.length === 0}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
                      viewMode === 'school'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    Individual Schools (Read-Only)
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
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, consolidated.utilizationPct)}%`,
                          backgroundColor: '#2563EB',
                        }}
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
                        Fee Collection &amp; Expenses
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
                      Expenses:{' '}
                      <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                        {formatMoney(consolidated.totalExpenses, consolidated.primaryCurrency)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Consolidated Exam Analytics Per Grade + Grade Mastery Table */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
                    <AnalyticsChart
                      title="Consolidated Exam Analytics Per Grade"
                      subtitle="Mean exam scores across every grade level in the school group"
                      data={consolidatedGradeExamChartData}
                      mode={consGradeExamMode}
                      onModeChange={setConsGradeExamMode}
                      maxValue={100}
                      unitSuffix="%"
                      emptyMessage="No grade-level examination marks recorded across group schools yet."
                    />
                  </div>

                  <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                      <div className="flex items-center gap-2">
                        <BookOpen className="h-4 w-4 text-violet-600" />
                        <h2 className="font-display text-sm font-bold">
                          Exam Performance Per Grade Breakdown
                        </h2>
                      </div>
                      <span className="font-mono text-xs text-slate-500 tabular-nums">
                        {consolidated.gradeMeans.length} grades
                      </span>
                    </div>

                    {consolidated.gradeMeans.length === 0 ? (
                      <p className="py-10 text-center text-xs text-slate-500">
                        No grade-level exam results recorded yet.
                      </p>
                    ) : (
                      <div className="max-h-72 overflow-x-auto overflow-y-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="sticky top-0 bg-white text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                            <tr className="border-b border-slate-200 dark:border-slate-800">
                              <th className="py-2 pr-3">Grade</th>
                              <th className="py-2 pr-3">Mean</th>
                              <th className="py-2 pr-3">Entries</th>
                              <th className="py-2 text-right">EE / ME / AE / BE</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {consolidated.gradeMeans.map((g, idx) => (
                              <tr key={g.grade}>
                                <td className="py-2 pr-3 font-medium">
                                  <span className="inline-flex items-center gap-2">
                                    <span
                                      className="h-2.5 w-2.5 rounded-sm"
                                      style={{
                                        backgroundColor:
                                          VIBRANT_CHART_PALETTE[idx % VIBRANT_CHART_PALETTE.length],
                                      }}
                                    />
                                    {g.grade}
                                  </span>
                                </td>
                                <td className="py-2 pr-3 font-mono font-bold tabular-nums">
                                  {g.meanPct}%
                                </td>
                                <td className="py-2 pr-3 font-mono text-slate-500 tabular-nums">
                                  {g.entries.toLocaleString()}
                                </td>
                                <td className="py-2 text-right font-mono text-[11px] tabular-nums">
                                  <span className="text-emerald-600">{g.masteryDistribution.EE}</span>
                                  {' / '}
                                  <span className="text-blue-600">{g.masteryDistribution.ME}</span>
                                  {' / '}
                                  <span className="text-amber-600">{g.masteryDistribution.AE}</span>
                                  {' / '}
                                  <span className="text-rose-600">{g.masteryDistribution.BE}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>

                {/* Consolidated Subject Performance & Network Attendance Trajectory */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
                    <AnalyticsChart
                      title="Top Performing Subjects Across Group"
                      subtitle={`Weighted across ${totalMasteryCount.toLocaleString()} assessed records`}
                      data={consolidatedSubjectChartData}
                      mode={consSubjectMode}
                      onModeChange={setConsSubjectMode}
                      maxValue={100}
                      unitSuffix="%"
                    />
                  </div>

                  <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
                    <AnalyticsChart
                      title="Group Attendance Trajectory"
                      subtitle="Recent daily learner presence rate across member campuses"
                      data={consolidatedAttendanceChartData}
                      mode={consAttendanceMode}
                      onModeChange={setConsAttendanceMode}
                      maxValue={100}
                      unitSuffix="%"
                      height={190}
                    />
                    <div className="grid grid-cols-4 gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                      {[
                        {
                          key: 'EE',
                          label: 'Exceeding',
                          count: consolidated.masteryDistribution.EE,
                          hex: '#10B981',
                        },
                        {
                          key: 'ME',
                          label: 'Meeting',
                          count: consolidated.masteryDistribution.ME,
                          hex: '#2563EB',
                        },
                        {
                          key: 'AE',
                          label: 'Approaching',
                          count: consolidated.masteryDistribution.AE,
                          hex: '#F59E0B',
                        },
                        {
                          key: 'BE',
                          label: 'Below',
                          count: consolidated.masteryDistribution.BE,
                          hex: '#E11D48',
                        },
                      ].map((band) => {
                        const pct =
                          totalMasteryCount > 0
                            ? Math.round((band.count / totalMasteryCount) * 1000) / 10
                            : 0;
                        return (
                          <div
                            key={band.key}
                            className="rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-800"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">{band.key}</span>
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: band.hex }}
                              />
                            </div>
                            <div className="mt-1 font-mono text-sm font-bold tabular-nums">
                              {pct}%
                            </div>
                            <div className="truncate text-[10px] text-slate-500">{band.label}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Consolidated Fee Analytics & Operating Expenses */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                    <AnalyticsChart
                      title="Consolidated Fee & Expense Analytics"
                      subtitle="Collected tuition, unpaid balances, waivers & operating spend"
                      data={consolidatedFeeChartData}
                      mode={consFeeMode}
                      onModeChange={setConsFeeMode}
                      valueFormatter={(v) => formatMoney(v, consolidated.primaryCurrency)}
                    />
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
                    <AnalyticsChart
                      title="Group Expenses by Category"
                      subtitle="Operating expenditure breakdown across schools"
                      data={consolidatedExpenseCategoryData}
                      mode={consExpenseCatMode}
                      onModeChange={setConsExpenseCatMode}
                      valueFormatter={(v) => formatMoney(v, consolidated.primaryCurrency)}
                      emptyMessage="No non-voided operating expenses recorded yet."
                    />
                  </div>

                  <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-3 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                      <BarChart3 className="h-4 w-4 text-emerald-600" />
                      <h2 className="font-display text-sm font-bold">Financial Summary</h2>
                    </div>

                    <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                      <div className="flex items-center justify-between py-2">
                        <span className="text-slate-600 dark:text-slate-400">Total Fee Billed</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {formatMoney(consolidated.totalBilled, consolidated.primaryCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-slate-600 dark:text-slate-400">Fee Collected</span>
                        <span className="font-mono font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                          {formatMoney(consolidated.totalCollected, consolidated.primaryCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-slate-600 dark:text-slate-400">Outstanding</span>
                        <span className="font-mono font-semibold text-red-600 tabular-nums dark:text-red-400">
                          {formatMoney(consolidated.totalOutstanding, consolidated.primaryCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-slate-600 dark:text-slate-400">Waivers &amp; CN</span>
                        <span className="font-mono tabular-nums">
                          {formatMoney(
                            consolidated.totalWaivers + consolidated.totalCreditNotes,
                            consolidated.primaryCurrency
                          )}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-slate-600 dark:text-slate-400">Total Expenses</span>
                        <span className="font-mono font-semibold text-amber-700 tabular-nums dark:text-amber-400">
                          {formatMoney(consolidated.totalExpenses, consolidated.primaryCurrency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2 font-semibold">
                        <span>Net Position</span>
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
                      <div className="flex items-center justify-between py-2">
                        <span className="text-slate-600 dark:text-slate-400">Admissions</span>
                        <span className="font-mono tabular-nums">
                          {consolidated.totalAdmissionsEnrolled} enrolled ·{' '}
                          {consolidated.totalAdmissionsPending} pending
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* School-by-School Interactive Comparison Chart */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <AnalyticsChart
                    title="Member Schools Comparative Analytics"
                    subtitle="Compare fee collection, operating expenses, receivables, and exam means across member campuses"
                    data={consolidatedSchoolComparisonData}
                    mode={consSchoolCompareMode}
                    onModeChange={setConsSchoolCompareMode}
                    maxValue={consCompareMetric === 'meanScore' ? 100 : undefined}
                    unitSuffix={consCompareMetric === 'meanScore' ? '%' : ''}
                    valueFormatter={
                      consCompareMetric === 'meanScore'
                        ? (v) => `${v.toFixed(1)}%`
                        : (v) => formatMoney(v, consolidated.primaryCurrency)
                    }
                    headerRight={
                      <select
                        aria-label="Select comparison metric"
                        value={consCompareMetric}
                        onChange={(e) =>
                          setConsCompareMetric(
                            e.target.value as 'collected' | 'expenses' | 'outstanding' | 'meanScore'
                          )
                        }
                        className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <option value="collected">Fee Collected</option>
                        <option value="expenses">Operating Expenses</option>
                        <option value="outstanding">Outstanding Fees</option>
                        <option value="meanScore">Exam Mean %</option>
                      </select>
                    }
                  />
                </div>

                {/* Member Schools Comparative Table */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                    <div>
                      <h2 className="font-display text-sm font-bold">
                        Individual School Performance, Enrollment, Attendance, Fees &amp; Expenses (
                        {filteredSchools.length})
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Select any school campus to inspect all school records strictly as read-only.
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
                            <th className="py-2.5 pr-4">Expenses</th>
                            <th className="py-2.5 text-right">Read-Only Inspect</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredSchools.map((s) => (
                            <tr
                              key={s.tenantId}
                              onClick={() => {
                                resetSchoolFilters();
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
                                  {s.enrollment.teachersCount} teachers · {s.enrollment.utilizationPct}%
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
                              <td className="py-3 pr-4 font-mono font-semibold text-amber-700 tabular-nums dark:text-amber-400">
                                {formatMoney(s.finance.expensesTotal, s.currency)}
                              </td>
                              <td className="py-3 text-right">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    resetSchoolFilters();
                                    setSelectedSchoolTenantId(s.tenantId);
                                    setViewMode('school');
                                  }}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                                >
                                  Inspect All Data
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
              /* Individual School Read-Only Drill-Down — ALL school data exposed read-only */
              selectedSchool && (
                <div className="space-y-6">
                  {/* Campus Selector & Read-Only Banner */}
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
                        onChange={(e) => {
                          resetSchoolFilters();
                          setSelectedSchoolTenantId(e.target.value);
                        }}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {payload.schools.map((s) => (
                          <option key={s.tenantId} value={s.tenantId}>
                            {s.name} ({s.enrollment.activeLearners.toLocaleString()} learners)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        <Lock className="h-3 w-3" />
                        Strictly Read-Only Campus Records
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Building2 className="h-4 w-4 text-blue-600" />
                        <span>
                          Plan: <strong className="text-slate-900 dark:text-slate-100">{selectedSchool.plan}</strong> ·{' '}
                          Status: <strong className="text-slate-900 dark:text-slate-100">{selectedSchool.status}</strong>
                        </span>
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
                        Exam Mean &amp; Fee Collection
                      </div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                        {selectedSchool.performance.meanScorePct}% ·{' '}
                        {selectedSchool.finance.collectionRatePct}%
                      </div>
                      <div className="mt-1 text-xs text-slate-500 tabular-nums">
                        Expenses {formatMoney(selectedSchool.finance.expensesTotal, selectedSchool.currency)} ·{' '}
                        {selectedSchool.currentTerm}
                      </div>
                    </div>
                  </div>

                  {/* Full Individual School Module Bar (Strictly Read-Only Scope) */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900">
                      {[
                        { id: 'overview' as const, label: 'Executive Summary', icon: LayoutGrid },
                        { id: 'analytics' as const, label: 'Analytics', icon: BarChart3 },
                        { id: 'admissions' as const, label: 'Admissions & Students', icon: UserPlus },
                        { id: 'timetable' as const, label: 'Timetable', icon: Clock },
                        { id: 'attendance' as const, label: 'Attendance & Leave Chits', icon: CheckSquare },
                        { id: 'exams' as const, label: 'Exams & Report Cards', icon: GraduationCap },
                        { id: 'academics' as const, label: 'Schemes & Lesson Plans', icon: BookOpenCheck },
                        { id: 'fees' as const, label: 'Fees & Finance', icon: Receipt },
                        { id: 'communications' as const, label: 'Communications', icon: Megaphone },
                        { id: 'settings' as const, label: 'School Settings', icon: Settings },
                      ].map((mod) => {
                        const Icon = mod.icon;
                        const active = schoolModuleView === mod.id;
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            onClick={() => setSchoolModuleView(mod.id)}
                            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                              active
                                ? 'bg-slate-900 text-white dark:bg-blue-600'
                                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0" />
                            <span>{mod.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {schoolModuleView === 'overview' ? (
                    <>
                      {/* Executive Summary Sub-Tabs */}
                      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900">
                        {[
                          {
                            id: 'academics' as const,
                            label: 'Exam Analytics & Enrollment',
                            icon: GraduationCap,
                          },
                          {
                            id: 'finance' as const,
                            label: `Fee Analytics & Expenses (${selectedSchool.readOnlyRecords.invoices.length + selectedSchool.readOnlyRecords.expenses.length})`,
                            icon: Receipt,
                          },
                          {
                            id: 'students' as const,
                            label: `Learners & Admissions (${selectedSchool.readOnlyRecords.students.length.toLocaleString()})`,
                            icon: Users,
                          },
                          {
                            id: 'staff' as const,
                            label: `Staff, Attendance & Schedule (${selectedSchool.enrollment.teachersCount + selectedSchool.enrollment.nonTeachingCount})`,
                            icon: UserCheck,
                          },
                        ].map((tab) => {
                          const Icon = tab.icon;
                          const active = schoolTab === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setSchoolTab(tab.id)}
                              className={`inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                                active
                                  ? 'bg-blue-600 text-white'
                                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 shrink-0" />
                              <span>{tab.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {schoolTab === 'academics' && (
                    <div className="space-y-6">
                      {/* Exam Analytics Per Grade + Grade Mastery Table */}
                      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
                          <AnalyticsChart
                            title={`Exam Analytics Per Grade — ${selectedSchool.name}`}
                            subtitle="Grade-by-grade mean score across recorded assessment results"
                            data={schoolGradeExamChartData}
                            mode={schoolGradeExamMode}
                            onModeChange={setSchoolGradeExamMode}
                            maxValue={100}
                            unitSuffix="%"
                            emptyMessage="No grade-level exam scores recorded for this school yet."
                          />
                        </div>

                        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                            <h3 className="font-display text-sm font-bold">
                              Grade Mean &amp; CBC Mastery Matrix (Read-Only)
                            </h3>
                            <span className="font-mono text-xs text-slate-500">
                              {selectedSchool.performance.gradeMeans.length} grades
                            </span>
                          </div>
                          {selectedSchool.performance.gradeMeans.length === 0 ? (
                            <p className="py-8 text-center text-xs text-slate-500">
                              No grade exam data recorded yet.
                            </p>
                          ) : (
                            <div className="max-h-72 overflow-x-auto overflow-y-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="sticky top-0 bg-white text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                                  <tr className="border-b border-slate-200 dark:border-slate-800">
                                    <th className="py-2 pr-3">Grade</th>
                                    <th className="py-2 pr-3">Mean %</th>
                                    <th className="py-2 pr-3">Entries</th>
                                    <th className="py-2 text-right">EE / ME / AE / BE</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                  {selectedSchool.performance.gradeMeans.map((g, idx) => (
                                    <tr key={g.grade}>
                                      <td className="py-2 pr-3 font-medium">
                                        <span className="inline-flex items-center gap-2">
                                          <span
                                            className="h-2.5 w-2.5 rounded-sm"
                                            style={{
                                              backgroundColor:
                                                VIBRANT_CHART_PALETTE[
                                                  idx % VIBRANT_CHART_PALETTE.length
                                                ],
                                            }}
                                          />
                                          {g.grade}
                                        </span>
                                      </td>
                                      <td className="py-2 pr-3 font-mono font-bold tabular-nums">
                                        {g.meanPct}%
                                      </td>
                                      <td className="py-2 pr-3 font-mono text-slate-500 tabular-nums">
                                        {g.entries}
                                      </td>
                                      <td className="py-2 text-right font-mono text-[11px] tabular-nums">
                                        <span className="text-emerald-600">{g.masteryDistribution.EE}</span>
                                        {' / '}
                                        <span className="text-blue-600">{g.masteryDistribution.ME}</span>
                                        {' / '}
                                        <span className="text-amber-600">{g.masteryDistribution.AE}</span>
                                        {' / '}
                                        <span className="text-rose-600">{g.masteryDistribution.BE}</span>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Subject Means + Enrollment by Grade Charts */}
                      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                          <AnalyticsChart
                            title="Subject Assessment Averages"
                            subtitle="Subject-by-subject academic performance"
                            data={schoolSubjectChartData}
                            mode={schoolSubjectMode}
                            onModeChange={setSchoolSubjectMode}
                            maxValue={100}
                            unitSuffix="%"
                          />
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                          <AnalyticsChart
                            title="Enrollment Distribution by Grade"
                            subtitle="Active learners per grade stream"
                            data={schoolEnrollmentChartData}
                            mode={schoolEnrollmentMode}
                            onModeChange={setSchoolEnrollmentMode}
                          />
                        </div>
                      </div>

                      {/* Read-Only Exam Cycles */}
                      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                          <h3 className="font-display text-sm font-bold">
                            Exam Cycles Register (Read-Only · {selectedSchool.readOnlyRecords.examCycles.length})
                          </h3>
                        </div>
                        {selectedSchool.readOnlyRecords.examCycles.length === 0 ? (
                          <p className="py-6 text-center text-xs text-slate-500">
                            No examination cycles recorded for this campus.
                          </p>
                        ) : (
                          <div className="mt-3 overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                                <tr>
                                  <th className="py-2 pr-4">Cycle Title</th>
                                  <th className="py-2 pr-4">Term</th>
                                  <th className="py-2 pr-4">Window</th>
                                  <th className="py-2 pr-4">Status</th>
                                  <th className="py-2 pr-4">Results</th>
                                  <th className="py-2 text-right">Mean Score</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {selectedSchool.readOnlyRecords.examCycles.map((cyc) => (
                                  <tr key={cyc.id}>
                                    <td className="py-2.5 pr-4 font-semibold">{cyc.title}</td>
                                    <td className="py-2.5 pr-4">{cyc.term}</td>
                                    <td className="py-2.5 pr-4 font-mono text-slate-500 tabular-nums">
                                      {cyc.startDate} → {cyc.endDate}
                                    </td>
                                    <td className="py-2.5 pr-4 font-medium">{cyc.status}</td>
                                    <td className="py-2.5 pr-4 font-mono tabular-nums">
                                      {cyc.resultsCount.toLocaleString()}
                                    </td>
                                    <td className="py-2.5 text-right font-mono font-bold tabular-nums">
                                      {cyc.meanScorePct}%
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {schoolTab === 'finance' && (
                    <div className="space-y-6">
                      {/* Fee Analytics & Expenses Charts */}
                      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                          <AnalyticsChart
                            title="Campus Fee & Expense Breakdown"
                            subtitle="Collected, pending, overdue, waivers & operating spend"
                            data={schoolFeeChartData}
                            mode={schoolFeeChartMode}
                            onModeChange={setSchoolFeeChartMode}
                            valueFormatter={(v) => formatMoney(v, selectedSchool.currency)}
                          />
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
                          <AnalyticsChart
                            title="Expenses by Category"
                            subtitle="Operating expense distribution"
                            data={schoolExpenseCategoryData}
                            mode={schoolExpenseCatMode}
                            onModeChange={setSchoolExpenseCatMode}
                            valueFormatter={(v) => formatMoney(v, selectedSchool.currency)}
                            emptyMessage="No active expenses recorded for this campus."
                          />
                        </div>

                        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-3 dark:border-slate-800 dark:bg-slate-900">
                          <h3 className="border-b border-slate-200 pb-3 font-display text-sm font-bold dark:border-slate-800">
                            Campus Financial Ledger
                          </h3>
                          <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                            <div className="flex items-center justify-between py-2">
                              <span className="text-slate-500">Total Billed</span>
                              <span className="font-mono font-semibold tabular-nums">
                                {formatMoney(selectedSchool.finance.totalBilled, selectedSchool.currency)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between py-2">
                              <span className="text-slate-500">Collected</span>
                              <span className="font-mono font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                                {formatMoney(selectedSchool.finance.totalCollected, selectedSchool.currency)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between py-2">
                              <span className="text-slate-500">Outstanding</span>
                              <span className="font-mono font-semibold text-red-600 tabular-nums dark:text-red-400">
                                {formatMoney(selectedSchool.finance.totalOutstanding, selectedSchool.currency)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between py-2">
                              <span className="text-slate-500">Waivers / Bursaries</span>
                              <span className="font-mono tabular-nums">
                                {formatMoney(selectedSchool.finance.waiversTotal, selectedSchool.currency)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between py-2">
                              <span className="text-slate-500">Credit Notes</span>
                              <span className="font-mono tabular-nums">
                                {formatMoney(selectedSchool.finance.creditNotesTotal, selectedSchool.currency)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between py-2">
                              <span className="text-slate-500">Expenses Total</span>
                              <span className="font-mono font-semibold text-amber-700 tabular-nums dark:text-amber-400">
                                {formatMoney(selectedSchool.finance.expensesTotal, selectedSchool.currency)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between py-2 font-semibold">
                              <span>Net Cash Position</span>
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
                          <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 text-[11px] font-mono tabular-nums dark:border-slate-800">
                            <div>Paid: {selectedSchool.finance.invoiceStatusCounts.paid}</div>
                            <div>Partial: {selectedSchool.finance.invoiceStatusCounts.partial}</div>
                            <div>Pending: {selectedSchool.finance.invoiceStatusCounts.pending}</div>
                            <div className="text-red-600 dark:text-red-400">
                              Overdue: {selectedSchool.finance.invoiceStatusCounts.overdue}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Fee Structures (Read-Only) */}
                      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                        <h3 className="border-b border-slate-200 pb-3 font-display text-sm font-bold dark:border-slate-800">
                          Fee Structures (Read-Only · {selectedSchool.readOnlyRecords.feeStructures.length})
                        </h3>
                        {selectedSchool.readOnlyRecords.feeStructures.length === 0 ? (
                          <p className="py-6 text-center text-xs text-slate-500">
                            No fee structures defined for this school.
                          </p>
                        ) : (
                          <div className="mt-3 max-h-64 overflow-x-auto overflow-y-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                                <tr>
                                  <th className="py-2 pr-4">Grade</th>
                                  <th className="py-2 pr-4">Term</th>
                                  <th className="py-2 pr-4">Tuition</th>
                                  <th className="py-2 pr-4">Lab</th>
                                  <th className="py-2 pr-4">Technology</th>
                                  <th className="py-2 pr-4">Activities</th>
                                  <th className="py-2 text-right">Total Fee</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {selectedSchool.readOnlyRecords.feeStructures.map((fs) => (
                                  <tr key={fs.id}>
                                    <td className="py-2 pr-4 font-semibold">{fs.grade}</td>
                                    <td className="py-2 pr-4">{fs.term}</td>
                                    <td className="py-2 pr-4 font-mono tabular-nums">
                                      {formatMoney(fs.tuitionFee, selectedSchool.currency)}
                                    </td>
                                    <td className="py-2 pr-4 font-mono tabular-nums">
                                      {formatMoney(fs.labFee, selectedSchool.currency)}
                                    </td>
                                    <td className="py-2 pr-4 font-mono tabular-nums">
                                      {formatMoney(fs.technologyFee, selectedSchool.currency)}
                                    </td>
                                    <td className="py-2 pr-4 font-mono tabular-nums">
                                      {formatMoney(fs.activitiesFee, selectedSchool.currency)}
                                    </td>
                                    <td className="py-2 text-right font-mono font-bold tabular-nums">
                                      {formatMoney(fs.totalFee, selectedSchool.currency)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Fee Invoices Ledger (Read-Only) */}
                      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-col gap-3 border-b border-slate-200 pb-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                          <h3 className="font-display text-sm font-bold">
                            Student Fee Invoices Ledger (Read-Only · {filteredSchoolInvoices.length})
                          </h3>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="search"
                              value={invoiceQuery}
                              onChange={(e) => {
                                setInvoiceQuery(e.target.value);
                                setInvoicePage(1);
                              }}
                              placeholder="Search invoice, student, code..."
                              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                            />
                            <select
                              aria-label="Filter invoices by status"
                              value={invoiceStatusFilter}
                              onChange={(e) => {
                                setInvoiceStatusFilter(e.target.value);
                                setInvoicePage(1);
                              }}
                              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
                            >
                              <option value="All">All Statuses</option>
                              <option value="Paid">Paid</option>
                              <option value="Partial">Partial</option>
                              <option value="Pending">Pending</option>
                              <option value="Overdue">Overdue</option>
                            </select>
                          </div>
                        </div>

                        <div className="mt-3 overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                              <tr>
                                <th className="py-2 pr-3">Invoice #</th>
                                <th className="py-2 pr-3">Student</th>
                                <th className="py-2 pr-3">Grade · Term</th>
                                <th className="py-2 pr-3">Total</th>
                                <th className="py-2 pr-3">Paid</th>
                                <th className="py-2 pr-3">Balance</th>
                                <th className="py-2 pr-3">Due Date</th>
                                <th className="py-2 text-right">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {pagedInvoices.length === 0 ? (
                                <tr>
                                  <td colSpan={8} className="py-6 text-center text-slate-500">
                                    No fee invoices match your filter.
                                  </td>
                                </tr>
                              ) : (
                                pagedInvoices.map((inv) => (
                                  <tr key={inv.id}>
                                    <td className="py-2 pr-3 font-mono font-semibold">
                                      {inv.invoiceNumber}
                                    </td>
                                    <td className="py-2 pr-3">
                                      <div className="font-medium">{inv.studentName}</div>
                                      <div className="font-mono text-[10px] text-slate-500">
                                        {inv.studentCode}
                                      </div>
                                    </td>
                                    <td className="py-2 pr-3">
                                      {inv.grade} · {inv.term}
                                    </td>
                                    <td className="py-2 pr-3 font-mono tabular-nums">
                                      {formatMoney(inv.totalAmount, selectedSchool.currency)}
                                    </td>
                                    <td className="py-2 pr-3 font-mono text-emerald-700 tabular-nums dark:text-emerald-400">
                                      {formatMoney(inv.paidAmount, selectedSchool.currency)}
                                    </td>
                                    <td className="py-2 pr-3 font-mono font-semibold text-red-600 tabular-nums dark:text-red-400">
                                      {formatMoney(inv.balance, selectedSchool.currency)}
                                    </td>
                                    <td className="py-2 pr-3 font-mono text-slate-500 tabular-nums">
                                      {inv.dueDate}
                                    </td>
                                    <td className="py-2 text-right font-semibold">{inv.status}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                        {filteredSchoolInvoices.length > PAGE_SIZE && (
                          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800">
                            <span>
                              Page {invoicePage} of {Math.ceil(filteredSchoolInvoices.length / PAGE_SIZE)}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={invoicePage <= 1}
                                onClick={() => setInvoicePage((p) => Math.max(1, p - 1))}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                              >
                                <ChevronLeft className="h-3.5 w-3.5" /> Prev
                              </button>
                              <button
                                type="button"
                                disabled={
                                  invoicePage >= Math.ceil(filteredSchoolInvoices.length / PAGE_SIZE)
                                }
                                onClick={() => setInvoicePage((p) => p + 1)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                              >
                                Next <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Operating Expenses Ledger (Read-Only) */}
                      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-col gap-3 border-b border-slate-200 pb-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                          <h3 className="font-display text-sm font-bold">
                            Expenses &amp; Vouchers Ledger (Read-Only · {filteredSchoolExpenses.length})
                          </h3>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="search"
                              value={expenseQuery}
                              onChange={(e) => {
                                setExpenseQuery(e.target.value);
                                setExpensePage(1);
                              }}
                              placeholder="Search voucher, title, vendor..."
                              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                            />
                            <select
                              aria-label="Filter expenses by category"
                              value={expenseCategoryFilter}
                              onChange={(e) => {
                                setExpenseCategoryFilter(e.target.value);
                                setExpensePage(1);
                              }}
                              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
                            >
                              <option value="All">All Categories</option>
                              {expenseCategoriesForSchool.map((cat) => (
                                <option key={cat} value={cat}>
                                  {cat}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="mt-3 overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                              <tr>
                                <th className="py-2 pr-3">Voucher #</th>
                                <th className="py-2 pr-3">Title &amp; Vendor</th>
                                <th className="py-2 pr-3">Category</th>
                                <th className="py-2 pr-3">Date</th>
                                <th className="py-2 pr-3">Method</th>
                                <th className="py-2 pr-3">Amount</th>
                                <th className="py-2 text-right">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {pagedExpenses.length === 0 ? (
                                <tr>
                                  <td colSpan={7} className="py-6 text-center text-slate-500">
                                    No expense vouchers recorded for this filter.
                                  </td>
                                </tr>
                              ) : (
                                pagedExpenses.map((exp) => (
                                  <tr key={exp.id} className={exp.voided ? 'opacity-50 line-through' : ''}>
                                    <td className="py-2 pr-3 font-mono font-semibold">
                                      {exp.voucherNumber}
                                    </td>
                                    <td className="py-2 pr-3">
                                      <div className="font-medium">{exp.title}</div>
                                      <div className="text-[10px] text-slate-500">{exp.vendor}</div>
                                    </td>
                                    <td className="py-2 pr-3">{exp.category}</td>
                                    <td className="py-2 pr-3 font-mono text-slate-500 tabular-nums">
                                      {exp.expenseDate}
                                    </td>
                                    <td className="py-2 pr-3">{exp.paymentMethod}</td>
                                    <td className="py-2 pr-3 font-mono font-semibold tabular-nums">
                                      {formatMoney(exp.amount, selectedSchool.currency)}
                                    </td>
                                    <td className="py-2 text-right font-semibold">
                                      {exp.voided ? 'Voided' : exp.status}
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                        {filteredSchoolExpenses.length > PAGE_SIZE && (
                          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800">
                            <span>
                              Page {expensePage} of {Math.ceil(filteredSchoolExpenses.length / PAGE_SIZE)}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={expensePage <= 1}
                                onClick={() => setExpensePage((p) => Math.max(1, p - 1))}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                              >
                                <ChevronLeft className="h-3.5 w-3.5" /> Prev
                              </button>
                              <button
                                type="button"
                                disabled={
                                  expensePage >= Math.ceil(filteredSchoolExpenses.length / PAGE_SIZE)
                                }
                                onClick={() => setExpensePage((p) => p + 1)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                              >
                                Next <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {schoolTab === 'students' && (
                    <div className="space-y-6">
                      {/* Learners Directory (Read-Only) */}
                      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-col gap-3 border-b border-slate-200 pb-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                          <div>
                            <h3 className="font-display text-sm font-bold">
                              Enrolled Learners Directory (Read-Only · {filteredSchoolStudents.length.toLocaleString()})
                            </h3>
                            <p className="text-xs text-slate-500">
                              Complete campus student roster with guardian contacts. Editing is locked in Group Director view.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="search"
                              value={studentQuery}
                              onChange={(e) => {
                                setStudentQuery(e.target.value);
                                setStudentPage(1);
                              }}
                              placeholder="Search name, code, UPI, guardian..."
                              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                            />
                            <select
                              aria-label="Filter learners by grade"
                              value={studentGradeFilter}
                              onChange={(e) => {
                                setStudentGradeFilter(e.target.value);
                                setStudentPage(1);
                              }}
                              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
                            >
                              <option value="All">All Grades</option>
                              {schoolStudentGrades.map((g) => (
                                <option key={g} value={g}>
                                  {g}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="mt-3 overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                              <tr>
                                <th className="py-2 pr-3">Code / UPI</th>
                                <th className="py-2 pr-3">Learner Name</th>
                                <th className="py-2 pr-3">Grade &amp; Stream</th>
                                <th className="py-2 pr-3">Gender</th>
                                <th className="py-2 pr-3">Guardian</th>
                                <th className="py-2 pr-3">Enrolled</th>
                                <th className="py-2 text-right">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {pagedStudents.length === 0 ? (
                                <tr>
                                  <td colSpan={7} className="py-6 text-center text-slate-500">
                                    No learners found matching your filters.
                                  </td>
                                </tr>
                              ) : (
                                pagedStudents.map((st) => (
                                  <tr key={st.id}>
                                    <td className="py-2 pr-3 font-mono">
                                      <div className="font-semibold">{st.studentCode}</div>
                                      <div className="text-[10px] text-slate-500">{st.upi}</div>
                                    </td>
                                    <td className="py-2 pr-3 font-semibold">{st.fullName}</td>
                                    <td className="py-2 pr-3">
                                      {st.grade} · {st.section}
                                    </td>
                                    <td className="py-2 pr-3">{st.gender}</td>
                                    <td className="py-2 pr-3">
                                      <div>{st.guardianName}</div>
                                      <div className="font-mono text-[10px] text-slate-500">
                                        {st.guardianPhone}
                                      </div>
                                    </td>
                                    <td className="py-2 pr-3 font-mono text-slate-500 tabular-nums">
                                      {st.enrolledAt}
                                    </td>
                                    <td className="py-2 text-right font-semibold">{st.status}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>

                        {filteredSchoolStudents.length > PAGE_SIZE && (
                          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800">
                            <span>
                              Page {studentPage} of{' '}
                              {Math.ceil(filteredSchoolStudents.length / PAGE_SIZE)} (
                              {filteredSchoolStudents.length.toLocaleString()} learners)
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={studentPage <= 1}
                                onClick={() => setStudentPage((p) => Math.max(1, p - 1))}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                              >
                                <ChevronLeft className="h-3.5 w-3.5" /> Prev
                              </button>
                              <button
                                type="button"
                                disabled={
                                  studentPage >= Math.ceil(filteredSchoolStudents.length / PAGE_SIZE)
                                }
                                onClick={() => setStudentPage((p) => p + 1)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
                              >
                                Next <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Admissions Pipeline (Read-Only) */}
                      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                        <h3 className="border-b border-slate-200 pb-3 font-display text-sm font-bold dark:border-slate-800">
                          Admissions Pipeline (Read-Only · {selectedSchool.readOnlyRecords.admissions.length})
                        </h3>
                        {selectedSchool.readOnlyRecords.admissions.length === 0 ? (
                          <p className="py-6 text-center text-xs text-slate-500">
                            No admissions applications recorded for this school.
                          </p>
                        ) : (
                          <div className="mt-3 max-h-72 overflow-x-auto overflow-y-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                                <tr>
                                  <th className="py-2 pr-3">Application #</th>
                                  <th className="py-2 pr-3">Applicant</th>
                                  <th className="py-2 pr-3">Target Class</th>
                                  <th className="py-2 pr-3">Guardian</th>
                                  <th className="py-2 pr-3">Submitted</th>
                                  <th className="py-2 text-right">Stage</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {selectedSchool.readOnlyRecords.admissions.slice(0, 50).map((adm) => (
                                  <tr key={adm.id}>
                                    <td className="py-2 pr-3 font-mono font-semibold">
                                      {adm.applicationCode}
                                    </td>
                                    <td className="py-2 pr-3 font-medium">{adm.studentName}</td>
                                    <td className="py-2 pr-3">
                                      {adm.targetGrade} · {adm.assignedSection}
                                    </td>
                                    <td className="py-2 pr-3">{adm.guardianName}</td>
                                    <td className="py-2 pr-3 font-mono text-slate-500 tabular-nums">
                                      {adm.submittedAt.slice(0, 10)}
                                    </td>
                                    <td className="py-2 text-right font-semibold">{adm.stage}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {schoolTab === 'staff' && (
                    <div className="space-y-6">
                      {/* Daily Attendance Chart + Summary */}
                      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
                          <AnalyticsChart
                            title={`Daily Attendance Trajectory — ${selectedSchool.name}`}
                            subtitle="Recent learner attendance rates"
                            data={schoolAttTrendData}
                            mode={schoolAttTrendMode}
                            onModeChange={setSchoolAttTrendMode}
                            maxValue={100}
                            unitSuffix="%"
                            emptyMessage="No student roll-call dates logged for this campus."
                          />
                        </div>
                        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
                          <h3 className="border-b border-slate-200 pb-3 font-display text-sm font-bold dark:border-slate-800">
                            Attendance Summary (Read-Only)
                          </h3>
                          <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                            <div className="flex justify-between py-2">
                              <span className="text-slate-500">Learner Rate</span>
                              <span className="font-mono font-bold">
                                {selectedSchool.attendance.studentAttendanceRatePct}%
                              </span>
                            </div>
                            <div className="flex justify-between py-2">
                              <span className="text-slate-500">Learner Present / Late / Absent</span>
                              <span className="font-mono tabular-nums">
                                {selectedSchool.attendance.studentPresent} /{' '}
                                {selectedSchool.attendance.studentLate} /{' '}
                                {selectedSchool.attendance.studentAbsent}
                              </span>
                            </div>
                            <div className="flex justify-between py-2">
                              <span className="text-slate-500">Staff Rate</span>
                              <span className="font-mono font-bold">
                                {selectedSchool.attendance.staffAttendanceRatePct}%
                              </span>
                            </div>
                            <div className="flex justify-between py-2">
                              <span className="text-slate-500">Staff Present / Late / Absent</span>
                              <span className="font-mono tabular-nums">
                                {selectedSchool.attendance.staffPresent} /{' '}
                                {selectedSchool.attendance.staffLate} /{' '}
                                {selectedSchool.attendance.staffAbsent}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Teachers & Non-Teaching Staff Directory */}
                      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                            <h3 className="font-display text-sm font-bold">
                              Teaching Faculty (Read-Only · {filteredTeachers.length})
                            </h3>
                            <input
                              type="search"
                              value={staffQuery}
                              onChange={(e) => setStaffQuery(e.target.value)}
                              placeholder="Filter faculty or subject..."
                              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                            />
                          </div>
                          <div className="mt-3 max-h-72 overflow-x-auto overflow-y-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                                <tr>
                                  <th className="py-2 pr-3">Name &amp; Contact</th>
                                  <th className="py-2 pr-3">Department</th>
                                  <th className="py-2">Subjects</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {filteredTeachers.slice(0, 100).map((t) => (
                                  <tr key={t.id}>
                                    <td className="py-2 pr-3">
                                      <div className="font-semibold">{t.name}</div>
                                      <div className="text-[10px] text-slate-500">{t.email}</div>
                                    </td>
                                    <td className="py-2 pr-3">{t.department}</td>
                                    <td className="py-2 text-slate-600 dark:text-slate-300">
                                      {t.subjects.join(', ') || 'General'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                          <h3 className="border-b border-slate-200 pb-3 font-display text-sm font-bold dark:border-slate-800">
                            Non-Teaching &amp; Support Staff (Read-Only · {selectedSchool.readOnlyRecords.nonTeachingStaff.length})
                          </h3>
                          {selectedSchool.readOnlyRecords.nonTeachingStaff.length === 0 ? (
                            <p className="py-8 text-center text-xs text-slate-500">
                              No support staff records registered.
                            </p>
                          ) : (
                            <div className="mt-3 max-h-72 overflow-x-auto overflow-y-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                                  <tr>
                                    <th className="py-2 pr-3">Name</th>
                                    <th className="py-2 pr-3">Role</th>
                                    <th className="py-2 pr-3">Department</th>
                                    <th className="py-2">Contact</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                  {selectedSchool.readOnlyRecords.nonTeachingStaff
                                    .slice(0, 100)
                                    .map((nt) => (
                                      <tr key={nt.id}>
                                        <td className="py-2 pr-3 font-semibold">{nt.name}</td>
                                        <td className="py-2 pr-3">{nt.role}</td>
                                        <td className="py-2 pr-3">{nt.department}</td>
                                        <td className="py-2 font-mono text-[10px] text-slate-500">
                                          {nt.phone || nt.email}
                                        </td>
                                      </tr>
                                    ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Timetable & Announcements */}
                      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                            <div className="flex items-center gap-2">
                              <Calendar className="h-4 w-4 text-blue-600" />
                              <h3 className="font-display text-sm font-bold">
                                Weekly Timetable Snapshot (Read-Only)
                              </h3>
                            </div>
                            <select
                              aria-label="Filter timetable by day"
                              value={timetableDayFilter}
                              onChange={(e) =>
                                setTimetableDayFilter(e.target.value as DayOfWeek | 'All')
                              }
                              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-950"
                            >
                              <option value="All">All Days</option>
                              {DAYS_OF_WEEK.map((day) => (
                                <option key={day} value={day}>
                                  {day}
                                </option>
                              ))}
                            </select>
                          </div>
                          {filteredTimetable.length === 0 ? (
                            <p className="py-6 text-center text-xs text-slate-500">
                              No timetable lessons scheduled for {timetableDayFilter}.
                            </p>
                          ) : (
                            <div className="mt-3 max-h-72 overflow-x-auto overflow-y-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                                  <tr>
                                    <th className="py-2 pr-3">Day · Time</th>
                                    <th className="py-2 pr-3">Class</th>
                                    <th className="py-2 pr-3">Subject</th>
                                    <th className="py-2 pr-3">Teacher</th>
                                    <th className="py-2">Room</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                  {filteredTimetable.map((sl) => (
                                    <tr key={sl.id}>
                                      <td className="py-2 pr-3 font-mono text-[11px] tabular-nums">
                                        {sl.day.slice(0, 3)} P{sl.period} ({sl.startTime})
                                      </td>
                                      <td className="py-2 pr-3">
                                        {sl.grade} {sl.section}
                                      </td>
                                      <td className="py-2 pr-3 font-semibold">{sl.subject}</td>
                                      <td className="py-2 pr-3">{sl.teacherName}</td>
                                      <td className="py-2 font-mono text-slate-500">{sl.room}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                          <div className="flex items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                            <Megaphone className="h-4 w-4 text-amber-600" />
                            <h3 className="font-display text-sm font-bold">
                              School Announcements (Read-Only · {selectedSchool.readOnlyRecords.announcements.length})
                            </h3>
                          </div>
                          {selectedSchool.readOnlyRecords.announcements.length === 0 ? (
                            <p className="py-6 text-center text-xs text-slate-500">
                              No announcements posted on this campus.
                            </p>
                          ) : (
                            <div className="mt-3 max-h-72 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                              {selectedSchool.readOnlyRecords.announcements.map((ann) => (
                                <div key={ann.id} className="py-2.5 text-xs">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                                      {ann.title}
                                    </span>
                                    <span className="shrink-0 font-mono text-[10px] text-slate-400">
                                      {ann.audience}
                                    </span>
                                  </div>
                                  <p className="mt-1 line-clamp-2 text-slate-600 dark:text-slate-400">
                                    {ann.body}
                                  </p>
                                  <p className="mt-1 text-[10px] text-slate-400">
                                    {ann.authorName} · {ann.createdAt.slice(0, 10)}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                    </>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                        <div className="flex items-center gap-2">
                          <Lock className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            <strong>Read-Only Module Scope:</strong> Inspecting{' '}
                            <strong>{selectedSchool.name}</strong> as Group Director. Editing, creating,
                            approving, and deleting school records is disabled.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSchoolModuleView('overview')}
                          className="font-semibold underline hover:opacity-80"
                        >
                          Back to Executive Summary
                        </button>
                      </div>

                      {schoolWorkspaceLoading && !activeSchoolWorkspace ? (
                        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                          Loading {selectedSchool.name} workspace records in read-only mode...
                        </div>
                      ) : schoolWorkspaceError && !activeSchoolWorkspace ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-5 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                            <div>
                              <p className="font-semibold">Unable to Load School Workspace</p>
                              <p className="mt-0.5">{schoolWorkspaceError}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void loadSchoolWorkspace(
                                selectedSchool.tenantId,
                                selectedGroup?.id,
                                true
                              )
                            }
                            className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold text-red-800 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-200"
                          >
                            Retry
                          </button>
                        </div>
                      ) : activeSchoolWorkspace ? (
                        <Suspense
                          fallback={
                            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                              Loading module view...
                            </div>
                          }
                        >
                          {schoolModuleView === 'analytics' && (
                            <AnalyticsDashboard
                              workspace={activeSchoolWorkspace}
                              currentRole="Group Director"
                              onNavigate={handleModuleNavigate}
                            />
                          )}
                          {schoolModuleView === 'admissions' && (
                            <AdmissionsModule
                              workspace={activeSchoolWorkspace}
                              readOnly={true}
                              onRefresh={() =>
                                loadSchoolWorkspace(
                                  selectedSchool.tenantId,
                                  selectedGroup?.id,
                                  true
                                )
                              }
                              onNotify={pushDirectorNotice}
                            />
                          )}
                          {schoolModuleView === 'timetable' && (
                            <TimetableModule
                              workspace={activeSchoolWorkspace}
                              currentRole="Group Director"
                              readOnly={true}
                              onRefresh={() =>
                                loadSchoolWorkspace(
                                  selectedSchool.tenantId,
                                  selectedGroup?.id,
                                  true
                                )
                              }
                              onNotify={pushDirectorNotice}
                            />
                          )}
                          {schoolModuleView === 'attendance' && (
                            <AttendanceModule
                              workspace={activeSchoolWorkspace}
                              currentRole="Group Director"
                              readOnly={true}
                              onRefresh={() =>
                                loadSchoolWorkspace(
                                  selectedSchool.tenantId,
                                  selectedGroup?.id,
                                  true
                                )
                              }
                              onNotify={pushDirectorNotice}
                            />
                          )}
                          {schoolModuleView === 'exams' && (
                            <ExamsModule
                              workspace={activeSchoolWorkspace}
                              currentRole="Group Director"
                              currentUserId={authSession.user.id}
                              currentUserEmail={authSession.user.email}
                              readOnly={true}
                              onRefresh={() =>
                                loadSchoolWorkspace(
                                  selectedSchool.tenantId,
                                  selectedGroup?.id,
                                  true
                                )
                              }
                              onNotify={pushDirectorNotice}
                            />
                          )}
                          {schoolModuleView === 'academics' && (
                            <TeacherAcademicsModule
                              workspace={activeSchoolWorkspace}
                              currentRole="Group Director"
                              currentUserId={authSession.user.id}
                              currentUserEmail={authSession.user.email}
                              readOnly={true}
                              onRefresh={() =>
                                loadSchoolWorkspace(
                                  selectedSchool.tenantId,
                                  selectedGroup?.id,
                                  true
                                )
                              }
                              onNotify={pushDirectorNotice}
                            />
                          )}
                          {schoolModuleView === 'fees' && (
                            <FinanceModule
                              workspace={activeSchoolWorkspace}
                              currentRole="Group Director"
                              readOnly={true}
                              onRefresh={() =>
                                loadSchoolWorkspace(
                                  selectedSchool.tenantId,
                                  selectedGroup?.id,
                                  true
                                )
                              }
                              onNotify={pushDirectorNotice}
                            />
                          )}
                          {schoolModuleView === 'communications' && (
                            <CommunicationsModule
                              workspace={activeSchoolWorkspace}
                              currentRole="Group Director"
                              readOnly={true}
                              wsConnected={false}
                              onRefresh={() =>
                                loadSchoolWorkspace(
                                  selectedSchool.tenantId,
                                  selectedGroup?.id,
                                  true
                                )
                              }
                              onNotify={pushDirectorNotice}
                              onNavigate={handleModuleNavigate}
                            />
                          )}
                          {schoolModuleView === 'settings' && (
                            <SettingsModule
                              workspace={activeSchoolWorkspace}
                              currentRole="Group Director"
                              currentUserId={authSession.user.id}
                              readOnly={true}
                              onRefresh={() =>
                                loadSchoolWorkspace(
                                  selectedSchool.tenantId,
                                  selectedGroup?.id,
                                  true
                                )
                              }
                              onSwitchTenant={(newId) => {
                                if (payload?.schools.some((s) => s.tenantId === newId)) {
                                  resetSchoolFilters();
                                  setSelectedSchoolTenantId(newId);
                                }
                              }}
                              onNotify={pushDirectorNotice}
                            />
                          )}
                        </Suspense>
                      ) : null}
                    </div>
                  )}
                </div>
              )
            )}
          </>
        )}
      </main>
    </div>
  );
}
