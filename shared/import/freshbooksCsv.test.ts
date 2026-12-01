import { describe, expect, it } from 'vitest';
import { parseCsv } from './parse';
import { CLIENT_FIELDS, INVOICE_FIELDS, autoMap, buildClientPreviews, buildInvoicePreviews, mapFreshbooksStatus } from './freshbooksCsv';

const clientsCsv = `Organization,First Name,Last Name,Email,Phone,Mobile,Street,City,Province,Postal Code,Country,Client ID
Acme Corp,Jane,Doe,jane@acme.test,555-1000,,1 Main St,Springfield,IL,62701,United States,101
Beta LLC,Bob,Lee,BOB@beta.test,,555-2000,,,,,,102
,Solo,Person,jane@acme.test,,,,,,,,103
acme corp,Other,Contact,other@acme.test,,,,,,,,104
,,,,,,,,,,,105`;

describe('client CSV', () => {
  const [headers, ...rows] = parseCsv(clientsCsv);
  const mapping = autoMap(CLIENT_FIELDS, headers);

  it('auto-maps FreshBooks headers', () => {
    expect(headers[mapping.company_name]).toBe('Organization');
    expect(headers[mapping.mobile_phone]).toBe('Mobile');
    expect(headers[mapping.state]).toBe('Province');
    expect(headers[mapping.zip]).toBe('Postal Code');
    expect(headers[mapping.freshbooks_id]).toBe('Client ID');
    expect(mapping.business_phone).toBe(-1);
  });

  it('flags duplicates by email and company name, against existing and within the file', () => {
    const previews = buildClientPreviews(rows, mapping, [
      { id: 'e1', name: 'Beta LLC', email: 'bob@beta.test', company_name: 'Beta LLC', first_name: '', last_name: '' },
    ]);
    expect(previews[0].duplicateOf).toBeUndefined();
    expect(previews[1].duplicateOf).toMatchObject({ source: 'existing', id: 'e1', reason: 'email' });
    expect(previews[2].duplicateOf).toMatchObject({ source: 'file', name: 'Acme Corp', reason: 'email' });
    expect(previews[3].duplicateOf).toMatchObject({ source: 'file', reason: 'company name' });
    expect(previews[4].error).toMatch(/no name/);
  });
});

const invoicesCsv = `Invoice #,Client Name,Date Issued,Due Date,Invoice Status,Item Name,Item Description,Rate,Quantity,Tax 1 Type,Tax 1 Rate,Invoice Total,Amount Paid,Date Paid,Currency
0000041,Acme Corp,03/01/2024,03/31/2024,paid,Design,Homepage,500.00,2,,,"1,000.00","1,000.00",03/20/2024,USD
0000042,Beta LLC,03/05/2024,04/04/2024,partial,Dev,,125.00,4,Sales Tax,10,550.00,200.00,,USD
0000042,Beta LLC,03/05/2024,04/04/2024,partial,Hosting,,0.00,1,,,550.00,200.00,,USD
0000043,New Client Co,03/09/2024,,draft,Consulting,,99.99,1,,,100.00,,,USD
0000044,Acme Corp,13/09/2024,,sent,X,,10,1,,,10.00,,,USD
0000045,Acme Corp,03/10/2024,,sent,X,,10,1,,,10.00,,,CAD`;

describe('invoice CSV', () => {
  const [headers, ...rows] = parseCsv(invoicesCsv);
  const mapping = autoMap(INVOICE_FIELDS, headers);
  const previews = buildInvoicePreviews(rows, mapping, {
    dateOrder: 'MDY',
    accountCurrency: 'USD',
    existingNumbers: new Set(['0000041']),
    clients: [{ id: 'c1', name: 'Acme Corp', email: 'jane@acme.test', company_name: 'Acme Corp', first_name: 'Jane', last_name: 'Doe' }],
  });
  const byNum = Object.fromEntries(previews.map((p) => [p.invoice_number, p]));

  it('groups line rows into one invoice and keeps the original number', () => {
    expect(previews).toHaveLength(5);
    expect(byNum['0000042'].lines).toHaveLength(2);
    expect(byNum['0000042'].computed_total_cents).toBe(55000);
    expect(byNum['0000042'].lines[0]).toMatchObject({ tax_name: 'Sales Tax', tax_rate: 10, quantity: 4, rate_cents: 12500 });
    expect(byNum['0000042'].amount_paid_cents).toBe(20000);
    expect(byNum['0000042'].status).toBe('partial');
  });

  it('flags duplicates, total mismatches, bad dates, client matches and currency', () => {
    expect(byNum['0000041'].duplicate).toBe(true);
    expect(byNum['0000041'].clientMatch?.id).toBe('c1');
    expect(byNum['0000041'].date_paid).toBe('2024-03-20');
    expect(byNum['0000043'].warnings.join()).toMatch(/Total differs/);
    expect(byNum['0000043'].clientMatch).toBeNull();
    expect(byNum['0000043'].due_date).toBe('2024-03-09');
    expect(byNum['0000044'].errors.join()).toMatch(/issue date/);
    expect(byNum['0000045'].errors.join()).toMatch(/Currency CAD/);
  });
});

describe('mapFreshbooksStatus', () => {
  it('maps FreshBooks statuses to our lifecycle', () => {
    expect(mapFreshbooksStatus('Draft')).toBe('draft');
    expect(mapFreshbooksStatus('created')).toBe('draft');
    expect(mapFreshbooksStatus('Viewed')).toBe('viewed');
    expect(mapFreshbooksStatus('auto-paid')).toBe('paid');
    expect(mapFreshbooksStatus('Overdue')).toBe('sent');
    expect(mapFreshbooksStatus('disputed')).toBe('sent');
  });
});

import { PAYMENT_FIELDS, buildPaymentPreviews } from './freshbooksCsv';

const paymentsCsv = `Date,Client,Invoice #,Payment Type,Amount,Transaction ID,Notes,Currency
2024-03-10,Acme Corp,0000041,Check,400.00,1042,,USD
2024-03-12,Acme Corp,0000041,VISA,600.00,,thanks,USD
2024-03-12,Acme Corp,0000041,VISA,600.00,,again,USD
2024-03-15,Acme Corp,0000041,Cash,50.00,,,USD
2024-03-15,Beta LLC,0000042,PayPal,100.00,,,USD
2024-03-15,Beta LLC,0000099,Cash,10.00,,,USD
2024-03-15,Beta LLC,0000042,Cash,(5.00),,,USD
2024-03-16,Beta LLC,0000042,Cash,20.00,,,CAD
2024-03-17,Gamma,0000043,Cash,10.00,,,USD`;

describe('payment CSV', () => {
  const [headers, ...rows] = parseCsv(paymentsCsv);
  const mapping = autoMap(PAYMENT_FIELDS, headers);
  const previews = buildPaymentPreviews(rows, mapping, {
    dateOrder: 'MDY',
    accountCurrency: 'USD',
    invoices: [
      { id: 'i41', invoice_number: '0000041', client_name: 'Acme Corp', status: 'sent', balance_cents: 100000 },
      { id: 'i42', invoice_number: '0000042', client_name: 'Beta LLC', status: 'partial', balance_cents: 30000 },
      { id: 'i43', invoice_number: '0000043', client_name: 'Gamma', status: 'void', balance_cents: 0 },
    ],
    existing: [{ invoice_id: 'i42', payment_date: '2024-03-15', amount_cents: 10000, reference: '' }],
  });

  it('maps FreshBooks payment export columns', () => {
    expect(headers[mapping.method]).toBe('Payment Type');
    expect(headers[mapping.reference]).toBe('Transaction ID');
    expect(headers[mapping.payment_date]).toBe('Date');
  });

  it('links to invoices and keeps method, reference and notes', () => {
    expect(previews[0]).toMatchObject({ invoice: { id: 'i41' }, amount_cents: 40000, method: 'check', reference: '1042', payment_date: '2024-03-10', errors: [] });
    expect(previews[1]).toMatchObject({ method: 'credit_card', notes: 'thanks', errors: [] });
    expect(previews[4].notes).toBe('FreshBooks type: PayPal');
  });

  it('flags duplicates within the file and against existing payments', () => {
    expect(previews[2].duplicate).toBe('Same as row 2 in this file');
    expect(previews[4].duplicate).toBe('Same payment is already in SuiteBooks');
  });

  it('rejects overpayment, unknown or void invoices, refunds and other currencies', () => {
    expect(previews[3].errors.join()).toMatch(/no balance left/); // 400 + 600 already used the 1000 balance
    expect(previews[5].errors.join()).toMatch(/0000099 isn't in SuiteBooks/);
    expect(previews[6].errors.join()).toMatch(/more than zero/);
    expect(previews[7].errors.join()).toMatch(/Currency CAD/);
    expect(previews[8].errors.join()).toMatch(/void/);
  });
});

// Same columns as FreshBooks' real "Invoice Details" and "Payments Collected" exports (names made up).
const fbInvoiceDetails = `Client Name,Invoice #,Date Issued,Date Due,Invoice Status,Date Paid,Item Name,Item Description,Rate,Quantity,Discount Percentage,Line Subtotal,Tax 1 Type,Tax 1 Amount,Tax 2 Type,Tax 2 Amount,Line Total,Currency
Northwind Co,0000001,2026-08-14,2026-09-13,paid,2026-08-18,Website Design,northwind.example,2500.00,1.00000000,0.00,2500.00,,0.00,,0.00,2500.00,USD
Northwind Co,0000001,2026-08-14,2026-09-13,paid,2026-08-18,Hosting,August 2026 to August 2027,300.00,1.00000000,0.00,300.00,Sales Tax,24.00,,0.00,324.00,USD
Contoso Roofing,0000008,2026-10-05,2026-10-05,paid,2026-10-12,Live Calls,Repairs & New Roof,190.00,10.00000000,0.00,1900.00,,0.00,,0.00,1900.00,USD
Fabrikam Builders,0000017,2026-11-30,2026-11-30,sent,,Social Signals,40 Social Signals,900.00,1.00000000,0.00,900.00,,0.00,,0.00,900.00,USD`;

const fbPaymentsCollected = `Date,Client Name,Method,Description,Payment for,Number,Amount,Currency
2026-08-18,Northwind Co,Check,check,Invoice,0000001,2000.00,USD
2026-08-20,Northwind Co,Bank Transfer,Deposit paid in full.,Invoice,0000001,824.00,USD
2026-10-12,Contoso Roofing,Check,,Invoice,0000008,1900.00,USD
2026-10-13,Contoso Roofing,Credit Card,,Retainer,,50.00,USD`;

describe('real FreshBooks export layouts', () => {
  const [ih, ...ir] = parseCsv(fbInvoiceDetails);
  const im = autoMap(INVOICE_FIELDS, ih);
  const invoices = buildInvoicePreviews(ir, im, { dateOrder: 'MDY', accountCurrency: 'USD', existingNumbers: new Set(), clients: [] });

  it('maps every Invoice Details column', () => {
    const used = new Set(Object.values(im).filter((v) => v >= 0));
    expect(ih.filter((_, i) => !used.has(i))).toEqual([]);
  });

  it('derives the tax rate from Tax 1 Amount and checks totals against Line Total', () => {
    const inv1 = invoices.find((p) => p.invoice_number === '0000001')!;
    expect(inv1.lines[1]).toMatchObject({ name: 'Hosting', description: 'August 2026 to August 2027', tax_name: 'Sales Tax', tax_rate: 8 });
    expect(inv1.computed_total_cents).toBe(282400);
    expect(inv1.expected_total_cents).toBe(282400);
    expect(invoices.find((p) => p.invoice_number === '0000008')!.lines[0]).toMatchObject({ quantity: 10, rate_cents: 19000 });
    expect(invoices.every((p) => !p.errors.length && !p.warnings.length)).toBe(true);
  });

  it('reads Payments Collected: invoice from "Number", skips non-invoice payments', () => {
    const [ph, ...pr] = parseCsv(fbPaymentsCollected);
    const pm = autoMap(PAYMENT_FIELDS, ph);
    expect(ph[pm.invoice_number]).toBe('Number');
    const targets = invoices.map((p) => ({ id: p.invoice_number, invoice_number: p.invoice_number, client_name: p.client_name, status: 'sent', balance_cents: p.computed_total_cents }));
    const pays = buildPaymentPreviews(pr, pm, { dateOrder: 'MDY', accountCurrency: 'USD', invoices: targets, existing: [] });
    expect(pays.slice(0, 3).every((p) => !p.errors.length && !p.duplicate)).toBe(true);
    expect(pays[0]).toMatchObject({ invoice: { id: '0000001' }, method: 'check', notes: 'check', amount_cents: 200000 });
    expect(pays[1]).toMatchObject({ method: 'bank_transfer', notes: 'Deposit paid in full.' });
    expect(pays[3].errors.join()).toMatch(/Retainer/);
  });
});

describe('two taxes on an imported line', () => {
  it('keeps Tax 1 and Tax 2 separate instead of combining them', () => {
    const csv = `Invoice #,Client Name,Date Issued,Item Name,Rate,Quantity,Tax 1 Type,Tax 1 Rate,Tax 2 Type,Tax 2 Rate,Invoice Total
0000050,Acme Corp,2026-01-05,Design,100.00,1,GST,5,PST,7,112.00`;
    const [h, ...rows] = parseCsv(csv);
    const [p] = buildInvoicePreviews(rows, autoMap(INVOICE_FIELDS, h), { dateOrder: 'MDY', accountCurrency: 'USD', existingNumbers: new Set(), clients: [] });
    expect(p.lines[0]).toMatchObject({ tax_name: 'GST', tax_rate: 5, tax2_name: 'PST', tax2_rate: 7 });
    expect(p.computed_total_cents).toBe(11200);
    expect(p.warnings).toEqual([]);
  });
});
