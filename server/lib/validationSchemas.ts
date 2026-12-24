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

/* ============================================================================
 * ACCRUAL FINANCIAL STATEMENTS VALIDATION SCHEMAS
 * Strict integer minor-unit money validation; server sets tenantId/actors.
 * ============================================================================ */

const MINOR_UNIT_INT = z.coerce
  .number()
  .finite('Amount must be a finite number.')
  .refine((v) => Number.isInteger(v), 'Amount must be an integer in minor units (cents).')
  .min(-100_000_000_000, 'Amount is below allowed ceiling.')
  .max(100_000_000_000, 'Amount exceeds allowed ceiling.');

const NON_NEG_MINOR_UNIT_INT = z.coerce
  .number()
  .finite('Amount must be a finite number.')
  .refine((v) => Number.isInteger(v), 'Amount must be an integer in minor units (cents).')
  .min(0, 'Amount cannot be negative.')
  .max(100_000_000_000, 'Amount exceeds allowed ceiling.');

const ISO_DATE = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be formatted as YYYY-MM-DD.');

export const fsAccountCategorySchema = z.enum([
  'revenue',
  'gain',
  'expense',
  'depreciation_expense',
  'cash',
  'receivable',
  'inventory',
  'ppe_cost',
  'accumulated_depreciation',
  'other_asset',
  'payable',
  'accrual',
  'borrowing',
  'opening_net_assets',
  'reserve_adjustment',
]);

export const fsOpeningBalancesSchema = z
  .object({
    cash: MINOR_UNIT_INT.default(0),
    receivables: NON_NEG_MINOR_UNIT_INT.default(0),
    inventory: NON_NEG_MINOR_UNIT_INT.default(0),
    ppeCost: NON_NEG_MINOR_UNIT_INT.default(0),
    accumulatedDepreciation: NON_NEG_MINOR_UNIT_INT.default(0),
    otherAssets: NON_NEG_MINOR_UNIT_INT.default(0),
    payables: NON_NEG_MINOR_UNIT_INT.default(0),
    accruals: NON_NEG_MINOR_UNIT_INT.default(0),
    borrowings: NON_NEG_MINOR_UNIT_INT.default(0),
    netAssets: MINOR_UNIT_INT.default(0),
  })
  .strict();

export const fsFinancialYearSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
    label: z.string().trim().min(2).max(40),
    startDate: ISO_DATE,
    endDate: ISO_DATE,
    status: z.enum(['open', 'closed']).optional(),
    comparativeYearLabel: z.string().trim().max(40).optional(),
    signedByPrincipal: z.string().trim().max(120).optional(),
    openingBalances: fsOpeningBalancesSchema.optional(),
  })
  .strict()
  .refine((d) => d.endDate >= d.startDate, {
    message: 'End date must be on or after start date.',
    path: ['endDate'],
  });

export const fsFundAccountSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
    name: z.string().trim().min(2).max(80),
    code: z.string().trim().min(1).max(20),
    description: z.string().trim().max(240).optional(),
    sortOrder: z.coerce.number().int().min(0).max(999).optional(),
  })
  .strict();

export const fsTrialBalanceLineSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
    financialYearId: z.string().trim().min(1).max(80),
    fundAccountId: z.string().trim().min(1).max(80),
    accountCode: z.string().trim().max(32).default(''),
    description: z.string().trim().min(2).max(180),
    noteRef: z.string().trim().max(32).default(''),
    category: fsAccountCategorySchema,
    originalBudget: NON_NEG_MINOR_UNIT_INT.default(0),
    debit: NON_NEG_MINOR_UNIT_INT.default(0),
    credit: NON_NEG_MINOR_UNIT_INT.default(0),
    capitationPct: z.coerce.number().finite().min(0).max(100).default(0),
    commitment: NON_NEG_MINOR_UNIT_INT.default(0),
    comparativeAmount: MINOR_UNIT_INT.default(0),
    importKey: z.string().trim().max(120).optional(),
  })
  .strict();

export const fsDepreciationItemSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
    financialYearId: z.string().trim().min(1).max(80),
    assetName: z.string().trim().min(2).max(140),
    category: z.string().trim().min(2).max(80),
    cost: NON_NEG_MINOR_UNIT_INT,
    ratePct: z.coerce.number().finite().min(0).max(100),
    accumulated: NON_NEG_MINOR_UNIT_INT.default(0),
    charge: NON_NEG_MINOR_UNIT_INT.default(0),
    notes: z.string().trim().max(300).optional(),
  })
  .strict();

export const fsFeeArrearsItemSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
    financialYearId: z.string().trim().min(1).max(80),
    invoiceId: z.string().trim().max(80).optional(),
    studentId: z.string().trim().max(80).optional(),
    referenceLabel: z.string().trim().min(1).max(80),
    classLabel: z.string().trim().min(1).max(60),
    amount: NON_NEG_MINOR_UNIT_INT,
    dueDate: ISO_DATE,
  })
  .strict();

export const fsOtherPayableItemSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
    financialYearId: z.string().trim().min(1).max(80),
    creditor: z.string().trim().min(2).max(140),
    description: z.string().trim().min(2).max(200),
    amount: NON_NEG_MINOR_UNIT_INT,
    dueDate: ISO_DATE.optional().or(z.literal('')),
    reference: z.string().trim().max(80).optional(),
  })
  .strict();

export const fsAccrualItemSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
    financialYearId: z.string().trim().min(1).max(80),
    description: z.string().trim().min(2).max(200),
    category: z.string().trim().min(2).max(80),
    amount: NON_NEG_MINOR_UNIT_INT,
    periodEnd: ISO_DATE,
    reference: z.string().trim().max(80).optional(),
  })
  .strict();

export const fsInventoryItemSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
    financialYearId: z.string().trim().min(1).max(80),
    itemName: z.string().trim().min(2).max(140),
    category: z.string().trim().min(2).max(80),
    unit: z.string().trim().min(1).max(40),
    qtyOnHand: z.coerce.number().int().min(0).max(1_000_000),
    unitCost: NON_NEG_MINOR_UNIT_INT,
  })
  .strict();

export const fsNoteItemSchema = z
  .object({
    id: z.string().trim().max(80).optional(),
    financialYearId: z.string().trim().min(1).max(80),
    noteNumber: z.string().trim().min(1).max(16),
    title: z.string().trim().min(2).max(160),
    description: z.string().trim().max(500).optional(),
    source: z.enum([
      'manual',
      'trial_balance',
      'depreciation_tracker',
      'fee_arrears_tracker',
      'other_payables_tracker',
      'accruals_tracker',
      'inventory_tracker',
    ]),
    manualAmount: MINOR_UNIT_INT.default(0),
    comparativeAmount: MINOR_UNIT_INT.default(0),
  })
  .strict();

export const fsImportTrialBalanceSchema = z
  .object({
    financialYearId: z.string().trim().min(1).max(80),
    defaultFundAccountId: z.string().trim().max(80).optional(),
    mode: z.enum(['preview', 'commit']).default('preview'),
    fileBase64: z.string().min(1).max(8_000_000).optional(),
    csvText: z.string().min(1).max(5_500_000).optional(),
    columnMap: z.record(z.string(), z.string()).optional(),
  })
  .strict()
  .refine((d) => Boolean(d.fileBase64 || d.csvText), {
    message: 'Provide either fileBase64 (.xlsx) or csvText (.csv).',
  });

export const fsApprovalPrepareSchema = z
  .object({
    financialYearId: z.string().trim().min(1).max(80),
    remarks: z.string().trim().max(500).optional(),
  })
  .strict();

export const fsApprovalApproveSchema = z
  .object({
    financialYearId: z.string().trim().min(1).max(80),
    remarks: z.string().trim().max(500).optional(),
  })
  .strict();

export const fsApprovalReopenSchema = z
  .object({
    financialYearId: z.string().trim().min(1).max(80),
    reason: z.string().trim().min(5, 'Provide a clear audit reason (min 5 characters).').max(500),
  })
  .strict();

export const fsSettingsSchema = z
  .object({
    fsBackupOverdueDays: z.coerce.number().int().min(1).max(365),
  })
  .strict();

export const fsToggleAddonSchema = z
  .object({
    enabled: z.boolean(),
  })
  .strict();

