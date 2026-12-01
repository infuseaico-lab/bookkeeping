import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { InvoiceListRow, PaymentListRow } from '../lib/types';
import { useFormat } from '../context/AuthContext';
import { methodLabel } from '../../shared/format';
import { StatusBadge } from './ui';
import { Th } from './Table';

export interface RowSelection {
  selected: Set<string>;
  toggle: (id: string) => void;
  setAll: (ids: string[], on: boolean) => void;
}

export function InvoiceTable({ rows, showClient = true, compact = false, selection }: { rows: InvoiceListRow[]; showClient?: boolean; compact?: boolean; selection?: RowSelection }) {
  const fmt = useFormat();
  const navigate = useNavigate();
  const allOn = !!selection && rows.length > 0 && rows.every((r) => selection.selected.has(r.id));
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full">
        <thead className="border-y border-ink-900/[0.06] bg-paper/70">
          <tr>
            {selection && (
              <th scope="col" className="w-10 py-3 pl-4">
                <SelectBox checked={allOn} onChange={(on) => selection.setAll(rows.map((r) => r.id), on)} label="Select all invoices shown" />
              </th>
            )}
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
            <tr
              key={r.id}
              onClick={() => navigate(`/invoices/${r.id}`)}
              className={`cursor-pointer transition-colors hover:bg-brand-50/50 ${selection?.selected.has(r.id) ? 'bg-brand-50/60' : ''}`}
            >
              {selection && (
                <td className="w-10 py-3 pl-4" onClick={(e) => e.stopPropagation()}>
                  <SelectBox checked={selection.selected.has(r.id)} onChange={() => selection.toggle(r.id)} label={`Select ${r.invoice_number}`} />
                </td>
              )}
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

export function SelectBox({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      onClick={(e) => e.stopPropagation()}
      className="h-4 w-4 cursor-pointer rounded border-slate-300 text-brand-600 focus:ring-brand-500"
    />
  );
}

/** Selection state for a list; only rows still shown count as selected. */
export function useRowSelection() {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const setAll = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
      return n;
    });
  const clear = () => setSelected(new Set());
  return { selected, toggle, setAll, clear };
}

/** Bar shown above a list while rows are selected. */
export function SelectionBar({ count, noun, onClear, children }: { count: number; noun: [string, string]; onClear: () => void; children: React.ReactNode }) {
  if (!count) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-brand-200 bg-brand-50 px-4 py-2.5 text-sm">
      <span className="font-semibold text-brand-900">
        {count} {count === 1 ? noun[0] : noun[1]} selected
        <button onClick={onClear} className="ml-3 font-medium text-brand-700 underline-offset-2 hover:underline">
          Clear
        </button>
      </span>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}
