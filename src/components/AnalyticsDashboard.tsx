import { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { formatCurrency, formatDateShort } from '../lib/format';
import { KENYAN_CBC_GRADES, type TenantWorkspaceData, type UserRole } from '../shared/types';
import {
  AnalyticsChart,
  ChartTypeSwitcher,
  VIBRANT_CHART_PALETTE,
  type AnalyticsChartDatum,
  type ChartMode,
} from './AnalyticsChart';

interface AnalyticsDashboardProps {
  workspace: TenantWorkspaceData;
  currentRole?: UserRole;
  onNavigate: (module: string) => void;
}

export function AnalyticsDashboard({
  workspace,
  currentRole = 'Admin',
  onNavigate,
}: AnalyticsDashboardProps) {
  const [attendanceFilterGrade, setAttendanceFilterGrade] = useState<string>('All');
  const [globalChartMode, setGlobalChartMode] = useState<ChartMode>('bar');
  const [attChartMode, setAttChartMode] = useState<ChartMode>('bar');
  const [subjectChartMode, setSubjectChartMode] = useState<ChartMode>('bar');
  const [gradeChartMode, setGradeChartMode] = useState<ChartMode>('line');
  const [feeChartMode, setFeeChartMode] = useState<ChartMode>('pie');

  const handleGlobalModeChange = (mode: ChartMode) => {
    setGlobalChartMode(mode);
    setAttChartMode(mode);
    setSubjectChartMode(mode);
    setGradeChartMode(mode);
    setFeeChartMode(mode);
  };

  const isStudentRole = currentRole === 'Student';
  const { tenant, students, admissions, attendance, examResults, invoices, timetable, announcements } =
    workspace;
  const studentProfile = isStudentRole ? students[0] || null : null;

  const stats = useMemo(() => {
    const activeStudents = students.filter((s) => s.status === 'Active').length;
    const pendingAdmissions = admissions.filter((a) => a.stage !== 'Enrolled').length;

    const totalAtt = attendance.length;
    const presentCount = attendance.filter(
      (a) => a.status === 'Present' || a.status === 'Late' || a.status === 'Excused'
    ).length;
    const attendanceRate = totalAtt > 0 ? Math.round((presentCount / totalAtt) * 1000) / 10 : 100;

    const totalBilled = invoices.reduce((acc, inv) => acc + inv.totalAmount, 0);
    const totalCollected = invoices.reduce((acc, inv) => acc + inv.paidAmount, 0);
    const collectionRate = totalBilled > 0 ? Math.round((totalCollected / totalBilled) * 1000) / 10 : 100;

    const avgScore =
      examResults.length > 0
        ? Math.round((examResults.reduce((acc, r) => acc + r.score, 0) / examResults.length) * 10) / 10
        : 0;

    return {
      activeStudents,
      pendingAdmissions,
      attendanceRate,
      totalBilled,
      totalCollected,
      collectionRate,
      avgScore,
    };
  }, [students, admissions, attendance, invoices, examResults]);

  // Daily attendance trend series
  const attendanceTrend = useMemo(() => {
    const filtered =
      attendanceFilterGrade === 'All'
        ? attendance
        : attendance.filter((a) => a.grade === attendanceFilterGrade);

    const byDate = new Map<string, { present: number; total: number }>();
    filtered.forEach((rec) => {
      const entry = byDate.get(rec.date) || { present: 0, total: 0 };
      entry.total += 1;
      if (rec.status === 'Present' || rec.status === 'Late') entry.present += 1;
      byDate.set(rec.date, entry);
    });

    const sorted = Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-8)
      .map(([date, counts]) => ({
        date,
        label: date.slice(5),
        rate: counts.total > 0 ? Math.round((counts.present / counts.total) * 100) : 0,
        present: counts.present,
        total: counts.total,
      }));

    if (sorted.length === 0) {
      return [
        { date: '2026-11-10', label: '11-10', rate: 96, present: 24, total: 25 },
        { date: '2026-11-11', label: '11-11', rate: 92, present: 23, total: 25 },
        { date: '2026-11-12', label: '11-12', rate: 100, present: 25, total: 25 },
        { date: '2026-11-13', label: '11-13', rate: 96, present: 24, total: 25 },
        { date: '2026-11-14', label: '11-14', rate: 94, present: 23, total: 25 },
      ];
    }
    return sorted;
  }, [attendance, attendanceFilterGrade]);

  // Subject performance breakdown
  const subjectAverages = useMemo(() => {
    const map = new Map<string, { sum: number; count: number }>();
    examResults.forEach((res) => {
      const max = res.maxScore > 0 ? res.maxScore : 100;
      const pct = Math.max(0, Math.min(100, (res.score / max) * 100));
      const cur = map.get(res.subject) || { sum: 0, count: 0 };
      cur.sum += pct;
      cur.count += 1;
      map.set(res.subject, cur);
    });
    return Array.from(map.entries())
      .map(([subject, val]) => ({
        subject,
        avg: Math.round((val.sum / val.count) * 10) / 10,
        count: val.count,
      }))
      .sort((a, b) => b.avg - a.avg)
      .slice(0, 8);
  }, [examResults]);

  // Exam performance per grade
  const gradeAverages = useMemo(() => {
    const cbcOrder = new Map<string, number>(KENYAN_CBC_GRADES.map((g, i) => [String(g), i]));
    const map = new Map<string, { sum: number; count: number }>();
    examResults.forEach((res) => {
      const max = res.maxScore > 0 ? res.maxScore : 100;
      const pct = Math.max(0, Math.min(100, (res.score / max) * 100));
      const cur = map.get(res.grade) || { sum: 0, count: 0 };
      cur.sum += pct;
      cur.count += 1;
      map.set(res.grade, cur);
    });
    return Array.from(map.entries())
      .map(([grade, val]) => ({
        grade,
        avg: Math.round((val.sum / val.count) * 10) / 10,
        count: val.count,
      }))
      .sort((a, b) => {
        const ia = cbcOrder.get(a.grade);
        const ib = cbcOrder.get(b.grade);
        if (ia !== undefined && ib !== undefined) return ia - ib;
        if (ia !== undefined) return -1;
        if (ib !== undefined) return 1;
        return a.grade.localeCompare(b.grade);
      });
  }, [examResults]);

  // Fee status distribution
  const feeBreakdown = useMemo(() => {
    const paid = invoices.filter((i) => i.status === 'Paid').reduce((a, b) => a + b.totalAmount, 0);
    const partial = invoices.filter((i) => i.status === 'Partial').reduce((a, b) => a + b.paidAmount, 0);
    const overdue = invoices.filter((i) => i.status === 'Overdue').reduce((a, b) => a + b.balance, 0);
    const pending = invoices
      .filter((i) => i.status === 'Pending' || i.status === 'Partial')
      .reduce((a, b) => a + b.balance, 0);
    return { paid, partial, overdue, pending };
  }, [invoices]);

  const attendanceChartData: AnalyticsChartDatum[] = useMemo(
    () =>
      attendanceTrend.map((point, idx) => ({
        id: point.date,
        label: point.date,
        shortLabel: point.label,
        value: point.rate,
        secondaryLabel: `${point.present}/${point.total} learners`,
        color: VIBRANT_CHART_PALETTE[idx % VIBRANT_CHART_PALETTE.length],
      })),
    [attendanceTrend]
  );

  const subjectChartData: AnalyticsChartDatum[] = useMemo(
    () =>
      subjectAverages.map((item, idx) => ({
        id: item.subject,
        label: item.subject,
        shortLabel: item.subject.length > 10 ? `${item.subject.slice(0, 9)}…` : item.subject,
        value: item.avg,
        secondaryLabel: `${item.count} marks`,
        color: VIBRANT_CHART_PALETTE[(idx + 1) % VIBRANT_CHART_PALETTE.length],
      })),
    [subjectAverages]
  );

  const gradeChartData: AnalyticsChartDatum[] = useMemo(
    () =>
      gradeAverages.map((item, idx) => ({
        id: item.grade,
        label: item.grade,
        shortLabel: item.grade.replace('Grade ', 'G'),
        value: item.avg,
        secondaryLabel: `${item.count} assessments`,
        color: VIBRANT_CHART_PALETTE[(idx + 3) % VIBRANT_CHART_PALETTE.length],
      })),
    [gradeAverages]
  );

  const feeChartData: AnalyticsChartDatum[] = useMemo(
    () => [
      {
        id: 'settled',
        label: 'Settled Fees',
        shortLabel: 'Settled',
        value: feeBreakdown.paid + feeBreakdown.partial,
        secondaryLabel: 'Collected to date',
        color: '#10B981',
      },
      {
        id: 'pending',
        label: 'Pending Balance',
        shortLabel: 'Pending',
        value: feeBreakdown.pending,
        secondaryLabel: 'Current receivables',
        color: '#F59E0B',
      },
      {
        id: 'overdue',
        label: 'Overdue Arrears',
        shortLabel: 'Overdue',
        value: feeBreakdown.overdue,
        secondaryLabel: 'Past due invoices',
        color: '#E11D48',
      },
    ],
    [feeBreakdown]
  );

  const actionQueue = useMemo(() => {
    const overdueInvoices = invoices.filter((i) => i.status === 'Overdue' || i.status === 'Pending');
    const readyAdmissions = admissions.filter((a) => a.stage === 'Approved' || a.stage === 'Interview');
    return { overdueInvoices: overdueInvoices.slice(0, 3), readyAdmissions: readyAdmissions.slice(0, 3) };
  }, [invoices, admissions]);

  const mondayClasses = useMemo(
    () => timetable.filter((t) => t.day === 'Monday').sort((a, b) => a.period - b.period).slice(0, 4),
    [timetable]
  );

  return (
    <div className="space-y-8">
      {/* Header Summary */}
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {isStudentRole ? 'Student Portal Overview' : 'Executive Analytics'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {isStudentRole && studentProfile
              ? `${studentProfile.fullName} (${studentProfile.studentCode}) · ${studentProfile.grade} Stream ${studentProfile.section} · ${tenant.academicYear} · ${tenant.currentTerm}`
              : `${tenant.name} · ${tenant.academicYear} · ${tenant.currentTerm} · ${tenant.curriculum}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          <ChartTypeSwitcher
            mode={globalChartMode}
            onChange={handleGlobalModeChange}
            size="md"
            label="All Charts"
          />
          {isStudentRole ? (
            <span className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 font-medium text-blue-700 dark:border-blue-800/70 dark:bg-blue-950/40 dark:text-blue-300">
              Read-Only Student Portal
            </span>
          ) : (
            <>
              <span>Tenant Plan: {tenant.plan}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{tenant.teachers.length} Faculty</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{tenant.rooms.length} Rooms</span>
            </>
          )}
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {isStudentRole ? (
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Enrolled Class</p>
            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {studentProfile ? `${studentProfile.grade} · ${studentProfile.section}` : '—'}
            </p>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
              Status: {studentProfile?.status || 'Active'} · {studentProfile?.studentCode || '—'}
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Enrolled Students</p>
            <p className="mt-2 font-mono text-3xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
              {stats.activeStudents}
            </p>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
              {stats.pendingAdmissions} applications in pipeline
            </p>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isStudentRole ? 'My Attendance Rate' : 'Term Attendance Rate'}
          </p>
          <p className="mt-2 font-mono text-3xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
            {stats.attendanceRate}%
          </p>
          <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
            {isStudentRole
              ? `${attendance.length} roll-call record(s) logged`
              : 'Nominal threshold ≥ 92.0%'}
          </p>
        </div>

        {isStudentRole ? (
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Weekly Timetable</p>
            <p className="mt-2 font-mono text-3xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
              {timetable.length}
            </p>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
              Scheduled lessons for your class
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Fee Collection</p>
            <p className="mt-2 font-mono text-3xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
              {stats.collectionRate}%
            </p>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
              {formatCurrency(stats.totalCollected, tenant.currency)} of{' '}
              {formatCurrency(stats.totalBilled, tenant.currency)} billed
            </p>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isStudentRole ? 'Published Mean Score' : 'Mean Exam Score'}
          </p>
          <p className="mt-2 font-mono text-3xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
            {stats.avgScore}
            <span className="text-base font-normal text-slate-400"> / 100</span>
          </p>
          <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            Across {examResults.length} {isStudentRole ? 'published' : 'recorded'} assessments
          </p>
        </div>
      </div>

      {/* Primary Charts Split (Bar / Pie / Line with Theme-Independent Vibrant Palette) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <AnalyticsChart
            title="Daily Attendance Trajectory"
            subtitle="Presence percentage across recent roll-call dates"
            data={attendanceChartData}
            mode={attChartMode}
            onModeChange={setAttChartMode}
            maxValue={100}
            unitSuffix="%"
            headerRight={
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                {['All', ...tenant.grades.slice(0, 3)].map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setAttendanceFilterGrade(g)}
                    className={`whitespace-nowrap shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                      attendanceFilterGrade === g
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            }
          />
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <AnalyticsChart
            title="Subject Assessment Averages"
            subtitle="Mean score across active examination records"
            data={subjectChartData}
            mode={subjectChartMode}
            onModeChange={setSubjectChartMode}
            maxValue={100}
            unitSuffix="%"
            emptyMessage="No exam marks recorded yet for this tenant."
            headerRight={
              <button
                type="button"
                onClick={() => onNavigate('exams')}
                className="whitespace-nowrap shrink-0 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Open Gradebook
              </button>
            }
          />
        </section>
      </div>

      {/* Secondary Charts Split: Exam Performance Per Grade + Tuition Fee Health */}
      <div className={`grid grid-cols-1 gap-6 ${isStudentRole ? '' : 'lg:grid-cols-12'}`}>
        <section
          className={`rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 ${
            isStudentRole ? '' : 'lg:col-span-7'
          }`}
        >
          <AnalyticsChart
            title="Exam Performance Per Grade"
            subtitle="Grade-level mean score breakdown across recorded exams"
            data={gradeChartData}
            mode={gradeChartMode}
            onModeChange={setGradeChartMode}
            maxValue={100}
            unitSuffix="%"
            emptyMessage="No grade-level exam scores recorded yet."
          />
        </section>

        {!isStudentRole && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
            <AnalyticsChart
              title="Tuition Fee Ledger Health"
              subtitle="Settled collections vs pending and overdue receivables"
              data={feeChartData}
              mode={feeChartMode}
              onModeChange={setFeeChartMode}
              valueFormatter={(v) => formatCurrency(v, tenant.currency)}
              showLegend={false}
              headerRight={
                <button
                  type="button"
                  onClick={() => onNavigate('fees')}
                  className="whitespace-nowrap shrink-0 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  View Ledger
                </button>
              }
            />
            <div className="mt-4 grid grid-cols-3 gap-3 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
              <div>
                <p className="text-slate-500 dark:text-slate-400">Settled</p>
                <p className="mt-0.5 font-mono font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                  {formatCurrency(feeBreakdown.paid + feeBreakdown.partial, tenant.currency)}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Pending</p>
                <p className="mt-0.5 font-mono font-semibold text-amber-700 tabular-nums dark:text-amber-400">
                  {formatCurrency(feeBreakdown.pending, tenant.currency)}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Overdue</p>
                <p className="mt-0.5 font-mono font-semibold text-red-700 tabular-nums dark:text-red-400">
                  {formatCurrency(feeBreakdown.overdue, tenant.currency)}
                </p>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Operational Queues (Whitespace + Hairline Dividers, Zero Nested Cards) */}
      <div className={`grid grid-cols-1 gap-6 ${isStudentRole ? 'lg:grid-cols-2' : 'lg:grid-cols-3'}`}>
        {isStudentRole ? (
          <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                School Announcements
              </h2>
              <button
                onClick={() => onNavigate('communications')}
                className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Read All <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {announcements.length === 0 ? (
                <p className="py-6 text-xs text-slate-500 dark:text-slate-400">
                  No announcements posted for students yet.
                </p>
              ) : (
                announcements.slice(0, 3).map((ann) => (
                  <div key={ann.id} className="py-3">
                    <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {ann.title}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                      {ann.body}
                    </p>
                  </div>
                ))
              )}
            </div>
          </section>
        ) : (
          <>
            {/* Admissions Queue */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Admissions Queue
                </h2>
                <button
                  onClick={() => onNavigate('admissions')}
                  className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Manage <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {actionQueue.readyAdmissions.length === 0 ? (
                  <p className="py-6 text-xs text-slate-500 dark:text-slate-400">
                    No applicants currently awaiting interview or enrollment.
                  </p>
                ) : (
                  actionQueue.readyAdmissions.map((adm) => (
                    <div key={adm.id} className="flex items-center justify-between py-3">
                      <div className="min-w-0 pr-3">
                        <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                          {adm.studentName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {adm.applicationCode} · {adm.targetGrade} {adm.assignedSection}
                        </p>
                      </div>
                      <span
                        className={`whitespace-nowrap shrink-0 text-xs font-medium ${
                          adm.stage === 'Approved'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-blue-700 dark:text-blue-400'
                        }`}
                      >
                        {adm.stage}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Fee Follow-up */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Fee Accounts Requiring Attention
                </h2>
                <button
                  onClick={() => onNavigate('fees')}
                  className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Collect <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {actionQueue.overdueInvoices.length === 0 ? (
                  <p className="py-6 text-xs text-slate-500 dark:text-slate-400">
                    All student fee invoices are settled or partial.
                  </p>
                ) : (
                  actionQueue.overdueInvoices.map((inv) => (
                    <div key={inv.id} className="flex items-center justify-between py-3">
                      <div className="min-w-0 pr-3">
                        <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                          {inv.studentName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {inv.invoiceNumber} · Due {formatDateShort(inv.dueDate)}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                          {formatCurrency(inv.balance, tenant.currency)}
                        </p>
                        <p
                          className={`text-xs font-medium ${
                            inv.status === 'Overdue'
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {inv.status}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        )}

        {/* Active Schedule Preview */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Monday Timetable Snapshot
            </h2>
            <button
              onClick={() => onNavigate('timetable')}
              className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Schedule <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {mondayClasses.length === 0 ? (
              <p className="py-6 text-xs text-slate-500 dark:text-slate-400">
                No Monday periods scheduled yet.
              </p>
            ) : (
              mondayClasses.map((slot) => (
                <div key={slot.id} className="flex items-center justify-between py-3">
                  <div className="min-w-0 pr-3">
                    <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {slot.subject}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {slot.grade} {slot.section} · {slot.room} · {slot.teacherName}
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-600 tabular-nums shrink-0 dark:text-slate-400">
                    {slot.startTime}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
