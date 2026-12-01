/**
 * Sends email through either
 *  - SMTP: your own mailbox (Gmail / Google Workspace / Outlook / Zoho…), set SMTP_HOST, SMTP_PORT,
 *    SMTP_USER, SMTP_PASS (an app password) and optionally SMTP_FROM; or
 *  - Resend (https://resend.com): set RESEND_API_KEY and EMAIL_FROM.
 * SMTP is used when both are set.
 */
import nodemailer from 'nodemailer';
import { HttpError, env } from './env';

export interface Mail {
  fromName: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string;
  subject: string;
  /** Omit to send a plain-text-only email. */
  html?: string;
  text: string;
  attachments?: { filename: string; content: Uint8Array; contentType: string }[];
  /** Give up after this long (default 9 s), with a clear message. */
  timeoutMs?: number;
}

export type Provider = 'smtp' | 'resend';

/**
 * Which service sends: EMAIL_PROVIDER=smtp|resend picks one explicitly. Otherwise Resend is used
 * when it is configured (it's built for app email), else SMTP.
 */
export function emailProvider(): { provider: Provider | null; fromAddress: string } {
  const smtp = env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASS') ? { provider: 'smtp' as const, fromAddress: env('SMTP_FROM') ?? env('SMTP_USER')! } : null;
  const resend = env('RESEND_API_KEY') && env('EMAIL_FROM') ? { provider: 'resend' as const, fromAddress: env('EMAIL_FROM')! } : null;
  const wanted = (env('EMAIL_PROVIDER') ?? '').toLowerCase();
  if (wanted === 'smtp' && smtp) return smtp;
  if (wanted === 'resend' && resend) return resend;
  return resend ?? smtp ?? { provider: null, fromAddress: '' };
}

const TIMEOUT_MESSAGE =
  'The mail server didn’t answer in time, so it’s unclear whether this email went out. Check the Emails panel and your email service’s logs before sending again.';

/**
 * Collects nodemailer's connection-level log lines (connecting, greeting, TLS, login result,
 * accepted / refused) with timings, to print only when a send fails. Message contents and
 * credentials are not part of these lines (debug output is off).
 */
function conversationLog() {
  const t0 = Date.now();
  const lines: string[] = [];
  const add = (level: string) => (...args: unknown[]) => {
    const parts = args.filter((a) => typeof a !== 'object' || a === null).map(String);
    const fmt = parts.shift() ?? '';
    let i = 0;
    const text = fmt.replace(/%[sdj]/g, () => String(parts[i++] ?? ''));
    if (lines.length < 60) lines.push(`+${((Date.now() - t0) / 1000).toFixed(1)}s ${level} ${text.slice(0, 200)}`);
  };
  const logger = { trace: add('trace'), debug: add('debug'), info: add('info'), warn: add('warn'), error: add('error'), fatal: add('fatal'), level: () => {} };
  return { lines, logger: logger as unknown as import('nodemailer/lib/shared').Logger };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new HttpError(504, TIMEOUT_MESSAGE)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

/** "Name <a@b.com>" with the display name replaced by the business name (address kept). */
export function fromHeader(fromName: string, configured: string): string {
  const addr = /<([^>]+)>/.exec(configured)?.[1] ?? configured.trim();
  const name = fromName.replace(/["<>\r\n]/g, '').trim();
  return name ? `"${name}" <${addr}>` : addr;
}

export async function sendMail(mail: Mail): Promise<void> {
  const { provider, fromAddress } = emailProvider();
  if (!provider) {
    throw new HttpError(
      500,
      'Email isn’t set up yet. Add SMTP_HOST, SMTP_USER and SMTP_PASS (your mailbox) or RESEND_API_KEY and EMAIL_FROM in the Netlify environment variables.',
    );
  }
  const from = fromHeader(mail.fromName, fromAddress);
  const timeoutMs = mail.timeoutMs ?? 9000;
  const smtpLog = conversationLog();

  if (provider === 'smtp') {
    const port = Number(env('SMTP_PORT') ?? 587);
    const transport = nodemailer.createTransport({
      host: env('SMTP_HOST'),
      port,
      secure: port === 465,
      auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') },
      // Note: don't set `name` (the greeting host name) to the sender's domain. ImprovMX stalls
      // connections whose greeting names a domain that doesn't point at the connecting server.
      logger: smtpLog.logger,
    });
    let info: { accepted?: unknown[]; rejected?: unknown[]; response?: string; messageId?: string };
    try {
      info = await withTimeout(transport.sendMail({
        from,
        to: mail.to,
        cc: mail.cc?.length ? mail.cc : undefined,
        bcc: mail.bcc?.length ? mail.bcc : undefined,
        replyTo: mail.replyTo,
        subject: mail.subject,
        html: mail.html || undefined,
        text: mail.text,
        attachments: mail.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content), contentType: a.contentType })),
      }), timeoutMs);
    } catch (e) {
      // Show how far the conversation with the mail server got (no passwords or message text).
      console.error('SMTP failed', (e as Error).message, '\n' + smtpLog.lines.join('\n'));
      if (e instanceof HttpError) throw e;
      // Tell a refused login apart from a refused email (e.g. a spam filter) by nodemailer's error code,
      // not by words in the message.
      const err = e as { code?: string; responseCode?: number; response?: string; message?: string };
      const reply = (err.response ?? err.message ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
      if (err.code === 'EAUTH') {
        throw new HttpError(502, 'Your mail server refused the login. Check SMTP_USER and SMTP_PASS (Gmail and Outlook need an app password, not your normal password).');
      }
      if (err.code === 'EENVELOPE' || err.code === 'EMESSAGE' || (err.responseCode ?? 0) >= 400) {
        throw new HttpError(502, `Your mail server refused this email${/spam/i.test(reply) ? ' as spam' : ''}. Its reply: ${reply || 'no details'}`);
      }
      throw new HttpError(502, `Your mail server couldn’t send the email: ${reply}`);
    }
    // The server can accept the login but refuse some recipients; don't report that as sent.
    const rejected = (info.rejected ?? []).map(String);
    console.log('SMTP accepted', { to: mail.to, accepted: info.accepted, rejected, response: info.response, messageId: info.messageId });
    if (rejected.length) {
      throw new HttpError(502, `Your mail server refused to send to ${rejected.join(', ')}. ${info.response ?? ''}`.trim());
    }
    return;
  }

  let res: Response;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: mail.to,
        cc: mail.cc?.length ? mail.cc : undefined,
        bcc: mail.bcc?.length ? mail.bcc : undefined,
        reply_to: mail.replyTo,
        subject: mail.subject,
        html: mail.html || undefined,
        text: mail.text,
        attachments: mail.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString('base64') })),
      }),
    });
  } catch (e) {
    if ((e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError') throw new HttpError(504, TIMEOUT_MESSAGE);
    throw new HttpError(502, `Couldn’t reach the email service: ${(e as Error).message}`);
  }
  if (!res.ok) {
    console.error('Resend error', res.status, await res.text());
    throw new HttpError(502, 'The email service rejected the message. Check RESEND_API_KEY and EMAIL_FROM (the sending domain must be verified in Resend).');
  }
}
