/**
 * In-memory stand-in for Supabase used only by the demo build (VITE_DEMO=1).
 * It answers the PostgREST/Auth requests the app makes and mirrors the
 * database rules in supabase/migrations (status derivation, payment checks,
 * totals via the same calcInvoice formula). State resets on reload.
 */
import { calcInvoice, depositAmount } from '../../shared/calc';
import type { Account, Client, Invoice, InvoiceItem, Payment, TaxRate } from '../../shared/types';
import { seed, type DemoDb } from './seed';

type Row = Record<string, unknown>;

const USER_ID = '00000000-0000-4000-8000-000000000001';
const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER_ID, role: 'authenticated', exp: 4102444800 })}.demo`;
const user = { id: USER_ID, email: 'owner@brightline.example', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
export const demoSession = { access_token: jwt, refresh_token: 'demo', token_type: 'bearer', expires_in: 3600 * 24 * 365, expires_at: 4102444800, user };

const db = seed(USER_ID);

class PgError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`);
const displayName = (c: Client) => c.company_name.trim() || `${c.first_name} ${c.last_name}`.trim();

// ---------------------------------------------------------------------------
// Rules mirrored from the database
// ---------------------------------------------------------------------------

function deriveStatus(inv: Invoice) {
  if (inv.voided_at) {
    if (inv.amount_paid_cents > 0) throw new PgError('P0001', 'Cannot void an invoice that has payments. Delete its payments first.');
    inv.status = 'void';
  } else if (inv.total_cents > 0 && inv.amount_paid_cents >= inv.total_cents) inv.status = 'paid';
  else if (inv.amount_paid_cents > 0) inv.status = 'partial';
  else if (inv.viewed_at) inv.status = 'viewed';
  else if (inv.sent_at) inv.status = 'sent';
  else inv.status = 'draft';
  if (inv.amount_paid_cents > inv.total_cents)
    throw new PgError('P0001', `Invoice total (${inv.total_cents}) cannot be less than the amount already paid (${inv.amount_paid_cents}).`);
  inv.balance_cents = inv.total_cents - inv.amount_paid_cents;
}

function recalc(inv: Invoice) {
  const items = db.invoice_items.filter((i) => i.invoice_id === inv.id).sort((a, b) => a.position - b.position);
  const t = calcInvoice(
    items.map((i) => ({ quantity: Number(i.quantity), rate_cents: Number(i.rate_cents), tax_rate: Number(i.tax_rate), tax2_rate: Number(i.tax2_rate ?? 0) })),
    { type: inv.discount_type, percent: Number(inv.discount_percent), fixed_cents: Number(inv.discount_fixed_cents) },
  );
  items.forEach((i, n) => {
    i.line_total_cents = t.lineTotals[n];
    i.tax_cents = t.lineTax1[n];
    i.tax2_cents = t.lineTax2[n];
  });
  const next = {
    ...inv,
    subtotal_cents: t.subtotal,
    discount_cents: t.discount,
    tax_cents: t.tax,
    total_cents: t.total,
    deposit_cents: depositAmount(t.total, inv.deposit_type ?? 'none', Number(inv.deposit_percent ?? 0), Number(inv.deposit_fixed_cents ?? 0)),
  };
  next.amount_paid_cents = db.payments.filter((p) => p.invoice_id === inv.id).reduce((s, p) => s + Number(p.amount_cents), 0);
  deriveStatus(next);
  Object.assign(inv, next);
}

function validatePayment(p: Payment, existingId?: string) {
  const inv = db.invoices.find((i) => i.id === p.invoice_id);
  if (!inv) throw new PgError('P0001', 'Invoice not found');
  if (inv.status === 'void') throw new PgError('P0001', 'Cannot record a payment on a void invoice');
  const other = db.payments.filter((x) => x.invoice_id === p.invoice_id && x.id !== existingId).reduce((s, x) => s + Number(x.amount_cents), 0);
  if (!(Number(p.amount_cents) > 0)) throw new PgError('23514', 'amount must be positive');
  if (Number(p.amount_cents) > inv.total_cents - other)
    throw new PgError('P0001', `Payment amount exceeds the balance due (${Math.max(inv.total_cents - other, 0)} cents remaining)`);
  p.client_id = inv.client_id;
  return inv;
}

function checkClient(c: Client) {
  if (!c.first_name.trim() && !c.last_name.trim() && !c.company_name.trim())
    throw new PgError('23514', 'new row violates check constraint "clients_has_name"');
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

function invoiceList(): Row[] {
  const t = today();
  return db.invoices.map((i) => {
    const c = db.clients.find((x) => x.id === i.client_id)!;
    const overdue = ['sent', 'viewed', 'partial'].includes(i.status) && i.balance_cents > 0 && i.due_date < t;
    return {
      ...i,
      display_status: overdue ? 'overdue' : i.status,
      client_company: c.company_name || null,
      client_contact: `${c.first_name} ${c.last_name}`.trim(),
      client_name: displayName(c),
      client_email: c.email,
    };
  });
}

function clientSummary(): Row[] {
  return db.clients.map((c) => {
    const invs = db.invoices.filter((i) => i.client_id === c.id);
    const billable = invs.filter((i) => i.status !== 'draft' && i.status !== 'void');
    return {
      ...c,
      display_name: displayName(c),
      total_invoiced_cents: billable.reduce((s, i) => s + i.total_cents, 0),
      total_paid_cents: invs.filter((i) => i.status !== 'void').reduce((s, i) => s + i.amount_paid_cents, 0),
      outstanding_cents: billable.reduce((s, i) => s + i.balance_cents, 0),
      invoice_count: invs.length,
    };
  });
}

function paymentList(): Row[] {
  return db.payments.map((p) => {
    const inv = db.invoices.find((i) => i.id === p.invoice_id)!;
    const c = db.clients.find((x) => x.id === p.client_id)!;
    return { ...p, invoice_number: inv.invoice_number, client_name: displayName(c) };
  });
}

function publicInvoice(token: string): Row | null {
  const inv = db.invoices.find((i) => i.public_token === token);
  if (!inv) return null;
  const row = invoiceList().find((r) => r.id === inv.id)!;
  const c = db.clients.find((x) => x.id === inv.client_id)!;
  const a = db.accounts[0];
  return {
    invoice: inv,
    display_status: row.display_status,
    items: db.invoice_items.filter((i) => i.invoice_id === inv.id).sort((x, y) => x.position - y.position),
    payments: db.payments
      .filter((p) => p.invoice_id === inv.id)
      .sort((x, y) => x.payment_date.localeCompare(y.payment_date))
      .map((p) => ({ payment_date: p.payment_date, amount_cents: p.amount_cents, method: p.method })),
    client: c,
    business: a,
  };
}

const TABLES: Record<string, () => Row[]> = {
  accounts: () => db.accounts as unknown as Row[],
  clients: () => db.clients as unknown as Row[],
  tax_rates: () => db.tax_rates as unknown as Row[],
  invoices: () => db.invoices as unknown as Row[],
  invoice_items: () => db.invoice_items as unknown as Row[],
  payments: () => db.payments as unknown as Row[],
  items: () => db.items as unknown as Row[],
  expenses: () => db.expenses as unknown as Row[],
  expense_imports: () => db.expense_imports as unknown as Row[],
  expense_rules: () => db.expense_rules as unknown as Row[],
  invoice_emails: () => db.invoice_emails as unknown as Row[],
  invoice_list: invoiceList,
  client_summary: clientSummary,
  payment_list: paymentList,
};

// ---------------------------------------------------------------------------
// PostgREST query handling
// ---------------------------------------------------------------------------

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict']);

function cmp(a: unknown, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (typeof a === 'number' || (a !== '' && a !== null && !Number.isNaN(na) && !Number.isNaN(nb) && typeof a !== 'string')) return na - nb;
  return String(a ?? '').localeCompare(b);
}

function test(row: Row, col: string, expr: string): boolean {
  const dot = expr.indexOf('.');
  const op = expr.slice(0, dot);
  const val = expr.slice(dot + 1);
  const v = row[col];
  switch (op) {
    case 'eq':
      return String(v) === val;
    case 'neq':
      return String(v) !== val;
    case 'gt':
      return cmp(v, val) > 0;
    case 'gte':
      return cmp(v, val) >= 0;
    case 'lt':
      return cmp(v, val) < 0;
    case 'lte':
      return cmp(v, val) <= 0;
    case 'in':
      return val
        .replace(/^\(|\)$/g, '')
        .split(',')
        .map((s) => s.replace(/^"|"$/g, ''))
        .includes(String(v));
    case 'is':
      return val === 'null' ? v == null : String(v) === val;
    case 'not':
      return !test(row, col, val);
    case 'ilike': {
      const re = new RegExp(`^${val.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');
      return re.test(String(v ?? ''));
    }
    default:
      return true;
  }
}

function filterRows(rows: Row[], params: URLSearchParams): Row[] {
  let out = rows;
  for (const [k, v] of params) {
    if (RESERVED.has(k)) continue;
    if (k === 'or') {
      const parts = v.replace(/^\(|\)$/g, '').split(',');
      out = out.filter((r) =>
        parts.some((p) => {
          const i = p.indexOf('.');
          return test(r, p.slice(0, i), p.slice(i + 1));
        }),
      );
    } else out = out.filter((r) => test(r, k, v));
  }
  return out;
}

function sortRows(rows: Row[], order: string | null): Row[] {
  if (!order) return rows;
  const keys = order.split(',').map((s) => {
    const [col, dir] = s.split('.');
    return { col, desc: dir === 'desc' };
  });
  return [...rows].sort((a, b) => {
    for (const { col, desc } of keys) {
      const x = a[col];
      const y = b[col];
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''));
      if (c) return desc ? -c : c;
    }
    return 0;
  });
}

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Keep only the columns a query asked for (select=a,b,c), like PostgREST does. */
function project(rows: Row[], select: string | null): Row[] {
  if (!select || select.includes('*') || select.includes('(')) return rows;
  const cols = select.split(',').map((c) => c.trim()).filter(Boolean);
  return rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])));
}

function respondRows(rows: Row[], headers: Headers, status = 200): Response {
  const wantsObject = (headers.get('accept') ?? '').includes('vnd.pgrst.object');
  if (wantsObject) {
    if (rows.length !== 1) return json(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: null, hint: null });
    return json(status, structuredClone(rows[0]));
  }
  return json(status, structuredClone(rows));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

function insert(table: string, body: Row, merge = false): Row {
  const base = { id: uuid(), created_at: new Date().toISOString() };
  const account_id = db.accounts[0].id;
  switch (table) {
    case 'clients': {
      const c = { ...base, account_id, ...CLIENT_DEFAULTS, ...body, archived: Boolean(body.archived) } as unknown as Client;
      checkClient(c);
      db.clients.push(c);
      return c as unknown as Row;
    }
    case 'tax_rates': {
      const t = { ...base, account_id, name: String(body.name), rate: Number(body.rate), number: String(body.number ?? '') } as TaxRate & { account_id: string };
      db.tax_rates.push(t);
      return t as unknown as Row;
    }
    case 'expense_imports': {
      const imp = { ...base, account_id, file_name: '', bank: '', account_last4: '', period_start: null, period_end: null, transaction_count: 0, total_cents: 0, ...body };
      db.expense_imports.push(imp as never);
      return imp as unknown as Row;
    }
    case 'expenses': {
      const fp = (body.fingerprint as string) || null;
      if (fp && db.expenses.some((e) => e.fingerprint === fp))
        throw new PgError('23505', 'duplicate key value violates unique constraint "expenses_fingerprint_unique"', 409);
      if (!(Number(body.amount_cents) > 0)) throw new PgError('23514', 'new row violates check constraint "expenses_amount_cents_check"');
      const e = { ...base, account_id, import_id: null, merchant: '', category: 'Uncategorized', notes: '', fingerprint: fp, updated_at: base.created_at, ...body, amount_cents: Number(body.amount_cents) };
      db.expenses.push(e as never);
      return e as unknown as Row;
    }
    case 'invoice_emails': {
      const e = { ...base, account_id, kind: 'invoice', cc_emails: [], subject: '', ...body } as unknown as DemoDb['invoice_emails'][number];
      db.invoice_emails.push(e);
      return e as unknown as Row;
    }
    case 'expense_rules': {
      const match = String(body.match ?? '').trim();
      const existing = db.expense_rules.find((r) => r.match === match);
      if (existing) {
        if (!merge) throw new PgError('23505', 'duplicate key value violates unique constraint "expense_rules_match_unique"', 409);
        existing.category = String(body.category);
        return existing as unknown as Row;
      }
      const r = { ...base, account_id, match, category: String(body.category) };
      db.expense_rules.push(r);
      return r as unknown as Row;
    }
    case 'items': {
      const name = String(body.name ?? '').trim();
      if (!name) throw new PgError('23514', 'new row violates check constraint "items_name_check"');
      if (db.items.some((i) => i.name.toLowerCase() === name.toLowerCase()))
        throw new PgError('23505', 'duplicate key value violates unique constraint "items_account_name_unique"', 409);
      const it = { ...base, account_id, name, description: String(body.description ?? ''), rate_cents: Number(body.rate_cents ?? 0), tax_rate_id: (body.tax_rate_id as string) || null, tax2_rate_id: (body.tax2_rate_id as string) || null };
      db.items.push(it);
      return it as unknown as Row;
    }
    case 'payments': {
      const p = { ...base, account_id, method: 'other', reference: '', notes: '', stripe_session_id: null, payment_date: today(), ...body } as unknown as Payment & { account_id: string };
      p.amount_cents = Number(p.amount_cents);
      const inv = validatePayment(p);
      db.payments.push(p);
      recalc(inv);
      return p as unknown as Row;
    }
    default:
      throw new PgError('42501', 'Not supported in the demo');
  }
}

function update(table: string, rows: Row[], patch: Row) {
  for (const row of rows) {
    if (table === 'invoices') {
      const next = { ...(row as unknown as Invoice), ...patch } as Invoice;
      deriveStatus(next);
      Object.assign(row, next);
    } else if (table === 'payments') {
      const p = row as unknown as Payment;
      const next = { ...p, ...patch } as Payment;
      next.amount_cents = Number(next.amount_cents);
      const inv = validatePayment(next, p.id);
      Object.assign(p, next);
      recalc(inv);
    } else if (table === 'clients') {
      const next = { ...row, ...patch } as unknown as Client;
      checkClient(next);
      Object.assign(row, next);
    } else {
      Object.assign(row, patch);
    }
  }
}

function remove(table: string, rows: Row[]) {
  const ids = new Set(rows.map((r) => r.id));
  if (table === 'clients') {
    if (db.invoices.some((i) => ids.has(i.client_id)))
      throw new PgError('23503', 'update or delete on table "clients" violates foreign key constraint "invoices_client_id_fkey" on table "invoices"', 409);
    db.clients = db.clients.filter((c) => !ids.has(c.id));
  } else if (table === 'invoices') {
    // Items and payments are deleted with the invoice (ON DELETE CASCADE).
    db.invoices = db.invoices.filter((i) => !ids.has(i.id));
    db.invoice_emails = db.invoice_emails.filter((e) => !ids.has(e.invoice_id));
    db.invoice_items = db.invoice_items.filter((i) => !ids.has(i.invoice_id));
    db.payments = db.payments.filter((p) => !ids.has(p.invoice_id));
  } else if (table === 'payments') {
    const affected = new Set(rows.map((r) => r.invoice_id));
    db.payments = db.payments.filter((p) => !ids.has(p.id));
    db.invoices.filter((i) => affected.has(i.id)).forEach(recalc);
  } else if (table === 'items') {
    db.items = db.items.filter((i) => !ids.has(i.id));
  } else if (table === 'expense_imports') {
    db.expense_imports = db.expense_imports.filter((i) => !ids.has(i.id));
    db.expenses = db.expenses.filter((e) => !e.import_id || !ids.has(e.import_id)); // ON DELETE CASCADE
  } else if (table === 'expenses') {
    db.expenses = db.expenses.filter((e) => !ids.has(e.id));
  } else if (table === 'expense_rules') {
    db.expense_rules = db.expense_rules.filter((r) => !ids.has(r.id));
  } else if (table === 'tax_rates') {
    db.tax_rates = db.tax_rates.filter((t) => !ids.has(t.id));
    db.invoice_items.forEach((i) => ids.has(i.tax_rate_id) && (i.tax_rate_id = null));
  }
}

function saveInvoice(p: Row): string {
  const account = db.accounts[0] as Account;
  const number = String(p.invoice_number ?? '').trim();
  const id = (p.id as string) || null;
  if (db.invoices.some((i) => i.invoice_number === number && i.id !== id))
    throw new PgError('23505', 'duplicate key value violates unique constraint "invoices_number_unique"', 409);
  if (String(p.due_date) < String(p.issue_date)) throw new PgError('23514', 'new row violates check constraint "invoices_due_after_issue"');

  const fields = {
    client_id: String(p.client_id),
    invoice_number: number,
    issue_date: String(p.issue_date),
    due_date: String(p.due_date),
    payment_terms: (p.payment_terms ?? 'due_on_receipt') as Invoice['payment_terms'],
    po_number: String(p.po_number ?? ''),
    discount_type: (p.discount_type ?? 'none') as Invoice['discount_type'],
    discount_percent: Number(p.discount_percent ?? 0),
    discount_fixed_cents: Number(p.discount_fixed_cents ?? 0),
    notes: String(p.notes ?? ''),
    terms: String(p.terms ?? ''),
    deposit_type: (p.deposit_type ?? 'none') as Invoice['deposit_type'],
    deposit_percent: Number(p.deposit_percent ?? 0),
    deposit_fixed_cents: Number(p.deposit_fixed_cents ?? 0),
    allow_partial_payments: Boolean(p.allow_partial_payments),
  };

  let inv: Invoice;
  const backup = { invoices: structuredClone(db.invoices), items: structuredClone(db.invoice_items) };
  try {
    if (!id) {
      inv = {
        id: uuid(),
        account_id: account.id,
        ...fields,
        subtotal_cents: 0,
        discount_cents: 0,
        tax_cents: 0,
        total_cents: 0,
        deposit_cents: 0,
        amount_paid_cents: 0,
        balance_cents: 0,
        status: 'draft',
        public_token: Array.from({ length: 48 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join(''),
        sent_at: null,
        viewed_at: null,
        voided_at: null,
        created_at: new Date().toISOString(),
      };
      db.invoices.push(inv);
      if (number.startsWith(account.invoice_prefix)) {
        const suffix = number.slice(account.invoice_prefix.length);
        if (/^\d{1,9}$/.test(suffix)) account.next_invoice_number = Math.max(account.next_invoice_number, Number(suffix) + 1);
      }
    } else {
      inv = db.invoices.find((i) => i.id === id)!;
      if (!inv) throw new PgError('P0002', 'Invoice not found');
      if (inv.status === 'void') throw new PgError('P0001', 'Void invoices cannot be edited');
      Object.assign(inv, fields);
      db.invoice_items = db.invoice_items.filter((i) => i.invoice_id !== id);
    }
    ((p.items as Row[]) ?? []).forEach((it, n) =>
      db.invoice_items.push({
        id: uuid(),
        invoice_id: inv.id,
        position: n,
        name: String(it.name ?? ''),
        description: String(it.description ?? ''),
        quantity: Number(it.quantity ?? 0),
        rate_cents: Number(it.rate_cents ?? 0),
        tax_rate_id: (it.tax_rate_id as string) || null,
        tax_name: String(it.tax_name ?? ''),
        tax_rate: Number(it.tax_rate ?? 0),
        tax_number: String(it.tax_number ?? ''),
        tax2_rate_id: (it.tax2_rate_id as string) || null,
        tax2_name: String(it.tax2_name ?? ''),
        tax2_rate: Number(it.tax2_rate ?? 0),
        tax2_number: String(it.tax2_number ?? ''),
        tax2_cents: 0,
        line_total_cents: 0,
        tax_cents: 0,
      } as InvoiceItem & { invoice_id: string; id: string }),
    );
    recalc(inv);
    // Remember new items for the item picker (existing ones keep their price).
    for (const it of db.invoice_items.filter((i) => i.invoice_id === inv.id && i.name.trim())) {
      if (!db.items.some((x) => x.name.toLowerCase() === it.name.trim().toLowerCase())) {
        db.items.push({ id: uuid(), account_id: account.id, name: it.name.trim(), description: '', rate_cents: it.rate_cents, tax_rate_id: it.tax_rate_id, tax2_rate_id: it.tax2_rate_id });
      }
    }
  } catch (e) {
    db.invoices = backup.invoices;
    db.invoice_items = backup.items;
    throw e;
  }
  return inv.id;
}

function rpc(name: string, args: Row): unknown {
  switch (name) {
    case 'save_invoice':
      return saveInvoice(args.p as Row);
    case 'delete_client': {
      const id = String(args.p_client_id);
      const owned = db.invoices.filter((i) => i.client_id === id);
      if (owned.length && !args.p_with_invoices)
        throw new PgError('23503', 'update or delete on table "clients" violates foreign key constraint "invoices_client_id_fkey" on table "invoices"', 409);
      remove('invoices', owned as unknown as Row[]);
      if (!db.clients.some((c) => c.id === id)) throw new PgError('P0002', 'Client not found');
      db.clients = db.clients.filter((c) => c.id !== id);
      return null;
    }
    case 'get_public_invoice':
      return publicInvoice(String(args.p_token));
    case 'mark_invoice_viewed': {
      // The real app ignores the owner opening their own link; the demo marks it so the status change is visible.
      const inv = db.invoices.find((i) => i.public_token === args.p_token);
      if (inv && !inv.viewed_at && inv.sent_at && inv.status !== 'void') {
        inv.viewed_at = new Date().toISOString();
        deriveStatus(inv);
      }
      return null;
    }
    default:
      throw new PgError('42883', `function ${name} does not exist`, 404);
  }
}

// ---------------------------------------------------------------------------
// Entry point: a fetch() replacement
// ---------------------------------------------------------------------------

export async function handleRequest(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const req = input instanceof Request ? input : null;
  const url = new URL(req ? req.url : String(input));
  const method = (init?.method ?? req?.method ?? 'GET').toUpperCase();
  const headers = new Headers(init?.headers ?? req?.headers);
  const rawBody = typeof init?.body === 'string' ? init.body : req ? await req.text() : '';
  const body = rawBody ? JSON.parse(rawBody) : null;
  const path = url.pathname;

  try {
    if (path.startsWith('/auth/v1/')) {
      if (path.endsWith('/logout')) return new Response(null, { status: 204 });
      if (path.endsWith('/user')) return json(200, user); // also "update password"
      if (path.endsWith('/recover') || path.endsWith('/resend')) return json(200, {});
      if (path.endsWith('/token') && url.searchParams.get('grant_type') === 'password') {
        // Any password works, but only for the sample account's email.
        if (String(body?.email ?? '').toLowerCase() !== user.email || !body?.password)
          return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      }
      return json(200, demoSession);
    }
    if (path.startsWith('/storage/v1/')) return json(200, {});

    const rpcMatch = path.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (rpcMatch) return json(200, rpc(rpcMatch[1], body ?? {}));

    const tableMatch = path.match(/^\/rest\/v1\/(\w+)$/);
    if (!tableMatch || !TABLES[tableMatch[1]]) return json(404, { code: '42P01', message: 'relation does not exist' });
    const table = tableMatch[1];
    const params = url.searchParams;
    const wantsRows = (headers.get('prefer') ?? '').includes('return=representation');

    if (method === 'GET' || method === 'HEAD') {
      let rows = sortRows(filterRows(TABLES[table](), params), params.get('order'));
      const offset = Number(params.get('offset')) || 0;
      const limit = Number(params.get('limit'));
      rows = rows.slice(offset, limit > 0 ? offset + limit : undefined);
      return respondRows(project(rows, params.get('select')), headers);
    }
    if (method === 'POST') {
      const merge = (headers.get('prefer') ?? '').includes('merge-duplicates');
      const created = (Array.isArray(body) ? body : [body]).map((b: Row) => insert(table, b, merge));
      return wantsRows ? respondRows(created, headers, 201) : new Response(null, { status: 201 });
    }
    const targets = filterRows(TABLES[table](), params);
    if (method === 'PATCH') {
      update(table, targets, body ?? {});
      return wantsRows ? respondRows(targets, headers) : new Response(null, { status: 204 });
    }
    if (method === 'DELETE') {
      remove(table, targets);
      return new Response(null, { status: 204 });
    }
    return json(405, { message: 'Method not allowed' });
  } catch (e) {
    if (e instanceof PgError) return json(e.status, { code: e.code, message: e.message, details: null, hint: null });
    console.error(e);
    return json(500, { code: 'XX000', message: (e as Error).message, details: null, hint: null });
  }
}

const CLIENT_DEFAULTS = {
  first_name: '',
  last_name: '',
  company_name: '',
  email: '',
  phone: '',
  business_phone: '',
  mobile_phone: '',
  country: '',
  address_line1: '',
  address_line2: '',
  city: '',
  state: '',
  zip: '',
  notes: '',
};

// Derive totals and statuses for the seeded invoices.
db.invoices.forEach(recalc);
