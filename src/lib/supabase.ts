import { createClient } from '@supabase/supabase-js';
import { IS_DEMO } from './demo';

const url = IS_DEMO ? 'https://demo.suitebooks.local' : import.meta.env.VITE_SUPABASE_URL;
const anonKey = IS_DEMO ? 'demo' : import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isConfigured = Boolean(url && anonKey);

/** Demo build: every Supabase request is answered by an in-memory backend with sample data. */
function demoOptions() {
  const memory = new Map<string, string>();
  return {
    auth: {
      persistSession: true,
      autoRefreshToken: false,
      storage: {
        getItem: async (k: string) => {
          if (!memory.has(k) && !memory.has('signed-out')) {
            const { demoSession } = await import('../demo/backend');
            memory.set(k, JSON.stringify(demoSession));
          }
          return memory.get(k) ?? null;
        },
        setItem: async (k: string, v: string) => void memory.set(k, v),
        removeItem: async (k: string) => {
          memory.delete(k);
          memory.set('signed-out', '1');
        },
      },
    },
    global: {
      fetch: (input: RequestInfo | URL, init?: RequestInit) => import('../demo/backend').then((m) => m.handleRequest(input, init)),
    },
  };
}

export const supabase = createClient(
  url || 'http://localhost:54321',
  anonKey || 'missing-anon-key',
  IS_DEMO ? demoOptions() : { auth: { persistSession: true, autoRefreshToken: true } },
);

/** Headers for calling our Netlify Functions as the signed-in user. */
export async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
