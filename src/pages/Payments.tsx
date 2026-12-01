import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import type { PaymentListRow } from '../lib/types';
import { useClientOptions } from '../lib/useClientOptions';
import { PAYMENT_METHODS } from '../../shared/format';
import { useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { PaymentTable } from '../components/InvoiceTable';
import PaymentFormModal from '../components/PaymentFormModal';
import { ClientFilter, FilterDate, FilterSelect, SummaryTile } from '../components/Filters';
import { Button, ButtonLink, Card, EmptyState, Icon, PageHeader, PageLoader } from '../components/ui';

export default function PaymentsPage() {
  const fmt = useFormat();
  const { toast } = useUI();
  const clients = useClientOptions();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<PaymentListRow[] | null>(null);
  const [modal, setModal] = useState<{ open: boolean; payment: PaymentListRow | null }>({ open: false, payment: null });

  const clientId = params.get('client') ?? '';
  const method = params.get('method') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    let q = supabase.from('payment_list').select('*').order('payment_date', { ascending: false }).order('created_at', { ascending: false }).limit(1000);
    if (clientId) q = q.eq('client_id', clientId);
    if (method) q = q.eq('method', method);
    if (from) q = q.gte('payment_date', from);
    if (to) q = q.lte('payment_date', to);
    const { data, error } = await q;
    if (error) toast(friendlyError(error), 'error');
    setRows((data as PaymentListRow[]) ?? []);
  }, [clientId, method, from, to, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const total = useMemo(() => (rows ?? []).reduce((s, p) => s + Number(p.amount_cents), 0), [rows]);
  const filtersActive = Boolean(clientId || method || from || to);

  return (
    <>
      <PageHeader
        title="Payments"
        actions={
          <>
            <ButtonLink to="/import?tab=payments" variant="secondary">
              <Icon name="download" className="h-4 w-4 rotate-180" /> Import
            </ButtonLink>
            <Button onClick={() => setModal({ open: true, payment: null })}>
              <Icon name="plus" className="h-4 w-4" /> Record payment
            </Button>
          </>
        }
      />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryTile label={filtersActive ? 'Collected (filtered)' : 'Total collected'} value={fmt.money(total)} tone="green" />
        <SummaryTile label="Payments" value={String(rows?.length ?? 0)} />
      </div>
      <Card>
        <div className="border-b border-slate-100 p-4">
          <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
            <FilterDate label="From" value={from} onChange={(v) => setParam('from', v)} />
            <FilterDate label="To" value={to} onChange={(v) => setParam('to', v)} />
            <ClientFilter clients={clients} value={clientId} onChange={(v) => setParam('client', v)} />
            <FilterSelect label="Method" value={method} onChange={(v) => setParam('method', v)}>
              <option value="">All methods</option>
              {PAYMENT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </FilterSelect>
          </div>
          {filtersActive && (
            <Button variant="ghost" size="sm" className="mt-3" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
              Clear filters
            </Button>
          )}
        </div>
        {!rows ? (
          <PageLoader />
        ) : rows.length === 0 ? (
          <EmptyState title={filtersActive ? 'No matching payments' : 'No payments yet'} message={filtersActive ? 'Try adjusting your filters.' : 'Payments you record or receive online appear here.'} />
        ) : (
          <PaymentTable rows={rows} onRowClick={(p) => setModal({ open: true, payment: p })} sortable />
        )}
      </Card>
      <PaymentFormModal
        open={modal.open}
        payment={modal.payment}
        onClose={() => setModal({ open: false, payment: null })}
        onSaved={() => {
          setModal({ open: false, payment: null });
          void load();
        }}
      />
    </>
  );
}
