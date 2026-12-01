import { HttpError, appUrl, handler, json } from './_lib/env';
import { loadInvoiceDocument, requireUser } from './_lib/supabase';
import { renderInvoicePdf } from './_lib/pdf';
import { sendMail } from './_lib/mailer';
import { invoiceEmailHtml, invoiceEmailText, type InvoiceEmailView } from './_lib/emailHtml';
import { formatDate, formatMoney } from '../../shared/format';
import { amountDueNow } from '../../shared/calc';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Body {
  invoice_id?: string;
  kind?: 'invoice' | 'reminder';
  to?: string[];
  cc?: string[];
  subject?: string;
  message?: string;
  attach_pdf?: boolean;
}

const cleanList = (v: unknown) => (Array.isArray(v) ? v : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean);

/**
 * POST /.netlify/functions/send-invoice
 * Body: { invoice_id, kind: 'invoice' | 'reminder', to[], cc[], subject, message, attach_pdf }
 * Emails the client a link to the public invoice (optionally with the PDF attached) from the
 * configured mailbox, logs it, and marks the invoice as sent on its first send.
 */
export default handler(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const { client } = await requireUser(req);

  const body = (await req.json().catch(() => null)) as Body | null;
  if (!body || !UUID_RE.test(body.invoice_id ?? '')) throw new HttpError(400, 'Missing invoice.');
  const kind: 'invoice' | 'reminder' = body.kind === 'reminder' ? 'reminder' : 'invoice';
  const to = cleanList(body.to);
  const cc = cleanList(body.cc).filter((e) => !to.includes(e));
  if (!to.length || to.length + cc.length > 10 || [...to, ...cc].some((e) => !EMAIL_RE.test(e)))
    throw new HttpError(400, 'Enter between 1 and 10 valid email addresses.');
  const subject = String(body.subject ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  if (!subject) throw new HttpError(400, 'Enter a subject.');
  const message = String(body.message ?? '').slice(0, 5000);

  // RLS guarantees the invoice and account belong to the caller.
  const [{ data: inv, error }, { data: acct, error: acctErr }] = await Promise.all([
    client.from('invoices').select('id, public_token, status, balance_cents').eq('id', body.invoice_id!).maybeSingle(),
    client.from('accounts').select('business_name, email, email_from_name, email_reply_to, email_copy_me').maybeSingle(),
  ]);
  if (error || acctErr) throw new HttpError(500, (error ?? acctErr)!.message);
  if (!inv || !acct) throw new HttpError(404, 'Invoice not found.');
  if (inv.status === 'void') throw new HttpError(400, 'Void invoices cannot be sent.');
  if (kind === 'reminder' && inv.status === 'draft') throw new HttpError(400, 'Send the invoice before sending a reminder.');
  if (kind === 'reminder' && Number(inv.balance_cents) <= 0) throw new HttpError(400, 'This invoice is paid in full; there is nothing to remind about.');

  const doc = await loadInvoiceDocument(client, inv.public_token);
  const biz = doc.business;
  const link = `${appUrl(req)}/i/${inv.public_token}`;
  const depositLeft = Math.max(0, Number(doc.invoice.deposit_cents ?? 0) - Number(doc.invoice.amount_paid_cents));
  const amountLabel = depositLeft > 0 ? 'Deposit due now' : 'Amount due';
  const amount = formatMoney(amountDueNow(Number(doc.invoice.balance_cents), Number(doc.invoice.deposit_cents ?? 0), Number(doc.invoice.amount_paid_cents)), biz.currency);
  const due = formatDate(doc.invoice.due_date, biz.date_format);
  const attachPdf = body.attach_pdf !== false;

  const businessEmail = EMAIL_RE.test(acct.email ?? '') ? acct.email.toLowerCase() : undefined;
  const replyTo = EMAIL_RE.test(acct.email_reply_to ?? '') ? acct.email_reply_to : businessEmail;
  const bcc = acct.email_copy_me && businessEmail && !to.includes(businessEmail) && !cc.includes(businessEmail) ? [businessEmail] : [];

  const view: InvoiceEmailView = { kind, businessName: biz.business_name, logoUrl: biz.logo_url, invoiceNumber: doc.invoice.invoice_number, message, amountLabel, amount, due, link, canPay: !!biz.stripe_enabled };
  await sendMail({
    fromName: acct.email_from_name || acct.business_name || biz.business_name,
    to,
    cc,
    bcc,
    replyTo,
    subject,
    html: invoiceEmailHtml(view),
    text: invoiceEmailText(view),
    attachments: attachPdf
      ? [{ filename: `${doc.invoice.invoice_number.replace(/[^\w.-]+/g, '_')}.pdf`, content: await renderInvoicePdf(doc), contentType: 'application/pdf' }]
      : undefined,
  });

  const { error: logErr } = await client.from('invoice_emails').insert({ invoice_id: inv.id, kind, to_emails: to, cc_emails: cc, subject });
  if (logErr) console.error('Failed to log email', logErr);

  // First send moves a draft to Sent; resends keep the original timestamp.
  if (kind === 'invoice') {
    const { error: upErr } = await client.from('invoices').update({ sent_at: new Date().toISOString() }).eq('id', inv.id).is('sent_at', null);
    if (upErr) console.error('Failed to mark sent', upErr);
  }

  return json(200, { ok: true });
});
