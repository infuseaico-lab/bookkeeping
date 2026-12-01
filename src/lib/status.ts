import type { DisplayStatus } from './types';

export const STATUS_META: Record<DisplayStatus, { label: string; className: string; dot: string }> = {
  draft: { label: 'Draft', className: 'bg-slate-100 text-slate-600', dot: 'bg-slate-400' },
  sent: { label: 'Sent', className: 'bg-brand-50 text-brand-800', dot: 'bg-brand-500' },
  viewed: { label: 'Viewed', className: 'bg-violet-50 text-violet-700', dot: 'bg-violet-500' },
  partial: { label: 'Partially paid', className: 'bg-amber-50 text-amber-800', dot: 'bg-amber-500' },
  paid: { label: 'Paid', className: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' },
  overdue: { label: 'Overdue', className: 'bg-rose-50 text-rose-700', dot: 'bg-rose-500' },
  void: { label: 'Void', className: 'bg-slate-100 text-slate-400 line-through', dot: 'bg-slate-300' },
};

export const STATUS_FILTERS: DisplayStatus[] = ['draft', 'sent', 'viewed', 'partial', 'paid', 'overdue', 'void'];

export function clientDisplayName(c: { company_name?: string | null; first_name?: string; last_name?: string }): string {
  const company = (c.company_name ?? '').trim();
  if (company) return company;
  return `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim() || 'Unnamed client';
}

export function formatAddress(a: {
  address_line1?: string;
  address_line2?: string;
  city?: string;
  state?: string;
  zip?: string;
  country?: string;
}): string[] {
  const cityLine = [a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [a.address_line1, a.address_line2, cityLine, a.country].filter((x): x is string => Boolean(x && x.trim()));
}

/**
 * Filters behind the invoice summary tiles. Each matches exactly the invoices its tile adds up,
 * so clicking a tile lists the invoices behind its figure.
 */
export const STATUS_GROUPS = {
  billed: { label: 'Invoiced (sent, not void)', match: (r: { status: string }) => r.status !== 'draft' && r.status !== 'void' },
  outstanding: {
    label: 'Outstanding (unpaid balance)',
    match: (r: { status: string; balance_cents: number }) => ['sent', 'viewed', 'partial'].includes(r.status) && Number(r.balance_cents) > 0,
  },
  received: { label: 'With payments received', match: (r: { status: string; amount_paid_cents: number }) => r.status !== 'void' && Number(r.amount_paid_cents) > 0 },
} as const;
export type StatusGroup = keyof typeof STATUS_GROUPS;

/** True when a row passes the Status filter, which is either a status group or a single status. */
export function matchesStatusFilter(r: { status: string; display_status: string; balance_cents: number; amount_paid_cents: number }, filter: string): boolean {
  if (!filter) return true;
  if (filter in STATUS_GROUPS) return STATUS_GROUPS[filter as StatusGroup].match(r);
  return r.display_status === filter;
}
