import type { PaymentMethod } from '../types';

/** Parsing helpers shared by the CSV importer (browser) and the API importer (Node). No floats for money. */

/** Parse a CSV document (RFC 4180: quotes, escaped quotes, newlines inside quotes, BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

/**
 * Parse an amount like "1,234.50", "$1,234.5", "(12.00)", "USD 99" or "12.345" into integer cents
 * (half away from zero). Returns null when it isn't a number.
 */
export function parseCents(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  let s = String(input).trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[A-Za-z$€£¥₹\s,]/g, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^\d*(\.\d*)?$/.test(s) || s === '' || s === '.') return null;
  const [whole, frac = ''] = s.split('.');
  let cents = Number(whole || '0') * 100 + Number((frac + '00').slice(0, 2));
  if (Number(frac[2] ?? '0') >= 5) cents += 1;
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

/** Parse a decimal (quantity, percent) keeping at most 3 places. */
export function parseDecimal3(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const s = String(input).replace(/[\s,%]/g, '');
  if (!/^-?\d*(\.\d+)?$/.test(s) || s === '' || s === '-') return null;
  return Math.round(Number(s) * 1000) / 1000;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

export type DateOrder = 'MDY' | 'DMY';

/** Parse common export date formats to 'YYYY-MM-DD'. Slash dates use `order` to resolve day/month. */
export function parseDate(input: string | null | undefined, order: DateOrder = 'MDY'): string | null {
  if (!input) return null;
  const s = input.trim();
  const pad = (n: number) => String(n).padStart(2, '0');
  const ok = (y: number, m: number, d: number) => {
    if (y < 100) y += 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
  if (m) return order === 'DMY' ? ok(+m[3], +m[2], +m[1]) : ok(+m[3], +m[1], +m[2]);
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(s); // Mar 5, 2024
  if (m && MONTHS[m[1].slice(0, 4).toLowerCase()] !== undefined) return ok(+m[3], MONTHS[m[1].slice(0, 4).toLowerCase()], +m[2]);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return ok(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  m = /^(\d{1,2}) ([A-Za-z]{3,9})\.?,? (\d{4})$/.exec(s); // 5 Mar 2024
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return ok(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
  return null;
}

export const normalize = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Map a FreshBooks payment type ("VISA", "Bank Transfer", "Cheque"…) to a SuiteBooks payment method. */
export function mapPaymentMethod(type: string): PaymentMethod {
  const t = normalize(type);
  if (t === 'cash') return 'cash';
  if (t === 'check' || t === 'cheque') return 'check';
  if (t === 'zelle') return 'zelle';
  if (['bank transfer', 'ach', 'wire', 'wire transfer', 'direct deposit', 'e-transfer', 'interac e-transfer', 'eft', 'bank'].includes(t)) return 'bank_transfer';
  if (['credit card', 'creditcard', 'visa', 'mastercard', 'master card', 'amex', 'american express', 'discover', 'debit', 'debit card', 'stripe', 'card'].includes(t))
    return 'credit_card';
  return 'other';
}

