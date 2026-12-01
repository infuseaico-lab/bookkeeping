/** Sample data for the demo build: a small design studio with a year of history, dated relative to today. */
import { calcInvoice } from '../../shared/calc';
import type { Account, Client, Expense, ExpenseImport, Invoice, InvoiceEmail, InvoiceItem, Payment, PaymentMethod, PaymentTerms, SavedItem, TaxRate } from '../../shared/types';
import { assignFingerprints } from '../../shared/expenses/statement';
import { categorize, merchantName } from '../../shared/expenses/categorize';

export type ItemRow = InvoiceItem & { id: string; invoice_id: string };
export interface DemoDb {
  accounts: Account[];
  clients: Client[];
  tax_rates: (TaxRate & { account_id: string })[];
  invoices: Invoice[];
  invoice_items: ItemRow[];
  payments: (Payment & { account_id: string })[];
  items: (SavedItem & { account_id: string })[];
  expenses: (Expense & { account_id: string; updated_at: string })[];
  expense_imports: (ExpenseImport & { account_id: string })[];
  expense_rules: { id: string; account_id: string; match: string; category: string; created_at: string }[];
  invoice_emails: (InvoiceEmail & { account_id: string })[];
}

// Made-up statement lines for the sample studio (merchants are fictional).
const SAMPLE_SPEND: [string, number][] = [
  ['PURCHASE 0102 ADOBE *CREATIVE CLD ADOBE.LY/ENCA', 5999],
  ['PURCHASE 0103 FIGMA MONTHLY FIGMA.COM CA', 4500],
  ['PURCHASE 0104 GOOGLE *GSUITE BRIGHTL CC@GOOGLE.COM', 1440],
  ['CHECKCARD 0105 TST* LARIMER CAFE DENVER CO 24137466 CKCD 5812 XXXXXXXXXXXX4421', 2365],
  ['CHECKCARD 0106 SUMMIT FUEL 21 DENVER CO CKCD 5542 XXXXXXXXXXXX4421', 5410],
  ['Zelle payment to Dana Ruiz Conf# k2p9qz1', 45000],
  ['PURCHASE 0108 AMAZON MKTPL*2B7XK90 Amzn.com/billWA', 3899],
  ['CHECKCARD 0109 PEAK PRINT SHOP DENVER CO CKCD 7338 XXXXXXXXXXXX4421', 12800],
  ['CHECKCARD 0110 DENVER PARKING 16TH ST DENVER CO CKCD 7523 XXXXXXXXXXXX4421', 800],
  ['PURCHASE 0111 VERIZON WRLS AUTOPAY 800-922-0204 NJ', 8520],
  ['CHECKCARD 0112 KING SOOPERS 44 DENVER CO CKCD 5411 XXXXXXXXXXXX4421', 4733],
  ['CHECKCARD 0113 TST* LARIMER CAFE DENVER CO 24137466 CKCD 5812 XXXXXXXXXXXX4421', 1890],
  ['PURCHASE 0114 OPENAI *CHATGPT SUBSCR OPENAI.COM CA', 2000],
  ['CHECKCARD 0115 MOUNTAIN VIEW PHOTO LAB BOULDER CO CKCD 7395 XXXXXXXXXXXX4421', 6450],
  ['ONLINE TRANSFER TO SAV XXXXXX8812 REF #IB0QZK', 100000],
  ['CHECKCARD 0116 FRONTIER AIRL 4223 DENVER CO CKCD 3381 XXXXXXXXXXXX4421', 18940],
  ['CHECKCARD 0117 HOTEL VAIL LODGE VAIL CO CKCD 7011 XXXXXXXXXXXX4421', 31200],
  ['MONTHLY MAINTENANCE FEE', 1600],
  ['CHECKCARD 0118 STAPLES 0921 DENVER CO CKCD 5943 XXXXXXXXXXXX4421', 5612],
  ['PURCHASE 0119 NETLIFY NETLIFY.COM CA', 1900],
];

function sampleExpenses(accountId: string, now: Date, nextId: (p: string) => string) {
  const months = [2, 1]; // two full months back
  const imports: (ExpenseImport & { account_id: string })[] = [];
  const expenses: (Expense & { account_id: string; updated_at: string })[] = [];
  for (const back of months) {
    const start = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const end = new Date(now.getFullYear(), now.getMonth() - back + 1, 0);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const importId = nextId('e0000000');
    const rows = assignFingerprints(
      SAMPLE_SPEND.map(([description, cents], i) => ({
        date: iso(new Date(start.getFullYear(), start.getMonth(), 2 + ((i * 3 + back) % (end.getDate() - 2)))),
        description,
        amount_cents: back === 1 ? cents : Math.round(cents * (0.85 + (i % 5) * 0.06)),
        kind: 'debit' as const,
      })),
    );
    rows.forEach((r) =>
      expenses.push({
        id: nextId('x0000000'),
        account_id: accountId,
        import_id: importId,
        expense_date: r.date,
        description: r.description,
        merchant: merchantName(r.description),
        amount_cents: r.amount_cents,
        category: categorize(r.description).category,
        notes: '',
        fingerprint: `sample|${back}|${r.fingerprint}`,
        created_at: `${iso(end)}T12:00:00.000Z`,
        updated_at: `${iso(end)}T12:00:00.000Z`,
      }),
    );
    imports.push({
      id: importId,
      account_id: accountId,
      file_name: `statement-${iso(end)}.pdf`,
      bank: 'Sample Bank',
      account_last4: '4421',
      period_start: iso(start),
      period_end: iso(end),
      transaction_count: rows.length,
      total_cents: rows.reduce((s, r) => s + r.amount_cents, 0),
      created_at: `${iso(end)}T12:00:00.000Z`,
    });
  }
  return { imports, expenses };
}

let n = 0;
const id = (prefix: string) => `${prefix}-0000-4000-8000-${String(++n).padStart(12, '0')}`;
let s = 20261;
const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
const pick = <T,>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: string, k: number) => {
  const [y, m, dd] = d.split('-').map(Number);
  return iso(new Date(y, m - 1, dd + k));
};
const token = () => Array.from({ length: 48 }, () => '0123456789abcdef'[Math.floor(rand() * 16)]).join('');

const CATALOG = [
  { d: 'Brand strategy workshop (half day)', q: [1], r: 180000, tax: false },
  { d: 'Logo and identity design', q: [1], r: 240000, tax: false },
  { d: 'Website design, per page', q: [3, 4, 5, 6], r: 65000, tax: false, note: 'Home, services, about and contact' },
  { d: 'Front-end development', q: [8, 12, 16, 22.5], r: 12500, tax: false },
  { d: 'Copywriting', q: [4, 6, 9.5], r: 9500, tax: false },
  { d: 'Monthly site maintenance', q: [1], r: 35000, tax: false, note: 'Updates, backups and uptime monitoring' },
  { d: 'Product photography, half day', q: [1], r: 90000, tax: false },
  { d: 'Printed business cards (500)', q: [1, 2], r: 14500, tax: true },
  { d: 'Large-format window decal', q: [1, 2], r: 32000, tax: true },
] as { d: string; q: readonly number[]; r: number; tax: boolean; note?: string }[];

export function seed(ownerId: string): DemoDb {
  const accountId = id('a0000000');
  const account: Account = {
    id: accountId,
    owner_id: ownerId,
    business_name: 'Brightline Studio',
    email: 'hello@brightline.example',
    phone: '(303) 555-0142',
    country: 'United States',
    address_line1: '1550 Wynkoop St',
    address_line2: 'Suite 210',
    city: 'Denver',
    state: 'CO',
    zip: '80202',
    tax_id: '84-1234567',
    logo_url: null,
    currency: 'USD',
    date_format: 'MMM D, YYYY',
    invoice_prefix: 'INV-',
    next_invoice_number: 1,
    default_payment_terms: 'due_on_receipt',
    default_notes: 'Thank you for your business!',
    default_terms: 'Payment due within the terms above. Bank transfer details on request.',
    stripe_enabled: true,
    theme: 'dark',
    email_from_name: '',
    email_reply_to: '',
    email_copy_me: true,
    email_invoice_subject: '',
    email_invoice_message: '',
    email_reminder_subject: '',
    email_reminder_message: '',
  };

  const tax = { id: id('t0000000'), account_id: accountId, name: 'Denver sales tax', rate: 8.81, number: '' };
  const taxRates = [tax, { id: id('t0000000'), account_id: accountId, name: 'Colorado state tax', rate: 2.9, number: '' }];

  const mk = (first: string, last: string, company: string, email: string, phone: string, city: string, state: string, zip: string, line1: string, notes = '', archived = false): Client => ({
    id: id('c0000000'),
    account_id: accountId,
    first_name: first,
    last_name: last,
    company_name: company,
    email,
    phone,
    business_phone: '',
    mobile_phone: '',
    country: 'United States',
    address_line1: line1,
    address_line2: '',
    city,
    state,
    zip,
    notes,
    archived,
    created_at: new Date().toISOString(),
  });
  const clients = [
    mk('Maya', 'Chen', 'Juniper Coffee Roasters', 'maya@junipercoffee.example', '(303) 555-0117', 'Denver', 'CO', '80205', '2901 Larimer St', 'Prefers invoices on the 1st.'),
    mk('Sam', 'Ortiz', 'Alpine Physical Therapy', 'billing@alpinept.example', '(720) 555-0188', 'Boulder', 'CO', '80302', '1120 Pearl St'),
    mk('Lena', 'Brooks', 'Harbor & Pine Realty', 'lena@harborpine.example', '(303) 555-0163', 'Golden', 'CO', '80401', '714 Washington Ave'),
    mk('Theo', 'Grant', 'Fieldnote Outfitters', 'accounts@fieldnote.example', '(970) 555-0129', 'Fort Collins', 'CO', '80524', '200 Linden St'),
    mk('Priya', 'Patel', 'Northside Animal Clinic', 'priya@northsidevet.example', '(303) 555-0104', 'Denver', 'CO', '80211', '3800 Tejon St', 'Pays by check.'),
    mk('Jonah', 'Weiss', 'Kestrel Labs', 'ap@kestrellabs.example', '(720) 555-0175', 'Denver', 'CO', '80216', '3500 Blake St'),
    mk('Rosa', 'Delgado', '', 'rosa.delgado@example.com', '(303) 555-0136', 'Lakewood', 'CO', '80226', '88 Garrison St'),
    mk('Ana', 'Ruiz', 'Copper Kettle Bakery', 'ana@copperkettle.example', '(303) 555-0151', 'Denver', 'CO', '80218', '1201 E 13th Ave', 'Closed in spring; kept for records.', true),
  ];
  const active = clients.filter((c) => !c.archived);

  const invoices: Invoice[] = [];
  const items: ItemRow[] = [];
  const payments: (Payment & { account_id: string })[] = [];
  const now = new Date();
  const todayIso = iso(now);
  const methods: PaymentMethod[] = ['bank_transfer', 'bank_transfer', 'check', 'zelle', 'credit_card', 'cash'];
  const termsDays: Record<string, number> = { due_on_receipt: 0, net_15: 15, net_30: 30 };

  // Two or three invoices per month over the last 12 months.
  const plan: { issue: string; client: Client }[] = [];
  for (let m = 11; m >= 0; m--) {
    const count = m === 0 ? 3 : 2 + (rand() > 0.6 ? 1 : 0);
    for (let k = 0; k < count; k++) {
      const maxDay = m === 0 ? Math.max(1, now.getDate()) : 26;
      const day = 1 + Math.floor(rand() * maxDay);
      const d = new Date(now.getFullYear(), now.getMonth() - m, Math.min(day, maxDay));
      const client = m >= 9 && k === 0 ? clients[7] : pick(active);
      plan.push({ issue: iso(d), client });
    }
  }
  plan.sort((a, b) => a.issue.localeCompare(b.issue));

  plan.forEach((p, idx) => {
    const terms = pick(['net_15', 'net_30', 'net_30', 'due_on_receipt'] as const) as PaymentTerms;
    const invId = id('i0000000');
    const lines = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => pick(CATALOG));
    const uniq = [...new Set(lines)];
    const rows: ItemRow[] = uniq.map((c, pos) => ({
      id: id('l0000000'),
      invoice_id: invId,
      position: pos,
      name: c.d,
      description: c.note ?? '',
      quantity: pick(c.q),
      rate_cents: c.r,
      tax_rate_id: c.tax ? tax.id : null,
      tax_name: c.tax ? tax.name : '',
      tax_rate: c.tax ? tax.rate : 0,
      tax_number: '',
      tax2_rate_id: null,
      tax2_name: '',
      tax2_rate: 0,
      tax2_number: '',
      tax2_cents: 0,
      line_total_cents: 0,
      tax_cents: 0,
    }));
    const discount = rand() > 0.85 ? { type: 'percent' as const, percent: 10 } : { type: 'none' as const, percent: 0 };
    const total = calcInvoice(rows, { ...discount, fixed_cents: 0 }).total;
    const age = Math.round((now.getTime() - new Date(p.issue + 'T12:00:00').getTime()) / 86400000);
    const isLast = idx >= plan.length - 2;

    const inv: Invoice = {
      id: invId,
      account_id: accountId,
      client_id: p.client.id,
      invoice_number: `INV-${String(idx + 1).padStart(4, '0')}`,
      issue_date: p.issue,
      due_date: addDays(p.issue, termsDays[terms] ?? 30),
      payment_terms: terms,
      po_number: rand() > 0.7 ? `PO-${1000 + Math.floor(rand() * 9000)}` : '',
      discount_type: discount.type,
      discount_percent: discount.percent,
      discount_fixed_cents: 0,
      // The newest invoice asks for a 30% deposit and lets the client pick an amount.
      deposit_type: idx === plan.length - 3 ? 'percent' : 'none',
      deposit_percent: idx === plan.length - 3 ? 30 : 0,
      deposit_fixed_cents: 0,
      deposit_cents: 0,
      allow_partial_payments: idx === plan.length - 3,
      notes: account.default_notes,
      terms: account.default_terms,
      subtotal_cents: 0,
      discount_cents: 0,
      tax_cents: 0,
      total_cents: 0,
      amount_paid_cents: 0,
      balance_cents: 0,
      status: 'draft',
      public_token: token(),
      sent_at: isLast ? null : `${p.issue}T16:00:00.000Z`,
      viewed_at: null,
      voided_at: null,
      created_at: `${p.issue}T15:00:00.000Z`,
    };
    items.push(...rows);
    invoices.push(inv);
    if (isLast) return; // newest two stay drafts

    const pay = (date: string, amount: number) => {
      const method = pick(methods);
      payments.push({
        id: id('p0000000'),
        account_id: accountId,
        invoice_id: invId,
        client_id: p.client.id,
        payment_date: date > todayIso ? todayIso : date,
        amount_cents: amount,
        method,
        reference: method === 'check' ? `#${1000 + Math.floor(rand() * 900)}` : method === 'bank_transfer' ? `ACH ${Math.floor(rand() * 900000 + 100000)}` : '',
        notes: '',
        stripe_session_id: null,
        created_at: `${date}T18:00:00.000Z`,
      });
    };

    if (idx === 5) inv.voided_at = `${addDays(p.issue, 3)}T10:00:00.000Z`;
    else if (age > 60) {
      if (idx === 9) pay(addDays(p.issue, 20), Math.round(total / 2)); // long-overdue partial
      else if (idx !== 13) pay(addDays(p.issue, 5 + Math.floor(rand() * 25)), total); // idx 13 stays unpaid (overdue)
      if (idx !== 13) inv.viewed_at = `${addDays(p.issue, 1)}T09:00:00.000Z`;
    } else if (age > 20) {
      const r = rand();
      inv.viewed_at = `${addDays(p.issue, 1)}T09:00:00.000Z`;
      if (r > 0.45) pay(addDays(p.issue, 10 + Math.floor(rand() * 10)), total);
      else if (r > 0.2) {
        pay(addDays(p.issue, 7), Math.round(total * 0.4));
        pay(addDays(p.issue, 18), Math.round(total * 0.3));
      }
    } else if (age > 3) {
      if (rand() > 0.5) inv.viewed_at = `${addDays(p.issue, 1)}T09:00:00.000Z`;
      if (rand() > 0.6) pay(todayIso, total);
    }
  });

  account.next_invoice_number = invoices.length + 1;
  // The saved item list, as the app would have learned it from these invoices.
  const savedItems = CATALOG.map((c) => ({
    id: id('s0000000'),
    account_id: accountId,
    name: c.d,
    description: '',
    rate_cents: c.r,
    tax_rate_id: c.tax ? tax.id : null,
    tax2_rate_id: null,
  }));
  const sample = sampleExpenses(accountId, now, id);
  // Email history: each sent invoice was emailed to its client; unpaid overdue ones got a reminder.
  const invoiceEmails: DemoDb['invoice_emails'] = [];
  for (const inv of invoices) {
    if (!inv.sent_at) continue;
    const c = clients.find((x) => x.id === inv.client_id)!;
    if (!c.email) continue;
    invoiceEmails.push({ id: id('e0000000'), account_id: accountId, invoice_id: inv.id, kind: 'invoice', to_emails: [c.email], cc_emails: [], subject: `Invoice ${inv.invoice_number} from ${account.business_name}`, created_at: inv.sent_at });
    const paid = payments.filter((p) => p.invoice_id === inv.id).reduce((n, p) => n + p.amount_cents, 0);
    if (!inv.voided_at && paid === 0 && inv.due_date < addDays(todayIso, -14))
      invoiceEmails.push({ id: id('e0000000'), account_id: accountId, invoice_id: inv.id, kind: 'reminder', to_emails: [c.email], cc_emails: [], subject: `Reminder: invoice ${inv.invoice_number} from ${account.business_name}`, created_at: `${addDays(inv.due_date, 7)}T16:00:00.000Z` });
  }
  return {
    accounts: [account],
    clients,
    tax_rates: taxRates,
    invoices,
    invoice_items: items,
    payments,
    items: savedItems,
    expenses: sample.expenses,
    expense_imports: sample.imports,
    expense_rules: [],
    invoice_emails: invoiceEmails,
  };
}
