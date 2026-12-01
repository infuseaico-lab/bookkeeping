import { authHeaders } from './supabase';

export function publicInvoiceUrl(token: string): string {
  return `${window.location.origin}/i/${token}`;
}

/** Fetch the PDF from the Netlify Function and trigger a browser download. */
export async function downloadInvoicePdf(token: string, invoiceNumber: string): Promise<void> {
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
