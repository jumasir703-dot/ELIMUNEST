export interface TurnstileVerificationResult {
  success: boolean;
  errorCodes?: string[];
}

export class TurnstileNotConfiguredError extends Error {
  statusCode = 503;
  constructor(
    message = 'CAPTCHA verification is not configured on the server (TURNSTILE_SECRET_KEY).'
  ) {
    super(message);
  }
}

type TurnstileVerifierFn = (token: string, remoteIp?: string) => Promise<TurnstileVerificationResult>;
let customTurnstileVerifier: TurnstileVerifierFn | null = null;

export function setTurnstileVerifierForTests(fn: TurnstileVerifierFn | null) {
  customTurnstileVerifier = fn;
}

export function isTurnstileConfigured(): boolean {
  if (customTurnstileVerifier) return true;
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
}

export async function verifyTurnstileToken(
  token: string,
  remoteIp?: string
): Promise<TurnstileVerificationResult> {
  const cleaned = typeof token === 'string' ? token.trim() : '';
  if (!cleaned) {
    return { success: false, errorCodes: ['missing-input-response'] };
  }

  if (customTurnstileVerifier) {
    return customTurnstileVerifier(cleaned, remoteIp);
  }

  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new TurnstileNotConfiguredError();
    }
    // Non-production fallback when TURNSTILE_SECRET_KEY is not configured:
    // still require an explicit non-empty dev token so missing tokens fail closed.
    return cleaned.length >= 8
      ? { success: true }
      : { success: false, errorCodes: ['invalid-input-response'] };
  }

  const body = new URLSearchParams({
    secret,
    response: cleaned,
  });
  if (remoteIp && remoteIp !== 'unknown') {
    body.set('remoteip', remoteIp);
  }

  const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  if (!resp.ok) {
    return { success: false, errorCodes: [`http-${resp.status}`] };
  }
  const data = (await resp.json()) as { success?: boolean; 'error-codes'?: string[] };
  return {
    success: Boolean(data?.success),
    errorCodes: Array.isArray(data?.['error-codes']) ? data['error-codes'] : undefined,
  };
}
