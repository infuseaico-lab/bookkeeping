import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { InvoiceDocumentData } from '../../../shared/types';
import { HttpError, env, requireEnv } from './env';

const supabaseUrl = () => env('SUPABASE_URL') ?? requireEnv('VITE_SUPABASE_URL');
const anonKey = () => env('SUPABASE_ANON_KEY') ?? requireEnv('VITE_SUPABASE_ANON_KEY');

const opts = { auth: { persistSession: false, autoRefreshToken: false } };

/** Service-role client. Bypasses RLS — only use for trusted server-side work. */
export function adminClient(): SupabaseClient {
  return createClient(supabaseUrl(), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), opts);
}

export function bearer(req: Request): string | null {
  const h = req.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1] : null;
}

/** Client acting as the caller: the signed-in user if a bearer token is sent, else anon. RLS applies. */
export function callerClient(req: Request): SupabaseClient {
  const token = bearer(req);
  return createClient(supabaseUrl(), anonKey(), {
    ...opts,
    global: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  });
}

/** Require a signed-in user; returns a client scoped to them. */
export async function requireUser(req: Request): Promise<{ client: SupabaseClient; userId: string }> {
  const token = bearer(req);
  if (!token) throw new HttpError(401, 'Please sign in.');
  const client = callerClient(req);
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Your session has expired. Please sign in again.');
  return { client, userId: data.user.id };
}

export async function loadInvoiceDocument(client: SupabaseClient, token: string): Promise<InvoiceDocumentData> {
  if (!/^[a-f0-9]{32,128}$/i.test(token)) throw new HttpError(404, 'Invoice not found.');
  const { data, error } = await client.rpc('get_public_invoice', { p_token: token });
  if (error) throw new HttpError(500, error.message);
  if (!data) throw new HttpError(404, 'Invoice not found.');
  return data as InvoiceDocumentData;
}
