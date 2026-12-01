import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import type { ClientSummary } from '../lib/types';
import { useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { useSort } from '../lib/useSort';
import ClientFormModal from '../components/ClientFormModal';
import { Button, Card, EmptyState, Icon, PageHeader, PageLoader } from '../components/ui';
import { SearchInput, Segmented, SortHeader } from '../components/Table';

type Filter = 'active' | 'archived' | 'all';
type SortKey = 'name' | 'invoiced' | 'paid' | 'outstanding';

export default function ClientsPage() {
  const fmt = useFormat();
  const { toast } = useUI();
  const navigate = useNavigate();
  const [rows, setRows] = useState<ClientSummary[] | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('active');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('client_summary').select('*');
    if (error) toast(friendlyError(error), 'error');
    setRows((data as ClientSummary[]) ?? []);
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? []).filter((c) => {
      if (filter === 'active' && c.archived) return false;
      if (filter === 'archived' && !c.archived) return false;
      if (!q) return true;
      return [c.display_name, c.first_name, c.last_name, c.company_name, c.email, c.phone].some((v) => v?.toLowerCase().includes(q));
    });
  }, [rows, search, filter]);

  const { sorted, key, dir, toggle } = useSort<ClientSummary, SortKey>(filtered, 'name', {
    name: (c) => c.display_name.toLowerCase(),
    invoiced: (c) => Number(c.total_invoiced_cents),
    paid: (c) => Number(c.total_paid_cents),
    outstanding: (c) => Number(c.outstanding_cents),
  });

  const totals = useMemo(
    () => filtered.reduce((t, c) => ({ outstanding: t.outstanding + Number(c.outstanding_cents) }), { outstanding: 0 }),
    [filtered],
  );

  return (
    <>
      <PageHeader
        title="Clients"
        subtitle={rows ? `${filtered.length} client${filtered.length === 1 ? '' : 's'} · ${fmt.money(totals.outstanding)} outstanding` : undefined}
        actions={
          <Button onClick={() => setCreating(true)}>
            <Icon name="plus" className="h-4 w-4" /> New client
          </Button>
        }
      />
      <Card>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput value={search} onChange={setSearch} placeholder="Search clients" />
          <Segmented<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'archived', label: 'Archived' },
              { value: 'all', label: 'All' },
            ]}
          />
        </div>
        {!rows ? (
          <PageLoader />
        ) : sorted.length === 0 ? (
          rows.length === 0 ? (
            <EmptyState title="No clients yet" message="Add your first client to start invoicing." action={<Button onClick={() => setCreating(true)}>New client</Button>} />
          ) : (
            <EmptyState title="No matching clients" message="Try a different search or filter." />
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead className="border-y border-ink-900/[0.06] bg-paper/70">
                <tr>
                  <SortHeader label="Client" active={key === 'name'} dir={dir} onClick={() => toggle('name')} />
                  <SortHeader label="Invoiced" align="right" className="hidden md:table-cell" active={key === 'invoiced'} dir={dir} onClick={() => toggle('invoiced')} />
                  <SortHeader label="Paid" align="right" className="hidden md:table-cell" active={key === 'paid'} dir={dir} onClick={() => toggle('paid')} />
                  <SortHeader label="Outstanding" align="right" active={key === 'outstanding'} dir={dir} onClick={() => toggle('outstanding')} />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sorted.map((c) => {
                  const contact = `${c.first_name} ${c.last_name}`.trim();
                  return (
                    <tr key={c.id} onClick={() => navigate(`/clients/${c.id}`)} className="cursor-pointer transition-colors hover:bg-brand-50/50">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-900">{c.display_name}</span>
                          {c.archived && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500">Archived</span>}
                        </div>
                        <div className="text-xs text-slate-500">{[c.company_name && contact ? contact : null, c.email].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td className="hidden px-4 py-3 text-right text-sm tabular-nums text-slate-700 md:table-cell">{fmt.money(c.total_invoiced_cents)}</td>
                      <td className="hidden px-4 py-3 text-right text-sm tabular-nums text-slate-700 md:table-cell">{fmt.money(c.total_paid_cents)}</td>
                      <td className="px-4 py-3 text-right text-sm font-medium tabular-nums text-slate-900">{fmt.money(c.outstanding_cents)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <ClientFormModal
        open={creating}
        onClose={() => setCreating(false)}
        onSaved={(c) => {
          setCreating(false);
          toast('Client created');
          navigate(`/clients/${c.id}`);
        }}
      />
    </>
  );
}
