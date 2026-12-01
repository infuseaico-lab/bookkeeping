import { describe, expect, it } from 'vitest';
import { matchesStatusFilter } from './status';

const row = (status: string, display_status: string, balance_cents: number, amount_paid_cents: number) => ({ status, display_status, balance_cents, amount_paid_cents });
const rows = [
  row('draft', 'draft', 500, 0),
  row('sent', 'sent', 1000, 0),
  row('sent', 'overdue', 2000, 0),
  row('partial', 'partial', 300, 700),
  row('paid', 'paid', 0, 900),
  row('void', 'void', 400, 0),
];
const pick = (f: string) => rows.filter((r) => matchesStatusFilter(r, f)).map((r) => r.display_status);

describe('status filters behind the invoice tiles', () => {
  it('outstanding = sent invoices with a balance, including overdue; never drafts or void', () => {
    expect(pick('outstanding')).toEqual(['sent', 'overdue', 'partial']);
  });
  it('invoiced = everything except drafts and void', () => {
    expect(pick('billed')).toEqual(['sent', 'overdue', 'partial', 'paid']);
  });
  it('paid tile = invoices with any payment received', () => {
    expect(pick('received')).toEqual(['partial', 'paid']);
  });
  it('single statuses and no filter still work', () => {
    expect(pick('overdue')).toEqual(['overdue']);
    expect(pick('')).toHaveLength(rows.length);
  });
});
