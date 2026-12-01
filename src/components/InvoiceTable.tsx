import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { InvoiceListRow, PaymentListRow } from '../lib/types';
import { useFormat } from '../context/AuthContext';
import { methodLabel } from '../../shared/format';
import { StatusBadge } from './ui';
import { SortHeader, Th, compareText, useSort } from './Table';
import { STATUS_FILTERS } from '../lib/status';

export interface RowSelection {
  selected: Set<string>;
  toggle: (id: string) => void;
  setAll: (ids: string[], on: boolean) => void;
}

type InvoiceSortKey = 'number' | 'client' | 'issued' | 'due' | 'status' | 'total' | 'balance';
// Status sorts in lifecycle order: Draft, Sent, Viewed, Partially paid, Paid, Overdue, Void.
const statusRank = (s: string) => STATUS_FILTERS.indexOf(s as (typeof STATUS_FILTERS)[number]);
function compareInvoices(key: InvoiceSortKey, a: InvoiceListRow, b: InvoiceListRow): number {
  switch (key) {
    case 'number':
      return compareText(a.invoice_number, b.invoice_number);
    case 'client':
      return compareText(a.client_name, b.client_name);
    case 'issued':
      return a.issue_date.localeCompare(b.issue_date);
    case 'due':
      return a.due_date.localeCompare(b.due_date);
    case 'status':
      return statusRank(a.display_status) - statusRank(b.display_status);
    case 'total':
      return Number(a.total_cents) - Number(b.total_cents);
    case 'balance':
      return (a.status === 'void' ? -1 : Number(a.balance_cents)) - (b.status === 'void' ? -1 : Number(b.balance_cents));
  }
}

export function InvoiceTable({
  rows: input,
  showClient = true,
  compact = false,
  selection,
  sortable = false,
}: {
  rows: InvoiceListRow[];
  showClient?: boolean;
  compact?: boolean;
  selection?: RowSelection;
  /** Click column titles to sort. */
  sortable?: boolean;
}) {
  const fmt = useFormat();
  const navigate = useNavigate();
  const { sorted, header } = useSort<InvoiceSortKey, InvoiceListRow>(input, { key: 'issued', desc: true }, ['issued', 'due', 'total', 'balance'], compareInvoices);
  const rows = sortable ? sorted : input;
  const H = ({ k, label, align, className }: { k: InvoiceSortKey; label: string; align?: 'left' | 'right'; className?: string }) =>
    sortable ? <SortHeader label={label} align={align} className={className} {...header(k)} /> : <Th align={align} className={className}>{label}</Th>;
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
            {H({ k: 'number', label: 'Invoice' })}
            {showClient && H({ k: 'client', label: 'Client', className: 'hidden sm:table-cell' })}
            {!compact && H({ k: 'issued', label: 'Issued', className: 'hidden md:table-cell' })}
            {!compact && H({ k: 'due', label: 'Due', className: 'hidden md:table-cell' })}
            {H({ k: 'status', label: 'Status' })}
            {H({ k: 'total', label: 'Total', align: 'right' })}
            {!compact && H({ k: 'balance', label: 'Balance', align: 'right', className: 'hidden lg:table-cell' })}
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

type PaymentSortKey = 'date' | 'invoice' | 'client' | 'method' | 'amount';
function comparePayments(key: PaymentSortKey, a: PaymentListRow, b: PaymentListRow): number {
  switch (key) {
    case 'date':
      return a.payment_date.localeCompare(b.payment_date);
    case 'invoice':
      return compareText(a.invoice_number, b.invoice_number);
    case 'client':
      return compareText(a.client_name, b.client_name);
    case 'method':
      return compareText(methodLabel(a.method), methodLabel(b.method));
    case 'amount':
      return Number(a.amount_cents) - Number(b.amount_cents);
  }
}

export function PaymentTable({
  rows: input,
  showClient = true,
  showInvoice = true,
  compact = false,
  onRowClick,
  sortable = false,
}: {
  rows: PaymentListRow[];
  showClient?: boolean;
  showInvoice?: boolean;
  compact?: boolean;
  onRowClick?: (p: PaymentListRow) => void;
  /** Click column titles to sort. */
  sortable?: boolean;
}) {
  const fmt = useFormat();
  const navigate = useNavigate();
  const { sorted, header } = useSort<PaymentSortKey, PaymentListRow>(input, { key: 'date', desc: true }, ['date', 'amount'], comparePayments);
  const rows = sortable ? sorted : input;
  const H = ({ k, label, align, className }: { k: PaymentSortKey; label: string; align?: 'left' | 'right'; className?: string }) =>
    sortable ? <SortHeader label={label} align={align} className={className} {...header(k)} /> : <Th align={align} className={className}>{label}</Th>;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full">
        <thead className="border-y border-ink-900/[0.06] bg-paper/70">
          <tr>
            {H({ k: 'date', label: 'Date' })}
            {showInvoice && H({ k: 'invoice', label: 'Invoice' })}
            {showClient && H({ k: 'client', label: 'Client', className: 'hidden sm:table-cell' })}
            {!compact && H({ k: 'method', label: 'Method', className: 'hidden md:table-cell' })}
            {H({ k: 'amount', label: 'Amount', align: 'right' })}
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
