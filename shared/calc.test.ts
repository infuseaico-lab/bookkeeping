import { describe, expect, it } from 'vitest';
import { calcInvoice, lineTotal, roundDiv } from './calc';

describe('roundDiv', () => {
  it('rounds half away from zero', () => {
    expect(roundDiv(5n, 2n)).toBe(3n);
    expect(roundDiv(-5n, 2n)).toBe(-3n);
    expect(roundDiv(4n, 3n)).toBe(1n);
    expect(roundDiv(7n, 0n)).toBe(0n);
  });
});

describe('calcInvoice', () => {
  it('computes line totals with fractional quantities', () => {
    expect(lineTotal(1.5, 3333)).toBe(5000); // 4999.5 -> 5000
    expect(lineTotal(0.333, 100)).toBe(33);
  });

  it('applies percent discount before per-line tax', () => {
    const t = calcInvoice(
      [
        { quantity: 2, rate_cents: 5000, tax_rate: 10 },
        { quantity: 1, rate_cents: 10000, tax_rate: 0 },
      ],
      { type: 'percent', percent: 10, fixed_cents: 0 },
    );
    expect(t.subtotal).toBe(20000);
    expect(t.discount).toBe(2000);
    expect(t.tax).toBe(900); // 10000 * 0.9 * 10%
    expect(t.total).toBe(18900);
  });

  it('caps a fixed discount at the subtotal', () => {
    const t = calcInvoice([{ quantity: 1, rate_cents: 1000, tax_rate: 5 }], {
      type: 'fixed',
      percent: 0,
      fixed_cents: 5000,
    });
    expect(t.discount).toBe(1000);
    expect(t.total).toBe(0);
  });

  it('handles 3-decimal tax rates exactly', () => {
    const t = calcInvoice([{ quantity: 1, rate_cents: 1000, tax_rate: 8.875 }], {
      type: 'none',
      percent: 0,
      fixed_cents: 0,
    });
    expect(t.tax).toBe(89); // 88.75 -> 89
    expect(t.total).toBe(1089);
  });

  it('returns zeros for an empty invoice', () => {
    const t = calcInvoice([], { type: 'percent', percent: 50, fixed_cents: 0 });
    expect(t).toMatchObject({ subtotal: 0, discount: 0, tax: 0, total: 0 });
  });
});

describe('parity with SQL recalc_invoice', () => {
  it('matches the database result for a mixed invoice', () => {
    const t = calcInvoice(
      [
        { quantity: 2, rate_cents: 5000, tax_rate: 10 },
        { quantity: 1.5, rate_cents: 3333, tax_rate: 8.875 },
      ],
      { type: 'percent', percent: 10, fixed_cents: 0 },
    );
    // Values produced by public.recalc_invoice for the same input.
    expect(t).toMatchObject({ subtotal: 15000, discount: 1500, tax: 1299, total: 14799 });
  });
});

import { amountDueNow, depositAmount } from './calc';

describe('deposits', () => {
  it('matches the database: percent of total, fixed capped at total', () => {
    expect(depositAmount(100000, 'percent', 25, 0)).toBe(25000);
    expect(depositAmount(14799, 'percent', 33.333, 0)).toBe(4933); // 4932.98 -> 4933
    expect(depositAmount(100000, 'fixed', 0, 500000)).toBe(100000);
    expect(depositAmount(100000, 'none', 50, 999)).toBe(0);
  });
  it('asks for the rest of the deposit first, then the balance', () => {
    expect(amountDueNow(100000, 25000, 0)).toBe(25000);
    expect(amountDueNow(90000, 25000, 10000)).toBe(15000);
    expect(amountDueNow(75000, 25000, 25000)).toBe(75000);
    expect(amountDueNow(100000, 0, 0)).toBe(100000);
  });
});
