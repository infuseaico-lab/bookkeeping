import { HttpError, handler, json } from './_lib/env';
import { asCaller } from './_lib/db';
import { requireCaller } from './_lib/auth';
import { emailProvider, sendMail } from './_lib/mailer';
import { esc } from './_lib/emailHtml';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /.netlify/functions/email-settings
 *  { action: 'status' }           -> { configured, provider, from_address }
 *  { action: 'test', to? }        -> sends a short test email (to the business email by default)
 */
export default handler(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const caller = await requireCaller(req);
  const body = (await req.json().catch(() => ({}))) as { action?: string; to?: string };
  const { provider, fromAddress } = emailProvider();

  if (body.action === 'status') return json(200, { configured: !!provider, provider, from_address: fromAddress });

  if (body.action === 'test') {
    const r = await asCaller(caller, (db) => db.query('select business_name, email, email_from_name, email_reply_to from public.accounts limit 1'));
    const acct = r.rows[0] as { business_name: string; email: string; email_from_name: string; email_reply_to: string } | undefined;
    if (!acct) throw new HttpError(404, 'Account not found.');
    const to = String(body.to ?? acct.email ?? '').trim();
    if (!EMAIL_RE.test(to)) throw new HttpError(400, 'Add your business email in Settings → Business first, or enter an address to send the test to.');
    const name = acct.email_from_name || acct.business_name || 'SuiteBooks';
    await sendMail({
      fromName: name,
      to: [to],
      replyTo: EMAIL_RE.test(acct.email_reply_to) ? acct.email_reply_to : undefined,
      subject: `Test email from ${name}`,
      text: `This is a test from SuiteBooks. Invoice emails will come from ${name} <${fromAddress}>, and replies go to ${acct.email_reply_to || acct.email || fromAddress}.`,
      html: `<p style="font-family:sans-serif;font-size:15px">This is a test from SuiteBooks.</p><p style="font-family:sans-serif;font-size:15px">Invoice emails will come from <b>${esc(name)}</b> &lt;${esc(fromAddress)}&gt;, and replies go to ${esc(acct.email_reply_to || acct.email || fromAddress)}.</p>`,
    });
    return json(200, { ok: true, to });
  }

  throw new HttpError(400, 'Unknown action.');
});
