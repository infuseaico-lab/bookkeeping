import { HttpError, appUrl, handler, json } from './_lib/env';
import { loadInvoiceDocument } from './_lib/invoices';
import { asCaller } from './_lib/db';
import { requireCaller } from './_lib/auth';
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
  /** Send without HTML formatting (helps a new domain past spam filters). */
  plain_text?: boolean;
}

const cleanList = (v: unknown) => (Array.isArray(v) ? v : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean);

/**
 * POST /.netlify/functions/send-invoice
 * Body: { invoice_id, kind: 'invoice' | 'reminder', to[], cc[], subject, message, attach_pdf }
 * Emails the client a link to the public invoice (optionally with the PDF attached) from the
 * configured mailbox, logs it, and marks the invoice as sent on its first send.
 */
export default handler(async (req) => {
  const started = Date.now();
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const caller = await requireCaller(req);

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

  // Row-level security guarantees the invoice and account belong to the caller.
  const { inv, acct, doc } = await asCaller(caller, async (db) => {
    const i = await db.query('select id, public_token, status, balance_cents from public.invoices where id = $1', [body.invoice_id]);
    const a = await db.query('select business_name, email, email_from_name, email_reply_to, email_copy_me from public.accounts limit 1');
    const inv = i.rows[0] as { id: string; public_token: string; status: string; balance_cents: number } | undefined;
    if (!inv || !a.rows[0]) throw new HttpError(404, 'Invoice not found.');
    return { inv, acct: a.rows[0] as { business_name: string; email: string; email_from_name: string; email_reply_to: string; email_copy_me: boolean }, doc: await loadInvoiceDocument(db, inv.public_token) };
  });
  if (inv.status === 'void') throw new HttpError(400, 'Void invoices cannot be sent.');
  if (kind === 'reminder' && inv.status === 'draft') throw new HttpError(400, 'Send the invoice before sending a reminder.');
  if (kind === 'reminder' && Number(inv.balance_cents) <= 0) throw new HttpError(400, 'This invoice is paid in full; there is nothing to remind about.');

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

  const c = doc.client;
  const view: InvoiceEmailView = {
    kind,
    businessName: biz.business_name || acct.business_name,
    businessLines: [
      biz.address_line1,
      biz.address_line2,
      [biz.city, [biz.state, biz.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      biz.country,
      biz.phone,
      biz.email,
    ].map((x) => (x ?? '').trim()),
    invoiceNumber: doc.invoice.invoice_number,
    clientName: c.company_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || '—',
    message,
    amountLabel,
    amount,
    due,
    link,
    canPay: !!biz.stripe_enabled,
    pdfAttached: attachPdf,
  };
  await sendMail({
    // Finish before Netlify's ~10 s limit, so a slow mail server gives a clear message instead of a 504.
    timeoutMs: Math.max(2000, 9000 - (Date.now() - started)),
    fromName: acct.email_from_name || acct.business_name || biz.business_name,
    to,
    cc,
    bcc,
    replyTo,
    subject,
    html: body.plain_text ? undefined : invoiceEmailHtml(view),
    text: invoiceEmailText(view),
    attachments: attachPdf
      ? [{ filename: `${doc.invoice.invoice_number.replace(/[^\w.-]+/g, '_')}.pdf`, content: await renderInvoicePdf(doc), contentType: 'application/pdf' }]
      : undefined,
  });

  // Log the email, and the first send moves a draft to Sent (resends keep the original time).
  await asCaller(caller, async (db) => {
    await db.query('insert into public.invoice_emails (invoice_id, kind, to_emails, cc_emails, subject) values ($1, $2, $3, $4, $5)', [inv.id, kind, to, cc, subject]);
    if (kind === 'invoice') await db.query('update public.invoices set sent_at = now() where id = $1 and sent_at is null', [inv.id]);
  }).catch((e) => console.error('Email sent, but logging it failed', e));

  return json(200, { ok: true });
});
