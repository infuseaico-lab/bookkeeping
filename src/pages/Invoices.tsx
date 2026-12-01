import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { STATUS_FILTERS, STATUS_GROUPS, STATUS_META, matchesStatusFilter, type StatusGroup } from '../lib/status';
import type { InvoiceListRow } from '../lib/types';
import { sanitizeSearch, useClientOptions } from '../lib/useClientOptions';
import { useAccount, useFormat } from '../context/AuthContext';
import { canRemind, defaultEmail, sendInvoiceEmail } from '../lib/invoiceEmail';
import { IS_DEMO } from '../lib/demo';
import { useUI } from '../context/UIContext';
import { InvoiceTable, SelectionBar, useRowSelection } from '../components/InvoiceTable';
import { ClientFilter, FilterDate, FilterSelect, SummaryTile } from '../components/Filters';
import { SearchInput } from '../components/Table';
import { Button, ButtonLink, Card, EmptyState, Icon, PageHeader, PageLoader } from '../components/ui';

export default function InvoicesPage() {
  const fmt = useFormat();
  const { toast, confirm } = useUI();
  const selection = useRowSelection();
  const [deleting, setDeleting] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const account = useAccount();
  const [reload, setReload] = useState(0);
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
  }, [clientId, from, to, search, toast, reload]);

  const rows = useMemo(() => baseRows?.filter((r) => matchesStatusFilter(r, status)) ?? null, [baseRows, status]);

  const totals = useMemo(() => {
    const t = { total: 0, outstanding: 0, paid: 0, n: { billed: 0, outstanding: 0, received: 0 } };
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
    }
    return t;
  }, [baseRows]);

  const selectedRows = (rows ?? []).filter((r) => selection.selected.has(r.id));

  const deleteSelected = async () => {
    const n = selectedRows.length;
    const withPayments = selectedRows.filter((r) => Number(r.amount_paid_cents) > 0);
    const paidCents = withPayments.reduce((s, r) => s + Number(r.amount_paid_cents), 0);
    const ok = await confirm({
      title: `Delete ${n} invoice${n === 1 ? '' : 's'}?`,
      message: (
        <>
          <p>
            {selectedRows
              .slice(0, 6)
              .map((r) => r.invoice_number)
              .join(', ')}
            {n > 6 ? ` and ${n - 6} more` : ''} will be permanently deleted with their line items.
          </p>
          {withPayments.length > 0 && (
            <p className="mt-2 font-medium text-rose-700">
              {withPayments.length} of them have payments ({fmt.money(paidCents)} in total), which will be deleted too.
            </p>
          )}
          <p className="mt-2">This can’t be undone.</p>
        </>
      ),
      confirmLabel: `Delete ${n} invoice${n === 1 ? '' : 's'}`,
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    const { error } = await supabase.from('invoices').delete().in('id', selectedRows.map((r) => r.id));
    setDeleting(false);
    if (error) return toast(friendlyError(error), 'error');
    toast(`${n} invoice${n === 1 ? '' : 's'} deleted`);
    selection.clear();
    setReload((x) => x + 1);
  };

  // Drafts get the invoice email (and become Sent); unpaid sent invoices get a payment reminder.
  const emailSelected = async () => {
    const plan = selectedRows.map((r) => ({
      row: r,
      kind: r.status === 'draft' ? ('invoice' as const) : canRemind(r) ? ('reminder' as const) : null,
    }));
    const noEmail = plan.filter((p) => p.kind && !p.row.client_email);
    const todo = plan.filter((p) => p.kind && p.row.client_email);
    const skipped = plan.filter((p) => !p.kind);
    const invoices = todo.filter((p) => p.kind === 'invoice').length;
    const reminders = todo.length - invoices;
    if (!todo.length) {
      await confirm({
        title: 'Nothing to email',
        message: noEmail.length
          ? `The selected client${noEmail.length === 1 ? ' has' : 's have'} no email address. Add one on the client page first.`
          : 'Only drafts (sent as invoices) and unpaid invoices (sent a reminder) can be emailed from here. Paid and void invoices are skipped.',
        confirmLabel: 'OK',
        cancelLabel: 'Close',
      });
      return;
    }
    const ok = await confirm({
      title: `Email ${count(todo.length)}?`,
      message: (
        <>
          <ul className="list-disc space-y-1 pl-5">
            {invoices > 0 && <li>{count(invoices)} (drafts) will be sent to the client and marked as sent.</li>}
            {reminders > 0 && (
              <li>
                {reminders} payment reminder{reminders === 1 ? '' : 's'} for unpaid invoices.
              </li>
            )}
          </ul>
          {(skipped.length > 0 || noEmail.length > 0) && (
            <p className="mt-2 text-slate-500">
              Skipped: {[skipped.length && `${skipped.length} paid or void`, noEmail.length && `${noEmail.length} with no client email`].filter(Boolean).join(', ')}.
            </p>
          )}
          <p className="mt-2 text-slate-500">Each email uses your default wording from Settings → Email, with the PDF attached.</p>
        </>
      ),
      confirmLabel: `Send ${todo.length} email${todo.length === 1 ? '' : 's'}`,
    });
    if (!ok) return;
    setEmailing(true);
    let sent = 0;
    let failure: string | null = null;
    for (const { row, kind } of todo) {
      const { subject, message } = defaultEmail(kind!, row, account, fmt);
      try {
        await sendInvoiceEmail({ invoice_id: row.id, kind: kind!, to: [row.client_email], subject, message, attach_pdf: true });
        sent++;
      } catch (e) {
        failure = `${row.invoice_number}: ${(e as Error).message}`;
        break; // a setup problem would fail every email the same way
      }
    }
    setEmailing(false);
    if (sent) toast(IS_DEMO ? `Demo: ${sent} email${sent === 1 ? '' : 's'} logged, nothing was actually sent.` : `${sent} email${sent === 1 ? '' : 's'} sent`, IS_DEMO ? 'info' : 'success');
    if (failure) toast(`Stopped after ${sent} of ${todo.length}. ${failure}`, 'error');
    selection.clear();
    setReload((x) => x + 1);
  };

  const count = (n: number) => `${n} invoice${n === 1 ? '' : 's'}`;
  const toggleStatus = (v: StatusGroup) => setParam('status', status === v ? '' : v);

  const filtersActive = Boolean(status || clientId || from || to || search);

  return (
    <>
      <PageHeader
        title="Invoices"
        actions={
          <>
            <ButtonLink to="/import?tab=invoices" variant="secondary">
              <Icon name="download" className="h-4 w-4 rotate-180" /> Import
            </ButtonLink>
            <ButtonLink to="/invoices/new">
              <Icon name="plus" className="h-4 w-4" /> New invoice
            </ButtonLink>
          </>
        }
      />

      <div className="mb-6 grid grid-cols-3 gap-2 sm:gap-3">
        <SummaryTile label="Invoiced" value={fmt.money(totals.total)} detail={count(totals.n.billed)} active={status === 'billed'} onClick={() => toggleStatus('billed')} />
        <SummaryTile
          label="Outstanding"
          value={fmt.money(totals.outstanding)}
          tone="amber"
          detail={count(totals.n.outstanding)}
          active={status === 'outstanding'}
          onClick={() => toggleStatus('outstanding')}
        />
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
          <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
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
          <>
            <SelectionBar count={selectedRows.length} noun={['invoice', 'invoices']} onClear={selection.clear}>
              <Button size="sm" variant="secondary" onClick={emailSelected} loading={emailing}>
                <Icon name="mail" className="h-4 w-4" /> Email
              </Button>
              <Button size="sm" variant="danger" onClick={deleteSelected} loading={deleting}>
                <Icon name="trash" className="h-4 w-4" /> Delete
              </Button>
            </SelectionBar>
            <InvoiceTable rows={rows} selection={selection} sortable />
          </>
        )}
      </Card>
    </>
  );
}
