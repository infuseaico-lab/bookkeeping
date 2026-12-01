/**
 * FreshBooks CSV import: column auto-mapping, row → record conversion and duplicate detection.
 * Pure functions; the Import page does the database writes.
 */
import { calcInvoice } from '../calc';
import { mapPaymentMethod, normalize, parseCents, parseDate, parseDecimal3, type DateOrder } from './parse';
import type { PaymentMethod } from '../types';

export interface FieldDef<K extends string = string> {
  key: K;
  label: string;
  required?: boolean;
  synonyms: string[];
}

export const CLIENT_FIELDS = [
  { key: 'company_name', label: 'Company / organization', synonyms: ['organization', 'company', 'company name', 'business name', 'client organization', 'organization name'] },
  { key: 'first_name', label: 'First name', synonyms: ['first name', 'fname', 'contact first name', 'client first name'] },
  { key: 'last_name', label: 'Last name', synonyms: ['last name', 'lname', 'contact last name', 'client last name'] },
  { key: 'email', label: 'Email', synonyms: ['email', 'email address', 'contact email', 'client email', 'e-mail'] },
  { key: 'phone', label: 'Phone', synonyms: ['phone', 'home phone', 'phone number', 'telephone', 'phone 1'] },
  { key: 'business_phone', label: 'Business phone', synonyms: ['business phone', 'bus phone', 'work phone', 'office phone'] },
  { key: 'mobile_phone', label: 'Mobile phone', synonyms: ['mobile', 'mobile phone', 'cell', 'cell phone', 'mob phone'] },
  { key: 'address_line1', label: 'Address line 1', synonyms: ['street', 'address', 'address 1', 'address line 1', 'street address', 'billing street', 'street 1', 'primary street'] },
  { key: 'address_line2', label: 'Address line 2', synonyms: ['street 2', 'address 2', 'address line 2', 'billing street 2', 'primary street 2'] },
  { key: 'city', label: 'City', synonyms: ['city', 'billing city', 'town'] },
  { key: 'state', label: 'State / province', synonyms: ['province', 'state', 'province/state', 'state/province', 'region', 'billing province'] },
  { key: 'zip', label: 'ZIP / postal code', synonyms: ['postal code', 'zip', 'zip code', 'postal/zip code', 'zip/postal code', 'postcode', 'billing postal code'] },
  { key: 'country', label: 'Country', synonyms: ['country', 'billing country'] },
  { key: 'notes', label: 'Notes', synonyms: ['notes', 'note', 'client notes'] },
  { key: 'freshbooks_id', label: 'FreshBooks client ID', synonyms: ['freshbooks client id', 'client id', 'clientid', 'id', 'customer id'] },
] as const satisfies readonly FieldDef[];
export type ClientFieldKey = (typeof CLIENT_FIELDS)[number]['key'];

export const INVOICE_FIELDS = [
  { key: 'invoice_number', label: 'Invoice number', required: true, synonyms: ['invoice #', 'invoice number', 'invoice no', 'invoice no.', 'invoice', 'number'] },
  { key: 'client_name', label: 'Client name', synonyms: ['client name', 'client', 'organization', 'customer', 'company', 'client organization'] },
  { key: 'client_email', label: 'Client email', synonyms: ['client email', 'email', 'email address'] },
  { key: 'issue_date', label: 'Issue date', required: true, synonyms: ['date issued', 'issue date', 'invoice date', 'date', 'create date', 'created'] },
  { key: 'due_date', label: 'Due date', synonyms: ['due date', 'date due', 'due'] },
  { key: 'status', label: 'Status', synonyms: ['invoice status', 'status'] },
  { key: 'po_number', label: 'PO / reference', synonyms: ['po number', 'po #', 'po', 'reference', 'po/reference'] },
  { key: 'item_name', label: 'Line: item name', synonyms: ['item name', 'item', 'line item', 'product'] },
  { key: 'item_description', label: 'Line: description', synonyms: ['item description', 'description', 'line description'] },
  { key: 'quantity', label: 'Line: quantity', synonyms: ['quantity', 'qty', 'hours'] },
  { key: 'rate', label: 'Line: rate', synonyms: ['rate', 'unit cost', 'unit price', 'price', 'item rate'] },
  { key: 'line_total', label: 'Line: amount', synonyms: ['line subtotal', 'line amount', 'line total', 'item total', 'item amount'] },
  { key: 'tax1_name', label: 'Line: tax 1 name', synonyms: ['tax 1 type', 'tax 1 name', 'tax name', 'tax 1'] },
  { key: 'tax1_percent', label: 'Line: tax 1 %', synonyms: ['tax 1 rate', 'tax 1 percent', 'tax 1 percentage', 'tax rate', 'tax %'] },
  { key: 'tax1_amount', label: 'Line: tax 1 amount', synonyms: ['tax 1 amount', 'tax amount'] },
  { key: 'tax2_name', label: 'Line: tax 2 name', synonyms: ['tax 2 type', 'tax 2 name', 'tax 2'] },
  { key: 'tax2_percent', label: 'Line: tax 2 %', synonyms: ['tax 2 rate', 'tax 2 percent', 'tax 2 percentage'] },
  { key: 'tax2_amount', label: 'Line: tax 2 amount', synonyms: ['tax 2 amount'] },
  { key: 'line_gross', label: 'Line: total with tax', synonyms: ['line total', 'line total with tax'] },
  { key: 'discount_percent', label: 'Discount %', synonyms: ['discount percentage', 'discount %', 'discount percent', 'discount'] },
  { key: 'invoice_total', label: 'Invoice total', synonyms: ['invoice total', 'total', 'invoice amount', 'amount', 'total amount'] },
  { key: 'amount_paid', label: 'Amount paid', synonyms: ['amount paid', 'paid', 'paid amount', 'total paid', 'payments'] },
  { key: 'date_paid', label: 'Date paid', synonyms: ['date paid', 'paid date', 'last payment date', 'payment date'] },
  { key: 'currency', label: 'Currency', synonyms: ['currency', 'currency code'] },
  { key: 'notes', label: 'Notes', synonyms: ['notes', 'invoice notes'] },
  { key: 'terms', label: 'Terms', synonyms: ['terms', 'invoice terms'] },
  { key: 'freshbooks_id', label: 'FreshBooks invoice ID', synonyms: ['invoice id', 'invoiceid', 'id'] },
] as const satisfies readonly FieldDef[];
export type InvoiceFieldKey = (typeof INVOICE_FIELDS)[number]['key'];

/** field key -> column index (or -1 for "don't import") */
export type Mapping<K extends string> = Record<K, number>;

/** Guess a column for each field from the header names. Each column is used at most once; exact synonyms win. */
export function autoMap<K extends string>(fields: readonly FieldDef<K>[], headers: string[]): Mapping<K> {
  const norm = headers.map((h) => normalize(h).replace(/[_]+/g, ' '));
  const used = new Set<number>();
  const mapping = {} as Mapping<K>;
  for (const f of fields) mapping[f.key] = -1;
  // Pass 1: exact synonym matches in synonym priority order.
  for (const f of fields) {
    for (const syn of f.synonyms) {
      const i = norm.findIndex((h, idx) => h === syn && !used.has(idx));
      if (i >= 0) {
        mapping[f.key] = i;
        used.add(i);
        break;
      }
    }
  }
  return mapping;
}

const cell = (row: string[], idx: number) => (idx >= 0 ? (row[idx] ?? '').trim() : '');

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

export type ClientRecord = Record<ClientFieldKey, string>;

export interface ExistingClient {
  id: string;
  name: string;
  email: string;
  company_name: string;
  first_name: string;
  last_name: string;
  freshbooks_id?: string | null;
}

export interface ClientPreview {
  rowNumber: number; // 1-based data row (excluding header)
  record: ClientRecord;
  displayName: string;
  error?: string;
  duplicateOf?: { source: 'existing' | 'file'; name: string; id?: string; reason: 'email' | 'company name' | 'FreshBooks ID' };
}

export function clientDisplay(r: Pick<ClientRecord, 'company_name' | 'first_name' | 'last_name' | 'email'>): string {
  return r.company_name.trim() || `${r.first_name} ${r.last_name}`.trim() || r.email.trim();
}

export function buildClientPreviews(rows: string[][], mapping: Mapping<ClientFieldKey>, existing: ExistingClient[]): ClientPreview[] {
  const byEmail = new Map<string, { name: string; id?: string; source: 'existing' | 'file' }>();
  const byCompany = new Map<string, { name: string; id?: string; source: 'existing' | 'file' }>();
  const byFbId = new Map<string, { name: string; id?: string; source: 'existing' | 'file' }>();
  for (const c of existing) {
    const ref = { name: c.name, id: c.id, source: 'existing' as const };
    if (c.email) byEmail.set(normalize(c.email), ref);
    if (c.company_name) byCompany.set(normalize(c.company_name), ref);
    if (c.freshbooks_id) byFbId.set(c.freshbooks_id, ref);
  }

  return rows.map((row, i) => {
    const record = Object.fromEntries(CLIENT_FIELDS.map((f) => [f.key, cell(row, mapping[f.key])])) as ClientRecord;
    const displayName = clientDisplay(record);
    const preview: ClientPreview = { rowNumber: i + 1, record, displayName };
    if (!record.company_name && !record.first_name && !record.last_name) {
      preview.error = record.email ? 'No name or company; the email will be used as the company name.' : 'Row has no name, company or email.';
      if (record.email) record.company_name = record.email;
      else return preview;
    }
    const email = normalize(record.email);
    const company = normalize(record.company_name);
    const hit =
      (record.freshbooks_id && byFbId.get(record.freshbooks_id) && { ...byFbId.get(record.freshbooks_id)!, reason: 'FreshBooks ID' as const }) ||
      (email && byEmail.get(email) && { ...byEmail.get(email)!, reason: 'email' as const }) ||
      (company && byCompany.get(company) && { ...byCompany.get(company)!, reason: 'company name' as const }) ||
      undefined;
    if (hit) preview.duplicateOf = hit;
    const ref = { name: displayName, source: 'file' as const };
    if (email && !byEmail.has(email)) byEmail.set(email, ref);
    if (company && !byCompany.has(company)) byCompany.set(company, ref);
    if (record.freshbooks_id && !byFbId.has(record.freshbooks_id)) byFbId.set(record.freshbooks_id, ref);
    return preview;
  });
}

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export type ImportedStatus = 'draft' | 'sent' | 'viewed' | 'partial' | 'paid';

/** Map a FreshBooks status label (CSV "Invoice Status" or API v3_status) to our lifecycle. */
export function mapFreshbooksStatus(raw: string): ImportedStatus {
  const s = normalize(raw);
  if (!s || s === 'draft' || s === 'created') return 'draft';
  if (s === 'viewed') return 'viewed';
  if (s === 'paid' || s === 'auto-paid' || s === 'auto paid') return 'paid';
  if (s === 'partial' || s === 'partially paid' || s === 'partial payment') return 'partial';
  return 'sent'; // sent, resent, overdue, disputed, outstanding, failed, retry, pending
}

export interface ImportLine {
  name: string;
  description: string;
  quantity: number;
  rate_cents: number;
  tax_name: string;
  tax_rate: number;
  tax2_name: string;
  tax2_rate: number;
}

export interface InvoicePreview {
  key: string;
  rowNumbers: number[];
  invoice_number: string;
  client_name: string;
  client_email: string;
  issue_date: string | null;
  due_date: string | null;
  status: ImportedStatus;
  status_label: string;
  po_number: string;
  notes: string;
  terms: string;
  discount_percent: number;
  lines: ImportLine[];
  /** Total according to FreshBooks (if the file has it). */
  expected_total_cents: number | null;
  /** Total our formula produces from the lines. */
  computed_total_cents: number;
  amount_paid_cents: number;
  date_paid: string | null;
  currency: string;
  freshbooks_id: string;
  errors: string[];
  warnings: string[];
  duplicate?: boolean;
  clientMatch?: { id: string; name: string } | null;
}

export function buildInvoicePreviews(
  rows: string[][],
  mapping: Mapping<InvoiceFieldKey>,
  opts: { dateOrder: DateOrder; accountCurrency: string; existingNumbers: Set<string>; clients: ExistingClient[] },
): InvoicePreview[] {
  const groups = new Map<string, { rows: string[][]; numbers: number[] }>();
  const loose: InvoicePreview[] = [];
  rows.forEach((row, i) => {
    const number = cell(row, mapping.invoice_number);
    if (!number) {
      loose.push(emptyPreview(`row-${i + 1}`, [i + 1], 'Missing invoice number.'));
      return;
    }
    const key = normalize(number);
    const g = groups.get(key) ?? { rows: [], numbers: [] };
    g.rows.push(row);
    g.numbers.push(i + 1);
    groups.set(key, g);
  });

  const clientByEmail = new Map(opts.clients.filter((c) => c.email).map((c) => [normalize(c.email), c]));
  const clientByName = new Map<string, ExistingClient>();
  for (const c of opts.clients) {
    for (const n of [c.company_name, `${c.first_name} ${c.last_name}`, c.name]) if (n && n.trim()) clientByName.set(normalize(n), c);
  }

  const out: InvoicePreview[] = [];
  for (const [key, g] of groups) {
    const first = (k: InvoiceFieldKey) => g.rows.map((r) => cell(r, mapping[k])).find((v) => v !== '') ?? '';
    const p = emptyPreview(key, g.numbers);
    p.invoice_number = first('invoice_number');
    p.client_name = first('client_name');
    p.client_email = first('client_email');
    p.po_number = first('po_number');
    p.notes = first('notes');
    p.terms = first('terms');
    p.freshbooks_id = first('freshbooks_id');
    p.status_label = first('status');
    p.status = mapFreshbooksStatus(p.status_label);
    p.currency = first('currency').toUpperCase();

    const issueRaw = first('issue_date');
    p.issue_date = parseDate(issueRaw, opts.dateOrder);
    if (!p.issue_date) p.errors.push(issueRaw ? `Couldn't read issue date "${issueRaw}".` : 'Missing issue date.');
    const dueRaw = first('due_date');
    p.due_date = dueRaw ? parseDate(dueRaw, opts.dateOrder) : p.issue_date;
    if (dueRaw && !p.due_date) p.warnings.push(`Couldn't read due date "${dueRaw}"; using the issue date.`);
    if (!p.due_date || (p.issue_date && p.due_date < p.issue_date)) p.due_date = p.issue_date;
    p.date_paid = parseDate(first('date_paid'), opts.dateOrder);

    const disc = parseDecimal3(first('discount_percent'));
    p.discount_percent = disc && disc > 0 && disc <= 100 ? disc : 0;

    // Line items: one per row that has any line data.
    const hasLineColumns = ['item_name', 'item_description', 'rate', 'line_total'].some((k) => mapping[k as InvoiceFieldKey] >= 0);
    if (hasLineColumns) {
      for (const r of g.rows) {
        const name = cell(r, mapping.item_name);
        const desc = cell(r, mapping.item_description);
        const qty = parseDecimal3(cell(r, mapping.quantity));
        const rate = parseCents(cell(r, mapping.rate));
        const lineTotal = parseCents(cell(r, mapping.line_total));
        if (!name && !desc && rate === null && lineTotal === null) continue;
        // Tax as a percent; FreshBooks' Invoice Details report gives the tax amount instead, so derive it.
        const base = lineTotal ?? (rate !== null ? Math.round((qty ?? 1) * rate) : null);
        const pct = (pctKey: 'tax1_percent' | 'tax2_percent', amtKey: 'tax1_amount' | 'tax2_amount') => {
          const direct = parseDecimal3(cell(r, mapping[pctKey]));
          if (direct !== null) return direct;
          const amt = parseCents(cell(r, mapping[amtKey]));
          return amt && base ? Math.round((amt / base) * 100 * 1000) / 1000 : 0;
        };
        const t1 = pct('tax1_percent', 'tax1_amount');
        const t2 = pct('tax2_percent', 'tax2_amount');

        const line: ImportLine = {
          // A file with only a description column: that text is the item name.
          name: name || desc || 'Item',
          description: name ? desc : '',
          quantity: qty ?? 1,
          rate_cents: rate ?? (lineTotal !== null ? lineTotal : 0),
          tax_name: t1 ? cell(r, mapping.tax1_name) || 'Tax' : '',
          tax_rate: Math.min(100, t1),
          tax2_name: t2 ? cell(r, mapping.tax2_name) || 'Tax 2' : '',
          tax2_rate: Math.min(100, t2),
        };
        if (rate === null && lineTotal !== null && qty !== null && qty !== 1) {
          line.quantity = 1; // only a line amount is known
        }
        if (line.rate_cents < 0 || line.quantity < 0) {
          p.warnings.push(`Line "${line.name.slice(0, 30)}" has a negative amount; imported as 0. Use a discount instead.`);
          line.rate_cents = Math.max(0, line.rate_cents);
          line.quantity = Math.max(0, line.quantity);
        }
        p.lines.push(line);
      }
    }

    p.expected_total_cents = parseCents(first('invoice_total'));
    if (p.expected_total_cents === null && mapping.line_gross >= 0 && !p.discount_percent) {
      // No invoice total in the file: the line totals (tax included) add up to it.
      const gross = g.rows.map((r) => parseCents(cell(r, mapping.line_gross)));
      if (gross.every((v) => v !== null)) p.expected_total_cents = gross.reduce((a, b) => a + (b as number), 0);
    }
    if (p.lines.length === 0) {
      if (p.expected_total_cents === null) p.errors.push('No line items or invoice total to import.');
      else {
        p.lines.push({ name: `Invoice ${p.invoice_number}`, description: 'Imported from FreshBooks', quantity: 1, rate_cents: Math.max(0, p.expected_total_cents), tax_name: '', tax_rate: 0, tax2_name: '', tax2_rate: 0 });
        p.warnings.push('No line items in the file; imported as a single line for the invoice total.');
      }
    }

    p.computed_total_cents = calcInvoice(p.lines, { type: p.discount_percent ? 'percent' : 'none', percent: p.discount_percent, fixed_cents: 0 }).total;
    if (p.expected_total_cents !== null && p.expected_total_cents !== p.computed_total_cents) {
      p.warnings.push(`Total differs from FreshBooks: file says ${fmt(p.expected_total_cents)}, lines add up to ${fmt(p.computed_total_cents)}.`);
    }

    // Amount paid: explicit column, else implied by status.
    const paidCol = parseCents(first('amount_paid'));
    if (paidCol !== null) p.amount_paid_cents = Math.max(0, paidCol);
    else if (p.status === 'paid') p.amount_paid_cents = p.computed_total_cents;
    else if (p.status === 'partial') p.warnings.push('Marked partially paid but the file has no amount paid column; no payment will be recorded.');
    if (p.amount_paid_cents > p.computed_total_cents) {
      p.warnings.push(`Paid amount ${fmt(p.amount_paid_cents)} exceeds the invoice total; the payment will be capped at ${fmt(p.computed_total_cents)}.`);
      p.amount_paid_cents = p.computed_total_cents;
    }

    if (p.currency && p.currency !== opts.accountCurrency) p.errors.push(`Currency ${p.currency} doesn't match your account currency (${opts.accountCurrency}).`);
    if (opts.existingNumbers.has(normalize(p.invoice_number))) p.duplicate = true;

    const match = (p.client_email && clientByEmail.get(normalize(p.client_email))) || (p.client_name && clientByName.get(normalize(p.client_name))) || null;
    p.clientMatch = match ? { id: match.id, name: match.name } : null;
    if (!match && !p.client_name && !p.client_email) p.errors.push('No client name or email.');
    out.push(p);
  }
  return [...out, ...loose];
}

function emptyPreview(key: string, rowNumbers: number[], error?: string): InvoicePreview {
  return {
    key,
    rowNumbers,
    invoice_number: '',
    client_name: '',
    client_email: '',
    issue_date: null,
    due_date: null,
    status: 'draft',
    status_label: '',
    po_number: '',
    notes: '',
    terms: '',
    discount_percent: 0,
    lines: [],
    expected_total_cents: null,
    computed_total_cents: 0,
    amount_paid_cents: 0,
    date_paid: null,
    currency: '',
    freshbooks_id: '',
    errors: error ? [error] : [],
    warnings: [],
  };
}

const fmt = (c: number) => (c / 100).toFixed(2);

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export const PAYMENT_FIELDS = [
  { key: 'invoice_number', label: 'Invoice number', required: true, synonyms: ['invoice #', 'invoice number', 'invoice no', 'invoice no.', 'invoice', 'number'] },
  { key: 'payment_for', label: 'Payment for', synonyms: ['payment for', 'applied to'] },
  { key: 'payment_date', label: 'Payment date', required: true, synonyms: ['date', 'payment date', 'date paid', 'paid date', 'received'] },
  { key: 'amount', label: 'Amount', required: true, synonyms: ['amount', 'payment amount', 'amount paid', 'paid', 'total'] },
  { key: 'method', label: 'Method', synonyms: ['payment method', 'method', 'payment type', 'type', 'gateway'] },
  { key: 'reference', label: 'Reference', synonyms: ['reference', 'transaction id', 'transaction', 'check number', 'check #', 'cheque number', 'reference number'] },
  { key: 'notes', label: 'Notes', synonyms: ['notes', 'note', 'memo', 'description'] },
  { key: 'client_name', label: 'Client (for display only)', synonyms: ['client', 'client name', 'organization', 'customer'] },
  { key: 'currency', label: 'Currency', synonyms: ['currency', 'currency code'] },
  { key: 'freshbooks_id', label: 'FreshBooks payment ID', synonyms: ['freshbooks payment id', 'payment id', 'paymentid', 'id'] },
] as const satisfies readonly FieldDef[];
export type PaymentFieldKey = (typeof PAYMENT_FIELDS)[number]['key'];

export interface TargetInvoice {
  id: string;
  invoice_number: string;
  client_name: string;
  status: string;
  balance_cents: number;
}

export interface ExistingPayment {
  invoice_id: string;
  payment_date: string;
  amount_cents: number;
  reference: string;
  freshbooks_id?: string | null;
}

export interface PaymentPreview {
  rowNumber: number;
  invoice_number: string;
  invoice: { id: string; client_name: string } | null;
  payment_date: string | null;
  amount_cents: number;
  method: PaymentMethod;
  method_label: string;
  reference: string;
  notes: string;
  freshbooks_id: string;
  errors: string[];
  warnings: string[];
  duplicate?: string;
}

export function buildPaymentPreviews(
  rows: string[][],
  mapping: Mapping<PaymentFieldKey>,
  opts: { dateOrder: DateOrder; accountCurrency: string; invoices: TargetInvoice[]; existing: ExistingPayment[] },
): PaymentPreview[] {
  const invoiceByNumber = new Map(opts.invoices.map((i) => [normalize(i.invoice_number), i]));
  // Remaining balance per invoice, reduced as earlier rows in the file are accepted.
  const remaining = new Map(opts.invoices.map((i) => [i.id, Number(i.balance_cents)]));
  const key = (invoiceId: string, date: string, cents: number) => `${invoiceId}|${date}|${cents}`;
  const seen = new Map<string, string>();
  const seenFb = new Map<string, string>();
  for (const p of opts.existing) {
    seen.set(key(p.invoice_id, p.payment_date, Number(p.amount_cents)), 'already in SuiteBooks');
    if (p.freshbooks_id) seenFb.set(p.freshbooks_id, 'already in SuiteBooks');
  }

  return rows.map((row, i) => {
    const number = cell(row, mapping.invoice_number);
    const rawDate = cell(row, mapping.payment_date);
    const rawAmount = cell(row, mapping.amount);
    const methodRaw = cell(row, mapping.method);
    const method = mapPaymentMethod(methodRaw);
    const p: PaymentPreview = {
      rowNumber: i + 1,
      invoice_number: number,
      invoice: null,
      payment_date: parseDate(rawDate, opts.dateOrder),
      amount_cents: parseCents(rawAmount) ?? 0,
      method,
      method_label: methodRaw,
      reference: cell(row, mapping.reference),
      notes: [cell(row, mapping.notes), method === 'other' && methodRaw ? `FreshBooks type: ${methodRaw}` : ''].filter(Boolean).join(' · '),
      freshbooks_id: cell(row, mapping.freshbooks_id),
      errors: [],
      warnings: [],
    };

    const paymentFor = cell(row, mapping.payment_for);
    const inv = number ? invoiceByNumber.get(normalize(number)) : undefined;
    if (paymentFor && normalize(paymentFor) !== 'invoice') p.errors.push(`Payment for "${paymentFor}", not an invoice; skipped.`);
    else if (!number) p.errors.push('Missing invoice number.');
    else if (!inv) p.errors.push(`Invoice ${number} isn't in SuiteBooks. Import invoices first.`);
    else if (inv.status === 'void') p.errors.push(`Invoice ${number} is void.`);
    if (inv) p.invoice = { id: inv.id, client_name: inv.client_name };

    if (!p.payment_date) p.errors.push(rawDate ? `Couldn't read date "${rawDate}".` : 'Missing payment date.');
    const parsed = parseCents(rawAmount);
    if (parsed === null) p.errors.push(rawAmount ? `Couldn't read amount "${rawAmount}".` : 'Missing amount.');
    else if (parsed <= 0) p.errors.push('Amount must be more than zero (refunds are skipped).');

    const currency = cell(row, mapping.currency).toUpperCase();
    if (currency && currency !== opts.accountCurrency) p.errors.push(`Currency ${currency} doesn't match your account currency (${opts.accountCurrency}).`);

    if (!p.errors.length && inv && p.payment_date) {
      const dupFb = p.freshbooks_id ? seenFb.get(p.freshbooks_id) : undefined;
      const dup = dupFb ?? seen.get(key(inv.id, p.payment_date, p.amount_cents));
      if (dup) p.duplicate = dup === 'already in SuiteBooks' ? 'Same payment is already in SuiteBooks' : dup;
      else {
        const left = remaining.get(inv.id) ?? 0;
        if (p.amount_cents > left) {
          p.errors.push(
            left <= 0
              ? `Invoice ${number} has no balance left to pay.`
              : `More than the ${(left / 100).toFixed(2)} still owed on invoice ${number}.`,
          );
        } else {
          remaining.set(inv.id, left - p.amount_cents);
          seen.set(key(inv.id, p.payment_date, p.amount_cents), `Same as row ${p.rowNumber} in this file`);
          if (p.freshbooks_id) seenFb.set(p.freshbooks_id, `Same as row ${p.rowNumber} in this file`);
        }
      }
    }
    return p;
  });
}
