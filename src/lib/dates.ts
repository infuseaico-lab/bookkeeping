import { PAYMENT_TERMS } from '../../shared/format';
import type { PaymentTerms } from './types';

const pad = (n: number) => String(n).padStart(2, '0');

export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayISO(): string {
  return toISODate(new Date());
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return toISODate(new Date(y, m - 1, d + days));
}

export function dueDateForTerms(issueDate: string, terms: PaymentTerms): string | null {
  const t = PAYMENT_TERMS.find((x) => x.value === terms);
  if (!t || t.days === null) return null;
  return addDays(issueDate, t.days);
}

export function startOfMonthISO(d = new Date()): string {
  return toISODate(new Date(d.getFullYear(), d.getMonth(), 1));
}

export function startOfYearISO(d = new Date()): string {
  return toISODate(new Date(d.getFullYear(), 0, 1));
}
