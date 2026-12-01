/**
 * Invoice math. All money values are integer cents. Quantities and percentages
 * are decimals with at most 3 fractional digits; they are converted to integer
 * "milli" units so every calculation is exact (BigInt) and rounds half away
 * from zero. The SQL function public.recalc_invoice uses the identical formula,
 * so totals shown while editing always match what the database stores.
 */

export type DiscountType = 'none' | 'percent' | 'fixed';

export interface CalcLine {
  quantity: number; // e.g. 1.5
  rate_cents: number; // unit price in cents
  tax_rate: number; // percent, e.g. 8.875 (0 when untaxed)
  tax2_rate?: number; // optional second tax, calculated separately
}

export interface CalcDiscount {
  type: DiscountType;
  percent: number; // used when type === 'percent'
  fixed_cents: number; // used when type === 'fixed'
}

export interface InvoiceTotals {
  lineTotals: number[];
  /** Both taxes of each line together */
  lineTaxes: number[];
  lineTax1: number[];
  lineTax2: number[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
}

const toMilli = (n: number): bigint => BigInt(Math.round((Number.isFinite(n) ? n : 0) * 1000));

/** Integer division rounding half away from zero. */
export function roundDiv(n: bigint, d: bigint): bigint {
  if (d === 0n) return 0n;
  const neg = n < 0n !== d < 0n;
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  const q = (2n * an + ad) / (2n * ad);
  return neg ? -q : q;
}

export function lineTotal(quantity: number, rateCents: number): number {
  return Number(roundDiv(toMilli(quantity) * BigInt(Math.round(rateCents || 0)), 1000n));
}

export function calcInvoice(lines: CalcLine[], discount: CalcDiscount): InvoiceTotals {
  const lineTotals = lines.map((l) => lineTotal(l.quantity, l.rate_cents));
  const subtotal = lineTotals.reduce((a, b) => a + b, 0);

  let disc = 0;
  if (discount.type === 'percent') {
    disc = Number(roundDiv(BigInt(subtotal) * toMilli(discount.percent), 100000n));
  } else if (discount.type === 'fixed') {
    disc = Math.round(discount.fixed_cents || 0);
  }
  disc = Math.max(0, Math.min(disc, subtotal));

  const afterDiscount = BigInt(subtotal - disc);
  // Each tax on the discounted line amount, rounded on its own (as public.recalc_invoice does).
  const taxOf = (i: number, rate: number) =>
    subtotal === 0 ? 0 : Number(roundDiv(BigInt(lineTotals[i]) * afterDiscount * toMilli(rate), BigInt(subtotal) * 100000n));
  const lineTax1 = lines.map((l, i) => taxOf(i, l.tax_rate));
  const lineTax2 = lines.map((l, i) => taxOf(i, l.tax2_rate ?? 0));
  const lineTaxes = lineTax1.map((t, i) => t + lineTax2[i]);
  const tax = lineTaxes.reduce((a, b) => a + b, 0);

  return { lineTotals, lineTaxes, lineTax1, lineTax2, subtotal, discount: disc, tax, total: subtotal - disc + tax };
}

export type DepositType = 'none' | 'percent' | 'fixed';

/**
 * Amount requested up front (a deposit / partial payment request), in cents. Never more than
 * the total. Mirrors the deposit step of public.recalc_invoice.
 */
export function depositAmount(totalCents: number, type: DepositType, percent: number, fixedCents: number): number {
  let d = 0;
  if (type === 'percent') d = Number(roundDiv(BigInt(Math.round(totalCents)) * toMilli(percent), 100000n));
  else if (type === 'fixed') d = Math.round(fixedCents || 0);
  return Math.max(0, Math.min(d, totalCents));
}

/** What the client should pay now: the unpaid part of the deposit, or the whole balance once it's met. */
export function amountDueNow(balanceCents: number, depositCents: number, paidCents: number): number {
  const depositLeft = Math.max(0, depositCents - paidCents);
  return depositLeft > 0 ? Math.min(depositLeft, balanceCents) : balanceCents;
}

export interface TaxedLine {
  tax_name: string;
  tax_rate: number;
  tax_number?: string;
  tax2_name?: string;
  tax2_rate?: number;
  tax2_number?: string;
}

export interface TaxSummaryRow {
  name: string;
  rate: number;
  number: string;
  cents: number;
}

/** One row per distinct tax (same name and rate), with its total, for the totals block. */
export function taxSummary(lines: TaxedLine[], tax1: number[], tax2: number[]): TaxSummaryRow[] {
  const rows = new Map<string, TaxSummaryRow>();
  const add = (name: string, rate: number, number: string, cents: number) => {
    if (!(rate > 0)) return;
    const key = `${name.trim().toLowerCase()}|${rate}`;
    const row = rows.get(key) ?? { name: name.trim() || 'Tax', rate, number: '', cents: 0 };
    row.cents += cents;
    if (!row.number && number) row.number = number;
    rows.set(key, row);
  };
  lines.forEach((l, i) => {
    add(l.tax_name, Number(l.tax_rate), l.tax_number ?? '', tax1[i] ?? 0);
    add(l.tax2_name ?? '', Number(l.tax2_rate ?? 0), l.tax2_number ?? '', tax2[i] ?? 0);
  });
  return [...rows.values()];
}
