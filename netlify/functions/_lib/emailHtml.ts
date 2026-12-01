/**
 * Invoice and reminder emails. Written to pass spam filters: no remote images (the logo is in
 * the attached PDF instead), real text with the invoice details and who it's from, readable
 * contrast, a single link, and a plain-text part that says the same thing as the HTML.
 */
export interface InvoiceEmailView {
  kind: 'invoice' | 'reminder';
  businessName: string;
  /** Business contact lines shown at the bottom (address, email, phone); blanks are skipped. */
  businessLines: string[];
  invoiceNumber: string;
  clientName: string;
  message: string;
  amountLabel: string;
  amount: string;
  due: string;
  link: string;
  canPay: boolean;
  pdfAttached: boolean;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const heading = (v: InvoiceEmailView) => (v.kind === 'reminder' ? `Payment reminder for invoice ${v.invoiceNumber}` : `Invoice ${v.invoiceNumber} from ${v.businessName}`);
const buttonText = (v: InvoiceEmailView) => (v.canPay ? 'View and pay invoice' : 'View invoice');

export function invoiceEmailHtml(v: InvoiceEmailView): string {
  const row = (label: string, value: string) =>
    `<tr><td style="padding:6px 0;color:#475569;font-size:14px">${esc(label)}</td><td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;text-align:right">${esc(value)}</td></tr>`;
  const contact = v.businessLines.filter(Boolean).map(esc).join('<br>');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(heading(v))}</title></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#0f172a">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
  <p style="margin:0 0 16px;font-size:20px;font-weight:600;color:#0f172a">${esc(heading(v))}</p>
  <div style="font-size:15px;line-height:1.6;color:#1e293b;white-space:pre-wrap">${esc(v.message)}</div>
  <table role="presentation" style="width:100%;margin:20px 0;border-top:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0" cellpadding="0" cellspacing="0">
    ${row('Invoice', v.invoiceNumber)}
    ${row('Billed to', v.clientName)}
    ${row(v.amountLabel, v.amount)}
    ${row('Due date', v.due)}
  </table>
  <p style="margin:0 0 20px"><a href="${esc(v.link)}" style="display:inline-block;color:#1f4fc0;border:2px solid #1f4fc0;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600;font-size:15px">${esc(buttonText(v))}</a></p>
  ${v.pdfAttached ? `<p style="margin:0 0 20px;font-size:14px;color:#475569">A PDF copy of the invoice is attached to this email.</p>` : ''}
  <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e2e8f0;font-size:13px;line-height:1.6;color:#475569"><strong style="color:#1e293b">${esc(v.businessName)}</strong>${contact ? `<br>${contact}` : ''}</p>
</div>
</body></html>`;
}

export function invoiceEmailText(v: InvoiceEmailView): string {
  return [
    heading(v),
    '',
    v.message.trim(),
    '',
    `Invoice: ${v.invoiceNumber}`,
    `Billed to: ${v.clientName}`,
    `${v.amountLabel}: ${v.amount}`,
    `Due date: ${v.due}`,
    '',
    `${buttonText(v)}: ${v.link}`,
    v.pdfAttached ? '\nA PDF copy of the invoice is attached to this email.' : '',
    '',
    '--',
    v.businessName,
    ...v.businessLines.filter(Boolean),
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}
