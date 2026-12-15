import { z } from 'zod';

const BLOCKED_MASS_ASSIGNMENT_KEYS = new Set([
  'tenantId',
  'voided',
  'voidedAt',
  'voidedBy',
  'approvedBy',
  'approvedByUserId',
  'approvedAt',
  'createdByUserId',
  'tokenVersion',
  'passwordHash',
  'mustChangePassword',
  'isAdmin',
  'superAdmin',
  'paidAmount',
]);

export function assertNoMassAssignmentKeys(
  body: unknown,
  forbiddenExtra: string[] = [],
  options?: { allowKeys?: string[] }
): { ok: true } | { ok: false; field: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: true };
  }
  const allowSet = new Set(options?.allowKeys || []);
  const blocked = new Set([...BLOCKED_MASS_ASSIGNMENT_KEYS, ...forbiddenExtra]);
  for (const key of Object.keys(body as Record<string, unknown>)) {
    if (!allowSet.has(key) && blocked.has(key)) {
      return { ok: false, field: key };
    }
  }
  return { ok: true };
}

export const loginBodySchema = z
  .object({
    email: z.string().trim().email('Provide a valid email address.').max(160),
    password: z.string().min(1, 'Password is required.').max(200),
  })
  .strict();

export const registerUserBodySchema = z
  .object({
    tenantId: z.string().trim().max(80).optional(),
    fullName: z.string().trim().min(2, 'Full name is required.').max(120),
    email: z.string().trim().email('Provide a valid school email address.').max(160),
    phone: z.string().trim().max(32).optional(),
    password: z.string().min(1, 'Password is required.').max(200),
    studentCode: z.string().trim().max(64).optional(),
    guardianPhone: z.string().trim().max(32).optional(),
    role: z.string().trim().max(40).optional(),
  })
  .strict();

export const createStaffUserBodySchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(160),
    phone: z.string().trim().max(32).optional(),
    role: z.string().trim().min(2).max(60),
    roleLabel: z.string().trim().max(80).optional(),
    customRoleId: z.string().trim().max(80).optional(),
    password: z.string().min(1).max(200).optional(),
    allowedModules: z.array(z.string().trim().max(40)).optional(),
    moduleAccess: z.record(z.string(), z.enum(['none', 'read', 'edit'])).optional(),
    requirePasswordChange: z.boolean().optional(),
    studentId: z.string().trim().max(80).optional(),
    assignedGroups: z.array(z.string().trim().max(80)).optional(),
  })
  .strict();

export const mpesaC2bCallbackSchema = z
  .object({
    TransactionType: z.string().trim().max(80).optional(),
    TransID: z.string().trim().min(3, 'TransID is required.').max(64),
    mpesaReceipt: z.string().trim().min(3).max(64).optional(),
    TransTime: z.string().trim().max(40).optional(),
    TransAmount: z.coerce
      .number()
      .finite('TransAmount must be a finite number.')
      .positive('TransAmount must be greater than zero.')
      .max(10_000_000, 'TransAmount exceeds per-transaction ceiling.'),
    BusinessShortCode: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).optional(),
    ShortCode: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).optional(),
    paybillNumber: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).optional(),
    BillRefNumber: z.string().trim().min(1, 'BillRefNumber is required.').max(80),
    InvoiceNumber: z.string().trim().max(80).optional(),
    OrgAccountBalance: z.union([z.string(), z.number()]).optional(),
    ThirdPartyTransID: z.string().trim().max(80).optional(),
    MSISDN: z.string().trim().max(32).optional(),
    FirstName: z.string().trim().max(80).optional(),
    MiddleName: z.string().trim().max(80).optional(),
    LastName: z.string().trim().max(80).optional(),
  })
  .refine(
    (data) => Boolean((data.BusinessShortCode || data.ShortCode || data.paybillNumber || '').trim()),
    {
      message: 'BusinessShortCode is required.',
      path: ['BusinessShortCode'],
    }
  );

export const enrollStudentBodySchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    studentCode: z.string().trim().max(64).optional(),
    upi: z.string().trim().max(64).optional(),
    dateOfBirth: z.string().trim().min(4).max(32),
    gender: z.enum(['Female', 'Male', 'Non-binary']),
    grade: z.string().trim().min(2).max(40),
    section: z.string().trim().max(24).optional(),
    guardianName: z.string().trim().min(2).max(120),
    guardianPhone: z.string().trim().min(6).max(32),
    guardianEmail: z.string().trim().email().max(160).optional().or(z.literal('')),
    enrolledAt: z.string().trim().max(32).optional(),
    registeredSubjects: z.array(z.string().trim().max(80)).optional(),
  })
  .strict();

export const createExpenseBodySchema = z
  .object({
    title: z.string().trim().min(2).max(180),
    category: z.string().trim().min(2).max(80),
    vendor: z.string().trim().min(2).max(140),
    amount: z.coerce.number().finite().positive().max(100_000_000),
    paymentMethod: z.enum(['Bank Transfer', 'Card', 'Mobile Money', 'Cash']),
    reference: z.string().trim().max(80).optional(),
    expenseDate: z.string().trim().max(32).optional(),
    status: z.string().trim().max(40).optional(),
    recordedBy: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(1000).optional(),
    attachments: z
      .array(
        z.object({
          fileName: z.string().trim().min(1).max(160),
          mimeType: z.string().trim().max(80).optional(),
          fileSize: z.coerce.number().nonnegative().optional(),
          docType: z.string().trim().max(80).optional(),
          dataUrl: z.string().min(1),
          uploadedBy: z.string().trim().max(120).optional(),
        })
      )
      .max(6)
      .optional(),
  })
  .strict();
