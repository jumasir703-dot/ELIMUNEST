import { randomBytes } from 'node:crypto';
import {
  buildDefaultLevelSubjectsMap,
  buildDefaultLevelWeeklyLessonsMap,
  computeAssessmentGrade,
  DEFAULT_ROLE_MODULES,
  DEFAULT_SUBJECT_WEEKLY_LESSONS,
  DEFAULT_TIER_LEARNER_CAPS,
  EXPENSE_CATEGORIES,
  getClusterForGrade,
  getDefaultModuleAccessForTenantRole,
  getLessonsPerWeekForSubject,
  getSubjectsForGrade,
  getSubjectsForLevel,
  isSingleTeacherGrade,
  type AcademicTerm,
  type AcademicYear,
  type AdmissionApplication,
  type Announcement,
  type ApprovalSignOffRecord,
  type AttendanceRecord,
  type BudgetAllocation,
  type CbcClusterId,
  type CreditNoteRecord,
  type DirectMessage,
  type EtimsVerificationRecord,
  type ExamCycle,
  type FeeStructure,
  type FeeWaiverRecord,
  type IndependentVotelineItem,
  type LeaveOutChit,
  type NonTeachingStaffProfile,
  type NotificationItem,
  type PayrollEntry,
  type PayrollStatutoryRateSchedule,
  type ReconciliationLine,
  type SchoolExpense,
  type StaffAttendanceRecord,
  type Student,
  type TeacherClassAssignment,
  type TeacherLeaveOutChit,
  type TeacherProfile,
  type Tenant,
  type TenantPlan,
  type TenantUser,
  type TimetableLesson,
  type TimetableSlot,
  type WhatsAppDispatchRecord,
} from '../src/shared/types.ts';
import { hashPasswordSync } from './middleware/adminAuth.ts';
import { solveTimetable, type SolverDay } from './lib/timetableSolver.ts';
import {
  buildDefaultAcademicsForTenant,
  buildDefaultProgressiveReportsForTenant,
  buildDefaultTeacherLessonAttendanceForTenant,
  buildWeeksFromSubjectTemplate,
} from './seedAcademics.ts';
import { ST_RAPHAEL_TENANT_ID } from './seedStRaphael.ts';
import type { DatabaseState } from './seed.ts';

export type SchoolGradeScope = 'playgroup_to_grade9' | 'senior_school';

export interface TwelveSchoolSpec {
  id: string;
  shortKey: string;
  isNewSchool: boolean;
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
  gradeScope: SchoolGradeScope;
  plan: TenantPlan;
  learnerCap: number;
  targetActiveLearners: number;
  streamCount: number;
  targetTeachers: number;
  targetNonTeaching: number;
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

export const PLAYGROUP_TO_GRADE9_GRADES = [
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

export const SENIOR_SCHOOL_GRADES = ['Grade 10', 'Grade 11', 'Grade 12'] as const;

const STREAM_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

export const TWELVE_SCHOOL_SPECS: readonly TwelveSchoolSpec[] = [
  // ---- 3 Senior Schools (Grade 10 - Grade 12 ONLY) ----
  {
    id: 'tenant-westfield',
    shortKey: 'westfield',
    isNewSchool: false,
    name: 'Westfield STEM High',
    slug: 'westfield-stem',
    emailDomain: 'westfield.ac.ke',
    location: 'Mombasa, KE',
    contactPhone: '+254 711 204 510',
    postalAddress: 'P.O. Box 81204-80100, Mombasa',
    paybillNumber: '522544',
    settlementBank: 'Equity Bank Mombasa Collection A/C 0460198812',
    codePrefix: 'WSH',
    primaryColor: '#059669',
    accentColor: '#0D9488',
    sidebarColor: '#062C22',
    tagline: 'STEM Innovation & Coastal Senior Leadership',
    gradeScope: 'senior_school',
    plan: 'Standard',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Standard,
    targetActiveLearners: 580,
    streamCount: 4, // 3 grades * 4 = 12 classes * 13 subjects = 156 lessons (480 periods)
    targetTeachers: 85,
    targetNonTeaching: 28,
    adminName: 'David Chen',
    adminEmail: 'david.chen@westfield.ac.ke',
    registrarName: 'Lucy Mwamburi',
    registrarEmail: 'lucy.mwamburi@westfield.ac.ke',
    bursarName: 'Elena Morales',
    bursarEmail: 'elena.morales@westfield.ac.ke',
    budgetName: 'Hassan Abdalla',
    budgetEmail: 'hassan.abdalla@westfield.ac.ke',
    teacher1Name: 'Rachel Foster',
    teacher1Email: 'r.foster@westfield.edu',
    teacher2Name: 'Trevor Brooks',
    teacher2Email: 't.brooks@westfield.edu',
    parentName: 'Zainab Omar',
    parentEmail: 'parent.omar@westfield.ac.ke',
  },
  {
    id: 'tenant-nyeri-senior',
    shortKey: 'nyeri',
    isNewSchool: true,
    name: 'Nyeri Highlands Senior School',
    slug: 'nyeri-senior',
    emailDomain: 'nyerisenior.ac.ke',
    location: 'Nyeri, KE',
    contactPhone: '+254 719 310 420',
    postalAddress: 'P.O. Box 1420-10100, Nyeri',
    paybillNumber: '522711',
    settlementBank: 'KCB Nyeri Town Collection A/C 1184220911',
    codePrefix: 'NHS',
    primaryColor: '#166534',
    accentColor: '#CA8A04',
    sidebarColor: '#052E16',
    tagline: 'Senior School Excellence in Sciences, Humanities & Leadership',
    gradeScope: 'senior_school',
    plan: 'Basic',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Basic,
    targetActiveLearners: 360,
    streamCount: 3, // 3 grades * 3 = 9 classes * 13 subjects = 117 lessons (360 periods)
    targetTeachers: 58,
    targetNonTeaching: 18,
    adminName: 'Dr. Francis Gachagua',
    adminEmail: 'francis.gachagua@nyerisenior.ac.ke',
    registrarName: 'Purity Wambui',
    registrarEmail: 'purity.wambui@nyerisenior.ac.ke',
    bursarName: 'Josephat Wachira',
    bursarEmail: 'bursar@nyerisenior.ac.ke',
    budgetName: 'Margaret Nyaguthii',
    budgetEmail: 'margaret.nyaguthii@nyerisenior.ac.ke',
    teacher1Name: 'Dennis Mwangi',
    teacher1Email: 'dennis.mwangi@nyerisenior.ac.ke',
    teacher2Name: 'Faith Wanjiku',
    teacher2Email: 'faith.wanjiku@nyerisenior.ac.ke',
    parentName: 'Patrick Maina',
    parentEmail: 'parent.maina@nyerisenior.ac.ke',
  },
  {
    id: 'tenant-rift-senior',
    shortKey: 'riftsenior',
    isNewSchool: true,
    name: 'Nakuru Rift Valley Senior Academy',
    slug: 'rift-valley-senior',
    emailDomain: 'riftsenior.ac.ke',
    location: 'Nakuru, KE',
    contactPhone: '+254 720 845 310',
    postalAddress: 'P.O. Box 9240-20100, Nakuru',
    paybillNumber: '522722',
    settlementBank: 'Co-operative Bank Nakuru Collection A/C 0112948302',
    codePrefix: 'RVS',
    primaryColor: '#7E22CE',
    accentColor: '#DB2777',
    sidebarColor: '#1E1B4B',
    tagline: 'Senior Pathways in Pure Sciences, Technology & Applied Commerce',
    gradeScope: 'senior_school',
    plan: 'Premium',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Premium,
    targetActiveLearners: 1280,
    streamCount: 6, // 3 grades * 6 = 18 classes * 13 subjects = 234 lessons (720 periods)
    targetTeachers: 168,
    targetNonTeaching: 42,
    adminName: 'Prof. Elijah Koech',
    adminEmail: 'elijah.koech@riftsenior.ac.ke',
    registrarName: 'Lydia Cherono',
    registrarEmail: 'lydia.cherono@riftsenior.ac.ke',
    bursarName: 'Benjamin Tarus',
    bursarEmail: 'bursar@riftsenior.ac.ke',
    budgetName: 'Sharon Chemutai',
    budgetEmail: 'sharon.chemutai@riftsenior.ac.ke',
    teacher1Name: 'Moses Kipkemoi',
    teacher1Email: 'moses.kipkemoi@riftsenior.ac.ke',
    teacher2Name: 'Naomi Njeri',
    teacher2Email: 'naomi.njeri@riftsenior.ac.ke',
    parentName: 'Stephen Kimutai',
    parentEmail: 'parent.kimutai@riftsenior.ac.ke',
  },

  // ---- 9 Playgroup - Grade 9 Schools ----
  {
    id: 'tenant-oakridge',
    shortKey: 'oakridge',
    isNewSchool: false,
    name: 'Oakridge Preparatory Academy',
    slug: 'oakridge-prep',
    emailDomain: 'oakridge.ac.ke',
    location: 'Nairobi, KE',
    contactPhone: '+254 712 408 100',
    postalAddress: 'P.O. Box 45812-00100, Nairobi',
    paybillNumber: '522522',
    settlementBank: 'KCB School Collection A/C 1104829104',
    codePrefix: 'OAK',
    primaryColor: '#2563EB',
    accentColor: '#0284C7',
    sidebarColor: '#0F172A',
    tagline: 'Excellence & Integrity in CBC Early & Junior Learning',
    gradeScope: 'playgroup_to_grade9',
    plan: 'Standard',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Standard,
    targetActiveLearners: 620,
    streamCount: 2, // 12 grades * 2 = 24 classes = 174 lessons (762 periods)
    targetTeachers: 92,
    targetNonTeaching: 30,
    adminName: 'Dr. Helena Vance',
    adminEmail: 'helena.vance@oakridge.ac.ke',
    registrarName: 'Grace Admissions',
    registrarEmail: 'grace.admissions@oakridge.ac.ke',
    bursarName: 'Mary Wanjiru',
    bursarEmail: 'mary.wanjiru@oakridge.ac.ke',
    budgetName: 'Nicholas Mutua',
    budgetEmail: 'nicholas.mutua@oakridge.ac.ke',
    teacher1Name: 'Mr. Kamau Njoroge',
    teacher1Email: 'kamau.njoroge@oakridge.ac.ke',
    teacher2Name: 'Mrs. Achieng Odhiambo',
    teacher2Email: 'a.odhiambo@oakridge.ac.ke',
    parentName: 'Grace Kamau',
    parentEmail: 'parent.kamau@oakridge.ac.ke',
  },
  {
    id: 'tenant-stjude',
    shortKey: 'stjude',
    isNewSchool: false,
    name: 'St. Jude International School',
    slug: 'st-jude-intl',
    emailDomain: 'stjude.ac.ke',
    location: 'Kisumu, KE',
    contactPhone: '+254 715 630 142',
    postalAddress: 'P.O. Box 1924-40100, Kisumu',
    paybillNumber: '522566',
    settlementBank: 'Stanbic Bank Kisumu KES Fee A/C 0100849201',
    codePrefix: 'SJI',
    primaryColor: '#9F1239',
    accentColor: '#D97706',
    sidebarColor: '#2A0B14',
    tagline: 'Global Perspectives, Rooted Values (Playgroup – Grade 9)',
    gradeScope: 'playgroup_to_grade9',
    plan: 'Basic',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Basic,
    targetActiveLearners: 390,
    streamCount: 1, // 12 grades * 1 = 12 classes = 87 lessons (381 periods)
    targetTeachers: 62,
    targetNonTeaching: 20,
    adminName: 'Arthur Pendelton',
    adminEmail: 'arthur.pendelton@stjude.ac.ke',
    registrarName: 'Irene Atieno',
    registrarEmail: 'irene.atieno@stjude.ac.ke',
    bursarName: 'Martin Ouma',
    bursarEmail: 'bursar@stjude.ac.ke',
    budgetName: 'Veronica Onyango',
    budgetEmail: 'veronica.onyango@stjude.ac.ke',
    teacher1Name: 'Priya Nair',
    teacher1Email: 'priya.nair@stjude.ac.ke',
    teacher2Name: 'Oliver Grant',
    teacher2Email: 'o.grant@stjude.ac.uk',
    parentName: 'Beatrice Akinyi',
    parentEmail: 'parent.akinyi@stjude.ac.ke',
  },
  {
    id: ST_RAPHAEL_TENANT_ID,
    shortKey: 'straph',
    isNewSchool: false,
    name: 'St. Raphael Academy',
    slug: 'st-raphael-academy',
    emailDomain: 'straphael.ac.ke',
    location: 'Nakuru, KE',
    contactPhone: '+254 721 614 800',
    postalAddress: 'P.O. Box 4120-20100, Nakuru',
    paybillNumber: '522588',
    settlementBank: 'KCB Nakuru School Collection A/C 1142891003',
    codePrefix: 'SRA',
    primaryColor: '#1D4ED8',
    accentColor: '#0D9488',
    sidebarColor: '#0F172A',
    tagline: 'Competency, Discipline & Holistic CBC Excellence',
    gradeScope: 'playgroup_to_grade9',
    plan: 'Premium',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Premium,
    targetActiveLearners: 1650,
    streamCount: 4, // 48 classes = 348 lessons (1,524 periods)
    targetTeachers: 225,
    targetNonTeaching: 68,
    adminName: 'Juma J.',
    adminEmail: 'juma.j@straphael.ac.ke',
    registrarName: 'Grace Wanjiku',
    registrarEmail: 'grace.wanjiku@straphael.ac.ke',
    bursarName: 'Bursar St. Raphael',
    bursarEmail: 'bursar@straphael.ac.ke',
    budgetName: 'Meshack Kipkoech',
    budgetEmail: 'meshack.kipkoech@straphael.ac.ke',
    teacher1Name: 'Tabitha Wanjala',
    teacher1Email: 'tabitha.wanjala@straphael.ac.ke',
    teacher2Name: 'John Kiprotich',
    teacher2Email: 'john.kiprotich@straphael.ac.ke',
    parentName: 'Mary Kamau',
    parentEmail: 'parent.kamau@straphael.ac.ke',
  },
  {
    id: 'tenant-horizon-coast',
    shortKey: 'horizon',
    isNewSchool: false,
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
    gradeScope: 'playgroup_to_grade9',
    plan: 'Premium',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Premium,
    targetActiveLearners: 1720,
    streamCount: 4, // 48 classes = 348 lessons (1,524 periods)
    targetTeachers: 230,
    targetNonTeaching: 68,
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
    isNewSchool: false,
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
    gradeScope: 'playgroup_to_grade9',
    plan: 'Premium',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Premium,
    targetActiveLearners: 1680,
    streamCount: 4, // 48 classes = 348 lessons (1,524 periods — preserves solver test!)
    targetTeachers: 228,
    targetNonTeaching: 66,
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
    isNewSchool: false,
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
    gradeScope: 'playgroup_to_grade9',
    plan: 'Premium',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Premium,
    targetActiveLearners: 1640,
    streamCount: 4,
    targetTeachers: 224,
    targetNonTeaching: 65,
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
  {
    id: 'tenant-machakos-hills',
    shortKey: 'machakos',
    isNewSchool: true,
    name: 'Machakos Hills CBC Academy',
    slug: 'machakos-hills',
    emailDomain: 'machakoshills.ac.ke',
    location: 'Machakos, KE',
    contactPhone: '+254 724 518 690',
    postalAddress: 'P.O. Box 645-90100, Machakos',
    paybillNumber: '522733',
    settlementBank: 'Equity Bank Machakos School A/C 0610284910',
    codePrefix: 'MHC',
    primaryColor: '#B45309',
    accentColor: '#059669',
    sidebarColor: '#292524',
    tagline: 'Foundational Growth from Playgroup to Junior School',
    gradeScope: 'playgroup_to_grade9',
    plan: 'Basic',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Basic,
    targetActiveLearners: 340,
    streamCount: 1, // 12 classes = 87 lessons (381 periods)
    targetTeachers: 54,
    targetNonTeaching: 18,
    adminName: 'Mutiso Nzioka',
    adminEmail: 'mutiso.nzioka@machakoshills.ac.ke',
    registrarName: 'Agnes Mueni',
    registrarEmail: 'agnes.mueni@machakoshills.ac.ke',
    bursarName: 'Benedict Mutunga',
    bursarEmail: 'bursar@machakoshills.ac.ke',
    budgetName: 'Sylvia Ndunge',
    budgetEmail: 'sylvia.ndunge@machakoshills.ac.ke',
    teacher1Name: 'Catherine Kavata',
    teacher1Email: 'catherine.kavata@machakoshills.ac.ke',
    teacher2Name: 'Leonard Kioko',
    teacher2Email: 'leonard.kioko@machakoshills.ac.ke',
    parentName: 'Esther Mwikali',
    parentEmail: 'parent.mwikali@machakoshills.ac.ke',
  },
  {
    id: 'tenant-thika-plains',
    shortKey: 'thika',
    isNewSchool: true,
    name: 'Thika Plains Preparatory',
    slug: 'thika-plains',
    emailDomain: 'thikaplains.ac.ke',
    location: 'Thika, KE',
    contactPhone: '+254 716 790 220',
    postalAddress: 'P.O. Box 1890-01000, Thika',
    paybillNumber: '522744',
    settlementBank: 'KCB Thika Town School A/C 1152039481',
    codePrefix: 'TPP',
    primaryColor: '#0369A1',
    accentColor: '#16A34A',
    sidebarColor: '#0C4A6E',
    tagline: 'Strong Academic Roots for Tomorrow’s Innovators',
    gradeScope: 'playgroup_to_grade9',
    plan: 'Standard',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Standard,
    targetActiveLearners: 540,
    streamCount: 2, // 24 classes = 174 lessons (762 periods)
    targetTeachers: 82,
    targetNonTeaching: 25,
    adminName: 'Beatrice Njoki',
    adminEmail: 'beatrice.njoki@thikaplains.ac.ke',
    registrarName: 'Hannah Wambura',
    registrarEmail: 'hannah.wambura@thikaplains.ac.ke',
    bursarName: 'Paul Karanja',
    bursarEmail: 'bursar@thikaplains.ac.ke',
    budgetName: 'Simon Mungai',
    budgetEmail: 'simon.mungai@thikaplains.ac.ke',
    teacher1Name: 'Eunice Waithera',
    teacher1Email: 'eunice.waithera@thikaplains.ac.ke',
    teacher2Name: 'Vincent Njuguna',
    teacher2Email: 'vincent.njuguna@thikaplains.ac.ke',
    parentName: 'Alice Wangari',
    parentEmail: 'parent.wangari@thikaplains.ac.ke',
  },
  {
    id: 'tenant-kisii-meadows',
    shortKey: 'kisii',
    isNewSchool: true,
    name: 'Kisii Emerald CBC School',
    slug: 'kisii-emerald',
    emailDomain: 'kisiimeadows.ac.ke',
    location: 'Kisii, KE',
    contactPhone: '+254 728 901 550',
    postalAddress: 'P.O. Box 3102-40200, Kisii',
    paybillNumber: '522755',
    settlementBank: 'Co-operative Bank Kisii School A/C 0113984011',
    codePrefix: 'KEC',
    primaryColor: '#047857',
    accentColor: '#0EA5E9',
    sidebarColor: '#064E3B',
    tagline: 'Highland Values & Modern Competency Education',
    gradeScope: 'playgroup_to_grade9',
    plan: 'Premium',
    learnerCap: DEFAULT_TIER_LEARNER_CAPS.Premium,
    targetActiveLearners: 1218,
    streamCount: 3, // 36 classes = 261 lessons (1,143 periods)
    targetTeachers: 163,
    targetNonTeaching: 30,
    adminName: 'Jared Omwenga',
    adminEmail: 'jared.omwenga@kisiimeadows.ac.ke',
    registrarName: 'Damaris Kemunto',
    registrarEmail: 'damaris.kemunto@kisiimeadows.ac.ke',
    bursarName: 'Evans Nyakundi',
    bursarEmail: 'bursar@kisiimeadows.ac.ke',
    budgetName: 'Rose Moraa',
    budgetEmail: 'rose.moraa@kisiimeadows.ac.ke',
    teacher1Name: 'Dorcas Kwamboka',
    teacher1Email: 'dorcas.kwamboka@kisiimeadows.ac.ke',
    teacher2Name: 'Kenneth Mogaka',
    teacher2Email: 'kenneth.mogaka@kisiimeadows.ac.ke',
    parentName: 'Lilian Bosibori',
    parentEmail: 'parent.bosibori@kisiimeadows.ac.ke',
  },
] as const;

export const TWELVE_SCHOOL_IDS = TWELVE_SCHOOL_SPECS.map((s) => s.id);
export const NEW_FIVE_SCHOOL_IDS = TWELVE_SCHOOL_SPECS.filter((s) => s.isNewSchool).map((s) => s.id);

export const TWELVE_SCHOOL_DEFAULT_PASSWORDS: Record<string, string> = {
  // Existing 4 core schools
  'david.chen@westfield.ac.ke': 'WestfieldAdmin2026!',
  'elena.morales@westfield.ac.ke': 'WestfieldBursar2026!',
  'lucy.mwamburi@westfield.ac.ke': 'WestfieldReg2026!',
  'hassan.abdalla@westfield.ac.ke': 'WestfieldBudget2026!',
  'r.foster@westfield.edu': 'WestfieldTeach2026!',
  't.brooks@westfield.edu': 'WestfieldTeach2026!',
  'parent.omar@westfield.ac.ke': 'WestfieldParent2026!',

  'helena.vance@oakridge.ac.ke': 'OakridgeAdmin2026!',
  'mary.wanjiru@oakridge.ac.ke': 'OakridgeBursar2026!',
  'kamau.njoroge@oakridge.ac.ke': 'OakridgeTeach2026!',
  'grace.admissions@oakridge.ac.ke': 'OakridgeReg2026!',
  'a.odhiambo@oakridge.ac.ke': 'OakridgeTeach2026!',
  'nicholas.mutua@oakridge.ac.ke': 'OakridgeBudget2026!',
  'parent.kamau@oakridge.ac.ke': 'OakridgeParent2026!',

  'arthur.pendelton@stjude.ac.ke': 'StJudeAdmin2026!',
  'priya.nair@stjude.ac.ke': 'StJudeTeach2026!',
  'irene.atieno@stjude.ac.ke': 'StJudeReg2026!',
  'bursar@stjude.ac.ke': 'StJudeBursar2026!',
  'veronica.onyango@stjude.ac.ke': 'StJudeBudget2026!',
  'o.grant@stjude.ac.uk': 'StJudeTeach2026!',
  'parent.akinyi@stjude.ac.ke': 'StJudeParent2026!',

  'juma.j@straphael.ac.ke': 'StRaphaelAdmin2026!',
  'grace.wanjiku@straphael.ac.ke': 'StRaphaelReg2026!',
  'bursar@straphael.ac.ke': 'StRaphaelBursar2026!',
  'meshack.kipkoech@straphael.ac.ke': 'StRaphaelBudget2026!',
  'tabitha.wanjala@straphael.ac.ke': 'StRaphaelTeach2026!',
  'john.kiprotich@straphael.ac.ke': 'StRaphaelTeach2026!',
  'parent.kamau@straphael.ac.ke': 'StRaphaelParent2026!',

  // 3 previously distributed schools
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

  // 5 New schools
  'francis.gachagua@nyerisenior.ac.ke': 'NyeriAdmin2026!',
  'purity.wambui@nyerisenior.ac.ke': 'NyeriReg2026!',
  'bursar@nyerisenior.ac.ke': 'NyeriBursar2026!',
  'margaret.nyaguthii@nyerisenior.ac.ke': 'NyeriBudget2026!',
  'dennis.mwangi@nyerisenior.ac.ke': 'NyeriTeach2026!',
  'faith.wanjiku@nyerisenior.ac.ke': 'NyeriTeach2026!',
  'parent.maina@nyerisenior.ac.ke': 'NyeriParent2026!',

  'elijah.koech@riftsenior.ac.ke': 'RiftAdmin2026!',
  'lydia.cherono@riftsenior.ac.ke': 'RiftReg2026!',
  'bursar@riftsenior.ac.ke': 'RiftBursar2026!',
  'sharon.chemutai@riftsenior.ac.ke': 'RiftBudget2026!',
  'moses.kipkemoi@riftsenior.ac.ke': 'RiftTeach2026!',
  'naomi.njeri@riftsenior.ac.ke': 'RiftTeach2026!',
  'parent.kimutai@riftsenior.ac.ke': 'RiftParent2026!',

  'mutiso.nzioka@machakoshills.ac.ke': 'MachakosAdmin2026!',
  'agnes.mueni@machakoshills.ac.ke': 'MachakosReg2026!',
  'bursar@machakoshills.ac.ke': 'MachakosBursar2026!',
  'sylvia.ndunge@machakoshills.ac.ke': 'MachakosBudget2026!',
  'catherine.kavata@machakoshills.ac.ke': 'MachakosTeach2026!',
  'leonard.kioko@machakoshills.ac.ke': 'MachakosTeach2026!',
  'parent.mwikali@machakoshills.ac.ke': 'MachakosParent2026!',

  'beatrice.njoki@thikaplains.ac.ke': 'ThikaAdmin2026!',
  'hannah.wambura@thikaplains.ac.ke': 'ThikaReg2026!',
  'bursar@thikaplains.ac.ke': 'ThikaBursar2026!',
  'simon.mungai@thikaplains.ac.ke': 'ThikaBudget2026!',
  'eunice.waithera@thikaplains.ac.ke': 'ThikaTeach2026!',
  'vincent.njuguna@thikaplains.ac.ke': 'ThikaTeach2026!',
  'parent.wangari@thikaplains.ac.ke': 'ThikaParent2026!',

  'jared.omwenga@kisiimeadows.ac.ke': 'KisiiAdmin2026!',
  'damaris.kemunto@kisiimeadows.ac.ke': 'KisiiReg2026!',
  'bursar@kisiimeadows.ac.ke': 'KisiiBursar2026!',
  'rose.moraa@kisiimeadows.ac.ke': 'KisiiBudget2026!',
  'dorcas.kwamboka@kisiimeadows.ac.ke': 'KisiiTeach2026!',
  'kenneth.mogaka@kisiimeadows.ac.ke': 'KisiiTeach2026!',
  'parent.bosibori@kisiimeadows.ac.ke': 'KisiiParent2026!',
};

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
  'Grade 10': { tuition: 34000, lab: 4000, ict: 3500, act: 4500 },
  'Grade 11': { tuition: 35500, lab: 4200, ict: 3500, act: 4800 },
  'Grade 12': { tuition: 37500, lab: 4500, ict: 4000, act: 5000 },
};

const APPLICANT_FIRST_NAMES = [
  'Kigen', 'Amina', 'Wanjiru', 'Otieno', 'Mutheu', 'Kiprono', 'Zawadi', 'Barasa',
  'Muthoni', 'Okoth', 'Chelimo', 'Mwikali', 'Njuguna', 'Adhiambo', 'Cheruiyot', 'Kibet',
];
const APPLICANT_SURNAMES = [
  'Mwangi', 'Odhiambo', 'Kiptoo', 'Wanjala', 'Kamau', 'Mohamed', 'Njoroge', 'Kariuki',
  'Ochieng', 'Kosgei', 'Mutua', 'Kiplagat', 'Omondi', 'Koech', 'Barasa', 'Githinji',
];

export interface TwelveSchoolSeedHelpers {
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

export interface TwelveSchoolCredential {
  email: string;
  role: string;
  password: string;
}

function createMulberry32(seed: number) {
  let a = seed >>> 0;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithSeed<T>(items: readonly T[], seed: number): T[] {
  const arr = [...items];
  const rand = createMulberry32(seed);
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function departmentForClusterSubject(cluster: CbcClusterId, subject: string): string {
  if (cluster === 'pre_school') return 'Early Years (ECDE)';
  if (cluster === 'lower_primary') return 'Lower Primary';
  if (/math/i.test(subject)) return 'Mathematics';
  if (/english|kiswahili/i.test(subject)) return 'Languages';
  if (/science|biology|chemistry|physics|agriculture/i.test(subject)) return 'Sciences & Agriculture';
  if (/pre-tech|computer|business/i.test(subject)) return 'STEM, Computing & Commerce';
  if (/creative|physical education/i.test(subject)) return 'Creative Arts & Sports';
  return 'Humanities & Social Sciences';
}

function gradesForScope(scope: SchoolGradeScope): string[] {
  return scope === 'senior_school' ? [...SENIOR_SCHOOL_GRADES] : [...PLAYGROUP_TO_GRADE9_GRADES];
}

function streamsForCount(count: number): string[] {
  return STREAM_LETTERS.slice(0, Math.max(1, Math.min(STREAM_LETTERS.length, count)));
}

function buildRoomsForSpec(grades: string[], streams: string[], scope: SchoolGradeScope): string[] {
  const rooms: string[] = [];
  for (const grade of grades) {
    for (const sec of streams) {
      rooms.push(`${grade} ${sec}`);
    }
  }
  if (scope === 'senior_school') {
    rooms.push(
      'Senior Biology Lab',
      'Senior Chemistry Lab',
      'Senior Physics Lab',
      'ICT & Computer Lab',
      'Assembly Hall',
      'Sports Arena'
    );
  } else {
    rooms.push(
      'Integrated Science Lab 1',
      'Integrated Science Lab 2',
      'ICT & Coding Lab',
      'Creative Arts Studio',
      'Main Hall'
    );
  }
  return rooms;
}

function computeExactScaledQuotas(totalAvailable: number, baseTargets: number[]): number[] {
  const baseSum = baseTargets.reduce((a, b) => a + b, 0);
  if (totalAvailable === baseSum) return [...baseTargets];
  if (totalAvailable <= 0) return baseTargets.map(() => 0);

  const raw = baseTargets.map((t) => (t / baseSum) * totalAvailable);
  const floored = raw.map((x) => Math.floor(x));
  let remainder = totalAvailable - floored.reduce((a, b) => a + b, 0);
  const byFrac = raw
    .map((x, idx) => ({ idx, frac: x - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);
  let ptr = 0;
  while (remainder > 0 && byFrac.length > 0) {
    floored[byFrac[ptr % byFrac.length].idx] += 1;
    remainder -= 1;
    ptr += 1;
  }
  return floored;
}

function buildLessonDemandList(
  spec: TwelveSchoolSpec,
  levelSubjects: Record<CbcClusterId, string[]>,
  levelWeeklyLessons: Record<CbcClusterId, Record<string, number>>
): Array<{
  grade: string;
  section: string;
  subject: string;
  cluster: CbcClusterId;
  periodsPerWeek: number;
  room: string;
}> {
  const grades = gradesForScope(spec.gradeScope);
  const streams = streamsForCount(spec.streamCount);
  const tempTenant = {
    levelSubjects,
    levelSubjectWeeklyLessons: levelWeeklyLessons,
    subjectWeeklyLessons: { ...DEFAULT_SUBJECT_WEEKLY_LESSONS },
    subjects: Array.from(new Set(Object.values(levelSubjects).flat())),
  };

  const demands: Array<{
    grade: string;
    section: string;
    subject: string;
    cluster: CbcClusterId;
    periodsPerWeek: number;
    room: string;
  }> = [];

  for (const grade of grades) {
    const cluster = getClusterForGrade(grade);
    const subs = getSubjectsForLevel(tempTenant, cluster).filter(Boolean);
    for (const section of streams) {
      for (const subject of subs) {
        const periodsPerWeek = getLessonsPerWeekForSubject(tempTenant, subject, cluster);
        demands.push({
          grade,
          section,
          subject,
          cluster,
          periodsPerWeek,
          room: `${grade} ${section}`,
        });
      }
    }
  }
  return demands;
}

function solveCompleteTimetableForTenant(
  tenant: Tenant,
  periodTimes: Record<number, { startTime: string; endTime: string }>,
  shortKey: string,
  seedNum: number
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
    timeBudgetMs: 3500,
    seed: seedNum,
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

function isTwelveSchoolSetupReady(state: DatabaseState): boolean {
  if (state.tenants.length !== TWELVE_SCHOOL_SPECS.length) return false;
  let seniorCount = 0;
  let pgG9Count = 0;

  for (const spec of TWELVE_SCHOOL_SPECS) {
    const t = state.tenants.find((x) => x.id === spec.id);
    if (!t) return false;
    if (t.plan !== spec.plan || t.learnerCap !== spec.learnerCap) return false;

    const expectedGrades = gradesForScope(spec.gradeScope);
    if (t.grades.length !== expectedGrades.length) return false;
    if (expectedGrades.some((g, i) => t.grades[i] !== g)) return false;

    if (spec.gradeScope === 'senior_school') seniorCount += 1;
    else pgG9Count += 1;

    if (t.teachers.length < 1 || (t.timetableLessons || []).length < 1) return false;
    const expectedLessonCount =
      expectedGrades.length *
      spec.streamCount *
      (spec.gradeScope === 'senior_school' ? 13 : 0);
    if (expectedLessonCount > 0 && (t.timetableLessons || []).length !== expectedLessonCount) {
      return false;
    }

    const active = state.students.filter(
      (s) => s.tenantId === t.id && !s.deleted && (s.status === 'Active' || s.status === 'On Leave')
    );
    if (active.length !== spec.targetActiveLearners) return false;
    if (active.some((s) => !expectedGrades.includes(s.grade))) return false;

    const hasTimetable = state.timetable.some((slot) => slot.tenantId === t.id);
    if (!hasTimetable) return false;

    if (!state.admissions.some((a) => a.tenantId === t.id)) return false;
    if (!state.staffAttendance.some((a) => a.tenantId === t.id)) return false;
    if (!(state.whatsappDispatches || []).some((w) => w.tenantId === t.id)) return false;
    if (!(state.schemesOfWork || []).some((s) => s.tenantId === t.id)) return false;
    if (!(state.lessonNotes || []).some((n) => n.tenantId === t.id)) return false;
  }

  return seniorCount === 3 && pgG9Count === 9;
}

/**
 * Expands the platform to 12 Kenyan CBC schools (7 existing + 5 new),
 * randomly distributes all existing learners (~12,034) and staff (~1,671 teachers & ~478 non-teaching)
 * across all 12 schools without losing a single record, assigns 3 schools exclusively to Grade 10–12
 * and 9 schools to Playgroup–Grade 9, enforces Basic/Standard/Premium tiers,
 * solves 100% complete collision-free weekly timetables, and ensures every module has rich data.
 */
export function distributeIntoTwelveSchoolsIfNeeded(
  state: DatabaseState,
  helpers: TwelveSchoolSeedHelpers
): { changed: boolean; credentials: TwelveSchoolCredential[] } {
  const hasLargeSeedContext = state.tenants.some(
    (t) =>
      t.id === ST_RAPHAEL_TENANT_ID ||
      t.id === 'tenant-horizon-coast' ||
      state.tenants.length >= TWELVE_SCHOOL_SPECS.length
  );
  if (!hasLargeSeedContext) {
    return { changed: false, credentials: [] };
  }
  if (isTwelveSchoolSetupReady(state)) {
    return { changed: false, credentials: [] };
  }

  const levelSubjects = buildDefaultLevelSubjectsMap();
  const levelWeeklyLessons = buildDefaultLevelWeeklyLessonsMap();
  const fullSubjectsUnion = Array.from(
    new Set(Object.values(levelSubjects).flat())
  );

  const statCache = new Map<string, ReturnType<TwelveSchoolSeedHelpers['computeStatutoryDeductions']>>();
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

  // Ensure optional arrays exist
  state.academicYears ??= [];
  state.academicTerms ??= [];
  state.admissions ??= [];
  state.attendance ??= [];
  state.staffAttendance ??= [];
  state.teacherLessonAttendance ??= [];
  state.leaveOutChits ??= [];
  state.teacherLeaveOutChits ??= [];
  state.examCycles ??= [];
  state.examResults ??= [];
  state.progressiveReports ??= [];
  state.feeStructures ??= [];
  state.invoices ??= [];
  state.creditNotes ??= [];
  state.feeWaivers ??= [];
  state.independentVotelines ??= [];
  state.mpesaTransactions ??= [];
  state.expenses ??= [];
  state.etimsChecks ??= [];
  state.reconciliationLines ??= [];
  state.payrollEntries ??= [];
  state.budgets ??= [];
  state.approvalRecords ??= [];
  state.announcements ??= [];
  state.messages ??= [];
  state.whatsappDispatches ??= [];
  state.notifications ??= [];
  state.schemesOfWork ??= [];
  state.lessonPlans ??= [];
  state.recordsOfWork ??= [];
  state.lessonNotes ??= [];
  state.mpesaWebhookHashes ??= {};
  state.receiptCounters ??= {};
  state.studentCounters ??= {};
  state.invoiceCounters ??= {};
  state.admissionCounters ??= {};
  state.voucherCounters ??= {};
  state.creditNoteCounters ??= {};

  // ---------------------------------------------------------------------------
  // 1. Collect ALL existing Teachers & Non-Teaching staff across existing schools
  // ---------------------------------------------------------------------------
  const anchoredTeacherSpecByEmail = new Map<string, string>();
  const anchoredBursarSpecByEmail = new Map<string, string>();
  for (const spec of TWELVE_SCHOOL_SPECS) {
    anchoredTeacherSpecByEmail.set(spec.teacher1Email.trim().toLowerCase(), spec.id);
    anchoredTeacherSpecByEmail.set(spec.teacher2Email.trim().toLowerCase(), spec.id);
    anchoredBursarSpecByEmail.set(spec.bursarEmail.trim().toLowerCase(), spec.id);
  }
  for (const u of state.users || []) {
    if (u.role === 'Teacher' && u.email && !anchoredTeacherSpecByEmail.has(u.email.trim().toLowerCase())) {
      anchoredTeacherSpecByEmail.set(u.email.trim().toLowerCase(), u.tenantId);
    }
    if (u.role === 'Bursar' && u.email && !anchoredBursarSpecByEmail.has(u.email.trim().toLowerCase())) {
      anchoredBursarSpecByEmail.set(u.email.trim().toLowerCase(), u.tenantId);
    }
  }

  const anchoredTeachersByTenant = new Map<string, TeacherProfile[]>();
  const teacherPool: TeacherProfile[] = [];
  const seenTeacherIds = new Set<string>();

  const anchoredNtsByTenant = new Map<string, NonTeachingStaffProfile[]>();
  const ntsPool: NonTeachingStaffProfile[] = [];
  const seenNtsIds = new Set<string>();

  for (const existingTenant of state.tenants) {
    for (const tc of existingTenant.teachers || []) {
      const tid = seenTeacherIds.has(tc.id) ? `${tc.id}-${existingTenant.id.slice(-4)}` : tc.id;
      seenTeacherIds.add(tid);
      const clone: TeacherProfile = {
        ...tc,
        id: tid,
        subjects: [...(tc.subjects || [])],
        assignedClasses: [],
      };
      const anchorTarget = anchoredTeacherSpecByEmail.get((tc.email || '').trim().toLowerCase());
      if (anchorTarget) {
        const list = anchoredTeachersByTenant.get(anchorTarget) || [];
        list.push(clone);
        anchoredTeachersByTenant.set(anchorTarget, list);
      } else {
        teacherPool.push(clone);
      }
    }

    for (const nts of existingTenant.nonTeachingStaff || []) {
      const nid = seenNtsIds.has(nts.id) ? `${nts.id}-${existingTenant.id.slice(-4)}` : nts.id;
      seenNtsIds.add(nid);
      const clone: NonTeachingStaffProfile = { ...nts, id: nid };
      const anchorTarget = anchoredBursarSpecByEmail.get((nts.email || '').trim().toLowerCase());
      if (anchorTarget) {
        const list = anchoredNtsByTenant.get(anchorTarget) || [];
        list.push(clone);
        anchoredNtsByTenant.set(anchorTarget, list);
      } else {
        ntsPool.push(clone);
      }
    }
  }

  const shuffledTeacherPool = shuffleWithSeed(teacherPool, 20261129);
  const shuffledNtsPool = shuffleWithSeed(ntsPool, 20261130);

  const totalTeachersAvailable =
    shuffledTeacherPool.length +
    Array.from(anchoredTeachersByTenant.values()).reduce((sum, arr) => sum + arr.length, 0);
  const totalNtsAvailable =
    shuffledNtsPool.length +
    Array.from(anchoredNtsByTenant.values()).reduce((sum, arr) => sum + arr.length, 0);

  const teacherQuotas = computeExactScaledQuotas(
    totalTeachersAvailable,
    TWELVE_SCHOOL_SPECS.map((s) => s.targetTeachers)
  );
  const ntsQuotas = computeExactScaledQuotas(
    totalNtsAvailable,
    TWELVE_SCHOOL_SPECS.map((s) => s.targetNonTeaching)
  );

  // ---------------------------------------------------------------------------
  // 2. Collect ALL non-deleted students and randomly distribute across 12 schools
  // ---------------------------------------------------------------------------
  const allValidStudents = state.students.filter((s) => !s.deleted);
  const activePool = shuffleWithSeed(
    allValidStudents.filter((s) => s.status === 'Active' || s.status === 'On Leave'),
    20261127
  );
  const alumniPool = shuffleWithSeed(
    allValidStudents.filter((s) => s.status !== 'Active' && s.status !== 'On Leave'),
    20261128
  );
  const studentQuotas = computeExactScaledQuotas(
    activePool.length,
    TWELVE_SCHOOL_SPECS.map((s) => s.targetActiveLearners)
  );

  // Preserve custom portal accounts & collect existing users by email
  const existingUsersByEmail = new Map(
    (state.users || []).map((u) => [u.email.toLowerCase(), u])
  );
  const credentials: TwelveSchoolCredential[] = [];
  const mustChange = Boolean(helpers.mustChangePassword);

  const existingAcademicYearIds = new Set(state.academicYears.map((y) => y.id));
  const existingTermIds = new Set(state.academicTerms.map((t) => t.id));
  const existingExamCycleIds = new Set(state.examCycles.map((c) => c.id));
  const existingFeeStructureIds = new Set(state.feeStructures.map((f) => f.id));
  const existingBudgetIds = new Set(state.budgets.map((b) => b.id));
  const existingExpenseIds = new Set(state.expenses.map((e) => e.id));
  const existingEtimsIds = new Set(state.etimsChecks.map((e) => e.id));
  const existingReconIds = new Set(state.reconciliationLines.map((r) => r.id));
  const existingApprovalIds = new Set(state.approvalRecords.map((a) => a.id));
  const existingAnnIds = new Set(state.announcements.map((a) => a.id));
  const existingMsgIds = new Set(state.messages.map((m) => m.id));
  const existingNotifIds = new Set(state.notifications.map((n) => n.id));
  const existingChitIds = new Set(state.teacherLeaveOutChits.map((c) => c.id));

  let teacherCursor = 0;
  let ntsCursor = 0;
  let studentCursor = 0;

  // Clear timetables for target schools before solving fresh 100%-complete schedules
  const targetIdSet = new Set<string>(TWELVE_SCHOOL_IDS);
  state.timetable = state.timetable.filter((s) => !targetIdSet.has(s.tenantId));

  // Clear payroll, academics, and teacherLessonAttendance for the 12 target schools so they match the new teacher/staff allocations cleanly
  state.payrollEntries = state.payrollEntries.filter((p) => !targetIdSet.has(p.tenantId));
  state.schemesOfWork = state.schemesOfWork.filter((s) => !targetIdSet.has(s.tenantId));
  state.lessonPlans = state.lessonPlans.filter((l) => !targetIdSet.has(l.tenantId));
  state.recordsOfWork = state.recordsOfWork.filter((r) => !targetIdSet.has(r.tenantId));
  state.lessonNotes = state.lessonNotes.filter((n) => !targetIdSet.has(n.tenantId));
  state.teacherLessonAttendance = state.teacherLessonAttendance.filter((r) => !targetIdSet.has(r.tenantId));
  state.staffAttendance = state.staffAttendance.filter((r) => !targetIdSet.has(r.tenantId));

  const studentDestinationMap = new Map<string, { tenant: Tenant; student: Student }>();
  const specByTenantId = new Map<string, TwelveSchoolSpec>(
    TWELVE_SCHOOL_SPECS.map((s) => [s.id, s])
  );

  // ---------------------------------------------------------------------------
  // 3. Provision / Reconfigure All 12 Schools, Allocate Staff & Solve Timetables
  // ---------------------------------------------------------------------------
  TWELVE_SCHOOL_SPECS.forEach((spec, specIdx) => {
    const grades = gradesForScope(spec.gradeScope);
    const streams = streamsForCount(spec.streamCount);
    const gradeStreams: Record<string, string[]> = Object.fromEntries(
      grades.map((g) => [g, [...streams]])
    );
    const scopedClusterIds: CbcClusterId[] =
      spec.gradeScope === 'senior_school'
        ? ['senior_school']
        : ['pre_school', 'lower_primary', 'upper_primary', 'junior_school'];

    const scopedLevelSubjects: Record<CbcClusterId, string[]> = { ...levelSubjects };
    const scopedLevelWeeklyLessons: Record<CbcClusterId, Record<string, number>> = {
      ...levelWeeklyLessons,
    };
    const scopedSubjectsUnion =
      spec.gradeScope === 'senior_school'
        ? [...scopedLevelSubjects.senior_school]
        : Array.from(
            new Set(scopedClusterIds.flatMap((cid) => scopedLevelSubjects[cid] || []))
          );
    const rooms = buildRoomsForSpec(grades, streams, spec.gradeScope);

    // Build exact lesson demands for this school's grade scope & streams
    const demands = buildLessonDemandList(spec, scopedLevelSubjects, scopedLevelWeeklyLessons);

    // Pull exact teacher quota (anchored teachers first, then random pool)
    const anchoredTc = anchoredTeachersByTenant.get(spec.id) || [];
    const neededTeacherQuota = Math.max(anchoredTc.length, teacherQuotas[specIdx] || 1);
    const assignedTeachers: TeacherProfile[] = [...anchoredTc];
    while (assignedTeachers.length < neededTeacherQuota && teacherCursor < shuffledTeacherPool.length) {
      assignedTeachers.push(shuffledTeacherPool[teacherCursor++]);
    }
    // Reset teacher subject & class metadata for new school assignment
    const teacherAssignmentMap = new Map<string, TeacherClassAssignment[]>();
    const teacherSubjectSetMap = new Map<string, Set<string>>();
    assignedTeachers.forEach((t) => {
      teacherAssignmentMap.set(t.id, []);
      teacherSubjectSetMap.set(t.id, new Set());
      t.maxLessonsPerDay = spec.gradeScope === 'senior_school' ? 6 : 7;
    });

    if (assignedTeachers[0] && spec.isNewSchool) {
      assignedTeachers[0].name = spec.teacher1Name;
      assignedTeachers[0].email = spec.teacher1Email;
    }
    if (assignedTeachers[1] && spec.isNewSchool) {
      assignedTeachers[1].name = spec.teacher2Name;
      assignedTeachers[1].email = spec.teacher2Email;
    }

    // Round-robin bind every lesson card in `demands` to the school's teacher roster
    // keeping periods per teacher balanced and zero class/room/teacher impossible loads
    const timetableLessons: TimetableLesson[] = [];
    demands.forEach((d, dIdx) => {
      const tc = assignedTeachers[dIdx % assignedTeachers.length];
      const assignmentList = teacherAssignmentMap.get(tc.id)!;
      assignmentList.push({
        grade: d.grade,
        section: d.section,
        subject: d.subject,
      });
      const subSet = teacherSubjectSetMap.get(tc.id)!;
      subSet.add(d.subject);

      timetableLessons.push({
        id: `les-${spec.shortKey}-${dIdx + 1}`,
        grade: d.grade,
        section: d.section,
        subject: d.subject,
        teacherId: tc.id,
        periodsPerWeek: d.periodsPerWeek,
        room: d.room,
      });
    });

    assignedTeachers.forEach((t, tIdx) => {
      const aList = teacherAssignmentMap.get(t.id) || [];
      const sList = Array.from(teacherSubjectSetMap.get(t.id) || []);
      t.assignedClasses = aList;
      t.subjects = sList.length > 0 ? sList : [scopedSubjectsUnion[tIdx % scopedSubjectsUnion.length]];
      const leadCluster =
        aList[0] ? getClusterForGrade(aList[0].grade) : scopedClusterIds[0];
      t.department = departmentForClusterSubject(leadCluster, t.subjects[0] || '');
    });

    // Pull exact non-teaching staff quota
    const anchoredNts = anchoredNtsByTenant.get(spec.id) || [];
    const neededNtsQuota = Math.max(anchoredNts.length, ntsQuotas[specIdx] || 1);
    const assignedNts: NonTeachingStaffProfile[] = [...anchoredNts];
    while (assignedNts.length < neededNtsQuota && ntsCursor < shuffledNtsPool.length) {
      assignedNts.push(shuffledNtsPool[ntsCursor++]);
    }
    if (assignedNts[0] && spec.isNewSchool) {
      assignedNts[0].name = spec.bursarName;
      assignedNts[0].email = spec.bursarEmail;
      assignedNts[0].role = 'School Bursar';
      assignedNts[0].department = 'Finance & Accounts';
    }

    const curriculumLabel =
      spec.gradeScope === 'senior_school'
        ? 'Kenyan CBC Senior School (Grade 10 – Grade 12)'
        : 'Kenyan CBC (Playgroup – Grade 9)';

    const webhookSecret = randomBytes(24).toString('hex');
    let tenant = state.tenants.find((t) => t.id === spec.id);
    if (!tenant) {
      tenant = {
        id: spec.id,
        name: spec.name,
        slug: spec.slug,
        emailDomain: spec.emailDomain,
        curriculum: curriculumLabel,
        academicYear: '2026–2027',
        currentTerm: 'Term 3',
        currency: 'KES',
        plan: spec.plan,
        status: 'Active',
        learnerCap: spec.learnerCap,
        subscriptionCycle: 'Annual',
        renewalDate: '2027-09-01',
        accessExpiresAt: '2027-09-01T23:59:59.999Z',
        autoFreezeOnExpiry: true,
        paymentHistory: [],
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
          accountReferenceFormat: `Student Code (e.g. ${spec.codePrefix}-26001)`,
          hasWebhookSecret: true,
          callbackUrl: `/api/mpesa/c2b-callback/••••${webhookSecret.slice(-4)}`,
          settlementBank: spec.settlementBank,
          updatedAt: '2026-09-01T08:00:00Z',
          updatedBy: spec.adminName,
        },
        grades,
        sections: streams,
        gradeStreams,
        subjects: scopedSubjectsUnion,
        subjectWeeklyLessons: { ...DEFAULT_SUBJECT_WEEKLY_LESSONS },
        levelSubjects: scopedLevelSubjects,
        levelSubjectWeeklyLessons: scopedLevelWeeklyLessons,
        rooms,
        teachers: assignedTeachers,
        nonTeachingStaff: assignedNts,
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
        createdAt: '2025-09-01T08:00:00Z',
      };
      state.tenants.push(tenant);
    } else {
      tenant.curriculum = curriculumLabel;
      tenant.academicYear = tenant.academicYear || '2026–2027';
      tenant.currentTerm = tenant.currentTerm || 'Term 3';
      tenant.currency = 'KES';
      tenant.plan = spec.plan;
      tenant.learnerCap = spec.learnerCap;
      tenant.status = tenant.status || 'Active';
      tenant.grades = grades;
      tenant.sections = streams;
      tenant.gradeStreams = gradeStreams;
      tenant.subjects = scopedSubjectsUnion;
      tenant.subjectWeeklyLessons = { ...DEFAULT_SUBJECT_WEEKLY_LESSONS };
      tenant.levelSubjects = scopedLevelSubjects;
      tenant.levelSubjectWeeklyLessons = scopedLevelWeeklyLessons;
      tenant.rooms = rooms;
      tenant.teachers = assignedTeachers;
      tenant.nonTeachingStaff = assignedNts;
      tenant.timetableLessons = timetableLessons;
      if (!tenant.customRoles || tenant.customRoles.length === 0) {
        tenant.customRoles = [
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
        ];
      }
    }

    if (!state.mpesaWebhookHashes![tenant.id]) {
      state.mpesaWebhookHashes![tenant.id] = helpers.hashWebhook(webhookSecret);
    }

    // Solve 100% complete collision-free weekly timetable
    const solvedSlots = solveCompleteTimetableForTenant(
      tenant,
      helpers.periodTimes,
      spec.shortKey,
      1001 + specIdx * 137
    );
    state.timetable.push(...solvedSlots);

    // Ensure Portal User Accounts exist for all 12 schools
    const customRoleId = tenant.customRoles?.[0]?.id || `role-${spec.shortKey}-bom-approver`;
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
      { id: `usr-${spec.shortKey}-bursar`, fullName: spec.bursarName, email: spec.bursarEmail, phone: assignedNts[0]?.phone || spec.contactPhone, role: 'Bursar' },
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
        phone: assignedTeachers[0]?.phone || spec.contactPhone,
        role: 'Teacher',
      },
      {
        id: `usr-${spec.shortKey}-teacher-2`,
        fullName: spec.teacher2Name,
        email: spec.teacher2Email,
        phone: assignedTeachers[1]?.phone || spec.contactPhone,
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
      const emailKey = uSpec.email.toLowerCase();
      const pw = TWELVE_SCHOOL_DEFAULT_PASSWORDS[emailKey] || 'SchoolPass2026!';
      credentials.push({
        email: uSpec.email,
        role: `${uSpec.role} (${spec.name})`,
        password: pw,
      });
      if (!existingUsersByEmail.has(emailKey)) {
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
          moduleAccess: getDefaultModuleAccessForTenantRole(tenant, uSpec.role, uSpec.customRoleId),
          createdAt: '2025-09-01T08:00:00Z',
        };
        state.users.push(createdUser);
        existingUsersByEmail.set(emailKey, createdUser);
      }
    }

    // Ensure Academic Years & Terms (Term 1..Term 3) exist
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
        state.academicYears!.push(y);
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
    for (const trm of terms) {
      if (!existingTermIds.has(trm.id)) {
        state.academicTerms!.push(trm);
        existingTermIds.add(trm.id);
      }
    }

    // Fee Structures: Ensure EVERY grade in this school's scope has Term 1, Term 2 & Term 3
    // Remove stale out-of-scope fee structures (e.g. Playgroup..Grade 9 on senior schools)
    const allowedGradeSet = new Set(grades);
    state.feeStructures = state.feeStructures.filter(
      (f) => f.tenantId !== tenant!.id || allowedGradeSet.has(f.grade)
    );
    const termDefs = [
      { name: 'Term 1', termId: `term-${spec.shortKey}-2026-1` },
      { name: 'Term 2', termId: `term-${spec.shortKey}-2026-2` },
      { name: 'Term 3', termId: `term-${spec.shortKey}-2026-3` },
    ];
    for (const tDef of termDefs) {
      for (const grade of grades) {
        const fsId = `fs-${spec.shortKey}-${tDef.name.replace(/\s+/g, '').toLowerCase()}-${grade.replace(/\s+/g, '').toLowerCase()}`;
        if (existingFeeStructureIds.has(fsId)) continue;
        const alreadySameGradeTerm = state.feeStructures.some(
          (f) => f.tenantId === tenant!.id && f.grade === grade && f.term === tDef.name
        );
        if (alreadySameGradeTerm) continue;
        const cfg = FEE_BY_GRADE[grade] || { tuition: 25000, lab: 2000, ict: 2000, act: 3500 };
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

    // Exam Cycles (Opening, Mid-Term, End of Term)
    const cycles: ExamCycle[] = [
      {
        id: `exm-${spec.shortKey}-2026-t1-open`,
        tenantId: tenant.id,
        academicYearId: `ay-${spec.shortKey}-2026`,
        termId: `term-${spec.shortKey}-2026-1`,
        title: 'Term 1 Opening Exam',
        term: 'Term 1',
        startDate: '2026-01-12',
        endDate: '2026-01-16',
        status: 'Published',
        createdAt: '2026-01-06T08:00:00Z',
      },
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
    for (const c of cycles) {
      if (!existingExamCycleIds.has(c.id)) {
        state.examCycles.push(c);
        existingExamCycleIds.add(c.id);
      }
    }

    // Payroll for 100% of allocated teachers & non-teaching staff across 2026-10 and 2026-11
    for (const payPeriod of ['2026-10', '2026-11']) {
      assignedTeachers.forEach((tc, idx) => {
        const basicSalary = idx === 0 ? 110000 : 54000 + (idx % 12) * 3000;
        const allowances = idx === 0 ? 15000 : 8500;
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
      });

      assignedNts.forEach((staff, idx) => {
        const basicSalary = idx === 0 ? 68000 : 29000 + (idx % 8) * 2500;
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
      });
    }

    // Staff Attendance (Teaching + Non-Teaching sample register for recent week days)
    const staffDates = ['2026-11-23', '2026-11-24'];
    staffDates.forEach((sDate, dOffset) => {
      assignedTeachers.slice(0, 12).forEach((tc, tIdx) => {
        const saRec: StaffAttendanceRecord = {
          id: `sa-${spec.shortKey}-t-${dOffset}-${tIdx + 1}`,
          tenantId: tenant!.id,
          date: sDate,
          staffId: tc.id,
          staffName: tc.name,
          staffCategory: 'Teaching',
          role: 'Teacher',
          department: tc.department,
          phone: tc.phone,
          status: tIdx === 10 && dOffset === 0 ? 'Late' : 'Present',
          remarks: tIdx === 10 && dOffset === 0 ? 'Morning traffic delay' : 'Reported on time',
          recordedBy: spec.adminName,
          updatedAt: `${sDate}T07:35:00Z`,
        };
        state.staffAttendance.push(saRec);
      });
      assignedNts.slice(0, 8).forEach((nts, nIdx) => {
        const saRec: StaffAttendanceRecord = {
          id: `sa-${spec.shortKey}-n-${dOffset}-${nIdx + 1}`,
          tenantId: tenant!.id,
          date: sDate,
          staffId: nts.id,
          staffName: nts.name,
          staffCategory: 'Non-Teaching',
          role: nts.role,
          department: nts.department,
          phone: nts.phone,
          status: nIdx === 7 && dOffset === 1 ? 'Excused' : 'Present',
          remarks: 'Campus duty logged',
          recordedBy: spec.adminName,
          updatedAt: `${sDate}T07:20:00Z`,
        };
        state.staffAttendance.push(saRec);
      });
    });

    // Budgets
    const tierScale = spec.plan === 'Basic' ? 0.45 : spec.plan === 'Standard' ? 0.65 : 1.0;
    const budgetAmounts: Record<(typeof EXPENSE_CATEGORIES)[number], number> = {
      'Payroll & Allowances': Math.round(24000000 * tierScale),
      'Utilities & Water': Math.round(720000 * tierScale),
      'Catering & Boarding': Math.round(3200000 * tierScale),
      'Teaching & Lab Supplies': Math.round(1350000 * tierScale),
      'Maintenance & Repairs': Math.round(820000 * tierScale),
      'Transport & Fuel': Math.round(920000 * tierScale),
      'ICT & Software': Math.round(640000 * tierScale),
      'Administration & Statutory': Math.round(700000 * tierScale),
    };
    EXPENSE_CATEGORIES.forEach((category, cIdx) => {
      const bdgId = `bdg-${spec.shortKey}-12s-${cIdx + 1}`;
      if (existingBudgetIds.has(bdgId)) return;
      if (state.budgets.some((b) => b.tenantId === tenant!.id && b.category === category)) return;
      const bdg: BudgetAllocation = {
        id: bdgId,
        tenantId: tenant!.id,
        fiscalYear: '2026–2027',
        term: tenant!.currentTerm || 'Term 3',
        category,
        allocatedAmount: budgetAmounts[category],
        status: cIdx === 6 ? 'Pending Approval' : 'Approved',
        createdByUserId: `usr-${spec.shortKey}-bursar`,
        approvedBy: cIdx === 6 ? undefined : spec.budgetName,
        approvedAt: cIdx === 6 ? undefined : '2026-09-02T09:00:00Z',
        approvalNotes:
          cIdx === 6
            ? 'Pending BOM Finance Chair sign-off.'
            : 'Approved for term operations.',
        notes: `${tenant!.currentTerm || 'Term 3'} departmental allocation`,
        updatedAt: '2026-09-02T09:00:00Z',
      };
      state.budgets.push(bdg);
      existingBudgetIds.add(bdgId);
    });

    // Expense, eTIMS, Reconciliation, Approvals
    const expId1 = `exp-${spec.shortKey}-12s-1`;
    if (!existingExpenseIds.has(expId1) && !state.expenses.some((e) => e.tenantId === tenant!.id)) {
      const exp: SchoolExpense = {
        id: expId1,
        tenantId: tenant.id,
        voucherNumber: `${spec.codePrefix}-EXP-202601`,
        title: `${spec.gradeScope === 'senior_school' ? 'Senior Science Lab' : 'CBC Practical Lab'} Reagents & Supplies`,
        category: 'Teaching & Lab Supplies',
        vendor: 'AfriLab Scientific Supplies Ltd',
        amount: 118000,
        paymentMethod: 'Bank Transfer',
        reference: `EFT-${spec.codePrefix}-901`,
        expenseDate: '2026-10-18',
        status: 'Paid',
        recordedBy: spec.bursarName,
        createdByUserId: `usr-${spec.shortKey}-bursar`,
        approvedBy: spec.adminName,
        approvedAt: '2026-10-18T11:00:00Z',
        notes: 'Term laboratory & classroom consumables.',
        createdAt: '2026-10-18T09:00:00Z',
      };
      state.expenses.push(exp);
      existingExpenseIds.add(expId1);

      const exp2: SchoolExpense = {
        id: `exp-${spec.shortKey}-12s-2`,
        tenantId: tenant.id,
        voucherNumber: `${spec.codePrefix}-EXP-202602`,
        title: 'Electricity, Borehole & Campus Security Lighting',
        category: 'Utilities & Water',
        vendor: 'Kenya Power & Water Services',
        amount: 64500,
        paymentMethod: 'Mobile Money',
        reference: `MPESA-${spec.codePrefix}-402`,
        expenseDate: '2026-11-06',
        status: 'Approved',
        recordedBy: spec.bursarName,
        createdByUserId: `usr-${spec.shortKey}-bursar`,
        approvedBy: spec.adminName,
        approvedAt: '2026-11-06T14:00:00Z',
        notes: 'Monthly campus utility settlement.',
        createdAt: '2026-11-06T09:30:00Z',
      };
      state.expenses.push(exp2);
      existingExpenseIds.add(exp2.id);
    }

    const etimsId = `etims-${spec.shortKey}-12s-1`;
    if (!existingEtimsIds.has(etimsId) && !state.etimsChecks.some((e) => e.tenantId === tenant!.id)) {
      const et: EtimsVerificationRecord = {
        id: etimsId,
        tenantId: tenant.id,
        expenseId: expId1,
        voucherNumber: `${spec.codePrefix}-EXP-202601`,
        supplierName: 'AfriLab Scientific Supplies Ltd',
        supplierKraPin: 'P051482910K',
        cuInvoiceNumber: `KRAMW012026${spec.codePrefix}01`,
        receiptDate: '2026-10-18',
        taxableAmount: 101724,
        vatAmount: 16276,
        totalAmount: 118000,
        status: 'Checked manually',
        verificationNotes: 'Verified KRA eTIMS CU invoice.',
        checkedBy: spec.bursarName,
        checkedAt: '2026-10-18T12:00:00Z',
      };
      state.etimsChecks.push(et);
      existingEtimsIds.add(etimsId);
    }

    const recId = `rec-${spec.shortKey}-12s-1`;
    if (!existingReconIds.has(recId) && !state.reconciliationLines.some((r) => r.tenantId === tenant!.id)) {
      const rec: ReconciliationLine = {
        id: recId,
        tenantId: tenant.id,
        channel: 'M-Pesa',
        accountName: `Paybill ${spec.paybillNumber} — ${spec.name} Fees`,
        transactionDate: '2026-10-12',
        statementRef: `UJM${spec.codePrefix}12S`,
        narration: 'MPESA FEE COLLECTIONS BATCH',
        direction: 'Credit',
        amount: 420000,
        status: 'Matched',
        matchedType: 'Fee Payment',
        matchedLabel: 'Tuition Batch Receipt Match',
        importedAt: '2026-10-13T08:00:00Z',
      };
      state.reconciliationLines.push(rec);
      existingReconIds.add(recId);
    }

    const aprId = `apr-${spec.shortKey}-12s-1`;
    if (!existingApprovalIds.has(aprId) && !state.approvalRecords.some((a) => a.tenantId === tenant!.id)) {
      const apr: ApprovalSignOffRecord = {
        id: aprId,
        tenantId: tenant.id,
        referenceCode: `${spec.codePrefix}-BOM-2026-01`,
        committee: 'Board of Management (BOM)',
        subject: 'Academic Lab & Campus Operations Approval',
        linkedExpenseId: expId1,
        linkedVoucherNumber: `${spec.codePrefix}-EXP-202601`,
        amount: 118000,
        meetingDate: '2026-10-15',
        minuteReference: `MIN/${spec.codePrefix}/FIN/10/2026`,
        chairpersonName: `${spec.budgetName} (BOM Finance Chair)`,
        secretaryName: `${spec.adminName} (Principal)`,
        bursarName: `${spec.bursarName} (School Bursar)`,
        decision: 'Approved',
        remarks: 'Approved under Teaching & Lab Supplies vote.',
        createdByUserId: `usr-${spec.shortKey}-bursar`,
        createdAt: '2026-10-15T10:00:00Z',
        signedAt: '2026-10-15T12:30:00Z',
      };
      state.approvalRecords.push(apr);
      existingApprovalIds.add(aprId);
    }

    // Announcements, Messages, Notifications, WhatsApp Dispatches
    const annId = `ann-${spec.shortKey}-12s-1`;
    if (!existingAnnIds.has(annId)) {
      state.announcements.push({
        id: annId,
        tenantId: tenant.id,
        title: `${spec.name} — ${spec.gradeScope === 'senior_school' ? 'Grade 10–12' : 'Playgroup–Grade 9'} Timetable & Academic Schedule Active`,
        body: `All ${grades.length * streams.length} streams (${timetableLessons.length} lesson allocations) are fully staffed and scheduled on the ${spec.plan} subscription.`,
        audience: 'All School',
        priority: 'Normal',
        authorName: spec.adminName,
        authorRole: 'Admin',
        createdAt: '2026-10-21T08:00:00Z',
      });
      existingAnnIds.add(annId);
    }

    const msgId = `msg-${spec.shortKey}-12s-1`;
    if (!existingMsgIds.has(msgId)) {
      state.messages.push({
        id: msgId,
        tenantId: tenant.id,
        channel: 'Staff & Faculty',
        senderName: spec.teacher1Name,
        senderRole: 'Teacher',
        body: `All ${timetableLessons.length} curriculum lessons at ${spec.name} are allocated and synced across ${rooms.length} rooms.`,
        createdAt: '2026-10-04T09:15:00Z',
      });
      existingMsgIds.add(msgId);
    }

    const notifId = `notif-${spec.shortKey}-12s-1`;
    if (!existingNotifIds.has(notifId)) {
      state.notifications.push({
        id: notifId,
        tenantId: tenant.id,
        category: 'timetable',
        title: 'Complete Weekly Timetable Published',
        description: `All ${solvedSlots.length} weekly lessons across ${grades.length * streams.length} streams are scheduled cleanly.`,
        targetModule: 'timetable',
        read: false,
        createdAt: '2026-10-20T15:00:00Z',
      });
      existingNotifIds.add(notifId);
    }

    if (!state.whatsappDispatches!.some((w) => w.tenantId === tenant!.id)) {
      const sampleStuId = `stu-${spec.shortKey}-wa-sample`;
      const waDispatches: WhatsAppDispatchRecord[] = [
        {
          id: `wa-${spec.shortKey}-12s-1`,
          tenantId: tenant.id,
          category: 'Fee Balance Reminder',
          studentId: sampleStuId,
          studentName: `${grades[0]} Learner Cohort`,
          guardianName: spec.parentName,
          guardianPhone: '+254 712 000 101',
          referenceLabel: `${spec.codePrefix}-TERM3-FEES`,
          messagePreview: `Dear Parent/Guardian, friendly reminder from ${spec.name} (Paybill ${spec.paybillNumber}) regarding Term 3 fee balances.`,
          sentBy: spec.bursarName,
          sentAt: '2026-11-12T09:15:00Z',
        },
        {
          id: `wa-${spec.shortKey}-12s-2`,
          tenantId: tenant.id,
          category: 'Report Card',
          studentId: sampleStuId,
          studentName: `${grades[grades.length - 1]} Assessment Release`,
          guardianName: spec.parentName,
          guardianPhone: '+254 712 000 101',
          referenceLabel: `${spec.codePrefix}-MIDTERM-REPORT`,
          messagePreview: `${spec.name}: Mid-term assessment reports and CBC schemes are available on the parent portal.`,
          sentBy: spec.adminName,
          sentAt: '2026-11-18T14:30:00Z',
        },
      ];
      state.whatsappDispatches!.push(...waDispatches);
    }

    // Teacher Leave-Out Chits (preserve special test IDs & phrases)
    const t1 = assignedTeachers[0];
    const t2 = assignedTeachers[1] || assignedTeachers[0];
    const t3 = assignedTeachers[2] || t2;
    if (spec.id === ST_RAPHAEL_TENANT_ID) {
      // Remove old tloc-straph-1 if its teacher IDs no longer reside in St. Raphael and replace with valid teachers
      state.teacherLeaveOutChits = state.teacherLeaveOutChits!.filter((c) => c.id !== 'tloc-straph-1');
      const dutyGrade = t1.assignedClasses?.[0]?.grade || grades[0];
      const dutySec = t1.assignedClasses?.[0]?.section || 'A';
      const dutySub = t1.assignedClasses?.[0]?.subject || t1.subjects[0] || 'English';
      state.teacherLeaveOutChits!.push({
        id: 'tloc-straph-1',
        tenantId: tenant.id,
        termId: `term-${spec.shortKey}-2026-3`,
        teacherId: t1.id,
        teacherName: t1.name,
        department: t1.department,
        startDate: '2026-11-26',
        days: 2,
        endDate: '2026-11-27',
        reason: 'KNEC CBC Assessment Workshop',
        dutiesDelegations: [
          {
            id: 'tdel-straph-1',
            dutyTitle: `${dutyGrade} ${dutySec} ${dutySub}`,
            delegateTeacherId: t2.id,
            delegateTeacherName: t2.name,
            delegateDepartment: t2.department,
            grade: dutyGrade,
            section: dutySec,
            subject: dutySub,
            scheduleOrWindow: 'Periods 2 & 4 (Thu & Fri)',
            handoverInstructions: 'Complete continuous assessment rubric entries and collect books.',
          },
          {
            id: 'tdel-straph-2',
            dutyTitle: 'Morning Stream Roll Call & Assembly Supervision',
            delegateTeacherId: t3.id,
            delegateTeacherName: t3.name,
            delegateDepartment: t3.department,
            grade: dutyGrade,
            section: dutySec,
            scheduleOrWindow: '07:45–08:15 Daily',
            handoverInstructions: 'Mark morning register and verify leave chits.',
          },
        ],
        handoverNotes: 'Assessment rubrics stored in Academic Office Folder 4.',
        emergencyContact: t1.phone || spec.contactPhone,
        issuedBy: spec.adminName,
        createdAt: '2026-11-25T15:30:00Z',
      });
    } else {
      const chitId = `tloc-${spec.shortKey}-12s-1`;
      if (!existingChitIds.has(chitId) && t1 && t2 && t1.id !== t2.id) {
        const dutyGrade = t1.assignedClasses?.[0]?.grade || grades[0];
        const dutySec = t1.assignedClasses?.[0]?.section || 'A';
        const dutySub = t1.assignedClasses?.[0]?.subject || t1.subjects[0] || 'English';
        state.teacherLeaveOutChits!.push({
          id: chitId,
          tenantId: tenant.id,
          termId: `term-${spec.shortKey}-2026-3`,
          teacherId: t1.id,
          teacherName: t1.name,
          department: t1.department,
          startDate: '2026-11-26',
          days: 2,
          endDate: '2026-11-27',
          reason:
            spec.id === 'tenant-horizon-coast'
              ? 'Regional CBC Assessment Moderation Workshop'
              : `${spec.name} Curriculum Moderation Workshop`,
          dutiesDelegations: [
            {
              id: `tdel-${spec.shortKey}-12s-1`,
              dutyTitle: `${dutyGrade} ${dutySec} ${dutySub} Lessons`,
              delegateTeacherId: t2.id,
              delegateTeacherName: t2.name,
              delegateDepartment: t2.department,
              grade: dutyGrade,
              section: dutySec,
              subject: dutySub,
              scheduleOrWindow: 'Periods 2 & 4 (Thu & Fri)',
              handoverInstructions: 'Deliver guided exercises and collect learner notebooks.',
            },
            {
              id: `tdel-${spec.shortKey}-12s-2`,
              dutyTitle: 'Morning Stream Roll Call',
              delegateTeacherId: t3.id,
              delegateTeacherName: t3.name,
              delegateDepartment: t3.department,
              grade: dutyGrade,
              section: dutySec,
              scheduleOrWindow: '07:45–08:15 Daily',
              handoverInstructions: 'Mark morning register and verify student leave chits.',
            },
          ],
          handoverNotes: 'Answer sheets and attendance register left in Staffroom Pigeonhole 2.',
          emergencyContact: t1.phone || spec.contactPhone,
          issuedBy: spec.adminName,
          createdAt: '2026-11-25T16:15:00Z',
        });
        existingChitIds.add(chitId);
      }
    }

    // Admissions pipeline: guarantee 6 realistic applications per school
    const existingAdmCount = state.admissions.filter((a) => a.tenantId === tenant!.id).length;
    if (existingAdmCount < 5) {
      const stages: AdmissionApplication['stage'][] = [
        'Inquiry',
        'Submitted',
        'Interview',
        'Approved',
        'Enrolled',
        'Submitted',
      ];
      for (let aIdx = 0; aIdx < stages.length; aIdx += 1) {
        const admGrade = grades[(specIdx + aIdx) % grades.length];
        const fName = APPLICANT_FIRST_NAMES[(specIdx * 3 + aIdx) % APPLICANT_FIRST_NAMES.length];
        const sName = APPLICANT_SURNAMES[(specIdx * 5 + aIdx) % APPLICANT_SURNAMES.length];
        const pName = `Guardian ${sName}`;
        const stage = stages[aIdx];
        state.admissions.push({
          id: `adm-${spec.shortKey}-12s-${aIdx + 1}`,
          tenantId: tenant.id,
          applicationCode: `${spec.codePrefix}-ADM-${2610 + aIdx}`,
          studentName: `${fName} ${sName}`,
          dateOfBirth: `${spec.gradeScope === 'senior_school' ? 2010 : 2014}-0${(aIdx % 8) + 1}-14`,
          gender: aIdx % 2 === 0 ? 'Female' : 'Male',
          targetGrade: admGrade,
          assignedSection: streams[aIdx % streams.length],
          guardianName: pName,
          guardianEmail: `${fName.toLowerCase()}.${sName.toLowerCase()}@example.co.ke`,
          guardianPhone: `+254 7${String(20 + ((specIdx + aIdx) % 70)).padStart(2, '0')} ${String(100 + aIdx * 37).padStart(3, '0')} ${String(200 + specIdx * 19).padStart(3, '0')}`,
          previousSchool: 'St. Mary Academy',
          stage,
          checklist: {
            birthCertificate: stage !== 'Inquiry',
            transcripts: stage === 'Interview' || stage === 'Approved' || stage === 'Enrolled',
            medicalClearance: stage === 'Approved' || stage === 'Enrolled',
            guardianId: stage !== 'Inquiry',
            depositPaid: stage === 'Approved' || stage === 'Enrolled',
          },
          notes: `Submitted for ${admGrade} placement at ${spec.name}.`,
          submittedAt: `2026-11-${String(10 + aIdx).padStart(2, '0')}T09:00:00Z`,
          updatedAt: `2026-11-${String(10 + aIdx).padStart(2, '0')}T09:00:00Z`,
        });
      }
    }

    // Assign shuffled Active Students to this school respecting gradeScope & streams
    const activeTarget = studentQuotas[specIdx] || 0;
    const tenantGrades = grades;
    const tenantStreams = streams;
    const cohortCounter = Array.from({ length: tenantGrades.length * tenantStreams.length }, () => 0);

    for (let k = 0; k < activeTarget && studentCursor < activePool.length; k += 1) {
      const stu = activePool[studentCursor++];
      const cohortIdx = k % (tenantGrades.length * tenantStreams.length);
      const gradeIdx = Math.floor(cohortIdx / tenantStreams.length);
      const secIdx = cohortIdx % tenantStreams.length;
      cohortCounter[cohortIdx] += 1;

      const assignedGrade = tenantGrades[gradeIdx];
      const assignedSection = tenantStreams[secIdx];

      stu.tenantId = tenant.id;
      stu.grade = assignedGrade;
      stu.section = assignedSection;
      stu.registeredSubjects = getSubjectsForGrade(tenant, assignedGrade);
      delete stu.parentUserId;

      studentDestinationMap.set(stu.id, { tenant, student: stu });
    }
  });

  // ---------------------------------------------------------------------------
  // 4. Randomly Distribute the Alumni across schools (preserving all 16 alumni)
  // ---------------------------------------------------------------------------
  alumniPool.forEach((alum, aIdx) => {
    const specIdx = aIdx % TWELVE_SCHOOL_SPECS.length;
    const spec = TWELVE_SCHOOL_SPECS[specIdx];
    const tenant = state.tenants.find((t) => t.id === spec.id)!;
    const validGrades = gradesForScope(spec.gradeScope);
    const assignedGrade = validGrades[validGrades.length - 1];
    const assignedSection = streamsForCount(spec.streamCount)[0];

    alum.tenantId = tenant.id;
    alum.grade = assignedGrade;
    alum.section = assignedSection;
    alum.registeredSubjects = getSubjectsForGrade(tenant, assignedGrade);
    delete alum.parentUserId;

    studentDestinationMap.set(alum.id, { tenant, student: alum });
  });

  // ---------------------------------------------------------------------------
  // 5. Remap all Student-Linked Module Records cleanly to Destination Tenant
  // ---------------------------------------------------------------------------
  const primaryTermIdFor = (shortKey: string) => `term-${shortKey}-2026-3`;
  const primaryCycleIdFor = (shortKey: string) => `exm-${shortKey}-2026-t3-mid`;

  for (const inv of state.invoices) {
    const dest = studentDestinationMap.get(inv.studentId);
    if (!dest) continue;
    const spec = specByTenantId.get(dest.tenant.id)!;
    inv.tenantId = dest.tenant.id;
    inv.grade = dest.student.grade;
    inv.termId = primaryTermIdFor(spec.shortKey);
  }

  for (const res of state.examResults) {
    const dest = studentDestinationMap.get(res.studentId);
    if (!dest) continue;
    const spec = specByTenantId.get(dest.tenant.id)!;
    const validSubs = getSubjectsForGrade(dest.tenant, dest.student.grade);
    res.tenantId = dest.tenant.id;
    res.grade = dest.student.grade;
    res.section = dest.student.section;
    res.examCycleId = primaryCycleIdFor(spec.shortKey);
    if (!validSubs.includes(res.subject) && validSubs.length > 0) {
      res.subject = validSubs[0];
    }
    const graded = computeAssessmentGrade(res.score, res.grade);
    res.letterGrade = graded.letterGrade;
    res.gpaPoints = graded.gpaPoints;
  }

  for (const att of state.attendance) {
    const dest = studentDestinationMap.get(att.studentId);
    if (!dest) continue;
    const spec = specByTenantId.get(dest.tenant.id)!;
    att.tenantId = dest.tenant.id;
    att.grade = dest.student.grade;
    att.section = dest.student.section;
    att.termId = primaryTermIdFor(spec.shortKey);
  }

  for (const prog of state.progressiveReports) {
    const dest = studentDestinationMap.get(prog.studentId);
    if (!dest) continue;
    prog.tenantId = dest.tenant.id;
    prog.grade = dest.student.grade;
    prog.section = dest.student.section;
    const validSubs = getSubjectsForGrade(dest.tenant, dest.student.grade);
    if (Array.isArray(prog.subjects) && validSubs.length > 0) {
      const used = new Set<string>();
      prog.subjects = prog.subjects.map((subScore, sIdx) => {
        let nextSubject = subScore.subject;
        if (!validSubs.includes(nextSubject) || used.has(nextSubject)) {
          const available = validSubs.find((cand) => !used.has(cand)) || validSubs[sIdx % validSubs.length];
          nextSubject = available;
        }
        used.add(nextSubject);
        if (typeof subScore.score === 'number' && Number.isFinite(subScore.score)) {
          const graded = computeAssessmentGrade(subScore.score, dest.student.grade);
          return {
            ...subScore,
            subject: nextSubject,
            letterGrade: graded.letterGrade,
            gpaPoints: graded.gpaPoints,
          };
        }
        return {
          ...subScore,
          subject: nextSubject,
        };
      });
    }
    if (typeof prog.meanScore === 'number' && Number.isFinite(prog.meanScore)) {
      prog.meanGrade = computeAssessmentGrade(prog.meanScore, dest.student.grade).letterGrade;
    }
  }

  for (const chit of state.leaveOutChits) {
    const dest = studentDestinationMap.get(chit.studentId);
    if (!dest) continue;
    const spec = specByTenantId.get(dest.tenant.id)!;
    chit.tenantId = dest.tenant.id;
    chit.grade = dest.student.grade;
    chit.termId = primaryTermIdFor(spec.shortKey);
  }

  for (const w of state.feeWaivers) {
    const dest = studentDestinationMap.get(w.studentId);
    if (!dest) continue;
    const spec = specByTenantId.get(dest.tenant.id)!;
    w.tenantId = dest.tenant.id;
    w.grade = dest.student.grade;
    w.termId = primaryTermIdFor(spec.shortKey);
  }

  for (const v of state.independentVotelines) {
    const dest = studentDestinationMap.get(v.studentId);
    if (!dest) continue;
    const spec = specByTenantId.get(dest.tenant.id)!;
    v.tenantId = dest.tenant.id;
    v.grade = dest.student.grade;
    v.termId = primaryTermIdFor(spec.shortKey);
  }

  for (const cn of state.creditNotes) {
    const dest = studentDestinationMap.get(cn.studentId);
    if (!dest) continue;
    cn.tenantId = dest.tenant.id;
  }

  for (const mp of state.mpesaTransactions) {
    if (!mp.studentId) continue;
    const dest = studentDestinationMap.get(mp.studentId);
    if (!dest) continue;
    const spec = specByTenantId.get(dest.tenant.id)!;
    mp.tenantId = dest.tenant.id;
    mp.paybillNumber = spec.paybillNumber;
  }

  // ---------------------------------------------------------------------------
  // 6. Link Parents, Backfill Modules per School (Exams, Invoices, Attendance, Academics, Leave Chits)
  // ---------------------------------------------------------------------------
  const schoolsInvoicesCount = new Map<string, number>();
  const schoolsExamsCount = new Map<string, number>();
  const schoolsAttCount = new Map<string, number>();
  const schoolsChitsCount = new Map<string, number>();
  const schoolsMpesaCount = new Map<string, number>();
  const schoolsVotelineCount = new Map<string, number>();
  const schoolsWaiverCount = new Map<string, number>();
  const schoolsCreditCount = new Map<string, number>();

  for (const inv of state.invoices) {
    schoolsInvoicesCount.set(inv.tenantId, (schoolsInvoicesCount.get(inv.tenantId) || 0) + 1);
  }
  for (const res of state.examResults) {
    schoolsExamsCount.set(res.tenantId, (schoolsExamsCount.get(res.tenantId) || 0) + 1);
  }
  for (const att of state.attendance) {
    schoolsAttCount.set(att.tenantId, (schoolsAttCount.get(att.tenantId) || 0) + 1);
  }
  for (const chit of state.leaveOutChits) {
    schoolsChitsCount.set(chit.tenantId, (schoolsChitsCount.get(chit.tenantId) || 0) + 1);
  }
  for (const mp of state.mpesaTransactions) {
    schoolsMpesaCount.set(mp.tenantId, (schoolsMpesaCount.get(mp.tenantId) || 0) + 1);
  }
  for (const vl of state.independentVotelines) {
    schoolsVotelineCount.set(vl.tenantId, (schoolsVotelineCount.get(vl.tenantId) || 0) + 1);
  }
  for (const wv of state.feeWaivers) {
    schoolsWaiverCount.set(wv.tenantId, (schoolsWaiverCount.get(wv.tenantId) || 0) + 1);
  }
  for (const cn of state.creditNotes) {
    schoolsCreditCount.set(cn.tenantId, (schoolsCreditCount.get(cn.tenantId) || 0) + 1);
  }

  for (const spec of TWELVE_SCHOOL_SPECS) {
    const tenant = state.tenants.find((t) => t.id === spec.id)!;
    const tenantActive = state.students.filter(
      (s) => s.tenantId === tenant.id && !s.deleted && (s.status === 'Active' || s.status === 'On Leave')
    );

    // Link 2 children to the school's Parent account
    const parentUserId = `usr-${spec.shortKey}-parent`;
    const preferredGrades =
      spec.gradeScope === 'senior_school' ? ['Grade 10', 'Grade 12'] : ['Grade 4', 'Grade 7'];
    const child1 =
      tenantActive.find((s) => s.grade === preferredGrades[0] && s.section === 'A') ||
      tenantActive[0];
    const child2 =
      tenantActive.find((s) => s.id !== child1?.id && s.grade === preferredGrades[1] && s.section === 'A') ||
      tenantActive.find((s) => s.id !== child1?.id);
    if (child1) child1.parentUserId = parentUserId;
    if (child2) child2.parentUserId = parentUserId;

    // Generate Academics (Schemes, Lesson Plans, Records of Work, Lesson Notes)
    const academicsBuilt = buildDefaultAcademicsForTenant(tenant, {
      maxTeachers: Math.min(24, tenant.teachers.length),
      timetable: state.timetable,
    });
    tenant.academicSubmissionConfig = academicsBuilt.config;
    state.schemesOfWork.push(...academicsBuilt.schemesOfWork);
    state.lessonPlans.push(...academicsBuilt.lessonPlans);
    state.recordsOfWork.push(...academicsBuilt.recordsOfWork);
    state.lessonNotes.push(...academicsBuilt.lessonNotes);

    // Guarantee at least one Approved + parentVisible=true Scheme, LessonPlan, and RecordOfWork
    // matching child1's exact grade, section & registered subjects (required for Parent Academics view & tests!)
    if (child1) {
      const childSubs = getSubjectsForGrade(tenant, child1.grade);
      const targetSubject = childSubs[0] || tenant.subjects[0] || 'Mathematics';
      const matchingTeacher =
        tenant.teachers.find((tc) =>
          tc.assignedClasses?.some(
            (c) => c.grade === child1.grade && c.section === child1.section && c.subject === targetSubject
          )
        ) || tenant.teachers[0];
      if (matchingTeacher) {
        const hasVisibleScheme = state.schemesOfWork.some(
          (s) =>
            s.tenantId === tenant.id &&
            s.status === 'Approved' &&
            s.parentVisible === true &&
            s.grade === child1.grade &&
            s.section === child1.section
        );
        if (!hasVisibleScheme) {
          const wks = buildWeeksFromSubjectTemplate(targetSubject, 8);
          const sowId = `sow-${spec.shortKey}-parent-vis-1`;
          const lpId = `lp-${spec.shortKey}-parent-vis-1`;
          const rowId = `row-${spec.shortKey}-parent-vis-1`;
          const termLabel = tenant.currentTerm || 'Term 3';
          const acadYr = tenant.academicYear || '2026–2027';

          state.schemesOfWork.push({
            id: sowId,
            tenantId: tenant.id,
            academicYear: acadYr,
            term: termLabel,
            grade: child1.grade,
            section: child1.section,
            subject: targetSubject,
            teacherId: matchingTeacher.id,
            teacherName: matchingTeacher.name,
            title: `${child1.grade} ${child1.section} ${targetSubject} — ${termLabel} Scheme of Work`,
            referenceBook: `KICD ${targetSubject} Coursebook`,
            weeksCount: wks.length,
            weeks: wks,
            status: 'Approved',
            parentVisible: true,
            parentSummary: `${termLabel} curriculum roadmap for ${targetSubject} with formative weekly checkpoints.`,
            dueDate: academicsBuilt.config.schemeDueDate,
            submittedAt: '2026-09-04T09:00:00Z',
            reviewedByName: spec.adminName,
            reviewedAt: '2026-09-06T11:00:00Z',
            reviewFeedback: 'Approved and released for parent curriculum overview.',
            createdAt: '2026-09-02T08:00:00Z',
            updatedAt: '2026-09-06T11:00:00Z',
          });

          const currentWkNum = academicsBuilt.config.currentWeekNumber || 10;
          state.lessonPlans.push({
            id: lpId,
            tenantId: tenant.id,
            schemeOfWorkId: sowId,
            academicYear: acadYr,
            term: termLabel,
            weekNumber: currentWkNum,
            lessonDate: '2026-11-18',
            periodNumber: 2,
            durationMinutes: 40,
            grade: child1.grade,
            section: child1.section,
            subject: targetSubject,
            teacherId: matchingTeacher.id,
            teacherName: matchingTeacher.name,
            strand: wks[0].strand,
            subStrand: wks[0].subStrand,
            lessonTitle: `${targetSubject}: ${wks[0].subStrand}`,
            learningOutcomes: wks[0].learningOutcomes,
            learningResources: wks[0].resources,
            introductionActivity: `Review inquiry prompt: ${wks[0].keyInquiryQuestion}`,
            lessonDevelopment: `Guided practice on ${wks[0].learningActivities}`,
            conclusionActivity: `${wks[0].assessmentMethod} recap.`,
            extendedHomework: 'Complete guided practice questions 1–4 with parent check.',
            teacherReflection: 'Learners participated actively in group activities.',
            status: 'Approved',
            parentVisible: true,
            dueDate: '2026-11-15',
            submittedAt: '2026-11-14T15:00:00Z',
            reviewedByName: spec.adminName,
            reviewedAt: '2026-11-15T09:00:00Z',
            reviewFeedback: 'Clear lesson structure; approved.',
            createdAt: '2026-11-13T10:00:00Z',
            updatedAt: '2026-11-15T09:00:00Z',
          });

          state.recordsOfWork.push({
            id: rowId,
            tenantId: tenant.id,
            schemeOfWorkId: sowId,
            lessonPlanId: lpId,
            academicYear: acadYr,
            term: termLabel,
            weekNumber: Math.max(1, currentWkNum - 1),
            dateCovered: '2026-11-12',
            grade: child1.grade,
            section: child1.section,
            subject: targetSubject,
            teacherId: matchingTeacher.id,
            teacherName: matchingTeacher.name,
            strand: wks[0].strand,
            subStrand: wks[0].subStrand,
            workCovered: `Completed ${wks[0].subStrand} practical class exercises.`,
            lessonsTaughtCount: 4,
            lessonsPlannedCount: 4,
            learnerMastery: 'Meeting Expectations',
            coverageStatus: 'Completed',
            challengesAndRemediation: 'Scheduled quick recap for two learners.',
            remarks: 'On schedule.',
            parentSummary: `Covered ${wks[0].strand} (${wks[0].subStrand}) with class exercises.`,
            status: 'Approved',
            parentVisible: true,
            dueDate: '2026-11-13',
            submittedAt: '2026-11-13T15:00:00Z',
            reviewedByName: spec.adminName,
            reviewedAt: '2026-11-14T09:00:00Z',
            reviewFeedback: 'Verified against Scheme of Work.',
            createdAt: '2026-11-13T14:00:00Z',
            updatedAt: '2026-11-14T09:00:00Z',
          });
        }
      }
    }

    // Teacher Lesson Attendance
    state.teacherLessonAttendance.push(
      ...buildDefaultTeacherLessonAttendanceForTenant(tenant, state.timetable)
    );

    // Ensure Progressive Reports exist for parent-linked children & sample learners
    const existingProgStudentIds = new Set(
      state.progressiveReports
        .filter((p) => p.tenantId === tenant.id)
        .map((p) => p.studentId)
    );
    const needProgStudents = tenantActive.filter(
      (s) => s.parentUserId === parentUserId && !existingProgStudentIds.has(s.id)
    );
    if (needProgStudents.length > 0 || !state.progressiveReports.some((p) => p.tenantId === tenant.id)) {
      const existingProgIds = new Set(state.progressiveReports.map((p) => p.id));
      const builtProg = buildDefaultProgressiveReportsForTenant(tenant, tenantActive);
      for (const p of builtProg) {
        if (!existingProgIds.has(p.id)) {
          state.progressiveReports.push(p);
          existingProgIds.add(p.id);
        }
      }
    }

    // Backfill Exams if school ended up with fewer than 12 results
    if ((schoolsExamsCount.get(tenant.id) || 0) < 12) {
      const sampleStus = tenantActive.slice(0, 8);
      const cycleId = primaryCycleIdFor(spec.shortKey);
      sampleStus.forEach((stu, sIdx) => {
        const subs = getSubjectsForGrade(tenant, stu.grade).slice(0, 4);
        subs.forEach((sub, subIdx) => {
          const score = 62 + ((sIdx * 7 + subIdx * 5) % 34);
          const graded = computeAssessmentGrade(score, stu.grade);
          state.examResults.push({
            id: `res-${spec.shortKey}-12s-${sIdx}-${subIdx}`,
            tenantId: tenant.id,
            examCycleId: cycleId,
            studentId: stu.id,
            studentName: stu.fullName,
            studentCode: stu.studentCode,
            grade: stu.grade,
            section: stu.section,
            subject: sub,
            score,
            maxScore: 100,
            letterGrade: graded.letterGrade,
            gpaPoints: graded.gpaPoints,
            remarks: score >= 75 ? 'Exceeding expectations' : 'Meeting curriculum target',
            updatedAt: '2026-10-18T11:00:00Z',
          });
        });
      });
    }

    // Backfill Fee Invoices if needed (and ensure child1 / child2 have invoices)
    if ((schoolsInvoicesCount.get(tenant.id) || 0) < 10) {
      const termId = primaryTermIdFor(spec.shortKey);
      tenantActive.slice(0, 12).forEach((stu, idx) => {
        const cfg = FEE_BY_GRADE[stu.grade] || { tuition: 25000, lab: 2000, ict: 2000, act: 3500 };
        const total = cfg.tuition + cfg.lab + cfg.ict + cfg.act;
        const paid = idx % 3 === 0 ? total : Math.round(total * 0.65);
        const invNum = `${spec.codePrefix}-INV-${26000 + idx + 1}`;
        state.invoices.push({
          id: `inv-${spec.shortKey}-12s-${idx + 1}`,
          tenantId: tenant.id,
          termId,
          invoiceNumber: invNum,
          studentId: stu.id,
          studentName: stu.fullName,
          studentCode: stu.studentCode,
          grade: stu.grade,
          term: 'Term 3',
          totalAmount: total,
          paidAmount: paid,
          balance: Math.max(0, total - paid),
          status: paid >= total ? 'Paid' : 'Partial',
          dueDate: '2026-10-15',
          payments: [
            {
              id: `pay-${spec.shortKey}-12s-${idx + 1}`,
              receiptNumber: `${spec.codePrefix}-RCT-${500 + idx}`,
              amount: paid,
              method: 'Mobile Money',
              reference: `UJM${spec.codePrefix}${100 + idx}`,
              paidAt: '2026-09-14',
              recordedBy: spec.bursarName,
            },
          ],
          createdAt: '2026-09-02T08:00:00Z',
        });
      });
    }

    // Ensure M-Pesa C2B log, Credit Note, Fee Waiver, and Independent Voteline per school
    const sampleStu = child1 || tenantActive[0];
    if (sampleStu) {
      const sampleInv = state.invoices.find((i) => i.tenantId === tenant.id && i.studentId === sampleStu.id)
        || state.invoices.find((i) => i.tenantId === tenant.id);

      if ((schoolsMpesaCount.get(tenant.id) || 0) === 0) {
        state.mpesaTransactions.push({
          id: `mpesa-${spec.shortKey}-12s-1`,
          tenantId: tenant.id,
          paybillNumber: spec.paybillNumber,
          mpesaReceipt: `UJM${spec.codePrefix}901`,
          msisdn: '254712345678',
          accountReference: sampleStu.studentCode,
          amount: 22000,
          studentId: sampleStu.id,
          studentName: sampleStu.fullName,
          invoiceNumber: sampleInv?.invoiceNumber,
          status: 'Settled',
          channel: 'Daraja C2B Webhook',
          note: `Routed via Paybill ${spec.paybillNumber} to ${spec.name}`,
          receivedAt: '2026-11-10T09:15:00Z',
        });
      }

      if ((schoolsVotelineCount.get(tenant.id) || 0) === 0 && sampleInv) {
        state.independentVotelines.push({
          id: `ivl-${spec.shortKey}-12s-1`,
          tenantId: tenant.id,
          termId: primaryTermIdFor(spec.shortKey),
          studentId: sampleStu.id,
          studentName: sampleStu.fullName,
          studentCode: sampleStu.studentCode,
          grade: sampleStu.grade,
          invoiceId: sampleInv.id,
          invoiceNumber: sampleInv.invoiceNumber,
          term: 'Term 3',
          name: 'Academic Excursion & Fieldwork Levy',
          amount: 3500,
          paidAmount: 0,
          balance: 3500,
          status: 'Pending',
          note: `${spec.location} Term 3 science & humanities field study`,
          payments: [],
          recordedBy: spec.bursarName,
          createdAt: '2026-09-12T08:00:00Z',
        });
      }

      if ((schoolsWaiverCount.get(tenant.id) || 0) === 0 && sampleInv) {
        state.feeWaivers.push({
          id: `wv-${spec.shortKey}-12s-1`,
          tenantId: tenant.id,
          termId: primaryTermIdFor(spec.shortKey),
          studentId: sampleStu.id,
          studentName: sampleStu.fullName,
          studentCode: sampleStu.studentCode,
          grade: sampleStu.grade,
          invoiceId: sampleInv.id,
          invoiceNumber: sampleInv.invoiceNumber,
          term: 'Term 3',
          kind: 'Bursary',
          mode: 'Fixed',
          value: 5000,
          discountAmount: 5000,
          reason: 'County Education Bursary Partial Grant',
          approvedBy: spec.adminName,
          createdAt: '2026-10-03T09:00:00Z',
        });
      }

      if ((schoolsCreditCount.get(tenant.id) || 0) === 0 && sampleInv) {
        state.creditNotes.push({
          id: `cn-${spec.shortKey}-12s-1`,
          creditNoteNumber: `${spec.codePrefix}-CN-001`,
          tenantId: tenant.id,
          invoiceId: sampleInv.id,
          invoiceNumber: sampleInv.invoiceNumber,
          studentId: sampleStu.id,
          studentName: sampleStu.fullName,
          studentCode: sampleStu.studentCode,
          amount: 1500,
          reason: 'Lab deposit adjustment',
          createdBy: spec.bursarName,
          createdAt: '2026-10-08T10:00:00Z',
        });
      }
    }

    // Backfill Attendance & Leave-Out Chits if sparse
    if ((schoolsAttCount.get(tenant.id) || 0) < 10) {
      const termId = primaryTermIdFor(spec.shortKey);
      const leadTeacherName = tenant.teachers[0]?.name || spec.teacher1Name;
      tenantActive.slice(0, 12).forEach((stu, idx) => {
        state.attendance.push({
          id: `att-${spec.shortKey}-12s-${idx + 1}`,
          tenantId: tenant.id,
          termId,
          date: '2026-11-24',
          studentId: stu.id,
          studentName: stu.fullName,
          studentCode: stu.studentCode,
          grade: stu.grade,
          section: stu.section,
          status: idx === 11 ? 'Late' : 'Present',
          remarks: idx === 11 ? 'Arrived 10 minutes after assembly' : 'Present for morning roll call',
          recordedBy: leadTeacherName,
          updatedAt: '2026-11-24T08:15:00Z',
        });
      });
    }

    if ((schoolsChitsCount.get(tenant.id) || 0) === 0 && tenantActive[0]) {
      const stu = tenantActive[0];
      state.leaveOutChits.push({
        id: `loc-${spec.shortKey}-12s-1`,
        tenantId: tenant.id,
        termId: primaryTermIdFor(spec.shortKey),
        studentId: stu.id,
        studentName: stu.fullName,
        studentCode: stu.studentCode,
        grade: stu.grade,
        section: stu.section,
        startDate: '2026-11-24',
        days: 2,
        endDate: '2026-11-25',
        reason: `Medical check-up with guardian consent (${stu.guardianPhone})`,
        issuedBy: spec.adminName,
        createdAt: '2026-11-23T14:00:00Z',
      });
    }

    // Update monotonic counters above current tenant totals
    const invCount = state.invoices.filter((i) => i.tenantId === tenant.id).length;
    const admCount = state.admissions.filter((a) => a.tenantId === tenant.id).length;
    const expCount = state.expenses.filter((e) => e.tenantId === tenant.id).length;
    const cnCount = state.creditNotes.filter((c) => c.tenantId === tenant.id).length;

    state.studentCounters![tenant.id] = Math.max(
      state.studentCounters![tenant.id] || 0,
      260000 + tenantActive.length + 20
    );
    state.invoiceCounters![tenant.id] = Math.max(state.invoiceCounters![tenant.id] || 0, invCount + 20);
    state.receiptCounters![tenant.id] = Math.max(state.receiptCounters![tenant.id] || 0, invCount + 20);
    state.admissionCounters![tenant.id] = Math.max(state.admissionCounters![tenant.id] || 0, admCount + 200);
    state.voucherCounters![tenant.id] = Math.max(state.voucherCounters![tenant.id] || 0, 202620 + expCount);
    state.creditNoteCounters![tenant.id] = Math.max(state.creditNoteCounters![tenant.id] || 0, cnCount + 10);
  }

  return { changed: true, credentials };
}
