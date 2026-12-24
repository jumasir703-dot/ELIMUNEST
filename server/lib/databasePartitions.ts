import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import type {
  AcademicTerm,
  AcademicYear,
  AdminAuditEntry,
  AdmissionApplication,
  Announcement,
  ApprovalSignOffRecord,
  AttendanceRecord,
  BudgetAllocation,
  CreditNoteRecord,
  DirectMessage,
  EtimsVerificationRecord,
  ExamCycle,
  ExamResult,
  FeeInvoice,
  FeeStructure,
  FeeWaiverRecord,
  FinanceAuditEntry,
  FsAccrualItem,
  FsApprovalRecord,
  FsDepreciationItem,
  FsFeeArrearsItem,
  FsFinancialYear,
  FsFundAccount,
  FsInventoryItem,
  FsNoteItem,
  FsOtherPayableItem,
  FsTrialBalanceLine,
  GroupAuditEntry,
  IndependentVotelineItem,
  LearnerProgressiveEntry,
  LeaveOutChit,
  LessonNote,
  LessonPlan,
  LifecycleAuditEntry,
  MpesaTransactionLog,
  NotificationItem,
  PayrollEntry,
  PayrollStatutoryRateSchedule,
  ReconciliationLine,
  RecordOfWork,
  SchemeOfWork,
  SchoolExpense,
  SchoolGroup,
  StaffAttendanceRecord,
  Student,
  TeacherLeaveOutChit,
  TeacherLessonAttendanceRecord,
  Tenant,
  TimetableSlot,
  WhatsAppDispatchRecord,
} from '../../src/shared/types.ts';
import type { DatabaseState, StoredTenantUser } from '../seed.ts';

export const SNAPSHOT_FORMAT_VERSION = 2;
export const KV_CHUNK_MAX_CHARS = 580_000;

export interface TenantScopedCollections {
  users: StoredTenantUser[];
  academicYears: AcademicYear[];
  academicTerms: AcademicTerm[];
  mpesaTransactions: MpesaTransactionLog[];
  students: Student[];
  admissions: AdmissionApplication[];
  timetable: TimetableSlot[];
  attendance: AttendanceRecord[];
  staffAttendance: StaffAttendanceRecord[];
  teacherLessonAttendance: TeacherLessonAttendanceRecord[];
  leaveOutChits: LeaveOutChit[];
  teacherLeaveOutChits: TeacherLeaveOutChit[];
  examCycles: ExamCycle[];
  examResults: ExamResult[];
  progressiveReports: LearnerProgressiveEntry[];
  feeStructures: FeeStructure[];
  invoices: FeeInvoice[];
  creditNotes: CreditNoteRecord[];
  feeWaivers: FeeWaiverRecord[];
  independentVotelines: IndependentVotelineItem[];
  expenses: SchoolExpense[];
  etimsChecks: EtimsVerificationRecord[];
  reconciliationLines: ReconciliationLine[];
  payrollEntries: PayrollEntry[];
  budgets: BudgetAllocation[];
  approvalRecords: ApprovalSignOffRecord[];
  financeAuditLogs: FinanceAuditEntry[];
  fsFinancialYears: FsFinancialYear[];
  fsFundAccounts: FsFundAccount[];
  fsTrialBalanceLines: FsTrialBalanceLine[];
  fsDepreciationItems: FsDepreciationItem[];
  fsFeeArrears: FsFeeArrearsItem[];
  fsOtherPayables: FsOtherPayableItem[];
  fsAccruals: FsAccrualItem[];
  fsInventoryItems: FsInventoryItem[];
  fsNotes: FsNoteItem[];
  fsApprovals: FsApprovalRecord[];
  announcements: Announcement[];
  messages: DirectMessage[];
  whatsappDispatches: WhatsAppDispatchRecord[];
  notifications: NotificationItem[];
  schemesOfWork: SchemeOfWork[];
  lessonPlans: LessonPlan[];
  recordsOfWork: RecordOfWork[];
  lessonNotes: LessonNote[];
  adminAuditLogs: AdminAuditEntry[];
  lifecycleAuditLogs: LifecycleAuditEntry[];
}

export interface PlatformPartitionSlice extends TenantScopedCollections {
  formatVersion: number;
  statutoryRateSchedules: PayrollStatutoryRateSchedule[];
  mpesaWebhookHashes: Record<string, string>;
  receiptCounters: Record<string, number>;
  studentCounters: Record<string, number>;
  invoiceCounters: Record<string, number>;
  admissionCounters: Record<string, number>;
  voucherCounters: Record<string, number>;
  creditNoteCounters: Record<string, number>;
  schoolGroups?: SchoolGroup[];
  groupAuditLogs?: GroupAuditEntry[];
}

export interface TenantPartitionSlice extends TenantScopedCollections {
  formatVersion: number;
  tenant: Tenant;
  mpesaWebhookHash?: string;
  receiptCounter?: number;
  studentCounter?: number;
  invoiceCounter?: number;
  admissionCounter?: number;
  voucherCounter?: number;
  creditNoteCounter?: number;
}

export interface TenantSnapshotEntry {
  id: string;
  name: string;
  slug: string;
  status: string;
  file: string;
  sha256: string;
  uncompressedBytes: number;
  compressedBytes: number;
  counts: {
    users: number;
    students: number;
    teachers: number;
    invoices: number;
    examResults: number;
    timetable: number;
    payrollEntries: number;
  };
}

export interface SnapshotManifest {
  formatVersion: number;
  exportedAt: string;
  platformFile: string;
  platformSha256: string;
  platformCompressedBytes: number;
  tenantCount: number;
  tenants: TenantSnapshotEntry[];
}

export interface PortableTenantBackup {
  kind: 'elimunest-tenant-snapshot';
  formatVersion: number;
  exportedAt: string;
  fileName: string;
  tenantPartition: TenantPartitionSlice;
}

const TENANT_COLLECTION_KEYS: readonly (keyof TenantScopedCollections)[] = [
  'users',
  'academicYears',
  'academicTerms',
  'mpesaTransactions',
  'students',
  'admissions',
  'timetable',
  'attendance',
  'staffAttendance',
  'teacherLessonAttendance',
  'leaveOutChits',
  'teacherLeaveOutChits',
  'examCycles',
  'examResults',
  'progressiveReports',
  'feeStructures',
  'invoices',
  'creditNotes',
  'feeWaivers',
  'independentVotelines',
  'expenses',
  'etimsChecks',
  'reconciliationLines',
  'payrollEntries',
  'budgets',
  'approvalRecords',
  'financeAuditLogs',
  'fsFinancialYears',
  'fsFundAccounts',
  'fsTrialBalanceLines',
  'fsDepreciationItems',
  'fsFeeArrears',
  'fsOtherPayables',
  'fsAccruals',
  'fsInventoryItems',
  'fsNotes',
  'fsApprovals',
  'announcements',
  'messages',
  'whatsappDispatches',
  'notifications',
  'schemesOfWork',
  'lessonPlans',
  'recordsOfWork',
  'lessonNotes',
  'adminAuditLogs',
  'lifecycleAuditLogs',
];

function createEmptyCollections(): TenantScopedCollections {
  return {
    users: [],
    academicYears: [],
    academicTerms: [],
    mpesaTransactions: [],
    students: [],
    admissions: [],
    timetable: [],
    attendance: [],
    staffAttendance: [],
    teacherLessonAttendance: [],
    leaveOutChits: [],
    teacherLeaveOutChits: [],
    examCycles: [],
    examResults: [],
    progressiveReports: [],
    feeStructures: [],
    invoices: [],
    creditNotes: [],
    feeWaivers: [],
    independentVotelines: [],
    expenses: [],
    etimsChecks: [],
    reconciliationLines: [],
    payrollEntries: [],
    budgets: [],
    approvalRecords: [],
    financeAuditLogs: [],
    fsFinancialYears: [],
    fsFundAccounts: [],
    fsTrialBalanceLines: [],
    fsDepreciationItems: [],
    fsFeeArrears: [],
    fsOtherPayables: [],
    fsAccruals: [],
    fsInventoryItems: [],
    fsNotes: [],
    fsApprovals: [],
    announcements: [],
    messages: [],
    whatsappDispatches: [],
    notifications: [],
    schemesOfWork: [],
    lessonPlans: [],
    recordsOfWork: [],
    lessonNotes: [],
    adminAuditLogs: [],
    lifecycleAuditLogs: [],
  };
}

export function sanitizeTenantFileKey(tenantId: string): string {
  const clean = tenantId.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '_');
  return clean || 'tenant';
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function partitionDatabaseState(state: DatabaseState): {
  platform: PlatformPartitionSlice;
  tenants: Map<string, TenantPartitionSlice>;
} {
  const tenants = new Map<string, TenantPartitionSlice>();
  const tenantIdSet = new Set<string>();

  for (const tenant of state.tenants || []) {
    if (!tenant?.id) continue;
    tenantIdSet.add(tenant.id);
    const slice: TenantPartitionSlice = {
      formatVersion: SNAPSHOT_FORMAT_VERSION,
      tenant,
      ...createEmptyCollections(),
    };
    if (state.mpesaWebhookHashes && state.mpesaWebhookHashes[tenant.id] !== undefined) {
      slice.mpesaWebhookHash = state.mpesaWebhookHashes[tenant.id];
    }
    if (state.receiptCounters && state.receiptCounters[tenant.id] !== undefined) {
      slice.receiptCounter = state.receiptCounters[tenant.id];
    }
    if (state.studentCounters && state.studentCounters[tenant.id] !== undefined) {
      slice.studentCounter = state.studentCounters[tenant.id];
    }
    if (state.invoiceCounters && state.invoiceCounters[tenant.id] !== undefined) {
      slice.invoiceCounter = state.invoiceCounters[tenant.id];
    }
    if (state.admissionCounters && state.admissionCounters[tenant.id] !== undefined) {
      slice.admissionCounter = state.admissionCounters[tenant.id];
    }
    if (state.voucherCounters && state.voucherCounters[tenant.id] !== undefined) {
      slice.voucherCounter = state.voucherCounters[tenant.id];
    }
    if (state.creditNoteCounters && state.creditNoteCounters[tenant.id] !== undefined) {
      slice.creditNoteCounter = state.creditNoteCounters[tenant.id];
    }
    tenants.set(tenant.id, slice);
  }

  const platform: PlatformPartitionSlice = {
    formatVersion: SNAPSHOT_FORMAT_VERSION,
    statutoryRateSchedules: Array.isArray(state.statutoryRateSchedules)
      ? state.statutoryRateSchedules
      : [],
    mpesaWebhookHashes: {},
    receiptCounters: {},
    studentCounters: {},
    invoiceCounters: {},
    admissionCounters: {},
    voucherCounters: {},
    creditNoteCounters: {},
    schoolGroups: Array.isArray(state.schoolGroups) ? state.schoolGroups : [],
    groupAuditLogs: Array.isArray(state.groupAuditLogs) ? state.groupAuditLogs : [],
    ...createEmptyCollections(),
  };

  for (const [k, v] of Object.entries(state.mpesaWebhookHashes || {})) {
    if (!tenantIdSet.has(k)) platform.mpesaWebhookHashes[k] = v;
  }
  for (const [k, v] of Object.entries(state.receiptCounters || {})) {
    if (!tenantIdSet.has(k)) platform.receiptCounters[k] = v;
  }
  for (const [k, v] of Object.entries(state.studentCounters || {})) {
    if (!tenantIdSet.has(k)) platform.studentCounters[k] = v;
  }
  for (const [k, v] of Object.entries(state.invoiceCounters || {})) {
    if (!tenantIdSet.has(k)) platform.invoiceCounters[k] = v;
  }
  for (const [k, v] of Object.entries(state.admissionCounters || {})) {
    if (!tenantIdSet.has(k)) platform.admissionCounters[k] = v;
  }
  for (const [k, v] of Object.entries(state.voucherCounters || {})) {
    if (!tenantIdSet.has(k)) platform.voucherCounters[k] = v;
  }
  for (const [k, v] of Object.entries(state.creditNoteCounters || {})) {
    if (!tenantIdSet.has(k)) platform.creditNoteCounters[k] = v;
  }

  for (const key of TENANT_COLLECTION_KEYS) {
    const sourceList = (state as unknown as Record<string, unknown>)[key];
    if (!Array.isArray(sourceList)) continue;
    const platformArr = platform[key] as unknown[];
    for (const item of sourceList) {
      const tid =
        item && typeof item === 'object' && typeof (item as { tenantId?: unknown }).tenantId === 'string'
          ? (item as { tenantId: string }).tenantId
          : '';
      const targetSlice = tid ? tenants.get(tid) : undefined;
      if (targetSlice) {
        (targetSlice[key] as unknown[]).push(item);
      } else {
        platformArr.push(item);
      }
    }
  }

  return { platform, tenants };
}

export function reassembleDatabaseState(
  platform: PlatformPartitionSlice,
  tenantSlices: Iterable<TenantPartitionSlice>
): DatabaseState {
  const result: DatabaseState = {
    tenants: [],
    users: [...(platform.users || [])],
    academicYears: [...(platform.academicYears || [])],
    academicTerms: [...(platform.academicTerms || [])],
    mpesaWebhookHashes: { ...(platform.mpesaWebhookHashes || {}) },
    mpesaTransactions: [...(platform.mpesaTransactions || [])],
    students: [...(platform.students || [])],
    admissions: [...(platform.admissions || [])],
    timetable: [...(platform.timetable || [])],
    attendance: [...(platform.attendance || [])],
    staffAttendance: [...(platform.staffAttendance || [])],
    teacherLessonAttendance: [...(platform.teacherLessonAttendance || [])],
    leaveOutChits: [...(platform.leaveOutChits || [])],
    teacherLeaveOutChits: [...(platform.teacherLeaveOutChits || [])],
    examCycles: [...(platform.examCycles || [])],
    examResults: [...(platform.examResults || [])],
    progressiveReports: [...(platform.progressiveReports || [])],
    feeStructures: [...(platform.feeStructures || [])],
    invoices: [...(platform.invoices || [])],
    creditNotes: [...(platform.creditNotes || [])],
    feeWaivers: [...(platform.feeWaivers || [])],
    independentVotelines: [...(platform.independentVotelines || [])],
    expenses: [...(platform.expenses || [])],
    etimsChecks: [...(platform.etimsChecks || [])],
    reconciliationLines: [...(platform.reconciliationLines || [])],
    payrollEntries: [...(platform.payrollEntries || [])],
    budgets: [...(platform.budgets || [])],
    approvalRecords: [...(platform.approvalRecords || [])],
    financeAuditLogs: [...(platform.financeAuditLogs || [])],
    fsFinancialYears: [...(platform.fsFinancialYears || [])],
    fsFundAccounts: [...(platform.fsFundAccounts || [])],
    fsTrialBalanceLines: [...(platform.fsTrialBalanceLines || [])],
    fsDepreciationItems: [...(platform.fsDepreciationItems || [])],
    fsFeeArrears: [...(platform.fsFeeArrears || [])],
    fsOtherPayables: [...(platform.fsOtherPayables || [])],
    fsAccruals: [...(platform.fsAccruals || [])],
    fsInventoryItems: [...(platform.fsInventoryItems || [])],
    fsNotes: [...(platform.fsNotes || [])],
    fsApprovals: [...(platform.fsApprovals || [])],
    statutoryRateSchedules: [...(platform.statutoryRateSchedules || [])],
    receiptCounters: { ...(platform.receiptCounters || {}) },
    studentCounters: { ...(platform.studentCounters || {}) },
    invoiceCounters: { ...(platform.invoiceCounters || {}) },
    admissionCounters: { ...(platform.admissionCounters || {}) },
    voucherCounters: { ...(platform.voucherCounters || {}) },
    creditNoteCounters: { ...(platform.creditNoteCounters || {}) },
    announcements: [...(platform.announcements || [])],
    messages: [...(platform.messages || [])],
    whatsappDispatches: [...(platform.whatsappDispatches || [])],
    notifications: [...(platform.notifications || [])],
    schemesOfWork: [...(platform.schemesOfWork || [])],
    lessonPlans: [...(platform.lessonPlans || [])],
    recordsOfWork: [...(platform.recordsOfWork || [])],
    lessonNotes: [...(platform.lessonNotes || [])],
    adminAuditLogs: [...(platform.adminAuditLogs || [])],
    lifecycleAuditLogs: [...(platform.lifecycleAuditLogs || [])],
    schoolGroups: [...(platform.schoolGroups || [])],
    groupAuditLogs: [...(platform.groupAuditLogs || [])],
  };

  for (const slice of tenantSlices) {
    if (!slice?.tenant?.id) continue;
    const tid = slice.tenant.id;
    result.tenants.push(slice.tenant);

    if (slice.mpesaWebhookHash !== undefined) {
      result.mpesaWebhookHashes![tid] = slice.mpesaWebhookHash;
    }
    if (slice.receiptCounter !== undefined) result.receiptCounters![tid] = slice.receiptCounter;
    if (slice.studentCounter !== undefined) result.studentCounters![tid] = slice.studentCounter;
    if (slice.invoiceCounter !== undefined) result.invoiceCounters![tid] = slice.invoiceCounter;
    if (slice.admissionCounter !== undefined) result.admissionCounters![tid] = slice.admissionCounter;
    if (slice.voucherCounter !== undefined) result.voucherCounters![tid] = slice.voucherCounter;
    if (slice.creditNoteCounter !== undefined) result.creditNoteCounters![tid] = slice.creditNoteCounter;

    for (const key of TENANT_COLLECTION_KEYS) {
      const items = slice[key];
      if (!Array.isArray(items) || items.length === 0) continue;
      const dest = (result as unknown as Record<string, unknown[]>)[key];
      if (Array.isArray(dest)) {
        for (const item of items) {
          dest.push(item);
        }
      }
    }
  }

  return result;
}

export function mergeTenantPartitionIntoState(
  currentState: DatabaseState,
  slice: TenantPartitionSlice
): DatabaseState {
  const cloned = JSON.parse(JSON.stringify(currentState)) as DatabaseState;
  const tid = slice.tenant.id;

  const existingTenantIdx = cloned.tenants.findIndex((t) => t.id === tid);
  if (existingTenantIdx >= 0) {
    cloned.tenants[existingTenantIdx] = JSON.parse(JSON.stringify(slice.tenant)) as Tenant;
  } else {
    cloned.tenants.push(JSON.parse(JSON.stringify(slice.tenant)) as Tenant);
  }

  cloned.mpesaWebhookHashes ??= {};
  cloned.receiptCounters ??= {};
  cloned.studentCounters ??= {};
  cloned.invoiceCounters ??= {};
  cloned.admissionCounters ??= {};
  cloned.voucherCounters ??= {};
  cloned.creditNoteCounters ??= {};

  if (slice.mpesaWebhookHash !== undefined) cloned.mpesaWebhookHashes[tid] = slice.mpesaWebhookHash;
  if (slice.receiptCounter !== undefined) cloned.receiptCounters[tid] = slice.receiptCounter;
  if (slice.studentCounter !== undefined) cloned.studentCounters[tid] = slice.studentCounter;
  if (slice.invoiceCounter !== undefined) cloned.invoiceCounters[tid] = slice.invoiceCounter;
  if (slice.admissionCounter !== undefined) cloned.admissionCounters[tid] = slice.admissionCounter;
  if (slice.voucherCounter !== undefined) cloned.voucherCounters[tid] = slice.voucherCounter;
  if (slice.creditNoteCounter !== undefined) cloned.creditNoteCounters[tid] = slice.creditNoteCounter;

  for (const key of TENANT_COLLECTION_KEYS) {
    const incoming = Array.isArray(slice[key]) ? slice[key] : [];
    const targetObj = cloned as unknown as Record<string, unknown[]>;
    const existing = Array.isArray(targetObj[key]) ? targetObj[key] : [];
    const filtered = existing.filter((item) => {
      const itemTid =
        item && typeof item === 'object' && typeof (item as { tenantId?: unknown }).tenantId === 'string'
          ? (item as { tenantId: string }).tenantId
          : '';
      return itemTid !== tid;
    });
    const clonedIncoming = JSON.parse(JSON.stringify(incoming)) as unknown[];
    targetObj[key] = [...filtered, ...clonedIncoming];
  }

  return cloned;
}

export function resolveSnapshotDir(): string | null {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.ELIMUNEST_SNAPSHOT_DIR ? path.resolve(process.env.ELIMUNEST_SNAPSHOT_DIR) : '',
    path.resolve(moduleDir, 'seed-snapshots'),
    path.resolve(moduleDir, '..', '..', 'seed-snapshots'),
    path.resolve(process.cwd(), 'seed-snapshots'),
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'manifest.json'))) {
        return dir;
      }
    } catch {
      // ignore inaccessible candidate
    }
  }
  return null;
}

function writeFileAtomic(filePath: string, content: Buffer | string) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, content);
  fs.renameSync(tmpPath, filePath);
}

export function writeSnapshotsToDirectory(state: DatabaseState, targetDir: string): SnapshotManifest {
  const tenantsDir = path.join(targetDir, 'tenants');
  fs.mkdirSync(tenantsDir, { recursive: true });

  const { platform, tenants } = partitionDatabaseState(state);

  const platformJson = Buffer.from(JSON.stringify(platform), 'utf-8');
  const platformSha = sha256Hex(platformJson);
  const platformGz = gzipSync(platformJson, { level: 9 });
  writeFileAtomic(path.join(targetDir, 'platform.json.gz'), platformGz);

  const expectedTenantFiles = new Set<string>();
  const entries: TenantSnapshotEntry[] = [];

  for (const [, slice] of tenants) {
    const fileKey = sanitizeTenantFileKey(slice.tenant.id);
    const relFile = `tenants/${fileKey}.json.gz`;
    expectedTenantFiles.add(`${fileKey}.json.gz`);

    const jsonBuf = Buffer.from(JSON.stringify(slice), 'utf-8');
    const jsonSha = sha256Hex(jsonBuf);
    const gzBuf = gzipSync(jsonBuf, { level: 9 });
    const absFile = path.join(targetDir, relFile);

    let shouldWrite = true;
    if (fs.existsSync(absFile)) {
      try {
        const prevExisting = gunzipSync(fs.readFileSync(absFile));
        if (sha256Hex(prevExisting) === jsonSha) {
          shouldWrite = false;
        }
      } catch {
        shouldWrite = true;
      }
    }
    if (shouldWrite) {
      writeFileAtomic(absFile, gzBuf);
    }

    entries.push({
      id: slice.tenant.id,
      name: slice.tenant.name,
      slug: slice.tenant.slug,
      status: slice.tenant.status || 'Active',
      file: relFile,
      sha256: jsonSha,
      uncompressedBytes: jsonBuf.length,
      compressedBytes: gzBuf.length,
      counts: {
        users: slice.users.length,
        students: slice.students.length,
        teachers: (slice.tenant.teachers || []).length,
        invoices: slice.invoices.length,
        examResults: slice.examResults.length,
        timetable: slice.timetable.length,
        payrollEntries: slice.payrollEntries.length,
      },
    });
  }

  // Remove stale snapshot files for tenants that no longer exist
  for (const existingFile of fs.readdirSync(tenantsDir)) {
    if (existingFile.endsWith('.json.gz') && !expectedTenantFiles.has(existingFile)) {
      try {
        fs.unlinkSync(path.join(tenantsDir, existingFile));
      } catch {
        // ignore cleanup errors
      }
    }
  }

  const manifest: SnapshotManifest = {
    formatVersion: SNAPSHOT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    platformFile: 'platform.json.gz',
    platformSha256: platformSha,
    platformCompressedBytes: platformGz.length,
    tenantCount: entries.length,
    tenants: entries,
  };
  writeFileAtomic(path.join(targetDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

export function readSnapshotsFromDirectory(
  snapshotDir: string
): { state: DatabaseState; manifest: SnapshotManifest } | null {
  if (process.env.NODE_ENV === 'production' && process.env.RESTORE_SEED_SNAPSHOT !== 'true') {
    throw new Error(
      'Refusing to load seed snapshots when NODE_ENV=production. Production must use persisted KV/database storage.'
    );
  }
  const manifestPath = path.join(snapshotDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return null;

  const manifestRaw = fs.readFileSync(manifestPath, 'utf-8');
  const manifest = JSON.parse(manifestRaw) as SnapshotManifest;
  if (!manifest || !Array.isArray(manifest.tenants)) return null;

  const platformPath = path.join(snapshotDir, manifest.platformFile || 'platform.json.gz');
  if (!fs.existsSync(platformPath)) return null;

  const platformJson = gunzipSync(fs.readFileSync(platformPath));
  const platform = JSON.parse(platformJson.toString('utf-8')) as PlatformPartitionSlice;

  const tenantSlices: TenantPartitionSlice[] = [];
  for (const entry of manifest.tenants) {
    const resolved = path.resolve(snapshotDir, entry.file);
    if (!resolved.startsWith(path.resolve(snapshotDir))) {
      throw new Error(`Invalid snapshot path traversal: ${entry.file}`);
    }
    if (!fs.existsSync(resolved)) {
      // One missing file must not wipe every school: skip it and load the rest.
      console.warn(
        `[elimuNest] Tenant snapshot missing, skipping ${entry.id || entry.file} (${entry.file}). ` +
          'Commit the file to seed-snapshots/ to restore this school.'
      );
      continue;
    }
    const gzBytes = fs.readFileSync(resolved);
    const jsonBuf = gunzipSync(gzBytes);
    const slice = JSON.parse(jsonBuf.toString('utf-8')) as TenantPartitionSlice;
    tenantSlices.push(slice);
  }

  return {
    state: reassembleDatabaseState(platform, tenantSlices),
    manifest,
  };
}

export function encodePartitionForKv(data: unknown): {
  chunks: string[];
  sha256: string;
} {
  const jsonBuf = Buffer.from(JSON.stringify(data), 'utf-8');
  const sha256 = sha256Hex(jsonBuf);
  const b64 = gzipSync(jsonBuf, { level: 6 }).toString('base64');
  const chunks: string[] = [];
  for (let offset = 0; offset < b64.length; offset += KV_CHUNK_MAX_CHARS) {
    chunks.push(b64.slice(offset, offset + KV_CHUNK_MAX_CHARS));
  }
  if (chunks.length === 0) chunks.push('');
  return { chunks, sha256 };
}

export function decodePartitionFromKv<T>(chunks: string[]): T {
  const b64 = chunks.join('');
  const gzBuf = Buffer.from(b64, 'base64');
  const jsonBuf = gunzipSync(gzBuf);
  return JSON.parse(jsonBuf.toString('utf-8')) as T;
}
