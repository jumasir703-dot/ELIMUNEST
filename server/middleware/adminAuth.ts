import { createHash, createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import {
  getModuleAccessLevel,
  type AuthSessionInfo,
  type DeveloperPermission,
  type ImpersonatorMeta,
  type TenantModulePermission,
  type TenantStatus,
  type TenantUser,
  type UserRole,
  validatePasswordStrength,
} from '../../src/shared/types.ts';

export type { DeveloperPermission };

const scryptAsync = promisify(scrypt);

const USER_TOKEN_PREFIX = 'elimunest_v1';
export const DEV_API_TOKEN_PREFIX = 'en_dev_';
export const SESSION_COOKIE_NAME = 'elimunest_session';
export const CSRF_COOKIE_NAME = 'elimunest_csrf';
export const DEV_RESTORE_COOKIE_NAME = 'elimunest_dev_restore';

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const IMPERSONATION_TTL_MS = 60 * 60 * 1000; // 1 hour scoped support token
const EPHEMERAL_DEV_TEST_SECRET = randomBytes(32).toString('hex');
export const MIN_SESSION_SECRET_LENGTH = 32;

function getConfiguredSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.AUTH_SESSION_SECRET?.trim() || env.ADMIN_SESSION_SECRET?.trim();
  return configured && configured.length >= MIN_SESSION_SECRET_LENGTH ? configured : null;
}

export function isSessionSecretConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getConfiguredSecret(env) !== null;
}

/**
 * Fail-closed guard: in production, AUTH_SESSION_SECRET MUST be explicitly set
 * to at least 32 characters with no disk or ephemeral fallback.
 * Enforced at request/session boundaries rather than module import time so the
 * HTTP server can bind its port and answer health checks if secrets are pending.
 */
export function assertProductionSessionSecret(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'production' && !isSessionSecretConfigured(env)) {
    throw new Error(
      `[elimuNest] FATAL: AUTH_SESSION_SECRET must be set to at least ${MIN_SESSION_SECRET_LENGTH} characters when NODE_ENV=production. Refusing to start without an explicit signing secret.`
    );
  }
}

function getSessionSecret(): string {
  const configured = getConfiguredSecret();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `[elimuNest] FATAL: AUTH_SESSION_SECRET is missing or shorter than ${MIN_SESSION_SECRET_LENGTH} characters in production.`
    );
  }
  return EPHEMERAL_DEV_TEST_SECRET;
}

export function getSessionSigningSecret(): string {
  return getSessionSecret();
}

export function shouldUseSecureCookie(req?: Request): boolean {
  if (process.env.NODE_ENV === 'production') return true;
  if (!req) return false;
  if (req.secure) return true;
  const forwardedProto = String(req.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return forwardedProto === 'https';
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

export function extractSessionCookieToken(req: Request): string | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const val = cookies[SESSION_COOKIE_NAME]?.trim();
  return val || null;
}

export function extractRestoreCookieToken(req: Request): string | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const val = cookies[DEV_RESTORE_COOKIE_NAME]?.trim();
  return val || null;
}

export function extractCsrfCookieToken(req: Request): string | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const val = cookies[CSRF_COOKIE_NAME]?.trim();
  return val || null;
}

export function shouldUsePartitionedIframeCookie(req?: Request): boolean {
  if (!shouldUseSecureCookie(req)) return false;
  const isProd = process.env.NODE_ENV === 'production';
  const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
  return !isProd && !isTest;
}

function buildCookieOptions(
  req: Request,
  options: { httpOnly: boolean; expires?: Date }
): {
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'lax' | 'none';
  partitioned?: boolean;
  path: string;
  expires?: Date;
} {
  const secure = shouldUseSecureCookie(req);
  const partitioned = shouldUsePartitionedIframeCookie(req);
  return {
    httpOnly: options.httpOnly,
    secure,
    sameSite: partitioned ? 'none' : 'lax',
    ...(partitioned ? { partitioned: true } : {}),
    path: '/',
    ...(options.expires ? { expires: options.expires } : {}),
  };
}

export function setCsrfCookie(req: Request, res: Response, expiresAt?: Date): string {
  const csrfToken = randomBytes(24).toString('base64url');
  res.cookie(
    CSRF_COOKIE_NAME,
    csrfToken,
    buildCookieOptions(req, {
      httpOnly: false,
      expires: expiresAt ?? new Date(Date.now() + SESSION_TTL_MS),
    })
  );
  return csrfToken;
}

export function setSessionCookies(
  req: Request,
  res: Response,
  token: string,
  expiresAtIso: string
): string {
  const expiresAt = new Date(expiresAtIso);
  res.cookie(
    SESSION_COOKIE_NAME,
    token,
    buildCookieOptions(req, {
      httpOnly: true,
      expires: expiresAt,
    })
  );
  return setCsrfCookie(req, res, expiresAt);
}

export function setDevRestoreCookie(req: Request, res: Response, devToken: string): void {
  res.cookie(
    DEV_RESTORE_COOKIE_NAME,
    devToken,
    buildCookieOptions(req, {
      httpOnly: true,
      expires: new Date(Date.now() + IMPERSONATION_TTL_MS),
    })
  );
}

export function clearDevRestoreCookie(req: Request, res: Response): void {
  res.clearCookie(DEV_RESTORE_COOKIE_NAME, buildCookieOptions(req, { httpOnly: true }));
}

export function clearAuthCookies(req: Request, res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, buildCookieOptions(req, { httpOnly: true }));
  res.clearCookie(CSRF_COOKIE_NAME, buildCookieOptions(req, { httpOnly: false }));
  res.clearCookie(DEV_RESTORE_COOKIE_NAME, buildCookieOptions(req, { httpOnly: true }));
}

export function hashDeveloperApiToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function generateDeveloperApiToken(): {
  plaintextToken: string;
  prefix: string;
  tokenHash: string;
} {
  const secretPart = randomBytes(32).toString('hex');
  const plaintextToken = `${DEV_API_TOKEN_PREFIX}${secretPart}`;
  const prefix = plaintextToken.slice(0, DEV_API_TOKEN_PREFIX.length + 8);
  const tokenHash = hashDeveloperApiToken(plaintextToken);
  return { plaintextToken, prefix, tokenHash };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export function hashPasswordSync(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64);
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash || !storedHash.startsWith('scrypt:')) {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derivedBuf = (await scryptAsync(password, salt, 64)) as Buffer;
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (derivedBuf.length !== expectedBuf.length) return false;
    return timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function generateOneTimePassword(): string {
  // Always >= 13 chars and guaranteed to contain letters + digits (satisfies 10-char password policy)
  return `Otp1-${randomBytes(4).toString('hex').toUpperCase()}`;
}

export function assertNonProductionSeeding(operation: string): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `Refusing to execute ${operation} when NODE_ENV=production. Demo seeding and bundled snapshots are disabled in production.`
    );
  }
}

export const DEVELOPER_EMAIL = 'developer@elimunest.platform';

/**
 * Initial password for the platform Developer account in dev/test or explicit env override.
 * Never falls back to a hardcoded password literal.
 * In production when DEVELOPER_BOOTSTRAP_PASSWORD is unset, returns null so the operator
 * must complete the one-time FIRST_RUN_SETUP_TOKEN flow instead of provisioning a default account.
 */
export function resolveDeveloperBootstrapPassword(): { password: string; fromEnv: boolean } | null {
  const fromEnv = (process.env.DEVELOPER_BOOTSTRAP_PASSWORD || '').trim();
  if (fromEnv) {
    const err = validatePasswordStrength(fromEnv);
    if (err) {
      console.warn(`[elimuNest] DEVELOPER_BOOTSTRAP_PASSWORD ignored: ${err}`);
    } else {
      return { password: fromEnv, fromEnv: true };
    }
  }
  if (process.env.NODE_ENV === 'production') {
    return null;
  }
  return { password: generateOneTimePassword(), fromEnv: false };
}

export const ALL_DEVELOPER_PERMISSIONS: readonly DeveloperPermission[] = [
  'dev:tenants',
  'dev:subscriptions',
  'dev:impersonate',
  'dev:telemetry',
];

const DEVELOPER_ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<DeveloperPermission>> = {
  Developer: new Set<DeveloperPermission>(ALL_DEVELOPER_PERMISSIONS),
  'Group Director': new Set<DeveloperPermission>(),
  'Super Admin': new Set<DeveloperPermission>(),
  Admin: new Set<DeveloperPermission>(),
  Registrar: new Set<DeveloperPermission>(),
  Teacher: new Set<DeveloperPermission>(),
  Bursar: new Set<DeveloperPermission>(),
  'Budget Approver': new Set<DeveloperPermission>(),
  Parent: new Set<DeveloperPermission>(),
  Student: new Set<DeveloperPermission>(),
};

export interface AdminActor {
  id: string;
  tenantId?: string;
  role: UserRole;
  email: string;
  name: string;
}

export interface AuthenticatedRequest extends Request {
  authUser?: TenantUser;
  adminActor?: AdminActor;
  impersonation?: ImpersonatorMeta;
  sessionId?: string;
  authMethod?: 'cookie' | 'api_token';
  devTokenScopes?: DeveloperPermission[];
  devApiTokenId?: string;
}

export type AdminAuthenticatedRequest = AuthenticatedRequest;

export interface UserTokenClaims {
  sid: string;
  sub: string;
  tenantId: string;
  role: UserRole;
  email: string;
  name: string;
  tv?: number;
  iat: number;
  exp: number;
  impersonatedBy?: ImpersonatorMeta;
}

const PRIVILEGED_ROLES: ReadonlySet<UserRole> = new Set<UserRole>([
  'Developer',
  'Super Admin',
  'Admin',
]);
const DEVELOPER_ROLES: ReadonlySet<UserRole> = new Set<UserRole>(['Developer']);

export function isPrivilegedAdminRole(
  role: unknown
): role is 'Developer' | 'Super Admin' | 'Admin' {
  return typeof role === 'string' && PRIVILEGED_ROLES.has(role as UserRole);
}

export function isDeveloperRole(role: unknown): role is 'Developer' {
  return typeof role === 'string' && DEVELOPER_ROLES.has(role as UserRole);
}

export function isGroupDirectorRole(role: unknown): role is 'Group Director' {
  return role === 'Group Director';
}

export function hasDeveloperPermission(
  role: UserRole | undefined,
  permission: DeveloperPermission
): boolean {
  if (!role) return false;
  return DEVELOPER_ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

function signPrefixedPayload(prefix: string, encodedPayload: string): string {
  return createHmac('sha256', getSessionSecret())
    .update(`${prefix}.${encodedPayload}`)
    .digest('base64url');
}

export interface IssuedSessionResult {
  token: string;
  sid: string;
  expiresAt: string;
  session: AuthSessionInfo;
}

export function createUserSessionToken(
  user: TenantUser,
  meta?: { tenantName?: string; emailDomain?: string; impersonator?: ImpersonatorMeta }
): IssuedSessionResult {
  const now = Date.now();
  const ttl = meta?.impersonator ? IMPERSONATION_TTL_MS : SESSION_TTL_MS;
  const exp = now + ttl;
  const sid = randomBytes(16).toString('hex');
  const claims: UserTokenClaims = {
    sid,
    sub: user.id,
    tenantId: user.tenantId,
    role: user.role,
    email: user.email,
    name: user.fullName,
    tv: user.tokenVersion ?? 0,
    iat: now,
    exp,
    ...(meta?.impersonator ? { impersonatedBy: meta.impersonator } : {}),
  };
  const encodedPayload = Buffer.from(JSON.stringify(claims), 'utf-8').toString('base64url');
  const signature = signPrefixedPayload(USER_TOKEN_PREFIX, encodedPayload);
  const expiresAt = new Date(exp).toISOString();
  return {
    token: `${USER_TOKEN_PREFIX}.${encodedPayload}.${signature}`,
    sid,
    expiresAt,
    session: {
      expiresAt,
      user,
      tenantName: meta?.tenantName,
      emailDomain: meta?.emailDomain,
      ...(meta?.impersonator ? { impersonator: meta.impersonator } : {}),
    },
  };
}

export function verifyUserSessionToken(token: string): UserTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== USER_TOKEN_PREFIX) {
    return null;
  }

  const [, encodedPayload, providedSignature] = parts;
  if (!encodedPayload || !providedSignature) {
    return null;
  }

  const expectedSignature = signPrefixedPayload(USER_TOKEN_PREFIX, encodedPayload);
  const providedBuf = Buffer.from(providedSignature, 'utf-8');
  const expectedBuf = Buffer.from(expectedSignature, 'utf-8');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  try {
    const raw = Buffer.from(encodedPayload, 'base64url').toString('utf-8');
    const claims = JSON.parse(raw) as UserTokenClaims;
    if (
      !claims ||
      typeof claims.sid !== 'string' ||
      !claims.sid ||
      typeof claims.sub !== 'string' ||
      typeof claims.tenantId !== 'string' ||
      typeof claims.exp !== 'number' ||
      claims.exp <= Date.now()
    ) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

export type ResolvedTenantStatusInfo =
  | TenantStatus
  | {
      status: TenantStatus;
      reason?: string;
      accessExpiresAt?: string;
      tenantName?: string;
    };

export type TenantStatusResolver = (tenantId: string) => ResolvedTenantStatusInfo | null;
export type SessionStatusResolver = (sid: string) => {
  active: boolean;
  revokedAt?: string;
  expiresAt?: string;
} | null;
export type DeveloperApiTokenResolver = (rawToken: string) => {
  user: TenantUser;
  scopes: DeveloperPermission[];
  tokenId: string;
} | null;

export function resolveLiveSessionFromToken(
  token: string,
  resolveLiveUser: (userId: string) => TenantUser | null,
  resolveTenantStatus?: TenantStatusResolver,
  resolveSessionStatus?: SessionStatusResolver
): {
  ok: true;
  claims: UserTokenClaims;
  liveUser: TenantUser;
} | {
  ok: false;
  status: 401 | 403;
  error: string;
  code?: string;
  suspensionReason?: string;
  accessExpiresAt?: string;
  tenantName?: string;
} {
  const claims = verifyUserSessionToken(token);
  if (!claims) {
    return { ok: false, status: 401, error: 'Session invalid or expired. Please sign in again.' };
  }

  if (resolveSessionStatus) {
    const sessionState = resolveSessionStatus(claims.sid);
    if (!sessionState || !sessionState.active || sessionState.revokedAt) {
      return { ok: false, status: 401, error: 'Session revoked or expired. Please sign in again.' };
    }
    if (sessionState.expiresAt && Date.parse(sessionState.expiresAt) <= Date.now()) {
      return { ok: false, status: 401, error: 'Session expired. Please sign in again.' };
    }
  }

  const liveUser = resolveLiveUser(claims.sub);
  if (!liveUser || liveUser.status !== 'Active') {
    return { ok: false, status: 401, error: 'Account is disabled or no longer active.' };
  }

  const expectedTokenVersion = liveUser.tokenVersion ?? 0;
  const presentedTokenVersion = claims.tv ?? 0;
  if (presentedTokenVersion !== expectedTokenVersion) {
    return {
      ok: false,
      status: 401,
      error: 'Session invalidated after security update. Please sign in again.',
    };
  }

  if (
    liveUser.tenantId !== 'platform' &&
    liveUser.tenantId !== 'group' &&
    !claims.impersonatedBy &&
    resolveTenantStatus
  ) {
    const resolvedStatusRaw = resolveTenantStatus(liveUser.tenantId);
    const statusValue =
      typeof resolvedStatusRaw === 'string'
        ? resolvedStatusRaw
        : resolvedStatusRaw?.status ?? null;
    if (statusValue === 'Pending') {
      return {
        ok: false,
        status: 403,
        code: 'TENANT_PENDING',
        error: 'This school workspace is pending email verification and platform approval.',
      };
    }
    if (statusValue === 'Suspended') {
      const reason =
        typeof resolvedStatusRaw === 'object' && resolvedStatusRaw?.reason
          ? resolvedStatusRaw.reason
          : 'This school workspace has been suspended by platform engineering.';
      const accessExpiresAt =
        typeof resolvedStatusRaw === 'object' ? resolvedStatusRaw?.accessExpiresAt : undefined;
      const tenantName =
        typeof resolvedStatusRaw === 'object' ? resolvedStatusRaw?.tenantName : undefined;
      return {
        ok: false,
        status: 403,
        code: 'TENANT_SUSPENDED',
        suspensionReason: reason,
        accessExpiresAt,
        tenantName,
        error: `Tenant Suspended (Kill Switch Active): ${reason}`,
      };
    }
  }

  return { ok: true, claims, liveUser };
}

export function verifyAdminSessionToken(
  token: string,
  resolveLiveUser: (userId: string) => TenantUser | null,
  resolveTenantStatus?: TenantStatusResolver,
  resolveSessionStatus?: SessionStatusResolver
): AdminActor | null {
  const resolved = resolveLiveSessionFromToken(
    token,
    resolveLiveUser,
    resolveTenantStatus,
    resolveSessionStatus
  );
  if (!resolved.ok) return null;
  const { claims, liveUser } = resolved;
  if (claims.impersonatedBy || !isPrivilegedAdminRole(liveUser.role)) {
    return null;
  }
  return {
    id: liveUser.id,
    tenantId: liveUser.tenantId,
    role: liveUser.role,
    email: liveUser.email,
    name: liveUser.fullName,
  };
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.header('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match && match[1] ? match[1].trim() : null;
}

export function createUserAuthMiddleware(
  resolveLiveUser: (userId: string) => TenantUser | null,
  resolveTenantStatus?: TenantStatusResolver,
  resolveSessionStatus?: SessionStatusResolver,
  resolveDeveloperApiToken?: DeveloperApiTokenResolver
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const bearer = extractBearerToken(req);
    if (bearer) {
      if (!bearer.startsWith(DEV_API_TOKEN_PREFIX) || !resolveDeveloperApiToken) {
        res.status(401).json({
          error:
            'Bearer user session tokens are disabled. Authenticate with an HttpOnly session cookie or a scoped Developer API token.',
        });
        return;
      }
      const apiTokenAuth = resolveDeveloperApiToken(bearer);
      if (!apiTokenAuth || !isDeveloperRole(apiTokenAuth.user.role) || apiTokenAuth.user.status !== 'Active') {
        res.status(401).json({
          error: 'Developer API token is invalid, expired, or revoked.',
        });
        return;
      }
      req.authUser = apiTokenAuth.user;
      req.authMethod = 'api_token';
      req.devTokenScopes = apiTokenAuth.scopes;
      req.devApiTokenId = apiTokenAuth.tokenId;
      req.adminActor = {
        id: apiTokenAuth.user.id,
        tenantId: apiTokenAuth.user.tenantId,
        role: apiTokenAuth.user.role,
        email: apiTokenAuth.user.email,
        name: apiTokenAuth.user.fullName,
      };
      next();
      return;
    }

    const token = extractSessionCookieToken(req);
    if (!token) {
      res.status(401).json({
        error:
          'Authentication required. Sign in with your @school email account to access this workspace.',
      });
      return;
    }

    const resolved = resolveLiveSessionFromToken(
      token,
      resolveLiveUser,
      resolveTenantStatus,
      resolveSessionStatus
    );
    if (!resolved.ok) {
      res.status(resolved.status).json({
        error: resolved.error,
        ...(resolved.code ? { code: resolved.code } : {}),
        ...(resolved.suspensionReason ? { suspensionReason: resolved.suspensionReason } : {}),
        ...(resolved.accessExpiresAt ? { accessExpiresAt: resolved.accessExpiresAt } : {}),
        ...(resolved.tenantName ? { tenantName: resolved.tenantName } : {}),
      });
      return;
    }

    const { claims, liveUser } = resolved;

    // Mandatory password rotation for 1-time password accounts
    if (
      liveUser.mustChangePassword &&
      !claims.impersonatedBy &&
      !req.path.startsWith('/auth/session') &&
      !req.path.startsWith('/auth/change-password') &&
      !req.path.startsWith('/auth/logout')
    ) {
      res.status(403).json({
        error: 'Password change required before accessing workspace.',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
      return;
    }

    // Safe impersonation read-only enforcement
    if (
      claims.impersonatedBy?.readOnly &&
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      !req.path.startsWith('/auth/logout') &&
      !req.path.startsWith('/dev/impersonate/end')
    ) {
      res.status(403).json({
        error:
          'Read-Only Support Impersonation Active: Data mutations are blocked while inspecting this tenant in safe mode.',
      });
      return;
    }

    req.authUser = liveUser;
    req.authMethod = 'cookie';
    req.sessionId = claims.sid;
    if (claims.impersonatedBy) {
      req.impersonation = claims.impersonatedBy;
    }
    if (!claims.impersonatedBy && isPrivilegedAdminRole(liveUser.role)) {
      req.adminActor = {
        id: liveUser.id,
        tenantId: liveUser.tenantId,
        role: liveUser.role,
        email: liveUser.email,
        name: liveUser.fullName,
      };
    }
    next();
  };
}

export function requireRole(...allowedRoles: UserRole[]) {
  const allowedSet = new Set<UserRole>(allowedRoles);
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authUser = req.authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedSet.has(authUser.role)) {
      res.status(403).json({
        error: `Forbidden: Role "${authUser.role}" is not permitted to perform this action.`,
      });
      return;
    }
    next();
  };
}

export function requireModule(
  moduleId: TenantModulePermission,
  options?: { allowReadOnlyMutation?: boolean }
) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authUser = req.authUser;
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const level = getModuleAccessLevel(authUser, moduleId);
    if (level === 'none') {
      res.status(403).json({
        error: `Forbidden: Account lacks access permission to module "${moduleId}".`,
      });
      return;
    }
    const isReadMethod = req.method === 'GET' || req.method === 'HEAD';
    if (!isReadMethod && !options?.allowReadOnlyMutation && level !== 'edit') {
      res.status(403).json({
        error: `Forbidden: Read-only access for module "${moduleId}" does not permit editing.`,
      });
      return;
    }
    next();
  };
}

export function requireDeveloperAuth(requiredPermission?: DeveloperPermission) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authUser = req.authUser;
    if (!authUser) {
      res.status(401).json({
        error: 'Unauthorized: Developer authentication is required for the control plane.',
      });
      return;
    }

    if (req.impersonation) {
      res.status(403).json({
        error:
          'Forbidden: Exit tenant support impersonation before calling isolated /api/dev control plane endpoints.',
      });
      return;
    }

    if (!isDeveloperRole(authUser.role)) {
      res.status(403).json({
        error: `Forbidden: Role "${authUser.role}" is denied access to the isolated Developer Control Plane.`,
      });
      return;
    }

    if (req.authMethod === 'api_token') {
      const scopes = req.devTokenScopes || [];
      if (requiredPermission && !scopes.includes(requiredPermission)) {
        res.status(403).json({
          error: `Forbidden: Developer API token is missing required scope "${requiredPermission}".`,
        });
        return;
      }
      if (!requiredPermission && scopes.length === 0) {
        res.status(403).json({
          error: 'Forbidden: Developer API token carries no active scopes.',
        });
        return;
      }
    }

    if (requiredPermission && !hasDeveloperPermission(authUser.role, requiredPermission)) {
      res.status(403).json({
        error: `Forbidden: Missing required developer permission claim "${requiredPermission}".`,
      });
      return;
    }

    next();
  };
}

export function requireGroupDirectorAuth() {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authUser = req.authUser;
    if (!authUser) {
      res.status(401).json({
        error: 'Unauthorized: Group Director authentication is required.',
      });
      return;
    }

    if (req.impersonation) {
      res.status(403).json({
        error:
          'Forbidden: Tenant support impersonation sessions cannot access the centralized Group Director analytics plane.',
      });
      return;
    }

    if (!isGroupDirectorRole(authUser.role)) {
      res.status(403).json({
        error: `Forbidden: Role "${authUser.role}" is denied access to Group Director analytics.`,
      });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(403).json({
        error: 'Forbidden: Group Director portal is strictly read-only.',
      });
      return;
    }

    next();
  };
}

export function requireAdminAuth(
  allowedRoles: UserRole[] = ['Super Admin', 'Admin'],
  resolveLiveUser?: (userId: string) => TenantUser | null,
  resolveTenantStatus?: TenantStatusResolver,
  resolveSessionStatus?: SessionStatusResolver
) {
  const allowedSet = new Set<UserRole>(allowedRoles);
  return (req: AdminAuthenticatedRequest, res: Response, next: NextFunction) => {
    let actor = req.adminActor;

    if (!actor && resolveLiveUser) {
      const token = extractSessionCookieToken(req);
      if (token) {
        actor =
          verifyAdminSessionToken(
            token,
            resolveLiveUser,
            resolveTenantStatus,
            resolveSessionStatus
          ) ?? undefined;
      }
    }

    if (!actor) {
      res.status(401).json({
        error: 'Unauthorized: Valid live Administrator session is required.',
      });
      return;
    }

    if (req.impersonation) {
      res.status(403).json({
        error: 'Forbidden: Administrative endpoints cannot be invoked during impersonation.',
      });
      return;
    }

    if (!allowedSet.has(actor.role)) {
      res.status(403).json({
        error: `Forbidden: Role "${actor.role}" lacks permission for this administrative operation.`,
      });
      return;
    }

    req.adminActor = actor;
    next();
  };
}
