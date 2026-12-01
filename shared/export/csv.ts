/**
 * CSV exports of clients, invoices and payments. Column names follow FreshBooks' own export
 * headings, so the files read back into SuiteBooks' importer (and into spreadsheets) unchanged.
 * Money is written as plain decimals ("1234.50"); dates as YYYY-MM-DD.
 */
import { methodLabel } from '../format';

type Cell = string | number | null | undefined;

/** Quote per RFC 4180, and neutralise spreadsheet formulas in text cells (CSV injection). */
function esc(v: Cell, isText: boolean): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (isText && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: Cell[][]): string {
  const lines = [header.map((h) => esc(h, true)).join(',')];
  for (const r of rows) lines.push(r.map((v) => esc(v, typeof v !== 'number')).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n'; // BOM so Excel reads UTF-8
}

/** Cents to "1234.50" (no symbols, no grouping). */
export const decimal = (cents: number | null | undefined) => {
  const c = Math.round(Number(cents ?? 0));
  const sign = c < 0 ? '-' : '';
  const a = Math.abs(c);
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
};

export interface ExportClient {
  id: string;
  company_name: string;
  first_name: string;
  last_name: string;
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
  freshbooks_id?: string | null;
}

export function clientsCsv(clients: ExportClient[]): string {
  return toCsv(
    ['Organization', 'First Name', 'Last Name', 'Email', 'Phone', 'Business Phone', 'Mobile Phone', 'Street', 'Street 2', 'City', 'Province', 'Postal Code', 'Country', 'Notes', 'Archived', 'FreshBooks Client ID'],
    clients.map((c) => [
      c.company_name,
      c.first_name,
      c.last_name,
      c.email,
      c.phone,
      c.business_phone,
      c.mobile_phone,
      c.address_line1,
      c.address_line2,
      c.city,
      c.state,
      c.zip,
      c.country,
      c.notes,
      c.archived ? 'Yes' : 'No',
      c.freshbooks_id ?? '', // only real FreshBooks ids, so re-imports never confuse the two
    ]),
  );
}

export interface ExportInvoice {
  id: string;
  invoice_number: string;
  client_name: string;
  client_email: string;
  issue_date: string;
  due_date: string;
  display_status: string;
  po_number: string;
  discount_type: string;
  discount_percent: number;
  discount_cents: number;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  amount_paid_cents: number;
  balance_cents: number;
  notes: string;
  terms: string;
}

export interface ExportItem {
  invoice_id: string;
  position: number;
  name: string;
  description: string;
  quantity: number;
  rate_cents: number;
  tax_name: string;
  tax_rate: number;
  tax2_name?: string;
  tax2_rate?: number;
  line_total_cents: number;
}

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  sent: 'Sent',
  viewed: 'Viewed',
  partial: 'Partial',
  paid: 'Paid',
  overdue: 'Overdue',
  void: 'Void',
};

/** One row per line item (like FreshBooks' Invoice Details report); invoice fields repeat on each row. */
export function invoicesCsv(invoices: ExportInvoice[], items: ExportItem[], currency: string): string {
  const byInvoice = new Map<string, ExportItem[]>();
  for (const it of items) byInvoice.set(it.invoice_id, [...(byInvoice.get(it.invoice_id) ?? []), it]);
  const rows: Cell[][] = [];
  for (const inv of invoices) {
    const lines = (byInvoice.get(inv.id) ?? []).sort((a, b) => a.position - b.position);
    const head = () => [inv.invoice_number, inv.client_name, inv.client_email, inv.issue_date, inv.due_date, STATUS_LABEL[inv.display_status] ?? inv.display_status, inv.po_number];
    const tail = [
      inv.discount_type === 'percent' ? Number(inv.discount_percent) : '',
      decimal(inv.discount_cents),
      decimal(inv.subtotal_cents),
      decimal(inv.tax_cents),
      decimal(inv.total_cents),
      decimal(inv.amount_paid_cents),
      decimal(inv.display_status === 'void' ? 0 : inv.balance_cents),
      currency,
      inv.notes,
      inv.terms,
    ];
    if (!lines.length) rows.push([...head(), '', '', '', '', '', '', '', '', '', ...tail]);
    lines.forEach((l) =>
      rows.push([
        ...head(),
        l.name,
        l.description,
        decimal(l.rate_cents),
        Number(l.quantity),
        Number(l.tax_rate) > 0 ? l.tax_name : '',
        Number(l.tax_rate) > 0 ? Number(l.tax_rate) : '',
        Number(l.tax2_rate ?? 0) > 0 ? l.tax2_name : '',
        Number(l.tax2_rate ?? 0) > 0 ? Number(l.tax2_rate) : '',
        decimal(l.line_total_cents),
        ...tail,
      ]),
    );
  }
  return toCsv(
    [
      'Invoice #',
      'Client Name',
      'Client Email',
      'Date Issued',
      'Due Date',
      'Invoice Status',
      'PO Number',
      'Item Name',
      'Item Description',
      'Rate',
      'Quantity',
      'Tax 1 Type',
      'Tax 1 Rate',
      'Tax 2 Type',
      'Tax 2 Rate',
      'Line Subtotal',
      'Discount Percentage',
      'Discount Amount',
      'Subtotal',
      'Tax Total',
      'Invoice Total',
      'Amount Paid',
      'Balance Due',
      'Currency',
      'Notes',
      'Terms',
    ],
    rows,
  );
}

export interface ExportPayment {
  payment_date: string;
  invoice_number: string;
  client_name: string;
  amount_cents: number;
  method: string;
  reference: string;
  notes: string;
  id: string;
  freshbooks_id?: string | null;
}

export function paymentsCsv(payments: ExportPayment[], currency: string): string {
  return toCsv(
    ['Date', 'Invoice #', 'Client', 'Amount', 'Payment Method', 'Reference', 'Notes', 'Currency', 'FreshBooks Payment ID'],
    payments.map((p) => [p.payment_date, p.invoice_number, p.client_name, decimal(p.amount_cents), methodLabel(p.method), p.reference, p.notes, currency, p.freshbooks_id ?? '']),
  );
}
