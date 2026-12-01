import { describe, expect, it } from 'vitest';
import { clientsCsv, invoicesCsv, paymentsCsv, toCsv } from './csv';
import { parseCsv } from '../import/parse';
import {
  CLIENT_FIELDS,
  INVOICE_FIELDS,
  PAYMENT_FIELDS,
  autoMap,
  buildClientPreviews,
  buildInvoicePreviews,
  buildPaymentPreviews,
} from '../import/freshbooksCsv';

describe('toCsv', () => {
  it('quotes commas, quotes and newlines, and defuses formulas in text', () => {
    const csv = toCsv(['A', 'B'], [['Acme, Inc.', 'say "hi"\nthere'], ['=SUM(A1)', -5]]);
    const rows = parseCsv(csv);
    expect(rows[1]).toEqual(['Acme, Inc.', 'say "hi"\nthere']);
    expect(rows[2]).toEqual(["'=SUM(A1)", '-5']);
  });
});

describe('exports read back through the importers unchanged', () => {
  const client = {
    id: 'c1', company_name: 'Acme Corp', first_name: 'Jane', last_name: 'Doe', email: 'jane@acme.test', phone: '555-1000',
    business_phone: '', mobile_phone: '555-2000', address_line1: '1 Main St', address_line2: 'Suite 4', city: 'Springfield',
    state: 'IL', zip: '62701', country: 'United States', notes: 'Prefers email', archived: false,
  };
  const invoice = {
    id: 'i1', invoice_number: 'INV-0042', client_name: 'Acme Corp', client_email: 'jane@acme.test', issue_date: '2026-03-05',
    due_date: '2026-04-04', display_status: 'partial', po_number: 'PO-7', discount_type: 'percent', discount_percent: 10,
    discount_cents: 1500, subtotal_cents: 15000, tax_cents: 1299, total_cents: 14799, amount_paid_cents: 5000, balance_cents: 9799,
    notes: 'Thanks', terms: 'Net 30',
  };
  const items = [
    { invoice_id: 'i1', position: 1, name: 'Logo revisions', description: 'Round 2', quantity: 1.5, rate_cents: 3333, tax_name: 'NY', tax_rate: 8.875, line_total_cents: 5000 },
    { invoice_id: 'i1', position: 0, name: 'Brand workshop', description: '', quantity: 2, rate_cents: 5000, tax_name: 'GST', tax_rate: 10, line_total_cents: 10000 },
  ];

  it('keeps a FreshBooks id when the record has one', () => {
    const [h, ...rows] = parseCsv(clientsCsv([{ ...client, freshbooks_id: '9001' }]));
    expect(buildClientPreviews(rows, autoMap(CLIENT_FIELDS, h), [])[0].record.freshbooks_id).toBe('9001');
  });

  it('clients', () => {
    const [h, ...rows] = parseCsv(clientsCsv([client]));
    const [p] = buildClientPreviews(rows, autoMap(CLIENT_FIELDS, h), []);
    expect(p.record).toMatchObject({ company_name: 'Acme Corp', first_name: 'Jane', email: 'jane@acme.test', mobile_phone: '555-2000', address_line2: 'Suite 4', state: 'IL', zip: '62701', notes: 'Prefers email', freshbooks_id: '' });
  });

  it('invoices, with line order, taxes, discount and totals', () => {
    const [h, ...rows] = parseCsv(invoicesCsv([invoice], items, 'USD'));
    expect(rows).toHaveLength(2);
    const [p] = buildInvoicePreviews(rows, autoMap(INVOICE_FIELDS, h), { dateOrder: 'MDY', accountCurrency: 'USD', existingNumbers: new Set(), clients: [] });
    expect(p).toMatchObject({ invoice_number: 'INV-0042', issue_date: '2026-03-05', due_date: '2026-04-04', status: 'partial', po_number: 'PO-7', discount_percent: 10, amount_paid_cents: 5000 });
    expect(p.lines.map((l) => [l.name, l.description])).toEqual([
      ['Brand workshop', ''],
      ['Logo revisions', 'Round 2'],
    ]);
    expect(p.lines[1]).toMatchObject({ quantity: 1.5, rate_cents: 3333, tax_rate: 8.875, tax_name: 'NY' });
    expect(p.computed_total_cents).toBe(14799);
    expect(p.expected_total_cents).toBe(14799);
    expect(p.warnings).toEqual([]);
  });

  it('payments', () => {
    const csv = paymentsCsv([{ id: 'p1', payment_date: '2026-03-20', invoice_number: 'INV-0042', client_name: 'Acme Corp', amount_cents: 5000, method: 'check', reference: '1042', notes: '' }], 'USD');
    const [h, ...rows] = parseCsv(csv);
    const [p] = buildPaymentPreviews(rows, autoMap(PAYMENT_FIELDS, h), {
      dateOrder: 'MDY',
      accountCurrency: 'USD',
      invoices: [{ id: 'i1', invoice_number: 'INV-0042', client_name: 'Acme Corp', status: 'sent', balance_cents: 14799 }],
      existing: [],
    });
    expect(p).toMatchObject({ payment_date: '2026-03-20', amount_cents: 5000, method: 'check', reference: '1042', freshbooks_id: '', errors: [] });
  });
});
