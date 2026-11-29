import { randomBytes } from 'node:crypto';
import {
  buildDefaultLevelSubjectsMap,
  buildDefaultLevelWeeklyLessonsMap,
  DEFAULT_ROLE_MODULES,
  DEFAULT_SUBJECT_WEEKLY_LESSONS,
  EXPENSE_CATEGORIES,
  getClusterForGrade,
  getDefaultModuleAccessForTenantRole,
  getLessonsPerWeekForSubject,
  getSubjectsForLevel,
  isSingleTeacherGrade,
  type AcademicTerm,
  type AcademicYear,
  type Announcement,
  type ApprovalSignOffRecord,
  type BudgetAllocation,
  type CbcClusterId,
  type DirectMessage,
  type EtimsVerificationRecord,
  type ExamCycle,
  type FeeStructure,
  type NonTeachingStaffProfile,
  type NotificationItem,
  type PayrollEntry,
  type PayrollStatutoryRateSchedule,
  type ReconciliationLine,
  type SchoolExpense,
  type Student,
  type TeacherLeaveOutChit,
  type TeacherProfile,
  type Tenant,
  type TenantUser,
  type TimetableLesson,
  type TimetableSlot,
} from '../src/shared/types.ts';
import { hashPasswordSync } from './middleware/adminAuth.ts';
import { solveTimetable, type SolverDay } from './lib/timetableSolver.ts';
import {
  buildDefaultAcademicsForTenant,
  buildDefaultProgressiveReportsForTenant,
  buildDefaultTeacherLessonAttendanceForTenant,
} from './seedAcademics.ts';
import { ST_RAPHAEL_TENANT_ID } from './seedStRaphael.ts';
import type { DatabaseState } from './seed.ts';

export interface DistributedTenantSpec {
  id: string;
  shortKey: string;
  name: string;
  slug: string;
  emailDomain: string;
  location: string;
  contactPhone: string;
  postalAddress: string;
  paybillNumber: string;
  settlementBank: string;
  codePrefix: string;
  primaryColor: string;
  accentColor: string;
  sidebarColor: string;
  tagline: string;
  adminName: string;
  adminEmail: string;
  registrarName: string;
  registrarEmail: string;
  bursarName: string;
  bursarEmail: string;
  budgetName: string;
  budgetEmail: string;
  teacher1Name: string;
  teacher1Email: string;
  teacher2Name: string;
  teacher2Email: string;
  parentName: string;
  parentEmail: string;
}

export const DISTRIBUTED_THREE_TENANT_SPECS: readonly DistributedTenantSpec[] = [
  {
    id: 'tenant-horizon-coast',
    shortKey: 'horizon',
    name: 'Mombasa Horizon Academy',
    slug: 'mombasa-horizon',
    emailDomain: 'mombasahorizon.ac.ke',
    location: 'Mombasa, KE',
    contactPhone: '+254 711 420 100',
    postalAddress: 'P.O. Box 84120-80100, Mombasa',
    paybillNumber: '522611',
    settlementBank: 'Equity Mombasa Nyali School A/C 0460291104',
    codePrefix: 'MHA',
    primaryColor: '#0F766E',
    accentColor: '#0284C7',
    sidebarColor: '#0F172A',
    tagline: 'Coastal Excellence in Competency & Character',
    adminName: 'Amina Hassan',
    adminEmail: 'amina.hassan@mombasahorizon.ac.ke',
    registrarName: 'Salim Bakari',
    registrarEmail: 'salim.bakari@mombasahorizon.ac.ke',
    bursarName: 'Beatrice Mwangi',
    bursarEmail: 'bursar@mombasahorizon.ac.ke',
    budgetName: 'Rashid Omar',
    budgetEmail: 'rashid.omar@mombasahorizon.ac.ke',
    teacher1Name: 'Halima Swaleh',
    teacher1Email: 'halima.swaleh@mombasahorizon.ac.ke',
    teacher2Name: 'David Katana',
    teacher2Email: 'david.katana@mombasahorizon.ac.ke',
    parentName: 'Fatuma Ali',
    parentEmail: 'parent.kamau@mombasahorizon.ac.ke',
  },
  {
    id: 'tenant-lakeside-kisumu',
    shortKey: 'lakeside',
    name: 'Kisumu Lakeside Preparatory',
    slug: 'kisumu-lakeside',
    emailDomain: 'kisumulakeside.ac.ke',
    location: 'Kisumu, KE',
    contactPhone: '+254 722 530 200',
    postalAddress: 'P.O. Box 2190-40100, Kisumu',
    paybillNumber: '522622',
    settlementBank: 'KCB Kisumu Milimani School A/C 1192045512',
    codePrefix: 'KLP',
    primaryColor: '#1E40AF',
    accentColor: '#0D9488',
    sidebarColor: '#0F172A',
    tagline: 'Nurturing Curiosity Across the Lake Region',
    adminName: 'George Odhiambo',
    adminEmail: 'george.odhiambo@kisumulakeside.ac.ke',
    registrarName: 'Caroline Achieng',
    registrarEmail: 'caroline.achieng@kisumulakeside.ac.ke',
    bursarName: 'Samuel Otieno',
    bursarEmail: 'bursar@kisumulakeside.ac.ke',
    budgetName: 'Pamela Anyango',
    budgetEmail: 'pamela.anyango@kisumulakeside.ac.ke',
    teacher1Name: 'Millicent Akinyi',
    teacher1Email: 'millicent.akinyi@kisumulakeside.ac.ke',
    teacher2Name: 'Victor Omondi',
    teacher2Email: 'victor.omondi@kisumulakeside.ac.ke',
    parentName: 'Grace Onyango',
    parentEmail: 'parent.kamau@kisumulakeside.ac.ke',
  },
  {
    id: 'tenant-highland-eldoret',
    shortKey: 'highland',
    name: 'Eldoret Highland Academy',
    slug: 'eldoret-highland',
    emailDomain: 'eldorethighland.ac.ke',
    location: 'Eldoret, KE',
    contactPhone: '+254 733 640 300',
    postalAddress: 'P.O. Box 3780-30100, Eldoret',
    paybillNumber: '522633',
    settlementBank: 'Co-operative Bank Eldoret School A/C 0114198204',
    codePrefix: 'EHA',
    primaryColor: '#7C2D12',
    accentColor: '#D97706',
    sidebarColor: '#1C1917',
    tagline: 'Discipline, Athletics & Scientific Inquiry',
    adminName: 'Daniel Kipchirchir',
    adminEmail: 'daniel.kipchirchir@eldorethighland.ac.ke',
    registrarName: 'Mercy Chebet',
    registrarEmail: 'mercy.chebet@eldorethighland.ac.ke',
    bursarName: 'Kibet Ruto',
    bursarEmail: 'bursar@eldorethighland.ac.ke',
    budgetName: 'Joyce Jepkosgei',
    budgetEmail: 'joyce.jepkosgei@eldorethighland.ac.ke',
    teacher1Name: 'Esther Chepkoech',
    teacher1Email: 'esther.chepkoech@eldorethighland.ac.ke',
    teacher2Name: 'Caleb Kiprop',
    teacher2Email: 'caleb.kiprop@eldorethighland.ac.ke',
    parentName: 'Pauline Biwott',
    parentEmail: 'parent.kamau@eldorethighland.ac.ke',
  },
] as const;

export const DISTRIBUTED_THREE_TENANT_IDS = DISTRIBUTED_THREE_TENANT_SPECS.map((s) => s.id);
export const DISTRIBUTED_TARGET_ACTIVE_STUDENTS_PER_TENANT = 4000;
export const DISTRIBUTED_TARGET_LEARNER_CAP = 5000;
export const DISTRIBUTED_TARGET_TEACHERS_PER_TENANT = 348;
export const DISTRIBUTED_TARGET_LESSONS_PER_TENANT = 348;
export const DISTRIBUTED_TARGET_NON_TEACHING_PER_TENANT = 80;
export const DISTRIBUTED_TARGET_WEEKLY_PERIODS_PER_TENANT = 1524;

export const THREE_TENANT_DEFAULT_PASSWORDS: Record<string, string> = {
  'amina.hassan@mombasahorizon.ac.ke': 'HorizonAdmin2026!',
  'salim.bakari@mombasahorizon.ac.ke': 'HorizonReg2026!',
  'bursar@mombasahorizon.ac.ke': 'HorizonBursar2026!',
  'rashid.omar@mombasahorizon.ac.ke': 'HorizonBudget2026!',
  'halima.swaleh@mombasahorizon.ac.ke': 'HorizonTeach2026!',
  'david.katana@mombasahorizon.ac.ke': 'HorizonTeach2026!',
  'parent.kamau@mombasahorizon.ac.ke': 'HorizonParent2026!',

  'george.odhiambo@kisumulakeside.ac.ke': 'LakesideAdmin2026!',
  'caroline.achieng@kisumulakeside.ac.ke': 'LakesideReg2026!',
  'bursar@kisumulakeside.ac.ke': 'LakesideBursar2026!',
  'pamela.anyango@kisumulakeside.ac.ke': 'LakesideBudget2026!',
  'millicent.akinyi@kisumulakeside.ac.ke': 'LakesideTeach2026!',
  'victor.omondi@kisumulakeside.ac.ke': 'LakesideTeach2026!',
  'parent.kamau@kisumulakeside.ac.ke': 'LakesideParent2026!',

  'daniel.kipchirchir@eldorethighland.ac.ke': 'HighlandAdmin2026!',
  'mercy.chebet@eldorethighland.ac.ke': 'HighlandReg2026!',
  'bursar@eldorethighland.ac.ke': 'HighlandBursar2026!',
  'joyce.jepkosgei@eldorethighland.ac.ke': 'HighlandBudget2026!',
  'esther.chepkoech@eldorethighland.ac.ke': 'HighlandTeach2026!',
  'caleb.kiprop@eldorethighland.ac.ke': 'HighlandTeach2026!',
  'parent.kamau@eldorethighland.ac.ke': 'HighlandParent2026!',
};

const CBC_GRADES = [
  'Playgroup',
  'PP1',
  'PP2',
  'Grade 1',
  'Grade 2',
  'Grade 3',
  'Grade 4',
  'Grade 5',
  'Grade 6',
  'Grade 7',
  'Grade 8',
  'Grade 9',
] as const;

const GRADE_ORDER = new Map<string, number>(CBC_GRADES.map((g, i) => [g, i]));
const STREAMS = ['A', 'B', 'C', 'D'] as const;

const FIRST_NAMES_FEMALE = [
  'Wanjiku', 'Amina', 'Faith', 'Grace', 'Mercy', 'Njeri', 'Chebet', 'Akinyi',
  'Zawadi', 'Nyambura', 'Achieng', 'Esther', 'Beatrice', 'Wambui', 'Sharon', 'Joy',
  'Purity', 'Naomi', 'Muthoni', 'Brenda', 'Cynthia', 'Lydia', 'Miriam', 'Salma',
];
const FIRST_NAMES_MALE = [
  'Brian', 'Kiprop', 'Kamau', 'David', 'Peter', 'Samuel', 'Kevin', 'Dennis',
  'Collins', 'Daniel', 'Victor', 'Emmanuel', 'John', 'Meshack', 'Caleb', 'Ian',
  'Kelvin', 'Joseph', 'Patrick', 'Stephen', 'Felix', 'George', 'Moses', 'Allan',
];
const SURNAMES = [
  'Kamau', 'Ochieng', 'Wanjala', 'Kipkoech', 'Njoroge', 'Muthomi', 'Odhiambo', 'Mwangi',
  'Mutua', 'Kiprotich', 'Chepkoech', 'Wekesa', 'Kariuki', 'Otieno', 'Barasa', 'Kimani',
  'Hassan', 'Mohamed', 'Omondi', 'Koech', 'Naliaka', 'Gathoni', 'Korir', 'Bett',
];

const NON_TEACHING_ROLES: Array<{ role: string; department: string }> = [
  { role: 'School Bursar', department: 'Finance & Accounts' },
  { role: 'Accounts Assistant', department: 'Finance & Accounts' },
  { role: 'Fee Collections Clerk', department: 'Finance & Accounts' },
  { role: 'Senior Laboratory Technician', department: 'Laboratories' },
  { role: 'Junior Lab Assistant', department: 'Laboratories' },
  { role: 'School Matron', department: 'Welfare & Health' },
  { role: 'School Nurse', department: 'Welfare & Health' },
  { role: 'Guidance & Counselling Aid', department: 'Welfare & Health' },
  { role: 'Chief Security Officer', department: 'Security & Grounds' },
  { role: 'Gate & Patrol Guard', department: 'Security & Grounds' },
  { role: 'Grounds & Landscaping Caretaker', department: 'Security & Grounds' },
  { role: 'ICT Systems Technician', department: 'Library & ICT' },
  { role: 'School Librarian', department: 'Library & ICT' },
  { role: 'Head Caterer', department: 'Catering & Kitchen' },
  { role: 'Senior Cook', department: 'Catering & Kitchen' },
  { role: 'Kitchen & Dining Assistant', department: 'Catering & Kitchen' },
  { role: 'Transport Coordinator', department: 'Transport & Fleet' },
  { role: 'Senior School Bus Driver', department: 'Transport & Fleet' },
  { role: 'Facilities & Plumbing Artisan', department: 'Maintenance & Repairs' },
  { role: 'Front Office Receptionist', department: 'Administration' },
];

const FEE_BY_GRADE: Record<string, { tuition: number; lab: number; ict: number; act: number }> = {
  Playgroup: { tuition: 14000, lab: 500, ict: 1000, act: 2500 },
  PP1: { tuition: 15500, lab: 500, ict: 1200, act: 2800 },
  PP2: { tuition: 16500, lab: 500, ict: 1200, act: 2800 },
  'Grade 1': { tuition: 18500, lab: 800, ict: 1500, act: 3200 },
  'Grade 2': { tuition: 19000, lab: 800, ict: 1500, act: 3200 },
  'Grade 3': { tuition: 19500, lab: 1000, ict: 1500, act: 3500 },
  'Grade 4': { tuition: 22000, lab: 1500, ict: 2000, act: 3500 },
  'Grade 5': { tuition: 22500, lab: 1500, ict: 2000, act: 3500 },
  'Grade 6': { tuition: 23500, lab: 1800, ict: 2200, act: 3500 },
  'Grade 7': { tuition: 27000, lab: 2500, ict: 2500, act: 4000 },
  'Grade 8': { tuition: 28000, lab: 2800, ict: 2500, act: 4200 },
  'Grade 9': { tuition: 29500, lab: 3000, ict: 3000, act: 4500 },
};

export interface DistributedSeedHelpers {
  periodTimes: Record<number, { startTime: string; endTime: string }>;
  statutorySchedules: PayrollStatutoryRateSchedule[];
  computeStatutoryDeductions: (
    grossPay: number,
    currency: 'KES' | 'USD',
    schedules?: PayrollStatutoryRateSchedule[],
    payPeriod?: string
  ) => {
    paye: number;
    nssf: number;
    shif: number;
    housingLevy: number;
    employerNssf: number;
    employerHousingLevy: number;
    employerNita: number;
    scheduleId: string;
  };
  hashWebhook: (secret: string) => string;
  mustChangePassword?: boolean;
}

export interface DistributedCredential {
  email: string;
  role: string;
  password: string;
}

function departmentForClusterSubject(cluster: CbcClusterId, subject: string): string {
  if (cluster === 'pre_school') return 'Early Years (ECDE)';
  if (cluster === 'lower_primary') return 'Lower Primary';
  if (/math/i.test(subject)) return 'Mathematics';
  if (/english|kiswahili/i.test(subject)) return 'Languages';
  if (/science|agriculture/i.test(subject)) return 'Sciences & Agriculture';
  if (/pre-tech/i.test(subject)) return 'Pre-Technical & STEM';
  if (/creative/i.test(subject)) return 'Creative Arts & Sports';
  return 'Humanities & Religious Education';
}

function buildTenantLessonsAndExactTeachers(
  spec: DistributedTenantSpec,
  levelSubjects: Record<CbcClusterId, string[]>,
  levelWeeklyLessons: Record<CbcClusterId, Record<string, number>>
): {
  teachers: TeacherProfile[];
  timetableLessons: TimetableLesson[];
} {
  const teachers: TeacherProfile[] = [];
  const timetableLessons: TimetableLesson[] = [];
  const tempTenantStub = {
    levelSubjects,
    levelSubjectWeeklyLessons: levelWeeklyLessons,
    subjectWeeklyLessons: { ...DEFAULT_SUBJECT_WEEKLY_LESSONS },
    subjects: Array.from(new Set(Object.values(levelSubjects).flat())),
  };

  let seq = 0;
  for (const grade of CBC_GRADES) {
    const cluster = getClusterForGrade(grade);
    const subs = getSubjectsForLevel(tempTenantStub, cluster).filter(Boolean);
    const single = isSingleTeacherGrade(grade);

    for (const section of STREAMS) {
      for (const subject of subs) {
        seq += 1;
        const periodsPerWeek = getLessonsPerWeekForSubject(tempTenantStub, subject, cluster);
        const isTeacher1 = grade === 'Grade 4' && section === 'A' && subject === 'English';
        const isTeacher2 = grade === 'Grade 7' && section === 'A' && subject === 'Mathematics';

        let name: string;
        let email: string;
        if (isTeacher1) {
          name = spec.teacher1Name;
          email = spec.teacher1Email;
        } else if (isTeacher2) {
          name = spec.teacher2Name;
          email = spec.teacher2Email;
        } else {
          const isFemale = seq % 2 === 0;
          const first = isFemale
            ? FIRST_NAMES_FEMALE[(seq * 3) % FIRST_NAMES_FEMALE.length]
            : FIRST_NAMES_MALE[(seq * 5) % FIRST_NAMES_MALE.length];
          const sur = SURNAMES[(seq * 7 + (spec.shortKey.charCodeAt(0) % 11)) % SURNAMES.length];
          name = `${first} ${sur}`;
          email = `${first}.${sur}.${seq}`.toLowerCase() + `@${spec.emailDomain}`;
        }

        const teacherId = `t-${spec.shortKey}-${seq}`;
        const lessonId = `les-${spec.shortKey}-${seq}`;

        teachers.push({
          id: teacherId,
          name,
          email,
          phone: `+254 7${String(15 + ((seq + spec.shortKey.length) % 80)).padStart(2, '0')} ${String(100 + (seq % 899)).padStart(3, '0')} ${String(100 + ((seq * 11) % 899)).padStart(3, '0')}`,
          department: departmentForClusterSubject(cluster, subject),
          subjects: [subject],
          assignedClasses: [{ grade, section, subject }],
          maxLessonsPerDay: single ? 6 : 7,
        });

        timetableLessons.push({
          id: lessonId,
          grade,
          section,
          subject,
          teacherId,
          periodsPerWeek,
          room: `${grade} ${section}`,
        });
      }
    }
  }

  return { teachers, timetableLessons };
}

function buildCompleteSolvedTimetable(
  tenant: Tenant,
  periodTimes: Record<number, { startTime: string; endTime: string }>,
  shortKey: string
): TimetableSlot[] {
  const lessons = tenant.timetableLessons || [];
  const teacherName = new Map(tenant.teachers.map((t) => [t.id, t.name]));
  const result = solveTimetable({
    lessons: lessons.map((l) => ({
      id: l.id,
      grade: l.grade,
      section: l.section,
      subject: l.subject,
      teacherId: l.teacherId,
      periodsPerWeek: l.periodsPerWeek,
      room: l.room || `${l.grade} ${l.section}`,
    })),
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    periods: [1, 2, 3, 4, 5, 6, 7, 8],
    doubleStarts: [1, 3, 5, 7],
    rooms: tenant.rooms,
    teachers: Object.fromEntries(
      tenant.teachers.map((t) => [t.id, { unavailable: [], maxPerDay: t.maxLessonsPerDay }])
    ),
    attempts: 4,
    timeBudgetMs: 4000,
    seed: shortKey.charCodeAt(0) * 101 + 7,
  });

  if (result.unplaced.length > 0 || result.placedPeriods !== result.totalPeriods) {
    throw new Error(
      `Timetable solver left ${result.unplaced.length} unplaced lessons (${result.placedPeriods}/${result.totalPeriods}) for ${tenant.name}.`
    );
  }

  return result.placements.map((p, idx) => {
    const times = periodTimes[p.period] || { startTime: '08:00', endTime: '08:40' };
    return {
      id: `tt-${shortKey}-${idx + 1}`,
      tenantId: tenant.id,
      day: p.day as SolverDay,
      period: p.period,
      startTime: times.startTime,
      endTime: times.endTime,
      grade: p.grade,
      section: p.section,
      subject: p.subject,
      teacherId: p.teacherId,
      teacherName: teacherName.get(p.teacherId) || '',
      room: p.room || `${p.grade} ${p.section}`,
      lessonId: p.lessonId,
    };
  });
}

function buildTenantNonTeachingStaff(spec: DistributedTenantSpec): NonTeachingStaffProfile[] {
  const out: NonTeachingStaffProfile[] = [];
  for (let num = 1; num <= DISTRIBUTED_TARGET_NON_TEACHING_PER_TENANT; num += 1) {
    const item = NON_TEACHING_ROLES[(num - 1) % NON_TEACHING_ROLES.length];
    const isBursar = num === 1;
    const first = isBursar
      ? spec.bursarName.split(' ')[0]
      : num % 2 === 0
      ? FIRST_NAMES_MALE[(num * 5 + spec.shortKey.length) % FIRST_NAMES_MALE.length]
      : FIRST_NAMES_FEMALE[(num * 3 + spec.shortKey.length) % FIRST_NAMES_FEMALE.length];
    const sur = isBursar
      ? spec.bursarName.split(' ').slice(1).join(' ') || 'Kamau'
      : SURNAMES[(num * 7 + spec.shortKey.charCodeAt(0)) % SURNAMES.length];
    out.push({
      id: `nts-${spec.shortKey}-${num}`,
      name: `${first} ${sur}`,
      role: item.role,
      department: item.department,
      phone: `+254 7${String(12 + (num % 86)).padStart(2, '0')} ${String(100 + (num % 899)).padStart(3, '0')} ${String(100 + ((num * 13) % 899)).padStart(3, '0')}`,
      email: isBursar ? spec.bursarEmail : `staff.${num}@${spec.emailDomain}`,
    });
  }
  return out;
}

function isTenantCompleteAndPopulated(state: DatabaseState, tenantId: string): boolean {
  const tenant = state.tenants.find((t) => t.id === tenantId);
  if (!tenant) return false;
  const activeCount = state.students.filter(
    (s) => s.tenantId === tenantId && !s.deleted && (s.status === 'Active' || s.status === 'On Leave')
  ).length;
  if (activeCount < DISTRIBUTED_TARGET_ACTIVE_STUDENTS_PER_TENANT) return false;
  if (
    tenant.teachers.length !== DISTRIBUTED_TARGET_TEACHERS_PER_TENANT ||
    (tenant.timetableLessons || []).length !== DISTRIBUTED_TARGET_LESSONS_PER_TENANT ||
    (tenant.nonTeachingStaff || []).length < DISTRIBUTED_TARGET_NON_TEACHING_PER_TENANT
  ) {
    return false;
  }
  const slotCount = state.timetable.filter((s) => s.tenantId === tenantId).length;
  return slotCount >= DISTRIBUTED_TARGET_WEEKLY_PERIODS_PER_TENANT;
}

/**
 * Creates the 3 distributed Kenyan CBC tenants (Mombasa Horizon, Kisumu Lakeside, Eldoret Highland),
 * evenly distributes the 12,000 active students (4,000 per tenant) from St. Raphael,
 * staffs each tenant with 348 teachers (= 348 lesson cards) + 80 non-teaching staff,
 * and populates 100% complete collision-free 1,524-period timetables.
 *
 * Idempotent: returns { changed: false, credentials: [] } once applied.
 */
export function distributeStRaphaelIntoThreeTenantsIfNeeded(
  state: DatabaseState,
  helpers: DistributedSeedHelpers
): { changed: boolean; credentials: DistributedCredential[] } {
  if (
    state.tenants.some(
      (t) =>
        t.id === 'tenant-nyeri-senior' ||
        t.id === 'tenant-rift-senior' ||
        t.id === 'tenant-machakos-hills'
    ) ||
    state.tenants.length >= 12
  ) {
    return { changed: false, credentials: [] };
  }
  const hasRelevantTenant = state.tenants.some(
    (t) =>
      t.id === ST_RAPHAEL_TENANT_ID ||
      DISTRIBUTED_THREE_TENANT_IDS.includes(t.id as (typeof DISTRIBUTED_THREE_TENANT_IDS)[number])
  );
  if (!hasRelevantTenant) {
    return { changed: false, credentials: [] };
  }
  const allReady = DISTRIBUTED_THREE_TENANT_IDS.every((tid) =>
    isTenantCompleteAndPopulated(state, tid)
  );
  if (allReady) {
    return { changed: false, credentials: [] };
  }

  const levelSubjects = buildDefaultLevelSubjectsMap();
  const levelWeeklyLessons = buildDefaultLevelWeeklyLessonsMap();
  const subjectsUnion = Array.from(
    new Set([
      ...levelSubjects.pre_school,
      ...levelSubjects.lower_primary,
      ...levelSubjects.upper_primary,
      ...levelSubjects.junior_school,
    ])
  );
  const gradeStreams: Record<string, string[]> = Object.fromEntries(
    CBC_GRADES.map((g) => [g, [...STREAMS]])
  );
  const rooms: string[] = [];
  for (const grade of CBC_GRADES) {
    for (const sec of STREAMS) rooms.push(`${grade} ${sec}`);
  }
  rooms.push(
    'Integrated Science Lab 1',
    'Integrated Science Lab 2',
    'ICT & Coding Lab',
    'Creative Arts Studio',
    'Main Hall'
  );

  const statCache = new Map<string, ReturnType<DistributedSeedHelpers['computeStatutoryDeductions']>>();
  const cachedStatutory = (grossPay: number, payPeriod: string) => {
    const key = `${grossPay}::${payPeriod}`;
    let hit = statCache.get(key);
    if (!hit) {
      hit = helpers.computeStatutoryDeductions(
        grossPay,
        'KES',
        helpers.statutorySchedules,
        payPeriod
      );
      statCache.set(key, hit);
    }
    return hit;
  };

  const credentials: DistributedCredential[] = [];
  const mustChange = Boolean(helpers.mustChangePassword);
  const specByTenantId = new Map<string, DistributedTenantSpec>(
    DISTRIBUTED_THREE_TENANT_SPECS.map((s) => [s.id, s])
  );
  const existingUsersByEmail = new Map(
    (state.users || []).map((u) => [u.email.toLowerCase(), u])
  );
  const existingTeacherIdsGlobal = new Set<string>();
  const existingTimetableIds = new Set(state.timetable.map((s) => s.id));
  const existingPayrollKeys = new Set(
    state.payrollEntries.map((p) => `${p.tenantId}::${p.payPeriod}::${p.staffId || p.id}`)
  );
  state.academicYears ??= [];
  state.academicTerms ??= [];
  state.teacherLeaveOutChits ??= [];
  state.schemesOfWork ??= [];
  state.lessonPlans ??= [];
  state.recordsOfWork ??= [];
  state.lessonNotes ??= [];
  state.teacherLessonAttendance ??= [];
  state.feeWaivers ??= [];
  state.independentVotelines ??= [];
  state.mpesaTransactions ??= [];
  state.creditNotes ??= [];
  state.progressiveReports ??= [];

  const existingAcademicYearIds = new Set(state.academicYears.map((y) => y.id));
  const existingTermIds = new Set(state.academicTerms.map((t) => t.id));
  const existingFeeStructureIds = new Set(state.feeStructures.map((f) => f.id));
  const existingExamCycleIds = new Set(state.examCycles.map((c) => c.id));
  const existingBudgetIds = new Set(state.budgets.map((b) => b.id));
  const existingExpenseIds = new Set(state.expenses.map((e) => e.id));
  const existingEtimsIds = new Set(state.etimsChecks.map((e) => e.id));
  const existingReconIds = new Set(state.reconciliationLines.map((r) => r.id));
  const existingApprovalIds = new Set(state.approvalRecords.map((a) => a.id));
  const existingAnnIds = new Set(state.announcements.map((a) => a.id));
  const existingMsgIds = new Set(state.messages.map((m) => m.id));
  const existingNotifIds = new Set(state.notifications.map((n) => n.id));
  const existingChitIds = new Set(state.teacherLeaveOutChits.map((c) => c.id));

  for (const spec of DISTRIBUTED_THREE_TENANT_SPECS) {
    const webhookSecret = randomBytes(24).toString('hex');
    const { teachers, timetableLessons } = buildTenantLessonsAndExactTeachers(
      spec,
      levelSubjects,
      levelWeeklyLessons
    );
    const nonTeachingStaff = buildTenantNonTeachingStaff(spec);

    let tenant = state.tenants.find((t) => t.id === spec.id);
    if (!tenant) {
      tenant = {
        id: spec.id,
        name: spec.name,
        slug: spec.slug,
        emailDomain: spec.emailDomain,
        curriculum: 'Kenyan CBC (Playgroup – Grade 9)',
        academicYear: '2026–2027',
        currentTerm: 'Term 3',
        currency: 'KES',
        plan: 'Premium',
        status: 'Active',
        learnerCap: DISTRIBUTED_TARGET_LEARNER_CAP,
        subscriptionCycle: 'Annual',
        renewalDate: '2027-09-01',
        accessExpiresAt: '2027-09-01T23:59:59.999Z',
        autoFreezeOnExpiry: true,
        location: spec.location,
        contactEmail: `info@${spec.emailDomain}`,
        contactPhone: spec.contactPhone,
        postalAddress: spec.postalAddress,
        branding: {
          primaryColor: spec.primaryColor,
          accentColor: spec.accentColor,
          sidebarColor: spec.sidebarColor,
          logoDataUrl: '',
          tagline: spec.tagline,
        },
        mpesaConfig: {
          enabled: true,
          environment: 'Sandbox',
          paybillNumber: spec.paybillNumber,
          accountName: `${spec.name} Fees`,
          accountReferenceFormat: `Student Code (e.g. ${spec.codePrefix}-260001)`,
          hasWebhookSecret: true,
          callbackUrl: `/api/mpesa/c2b-callback/••••${webhookSecret.slice(-4)}`,
          settlementBank: spec.settlementBank,
          updatedAt: '2026-09-01T08:00:00Z',
          updatedBy: spec.adminName,
        },
        grades: [...CBC_GRADES],
        sections: [...STREAMS],
        gradeStreams,
        subjects: subjectsUnion,
        subjectWeeklyLessons: { ...DEFAULT_SUBJECT_WEEKLY_LESSONS },
        levelSubjects,
        levelSubjectWeeklyLessons: levelWeeklyLessons,
        rooms,
        teachers,
        nonTeachingStaff,
        timetableLessons,
        customRoles: [
          {
            id: `role-${spec.shortKey}-bom-approver`,
            name: 'BOM Budget Approver',
            baseRole: 'Budget Approver',
            defaultModules: ['analytics', 'fees', 'communications'],
            defaultModuleAccess: {
              analytics: 'read',
              fees: 'edit',
              communications: 'read',
            },
            description: 'Board of Management signatory for departmental budget & requisition approvals',
          },
        ],
        studentPortalEnabled: true,
        createdAt: '2024-09-01T08:00:00Z',
      };
      state.tenants.push(tenant);
    } else {
      tenant.learnerCap = Math.max(tenant.learnerCap || 0, DISTRIBUTED_TARGET_LEARNER_CAP);
      tenant.grades = [...CBC_GRADES];
      tenant.sections = [...STREAMS];
      tenant.gradeStreams = gradeStreams;
      tenant.levelSubjects = levelSubjects;
      tenant.levelSubjectWeeklyLessons = levelWeeklyLessons;
      tenant.rooms = rooms;
      tenant.teachers = teachers;
      tenant.nonTeachingStaff = nonTeachingStaff;
      tenant.timetableLessons = timetableLessons;
    }

    teachers.forEach((t) => existingTeacherIdsGlobal.add(t.id));

    if (!state.mpesaWebhookHashes) state.mpesaWebhookHashes = {};
    if (!state.mpesaWebhookHashes[tenant.id]) {
      state.mpesaWebhookHashes[tenant.id] = helpers.hashWebhook(webhookSecret);
    }

    // Complete 100% clash-free timetable (1,524 slots)
    const currentTenantSlots = state.timetable.filter((s) => s.tenantId === tenant.id);
    if (currentTenantSlots.length < DISTRIBUTED_TARGET_WEEKLY_PERIODS_PER_TENANT) {
      state.timetable = state.timetable.filter((s) => s.tenantId !== tenant.id);
      const solvedSlots = buildCompleteSolvedTimetable(tenant, helpers.periodTimes, spec.shortKey);
      for (const slot of solvedSlots) {
        if (!existingTimetableIds.has(slot.id)) {
          state.timetable.push(slot);
          existingTimetableIds.add(slot.id);
        }
      }
    }

    // Portal accounts
    const customRoleId = `role-${spec.shortKey}-bom-approver`;
    const userSpecs: Array<{
      id: string;
      fullName: string;
      email: string;
      phone: string;
      role: TenantUser['role'];
      customRoleId?: string;
      roleLabel?: string;
    }> = [
      { id: `usr-${spec.shortKey}-admin`, fullName: spec.adminName, email: spec.adminEmail, phone: spec.contactPhone, role: 'Admin' },
      { id: `usr-${spec.shortKey}-registrar`, fullName: spec.registrarName, email: spec.registrarEmail, phone: spec.contactPhone, role: 'Registrar' },
      { id: `usr-${spec.shortKey}-bursar`, fullName: spec.bursarName, email: spec.bursarEmail, phone: nonTeachingStaff[0]?.phone || spec.contactPhone, role: 'Bursar' },
      {
        id: `usr-${spec.shortKey}-budget`,
        fullName: spec.budgetName,
        email: spec.budgetEmail,
        phone: spec.contactPhone,
        role: 'Budget Approver',
        customRoleId,
        roleLabel: 'BOM Budget Approver',
      },
      {
        id: `usr-${spec.shortKey}-teacher-1`,
        fullName: spec.teacher1Name,
        email: spec.teacher1Email,
        phone: teachers.find((t) => t.email === spec.teacher1Email)?.phone || spec.contactPhone,
        role: 'Teacher',
      },
      {
        id: `usr-${spec.shortKey}-teacher-2`,
        fullName: spec.teacher2Name,
        email: spec.teacher2Email,
        phone: teachers.find((t) => t.email === spec.teacher2Email)?.phone || spec.contactPhone,
        role: 'Teacher',
      },
      {
        id: `usr-${spec.shortKey}-parent`,
        fullName: spec.parentName,
        email: spec.parentEmail,
        phone: spec.contactPhone,
        role: 'Parent',
      },
    ];

    for (const uSpec of userSpecs) {
      const pw = THREE_TENANT_DEFAULT_PASSWORDS[uSpec.email] || 'SchoolPass2026!';
      credentials.push({
        email: uSpec.email,
        role: `${uSpec.role} (${spec.name})`,
        password: pw,
      });
      if (!existingUsersByEmail.has(uSpec.email.toLowerCase())) {
        const createdUser = {
          id: uSpec.id,
          tenantId: tenant.id,
          fullName: uSpec.fullName,
          email: uSpec.email,
          phone: uSpec.phone,
          role: uSpec.role,
          ...(uSpec.customRoleId
            ? { customRoleId: uSpec.customRoleId, roleLabel: uSpec.roleLabel }
            : {}),
          passwordHash: hashPasswordSync(pw),
          status: 'Active' as const,
          mustChangePassword: mustChange,
          tokenVersion: 0,
          allowedModules: [...(DEFAULT_ROLE_MODULES[uSpec.role] || ['analytics'])],
          moduleAccess: getDefaultModuleAccessForTenantRole(
            tenant,
            uSpec.role,
            uSpec.customRoleId
          ),
          createdAt: '2024-09-01T08:00:00Z',
        };
        state.users.push(createdUser);
        existingUsersByEmail.set(uSpec.email.toLowerCase(), createdUser);
      }
    }

    // Academic Years & Terms
    const years: AcademicYear[] = [
      {
        id: `ay-${spec.shortKey}-2025`,
        tenantId: tenant.id,
        name: '2025–2026',
        startDate: '2025-09-01',
        endDate: '2026-07-24',
        status: 'Closed',
        isCurrent: false,
        createdAt: '2025-08-18T08:00:00Z',
        closedAt: '2026-07-25T16:00:00Z',
        closedBy: spec.adminName,
      },
      {
        id: `ay-${spec.shortKey}-2026`,
        tenantId: tenant.id,
        name: '2026–2027',
        startDate: '2026-01-05',
        endDate: '2026-11-27',
        status: 'Open',
        isCurrent: true,
        createdAt: '2026-01-02T08:00:00Z',
      },
    ];
    for (const y of years) {
      if (!existingAcademicYearIds.has(y.id)) {
        state.academicYears.push(y);
        existingAcademicYearIds.add(y.id);
      }
    }

    const terms: AcademicTerm[] = [
      {
        id: `term-${spec.shortKey}-2026-1`,
        tenantId: tenant.id,
        academicYearId: `ay-${spec.shortKey}-2026`,
        name: 'Term 1',
        startDate: '2026-01-05',
        endDate: '2026-04-03',
        status: 'Closed',
        isCurrent: false,
        createdAt: '2026-01-02T08:00:00Z',
        closedAt: '2026-04-04T12:00:00Z',
        closedBy: spec.adminName,
      },
      {
        id: `term-${spec.shortKey}-2026-2`,
        tenantId: tenant.id,
        academicYearId: `ay-${spec.shortKey}-2026`,
        name: 'Term 2',
        startDate: '2026-05-04',
        endDate: '2026-08-07',
        status: 'Closed',
        isCurrent: false,
        createdAt: '2026-04-25T08:00:00Z',
        closedAt: '2026-08-08T12:00:00Z',
        closedBy: spec.adminName,
      },
      {
        id: `term-${spec.shortKey}-2026-3`,
        tenantId: tenant.id,
        academicYearId: `ay-${spec.shortKey}-2026`,
        name: 'Term 3',
        startDate: '2026-09-01',
        endDate: '2026-11-27',
        status: 'Open',
        isCurrent: true,
        createdAt: '2026-08-25T08:00:00Z',
      },
    ];
    for (const t of terms) {
      if (!existingTermIds.has(t.id)) {
        state.academicTerms.push(t);
        existingTermIds.add(t.id);
      }
    }

    // Fee Structures
    const termDefs = [
      { name: 'Term 1', termId: `term-${spec.shortKey}-2026-1` },
      { name: 'Term 2', termId: `term-${spec.shortKey}-2026-2` },
      { name: 'Term 3', termId: `term-${spec.shortKey}-2026-3` },
    ];
    for (const tDef of termDefs) {
      for (const grade of CBC_GRADES) {
        const fsId = `fs-${spec.shortKey}-${tDef.name.replace(/\s+/g, '').toLowerCase()}-${grade.replace(/\s+/g, '').toLowerCase()}`;
        if (existingFeeStructureIds.has(fsId)) continue;
        const cfg = FEE_BY_GRADE[grade];
        const total = cfg.tuition + cfg.lab + cfg.ict + cfg.act;
        const fs: FeeStructure = {
          id: fsId,
          tenantId: tenant.id,
          termId: tDef.termId,
          grade,
          term: tDef.name,
          votelines: [
            { id: 'vl-tuition', name: 'Tuition & Academics', amount: cfg.tuition },
            { id: 'vl-lab', name: 'Science & Practical Lab', amount: cfg.lab },
            { id: 'vl-tech', name: 'ICT & Digital Learning', amount: cfg.ict },
            { id: 'vl-act', name: 'Catering & Co-Curricular', amount: cfg.act },
          ],
          tuitionFee: cfg.tuition,
          labFee: cfg.lab,
          technologyFee: cfg.ict,
          activitiesFee: cfg.act,
          totalFee: total,
        };
        state.feeStructures.push(fs);
        existingFeeStructureIds.add(fsId);
      }
    }

    // Exam Cycles
    const cycles: ExamCycle[] = [
      {
        id: `exm-${spec.shortKey}-2026-t2-end`,
        tenantId: tenant.id,
        academicYearId: `ay-${spec.shortKey}-2026`,
        termId: `term-${spec.shortKey}-2026-2`,
        title: 'Term 2 End of Term Exam',
        term: 'Term 2',
        startDate: '2026-08-03',
        endDate: '2026-08-07',
        status: 'Published',
        createdAt: '2026-07-20T08:00:00Z',
      },
      {
        id: `exm-${spec.shortKey}-2026-t3-mid`,
        tenantId: tenant.id,
        academicYearId: `ay-${spec.shortKey}-2026`,
        termId: `term-${spec.shortKey}-2026-3`,
        title: 'Term 3 Mid-Term Exam',
        term: 'Term 3',
        startDate: '2026-10-12',
        endDate: '2026-10-16',
        status: 'Published',
        createdAt: '2026-10-01T08:00:00Z',
      },
    ];
    cycles.forEach((c) => {
      if (!existingExamCycleIds.has(c.id)) {
        state.examCycles.push(c);
        existingExamCycleIds.add(c.id);
      }
    });

    // Payroll for all 348 teaching + 80 non-teaching staff across 2026-10 & 2026-11
    for (const payPeriod of ['2026-10', '2026-11']) {
      teachers.forEach((tc, idx) => {
        const key = `${tenant!.id}::${payPeriod}::${tc.id}`;
        if (existingPayrollKeys.has(key)) return;
        const basicSalary = idx === 0 ? 110000 : 52000 + (idx % 12) * 3000;
        const allowances = idx === 0 ? 15000 : 8000;
        const grossPay = basicSalary + allowances;
        const stat = cachedStatutory(grossPay, payPeriod);
        const saccoOrLoan = idx % 3 === 0 ? 4000 : 0;
        const totalDeductions = stat.paye + stat.nssf + stat.shif + stat.housingLevy + saccoOrLoan;
        const entry: PayrollEntry = {
          id: `payr-${spec.shortKey}-${payPeriod}-t-${idx + 1}`,
          tenantId: tenant!.id,
          payPeriod,
          staffId: tc.id,
          staffName: tc.name,
          staffCategory: 'Teaching',
          designation: `${tc.department} Teacher`,
          basicSalary,
          allowances,
          grossPay,
          paye: stat.paye,
          nssf: stat.nssf,
          shif: stat.shif,
          housingLevy: stat.housingLevy,
          saccoOrLoan,
          totalDeductions,
          netPay: Math.max(0, grossPay - totalDeductions),
          employerNssf: stat.employerNssf,
          employerHousingLevy: stat.employerHousingLevy,
          employerNita: stat.employerNita,
          totalEmployerCost:
            grossPay + stat.employerNssf + stat.employerHousingLevy + stat.employerNita,
          statutoryScheduleId: stat.scheduleId,
          status: 'Approved',
          createdByUserId: `usr-${spec.shortKey}-bursar`,
          approvedBy: spec.adminName,
          approvedAt: `${payPeriod}-25T10:00:00Z`,
          updatedAt: `${payPeriod}-25T10:00:00Z`,
        };
        state.payrollEntries.push(entry);
        existingPayrollKeys.add(key);
      });

      nonTeachingStaff.forEach((staff, idx) => {
        const key = `${tenant!.id}::${payPeriod}::${staff.id}`;
        if (existingPayrollKeys.has(key)) return;
        const basicSalary = idx === 0 ? 68000 : 28000 + (idx % 8) * 2500;
        const allowances = 4500;
        const grossPay = basicSalary + allowances;
        const stat = cachedStatutory(grossPay, payPeriod);
        const saccoOrLoan = idx % 4 === 0 ? 2500 : 0;
        const totalDeductions = stat.paye + stat.nssf + stat.shif + stat.housingLevy + saccoOrLoan;
        const entry: PayrollEntry = {
          id: `payr-${spec.shortKey}-${payPeriod}-n-${idx + 1}`,
          tenantId: tenant!.id,
          payPeriod,
          staffId: staff.id,
          staffName: staff.name,
          staffCategory: 'Non-Teaching',
          designation: staff.role,
          basicSalary,
          allowances,
          grossPay,
          paye: stat.paye,
          nssf: stat.nssf,
          shif: stat.shif,
          housingLevy: stat.housingLevy,
          saccoOrLoan,
          totalDeductions,
          netPay: Math.max(0, grossPay - totalDeductions),
          employerNssf: stat.employerNssf,
          employerHousingLevy: stat.employerHousingLevy,
          employerNita: stat.employerNita,
          totalEmployerCost:
            grossPay + stat.employerNssf + stat.employerHousingLevy + stat.employerNita,
          statutoryScheduleId: stat.scheduleId,
          status: payPeriod === '2026-10' ? 'Approved' : 'Draft',
          createdByUserId: `usr-${spec.shortKey}-bursar`,
          approvedBy: spec.adminName,
          approvedAt: `${payPeriod}-25T10:00:00Z`,
          updatedAt: `${payPeriod}-25T10:00:00Z`,
        };
        state.payrollEntries.push(entry);
        existingPayrollKeys.add(key);
      });
    }

    // Budgets
    const budgetAmounts: Record<(typeof EXPENSE_CATEGORIES)[number], number> = {
      'Payroll & Allowances': 28000000,
      'Utilities & Water': 750000,
      'Catering & Boarding': 3800000,
      'Teaching & Lab Supplies': 1350000,
      'Maintenance & Repairs': 850000,
      'Transport & Fuel': 950000,
      'ICT & Software': 650000,
      'Administration & Statutory': 750000,
    };
    EXPENSE_CATEGORIES.forEach((category, cIdx) => {
      const bdgId = `bdg-${spec.shortKey}-2026t3-${cIdx + 1}`;
      if (existingBudgetIds.has(bdgId)) return;
      const bdg: BudgetAllocation = {
        id: bdgId,
        tenantId: tenant!.id,
        fiscalYear: '2026–2027',
        term: 'Term 3',
        category,
        allocatedAmount: budgetAmounts[category],
        status: cIdx === 6 ? 'Pending Approval' : 'Approved',
        createdByUserId: `usr-${spec.shortKey}-bursar`,
        approvedBy: cIdx === 6 ? undefined : spec.budgetName,
        approvedAt: cIdx === 6 ? undefined : '2026-09-02T09:00:00Z',
        approvalNotes:
          cIdx === 6
            ? 'Pending BOM Finance Chair sign-off.'
            : 'Approved for Term 3 operations.',
        notes: '2026–2027 Term 3 allocation',
        updatedAt: '2026-09-02T09:00:00Z',
      };
      state.budgets.push(bdg);
      existingBudgetIds.add(bdgId);
    });

    // Expense, eTIMS, Reconciliation, Approval, Announcement, Message, Notification
    const expId = `exp-${spec.shortKey}-1`;
    if (!existingExpenseIds.has(expId)) {
      const exp: SchoolExpense = {
        id: expId,
        tenantId: tenant.id,
        voucherNumber: `${spec.codePrefix}-EXP-202601`,
        title: 'Term 3 CBC Science & Practical Lab Supplies',
        category: 'Teaching & Lab Supplies',
        vendor: 'AfriLab Scientific Supplies Ltd',
        amount: 118000,
        paymentMethod: 'Bank Transfer',
        reference: `EFT-${spec.codePrefix}-901`,
        expenseDate: '2026-09-18',
        status: 'Paid',
        recordedBy: spec.bursarName,
        createdByUserId: `usr-${spec.shortKey}-bursar`,
        approvedBy: spec.adminName,
        approvedAt: '2026-09-18T11:00:00Z',
        notes: 'Grade 7–9 laboratory apparatus replenishment.',
        createdAt: '2026-09-18T09:00:00Z',
      };
      state.expenses.push(exp);
      existingExpenseIds.add(expId);
    }

    const etimsId = `etims-${spec.shortKey}-1`;
    if (!existingEtimsIds.has(etimsId)) {
      const et: EtimsVerificationRecord = {
        id: etimsId,
        tenantId: tenant.id,
        expenseId: expId,
        voucherNumber: `${spec.codePrefix}-EXP-202601`,
        supplierName: 'AfriLab Scientific Supplies Ltd',
        supplierKraPin: 'P051482910K',
        cuInvoiceNumber: `KRAMW012026${spec.codePrefix}01`,
        receiptDate: '2026-09-18',
        taxableAmount: 101724,
        vatAmount: 16276,
        totalAmount: 118000,
        status: 'Checked manually',
        verificationNotes: 'Verified KRA eTIMS CU invoice.',
        checkedBy: spec.bursarName,
        checkedAt: '2026-09-18T12:00:00Z',
      };
      state.etimsChecks.push(et);
      existingEtimsIds.add(etimsId);
    }

    const recId = `rec-${spec.shortKey}-1`;
    if (!existingReconIds.has(recId)) {
      const rec: ReconciliationLine = {
        id: recId,
        tenantId: tenant.id,
        channel: 'M-Pesa',
        accountName: `Paybill ${spec.paybillNumber} — ${spec.name} Fees`,
        transactionDate: '2026-09-12',
        statementRef: `UJM${spec.codePrefix}T3`,
        narration: 'MPESA FEE COLLECTIONS - TERM 3',
        direction: 'Credit',
        amount: 480000,
        status: 'Matched',
        matchedType: 'Fee Payment',
        matchedLabel: 'Term 3 Tuition Batch Receipt Match',
        importedAt: '2026-09-13T08:00:00Z',
      };
      state.reconciliationLines.push(rec);
      existingReconIds.add(recId);
    }

    const aprId = `apr-${spec.shortKey}-1`;
    if (!existingApprovalIds.has(aprId)) {
      const apr: ApprovalSignOffRecord = {
        id: aprId,
        tenantId: tenant.id,
        referenceCode: `${spec.codePrefix}-BOM-2026-01`,
        committee: 'Board of Management (BOM)',
        subject: 'Term 3 Academic Lab & Campus Operations Approval',
        linkedExpenseId: expId,
        linkedVoucherNumber: `${spec.codePrefix}-EXP-202601`,
        amount: 118000,
        meetingDate: '2026-09-15',
        minuteReference: `MIN/${spec.codePrefix}/FIN/09/2026`,
        chairpersonName: `${spec.budgetName} (BOM Finance Chair)`,
        secretaryName: `${spec.adminName} (Principal)`,
        bursarName: `${spec.bursarName} (School Bursar)`,
        decision: 'Approved',
        remarks: 'Approved under Term 3 Teaching & Lab Supplies vote.',
        createdByUserId: `usr-${spec.shortKey}-bursar`,
        createdAt: '2026-09-15T10:00:00Z',
        signedAt: '2026-09-15T12:30:00Z',
      };
      state.approvalRecords.push(apr);
      existingApprovalIds.add(aprId);
    }

    const annId = `ann-${spec.shortKey}-1`;
    if (!existingAnnIds.has(annId)) {
      const ann: Announcement = {
        id: annId,
        tenantId: tenant.id,
        title: `${spec.name} — Term 3 Full Timetable & Assessment Schedule Live`,
        body: 'All 48 classes across Playgroup–Grade 9 have 100% allocated teachers across every lesson block for Term 3.',
        audience: 'All School',
        priority: 'Normal',
        authorName: spec.adminName,
        authorRole: 'Admin',
        createdAt: '2026-10-21T08:00:00Z',
      };
      state.announcements.push(ann);
      existingAnnIds.add(annId);
    }

    const msgId = `msg-${spec.shortKey}-1`;
    if (!existingMsgIds.has(msgId)) {
      const msg: DirectMessage = {
        id: msgId,
        tenantId: tenant.id,
        channel: 'Staff & Faculty',
        senderName: spec.teacher2Name,
        senderRole: 'Teacher',
        body: `All 348 subject lesson allocations at ${spec.name} are synced with zero timetable clashes.`,
        createdAt: '2026-09-04T09:15:00Z',
      };
      state.messages.push(msg);
      existingMsgIds.add(msgId);
    }

    const notifId = `notif-${spec.shortKey}-1`;
    if (!existingNotifIds.has(notifId)) {
      const notif: NotificationItem = {
        id: notifId,
        tenantId: tenant.id,
        category: 'timetable',
        title: 'Complete Term 3 Timetable Published',
        description: `All 1,524 weekly lessons across 48 streams are scheduled with 348 assigned teachers.`,
        targetModule: 'timetable',
        read: false,
        createdAt: '2026-10-20T15:00:00Z',
      };
      state.notifications.push(notif);
      existingNotifIds.add(notifId);
    }

    const t1 = teachers.find((t) => t.email === spec.teacher1Email) || teachers[0];
    const t2 = teachers.find((t) => t.email === spec.teacher2Email) || teachers[1];
    const t3 = teachers[2] || teachers[0];
    const chitId = `tloc-${spec.shortKey}-1`;
    if (!existingChitIds.has(chitId) && t1 && t2) {
      const chit: TeacherLeaveOutChit = {
        id: chitId,
        tenantId: tenant.id,
        termId: `term-${spec.shortKey}-2026-3`,
        teacherId: t1.id,
        teacherName: t1.name,
        department: t1.department,
        startDate: '2026-11-26',
        days: 2,
        endDate: '2026-11-27',
        reason: 'Regional CBC Assessment Moderation Workshop',
        dutiesDelegations: [
          {
            id: `tdel-${spec.shortKey}-1`,
            dutyTitle: 'Grade 4 A English Lessons',
            delegateTeacherId: t2.id,
            delegateTeacherName: t2.name,
            delegateDepartment: t2.department,
            grade: 'Grade 4',
            section: 'A',
            subject: 'English',
            scheduleOrWindow: 'Periods 2 & 4 (Thu & Fri)',
            handoverInstructions: 'Complete comprehension review and collect exercise books.',
          },
          {
            id: `tdel-${spec.shortKey}-2`,
            dutyTitle: 'Morning Stream Roll Call',
            delegateTeacherId: t3.id,
            delegateTeacherName: t3.name,
            delegateDepartment: t3.department,
            grade: 'Grade 4',
            section: 'A',
            scheduleOrWindow: '07:45–08:15 Daily',
            handoverInstructions: 'Mark morning register and verify student leave chits.',
          },
        ],
        handoverNotes: 'Answer sheets and attendance register left in Staffroom Pigeonhole 2.',
        emergencyContact: t1.phone || spec.contactPhone,
        issuedBy: spec.adminName,
        createdAt: '2026-11-25T16:15:00Z',
      };
      state.teacherLeaveOutChits.push(chit);
      existingChitIds.add(chitId);
    }

    // Seed Academics & Teacher Lesson Attendance for each of the 3 new tenants
    if (!state.schemesOfWork.some((s) => s.tenantId === tenant.id)) {
      const academicsBuilt = buildDefaultAcademicsForTenant(tenant, {
        maxTeachers: 24,
        timetable: state.timetable,
      });
      tenant.academicSubmissionConfig = academicsBuilt.config;
      state.schemesOfWork.push(...academicsBuilt.schemesOfWork);
      state.lessonPlans.push(...academicsBuilt.lessonPlans);
      state.recordsOfWork.push(...academicsBuilt.recordsOfWork);
      state.lessonNotes.push(...academicsBuilt.lessonNotes);
    }
    if (!state.teacherLessonAttendance.some((r) => r.tenantId === tenant.id)) {
      state.teacherLessonAttendance.push(
        ...buildDefaultTeacherLessonAttendanceForTenant(tenant, state.timetable)
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Distribute the 12,000 Active Students evenly (4,000 each) across the 3 tenants
  // ---------------------------------------------------------------------------
  const stRaphActiveStudents = state.students
    .filter(
      (s) =>
        s.tenantId === ST_RAPHAEL_TENANT_ID &&
        !s.deleted &&
        (s.status === 'Active' || s.status === 'On Leave')
    )
    .sort((a, b) => {
      const ga = GRADE_ORDER.get(a.grade) ?? 99;
      const gb = GRADE_ORDER.get(b.grade) ?? 99;
      if (ga !== gb) return ga - gb;
      if (a.section !== b.section) return a.section.localeCompare(b.section);
      return a.id.localeCompare(b.id);
    });

  const existingActivePerNewTenant = new Map<string, number>();
  for (const tid of DISTRIBUTED_THREE_TENANT_IDS) {
    existingActivePerNewTenant.set(
      tid,
      state.students.filter(
        (s) =>
          s.tenantId === tid &&
          !s.deleted &&
          (s.status === 'Active' || s.status === 'On Leave')
      ).length
    );
  }

  const movedStudentTarget = new Map<string, string>();
  let cursor = 0;
  for (const stu of stRaphActiveStudents) {
    // Pick the next tenant in round-robin that is still below 4,000 active students
    let targetTid: string | null = null;
    for (let attempt = 0; attempt < DISTRIBUTED_THREE_TENANT_IDS.length; attempt += 1) {
      const cand = DISTRIBUTED_THREE_TENANT_IDS[(cursor + attempt) % DISTRIBUTED_THREE_TENANT_IDS.length];
      if ((existingActivePerNewTenant.get(cand) || 0) < DISTRIBUTED_TARGET_ACTIVE_STUDENTS_PER_TENANT) {
        targetTid = cand;
        cursor = (cursor + attempt + 1) % DISTRIBUTED_THREE_TENANT_IDS.length;
        break;
      }
    }
    if (!targetTid) break;

    stu.tenantId = targetTid;
    if (stu.parentUserId === 'usr-straph-parent') {
      delete stu.parentUserId;
    }
    movedStudentTarget.set(stu.id, targetTid);
    existingActivePerNewTenant.set(
      targetTid,
      (existingActivePerNewTenant.get(targetTid) || 0) + 1
    );
  }

  // Remap student-linked records to their student's new tenant & matching term/examCycle IDs
  const termSuffixMap = (termId: string | undefined, targetShort: string): string | undefined => {
    if (!termId) return termId;
    return termId.replace('term-straph-', `term-${targetShort}-`);
  };
  const examSuffixMap = (cycleId: string, targetShort: string): string =>
    cycleId.replace('exm-straph-', `exm-${targetShort}-`);

  if (movedStudentTarget.size > 0) {
    for (const inv of state.invoices) {
      const targetTid = movedStudentTarget.get(inv.studentId);
      if (!targetTid) continue;
      const spec = specByTenantId.get(targetTid)!;
      inv.tenantId = targetTid;
      inv.termId = termSuffixMap(inv.termId, spec.shortKey);
    }
    for (const res of state.examResults) {
      const targetTid = movedStudentTarget.get(res.studentId);
      if (!targetTid) continue;
      const spec = specByTenantId.get(targetTid)!;
      res.tenantId = targetTid;
      res.examCycleId = examSuffixMap(res.examCycleId, spec.shortKey);
    }
    for (const att of state.attendance) {
      const targetTid = movedStudentTarget.get(att.studentId);
      if (!targetTid) continue;
      const spec = specByTenantId.get(targetTid)!;
      att.tenantId = targetTid;
      att.termId = termSuffixMap(att.termId, spec.shortKey);
    }
    for (const prog of state.progressiveReports || []) {
      const targetTid = movedStudentTarget.get(prog.studentId);
      if (!targetTid) continue;
      prog.tenantId = targetTid;
    }
    for (const chit of state.leaveOutChits) {
      const targetTid = movedStudentTarget.get(chit.studentId);
      if (!targetTid) continue;
      const spec = specByTenantId.get(targetTid)!;
      chit.tenantId = targetTid;
      chit.termId = termSuffixMap(chit.termId, spec.shortKey);
    }
    for (const w of state.feeWaivers) {
      const targetTid = movedStudentTarget.get(w.studentId);
      if (!targetTid) continue;
      const spec = specByTenantId.get(targetTid)!;
      w.tenantId = targetTid;
      w.termId = termSuffixMap(w.termId, spec.shortKey);
    }
    for (const v of state.independentVotelines) {
      const targetTid = movedStudentTarget.get(v.studentId);
      if (!targetTid) continue;
      const spec = specByTenantId.get(targetTid)!;
      v.tenantId = targetTid;
      v.termId = termSuffixMap(v.termId, spec.shortKey);
    }
    for (const cn of state.creditNotes) {
      const targetTid = movedStudentTarget.get(cn.studentId);
      if (!targetTid) continue;
      cn.tenantId = targetTid;
    }
    for (const mp of state.mpesaTransactions) {
      if (!mp.studentId) continue;
      const targetTid = movedStudentTarget.get(mp.studentId);
      if (!targetTid) continue;
      const spec = specByTenantId.get(targetTid)!;
      mp.tenantId = targetTid;
      mp.paybillNumber = spec.paybillNumber;
    }
  }

  // Link 2 demo learners (Grade 4 A & Grade 7 A) per new tenant to its Parent user & ensure progressive reports
  for (const spec of DISTRIBUTED_THREE_TENANT_SPECS) {
    const tenant = state.tenants.find((t) => t.id === spec.id)!;
    const parentUserId = `usr-${spec.shortKey}-parent`;
    const tenantActive = state.students.filter(
      (s) => s.tenantId === spec.id && !s.deleted && s.status === 'Active'
    );
    const hasLinked = tenantActive.some((s) => s.parentUserId === parentUserId);
    if (!hasLinked) {
      const childG4 = tenantActive.find((s) => s.grade === 'Grade 4' && s.section === 'A');
      if (childG4) childG4.parentUserId = parentUserId;
      const childG7 = tenantActive.find((s) => s.grade === 'Grade 7' && s.section === 'A');
      if (childG7) childG7.parentUserId = parentUserId;
    }

    if (!state.progressiveReports) state.progressiveReports = [];
    const linkedIds = new Set(
      tenantActive.filter((s) => s.parentUserId === parentUserId).map((s) => s.id)
    );
    const hasParentProg = state.progressiveReports.some(
      (p) => p.tenantId === spec.id && linkedIds.has(p.studentId)
    );
    if (!hasParentProg) {
      const existingProgIds = new Set(state.progressiveReports.map((p) => p.id));
      const generated = buildDefaultProgressiveReportsForTenant(tenant, state.students);
      for (const entry of generated) {
        if (!existingProgIds.has(entry.id)) {
          state.progressiveReports.push(entry);
          existingProgIds.add(entry.id);
        }
      }
    }

    // Ensure counters are initialized cleanly per tenant
    if (!state.receiptCounters) state.receiptCounters = {};
    if (!state.studentCounters) state.studentCounters = {};
    if (!state.invoiceCounters) state.invoiceCounters = {};
    if (!state.admissionCounters) state.admissionCounters = {};
    if (!state.voucherCounters) state.voucherCounters = {};

    const invCount = state.invoices.filter((i) => i.tenantId === spec.id).length;
    state.studentCounters[spec.id] = Math.max(
      state.studentCounters[spec.id] || 0,
      260000 + tenantActive.length + 10
    );
    state.invoiceCounters[spec.id] = Math.max(state.invoiceCounters[spec.id] || 0, invCount + 10);
    state.receiptCounters[spec.id] = Math.max(state.receiptCounters[spec.id] || 0, invCount + 10);
    state.admissionCounters[spec.id] = Math.max(state.admissionCounters[spec.id] || 0, 200);
    state.voucherCounters[spec.id] = Math.max(state.voucherCounters[spec.id] || 0, 202620);
  }

  // Update St. Raphael's notification text if it still says 12,000 active learners
  for (const notif of state.notifications) {
    if (
      notif.tenantId === ST_RAPHAEL_TENANT_ID &&
      notif.id === 'notif-straph-1' &&
      notif.description.includes('12,000')
    ) {
      notif.description =
        'Term 3 assessment records distributed evenly across Mombasa Horizon, Kisumu Lakeside & Eldoret Highland.';
    }
  }

  return { changed: true, credentials };
}
