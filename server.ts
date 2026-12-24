import './server/env.ts';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import {
  createDistributedRateLimiter,
  isSharedRateLimitStoreConfigured,
} from './server/lib/rateLimit.ts';
import { isFieldEncryptionConfigured } from './server/lib/fieldCrypto.ts';
import {
  assertNoMassAssignmentKeys,
  createExpenseBodySchema,
  createStaffUserBodySchema,
  enrollStudentBodySchema,
  fsAccountCategorySchema,
  fsAccrualItemSchema,
  fsApprovalApproveSchema,
  fsApprovalPrepareSchema,
  fsApprovalReopenSchema,
  fsDepreciationItemSchema,
  fsFeeArrearsItemSchema,
  fsFinancialYearSchema,
  fsFundAccountSchema,
  fsImportTrialBalanceSchema,
  fsInventoryItemSchema,
  fsNoteItemSchema,
  fsOtherPayableItemSchema,
  fsSettingsSchema,
  fsToggleAddonSchema,
  fsTrialBalanceLineSchema,
  loginBodySchema,
  mpesaC2bCallbackSchema,
  registerUserBodySchema,
} from './server/lib/validationSchemas.ts';
import {
  ExcelSecurityError,
  parseBase64XlsxWithLimits,
  parseCsvTextWithLimits,
} from './server/lib/excelSecurity.ts';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ConflictError,
  getStoragePersistenceMeta,
  TenantStore,
} from './server/store.ts';
import { timingSafeEqual } from 'node:crypto';
import {
  clearAuthCookies,
  clearDevRestoreCookie,
  createUserAuthMiddleware,
  createUserSessionToken,
  CSRF_COOKIE_NAME,
  DEV_API_TOKEN_PREFIX,
  extractBearerToken,
  extractCsrfCookieToken,
  extractRestoreCookieToken,
  extractSessionCookieToken,
  isDeveloperRole,
  isGroupDirectorRole,
  isSessionSecretConfigured,
  parseCookieHeader,
  requireAdminAuth,
  requireDeveloperAuth,
  requireGroupDirectorAuth,
  requireModule,
  requireRole,
  resolveLiveSessionFromToken,
  SESSION_COOKIE_NAME,
  setCsrfCookie,
  setDevRestoreCookie,
  setSessionCookies,
  type AdminAuthenticatedRequest,
  type AuthenticatedRequest,
} from './server/middleware/adminAuth.ts';
import { z } from 'zod';
import { SmsNotConfiguredError } from './server/lib/sms.ts';
import { EmailNotConfiguredError } from './server/lib/email.ts';
import { TurnstileNotConfiguredError, verifyTurnstileToken } from './server/lib/turnstile.ts';
import { PlatformAdminService } from './server/services/adminService.ts';
import { PlatformDeveloperService } from './server/services/developerService.ts';
import {
  FileSecurityError,
  readPrivateUpload,
  verifySignedFileToken,
} from './server/lib/fileSecurity.ts';
import { getModuleAccessLevel, type TenantUser, type WsServerEvent } from './src/shared/types.ts';

function resolveServerPort(): number {
  const portFlagIdx = process.argv.indexOf('--port');
  if (portFlagIdx !== -1 && process.argv[portFlagIdx + 1]) {
    const parsed = Number(process.argv[portFlagIdx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const eqArg = process.argv.find((arg) => arg.startsWith('--port='));
  if (eqArg) {
    const parsed = Number(eqArg.split('=')[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return Number(process.env.PORT || 3000);
}

const PORT = resolveServerPort();
const IS_PROD = process.env.NODE_ENV === 'production';
const IS_TEST = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
// On Vercel the app runs as a serverless function: no listen(), no WebSockets,
// and static files are served by Vercel itself.
const IS_VERCEL = Boolean(process.env.VERCEL);

interface TenantWebSocket extends WebSocket {
  tenantId?: string;
  authenticated?: boolean;
  isDeveloper?: boolean;
  isAlive?: boolean;
}

const app = express();
app.set('trust proxy', 1);

// Restore /api/<subpath> when Vercel Build Output API v3 routes /api/* via ?__vercel_path=
app.use((req, _res, next) => {
  if (req.url.includes('__vercel_path=')) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const subPath = parsed.searchParams.get('__vercel_path');
      if (subPath !== null) {
        parsed.searchParams.delete('__vercel_path');
        const cleanSub = subPath.replace(/^\/+/, '');
        const qs = parsed.searchParams.toString();
        const restored = `/api${cleanSub ? `/${cleanSub}` : ''}${qs ? `?${qs}` : ''}`;
        req.url = restored;
        req.originalUrl = restored;
      }
    } catch {
      // keep original req.url if unparseable
    }
  }
  next();
});

app.use(
  helmet({
    // A real CSP in production. Vite's dev server needs inline/eval for HMR, so it stays off in dev/test.
    contentSecurityPolicy: IS_PROD
      ? {
          useDefaults: false,
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", 'https://challenges.cloudflare.com'],
            // Tailwind/Motion inject inline styles at runtime.
            styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
            fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
            imgSrc: ["'self'", 'data:', 'blob:'],
            connectSrc: ["'self'", 'ws:', 'wss:', 'https://challenges.cloudflare.com'],
            frameSrc: ['https://challenges.cloudflare.com'],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'none'"],
          },
        }
      : false,
    crossOriginEmbedderPolicy: false,
    frameguard: IS_PROD ? { action: 'deny' } : false,
    crossOriginOpenerPolicy: IS_PROD ? { policy: 'same-origin' } : false,
    crossOriginResourcePolicy: IS_PROD ? { policy: 'same-origin' } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: IS_PROD ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
  })
);

app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (
    /^\/api\/(auth|workspace|dev|finance|files)\b/.test(req.path)
  ) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
});

function normalizeOriginEntry(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

const configuredOrigins = [
  ...(process.env.APP_URL || '').split(','),
  process.env.VERCEL_URL || '',
  process.env.VERCEL_BRANCH_URL || '',
  process.env.VERCEL_PROJECT_PRODUCTION_URL || '',
  process.env.RAILWAY_PUBLIC_DOMAIN || '',
  process.env.RAILWAY_STATIC_URL || '',
]
  .map(normalizeOriginEntry)
  .filter(Boolean);

function isOriginAllowedForRequest(
  originOrReferer: string,
  req: { headers: Record<string, string | string[] | undefined>; protocol?: string }
): boolean {
  let candidateOrigin = '';
  try {
    candidateOrigin = new URL(originOrReferer).origin.replace(/\/+$/, '');
  } catch {
    return false;
  }
  const trustForwardedHost = Boolean(
    process.env.VERCEL ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.TRUST_FORWARDED_HOST === '1'
  );
  const forwardedHost = trustForwardedHost
    ? Array.isArray(req.headers['x-forwarded-host'])
      ? req.headers['x-forwarded-host'][0]
      : req.headers['x-forwarded-host']
    : undefined;
  const hostHeader = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
  const reqHost = (forwardedHost || hostHeader || '').split(',')[0].trim();
  const forwardedProto = Array.isArray(req.headers['x-forwarded-proto'])
    ? req.headers['x-forwarded-proto'][0]
    : req.headers['x-forwarded-proto'];
  const reqProto = (forwardedProto || req.protocol || 'https').split(',')[0].trim();
  const sameOriginCandidates = reqHost
    ? [`${reqProto}://${reqHost}`, `https://${reqHost}`, `http://${reqHost}`]
    : [];

  return (
    configuredOrigins.includes(candidateOrigin) ||
    sameOriginCandidates.includes(candidateOrigin) ||
    (!IS_PROD && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(candidateOrigin))
  );
}

app.use(
  cors((req, callback) => {
    const origin = req.header('origin');
    if (!origin) {
      callback(null, { origin: true, credentials: true });
      return;
    }

    if (isOriginAllowedForRequest(origin, req)) {
      callback(null, {
        origin: true,
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'x-tenant-id', 'x-csrf-token'],
      });
      return;
    }
    callback(new ConflictError(`CORS origin "${origin}" is not allowed.`, 403));
  })
);

const standardJsonParser = express.json({ limit: '1mb' });
const largeJsonParser = express.json({ limit: '12mb' });
const gzipBinaryParser = express.raw({ type: ['application/gzip', 'application/x-gzip', 'application/octet-stream'], limit: '15mb' });
const LARGE_PAYLOAD_ROUTE_RE =
  /^\/api\/(finance\/expenses(\/[^/]+\/attachments)?|finance\/reconciliation\/import|finance\/statements\/trial-balance\/import|exams\/scores\/batch|fees\/payments\/batch|students\/import|dev\/database\/restore|admin\/tenants(\/[^/]+\/(branding|metadata))?|tenants(\/[^/]+\/branding)?)$/i;

app.use((req, res, next) => {
  if (
    req.path === '/api/dev/database/restore' &&
    /gzip|octet-stream/i.test(String(req.headers['content-type'] || ''))
  ) {
    gzipBinaryParser(req, res, next);
  } else if (LARGE_PAYLOAD_ROUTE_RE.test(req.path)) {
    largeJsonParser(req, res, next);
  } else {
    standardJsonParser(req, res, next);
  }
});

const httpServer = http.createServer(app);
const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

const store = new TenantStore();
const adminService = new PlatformAdminService(store);
const developerService = new PlatformDeveloperService(store);

function broadcastToTenant(tenantId: string, eventType: WsServerEvent['type'], payload: unknown) {
  const envelope: WsServerEvent = { type: eventType, tenantId, payload };
  const serialized = JSON.stringify(envelope);
  wss.clients.forEach((client) => {
    const wsClient = client as TenantWebSocket;
    if (
      wsClient.readyState === WebSocket.OPEN &&
      wsClient.authenticated &&
      wsClient.tenantId === tenantId
    ) {
      wsClient.send(serialized);
    }
  });
}

store.setBroadcaster((tenantId, eventType, payload) => {
  broadcastToTenant(tenantId, eventType as WsServerEvent['type'], payload);
});

function authenticateWsSocket(token: string, ws: TenantWebSocket): boolean {
  const clean = (token || '').trim();
  if (!clean) return false;
  const resolved = resolveLiveSessionFromToken(
    clean,
    (userId) => store.getUserById(userId),
    (tid) => store.getTenantStatusInfo(tid),
    (sid) => store.getSessionStatus(sid)
  );
  if (!resolved.ok) return false;
  if (resolved.liveUser.mustChangePassword && !resolved.claims.impersonatedBy) {
    return false;
  }
  if (isGroupDirectorRole(resolved.liveUser.role)) {
    return false;
  }
  const devUser = isDeveloperRole(resolved.liveUser.role) && !resolved.claims.impersonatedBy;
  ws.authenticated = true;
  ws.isDeveloper = devUser;
  ws.tenantId = devUser
    ? store.listTenants()[0]?.id || 'tenant-oakridge'
    : resolved.liveUser.tenantId;
  return true;
}

wss.on('connection', async (ws: TenantWebSocket, req) => {
  ws.isAlive = true;
  ws.authenticated = false;
  if (IS_PROD && (!isSessionSecretConfigured() || !isFieldEncryptionConfigured())) {
    ws.close(4503, 'Production security configuration incomplete');
    return;
  }
  await store.ensureHydrated();

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (originHeader && !isOriginAllowedForRequest(originHeader, req)) {
    ws.close(4403, 'Forbidden origin');
    return;
  }

  // Authenticate strictly from the HttpOnly session cookie sent on handshake.
  // Never accept tokens in the URL query string or JS frames.
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
  if (!cookieToken || !authenticateWsSocket(cookieToken, ws)) {
    ws.close(4401, 'Unauthorized');
    return;
  }

  ws.send(
    JSON.stringify({
      type: 'connected',
      tenantId: ws.tenantId,
      payload: { timestamp: new Date().toISOString() },
    })
  );

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        type?: string;
        tenantId?: string;
      };
      if (msg.type === 'subscribe' && typeof msg.tenantId === 'string') {
        if (ws.isDeveloper && msg.tenantId.trim()) {
          ws.tenantId = msg.tenantId.trim();
        }
        ws.send(JSON.stringify({ type: 'subscribed', tenantId: ws.tenantId }));
      }
    } catch {
      // Ignore malformed client frames
    }
  });
});

if (!IS_VERCEL && !IS_TEST) {
  const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((client) => {
      const wsClient = client as TenantWebSocket;
      if (wsClient.isAlive === false) {
        wsClient.terminate();
        return;
      }
      wsClient.isAlive = false;
      wsClient.ping();
    });
  }, 30000);

  const expirySweepInterval = setInterval(() => {
    try {
      const frozen = store.enforceAllTenantsAccessExpiry();
      if (frozen > 0) {
        void store.flushRemotePersist();
      }
    } catch {
      // ignore sweep errors
    }
  }, 30000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
    clearInterval(expirySweepInterval);
  });
}

function getTenantId(req: AuthenticatedRequest): string {
  const headerTenant = req.header('x-tenant-id')?.trim();
  const queryTenant = typeof req.query.tenantId === 'string' ? req.query.tenantId.trim() : undefined;
  const requested = headerTenant || queryTenant;

  const authUser = req.authUser;
  if (!authUser) {
    throw new ConflictError('Authentication required.', 401);
  }

  if (isGroupDirectorRole(authUser.role)) {
    throw new ConflictError(
      'Forbidden: Group Directors have centralized read-only group analytics access only and cannot access or modify individual school tenant workspaces.',
      403
    );
  }

  if (isDeveloperRole(authUser.role) && !req.impersonation) {
    if (requested) return requested;
    const first = store.listTenants()[0];
    return first ? first.id : 'tenant-oakridge';
  }

  if (requested && requested !== authUser.tenantId) {
    throw new ConflictError(
      'Forbidden: Your school account cannot access another school tenant workspace.',
      403
    );
  }
  return authUser.tenantId;
}

function assertTenantParamAccess(req: AuthenticatedRequest, targetTenantId: string): string {
  const authUser = req.authUser;
  if (!authUser) {
    throw new ConflictError('Authentication required.', 401);
  }
  if (isGroupDirectorRole(authUser.role)) {
    throw new ConflictError(
      'Forbidden: Group Directors cannot modify individual school tenant records.',
      403
    );
  }
  if (!(isDeveloperRole(authUser.role) && !req.impersonation) && authUser.tenantId !== targetTenantId) {
    throw new ConflictError(
      'Forbidden: Cross-tenant modification is not permitted for your account.',
      403
    );
  }
  return targetTenantId;
}

const requireAuth = createUserAuthMiddleware(
  (userId) => store.getUserById(userId),
  (tenantId) => store.getTenantStatusInfo(tenantId),
  (sid) => store.getSessionStatus(sid),
  (rawToken) => store.resolveDeveloperApiToken(rawToken)
);

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const PUBLIC_CSRF_EXEMPT_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/register-tenant',
  '/auth/register-tenant/verify',
  '/auth/setup-admin',
  '/auth/forgot-password/request',
  '/auth/forgot-password/verify',
]);

function requireCsrfProtection(req: Request, res: Response, next: NextFunction): void {
  if (SAFE_HTTP_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  // Server-to-server M-Pesa Daraja Paybill callback (authenticated by per-tenant secret & IP check)
  if (/^\/mpesa\/c2b-callback\//.test(req.path)) {
    next();
    return;
  }

  // Verify Origin / Referer on state-changing browser requests when present
  const origin = req.header('origin');
  const referer = req.header('referer');
  if (origin && !isOriginAllowedForRequest(origin, req)) {
    res.status(403).json({ error: 'CSRF validation failed (untrusted origin).', code: 'CSRF_INVALID' });
    return;
  }
  if (!origin && referer && !isOriginAllowedForRequest(referer, req)) {
    res.status(403).json({ error: 'CSRF validation failed (untrusted referer).', code: 'CSRF_INVALID' });
    return;
  }

  // Public pre-session auth endpoints do not carry a session cookie yet
  if (PUBLIC_CSRF_EXEMPT_PATHS.has(req.path)) {
    next();
    return;
  }

  // Programmatic server-to-server Bearer API tokens (without session cookie) are not vulnerable to ambient CSRF
  const bearer = extractBearerToken(req);
  const hasSessionCookie = Boolean(extractSessionCookieToken(req));
  if (bearer && bearer.startsWith(DEV_API_TOKEN_PREFIX) && !hasSessionCookie) {
    next();
    return;
  }

  const csrfCookie = extractCsrfCookieToken(req);
  const csrfHeader = req.header('x-csrf-token')?.trim() || '';
  if (!csrfCookie || !csrfHeader) {
    res.status(403).json({
      error: `CSRF token missing. Ensure "${CSRF_COOKIE_NAME}" cookie and "x-csrf-token" header are sent.`,
      code: 'CSRF_INVALID',
    });
    return;
  }

  const cookieBuf = Buffer.from(csrfCookie, 'utf8');
  const headerBuf = Buffer.from(csrfHeader, 'utf8');
  if (cookieBuf.length !== headerBuf.length || !timingSafeEqual(cookieBuf, headerBuf)) {
    res.status(403).json({
      error: 'CSRF validation failed (token mismatch).',
      code: 'CSRF_INVALID',
    });
    return;
  }

  next();
}

function issueBrowserSession(
  req: Request,
  res: Response,
  user: TenantUser,
  meta?: { tenantName?: string; emailDomain?: string; impersonator?: import('./src/shared/types.ts').ImpersonatorMeta }
) {
  const issued = createUserSessionToken(user, meta);
  store.registerSessionRecord({
    sid: issued.sid,
    userId: user.id,
    tenantId: user.tenantId,
    createdAt: new Date().toISOString(),
    expiresAt: issued.expiresAt,
    ...(meta?.impersonator ? { impersonatedBy: meta.impersonator } : {}),
  });
  setSessionCookies(req, res, issued.token, issued.expiresAt);
  return issued;
}

export function getMissingProductionSecuritySecrets(
  env: NodeJS.ProcessEnv = process.env
): string[] {
  const missing: string[] = [];
  if (!isSessionSecretConfigured(env)) missing.push('AUTH_SESSION_SECRET');
  if (!isFieldEncryptionConfigured(env)) missing.push('FIELD_ENCRYPTION_KEY');
  return missing;
}

export function createProductionSecurityMiddleware(options?: { enforceInTest?: boolean }) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const checkProd = options?.enforceInTest
      ? process.env.NODE_ENV === 'production'
      : IS_PROD && !IS_TEST;
    if (checkProd) {
      const missing = getMissingProductionSecuritySecrets();
      if (missing.length > 0) {
        res.status(503).json({
          error: `Service unavailable: missing or invalid production security environment variable(s): ${missing.join(', ')}.`,
          code: 'SERVER_MISCONFIGURED',
          missing,
        });
        return;
      }
    }
    next();
  };
}

// Public Health Probe — always responds 200 so container rollouts and load balancers stay healthy
// even before production security secrets are attached; readiness fields report exact config state.
app.get('/api/health', async (_req, res) => {
  const sessionSecretConfigured = isSessionSecretConfigured();
  const encryptionKeyConfigured = isFieldEncryptionConfigured();
  const missingSecurityConfig = getMissingProductionSecuritySecrets();
  const ready = !IS_PROD || missingSecurityConfig.length === 0;
  if (ready) {
    try {
      await store.ensureHydrated();
    } catch {
      // Health check must not fail container liveness if remote hydration is temporarily unreachable
    }
  }
  const persistenceMeta = getStoragePersistenceMeta();
  res.json({
    status: ready ? 'ok' : 'degraded',
    ready,
    tenants: store.listTenants().length,
    sessionSecretConfigured,
    encryptionKeyConfigured,
    missingSecurityConfig,
    sharedRateLimitConfigured: isSharedRateLimitStoreConfigured(),
    // On Vercel the JSON database lives in per-instance /tmp unless DATA_DIR or KV REST is configured.
    persistentStorage: persistenceMeta.persistentStorage,
    kvConfigured: persistenceMeta.kvConfigured,
    storageMode: persistenceMeta.storageMode,
  });
});

// Fail closed on all auth, tenant, and webhook API routes in production when secrets are unset
app.use('/api', createProductionSecurityMiddleware());

// Ensure remote KV store (when configured) is hydrated and validate CSRF before serving API routes
app.use('/api', async (_req, _res, next) => {
  try {
    await store.ensureHydrated();
    next();
  } catch (err) {
    next(err);
  }
});
app.use('/api', requireCsrfProtection);

// Distributed Rate Limiters (backed by Upstash / Vercel KV REST when configured, memory fallback otherwise)
const loginLimiter = createDistributedRateLimiter({
  name: 'login',
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many login requests from this IP. Try again in 15 minutes.',
});

const registerLimiter = createDistributedRateLimiter({
  name: 'register',
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: 'Too many registration attempts from this IP. Try again later.',
});

const registerTenantLimiter = createDistributedRateLimiter({
  name: 'register-tenant',
  windowMs: 15 * 60 * 1000,
  max: 10,
  enforceInTest: true,
  message: 'Too many school registration attempts from this IP. Try again later.',
});

const registerTenantBodySchema = z.object({
  schoolName: z.string().trim().min(2, 'School name must be at least 2 characters.').max(120),
  emailDomain: z.string().trim().min(2).max(120).optional(),
  location: z.string().trim().max(120).optional(),
  curriculum: z.string().trim().max(120).optional(),
  academicYear: z.string().trim().max(40).optional(),
  currentTerm: z.string().trim().max(40).optional(),
  currency: z.enum(['KES', 'USD']).optional(),
  fullName: z.string().trim().min(2, 'Administrator full name must be at least 2 characters.').max(120),
  email: z.string().trim().email('Provide a valid administrator school email address.').max(160),
  phone: z.string().trim().max(32).optional(),
  captchaToken: z.string().trim().min(1, 'Cloudflare Turnstile CAPTCHA verification is required.').max(2048),
});

const verifyTenantEmailBodySchema = z.object({
  token: z.string().trim().min(16, 'Invalid verification token.').max(256),
  password: z.string().min(10, 'Password must be at least 10 characters.').max(200),
});

const passwordResetLimiter = createDistributedRateLimiter({
  name: 'password-reset',
  windowMs: 15 * 60 * 1000,
  max: 10,
  enforceInTest: true,
  message: 'Too many password reset requests from this IP. Try again later.',
});

const directoryLimiter = createDistributedRateLimiter({
  name: 'directory',
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many requests. Try again later.',
});

const webhookLimiter = createDistributedRateLimiter({
  name: 'mpesa-webhook',
  windowMs: 60 * 1000,
  max: 120,
  message: 'Webhook rate limit exceeded.',
});

const expensiveOpLimiter = createDistributedRateLimiter({
  name: 'expensive-ops',
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many heavy import, solver, or export requests. Please wait before retrying.',
});

const setupAdminLimiter = createDistributedRateLimiter({
  name: 'setup-admin',
  windowMs: 15 * 60 * 1000,
  max: 10,
  enforceInTest: true,
  message: 'Too many administrator setup attempts from this IP. Try again later.',
});

const setupAdminBodySchema = z.object({
  setupToken: z.string().trim().min(24, 'Setup token must be at least 24 characters.').max(256),
  fullName: z.string().trim().min(2, 'Administrator full name must be at least 2 characters.').max(120),
  email: z.string().trim().email('Provide a valid administrator email address.').max(160),
  password: z.string().min(10, 'Password must be at least 10 characters.').max(200),
});

app.get('/api/auth/setup-status', directoryLimiter, (_req, res) => {
  const configuredToken = (process.env.FIRST_RUN_SETUP_TOKEN || '').trim();
  res.json({
    setupRequired: store.isFirstRunSetupRequired(),
    setupTokenConfigured: configuredToken.length >= 24,
  });
});

app.post('/api/auth/setup-admin', setupAdminLimiter, async (req, res, next) => {
  try {
    const parsed = setupAdminBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      res.status(400).json({
        error: firstIssue?.message || 'Invalid initial administrator setup request.',
      });
      return;
    }
    const result = await store.setupFirstProductionAdmin(parsed.data);
    await store.flushRemotePersist();
    res.status(201).json({
      ok: true,
      user: result.user,
      message: 'Initial platform administrator created. Sign in with your new credentials.',
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/auth/schools', directoryLimiter, (_req, res) => {
  // Pending and suspended workspaces are not advertised publicly.
  res.json({
    schools: store
      .getPublicSchoolDirectory()
      .filter((t) => t.status !== 'Suspended' && t.status !== 'Pending'),
  });
});

app.post('/api/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const massCheck = assertNoMassAssignmentKeys(req.body);
    if (!massCheck.ok) {
      res.status(400).json({ error: `Field "${massCheck.field}" is not allowed in login payload.` });
      return;
    }
    const parsed = loginBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login payload.' });
      return;
    }
    const { user, tenant, emailDomain } = await store.authenticateUser(parsed.data);
    const issued = issueBrowserSession(req, res, user, {
      tenantName: tenant
        ? tenant.name
        : isGroupDirectorRole(user.role)
        ? 'Group Director Analytics Portal'
        : 'elimuNest Platform Control',
      emailDomain,
    });
    await store.flushRemotePersist();
    res.json(issued.session);
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/register', registerLimiter, async (req, res, next) => {
  try {
    const massCheck = assertNoMassAssignmentKeys(req.body, [], { allowKeys: ['tenantId'] });
    if (!massCheck.ok) {
      res.status(400).json({ error: `Field "${massCheck.field}" cannot be set during registration.` });
      return;
    }
    const parsed = registerUserBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration payload.' });
      return;
    }
    const { user, tenant } = await store.registerUserAccount(parsed.data as any);
    const issued = issueBrowserSession(req, res, user, {
      tenantName: tenant.name,
      emailDomain: tenant.emailDomain,
    });
    await store.flushRemotePersist();
    res.status(201).json(issued.session);
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/register-tenant', registerTenantLimiter, async (req, res, next) => {
  try {
    const rawBody = (req.body || {}) as Record<string, unknown>;
    const normalizedCaptcha =
      typeof rawBody.captchaToken === 'string'
        ? rawBody.captchaToken
        : typeof rawBody.turnstileToken === 'string'
        ? rawBody.turnstileToken
        : '';
    const parsed = registerTenantBodySchema.safeParse({
      ...rawBody,
      captchaToken: normalizedCaptcha,
    });
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      res.status(400).json({
        error: firstIssue?.message || 'Invalid school registration input.',
      });
      return;
    }

    const captchaResult = await verifyTurnstileToken(parsed.data.captchaToken, req.ip);
    if (!captchaResult.success) {
      res.status(403).json({
        error: 'CAPTCHA verification failed. Please complete the Cloudflare Turnstile check and try again.',
      });
      return;
    }

    const requestOrigin =
      process.env.APP_URL?.trim() ||
      (req.get('host') ? `${req.protocol}://${req.get('host')}` : 'http://localhost:3000');

    const registration = await store.registerTenantWithAdmin({
      schoolName: parsed.data.schoolName,
      emailDomain: parsed.data.emailDomain,
      location: parsed.data.location,
      curriculum: parsed.data.curriculum,
      academicYear: parsed.data.academicYear,
      currentTerm: parsed.data.currentTerm,
      currency: parsed.data.currency,
      fullName: parsed.data.fullName,
      email: parsed.data.email,
      phone: parsed.data.phone,
      appOrigin: requestOrigin,
    });
    await store.flushRemotePersist();
    res.status(201).json(registration);
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/register-tenant/verify', registerTenantLimiter, async (req, res, next) => {
  try {
    const parsed = verifyTenantEmailBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      res.status(400).json({
        error: firstIssue?.message || 'Invalid verification token or password.',
      });
      return;
    }
    const result = await store.verifyTenantRegistrationEmail(parsed.data);
    await store.flushRemotePersist();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/forgot-password/request', passwordResetLimiter, async (req, res, next) => {
  try {
    const result = await store.requestPasswordResetByPhone(req.body || {}, req.ip || 'unknown');
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/forgot-password/verify', passwordResetLimiter, async (req, res, next) => {
  try {
    const result = await store.verifyPasswordResetByPhone(req.body || {});
    await store.flushRemotePersist();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const token = extractSessionCookieToken(req);
    if (token) {
      const resolved = resolveLiveSessionFromToken(
        token,
        (userId) => store.getUserById(userId),
        (tid) => store.getTenantStatusInfo(tid),
        (sid) => store.getSessionStatus(sid)
      );
      if (resolved.ok) {
        store.revokeSessionById(resolved.claims.sid);
        await store.flushRemotePersist();
      }
    }
  } catch (err) {
    console.warn('[elimuNest] Logout persistence flush warning:', err);
  } finally {
    clearAuthCookies(req, res);
    res.json({ ok: true });
  }
});

// Authenticated Per-Tenant Safaricom Daraja C2B Paybill Webhook (secret path param + IP allowlist + schema validation)
function getConfiguredMpesaAllowedIps(): string[] {
  return (process.env.MPESA_ALLOWED_IPS || '')
    .split(',')
    .map((ip) => ip.trim().replace(/^::ffff:/, ''))
    .filter(Boolean);
}

app.post('/api/mpesa/c2b-callback/:tenantSecret', webhookLimiter, (req, res, next) => {
  try {
    const allowedIps = getConfiguredMpesaAllowedIps();
    if (process.env.NODE_ENV === 'production' && allowedIps.length === 0) {
      res.status(503).json({
        error: 'M-Pesa webhook is disabled: MPESA_ALLOWED_IPS must be configured in production.',
        code: 'MPESA_IPS_NOT_CONFIGURED',
      });
      return;
    }
    if (allowedIps.length > 0) {
      const callerIp = (req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim();
      if (!callerIp || !allowedIps.includes(callerIp)) {
        res.status(403).json({ error: 'Webhook source IP is not allowlisted.' });
        return;
      }
    }

    const matchedTenant = store.verifyMpesaWebhookSecret(String(req.params.tenantSecret || ''));
    if (!matchedTenant) {
      res.status(401).json({ error: 'Unauthorized M-Pesa webhook secret.' });
      return;
    }

    const rawBody = (req.body || {}) as Record<string, unknown>;
    const normalizedInput = {
      ...rawBody,
      TransID: rawBody.TransID ?? rawBody.mpesaReceipt,
      TransAmount: rawBody.TransAmount ?? rawBody.amount,
      BusinessShortCode: rawBody.BusinessShortCode ?? rawBody.ShortCode ?? rawBody.paybillNumber,
      BillRefNumber: rawBody.BillRefNumber ?? rawBody.accountReference ?? rawBody.AccountReference,
      MSISDN: rawBody.MSISDN ?? rawBody.msisdn ?? rawBody.PhoneNumber,
    };

    const parsed = mpesaC2bCallbackSchema.safeParse(normalizedInput);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid M-Pesa C2B callback payload.',
      });
      return;
    }

    const paybillNumber = (
      parsed.data.BusinessShortCode ||
      parsed.data.ShortCode ||
      parsed.data.paybillNumber ||
      ''
    ).trim();
    const mpesaReceipt = (parsed.data.TransID || parsed.data.mpesaReceipt || '').trim();

    store.processMpesaPaybillPayment({
      tenantId: matchedTenant.id,
      paybillNumber: paybillNumber || undefined,
      accountReference: parsed.data.BillRefNumber,
      amount: parsed.data.TransAmount,
      msisdn: parsed.data.MSISDN || '',
      mpesaReceipt,
      channel: 'Daraja C2B Webhook',
      recordedBy: `M-Pesa Paybill ${matchedTenant.mpesaConfig?.paybillNumber || paybillNumber}`,
    });

    res.status(200).json({
      ResultCode: 0,
      ResultDesc: 'Accepted',
    });
  } catch (err) {
    next(err);
  }
});

// Require authenticated user session for all protected API endpoints below
app.use('/api', requireAuth);

app.get('/api/auth/session', (req: AuthenticatedRequest, res) => {
  const user = req.authUser!;
  const tenant =
    user.tenantId !== 'platform' && user.tenantId !== 'group'
      ? store.listTenants().find((t) => t.id === user.tenantId)
      : undefined;
  const sessionStatus = req.sessionId ? store.getSessionStatus(req.sessionId) : null;
  if (req.authMethod === 'cookie' && !extractCsrfCookieToken(req)) {
    setCsrfCookie(req, res, sessionStatus?.expiresAt ? new Date(sessionStatus.expiresAt) : undefined);
  }
  res.json({
    expiresAt:
      sessionStatus?.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    user,
    tenantName: tenant
      ? tenant.name
      : isGroupDirectorRole(user.role)
      ? 'Group Director Analytics Portal'
      : 'elimuNest Platform Control',
    emailDomain: tenant?.emailDomain,
    ...(req.impersonation ? { impersonator: req.impersonation } : {}),
  });
});

app.get('/api/files/signed/:token', async (req: AuthenticatedRequest, res, next) => {
  try {
    const token = String(req.params.token || '');
    const payload = verifySignedFileToken(token);
    if (!payload) {
      throw new ConflictError('Signed file link is invalid or expired.', 403);
    }

    const actor = req.authUser!;
    const isPlatformDev = isDeveloperRole(actor.role) && !req.impersonation;
    if (!isPlatformDev) {
      if (isGroupDirectorRole(actor.role)) {
        if (!store.canGroupDirectorReadTenant(actor.id, payload.tenantId)) {
          throw new ConflictError('Cross-group private file access denied.', 403);
        }
      } else {
        if (actor.tenantId !== payload.tenantId) {
          throw new ConflictError('Cross-tenant private file access denied.', 403);
        }
        if (
          actor.role === 'Student' ||
          actor.role === 'Parent' ||
          getModuleAccessLevel(actor, 'fees') === 'none'
        ) {
          throw new ConflictError('Insufficient role permission to download this voucher file.', 403);
        }
      }
    }

    const buffer = await readPrivateUpload(payload.storageKey);
    res.setHeader('Content-Type', payload.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${payload.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/logout-all', async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.impersonation) {
      throw new ConflictError('Exit impersonation before revoking platform user sessions.', 403);
    }
    store.revokeUserSessions(req.authUser!.id);
    await store.flushRemotePersist();
    clearAuthCookies(req, res);
    res.json({ ok: true, revokedAll: true });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/change-password', expensiveOpLimiter, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.impersonation) {
      throw new ConflictError(
        'Cannot rotate user credentials while impersonating another account.',
        403
      );
    }
    const { currentPassword, newPassword } = (req.body || {}) as {
      currentPassword?: string;
      newPassword?: string;
    };
    const { user, tenant, emailDomain } = await store.changeUserPassword(
      req.authUser!.id,
      currentPassword || '',
      newPassword || ''
    );
    const issued = issueBrowserSession(req, res, user, {
      tenantName: tenant
        ? tenant.name
        : isGroupDirectorRole(user.role)
        ? 'Group Director Analytics Portal'
        : 'elimuNest Platform Control',
      emailDomain,
    });
    await store.flushRemotePersist();
    res.json(issued.session);
  } catch (err) {
    next(err);
  }
});

app.get('/api/auth/users', (req: AuthenticatedRequest, res, next) => {
  try {
    const authUser = req.authUser!;
    if (
      !isDeveloperRole(authUser.role) &&
      authUser.role !== 'Super Admin' &&
      authUser.role !== 'Admin'
    ) {
      throw new ConflictError('Forbidden: Only School Admins can view the staff user directory.', 403);
    }
    const targetTenantId = getTenantId(req);
    const users = store.listUsersForTenant(targetTenantId);
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/users', async (req: AuthenticatedRequest, res, next) => {
  try {
    const authUser = req.authUser!;
    if (
      !isDeveloperRole(authUser.role) &&
      authUser.role !== 'Super Admin' &&
      authUser.role !== 'Admin'
    ) {
      throw new ConflictError('Forbidden: Only School Admins can provision staff accounts.', 403);
    }
    const massCheck = assertNoMassAssignmentKeys(req.body);
    if (!massCheck.ok) {
      res.status(400).json({ error: `Field "${massCheck.field}" cannot be mass-assigned.` });
      return;
    }
    const parsed = createStaffUserBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid staff user payload.' });
      return;
    }
    const targetTenantId = getTenantId(req);
    const result = await store.createTenantStaffUser(authUser, targetTenantId, parsed.data as any);
    await store.flushRemotePersist();
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

app.patch('/api/auth/users/:userId/access', async (req: AuthenticatedRequest, res, next) => {
  try {
    const authUser = req.authUser!;
    if (
      !isDeveloperRole(authUser.role) &&
      authUser.role !== 'Super Admin' &&
      authUser.role !== 'Admin'
    ) {
      throw new ConflictError('Forbidden: Only School Admins can assign staff access rights.', 403);
    }
    const targetTenantId = getTenantId(req);
    const result = await store.updateTenantUserAccess(
      authUser,
      targetTenantId,
      String(req.params.userId),
      req.body || {}
    );
    await store.flushRemotePersist();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/auth/roles/custom',
  requireModule('settings'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const authUser = req.authUser!;
      if (
        !isDeveloperRole(authUser.role) &&
        authUser.role !== 'Super Admin' &&
        authUser.role !== 'Admin'
      ) {
        throw new ConflictError('Forbidden: Only School Admins can manage custom roles.', 403);
      }
      const targetTenantId = getTenantId(req);
      const result = store.upsertTenantCustomRole(authUser, targetTenantId, req.body || {});
      await store.flushRemotePersist();
      res.status(req.body?.id ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  '/api/auth/roles/custom/:roleId',
  requireModule('settings'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const authUser = req.authUser!;
      if (
        !isDeveloperRole(authUser.role) &&
        authUser.role !== 'Super Admin' &&
        authUser.role !== 'Admin'
      ) {
        throw new ConflictError('Forbidden: Only School Admins can delete custom roles.', 403);
      }
      const targetTenantId = getTenantId(req);
      const result = store.deleteTenantCustomRole(
        authUser,
        targetTenantId,
        String(req.params.roleId)
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.put(
  '/api/auth/roles/builtin/:role',
  requireModule('settings'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const authUser = req.authUser!;
      if (
        !isDeveloperRole(authUser.role) &&
        authUser.role !== 'Super Admin' &&
        authUser.role !== 'Admin'
      ) {
        throw new ConflictError('Forbidden: Only School Admins can customize built-in roles.', 403);
      }
      const targetTenantId = getTenantId(req);
      const result = store.updateBuiltInRoleModules(authUser, targetTenantId, {
        role: decodeURIComponent(String(req.params.role)) as any,
        defaultModules: req.body?.defaultModules,
        defaultModuleAccess: req.body?.defaultModuleAccess,
        syncExistingUsers: Boolean(req.body?.syncExistingUsers),
      });
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// Isolated Developer Control Plane Routes (/api/dev/*) with Role & Permission Middleware Protection
app.get(
  '/api/dev/telemetry',
  requireDeveloperAuth('dev:telemetry'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const telemetry = developerService.getGlobalTelemetry(req.authUser!, wss.clients.size);
      res.json({ telemetry });
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  '/api/dev/tenants',
  requireDeveloperAuth('dev:tenants'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const telemetry = developerService.getGlobalTelemetry(req.authUser!, wss.clients.size);
      res.json({ tenants: telemetry.tenantRows });
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  '/api/dev/tenants/self-registered',
  requireDeveloperAuth('dev:tenants'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenants = developerService.listSelfRegisteredTenants(req.authUser!);
      res.json({ tenants });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/tenants/:id/approve',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.approvePendingTenant(
        req.authUser!,
        String(req.params.id),
        req.body || {}
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/tenants/bulk-suspend',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const ids = Array.isArray(req.body?.tenantIds) ? req.body.tenantIds : [];
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
      const result = developerService.bulkSuspendTenants(req.authUser!, ids, reason);
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/tenants',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await developerService.onboardTenant(req.authUser!, req.body || {});
      await store.flushRemotePersist();
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  '/api/dev/tenants/:id',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.updateTenantDetails(
        req.authUser!,
        String(req.params.id),
        req.body || {}
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  '/api/dev/tenants/:id/subscription',
  requireDeveloperAuth('dev:subscriptions'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.updateSubscriptionLifecycle(
        req.authUser!,
        String(req.params.id),
        req.body || {}
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/tenants/:id/record-payment',
  requireDeveloperAuth('dev:subscriptions'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.recordSubscriptionPayment(
        req.authUser!,
        String(req.params.id),
        req.body || {}
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  '/api/dev/tenants/:id/kill-switch',
  requireDeveloperAuth('dev:subscriptions'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.toggleKillSwitch(
        req.authUser!,
        String(req.params.id),
        req.body || {}
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.put(
  '/api/dev/tenants/:id/financial-statements',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = fsToggleAddonSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payload.' });
        return;
      }
      const tenant = store.setTenantAccrualStatementsEnabled(
        String(req.params.id),
        parsed.data.enabled,
        req.authUser!,
        req.ip
      );
      await store.flushRemotePersist();
      res.json({ tenant });
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  '/api/dev/tenants/:tenantId/users',
  requireDeveloperAuth('dev:tenants'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.listTenantAccounts(
        req.authUser!,
        String(req.params.tenantId)
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/tenants/:tenantId/users',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await developerService.createTenantAccount(
        req.authUser!,
        String(req.params.tenantId),
        req.body || {}
      );
      await store.flushRemotePersist();
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/tenants/:tenantId/users/:userId/reset-password',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await developerService.resetTenantAccountPassword(
        req.authUser!,
        String(req.params.tenantId),
        String(req.params.userId),
        req.body || {}
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  '/api/dev/tenants/:tenantId/users/:userId/status',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await developerService.updateTenantAccountStatus(
        req.authUser!,
        String(req.params.tenantId),
        String(req.params.userId),
        req.body?.status
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  '/api/dev/impersonation/targets',
  requireDeveloperAuth('dev:impersonate'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const targets = developerService.listImpersonationTargets(req.authUser!);
      res.json({ targets });
    } catch (err) {
      next(err);
    }
  }
);

const createDevApiTokenSchema = z.object({
  name: z.string().trim().min(2).max(80),
  scopes: z
    .array(z.enum(['dev:tenants', 'dev:subscriptions', 'dev:impersonate', 'dev:telemetry']))
    .min(1),
  ttlDays: z.number().int().min(1).max(365).optional(),
});

app.get(
  '/api/dev/api-tokens',
  requireDeveloperAuth('dev:telemetry'),
  (_req: AuthenticatedRequest, res, next) => {
    try {
      res.json({ tokens: store.listDeveloperApiTokens() });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/api-tokens',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = createDevApiTokenSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid API token request.' });
        return;
      }
      const created = store.createDeveloperApiToken(req.authUser!, parsed.data);
      await store.flushRemotePersist();
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  '/api/dev/api-tokens/:id',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = store.revokeDeveloperApiToken(req.authUser!, String(req.params.id));
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/impersonate',
  requireDeveloperAuth('dev:impersonate'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const previousDevToken = extractSessionCookieToken(req);
      const result = await developerService.startImpersonation(req.authUser!, req.body || {});
      if (previousDevToken) {
        setDevRestoreCookie(req, res, previousDevToken);
      }
      setSessionCookies(req, res, result.token, result.expiresAt);
      await store.flushRemotePersist();
      res.json({
        session: result.session,
        auditEntry: result.auditEntry,
      });
    } catch (err) {
      next(err);
    }
  }
);

app.post('/api/dev/impersonate/end', async (req: AuthenticatedRequest, res, next) => {
  try {
    let devActor: TenantUser | null = null;
    let restoredSession: import('./src/shared/types.ts').AuthSessionInfo | null = null;

    const restoreToken = extractRestoreCookieToken(req);
    if (restoreToken) {
      const resolved = resolveLiveSessionFromToken(
        restoreToken,
        (userId) => store.getUserById(userId),
        (tid) => store.getTenantStatusInfo(tid),
        (sid) => store.getSessionStatus(sid)
      );
      if (resolved.ok && isDeveloperRole(resolved.liveUser.role) && !resolved.claims.impersonatedBy) {
        devActor = resolved.liveUser;
        if (req.sessionId && req.impersonation) {
          store.revokeSessionById(req.sessionId);
        }
        const reissued = issueBrowserSession(req, res, resolved.liveUser, {
          tenantName: 'elimuNest Platform Control',
        });
        restoredSession = reissued.session;
        clearDevRestoreCookie(req, res);
      }
    } else if (req.authUser && isDeveloperRole(req.authUser.role) && !req.impersonation) {
      devActor = req.authUser;
    }

    if (!devActor) {
      res.status(403).json({
        error: 'Forbidden: Valid Developer restore session required to exit impersonation.',
      });
      return;
    }

    const result = developerService.stopImpersonation(devActor, req.body || {});
    await store.flushRemotePersist();
    res.json({
      ...result,
      ...(restoredSession ? { session: restoredSession } : {}),
    });
  } catch (err) {
    next(err);
  }
});

app.get(
  '/api/dev/audit-logs',
  requireDeveloperAuth('dev:telemetry'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 80;
      const logs = developerService.listAuditLogs(
        req.authUser!,
        Number.isFinite(limit) ? limit : 80
      );
      res.json({ logs });
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  '/api/dev/database/export',
  expensiveOpLimiter,
  requireDeveloperAuth('dev:telemetry'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId.trim() : undefined;
      const format = typeof req.query.format === 'string' ? req.query.format.trim().toLowerCase() : 'json';
      const snapshot = developerService.exportDatabaseSnapshot(req.authUser!, tenantId);
      if (format === 'gz' || format === 'gzip') {
        const gz = gzipSync(Buffer.from(JSON.stringify(snapshot), 'utf-8'), { level: 9 });
        const fileName = `${snapshot.fileName}.gz`;
        res.setHeader('Content-Type', 'application/gzip');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.send(gz);
        return;
      }
      res.json(snapshot);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/database/restore',
  requireDeveloperAuth('dev:telemetry'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const modeParam = req.query.mode === 'merge' ? 'merge' : req.query.mode === 'replace' ? 'replace' : undefined;
      let payload: unknown = req.body;
      let bodyMode: 'replace' | 'merge' | undefined = modeParam;

      if (Buffer.isBuffer(req.body)) {
        const jsonText = gunzipSync(req.body).toString('utf-8');
        payload = JSON.parse(jsonText);
      } else if (
        req.body &&
        typeof req.body === 'object' &&
        typeof (req.body as { gzipBase64?: unknown }).gzipBase64 === 'string'
      ) {
        const bodyObj = req.body as { gzipBase64: string; mode?: 'replace' | 'merge' };
        if (!bodyMode && (bodyObj.mode === 'merge' || bodyObj.mode === 'replace')) {
          bodyMode = bodyObj.mode;
        }
        const jsonText = gunzipSync(Buffer.from(bodyObj.gzipBase64, 'base64')).toString('utf-8');
        payload = JSON.parse(jsonText);
      } else if (
        req.body &&
        typeof req.body === 'object' &&
        ((req.body as { mode?: unknown }).mode === 'merge' || (req.body as { mode?: unknown }).mode === 'replace')
      ) {
        bodyMode = (req.body as { mode: 'merge' | 'replace' }).mode;
      }

      const result = developerService.restoreDatabaseSnapshot(
        req.authUser!,
        payload,
        bodyMode,
        { preserveSessionId: req.sessionId, skipClone: true }
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  '/api/dev/statutory-rates',
  requireDeveloperAuth('dev:telemetry'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const schedules = developerService.listStatutoryRateSchedules(req.authUser!);
      res.json({ schedules });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/statutory-rates',
  requireDeveloperAuth('dev:telemetry'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.upsertStatutoryRateSchedule(req.authUser!, req.body || {});
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// Developer Control Plane — School Groups Layer (/api/dev/groups*)
app.get(
  '/api/dev/groups',
  requireDeveloperAuth('dev:tenants'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const overview = developerService.listSchoolGroups(req.authUser!);
      res.json(overview);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/groups',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.createSchoolGroup(req.authUser!, req.body || {});
      await store.flushRemotePersist();
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  '/api/dev/groups/:id',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.updateSchoolGroup(
        req.authUser!,
        String(req.params.id),
        req.body || {}
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.put(
  '/api/dev/groups/:id/tenants',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.setSchoolGroupTenants(
        req.authUser!,
        String(req.params.id),
        Array.isArray(req.body?.tenantIds) ? req.body.tenantIds : []
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/groups/:id/directors',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await developerService.inviteGroupDirector(
        req.authUser!,
        String(req.params.id),
        req.body || {}
      );
      await store.flushRemotePersist();
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.put(
  '/api/dev/groups/:id/directors',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.setSchoolGroupDirectors(
        req.authUser!,
        String(req.params.id),
        Array.isArray(req.body?.directorUserIds) ? req.body.directorUserIds : []
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  '/api/dev/groups/directors/:userId/status',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = developerService.updateGroupDirectorStatus(
        req.authUser!,
        String(req.params.userId),
        req.body?.status
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/dev/groups/directors/:userId/reset-password',
  requireDeveloperAuth('dev:tenants'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await developerService.resetGroupDirectorPassword(
        req.authUser!,
        String(req.params.userId),
        req.body || {}
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// Centralized Read-Only Group Director Analytics Portal (/api/group-director/*)
app.get(
  '/api/group-director/analytics',
  requireGroupDirectorAuth(),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const groupId =
        typeof req.query.groupId === 'string' && req.query.groupId.trim()
          ? req.query.groupId.trim()
          : undefined;
      const analytics = store.getGroupDirectorAnalytics(req.authUser!.id, groupId);
      res.json(analytics);
    } catch (err) {
      next(err);
    }
  }
);

app.get(
  '/api/group-director/schools/:tenantId/workspace',
  requireGroupDirectorAuth(),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = String(req.params.tenantId || '').trim();
      const groupId =
        typeof req.query.groupId === 'string' && req.query.groupId.trim()
          ? req.query.groupId.trim()
          : undefined;
      const workspace = store.getGroupDirectorSchoolWorkspace(
        req.authUser!.id,
        tenantId,
        groupId
      );
      res.json(workspace);
    } catch (err) {
      next(err);
    }
  }
);

// Admin Auth & Service Layer Endpoints (live-user checked via unified session token)
const adminGuard = requireAdminAuth(
  ['Developer', 'Super Admin', 'Admin'],
  (userId) => store.getUserById(userId),
  (tenantId) => store.getTenantStatusInfo(tenantId)
);

app.get('/api/admin/tenants', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const summaries = adminService.listTenantSummaries(req.adminActor!);
    res.json({ summaries });
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/tenants/:id/metadata', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const tenant = adminService.getTenantMetadata(req.adminActor!, String(req.params.id));
    res.json({ tenant });
  } catch (err) {
    next(err);
  }
});

app.post('/api/admin/tenants', adminGuard, async (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const result = await adminService.provisionTenant(req.adminActor!, req.body);
    await store.flushRemotePersist();
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

app.patch('/api/admin/tenants/:id/metadata', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const result = adminService.updateTenantMetadata(req.adminActor!, String(req.params.id), req.body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.patch('/api/admin/tenants/:id/branding', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const result = adminService.updateTenantBranding(req.adminActor!, String(req.params.id), req.body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.delete('/api/admin/tenants/:id', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const result = adminService.deprovisionTenant(req.adminActor!, String(req.params.id));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/audit-logs', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    const logs = adminService.listAuditLogs(
      req.adminActor!,
      Number.isFinite(limit) ? limit : 50
    );
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

// Compatibility aliases gated by the exact same Admin Auth & Service Layer
app.get('/api/super-admin/tenants', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const summaries = adminService.listTenantSummaries(req.adminActor!);
    res.json({ summaries });
  } catch (err) {
    next(err);
  }
});

app.get('/api/tenants', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const tenants = adminService.listTenants(req.adminActor!);
    res.json({ tenants });
  } catch (err) {
    next(err);
  }
});

app.post('/api/tenants', adminGuard, async (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const result = await adminService.provisionTenant(req.adminActor!, req.body);
    await store.flushRemotePersist();
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

app.patch('/api/tenants/:id', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const result = adminService.updateTenantMetadata(req.adminActor!, String(req.params.id), req.body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.patch('/api/tenants/:id/branding', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const result = adminService.updateTenantBranding(req.adminActor!, String(req.params.id), req.body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.delete('/api/tenants/:id', adminGuard, (req: AdminAuthenticatedRequest, res, next) => {
  try {
    const result = adminService.deprovisionTenant(req.adminActor!, String(req.params.id));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

const settingsGuard = [
  requireRole('Developer', 'Super Admin', 'Admin'),
  requireModule('settings'),
];

app.put('/api/tenants/:id/streams', ...settingsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    assertTenantParamAccess(req, String(req.params.id));
    const tenant = store.updateStreams(String(req.params.id), req.body);
    res.json({ tenant });
  } catch (err) {
    next(err);
  }
});

app.put('/api/tenants/:id/subjects', ...settingsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    assertTenantParamAccess(req, String(req.params.id));
    const tenant = store.updateSubjects(String(req.params.id), req.body);
    res.json({ tenant });
  } catch (err) {
    next(err);
  }
});

app.post('/api/tenants/:id/teachers', ...settingsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    assertTenantParamAccess(req, String(req.params.id));
    const result = store.addTeacher(String(req.params.id), req.body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

app.put(
  '/api/tenants/:id/teachers/:teacherId',
  ...settingsGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      assertTenantParamAccess(req, String(req.params.id));
      const result = store.updateTeacher(
        String(req.params.id),
        String(req.params.teacherId),
        req.body
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  '/api/tenants/:id/teachers/:teacherId',
  ...settingsGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      assertTenantParamAccess(req, String(req.params.id));
      const result = store.deleteTeacher(String(req.params.id), String(req.params.teacherId));
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/tenants/:id/non-teaching-staff',
  ...settingsGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      assertTenantParamAccess(req, String(req.params.id));
      const result = store.addNonTeachingStaff(String(req.params.id), req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.put(
  '/api/tenants/:id/student-portal',
  ...settingsGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      assertTenantParamAccess(req, String(req.params.id));
      const tenant = store.updateTenantStudentPortal(
        String(req.params.id),
        Boolean(req.body?.enabled),
        req.authUser!
      );
      res.json({ tenant });
    } catch (err) {
      next(err);
    }
  }
);

app.put(
  '/api/tenants/:id/financial-statements',
  requireRole('Developer', 'Super Admin'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      assertTenantParamAccess(req, String(req.params.id));
      const parsed = fsToggleAddonSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payload.' });
        return;
      }
      const tenant = store.setTenantAccrualStatementsEnabled(
        String(req.params.id),
        parsed.data.enabled,
        req.authUser!,
        req.ip
      );
      res.json({ tenant });
    } catch (err) {
      next(err);
    }
  }
);

// Academic Calendar (Years & Terms + Close / Reopen Locks)
app.get('/api/academic-calendar', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    res.json(store.listAcademicCalendar(tenantId));
  } catch (err) {
    next(err);
  }
});

app.post('/api/academic-calendar/years', ...settingsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const year = store.createAcademicYear(tenantId, req.body || {}, req.authUser!);
    res.status(201).json({ year });
  } catch (err) {
    next(err);
  }
});

app.post('/api/academic-calendar/terms', ...settingsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const term = store.createAcademicTerm(tenantId, req.body || {}, req.authUser!);
    res.status(201).json({ term });
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/academic-calendar/terms/:id/set-current',
  ...settingsGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const term = store.setCurrentAcademicTerm(tenantId, String(req.params.id), req.authUser!);
      res.json({ term });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academic-calendar/terms/:id/close',
  ...settingsGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const term = store.closeAcademicTerm(tenantId, String(req.params.id), req.authUser!);
      res.json({ term });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academic-calendar/terms/:id/reopen',
  ...settingsGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const term = store.reopenAcademicTerm(
        tenantId,
        String(req.params.id),
        String(req.body?.reason || ''),
        req.authUser!
      );
      res.json({ term });
    } catch (err) {
      next(err);
    }
  }
);

app.get('/api/workspace', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const workspace = store.getWorkspace(tenantId, req.authUser);
    if (!(isDeveloperRole(req.authUser?.role) && !req.impersonation)) {
      workspace.tenants = [workspace.tenant];
    }
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (acceptEncoding.includes('gzip')) {
      const payload = JSON.stringify(workspace);
      if (payload.length > 32 * 1024) {
        const compressed = gzipSync(Buffer.from(payload, 'utf-8'));
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.send(compressed);
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.send(payload);
      return;
    }
    res.json(workspace);
  } catch (err) {
    next(err);
  }
});

// Parent: claim another child (admission number + guardian phone on file must both match)
const parentLinkLimiter = createDistributedRateLimiter({
  name: 'parent-link',
  windowMs: 15 * 60 * 1000,
  max: 10,
  enforceInTest: true,
  message: 'Too many link attempts. Try again later.',
});

app.post('/api/parent/link-child', parentLinkLimiter, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const student = store.linkParentToStudent(tenantId, req.authUser!, req.body || {});
    res.json({ studentId: student.id, fullName: student.fullName });
  } catch (err) {
    next(err);
  }
});

// Admissions & Direct Enrollment
const admissionsGuard = [
  requireRole('Developer', 'Super Admin', 'Admin', 'Registrar'),
  requireModule('admissions'),
];

app.get('/api/students/audit-logs', ...admissionsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 200;
    const logs = store.getLifecycleAuditLogs(tenantId, Number.isFinite(limit) ? limit : 200);
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

app.post('/api/students/enroll', ...admissionsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const massCheck = assertNoMassAssignmentKeys(req.body);
    if (!massCheck.ok) {
      res.status(400).json({ error: `Field "${massCheck.field}" cannot be set during enrollment.` });
      return;
    }
    const parsed = enrollStudentBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid student enrollment payload.' });
      return;
    }
    const tenantId = getTenantId(req);
    const result = store.enrollStudent(tenantId, parsed.data as any, req.authUser!);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/students/import', expensiveOpLimiter, ...admissionsGuard, async (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = await store.importStudents(tenantId, req.body || {}, req.authUser!);
    res.status(result.dryRun ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/students/assign-subjects', ...admissionsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.bulkAssignStudentSubjects(tenantId, req.body || {}, req.authUser!);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/students/promotions/preview',
  ...admissionsGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const result = store.previewYearEndPromotion(tenantId, req.body || {});
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/students/promotions/execute',
  ...admissionsGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const result = store.executeYearEndPromotion(tenantId, req.body || {}, req.authUser!, req.ip);
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.patch('/api/students/:id', ...admissionsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const student = store.updateStudentDetails(
      tenantId,
      String(req.params.id),
      req.body || {},
      req.authUser!
    );
    res.json({ student });
  } catch (err) {
    next(err);
  }
});

app.post('/api/students/:id/lifecycle', ...admissionsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const student = store.transitionStudentStatus(
      tenantId,
      String(req.params.id),
      req.body || {},
      req.authUser!
    );
    res.json({ student });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/students/:id', ...admissionsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.softDeleteStudent(
      tenantId,
      String(req.params.id),
      String(req.body?.reason || ''),
      req.authUser!
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/students/:id/portal-account',
  ...admissionsGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const result = await store.provisionStudentPortalAccount(
        req.authUser!,
        tenantId,
        String(req.params.id),
        req.body || {}
      );
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.patch('/api/students/:id/parent', ...admissionsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const raw = req.body?.parentUserId;
    const parentUserId = raw === null || raw === undefined || raw === '' ? null : String(raw);
    const student = store.setStudentParent(tenantId, String(req.params.id), parentUserId);
    res.json({ student });
  } catch (err) {
    next(err);
  }
});

app.post('/api/admissions', ...admissionsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const application = store.createAdmission(tenantId, req.body);
    res.status(201).json({ application });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/admissions/:id', ...admissionsGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.updateAdmission(tenantId, String(req.params.id), req.body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Timetable
const timetableGuard = [
  requireRole('Developer', 'Super Admin', 'Admin', 'Teacher'),
  requireModule('timetable'),
];

app.post('/api/timetable', ...timetableGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const slot = store.upsertTimetableSlot(tenantId, req.body);
    res.status(201).json({ slot });
  } catch (err) {
    next(err);
  }
});

const timetableAdminGuard = [
  requireRole('Developer', 'Super Admin', 'Admin'),
  requireModule('timetable'),
];

app.put('/api/timetable/day-schedule', ...timetableAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    res.json(store.setTimetableDaySchedule(tenantId, req.body || {}));
  } catch (err) {
    next(err);
  }
});

app.put('/api/timetable/subject-constraints', ...timetableAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    res.json(store.setSubjectTimetableConfig(tenantId, req.body || {}));
  } catch (err) {
    next(err);
  }
});

app.put('/api/timetable/:id', ...timetableGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const slot = store.upsertTimetableSlot(tenantId, {
      ...req.body,
      id: String(req.params.id),
    });
    res.json({ slot });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/timetable/:id', ...timetableGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    store.deleteTimetableSlot(tenantId, String(req.params.id));
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

app.post('/api/timetable/generate', expensiveOpLimiter, ...timetableGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.generateTimetable(tenantId, req.body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// aSc-style timetabling: lesson cards, teacher availability, locking and the solver.
// Mutations are limited to admins; teachers may only read lesson cards.

app.get('/api/timetable/lessons', ...timetableGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    res.json({ lessons: store.getTimetableLessons(tenantId) });
  } catch (err) {
    next(err);
  }
});

app.post('/api/timetable/lessons/build', ...timetableAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    res.json(store.buildTimetableLessonsFromCurriculum(tenantId, req.body || {}));
  } catch (err) {
    next(err);
  }
});

app.post('/api/timetable/lessons', ...timetableAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const lesson = store.upsertTimetableLesson(tenantId, req.body);
    res.status(201).json({ lesson });
  } catch (err) {
    next(err);
  }
});

app.put('/api/timetable/lessons/:id', ...timetableAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const lesson = store.upsertTimetableLesson(tenantId, { ...req.body, id: String(req.params.id) });
    res.json({ lesson });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/timetable/lessons/:id', ...timetableAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    store.deleteTimetableLesson(tenantId, String(req.params.id));
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

app.put('/api/timetable/availability/:teacherId', ...timetableAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const teacher = store.setTeacherAvailability(tenantId, String(req.params.teacherId), req.body || {});
    res.json({ teacher });
  } catch (err) {
    next(err);
  }
});

app.post('/api/timetable/lock', ...timetableAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    res.json(store.setTimetableSlotsLocked(tenantId, req.body || {}));
  } catch (err) {
    next(err);
  }
});

app.post('/api/timetable/solve', expensiveOpLimiter, ...timetableAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    res.json(store.solveTimetableFromLessons(tenantId, req.body || {}));
  } catch (err) {
    next(err);
  }
});

// Attendance & Leave Out Chits
const attendanceGuard = [
  requireRole('Developer', 'Super Admin', 'Admin', 'Registrar', 'Teacher'),
  requireModule('attendance'),
];

app.post('/api/attendance/batch', ...attendanceGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const body = { ...(req.body || {}) };
    if (req.authUser?.role === 'Teacher') {
      // Do not trust actorRole / teacherId from the client: bind them to the logged-in teacher.
      const profile = store.findTeacherProfileForUser(tenantId, req.authUser);
      body.actorRole = 'Teacher';
      body.teacherId = profile?.id;
      body.recordedBy = req.authUser.fullName;
    }
    const records = store.saveAttendanceBatch(tenantId, body);
    res.json({ records });
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/attendance/staff/batch',
  ...attendanceGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const records = store.saveStaffAttendanceBatch(tenantId, req.body);
      res.json({ records });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/attendance/teacher-lessons',
  ...attendanceGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const records = store.saveTeacherLessonAttendanceBatch(
        tenantId,
        req.body || {},
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ records });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/attendance/leave-chits',
  ...attendanceGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const chit = store.createLeaveOutChit(tenantId, req.body);
      res.status(201).json({ chit });
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  '/api/attendance/leave-chits/:id',
  ...attendanceGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      store.deleteLeaveOutChit(tenantId, String(req.params.id));
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/attendance/teacher-leave-chits',
  ...attendanceGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const chit = store.createTeacherLeaveOutChit(tenantId, req.body || {}, req.authUser);
      await store.flushRemotePersist();
      res.status(201).json({ chit });
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  '/api/attendance/teacher-leave-chits/:id',
  ...attendanceGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      store.deleteTeacherLeaveOutChit(tenantId, String(req.params.id), req.authUser);
      await store.flushRemotePersist();
      res.json({ deleted: true });
    } catch (err) {
      next(err);
    }
  }
);

// Exams & Assessment
const examsWriteGuard = [
  requireRole('Developer', 'Super Admin', 'Admin', 'Teacher'),
  requireModule('exams'),
];
const examsPublishGuard = [
  requireRole('Developer', 'Super Admin', 'Admin'),
  requireModule('exams'),
];

app.post('/api/exams/cycles', ...examsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const cycle = store.createExamCycle(tenantId, req.body);
    res.status(201).json({ cycle });
  } catch (err) {
    next(err);
  }
});

app.post('/api/exams/scores', ...examsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.upsertExamScore(tenantId, req.body, req.authUser!);
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

app.post('/api/exams/scores/batch', expensiveOpLimiter, ...examsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.saveExamScoresBatch(tenantId, req.body, req.authUser!);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/exams/cycles/:id/publish',
  ...examsPublishGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const cycle = store.publishExamCycle(tenantId, String(req.params.id));
      res.json({ cycle });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/exams/cycles/:id/unlock',
  ...examsPublishGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const cycle = store.unlockExamCycle(
        tenantId,
        String(req.params.id),
        req.body?.reason,
        req.authUser!
      );
      res.json({ cycle });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/exams/progressive-reports',
  ...examsWriteGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const entry = store.upsertProgressiveReportEntry(tenantId, req.body || {}, req.authUser!);
      await store.flushRemotePersist();
      res.status(201).json({ entry });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/exams/progressive-reports/import',
  ...examsWriteGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const result = store.importProgressiveReportsBatch(tenantId, req.body || {}, req.authUser!);
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  '/api/exams/progressive-reports/:id',
  ...examsWriteGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const result = store.deleteProgressiveReportEntry(
        tenantId,
        String(req.params.id),
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// Teacher Academics: Schemes of Work, Lesson Plans, Submissions & Parent Visibility
const academicsEditGuard = [
  requireRole('Developer', 'Super Admin', 'Admin', 'Teacher'),
  requireModule('academics'),
];
const academicsAdminGuard = [
  requireRole('Developer', 'Super Admin', 'Admin'),
  requireModule('academics'),
];

app.post('/api/academics/schemes', ...academicsEditGuard, async (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const scheme = store.upsertSchemeOfWork(tenantId, req.body || {}, req.authUser!);
    await store.flushRemotePersist();
    res.status(201).json({ scheme });
  } catch (err) {
    next(err);
  }
});

app.put('/api/academics/schemes/:id', ...academicsEditGuard, async (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const scheme = store.upsertSchemeOfWork(
      tenantId,
      { ...(req.body || {}), id: String(req.params.id) },
      req.authUser!
    );
    await store.flushRemotePersist();
    res.json({ scheme });
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/academics/schemes/:id/submit',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const scheme = store.submitSchemeOfWork(tenantId, String(req.params.id), req.authUser!);
      await store.flushRemotePersist();
      res.json({ scheme });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academics/schemes/:id/review',
  ...academicsAdminGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const scheme = store.reviewSchemeOfWork(
        tenantId,
        String(req.params.id),
        req.body || {},
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ scheme });
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  '/api/academics/schemes/:id/parent-visibility',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const scheme = store.setSchemeParentVisibility(
        tenantId,
        String(req.params.id),
        Boolean(req.body?.parentVisible),
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ scheme });
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  '/api/academics/schemes/:id',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const result = store.deleteSchemeOfWork(tenantId, String(req.params.id), req.authUser!);
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post('/api/academics/lesson-plans', ...academicsEditGuard, async (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const lessonPlan = store.upsertLessonPlan(tenantId, req.body || {}, req.authUser!);
    await store.flushRemotePersist();
    res.status(201).json({ lessonPlan });
  } catch (err) {
    next(err);
  }
});

app.put(
  '/api/academics/lesson-plans/:id',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const lessonPlan = store.upsertLessonPlan(
        tenantId,
        { ...(req.body || {}), id: String(req.params.id) },
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ lessonPlan });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academics/lesson-plans/:id/submit',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const lessonPlan = store.submitLessonPlan(tenantId, String(req.params.id), req.authUser!);
      await store.flushRemotePersist();
      res.json({ lessonPlan });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academics/lesson-plans/:id/review',
  ...academicsAdminGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const lessonPlan = store.reviewLessonPlan(
        tenantId,
        String(req.params.id),
        req.body || {},
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ lessonPlan });
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  '/api/academics/lesson-plans/:id/parent-visibility',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const lessonPlan = store.setLessonPlanParentVisibility(
        tenantId,
        String(req.params.id),
        Boolean(req.body?.parentVisible),
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ lessonPlan });
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  '/api/academics/lesson-plans/:id',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const result = store.deleteLessonPlan(tenantId, String(req.params.id), req.authUser!);
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academics/records-of-work',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const recordOfWork = store.upsertRecordOfWork(tenantId, req.body || {}, req.authUser!);
      await store.flushRemotePersist();
      res.status(201).json({ recordOfWork });
    } catch (err) {
      next(err);
    }
  }
);

app.put(
  '/api/academics/records-of-work/:id',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const recordOfWork = store.upsertRecordOfWork(
        tenantId,
        { ...(req.body || {}), id: String(req.params.id) },
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ recordOfWork });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academics/records-of-work/:id/submit',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const recordOfWork = store.submitRecordOfWork(tenantId, String(req.params.id), req.authUser!);
      await store.flushRemotePersist();
      res.json({ recordOfWork });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academics/records-of-work/:id/review',
  ...academicsAdminGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const recordOfWork = store.reviewRecordOfWork(
        tenantId,
        String(req.params.id),
        req.body || {},
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ recordOfWork });
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  '/api/academics/records-of-work/:id/parent-visibility',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const recordOfWork = store.setRecordOfWorkParentVisibility(
        tenantId,
        String(req.params.id),
        Boolean(req.body?.parentVisible),
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ recordOfWork });
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  '/api/academics/records-of-work/:id',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const result = store.deleteRecordOfWork(tenantId, String(req.params.id), req.authUser!);
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academics/lesson-notes',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const lessonNote = store.upsertLessonNote(tenantId, req.body || {}, req.authUser!);
      await store.flushRemotePersist();
      res.status(201).json({ lessonNote });
    } catch (err) {
      next(err);
    }
  }
);

app.put(
  '/api/academics/lesson-notes/:id',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const lessonNote = store.upsertLessonNote(
        tenantId,
        { ...(req.body || {}), id: String(req.params.id) },
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ lessonNote });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academics/lesson-notes/:id/submit',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const lessonNote = store.submitLessonNote(tenantId, String(req.params.id), req.authUser!);
      await store.flushRemotePersist();
      res.json({ lessonNote });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academics/lesson-notes/:id/review',
  ...academicsAdminGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const lessonNote = store.reviewLessonNote(
        tenantId,
        String(req.params.id),
        req.body || {},
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ lessonNote });
    } catch (err) {
      next(err);
    }
  }
);

app.patch(
  '/api/academics/lesson-notes/:id/parent-visibility',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const lessonNote = store.setLessonNoteParentVisibility(
        tenantId,
        String(req.params.id),
        Boolean(req.body?.parentVisible),
        req.authUser!
      );
      await store.flushRemotePersist();
      res.json({ lessonNote });
    } catch (err) {
      next(err);
    }
  }
);

app.delete(
  '/api/academics/lesson-notes/:id',
  ...academicsEditGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const result = store.deleteLessonNote(tenantId, String(req.params.id), req.authUser!);
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

app.put(
  '/api/academics/submission-config',
  ...academicsAdminGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const config = store.updateAcademicSubmissionConfig(tenantId, req.body || {}, req.authUser!);
      await store.flushRemotePersist();
      res.json({ config });
    } catch (err) {
      next(err);
    }
  }
);

app.post(
  '/api/academics/submission-reminders',
  ...academicsAdminGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const result = store.sendAcademicSubmissionReminder(tenantId, req.body || {}, req.authUser!);
      await store.flushRemotePersist();
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

// Fees, Billing & Finance Controls (Admin & Bursar only)
const financeGuard = [
  requireRole('Developer', 'Super Admin', 'Admin', 'Bursar'),
  requireModule('fees'),
];
const budgetApprovalGuard = [
  requireRole('Developer', 'Super Admin', 'Admin', 'Bursar', 'Budget Approver'),
  requireModule('fees', { allowReadOnlyMutation: true }),
];
app.use('/api/fees', ...financeGuard);
app.use('/api/finance', (req: AuthenticatedRequest, res, next) => {
  if (
    (req.method === 'PATCH' && req.path === '/budgets/approval') ||
    (req.method === 'GET' && req.path === '/statements') ||
    (req.method === 'POST' && req.path === '/statements/approvals/approve')
  ) {
    next();
    return;
  }
  const [roleMw, modMw] = financeGuard;
  roleMw(req, res, (err?: unknown) => {
    if (err) {
      next(err);
      return;
    }
    modMw(req, res, next);
  });
});

app.post('/api/fees/structures', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const feeStructure = store.upsertFeeStructure(tenantId, req.body);
    res.json({ feeStructure });
  } catch (err) {
    next(err);
  }
});

app.post('/api/fees/invoices', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const invoice = store.createInvoice(tenantId, req.body, req.authUser!, req.ip);
    res.status(201).json({ invoice });
  } catch (err) {
    next(err);
  }
});

app.post('/api/fees/invoices/:id/payments', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const invoice = store.recordPayment(
      tenantId,
      String(req.params.id),
      req.body,
      req.authUser!,
      req.ip
    );
    res.json({ invoice });
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/fees/invoices/:id/payments/:paymentId/void',
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const invoice = store.voidPayment(
        tenantId,
        String(req.params.id),
        String(req.params.paymentId),
        req.body?.reason,
        req.authUser!,
        req.ip
      );
      res.json({ invoice });
    } catch (err) {
      next(err);
    }
  }
);

app.post('/api/fees/payments/batch', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.recordPaymentsBatch(tenantId, req.body, req.authUser!, req.ip);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/fees/credit-notes', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.createCreditNote(tenantId, req.body || {}, req.authUser!, req.ip);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/fees/waivers', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.createFeeWaiver(tenantId, req.body || {}, req.authUser!, req.ip);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

app.put('/api/fees/sibling-discount', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const tenant = store.updateSiblingDiscountConfig(
      tenantId,
      req.body || {},
      req.authUser!,
      req.ip
    );
    res.json({ tenant });
  } catch (err) {
    next(err);
  }
});

app.post('/api/fees/carry-forward', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.carryForwardTermBalances(
      tenantId,
      req.body || {},
      req.authUser!,
      req.ip
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Fees & Billing: Independent Votelines (excluded from Fee Structure & Fee Total, appear alongside fees)
app.post('/api/fees/independent-votelines', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const items = store.createIndependentVotelines(
      tenantId,
      {
        ...(req.body || {}),
        recordedBy: req.body?.recordedBy || `${req.authUser!.fullName} (${req.authUser!.role})`,
      },
      req.authUser!,
      req.ip
    );
    res.status(201).json({ items });
  } catch (err) {
    next(err);
  }
});

app.post('/api/fees/independent-votelines/:id/payments', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const item = store.recordIndependentVotelinePayment(
      tenantId,
      String(req.params.id),
      {
        ...(req.body || {}),
        recordedBy: req.body?.recordedBy || `${req.authUser!.fullName} (${req.authUser!.role})`,
      },
      req.authUser!,
      req.ip
    );
    res.json({ item });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/fees/independent-votelines/:id', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.deleteIndependentVoteline(
      tenantId,
      String(req.params.id),
      req.body?.reason,
      req.authUser!,
      req.ip
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Fees & Billing: Per-Tenant M-Pesa Paybill Integration & Unverified Manual Entry
app.put('/api/finance/mpesa/config', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.configureTenantMpesa(req.authUser!, tenantId, req.body || {}, req.ip);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/mpesa/receive', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const body = (req.body || {}) as {
      paybillNumber?: string;
      accountReference?: string;
      amount?: number;
      msisdn?: string;
      mpesaReceipt?: string;
    };
    const result = store.recordManualMpesaEntry(tenantId, req.authUser!, body, req.ip);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// Finance Audit Log (Read-Only for Admin / Super Admin / Developer)
app.get(
  '/api/finance/audit-logs',
  requireRole('Developer', 'Super Admin', 'Admin'),
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 150;
      const logs = store.getFinanceAuditLogs(
        tenantId,
        Number.isFinite(limit) ? limit : 150
      );
      res.json({ logs });
    } catch (err) {
      next(err);
    }
  }
);

// Finance & Accounting: Expensing
app.post('/api/finance/expenses', (req: AuthenticatedRequest, res, next) => {
  try {
    const massCheck = assertNoMassAssignmentKeys(req.body);
    if (!massCheck.ok) {
      res.status(400).json({ error: `Field "${massCheck.field}" cannot be mass-assigned on expense creation.` });
      return;
    }
    const parsed = createExpenseBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid expense payload.' });
      return;
    }
    const tenantId = getTenantId(req);
    const { status: _ignoredStatus, ...safeExpenseInput } = parsed.data;
    const expense = store.createExpense(tenantId, safeExpenseInput as any, req.authUser!, req.ip);
    res.status(201).json({ expense });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/finance/expenses/:id', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const expense = store.updateExpenseStatus(
      tenantId,
      String(req.params.id),
      req.body?.status,
      req.authUser!,
      req.ip
    );
    res.json({ expense });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/finance/expenses/:id', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.deleteExpense(
      tenantId,
      String(req.params.id),
      req.body?.reason,
      req.authUser!,
      req.ip
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/expenses/:id/reverse', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const expense = store.reverseExpense(
      tenantId,
      String(req.params.id),
      req.body?.reason,
      req.authUser!,
      req.ip
    );
    res.json({ expense });
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/expenses/:id/attachments', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const expense = store.addExpenseAttachment(tenantId, String(req.params.id), req.body);
    res.status(201).json({ expense });
  } catch (err) {
    next(err);
  }
});

app.delete(
  '/api/finance/expenses/:id/attachments/:attachmentId',
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
      const expense = store.deleteExpenseAttachment(
        tenantId,
        String(req.params.id),
        String(req.params.attachmentId)
      );
      res.json({ expense });
    } catch (err) {
      next(err);
    }
  }
);

// Finance Controls: eTIMS Receipt Check
app.post('/api/finance/etims/verify', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const record = store.verifyEtimsReceipt(tenantId, req.body, req.authUser!, req.ip);
    res.status(201).json({ record });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/finance/etims/:id', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.deleteEtimsCheck(
      tenantId,
      String(req.params.id),
      req.body?.reason,
      req.authUser!,
      req.ip
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Finance Controls: M-Pesa & Bank Statement Reconciliation
app.post('/api/finance/reconciliation/import', expensiveOpLimiter, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : req.body;
    const result = store.importReconciliationLines(tenantId, lines, req.authUser!, req.ip);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/reconciliation/auto-match', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.autoMatchReconciliation(tenantId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.patch('/api/finance/reconciliation/:id', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const line = store.updateReconciliationLine(
      tenantId,
      String(req.params.id),
      req.body,
      req.authUser!,
      req.ip
    );
    res.json({ line });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/finance/reconciliation/:id', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.deleteReconciliationLine(
      tenantId,
      String(req.params.id),
      req.body?.reason,
      req.authUser!,
      req.ip
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Finance Controls: Payroll & Statutory Deductions
app.post('/api/finance/payroll/generate', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const entries = store.generatePayrollRun(tenantId, req.body?.payPeriod, req.authUser!, req.ip);
    res.status(201).json({ entries });
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/payroll', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const entry = store.upsertPayrollEntry(tenantId, req.body, req.authUser!, req.ip);
    res.status(201).json({ entry });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/finance/payroll/:id/status', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const entry = store.updatePayrollStatus(
      tenantId,
      String(req.params.id),
      req.body?.status,
      req.authUser!,
      req.ip
    );
    res.json({ entry });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/finance/payroll/:id', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.deletePayrollEntry(
      tenantId,
      String(req.params.id),
      req.body?.reason,
      req.authUser!,
      req.ip
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/payroll/:id/reverse', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const entry = store.reversePayrollEntry(
      tenantId,
      String(req.params.id),
      req.body?.reason,
      req.authUser!,
      req.ip
    );
    res.json({ entry });
  } catch (err) {
    next(err);
  }
});

// Finance Controls: Departmental Budget Allocations
app.post('/api/finance/budgets', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const budget = store.upsertBudgetAllocation(tenantId, req.body, req.authUser!, req.ip);
    res.json({ budget });
  } catch (err) {
    next(err);
  }
});

app.patch(
  '/api/finance/budgets/approval',
  ...budgetApprovalGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      const tenantId = getTenantId(req);
    const budget = store.approveBudgetAllocation(
      tenantId,
      {
        ...(req.body || {}),
        approvedBy: req.authUser?.fullName || 'Finance Administrator',
      },
      req.authUser!,
      req.ip
    );
      res.json({ budget });
    } catch (err) {
      next(err);
    }
  }
);

// Finance Controls: Board & Procurement Approvals Sign-Off
app.post('/api/finance/approvals', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const record = store.createApprovalRecord(tenantId, req.body, req.authUser!, req.ip);
    res.status(201).json({ record });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/finance/approvals/:id', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const record = store.updateApprovalDecision(
      tenantId,
      String(req.params.id),
      req.body,
      req.authUser!,
      req.ip
    );
    res.json({ record });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/finance/approvals/:id', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const result = store.deleteApprovalRecord(
      tenantId,
      String(req.params.id),
      req.body?.reason,
      req.authUser!,
      req.ip
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/* ============================================================================
 * Finance & Accounting: Accrual Financial Statements Add-On
 * All routes reject mass-assignment keys, validate with strict Zod schemas,
 * scope strictly by getTenantId(req), and gate on tenant.accrualStatementsEnabled.
 * ============================================================================ */

const fsReadGuard = [
  requireRole('Developer', 'Super Admin', 'Admin', 'Bursar', 'Budget Approver'),
  requireModule('fees', { allowReadOnlyMutation: true }),
];
const fsWriteGuard = [
  requireRole('Developer', 'Super Admin', 'Admin', 'Bursar'),
  requireModule('fees'),
];
const fsAdminGuard = [
  requireRole('Developer', 'Super Admin', 'Admin'),
  requireModule('fees'),
];

const rejectFsMassAssignment = (
  req: AuthenticatedRequest,
  res: Response,
  extraForbidden: string[] = ['preparedBy', 'preparedByUserId', 'preparedAt', 'reopenedBy', 'locked']
): boolean => {
  const massCheck = assertNoMassAssignmentKeys(req.body, extraForbidden);
  if (!massCheck.ok) {
    res.status(400).json({ error: `Field "${massCheck.field}" cannot be supplied by the client.` });
    return true;
  }
  return false;
};

app.get('/api/finance/statements', ...fsReadGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    res.json(store.getFinancialStatementsBundle(tenantId));
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/statements/seed-sample', ...fsAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      res.status(403).json({ error: 'Sample data seeding is disabled in production.' });
      return;
    }
    const tenantId = getTenantId(req);
    store.seedSampleFinancialStatementsForTenant(tenantId);
    res.json(store.getFinancialStatementsBundle(tenantId));
  } catch (err) {
    next(err);
  }
});

app.put('/api/finance/statements/settings', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsSettingsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings payload.' });
      return;
    }
    const tenantId = getTenantId(req);
    const tenant = store.updateFsSettings(tenantId, parsed.data, req.authUser!, req.ip);
    res.json({ fsBackupOverdueDays: tenant.fsBackupOverdueDays ?? 14 });
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/statements/years', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsFinancialYearSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid financial year payload.' });
      return;
    }
    const tenantId = getTenantId(req);
    const financialYear = store.upsertFsFinancialYear(tenantId, parsed.data, req.authUser!, req.ip);
    res.status(parsed.data.id ? 200 : 201).json({ financialYear });
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/statements/funds', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsFundAccountSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid fund account payload.' });
      return;
    }
    const tenantId = getTenantId(req);
    const fundAccount = store.upsertFsFundAccount(tenantId, parsed.data, req.authUser!, req.ip);
    res.status(parsed.data.id ? 200 : 201).json({ fundAccount });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/finance/statements/funds/:id', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    res.json(store.deleteFsFundAccount(tenantId, String(req.params.id), req.authUser!, req.ip));
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/statements/trial-balance', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsTrialBalanceLineSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid trial balance line payload.' });
      return;
    }
    const tenantId = getTenantId(req);
    const line = store.upsertFsTrialBalanceLine(tenantId, parsed.data, req.authUser!, req.ip);
    res.status(parsed.data.id ? 200 : 201).json({ line });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/finance/statements/trial-balance/:id', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    res.json(store.deleteFsTrialBalanceLine(tenantId, String(req.params.id), req.authUser!, req.ip));
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/finance/statements/trial-balance/import',
  expensiveOpLimiter,
  ...fsWriteGuard,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (rejectFsMassAssignment(req, res)) return;
      const parsed = fsImportTrialBalanceSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid import payload.' });
        return;
      }
      const tenantId = getTenantId(req);
      const bundle = store.getFinancialStatementsBundle(tenantId);
      const fy = bundle.financialYears.find((y) => y.id === parsed.data.financialYearId);
      if (!fy) {
        res.status(404).json({ error: 'Financial year not found for this school.' });
        return;
      }

      let rawRows: Array<Record<string, unknown>> = [];
      try {
        if (parsed.data.fileBase64) {
          rawRows = await parseBase64XlsxWithLimits(parsed.data.fileBase64, {
            headerHints: ['description', 'debit', 'credit', 'category', 'fund', 'account'],
          });
        } else if (parsed.data.csvText) {
          rawRows = parseCsvTextWithLimits(parsed.data.csvText);
        }
      } catch (err) {
        if (err instanceof ExcelSecurityError) {
          res.status(err.statusCode).json({ error: err.message, code: err.code });
          return;
        }
        throw err;
      }

      const map = parsed.data.columnMap || {};
      const pick = (row: Record<string, unknown>, field: string, aliases: string[]): unknown => {
        const mappedCol = map[field];
        if (mappedCol && mappedCol in row) return row[mappedCol];
        const lowerKeys = new Map(Object.keys(row).map((k) => [k.trim().toLowerCase(), k]));
        for (const alias of aliases) {
          const found = lowerKeys.get(alias.toLowerCase());
          if (found) return row[found];
        }
        return undefined;
      };

      const toMinor = (val: unknown): number => {
        if (val === undefined || val === null || String(val).trim() === '') return 0;
        const clean = String(val).replace(/,/g, '').trim();
        const num = Number(clean);
        if (!Number.isFinite(num)) return NaN;
        return Math.round(num * 100);
      };

      const errors: Array<{ rowNumber: number; field: string; message: string }> = [];
      const validRows: Array<{
        rowNumber: number;
        fundAccountId: string;
        fundName: string;
        accountCode: string;
        description: string;
        noteRef: string;
        category: ReturnType<typeof fsAccountCategorySchema.parse>;
        originalBudget: number;
        debit: number;
        credit: number;
        capitationPct: number;
        commitment: number;
        comparativeAmount: number;
        importKey: string;
      }> = [];

      const defaultFund =
        bundle.fundAccounts.find((f) => f.id === parsed.data.defaultFundAccountId) ||
        bundle.fundAccounts[0];

      rawRows.forEach((raw, idx) => {
        const rowNumber = idx + 2;
        const desc = String(pick(raw, 'description', ['description', 'account', 'account name', 'item']) ?? '').trim();
        const code = String(pick(raw, 'accountCode', ['accountcode', 'account_code', 'code', 'account code']) ?? '').trim();
        const noteRef = String(pick(raw, 'noteRef', ['noteref', 'note_ref', 'note', 'note ref']) ?? '').trim();
        const fundRaw = String(pick(raw, 'fund', ['fund', 'fundaccount', 'fund_account', 'fund account', 'fundcode']) ?? '').trim();
        const catRaw = String(pick(raw, 'category', ['category', 'type', 'class']) ?? '').trim().toLowerCase().replace(/\s+/g, '_');

        const matchedFund =
          (fundRaw
            ? bundle.fundAccounts.find(
                (f) =>
                  f.id === fundRaw ||
                  f.code.toLowerCase() === fundRaw.toLowerCase() ||
                  f.name.toLowerCase() === fundRaw.toLowerCase()
              )
            : undefined) || defaultFund;

        if (!matchedFund) {
          errors.push({ rowNumber, field: 'fund', message: `Unknown fund account "${fundRaw || '(blank)'}".` });
          return;
        }
        if (desc.length < 2) {
          errors.push({ rowNumber, field: 'description', message: 'Description must be at least 2 characters.' });
          return;
        }
        const catParsed = fsAccountCategorySchema.safeParse(catRaw || 'expense');
        if (!catParsed.success) {
          errors.push({ rowNumber, field: 'category', message: `Invalid category "${catRaw}".` });
          return;
        }

        const debit = toMinor(pick(raw, 'debit', ['debit', 'dr', 'debit amount']));
        const credit = toMinor(pick(raw, 'credit', ['credit', 'cr', 'credit amount']));
        const originalBudget = toMinor(pick(raw, 'originalBudget', ['originalbudget', 'original_budget', 'budget', 'original budget']));
        const commitment = toMinor(pick(raw, 'commitment', ['commitment', 'commitments']));
        const comparativeAmount = toMinor(pick(raw, 'comparativeAmount', ['comparativeamount', 'comparative_amount', 'comparative', 'prior year']));
        const capRaw = Number(pick(raw, 'capitationPct', ['capitationpct', 'capitation_pct', 'capitation %', 'capitation']) ?? 0);
        const capitationPct = Number.isFinite(capRaw) ? Math.max(0, Math.min(100, capRaw)) : 0;

        if ([debit, credit, originalBudget, commitment, comparativeAmount].some((n) => Number.isNaN(n))) {
          errors.push({ rowNumber, field: 'amount', message: 'One or more numeric columns contain invalid numbers.' });
          return;
        }
        if (debit < 0 || credit < 0 || originalBudget < 0 || commitment < 0) {
          errors.push({ rowNumber, field: 'amount', message: 'Debit, credit, budget, and commitment cannot be negative.' });
          return;
        }

        const rawKey = String(pick(raw, 'importKey', ['importkey', 'import_key', 'key']) ?? '').trim();
        const importKey = (rawKey || `${fy.id}::${matchedFund.code}::${code}::${desc}`).toLowerCase();

        validRows.push({
          rowNumber,
          fundAccountId: matchedFund.id,
          fundName: matchedFund.name,
          accountCode: code,
          description: desc,
          noteRef,
          category: catParsed.data,
          originalBudget,
          debit,
          credit,
          capitationPct,
          commitment,
          comparativeAmount,
          importKey,
        });
      });

      if (parsed.data.mode === 'preview') {
        res.json({
          mode: 'preview',
          totalRows: rawRows.length,
          validCount: validRows.length,
          errorCount: errors.length,
          errors,
          preview: validRows,
        });
        return;
      }

      if (errors.length > 0 && validRows.length === 0) {
        res.status(400).json({
          error: 'No valid rows found to import.',
          totalRows: rawRows.length,
          validCount: 0,
          errorCount: errors.length,
          errors,
        });
        return;
      }

      const result = store.commitFsTrialBalanceImport(
        tenantId,
        fy.id,
        validRows.map(({ rowNumber: _r, fundName: _f, ...rest }) => rest),
        req.authUser!,
        req.ip
      );
      res.status(200).json({
        mode: 'commit',
        totalRows: rawRows.length,
        validCount: validRows.length,
        errorCount: errors.length,
        errors,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  }
);

// Trackers: Depreciation, Fee Arrears (+ Sync from Fees), Other Payables, Accruals, Inventory, Notes
app.post('/api/finance/statements/depreciation', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsDepreciationItemSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid depreciation payload.' });
      return;
    }
    const item = store.upsertFsDepreciationItem(getTenantId(req), parsed.data, req.authUser!, req.ip);
    res.status(parsed.data.id ? 200 : 201).json({ item });
  } catch (err) {
    next(err);
  }
});
app.delete('/api/finance/statements/depreciation/:id', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    res.json(store.deleteFsDepreciationItem(getTenantId(req), String(req.params.id), req.authUser!, req.ip));
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/statements/arrears', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsFeeArrearsItemSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid fee arrears payload.' });
      return;
    }
    const item = store.upsertFsFeeArrearsItem(
      getTenantId(req),
      { ...parsed.data, source: 'manual' },
      req.authUser!,
      req.ip
    );
    res.status(parsed.data.id ? 200 : 201).json({ item });
  } catch (err) {
    next(err);
  }
});
app.post('/api/finance/statements/arrears/sync', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const financialYearId = String(req.body?.financialYearId || '').trim();
    if (!financialYearId) {
      res.status(400).json({ error: 'financialYearId is required.' });
      return;
    }
    res.json(store.syncFsFeeArrearsFromInvoices(getTenantId(req), financialYearId, req.authUser!, req.ip));
  } catch (err) {
    next(err);
  }
});
app.delete('/api/finance/statements/arrears/:id', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    res.json(store.deleteFsFeeArrearsItem(getTenantId(req), String(req.params.id), req.authUser!, req.ip));
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/statements/payables', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsOtherPayableItemSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payable payload.' });
      return;
    }
    const item = store.upsertFsOtherPayableItem(getTenantId(req), parsed.data, req.authUser!, req.ip);
    res.status(parsed.data.id ? 200 : 201).json({ item });
  } catch (err) {
    next(err);
  }
});
app.delete('/api/finance/statements/payables/:id', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    res.json(store.deleteFsOtherPayableItem(getTenantId(req), String(req.params.id), req.authUser!, req.ip));
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/statements/accruals', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsAccrualItemSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid accrual payload.' });
      return;
    }
    const item = store.upsertFsAccrualItem(getTenantId(req), parsed.data, req.authUser!, req.ip);
    res.status(parsed.data.id ? 200 : 201).json({ item });
  } catch (err) {
    next(err);
  }
});
app.delete('/api/finance/statements/accruals/:id', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    res.json(store.deleteFsAccrualItem(getTenantId(req), String(req.params.id), req.authUser!, req.ip));
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/statements/inventory', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsInventoryItemSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid inventory payload.' });
      return;
    }
    const item = store.upsertFsInventoryItem(getTenantId(req), parsed.data, req.authUser!, req.ip);
    res.status(parsed.data.id ? 200 : 201).json({ item });
  } catch (err) {
    next(err);
  }
});
app.delete('/api/finance/statements/inventory/:id', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    res.json(store.deleteFsInventoryItem(getTenantId(req), String(req.params.id), req.authUser!, req.ip));
  } catch (err) {
    next(err);
  }
});

app.post('/api/finance/statements/notes', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsNoteItemSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid note payload.' });
      return;
    }
    const item = store.upsertFsNoteItem(getTenantId(req), parsed.data, req.authUser!, req.ip);
    res.status(parsed.data.id ? 200 : 201).json({ item });
  } catch (err) {
    next(err);
  }
});
app.delete('/api/finance/statements/notes/:id', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    res.json(store.deleteFsNoteItem(getTenantId(req), String(req.params.id), req.authUser!, req.ip));
  } catch (err) {
    next(err);
  }
});

// Approval Workflow: Bursar prepares -> Budget Approver/Admin approves & locks -> Admin reopens with reason
app.post('/api/finance/statements/approvals/prepare', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsApprovalPrepareSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid prepare payload.' });
      return;
    }
    const approval = store.prepareFsApproval(
      getTenantId(req),
      parsed.data.financialYearId,
      parsed.data.remarks,
      req.authUser!,
      req.ip
    );
    res.json({ approval });
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/finance/statements/approvals/approve',
  ...fsReadGuard,
  (req: AuthenticatedRequest, res, next) => {
    try {
      if (rejectFsMassAssignment(req, res)) return;
      const parsed = fsApprovalApproveSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid approval payload.' });
        return;
      }
      const approval = store.approveFsStatements(
        getTenantId(req),
        parsed.data.financialYearId,
        parsed.data.remarks,
        req.authUser!,
        req.ip
      );
      res.json({ approval });
    } catch (err) {
      next(err);
    }
  }
);

app.post('/api/finance/statements/approvals/reopen', ...fsAdminGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    if (rejectFsMassAssignment(req, res)) return;
    const parsed = fsApprovalReopenSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reopen payload.' });
      return;
    }
    const approval = store.reopenFsStatements(
      getTenantId(req),
      parsed.data.financialYearId,
      parsed.data.reason,
      req.authUser!,
      req.ip
    );
    res.json({ approval });
  } catch (err) {
    next(err);
  }
});

app.get('/api/finance/statements/backup', ...fsWriteGuard, (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const backup = store.exportFsTenantBackup(tenantId, req.authUser!, req.ip);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="financial-statements-backup-${tenantId}-${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.json(backup);
  } catch (err) {
    next(err);
  }
});

// Communications & Notifications
const communicationsGuard = [
  requireRole(
    'Developer',
    'Super Admin',
    'Admin',
    'Registrar',
    'Teacher',
    'Bursar',
    'Budget Approver'
  ),
  requireModule('communications'),
];
app.use('/api/communications', ...communicationsGuard);

app.post('/api/communications/announcements', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const announcement = store.createAnnouncement(tenantId, req.body);
    res.status(201).json({ announcement });
  } catch (err) {
    next(err);
  }
});

app.post('/api/communications/messages', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const message = store.createMessage(tenantId, req.body);
    res.status(201).json({ message });
  } catch (err) {
    next(err);
  }
});

app.post('/api/communications/whatsapp-log', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const record = store.logWhatsAppDispatch(tenantId, req.body);
    res.status(201).json({ record });
  } catch (err) {
    next(err);
  }
});

app.post('/api/notifications/read', (req: AuthenticatedRequest, res, next) => {
  try {
    const tenantId = getTenantId(req);
    const notificationId = typeof req.body?.notificationId === 'string' ? req.body.notificationId : undefined;
    store.markNotificationsRead(tenantId, notificationId);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Error Handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ConflictError) {
    res.status(err.statusCode).json({
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
      ...(err.meta || {}),
    });
    return;
  }
  if (
    err instanceof SmsNotConfiguredError ||
    err instanceof EmailNotConfiguredError ||
    err instanceof TurnstileNotConfiguredError
  ) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof FileSecurityError || err instanceof ExcelSecurityError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  const bodyErr = err as { type?: string; status?: number; statusCode?: number };
  if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413) {
    res.status(413).json({ error: 'Request payload is too large.', code: 'PAYLOAD_TOO_LARGE' });
    return;
  }
  if (bodyErr?.type === 'entity.parse.failed' || (err instanceof SyntaxError && bodyErr?.status === 400)) {
    res.status(400).json({ error: 'Invalid JSON request body.', code: 'INVALID_JSON' });
    return;
  }
  const message = IS_PROD ? 'Internal server error' : err instanceof Error ? err.message : 'Internal server error';
  console.error('API Error:', err);
  res.status(500).json({ error: message });
});

// Vite / Static Frontend Serving
async function attachFrontend() {
  const distPath = path.resolve(process.cwd(), 'dist');
  if (IS_PROD && fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const missingSecrets = IS_PROD ? getMissingProductionSecuritySecrets() : [];
  if (missingSecrets.length > 0) {
    console.warn(
      `[elimuNest] WARNING: Production server started in degraded mode (missing ${missingSecrets.join(', ')}). API auth/workspace endpoints will return 503 SERVER_MISCONFIGURED until configured.`
    );
  }

  // Keep-alive longer than common reverse-proxy timeouts (60s) to prevent intermittent socket resets
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.on('error', (err) => {
    console.error('[elimuNest] HTTP server error:', err);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`elimuNest SaaS server running on http://0.0.0.0:${PORT}`);
  });
}

if (!IS_VERCEL && !IS_TEST) {
  process.on('unhandledRejection', (reason) => {
    console.error('[elimuNest] Unhandled promise rejection:', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[elimuNest] Uncaught exception:', err);
  });

  const handleShutdown = (signal: string) => {
    console.log(`[elimuNest] Received ${signal}, shutting down gracefully...`);
    void store.flushRemotePersist().finally(() => {
      httpServer.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5000).unref();
    });
  };
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));

  attachFrontend();
}

export { app, httpServer, wss, store };
// Used by the Vercel serverless function entry.
export default app;
