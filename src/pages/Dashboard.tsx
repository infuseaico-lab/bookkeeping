import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { startOfMonthISO, startOfYearISO, toISODate } from '../lib/dates';
import type { InvoiceListRow, PaymentListRow } from '../lib/types';
import { useAccount, useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { useAppTheme } from '../context/ThemeContext';
import { SittingDog } from '../components/DogArt';
import BarChart, { type BarDatum } from '../components/BarChart';
import { InvoiceTable, PaymentTable } from '../components/InvoiceTable';
import { ButtonLink, Card, CardHeader, EmptyState, PageHeader, PageLoader } from '../components/ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

interface DashData {
  open: Pick<InvoiceListRow, 'balance_cents' | 'display_status' | 'due_date'>[];
  payments: { payment_date: string; amount_cents: number }[];
  recentInvoices: InvoiceListRow[];
  recentPayments: PaymentListRow[];
}

export default function DashboardPage() {
  const account = useAccount();
  const fmt = useFormat();
  const { toast } = useUI();
  const { theme } = useAppTheme();
  const [data, setData] = useState<DashData | null>(null);

  const now = new Date();
  const chartStart = toISODate(new Date(now.getFullYear(), now.getMonth() - 11, 1));

  useEffect(() => {
    (async () => {
      const [open, pays, ri, rp] = await Promise.all([
        supabase.from('invoice_list').select('balance_cents, display_status, due_date').in('status', ['sent', 'viewed', 'partial']),
        supabase.from('payments').select('payment_date, amount_cents').gte('payment_date', chartStart < startOfYearISO() ? chartStart : startOfYearISO()),
        supabase.from('invoice_list').select('*').order('created_at', { ascending: false }).limit(5),
        supabase.from('payment_list').select('*').order('payment_date', { ascending: false }).order('created_at', { ascending: false }).limit(5),
      ]);
      const err = open.error || pays.error || ri.error || rp.error;
      if (err) toast(friendlyError(err), 'error');
      setData({
        open: (open.data as DashData['open']) ?? [],
        payments: (pays.data as DashData['payments']) ?? [],
        recentInvoices: (ri.data as InvoiceListRow[]) ?? [],
        recentPayments: (rp.data as PaymentListRow[]) ?? [],
      });
    })();
  }, [chartStart, toast]);

  const stats = useMemo(() => {
    if (!data) return null;
    const monthStart = startOfMonthISO();
    const yearStart = startOfYearISO();
    let outstanding = 0;
    let overdue = 0;
    const today = toISODate(new Date());
    const aging = AGING.map((b) => ({ ...b, cents: 0, count: 0 }));
    for (const r of data.open) {
      const bal = Number(r.balance_cents);
      if (bal <= 0) continue;
      outstanding += bal;
      if (r.display_status === 'overdue') overdue += bal;
      const late = Math.floor((Date.parse(today) - Date.parse(r.due_date)) / 86400000);
      const bucket = aging.find((b) => late <= b.maxDaysLate) ?? aging[aging.length - 1];
      bucket.cents += bal;
      bucket.count += 1;
    }
    let month = 0;
    let year = 0;
    const buckets = new Map<string, number>();
    for (const p of data.payments) {
      const amt = Number(p.amount_cents);
      if (p.payment_date >= monthStart) month += amt;
      if (p.payment_date >= yearStart) year += amt;
      const k = p.payment_date.slice(0, 7);
      buckets.set(k, (buckets.get(k) ?? 0) + amt);
    }
    const chart: BarDatum[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = toISODate(d).slice(0, 7);
      chart.push({ key, label: MONTHS[d.getMonth()].slice(0, 3), fullLabel: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, value: buckets.get(key) ?? 0 });
    }
    const openCount = aging.reduce((n, b) => n + b.count, 0);
    const chartTotal = chart.reduce((n, d) => n + d.value, 0);
    const prev = chart[chart.length - 2];
    const lastMonth = { cents: prev.value, name: prev.fullLabel.split(' ')[0] };
    return { outstanding, overdue, month, year, chart, aging, openCount, chartTotal, lastMonth };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const compact = useMemo(() => {
    const f = new Intl.NumberFormat('en-US', { style: 'currency', currency: account.currency, notation: 'compact', maximumFractionDigits: 1 });
    return (cents: number) => f.format(cents / 100);
  }, [account.currency]);

  if (!data || !stats) return <PageLoader />;

  const lateCents = stats.aging.slice(1).reduce((n, b) => n + b.cents, 0);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <>
      <PageHeader
        title={greeting}
        subtitle={account.business_name || undefined}
        actions={theme === 'dog' ? <SittingDog letter className="-mb-7 -mt-4 h-20 w-20 sm:h-24 sm:w-24" title="A dog bringing in the mail" /> : undefined}
      />

      <section className="mb-6 overflow-hidden rounded-3xl bg-white ring-1 ring-ink-900/[0.07]" aria-labelledby="owed-heading">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_320px]">
          {/* Receivables: the total, then the same money split by how late it is. */}
          <div className="min-w-0 p-6 sm:p-8">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <h2 id="owed-heading" className="text-[15px] font-semibold text-ink-900">
                Owed to you
              </h2>
              <Link to="/invoices" className="text-sm font-semibold text-brand-600 hover:text-brand-700">
                Open invoices
              </Link>
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3">
              <p className="figure-condensed text-figure font-semibold text-ink-900">{fmt.money(stats.outstanding)}</p>
              <div className="pb-1.5 text-sm">
                <p className="text-slate-500">
                  {stats.openCount === 0 ? 'No open invoices' : `${stats.openCount} open invoice${stats.openCount === 1 ? '' : 's'}`}
                </p>
                {lateCents > 0 ? (
                  <Link to="/invoices?status=overdue" className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-100">
                    <span className="h-1.5 w-1.5 rounded-full bg-rose-500" aria-hidden />
                    {fmt.money(lateCents)} past due
                  </Link>
                ) : (
                  <p className="mt-1 font-medium text-emerald-700">Nothing past due</p>
                )}
              </div>
            </div>

            <AgingColumns buckets={stats.aging} money={fmt.money} />
          </div>

          {/* Collections, compared with last month. */}
          <div className="flex min-w-0 flex-col border-t border-ink-900/[0.07] bg-paper/70 p-6 sm:p-8 lg:border-l lg:border-t-0">
            <h2 className="text-[15px] font-semibold text-ink-900">Collected</h2>
            <div className="mt-4 grid grid-cols-2 gap-6 lg:grid-cols-1">
              <Link to={`/payments?from=${startOfMonthISO()}`} className="group min-w-0">
                <p className="text-sm text-slate-500">This month</p>
                <p className="figure-condensed mt-1 text-[28px] font-semibold leading-none text-emerald-700 group-hover:text-emerald-800 sm:text-[44px]">{fmt.money(stats.month)}</p>
                <p className="mt-2 text-[13px] text-slate-500">
                  {fmt.money(stats.lastMonth.cents)} in {stats.lastMonth.name}
                </p>
              </Link>
              <Link to={`/payments?from=${startOfYearISO()}`} className="group min-w-0 lg:border-t lg:border-ink-900/[0.07] lg:pt-6">
                <p className="text-sm text-slate-500">This year</p>
                <p className="figure-condensed mt-1 text-[28px] font-semibold leading-none text-ink-900 group-hover:text-brand-700 sm:text-[44px]">{fmt.money(stats.year)}</p>
                <p className="mt-2 text-[13px] text-slate-500">Since January 1</p>
              </Link>
            </div>
          </div>
        </div>
      </section>

      <Card className="mb-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5 sm:px-6">
          <h2 className="text-[15px] font-semibold text-ink-900">Payments collected, last 12 months</h2>
          <p className="num text-sm text-slate-500">{fmt.money(stats.chartTotal)} total</p>
        </div>
        <div className="px-4 pb-5 pt-6 sm:px-6">
          <BarChart data={stats.chart} format={fmt.money} formatAxis={compact} />
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Recent invoices" action={<Link to="/invoices" className="text-sm font-semibold text-brand-600 hover:text-brand-700">View all</Link>} />
          {data.recentInvoices.length ? (
            <InvoiceTable rows={data.recentInvoices} compact />
          ) : (
            <EmptyState title="No invoices yet" action={<ButtonLink to="/invoices/new">Create an invoice</ButtonLink>} />
          )}
        </Card>
        <Card>
          <CardHeader title="Recent payments" action={<Link to="/payments" className="text-sm font-semibold text-brand-600 hover:text-brand-700">View all</Link>} />
          {data.recentPayments.length ? <PaymentTable rows={data.recentPayments} compact /> : <EmptyState title="No payments yet" message="Payments you record or receive online appear here." />}
        </Card>
      </div>
    </>
  );
}

const AGING = [
  { key: 'current', label: 'Not yet due', maxDaysLate: 0, bar: 'bg-current' },
  { key: 'late30', label: '1–30 days late', maxDaysLate: 30, bar: 'bg-amber-400' },
  { key: 'late60', label: '31–60 days late', maxDaysLate: 60, bar: 'bg-orange-500' },
  { key: 'late60plus', label: 'Over 60 days late', maxDaysLate: Infinity, bar: 'bg-rose-500' },
];

function AgingColumns({ buckets, money }: { buckets: (typeof AGING[number] & { cents: number; count: number })[]; money: (c: number) => string }) {
  const max = Math.max(...buckets.map((b) => b.cents), 1);
  return (
    <div className="mt-8">
      <p className="sr-only">Open balance by how late it is</p>
      <div className="grid grid-cols-4 gap-2 sm:gap-4">
        {buckets.map((b) => {
          const pct = (b.cents / max) * 100;
          return (
            <Link
              key={b.key}
              to={b.key === 'current' ? '/invoices' : '/invoices?status=overdue'}
              className="group flex min-w-0 flex-col rounded-xl p-1.5 -m-1.5 hover:bg-paper focus-visible:bg-paper"
              aria-label={`${b.label}: ${money(b.cents)}, ${b.count} invoice${b.count === 1 ? '' : 's'}`}
            >
              <div className="flex h-28 flex-col justify-end border-b border-slate-300 sm:h-36">
                <p className="num mb-1.5 truncate text-[13px] font-semibold text-ink-900 sm:text-[15px]">{money(b.cents)}</p>
                <div
                  className={`w-full rounded-t-lg ${b.cents > 0 ? b.bar : 'bg-slate-200'}`}
                  style={{ height: b.cents > 0 ? `max(${pct * 0.72}%, 6px)` : 2 }}
                />
              </div>
              <p className="mt-2 text-[13px] font-medium leading-snug text-ink-800">{b.label}</p>
              <p className="text-xs text-slate-500">
                {b.count} invoice{b.count === 1 ? '' : 's'}
              </p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
