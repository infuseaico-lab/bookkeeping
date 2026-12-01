import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { STATUS_FILTERS, STATUS_GROUPS, STATUS_META, matchesStatusFilter, type StatusGroup } from '../lib/status';
import type { InvoiceListRow } from '../lib/types';
import { sanitizeSearch, useClientOptions } from '../lib/useClientOptions';
import { useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { InvoiceTable } from '../components/InvoiceTable';
import { ClientFilter, FilterDate, FilterSelect, SummaryTile } from '../components/Filters';
import { SearchInput } from '../components/Table';
import { Button, ButtonLink, Card, EmptyState, Icon, PageHeader, PageLoader } from '../components/ui';

export default function InvoicesPage() {
  const fmt = useFormat();
  const { toast } = useUI();
  const clients = useClientOptions();
  const [params, setParams] = useSearchParams();
  // Invoices matching client, date and search. The Status filter is applied on top, in the page,
  // so the summary tiles keep showing the full picture while a tile is selected.
  const [baseRows, setBaseRows] = useState<InvoiceListRow[] | null>(null);
  const [search, setSearch] = useState(params.get('q') ?? '');

  const status = params.get('status') ?? '';
  const clientId = params.get('client') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const handle = setTimeout(async () => {
      let q = supabase.from('invoice_list').select('*').order('issue_date', { ascending: false }).order('created_at', { ascending: false }).limit(1000);
      if (clientId) q = q.eq('client_id', clientId);
      if (from) q = q.gte('issue_date', from);
      if (to) q = q.lte('issue_date', to);
      const term = sanitizeSearch(search);
      if (term) q = q.or(`invoice_number.ilike.*${term}*,client_name.ilike.*${term}*`);
      const { data, error } = await q;
      if (error) toast(friendlyError(error), 'error');
      setBaseRows((data as InvoiceListRow[]) ?? []);
    }, 200);
    return () => clearTimeout(handle);
  }, [clientId, from, to, search, toast]);

  const rows = useMemo(() => baseRows?.filter((r) => matchesStatusFilter(r, status)) ?? null, [baseRows, status]);

  const totals = useMemo(() => {
    const t = { total: 0, outstanding: 0, overdue: 0, paid: 0, n: { billed: 0, outstanding: 0, overdue: 0, received: 0 } };
    for (const r of baseRows ?? []) {
      if (STATUS_GROUPS.received.match(r)) {
        t.paid += Number(r.amount_paid_cents);
        t.n.received++;
      }
      if (STATUS_GROUPS.billed.match(r)) {
        t.total += Number(r.total_cents);
        t.n.billed++;
      }
      if (STATUS_GROUPS.outstanding.match(r)) {
        t.outstanding += Number(r.balance_cents);
        t.n.outstanding++;
      }
      if (r.display_status === 'overdue') {
        t.overdue += Number(r.balance_cents);
        t.n.overdue++;
      }
    }
    return t;
  }, [baseRows]);

  const count = (n: number) => `${n} invoice${n === 1 ? '' : 's'}`;
  const toggleStatus = (v: StatusGroup | 'overdue') => setParam('status', status === v ? '' : v);

  const filtersActive = Boolean(status || clientId || from || to || search);

  return (
    <>
      <PageHeader
        title="Invoices"
        actions={
          <ButtonLink to="/invoices/new">
            <Icon name="plus" className="h-4 w-4" /> New invoice
          </ButtonLink>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryTile label="Invoiced" value={fmt.money(totals.total)} detail={count(totals.n.billed)} active={status === 'billed'} onClick={() => toggleStatus('billed')} />
        <SummaryTile
          label="Outstanding"
          value={fmt.money(totals.outstanding)}
          tone="amber"
          detail={count(totals.n.outstanding)}
          active={status === 'outstanding'}
          onClick={() => toggleStatus('outstanding')}
        />
        <SummaryTile label="Overdue" value={fmt.money(totals.overdue)} tone="red" detail={count(totals.n.overdue)} active={status === 'overdue'} onClick={() => toggleStatus('overdue')} />
        <SummaryTile label="Paid" value={fmt.money(totals.paid)} tone="green" detail={count(totals.n.received)} active={status === 'received'} onClick={() => toggleStatus('received')} />
      </div>

      <Card>
        <div className="space-y-3 border-b border-slate-100 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <SearchInput
              value={search}
              onChange={(v) => {
                setSearch(v);
                setParam('q', v);
              }}
              placeholder="Search number or client"
            />
            {filtersActive && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setParams(new URLSearchParams(), { replace: true });
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <FilterSelect label="Status" value={status} onChange={(v) => setParam('status', v)}>
              <option value="">All statuses</option>
              <optgroup label="Totals">
                {(Object.keys(STATUS_GROUPS) as StatusGroup[]).map((g) => (
                  <option key={g} value={g}>
                    {STATUS_GROUPS[g].label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Status">
                {STATUS_FILTERS.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_META[s].label}
                  </option>
                ))}
              </optgroup>
            </FilterSelect>
            <ClientFilter clients={clients} value={clientId} onChange={(v) => setParam('client', v)} />
            <FilterDate label="Issued from" value={from} onChange={(v) => setParam('from', v)} />
            <FilterDate label="Issued to" value={to} onChange={(v) => setParam('to', v)} />
          </div>
        </div>
        {!rows ? (
          <PageLoader />
        ) : rows.length === 0 ? (
          filtersActive ? (
            <EmptyState title="No matching invoices" message="Try adjusting your filters." />
          ) : (
            <EmptyState title="No invoices yet" message="Create your first invoice to get paid." action={<ButtonLink to="/invoices/new">New invoice</ButtonLink>} />
          )
        ) : (
          <InvoiceTable rows={rows} />
        )}
      </Card>
    </>
  );
}
