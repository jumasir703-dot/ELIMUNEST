export interface EmailSendResult {
  provider: 'webhook' | 'resend' | 'console' | 'custom';
}

export class EmailNotConfiguredError extends Error {
  statusCode = 503;
  constructor(
    message = 'Transactional email delivery is not configured. Configure RESEND_API_KEY or EMAIL_WEBHOOK_URL.'
  ) {
    super(message);
  }
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

type EmailSenderFn = (message: EmailMessage) => Promise<EmailSendResult>;
let customEmailSender: EmailSenderFn | null = null;

export function setEmailSenderForTests(fn: EmailSenderFn | null) {
  customEmailSender = fn;
}

export function isEmailProviderConfigured(): boolean {
  if (customEmailSender) return true;
  if (process.env.EMAIL_WEBHOOK_URL?.trim()) return true;
  if (process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim()) return true;
  return false;
}

export async function sendTransactionalEmail(message: EmailMessage): Promise<EmailSendResult> {
  if (customEmailSender) {
    return customEmailSender(message);
  }

  const webhookUrl = process.env.EMAIL_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const token = process.env.EMAIL_WEBHOOK_TOKEN?.trim();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(message),
    });
    if (!resp.ok) {
      throw new Error(`Email webhook delivery failed (${resp.status}).`);
    }
    return { provider: 'webhook' };
  }

  const resendKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (resendKey && from) {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
    });
    if (!resp.ok) {
      throw new Error(`Resend email delivery failed (${resp.status}).`);
    }
    return { provider: 'resend' };
  }

  if (process.env.NODE_ENV === 'production') {
    throw new EmailNotConfiguredError();
  }

  if (process.env.NODE_ENV !== 'test') {
    console.info(`[elimuNest DEV EMAIL] To: ${message.to} | Subject: ${message.subject}`);
  }
  return { provider: 'console' };
}
