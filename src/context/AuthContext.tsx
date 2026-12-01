import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { Account } from '../lib/types';
import { formatDate, formatMoney } from '../../shared/format';

interface AuthState {
  session: Session | null;
  account: Account | null;
  loading: boolean;
  refreshAccount: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAccount = useCallback(async (s: Session | null) => {
    if (!s) {
      setAccount(null);
      return;
    }
    const { data, error } = await supabase.from('accounts').select('*').eq('owner_id', s.user.id).maybeSingle();
    if (error) console.error('Failed to load account', error);
    setAccount((data as Account) ?? null);
  }, []);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      await loadAccount(data.session);
      if (active) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED' || event === 'PASSWORD_RECOVERY') {
        // Defer: Supabase recommends not awaiting queries inside this callback.
        setTimeout(() => void loadAccount(s), 0);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [loadAccount]);

  const value = useMemo<AuthState>(
    () => ({
      session,
      account,
      loading,
      refreshAccount: () => loadAccount(session),
      signOut: async () => {
        await supabase.auth.signOut();
        setAccount(null);
      },
    }),
    [session, account, loading, loadAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** The signed-in account. Only use inside routes guarded by RequireAuth. */
export function useAccount(): Account {
  const { account } = useAuth();
  if (!account) throw new Error('No account loaded');
  return account;
}

/** Money/date formatters bound to the account's currency and date format. */
export function useFormat() {
  const account = useAccount();
  return useMemo(
    () => ({
      money: (cents: number) => formatMoney(cents, account.currency),
      date: (iso: string | null | undefined) => formatDate(iso, account.date_format),
      currency: account.currency,
    }),
    [account.currency, account.date_format],
  );
}
