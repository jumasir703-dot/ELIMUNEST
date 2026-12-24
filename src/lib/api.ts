import { useEffect, useRef, useState } from 'react';
import type {
  AcademicDocumentStatus,
  AcademicSubmissionDeadlineConfig,
  AcademicTerm,
  AcademicYear,
  AccessPeriodUnit,
  AdminAuditEntry,
  AdmissionApplication,
  AdmissionStage,
  Announcement,
  ApprovalCommittee,
  ApprovalDecision,
  ApprovalSignOffRecord,
  AttendanceRecord,
  AttendanceStatus,
  AuthSessionInfo,
  BellScheduleRow,
  BudgetAllocation,
  CbcClusterId,
  CbcLearnerMasteryLevel,
  CreditNoteRecord,
  CurrencyCode,
  CustomRoleDefinition,
  DayOfWeek,
  DevImpersonationTarget,
  DevPlatformTelemetry,
  DevSchoolGroupsOverview,
  DevSchoolGroupSummary,
  DirectMessage,
  EtimsVerificationRecord,
  ExamCycle,
  ExamResult,
  ExamResultStatus,
  ExpenseAttachmentType,
  ExpenseCategory,
  ExpenseStatus,
  FeeInvoice,
  FeeStructure,
  FeeWaiverKind,
  FeeWaiverMode,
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
  GroupDirectorAnalyticsPayload,
  ImpersonatorMeta,
  IndependentVotelineItem,
  LeaveOutChit,
  LearnerProgressiveEntry,
  LessonNote,
  LessonNoteSubmissionStatus,
  LessonPlan,
  LifecycleAuditEntry,
  MpesaEnvironment,
  MpesaTransactionLog,
  NonTeachingStaffProfile,
  NotificationItem,
  OnboardingChecklist,
  OptionalSubjectGroup,
  PayeBand,
  PaymentMethod,
  PayrollEntry,
  PayrollStatus,
  PayrollStatutoryRateSchedule,
  PromotionExecuteItem,
  PromotionExecuteResult,
  PromotionPreviewRow,
  PublicSchoolDirectoryItem,
  ReconciliationChannel,
  ReconciliationLine,
  ReconciliationStatus,
  RecordOfWork,
  RecordOfWorkCoverageStatus,
  SchemeOfWork,
  SchemeOfWorkWeek,
  SchoolExpense,
  SchoolGroupPricingConfig,
  SchoolGroupStatus,
  StaffAttendanceRecord,
  StaffCategory,
  Student,
  StudentImportResult,
  StudentStatus,
  SubjectTimetableConstraint,
  SubscriptionCycle,
  SuperAdminTenantSummary,
  TeacherClassAssignment,
  TeacherLeaveOutChit,
  TeacherLessonAttendanceRecord,
  TeacherLessonAttendanceStatus,
  TeacherProfile,
  Tenant,
  TenantBranding,
  TenantModuleAccessMap,
  TenantModulePermission,
  TenantMpesaConfig,
  TenantPlan,
  TenantStatus,
  TenantSubscriptionPayment,
  TenantUser,
  TenantWorkspaceData,
  TimetableLesson,
  TimetableSlot,
  TimetableSolveResult,
  UserRole,
  WhatsAppDispatchCategory,
  WhatsAppDispatchRecord,
  WsServerEvent,
} from '../shared/types';

const API_BASE_URL = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL ||
  ''
)
  .trim()
  .replace(/\/+$/, '');

// Purge any legacy token keys from pre-cookie builds so stale secrets do not linger in localStorage.
if (typeof window !== 'undefined') {
  try {
    window.localStorage.removeItem('elimunest_auth_session_v1');
    window.localStorage.removeItem('elimunest_dev_restore_session_v1');
  } catch {
    // ignore storage errors
  }
}

function readCsrfCookieValue(): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() === 'elimunest_csrf') {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return null;
}

function resolveApiUrl(url: string): string {
  if (!API_BASE_URL || /^https?:\/\//i.test(url)) return url;
  return `${API_BASE_URL}${url.startsWith('/') ? url : `/${url}`}`;
}

function resolveWsUrl(): string {
  if (API_BASE_URL) {
    try {
      const parsed = new URL(API_BASE_URL);
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProto}//${parsed.host}/ws`;
    } catch {
      // fall back to window.location
    }
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export interface TenantSuspensionNotice {
  message: string;
  suspensionReason?: string;
  accessExpiresAt?: string;
  tenantName?: string;
}

let memoryAuthSession: AuthSessionInfo | null = null;
let unauthorizedHandler: (() => void) | null = null;
let tenantSuspendedHandler: ((notice: TenantSuspensionNotice) => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null) {
  unauthorizedHandler = fn;
}

export function setTenantSuspendedHandler(fn: ((notice: TenantSuspensionNotice) => void) | null) {
  tenantSuspendedHandler = fn;
}

function readCachedAuthSession(): AuthSessionInfo | null {
  if (memoryAuthSession) {
    if (!memoryAuthSession.expiresAt || Date.parse(memoryAuthSession.expiresAt) > Date.now()) {
      return memoryAuthSession;
    }
    memoryAuthSession = null;
  }
  return null;
}

function writeCachedAuthSession(session: AuthSessionInfo | null) {
  memoryAuthSession = session;
}

function isPrivilegedRole(role: UserRole): boolean {
  return role === 'Developer' || role === 'Super Admin' || role === 'Admin';
}

export function isDeveloperRoleClient(role?: UserRole): boolean {
  return role === 'Developer';
}

export function isGroupDirectorRoleClient(role?: UserRole): boolean {
  return role === 'Group Director';
}

async function apiRequest<T>(
  url: string,
  options: RequestInit & { tenantId?: string; skipAuth?: boolean } = {}
): Promise<T> {
  const { tenantId, headers, skipAuth, ...rest } = options;
  const method = (rest.method || 'GET').toUpperCase();
  const mergedHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(headers as Record<string, string> | undefined),
  };
  if (tenantId) {
    mergedHeaders['x-tenant-id'] = tenantId;
  }
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && !mergedHeaders['x-csrf-token']) {
    const csrfToken = readCsrfCookieValue();
    if (csrfToken) {
      mergedHeaders['x-csrf-token'] = csrfToken;
    }
  }
  const response = await fetch(resolveApiUrl(url), {
    ...rest,
    credentials: 'include',
    headers: mergedHeaders,
  });

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json');

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let errorPayload: {
      error?: string;
      code?: string;
      suspensionReason?: string;
      accessExpiresAt?: string;
      tenantName?: string;
    } | null = null;
    if (isJson) {
      try {
        errorPayload = (await response.json()) as {
          error?: string;
          code?: string;
          suspensionReason?: string;
          accessExpiresAt?: string;
          tenantName?: string;
        };
        if (errorPayload?.error) message = errorPayload.error;
      } catch {
        // keep default message
      }
    } else if (response.status === 404 || response.status === 405 || contentType.includes('text/html')) {
      message = `Backend API server is unreachable on this host (HTTP ${response.status}). Static hosts like Cloudflare Pages only serve the frontend—deploy the full-stack server on Railway/Render or set VITE_API_BASE_URL to your backend URL.`;
    }
    if (response.status === 401 && !skipAuth) {
      writeCachedAuthSession(null);
      unauthorizedHandler?.();
    } else if (
      response.status === 403 &&
      !skipAuth &&
      (errorPayload?.code === 'TENANT_SUSPENDED' ||
        message.includes('Tenant Suspended (Kill Switch Active)'))
    ) {
      tenantSuspendedHandler?.({
        message,
        suspensionReason: errorPayload?.suspensionReason,
        accessExpiresAt: errorPayload?.accessExpiresAt,
        tenantName: errorPayload?.tenantName,
      });
    }
    throw new Error(message);
  }
  if (!isJson && contentType.includes('text/html')) {
    throw new Error(
      'Backend API server is unreachable on this host (received HTML instead of JSON). Static hosts like Cloudflare Pages only serve the frontend—deploy the full-stack server on Railway/Render or set VITE_API_BASE_URL to your backend URL.'
    );
  }
  return (await response.json()) as T;
}

async function adminApiRequest<T>(
  url: string,
  options: RequestInit & { tenantId?: string } = {}
): Promise<T> {
  const activeAuth = readCachedAuthSession();
  if (!activeAuth) {
    throw new Error('Authentication required. Please sign in.');
  }
  if (!isPrivilegedRole(activeAuth.user.role)) {
    throw new Error(`Role "${activeAuth.user.role}" is not authorized for Platform Admin API access.`);
  }
  return apiRequest<T>(url, options);
}

async function devApiRequest<T>(
  url: string,
  options: RequestInit & { tenantId?: string } = {}
): Promise<T> {
  const activeAuth = readCachedAuthSession();
  if (!activeAuth) {
    throw new Error('Developer authentication required.');
  }
  if (activeAuth.impersonator) {
    throw new Error('Exit active support impersonation before accessing Developer Control Plane APIs.');
  }
  if (!isDeveloperRoleClient(activeAuth.user.role)) {
    throw new Error(
      `Forbidden: Role "${activeAuth.user.role}" lacks Developer Control Plane permissions.`
    );
  }
  return apiRequest<T>(url, options);
}

export const saasApi = {
  getPersistedAuthSession(): AuthSessionInfo | null {
    return readCachedAuthSession();
  },

  clearAuthSession() {
    writeCachedAuthSession(null);
  },

  getAuthSchools() {
    return apiRequest<{ schools: PublicSchoolDirectoryItem[] }>('/api/auth/schools', {
      skipAuth: true,
    });
  },

  async login(payload: { email: string; password: string }): Promise<AuthSessionInfo> {
    const session = await apiRequest<AuthSessionInfo>('/api/auth/login', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
    writeCachedAuthSession(session);
    return session;
  },

  async registerAccount(payload: {
    tenantId?: string;
    fullName: string;
    email: string;
    role: UserRole;
    password: string;
    /** Admission number + guardian phone on file are required to claim a learner. */
    studentCode: string;
    guardianPhone: string;
  }): Promise<AuthSessionInfo> {
    const session = await apiRequest<AuthSessionInfo>('/api/auth/register', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
    writeCachedAuthSession(session);
    return session;
  },

  async registerTenantAndAdmin(payload: {
    schoolName: string;
    emailDomain?: string;
    location?: string;
    curriculum?: string;
    academicYear?: string;
    currentTerm?: string;
    currency?: CurrencyCode;
    fullName: string;
    email: string;
    phone?: string;
    captchaToken: string;
  }): Promise<{
    ok: boolean;
    pendingApproval: boolean;
    emailVerificationRequired: boolean;
    tenantId: string;
    tenantName: string;
    status: TenantStatus;
    plan: TenantPlan;
    message: string;
  }> {
    return apiRequest('/api/auth/register-tenant', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
  },

  async getSetupStatus(): Promise<{
    setupRequired: boolean;
    setupTokenConfigured: boolean;
  }> {
    return apiRequest('/api/auth/setup-status', {
      method: 'GET',
      skipAuth: true,
    });
  },

  async setupFirstAdmin(payload: {
    setupToken: string;
    fullName: string;
    email: string;
    password: string;
  }): Promise<{
    ok: boolean;
    user: TenantUser;
    message: string;
  }> {
    return apiRequest('/api/auth/setup-admin', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
  },

  async verifyTenantRegistrationEmail(payload: {
    token: string;
    password: string;
  }): Promise<{
    ok: boolean;
    tenantId: string;
    tenantName: string;
    status: TenantStatus;
    emailVerified: boolean;
    message: string;
  }> {
    return apiRequest('/api/auth/register-tenant/verify', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
  },

  async verifyAuthSession(): Promise<AuthSessionInfo | null> {
    try {
      const refreshed = await apiRequest<AuthSessionInfo>('/api/auth/session', {
        skipAuth: true,
      });
      if (!refreshed?.user) {
        writeCachedAuthSession(null);
        return null;
      }
      writeCachedAuthSession(refreshed);
      return refreshed;
    } catch {
      writeCachedAuthSession(null);
      return null;
    }
  },

  async logout() {
    try {
      await apiRequest<{ ok: boolean }>('/api/auth/logout', {
        method: 'POST',
        skipAuth: true,
      });
    } catch {
      // ignore offline logout failures
    }
    writeCachedAuthSession(null);
  },

  async logoutAllDevices() {
    try {
      await apiRequest<{ ok: boolean; revokedAll: boolean }>('/api/auth/logout-all', {
        method: 'POST',
      });
    } finally {
      writeCachedAuthSession(null);
    }
  },

  async changePassword(payload: {
    currentPassword: string;
    newPassword: string;
  }): Promise<AuthSessionInfo> {
    const session = await apiRequest<AuthSessionInfo>('/api/auth/change-password', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
    writeCachedAuthSession(session);
    return session;
  },

  requestPasswordResetByPhone(payload: { email: string; phone: string }) {
    return apiRequest<{
      ok: boolean;
      expiresInMinutes: number;
      deliveryChannel: string;
      message: string;
    }>('/api/auth/forgot-password/request', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
  },

  verifyPasswordResetByPhone(payload: {
    email: string;
    phone: string;
    code: string;
    newPassword: string;
  }) {
    return apiRequest<{ ok: boolean; email: string }>('/api/auth/forgot-password/verify', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
  },

  listTenantUsers(tenantId?: string) {
    return apiRequest<{ users: TenantUser[] }>('/api/auth/users', { tenantId });
  },

  createTenantStaffUser(
    tenantId: string,
    payload: {
      fullName: string;
      email: string;
      phone?: string;
      role: UserRole;
      customRoleId?: string;
      allowedModules?: TenantModulePermission[];
      moduleAccess?: TenantModuleAccessMap;
    }
  ) {
    return apiRequest<{ user: TenantUser; oneTimePassword: string }>('/api/auth/users', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  updateTenantUserAccess(
    tenantId: string,
    userId: string,
    payload: {
      role?: UserRole;
      customRoleId?: string | null;
      phone?: string;
      allowedModules?: TenantModulePermission[];
      moduleAccess?: TenantModuleAccessMap;
      status?: 'Active' | 'Disabled';
      resetOneTimePassword?: boolean;
    }
  ) {
    return apiRequest<{ user: TenantUser; oneTimePassword?: string }>(
      `/api/auth/users/${userId}/access`,
      {
        method: 'PATCH',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  upsertCustomRole(
    tenantId: string,
    payload: {
      id?: string;
      name: string;
      baseRole: UserRole;
      defaultModules: TenantModulePermission[];
      defaultModuleAccess?: TenantModuleAccessMap;
      description?: string;
      syncExistingUsers?: boolean;
    }
  ) {
    return apiRequest<{
      customRole: CustomRoleDefinition;
      tenant: Tenant;
      updatedUsersCount: number;
    }>('/api/auth/roles/custom', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteCustomRole(tenantId: string, roleId: string) {
    return apiRequest<{ deleted: boolean; tenant: Tenant }>(
      `/api/auth/roles/custom/${encodeURIComponent(roleId)}`,
      {
        method: 'DELETE',
        tenantId,
      }
    );
  },

  updateBuiltInRoleModules(
    tenantId: string,
    role: UserRole,
    payload: {
      defaultModules: TenantModulePermission[];
      defaultModuleAccess?: TenantModuleAccessMap;
      syncExistingUsers?: boolean;
    }
  ) {
    return apiRequest<{
      role: UserRole;
      defaultModules: TenantModulePermission[];
      defaultModuleAccess?: TenantModuleAccessMap;
      tenant: Tenant;
      updatedUsersCount: number;
    }>(`/api/auth/roles/builtin/${encodeURIComponent(role)}`, {
      method: 'PUT',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  getWorkspace(tenantId?: string) {
    return apiRequest<TenantWorkspaceData>('/api/workspace', { tenantId });
  },

  getSuperAdminTenants() {
    return adminApiRequest<{ summaries: SuperAdminTenantSummary[] }>('/api/admin/tenants');
  },

  getAdminAuditLogs(limit = 50) {
    return adminApiRequest<{ logs: AdminAuditEntry[] }>(`/api/admin/audit-logs?limit=${limit}`);
  },

  createTenant(payload: {
    name: string;
    emailDomain?: string;
    curriculum: string;
    academicYear: string;
    currentTerm: string;
    currency: CurrencyCode;
    plan: TenantPlan;
    status?: TenantStatus;
    location: string;
    contactEmail?: string;
    contactPhone?: string;
    postalAddress?: string;
    branding?: Partial<TenantBranding>;
    grades: string[];
    subjects: string[];
    rooms: string[];
    leadTeacherName: string;
    leadTeacherEmail: string;
    accessExpiresAt?: string;
    accessDurationValue?: number;
    accessDurationUnit?: AccessPeriodUnit;
    autoFreezeOnExpiry?: boolean;
  }) {
    return adminApiRequest<{ tenant: Tenant; auditEntry: AdminAuditEntry }>('/api/admin/tenants', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateTenant(
    tenantId: string,
    patch: Partial<
      Pick<
        Tenant,
        | 'name'
        | 'emailDomain'
        | 'curriculum'
        | 'academicYear'
        | 'currentTerm'
        | 'currency'
        | 'location'
        | 'contactEmail'
        | 'contactPhone'
        | 'postalAddress'
        | 'plan'
        | 'status'
      >
    > & {
      branding?: Partial<TenantBranding>;
      addTeacher?: {
        name: string;
        email: string;
        phone?: string;
        department: string;
        subjects?: string[];
        assignedClasses?: TeacherClassAssignment[];
      };
      addRoom?: string;
      addSubject?: string;
    }
  ) {
    return adminApiRequest<{ tenant: Tenant; auditEntry: AdminAuditEntry }>(
      `/api/admin/tenants/${tenantId}/metadata`,
      {
        method: 'PATCH',
        tenantId,
        body: JSON.stringify(patch),
      }
    );
  },

  updateTenantBranding(
    tenantId: string,
    payload: {
      name?: string;
      emailDomain?: string;
      location?: string;
      contactEmail?: string;
      contactPhone?: string;
      postalAddress?: string;
      curriculum?: string;
      academicYear?: string;
      currentTerm?: string;
      currency?: CurrencyCode;
      plan?: TenantPlan;
      status?: TenantStatus;
      branding?: Partial<TenantBranding>;
    }
  ) {
    return adminApiRequest<{ tenant: Tenant; auditEntry: AdminAuditEntry }>(
      `/api/admin/tenants/${tenantId}/branding`,
      {
        method: 'PATCH',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  deleteTenant(tenantId: string) {
    return adminApiRequest<{
      deleted: boolean;
      remainingTenants: Tenant[];
      auditEntry: AdminAuditEntry;
    }>(`/api/admin/tenants/${tenantId}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  updateStreams(
    tenantId: string,
    payload: {
      gradeConfigs?: Array<{
        originalGrade?: string | null;
        grade: string;
        streams: string[];
        streamRenames?: Record<string, string>;
      }>;
      streams?: string[];
      renames?: Record<string, string>;
    }
  ) {
    return apiRequest<{ tenant: Tenant }>(`/api/tenants/${tenantId}/streams`, {
      method: 'PUT',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  updateSubjects(
    tenantId: string,
    payload: {
      subjects: string[];
      renames?: Record<string, string>;
      subjectWeeklyLessons?: Record<string, number>;
      level?: CbcClusterId;
    }
  ) {
    return apiRequest<{ tenant: Tenant }>(`/api/tenants/${tenantId}/subjects`, {
      method: 'PUT',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  addTeacher(
    tenantId: string,
    payload: {
      name: string;
      email?: string;
      phone?: string;
      department?: string;
      subjects: string[];
      assignedClasses?: TeacherClassAssignment[];
    }
  ) {
    return apiRequest<{ teacher: TeacherProfile; tenant: Tenant }>(
      `/api/tenants/${tenantId}/teachers`,
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  updateTeacher(
    tenantId: string,
    teacherId: string,
    payload: {
      name?: string;
      email?: string;
      phone?: string;
      department?: string;
      subjects: string[];
      assignedClasses?: TeacherClassAssignment[];
    }
  ) {
    return apiRequest<{ teacher: TeacherProfile; tenant: Tenant }>(
      `/api/tenants/${tenantId}/teachers/${teacherId}`,
      {
        method: 'PUT',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  deleteTeacher(tenantId: string, teacherId: string) {
    return apiRequest<{ tenant: Tenant; removedSlots: number }>(
      `/api/tenants/${tenantId}/teachers/${teacherId}`,
      {
        method: 'DELETE',
        tenantId,
      }
    );
  },

  addNonTeachingStaff(
    tenantId: string,
    payload: {
      name: string;
      role: string;
      department?: string;
      phone?: string;
      email?: string;
      actorRole?: UserRole;
    }
  ) {
    return apiRequest<{ staff: NonTeachingStaffProfile; tenant: Tenant }>(
      `/api/tenants/${tenantId}/non-teaching-staff`,
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  updateTenantStudentPortal(tenantId: string, enabled: boolean) {
    return apiRequest<{ tenant: Tenant }>(`/api/tenants/${tenantId}/student-portal`, {
      method: 'PUT',
      tenantId,
      body: JSON.stringify({ enabled }),
    });
  },

  getAcademicCalendar(tenantId: string) {
    return apiRequest<{ academicYears: AcademicYear[]; academicTerms: AcademicTerm[] }>(
      '/api/academic-calendar',
      { tenantId }
    );
  },

  createAcademicYear(
    tenantId: string,
    payload: { name: string; startDate: string; endDate: string; setAsCurrent?: boolean }
  ) {
    return apiRequest<{ year: AcademicYear }>('/api/academic-calendar/years', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  createAcademicTerm(
    tenantId: string,
    payload: {
      academicYearId: string;
      name: string;
      startDate: string;
      endDate: string;
      setAsCurrent?: boolean;
    }
  ) {
    return apiRequest<{ term: AcademicTerm }>('/api/academic-calendar/terms', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  setCurrentAcademicTerm(tenantId: string, termId: string) {
    return apiRequest<{ term: AcademicTerm }>(`/api/academic-calendar/terms/${termId}/set-current`, {
      method: 'POST',
      tenantId,
    });
  },

  closeAcademicTerm(tenantId: string, termId: string) {
    return apiRequest<{ term: AcademicTerm }>(`/api/academic-calendar/terms/${termId}/close`, {
      method: 'POST',
      tenantId,
    });
  },

  reopenAcademicTerm(tenantId: string, termId: string, reason: string) {
    return apiRequest<{ term: AcademicTerm }>(`/api/academic-calendar/terms/${termId}/reopen`, {
      method: 'POST',
      tenantId,
      body: JSON.stringify({ reason }),
    });
  },

  getStudentLifecycleAuditLogs(tenantId: string, limit = 200) {
    return apiRequest<{ logs: LifecycleAuditEntry[] }>(
      `/api/students/audit-logs?limit=${encodeURIComponent(String(limit))}`,
      { tenantId }
    );
  },

  enrollStudent(
    tenantId: string,
    payload: {
      studentCode?: string;
      upi?: string;
      fullName: string;
      dateOfBirth: string;
      gender: 'Female' | 'Male' | 'Non-binary';
      grade: string;
      section: string;
      guardianName: string;
      guardianEmail?: string;
      guardianPhone: string;
      enrolledAt?: string;
      registeredSubjects?: string[];
    }
  ) {
    return apiRequest<{ student: Student; invoice: FeeInvoice }>('/api/students/enroll', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  updateStudentDetails(
    tenantId: string,
    studentId: string,
    patch: {
      fullName?: string;
      grade?: string;
      section?: string;
      gender?: 'Female' | 'Male' | 'Non-binary';
      dateOfBirth?: string;
      studentCode?: string;
      upi?: string;
      guardianName?: string;
      guardianEmail?: string;
      guardianPhone?: string;
      enrolledAt?: string;
      registeredSubjects?: string[];
    }
  ) {
    return apiRequest<{ student: Student }>(`/api/students/${studentId}`, {
      method: 'PATCH',
      tenantId,
      body: JSON.stringify(patch),
    });
  },

  assignStudentSubjects(
    tenantId: string,
    payload: {
      studentIds?: string[];
      grade?: string;
      section?: string;
      subjects: string[];
      mode?: 'replace' | 'add' | 'remove';
    }
  ) {
    return apiRequest<{
      updatedCount: number;
      mode: 'replace' | 'add' | 'remove';
      subjects: string[];
      scopeLabel: string;
    }>('/api/students/assign-subjects', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  transitionStudentStatus(
    tenantId: string,
    studentId: string,
    payload: { status: StudentStatus; reason?: string; statusDate?: string }
  ) {
    return apiRequest<{ student: Student }>(`/api/students/${studentId}/lifecycle`, {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  softDeleteStudent(tenantId: string, studentId: string, reason: string) {
    return apiRequest<{ deleted: true; student: Student }>(`/api/students/${studentId}`, {
      method: 'DELETE',
      tenantId,
      body: JSON.stringify({ reason }),
    });
  },

  previewYearEndPromotion(tenantId: string, payload: { grade: string; section?: string }) {
    return apiRequest<{
      fromGrade: string;
      nextGrade: string | null;
      rows: PromotionPreviewRow[];
    }>('/api/students/promotions/preview', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  executeYearEndPromotion(
    tenantId: string,
    payload: {
      fromGrade: string;
      items: PromotionExecuteItem[];
      carryForwardFees?: boolean;
      fromTerm?: string;
      toTerm?: string;
      toTermId?: string;
      dueDate?: string;
      statusDate?: string;
    }
  ) {
    return apiRequest<PromotionExecuteResult>('/api/students/promotions/execute', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  importStudentsBulk(
    tenantId: string,
    payload: {
      dryRun?: boolean;
      skipInvalid?: boolean;
      csvText?: string;
      fileBase64?: string;
      fileName?: string;
      rows?: Array<Record<string, unknown>>;
    }
  ) {
    return apiRequest<StudentImportResult>('/api/students/import', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  provisionStudentPortalAccount(
    tenantId: string,
    studentId: string,
    payload?: { email?: string; resetOneTimePassword?: boolean }
  ) {
    return apiRequest<{ user: TenantUser; oneTimePassword?: string; student: Student }>(
      `/api/students/${studentId}/portal-account`,
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload || {}),
      }
    );
  },

  createAdmission(
    tenantId: string,
    payload: {
      studentName: string;
      dateOfBirth: string;
      gender: 'Female' | 'Male' | 'Non-binary';
      targetGrade: string;
      assignedSection: string;
      guardianName: string;
      guardianEmail: string;
      guardianPhone: string;
      previousSchool: string;
      notes: string;
    }
  ) {
    return apiRequest<{ application: AdmissionApplication }>('/api/admissions', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  updateAdmission(
    tenantId: string,
    admissionId: string,
    patch: {
      stage?: AdmissionStage;
      checklist?: Partial<OnboardingChecklist>;
      notes?: string;
      assignedSection?: string;
    }
  ) {
    return apiRequest<{
      application: AdmissionApplication;
      enrolledStudent?: Student;
      generatedInvoice?: FeeInvoice;
    }>(`/api/admissions/${admissionId}`, {
      method: 'PATCH',
      tenantId,
      body: JSON.stringify(patch),
    });
  },

  createTimetableSlot(
    tenantId: string,
    payload: {
      day: DayOfWeek;
      period: number;
      grade: string;
      section: string;
      subject: string;
      teacherId: string;
      room: string;
    }
  ) {
    return apiRequest<{ slot: TimetableSlot }>('/api/timetable', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  updateTimetableSlot(
    tenantId: string,
    slotId: string,
    payload: {
      day: DayOfWeek;
      period: number;
      grade: string;
      section: string;
      subject: string;
      teacherId: string;
      room: string;
    }
  ) {
    return apiRequest<{ slot: TimetableSlot }>(`/api/timetable/${slotId}`, {
      method: 'PUT',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteTimetableSlot(tenantId: string, slotId: string) {
    return apiRequest<{ deleted: boolean }>(`/api/timetable/${slotId}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  generateTimetable(
    tenantId: string,
    payload: {
      scope: 'cohort' | 'grade' | 'cluster' | 'custom' | 'school';
      grade?: string;
      section?: string;
      grades?: string[];
      clusters?: CbcClusterId[];
      replaceExisting?: boolean;
      lessonsPerCohort?: number;
      respectSubjectCounts?: boolean;
    }
  ) {
    return apiRequest<{
      createdCount: number;
      skippedSubjects: string[];
      cohortsScheduled: number;
      singleTeacherCohorts: string[];
    }>('/api/timetable/generate', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  getTimetableLessons(tenantId: string) {
    return apiRequest<{ lessons: TimetableLesson[] }>('/api/timetable/lessons', { tenantId });
  },

  saveTimetableLesson(
    tenantId: string,
    payload: Omit<TimetableLesson, 'id'> & { id?: string }
  ) {
    return apiRequest<{ lesson: TimetableLesson }>(
      payload.id ? `/api/timetable/lessons/${payload.id}` : '/api/timetable/lessons',
      { method: payload.id ? 'PUT' : 'POST', tenantId, body: JSON.stringify(payload) }
    );
  },

  deleteTimetableLesson(tenantId: string, lessonId: string) {
    return apiRequest<{ deleted: boolean }>(`/api/timetable/lessons/${lessonId}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  buildTimetableLessons(tenantId: string, payload: { grades?: string[]; replace?: boolean }) {
    return apiRequest<{ created: number; total: number; skipped: string[] }>(
      '/api/timetable/lessons/build',
      { method: 'POST', tenantId, body: JSON.stringify(payload) }
    );
  },

  setTeacherAvailability(
    tenantId: string,
    teacherId: string,
    payload: { unavailable: Array<{ day: DayOfWeek; period: number }>; maxLessonsPerDay?: number | null }
  ) {
    return apiRequest<{ teacher: TeacherProfile }>(`/api/timetable/availability/${teacherId}`, {
      method: 'PUT',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  setTimetableLocked(
    tenantId: string,
    payload: { slotIds?: string[]; grade?: string; section?: string; all?: boolean; locked: boolean }
  ) {
    return apiRequest<{ updated: number }>('/api/timetable/lock', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  solveTimetable(
    tenantId: string,
    payload: {
      grades?: string[];
      sections?: string[];
      cohorts?: Array<{ grade: string; section: string }>;
      assignRooms?: boolean;
      seed?: number;
    }
  ) {
    return apiRequest<TimetableSolveResult>('/api/timetable/solve', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  saveTimetableDaySchedule(
    tenantId: string,
    payload: {
      bellSchedule: BellScheduleRow[];
      dayOpeningNote?: string;
      dayClosingNote?: string;
    }
  ) {
    return apiRequest<{
      bellSchedule: BellScheduleRow[];
      dayOpeningNote?: string;
      dayClosingNote?: string;
    }>('/api/timetable/day-schedule', {
      method: 'PUT',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  saveSubjectTimetableConfig(
    tenantId: string,
    payload: {
      subjectConstraints?: SubjectTimetableConstraint[];
      optionalSubjectGroups?: OptionalSubjectGroup[];
      syncLessons?: boolean;
    }
  ) {
    return apiRequest<{
      subjectConstraints: SubjectTimetableConstraint[];
      optionalSubjectGroups: OptionalSubjectGroup[];
    }>('/api/timetable/subject-constraints', {
      method: 'PUT',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  saveAttendanceBatch(
    tenantId: string,
    payload: {
      date: string;
      grade: string;
      section: string;
      recordedBy: string;
      actorRole?: UserRole;
      teacherId?: string;
      entries: Array<{ studentId: string; status: AttendanceStatus; remarks: string }>;
    }
  ) {
    return apiRequest<{ records: AttendanceRecord[] }>('/api/attendance/batch', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  saveStaffAttendanceBatch(
    tenantId: string,
    payload: {
      date: string;
      recordedBy: string;
      staffCategory?: StaffCategory;
      actorRole?: UserRole;
      entries: Array<{ staffId: string; status: AttendanceStatus; remarks: string }>;
    }
  ) {
    return apiRequest<{ records: StaffAttendanceRecord[] }>('/api/attendance/staff/batch', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  saveTeacherLessonAttendanceBatch(
    tenantId: string,
    payload: {
      date: string;
      entries: Array<{
        id?: string;
        timetableSlotId?: string;
        periodNumber?: number;
        timeSlot?: string;
        grade: string;
        section: string;
        subject: string;
        scheduledTeacherId: string;
        status: TeacherLessonAttendanceStatus;
        delegatedTeacherId?: string;
        delegationNotes?: string;
        originalMissedDate?: string;
        recoveredDate?: string;
        recoveredPeriod?: number;
        recoveredByTeacherId?: string;
        topicCovered?: string;
        remarks?: string;
      }>;
    }
  ) {
    return apiRequest<{ records: TeacherLessonAttendanceRecord[] }>(
      '/api/attendance/teacher-lessons',
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  createLeaveOutChit(
    tenantId: string,
    payload: {
      studentId: string;
      startDate: string;
      days: number;
      reason: string;
      issuedBy?: string;
    }
  ) {
    return apiRequest<{ chit: LeaveOutChit }>('/api/attendance/leave-chits', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteLeaveOutChit(tenantId: string, chitId: string) {
    return apiRequest<{ deleted: boolean }>(`/api/attendance/leave-chits/${chitId}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  createTeacherLeaveOutChit(
    tenantId: string,
    payload: {
      teacherId?: string;
      startDate: string;
      days: number;
      reason: string;
      handoverNotes?: string;
      emergencyContact?: string;
      issuedBy?: string;
      dutiesDelegations: Array<{
        dutyTitle: string;
        delegateTeacherId: string;
        grade?: string;
        section?: string;
        subject?: string;
        scheduleOrWindow?: string;
        handoverInstructions?: string;
      }>;
    }
  ) {
    return apiRequest<{ chit: TeacherLeaveOutChit }>('/api/attendance/teacher-leave-chits', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteTeacherLeaveOutChit(tenantId: string, chitId: string) {
    return apiRequest<{ deleted: boolean }>(`/api/attendance/teacher-leave-chits/${chitId}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  createExamCycle(
    tenantId: string,
    payload: { title: string; term: string; startDate: string; endDate: string }
  ) {
    return apiRequest<{ cycle: ExamCycle }>('/api/exams/cycles', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  upsertExamScore(
    tenantId: string,
    payload: {
      examCycleId: string;
      studentId: string;
      subject: string;
      score?: number | null;
      resultStatus?: ExamResultStatus;
      remarks?: string;
    }
  ) {
    return apiRequest<{ result: ExamResult }>('/api/exams/scores', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  saveExamScoresBatch(
    tenantId: string,
    payload: {
      examCycleId?: string;
      examType?: string;
      grade: string;
      section: string;
      teacherId: string;
      entries: Array<{
        studentId: string;
        subject: string;
        score?: number | null;
        resultStatus?: ExamResultStatus;
        remarks?: string;
      }>;
    }
  ) {
    return apiRequest<{ results: ExamResult[]; cycle: ExamCycle; savedCount: number }>(
      '/api/exams/scores/batch',
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  publishExamCycle(tenantId: string, cycleId: string) {
    return apiRequest<{ cycle: ExamCycle }>(`/api/exams/cycles/${cycleId}/publish`, {
      method: 'POST',
      tenantId,
    });
  },

  unlockExamCycle(tenantId: string, cycleId: string, reason: string) {
    return apiRequest<{ cycle: ExamCycle }>(`/api/exams/cycles/${cycleId}/unlock`, {
      method: 'POST',
      tenantId,
      body: JSON.stringify({ reason }),
    });
  },

  saveProgressiveReport(
    tenantId: string,
    payload: {
      id?: string;
      studentId: string;
      academicYear?: string;
      term?: string;
      assessmentLabel: string;
      assessmentDate: string;
      sequenceOrder?: number;
      subjects: Array<{
        subject: string;
        score?: number | null;
        resultStatus?: ExamResultStatus;
        masteryLevel?: CbcLearnerMasteryLevel;
        remarks?: string;
      }>;
      classTeacherRemarks?: string;
      source?: 'manual' | 'import';
      mergeSubjects?: boolean;
    }
  ) {
    return apiRequest<{ entry: LearnerProgressiveEntry }>('/api/exams/progressive-reports', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  importProgressiveReports(
    tenantId: string,
    payload: {
      academicYear?: string;
      term?: string;
      assessmentLabel: string;
      assessmentDate: string;
      rows: Array<{
        studentCode?: string;
        studentId?: string;
        studentName?: string;
        subjects: Array<{
          subject: string;
          score?: number | null;
          resultStatus?: ExamResultStatus;
          masteryLevel?: CbcLearnerMasteryLevel;
          remarks?: string;
        }>;
        classTeacherRemarks?: string;
      }>;
    }
  ) {
    return apiRequest<{
      savedCount: number;
      skippedRows: number;
      errors: Array<{ rowIndex: number; identifier: string; reason: string }>;
      entries: LearnerProgressiveEntry[];
    }>('/api/exams/progressive-reports/import', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteProgressiveReport(tenantId: string, entryId: string) {
    return apiRequest<{ deleted: boolean }>(
      `/api/exams/progressive-reports/${encodeURIComponent(entryId)}`,
      {
        method: 'DELETE',
        tenantId,
      }
    );
  },

  upsertFeeStructure(
    tenantId: string,
    payload: {
      grade: string;
      term: string;
      votelines: Array<{ id?: string; name: string; amount: number }>;
    }
  ) {
    return apiRequest<{ feeStructure: FeeStructure }>('/api/fees/structures', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  createInvoice(
    tenantId: string,
    payload: { studentId: string; term: string; dueDate: string; totalAmount: number }
  ) {
    return apiRequest<{ invoice: FeeInvoice }>('/api/fees/invoices', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  recordPayment(
    tenantId: string,
    invoiceId: string,
    payload: {
      amount: number;
      method: PaymentMethod;
      reference: string;
      recordedBy: string;
      paidAt?: string;
    }
  ) {
    return apiRequest<{ invoice: FeeInvoice }>(`/api/fees/invoices/${invoiceId}/payments`, {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  recordPaymentsBatch(
    tenantId: string,
    payload: {
      recordedBy?: string;
      entries: Array<{
        invoiceId?: string;
        invoiceNumber?: string;
        studentId?: string;
        studentCode?: string;
        amount: number;
        method?: PaymentMethod;
        reference?: string;
        paidAt?: string;
      }>;
    }
  ) {
    return apiRequest<{
      updatedInvoices: FeeInvoice[];
      processedCount: number;
      skippedCount: number;
      totalCollected: number;
    }>('/api/fees/payments/batch', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  voidPayment(tenantId: string, invoiceId: string, paymentId: string, reason: string) {
    return apiRequest<{ invoice: FeeInvoice }>(
      `/api/fees/invoices/${invoiceId}/payments/${paymentId}/void`,
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify({ reason }),
      }
    );
  },

  createCreditNote(
    tenantId: string,
    payload: { invoiceId: string; amount: number; reason: string }
  ) {
    return apiRequest<{ creditNote: CreditNoteRecord; invoice: FeeInvoice }>(
      '/api/fees/credit-notes',
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  createFeeWaiver(
    tenantId: string,
    payload: {
      studentId: string;
      invoiceId?: string;
      term?: string;
      kind: FeeWaiverKind;
      mode: FeeWaiverMode;
      value: number;
      reason: string;
    }
  ) {
    return apiRequest<{ waiver: FeeWaiverRecord; invoice?: FeeInvoice }>(
      '/api/fees/waivers',
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  updateSiblingDiscountConfig(
    tenantId: string,
    payload: { enabled: boolean; percentage: number; minSiblings?: number }
  ) {
    return apiRequest<{ tenant: Tenant }>('/api/fees/sibling-discount', {
      method: 'PUT',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  carryForwardTermBalances(
    tenantId: string,
    payload: { fromTerm?: string; toTerm: string; dueDate?: string }
  ) {
    return apiRequest<{
      createdInvoices: FeeInvoice[];
      carriedStudentsCount: number;
      updatedTerm: string;
    }>('/api/fees/carry-forward', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  createIndependentVoteline(
    tenantId: string,
    payload: {
      name: string;
      amount: number;
      term?: string;
      note?: string;
      targetScope?: 'student' | 'grade' | 'all';
      studentId?: string;
      invoiceId?: string;
      grade?: string;
      recordedBy?: string;
    }
  ) {
    return apiRequest<{ items: IndependentVotelineItem[] }>('/api/fees/independent-votelines', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  recordIndependentVotelinePayment(
    tenantId: string,
    itemId: string,
    payload: {
      amount: number;
      method: PaymentMethod;
      reference?: string;
      recordedBy?: string;
      paidAt?: string;
    }
  ) {
    return apiRequest<{ item: IndependentVotelineItem }>(
      `/api/fees/independent-votelines/${itemId}/payments`,
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  deleteIndependentVoteline(tenantId: string, itemId: string, reason?: string) {
    return apiRequest<{ deleted: boolean }>(`/api/fees/independent-votelines/${itemId}`, {
      method: 'DELETE',
      tenantId,
      body: reason ? JSON.stringify({ reason }) : undefined,
    });
  },

  saveMpesaConfig(
    tenantId: string,
    payload: {
      enabled: boolean;
      environment: MpesaEnvironment;
      paybillNumber: string;
      accountName: string;
      accountReferenceFormat: string;
      settlementBank?: string;
      regenerateSecret?: boolean;
    }
  ) {
    return apiRequest<{
      tenant: Tenant;
      mpesaConfig: TenantMpesaConfig;
      webhookCallbackUrl?: string;
    }>('/api/finance/mpesa/config', {
      method: 'PUT',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  receiveMpesaPaybillPayment(
    tenantId: string,
    payload: {
      paybillNumber: string;
      accountReference: string;
      amount: number;
      msisdn: string;
      mpesaReceipt?: string;
    }
  ) {
    return apiRequest<{
      tenantId: string;
      tenantName: string;
      paybillNumber: string;
      status: 'Unverified';
      transaction: MpesaTransactionLog;
      reconciliationLine: ReconciliationLine;
    }>('/api/finance/mpesa/receive', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  createExpense(
    tenantId: string,
    payload: {
      title: string;
      category: ExpenseCategory;
      vendor: string;
      amount: number;
      paymentMethod: PaymentMethod;
      reference?: string;
      expenseDate?: string;
      status?: ExpenseStatus;
      recordedBy?: string;
      notes?: string;
      attachments?: Array<{
        fileName: string;
        mimeType?: string;
        fileSize?: number;
        docType?: ExpenseAttachmentType;
        dataUrl: string;
        uploadedBy?: string;
      }>;
    }
  ) {
    return apiRequest<{ expense: SchoolExpense }>('/api/finance/expenses', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  addExpenseAttachment(
    tenantId: string,
    expenseId: string,
    payload: {
      fileName: string;
      mimeType?: string;
      fileSize?: number;
      docType?: ExpenseAttachmentType;
      dataUrl: string;
      uploadedBy?: string;
    }
  ) {
    return apiRequest<{ expense: SchoolExpense }>(
      `/api/finance/expenses/${expenseId}/attachments`,
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  deleteExpenseAttachment(tenantId: string, expenseId: string, attachmentId: string) {
    return apiRequest<{ expense: SchoolExpense }>(
      `/api/finance/expenses/${expenseId}/attachments/${attachmentId}`,
      {
        method: 'DELETE',
        tenantId,
      }
    );
  },

  updateExpenseStatus(tenantId: string, expenseId: string, status: ExpenseStatus) {
    return apiRequest<{ expense: SchoolExpense }>(`/api/finance/expenses/${expenseId}`, {
      method: 'PATCH',
      tenantId,
      body: JSON.stringify({ status }),
    });
  },

  deleteExpense(tenantId: string, expenseId: string, reason?: string) {
    return apiRequest<{ deleted: boolean }>(`/api/finance/expenses/${expenseId}`, {
      method: 'DELETE',
      tenantId,
      body: reason ? JSON.stringify({ reason }) : undefined,
    });
  },

  reverseExpense(tenantId: string, expenseId: string, reason: string) {
    return apiRequest<{ expense: SchoolExpense }>(`/api/finance/expenses/${expenseId}/reverse`, {
      method: 'POST',
      tenantId,
      body: JSON.stringify({ reason }),
    });
  },

  getFinanceAuditLogs(tenantId: string, limit = 150) {
    return apiRequest<{ logs: FinanceAuditEntry[] }>(
      `/api/finance/audit-logs?limit=${encodeURIComponent(String(limit))}`,
      { tenantId }
    );
  },

  verifyEtimsReceipt(
    tenantId: string,
    payload: {
      expenseId?: string;
      supplierName: string;
      supplierKraPin: string;
      cuInvoiceNumber: string;
      receiptDate?: string;
      taxableAmount?: number;
      vatAmount?: number;
      totalAmount: number;
      exemptVat?: boolean;
      checkedBy?: string;
    }
  ) {
    return apiRequest<{ record: EtimsVerificationRecord }>('/api/finance/etims/verify', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteEtimsCheck(tenantId: string, checkId: string, reason?: string) {
    return apiRequest<{ deleted: boolean }>(`/api/finance/etims/${checkId}`, {
      method: 'DELETE',
      tenantId,
      body: reason ? JSON.stringify({ reason }) : undefined,
    });
  },

  importReconciliationLines(
    tenantId: string,
    lines: Array<{
      channel: ReconciliationChannel;
      accountName?: string;
      transactionDate?: string;
      statementRef: string;
      narration: string;
      direction: 'Credit' | 'Debit';
      amount: number;
      notes?: string;
    }>
  ) {
    return apiRequest<{
      imported: ReconciliationLine[];
      matchedCount: number;
      unmatchedCount: number;
    }>('/api/finance/reconciliation/import', {
      method: 'POST',
      tenantId,
      body: JSON.stringify({ lines }),
    });
  },

  autoMatchReconciliation(tenantId: string) {
    return apiRequest<{ matchedCount: number }>('/api/finance/reconciliation/auto-match', {
      method: 'POST',
      tenantId,
    });
  },

  updateReconciliationLine(
    tenantId: string,
    lineId: string,
    payload: {
      status: ReconciliationStatus;
      matchedType?: 'Fee Payment' | 'Expense Voucher';
      matchedRecordId?: string;
      matchedLabel?: string;
      notes?: string;
    }
  ) {
    return apiRequest<{ line: ReconciliationLine }>(`/api/finance/reconciliation/${lineId}`, {
      method: 'PATCH',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteReconciliationLine(tenantId: string, lineId: string, reason?: string) {
    return apiRequest<{ deleted: boolean }>(`/api/finance/reconciliation/${lineId}`, {
      method: 'DELETE',
      tenantId,
      body: reason ? JSON.stringify({ reason }) : undefined,
    });
  },

  generatePayrollRun(tenantId: string, payPeriod: string) {
    return apiRequest<{ entries: PayrollEntry[] }>('/api/finance/payroll/generate', {
      method: 'POST',
      tenantId,
      body: JSON.stringify({ payPeriod }),
    });
  },

  upsertPayrollEntry(
    tenantId: string,
    payload: {
      id?: string;
      payPeriod: string;
      staffId?: string;
      staffName: string;
      staffCategory: 'Teaching' | 'Non-Teaching';
      designation: string;
      basicSalary: number;
      allowances: number;
      saccoOrLoan?: number;
      autoComputeStatutory?: boolean;
      paye?: number;
      nssf?: number;
      shif?: number;
      housingLevy?: number;
      status?: PayrollStatus;
    }
  ) {
    return apiRequest<{ entry: PayrollEntry }>('/api/finance/payroll', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  updatePayrollStatus(tenantId: string, entryId: string, status: PayrollStatus) {
    return apiRequest<{ entry: PayrollEntry }>(`/api/finance/payroll/${entryId}/status`, {
      method: 'PATCH',
      tenantId,
      body: JSON.stringify({ status }),
    });
  },

  deletePayrollEntry(tenantId: string, entryId: string, reason?: string) {
    return apiRequest<{ deleted: boolean }>(`/api/finance/payroll/${entryId}`, {
      method: 'DELETE',
      tenantId,
      body: reason ? JSON.stringify({ reason }) : undefined,
    });
  },

  reversePayrollEntry(tenantId: string, entryId: string, reason: string) {
    return apiRequest<{ entry: PayrollEntry }>(`/api/finance/payroll/${entryId}/reverse`, {
      method: 'POST',
      tenantId,
      body: JSON.stringify({ reason }),
    });
  },

  upsertBudgetAllocation(
    tenantId: string,
    payload: {
      id?: string;
      category: string;
      allocatedAmount: number;
      fiscalYear?: string;
      term?: string;
      notes?: string;
    }
  ) {
    return apiRequest<{ budget: BudgetAllocation }>('/api/finance/budgets', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  approveBudgetAllocation(
    tenantId: string,
    payload: {
      budgetId?: string;
      category?: string;
      fiscalYear?: string;
      term?: string;
      status: 'Draft' | 'Pending Approval' | 'Approved' | 'Rejected';
      approvedBy?: string;
      approvalNotes?: string;
    }
  ) {
    return apiRequest<{ budget: BudgetAllocation }>('/api/finance/budgets/approval', {
      method: 'PATCH',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  createApprovalRecord(
    tenantId: string,
    payload: {
      committee: ApprovalCommittee;
      subject: string;
      linkedExpenseId?: string;
      amount: number;
      meetingDate?: string;
      minuteReference: string;
      chairpersonName: string;
      secretaryName: string;
      bursarName?: string;
      decision?: ApprovalDecision;
      remarks?: string;
    }
  ) {
    return apiRequest<{ record: ApprovalSignOffRecord }>('/api/finance/approvals', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  updateApprovalDecision(
    tenantId: string,
    recordId: string,
    payload: { decision: ApprovalDecision; remarks?: string }
  ) {
    return apiRequest<{ record: ApprovalSignOffRecord }>(`/api/finance/approvals/${recordId}`, {
      method: 'PATCH',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteApprovalRecord(tenantId: string, recordId: string, reason?: string) {
    return apiRequest<{ deleted: boolean }>(`/api/finance/approvals/${recordId}`, {
      method: 'DELETE',
      tenantId,
      body: reason ? JSON.stringify({ reason }) : undefined,
    });
  },

  // Accrual Financial Statements Add-On (inside Finance & Accounting)
  setTenantAccrualStatementsEnabled(tenantId: string, enabled: boolean, viaDev = false) {
    const path = viaDev
      ? `/api/dev/tenants/${tenantId}/financial-statements`
      : `/api/tenants/${tenantId}/financial-statements`;
    return apiRequest<{ tenant: Tenant }>(path, {
      method: 'PUT',
      tenantId: viaDev ? undefined : tenantId,
      body: JSON.stringify({ enabled }),
    });
  },

  getFinancialStatementsBundle(tenantId: string) {
    return apiRequest<{
      currency: CurrencyCode;
      accrualStatementsEnabled: boolean;
      fsLastBackupAt?: string;
      fsBackupOverdueDays: number;
      financialYears: FsFinancialYear[];
      fundAccounts: FsFundAccount[];
      trialBalanceLines: FsTrialBalanceLine[];
      depreciationItems: FsDepreciationItem[];
      feeArrears: FsFeeArrearsItem[];
      otherPayables: FsOtherPayableItem[];
      accruals: FsAccrualItem[];
      inventoryItems: FsInventoryItem[];
      notes: FsNoteItem[];
      approvals: FsApprovalRecord[];
      budgets: BudgetAllocation[];
    }>('/api/finance/statements', { tenantId });
  },

  seedSampleFinancialStatements(tenantId: string) {
    return apiRequest<{ financialYears: FsFinancialYear[] }>(
      '/api/finance/statements/seed-sample',
      { method: 'POST', tenantId }
    );
  },

  updateFsSettings(tenantId: string, payload: { fsBackupOverdueDays: number }) {
    return apiRequest<{ fsBackupOverdueDays: number }>('/api/finance/statements/settings', {
      method: 'PUT',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  upsertFsFinancialYear(
    tenantId: string,
    payload: Omit<FsFinancialYear, 'id' | 'tenantId' | 'createdAt' | 'updatedAt' | 'preparedBy'> & { id?: string }
  ) {
    return apiRequest<{ financialYear: FsFinancialYear }>('/api/finance/statements/years', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  upsertFsFundAccount(
    tenantId: string,
    payload: { id?: string; name: string; code: string; description?: string; sortOrder?: number }
  ) {
    return apiRequest<{ fundAccount: FsFundAccount }>('/api/finance/statements/funds', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteFsFundAccount(tenantId: string, id: string) {
    return apiRequest<{ deletedId: string }>(`/api/finance/statements/funds/${id}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  upsertFsTrialBalanceLine(
    tenantId: string,
    payload: Omit<FsTrialBalanceLine, 'id' | 'tenantId' | 'updatedAt'> & { id?: string }
  ) {
    return apiRequest<{ line: FsTrialBalanceLine }>('/api/finance/statements/trial-balance', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteFsTrialBalanceLine(tenantId: string, id: string) {
    return apiRequest<{ deletedId: string }>(`/api/finance/statements/trial-balance/${id}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  importFsTrialBalance(
    tenantId: string,
    payload: {
      financialYearId: string;
      defaultFundAccountId?: string;
      mode: 'preview' | 'commit';
      fileBase64?: string;
      csvText?: string;
      columnMap?: Record<string, string>;
    }
  ) {
    return apiRequest<{
      mode: 'preview' | 'commit';
      totalRows: number;
      validCount: number;
      errorCount: number;
      errors: Array<{ rowNumber: number; field: string; message: string }>;
      preview?: Array<{
        rowNumber: number;
        fundAccountId: string;
        fundName: string;
        accountCode: string;
        description: string;
        noteRef: string;
        category: string;
        originalBudget: number;
        debit: number;
        credit: number;
        capitationPct: number;
        commitment: number;
        comparativeAmount: number;
      }>;
      inserted?: number;
      updated?: number;
    }>('/api/finance/statements/trial-balance/import', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  upsertFsDepreciation(
    tenantId: string,
    payload: Omit<FsDepreciationItem, 'id' | 'tenantId' | 'updatedAt'> & { id?: string }
  ) {
    return apiRequest<{ item: FsDepreciationItem }>('/api/finance/statements/depreciation', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteFsDepreciation(tenantId: string, id: string) {
    return apiRequest<{ deletedId: string }>(`/api/finance/statements/depreciation/${id}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  upsertFsFeeArrears(
    tenantId: string,
    payload: Omit<FsFeeArrearsItem, 'id' | 'tenantId' | 'updatedAt' | 'source'> & { id?: string }
  ) {
    return apiRequest<{ item: FsFeeArrearsItem }>('/api/finance/statements/arrears', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  syncFsFeeArrears(tenantId: string, financialYearId: string) {
    return apiRequest<{ syncedCount: number; totalAmount: number; items: FsFeeArrearsItem[] }>(
      '/api/finance/statements/arrears/sync',
      { method: 'POST', tenantId, body: JSON.stringify({ financialYearId }) }
    );
  },

  deleteFsFeeArrears(tenantId: string, id: string) {
    return apiRequest<{ deletedId: string }>(`/api/finance/statements/arrears/${id}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  upsertFsOtherPayable(
    tenantId: string,
    payload: Omit<FsOtherPayableItem, 'id' | 'tenantId' | 'updatedAt'> & { id?: string }
  ) {
    return apiRequest<{ item: FsOtherPayableItem }>('/api/finance/statements/payables', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteFsOtherPayable(tenantId: string, id: string) {
    return apiRequest<{ deletedId: string }>(`/api/finance/statements/payables/${id}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  upsertFsAccrual(
    tenantId: string,
    payload: Omit<FsAccrualItem, 'id' | 'tenantId' | 'updatedAt'> & { id?: string }
  ) {
    return apiRequest<{ item: FsAccrualItem }>('/api/finance/statements/accruals', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteFsAccrual(tenantId: string, id: string) {
    return apiRequest<{ deletedId: string }>(`/api/finance/statements/accruals/${id}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  upsertFsInventory(
    tenantId: string,
    payload: Omit<FsInventoryItem, 'id' | 'tenantId' | 'updatedAt'> & { id?: string }
  ) {
    return apiRequest<{ item: FsInventoryItem }>('/api/finance/statements/inventory', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteFsInventory(tenantId: string, id: string) {
    return apiRequest<{ deletedId: string }>(`/api/finance/statements/inventory/${id}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  upsertFsNote(
    tenantId: string,
    payload: Omit<FsNoteItem, 'id' | 'tenantId' | 'updatedAt'> & { id?: string }
  ) {
    return apiRequest<{ item: FsNoteItem }>('/api/finance/statements/notes', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  deleteFsNote(tenantId: string, id: string) {
    return apiRequest<{ deletedId: string }>(`/api/finance/statements/notes/${id}`, {
      method: 'DELETE',
      tenantId,
    });
  },

  prepareFsApproval(tenantId: string, payload: { financialYearId: string; remarks?: string }) {
    return apiRequest<{ approval: FsApprovalRecord }>(
      '/api/finance/statements/approvals/prepare',
      { method: 'POST', tenantId, body: JSON.stringify(payload) }
    );
  },

  approveFsStatements(tenantId: string, payload: { financialYearId: string; remarks?: string }) {
    return apiRequest<{ approval: FsApprovalRecord }>(
      '/api/finance/statements/approvals/approve',
      { method: 'POST', tenantId, body: JSON.stringify(payload) }
    );
  },

  reopenFsStatements(tenantId: string, payload: { financialYearId: string; reason: string }) {
    return apiRequest<{ approval: FsApprovalRecord }>(
      '/api/finance/statements/approvals/reopen',
      { method: 'POST', tenantId, body: JSON.stringify(payload) }
    );
  },

  downloadFsBackup(tenantId: string) {
    return apiRequest<Record<string, unknown>>('/api/finance/statements/backup', {
      tenantId,
    });
  },

  createAnnouncement(
    tenantId: string,
    payload: {
      title: string;
      body: string;
      audience: Announcement['audience'];
      priority: Announcement['priority'];
      authorName: string;
      authorRole: UserRole;
    }
  ) {
    return apiRequest<{ announcement: Announcement }>('/api/communications/announcements', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  createMessage(
    tenantId: string,
    payload: { channel: string; senderName: string; senderRole: UserRole; body: string }
  ) {
    return apiRequest<{ message: DirectMessage }>('/api/communications/messages', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  logWhatsAppDispatch(
    tenantId: string,
    payload: {
      category: WhatsAppDispatchCategory;
      studentId: string;
      studentName: string;
      guardianName: string;
      guardianPhone: string;
      referenceLabel: string;
      messagePreview: string;
      sentBy: string;
    }
  ) {
    return apiRequest<{ record: WhatsAppDispatchRecord }>('/api/communications/whatsapp-log', {
      method: 'POST',
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  markNotificationsRead(tenantId: string, notificationId?: string) {
    return apiRequest<{ ok: boolean }>('/api/notifications/read', {
      method: 'POST',
      tenantId,
      body: JSON.stringify({ notificationId }),
    });
  },

  // Isolated Developer Control Plane Endpoints (/api/dev/*)
  getDevTelemetry() {
    return devApiRequest<{ telemetry: DevPlatformTelemetry }>('/api/dev/telemetry');
  },

  devOnboardTenant(payload: {
    name: string;
    emailDomain?: string;
    location?: string;
    contactEmail?: string;
    contactPhone?: string;
    postalAddress?: string;
    curriculum?: string;
    academicYear?: string;
    currentTerm?: string;
    currency?: CurrencyCode;
    plan?: TenantPlan;
    status?: TenantStatus;
    learnerCap?: number;
    subscriptionCycle?: SubscriptionCycle;
    renewalDate?: string;
    accessStartsAt?: string;
    accessExpiresAt?: string;
    accessDurationValue?: number;
    accessDurationUnit?: AccessPeriodUnit;
    autoFreezeOnExpiry?: boolean;
    branding?: Partial<TenantBranding>;
    adminFullName: string;
    adminEmail?: string;
    adminPhone?: string;
    adminPassword?: string;
  }) {
    return devApiRequest<{
      tenant: Tenant;
      adminUser: {
        fullName: string;
        email: string;
        oneTimePassword: string;
        mustChangePassword?: boolean;
      };
      auditEntry: AdminAuditEntry;
    }>('/api/dev/tenants', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  devUpdateTenantDetails(
    tenantId: string,
    payload: {
      name?: string;
      location?: string;
      contactEmail?: string;
      contactPhone?: string;
      postalAddress?: string;
    }
  ) {
    return devApiRequest<{ tenant: Tenant; auditEntry: AdminAuditEntry }>(
      `/api/dev/tenants/${tenantId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  devListTenantAccounts(tenantId: string) {
    return devApiRequest<{ tenant: Tenant; users: TenantUser[] }>(
      `/api/dev/tenants/${tenantId}/users`
    );
  },

  devCreateTenantAccount(
    tenantId: string,
    payload: {
      fullName: string;
      email: string;
      phone?: string;
      role: UserRole;
      password?: string;
      requirePasswordChange?: boolean;
    }
  ) {
    return devApiRequest<{ user: TenantUser; oneTimePassword: string; auditEntry: AdminAuditEntry }>(
      `/api/dev/tenants/${tenantId}/users`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  devResetTenantAccountPassword(
    tenantId: string,
    userId: string,
    payload: { newPassword?: string; requirePasswordChange?: boolean } = {}
  ) {
    return devApiRequest<{ user: TenantUser; oneTimePassword: string; auditEntry: AdminAuditEntry }>(
      `/api/dev/tenants/${tenantId}/users/${userId}/reset-password`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  devSetTenantAccountStatus(tenantId: string, userId: string, status: 'Active' | 'Disabled') {
    return devApiRequest<{ user: TenantUser; auditEntry: AdminAuditEntry }>(
      `/api/dev/tenants/${tenantId}/users/${userId}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
  },

  devUpdateSubscription(
    tenantId: string,
    payload: {
      plan?: TenantPlan;
      learnerCap?: number;
      subscriptionCycle?: SubscriptionCycle;
      renewalDate?: string;
      accessExpiresAt?: string;
      autoFreezeOnExpiry?: boolean;
    }
  ) {
    return devApiRequest<{ tenant: Tenant; auditEntry: AdminAuditEntry }>(
      `/api/dev/tenants/${tenantId}/subscription`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  devRecordSubscriptionPayment(
    tenantId: string,
    payload: {
      amount: number;
      currency?: CurrencyCode;
      method?: PaymentMethod;
      reference: string;
      durationValue?: number;
      durationUnit?: AccessPeriodUnit;
      accessExpiresAt?: string;
      notes?: string;
      plan?: TenantPlan;
      subscriptionCycle?: SubscriptionCycle;
    }
  ) {
    return devApiRequest<{
      tenant: Tenant;
      payment: TenantSubscriptionPayment;
      auditEntry: AdminAuditEntry;
    }>(`/api/dev/tenants/${tenantId}/record-payment`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  devToggleKillSwitch(
    tenantId: string,
    payload: {
      status: TenantStatus;
      reason?: string;
      accessExpiresAt?: string;
      disableAutoFreeze?: boolean;
    }
  ) {
    return devApiRequest<{ tenant: Tenant; auditEntry: AdminAuditEntry }>(
      `/api/dev/tenants/${tenantId}/kill-switch`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  getDevImpersonationTargets() {
    return devApiRequest<{ targets: DevImpersonationTarget[] }>('/api/dev/impersonation/targets');
  },

  async devStartImpersonation(payload: {
    tenantId: string;
    userId?: string;
    readOnly?: boolean;
  }): Promise<{ session: AuthSessionInfo; auditEntry: AdminAuditEntry }> {
    const currentDevSession = readCachedAuthSession();
    if (!currentDevSession || !isDeveloperRoleClient(currentDevSession.user.role)) {
      throw new Error('Developer authentication required to impersonate a school tenant.');
    }
    const result = await devApiRequest<{ session: AuthSessionInfo; auditEntry: AdminAuditEntry }>(
      '/api/dev/impersonate',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    writeCachedAuthSession(result.session);
    return result;
  },

  async devExitImpersonation(): Promise<AuthSessionInfo | null> {
    const active = readCachedAuthSession();
    try {
      const res = await apiRequest<{ auditEntry: AdminAuditEntry; session?: AuthSessionInfo }>(
        '/api/dev/impersonate/end',
        {
          method: 'POST',
          body: JSON.stringify({
            tenantId: active?.user.tenantId,
            targetEmail: active?.user.email,
          }),
        }
      );
      if (res.session) {
        writeCachedAuthSession(res.session);
        return res.session;
      }
    } catch {
      // fallback to verifyAuthSession below
    }
    return this.verifyAuthSession();
  },

  getDevAuditLogs(limit = 80) {
    return devApiRequest<{ logs: AdminAuditEntry[] }>(`/api/dev/audit-logs?limit=${limit}`);
  },

  getSystemHealth() {
    return apiRequest<{
      status: string;
      tenants: number;
      sessionSecretConfigured: boolean;
      persistentStorage: boolean;
      kvConfigured?: boolean;
      storageMode?: string;
    }>('/api/health', { skipAuth: true });
  },

  devExportDatabase(tenantId?: string) {
    const query = tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : '';
    return devApiRequest<{
      exportedAt: string;
      fileName: string;
      state: unknown;
    }>(`/api/dev/database/export${query}`);
  },

  async devExportDatabaseGz(tenantId?: string): Promise<{ blob: Blob; fileName: string }> {
    const activeAuth = readCachedAuthSession();
    if (!activeAuth || activeAuth.impersonator || !isDeveloperRoleClient(activeAuth.user.role)) {
      throw new Error('Developer authentication required.');
    }
    const params = new URLSearchParams({ format: 'gz' });
    if (tenantId) params.set('tenantId', tenantId);
    const response = await fetch(resolveApiUrl(`/api/dev/database/export?${params.toString()}`), {
      credentials: 'include',
    });
    if (!response.ok) {
      let msg = `Database export failed (${response.status}).`;
      try {
        const err = (await response.json()) as { error?: string };
        if (err?.error) msg = err.error;
      } catch {
        // ignore parse error
      }
      throw new Error(msg);
    }
    const disposition = response.headers.get('content-disposition') || '';
    const match = /filename="([^"]+)"/i.exec(disposition);
    const fileName =
      match?.[1] || `elimunest-backup-${new Date().toISOString().slice(0, 10)}.json.gz`;
    const blob = await response.blob();
    return { blob, fileName };
  },

  devRestoreDatabase(snapshot: unknown, mode?: 'replace' | 'merge') {
    const query = mode ? `?mode=${mode}` : '';
    return devApiRequest<{
      restoredTenants: number;
      restoredUsers: number;
      restoredStudents: number;
      auditEntry: AdminAuditEntry;
    }>(`/api/dev/database/restore${query}`, {
      method: 'POST',
      body: JSON.stringify(snapshot),
    });
  },

  async devRestoreDatabaseFile(
    file: File,
    mode?: 'replace' | 'merge'
  ): Promise<{
    restoredTenants: number;
    restoredUsers: number;
    restoredStudents: number;
    auditEntry: AdminAuditEntry;
  }> {
    const activeAuth = readCachedAuthSession();
    if (!activeAuth || activeAuth.impersonator || !isDeveloperRoleClient(activeAuth.user.role)) {
      throw new Error('Developer authentication required.');
    }
    const isGz = /\.gz$/i.test(file.name) || file.type === 'application/gzip';
    let bodyBlob: Blob = file;
    let sendAsGzip = isGz;
    if (!isGz && typeof CompressionStream !== 'undefined') {
      bodyBlob = await new Response(
        file.stream().pipeThrough(new CompressionStream('gzip'))
      ).blob();
      sendAsGzip = true;
    }
    const query = mode ? `?mode=${mode}` : '';
    if (sendAsGzip) {
      const headers: Record<string, string> = {
        'Content-Type': 'application/gzip',
      };
      const csrfToken = readCsrfCookieValue();
      if (csrfToken) headers['x-csrf-token'] = csrfToken;
      const response = await fetch(resolveApiUrl(`/api/dev/database/restore${query}`), {
        method: 'POST',
        credentials: 'include',
        headers,
        body: bodyBlob,
      });
      if (!response.ok) {
        let msg = `Restore failed (${response.status}).`;
        try {
          const err = (await response.json()) as { error?: string };
          if (err?.error) msg = err.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
      return (await response.json()) as {
        restoredTenants: number;
        restoredUsers: number;
        restoredStudents: number;
        auditEntry: AdminAuditEntry;
      };
    }
    const text = await file.text();
    const parsed = JSON.parse(text) as unknown;
    return this.devRestoreDatabase(parsed, mode);
  },

  getDevStatutoryRates() {
    return devApiRequest<{ schedules: PayrollStatutoryRateSchedule[] }>('/api/dev/statutory-rates');
  },

  saveDevStatutoryRate(payload: {
    id?: string;
    effectiveFrom: string;
    label: string;
    currency?: CurrencyCode;
    nssfLowerLimit: number;
    nssfUpperLimit: number;
    nssfRate: number;
    nssfMaxEmployee: number;
    shifRate: number;
    shifMin: number;
    housingLevyRate: number;
    nitaLevy: number;
    personalRelief: number;
    payeBands: PayeBand[];
  }) {
    return devApiRequest<{
      schedule: PayrollStatutoryRateSchedule;
      auditEntry: AdminAuditEntry;
    }>('/api/dev/statutory-rates', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Developer Control Plane — School Groups Layer
  listDevSchoolGroups() {
    return devApiRequest<DevSchoolGroupsOverview>('/api/dev/groups');
  },

  createDevSchoolGroup(payload: {
    name: string;
    description?: string;
    headquarters?: string;
    contactEmail?: string;
    contactPhone?: string;
    tenantIds?: string[];
    directorUserIds?: string[];
    pricing?: Partial<SchoolGroupPricingConfig>;
    status?: SchoolGroupStatus;
  }) {
    return devApiRequest<{ summary: DevSchoolGroupSummary; auditEntry: GroupAuditEntry }>(
      '/api/dev/groups',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  updateDevSchoolGroup(
    groupId: string,
    patch: {
      name?: string;
      description?: string;
      headquarters?: string;
      contactEmail?: string;
      contactPhone?: string;
      status?: SchoolGroupStatus;
      pricing?: Partial<SchoolGroupPricingConfig>;
    }
  ) {
    return devApiRequest<{ summary: DevSchoolGroupSummary; auditEntry: GroupAuditEntry }>(
      `/api/dev/groups/${encodeURIComponent(groupId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
  },

  setDevSchoolGroupTenants(groupId: string, tenantIds: string[]) {
    return devApiRequest<{ summary: DevSchoolGroupSummary; auditEntry: GroupAuditEntry }>(
      `/api/dev/groups/${encodeURIComponent(groupId)}/tenants`,
      {
        method: 'PUT',
        body: JSON.stringify({ tenantIds }),
      }
    );
  },

  inviteDevGroupDirector(
    groupId: string,
    payload: {
      fullName: string;
      email: string;
      phone?: string;
      password?: string;
      requirePasswordChange?: boolean;
    }
  ) {
    return devApiRequest<{
      director: TenantUser;
      oneTimePassword: string;
      summary: DevSchoolGroupSummary;
      auditEntry: GroupAuditEntry;
    }>(`/api/dev/groups/${encodeURIComponent(groupId)}/directors`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  setDevSchoolGroupDirectors(groupId: string, directorUserIds: string[]) {
    return devApiRequest<{ summary: DevSchoolGroupSummary; auditEntry: GroupAuditEntry }>(
      `/api/dev/groups/${encodeURIComponent(groupId)}/directors`,
      {
        method: 'PUT',
        body: JSON.stringify({ directorUserIds }),
      }
    );
  },

  setDevGroupDirectorStatus(userId: string, status: 'Active' | 'Disabled') {
    return devApiRequest<{ director: TenantUser; auditEntry: GroupAuditEntry }>(
      `/api/dev/groups/directors/${encodeURIComponent(userId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
  },

  resetDevGroupDirectorPassword(
    userId: string,
    payload: { newPassword?: string; requirePasswordChange?: boolean } = {}
  ) {
    return devApiRequest<{
      director: TenantUser;
      oneTimePassword: string;
      auditEntry: GroupAuditEntry;
    }>(`/api/dev/groups/directors/${encodeURIComponent(userId)}/reset-password`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Centralized Read-Only Group Director Analytics Portal
  getGroupDirectorAnalytics(groupId?: string) {
    const query = groupId ? `?groupId=${encodeURIComponent(groupId)}` : '';
    return apiRequest<GroupDirectorAnalyticsPayload>(`/api/group-director/analytics${query}`);
  },

  getGroupDirectorSchoolWorkspace(tenantId: string, groupId?: string) {
    const query = groupId ? `?groupId=${encodeURIComponent(groupId)}` : '';
    return apiRequest<TenantWorkspaceData>(
      `/api/group-director/schools/${encodeURIComponent(tenantId)}/workspace${query}`
    );
  },

  // Teacher Academics: Schemes of Work, Lesson Plans, Reviews, Visibility & Deadlines
  saveSchemeOfWork(
    tenantId: string,
    payload: {
      id?: string;
      academicYear?: string;
      term?: string;
      grade: string;
      section: string;
      subject: string;
      teacherId?: string;
      title?: string;
      referenceBook?: string;
      weeksCount?: number;
      weeks?: SchemeOfWorkWeek[];
      autoFillWeeks?: boolean;
      parentVisible?: boolean;
      parentSummary?: string;
      submitNow?: boolean;
      status?: AcademicDocumentStatus;
    }
  ) {
    const method = payload.id ? 'PUT' : 'POST';
    const path = payload.id
      ? `/api/academics/schemes/${encodeURIComponent(payload.id)}`
      : '/api/academics/schemes';
    return apiRequest<{ scheme: SchemeOfWork }>(path, {
      method,
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  submitSchemeOfWork(tenantId: string, schemeId: string) {
    return apiRequest<{ scheme: SchemeOfWork }>(
      `/api/academics/schemes/${encodeURIComponent(schemeId)}/submit`,
      { method: 'POST', tenantId }
    );
  },

  reviewSchemeOfWork(
    tenantId: string,
    schemeId: string,
    payload: {
      decision: 'Approved' | 'Revision Requested';
      reviewFeedback?: string;
      parentVisible?: boolean;
    }
  ) {
    return apiRequest<{ scheme: SchemeOfWork }>(
      `/api/academics/schemes/${encodeURIComponent(schemeId)}/review`,
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  setSchemeParentVisibility(tenantId: string, schemeId: string, parentVisible: boolean) {
    return apiRequest<{ scheme: SchemeOfWork }>(
      `/api/academics/schemes/${encodeURIComponent(schemeId)}/parent-visibility`,
      {
        method: 'PATCH',
        tenantId,
        body: JSON.stringify({ parentVisible }),
      }
    );
  },

  deleteSchemeOfWork(tenantId: string, schemeId: string) {
    return apiRequest<{ deleted: boolean }>(
      `/api/academics/schemes/${encodeURIComponent(schemeId)}`,
      { method: 'DELETE', tenantId }
    );
  },

  saveLessonPlan(
    tenantId: string,
    payload: {
      id?: string;
      schemeOfWorkId?: string;
      academicYear?: string;
      term?: string;
      weekNumber: number;
      lessonDate: string;
      periodNumber?: number;
      durationMinutes?: number;
      grade?: string;
      section?: string;
      subject?: string;
      teacherId?: string;
      strand?: string;
      subStrand?: string;
      lessonTitle: string;
      learningOutcomes: string;
      learningResources?: string;
      introductionActivity: string;
      lessonDevelopment: string;
      conclusionActivity: string;
      extendedHomework?: string;
      teacherReflection?: string;
      parentVisible?: boolean;
      submitNow?: boolean;
      status?: AcademicDocumentStatus;
    }
  ) {
    const method = payload.id ? 'PUT' : 'POST';
    const path = payload.id
      ? `/api/academics/lesson-plans/${encodeURIComponent(payload.id)}`
      : '/api/academics/lesson-plans';
    return apiRequest<{ lessonPlan: LessonPlan }>(path, {
      method,
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  submitLessonPlan(tenantId: string, lessonPlanId: string) {
    return apiRequest<{ lessonPlan: LessonPlan }>(
      `/api/academics/lesson-plans/${encodeURIComponent(lessonPlanId)}/submit`,
      { method: 'POST', tenantId }
    );
  },

  reviewLessonPlan(
    tenantId: string,
    lessonPlanId: string,
    payload: {
      decision: 'Approved' | 'Revision Requested';
      reviewFeedback?: string;
      parentVisible?: boolean;
    }
  ) {
    return apiRequest<{ lessonPlan: LessonPlan }>(
      `/api/academics/lesson-plans/${encodeURIComponent(lessonPlanId)}/review`,
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  setLessonPlanParentVisibility(tenantId: string, lessonPlanId: string, parentVisible: boolean) {
    return apiRequest<{ lessonPlan: LessonPlan }>(
      `/api/academics/lesson-plans/${encodeURIComponent(lessonPlanId)}/parent-visibility`,
      {
        method: 'PATCH',
        tenantId,
        body: JSON.stringify({ parentVisible }),
      }
    );
  },

  deleteLessonPlan(tenantId: string, lessonPlanId: string) {
    return apiRequest<{ deleted: boolean }>(
      `/api/academics/lesson-plans/${encodeURIComponent(lessonPlanId)}`,
      { method: 'DELETE', tenantId }
    );
  },

  saveRecordOfWork(
    tenantId: string,
    payload: {
      id?: string;
      schemeOfWorkId?: string;
      lessonPlanId?: string;
      academicYear?: string;
      term?: string;
      weekNumber: number;
      dateCovered: string;
      grade?: string;
      section?: string;
      subject?: string;
      teacherId?: string;
      strand?: string;
      subStrand?: string;
      workCovered: string;
      lessonsTaughtCount?: number;
      lessonsPlannedCount?: number;
      learnerMastery?: CbcLearnerMasteryLevel;
      coverageStatus?: RecordOfWorkCoverageStatus;
      challengesAndRemediation?: string;
      remarks?: string;
      parentSummary?: string;
      parentVisible?: boolean;
      submitNow?: boolean;
      status?: AcademicDocumentStatus;
    }
  ) {
    const method = payload.id ? 'PUT' : 'POST';
    const path = payload.id
      ? `/api/academics/records-of-work/${encodeURIComponent(payload.id)}`
      : '/api/academics/records-of-work';
    return apiRequest<{ recordOfWork: RecordOfWork }>(path, {
      method,
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  submitRecordOfWork(tenantId: string, recordId: string) {
    return apiRequest<{ recordOfWork: RecordOfWork }>(
      `/api/academics/records-of-work/${encodeURIComponent(recordId)}/submit`,
      { method: 'POST', tenantId }
    );
  },

  reviewRecordOfWork(
    tenantId: string,
    recordId: string,
    payload: {
      decision: 'Approved' | 'Revision Requested';
      reviewFeedback?: string;
      parentVisible?: boolean;
    }
  ) {
    return apiRequest<{ recordOfWork: RecordOfWork }>(
      `/api/academics/records-of-work/${encodeURIComponent(recordId)}/review`,
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  setRecordOfWorkParentVisibility(
    tenantId: string,
    recordId: string,
    parentVisible: boolean
  ) {
    return apiRequest<{ recordOfWork: RecordOfWork }>(
      `/api/academics/records-of-work/${encodeURIComponent(recordId)}/parent-visibility`,
      {
        method: 'PATCH',
        tenantId,
        body: JSON.stringify({ parentVisible }),
      }
    );
  },

  deleteRecordOfWork(tenantId: string, recordId: string) {
    return apiRequest<{ deleted: boolean }>(
      `/api/academics/records-of-work/${encodeURIComponent(recordId)}`,
      { method: 'DELETE', tenantId }
    );
  },

  saveLessonNote(
    tenantId: string,
    payload: {
      id?: string;
      schemeOfWorkId?: string;
      lessonPlanId?: string;
      academicYear?: string;
      term?: string;
      weekNumber: number;
      lessonDate: string;
      grade?: string;
      section?: string;
      subject?: string;
      teacherId?: string;
      submissionStatus: LessonNoteSubmissionStatus;
      remarks?: string;
    }
  ) {
    const method = payload.id ? 'PUT' : 'POST';
    const path = payload.id
      ? `/api/academics/lesson-notes/${encodeURIComponent(payload.id)}`
      : '/api/academics/lesson-notes';
    return apiRequest<{ lessonNote: LessonNote }>(path, {
      method,
      tenantId,
      body: JSON.stringify(payload),
    });
  },

  submitLessonNote(tenantId: string, noteId: string) {
    return apiRequest<{ lessonNote: LessonNote }>(
      `/api/academics/lesson-notes/${encodeURIComponent(noteId)}/submit`,
      { method: 'POST', tenantId }
    );
  },

  reviewLessonNote(
    tenantId: string,
    noteId: string,
    payload: {
      decision: 'Approved' | 'Revision Requested';
      reviewFeedback?: string;
      parentVisible?: boolean;
    }
  ) {
    return apiRequest<{ lessonNote: LessonNote }>(
      `/api/academics/lesson-notes/${encodeURIComponent(noteId)}/review`,
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  setLessonNoteParentVisibility(
    tenantId: string,
    noteId: string,
    parentVisible: boolean
  ) {
    return apiRequest<{ lessonNote: LessonNote }>(
      `/api/academics/lesson-notes/${encodeURIComponent(noteId)}/parent-visibility`,
      {
        method: 'PATCH',
        tenantId,
        body: JSON.stringify({ parentVisible }),
      }
    );
  },

  deleteLessonNote(tenantId: string, noteId: string) {
    return apiRequest<{ deleted: boolean }>(
      `/api/academics/lesson-notes/${encodeURIComponent(noteId)}`,
      { method: 'DELETE', tenantId }
    );
  },

  updateAcademicSubmissionConfig(
    tenantId: string,
    payload: Partial<AcademicSubmissionDeadlineConfig>
  ) {
    return apiRequest<{ config: AcademicSubmissionDeadlineConfig }>(
      '/api/academics/submission-config',
      {
        method: 'PUT',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },

  sendAcademicSubmissionReminder(
    tenantId: string,
    payload: { teacherIds?: string[]; targetLabel?: string; message?: string }
  ) {
    return apiRequest<{ ok: boolean; recipientCount: number; notification: NotificationItem }>(
      '/api/academics/submission-reminders',
      {
        method: 'POST',
        tenantId,
        body: JSON.stringify(payload),
      }
    );
  },
};

export function useTenantSocket(
  tenantId: string,
  onEvent: (event: WsServerEvent) => void,
  enabled = true
) {
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!tenantId || !enabled) {
      setConnected(false);
      return;
    }
    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = 1000;

    function connect() {
      if (!active || !tenantId || !enabled) return;
      // Browser sends the HttpOnly session cookie automatically on same-origin handshake.
      let socket: WebSocket;
      try {
        socket = new WebSocket(resolveWsUrl());
      } catch {
        setConnected(false);
        reconnectTimer = setTimeout(() => {
          retryDelay = Math.min(8000, retryDelay * 1.5);
          connect();
        }, retryDelay);
        return;
      }
      wsRef.current = socket;

      socket.onopen = () => {
        if (!active) return;
        setConnected(true);
        retryDelay = 1000;
        socket.send(JSON.stringify({ type: 'subscribe', tenantId }));
      };

      socket.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data) as WsServerEvent;
          onEventRef.current(parsed);
        } catch {
          // ignore malformed frame
        }
      };

      socket.onclose = () => {
        if (!active) return;
        setConnected(false);
        reconnectTimer = setTimeout(() => {
          retryDelay = Math.min(8000, retryDelay * 1.5);
          connect();
        }, retryDelay);
      };

      socket.onerror = () => {
        socket.close();
      };
    }

    connect();

    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [Boolean(tenantId), enabled]);

  useEffect(() => {
    if (tenantId && enabled && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'subscribe', tenantId }));
    }
  }, [tenantId, enabled]);

  return { connected };
}
