# Security Summary

- **Fix 1 — Unauthenticated Tenant Self-Registration (`/api/auth/register-tenant`)**:
  - Forced new self-registered tenants onto `status: 'Pending'` and `tier: 'Basic'` (lowest tier); never returns an auth token on registration.
  - Enforced Zod input validation (`registerTenantBodySchema`), institutional email domain validation, IP-based distributed rate limiting (`registerTenantLimiter`), fail-closed Cloudflare Turnstile CAPTCHA verification (`server/lib/turnstile.ts`), and single-use expiring email verification (`POST /api/auth/register-tenant/verify` via `server/lib/email.ts`) so the admin sets their own password only after verifying their inbox and waits for Developer approval (`POST /api/dev/tenants/:id/approve` / bulk suspension via `GET /api/dev/tenants/self-registered` and `POST /api/dev/tenants/bulk-suspend`).
- **Fix 2 — Hardcoded Passwords & Production Seed/Snapshot Isolation**:
  - Removed hardcoded demo credentials from server code; dev seeding only runs when `NODE_ENV === 'development' || NODE_ENV === 'test'`, and both `seedDatabase` and bundled snapshot loading throw immediately when invoked in `NODE_ENV=production`.
  - Added `mustChangePassword` enforcement across password logins, WebSockets, and API middleware (`403 PASSWORD_CHANGE_REQUIRED` until rotated), one-time migration flagging legacy snapshot/weak accounts with `mustChangePassword: true` and invalidating prior tokens, and a fail-closed first-run admin bootstrap (`FIRST_RUN_SETUP_TOKEN` via `POST /api/auth/setup-admin`).
- **Fix 3 — Session Security, CSRF, Mandatory Signing Secret, & Scoped Dev Tokens**:
  - Migrated auth sessions off `localStorage` into `HttpOnly`, `SameSite=Lax` (and `Secure` in production) cookies with matching double-submit CSRF protection (`x-csrf-token` + `elimunest_csrf` cookie + `Origin`/`Referer` checks).
  - Enforced startup fail-closed guard (`assertProductionSessionSecret`) requiring `AUTH_SESSION_SECRET` (`>= 32` chars) with zero ephemeral fallbacks in production, plus persistent server-side session revocation (`POST /api/auth/logout`, `POST /api/auth/logout-all`, and WebSocket cookie handshake).
  - Developer API tokens are generated on demand, stored only as SHA-256 hashes with scopes and expiry, validated timing-safely, and revocable.
- **Fix 4 — Private Magic-Byte Uploads & Safe Bounded Spreadsheet Parsing (`exceljs`)**:
  - Replaced the vulnerable `xlsx` dependency with bounded `exceljs` (`server/lib/excelSecurity.ts` & `src/lib/excelClient.ts`) enforcing max file size, row count, and column count, plus strict CSV fallback limits.
  - Expense voucher uploads (`server/lib/fileSecurity.ts`) verify magic bytes (PNG, JPEG, PDF only), reject SVG/HTML and spoofed extensions/MIME types, randomize UUID filenames in private `.data/uploads`, and serve files exclusively via authenticated, short-lived HMAC-signed URLs (`GET /api/files/signed/:token`) with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, and `Content-Security-Policy: default-src 'none'; sandbox`.
- **Fix 5 — Role Field Allowlists, Distributed Rate Limiting, Fail-Closed M-Pesa Webhook, AES-256-GCM PII Encryption & Edge Headers**:
  - Server-side field allowlists (`server/lib/roleAllowlists.ts` + `server/store.ts`) strip `payrollEntries`, `nonTeachingStaff`, colleague contact info, billing history, and `mpesaConfig` secrets from lower roles (`Budget Approver`, `Registrar`, `Teacher`, `Parent`, `Student`).
  - Replaced in-memory rate limits with Upstash/Vercel KV REST pipeline-backed distributed rate limiting (`server/lib/rateLimit.ts`) across login, registration, password reset, initial setup, parent linking, webhooks, and expensive solver/import/export endpoints.
  - Hardened `POST /api/mpesa/c2b-callback/:tenantSecret` to fail closed (`503`) in production if `MPESA_ALLOWED_IPS` is unset, enforce IP allowlist (`403`), validate payloads with `mpesaC2bCallbackSchema`, enforce strict Paybill `BusinessShortCode` match, prevent `TransID` replay, and mask stored `msisdn`.
  - Added AES-256-GCM field-level at-rest encryption (`server/lib/fieldCrypto.ts`) with fail-closed production guard (`FIELD_ENCRYPTION_KEY`) and key-rotation support (`FIELD_ENCRYPTION_PREVIOUS_KEYS`) covering learner DOB/UPI/guardian contact, teacher/non-teaching staff emails & phones, payroll staff names/designations, and M-Pesa MSISDNs.
  - Added mass-assignment blocking (`assertNoMassAssignmentKeys` + strict Zod schemas in `server/lib/validationSchemas.ts`), server-enforced `approvedBy` on `/api/finance/budgets/approval`, trusted-proxy-only `X-Forwarded-Host` CORS checks, strict CSP/HSTS/Referrer/Permissions headers (`server.ts`, `vercel.json`, `scripts/build-vercel.mjs`, `public/_headers`), `Cache-Control: no-store` on private APIs, and `NetworkOnly` `/api/*` bypass in `public/sw.js`.

## PoC Verification

All 23 automated Vitest test suites (93 tests total, covering Phases 1–6 plus all 5 dedicated security test suites) were executed after the final code changes and passed:

- `npx vitest run tests/security-fix5-hardening.test.ts` — **5/5 passed**:
  - Verified `Budget Approver`, `Registrar`, and `Teacher` receive `[]` for `payrollEntries` and `nonTeachingStaff`, empty `email`/`phone` on other teachers, and no `mpesaConfig` secrets.
  - Verified shared KV pipeline rate limiting across two simulated instances triggers `429` + `Retry-After`, and `/api/auth/login` + `/api/auth/forgot-password/request` enforce `429`.
  - Verified M-Pesa webhook returns `503 MPESA_IPS_NOT_CONFIGURED` in production without `MPESA_ALLOWED_IPS`, returns `403` for non-allowlisted IPs or mismatched `BusinessShortCode`, returns `400` on negative amounts, and masks stored `msisdn`.
  - Verified `assertProductionEncryptionKey` fails closed without `FIELD_ENCRYPTION_KEY`, `encryptSensitiveStateForStorage` replaces plaintext PII with `enc:v1:` AES-256-GCM envelopes, and `FIELD_ENCRYPTION_PREVIOUS_KEYS` supports seamless key rotation.
  - Verified mass-assignment rejection (`isAdmin: true`, `tenantId`, `voided: true`), budget approver identity spoofing resistance, forged CORS `X-Forwarded-Host` rejection (`403`), security response headers, and `sw.js` `/api/*` `NetworkOnly` bypass.
- `npx vitest run` — **23/23 test files passed (93/93 tests passed)** including `security-fix1-tenant-registration.test.ts`, `security-fix2-bootstrap-seeds.test.ts`, `security-fix3-sessions-csrf.test.ts`, `security-fix4-uploads-excel.test.ts`, `security-fix5-hardening.test.ts`, and `phase1`–`phase6` functional suites.
- `npm run lint` (`tsc --noEmit`) & `npm run build` (`vite build`) — verified cleanly via `compile_applet` and `lint_applet`.
