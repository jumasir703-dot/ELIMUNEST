import { createHash } from 'node:crypto';
import type { IncrementResponse, Options, Store } from 'express-rate-limit';

/**
 * Shared counters for login lockout and rate limiting.
 *
 * On serverless hosts (Vercel) every instance has its own memory and is recycled often, so in-memory
 * counters reset constantly and an attacker can guess passwords almost unthrottled. When Upstash/KV
 * REST credentials are configured these counters live there instead, shared by every instance.
 * Without KV (local dev, tests) they fall back to process memory, exactly as before.
 * If KV is configured but unreachable we fail open to memory rather than lock everyone out.
 */

interface KvConfig {
  url: string;
  token: string;
}

function resolveKv(): KvConfig | null {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  return url && token ? { url, token } : null;
}

type Command = Array<string | number>;

async function kvPipeline(kv: KvConfig, commands: Command[]): Promise<Array<{ result?: unknown }>> {
  const resp = await fetch(`${kv.url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kv.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(2500),
  });
  if (!resp.ok) throw new Error(`KV pipeline failed: ${resp.status}`);
  return (await resp.json()) as Array<{ result?: unknown }>;
}

// ---- in-memory fallback ----------------------------------------------------------------------
const memory = new Map<string, { count: number; resetAt: number }>();

function memIncrement(key: string, windowMs: number): { count: number; resetAt: number } {
  const now = Date.now();
  const cur = memory.get(key);
  if (!cur || cur.resetAt <= now) {
    const fresh = { count: 1, resetAt: now + windowMs };
    memory.set(key, fresh);
    return fresh;
  }
  cur.count += 1;
  return cur;
}

function memPrune(): void {
  const now = Date.now();
  for (const [k, v] of memory) if (v.resetAt <= now) memory.delete(k);
}
setInterval(memPrune, 60_000).unref?.();

/** Keys never contain raw emails/IPs in the shared store. */
function keyFor(prefix: string, raw: string): string {
  return `elimunest:ctr:${prefix}:${createHash('sha256').update(raw).digest('hex').slice(0, 32)}`;
}

// ---- failed-login lockout --------------------------------------------------------------------
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MS = 15 * 60_000;

/** Returns minutes left if the account is currently locked, otherwise 0. */
export async function loginLockMinutesLeft(email: string): Promise<number> {
  const key = keyFor('loginfail', email);
  const kv = resolveKv();
  if (kv) {
    try {
      const [get, ttl] = await kvPipeline(kv, [['GET', key], ['PTTL', key]]);
      const count = Number(get?.result ?? 0);
      const ttlMs = Number(ttl?.result ?? 0);
      if (count >= LOGIN_MAX_FAILURES && ttlMs > 0) return Math.max(1, Math.ceil(ttlMs / 60_000));
      return 0;
    } catch {
      /* fall through to memory */
    }
  }
  const cur = memory.get(key);
  if (cur && cur.resetAt > Date.now() && cur.count >= LOGIN_MAX_FAILURES) {
    return Math.max(1, Math.ceil((cur.resetAt - Date.now()) / 60_000));
  }
  return 0;
}

/** Records one failed attempt and returns the new failure count in the current window. */
export async function recordLoginFailure(email: string): Promise<number> {
  const key = keyFor('loginfail', email);
  const kv = resolveKv();
  if (kv) {
    try {
      const [incr] = await kvPipeline(kv, [
        ['INCR', key],
        ['PEXPIRE', key, LOGIN_LOCK_MS, 'NX'],
      ]);
      return Number(incr?.result ?? 1);
    } catch {
      /* fall through to memory */
    }
  }
  return memIncrement(key, LOGIN_LOCK_MS).count;
}

export async function clearLoginFailures(email: string): Promise<void> {
  const key = keyFor('loginfail', email);
  memory.delete(key);
  const kv = resolveKv();
  if (!kv) return;
  try {
    await kvPipeline(kv, [['DEL', key]]);
  } catch {
    /* best effort */
  }
}

export function resetLoginCountersForTests(): void {
  memory.clear();
}

// ---- express-rate-limit store ----------------------------------------------------------------
class SharedRateLimitStore implements Store {
  private windowMs = 60_000;
  readonly localKeys = false;
  constructor(readonly prefix: string) {}

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(rawKey: string): Promise<IncrementResponse> {
    const key = keyFor(`rl:${this.prefix}`, rawKey);
    const kv = resolveKv();
    if (kv) {
      try {
        const [incr, , pttl] = await kvPipeline(kv, [
          ['INCR', key],
          ['PEXPIRE', key, this.windowMs, 'NX'],
          ['PTTL', key],
        ]);
        const ttl = Number(pttl?.result);
        return {
          totalHits: Number(incr?.result ?? 1),
          resetTime: new Date(Date.now() + (ttl > 0 ? ttl : this.windowMs)),
        };
      } catch {
        /* fall through to memory */
      }
    }
    const m = memIncrement(key, this.windowMs);
    return { totalHits: m.count, resetTime: new Date(m.resetAt) };
  }

  async decrement(rawKey: string): Promise<void> {
    const key = keyFor(`rl:${this.prefix}`, rawKey);
    const cur = memory.get(key);
    if (cur && cur.count > 0) cur.count -= 1;
    const kv = resolveKv();
    if (!kv) return;
    try {
      await kvPipeline(kv, [['DECR', key]]);
    } catch {
      /* best effort */
    }
  }

  async resetKey(rawKey: string): Promise<void> {
    const key = keyFor(`rl:${this.prefix}`, rawKey);
    memory.delete(key);
    const kv = resolveKv();
    if (!kv) return;
    try {
      await kvPipeline(kv, [['DEL', key]]);
    } catch {
      /* best effort */
    }
  }
}

/** Use as `store: sharedRateLimitStore('login')`. Memory-backed automatically when KV isn't configured. */
export function sharedRateLimitStore(prefix: string): Store {
  return new SharedRateLimitStore(prefix);
}
