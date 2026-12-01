import { createClient } from '@supabase/supabase-js';
import { IS_DEMO } from './demo';

/**
 * The app's data, sign-in and logo storage are served by this site's own /api function
 * (netlify/functions/api.ts), which speaks the same protocol as Supabase. supabase-js is used
 * only as the client library for it; there is no Supabase project.
 */
const url = IS_DEMO ? 'https://demo.suitebooks.local' : `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8888'}/api`;
const anonKey = IS_DEMO ? 'demo' : 'suitebooks-public';


/**
 * The URL fragment the page was opened with, read before Supabase consumes it. A password-reset
 * link that has expired lands with "#error=access_denied&error_code=otp_expired…".
 */
export const initialUrlHash = typeof window !== 'undefined' ? window.location.hash : '';

/** Demo build: every Supabase request is answered by an in-memory backend with sample data. */
function demoOptions() {
  const memory = new Map<string, string>();
  return {
    auth: {
      persistSession: true,
      autoRefreshToken: false,
      storage: {
        // Starts signed out, so the demo opens on the sign-in page.
        getItem: async (k: string) => memory.get(k) ?? null,
        setItem: async (k: string, v: string) => void memory.set(k, v),
        removeItem: async (k: string) => void memory.delete(k),
      },
    },
    global: {
      fetch: (input: RequestInfo | URL, init?: RequestInit) => import('../demo/backend').then((m) => m.handleRequest(input, init)),
    },
  };
}

export const supabase = createClient(url, anonKey, IS_DEMO ? demoOptions() : { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'suitebooks-auth' } });

/** Headers for calling our Netlify Functions as the signed-in user. */
export async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
