import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { startOfMonthISO, startOfYearISO, toISODate } from '../lib/dates';
import type { InvoiceListRow, PaymentListRow } from '../lib/types';
import { useAccount, useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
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
    return { outstanding, overdue, month, year, chart, aging, openCount, chartTotal };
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
      <PageHeader title={greeting} subtitle={account.business_name || undefined} />

      <section className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        {/* The one bold element: what you're owed, aged the way a bookkeeper reads it. */}
        <div className="relative overflow-hidden rounded-3xl bg-ink-900 p-6 text-white sm:p-8">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <h2 className="text-[15px] font-medium text-slate-300">Owed to you</h2>
            <Link to="/invoices?status=overdue" className="text-sm font-medium text-slate-300 underline decoration-white/20 underline-offset-4 hover:text-white hover:decoration-white/60">
              {lateCents > 0 ? `${fmt.money(lateCents)} is past due` : 'Nothing past due'}
            </Link>
          </div>
          <p className="figure-condensed mt-3 text-figure font-semibold text-white">{fmt.money(stats.outstanding)}</p>
          <p className="mt-2 text-[15px] text-slate-400">
            {stats.openCount === 0 ? 'No open invoices.' : `Across ${stats.openCount} open invoice${stats.openCount === 1 ? '' : 's'}.`}
          </p>

          <div className="mt-7 flex h-3 gap-[3px]" role="img" aria-label="Open balance by age">
            {stats.outstanding === 0 ? (
              <div className="h-full flex-1 rounded-full bg-white/10" />
            ) : (
              stats.aging
                .filter((b) => b.cents > 0)
                .map((b) => <div key={b.key} className={`h-full rounded-full ${b.bar}`} style={{ flexGrow: b.cents, flexBasis: 0, minWidth: 8 }} title={`${b.label}: ${fmt.money(b.cents)}`} />)
            )}
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            {stats.aging.map((b) => (
              <div key={b.key} className="min-w-0">
                <dt className="flex items-center gap-2 text-[13px] text-slate-400">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${b.bar}`} aria-hidden />
                  {b.label}
                </dt>
                <dd className="num mt-1 text-lg font-semibold text-white">{fmt.money(b.cents)}</dd>
                <dd className="text-xs text-slate-500">
                  {b.count} invoice{b.count === 1 ? '' : 's'}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-1">
          <Collected label="Collected this month" value={fmt.money(stats.month)} to={`/payments?from=${startOfMonthISO()}`} />
          <Collected label="Collected this year" value={fmt.money(stats.year)} to={`/payments?from=${startOfYearISO()}`} />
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
  { key: 'current', label: 'Not yet due', maxDaysLate: 0, bar: 'bg-brand-400' },
  { key: 'late30', label: '1–30 days late', maxDaysLate: 30, bar: 'bg-amber-400' },
  { key: 'late60', label: '31–60 days late', maxDaysLate: 60, bar: 'bg-orange-500' },
  { key: 'late60plus', label: 'Over 60 days late', maxDaysLate: Infinity, bar: 'bg-rose-500' },
];

function Collected({ label, value, to }: { label: string; value: string; to: string }) {
  return (
    <Link to={to} className="flex min-w-0 flex-col justify-between rounded-3xl bg-white p-4 ring-1 ring-ink-900/[0.07] transition-colors hover:ring-brand-300 sm:p-6">
      <p className="text-[13px] font-medium text-slate-500 sm:text-[15px]">{label}</p>
      <p className="figure-condensed mt-3 text-[26px] font-semibold leading-none tracking-[-0.02em] text-emerald-700 sm:mt-6 sm:text-[40px]">{value}</p>
    </Link>
  );
}
