import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { STATUS_FILTERS, STATUS_META } from '../lib/status';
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
  const [rows, setRows] = useState<InvoiceListRow[] | null>(null);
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
      if (status) q = q.eq('display_status', status);
      if (clientId) q = q.eq('client_id', clientId);
      if (from) q = q.gte('issue_date', from);
      if (to) q = q.lte('issue_date', to);
      const term = sanitizeSearch(search);
      if (term) q = q.or(`invoice_number.ilike.*${term}*,client_name.ilike.*${term}*`);
      const { data, error } = await q;
      if (error) toast(friendlyError(error), 'error');
      setRows((data as InvoiceListRow[]) ?? []);
    }, 200);
    return () => clearTimeout(handle);
  }, [status, clientId, from, to, search, toast]);

  const totals = useMemo(() => {
    const t = { total: 0, outstanding: 0, overdue: 0, paid: 0 };
    for (const r of rows ?? []) {
      if (r.status === 'void') continue;
      t.paid += Number(r.amount_paid_cents);
      if (r.status === 'draft') continue;
      t.total += Number(r.total_cents);
      t.outstanding += Number(r.balance_cents);
      if (r.display_status === 'overdue') t.overdue += Number(r.balance_cents);
    }
    return t;
  }, [rows]);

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
        <SummaryTile label="Invoiced" value={fmt.money(totals.total)} />
        <SummaryTile label="Outstanding" value={fmt.money(totals.outstanding)} tone="amber" />
        <SummaryTile label="Overdue" value={fmt.money(totals.overdue)} tone="red" />
        <SummaryTile label="Paid" value={fmt.money(totals.paid)} tone="green" />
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
              {STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>
                  {STATUS_META[s].label}
                </option>
              ))}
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
