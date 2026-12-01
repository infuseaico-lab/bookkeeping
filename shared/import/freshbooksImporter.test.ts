import { describe, expect, it } from 'vitest';
import { calcInvoice } from '../calc';
import type { ClientRow, FbClient, FbInvoice, FbPayment, InvoicePayload, PaymentRow } from './freshbooksApi';
import { mapPaymentMethod } from './freshbooksApi';
import { formatSummary, runImport, type ImportTarget } from './freshbooksImporter';

/** In-memory target that enforces the same rules as the database. */
function fakeTarget(prefix = '') {
  let seq = 0;
  const db = {
    account: { id: 'acc', currency: 'USD', invoice_prefix: prefix, next_invoice_number: 1 },
    clients: [{ id: 'existing-1', freshbooks_id: null as string | null, email: 'jane@acme.test', company_name: 'Acme (manual)' }] as (ClientRow & { id: string })[] | any[],
    invoices: new Map<string, InvoicePayload & { id: string; total: number; paid: number }>(),
    payments: new Map<string, PaymentRow & { id: string; invoice_id: string }>(),
  };
  const paidFor = (invId: string) => [...db.payments.values()].filter((p) => p.invoice_id === invId).reduce((s, p) => s + p.amount_cents, 0);
  const target: ImportTarget = {
    account: async () => db.account,
    listClients: async () => db.clients.map((c) => ({ id: c.id, freshbooks_id: c.freshbooks_id ?? null, email: c.email, company_name: c.company_name })),
    insertClient: async (row) => {
      const id = `c${++seq}`;
      db.clients.push({ ...row, id });
      return id;
    },
    updateClient: async (id, row) => void Object.assign(db.clients.find((c) => c.id === id), row),
    importInvoice: async (p) => {
      const found = [...db.invoices.values()].find((i) => i.freshbooks_id === p.freshbooks_id);
      const total = calcInvoice(p.items, { type: p.discount_type, percent: p.discount_percent, fixed_cents: 0 }).total;
      if (found) {
        if (paidFor(found.id) > total) throw new Error('Invoice total cannot be less than the amount already paid');
        Object.assign(found, p, { total });
        return { id: found.id, action: 'updated' };
      }
      if ([...db.invoices.values()].some((i) => i.invoice_number === p.invoice_number)) throw new Error('That invoice number is already in use.');
      const id = `i${++seq}`;
      db.invoices.set(id, { ...p, id, total, paid: 0 });
      return { id, action: 'imported' };
    },
    findPaymentByFreshbooksId: async (fb) => {
      const p = [...db.payments.values()].find((x) => x.freshbooks_id === fb);
      return p ? { id: p.id, invoice_id: p.invoice_id } : null;
    },
    insertPayment: async (invoiceId, row) => {
      const inv = db.invoices.get(invoiceId)!;
      if (row.amount_cents > inv.total - paidFor(invoiceId)) throw new Error('Payment amount exceeds the balance due');
      const id = `p${++seq}`;
      db.payments.set(id, { ...row, id, invoice_id: invoiceId });
    },
    updatePayment: async (id, row) => void Object.assign(db.payments.get(id)!, row),
    recalcInvoice: async (id) => {
      db.invoices.get(id)!.paid = paidFor(id);
    },
    invoiceState: async (id) => {
      const i = db.invoices.get(id)!;
      return { total_cents: i.total, amount_paid_cents: i.paid, status: i.paid >= i.total && i.total > 0 ? 'paid' : i.paid > 0 ? 'partial' : i.sent_at ? 'sent' : 'draft' };
    },
    setNextInvoiceNumber: async (n) => {
      db.account.next_invoice_number = n;
    },
  };
  return { db, target };
}

const usd = (amount: string) => ({ amount, code: 'USD' });
const clients: FbClient[] = [
  { id: 11, fname: 'Jane', lname: 'Doe', organization: 'Acme Corp', email: 'JANE@acme.test', p_city: 'Springfield', vis_state: 0 },
  { id: 12, fname: 'Bob', lname: 'Lee', organization: '', email: 'bob@lee.test', vis_state: 2 },
  { id: 13, organization: 'Gone Ltd', vis_state: 1 },
];
const invoices: FbInvoice[] = [
  {
    invoiceid: 101, invoice_number: '0000101', customerid: 11, create_date: '2024-01-10', due_date: '2024-02-09', due_offset_days: 30,
    v3_status: 'paid', amount: usd('1100.00'), paid: usd('1100.00'), currency_code: 'USD', discount_value: '0',
    lines: [{ name: 'Design', description: 'Homepage', qty: '2', unit_cost: usd('500.00'), taxName1: 'GST', taxAmount1: '10' }],
  },
  {
    invoiceid: 102, invoice_number: '0000102', customerid: 12, create_date: '2024-02-01', due_date: '2024-02-01', due_offset_days: 0,
    v3_status: 'partial', amount: usd('100.01'), paid: usd('40.00'), currency_code: 'USD',
    lines: [{ name: 'Consulting', qty: '1', unit_cost: usd('100.00') }],
  },
  { invoiceid: 103, invoice_number: '0000103', customerid: 99, organization: 'Former Client', create_date: '2024-03-01', v3_status: 'draft', amount: usd('50.00'), currency_code: 'USD', lines: [{ name: 'Fix', qty: '1', unit_cost: usd('50.00') }] },
  { invoiceid: 104, invoice_number: '0000104', customerid: 11, create_date: '2024-03-02', v3_status: 'sent', amount: usd('10.00'), currency_code: 'CAD', lines: [] },
  { invoiceid: 105, invoice_number: '0000105', customerid: 11, create_date: '2024-03-03', v3_status: 'sent', vis_state: 1, amount: usd('10.00'), currency_code: 'USD', lines: [] },
];
const payments: FbPayment[] = [
  { id: 501, invoiceid: 101, amount: usd('600.00'), date: '2024-01-20', type: 'Check', transactionid: '1042' },
  { id: 502, invoiceid: 101, amount: usd('500.00'), date: '2024-01-25', type: 'VISA' },
  { id: 503, invoiceid: 102, amount: usd('40.00'), date: '2024-02-05', type: 'PayPal', note: 'thanks' },
  { id: 504, invoiceid: 102, amount: usd('500.00'), date: '2024-02-06', type: 'Cash' }, // exceeds balance
  { id: 505, invoiceid: 104, amount: usd('10.00'), date: '2024-03-05', type: 'Cash' }, // invoice skipped
  { id: 506, invoiceid: null, amount: usd('5.00'), date: '2024-03-05', type: 'Credit' },
];
const source = { listClients: async () => clients, listInvoices: async () => invoices, listPayments: async () => payments };

describe('runImport', () => {
  it('imports, links, skips, fails and reports mismatches', async () => {
    const { db, target } = fakeTarget();
    const s = await runImport(source, target);
    // Jane matched the manually created client by email (linked, not duplicated); Bob new; deleted skipped; placeholder for client 99.
    expect(s.clients).toEqual({ imported: 2, updated: 1, skipped: 1, failed: 0 });
    expect(db.clients.find((c: any) => c.id === 'existing-1')).toMatchObject({ freshbooks_id: '11', company_name: 'Acme Corp' });
    expect(db.clients.find((c: any) => c.company_name === 'Former Client')).toMatchObject({ archived: true });
    expect(s.invoices).toEqual({ imported: 3, updated: 0, skipped: 2, failed: 0 });
    expect(s.payments).toEqual({ imported: 3, updated: 0, skipped: 2, failed: 1 });
    expect(s.failures.join()).toMatch(/504.*exceeds the balance/);
    // 102: FreshBooks says 100.01 but lines add to 100.00.
    expect(s.mismatches).toEqual([{ invoice_number: '0000102', issue: 'total 100.00 vs FreshBooks 100.01' }]);
    const p501 = [...db.payments.values()].find((p) => p.freshbooks_id === '501')!;
    expect(p501).toMatchObject({ method: 'check', reference: '1042', amount_cents: 60000, payment_date: '2024-01-20' });
    expect([...db.payments.values()].find((p) => p.freshbooks_id === '503')!.notes).toBe('thanks · FreshBooks type: PayPal');
    const inv101 = [...db.invoices.values()].find((i) => i.freshbooks_id === '101')!;
    expect(inv101).toMatchObject({ invoice_number: '0000101', issue_date: '2024-01-10', due_date: '2024-02-09', payment_terms: 'net_30', total: 110000, paid: 110000 });
    expect(inv101.items[0]).toMatchObject({ name: 'Design', description: 'Homepage', quantity: 2, rate_cents: 50000, tax_rate: 10 });
    expect([...db.invoices.values()].find((i) => i.freshbooks_id === '103')!.sent_at).toBeNull();
    expect(formatSummary(s)).toContain('Invoices whose totals or payments do not match FreshBooks (1)');
  });

  it('is idempotent: a second run updates instead of duplicating', async () => {
    const { db, target } = fakeTarget();
    await runImport(source, target);
    const counts = { c: db.clients.length, i: db.invoices.size, p: db.payments.size };
    const s = await runImport(source, target);
    expect({ c: db.clients.length, i: db.invoices.size, p: db.payments.size }).toEqual(counts);
    expect(s.clients.imported).toBe(0);
    expect(s.invoices).toMatchObject({ imported: 0, updated: 3 });
    expect(s.payments).toMatchObject({ imported: 0, updated: 3 });
  });

  it('writes nothing in a dry run', async () => {
    const { db, target } = fakeTarget();
    const s = await runImport(source, target, { dryRun: true });
    expect(db.invoices.size).toBe(0);
    expect(db.payments.size).toBe(0);
    expect(s.invoices.imported).toBe(3);
    expect(formatSummary(s)).toContain('DRY RUN');
  });

  it('advances the next invoice number past imported numbers with the account prefix', async () => {
    const { db, target } = fakeTarget('0000');
    const s = await runImport(source, target);
    expect(s.nextInvoiceNumber).toBe(104);
    expect(db.account.next_invoice_number).toBe(104);
  });
});

describe('mapPaymentMethod', () => {
  it('maps FreshBooks payment types', () => {
    expect(mapPaymentMethod('Bank Transfer')).toBe('bank_transfer');
    expect(mapPaymentMethod('ACH')).toBe('bank_transfer');
    expect(mapPaymentMethod('MasterCard')).toBe('credit_card');
    expect(mapPaymentMethod('Cheque')).toBe('check');
    expect(mapPaymentMethod('Credit')).toBe('other');
  });
});
