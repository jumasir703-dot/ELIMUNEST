import fs from 'node:fs';
import path from 'node:path';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { getSessionSigningSecret } from '../middleware/adminAuth.ts';

export class FileSecurityError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = 'FILE_SECURITY_ERROR') {
    super(message);
    this.name = 'FileSecurityError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export type AllowedUploadMimeType = 'image/png' | 'image/jpeg' | 'application/pdf';

export const ALLOWED_ATTACHMENT_MIME_TYPES: readonly AllowedUploadMimeType[] = [
  'image/png',
  'image/jpeg',
  'application/pdf',
];

export const ALLOWED_LOGO_MIME_TYPES: readonly AllowedUploadMimeType[] = [
  'image/png',
  'image/jpeg',
];

export const MAX_ATTACHMENT_BYTES = 2_500_000; // 2.5 MB binary
export const MAX_LOGO_BYTES = 2_000_000; // 2 MB binary

const SAFE_TENANT_ID_RE = /^[a-zA-Z0-9_-]{2,64}$/;
const STORAGE_KEY_RE = /^([a-zA-Z0-9_-]{2,64})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg|pdf)$/i;
const DATA_URI_BASE64_RE = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)?;base64,([A-Za-z0-9+/=\r\n]+)$/i;

const DISALLOWED_EXTENSION_RE = /\.(svg|svgz|html?|xhtml|xml|js|mjs|cjs|ts|php|phtml|jsp|asp|aspx|exe|dll|bat|cmd|sh|ps1|webp|gif|bmp|tiff?|doc|docx|xls|xlsx|csv)$/i;
const SAFE_EXTENSION_BY_MIME: Record<AllowedUploadMimeType, Set<string>> = {
  'image/png': new Set(['png']),
  'image/jpeg': new Set(['jpg', 'jpeg']),
  'application/pdf': new Set(['pdf']),
};

export interface DetectedMagicFile {
  mimeType: AllowedUploadMimeType;
  ext: 'png' | 'jpg' | 'pdf';
}

export interface SignedFileTokenPayload {
  v: 1;
  storageKey: string;
  tenantId: string;
  fileName: string;
  mimeType: AllowedUploadMimeType;
  exp: number;
}

export function resolvePrivateUploadsRoot(): string {
  const baseDataDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : process.env.VERCEL
    ? '/tmp/elimunest-data'
    : path.resolve(process.cwd(), 'data');
  return path.join(baseDataDir, 'private-uploads');
}

function resolveKvRestConfig(): { url: string; token: string } | null {
  const url = (
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const token = (
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    ''
  ).trim();
  return url && token ? { url, token } : null;
}

function kvFileKey(storageKey: string): string {
  return `elimunest:file:v1:${storageKey}`;
}

export function sanitizeDisplayFileName(raw: string, fallbackExt: 'png' | 'jpg' | 'pdf'): string {
  const base = path.posix
    .basename((raw || '').replace(/\\/g, '/'))
    .replace(/[\u0000-\u001F\u007F"';/\\<>|:*?]/g, '_')
    .trim();
  const cleanBase = base || `document.${fallbackExt}`;
  return cleanBase.slice(0, 140);
}

/**
 * Strictly identifies PNG, JPEG, or PDF exclusively from binary magic bytes.
 * Never trusts file extensions or client-supplied Content-Type headers.
 */
export function detectAllowedFileMagicBytes(buffer: Buffer): DetectedMagicFile | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  // Reject any text/XML/SVG/HTML header before or regardless of extension
  const headText = buffer.subarray(0, Math.min(512, buffer.length)).toString('utf8').trimStart();
  if (
    /^<(?:!doctype|html|svg|\?xml|script|iframe|object|embed)\b/i.test(headText) ||
    /<svg\b/i.test(headText) ||
    /<script\b/i.test(headText)
  ) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }

  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }

  // PDF: %PDF- (25 50 44 46 2D)
  if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return { mimeType: 'application/pdf', ext: 'pdf' };
  }

  return null;
}

export function decodeBase64DataUrl(
  rawDataUrl: string,
  maxBytes: number
): { buffer: Buffer; declaredMime: string } {
  if (typeof rawDataUrl !== 'string') {
    throw new FileSecurityError('Uploaded file must be a valid base64 data URI.', 400);
  }
  const trimmed = rawDataUrl.trim();
  if (!trimmed.startsWith('data:')) {
    throw new FileSecurityError('Uploaded file must use a base64 data URI.', 400);
  }
  if (/^data:image\/svg\+xml/i.test(trimmed) || /^data:text\/html/i.test(trimmed)) {
    throw new FileSecurityError(
      'SVG and HTML files are rejected for security reasons.',
      400,
      'DISALLOWED_FILE_TYPE'
    );
  }
  // Early base64 char bound before decoding (~1.37x raw bytes + header)
  const maxEncodedChars = Math.ceil(maxBytes * 1.4) + 256;
  if (trimmed.length > maxEncodedChars) {
    throw new FileSecurityError(
      `Uploaded file exceeds the ${Math.round((maxBytes / (1024 * 1024)) * 10) / 10} MB size limit.`,
      413,
      'FILE_TOO_LARGE'
    );
  }
  const match = DATA_URI_BASE64_RE.exec(trimmed);
  if (!match) {
    throw new FileSecurityError(
      'Unsupported upload encoding. Provide a base64-encoded PNG, JPEG, or PDF file.',
      400,
      'DISALLOWED_FILE_TYPE'
    );
  }
  const declaredMime = (match[1] || 'application/octet-stream').toLowerCase();
  const cleanB64 = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length === 0) {
    throw new FileSecurityError('Uploaded file is empty.', 400);
  }
  if (buffer.length > maxBytes) {
    throw new FileSecurityError(
      `Uploaded file exceeds the ${Math.round((maxBytes / (1024 * 1024)) * 10) / 10} MB size limit.`,
      413,
      'FILE_TOO_LARGE'
    );
  }
  return { buffer, declaredMime };
}

export function validateUploadedFilePayload(options: {
  dataUrl: string;
  fileName?: string;
  allowedMimeTypes?: readonly AllowedUploadMimeType[];
  maxBytes?: number;
}): {
  buffer: Buffer;
  mimeType: AllowedUploadMimeType;
  ext: 'png' | 'jpg' | 'pdf';
  safeFileName: string;
} {
  const allowed = options.allowedMimeTypes || ALLOWED_ATTACHMENT_MIME_TYPES;
  const maxBytes = options.maxBytes ?? MAX_ATTACHMENT_BYTES;

  const rawName = (options.fileName || '').trim();
  if (rawName && DISALLOWED_EXTENSION_RE.test(rawName)) {
    throw new FileSecurityError(
      `Disallowed file type for "${rawName}". Only PNG, JPEG, and PDF files are permitted.`,
      400,
      'DISALLOWED_FILE_TYPE'
    );
  }

  const { buffer } = decodeBase64DataUrl(options.dataUrl, maxBytes);
  const detected = detectAllowedFileMagicBytes(buffer);
  if (!detected || !allowed.includes(detected.mimeType)) {
    throw new FileSecurityError(
      allowed.includes('application/pdf')
        ? 'Invalid or unsupported file contents. Only genuine PNG, JPEG, and PDF files (verified by file signature) are allowed.'
        : 'Invalid or unsupported image contents. Only genuine PNG and JPEG images (verified by file signature) are allowed.',
      400,
      'INVALID_FILE_MAGIC_BYTES'
    );
  }

  if (rawName && rawName.includes('.')) {
    const ext = rawName.split('.').pop()?.toLowerCase() || '';
    if (ext && !SAFE_EXTENSION_BY_MIME[detected.mimeType].has(ext)) {
      throw new FileSecurityError(
        `File extension ".${ext}" does not match the detected ${detected.mimeType} signature.`,
        400,
        'EXTENSION_MISMATCH'
      );
    }
  }

  const safeFileName = sanitizeDisplayFileName(rawName || `document.${detected.ext}`, detected.ext);
  return {
    buffer,
    mimeType: detected.mimeType,
    ext: detected.ext,
    safeFileName,
  };
}

function resolveSafePrivatePath(storageKey: string): string {
  const match = STORAGE_KEY_RE.exec(storageKey);
  if (!match) {
    throw new FileSecurityError('Invalid private storage key.', 400, 'INVALID_STORAGE_KEY');
  }
  const root = path.resolve(resolvePrivateUploadsRoot());
  const resolved = path.resolve(root, match[1], `${match[2]}.${match[3].toLowerCase()}`);
  if (!resolved.startsWith(`${root}${path.sep}`)) {
    throw new FileSecurityError('Forbidden storage path.', 403, 'FORBIDDEN_STORAGE_PATH');
  }
  return resolved;
}

export function savePrivateUpload(options: {
  tenantId: string;
  dataUrl: string;
  fileName: string;
  allowedMimeTypes?: readonly AllowedUploadMimeType[];
  maxBytes?: number;
}): {
  storageKey: string;
  fileName: string;
  mimeType: AllowedUploadMimeType;
  fileSize: number;
} {
  const tenantId = (options.tenantId || '').trim();
  if (!SAFE_TENANT_ID_RE.test(tenantId)) {
    throw new FileSecurityError('Invalid tenant identifier for file upload.', 400);
  }

  const validated = validateUploadedFilePayload({
    dataUrl: options.dataUrl,
    fileName: options.fileName,
    allowedMimeTypes: options.allowedMimeTypes ?? ALLOWED_ATTACHMENT_MIME_TYPES,
    maxBytes: options.maxBytes ?? MAX_ATTACHMENT_BYTES,
  });

  // Always randomize the stored filename; never trust client filenames on disk.
  const storageKey = `${tenantId}/${randomUUID()}.${validated.ext}`;
  const targetPath = resolveSafePrivatePath(storageKey);
  const tenantDir = path.dirname(targetPath);

  fs.mkdirSync(tenantDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(targetPath, validated.buffer, { mode: 0o600 });

  // Mirror to KV asynchronously when configured so multi-instance serverless can retrieve private uploads.
  const kv = resolveKvRestConfig();
  if (kv) {
    const encoded = validated.buffer.toString('base64');
    void fetch(`${kv.url}/set/${encodeURIComponent(kvFileKey(storageKey))}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${kv.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(encoded),
    }).catch((err) => {
      console.error('Private upload KV sync warning:', err instanceof Error ? err.message : err);
    });
  }

  return {
    storageKey,
    fileName: validated.safeFileName,
    mimeType: validated.mimeType,
    fileSize: validated.buffer.length,
  };
}

export async function readPrivateUpload(storageKey: string): Promise<Buffer> {
  const targetPath = resolveSafePrivatePath(storageKey);
  if (fs.existsSync(targetPath)) {
    return fs.readFileSync(targetPath);
  }

  const kv = resolveKvRestConfig();
  if (kv) {
    try {
      const resp = await fetch(`${kv.url}/get/${encodeURIComponent(kvFileKey(storageKey))}`, {
        headers: { Authorization: `Bearer ${kv.token}` },
      });
      if (resp.ok) {
        const json = (await resp.json()) as { result?: string | null };
        if (typeof json.result === 'string' && json.result.length > 0) {
          const decoded = Buffer.from(json.result, 'base64');
          fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 });
          fs.writeFileSync(targetPath, decoded, { mode: 0o600 });
          return decoded;
        }
      }
    } catch (err) {
      console.error('Private upload KV fetch error:', err instanceof Error ? err.message : err);
    }
  }

  throw new FileSecurityError('Stored file not found in private storage.', 404, 'FILE_NOT_FOUND');
}

export function deletePrivateUpload(storageKey?: string): void {
  if (!storageKey) return;
  try {
    const targetPath = resolveSafePrivatePath(storageKey);
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
  } catch {
    // Ignore invalid legacy key on delete
  }
  const kv = resolveKvRestConfig();
  if (kv && STORAGE_KEY_RE.test(storageKey)) {
    void fetch(`${kv.url}/del/${encodeURIComponent(kvFileKey(storageKey))}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${kv.token}` },
    }).catch(() => undefined);
  }
}

export function createSignedFileToken(options: {
  storageKey: string;
  tenantId: string;
  fileName: string;
  mimeType: AllowedUploadMimeType;
  ttlSeconds?: number;
}): string {
  const ttlSeconds = Math.max(60, Math.min(3600, Math.round(options.ttlSeconds ?? 900)));
  const payload: SignedFileTokenPayload = {
    v: 1,
    storageKey: options.storageKey,
    tenantId: options.tenantId,
    fileName: sanitizeDisplayFileName(
      options.fileName,
      options.mimeType === 'application/pdf'
        ? 'pdf'
        : options.mimeType === 'image/png'
        ? 'png'
        : 'jpg'
    ),
    mimeType: options.mimeType,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSessionSigningSecret())
    .update(`file:${encoded}`)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function createSignedFileUrl(options: {
  storageKey: string;
  tenantId: string;
  fileName: string;
  mimeType: AllowedUploadMimeType;
  ttlSeconds?: number;
}): string {
  const token = createSignedFileToken(options);
  return `/api/files/signed/${encodeURIComponent(token)}`;
}

export function verifySignedFileToken(token: string): SignedFileTokenPayload | null {
  if (typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const expected = createHmac('sha256', getSessionSigningSecret())
      .update(`file:${encoded}`)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<SignedFileTokenPayload>;

    if (
      parsed.v !== 1 ||
      typeof parsed.storageKey !== 'string' ||
      !STORAGE_KEY_RE.test(parsed.storageKey) ||
      typeof parsed.tenantId !== 'string' ||
      !SAFE_TENANT_ID_RE.test(parsed.tenantId) ||
      typeof parsed.fileName !== 'string' ||
      !ALLOWED_ATTACHMENT_MIME_TYPES.includes(parsed.mimeType as AllowedUploadMimeType) ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }

    if (!parsed.storageKey.startsWith(`${parsed.tenantId}/`)) {
      return null;
    }

    if (Math.floor(Date.now() / 1000) > parsed.exp) {
      return null;
    }

    return parsed as SignedFileTokenPayload;
  } catch {
    return null;
  }
}
