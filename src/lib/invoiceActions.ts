import { authHeaders, supabase } from './supabase';
import { IS_DEMO } from './demo';

export function publicInvoiceUrl(token: string): string {
  return `${window.location.origin}/i/${token}`;
}

/** Fetch the PDF from the Netlify Function and trigger a browser download. */
export async function downloadInvoicePdf(token: string, invoiceNumber: string): Promise<void> {
  if (IS_DEMO) throw new Error('PDF download is turned off in the demo. In the deployed app this downloads the invoice as a PDF.');
  const res = await fetch(`/.netlify/functions/invoice-pdf?token=${encodeURIComponent(token)}`, {
    headers: await authHeaders(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(res.status === 404 && !text ? 'PDF service unavailable. Run the app with `netlify dev` or deploy to Netlify.' : text || `PDF failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${invoiceNumber.replace(/[^\w.-]+/g, '_')}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** POST JSON to a Netlify Function, returning parsed JSON or throwing a readable error. */
export async function callFunction<T>(name: string, body: unknown, withAuth = true): Promise<T> {
  if (IS_DEMO) return demoFunction<T>(name, body);
  const res = await fetch(`/.netlify/functions/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(withAuth ? await authHeaders() : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const msg = (json as { error?: string } | null)?.error;
    if (!msg && res.status === 404) throw new Error('Server function unavailable. Run the app with `netlify dev` or deploy to Netlify.');
    throw new Error(msg || `Request failed (${res.status})`);
  }
  return json as T;
}

/** Demo build: simulate the server functions without sending anything. */
async function demoFunction<T>(name: string, body: unknown): Promise<T> {
  if (name === 'send-invoice') {
    // Nothing leaves the browser: log the email and mark the invoice sent, as the server would.
    const { invoice_id, kind, to, cc, subject } = body as { invoice_id: string; kind: 'invoice' | 'reminder'; to: string[]; cc?: string[]; subject: string };
    await new Promise((r) => setTimeout(r, 400));
    await supabase.from('invoice_emails').insert({ invoice_id, kind, to_emails: to, cc_emails: cc ?? [], subject });
    if (kind !== 'reminder') await supabase.from('invoices').update({ sent_at: new Date().toISOString() }).eq('id', invoice_id).is('sent_at', null);
    return { ok: true } as T;
  }
  if (name === 'email-settings') {
    const { action } = body as { action: string };
    if (action === 'status') return { configured: true, provider: 'demo', from_address: 'hello@brightline.example' } as T;
    await new Promise((r) => setTimeout(r, 400));
    return { ok: true } as T;
  }
  if (name === 'create-checkout') {
    // No card processor in the demo: record the payment as if the card went through.
    const { token, amount_cents } = body as { token: string; amount_cents: number };
    const { data } = await supabase.rpc('get_public_invoice', { p_token: token });
    const invoiceId = (data as { invoice?: { id: string } } | null)?.invoice?.id;
    if (!invoiceId) throw new Error('Invoice not found.');
    const { error } = await supabase.from('payments').insert({
      invoice_id: invoiceId,
      amount_cents,
      method: 'credit_card',
      payment_date: new Date().toISOString().slice(0, 10),
      notes: 'Paid online (simulated in the demo)',
    });
    if (error) throw new Error(error.message);
    return { simulated: true } as T;
  }
  throw new Error('Not available in the demo.');
}
