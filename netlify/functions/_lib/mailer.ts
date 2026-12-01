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
  html: string;
  text: string;
  attachments?: { filename: string; content: Uint8Array; contentType: string }[];
}

export type Provider = 'smtp' | 'resend';

export function emailProvider(): { provider: Provider | null; fromAddress: string } {
  if (env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASS')) return { provider: 'smtp', fromAddress: env('SMTP_FROM') ?? env('SMTP_USER')! };
  if (env('RESEND_API_KEY') && env('EMAIL_FROM')) return { provider: 'resend', fromAddress: env('EMAIL_FROM')! };
  return { provider: null, fromAddress: '' };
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

  if (provider === 'smtp') {
    const port = Number(env('SMTP_PORT') ?? 587);
    const transport = nodemailer.createTransport({
      host: env('SMTP_HOST'),
      port,
      secure: port === 465,
      auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') },
    });
    let info: { accepted?: unknown[]; rejected?: unknown[]; response?: string; messageId?: string };
    try {
      info = await transport.sendMail({
        from,
        to: mail.to,
        cc: mail.cc?.length ? mail.cc : undefined,
        bcc: mail.bcc?.length ? mail.bcc : undefined,
        replyTo: mail.replyTo,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        attachments: mail.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content), contentType: a.contentType })),
      });
    } catch (e) {
      console.error('SMTP error', e);
      const msg = (e as Error).message ?? '';
      throw new HttpError(
        502,
        /auth|535|534|login/i.test(msg)
          ? 'Your mail server refused the login. Check SMTP_USER and SMTP_PASS (Gmail and Outlook need an app password, not your normal password).'
          : `Your mail server couldn’t send the email: ${msg.slice(0, 160)}`,
      );
    }
    // The server can accept the login but refuse some recipients; don't report that as sent.
    const rejected = (info.rejected ?? []).map(String);
    console.log('SMTP accepted', { to: mail.to, accepted: info.accepted, rejected, response: info.response, messageId: info.messageId });
    if (rejected.length) {
      throw new HttpError(502, `Your mail server refused to send to ${rejected.join(', ')}. ${info.response ?? ''}`.trim());
    }
    return;
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: mail.to,
      cc: mail.cc?.length ? mail.cc : undefined,
      bcc: mail.bcc?.length ? mail.bcc : undefined,
      reply_to: mail.replyTo,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      attachments: mail.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString('base64') })),
    }),
  });
  if (!res.ok) {
    console.error('Resend error', res.status, await res.text());
    throw new HttpError(502, 'The email service rejected the message. Check RESEND_API_KEY and EMAIL_FROM (the sending domain must be verified in Resend).');
  }
}
