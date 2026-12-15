import type { NextFunction, Request, Response } from 'express';

export interface KvPipelineExecutor {
  incrWithExpiry(key: string, windowMs: number): Promise<{ count: number; ttlMs: number }>;
}

export interface DistributedRateLimiterOptions {
  name: string;
  windowMs: number;
  max: number;
  message: string;
  skip?: (req: Request) => boolean;
  enforceInTest?: boolean;
  keyGenerator?: (req: Request) => string;
  kvExecutor?: KvPipelineExecutor;
}

interface MemoryBucket {
  count: number;
  resetAt: number;
}

const memoryStores = new Map<string, Map<string, MemoryBucket>>();
const IS_TEST_ENV = () => process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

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

export function isSharedRateLimitStoreConfigured(): boolean {
  return resolveKvRestConfig() !== null;
}

function defaultKvPipelineExecutor(kv: { url: string; token: string }): KvPipelineExecutor {
  return {
    async incrWithExpiry(key: string, windowMs: number) {
      const ttlSeconds = Math.max(1, Math.ceil(windowMs / 1000));
      const resp = await fetch(`${kv.url}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${kv.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', key],
          ['TTL', key],
        ]),
      });
      if (!resp.ok) {
        throw new Error(`KV rate-limit pipeline failed with status ${resp.status}`);
      }
      const data = (await resp.json()) as Array<{ result?: number }>;
      const count = Number(data?.[0]?.result ?? 1);
      let ttlSec = Number(data?.[1]?.result ?? -1);
      if (ttlSec < 0) {
        await fetch(`${kv.url}/expire/${encodeURIComponent(key)}/${ttlSeconds}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${kv.token}` },
        });
        ttlSec = ttlSeconds;
      }
      return {
        count: Number.isFinite(count) && count > 0 ? count : 1,
        ttlMs: Math.max(1000, ttlSec * 1000),
      };
    },
  };
}

function getClientIp(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || 'unknown';
  return raw.replace(/^::ffff:/, '').trim() || 'unknown';
}

function consumeMemoryBucket(
  storeName: string,
  bucketKey: string,
  windowMs: number
): { count: number; ttlMs: number } {
  let map = memoryStores.get(storeName);
  if (!map) {
    map = new Map<string, MemoryBucket>();
    memoryStores.set(storeName, map);
  }
  const now = Date.now();
  if (map.size > 10_000) {
    for (const [k, v] of map.entries()) {
      if (v.resetAt <= now) map.delete(k);
    }
  }
  const existing = map.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    const fresh: MemoryBucket = { count: 1, resetAt: now + windowMs };
    map.set(bucketKey, fresh);
    return { count: 1, ttlMs: windowMs };
  }
  existing.count += 1;
  return { count: existing.count, ttlMs: Math.max(1000, existing.resetAt - now) };
}

export function resetInMemoryRateLimitersForTests(): void {
  memoryStores.clear();
}

export function createDistributedRateLimiter(options: DistributedRateLimiterOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (options.skip?.(req)) {
        next();
        return;
      }

      if (
        IS_TEST_ENV() &&
        !options.enforceInTest &&
        process.env.ENABLE_RATE_LIMIT_IN_TEST !== '1' &&
        !options.kvExecutor
      ) {
        next();
        return;
      }

      const clientKey = options.keyGenerator ? options.keyGenerator(req) : getClientIp(req);
      const bucketWindow = Math.floor(Date.now() / options.windowMs);
      const redisKey = `elimunest:rl:v1:${options.name}:${bucketWindow}:${clientKey}`;

      let usage: { count: number; ttlMs: number };
      const executor = options.kvExecutor ?? (resolveKvRestConfig() ? defaultKvPipelineExecutor(resolveKvRestConfig()!) : null);
      if (executor) {
        try {
          usage = await executor.incrWithExpiry(redisKey, options.windowMs);
        } catch (err) {
          console.warn(`[elimuNest] Distributed rate limit KV fallback (${options.name}):`, err instanceof Error ? err.message : err);
          usage = consumeMemoryBucket(options.name, redisKey, options.windowMs);
        }
      } else {
        usage = consumeMemoryBucket(options.name, redisKey, options.windowMs);
      }

      const remaining = Math.max(0, options.max - usage.count);
      const resetSeconds = Math.max(1, Math.ceil(usage.ttlMs / 1000));
      res.setHeader('RateLimit-Limit', String(options.max));
      res.setHeader('RateLimit-Remaining', String(remaining));
      res.setHeader('RateLimit-Reset', String(resetSeconds));

      if (usage.count > options.max) {
        res.setHeader('Retry-After', String(resetSeconds));
        res.status(429).json({
          error: options.message,
          retryAfterSeconds: resetSeconds,
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
