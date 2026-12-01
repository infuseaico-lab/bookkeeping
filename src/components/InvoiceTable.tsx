import { useNavigate } from 'react-router-dom';
import type { InvoiceListRow, PaymentListRow } from '../lib/types';
import { useFormat } from '../context/AuthContext';
import { methodLabel } from '../../shared/format';
import { StatusBadge } from './ui';
import { Th } from './Table';

export function InvoiceTable({ rows, showClient = true, compact = false }: { rows: InvoiceListRow[]; showClient?: boolean; compact?: boolean }) {
  const fmt = useFormat();
  const navigate = useNavigate();
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full">
        <thead className="border-y border-ink-900/[0.06] bg-paper/70">
          <tr>
            <Th>Invoice</Th>
            {showClient && <Th className="hidden sm:table-cell">Client</Th>}
            {!compact && <Th className="hidden md:table-cell">Issued</Th>}
            {!compact && <Th className="hidden md:table-cell">Due</Th>}
            <Th>Status</Th>
            <Th align="right">Total</Th>
            {!compact && <Th align="right" className="hidden lg:table-cell">Balance</Th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.id} onClick={() => navigate(`/invoices/${r.id}`)} className="cursor-pointer transition-colors hover:bg-brand-50/50">
              <td className="px-4 py-3">
                <div className="whitespace-nowrap font-medium text-slate-900">{r.invoice_number}</div>
                {showClient && <div className="text-xs text-slate-500 sm:hidden">{r.client_name}</div>}
              </td>
              {showClient && <td className="hidden px-4 py-3 text-sm text-slate-700 sm:table-cell">{r.client_name}</td>}
              {!compact && <td className="hidden whitespace-nowrap px-4 py-3 text-sm text-slate-600 md:table-cell">{fmt.date(r.issue_date)}</td>}
              {!compact && <td className="hidden whitespace-nowrap px-4 py-3 text-sm text-slate-600 md:table-cell">{fmt.date(r.due_date)}</td>}
              <td className="px-4 py-3">
                <StatusBadge status={r.display_status} />
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right text-sm font-medium tabular-nums text-slate-900">{fmt.money(r.total_cents)}</td>
              {!compact && <td className="hidden px-4 py-3 text-right text-sm tabular-nums text-slate-700 lg:table-cell">{r.status === 'void' ? '—' : fmt.money(r.balance_cents)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PaymentTable({
  rows,
  showClient = true,
  showInvoice = true,
  compact = false,
  onRowClick,
}: {
  rows: PaymentListRow[];
  showClient?: boolean;
  showInvoice?: boolean;
  compact?: boolean;
  onRowClick?: (p: PaymentListRow) => void;
}) {
  const fmt = useFormat();
  const navigate = useNavigate();
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full">
        <thead className="border-y border-ink-900/[0.06] bg-paper/70">
          <tr>
            <Th>Date</Th>
            {showInvoice && <Th>Invoice</Th>}
            {showClient && <Th className="hidden sm:table-cell">Client</Th>}
            {!compact && <Th className="hidden md:table-cell">Method</Th>}
            <Th align="right">Amount</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((p) => (
            <tr key={p.id} onClick={() => (onRowClick ? onRowClick(p) : navigate(`/invoices/${p.invoice_id}`))} className="cursor-pointer transition-colors hover:bg-brand-50/50">
              <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700">{fmt.date(p.payment_date)}</td>
              {showInvoice && (
                <td className="px-4 py-3 text-sm">
                  <span className="whitespace-nowrap font-medium text-slate-900">{p.invoice_number}</span>
                  {showClient && <div className="text-xs text-slate-500 sm:hidden">{p.client_name}</div>}
                </td>
              )}
              {showClient && <td className="hidden px-4 py-3 text-sm text-slate-700 sm:table-cell">{p.client_name}</td>}
              {!compact && (
                <td className="hidden px-4 py-3 text-sm text-slate-600 md:table-cell">
                  {methodLabel(p.method)}
                  {p.reference && <span className="text-slate-400"> · {p.reference}</span>}
                </td>
              )}
              <td className="whitespace-nowrap px-4 py-3 text-right text-sm font-medium tabular-nums text-emerald-700">{fmt.money(p.amount_cents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
