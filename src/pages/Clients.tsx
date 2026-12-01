import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import type { ClientSummary } from '../lib/types';
import { useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { useSort } from '../lib/useSort';
import ClientFormModal from '../components/ClientFormModal';
import { Button, ButtonLink, Card, EmptyState, Icon, PageHeader, PageLoader } from '../components/ui';
import { SelectBox, SelectionBar, useRowSelection } from '../components/InvoiceTable';
import { SearchInput, Segmented, SortHeader } from '../components/Table';

type Filter = 'active' | 'archived' | 'all';
type SortKey = 'name' | 'invoiced' | 'paid' | 'outstanding';

export default function ClientsPage() {
  const fmt = useFormat();
  const { toast, confirm } = useUI();
  const selection = useRowSelection();
  const [deleting, setDeleting] = useState(false);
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

  const selectedRows = sorted.filter((c) => selection.selected.has(c.id));
  const allOn = sorted.length > 0 && sorted.every((c) => selection.selected.has(c.id));

  const deleteSelected = async () => {
    const n = selectedRows.length;
    const invoices = selectedRows.reduce((s, c) => s + c.invoice_count, 0);
    const ok = await confirm({
      title: `Delete ${n} client${n === 1 ? '' : 's'}?`,
      message: (
        <>
          <p>
            {selectedRows
              .slice(0, 5)
              .map((c) => c.display_name)
              .join(', ')}
            {n > 5 ? ` and ${n - 5} more` : ''} will be permanently deleted.
          </p>
          {invoices > 0 && (
            <p className="mt-2 font-medium text-rose-700">
              Their {invoices} invoice{invoices === 1 ? '' : 's'}, and any payments on them, will be deleted too.
            </p>
          )}
          <p className="mt-2">This can’t be undone. To hide clients but keep their history, archive them instead.</p>
        </>
      ),
      confirmLabel: invoices > 0 ? `Delete ${n} client${n === 1 ? '' : 's'} and ${invoices} invoice${invoices === 1 ? '' : 's'}` : `Delete ${n} client${n === 1 ? '' : 's'}`,
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    let done = 0;
    for (const c of selectedRows) {
      const { error } = await supabase.rpc('delete_client', { p_client_id: c.id, p_with_invoices: c.invoice_count > 0 });
      if (error) {
        toast(`${c.display_name}: ${friendlyError(error)}`, 'error');
        break;
      }
      done++;
    }
    setDeleting(false);
    if (done) toast(`${done} client${done === 1 ? '' : 's'} deleted`);
    selection.clear();
    void load();
  };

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
          <>
            <ButtonLink to="/import?tab=clients" variant="secondary">
              <Icon name="download" className="h-4 w-4 rotate-180" /> Import
            </ButtonLink>
            <Button onClick={() => setCreating(true)}>
              <Icon name="plus" className="h-4 w-4" /> New client
            </Button>
          </>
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
            <SelectionBar count={selectedRows.length} noun={['client', 'clients']} onClear={selection.clear}>
              <Button size="sm" variant="danger" onClick={deleteSelected} loading={deleting}>
                <Icon name="trash" className="h-4 w-4" /> Delete
              </Button>
            </SelectionBar>
            <table className="min-w-full">
              <thead className="border-y border-ink-900/[0.06] bg-paper/70">
                <tr>
                  <th scope="col" className="w-10 py-3 pl-4">
                    <SelectBox checked={allOn} onChange={(on) => selection.setAll(sorted.map((c) => c.id), on)} label="Select all clients shown" />
                  </th>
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
                    <tr
                      key={c.id}
                      onClick={() => navigate(`/clients/${c.id}`)}
                      className={`cursor-pointer transition-colors hover:bg-brand-50/50 ${selection.selected.has(c.id) ? 'bg-brand-50/60' : ''}`}
                    >
                      <td className="w-10 py-3 pl-4" onClick={(e) => e.stopPropagation()}>
                        <SelectBox checked={selection.selected.has(c.id)} onChange={() => selection.toggle(c.id)} label={`Select ${c.display_name}`} />
                      </td>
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
