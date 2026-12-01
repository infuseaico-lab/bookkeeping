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
