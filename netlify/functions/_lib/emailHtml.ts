export interface InvoiceEmailView {
  kind: 'invoice' | 'reminder';
  businessName: string;
  logoUrl: string | null;
  invoiceNumber: string;
  message: string;
  amountLabel: string;
  amount: string;
  due: string;
  link: string;
  canPay: boolean;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function invoiceEmailHtml(v: InvoiceEmailView): string {
  const heading = v.kind === 'reminder' ? `Payment reminder: invoice ${v.invoiceNumber}` : `Invoice ${v.invoiceNumber}`;
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#0f172a">
  <div style="max-width:560px;margin:0 auto;padding:32px 16px">
    <div style="background:#fff;border-radius:12px;padding:32px;border:1px solid #e2e8f0">
      ${v.logoUrl ? `<img src="${esc(v.logoUrl)}" alt="" style="max-height:48px;max-width:180px;margin-bottom:16px">` : ''}
      <p style="margin:0 0 4px;color:#64748b;font-size:13px">${esc(v.businessName)}</p>
      <p style="margin:0 0 20px;font-size:22px;font-weight:600">${esc(heading)}</p>
      <div style="font-size:15px;line-height:1.6;white-space:pre-wrap">${esc(v.message)}</div>
      <table role="presentation" style="width:100%;margin:24px 0;background:#f8fafc;border-radius:8px" cellpadding="14"><tr>
        <td style="font-size:13px;color:#64748b">${esc(v.amountLabel)}<br><strong style="font-size:20px;color:#0f172a">${esc(v.amount)}</strong></td>
        <td style="font-size:13px;color:#64748b;text-align:right">Due date<br><strong style="font-size:15px;color:#0f172a">${esc(v.due)}</strong></td>
      </tr></table>
      <a href="${esc(v.link)}" style="display:inline-block;background:#1f5ad6;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;font-size:15px">View invoice${v.canPay ? ' &amp; pay' : ''}</a>
      <p style="margin:20px 0 0;font-size:12px;color:#94a3b8">Or open this link: ${esc(v.link)}</p>
    </div>
  </div></body></html>`;
}

export function invoiceEmailText(v: InvoiceEmailView): string {
  return `${v.message}\n\n${v.amountLabel}: ${v.amount}\nDue date: ${v.due}\nView invoice${v.canPay ? ' and pay' : ''}: ${v.link}`;
}
