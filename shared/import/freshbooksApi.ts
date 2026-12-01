/**
 * Mapping from FreshBooks Accounting API objects to Ledgerly records.
 * Field names follow the FreshBooks API (clients, invoices with include[]=lines, payments).
 * Every field is read defensively: missing values become '' / 0 rather than throwing.
 */
import { calcInvoice } from '../calc';
import type { PaymentMethod, PaymentTerms } from '../types';
import { mapFreshbooksStatus, type ImportedStatus } from './freshbooksCsv';
import { normalize, parseCents, parseDate, parseDecimal3 } from './parse';

export interface FbMoney {
  amount?: string | number;
  code?: string;
}

export interface FbClient {
  id?: number | string;
  userid?: number | string;
  fname?: string;
  lname?: string;
  organization?: string;
  email?: string;
  home_phone?: string;
  bus_phone?: string;
  mob_phone?: string;
  p_street?: string;
  p_street2?: string;
  p_city?: string;
  p_province?: string;
  p_code?: string;
  p_country?: string;
  note?: string;
  vis_state?: number;
}

export interface FbLine {
  name?: string;
  description?: string;
  qty?: string | number;
  unit_cost?: FbMoney;
  amount?: FbMoney;
  taxName1?: string;
  taxAmount1?: string | number; // percent
  taxName2?: string;
  taxAmount2?: string | number; // percent
}

export interface FbInvoice {
  id?: number | string;
  invoiceid?: number | string;
  invoice_number?: string;
  customerid?: number | string;
  create_date?: string;
  due_date?: string;
  due_offset_days?: number;
  po_number?: string;
  discount_value?: string | number; // percent
  amount?: FbMoney;
  paid?: FbMoney;
  outstanding?: FbMoney;
  currency_code?: string;
  v3_status?: string;
  status?: number;
  notes?: string;
  terms?: string;
  vis_state?: number;
  organization?: string;
  fname?: string;
  lname?: string;
  lines?: FbLine[];
}

export interface FbPayment {
  id?: number | string;
  logid?: number | string;
  invoiceid?: number | string | null;
  amount?: FbMoney;
  date?: string;
  type?: string;
  note?: string;
  transactionid?: string | number | null;
  vis_state?: number;
}

export const VIS_DELETED = 1;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim();

export function fbClientId(c: FbClient): string {
  return str(c.id ?? c.userid);
}
export function fbInvoiceId(i: FbInvoice): string {
  return str(i.invoiceid ?? i.id);
}
export function fbPaymentId(p: FbPayment): string {
  return str(p.id ?? p.logid);
}

export interface ClientRow {
  freshbooks_id: string;
  first_name: string;
  last_name: string;
  company_name: string;
  email: string;
  phone: string;
  business_phone: string;
  mobile_phone: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  notes: string;
  archived: boolean;
}

export function mapClient(c: FbClient): ClientRow {
  const row: ClientRow = {
    freshbooks_id: fbClientId(c),
    first_name: str(c.fname),
    last_name: str(c.lname),
    company_name: str(c.organization),
    email: str(c.email),
    phone: str(c.home_phone),
    business_phone: str(c.bus_phone),
    mobile_phone: str(c.mob_phone),
    address_line1: str(c.p_street),
    address_line2: str(c.p_street2),
    city: str(c.p_city),
    state: str(c.p_province),
    zip: str(c.p_code),
    country: str(c.p_country),
    notes: str(c.note),
    archived: c.vis_state === 2,
  };
  // Our schema needs some name; fall back to the email.
  if (!row.first_name && !row.last_name && !row.company_name) row.company_name = row.email || `FreshBooks client ${row.freshbooks_id}`;
  return row;
}

export function termsFromOffset(days: number | undefined): PaymentTerms {
  return days === 0 ? 'due_on_receipt' : days === 15 ? 'net_15' : days === 30 ? 'net_30' : days === 60 ? 'net_60' : 'custom';
}

export interface InvoicePayload {
  freshbooks_id: string;
  client_id: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  payment_terms: PaymentTerms;
  po_number: string;
  discount_type: 'none' | 'percent';
  discount_percent: number;
  discount_fixed_cents: number;
  notes: string;
  terms: string;
  sent_at: string | null;
  viewed_at: string | null;
  items: { description: string; quantity: number; rate_cents: number; tax_name: string; tax_rate: number }[];
}

export interface MappedInvoice {
  payload: Omit<InvoicePayload, 'client_id'>;
  fbClientId: string;
  fbStatus: ImportedStatus;
  fbStatusLabel: string;
  currency: string;
  /** FreshBooks' own figures, for the mismatch report. */
  fbTotalCents: number | null;
  fbPaidCents: number | null;
  /** What our formula produces from the mapped lines (before saving). */
  computedTotalCents: number;
  warnings: string[];
}

export function mapInvoice(inv: FbInvoice): MappedInvoice {
  const warnings: string[] = [];
  const issue = parseDate(str(inv.create_date)) ?? new Date().toISOString().slice(0, 10);
  if (!parseDate(str(inv.create_date))) warnings.push(`missing create_date; used today`);
  let due = parseDate(str(inv.due_date)) ?? issue;
  if (due < issue) due = issue;

  const items = (inv.lines ?? []).map((l) => {
    const qty = parseDecimal3(str(l.qty)) ?? 1;
    let rate = parseCents(l.unit_cost?.amount ?? null);
    if (rate === null) rate = parseCents(l.amount?.amount ?? null) ?? 0;
    const t1 = parseDecimal3(str(l.taxAmount1)) ?? 0;
    const t2 = parseDecimal3(str(l.taxAmount2)) ?? 0;
    const names = [t1 ? str(l.taxName1) || 'Tax' : '', t2 ? str(l.taxName2) || 'Tax 2' : ''].filter(Boolean);
    if (t1 && t2) warnings.push('line has two taxes; combined into one rate');
    const name = str(l.name);
    const desc = str(l.description);
    if (rate < 0 || qty < 0) warnings.push(`negative line "${name || desc}" imported as 0`);
    return {
      description: [name, desc].filter(Boolean).join('\n') || 'Item',
      quantity: Math.max(0, qty),
      rate_cents: Math.max(0, rate),
      tax_name: names.join(' + '),
      tax_rate: Math.min(100, t1 + t2),
    };
  });

  const discount = parseDecimal3(str(inv.discount_value)) ?? 0;
  const discountPercent = discount > 0 && discount <= 100 ? discount : 0;
  const statusLabel = str(inv.v3_status);
  const status = mapFreshbooksStatus(statusLabel);
  const sentAt = status === 'draft' ? null : `${issue}T12:00:00Z`;

  return {
    payload: {
      freshbooks_id: fbInvoiceId(inv),
      invoice_number: str(inv.invoice_number) || fbInvoiceId(inv),
      issue_date: issue,
      due_date: due,
      payment_terms: termsFromOffset(inv.due_offset_days),
      po_number: str(inv.po_number),
      discount_type: discountPercent ? 'percent' : 'none',
      discount_percent: discountPercent,
      discount_fixed_cents: 0,
      notes: str(inv.notes),
      terms: str(inv.terms),
      sent_at: sentAt,
      viewed_at: status === 'viewed' ? sentAt : null,
      items,
    },
    fbClientId: str(inv.customerid),
    fbStatus: status,
    fbStatusLabel: statusLabel,
    currency: str(inv.currency_code ?? inv.amount?.code).toUpperCase(),
    fbTotalCents: parseCents(inv.amount?.amount ?? null),
    fbPaidCents: parseCents(inv.paid?.amount ?? null),
    computedTotalCents: calcInvoice(items, { type: discountPercent ? 'percent' : 'none', percent: discountPercent, fixed_cents: 0 }).total,
    warnings,
  };
}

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

export interface PaymentRow {
  freshbooks_id: string;
  payment_date: string;
  amount_cents: number;
  method: PaymentMethod;
  reference: string;
  notes: string;
}

export function mapPayment(p: FbPayment): { row: PaymentRow; fbInvoiceId: string; error?: string } {
  const amount = parseCents(p.amount?.amount ?? null);
  const method = mapPaymentMethod(str(p.type));
  const note = str(p.note);
  const typeNote = method === 'other' && str(p.type) ? `FreshBooks type: ${str(p.type)}` : '';
  const row: PaymentRow = {
    freshbooks_id: fbPaymentId(p),
    payment_date: parseDate(str(p.date)) ?? new Date().toISOString().slice(0, 10),
    amount_cents: amount ?? 0,
    method,
    reference: str(p.transactionid),
    notes: [note, typeNote].filter(Boolean).join(' · '),
  };
  const error = amount === null ? 'payment has no amount' : amount <= 0 ? `non-positive amount ${p.amount?.amount}` : !parseDate(str(p.date)) ? 'payment has no date' : undefined;
  return { row, fbInvoiceId: str(p.invoiceid), error };
}
