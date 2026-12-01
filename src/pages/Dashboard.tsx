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
import { ButtonLink, Card, CardHeader, EmptyState, Icon, PageHeader, PageLoader } from '../components/ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

interface DashData {
  open: Pick<InvoiceListRow, 'balance_cents' | 'display_status'>[];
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
        supabase.from('invoice_list').select('balance_cents, display_status').in('status', ['sent', 'viewed', 'partial']),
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
    for (const r of data.open) {
      outstanding += Number(r.balance_cents);
      if (r.display_status === 'overdue') overdue += Number(r.balance_cents);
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
    return { outstanding, overdue, month, year, chart };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const compact = useMemo(() => {
    const f = new Intl.NumberFormat('en-US', { style: 'currency', currency: account.currency, notation: 'compact', maximumFractionDigits: 1 });
    return (cents: number) => f.format(cents / 100);
  }, [account.currency]);

  if (!data || !stats) return <PageLoader />;

  return (
    <>
      <PageHeader
        title={`Welcome${account.business_name ? `, ${account.business_name}` : ''}`}
        subtitle="Here's how your business is doing."
        actions={
          <ButtonLink to="/invoices/new">
            <Icon name="plus" className="h-4 w-4" /> New invoice
          </ButtonLink>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Total outstanding" value={fmt.money(stats.outstanding)} to="/invoices" />
        <StatCard label="Total overdue" value={fmt.money(stats.overdue)} to="/invoices?status=overdue" tone={stats.overdue > 0 ? 'red' : undefined} />
        <StatCard label="Collected this month" value={fmt.money(stats.month)} to={`/payments?from=${startOfMonthISO()}`} tone="green" />
        <StatCard label="Collected this year" value={fmt.money(stats.year)} to={`/payments?from=${startOfYearISO()}`} tone="green" />
      </div>

      <Card className="mb-6">
        <CardHeader title="Payments collected · last 12 months" />
        <div className="px-4 pb-4 pt-6 sm:px-6">
          <BarChart data={stats.chart} format={fmt.money} formatAxis={compact} />
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Recent invoices" action={<Link to="/invoices" className="text-sm font-medium text-brand-600 hover:text-brand-700">View all</Link>} />
          {data.recentInvoices.length ? (
            <InvoiceTable rows={data.recentInvoices} compact />
          ) : (
            <EmptyState title="No invoices yet" action={<ButtonLink to="/invoices/new">Create an invoice</ButtonLink>} />
          )}
        </Card>
        <Card>
          <CardHeader title="Recent payments" action={<Link to="/payments" className="text-sm font-medium text-brand-600 hover:text-brand-700">View all</Link>} />
          {data.recentPayments.length ? <PaymentTable rows={data.recentPayments} compact /> : <EmptyState title="No payments yet" />}
        </Card>
      </div>
    </>
  );
}

function StatCard({ label, value, to, tone }: { label: string; value: string; to: string; tone?: 'red' | 'green' }) {
  return (
    <Link to={to} className="rounded-xl bg-white px-5 py-4 shadow-sm ring-1 ring-slate-200 transition hover:ring-brand-200">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1.5 text-xl font-semibold tabular-nums sm:text-2xl ${tone === 'red' ? 'text-rose-700' : tone === 'green' ? 'text-emerald-700' : 'text-slate-900'}`}>{value}</p>
    </Link>
  );
}
