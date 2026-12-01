import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { clientDisplayName } from './status';

export interface ClientOption {
  id: string;
  name: string;
  archived: boolean;
}

export function useClientOptions(): ClientOption[] {
  const [clients, setClients] = useState<ClientOption[]>([]);
  useEffect(() => {
    supabase
      .from('clients')
      .select('id, first_name, last_name, company_name, archived')
      .then(({ data }) =>
        setClients(
          (data ?? [])
            .map((c) => ({ id: c.id as string, name: clientDisplayName(c), archived: c.archived as boolean }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        ),
      );
  }, []);
  return clients;
}

/** Strip characters that have meaning inside a PostgREST or() filter. */
export function sanitizeSearch(q: string): string {
  return q.replace(/[,()*%\\:"]/g, ' ').trim();
}
