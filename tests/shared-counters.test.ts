import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LOGIN_MAX_FAILURES,
  clearLoginFailures,
  loginLockMinutesLeft,
  recordLoginFailure,
  resetLoginCountersForTests,
  sharedRateLimitStore,
} from '../server/lib/sharedCounters';

/** Minimal in-memory stand-in for the Upstash REST /pipeline endpoint. */
function installFakeUpstash() {
  const data = new Map<string, { v: number; exp: number | null }>();
  const live = (k: string) => {
    const e = data.get(k);
    if (e && e.exp !== null && e.exp <= Date.now()) data.delete(k);
    return data.get(k);
  };
  const run = (cmd: Array<string | number>): unknown => {
    const [op, key, arg, flag] = cmd as [string, string, number?, string?];
    const e = live(key);
    switch (op) {
      case 'INCR': {
        const next = (e?.v ?? 0) + 1;
        data.set(key, { v: next, exp: e?.exp ?? null });
        return next;
      }
      case 'DECR': {
        if (e) e.v -= 1;
        return e?.v ?? 0;
      }
      case 'PEXPIRE': {
        const cur = live(key);
        if (!cur) return 0;
        if (flag === 'NX' && cur.exp !== null) return 0;
        cur.exp = Date.now() + Number(arg);
        return 1;
      }
      case 'PTTL': {
        const cur = live(key);
        if (!cur) return -2;
        return cur.exp === null ? -1 : cur.exp - Date.now();
      }
      case 'GET':
        return live(key) ? String(live(key)!.v) : null;
      case 'DEL':
        return data.delete(key) ? 1 : 0;
      default:
        throw new Error(`unsupported ${op}`);
    }
  };
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const cmds = JSON.parse(String(init?.body)) as Array<Array<string | number>>;
    return new Response(JSON.stringify(cmds.map((c) => ({ result: run(c) }))), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { data, fetchMock };
}

describe('shared counters', () => {
  beforeEach(() => resetLoginCountersForTests());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('locks an account after repeated failures using in-memory fallback (no KV configured)', async () => {
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await recordLoginFailure('a@school.ke');
    expect(await loginLockMinutesLeft('a@school.ke')).toBeGreaterThan(0);
    expect(await loginLockMinutesLeft('other@school.ke')).toBe(0);
    await clearLoginFailures('a@school.ke');
    expect(await loginLockMinutesLeft('a@school.ke')).toBe(0);
  });

  it('shares lockout state through KV, so a second instance sees the lock', async () => {
    vi.stubEnv('KV_REST_API_URL', 'https://fake.upstash.io');
    vi.stubEnv('KV_REST_API_TOKEN', 'token');
    const { data } = installFakeUpstash();
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await recordLoginFailure('b@school.ke');
    // Simulate a brand-new serverless instance: local memory wiped, KV untouched.
    resetLoginCountersForTests();
    expect(await loginLockMinutesLeft('b@school.ke')).toBeGreaterThan(0);
    // Keys never contain the raw email.
    expect([...data.keys()].some((k) => k.includes('b@school.ke'))).toBe(false);
    await clearLoginFailures('b@school.ke');
    expect(await loginLockMinutesLeft('b@school.ke')).toBe(0);
  });

  it('rate-limit store counts hits across instances via KV', async () => {
    vi.stubEnv('KV_REST_API_URL', 'https://fake.upstash.io');
    vi.stubEnv('KV_REST_API_TOKEN', 'token');
    installFakeUpstash();
    const a = sharedRateLimitStore('login');
    a.init?.({ windowMs: 60_000 } as never);
    const b = sharedRateLimitStore('login'); // a second instance
    b.init?.({ windowMs: 60_000 } as never);
    expect((await a.increment('1.2.3.4')).totalHits).toBe(1);
    expect((await b.increment('1.2.3.4')).totalHits).toBe(2);
    expect((await a.increment('9.9.9.9')).totalHits).toBe(1);
  });

  it('fails open to memory when KV is unreachable instead of locking everyone out', async () => {
    vi.stubEnv('KV_REST_API_URL', 'https://fake.upstash.io');
    vi.stubEnv('KV_REST_API_TOKEN', 'token');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    expect(await recordLoginFailure('c@school.ke')).toBe(1);
    expect(await loginLockMinutesLeft('c@school.ke')).toBe(0);
  });
});
