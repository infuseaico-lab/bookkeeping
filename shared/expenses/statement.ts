/**
 * Read transactions out of a bank statement: the text lines of a PDF statement
 * (tuned on Bank of America; other banks' "date, description, amount" tables work too)
 * or a CSV export from any bank. Money out (debits) becomes expenses; money in is counted only.
 */
import { normalize, parseCents, parseDate } from '../import/parse';

export interface StatementTxn {
  date: string; // YYYY-MM-DD
  description: string;
  amount_cents: number; // always positive
  kind: 'debit' | 'credit';
  fingerprint: string; // identical across re-uploads of the same statement
}

export interface ParsedStatement {
  bank: string;
  accountLast4: string;
  periodStart: string | null;
  periodEnd: string | null;
  debits: StatementTxn[];
  credits: StatementTxn[];
  /** Money out according to the statement's own summary, to check the parse against. */
  statedDebitCents: number | null;
  warnings: string[];
}

type Section = 'credit' | 'debit' | 'checks' | 'none' | null;

const SECTION_HEADERS: [RegExp, Section][] = [
  [/^(deposits and other (credits|additions)|deposits and additions|other additions|credits)\b/i, 'credit'],
  [/^(withdrawals and other (debits|subtractions)|atm and debit card subtractions|other subtractions|electronic withdrawals|withdrawals|debits|purchases|card purchases|other debits)\b/i, 'debit'],
  [/^checks( paid)?\b/i, 'checks'],
  [/^(service fees|fees)\b/i, 'debit'],
  [/^(daily (ledger )?balances?|daily ending balance|balance summary)\b/i, 'none'],
];

const ROW = /^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s+(.+?)\s*(-?\$?[\d,]+\.\d{2})$/;
const AMOUNT_AT_END = /-?\$?[\d,]+\.\d{2}\s*$/;
const TABLE_END = /^(continued on the next page|total |subtotal |page \d+ of \d+|ending balance)/i;
const IGNORE = /^(date\s+(check #\s+)?description\s+amount|date\s+check|card account #|date\s+description)/i;

const BANKS: [RegExp, string][] = [
  [/bank of america/i, 'Bank of America'],
  [/chase/i, 'Chase'],
  [/wells fargo/i, 'Wells Fargo'],
  [/citibank|citi /i, 'Citi'],
  [/capital one/i, 'Capital One'],
  [/u\.?s\.? bank/i, 'U.S. Bank'],
  [/american express/i, 'American Express'],
];

function isoFromRowDate(raw: string, periodEnd: string | null): string | null {
  const parts = raw.split('/');
  if (parts.length === 3) return parseDate(raw, 'MDY');
  // MM/DD without a year: take the year from the statement period (Dec rows on a Jan statement are last year).
  const end = periodEnd ?? new Date().toISOString().slice(0, 10);
  const [ey, em] = end.split('-').map(Number);
  const m = Number(parts[0]);
  return parseDate(`${parts[0]}/${parts[1]}/${m > em ? ey - 1 : ey}`, 'MDY');
}

export function assignFingerprints<T extends Omit<StatementTxn, 'fingerprint'>>(txns: T[]): (T & { fingerprint: string })[] {
  const seen = new Map<string, number>();
  return txns.map((t) => {
    const base = `${t.kind}|${t.date}|${t.amount_cents}|${normalize(t.description).replace(/[^a-z0-9]+/g, ' ').trim()}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...t, fingerprint: `${base}|${n}` };
  });
}

export function parseStatementLines(lines: string[]): ParsedStatement {
  const text = lines.join('\n');
  const warnings: string[] = [];
  const bank = BANKS.find(([re]) => re.test(text))?.[1] ?? '';

  let periodStart: string | null = null;
  let periodEnd: string | null = null;
  const p1 = /\b([A-Z][a-z]+ \d{1,2}, \d{4}) (?:to|through|-) ([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(text);
  const p2 = /\b(\d{1,2}\/\d{1,2}\/\d{2,4}) (?:to|through|-) (\d{1,2}\/\d{1,2}\/\d{2,4})/.exec(text);
  if (p1) [periodStart, periodEnd] = [parseDate(p1[1]), parseDate(p1[2])];
  else if (p2) [periodStart, periodEnd] = [parseDate(p2[1], 'MDY'), parseDate(p2[2], 'MDY')];

  const acct = /account (?:number|#|no\.?)\s*:?\s*([\dX*• -]{4,})/i.exec(text);
  const accountLast4 = acct ? (acct[1].replace(/\D/g, '').slice(-4) || '') : '';

  // Money out per the summary block (withdrawals + checks + service fees).
  const summaryAmount = (re: RegExp) => {
    for (const l of lines) {
      const m = re.exec(l);
      if (m) return parseCents(m[1]);
    }
    return null;
  };
  const wd = summaryAmount(/^withdrawals and other (?:debits|subtractions)\s+-?\$?([\d,]+\.\d{2})/i) ?? summaryAmount(/^total withdrawals and other (?:debits|subtractions)\s+-?\$?([\d,]+\.\d{2})/i);
  const ck = summaryAmount(/^checks\s+-?\$?([\d,]+\.\d{2})/i);
  const sf = summaryAmount(/^service fees\s+-?\$?([\d,]+\.\d{2})/i);
  const statedDebitCents = wd === null ? null : Math.abs(wd) + Math.abs(ck ?? 0) + Math.abs(sf ?? 0);

  const rows: Omit<StatementTxn, 'fingerprint'>[] = [];
  let section: Section = null;
  let inTable = false;
  let last: Omit<StatementTxn, 'fingerprint'> | null = null;
  // A dated line with no amount yet: the amount is on a following wrapped line.
  let pending: { date: string; description: string } | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const header = !AMOUNT_AT_END.test(line) ? SECTION_HEADERS.find(([re]) => re.test(line)) : undefined;
    if (header) {
      section = header[1];
      inTable = false;
      last = null;
      continue;
    }
    if (TABLE_END.test(line)) {
      inTable = false;
      last = null;
      pending = null;
      continue;
    }
    if (IGNORE.test(line)) continue;

    if (section === 'checks') {
      // "10/05/26 1234 -500.00", possibly two or three checks per line
      const re = /(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s+(\d+)\*?\s+(-?\$?[\d,]+\.\d{2})/g;
      let m: RegExpExecArray | null;
      let any = false;
      while ((m = re.exec(line))) {
        const date = isoFromRowDate(m[1], periodEnd);
        const cents = parseCents(m[3]);
        if (date && cents) rows.push({ date, description: `Check #${m[2]}`, amount_cents: Math.abs(cents), kind: 'debit' });
        any = true;
      }
      inTable = any;
      continue;
    }

    if (pending && section && section !== 'none') {
      const end = /^(.*?)\s*(-?\$?[\d,]+\.\d{2})$/.exec(line);
      if (end && !/^\d{1,2}\/\d{1,2}/.test(line)) {
        const cents = parseCents(end[2]);
        if (cents) {
          last = { date: pending.date, description: `${pending.description} ${end[1]}`.trim(), amount_cents: Math.abs(cents), kind: section === 'credit' ? 'credit' : 'debit' };
          rows.push(last);
          pending = null;
          inTable = true;
          continue;
        }
      } else if (!/^\d{1,2}\/\d{1,2}/.test(line)) {
        pending.description += ` ${line}`;
        continue;
      }
      pending = null;
    }

    const m = ROW.exec(line);
    if (m && section && section !== 'none') {
      const date = isoFromRowDate(m[1], periodEnd);
      const cents = parseCents(m[3]);
      if (date && cents !== null && cents !== 0) {
        const kind: 'debit' | 'credit' = section === 'credit' ? 'credit' : 'debit';
        last = { date, description: m[2].trim(), amount_cents: Math.abs(cents), kind };
        rows.push(last);
        inTable = true;
        continue;
      }
    }
    const dateOnly = /^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s+(.+)$/.exec(line);
    if (dateOnly && section && section !== 'none') {
      const date = isoFromRowDate(dateOnly[1], periodEnd);
      if (date) {
        pending = { date, description: dateOnly[2] };
        last = null;
        continue;
      }
    }
    // A wrapped description line belongs to the transaction above it.
    if (inTable && last && !/^\d{1,2}\/\d{1,2}/.test(line)) {
      last.description = `${last.description} ${line}`.replace(/\s+/g, ' ');
    }
  }

  const all = assignFingerprints(rows);
  const debits = all.filter((t) => t.kind === 'debit');
  const credits = all.filter((t) => t.kind === 'credit');
  if (!debits.length && !credits.length) warnings.push("No transactions were found. If this bank's PDF isn't readable, upload its CSV export instead.");
  const debitSum = debits.reduce((s, t) => s + t.amount_cents, 0);
  if (statedDebitCents !== null && debitSum !== statedDebitCents) {
    warnings.push(`The transactions found add up to ${(debitSum / 100).toFixed(2)}, but the statement says ${(statedDebitCents / 100).toFixed(2)} went out. Some lines may have been missed.`);
  }
  if (!periodStart && debits.length) {
    const dates = debits.map((d) => d.date).sort();
    periodStart = dates[0];
    periodEnd = dates[dates.length - 1];
  }
  return { bank, accountLast4, periodStart, periodEnd, debits, credits, statedDebitCents, warnings };
}

/** Bank CSV exports: finds the header row, then Date / Description / Amount (or Debit + Credit) columns. */
export function parseStatementCsv(rows: string[][]): ParsedStatement {
  const warnings: string[] = [];
  const isHeader = (r: string[]) => {
    const h = r.map((c) => normalize(c));
    return h.some((c) => /date/.test(c)) && h.some((c) => /^amount$|debit|withdrawal|credit|deposit/.test(c));
  };
  const hIdx = rows.findIndex(isHeader);
  if (hIdx < 0) {
    return { bank: '', accountLast4: '', periodStart: null, periodEnd: null, debits: [], credits: [], statedDebitCents: null, warnings: ['Couldn’t find the Date and Amount columns in this file.'] };
  }
  const h = rows[hIdx].map((c) => normalize(c));
  const col = (re: RegExp) => h.findIndex((c) => re.test(c));
  const dateCol = [col(/^(posting|posted) date$/), col(/^date$/), col(/^transaction date$/), col(/date/)].find((i) => i >= 0)!;
  const descCol = [col(/^description$/), col(/payee|merchant|name/), col(/memo|details|description/)].find((i) => i >= 0) ?? -1;
  const amountCol = col(/^amount$/);
  const debitCol = col(/debit|withdrawal/);
  const creditCol = col(/credit|deposit/);

  const out: Omit<StatementTxn, 'fingerprint'>[] = [];
  for (const r of rows.slice(hIdx + 1)) {
    const date = parseDate((r[dateCol] ?? '').trim(), 'MDY');
    if (!date) continue;
    const description = (descCol >= 0 ? r[descCol] : '')?.trim() || 'Transaction';
    if (/beginning balance|ending balance/i.test(description)) continue;
    let cents: number | null = null;
    let kind: 'debit' | 'credit' = 'debit';
    if (amountCol >= 0) {
      cents = parseCents(r[amountCol]);
      if (cents === null || cents === 0) continue;
      kind = cents < 0 ? 'debit' : 'credit';
    } else {
      const d = debitCol >= 0 ? parseCents(r[debitCol]) : null;
      const c = creditCol >= 0 ? parseCents(r[creditCol]) : null;
      if (d) [cents, kind] = [d, 'debit'];
      else if (c) [cents, kind] = [c, 'credit'];
      else continue;
    }
    out.push({ date, description, amount_cents: Math.abs(cents), kind });
  }
  const all = assignFingerprints(out);
  const debits = all.filter((t) => t.kind === 'debit');
  const credits = all.filter((t) => t.kind === 'credit');
  const dates = all.map((t) => t.date).sort();
  if (!all.length) warnings.push('No transactions were found in this file.');
  return { bank: '', accountLast4: '', periodStart: dates[0] ?? null, periodEnd: dates[dates.length - 1] ?? null, debits, credits, statedDebitCents: null, warnings };
}
