import type {
  NonTeachingStaffProfile,
  Student,
  TeacherProfile,
  Tenant,
  TenantMpesaConfig,
  UserRole,
} from '../../src/shared/types.ts';

function sanitizeMpesaConfigForRole(
  cfg: TenantMpesaConfig | undefined,
  role: UserRole
): TenantMpesaConfig | undefined {
  if (!cfg) return undefined;

  if (role === 'Developer' || role === 'Super Admin' || role === 'Admin' || role === 'Bursar') {
    const clean: TenantMpesaConfig = {
      enabled: Boolean(cfg.enabled),
      environment: cfg.environment,
      paybillNumber: cfg.paybillNumber,
      accountName: cfg.accountName,
      accountReferenceFormat: cfg.accountReferenceFormat,
      hasWebhookSecret: Boolean(cfg.hasWebhookSecret),
      callbackUrl: cfg.callbackUrl,
      settlementBank: cfg.settlementBank,
      updatedAt: cfg.updatedAt,
      updatedBy: cfg.updatedBy,
    };
    return clean;
  }

  if (role === 'Parent') {
    if (!cfg.enabled) return undefined;
    return {
      enabled: true,
      environment: cfg.environment,
      paybillNumber: cfg.paybillNumber,
      accountName: cfg.accountName,
      accountReferenceFormat: cfg.accountReferenceFormat,
    };
  }

  // Student, Teacher, Registrar, Budget Approver do not receive M-Pesa settlement config
  return undefined;
}

export function sanitizeTeachersForRole(
  teachers: TeacherProfile[] | undefined,
  role: UserRole,
  ownEmail?: string
): TeacherProfile[] {
  const list = Array.isArray(teachers) ? teachers : [];
  const normOwn = (ownEmail || '').trim().toLowerCase();

  if (role === 'Developer' || role === 'Super Admin' || role === 'Admin' || role === 'Bursar') {
    return list.map((t) => ({
      id: t.id,
      name: t.name,
      email: t.email,
      phone: t.phone,
      department: t.department,
      subjects: [...(t.subjects || [])],
      assignedClasses: t.assignedClasses ? t.assignedClasses.map((a) => ({ ...a })) : undefined,
      unavailable: t.unavailable ? t.unavailable.map((u) => ({ ...u })) : undefined,
      maxLessonsPerDay: t.maxLessonsPerDay,
    }));
  }

  if (role === 'Teacher') {
    return list.map((t) => {
      const isSelf = Boolean(normOwn && t.email && t.email.trim().toLowerCase() === normOwn);
      return {
        id: t.id,
        name: t.name,
        email: isSelf ? t.email : '',
        phone: isSelf ? t.phone : '',
        department: t.department,
        subjects: [...(t.subjects || [])],
        assignedClasses: t.assignedClasses ? t.assignedClasses.map((a) => ({ ...a })) : undefined,
        unavailable: isSelf && t.unavailable ? t.unavailable.map((u) => ({ ...u })) : undefined,
        maxLessonsPerDay: isSelf ? t.maxLessonsPerDay : undefined,
      };
    });
  }

  if (role === 'Registrar') {
    return list.map((t) => ({
      id: t.id,
      name: t.name,
      email: '',
      phone: '',
      department: t.department,
      subjects: [...(t.subjects || [])],
      assignedClasses: t.assignedClasses ? t.assignedClasses.map((a) => ({ ...a })) : undefined,
      unavailable: t.unavailable ? t.unavailable.map((u) => ({ ...u })) : undefined,
      maxLessonsPerDay: t.maxLessonsPerDay,
    }));
  }

  // Budget Approver, Parent, Student: faculty name + subjects + class assignments only (no personal email/phone/schedule availability)
  return list.map((t) => ({
    id: t.id,
    name: t.name,
    email: '',
    phone: '',
    department: t.department,
    subjects: [...(t.subjects || [])],
    assignedClasses: t.assignedClasses ? t.assignedClasses.map((a) => ({ ...a })) : undefined,
  }));
}

export function sanitizeNonTeachingStaffForRole(
  staff: NonTeachingStaffProfile[] | undefined,
  role: UserRole
): NonTeachingStaffProfile[] {
  if (role !== 'Developer' && role !== 'Super Admin' && role !== 'Admin' && role !== 'Bursar') {
    return [];
  }
  const list = Array.isArray(staff) ? staff : [];
  return list.map((s) => ({
    id: s.id,
    name: s.name,
    role: s.role,
    department: s.department,
    phone: s.phone,
    email: s.email,
  }));
}

export function sanitizeTenantForRole(
  tenant: Tenant,
  role: UserRole,
  ownEmail?: string
): Tenant {
  const cleanMpesa = sanitizeMpesaConfigForRole(tenant.mpesaConfig, role);
  const cleanTeachers = sanitizeTeachersForRole(tenant.teachers, role, ownEmail);
  const cleanNonTeaching = sanitizeNonTeachingStaffForRole(tenant.nonTeachingStaff, role);

  const isAdminOrFinance =
    role === 'Developer' || role === 'Super Admin' || role === 'Admin' || role === 'Bursar';

  return {
    ...tenant,
    ...(cleanMpesa ? { mpesaConfig: cleanMpesa } : { mpesaConfig: undefined }),
    teachers: cleanTeachers,
    nonTeachingStaff: cleanNonTeaching,
    // Subscription billing history & payment references belong strictly to School Admins & Developers
    paymentHistory: isAdminOrFinance ? tenant.paymentHistory : undefined,
    lastPaymentAmount: isAdminOrFinance ? tenant.lastPaymentAmount : undefined,
    lastPaymentReference: isAdminOrFinance ? tenant.lastPaymentReference : undefined,
    lastPaymentAt: isAdminOrFinance ? tenant.lastPaymentAt : undefined,
  };
}

export function sanitizeStudentForPortal(student: Student): Student {
  return {
    id: student.id,
    tenantId: student.tenantId,
    studentCode: student.studentCode,
    upi: student.upi,
    fullName: student.fullName,
    grade: student.grade,
    section: student.section,
    parentUserId: student.parentUserId,
    studentUserId: student.studentUserId,
    guardianName: student.guardianName,
    guardianEmail: student.guardianEmail,
    guardianPhone: student.guardianPhone,
    gender: student.gender,
    dateOfBirth: student.dateOfBirth,
    enrolledAt: student.enrolledAt,
    status: student.status,
    creditBalance: student.creditBalance,
    registeredSubjects: student.registeredSubjects ? [...student.registeredSubjects] : undefined,
  };
}

export function canRoleAccessPayroll(role: UserRole): boolean {
  return role === 'Developer' || role === 'Super Admin' || role === 'Admin' || role === 'Bursar';
}

export function canRoleAccessFinanceWorkspace(role: UserRole): boolean {
  return (
    role === 'Developer' ||
    role === 'Super Admin' ||
    role === 'Admin' ||
    role === 'Bursar' ||
    role === 'Budget Approver'
  );
}
