import request from 'supertest';
import type { Express } from 'express';

export class TestSessionClient {
  cookies: Record<string, string> = {};
  lastUser: Record<string, unknown> | null = null;

  constructor(private app: Express) {}

  absorbCookies(res: request.Response): this {
    const setCookies = res.headers['set-cookie'];
    const arr = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
    for (const raw of arr) {
      const firstPart = raw.split(';')[0] || '';
      const eq = firstPart.indexOf('=');
      if (eq <= 0) continue;
      const name = firstPart.slice(0, eq).trim();
      const val = firstPart.slice(eq + 1);
      if (val === '' || /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(raw)) {
        delete this.cookies[name];
      } else {
        try {
          this.cookies[name] = decodeURIComponent(val);
        } catch {
          this.cookies[name] = val;
        }
      }
    }
    return this;
  }

  get cookieHeader(): string {
    return Object.entries(this.cookies)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('; ');
  }

  get csrfToken(): string {
    return this.cookies.elimunest_csrf || '';
  }

  get sessionCookie(): string {
    return this.cookies.elimunest_session || '';
  }

  clone(): TestSessionClient {
    const copy = new TestSessionClient(this.app);
    copy.cookies = { ...this.cookies };
    copy.lastUser = this.lastUser ? { ...this.lastUser } : null;
    return copy;
  }

  private attach(req: request.Test, includeCsrf = true): request.Test {
    if (this.cookieHeader) {
      req.set('Cookie', this.cookieHeader);
    }
    if (includeCsrf && this.csrfToken) {
      req.set('x-csrf-token', this.csrfToken);
    }
    return req;
  }

  get(url: string) {
    return this.attach(request(this.app).get(url), false);
  }
  head(url: string) {
    return this.attach(request(this.app).head(url), false);
  }
  post(url: string, opts?: { skipCsrf?: boolean }) {
    return this.attach(request(this.app).post(url), !opts?.skipCsrf);
  }
  put(url: string, opts?: { skipCsrf?: boolean }) {
    return this.attach(request(this.app).put(url), !opts?.skipCsrf);
  }
  patch(url: string, opts?: { skipCsrf?: boolean }) {
    return this.attach(request(this.app).patch(url), !opts?.skipCsrf);
  }
  delete(url: string, opts?: { skipCsrf?: boolean }) {
    return this.attach(request(this.app).delete(url), !opts?.skipCsrf);
  }
}

export async function loginAs(
  app: Express,
  email: string,
  password: string,
  nextPasswordIfOtp?: string
): Promise<{
  client: TestSessionClient;
  res: request.Response;
  initialLoginRes: request.Response;
}> {
  const client = new TestSessionClient(app);
  const initialLoginRes = await request(app).post('/api/auth/login').send({ email, password });
  client.absorbCookies(initialLoginRes);
  client.lastUser = initialLoginRes.body?.user ?? null;

  if (
    initialLoginRes.status === 200 &&
    initialLoginRes.body?.user?.mustChangePassword &&
    nextPasswordIfOtp
  ) {
    const chgRes = await client.post('/api/auth/change-password').send({
      currentPassword: password,
      newPassword: nextPasswordIfOtp,
    });
    client.absorbCookies(chgRes);
    client.lastUser = chgRes.body?.user ?? null;
    return { client, res: chgRes, initialLoginRes };
  }

  return { client, res: initialLoginRes, initialLoginRes };
}

export async function registerParentWithClient(
  app: Express,
  payload: Record<string, unknown>
): Promise<{ client: TestSessionClient; res: request.Response }> {
  const client = new TestSessionClient(app);
  const res = await request(app).post('/api/auth/register').send(payload);
  client.absorbCookies(res);
  client.lastUser = res.body?.user ?? null;
  return { client, res };
}
