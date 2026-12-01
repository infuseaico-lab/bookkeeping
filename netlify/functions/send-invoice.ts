import { HttpError, appUrl, handler, json, requireEnv } from './_lib/env';
import { loadInvoiceDocument, requireUser } from './_lib/supabase';
import { renderInvoicePdf } from './_lib/pdf';
import { formatDate, formatMoney } from '../../shared/format';
import { amountDueNow } from '../../shared/calc';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * POST /.netlify/functions/send-invoice
 * Body: { invoice_id, to: string[], subject, message }
 * Emails the client a link to the public invoice with the PDF attached (via Resend),
 * then marks the invoice as sent.
 */
export default handler(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const { client } = await requireUser(req);

  const body = (await req.json().catch(() => null)) as { invoice_id?: string; to?: string[]; subject?: string; message?: string } | null;
  if (!body || !UUID_RE.test(body.invoice_id ?? '')) throw new HttpError(400, 'Missing invoice.');
  const to = (Array.isArray(body.to) ? body.to : []).map((s) => String(s).trim()).filter(Boolean);
  if (!to.length || to.length > 10 || to.some((e) => !EMAIL_RE.test(e))) throw new HttpError(400, 'Enter between 1 and 10 valid email addresses.');
  const subject = String(body.subject ?? '').trim().slice(0, 200);
  if (!subject) throw new HttpError(400, 'Enter a subject.');
  const message = String(body.message ?? '').slice(0, 5000);

  // RLS guarantees the invoice belongs to the caller.
  const { data: inv, error } = await client.from('invoices').select('id, public_token, status').eq('id', body.invoice_id!).maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!inv) throw new HttpError(404, 'Invoice not found.');
  if (inv.status === 'void') throw new HttpError(400, 'Void invoices cannot be sent.');

  const doc = await loadInvoiceDocument(client, inv.public_token);
  const pdf = await renderInvoicePdf(doc);
  const link = `${appUrl(req)}/i/${inv.public_token}`;
  const biz = doc.business;
  const depositLeft = Math.max(0, Number(doc.invoice.deposit_cents ?? 0) - Number(doc.invoice.amount_paid_cents));
  const amountLabel = depositLeft > 0 ? 'Deposit due now' : 'Amount due';
  const amount = formatMoney(amountDueNow(Number(doc.invoice.balance_cents), Number(doc.invoice.deposit_cents ?? 0), Number(doc.invoice.amount_paid_cents)), biz.currency);
  const due = formatDate(doc.invoice.due_date, biz.date_format);

  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#0f172a">
  <div style="max-width:560px;margin:0 auto;padding:32px 16px">
    <div style="background:#fff;border-radius:12px;padding:32px;border:1px solid #e2e8f0">
      ${biz.logo_url ? `<img src="${esc(biz.logo_url)}" alt="" style="max-height:48px;max-width:180px;margin-bottom:16px">` : ''}
      <p style="margin:0 0 4px;color:#64748b;font-size:13px">${esc(biz.business_name)}</p>
      <p style="margin:0 0 20px;font-size:22px;font-weight:600">Invoice ${esc(doc.invoice.invoice_number)}</p>
      <div style="font-size:15px;line-height:1.6;white-space:pre-wrap">${esc(message)}</div>
      <table role="presentation" style="width:100%;margin:24px 0;background:#f8fafc;border-radius:8px" cellpadding="14"><tr>
        <td style="font-size:13px;color:#64748b">${amountLabel}<br><strong style="font-size:20px;color:#0f172a">${esc(amount)}</strong></td>
        <td style="font-size:13px;color:#64748b;text-align:right">Due date<br><strong style="font-size:15px;color:#0f172a">${esc(due)}</strong></td>
      </tr></table>
      <a href="${esc(link)}" style="display:inline-block;background:#1f5ad6;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;font-size:15px">View invoice${biz.stripe_enabled ? ' &amp; pay' : ''}</a>
      <p style="margin:20px 0 0;font-size:12px;color:#94a3b8">Or open this link: ${esc(link)}</p>
    </div>
  </div></body></html>`;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${requireEnv('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: requireEnv('EMAIL_FROM'),
      to,
      reply_to: biz.email && EMAIL_RE.test(biz.email) ? biz.email : undefined,
      subject,
      html,
      text: `${message}\n\n${amountLabel}: ${amount}\nDue date: ${due}\nView invoice: ${link}`,
      attachments: [{ filename: `${doc.invoice.invoice_number.replace(/[^\w.-]+/g, '_')}.pdf`, content: Buffer.from(pdf).toString('base64') }],
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error('Resend error', res.status, detail);
    throw new HttpError(502, 'The email provider rejected the message. Check RESEND_API_KEY and EMAIL_FROM (the sending domain must be verified).');
  }

  // First send moves a draft to Sent; resends keep the original timestamp.
  const { error: upErr } = await client.from('invoices').update({ sent_at: new Date().toISOString() }).eq('id', inv.id).is('sent_at', null);
  if (upErr) console.error('Failed to mark sent', upErr);

  return json(200, { ok: true });
});
