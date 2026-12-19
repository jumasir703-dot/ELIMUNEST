import { randomUUID } from 'node:crypto';
import {
  DEFAULT_TENANT_BRANDING,
  DEFAULT_TIER_LEARNER_CAPS,
  deriveSchoolEmailDomain,
  isTenantAccessExpired,
  normalizeTenantPlan,
  PUBLIC_EMAIL_DOMAINS,
  sanitizeSchoolEmailDomain,
  type AccessPeriodUnit,
  type AdminAuditAction,
  type AdminAuditEntry,
  type AuthSessionInfo,
  type CurrencyCode,
  type DevImpersonationTarget,
  type DevPlatformTelemetry,
  type DevSchoolGroupsOverview,
  type DevSchoolGroupSummary,
  type GroupAuditEntry,
  type PayeBand,
  type PaymentMethod,
  type PayrollStatutoryRateSchedule,
  type SchoolGroupPricingConfig,
  type SchoolGroupStatus,
  type SubscriptionCycle,
  type Tenant,
  type TenantBranding,
  type TenantPlan,
  type TenantStatus,
  type TenantSubscriptionPayment,
  type TenantUser,
  type UserRole,
  validatePasswordStrength,
} from '../../src/shared/types.ts';
import {
  createUserSessionToken,
  generateOneTimePassword,
  isDeveloperRole,
} from '../middleware/adminAuth.ts';
import { ConflictError, TenantStore } from '../store.ts';

const RAW_ACCEPTED_PLANS = new Set(['basic', 'standard', 'premium', 'starter', 'growth', 'enterprise']);
function parseDeveloperPlan(raw?: string): TenantPlan | undefined {
  if (raw === undefined) return undefined;
  const norm = String(raw).trim().toLowerCase();
  if (!RAW_ACCEPTED_PLANS.has(norm)) {
    throw new ConflictError(`Unsupported subscription tier "${String(raw)}". Use Basic, Standard, or Premium.`, 400);
  }
  return normalizeTenantPlan(raw);
}
const ALLOWED_STATUSES = new Set<TenantStatus>(['Pending', 'Active', 'Trial', 'Suspended']);
const ALLOWED_CYCLES = new Set<SubscriptionCycle>(['Monthly', 'Annual']);
const ALLOWED_CURRENCIES = new Set<CurrencyCode>(['KES', 'USD']);
const HEX_COLOR_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

const ALLOWED_ACCESS_UNITS = new Set<AccessPeriodUnit>([
  'minutes',
  'hours',
  'days',
  'months',
  'years',
]);
const ALLOWED_PAYMENT_METHODS = new Set<PaymentMethod>([
  'Mobile Money',
  'Bank Transfer',
  'Card',
  'Cash',
]);

export interface DeveloperOnboardTenantPayload {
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
}

export class PlatformDeveloperService {
  private readonly store: TenantStore;

  constructor(store: TenantStore) {
    this.store = store;
  }

  private assertDeveloperActor(actor: TenantUser | undefined): TenantUser {
    if (!actor || !isDeveloperRole(actor.role)) {
      throw new ConflictError(
        'Forbidden: Isolated Developer Control Plane requires Developer role.',
        403
      );
    }
    return actor;
  }

  private recordAudit(
    actor: TenantUser,
    action: AdminAuditAction,
    tenantId: string,
    tenantName: string,
    summary: string
  ): AdminAuditEntry {
    return this.store.appendAdminAuditLog({
      id: `dev-audit-${randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actorRole: actor.role,
      actorEmail: actor.email,
      action,
      tenantId,
      tenantName,
      summary,
    });
  }

  getGlobalTelemetry(actor: TenantUser, wsConnectedClients: number): DevPlatformTelemetry {
    this.assertDeveloperActor(actor);
    return this.store.getPlatformTelemetrySnapshot(wsConnectedClients);
  }

  listAuditLogs(actor: TenantUser, limit = 80): AdminAuditEntry[] {
    this.assertDeveloperActor(actor);
    return this.store.listAdminAuditLogs(limit);
  }

  async onboardTenant(
    actor: TenantUser,
    raw: DeveloperOnboardTenantPayload
  ): Promise<{
    tenant: Tenant;
    adminUser: { fullName: string; email: string; oneTimePassword: string; mustChangePassword: boolean };
    auditEntry: AdminAuditEntry;
  }> {
    const verified = this.assertDeveloperActor(actor);

    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (name.length < 2) {
      throw new ConflictError('School tenant name must be at least 2 characters.', 400);
    }

    const existingTenants = this.store.listTenants();
    if (existingTenants.some((t) => t.name.trim().toLowerCase() === name.toLowerCase())) {
      throw new ConflictError(`A school tenant named "${name}" already exists.`, 409);
    }

    const emailDomain = sanitizeSchoolEmailDomain(
      raw.emailDomain || deriveSchoolEmailDomain(name)
    );
    if (!emailDomain || emailDomain.length < 2 || !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(emailDomain)) {
      throw new ConflictError('Provide a valid school email domain (e.g. academy.ac.ke).', 400);
    }
    if (PUBLIC_EMAIL_DOMAINS.has(emailDomain)) {
      throw new ConflictError(
        `Public domain "@${emailDomain}" cannot be assigned to a school tenant.`,
        400
      );
    }
    const domainClash = existingTenants.find(
      (t) => (t.emailDomain || deriveSchoolEmailDomain(t.slug)).toLowerCase() === emailDomain
    );
    if (domainClash) {
      throw new ConflictError(
        `Email domain "@${emailDomain}" is already bound to ${domainClash.name}.`,
        409
      );
    }

    const currency: CurrencyCode = raw.currency || 'KES';
    if (!ALLOWED_CURRENCIES.has(currency)) {
      throw new ConflictError(`Unsupported currency "${String(currency)}".`, 400);
    }

    const plan: TenantPlan = parseDeveloperPlan(raw.plan) || 'Standard';

    const status: TenantStatus = raw.status || 'Active';
    if (!ALLOWED_STATUSES.has(status)) {
      throw new ConflictError(`Unsupported status "${String(status)}".`, 400);
    }

    const subscriptionCycle: SubscriptionCycle = raw.subscriptionCycle || 'Annual';
    if (!ALLOWED_CYCLES.has(subscriptionCycle)) {
      throw new ConflictError(`Unsupported billing cycle "${String(subscriptionCycle)}".`, 400);
    }

    const learnerCap =
      typeof raw.learnerCap === 'number' && Number.isFinite(raw.learnerCap) && raw.learnerCap > 0
        ? Math.min(50000, Math.round(raw.learnerCap))
        : DEFAULT_TIER_LEARNER_CAPS[plan];

    const primaryColor =
      raw.branding?.primaryColor && HEX_COLOR_RE.test(raw.branding.primaryColor.trim())
        ? raw.branding.primaryColor.trim().toUpperCase()
        : DEFAULT_TENANT_BRANDING.primaryColor;
    const accentColor =
      raw.branding?.accentColor && HEX_COLOR_RE.test(raw.branding.accentColor.trim())
        ? raw.branding.accentColor.trim().toUpperCase()
        : DEFAULT_TENANT_BRANDING.accentColor;

    const adminFullName = (raw.adminFullName || '').trim() || 'Principal Administrator';
    const rawAdminEmail = (raw.adminEmail || '').trim().toLowerCase();
    let finalAdminEmail: string;
    if (rawAdminEmail.includes('@')) {
      const [local, dom] = rawAdminEmail.split('@');
      if (dom !== emailDomain) {
        throw new ConflictError(
          `Initial admin email domain "@${dom}" must match tenant domain "@${emailDomain}".`,
          400
        );
      }
      finalAdminEmail = `${local}@${emailDomain}`;
    } else {
      const localSlug =
        rawAdminEmail ||
        adminFullName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '.')
          .replace(/^\.|\.$/g, '') ||
        'principal';
      finalAdminEmail = `${localSlug}@${emailDomain}`;
    }

    if (
      this.store.listAllUsers().some((u) => u.email.toLowerCase() === finalAdminEmail.toLowerCase())
    ) {
      throw new ConflictError(`User email "${finalAdminEmail}" is already registered.`, 409);
    }

    const customAdminPassword =
      typeof raw.adminPassword === 'string' ? raw.adminPassword.trim() : '';
    if (customAdminPassword) {
      const pwErr = validatePasswordStrength(customAdminPassword);
      if (pwErr) {
        throw new ConflictError(pwErr, 400);
      }
    }
    const oneTimePassword = customAdminPassword || generateOneTimePassword();
    const requireFirstLoginChange = !customAdminPassword;

    if (
      raw.accessDurationUnit !== undefined &&
      !ALLOWED_ACCESS_UNITS.has(raw.accessDurationUnit)
    ) {
      throw new ConflictError(
        `Unsupported access duration unit "${String(raw.accessDurationUnit)}".`,
        400
      );
    }
    if (
      raw.accessDurationValue !== undefined &&
      (!Number.isFinite(Number(raw.accessDurationValue)) || Number(raw.accessDurationValue) <= 0)
    ) {
      throw new ConflictError('Access period duration must be greater than zero.', 400);
    }

    const tenant = this.store.createTenant({
      name,
      emailDomain,
      curriculum: (raw.curriculum || '').trim() || 'Kenyan CBC (Playgroup – Grade 12)',
      academicYear: (raw.academicYear || '').trim() || '2026–2027',
      currentTerm: (raw.currentTerm || '').trim() || 'Term 1',
      currency,
      plan,
      status,
      createdVia: 'developer',
      learnerCap,
      subscriptionCycle,
      renewalDate: raw.renewalDate,
      accessStartsAt: raw.accessStartsAt,
      accessExpiresAt: raw.accessExpiresAt,
      accessDurationValue:
        raw.accessDurationValue !== undefined ? Number(raw.accessDurationValue) : undefined,
      accessDurationUnit: raw.accessDurationUnit,
      autoFreezeOnExpiry: raw.autoFreezeOnExpiry,
      location: (raw.location || '').trim() || 'Nairobi, KE',
      contactEmail: (raw.contactEmail || '').trim() || finalAdminEmail,
      contactPhone: (raw.contactPhone || raw.adminPhone || '').trim() || '+254 700 000 000',
      postalAddress: (raw.postalAddress || '').trim() || (raw.location || '').trim() || 'Nairobi, KE',
      branding: {
        primaryColor,
        accentColor,
        sidebarColor: raw.branding?.sidebarColor || '',
        tagline: raw.branding?.tagline || '',
      },
      grades: [],
      subjects: [],
      rooms: [],
      leadTeacherName: adminFullName,
      leadTeacherEmail: finalAdminEmail,
      leadTeacherPhone: raw.adminPhone?.trim() || raw.contactPhone?.trim(),
    });

    const provisionedAdmin = await this.store.provisionTenantAdminAccount(
      tenant,
      adminFullName,
      finalAdminEmail,
      oneTimePassword,
      requireFirstLoginChange,
      raw.adminPhone?.trim() || raw.contactPhone?.trim()
    );

    const auditEntry = this.recordAudit(
      verified,
      'PROVISION_TENANT',
      tenant.id,
      tenant.name,
      `Developer provisioned ${tenant.name} (@${emailDomain}) on ${plan} tier (cap: ${learnerCap} learners, access until ${tenant.accessExpiresAt || tenant.renewalDate || 'N/A'}, auto-freeze: ${tenant.autoFreezeOnExpiry !== false ? 'ON' : 'OFF'}). Admin account created for ${finalAdminEmail} (${
        requireFirstLoginChange ? 'one-time password — change required on first login' : 'custom initial password set'
      }).`
    );

    return {
      tenant,
      adminUser: {
        fullName: adminFullName,
        email: finalAdminEmail,
        oneTimePassword: provisionedAdmin.oneTimePassword,
        mustChangePassword: requireFirstLoginChange,
      },
      auditEntry,
    };
  }

  listTenantAccounts(actor: TenantUser, tenantId: string): { tenant: Tenant; users: TenantUser[] } {
    this.assertDeveloperActor(actor);
    const tenant = this.store.getTenantById(tenantId);
    const users = this.store.listUsersForTenant(tenant.id);
    return { tenant, users };
  }

  async createTenantAccount(
    actor: TenantUser,
    tenantId: string,
    payload: {
      fullName: string;
      email: string;
      phone?: string;
      role: UserRole;
      password?: string;
      requirePasswordChange?: boolean;
    }
  ): Promise<{ user: TenantUser; oneTimePassword: string; auditEntry: AdminAuditEntry }> {
    const verified = this.assertDeveloperActor(actor);
    const tenant = this.store.getTenantById(tenantId);
    const created = await this.store.createTenantStaffUser(verified, tenant.id, payload);
    const auditEntry = this.recordAudit(
      verified,
      'MANAGE_TENANT_ACCOUNT',
      tenant.id,
      tenant.name,
      `Created ${created.user.role} account ${created.user.email} for ${tenant.name}.`
    );
    return { ...created, auditEntry };
  }

  async resetTenantAccountPassword(
    actor: TenantUser,
    tenantId: string,
    userId: string,
    payload: { newPassword?: string; requirePasswordChange?: boolean } = {}
  ): Promise<{ user: TenantUser; oneTimePassword: string; auditEntry: AdminAuditEntry }> {
    const verified = this.assertDeveloperActor(actor);
    const tenant = this.store.getTenantById(tenantId);
    const customPassword = typeof payload.newPassword === 'string' ? payload.newPassword.trim() : '';
    const updated = await this.store.updateTenantUserAccess(verified, tenant.id, userId, {
      resetOneTimePassword: !customPassword,
      newPassword: customPassword || undefined,
      requirePasswordChange: customPassword ? payload.requirePasswordChange === true : true,
    });
    const auditEntry = this.recordAudit(
      verified,
      'MANAGE_TENANT_ACCOUNT',
      tenant.id,
      tenant.name,
      `Reset password for ${updated.user.fullName} (${updated.user.email}, ${updated.user.role}) at ${tenant.name}.`
    );
    return {
      user: updated.user,
      oneTimePassword: updated.oneTimePassword || '',
      auditEntry,
    };
  }

  async updateTenantAccountStatus(
    actor: TenantUser,
    tenantId: string,
    userId: string,
    status: 'Active' | 'Disabled'
  ): Promise<{ user: TenantUser; auditEntry: AdminAuditEntry }> {
    const verified = this.assertDeveloperActor(actor);
    const tenant = this.store.getTenantById(tenantId);
    const updated = await this.store.updateTenantUserAccess(verified, tenant.id, userId, { status });
    const auditEntry = this.recordAudit(
      verified,
      'MANAGE_TENANT_ACCOUNT',
      tenant.id,
      tenant.name,
      `Set account status for ${updated.user.email} at ${tenant.name} to ${status}.`
    );
    return { user: updated.user, auditEntry };
  }

  updateSubscriptionLifecycle(
    actor: TenantUser,
    tenantId: string,
    patch: {
      plan?: TenantPlan;
      learnerCap?: number;
      subscriptionCycle?: SubscriptionCycle;
      renewalDate?: string;
      accessExpiresAt?: string;
      autoFreezeOnExpiry?: boolean;
    }
  ): { tenant: Tenant; auditEntry: AdminAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const current = this.store.getTenantById(tenantId);

    const parsedPlan = parseDeveloperPlan(patch.plan);
    if (patch.subscriptionCycle !== undefined && !ALLOWED_CYCLES.has(patch.subscriptionCycle)) {
      throw new ConflictError(`Unsupported billing cycle "${String(patch.subscriptionCycle)}".`, 400);
    }
    if (
      patch.learnerCap !== undefined &&
      (!Number.isFinite(patch.learnerCap) || patch.learnerCap < 1 || patch.learnerCap > 50000)
    ) {
      throw new ConflictError('Learner cap must be a valid integer between 1 and 50,000.', 400);
    }

    const updated = this.store.updateTenantLifecycle(tenantId, {
      plan: parsedPlan,
      learnerCap: patch.learnerCap,
      subscriptionCycle: patch.subscriptionCycle,
      renewalDate: patch.renewalDate,
      accessExpiresAt: patch.accessExpiresAt,
      autoFreezeOnExpiry: patch.autoFreezeOnExpiry,
    });

    const auditEntry = this.recordAudit(
      verified,
      'UPDATE_SUBSCRIPTION',
      updated.id,
      updated.name,
      `Updated subscription lifecycle (${current.plan} -> ${updated.plan}, cap: ${updated.learnerCap} learners, cycle: ${updated.subscriptionCycle}, access expires: ${updated.accessExpiresAt || updated.renewalDate || 'N/A'}).`
    );

    return { tenant: updated, auditEntry };
  }

  updateTenantDetails(
    actor: TenantUser,
    tenantId: string,
    patch: {
      name?: string;
      location?: string;
      contactEmail?: string;
      contactPhone?: string;
      postalAddress?: string;
    }
  ): { tenant: Tenant; auditEntry: AdminAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const current = this.store.getTenantById(tenantId);
    const previousName = current.name;

    const updated = this.store.updateTenantDetails(tenantId, patch);
    const summary =
      previousName !== updated.name
        ? `Renamed school tenant "${previousName}" -> "${updated.name}" (${updated.location}).`
        : `Updated identity metadata for ${updated.name} (${updated.location}).`;

    const auditEntry = this.recordAudit(
      verified,
      'UPDATE_TENANT_DETAILS',
      updated.id,
      updated.name,
      summary
    );

    return { tenant: updated, auditEntry };
  }

  recordSubscriptionPayment(
    actor: TenantUser,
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
  ): { tenant: Tenant; payment: TenantSubscriptionPayment; auditEntry: AdminAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const method: PaymentMethod = payload.method || 'Mobile Money';
    if (!ALLOWED_PAYMENT_METHODS.has(method)) {
      throw new ConflictError(`Unsupported payment method "${String(method)}".`, 400);
    }
    if (payload.currency !== undefined && !ALLOWED_CURRENCIES.has(payload.currency)) {
      throw new ConflictError(`Unsupported currency "${String(payload.currency)}".`, 400);
    }
    if (
      payload.durationUnit !== undefined &&
      !ALLOWED_ACCESS_UNITS.has(payload.durationUnit)
    ) {
      throw new ConflictError(`Unsupported duration unit "${String(payload.durationUnit)}".`, 400);
    }
    const parsedPlan = parseDeveloperPlan(payload.plan);
    if (
      payload.subscriptionCycle !== undefined &&
      !ALLOWED_CYCLES.has(payload.subscriptionCycle)
    ) {
      throw new ConflictError(
        `Unsupported billing cycle "${String(payload.subscriptionCycle)}".`,
        400
      );
    }

    const { tenant, payment } = this.store.recordTenantSubscriptionPayment(tenantId, {
      amount: Number(payload.amount),
      currency: payload.currency,
      method,
      reference: payload.reference,
      durationValue: payload.durationValue !== undefined ? Number(payload.durationValue) : undefined,
      durationUnit: payload.durationUnit,
      accessExpiresAt: payload.accessExpiresAt,
      notes: payload.notes,
      plan: parsedPlan,
      subscriptionCycle: payload.subscriptionCycle,
      recordedBy: verified.email,
    });

    const auditEntry = this.recordAudit(
      verified,
      'SUBSCRIPTION_PAYMENT_RESTORE',
      tenant.id,
      tenant.name,
      `Recorded subscription payment ${payment.currency} ${payment.amount.toLocaleString()} (${payment.method}, Ref: ${payment.reference}) for ${tenant.name}. Extended access (${payment.periodLabel}) until ${payment.newExpiresAt}; workspace active.`
    );

    return { tenant, payment, auditEntry };
  }

  toggleKillSwitch(
    actor: TenantUser,
    tenantId: string,
    payload: {
      status: TenantStatus;
      reason?: string;
      accessExpiresAt?: string;
      disableAutoFreeze?: boolean;
    }
  ): { tenant: Tenant; auditEntry: AdminAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const current = this.store.getTenantById(tenantId);
    if (!ALLOWED_STATUSES.has(payload.status)) {
      throw new ConflictError(`Unsupported status "${String(payload.status)}".`, 400);
    }

    if (
      payload.status !== 'Suspended' &&
      !payload.accessExpiresAt &&
      !payload.disableAutoFreeze &&
      isTenantAccessExpired(current)
    ) {
      throw new ConflictError(
        `${current.name}'s access period has lapsed (${current.accessExpiresAt || current.renewalDate}). Record a subscription payment or set a new future expiry date before restoring access.`,
        400
      );
    }

    const updated = this.store.updateTenantLifecycle(tenantId, {
      status: payload.status,
      suspensionReason: payload.reason,
      suspendedBy: verified.email,
      ...(payload.accessExpiresAt ? { accessExpiresAt: payload.accessExpiresAt } : {}),
      ...(payload.disableAutoFreeze ? { autoFreezeOnExpiry: false } : {}),
    });

    const action: AdminAuditAction =
      payload.status === 'Suspended' ? 'KILL_SWITCH_SUSPEND' : 'KILL_SWITCH_RESTORE';
    const summary =
      payload.status === 'Suspended'
        ? `KILL SWITCH ENGAGED: Suspended ${updated.name} (was ${current.status || 'Active'}). Reason: ${updated.suspensionReason}`
        : `RESTORED TENANT: Activated ${updated.name} (status set to ${payload.status}).`;

    const auditEntry = this.recordAudit(verified, action, updated.id, updated.name, summary);
    return { tenant: updated, auditEntry };
  }

  listSelfRegisteredTenants(actor: TenantUser) {
    this.assertDeveloperActor(actor);
    return this.store.listSelfRegisteredTenants();
  }

  approvePendingTenant(
    actor: TenantUser,
    tenantId: string,
    payload: { plan?: TenantPlan; notes?: string; allowUnverifiedEmail?: boolean } = {}
  ): { tenant: Tenant; auditEntry: AdminAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const parsedPlan = parseDeveloperPlan(payload.plan);
    const updated = this.store.approvePendingTenant(tenantId, {
      approvedBy: verified.email,
      plan: parsedPlan,
      notes: payload.notes,
      allowUnverifiedEmail: payload.allowUnverifiedEmail,
    });
    const auditEntry = this.recordAudit(
      verified,
      'APPROVE_TENANT',
      updated.id,
      updated.name,
      `Approved self-registered tenant ${updated.name} on ${updated.plan} tier.${payload.notes ? ` Notes: ${payload.notes.trim()}` : ''}`
    );
    return { tenant: updated, auditEntry };
  }

  bulkSuspendTenants(
    actor: TenantUser,
    tenantIds: string[],
    reason: string
  ): { suspendedIds: string[]; auditEntries: AdminAuditEntry[] } {
    const verified = this.assertDeveloperActor(actor);
    const cleanIds = Array.from(new Set(tenantIds.map((id) => String(id || '').trim()).filter(Boolean)));
    if (cleanIds.length === 0) {
      throw new ConflictError('Provide at least one tenant ID to suspend.', 400);
    }
    const auditEntries: AdminAuditEntry[] = [];
    const suspendedIds: string[] = [];
    for (const tid of cleanIds) {
      const updated = this.store.updateTenantLifecycle(tid, {
        status: 'Suspended',
        suspensionReason: reason.trim() || 'Suspended during self-registration audit.',
        suspendedBy: verified.email,
      });
      suspendedIds.push(updated.id);
      auditEntries.push(
        this.recordAudit(
          verified,
          'KILL_SWITCH_SUSPEND',
          updated.id,
          updated.name,
          `BULK SUSPEND: ${updated.name}. Reason: ${updated.suspensionReason}`
        )
      );
    }
    return { suspendedIds, auditEntries };
  }

  listImpersonationTargets(actor: TenantUser): DevImpersonationTarget[] {
    this.assertDeveloperActor(actor);
    const allUsers = this.store.listAllUsers();
    return this.store.listTenants().map((tenant) => ({
      tenantId: tenant.id,
      tenantName: tenant.name,
      emailDomain: tenant.emailDomain || deriveSchoolEmailDomain(tenant.slug),
      status: tenant.status || 'Active',
      plan: tenant.plan,
      location: tenant.location,
      users: allUsers.filter((u) => u.tenantId === tenant.id),
    }));
  }

  async startImpersonation(
    actor: TenantUser,
    payload: { tenantId: string; userId?: string; readOnly?: boolean }
  ): Promise<{
    session: AuthSessionInfo;
    token: string;
    sid: string;
    expiresAt: string;
    auditEntry: AdminAuditEntry;
  }> {
    const verified = this.assertDeveloperActor(actor);
    const tenant = this.store.getTenantById(payload.tenantId);
    const tenantUsers = this.store.listUsersForTenant(tenant.id).filter((u) => u.status === 'Active');

    let targetUser: TenantUser | undefined;
    if (payload.userId) {
      targetUser = tenantUsers.find((u) => u.id === payload.userId);
      if (!targetUser) {
        throw new ConflictError(
          'Selected user account does not exist or is inactive in the target school tenant.',
          404
        );
      }
    } else {
      targetUser =
        tenantUsers.find((u) => u.role === 'Admin') ||
        tenantUsers.find((u) => u.role === 'Bursar') ||
        tenantUsers[0];
    }

    if (!targetUser) {
      const lead = tenant.teachers[0];
      const emailDomain = tenant.emailDomain || deriveSchoolEmailDomain(tenant.slug);
      await this.store.provisionTenantAdminAccount(
        tenant,
        lead?.name || 'School Administrator',
        lead?.email || `admin@${emailDomain}`,
        undefined,
        true
      );
      targetUser = this.store.listUsersForTenant(tenant.id).find((u) => u.status === 'Active');
    }

    if (!targetUser) {
      throw new ConflictError(`No active staff user available to impersonate for ${tenant.name}.`, 400);
    }

    const readOnly = payload.readOnly !== false;
    const impersonator = {
      id: verified.id,
      fullName: verified.fullName,
      email: verified.email,
      role: verified.role,
      readOnly,
      startedAt: new Date().toISOString(),
    };

    const issued = createUserSessionToken(targetUser, {
      tenantName: tenant.name,
      emailDomain: tenant.emailDomain || deriveSchoolEmailDomain(tenant.slug),
      impersonator,
    });
    this.store.registerSessionRecord({
      sid: issued.sid,
      userId: targetUser.id,
      tenantId: tenant.id,
      createdAt: new Date().toISOString(),
      expiresAt: issued.expiresAt,
      impersonatedBy: impersonator,
    });

    const auditEntry = this.recordAudit(
      verified,
      'IMPERSONATE_START',
      tenant.id,
      tenant.name,
      `Started ${readOnly ? 'Read-Only' : 'Full Support'} impersonation as ${targetUser.fullName} (${targetUser.email}, ${targetUser.role}) at ${tenant.name}.`
    );

    return {
      session: issued.session,
      token: issued.token,
      sid: issued.sid,
      expiresAt: issued.expiresAt,
      auditEntry,
    };
  }

  stopImpersonation(
    actor: TenantUser,
    payload: { tenantId?: string; targetEmail?: string }
  ): { auditEntry: AdminAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    let tenantName = 'Platform Support Session';
    let resolvedTenantId = payload.tenantId || 'platform';
    if (payload.tenantId && payload.tenantId !== 'platform') {
      try {
        const tenant = this.store.getTenantById(payload.tenantId);
        tenantName = tenant.name;
        resolvedTenantId = tenant.id;
      } catch {
        // ignore if tenant removed
      }
    }

    const auditEntry = this.recordAudit(
      verified,
      'IMPERSONATE_END',
      resolvedTenantId,
      tenantName,
      `Ended tenant support impersonation${payload.targetEmail ? ` (was acting as ${payload.targetEmail})` : ''} and returned to Developer Control Plane.`
    );
    return { auditEntry };
  }

  exportDatabaseSnapshot(actor: TenantUser, tenantId?: string) {
    this.assertDeveloperActor(actor);
    if (tenantId && tenantId.trim()) {
      return this.store.exportTenantBackup(tenantId);
    }
    return this.store.exportDatabaseState();
  }

  restoreDatabaseSnapshot(
    actor: TenantUser,
    rawSnapshot: unknown,
    mode?: 'replace' | 'merge',
    options?: { preserveSessionId?: string; skipClone?: boolean }
  ): {
    restoredTenants: number;
    restoredUsers: number;
    restoredStudents: number;
    auditEntry: AdminAuditEntry;
  } {
    const verified = this.assertDeveloperActor(actor);
    const summary = this.store.restoreDatabaseState(rawSnapshot, {
      ...(mode ? { mode } : {}),
      preserveSessionId: options?.preserveSessionId,
      preserveUserId: verified.id,
      skipPersist: true,
      skipClone: options?.skipClone,
    });
    const auditEntry = this.recordAudit(
      verified,
      'RESTORE_DATABASE',
      'platform',
      'Platform Database Snapshot',
      `Developer restored database snapshot (${summary.restoredTenants} tenants, ${summary.restoredUsers} accounts, ${summary.restoredStudents} learners).`
    );
    return { ...summary, auditEntry };
  }

  listStatutoryRateSchedules(actor: TenantUser): PayrollStatutoryRateSchedule[] {
    this.assertDeveloperActor(actor);
    return this.store.listStatutoryRateSchedules();
  }

  upsertStatutoryRateSchedule(
    actor: TenantUser,
    input: {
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
    }
  ): { schedule: PayrollStatutoryRateSchedule; auditEntry: AdminAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const schedule = this.store.upsertStatutoryRateSchedule(input, verified.email);
    const auditEntry = this.recordAudit(
      verified,
      'UPDATE_STATUTORY_RATES',
      'platform',
      'Payroll Statutory Schedule',
      `Developer updated statutory payroll schedule "${schedule.label}" (effective ${schedule.effectiveFrom}, currency ${schedule.currency}).`
    );
    return { schedule, auditEntry };
  }

  // =========================================================================
  // School Groups Layer (Developer Panel)
  // =========================================================================

  listSchoolGroups(actor: TenantUser): DevSchoolGroupsOverview {
    this.assertDeveloperActor(actor);
    return this.store.listSchoolGroupsOverview();
  }

  createSchoolGroup(
    actor: TenantUser,
    payload: {
      name: string;
      description?: string;
      headquarters?: string;
      contactEmail?: string;
      contactPhone?: string;
      tenantIds?: string[];
      directorUserIds?: string[];
      pricing?: Partial<SchoolGroupPricingConfig>;
      status?: SchoolGroupStatus;
    }
  ): { summary: DevSchoolGroupSummary; auditEntry: GroupAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const result = this.store.createSchoolGroup(verified, payload);
    this.recordAudit(
      verified,
      'CREATE_SCHOOL_GROUP',
      result.summary.group.id,
      result.summary.group.name,
      result.auditEntry.summary
    );
    return result;
  }

  updateSchoolGroup(
    actor: TenantUser,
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
  ): { summary: DevSchoolGroupSummary; auditEntry: GroupAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const result = this.store.updateSchoolGroup(verified, groupId, patch);
    this.recordAudit(
      verified,
      patch.pricing && !patch.name && !patch.status ? 'UPDATE_GROUP_BILLING' : 'UPDATE_SCHOOL_GROUP',
      result.summary.group.id,
      result.summary.group.name,
      result.auditEntry.summary
    );
    return result;
  }

  setSchoolGroupTenants(
    actor: TenantUser,
    groupId: string,
    tenantIds: string[]
  ): { summary: DevSchoolGroupSummary; auditEntry: GroupAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const result = this.store.setSchoolGroupTenants(verified, groupId, tenantIds);
    this.recordAudit(
      verified,
      'UPDATE_GROUP_SCHOOLS',
      result.summary.group.id,
      result.summary.group.name,
      result.auditEntry.summary
    );
    return result;
  }

  async inviteGroupDirector(
    actor: TenantUser,
    groupId: string,
    payload: {
      fullName: string;
      email: string;
      phone?: string;
      password?: string;
      requirePasswordChange?: boolean;
    }
  ): Promise<{
    director: TenantUser;
    oneTimePassword: string;
    summary: DevSchoolGroupSummary;
    auditEntry: GroupAuditEntry;
  }> {
    const verified = this.assertDeveloperActor(actor);
    const result = await this.store.inviteGroupDirector(verified, groupId, payload);
    this.recordAudit(
      verified,
      'INVITE_GROUP_DIRECTOR',
      result.summary.group.id,
      result.summary.group.name,
      result.auditEntry.summary
    );
    return result;
  }

  setSchoolGroupDirectors(
    actor: TenantUser,
    groupId: string,
    directorUserIds: string[]
  ): { summary: DevSchoolGroupSummary; auditEntry: GroupAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const result = this.store.setSchoolGroupDirectors(verified, groupId, directorUserIds);
    this.recordAudit(
      verified,
      'ASSIGN_GROUP_DIRECTOR',
      result.summary.group.id,
      result.summary.group.name,
      result.auditEntry.summary
    );
    return result;
  }

  updateGroupDirectorStatus(
    actor: TenantUser,
    userId: string,
    status: 'Active' | 'Disabled'
  ): { director: TenantUser; auditEntry: GroupAuditEntry } {
    const verified = this.assertDeveloperActor(actor);
    const result = this.store.updateGroupDirectorStatus(verified, userId, status);
    this.recordAudit(
      verified,
      'UPDATE_GROUP_DIRECTOR_ACCESS',
      'group-directors',
      result.director.fullName,
      result.auditEntry.summary
    );
    return result;
  }

  async resetGroupDirectorPassword(
    actor: TenantUser,
    userId: string,
    payload: { newPassword?: string; requirePasswordChange?: boolean } = {}
  ): Promise<{ director: TenantUser; oneTimePassword: string; auditEntry: GroupAuditEntry }> {
    const verified = this.assertDeveloperActor(actor);
    const result = await this.store.resetGroupDirectorPassword(verified, userId, payload);
    this.recordAudit(
      verified,
      'UPDATE_GROUP_DIRECTOR_ACCESS',
      'group-directors',
      result.director.fullName,
      result.auditEntry.summary
    );
    return result;
  }
}
