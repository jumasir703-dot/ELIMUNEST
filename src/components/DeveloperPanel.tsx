import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Database,
  Download,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Landmark,
  Layers,
  Lock,
  LogOut,
  Moon,
  Network,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Save,
  Search,
  Server,
  ShieldAlert,
  Sliders,
  Sun,
  Terminal,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { isDeveloperRoleClient, saasApi } from '../lib/api';
import { getContrastForeground, getTenantInitials, normalizeHex } from '../lib/theme';
import {
  computeAccessExpiryIso,
  computeSchoolGroupFee,
  DEFAULT_SCHOOL_GROUP_PRICING,
  DEFAULT_TIER_LEARNER_CAPS,
  deriveSchoolEmailDomain,
  formatRemainingAccessPeriod,
  isTenantAccessExpired,
  sanitizeSchoolEmailDomain,
  suggestNameEmailLocalPart,
  TENANT_THEME_PRESETS,
  TIER_SUBSCRIPTION_CATALOG,
  type AccessPeriodUnit,
  type AdminAuditEntry,
  type AuthSessionInfo,
  type CurrencyCode,
  type DevImpersonationTarget,
  type DevPlatformTelemetry,
  type DevSchoolGroupsOverview,
  type DevSchoolGroupSummary,
  type DevTenantTelemetryRow,
  type PayeBand,
  type PaymentMethod,
  type PayrollStatutoryRateSchedule,
  type SchoolGroupPaymentStatus,
  type SchoolGroupStatus,
  type SubscriptionCycle,
  type TenantPlan,
  type TenantStatus,
  type TenantUser,
  type UserRole,
  validatePasswordStrength,
} from '../shared/types';

export type DevRouteSection =
  | 'telemetry'
  | 'onboarding'
  | 'subscriptions'
  | 'groups'
  | 'impersonation'
  | 'statutory-rates';

interface DeveloperPanelProps {
  section: DevRouteSection;
  onSelectSection: (section: DevRouteSection) => void;
  onExitToSchoolPortal: () => void;
  authSession: AuthSessionInfo | null;
  onAuthenticated: (session: AuthSessionInfo) => void;
  onImpersonationStarted: (session: AuthSessionInfo) => void;
  onExitImpersonation: () => Promise<void>;
  onSignOut: () => Promise<void>;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const DEV_SECTIONS: Array<{
  id: DevRouteSection;
  path: string;
  label: string;
  shortLabel: string;
  icon: typeof Activity;
}> = [
  {
    id: 'telemetry',
    path: '/dev/telemetry',
    label: 'Global Telemetry & DB',
    shortLabel: 'Telemetry',
    icon: Activity,
  },
  {
    id: 'onboarding',
    path: '/dev/onboarding',
    label: 'Tenant Onboarding',
    shortLabel: 'Onboarding',
    icon: Building2,
  },
  {
    id: 'subscriptions',
    path: '/dev/subscriptions',
    label: 'Subscriptions & Kill Switch',
    shortLabel: 'Subscriptions',
    icon: Layers,
  },
  {
    id: 'groups',
    path: '/dev/groups',
    label: 'School Groups & Directors',
    shortLabel: 'School Groups',
    icon: Network,
  },
  {
    id: 'impersonation',
    path: '/dev/impersonation',
    label: 'Safe Impersonation',
    shortLabel: 'Impersonation',
    icon: UserCheck,
  },
  {
    id: 'statutory-rates',
    path: '/dev/statutory-rates',
    label: 'Statutory Payroll Rates',
    shortLabel: 'Statutory Rates',
    icon: Landmark,
  },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0s';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function toDatetimeLocalValue(iso?: string, fallbackRenewalDate?: string): string {
  let targetMs: number | null = null;
  if (iso && iso.trim()) {
    const parsed = Date.parse(iso.trim());
    if (Number.isFinite(parsed)) targetMs = parsed;
  }
  if (targetMs === null && fallbackRenewalDate && fallbackRenewalDate.trim()) {
    const raw = fallbackRenewalDate.trim();
    const parsed = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59.000Z` : raw);
    if (Number.isFinite(parsed)) targetMs = parsed;
  }
  if (targetMs === null) return '';
  const d = new Date(targetMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDatetimeLocalValue(val: string): string | undefined {
  if (!val || !val.trim()) return undefined;
  const d = new Date(val.trim());
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

export function DeveloperPanel({
  section,
  onSelectSection,
  onExitToSchoolPortal,
  authSession,
  onAuthenticated,
  onImpersonationStarted,
  onExitImpersonation,
  onSignOut,
  darkMode,
  onToggleDarkMode,
  onNotify,
}: DeveloperPanelProps) {
  const [telemetry, setTelemetry] = useState<DevPlatformTelemetry | null>(null);
  const [targets, setTargets] = useState<DevImpersonationTarget[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Telemetry & Subscriptions filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | TenantStatus>('All');

  // Module 1: Onboarding form state
  const [obName, setObName] = useState('');
  const [obDomain, setObDomain] = useState('');
  const [obDomainEdited, setObDomainEdited] = useState(false);
  const [obLocation, setObLocation] = useState('Nairobi, KE');
  const [obCurriculum, setObCurriculum] = useState('Kenyan CBC (Playgroup – Grade 12)');
  const [obCurrency, setObCurrency] = useState<CurrencyCode>('KES');
  const [obPlan, setObPlan] = useState<TenantPlan>('Standard');
  const [obCap, setObCap] = useState<number>(DEFAULT_TIER_LEARNER_CAPS.Standard);
  const [obCapEdited, setObCapEdited] = useState(false);
  const [obCycle, setObCycle] = useState<SubscriptionCycle>('Annual');
  const [obStatus, setObStatus] = useState<TenantStatus>('Active');
  const [obPrimaryColor, setObPrimaryColor] = useState('#2563EB');
  const [obAccentColor, setObAccentColor] = useState('#0284C7');
  const [obAdminName, setObAdminName] = useState('');
  const [obAdminLocal, setObAdminLocal] = useState('');
  const [obAdminLocalEdited, setObAdminLocalEdited] = useState(false);
  const [obAdminPhone, setObAdminPhone] = useState('');
  const [obAdminPassword, setObAdminPassword] = useState('');
  const [showObAdminPassword, setShowObAdminPassword] = useState(false);
  const [obContactPhone, setObContactPhone] = useState('');
  const [obContactEmail, setObContactEmail] = useState('');
  const [obPostalAddress, setObPostalAddress] = useState('');
  const [obAccessMode, setObAccessMode] = useState<'duration' | 'datetime'>('duration');
  const [obAccessDurationValue, setObAccessDurationValue] = useState<number>(30);
  const [obAccessDurationUnit, setObAccessDurationUnit] = useState<AccessPeriodUnit>('days');
  const [obAccessExpiresLocal, setObAccessExpiresLocal] = useState<string>(() =>
    toDatetimeLocalValue(computeAccessExpiryIso(30, 'days'))
  );
  const [obAutoFreeze, setObAutoFreeze] = useState<boolean>(true);
  const [obSubmitting, setObSubmitting] = useState(false);
  const [copiedOtp, setCopiedOtp] = useState(false);
  const [lastProvisioned, setLastProvisioned] = useState<{
    schoolName: string;
    tenantId: string;
    domain: string;
    adminEmail: string;
    oneTimePassword: string;
    mustChangePassword: boolean;
    plan: TenantPlan;
    learnerCap: number;
    accessExpiresAt?: string;
    autoFreezeOnExpiry?: boolean;
  } | null>(null);

  // Module 2: Subscriptions, Kill Switch & Tenant Accounts state
  const [selectedSubTenantId, setSelectedSubTenantId] = useState<string>('');
  const [editDetailsName, setEditDetailsName] = useState('');
  const [editDetailsLocation, setEditDetailsLocation] = useState('');
  const [editDetailsContactEmail, setEditDetailsContactEmail] = useState('');
  const [editDetailsContactPhone, setEditDetailsContactPhone] = useState('');
  const [editDetailsPostalAddress, setEditDetailsPostalAddress] = useState('');
  const [detailsSaving, setDetailsSaving] = useState(false);
  const [renameModalTenant, setRenameModalTenant] = useState<DevTenantTelemetryRow | null>(null);
  const [renameModalValue, setRenameModalValue] = useState('');
  const [renameModalSaving, setRenameModalSaving] = useState(false);
  const [editPlan, setEditPlan] = useState<TenantPlan>('Standard');
  const [editCap, setEditCap] = useState<number>(DEFAULT_TIER_LEARNER_CAPS.Standard);
  const [editCycle, setEditCycle] = useState<SubscriptionCycle>('Annual');
  const [editAccessExpiresLocal, setEditAccessExpiresLocal] = useState('');
  const [editAutoFreeze, setEditAutoFreeze] = useState(true);
  const [subSaving, setSubSaving] = useState(false);
  const [payAmount, setPayAmount] = useState<number>(TIER_SUBSCRIPTION_CATALOG.Standard.annualKes);
  const [payCurrency, setPayCurrency] = useState<CurrencyCode>('KES');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('Mobile Money');
  const [payReference, setPayReference] = useState('');
  const [payDurationValue, setPayDurationValue] = useState<number>(1);
  const [payDurationUnit, setPayDurationUnit] = useState<AccessPeriodUnit>('years');
  const [payNotes, setPayNotes] = useState('');
  const [paySubmitting, setPaySubmitting] = useState(false);
  const [killReason, setKillReason] = useState('');
  const [confirmKillTenantId, setConfirmKillTenantId] = useState<string | null>(null);
  const [tenantAccounts, setTenantAccounts] = useState<TenantUser[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountBusyId, setAccountBusyId] = useState<string | null>(null);
  const [resetCustomPassword, setResetCustomPassword] = useState('');
  const [issuedAccountCred, setIssuedAccountCred] = useState<{
    email: string;
    password: string;
    mustChangePassword: boolean;
  } | null>(null);
  const [newAccName, setNewAccName] = useState('');
  const [newAccEmail, setNewAccEmail] = useState('');
  const [newAccRole, setNewAccRole] = useState<UserRole>('Admin');
  const [newAccPassword, setNewAccPassword] = useState('');
  const [creatingAccount, setCreatingAccount] = useState(false);

  // Module 3: Safe Impersonation state
  const [impTenantId, setImpTenantId] = useState<string>('');
  const [impUserId, setImpUserId] = useState<string>('');
  const [impReadOnly, setImpReadOnly] = useState<boolean>(true);
  const [impLaunching, setImpLaunching] = useState<boolean>(false);

  // Database Snapshot Export / Restore
  const [dbBackupBusy, setDbBackupBusy] = useState<boolean>(false);
  const dbRestoreInputRef = useRef<HTMLInputElement | null>(null);

  // Module 5: Dated Payroll Statutory Schedules
  const [statutorySchedules, setStatutorySchedules] = useState<PayrollStatutoryRateSchedule[]>([]);
  const [statForm, setStatForm] = useState<{
    id?: string;
    effectiveFrom: string;
    label: string;
    nssfLowerLimit: number;
    nssfUpperLimit: number;
    nssfRatePct: number;
    nssfMaxEmployee: number;
    shifRatePct: number;
    shifMin: number;
    housingLevyRatePct: number;
    nitaLevy: number;
    personalRelief: number;
  }>({
    effectiveFrom: '2026-02-01',
    label: 'Kenya Statutory Schedule (Feb 2026)',
    nssfLowerLimit: 9000,
    nssfUpperLimit: 108000,
    nssfRatePct: 6,
    nssfMaxEmployee: 6480,
    shifRatePct: 2.75,
    shifMin: 300,
    housingLevyRatePct: 1.5,
    nitaLevy: 50,
    personalRelief: 2400,
  });
  const [statBands, setStatBands] = useState<Array<{ limit: string; ratePct: number }>>([
    { limit: '24000', ratePct: 10 },
    { limit: '8333', ratePct: 25 },
    { limit: '467667', ratePct: 30 },
    { limit: '300000', ratePct: 32.5 },
    { limit: '', ratePct: 35 },
  ]);
  const [statSaving, setStatSaving] = useState(false);

  // Module 4: School Groups & Group Directors
  const [groupsOverview, setGroupsOverview] = useState<DevSchoolGroupsOverview | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [groupListSearch, setGroupListSearch] = useState('');
  const [showCreateGroupForm, setShowCreateGroupForm] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupHq, setNewGroupHq] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [newGroupEmail, setNewGroupEmail] = useState('');
  const [newGroupPhone, setNewGroupPhone] = useState('');
  const [newGroupStatus, setNewGroupStatus] = useState<SchoolGroupStatus>('Active');
  const [newGroupCurrency, setNewGroupCurrency] = useState<CurrencyCode>('KES');
  const [newGroupCycle, setNewGroupCycle] = useState<SubscriptionCycle>('Annual');
  const [newGroupBaseFee, setNewGroupBaseFee] = useState<number>(DEFAULT_SCHOOL_GROUP_PRICING.baseFee);
  const [newGroupPerSchoolFee, setNewGroupPerSchoolFee] = useState<number>(
    DEFAULT_SCHOOL_GROUP_PRICING.perSchoolFee
  );
  const [newGroupPerViewerFee, setNewGroupPerViewerFee] = useState<number>(
    DEFAULT_SCHOOL_GROUP_PRICING.perViewerFee
  );
  const [newGroupPaymentStatus, setNewGroupPaymentStatus] =
    useState<SchoolGroupPaymentStatus>('Paid');
  const [newGroupTenantIds, setNewGroupTenantIds] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);

  // Selected group edit states
  const [grpEditName, setGrpEditName] = useState('');
  const [grpEditHq, setGrpEditHq] = useState('');
  const [grpEditDesc, setGrpEditDesc] = useState('');
  const [grpEditEmail, setGrpEditEmail] = useState('');
  const [grpEditPhone, setGrpEditPhone] = useState('');
  const [grpEditStatus, setGrpEditStatus] = useState<SchoolGroupStatus>('Active');
  const [grpEditCurrency, setGrpEditCurrency] = useState<CurrencyCode>('KES');
  const [grpEditCycle, setGrpEditCycle] = useState<SubscriptionCycle>('Annual');
  const [grpEditBaseFee, setGrpEditBaseFee] = useState<number>(0);
  const [grpEditPerSchoolFee, setGrpEditPerSchoolFee] = useState<number>(15000);
  const [grpEditPerViewerFee, setGrpEditPerViewerFee] = useState<number>(5000);
  const [grpEditPaymentStatus, setGrpEditPaymentStatus] =
    useState<SchoolGroupPaymentStatus>('Paid');
  const [grpEditNextBillingDate, setGrpEditNextBillingDate] = useState('');
  const [grpEditNotes, setGrpEditNotes] = useState('');
  const [savingGroupMeta, setSavingGroupMeta] = useState(false);

  // Selected group school membership & director invite states
  const [grpTenantSearch, setGrpTenantSearch] = useState('');
  const [grpDraftTenantIds, setGrpDraftTenantIds] = useState<string[]>([]);
  const [savingGroupTenants, setSavingGroupTenants] = useState(false);
  const [dirInviteName, setDirInviteName] = useState('');
  const [dirInviteEmail, setDirInviteEmail] = useState('');
  const [dirInvitePhone, setDirInvitePhone] = useState('');
  const [dirInvitePassword, setDirInvitePassword] = useState('');
  const [dirInviteRequireOtp, setDirInviteRequireOtp] = useState(true);
  const [invitingDirector, setInvitingDirector] = useState(false);
  const [assignExistingDirectorId, setAssignExistingDirectorId] = useState('');
  const [assigningDirector, setAssigningDirector] = useState(false);
  const [directorBusyId, setDirectorBusyId] = useState<string | null>(null);
  const [issuedDirectorCred, setIssuedDirectorCred] = useState<{
    fullName: string;
    email: string;
    password: string;
    mustChangePassword: boolean;
  } | null>(null);
  const [groupAuditSearch, setGroupAuditSearch] = useState('');
  const [groupAuditScopeSelectedOnly, setGroupAuditScopeSelectedOnly] = useState(false);

  const isAuthorizedDeveloper = Boolean(
    authSession && !authSession.impersonator && isDeveloperRoleClient(authSession.user.role)
  );

  useEffect(() => {
    if (!obDomainEdited) {
      setObDomain(obName.trim() ? deriveSchoolEmailDomain(obName) : '');
    }
  }, [obName, obDomainEdited]);

  useEffect(() => {
    if (!obCapEdited) {
      setObCap(DEFAULT_TIER_LEARNER_CAPS[obPlan]);
    }
  }, [obPlan, obCapEdited]);

  useEffect(() => {
    if (!obAdminLocalEdited) {
      setObAdminLocal(suggestNameEmailLocalPart(obAdminName));
    }
  }, [obAdminName, obAdminLocalEdited]);

  function loadStatutoryScheduleIntoForm(s: PayrollStatutoryRateSchedule) {
    setStatForm({
      id: s.id,
      effectiveFrom: s.effectiveFrom,
      label: s.label,
      nssfLowerLimit: s.nssfLowerLimit,
      nssfUpperLimit: s.nssfUpperLimit,
      nssfRatePct: Math.round(s.nssfRate * 10000) / 100,
      nssfMaxEmployee: s.nssfMaxEmployee,
      shifRatePct: Math.round(s.shifRate * 10000) / 100,
      shifMin: s.shifMin,
      housingLevyRatePct: Math.round(s.housingLevyRate * 10000) / 100,
      nitaLevy: s.nitaLevy,
      personalRelief: s.personalRelief,
    });
    setStatBands(
      s.payeBands.map((b) => ({
        limit: b.limit === null ? '' : String(b.limit),
        ratePct: Math.round(b.rate * 10000) / 100,
      }))
    );
  }

  const loadControlPlaneData = useCallback(async () => {
    if (!isAuthorizedDeveloper) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [telRes, targetRes, logRes, statRes, groupsRes] = await Promise.all([
        saasApi.getDevTelemetry(),
        saasApi.getDevImpersonationTargets(),
        saasApi.getDevAuditLogs(80),
        saasApi.getDevStatutoryRates(),
        saasApi.listDevSchoolGroups(),
      ]);
      setTelemetry(telRes.telemetry);
      setTargets(targetRes.targets);
      setAuditLogs(logRes.logs);
      setStatutorySchedules(statRes.schedules);
      setGroupsOverview(groupsRes);
      if (statRes.schedules.length > 0) {
        loadStatutoryScheduleIntoForm(statRes.schedules[0]);
      }

      if (telRes.telemetry.tenantRows.length > 0) {
        setSelectedSubTenantId((prev) =>
          prev && telRes.telemetry.tenantRows.some((r) => r.tenant.id === prev)
            ? prev
            : telRes.telemetry.tenantRows[0].tenant.id
        );
      }
      if (targetRes.targets.length > 0) {
        setImpTenantId((prev) =>
          prev && targetRes.targets.some((t) => t.tenantId === prev)
            ? prev
            : targetRes.targets[0].tenantId
        );
      }
      if (groupsRes.groups.length > 0) {
        setSelectedGroupId((prev) =>
          prev && groupsRes.groups.some((g) => g.group.id === prev)
            ? prev
            : groupsRes.groups[0].group.id
        );
      } else {
        setSelectedGroupId('');
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load Developer Control Plane data.'
      );
    } finally {
      setLoading(false);
    }
  }, [isAuthorizedDeveloper]);

  useEffect(() => {
    loadControlPlaneData();
  }, [loadControlPlaneData]);

  const selectedSubRow: DevTenantTelemetryRow | undefined = useMemo(
    () => telemetry?.tenantRows.find((r) => r.tenant.id === selectedSubTenantId),
    [telemetry, selectedSubTenantId]
  );

  useEffect(() => {
    if (!selectedSubRow) return;
    const t = selectedSubRow.tenant;
    const cycle = t.subscriptionCycle || 'Annual';
    const currency = t.currency || 'KES';
    const catalog = TIER_SUBSCRIPTION_CATALOG[t.plan] || TIER_SUBSCRIPTION_CATALOG.Standard;
    const defaultFee =
      currency === 'USD'
        ? cycle === 'Monthly'
          ? catalog.monthlyUsd
          : catalog.annualUsd
        : cycle === 'Monthly'
        ? catalog.monthlyKes
        : catalog.annualKes;
    setEditDetailsName(t.name);
    setEditDetailsLocation(t.location || '');
    setEditDetailsContactEmail(t.contactEmail || '');
    setEditDetailsContactPhone(t.contactPhone || '');
    setEditDetailsPostalAddress(t.postalAddress || '');
    setEditPlan(t.plan);
    setEditCap(selectedSubRow.learnerCap);
    setEditCycle(cycle);
    setEditAccessExpiresLocal(
      toDatetimeLocalValue(t.accessExpiresAt, t.renewalDate || '2027-08-31')
    );
    setEditAutoFreeze(t.autoFreezeOnExpiry !== false);
    setPayCurrency(currency);
    setPayAmount(defaultFee);
    setPayDurationValue(cycle === 'Monthly' ? 30 : 1);
    setPayDurationUnit(cycle === 'Monthly' ? 'days' : 'years');
    setPayReference('');
    setPayNotes('');
    setKillReason(t.suspensionReason || '');
    setConfirmKillTenantId(null);
    setIssuedAccountCred(null);
    setResetCustomPassword('');
  }, [selectedSubRow]);

  const loadSelectedTenantAccounts = useCallback(async (tenantId: string) => {
    if (!tenantId || !isAuthorizedDeveloper) return;
    setAccountsLoading(true);
    try {
      const res = await saasApi.devListTenantAccounts(tenantId);
      setTenantAccounts(res.users);
    } catch {
      setTenantAccounts([]);
    } finally {
      setAccountsLoading(false);
    }
  }, [isAuthorizedDeveloper]);

  useEffect(() => {
    if (selectedSubTenantId) {
      loadSelectedTenantAccounts(selectedSubTenantId);
    }
  }, [selectedSubTenantId, loadSelectedTenantAccounts]);

  const selectedImpTarget = useMemo(
    () => targets.find((t) => t.tenantId === impTenantId) || targets[0],
    [targets, impTenantId]
  );

  useEffect(() => {
    if (!selectedImpTarget) return;
    const activeUsers = selectedImpTarget.users.filter((u) => u.status === 'Active');
    if (activeUsers.length === 0) {
      setImpUserId('');
      return;
    }
    setImpUserId((prev) => {
      if (prev && activeUsers.some((u) => u.id === prev)) return prev;
      const preferred =
        activeUsers.find((u) => u.role === 'Admin') ||
        activeUsers.find((u) => u.role === 'Bursar') ||
        activeUsers[0];
      return preferred.id;
    });
  }, [selectedImpTarget]);

  const filteredTenantRows = useMemo(() => {
    const rows = telemetry?.tenantRows || [];
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      const status = row.tenant.status || 'Active';
      if (statusFilter !== 'All' && status !== statusFilter) return false;
      if (!q) return true;
      return (
        row.tenant.name.toLowerCase().includes(q) ||
        (row.tenant.emailDomain || '').toLowerCase().includes(q) ||
        row.tenant.location.toLowerCase().includes(q) ||
        row.tenant.plan.toLowerCase().includes(q)
      );
    });
  }, [telemetry, searchQuery, statusFilter]);

  async function handleCopyOtp(value: string) {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedOtp(true);
      onNotify('Copied 1-time password to clipboard', 'success');
      setTimeout(() => setCopiedOtp(false), 2500);
    } catch {
      onNotify('Copy the generated 1-time password manually.', 'info');
    }
  }

  async function handleOnboardSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedPw = obAdminPassword.trim();
    if (trimmedPw) {
      const pwErr = validatePasswordStrength(trimmedPw);
      if (pwErr) {
        onNotify(pwErr, 'error');
        return;
      }
    }
    setObSubmitting(true);
    setCopiedOtp(false);
    try {
      let resolvedExpiresIso: string | undefined;
      if (obAccessMode === 'datetime') {
        resolvedExpiresIso = fromDatetimeLocalValue(obAccessExpiresLocal);
        if (!resolvedExpiresIso) {
          onNotify('Specify a valid access expiry date & time.', 'error');
          setObSubmitting(false);
          return;
        }
      }
      const cleanDomain = sanitizeSchoolEmailDomain(obDomain);
      const localPart = obAdminLocal.trim().toLowerCase().replace(/@.*$/, '');
      const res = await saasApi.devOnboardTenant({
        name: obName.trim(),
        emailDomain: cleanDomain,
        location: obLocation.trim(),
        contactEmail: obContactEmail.trim() || undefined,
        contactPhone: obContactPhone.trim() || undefined,
        postalAddress: obPostalAddress.trim() || undefined,
        curriculum: obCurriculum.trim(),
        currency: obCurrency,
        plan: obPlan,
        status: obStatus,
        learnerCap: Number(obCap) || DEFAULT_TIER_LEARNER_CAPS[obPlan],
        subscriptionCycle: obCycle,
        ...(obAccessMode === 'datetime' && resolvedExpiresIso
          ? { accessExpiresAt: resolvedExpiresIso }
          : {
              accessDurationValue: Math.max(1, Number(obAccessDurationValue) || 30),
              accessDurationUnit: obAccessDurationUnit,
            }),
        autoFreezeOnExpiry: obAutoFreeze,
        branding: {
          primaryColor: obPrimaryColor,
          accentColor: obAccentColor,
        },
        adminFullName: obAdminName.trim() || 'Principal Administrator',
        adminEmail: localPart ? `${localPart}@${cleanDomain}` : undefined,
        adminPhone: obAdminPhone.trim() || undefined,
        adminPassword: trimmedPw || undefined,
      });

      setLastProvisioned({
        schoolName: res.tenant.name,
        tenantId: res.tenant.id,
        domain: res.tenant.emailDomain || cleanDomain,
        adminEmail: res.adminUser.email,
        oneTimePassword: res.adminUser.oneTimePassword,
        mustChangePassword: res.adminUser.mustChangePassword !== false,
        plan: res.tenant.plan,
        learnerCap: res.tenant.learnerCap || DEFAULT_TIER_LEARNER_CAPS[res.tenant.plan],
        accessExpiresAt: res.tenant.accessExpiresAt,
        autoFreezeOnExpiry: res.tenant.autoFreezeOnExpiry !== false,
      });
      setObName('');
      setObDomain('');
      setObDomainEdited(false);
      setObAdminName('');
      setObAdminLocal('');
      setObAdminLocalEdited(false);
      setObAdminPhone('');
      setObAdminPassword('');
      setObContactPhone('');
      setObContactEmail('');
      setObPostalAddress('');
      onNotify(
        `Provisioned ${res.tenant.name} (@${res.tenant.emailDomain})`,
        'success'
      );
      await loadControlPlaneData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Tenant onboarding failed.', 'error');
    } finally {
      setObSubmitting(false);
    }
  }

  async function handleResetTenantUserPassword(user: TenantUser, useCustomPassword: boolean) {
    if (!selectedSubRow) return;
    const customPw = useCustomPassword ? resetCustomPassword.trim() : '';
    if (useCustomPassword) {
      const pwErr = validatePasswordStrength(customPw);
      if (pwErr) {
        onNotify(pwErr, 'error');
        return;
      }
    }
    setAccountBusyId(user.id);
    try {
      const res = await saasApi.devResetTenantAccountPassword(
        selectedSubRow.tenant.id,
        user.id,
        customPw ? { newPassword: customPw, requirePasswordChange: false } : {}
      );
      setIssuedAccountCred({
        email: res.user.email,
        password: res.oneTimePassword,
        mustChangePassword: Boolean(res.user.mustChangePassword),
      });
      if (useCustomPassword) setResetCustomPassword('');
      onNotify(`Updated password for ${res.user.email}`, 'success');
      await loadSelectedTenantAccounts(selectedSubRow.tenant.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reset user password.', 'error');
    } finally {
      setAccountBusyId(null);
    }
  }

  async function handleToggleTenantUserStatus(user: TenantUser) {
    if (!selectedSubRow) return;
    const nextStatus = user.status === 'Active' ? 'Disabled' : 'Active';
    setAccountBusyId(user.id);
    try {
      await saasApi.devSetTenantAccountStatus(selectedSubRow.tenant.id, user.id, nextStatus);
      onNotify(`${user.email} is now ${nextStatus}`, 'success');
      await Promise.all([
        loadSelectedTenantAccounts(selectedSubRow.tenant.id),
        loadControlPlaneData(),
      ]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update account status.', 'error');
    } finally {
      setAccountBusyId(null);
    }
  }

  async function handleCreateTenantAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSubRow) return;
    const pw = newAccPassword.trim();
    if (pw) {
      const pwErr = validatePasswordStrength(pw);
      if (pwErr) {
        onNotify(pwErr, 'error');
        return;
      }
    }
    setCreatingAccount(true);
    try {
      const res = await saasApi.devCreateTenantAccount(selectedSubRow.tenant.id, {
        fullName: newAccName.trim(),
        email: newAccEmail.trim(),
        role: newAccRole,
        password: pw || undefined,
        requirePasswordChange: !pw,
      });
      setIssuedAccountCred({
        email: res.user.email,
        password: res.oneTimePassword,
        mustChangePassword: Boolean(res.user.mustChangePassword),
      });
      setNewAccName('');
      setNewAccEmail('');
      setNewAccPassword('');
      onNotify(`Created ${res.user.role} account ${res.user.email}`, 'success');
      await Promise.all([
        loadSelectedTenantAccounts(selectedSubRow.tenant.id),
        loadControlPlaneData(),
      ]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create tenant account.', 'error');
    } finally {
      setCreatingAccount(false);
    }
  }

  async function handleSaveTenantDetails(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSubRow) return;
    const trimmedName = editDetailsName.trim();
    if (trimmedName.length < 2) {
      onNotify('School tenant name must be at least 2 characters.', 'error');
      return;
    }
    setDetailsSaving(true);
    try {
      const res = await saasApi.devUpdateTenantDetails(selectedSubRow.tenant.id, {
        name: trimmedName,
        location: editDetailsLocation.trim(),
        contactEmail: editDetailsContactEmail.trim(),
        contactPhone: editDetailsContactPhone.trim(),
        postalAddress: editDetailsPostalAddress.trim(),
      });
      onNotify(`Saved school details for ${res.tenant.name}`, 'success');
      await loadControlPlaneData();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to update school tenant details.',
        'error'
      );
    } finally {
      setDetailsSaving(false);
    }
  }

  async function handleSaveRenameModal(e: React.FormEvent) {
    e.preventDefault();
    if (!renameModalTenant) return;
    const trimmedName = renameModalValue.trim();
    if (trimmedName.length < 2) {
      onNotify('School tenant name must be at least 2 characters.', 'error');
      return;
    }
    setRenameModalSaving(true);
    try {
      const res = await saasApi.devUpdateTenantDetails(renameModalTenant.tenant.id, {
        name: trimmedName,
      });
      onNotify(`Renamed school tenant to ${res.tenant.name}`, 'success');
      setRenameModalTenant(null);
      await loadControlPlaneData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to rename school tenant.', 'error');
    } finally {
      setRenameModalSaving(false);
    }
  }

  async function handleSaveSubscription(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSubRow) return;
    const accessExpiresIso = fromDatetimeLocalValue(editAccessExpiresLocal);
    if (!accessExpiresIso) {
      onNotify('Enter a valid access expiry date & time.', 'error');
      return;
    }
    setSubSaving(true);
    try {
      await saasApi.devUpdateSubscription(selectedSubRow.tenant.id, {
        plan: editPlan,
        learnerCap: Number(editCap),
        subscriptionCycle: editCycle,
        renewalDate: accessExpiresIso.slice(0, 10),
        accessExpiresAt: accessExpiresIso,
        autoFreezeOnExpiry: editAutoFreeze,
      });
      onNotify(
        `Updated ${selectedSubRow.tenant.name} lifecycle & access expiry`,
        'success'
      );
      await loadControlPlaneData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update subscription.', 'error');
    } finally {
      setSubSaving(false);
    }
  }

  function extendEditAccessPeriod(val: number, unit: AccessPeriodUnit) {
    const currentMs = fromDatetimeLocalValue(editAccessExpiresLocal)
      ? Date.parse(fromDatetimeLocalValue(editAccessExpiresLocal)!)
      : 0;
    const baseMs = Math.max(Date.now(), currentMs);
    const nextIso = computeAccessExpiryIso(val, unit, new Date(baseMs));
    setEditAccessExpiresLocal(toDatetimeLocalValue(nextIso));
  }

  async function handleRecordSubscriptionPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSubRow) return;
    const amountNum = Number(payAmount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      onNotify('Payment amount must be greater than zero.', 'error');
      return;
    }
    if (!payReference.trim()) {
      onNotify('Enter a valid payment reference (e.g. M-Pesa receipt or bank ref).', 'error');
      return;
    }
    setPaySubmitting(true);
    try {
      const res = await saasApi.devRecordSubscriptionPayment(selectedSubRow.tenant.id, {
        amount: amountNum,
        currency: payCurrency,
        method: payMethod,
        reference: payReference.trim(),
        durationValue: Math.max(1, Number(payDurationValue) || 1),
        durationUnit: payDurationUnit,
        notes: payNotes.trim() || undefined,
      });
      setPayReference('');
      setPayNotes('');
      onNotify(
        `Payment ${res.payment.reference} recorded · ${res.tenant.name} access active until ${formatTimestamp(res.tenant.accessExpiresAt)}`,
        'success'
      );
      await loadControlPlaneData();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to record subscription payment.',
        'error'
      );
    } finally {
      setPaySubmitting(false);
    }
  }

  async function handleKillSwitch(tenantId: string, targetStatus: TenantStatus, reason?: string) {
    setSubSaving(true);
    try {
      const res = await saasApi.devToggleKillSwitch(tenantId, {
        status: targetStatus,
        reason,
      });
      setConfirmKillTenantId(null);
      onNotify(
        targetStatus === 'Suspended'
          ? `Kill switch engaged for ${res.tenant.name}`
          : `Restored workspace access for ${res.tenant.name}`,
        targetStatus === 'Suspended' ? 'info' : 'success'
      );
      await loadControlPlaneData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Kill switch update failed.', 'error');
    } finally {
      setSubSaving(false);
    }
  }

  async function handleToggleAccrualStatements(tenantId: string, enabled: boolean) {
    setSubSaving(true);
    try {
      const res = await saasApi.setTenantAccrualStatementsEnabled(tenantId, enabled, true);
      onNotify(
        enabled
          ? `Enabled Financial Statements add-on for ${res.tenant.name}.`
          : `Disabled Financial Statements add-on for ${res.tenant.name}.`,
        enabled ? 'success' : 'info'
      );
      await loadControlPlaneData();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to update Financial Statements add-on.',
        'error'
      );
    } finally {
      setSubSaving(false);
    }
  }

  async function handleLaunchImpersonation() {
    if (!selectedImpTarget) return;
    setImpLaunching(true);
    try {
      const res = await saasApi.devStartImpersonation({
        tenantId: selectedImpTarget.tenantId,
        userId: impUserId || undefined,
        readOnly: impReadOnly,
      });
      onNotify(
        `Impersonating ${res.session.user.fullName} @ ${selectedImpTarget.tenantName} (${impReadOnly ? 'Read-Only' : 'Full Support'})`,
        'info'
      );
      onImpersonationStarted(res.session);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to start impersonation.', 'error');
    } finally {
      setImpLaunching(false);
    }
  }

  async function handleExportDatabaseSnapshot() {
    setDbBackupBusy(true);
    try {
      const { blob, fileName } = await saasApi.devExportDatabaseGz();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      onNotify(`Downloaded compressed platform snapshot (${fileName}).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Database export failed.', 'error');
    } finally {
      setDbBackupBusy(false);
    }
  }

  async function handleRestoreDatabaseFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDbBackupBusy(true);
    try {
      const res = await saasApi.devRestoreDatabaseFile(file);
      onNotify(
        `Restored ${res.restoredTenants} tenants, ${res.restoredUsers} accounts, and ${res.restoredStudents} learners.`,
        'success'
      );
      await loadControlPlaneData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Database snapshot restore failed.', 'error');
    } finally {
      setDbBackupBusy(false);
    }
  }

  async function handleSaveStatutorySchedule(e: React.FormEvent) {
    e.preventDefault();
    const parsedBands: PayeBand[] = statBands.map((b) => ({
      limit: b.limit.trim() === '' ? null : Number(b.limit),
      rate: Number(b.ratePct) / 100,
    }));
    if (
      parsedBands.some(
        (b) => (b.limit !== null && (!Number.isFinite(b.limit) || b.limit <= 0)) || !Number.isFinite(b.rate) || b.rate < 0 || b.rate > 1
      )
    ) {
      onNotify('Invalid PAYE band limits or tax percentages.', 'error');
      return;
    }
    setStatSaving(true);
    try {
      const res = await saasApi.saveDevStatutoryRate({
        id: statForm.id,
        effectiveFrom: statForm.effectiveFrom,
        label: statForm.label.trim(),
        currency: 'KES',
        nssfLowerLimit: Number(statForm.nssfLowerLimit),
        nssfUpperLimit: Number(statForm.nssfUpperLimit),
        nssfRate: Number(statForm.nssfRatePct) / 100,
        nssfMaxEmployee: Number(statForm.nssfMaxEmployee),
        shifRate: Number(statForm.shifRatePct) / 100,
        shifMin: Number(statForm.shifMin),
        housingLevyRate: Number(statForm.housingLevyRatePct) / 100,
        nitaLevy: Number(statForm.nitaLevy),
        personalRelief: Number(statForm.personalRelief),
        payeBands: parsedBands,
      });
      onNotify(
        `Saved statutory rate schedule "${res.schedule.label}" (effective ${res.schedule.effectiveFrom}).`,
        'success'
      );
      await loadControlPlaneData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save statutory schedule.', 'error');
    } finally {
      setStatSaving(false);
    }
  }

  const selectedGroupSummary: DevSchoolGroupSummary | undefined = useMemo(
    () => groupsOverview?.groups.find((g) => g.group.id === selectedGroupId),
    [groupsOverview, selectedGroupId]
  );

  useEffect(() => {
    if (!selectedGroupSummary) return;
    const g = selectedGroupSummary.group;
    setGrpEditName(g.name);
    setGrpEditHq(g.headquarters || '');
    setGrpEditDesc(g.description || '');
    setGrpEditEmail(g.contactEmail || '');
    setGrpEditPhone(g.contactPhone || '');
    setGrpEditStatus(g.status);
    setGrpEditCurrency(g.pricing.currency || 'KES');
    setGrpEditCycle(g.pricing.billingCycle || 'Annual');
    setGrpEditBaseFee(Number(g.pricing.baseFee || 0));
    setGrpEditPerSchoolFee(Number(g.pricing.perSchoolFee || 0));
    setGrpEditPerViewerFee(Number(g.pricing.perViewerFee || 0));
    setGrpEditPaymentStatus(g.pricing.paymentStatus || 'Paid');
    setGrpEditNextBillingDate(g.pricing.nextBillingDate || '');
    setGrpEditNotes(g.pricing.notes || '');
    setGrpDraftTenantIds(g.tenantIds || []);
    setAssignExistingDirectorId('');
    setIssuedDirectorCred(null);
  }, [selectedGroupSummary]);

  const filteredGroupsList = useMemo(() => {
    const items = groupsOverview?.groups || [];
    const q = groupListSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.group.name.toLowerCase().includes(q) ||
        (item.group.headquarters || '').toLowerCase().includes(q) ||
        item.schools.some((s) => s.name.toLowerCase().includes(q))
    );
  }, [groupsOverview, groupListSearch]);

  const filteredGroupAvailableTenants = useMemo(() => {
    const items = groupsOverview?.availableTenants || [];
    const q = grpTenantSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.location.toLowerCase().includes(q) ||
        t.plan.toLowerCase().includes(q)
    );
  }, [groupsOverview, grpTenantSearch]);

  const unassignedDirectorsForSelected = useMemo(() => {
    if (!groupsOverview) return [];
    const assignedIds = new Set(selectedGroupSummary?.group.directorUserIds || []);
    return groupsOverview.allDirectors.filter((d) => !assignedIds.has(d.id));
  }, [groupsOverview, selectedGroupSummary]);

  const filteredGroupAuditLogs = useMemo(() => {
    const logs = groupsOverview?.auditLogs || [];
    const q = groupAuditSearch.trim().toLowerCase();
    return logs.filter((entry) => {
      if (groupAuditScopeSelectedOnly && selectedGroupId && entry.groupId !== selectedGroupId) {
        return false;
      }
      if (!q) return true;
      return (
        entry.groupName.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.actorEmail.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q)
      );
    });
  }, [groupsOverview, groupAuditSearch, groupAuditScopeSelectedOnly, selectedGroupId]);

  const groupTenantSelectionChanged = useMemo(() => {
    if (!selectedGroupSummary) return false;
    const saved = selectedGroupSummary.group.tenantIds;
    if (saved.length !== grpDraftTenantIds.length) return true;
    const savedSet = new Set(saved);
    return grpDraftTenantIds.some((id) => !savedSet.has(id));
  }, [selectedGroupSummary, grpDraftTenantIds]);

  const liveDraftGroupFee = useMemo(() => {
    if (!selectedGroupSummary) return null;
    const activeIds = new Set(
      selectedGroupSummary.directors.filter((d) => d.status === 'Active').map((d) => d.id)
    );
    return computeSchoolGroupFee(
      {
        tenantIds: grpDraftTenantIds,
        directorUserIds: selectedGroupSummary.group.directorUserIds,
        pricing: {
          currency: grpEditCurrency,
          billingCycle: grpEditCycle,
          baseFee: grpEditBaseFee,
          perSchoolFee: grpEditPerSchoolFee,
          perViewerFee: grpEditPerViewerFee,
          paymentStatus: grpEditPaymentStatus,
        },
      },
      activeIds
    );
  }, [
    selectedGroupSummary,
    grpDraftTenantIds,
    grpEditCurrency,
    grpEditCycle,
    grpEditBaseFee,
    grpEditPerSchoolFee,
    grpEditPerViewerFee,
    grpEditPaymentStatus,
  ]);

  async function handleCreateSchoolGroup(e: React.FormEvent) {
    e.preventDefault();
    if (newGroupName.trim().length < 2) {
      onNotify('School group name must be at least 2 characters.', 'error');
      return;
    }
    setCreatingGroup(true);
    try {
      const res = await saasApi.createDevSchoolGroup({
        name: newGroupName.trim(),
        headquarters: newGroupHq.trim() || undefined,
        description: newGroupDesc.trim() || undefined,
        contactEmail: newGroupEmail.trim() || undefined,
        contactPhone: newGroupPhone.trim() || undefined,
        status: newGroupStatus,
        tenantIds: newGroupTenantIds,
        pricing: {
          currency: newGroupCurrency,
          billingCycle: newGroupCycle,
          baseFee: Number(newGroupBaseFee) || 0,
          perSchoolFee: Number(newGroupPerSchoolFee) || 0,
          perViewerFee: Number(newGroupPerViewerFee) || 0,
          paymentStatus: newGroupPaymentStatus,
        },
      });
      onNotify(`Created school group "${res.summary.group.name}"`, 'success');
      setShowCreateGroupForm(false);
      setNewGroupName('');
      setNewGroupHq('');
      setNewGroupDesc('');
      setNewGroupEmail('');
      setNewGroupPhone('');
      setNewGroupTenantIds([]);
      setSelectedGroupId(res.summary.group.id);
      await loadControlPlaneData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create school group.', 'error');
    } finally {
      setCreatingGroup(false);
    }
  }

  async function handleSaveGroupMeta(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedGroupSummary) return;
    if (grpEditName.trim().length < 2) {
      onNotify('School group name must be at least 2 characters.', 'error');
      return;
    }
    setSavingGroupMeta(true);
    try {
      const res = await saasApi.updateDevSchoolGroup(selectedGroupSummary.group.id, {
        name: grpEditName.trim(),
        headquarters: grpEditHq.trim(),
        description: grpEditDesc.trim(),
        contactEmail: grpEditEmail.trim(),
        contactPhone: grpEditPhone.trim(),
        status: grpEditStatus,
        pricing: {
          currency: grpEditCurrency,
          billingCycle: grpEditCycle,
          baseFee: Math.max(0, Number(grpEditBaseFee) || 0),
          perSchoolFee: Math.max(0, Number(grpEditPerSchoolFee) || 0),
          perViewerFee: Math.max(0, Number(grpEditPerViewerFee) || 0),
          paymentStatus: grpEditPaymentStatus,
          nextBillingDate: grpEditNextBillingDate.trim() || undefined,
          notes: grpEditNotes.trim() || undefined,
        },
      });
      onNotify(`Updated "${res.summary.group.name}" details & billing configuration.`, 'success');
      await loadControlPlaneData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update school group.', 'error');
    } finally {
      setSavingGroupMeta(false);
    }
  }

  async function handleSaveGroupTenants() {
    if (!selectedGroupSummary) return;
    setSavingGroupTenants(true);
    try {
      const res = await saasApi.setDevSchoolGroupTenants(
        selectedGroupSummary.group.id,
        grpDraftTenantIds
      );
      onNotify(
        `Updated school assignments for "${res.summary.group.name}" (${res.summary.schools.length} schools).`,
        'success'
      );
      await loadControlPlaneData();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to update group school assignments.',
        'error'
      );
    } finally {
      setSavingGroupTenants(false);
    }
  }

  async function handleInviteGroupDirector(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedGroupSummary) return;
    if (dirInvitePassword.trim()) {
      const err = validatePasswordStrength(dirInvitePassword.trim());
      if (err) {
        onNotify(err, 'error');
        return;
      }
    }
    setInvitingDirector(true);
    try {
      const res = await saasApi.inviteDevGroupDirector(selectedGroupSummary.group.id, {
        fullName: dirInviteName.trim(),
        email: dirInviteEmail.trim(),
        phone: dirInvitePhone.trim() || undefined,
        password: dirInvitePassword.trim() || undefined,
        requirePasswordChange: dirInviteRequireOtp,
      });
      setIssuedDirectorCred({
        fullName: res.director.fullName,
        email: res.director.email,
        password: res.oneTimePassword,
        mustChangePassword: Boolean(res.director.mustChangePassword),
      });
      setDirInviteName('');
      setDirInviteEmail('');
      setDirInvitePhone('');
      setDirInvitePassword('');
      onNotify(
        `Invited Group Director ${res.director.email} to ${res.summary.group.name}.`,
        'success'
      );
      await loadControlPlaneData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to invite Group Director.', 'error');
    } finally {
      setInvitingDirector(false);
    }
  }

  async function handleAssignExistingDirector() {
    if (!selectedGroupSummary || !assignExistingDirectorId) return;
    setAssigningDirector(true);
    try {
      const nextIds = Array.from(
        new Set([...selectedGroupSummary.group.directorUserIds, assignExistingDirectorId])
      );
      const res = await saasApi.setDevSchoolGroupDirectors(
        selectedGroupSummary.group.id,
        nextIds
      );
      onNotify(`Assigned Group Director to "${res.summary.group.name}".`, 'success');
      setAssignExistingDirectorId('');
      await loadControlPlaneData();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to assign Group Director to group.',
        'error'
      );
    } finally {
      setAssigningDirector(false);
    }
  }

  async function handleRemoveDirectorFromGroup(directorId: string) {
    if (!selectedGroupSummary) return;
    setDirectorBusyId(directorId);
    try {
      const nextIds = selectedGroupSummary.group.directorUserIds.filter((id) => id !== directorId);
      const res = await saasApi.setDevSchoolGroupDirectors(
        selectedGroupSummary.group.id,
        nextIds
      );
      onNotify(`Removed director from "${res.summary.group.name}".`, 'info');
      await loadControlPlaneData();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to remove director from group.',
        'error'
      );
    } finally {
      setDirectorBusyId(null);
    }
  }

  async function handleToggleDirectorStatus(director: TenantUser) {
    const nextStatus = director.status === 'Active' ? 'Disabled' : 'Active';
    setDirectorBusyId(director.id);
    try {
      await saasApi.setDevGroupDirectorStatus(director.id, nextStatus);
      onNotify(
        `Group Director ${director.email} ${nextStatus === 'Active' ? 'enabled' : 'disabled'}.`,
        'success'
      );
      await loadControlPlaneData();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to toggle director access.',
        'error'
      );
    } finally {
      setDirectorBusyId(null);
    }
  }

  async function handleResetDirectorPassword(director: TenantUser) {
    setDirectorBusyId(director.id);
    try {
      const res = await saasApi.resetDevGroupDirectorPassword(director.id, {
        requirePasswordChange: true,
      });
      setIssuedDirectorCred({
        fullName: res.director.fullName,
        email: res.director.email,
        password: res.oneTimePassword,
        mustChangePassword: Boolean(res.director.mustChangePassword),
      });
      onNotify(`Generated 1-time password reset for ${res.director.email}.`, 'success');
      await loadControlPlaneData();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to reset Group Director password.',
        'error'
      );
    } finally {
      setDirectorBusyId(null);
    }
  }

  // CASE 1: Active Impersonation session (requires exiting impersonation before /dev)
  if (authSession?.impersonator) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-8">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-blue-600">
                <Terminal className="h-4 w-4" />
              </div>
              <div>
                <span className="font-display text-sm font-bold tracking-tight">
                  elimuNest // DEV
                </span>
                <span className="ml-2 font-mono text-xs text-slate-500 dark:text-slate-400">
                  /dev Control Plane Gate
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onExitToSchoolPortal}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                School Portal
              </button>
              <button
                type="button"
                onClick={() => onSignOut()}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
              <button
                type="button"
                onClick={onToggleDarkMode}
                aria-label="Toggle theme"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-xl px-4 py-12 sm:px-6">
          <div className="rounded-xl border border-amber-300 bg-white p-6 dark:border-amber-800 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  Active Tenant Support Impersonation Detected
                </h1>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  For privilege isolation, <span className="font-mono">/dev</span> endpoints reject
                  requests while a tenant impersonation token is active. Exit impersonation first to
                  restore your Developer session.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onExitImpersonation()}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
                  >
                    Exit Impersonation & Unlock /dev
                  </button>
                  <button
                    type="button"
                    onClick={onExitToSchoolPortal}
                    className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Continue in Tenant View
                  </button>
                  <button
                    type="button"
                    onClick={() => onSignOut()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign Out
                  </button>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (!authSession) {
    return null;
  }

  // CASE 2: Signed-in School Role lacking Developer RBAC -> Strict 403 Gate
  if (!isAuthorizedDeveloper) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-8">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-blue-600">
                <Terminal className="h-4 w-4" />
              </div>
              <span className="font-display text-sm font-bold tracking-tight">
                elimuNest // DEV
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onExitToSchoolPortal}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                School Portal
              </button>
              <button
                type="button"
                onClick={() => onSignOut()}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-xl px-4 py-16">
          <div className="rounded-xl border border-red-200 bg-white p-8 dark:border-red-900/70 dark:bg-slate-900">
            <div className="flex items-center gap-2.5 text-red-600 dark:text-red-400">
              <ShieldAlert className="h-6 w-6" />
              <span className="font-mono text-xs font-bold uppercase tracking-wider">
                403 Forbidden · RBAC Middleware Guard
              </span>
            </div>
            <h1 className="mt-3 font-display text-xl font-bold">
              Developer Panel Access Restricted
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Your active account <span className="font-mono font-semibold">{authSession.user.email}</span>{' '}
              carries school role <span className="font-mono font-semibold">{authSession.user.role}</span>,
              which holds zero claims for <span className="font-mono">/dev/*</span> routes and{' '}
              <span className="font-mono">/api/dev/*</span> middleware endpoints.
            </p>

            <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-3.5 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <div>Required claims: dev:tenants, dev:subscriptions, dev:impersonate, dev:telemetry</div>
              <div className="mt-1">Granted to "{authSession.user.role}": [none]</div>
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onExitToSchoolPortal}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Return to School Portal
              </button>
              <button
                type="button"
                onClick={() => onSignOut()}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out & Switch Account
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const activeSectionMeta = DEV_SECTIONS.find((s) => s.id === section) || DEV_SECTIONS[0];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Left Developer Control Sidebar (256px) */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-slate-200 bg-slate-900 text-slate-100 lg:flex dark:border-slate-800 dark:bg-slate-950">
        <div className="h-1 w-full bg-blue-600" />
        <div className="flex h-16 items-center gap-3 border-b border-slate-800 px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
            <Terminal className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold tracking-tight">elimuNest // DEV</div>
            <div className="truncate font-mono text-[11px] text-slate-400">
              Platform Control Plane
            </div>
          </div>
        </div>

        {/* RBAC Verified Principal */}
        <div className="border-b border-slate-800 p-4">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2.5">
            <div className="flex items-center justify-between text-[11px] text-emerald-400">
              <span className="font-mono font-semibold">{authSession.user.role}</span>
              <span className="font-mono text-slate-400">RBAC Verified</span>
            </div>
            <p className="mt-1 truncate text-xs font-semibold text-white">
              {authSession.user.fullName}
            </p>
            <p className="truncate font-mono text-[11px] text-slate-400">
              {authSession.user.email}
            </p>
          </div>
        </div>

        {/* Dedicated /dev Route Modules */}
        <nav className="flex-1 space-y-1 p-3" aria-label="Developer Control Plane modules">
          {DEV_SECTIONS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`flex w-full items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2.5 text-left text-xs transition-colors ${
                  active
                    ? 'bg-blue-600 font-semibold text-white'
                    : 'font-medium text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-slate-800 p-4">
          <button
            type="button"
            onClick={onExitToSchoolPortal}
            className="flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            School Portal (/)
          </button>
          <button
            type="button"
            onClick={() => onSignOut()}
            className="flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-slate-800 px-3 py-2 text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Control Plane Viewport */}
      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-8 dark:border-slate-800 dark:bg-slate-900/95">
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-xs sm:text-sm">
            <span className="font-mono text-slate-400">/dev</span>
            <span className="text-slate-300 dark:text-slate-700">/</span>
            <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
              {activeSectionMeta.label}
            </span>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => loadControlPlaneData()}
              disabled={loading}
              className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh Telemetry</span>
            </button>
            <button
              type="button"
              onClick={onExitToSchoolPortal}
              className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 lg:hidden dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              School Portal
            </button>
            <button
              type="button"
              onClick={() => onSignOut()}
              className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label="Toggle theme"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Mobile / Tablet Route Tab Strip */}
        <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2 lg:hidden dark:border-slate-800 dark:bg-slate-900">
          {DEV_SECTIONS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.shortLabel}
              </button>
            );
          })}
        </div>

        <main className="mx-auto w-full max-w-[1360px] flex-1 space-y-6 p-4 sm:p-8">
          {loadError && (
            <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => loadControlPlaneData()}
                className="font-semibold underline"
              >
                Retry
              </button>
            </div>
          )}

          {/* ============================================================
              MODULE 1: GLOBAL METRICS & TELEMETRY (/dev/telemetry)
             ============================================================ */}
          {section === 'telemetry' && (
            <div className="space-y-6">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h1 className="font-display text-xl font-bold tracking-tight">
                    Global Platform Telemetry & Database Health
                  </h1>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Real-time tenant status distribution, platform-wide learner utilization across all
                    campuses, and storage metrics from <span className="font-mono">elimunest-db.json</span>.
                  </p>
                </div>
                {telemetry && (
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    Snapshot: {formatTimestamp(telemetry.generatedAt)}
                  </span>
                )}
              </div>

              {loading && !telemetry ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  {[1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                    />
                  ))}
                </div>
              ) : telemetry ? (
                <>
                  {/* Top KPI Summary Grid */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                        <span>School Tenants</span>
                        <Building2 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                      </div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                        {telemetry.tenants.total}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
                        <span className="text-emerald-700 dark:text-emerald-400">
                          {telemetry.tenants.active} Active
                        </span>
                        <span className="text-amber-700 dark:text-amber-400">
                          {telemetry.tenants.trial} Trial
                        </span>
                        <span className="text-red-700 dark:text-red-400">
                          {telemetry.tenants.suspended} Suspended
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                        <span>Platform Learners</span>
                        <Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      </div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                        {telemetry.learners.totalEnrolled.toLocaleString()}
                      </div>
                      <div className="mt-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        {telemetry.learners.activeLearners} active · {telemetry.learners.totalCapacity.toLocaleString()} cap (
                        {telemetry.learners.globalUtilizationPct}%)
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                        <span>Database Storage Size</span>
                        <Database className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                      </div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                        {formatBytes(telemetry.database.diskBytes)}
                      </div>
                      <div className="mt-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        {telemetry.database.totalRecords.toLocaleString()} records ·{' '}
                        {telemetry.database.collections.length} collections
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                        <span>Runtime & Sockets</span>
                        <Server className="h-4 w-4 text-slate-600 dark:text-slate-400" />
                      </div>
                      <div className="mt-2 font-mono text-2xl font-bold tabular-nums">
                        {formatBytes(telemetry.runtime.heapUsedBytes)}
                      </div>
                      <div className="mt-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        Up {formatDuration(telemetry.runtime.uptimeSeconds)} ·{' '}
                        {telemetry.runtime.wsConnectedClients} WS · {telemetry.runtime.nodeVersion}
                      </div>
                    </div>
                  </div>

                  {/* Tenant Fleet Health & Learner Cap Utilization Table */}
                  <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                      <div>
                        <h2 className="font-display text-sm font-bold">
                          Tenant Status & Learner Utilization Matrix
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Tier plans: {telemetry.tenants.byPlan.Premium} Premium ·{' '}
                          {telemetry.tenants.byPlan.Standard} Standard · {telemetry.tenants.byPlan.Basic}{' '}
                          Basic
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="search"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Filter school or domain..."
                          className="h-9 w-48 rounded-lg border border-slate-200 bg-white px-3 text-xs focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                        <div className="flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
                          {(['All', 'Pending', 'Active', 'Trial', 'Suspended'] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => setStatusFilter(st)}
                              className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                                statusFilter === st
                                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                              }`}
                            >
                              {st}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                          <tr>
                            <th className="px-5 py-3">School Tenant</th>
                            <th className="px-4 py-3">Tier</th>
                            <th className="px-4 py-3">Status</th>
                            <th className="px-4 py-3 text-right">Learners / Cap</th>
                            <th className="px-4 py-3">Utilization</th>
                            <th className="px-4 py-3 text-right">Users</th>
                            <th className="px-4 py-3 text-right">Payload Footprint</th>
                            <th className="px-5 py-3 text-right">Quick Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredTenantRows.map((row) => {
                            const status = row.tenant.status || 'Active';
                            const primaryHex = normalizeHex(
                              row.tenant.branding?.primaryColor,
                              '#2563EB'
                            );
                            return (
                              <tr
                                key={row.tenant.id}
                                className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                              >
                                <td className="px-5 py-3">
                                  <div className="flex items-center gap-2.5">
                                    <div
                                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[10px] font-bold"
                                      style={{
                                        backgroundColor: primaryHex,
                                        color: getContrastForeground(primaryHex),
                                      }}
                                    >
                                      {getTenantInitials(row.tenant.name)}
                                    </div>
                                    <div className="min-w-0">
                                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                                        {row.tenant.name}
                                      </div>
                                      <div className="font-mono text-[11px] text-slate-500">
                                        @{row.tenant.emailDomain || row.tenant.slug} · {row.tenant.location}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-4 py-3 font-medium">{row.tenant.plan}</td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`font-mono text-[11px] font-semibold ${
                                      status === 'Suspended'
                                        ? 'text-red-700 dark:text-red-400'
                                        : status === 'Trial'
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : 'text-emerald-700 dark:text-emerald-400'
                                    }`}
                                  >
                                    {status}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-right font-mono tabular-nums">
                                  {row.totalLearners.toLocaleString()} / {row.learnerCap.toLocaleString()}
                                </td>
                                <td className="px-4 py-3">
                                  <div className="flex items-center gap-2">
                                    <div className="h-1.5 w-20 overflow-hidden rounded-sm bg-slate-200 dark:bg-slate-800">
                                      <div
                                        className={`h-full ${
                                          row.utilizationPct >= 90
                                            ? 'bg-red-600'
                                            : row.utilizationPct >= 70
                                            ? 'bg-amber-500'
                                            : 'bg-blue-600'
                                        }`}
                                        style={{ width: `${Math.min(100, row.utilizationPct)}%` }}
                                      />
                                    </div>
                                    <span className="font-mono text-[11px] tabular-nums">
                                      {row.utilizationPct}%
                                    </span>
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-right font-mono tabular-nums">
                                  {row.staffUsersCount}
                                </td>
                                <td className="px-4 py-3 text-right font-mono tabular-nums">
                                  {formatBytes(row.estimatedDataBytes)}
                                </td>
                                <td className="px-5 py-3 text-right">
                                  <div className="inline-flex items-center justify-end gap-3">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRenameModalTenant(row);
                                        setRenameModalValue(row.tenant.name);
                                      }}
                                      className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-blue-600 hover:underline dark:text-slate-300 dark:hover:text-blue-400"
                                    >
                                      <Pencil className="h-3 w-3" />
                                      Edit Name
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedSubTenantId(row.tenant.id);
                                        onSelectSection('subscriptions');
                                      }}
                                      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                                    >
                                      Manage
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {renameModalTenant && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
                      <form
                        onSubmit={handleSaveRenameModal}
                        className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
                      >
                        <div className="flex items-center justify-between">
                          <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                            Rename School / Tenant
                          </h3>
                          <button
                            type="button"
                            onClick={() => setRenameModalTenant(null)}
                            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Tenant ID: <span className="font-mono">{renameModalTenant.tenant.id}</span> (@
                          {renameModalTenant.tenant.emailDomain})
                        </p>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            School / Tenant Name
                          </label>
                          <input
                            type="text"
                            required
                            minLength={2}
                            autoFocus
                            value={renameModalValue}
                            onChange={(e) => setRenameModalValue(e.target.value)}
                            className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                        </div>
                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setRenameModalTenant(null)}
                            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={renameModalSaving}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                          >
                            <Save className="h-3.5 w-3.5" />
                            {renameModalSaving ? 'Saving...' : 'Save Name'}
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {/* Storage Durability & Snapshot Controls Banner */}
                  {telemetry.database.persistentStorage === false && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50/80 px-5 py-4 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-start gap-2.5">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                          <div>
                            <p className="font-semibold">
                              Ephemeral Deployment Storage Active ({telemetry.database.storageMode})
                            </p>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-amber-900/90 dark:text-amber-200/90">
                              On serverless instances without <span className="font-mono">DATA_DIR</span> or{' '}
                              <span className="font-mono">KV_REST_API_URL</span> +{' '}
                              <span className="font-mono">KV_REST_API_TOKEN</span>, pushing new code resets{' '}
                              <span className="font-mono">/tmp</span>. Set those env vars (and{' '}
                              <span className="font-mono">AUTH_SESSION_SECRET</span>) or export a DB snapshot before redeploying.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={handleExportDatabaseSnapshot}
                          disabled={dbBackupBusy}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Export DB Backup
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Database Storage Breakdown + Developer Audit Feed */}
                  <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                    <div className="rounded-xl border border-slate-200 bg-white xl:col-span-7 dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                        <div>
                          <h2 className="font-display text-sm font-bold">
                            Database Collections & Record Size Breakdown
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {telemetry.database.engine} · {telemetry.database.storageMode || 'Local JSON Store'} ·{' '}
                            {telemetry.database.filePathName} ·{' '}
                            <span className="font-mono tabular-nums">
                              {formatBytes(telemetry.database.serializedBytes)} raw JSON
                            </span>
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            ref={dbRestoreInputRef}
                            type="file"
                            accept=".json,.gz,.json.gz,application/json,application/gzip"
                            onChange={handleRestoreDatabaseFile}
                            className="hidden"
                          />
                          <button
                            type="button"
                            onClick={handleExportDatabaseSnapshot}
                            disabled={dbBackupBusy}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Export Snapshot
                          </button>
                          <button
                            type="button"
                            onClick={() => dbRestoreInputRef.current?.click()}
                            disabled={dbBackupBusy}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                          >
                            <Upload className="h-3.5 w-3.5" />
                            Restore Snapshot
                          </button>
                        </div>
                      </div>
                      <div className="max-h-96 overflow-y-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                            <tr>
                              <th className="px-5 py-2.5">Collection</th>
                              <th className="px-4 py-2.5 text-right">Records</th>
                              <th className="px-4 py-2.5 text-right">Bytes</th>
                              <th className="px-5 py-2.5">Share</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {telemetry.database.collections.map((col) => {
                              const sharePct =
                                telemetry.database.serializedBytes > 0
                                  ? Math.round(
                                      (col.bytes / telemetry.database.serializedBytes) * 1000
                                    ) / 10
                                  : 0;
                              return (
                                <tr key={col.collection}>
                                  <td className="px-5 py-2 font-mono font-medium">
                                    {col.collection}
                                  </td>
                                  <td className="px-4 py-2 text-right font-mono tabular-nums">
                                    {col.records.toLocaleString()}
                                  </td>
                                  <td className="px-4 py-2 text-right font-mono tabular-nums">
                                    {formatBytes(col.bytes)}
                                  </td>
                                  <td className="px-5 py-2">
                                    <div className="flex items-center gap-2">
                                      <div className="h-1.5 w-20 overflow-hidden rounded-sm bg-slate-200 dark:bg-slate-800">
                                        <div
                                          className="h-full bg-indigo-600"
                                          style={{ width: `${Math.min(100, sharePct)}%` }}
                                        />
                                      </div>
                                      <span className="font-mono text-[11px] tabular-nums">
                                        {sharePct}%
                                      </span>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white xl:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                        <h2 className="font-display text-sm font-bold">
                          Control Plane Security & Audit Trail
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Immutable log of provisioning, tier edits, kill switches & impersonation.
                        </p>
                      </div>
                      <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto px-5 dark:divide-slate-800">
                        {auditLogs.length === 0 ? (
                          <p className="py-10 text-center text-xs text-slate-500">
                            No developer control actions recorded yet.
                          </p>
                        ) : (
                          auditLogs.slice(0, 25).map((entry) => (
                            <div key={entry.id} className="py-3 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-[11px] font-bold text-blue-600 dark:text-blue-400">
                                  {entry.action}
                                </span>
                                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                  {formatTimestamp(entry.timestamp)}
                                </span>
                              </div>
                              <p className="mt-1 text-slate-700 dark:text-slate-300">
                                {entry.summary}
                              </p>
                              <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                                {entry.actorRole} ({entry.actorEmail})
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          )}

          {/* ============================================================
              MODULE 2: TENANT ONBOARDING & PROVISIONING (/dev/onboarding)
             ============================================================ */}
          {section === 'onboarding' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-xl font-bold tracking-tight">
                  Tenant Onboarding & Isolated Provisioning
                </h1>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Provision a new isolated school campus, bind its institutional{' '}
                  <span className="font-mono">@theirschool</span> domain, assign subscription caps, and
                  create the initial School Admin account.
                </p>
              </div>

              {lastProvisioned && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-4 dark:border-emerald-800 dark:bg-emerald-950/30">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex items-start gap-3">
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div className="space-y-1.5 text-xs">
                        <div className="font-semibold text-emerald-950 dark:text-emerald-200">
                          Provisioned {lastProvisioned.schoolName} ({lastProvisioned.tenantId})
                        </div>
                        <div className="font-mono text-emerald-800 dark:text-emerald-300">
                          Domain: @{lastProvisioned.domain} · {lastProvisioned.plan} (
                          {lastProvisioned.learnerCap} learner cap) · Access expires{' '}
                          {formatTimestamp(lastProvisioned.accessExpiresAt)} (
                          {lastProvisioned.autoFreezeOnExpiry !== false
                            ? 'Auto-Freeze ON'
                            : 'Auto-Freeze OFF'}
                          )
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-3 rounded-lg border border-emerald-300/80 bg-white px-3 py-2 dark:border-emerald-800 dark:bg-slate-900">
                          <div>
                            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              Admin Login:
                            </span>{' '}
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {lastProvisioned.adminEmail}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {lastProvisioned.mustChangePassword ? '1-Time Password:' : 'Initial Password:'}
                            </span>
                            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono font-bold text-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-emerald-300">
                              {lastProvisioned.oneTimePassword}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyOtp(lastProvisioned.oneTimePassword)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              {copiedOtp ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              {copiedOtp ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {lastProvisioned.mustChangePassword
                              ? 'School Admin will be prompted to set a permanent password on first login.'
                              : 'Assigned initial password is active immediately and persisted.'}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setImpTenantId(lastProvisioned.tenantId);
                        onSelectSection('impersonation');
                      }}
                      className="shrink-0 whitespace-nowrap rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      Impersonate School
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <form
                  onSubmit={handleOnboardSubmit}
                  className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-8 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        School / Tenant Name
                      </label>
                      <input
                        type="text"
                        required
                        value={obName}
                        onChange={(e) => setObName(e.target.value)}
                        placeholder="e.g. Rift Valley Preparatory"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Institutional Email Domain
                      </label>
                      <div className="mt-1.5 flex overflow-hidden rounded-lg border border-slate-200 focus-within:border-blue-500 dark:border-slate-700">
                        <span className="flex items-center border-r border-slate-200 bg-slate-100 px-3 font-mono text-xs font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          @
                        </span>
                        <input
                          type="text"
                          required
                          value={obDomain}
                          onChange={(e) => {
                            setObDomainEdited(true);
                            setObDomain(e.target.value);
                          }}
                          placeholder="riftvalleyprep.ac.ke"
                          className="min-w-0 flex-1 bg-white px-3 py-2 font-mono text-sm focus:outline-none dark:bg-slate-950"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Location / County
                      </label>
                      <input
                        type="text"
                        value={obLocation}
                        onChange={(e) => setObLocation(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Curriculum
                      </label>
                      <input
                        type="text"
                        value={obCurriculum}
                        onChange={(e) => setObCurriculum(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Billing Currency
                      </label>
                      <select
                        value={obCurrency}
                        onChange={(e) => setObCurrency(e.target.value as CurrencyCode)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="KES">KES — Kenya Shilling (Default)</option>
                        <option value="USD">USD — US Dollar</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        School Phone (Printed Docs)
                      </label>
                      <input
                        type="tel"
                        value={obContactPhone}
                        onChange={(e) => setObContactPhone(e.target.value)}
                        placeholder="+254 712 000 000"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        School Contact Email
                      </label>
                      <input
                        type="email"
                        value={obContactEmail}
                        onChange={(e) => setObContactEmail(e.target.value)}
                        placeholder={`info@${obDomain || 'school.ac.ke'}`}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Postal Address
                      </label>
                      <input
                        type="text"
                        value={obPostalAddress}
                        onChange={(e) => setObPostalAddress(e.target.value)}
                        placeholder="P.O. Box 450, Nakuru"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Subscription Tier
                      </label>
                      <select
                        value={obPlan}
                        onChange={(e) => {
                          setObCapEdited(false);
                          setObPlan(e.target.value as TenantPlan);
                        }}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="Basic">Basic (KES 45,000/yr · Below 450 learners)</option>
                        <option value="Standard">Standard (KES 60,000/yr · 451–700 learners)</option>
                        <option value="Premium">Premium (KES 75,000/yr · 701+ learners)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Learner Cap
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50000}
                        required
                        value={obCap}
                        onChange={(e) => {
                          setObCapEdited(true);
                          setObCap(Number(e.target.value));
                        }}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm tabular-nums focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Billing Cycle
                      </label>
                      <select
                        value={obCycle}
                        onChange={(e) => setObCycle(e.target.value as SubscriptionCycle)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="Annual">Annual</option>
                        <option value="Monthly">Monthly</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Initial Status
                      </label>
                      <select
                        value={obStatus}
                        onChange={(e) => setObStatus(e.target.value as TenantStatus)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="Active">Active</option>
                        <option value="Trial">Trial</option>
                      </select>
                    </div>
                  </div>

                  {/* Timed Access Period & Automatic Kill Switch */}
                  <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-950/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                          <Clock className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                          Service Access Period &amp; Automatic Kill Switch
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Automatically suspends and freezes all school modules once this access period expires until subscription payment is recorded.
                        </p>
                      </div>
                      <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-900">
                        <button
                          type="button"
                          onClick={() => setObAccessMode('duration')}
                          className={`rounded-md px-2.5 py-1 font-medium ${
                            obAccessMode === 'duration'
                              ? 'bg-slate-900 text-white dark:bg-blue-600'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Duration
                        </button>
                        <button
                          type="button"
                          onClick={() => setObAccessMode('datetime')}
                          className={`rounded-md px-2.5 py-1 font-medium ${
                            obAccessMode === 'datetime'
                              ? 'bg-slate-900 text-white dark:bg-blue-600'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Exact Date/Time
                        </button>
                      </div>
                    </div>

                    {obAccessMode === 'duration' ? (
                      <>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              { label: '15 Min (Demo)', val: 15, unit: 'minutes' },
                              { label: '14 Days Trial', val: 14, unit: 'days' },
                              { label: '30 Days', val: 30, unit: 'days' },
                              { label: '90 Days (Term)', val: 90, unit: 'days' },
                              { label: '1 Year', val: 1, unit: 'years' },
                            ] as Array<{ label: string; val: number; unit: AccessPeriodUnit }>
                          ).map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => {
                                setObAccessDurationValue(preset.val);
                                setObAccessDurationUnit(preset.unit);
                              }}
                              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                                obAccessDurationValue === preset.val &&
                                obAccessDurationUnit === preset.unit
                                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-950/40 dark:text-blue-300'
                                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              Access Duration Value
                            </label>
                            <input
                              type="number"
                              min={1}
                              required
                              value={obAccessDurationValue}
                              onChange={(e) => setObAccessDurationValue(Number(e.target.value))}
                              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs tabular-nums focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              Time Unit
                            </label>
                            <select
                              value={obAccessDurationUnit}
                              onChange={(e) => setObAccessDurationUnit(e.target.value as AccessPeriodUnit)}
                              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                            >
                              <option value="minutes">Minutes</option>
                              <option value="hours">Hours</option>
                              <option value="days">Days</option>
                              <option value="months">Months</option>
                              <option value="years">Years</option>
                            </select>
                          </div>
                        </div>
                      </>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Exact Access Expiry Timestamp
                        </label>
                        <input
                          type="datetime-local"
                          required
                          value={obAccessExpiresLocal}
                          onChange={(e) => setObAccessExpiresLocal(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                    )}

                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={obAutoFreeze}
                        onChange={(e) => setObAutoFreeze(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-blue-600"
                      />
                      Enable automatic kill switch (freeze all modules when access lapses until paid)
                    </label>

                    <div className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      Scheduled freeze time:{' '}
                      {obAccessMode === 'datetime' && obAccessExpiresLocal
                        ? formatTimestamp(fromDatetimeLocalValue(obAccessExpiresLocal))
                        : formatTimestamp(
                            computeAccessExpiryIso(obAccessDurationValue, obAccessDurationUnit)
                          )}{' '}
                      · {obAutoFreeze ? 'Auto-Freeze Active' : 'Manual Freeze Only'}
                    </div>
                  </div>

                  {/* Theme Swatches */}
                  <div>
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Campus Theme Preset
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {TENANT_THEME_PRESETS.slice(0, 5).map((preset) => {
                        const active =
                          obPrimaryColor.toUpperCase() === preset.primaryColor.toUpperCase();
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              setObPrimaryColor(preset.primaryColor);
                              setObAccentColor(preset.accentColor);
                            }}
                            className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                              active
                                ? 'border-blue-500 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/30'
                                : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                            }`}
                          >
                            <span
                              className="h-3 w-3 rounded-sm"
                              style={{ backgroundColor: preset.primaryColor }}
                            />
                            {preset.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                    <div className="text-xs font-semibold">Initial School Administrator Account</div>
                    <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Admin Full Name
                        </label>
                        <input
                          type="text"
                          required
                          value={obAdminName}
                          onChange={(e) => setObAdminName(e.target.value)}
                          placeholder="e.g. Joyce Mutai"
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Admin Handle (@{obDomain || 'school'})
                        </label>
                        <input
                          type="text"
                          required
                          value={obAdminLocal}
                          onChange={(e) => {
                            setObAdminLocalEdited(true);
                            setObAdminLocal(
                              e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '')
                            );
                          }}
                          placeholder="joyce.mutai"
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Admin Recovery Phone
                        </label>
                        <input
                          type="tel"
                          value={obAdminPhone}
                          onChange={(e) => setObAdminPhone(e.target.value)}
                          placeholder="+254 712 345 678"
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Initial Password (optional)
                        </label>
                        <div className="relative mt-1.5">
                          <input
                            type={showObAdminPassword ? 'text' : 'password'}
                            value={obAdminPassword}
                            onChange={(e) => setObAdminPassword(e.target.value)}
                            placeholder="Leave blank for 1-time OTP"
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 pr-9 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
                          />
                          <button
                            type="button"
                            onClick={() => setShowObAdminPassword((v) => !v)}
                            aria-label={showObAdminPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                          >
                            {showObAdminPassword ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={obSubmitting}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <span>
                      {obSubmitting ? 'Provisioning Tenant...' : 'Provision Isolated School Tenant'}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </form>

                {/* Active Tenants Inventory Sidebar */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="font-display text-sm font-bold">Provisioned Campuses</h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Each tenant maintains isolated records & email domain validation.
                  </p>
                  <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                    {(telemetry?.tenantRows || []).map((row) => {
                      const rem = formatRemainingAccessPeriod(
                        row.tenant.accessExpiresAt,
                        row.tenant.renewalDate
                      );
                      return (
                        <div key={row.tenant.id} className="py-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">{row.tenant.name}</span>
                            <span className="font-mono text-[11px] text-slate-500">
                              {row.tenant.plan}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                            @{row.tenant.emailDomain} · {row.totalLearners}/{row.learnerCap} learners
                          </div>
                          <div
                            className={`mt-0.5 font-mono text-[11px] tabular-nums ${
                              rem.expired || row.tenant.status === 'Suspended'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {rem.label}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ============================================================
              MODULE 3: SUBSCRIPTION & TIER LIFECYCLE + KILL SWITCH
             ============================================================ */}
          {section === 'subscriptions' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-xl font-bold tracking-tight">
                  Subscription Lifecycle, Learner Caps & Account Kill Switch
                </h1>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Assign tiers, adjust active learner capacity limits enforced at admission time, and
                  immediately suspend or restore tenant API access.
                </p>
              </div>

              {/* Concrete Tier Catalog Strip */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {(['Basic', 'Standard', 'Premium'] as TenantPlan[]).map((tierKey) => {
                  const tier = TIER_SUBSCRIPTION_CATALOG[tierKey];
                  const count = telemetry?.tenants.byPlan[tierKey] ?? 0;
                  return (
                    <div
                      key={tierKey}
                      className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display text-sm font-bold">{tierKey}</span>
                        <span className="font-mono text-xs text-slate-500 tabular-nums">
                          {count} {count === 1 ? 'school' : 'schools'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {tier.learnerBand}
                      </p>
                      <div className="mt-3 flex items-baseline justify-between border-t border-slate-100 pt-2.5 font-mono text-xs tabular-nums dark:border-slate-800">
                        <span>Cap: {tier.defaultCap.toLocaleString()} learners</span>
                        <span className="font-semibold text-blue-700 dark:text-blue-400">
                          KES {tier.annualKes.toLocaleString()}/yr
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Tenant Selector List */}
                <div className="rounded-xl border border-slate-200 bg-white lg:col-span-7 dark:border-slate-800 dark:bg-slate-900">
                  <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                    <h2 className="font-display text-sm font-bold">Select Tenant to Manage</h2>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(telemetry?.tenantRows || []).map((row) => {
                      const selected = row.tenant.id === selectedSubTenantId;
                      const isSuspended = row.tenant.status === 'Suspended';
                      const rem = formatRemainingAccessPeriod(
                        row.tenant.accessExpiresAt,
                        row.tenant.renewalDate
                      );
                      return (
                        <button
                          key={row.tenant.id}
                          type="button"
                          onClick={() => setSelectedSubTenantId(row.tenant.id)}
                          className={`flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left text-xs transition-colors ${
                            selected
                              ? 'bg-blue-50/70 dark:bg-blue-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                                {row.tenant.name}
                              </span>
                              <span
                                className={`font-mono text-[11px] font-semibold ${
                                  isSuspended
                                    ? 'text-red-600 dark:text-red-400'
                                    : row.tenant.status === 'Trial'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                [{row.tenant.status || 'Active'}]
                              </span>
                            </div>
                            <div className="mt-1 font-mono text-[11px] text-slate-500">
                              {row.tenant.plan} · {row.tenant.subscriptionCycle || 'Annual'} · Cap{' '}
                              {row.totalLearners}/{row.learnerCap} ({row.utilizationPct}%)
                            </div>
                            <div
                              className={`mt-0.5 font-mono text-[11px] tabular-nums ${
                                rem.expired || isSuspended
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {rem.label} ·{' '}
                              {row.tenant.autoFreezeOnExpiry !== false
                                ? 'Auto-Freeze ON'
                                : 'Auto-Freeze OFF'}
                            </div>
                          </div>
                          <Sliders className="h-4 w-4 shrink-0 text-slate-400" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Tenant Identity, Lifecycle & Kill Switch Control Panel */}
                {selectedSubRow && (
                  <div className="space-y-5 lg:col-span-5">
                    <form
                      onSubmit={handleSaveTenantDetails}
                      className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-display text-sm font-bold">
                          School / Tenant Name &amp; Identity
                        </h2>
                        <span className="font-mono text-[11px] text-slate-500">
                          {selectedSubRow.tenant.id}
                        </span>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          School / Tenant Name
                        </label>
                        <input
                          type="text"
                          required
                          minLength={2}
                          value={editDetailsName}
                          onChange={(e) => setEditDetailsName(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Location
                          </label>
                          <input
                            type="text"
                            value={editDetailsLocation}
                            onChange={(e) => setEditDetailsLocation(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Contact Phone
                          </label>
                          <input
                            type="text"
                            value={editDetailsContactPhone}
                            onChange={(e) => setEditDetailsContactPhone(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Contact Email
                          </label>
                          <input
                            type="email"
                            value={editDetailsContactEmail}
                            onChange={(e) => setEditDetailsContactEmail(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Postal Address
                          </label>
                          <input
                            type="text"
                            value={editDetailsPostalAddress}
                            onChange={(e) => setEditDetailsPostalAddress(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={detailsSaving}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {detailsSaving ? 'Saving School Name...' : 'Save School Name & Details'}
                      </button>
                    </form>

                    <form
                      onSubmit={handleSaveSubscription}
                      className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div>
                        <h2 className="font-display text-sm font-bold">
                          Tier, Cap &amp; Access Expiry · {selectedSubRow.tenant.name}
                        </h2>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                          Enrolled: {selectedSubRow.totalLearners} / {selectedSubRow.learnerCap} ·{' '}
                          {
                            formatRemainingAccessPeriod(
                              selectedSubRow.tenant.accessExpiresAt,
                              selectedSubRow.tenant.renewalDate
                            ).label
                          }
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Assigned Tier
                          </label>
                          <select
                            value={editPlan}
                            onChange={(e) => {
                              const nextPlan = e.target.value as TenantPlan;
                              setEditPlan(nextPlan);
                              setEditCap(DEFAULT_TIER_LEARNER_CAPS[nextPlan]);
                            }}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="Basic">Basic (KES 45,000/yr · &lt;450)</option>
                            <option value="Standard">Standard (KES 60,000/yr · 451–700)</option>
                            <option value="Premium">Premium (KES 75,000/yr · 701+)</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Learner Cap
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={50000}
                            value={editCap}
                            onChange={(e) => setEditCap(Number(e.target.value))}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Billing Cycle
                          </label>
                          <select
                            value={editCycle}
                            onChange={(e) => setEditCycle(e.target.value as SubscriptionCycle)}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="Annual">Annual</option>
                            <option value="Monthly">Monthly</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Access Expires At
                          </label>
                          <input
                            type="datetime-local"
                            value={editAccessExpiresLocal}
                            onChange={(e) => setEditAccessExpiresLocal(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-slate-500">Quick extend:</span>
                        {(
                          [
                            { label: '+15m', val: 15, unit: 'minutes' },
                            { label: '+7d', val: 7, unit: 'days' },
                            { label: '+30d', val: 30, unit: 'days' },
                            { label: '+90d', val: 90, unit: 'days' },
                            { label: '+1y', val: 1, unit: 'years' },
                          ] as Array<{ label: string; val: number; unit: AccessPeriodUnit }>
                        ).map((ext) => (
                          <button
                            key={ext.label}
                            type="button"
                            onClick={() => extendEditAccessPeriod(ext.val, ext.unit)}
                            className="rounded border border-slate-200 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            {ext.label}
                          </button>
                        ))}
                      </div>

                      <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={editAutoFreeze}
                          onChange={(e) => setEditAutoFreeze(e.target.checked)}
                          className="h-3.5 w-3.5 rounded accent-blue-600"
                        />
                        Auto-engage kill switch when access expires
                      </label>

                      {editCap < selectedSubRow.totalLearners && (
                        <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                          Notice: Cap ({editCap}) is below current enrolled count (
                          {selectedSubRow.totalLearners}). New admissions/enrollments will be blocked
                          until raised.
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={subSaving}
                        className="w-full rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        {subSaving ? 'Saving Lifecycle...' : 'Save Tier, Cap & Access Expiry'}
                      </button>
                    </form>

                    {/* Record Subscription Payment & Auto-Restore Access */}
                    <form
                      onSubmit={handleRecordSubscriptionPayment}
                      className="space-y-3 rounded-xl border border-emerald-200 bg-white p-5 dark:border-emerald-900/60 dark:bg-slate-900"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                          <CreditCard className="h-4 w-4" />
                          Record Subscription Payment &amp; Unlock
                        </div>
                        <span className="font-mono text-[11px] text-slate-500">
                          {payCurrency}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Recording verified payment extends active service access and automatically lifts any expiry freeze.
                      </p>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Amount ({payCurrency})
                          </label>
                          <input
                            type="number"
                            min={1}
                            required
                            value={payAmount}
                            onChange={(e) => setPayAmount(Number(e.target.value))}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Payment Method
                          </label>
                          <select
                            value={payMethod}
                            onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="Mobile Money">Mobile Money (M-Pesa)</option>
                            <option value="Bank Transfer">Bank Transfer</option>
                            <option value="Card">Card</option>
                            <option value="Cash">Cash</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Transaction Reference
                        </label>
                        <input
                          type="text"
                          required
                          value={payReference}
                          onChange={(e) => setPayReference(e.target.value)}
                          placeholder="e.g. MPESA-UBX91204 or EFT-2026-88"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Extension Length
                          </label>
                          <input
                            type="number"
                            min={1}
                            required
                            value={payDurationValue}
                            onChange={(e) => setPayDurationValue(Number(e.target.value))}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Unit
                          </label>
                          <select
                            value={payDurationUnit}
                            onChange={(e) => setPayDurationUnit(e.target.value as AccessPeriodUnit)}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="minutes">Minutes</option>
                            <option value="hours">Hours</option>
                            <option value="days">Days</option>
                            <option value="months">Months</option>
                            <option value="years">Years</option>
                          </select>
                        </div>
                      </div>

                      <input
                        type="text"
                        value={payNotes}
                        onChange={(e) => setPayNotes(e.target.value)}
                        placeholder="Optional invoice / billing notes"
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                      />

                      <button
                        type="submit"
                        disabled={paySubmitting}
                        className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {paySubmitting
                          ? 'Recording Payment & Restoring...'
                          : 'Record Payment & Restore Tenant Access'}
                      </button>

                      {(selectedSubRow.tenant.paymentHistory?.length ?? 0) > 0 && (
                        <div className="border-t border-slate-100 pt-2.5 dark:border-slate-800">
                          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            Recent Subscription Payments
                          </div>
                          <div className="mt-1.5 max-h-32 space-y-1.5 overflow-y-auto">
                            {selectedSubRow.tenant.paymentHistory!.slice(0, 5).map((p) => (
                              <div
                                key={p.id}
                                className="flex items-center justify-between gap-2 rounded border border-slate-100 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-800"
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                                    {p.currency} {p.amount.toLocaleString()} · {p.method} ({p.reference})
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    +{p.periodLabel} · until {formatTimestamp(p.newExpiresAt)}
                                  </div>
                                </div>
                                <span className="shrink-0 text-[10px] text-slate-400">
                                  {formatTimestamp(p.paidAt)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </form>

                    {/* Account Suspension / Kill Switch */}
                    <div className="space-y-3 rounded-xl border border-blue-200 bg-white p-5 dark:border-blue-900/60 dark:bg-slate-900">
                      <div className="flex items-center justify-between">
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                          Financial Statements Add-On
                        </div>
                        <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          {selectedSubRow.tenant.accrualStatementsEnabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        Unlock accrual financial statements inside Finance &amp; Accounting for{' '}
                        <span className="font-semibold">{selectedSubRow.tenant.name}</span>.
                      </p>
                      <button
                        type="button"
                        disabled={subSaving}
                        onClick={() =>
                          handleToggleAccrualStatements(
                            selectedSubRow.tenant.id,
                            !selectedSubRow.tenant.accrualStatementsEnabled
                          )
                        }
                        className={`w-full rounded-lg px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                          selectedSubRow.tenant.accrualStatementsEnabled
                            ? 'border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                            : 'bg-blue-600 text-white hover:bg-blue-700'
                        }`}
                      >
                        {selectedSubRow.tenant.accrualStatementsEnabled
                          ? 'Disable Financial Statements Add-On'
                          : 'Enable Financial Statements Add-On'}
                      </button>
                    </div>
                    <div className="space-y-3 rounded-xl border border-red-200 bg-white p-5 dark:border-red-900/60 dark:bg-slate-900">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-xs font-bold text-red-700 dark:text-red-400">
                          <Power className="h-4 w-4" />
                          Tenant Kill Switch
                        </div>
                        <span className="font-mono text-[11px] font-semibold">
                          State: {selectedSubRow.tenant.status || 'Active'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        Suspending immediately freezes all school modules and revokes live API access for{' '}
                        <span className="font-semibold">{selectedSubRow.tenant.name}</span>.
                      </p>

                      {selectedSubRow.tenant.status === 'Suspended' ? (
                        <div className="space-y-3">
                          {selectedSubRow.tenant.suspensionReason && (
                            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                              Reason: {selectedSubRow.tenant.suspensionReason}
                            </div>
                          )}
                          {isTenantAccessExpired(selectedSubRow.tenant) ? (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                              Access period expired ({formatTimestamp(selectedSubRow.tenant.accessExpiresAt)}). Record a subscription payment above or extend Access Expires At before restoring.
                            </div>
                          ) : null}
                          <button
                            type="button"
                            disabled={subSaving || isTenantAccessExpired(selectedSubRow.tenant)}
                            onClick={() => handleKillSwitch(selectedSubRow.tenant.id, 'Active')}
                            className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Restore Tenant Access (Set Active)
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <input
                            type="text"
                            value={killReason}
                            onChange={(e) => setKillReason(e.target.value)}
                            placeholder="Suspension reason (e.g. Non-payment / security hold)"
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          {confirmKillTenantId === selectedSubRow.tenant.id ? (
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={subSaving}
                                onClick={() =>
                                  handleKillSwitch(selectedSubRow.tenant.id, 'Suspended', killReason)
                                }
                                className="flex-1 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                              >
                                Confirm Engage Kill Switch
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKillTenantId(null)}
                                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium dark:border-slate-700"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmKillTenantId(selectedSubRow.tenant.id)}
                              className="w-full rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-900/70 dark:bg-red-950/30 dark:text-red-300"
                            >
                              Engage Kill Switch (Suspend Tenant)
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {/* Tenant Accounts & Password Control */}
                    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                            <KeyRound className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                            Tenant Accounts & Password Recovery
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            Accounts and passwords for {selectedSubRow.tenant.name} are stored permanently. Issue a 1-time reset or set a new password below.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => loadSelectedTenantAccounts(selectedSubRow.tenant.id)}
                          disabled={accountsLoading}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
                        >
                          {accountsLoading ? 'Loading...' : 'Refresh'}
                        </button>
                      </div>

                      {issuedAccountCred && (
                        <div className="rounded-lg border border-emerald-300 bg-emerald-50/70 p-3 text-xs dark:border-emerald-800 dark:bg-emerald-950/30">
                          <div className="font-semibold text-emerald-900 dark:text-emerald-200">
                            Credentials Ready for {issuedAccountCred.email}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <span className="rounded border border-emerald-200 bg-white px-2 py-0.5 font-mono font-bold text-emerald-700 dark:border-emerald-800 dark:bg-slate-950 dark:text-emerald-300">
                              {issuedAccountCred.password}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyOtp(issuedAccountCred.password)}
                              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-200"
                            >
                              <Copy className="h-3 w-3" />
                              Copy
                            </button>
                            <span className="text-[11px] text-emerald-800 dark:text-emerald-300">
                              {issuedAccountCred.mustChangePassword
                                ? '(1-time OTP: must change on next login)'
                                : '(Active password)'}
                            </span>
                          </div>
                        </div>
                      )}

                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Optional Custom Password for Reset (leave empty to auto-generate 1-time OTP)
                        </label>
                        <input
                          type="text"
                          value={resetCustomPassword}
                          onChange={(e) => setResetCustomPassword(e.target.value)}
                          placeholder="Min 10 chars with letter & number (optional)"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>

                      <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                        {tenantAccounts.length === 0 ? (
                          <div className="p-3 text-center text-xs text-slate-500">
                            {accountsLoading ? 'Loading tenant accounts...' : 'No accounts created for this tenant yet.'}
                          </div>
                        ) : (
                          tenantAccounts.map((acc) => (
                            <div
                              key={acc.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                                  <span className="truncate">{acc.fullName}</span>
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                    {acc.role}
                                  </span>
                                  {acc.mustChangePassword && (
                                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                      OTP Pending
                                    </span>
                                  )}
                                  {acc.status === 'Disabled' && (
                                    <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">
                                      Disabled
                                    </span>
                                  )}
                                </div>
                                <div className="truncate font-mono text-[11px] text-slate-500">
                                  {acc.email}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={accountBusyId === acc.id}
                                  onClick={() =>
                                    handleResetTenantUserPassword(
                                      acc,
                                      Boolean(resetCustomPassword.trim())
                                    )
                                  }
                                  className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300"
                                >
                                  {resetCustomPassword.trim() ? 'Set Password' : 'Reset OTP'}
                                </button>
                                <button
                                  type="button"
                                  disabled={accountBusyId === acc.id}
                                  onClick={() => handleToggleTenantUserStatus(acc)}
                                  className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                >
                                  {acc.status === 'Active' ? 'Disable' : 'Enable'}
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>

                      <form onSubmit={handleCreateTenantAccount} className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          <UserPlus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                          Create Account for {selectedSubRow.tenant.name}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            required
                            value={newAccName}
                            onChange={(e) => setNewAccName(e.target.value)}
                            placeholder="Full Name"
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          <input
                            type="text"
                            required
                            value={newAccEmail}
                            onChange={(e) => setNewAccEmail(e.target.value)}
                            placeholder={`handle@${selectedSubRow.tenant.emailDomain || 'school'}`}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={newAccRole}
                            onChange={(e) => setNewAccRole(e.target.value as UserRole)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="Admin">Admin</option>
                            <option value="Super Admin">Super Admin</option>
                            <option value="Registrar">Registrar</option>
                            <option value="Teacher">Teacher</option>
                            <option value="Bursar">Bursar</option>
                            <option value="Budget Approver">Budget Approver</option>
                          </select>
                          <input
                            type="text"
                            value={newAccPassword}
                            onChange={(e) => setNewAccPassword(e.target.value)}
                            placeholder="Password (blank = OTP)"
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={creatingAccount}
                          className="w-full rounded-lg border border-slate-300 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:border-slate-700 dark:bg-blue-600 dark:hover:bg-blue-700"
                        >
                          {creatingAccount ? 'Creating Account...' : 'Add Tenant Account'}
                        </button>
                      </form>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ============================================================
              MODULE 4: SAFE IMPERSONATION TOOL (/dev/impersonation)
             ============================================================ */}
          {section === 'impersonation' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-xl font-bold tracking-tight">
                  Safe Support Impersonation Tool
                </h1>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Issue a time-boxed (1 hour), developer-audited silent support token to inspect any
                  school workspace without notifying the tenant. Read-Only mode blocks all mutating
                  API writes in backend middleware.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* School Directory Column */}
                <div className="rounded-xl border border-slate-200 bg-white lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
                  <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                    <h2 className="font-display text-sm font-bold">1. Select Target School</h2>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {targets.map((target) => {
                      const active = target.tenantId === selectedImpTarget?.tenantId;
                      return (
                        <button
                          key={target.tenantId}
                          type="button"
                          onClick={() => setImpTenantId(target.tenantId)}
                          className={`flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left text-xs ${
                            active
                              ? 'bg-blue-50/70 dark:bg-blue-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {target.tenantName}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                              @{target.emailDomain} · {target.plan} · {target.users.length} accounts
                            </div>
                          </div>
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              target.status === 'Suspended'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {target.status}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Account + Safety Mode Config Column */}
                {selectedImpTarget && (
                  <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
                    <div>
                      <h2 className="font-display text-sm font-bold">
                        2. Configure Support Session · {selectedImpTarget.tenantName}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Your Developer credentials remain backed up so you can return cleanly to{' '}
                        <span className="font-mono">/dev</span> anytime.
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Target School Staff Account
                      </label>
                      <select
                        value={impUserId}
                        onChange={(e) => setImpUserId(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        {selectedImpTarget.users.filter((u) => u.status === 'Active').length === 0 ? (
                          <option value="">Auto-provision Support Admin on Launch</option>
                        ) : (
                          selectedImpTarget.users
                            .filter((u) => u.status === 'Active')
                            .map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.fullName} — {u.role} ({u.email})
                              </option>
                            ))
                        )}
                      </select>
                    </div>

                    <div className="space-y-2.5">
                      <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Isolation Safety Guard
                      </span>
                      <label
                        className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-xs ${
                          impReadOnly
                            ? 'border-blue-500 bg-blue-50/60 dark:border-blue-400 dark:bg-blue-950/30'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <input
                          type="radio"
                          name="imp-mode"
                          checked={impReadOnly}
                          onChange={() => setImpReadOnly(true)}
                          className="mt-0.5"
                        />
                        <div>
                          <div className="flex items-center gap-1.5 font-semibold">
                            <Eye className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                            Read-Only Support Mode (Recommended)
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            Inspect records safely. Backend middleware rejects all write mutations
                            with HTTP 403.
                          </p>
                        </div>
                      </label>

                      <label
                        className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-xs ${
                          !impReadOnly
                            ? 'border-amber-500 bg-amber-50/60 dark:border-amber-500 dark:bg-amber-950/30'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <input
                          type="radio"
                          name="imp-mode"
                          checked={!impReadOnly}
                          onChange={() => setImpReadOnly(false)}
                          className="mt-0.5"
                        />
                        <div>
                          <div className="flex items-center gap-1.5 font-semibold">
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                            Full Support Write Mode
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            Permits edits on behalf of the school for urgent operational fixes. Every
                            session is logged in the audit trail.
                          </p>
                        </div>
                      </label>
                    </div>

                    <button
                      type="button"
                      disabled={impLaunching}
                      onClick={handleLaunchImpersonation}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-700"
                    >
                      <UserCheck className="h-4 w-4" />
                      {impLaunching
                        ? 'Issuing Scoped Support Token...'
                        : 'Launch Audited Tenant Impersonation'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ============================================================
              MODULE 5: STATUTORY PAYROLL RATES (/dev/statutory-rates)
             ============================================================ */}
          {section === 'statutory-rates' && (
            <div className="space-y-6">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h1 className="font-display text-xl font-bold tracking-tight">
                    Kenya Statutory Payroll Rate Schedules
                  </h1>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Manage dated statutory configurations for NSSF, SHIF (pre-PAYE deductible), Affordable Housing Levy (employee &amp; employer match), NITA Levy, Personal Relief, and KRA PAYE bands.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setStatForm({
                      id: undefined,
                      effectiveFrom: new Date().toISOString().slice(0, 10),
                      label: 'Updated Kenya Statutory Schedule',
                      nssfLowerLimit: 9000,
                      nssfUpperLimit: 108000,
                      nssfRatePct: 6,
                      nssfMaxEmployee: 6480,
                      shifRatePct: 2.75,
                      shifMin: 300,
                      housingLevyRatePct: 1.5,
                      nitaLevy: 50,
                      personalRelief: 2400,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Effective-Dated Schedule
                </button>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Schedules History List */}
                <div className="rounded-xl border border-slate-200 bg-white lg:col-span-5 dark:border-slate-800 dark:bg-slate-900">
                  <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                    <h2 className="font-display text-sm font-bold">Dated Rate Schedules</h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Pay periods resolve the latest schedule whose effective date is on or before the pay month.
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {statutorySchedules.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-500">
                        No statutory schedules loaded.
                      </p>
                    ) : (
                      statutorySchedules.map((sched, idx) => {
                        const isEditing = statForm.id === sched.id;
                        return (
                          <button
                            key={sched.id}
                            type="button"
                            onClick={() => loadStatutoryScheduleIntoForm(sched)}
                            className={`block w-full px-5 py-4 text-left text-xs transition-colors ${
                              isEditing
                                ? 'bg-blue-50/70 dark:bg-blue-950/30'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {sched.label}
                              </span>
                              <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                                {idx === 0 ? 'Active Latest' : `Effective ${sched.effectiveFrom}`}
                              </span>
                            </div>
                            <div className="mt-1.5 grid grid-cols-2 gap-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              <span>Effective: {sched.effectiveFrom}</span>
                              <span>NSSF Max: KES {sched.nssfMaxEmployee.toLocaleString()}</span>
                              <span>SHIF: {(sched.shifRate * 100).toFixed(2)}% (min {sched.shifMin})</span>
                              <span>AHL: {(sched.housingLevyRate * 100).toFixed(2)}% + Match</span>
                              <span>Relief: KES {sched.personalRelief.toLocaleString()}</span>
                              <span>NITA: KES {sched.nitaLevy.toLocaleString()}</span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Editor Form */}
                <form
                  onSubmit={handleSaveStatutorySchedule}
                  className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="font-display text-sm font-bold">
                        {statForm.id ? `Edit Schedule (${statForm.id})` : 'Create New Statutory Schedule'}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        SHIF &amp; Housing Levy are deducted before computing KRA PAYE bands.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Schedule Label
                      </label>
                      <input
                        type="text"
                        required
                        value={statForm.label}
                        onChange={(e) => setStatForm({ ...statForm, label: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Effective From
                      </label>
                      <input
                        type="date"
                        required
                        value={statForm.effectiveFrom}
                        onChange={(e) => setStatForm({ ...statForm, effectiveFrom: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        NSSF LEL (KES)
                      </label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={statForm.nssfLowerLimit}
                        onChange={(e) => setStatForm({ ...statForm, nssfLowerLimit: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        NSSF UEL (KES)
                      </label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={statForm.nssfUpperLimit}
                        onChange={(e) => setStatForm({ ...statForm, nssfUpperLimit: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        NSSF Rate (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={50}
                        required
                        value={statForm.nssfRatePct}
                        onChange={(e) => setStatForm({ ...statForm, nssfRatePct: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        NSSF Max EE (KES)
                      </label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={statForm.nssfMaxEmployee}
                        onChange={(e) => setStatForm({ ...statForm, nssfMaxEmployee: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        SHIF Rate (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={25}
                        required
                        value={statForm.shifRatePct}
                        onChange={(e) => setStatForm({ ...statForm, shifRatePct: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        SHIF Min (KES)
                      </label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={statForm.shifMin}
                        onChange={(e) => setStatForm({ ...statForm, shifMin: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Housing Levy (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={25}
                        required
                        value={statForm.housingLevyRatePct}
                        onChange={(e) =>
                          setStatForm({ ...statForm, housingLevyRatePct: Number(e.target.value) })
                        }
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        NITA Levy (KES)
                      </label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={statForm.nitaLevy}
                        onChange={(e) => setStatForm({ ...statForm, nitaLevy: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Personal Relief
                      </label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={statForm.personalRelief}
                        onChange={(e) => setStatForm({ ...statForm, personalRelief: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  {/* PAYE Bands Editor */}
                  <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Monthly KRA PAYE Tax Bands (Incremental Width &amp; Rate %)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setStatBands((prev) => [...prev, { limit: '', ratePct: 35 }])
                        }
                        className="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
                      >
                        + Add Band
                      </button>
                    </div>
                    <div className="space-y-2">
                      {statBands.map((band, idx) => (
                        <div key={idx} className="grid grid-cols-12 items-center gap-2 text-xs">
                          <span className="col-span-3 font-mono text-[11px] text-slate-500">
                            Band {idx + 1}
                          </span>
                          <div className="col-span-5">
                            <input
                              type="number"
                              min={1}
                              value={band.limit}
                              placeholder="Blank = Excess above"
                              onChange={(e) =>
                                setStatBands((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, limit: e.target.value } : item
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                          </div>
                          <div className="col-span-3 flex items-center gap-1">
                            <input
                              type="number"
                              step="0.1"
                              min={0}
                              max={100}
                              required
                              value={band.ratePct}
                              onChange={(e) =>
                                setStatBands((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, ratePct: Number(e.target.value) } : item
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                            <span className="font-mono text-slate-500">%</span>
                          </div>
                          <div className="col-span-1 text-right">
                            {statBands.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setStatBands((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-xs font-semibold text-red-600 hover:underline"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={statSaving}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {statSaving ? 'Saving Schedule...' : 'Save Statutory Schedule'}
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* ============================================================
              MODULE 6: SCHOOL GROUPS & GROUP DIRECTORS (/dev/groups)
             ============================================================ */}
          {section === 'groups' && (
            <div className="space-y-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h1 className="font-display text-xl font-bold tracking-tight">
                    School Groups &amp; Executive Directors Layer
                  </h1>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Organize independent school tenants under editable group names, provision read-only
                    Group Directors, and configure dynamic pricing per school and per group viewer.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateGroupForm((prev) => !prev)}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {showCreateGroupForm ? 'Hide New Group Form' : 'New School Group'}
                </button>
              </div>

              {/* Group Layer KPI Strip */}
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    School Groups
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums">
                    {groupsOverview?.groups.length ?? 0}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {groupsOverview?.groups.filter((g) => g.group.status === 'Active').length ?? 0}{' '}
                    active groups
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Schools Connected
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums">
                    {
                      new Set(
                        (groupsOverview?.groups || []).flatMap((g) => g.group.tenantIds)
                      ).size
                    }
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Of {groupsOverview?.availableTenants.length ?? 0} independent tenants
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Group Directors
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums">
                    {groupsOverview?.allDirectors.filter((d) => d.status === 'Active').length ?? 0}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {groupsOverview?.allDirectors.length ?? 0} total provisioned seats
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Group Layer Fee Volume
                  </div>
                  <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums">
                    KES{' '}
                    {(groupsOverview?.groups || [])
                      .reduce((sum, g) => sum + g.feeBreakdown.totalFee, 0)
                      .toLocaleString()}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Schools &times; Rate + Viewers &times; Rate
                  </div>
                </div>
              </div>

              {/* Create New School Group Panel */}
              {showCreateGroupForm && (
                <form
                  onSubmit={handleCreateSchoolGroup}
                  className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                    <div>
                      <h2 className="font-display text-sm font-bold">
                        Create Independent School Group
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Use any custom group or network name — editable anytime without renaming member
                        schools.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowCreateGroupForm(false)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Editable School Group Name *
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={newGroupName}
                        onChange={(e) => setNewGroupName(e.target.value)}
                        placeholder="e.g. Rift Valley Education Trust"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Headquarters / Region
                      </label>
                      <input
                        type="text"
                        value={newGroupHq}
                        onChange={(e) => setNewGroupHq(e.target.value)}
                        placeholder="e.g. Westlands, Nairobi"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Group Layer Status
                      </label>
                      <select
                        value={newGroupStatus}
                        onChange={(e) => setNewGroupStatus(e.target.value as SchoolGroupStatus)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <option value="Active">Active</option>
                        <option value="Suspended">Suspended</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Secretariat Contact Email
                      </label>
                      <input
                        type="email"
                        value={newGroupEmail}
                        onChange={(e) => setNewGroupEmail(e.target.value)}
                        placeholder="board@trust-network.org"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Contact Phone
                      </label>
                      <input
                        type="text"
                        value={newGroupPhone}
                        onChange={(e) => setNewGroupPhone(e.target.value)}
                        placeholder="+254 700 000 000"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Description / Charter
                      </label>
                      <input
                        type="text"
                        value={newGroupDesc}
                        onChange={(e) => setNewGroupDesc(e.target.value)}
                        placeholder="Optional summary of group governance scope"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {/* Group Layer Dynamic Fee Inputs */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Group Analytics Layer Pricing (By Assigned Schools &amp; Active Group Viewers)
                      </span>
                      <span className="font-mono text-xs font-bold text-blue-700 tabular-nums dark:text-blue-400">
                        Projected Fee: {newGroupCurrency}{' '}
                        {(
                          (Number(newGroupBaseFee) || 0) +
                          newGroupTenantIds.length * (Number(newGroupPerSchoolFee) || 0)
                        ).toLocaleString()}{' '}
                        / {newGroupCycle}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Currency
                        </label>
                        <select
                          value={newGroupCurrency}
                          onChange={(e) => setNewGroupCurrency(e.target.value as CurrencyCode)}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        >
                          <option value="KES">KES</option>
                          <option value="USD">USD</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Cycle
                        </label>
                        <select
                          value={newGroupCycle}
                          onChange={(e) => setNewGroupCycle(e.target.value as SubscriptionCycle)}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        >
                          <option value="Annual">Annual</option>
                          <option value="Monthly">Monthly</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Base Fee
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={newGroupBaseFee}
                          onChange={(e) => setNewGroupBaseFee(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Per School Fee
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={newGroupPerSchoolFee}
                          onChange={(e) => setNewGroupPerSchoolFee(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Per Viewer Fee
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={newGroupPerViewerFee}
                          onChange={(e) => setNewGroupPerViewerFee(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Payment Status
                        </label>
                        <select
                          value={newGroupPaymentStatus}
                          onChange={(e) =>
                            setNewGroupPaymentStatus(e.target.value as SchoolGroupPaymentStatus)
                          }
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        >
                          <option value="Paid">Paid</option>
                          <option value="Pending">Pending</option>
                          <option value="Overdue">Overdue</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Initial Schools Selection */}
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Assign Initial Independent School Tenants ({newGroupTenantIds.length} selected)
                      </span>
                      {newGroupTenantIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setNewGroupTenantIds([])}
                          className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                        >
                          Clear selection
                        </button>
                      )}
                    </div>
                    <div className="grid max-h-44 grid-cols-1 gap-2 overflow-y-auto rounded-lg border border-slate-200 p-2.5 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800">
                      {(groupsOverview?.availableTenants || []).map((t) => {
                        const checked = newGroupTenantIds.includes(t.id);
                        return (
                          <label
                            key={t.id}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                              checked
                                ? 'border-blue-500 bg-blue-50/70 dark:border-blue-500/70 dark:bg-blue-950/30'
                                : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setNewGroupTenantIds((prev) => [...prev, t.id]);
                                  } else {
                                    setNewGroupTenantIds((prev) => prev.filter((id) => id !== t.id));
                                  }
                                }}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                              />
                              <span className="truncate font-medium">{t.name}</span>
                            </span>
                            <span className="shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                              {t.activeLearners}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateGroupForm(false)}
                      className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={creatingGroup}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {creatingGroup ? 'Creating...' : 'Create School Group'}
                    </button>
                  </div>
                </form>
              )}

              {/* Split View: Group Selector (Left) & Group Detail Manager (Right) */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Left: Registered School Groups */}
                <div className="space-y-4 lg:col-span-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-sm font-bold">School Groups Directory</h2>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {filteredGroupsList.length} shown
                      </span>
                    </div>
                    <div className="relative mt-3">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={groupListSearch}
                        onChange={(e) => setGroupListSearch(e.target.value)}
                        placeholder="Search groups or schools..."
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>

                    <div className="mt-3 space-y-2">
                      {filteredGroupsList.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-slate-800">
                          No school groups yet. Click &ldquo;New School Group&rdquo; above to create
                          one.
                        </div>
                      ) : (
                        filteredGroupsList.map((item) => {
                          const isSelected = item.group.id === selectedGroupId;
                          return (
                            <button
                              key={item.group.id}
                              type="button"
                              onClick={() => setSelectedGroupId(item.group.id)}
                              className={`w-full rounded-lg border p-3 text-left transition-colors ${
                                isSelected
                                  ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/30'
                                  : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                                  {item.group.name}
                                </span>
                                <span
                                  className={`shrink-0 font-mono text-[11px] font-semibold ${
                                    item.group.status === 'Active'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-red-600 dark:text-red-400'
                                  }`}
                                >
                                  {item.group.status}
                                </span>
                              </div>
                              {item.group.headquarters && (
                                <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                                  {item.group.headquarters}
                                </p>
                              )}
                              <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-600 tabular-nums dark:border-slate-800 dark:text-slate-400">
                                <span>
                                  {item.feeBreakdown.schoolCount} schools ·{' '}
                                  {item.feeBreakdown.activeViewerCount} viewers
                                </span>
                                <span className="font-mono font-semibold text-slate-900 dark:text-slate-200">
                                  {item.feeBreakdown.currency}{' '}
                                  {item.feeBreakdown.totalFee.toLocaleString()}
                                </span>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Selected Group Management Workspace */}
                <div className="space-y-6 lg:col-span-8">
                  {!selectedGroupSummary ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
                      <Network className="mx-auto h-8 w-8 text-slate-400" />
                      <p className="mt-3 text-sm font-semibold">Select or Create a School Group</p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Manage independent group identity, member schools, read-only Group Directors,
                        and group-layer billing from one view.
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* 1. Group Identity & Dynamic Layer Billing */}
                      <form
                        onSubmit={handleSaveGroupMeta}
                        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                          <div>
                            <h2 className="font-display text-sm font-bold">
                              Group Identity, Governance Status &amp; Billing Layer
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              ID <span className="font-mono">{selectedGroupSummary.group.id}</span> ·
                              Updated {formatTimestamp(selectedGroupSummary.group.updatedAt)}
                            </p>
                          </div>
                          {liveDraftGroupFee && (
                            <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-right dark:border-blue-900/60 dark:bg-blue-950/30">
                              <div className="text-[10px] font-medium uppercase tracking-wider text-blue-700 dark:text-blue-300">
                                Computed Group Fee ({liveDraftGroupFee.billingCycle})
                              </div>
                              <div className="font-mono text-sm font-bold text-blue-900 tabular-nums dark:text-blue-200">
                                {liveDraftGroupFee.currency}{' '}
                                {liveDraftGroupFee.totalFee.toLocaleString()}
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Editable Group Name *
                            </label>
                            <input
                              type="text"
                              required
                              minLength={2}
                              value={grpEditName}
                              onChange={(e) => setGrpEditName(e.target.value)}
                              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Group Status
                            </label>
                            <select
                              value={grpEditStatus}
                              onChange={(e) => setGrpEditStatus(e.target.value as SchoolGroupStatus)}
                              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            >
                              <option value="Active">Active (Directors Can View Analytics)</option>
                              <option value="Suspended">
                                Suspended (Blocks Group Portal Only; Schools Unaffected)
                              </option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Headquarters / Region
                            </label>
                            <input
                              type="text"
                              value={grpEditHq}
                              onChange={(e) => setGrpEditHq(e.target.value)}
                              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Contact Email
                            </label>
                            <input
                              type="email"
                              value={grpEditEmail}
                              onChange={(e) => setGrpEditEmail(e.target.value)}
                              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Contact Phone
                            </label>
                            <input
                              type="text"
                              value={grpEditPhone}
                              onChange={(e) => setGrpEditPhone(e.target.value)}
                              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                              Description
                            </label>
                            <input
                              type="text"
                              value={grpEditDesc}
                              onChange={(e) => setGrpEditDesc(e.target.value)}
                              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            />
                          </div>
                        </div>

                        {/* Group Fee Calculation Matrix */}
                        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Currency
                              </label>
                              <select
                                value={grpEditCurrency}
                                onChange={(e) => setGrpEditCurrency(e.target.value as CurrencyCode)}
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                              >
                                <option value="KES">KES</option>
                                <option value="USD">USD</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Billing Cycle
                              </label>
                              <select
                                value={grpEditCycle}
                                onChange={(e) => setGrpEditCycle(e.target.value as SubscriptionCycle)}
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                              >
                                <option value="Annual">Annual</option>
                                <option value="Monthly">Monthly</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Base Fee
                              </label>
                              <input
                                type="number"
                                min={0}
                                value={grpEditBaseFee}
                                onChange={(e) => setGrpEditBaseFee(Number(e.target.value))}
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Rate / School
                              </label>
                              <input
                                type="number"
                                min={0}
                                value={grpEditPerSchoolFee}
                                onChange={(e) => setGrpEditPerSchoolFee(Number(e.target.value))}
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Rate / Viewer
                              </label>
                              <input
                                type="number"
                                min={0}
                                value={grpEditPerViewerFee}
                                onChange={(e) => setGrpEditPerViewerFee(Number(e.target.value))}
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Fee Status
                              </label>
                              <select
                                value={grpEditPaymentStatus}
                                onChange={(e) =>
                                  setGrpEditPaymentStatus(e.target.value as SchoolGroupPaymentStatus)
                                }
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                              >
                                <option value="Paid">Paid</option>
                                <option value="Pending">Pending</option>
                                <option value="Overdue">Overdue</option>
                              </select>
                            </div>
                          </div>

                          {liveDraftGroupFee && (
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 font-mono text-[11px] text-slate-600 tabular-nums dark:border-slate-800 dark:text-slate-400">
                              <span>
                                Formula: {liveDraftGroupFee.baseFee.toLocaleString()} base + (
                                {liveDraftGroupFee.schoolCount} schools &times;{' '}
                                {liveDraftGroupFee.perSchoolFee.toLocaleString()}) + (
                                {liveDraftGroupFee.billableViewerCount} active viewers &times;{' '}
                                {liveDraftGroupFee.perViewerFee.toLocaleString()})
                              </span>
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                Total: {liveDraftGroupFee.currency}{' '}
                                {liveDraftGroupFee.totalFee.toLocaleString()} ({grpEditPaymentStatus})
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={savingGroupMeta}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                          >
                            <Save className="h-3.5 w-3.5" />
                            {savingGroupMeta ? 'Saving Group...' : 'Save Group Name & Billing'}
                          </button>
                        </div>
                      </form>

                      {/* 2. Assign Independent School Tenants */}
                      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                          <div>
                            <h2 className="font-display text-sm font-bold">
                              Assigned Independent School Tenants ({grpDraftTenantIds.length})
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Member schools retain full independent administration, tenant users, and
                              separate school subscriptions.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={handleSaveGroupTenants}
                            disabled={!groupTenantSelectionChanged || savingGroupTenants}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-700"
                          >
                            <Save className="h-3.5 w-3.5" />
                            {savingGroupTenants ? 'Updating Schools...' : 'Save School Assignments'}
                          </button>
                        </div>

                        <div className="relative">
                          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                          <input
                            type="search"
                            value={grpTenantSearch}
                            onChange={(e) => setGrpTenantSearch(e.target.value)}
                            placeholder="Filter independent school tenants by name, location, or tier..."
                            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>

                        <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                          {filteredGroupAvailableTenants.map((t) => {
                            const selected = grpDraftTenantIds.includes(t.id);
                            return (
                              <label
                                key={t.id}
                                className={`flex cursor-pointer items-start justify-between gap-2 rounded-lg border p-3 text-xs transition-colors ${
                                  selected
                                    ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/30'
                                    : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                                }`}
                              >
                                <span className="flex min-w-0 items-start gap-2.5">
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setGrpDraftTenantIds((prev) => [...prev, t.id]);
                                      } else {
                                        setGrpDraftTenantIds((prev) =>
                                          prev.filter((id) => id !== t.id)
                                        );
                                      }
                                    }}
                                    className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                                  />
                                  <span className="min-w-0">
                                    <span className="block truncate font-semibold text-slate-900 dark:text-slate-100">
                                      {t.name}
                                    </span>
                                    <span className="mt-0.5 block truncate text-[11px] text-slate-500 dark:text-slate-400">
                                      {t.location} · {t.plan} Tier
                                    </span>
                                  </span>
                                </span>
                                <span className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                                  <span className="block font-semibold text-slate-800 dark:text-slate-200">
                                    {t.activeLearners}/{t.learnerCap}
                                  </span>
                                  <span
                                    className={
                                      t.status === 'Active'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : t.status === 'Trial'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-red-600 dark:text-red-400'
                                    }
                                  >
                                    {t.status}
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      {/* 3. Group Directors Management (Read-Only Group Viewers) */}
                      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
                          <div>
                            <h2 className="font-display text-sm font-bold">
                              Group Directors (Centralized Read-Only Viewers)
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Group Directors only view analytics for groups assigned to them and cannot
                              edit school records or enter individual school admin workspaces.
                            </p>
                          </div>
                          <span className="font-mono text-xs text-slate-500 tabular-nums">
                            {selectedGroupSummary.directors.filter((d) => d.status === 'Active').length}{' '}
                            active / {selectedGroupSummary.directors.length} assigned
                          </span>
                        </div>

                        {issuedDirectorCred && (
                          <div className="rounded-lg border border-emerald-300 bg-emerald-50/70 p-4 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/30">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                                  Group Director Credentials Issued — {issuedDirectorCred.fullName}
                                </p>
                                <p className="mt-1 font-mono text-[11px] text-emerald-800 dark:text-emerald-300">
                                  Email: {issuedDirectorCred.email} · 1-Time Password:{' '}
                                  <span className="font-bold">{issuedDirectorCred.password}</span>
                                  {issuedDirectorCred.mustChangePassword
                                    ? ' (Forced change on login)'
                                    : ''}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(
                                    `Email: ${issuedDirectorCred.email}\nPassword: ${issuedDirectorCred.password}`
                                  );
                                  onNotify('Copied director login credentials to clipboard.', 'info');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300"
                              >
                                <Copy className="h-3 w-3" />
                                Copy
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Assigned Directors List */}
                        {selectedGroupSummary.directors.length === 0 ? (
                          <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-800">
                            No Group Directors assigned to {selectedGroupSummary.group.name} yet.
                            Invite one below or assign an existing Group Director.
                          </div>
                        ) : (
                          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                                <tr>
                                  <th className="px-3.5 py-2.5">Director</th>
                                  <th className="px-3.5 py-2.5">Email</th>
                                  <th className="px-3.5 py-2.5">Access</th>
                                  <th className="px-3.5 py-2.5">Last Login</th>
                                  <th className="px-3.5 py-2.5 text-right">Actions</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                {selectedGroupSummary.directors.map((dir) => (
                                  <tr key={dir.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                    <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                                      <div>{dir.fullName}</div>
                                      {dir.mustChangePassword && (
                                        <span className="font-mono text-[10px] text-amber-600 dark:text-amber-400">
                                          1-time password pending
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                                      {dir.email}
                                    </td>
                                    <td className="px-3.5 py-2.5">
                                      <span
                                        className={`font-mono text-[11px] font-semibold ${
                                          dir.status === 'Active'
                                            ? 'text-emerald-600 dark:text-emerald-400'
                                            : 'text-red-600 dark:text-red-400'
                                        }`}
                                      >
                                        {dir.status}
                                      </span>
                                    </td>
                                    <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-500 tabular-nums">
                                      {formatTimestamp(dir.lastLoginAt)}
                                    </td>
                                    <td className="px-3.5 py-2.5 text-right">
                                      <div className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={directorBusyId === dir.id}
                                          onClick={() => handleToggleDirectorStatus(dir)}
                                          className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                                        >
                                          {dir.status === 'Active' ? 'Disable' : 'Enable'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={directorBusyId === dir.id}
                                          onClick={() => handleResetDirectorPassword(dir)}
                                          className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                                        >
                                          Reset PW
                                        </button>
                                        <button
                                          type="button"
                                          disabled={directorBusyId === dir.id}
                                          onClick={() => handleRemoveDirectorFromGroup(dir.id)}
                                          aria-label={`Remove ${dir.fullName} from group`}
                                          className="rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:text-red-300 dark:hover:bg-red-950/40"
                                        >
                                          Unassign
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {/* Assign Existing Group Director */}
                        {unassignedDirectorsForSelected.length > 0 && (
                          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                            <div className="min-w-[220px] flex-1">
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Assign Existing Group Director to This Group
                              </label>
                              <select
                                value={assignExistingDirectorId}
                                onChange={(e) => setAssignExistingDirectorId(e.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                              >
                                <option value="">Select existing Group Director...</option>
                                {unassignedDirectorsForSelected.map((d) => (
                                  <option key={d.id} value={d.id}>
                                    {d.fullName} ({d.email}) · {d.status}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <button
                              type="button"
                              disabled={!assignExistingDirectorId || assigningDirector}
                              onClick={handleAssignExistingDirector}
                              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                              {assigningDirector ? 'Assigning...' : 'Assign Existing Director'}
                            </button>
                          </div>
                        )}

                        {/* Invite New Group Director Form */}
                        <form
                          onSubmit={handleInviteGroupDirector}
                          className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800"
                        >
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                            <UserPlus className="h-3.5 w-3.5 text-blue-600" />
                            Invite &amp; Provision New Group Director
                          </div>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Full Name *
                              </label>
                              <input
                                type="text"
                                required
                                value={dirInviteName}
                                onChange={(e) => setDirInviteName(e.target.value)}
                                placeholder="e.g. Dr.Grace Muthoni"
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Email Address *
                              </label>
                              <input
                                type="email"
                                required
                                value={dirInviteEmail}
                                onChange={(e) => setDirInviteEmail(e.target.value)}
                                placeholder="director@trust-network.org"
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Phone (Optional)
                              </label>
                              <input
                                type="text"
                                value={dirInvitePhone}
                                onChange={(e) => setDirInvitePhone(e.target.value)}
                                placeholder="+254 712 345 678"
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Custom Password (Optional)
                              </label>
                              <input
                                type="text"
                                value={dirInvitePassword}
                                onChange={(e) => setDirInvitePassword(e.target.value)}
                                placeholder="Auto 1-time password"
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                              />
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                              <input
                                type="checkbox"
                                checked={dirInviteRequireOtp}
                                onChange={(e) => setDirInviteRequireOtp(e.target.checked)}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                              />
                              Require 1-time password change on first login
                            </label>
                            <button
                              type="submit"
                              disabled={invitingDirector}
                              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                              <UserPlus className="h-3.5 w-3.5" />
                              {invitingDirector ? 'Provisioning...' : 'Invite Group Director'}
                            </button>
                          </div>
                        </form>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Group Audit Log Trail */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-col gap-3 border-b border-slate-200 pb-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <History className="h-4 w-4 text-slate-500" />
                    <div>
                      <h2 className="font-display text-sm font-bold">
                        Group Assignments, Access &amp; Billing Audit Log
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Immutable audit trail for group edits, tenant assignments, director access,
                        and group billing changes.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedGroupSummary && (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                        <input
                          type="checkbox"
                          checked={groupAuditScopeSelectedOnly}
                          onChange={(e) => setGroupAuditScopeSelectedOnly(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        Selected group only
                      </label>
                    )}
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={groupAuditSearch}
                        onChange={(e) => setGroupAuditSearch(e.target.value)}
                        placeholder="Search audit events..."
                        className="rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>
                </div>

                {filteredGroupAuditLogs.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    No group audit log entries match the current filter.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                        <tr>
                          <th className="py-2 pr-4">Timestamp</th>
                          <th className="py-2 pr-4">Action</th>
                          <th className="py-2 pr-4">Group</th>
                          <th className="py-2 pr-4">Actor</th>
                          <th className="py-2">Summary</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredGroupAuditLogs.slice(0, 60).map((entry) => (
                          <tr key={entry.id}>
                            <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-[11px] text-slate-500 tabular-nums">
                              {formatTimestamp(entry.timestamp)}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                              {entry.action}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-4 font-medium text-slate-900 dark:text-slate-100">
                              {entry.groupName}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-[11px] text-slate-500">
                              {entry.actorEmail}
                            </td>
                            <td className="py-2.5 text-slate-700 dark:text-slate-300">
                              {entry.summary}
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
        </main>
      </div>
    </div>
  );
}
