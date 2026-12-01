/** Writes imported records into Supabase with the service-role key (bypasses RLS; scoped by account id). */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ClientRow, InvoicePayload, PaymentRow } from '../../shared/import/freshbooksApi';
import type { ImportTarget, TargetClient } from '../../shared/import/freshbooksImporter';

function check<T>(res: { data: T; error: { message: string; code?: string } | null }, what: string): NonNullable<T> {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as NonNullable<T>;
}

export async function resolveAccountId(db: SupabaseClient, opts: { accountId?: string; email?: string }): Promise<string> {
  if (opts.accountId) return opts.accountId;
  if (!opts.email) throw new Error('Pass --account-email <your SuiteBooks login email> (or --account-id).');
  const wanted = opts.email.trim().toLowerCase();
  for (let page = 1; page < 100; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`Looking up user: ${error.message}`);
    const user = data.users.find((u) => u.email?.toLowerCase() === wanted);
    if (user) {
      const acc = check(await db.from('accounts').select('id').eq('owner_id', user.id).single(), 'Loading account');
      return acc.id as string;
    }
    if (data.users.length < 1000) break;
  }
  throw new Error(`No SuiteBooks user with email ${opts.email}. Sign up in the app first.`);
}

export class SupabaseTarget implements ImportTarget {
  constructor(
    private db: SupabaseClient,
    private accountId: string,
  ) {}

  static fromEnv(url: string, serviceKey: string) {
    return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async account() {
    const a = check(
      await this.db.from('accounts').select('id, currency, invoice_prefix, next_invoice_number').eq('id', this.accountId).single(),
      'Loading account',
    );
    return a as { id: string; currency: string; invoice_prefix: string; next_invoice_number: number };
  }

  async listClients(): Promise<TargetClient[]> {
    const rows = check(await this.db.from('clients').select('id, freshbooks_id, email, company_name').eq('account_id', this.accountId), 'Listing clients');
    return rows as TargetClient[];
  }

  async insertClient(row: ClientRow) {
    const r = check(await this.db.from('clients').insert({ ...row, account_id: this.accountId }).select('id').single(), 'Inserting client');
    return r.id as string;
  }

  async updateClient(id: string, row: ClientRow) {
    check(await this.db.from('clients').update(row).eq('id', id).eq('account_id', this.accountId), 'Updating client');
  }

  async importInvoice(payload: InvoicePayload) {
    const r = check(await this.db.rpc('import_freshbooks_invoice', { p_account_id: this.accountId, p: payload }), 'Saving invoice');
    return r as { id: string; action: 'imported' | 'updated' | 'linked' | 'skipped_void' };
  }

  async findPaymentByFreshbooksId(fbId: string) {
    const r = check(await this.db.from('payments').select('id, invoice_id').eq('account_id', this.accountId).eq('freshbooks_id', fbId).maybeSingle(), 'Finding payment');
    return (r as unknown as { id: string; invoice_id: string } | null) ?? null;
  }

  async insertPayment(invoiceId: string, row: PaymentRow) {
    // account_id and client_id are copied from the invoice by a database trigger.
    check(await this.db.from('payments').insert({ ...row, invoice_id: invoiceId }), 'Inserting payment');
  }

  async updatePayment(id: string, row: PaymentRow) {
    check(await this.db.from('payments').update(row).eq('id', id).eq('account_id', this.accountId), 'Updating payment');
  }

  async recalcInvoice(id: string) {
    check(await this.db.rpc('recalc_invoice', { p_invoice_id: id }), 'Recalculating invoice');
  }

  async invoiceState(id: string) {
    const r = check(await this.db.from('invoices').select('total_cents, amount_paid_cents, status').eq('id', id).single(), 'Reading invoice');
    return { total_cents: Number(r.total_cents), amount_paid_cents: Number(r.amount_paid_cents), status: r.status as string };
  }

  async setNextInvoiceNumber(n: number) {
    check(await this.db.from('accounts').update({ next_invoice_number: n }).eq('id', this.accountId).lt('next_invoice_number', n), 'Updating next invoice number');
  }
}
