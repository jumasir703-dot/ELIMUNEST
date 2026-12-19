import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export interface SensitiveDatabaseStateShape {
  students?: Array<{
    dateOfBirth?: string;
    upi?: string;
    guardianName?: string;
    guardianPhone?: string;
    guardianEmail?: string;
  }>;
  tenants?: Array<{
    teachers?: Array<{ email?: string; phone?: string }>;
    nonTeachingStaff?: Array<{ email?: string; phone?: string }>;
  }>;
  payrollEntries?: Array<{ staffName?: string; designation?: string }>;
  mpesaTransactions?: Array<{ msisdn?: string }>;
}

const ENC_PREFIX = 'enc:v1:';
const MIN_KEY_MATERIAL_LEN = 32;

interface DerivedKey {
  keyId: string;
  key: Buffer;
}

function deriveAes256Key(rawSecret: string): DerivedKey | null {
  const clean = (rawSecret || '').trim();
  if (!clean) return null;

  let keyBuf: Buffer;
  if (/^[0-9a-f]{64}$/i.test(clean)) {
    keyBuf = Buffer.from(clean, 'hex');
  } else {
    const maybeB64 = Buffer.from(clean, 'base64');
    if (maybeB64.length === 32 && clean.endsWith('=')) {
      keyBuf = maybeB64;
    } else if (clean.length >= MIN_KEY_MATERIAL_LEN) {
      keyBuf = createHash('sha256').update(clean, 'utf8').digest();
    } else {
      return null;
    }
  }

  const keyId = createHash('sha256').update(keyBuf).digest('hex').slice(0, 8);
  return { keyId, key: keyBuf };
}

export function isFieldEncryptionConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return deriveAes256Key(env.FIELD_ENCRYPTION_KEY || '') !== null;
}

/**
 * Fail-closed guard: in production, FIELD_ENCRYPTION_KEY MUST be explicitly set
 * (>= 32 chars or 64-char hex 256-bit key) so learner/staff/payroll PII is never stored in plaintext.
 * Enforced at storage/request boundaries rather than module import time so the
 * HTTP server can bind its port and respond to health checks if secrets are pending.
 */
export function assertProductionEncryptionKey(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'production' && !isFieldEncryptionConfigured(env)) {
    throw new Error(
      '[elimuNest] FATAL: FIELD_ENCRYPTION_KEY must be configured (64-char hex or >= 32 characters) when NODE_ENV=production. Refusing to start without at-rest PII encryption.'
    );
  }
}

function getPrimaryAndPreviousKeys(env: NodeJS.ProcessEnv = process.env): {
  primary: DerivedKey | null;
  allByKeyId: Map<string, Buffer>;
  orderedKeys: Buffer[];
} {
  const primary = deriveAes256Key(env.FIELD_ENCRYPTION_KEY || '');
  const previousRaw = (env.FIELD_ENCRYPTION_PREVIOUS_KEYS || '')
    .split(',')
    .map((k) => deriveAes256Key(k))
    .filter((k): k is DerivedKey => k !== null);

  const allByKeyId = new Map<string, Buffer>();
  const orderedKeys: Buffer[] = [];
  if (primary) {
    allByKeyId.set(primary.keyId, primary.key);
    orderedKeys.push(primary.key);
  }
  for (const prev of previousRaw) {
    if (!allByKeyId.has(prev.keyId)) {
      allByKeyId.set(prev.keyId, prev.key);
    }
    orderedKeys.push(prev.key);
  }
  return { primary, allByKeyId, orderedKeys };
}

export function isEncryptedFieldValue(val: unknown): val is string {
  return typeof val === 'string' && val.startsWith(ENC_PREFIX);
}

export function encryptFieldValue(
  plaintext: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  if (typeof plaintext !== 'string' || plaintext.length === 0) return plaintext;
  if (plaintext.startsWith(ENC_PREFIX)) return plaintext;

  const { primary } = getPrimaryAndPreviousKeys(env);
  if (!primary) {
    if (env.NODE_ENV === 'production') {
      throw new Error(
        '[elimuNest] FATAL: FIELD_ENCRYPTION_KEY is required in production to encrypt PII fields.'
      );
    }
    return plaintext;
  }

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', primary.key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENC_PREFIX}${primary.keyId}:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptFieldValue(
  stored: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  if (typeof stored !== 'string' || !stored.startsWith(ENC_PREFIX)) {
    return stored;
  }

  const payload = stored.slice(ENC_PREFIX.length);
  const parts = payload.split(':');
  if (parts.length !== 4) {
    throw new Error('Corrupted encrypted field envelope.');
  }
  const [keyId, ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const data = Buffer.from(cipherB64, 'base64');

  const { allByKeyId, orderedKeys } = getPrimaryAndPreviousKeys(env);
  if (orderedKeys.length === 0) {
    throw new Error(
      'Encrypted field encountered in database but FIELD_ENCRYPTION_KEY is not configured.'
    );
  }

  const candidateKeys: Buffer[] = [];
  const exact = allByKeyId.get(keyId);
  if (exact) candidateKeys.push(exact);
  for (const fallback of orderedKeys) {
    if (fallback !== exact) candidateKeys.push(fallback);
  }

  for (const candidate of candidateKeys) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', candidate, iv);
      decipher.setAuthTag(tag);
      const out = Buffer.concat([decipher.update(data), decipher.final()]);
      return out.toString('utf8');
    } catch {
      // Try next rotation key
    }
  }

  throw new Error('Unable to decrypt protected database field with configured encryption keys.');
}

function transformDatabasePiiFields<T extends SensitiveDatabaseStateShape>(
  state: T,
  mode: 'encrypt' | 'decrypt',
  env: NodeJS.ProcessEnv = process.env,
  options?: { inPlace?: boolean }
): T {
  const fn = mode === 'encrypt' ? encryptFieldValue : decryptFieldValue;
  const inPlace = Boolean(options?.inPlace);
  const target: T = inPlace ? state : { ...state };

  if (Array.isArray(state.students)) {
    const out = inPlace ? state.students : new Array(state.students.length);
    for (let i = 0; i < state.students.length; i += 1) {
      const src = state.students[i];
      if (!src) {
        out[i] = src;
        continue;
      }
      const s = inPlace ? src : { ...src };
      if (s.dateOfBirth) s.dateOfBirth = fn(s.dateOfBirth, env);
      if (s.upi) s.upi = fn(s.upi, env);
      if (s.guardianName) s.guardianName = fn(s.guardianName, env);
      if (s.guardianPhone) s.guardianPhone = fn(s.guardianPhone, env);
      if (s.guardianEmail) s.guardianEmail = fn(s.guardianEmail, env);
      out[i] = s;
    }
    target.students = out;
  }

  if (Array.isArray(state.tenants)) {
    const outTenants = inPlace ? state.tenants : new Array(state.tenants.length);
    for (let i = 0; i < state.tenants.length; i += 1) {
      const srcT = state.tenants[i];
      if (!srcT) {
        outTenants[i] = srcT;
        continue;
      }
      const t = inPlace ? srcT : { ...srcT };
      if (Array.isArray(srcT.teachers)) {
        const outTc = inPlace ? srcT.teachers : new Array(srcT.teachers.length);
        for (let j = 0; j < srcT.teachers.length; j += 1) {
          const srcTc = srcT.teachers[j];
          if (!srcTc) {
            outTc[j] = srcTc;
            continue;
          }
          const tc = inPlace ? srcTc : { ...srcTc };
          if (tc.email) tc.email = fn(tc.email, env);
          if (tc.phone) tc.phone = fn(tc.phone, env);
          outTc[j] = tc;
        }
        t.teachers = outTc;
      }
      if (Array.isArray(srcT.nonTeachingStaff)) {
        const outNts = inPlace ? srcT.nonTeachingStaff : new Array(srcT.nonTeachingStaff.length);
        for (let j = 0; j < srcT.nonTeachingStaff.length; j += 1) {
          const srcNts = srcT.nonTeachingStaff[j];
          if (!srcNts) {
            outNts[j] = srcNts;
            continue;
          }
          const nts = inPlace ? srcNts : { ...srcNts };
          if (nts.email) nts.email = fn(nts.email, env);
          if (nts.phone) nts.phone = fn(nts.phone, env);
          outNts[j] = nts;
        }
        t.nonTeachingStaff = outNts;
      }
      outTenants[i] = t;
    }
    target.tenants = outTenants;
  }

  if (Array.isArray(state.payrollEntries)) {
    const out = inPlace ? state.payrollEntries : new Array(state.payrollEntries.length);
    for (let i = 0; i < state.payrollEntries.length; i += 1) {
      const src = state.payrollEntries[i];
      if (!src) {
        out[i] = src;
        continue;
      }
      const p = inPlace ? src : { ...src };
      if (p.staffName) p.staffName = fn(p.staffName, env);
      if (p.designation) p.designation = fn(p.designation, env);
      out[i] = p;
    }
    target.payrollEntries = out;
  }

  if (Array.isArray(state.mpesaTransactions)) {
    const out = inPlace ? state.mpesaTransactions : new Array(state.mpesaTransactions.length);
    for (let i = 0; i < state.mpesaTransactions.length; i += 1) {
      const src = state.mpesaTransactions[i];
      if (!src) {
        out[i] = src;
        continue;
      }
      const m = inPlace ? src : { ...src };
      if (m.msisdn) m.msisdn = fn(m.msisdn, env);
      out[i] = m;
    }
    target.mpesaTransactions = out;
  }

  return target;
}

export function encryptSensitiveStateForStorage<T extends SensitiveDatabaseStateShape>(
  state: T,
  env: NodeJS.ProcessEnv = process.env
): T {
  if (!isFieldEncryptionConfigured(env)) {
    if (env.NODE_ENV === 'production') {
      assertProductionEncryptionKey(env);
    }
    return state;
  }
  return transformDatabasePiiFields(state, 'encrypt', env);
}

export function decryptSensitiveStateFromStorage<T extends SensitiveDatabaseStateShape>(
  state: T,
  env: NodeJS.ProcessEnv = process.env,
  options?: { inPlace?: boolean }
): T {
  return transformDatabasePiiFields(state, 'decrypt', env, options);
}
