import type { DisplayStatus } from './types';

export const STATUS_META: Record<DisplayStatus, { label: string; className: string }> = {
  draft: { label: 'Draft', className: 'bg-slate-100 text-slate-700 ring-slate-200' },
  sent: { label: 'Sent', className: 'bg-sky-50 text-sky-700 ring-sky-200' },
  viewed: { label: 'Viewed', className: 'bg-violet-50 text-violet-700 ring-violet-200' },
  partial: { label: 'Partially Paid', className: 'bg-amber-50 text-amber-800 ring-amber-200' },
  paid: { label: 'Paid', className: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  overdue: { label: 'Overdue', className: 'bg-rose-50 text-rose-700 ring-rose-200' },
  void: { label: 'Void', className: 'bg-slate-100 text-slate-500 ring-slate-200 line-through' },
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
