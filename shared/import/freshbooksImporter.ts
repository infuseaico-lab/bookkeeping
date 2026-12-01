/**
 * Orchestrates a FreshBooks → SuiteBooks import. Talks only to the two interfaces below, so the
 * same logic runs against the real APIs (scripts/freshbooks/*) and against fakes in tests.
 * Re-running is safe: every record is matched by its FreshBooks id and updated in place.
 */
import { normalize } from './parse';
import {
  VIS_DELETED,
  fbClientId,
  fbInvoiceId,
  fbPaymentId,
  mapClient,
  mapInvoice,
  mapPayment,
  type ClientRow,
  type FbClient,
  type FbInvoice,
  type FbPayment,
  type InvoicePayload,
  type PaymentRow,
} from './freshbooksApi';

export interface FreshbooksSource {
  listClients(): Promise<FbClient[]>;
  listInvoices(): Promise<FbInvoice[]>;
  listPayments(): Promise<FbPayment[]>;
}

export interface TargetClient {
  id: string;
  freshbooks_id: string | null;
  email: string;
  company_name: string;
}

export interface TargetInvoiceState {
  total_cents: number;
  amount_paid_cents: number;
  status: string;
}

export interface ImportTarget {
  account(): Promise<{ id: string; currency: string; invoice_prefix: string; next_invoice_number: number }>;
  listClients(): Promise<TargetClient[]>;
  insertClient(row: ClientRow): Promise<string>;
  updateClient(id: string, row: ClientRow): Promise<void>;
  importInvoice(payload: InvoicePayload): Promise<{ id: string; action: 'imported' | 'updated' | 'linked' | 'skipped_void' }>;
  findPaymentByFreshbooksId(fbId: string): Promise<{ id: string; invoice_id: string } | null>;
  insertPayment(invoiceId: string, row: PaymentRow): Promise<void>;
  updatePayment(id: string, row: PaymentRow): Promise<void>;
  recalcInvoice(id: string): Promise<void>;
  invoiceState(id: string): Promise<TargetInvoiceState>;
  setNextInvoiceNumber(n: number): Promise<void>;
}

export interface Counts {
  imported: number;
  updated: number;
  skipped: number;
  failed: number;
}

export interface ImportSummary {
  dryRun: boolean;
  clients: Counts;
  invoices: Counts;
  payments: Counts;
  skippedReasons: string[];
  failures: string[];
  warnings: string[];
  mismatches: { invoice_number: string; issue: string }[];
  nextInvoiceNumber?: number;
}

const zero = (): Counts => ({ imported: 0, updated: 0, skipped: 0, failed: 0 });
const errMsg = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e));
const money = (c: number | null) => (c === null ? '?' : (c / 100).toFixed(2));

export async function runImport(source: FreshbooksSource, target: ImportTarget, opts: { dryRun?: boolean; log?: (msg: string) => void } = {}): Promise<ImportSummary> {
  const log = opts.log ?? (() => {});
  const dryRun = Boolean(opts.dryRun);
  const s: ImportSummary = { dryRun, clients: zero(), invoices: zero(), payments: zero(), skippedReasons: [], failures: [], warnings: [], mismatches: [] };
  const account = await target.account();

  // ---------------------------------------------------------------- clients
  log('Fetching clients from FreshBooks…');
  const fbClients = await source.listClients();
  const existing = await target.listClients();
  const byFbId = new Map(existing.filter((c) => c.freshbooks_id).map((c) => [c.freshbooks_id!, c]));
  const unlinkedByEmail = new Map(existing.filter((c) => !c.freshbooks_id && c.email).map((c) => [normalize(c.email), c]));
  const unlinkedByCompany = new Map(existing.filter((c) => !c.freshbooks_id && c.company_name).map((c) => [normalize(c.company_name), c]));
  // Start from clients already linked by an earlier run (including placeholders for deleted clients).
  const clientIdByFb = new Map<string, string>([...byFbId].map(([fb, c]) => [fb, c.id]));

  for (const c of fbClients) {
    const fbId = fbClientId(c);
    if (!fbId) continue;
    if (c.vis_state === VIS_DELETED) {
      s.clients.skipped++;
      s.skippedReasons.push(`Client ${fbId}: deleted in FreshBooks`);
      continue;
    }
    const row = mapClient(c);
    const match = byFbId.get(fbId) ?? unlinkedByEmail.get(normalize(row.email)) ?? (row.company_name ? unlinkedByCompany.get(normalize(row.company_name)) : undefined);
    try {
      if (match) {
        if (!dryRun) await target.updateClient(match.id, row);
        clientIdByFb.set(fbId, match.id);
        // A matched unlinked client can only be claimed once.
        unlinkedByEmail.delete(normalize(match.email));
        unlinkedByCompany.delete(normalize(match.company_name));
        s.clients.updated++;
      } else {
        const id = dryRun ? `dry-client-${fbId}` : await target.insertClient(row);
        clientIdByFb.set(fbId, id);
        s.clients.imported++;
      }
    } catch (e) {
      s.clients.failed++;
      s.failures.push(`Client ${fbId} (${row.company_name || row.email}): ${errMsg(e)}`);
    }
  }

  // ---------------------------------------------------------------- invoices
  log('Fetching invoices from FreshBooks…');
  const fbInvoices = await source.listInvoices();
  const invoiceIdByFb = new Map<string, string>();
  const expected = new Map<string, { number: string; fbTotal: number | null; fbPaid: number | null; fbStatus: string; computed: number }>();
  const importedNumbers: string[] = [];

  for (const inv of fbInvoices) {
    const fbId = fbInvoiceId(inv);
    const label = `Invoice ${inv.invoice_number ?? fbId}`;
    if (inv.vis_state === VIS_DELETED) {
      s.invoices.skipped++;
      s.skippedReasons.push(`${label}: deleted in FreshBooks`);
      continue;
    }
    const m = mapInvoice(inv);
    m.warnings.forEach((w) => s.warnings.push(`${label}: ${w}`));
    if (m.currency && m.currency !== account.currency) {
      s.invoices.skipped++;
      s.skippedReasons.push(`${label}: currency ${m.currency} differs from account currency ${account.currency}`);
      continue;
    }
    try {
      let clientId = clientIdByFb.get(m.fbClientId);
      if (!clientId) {
        // The client may be deleted in FreshBooks; recreate it from the name stored on the invoice.
        const placeholder = mapClient({ id: m.fbClientId || `invoice-${fbId}`, organization: inv.organization, fname: inv.fname, lname: inv.lname, vis_state: 2 });
        clientId = dryRun ? `dry-client-${placeholder.freshbooks_id}` : await target.insertClient(placeholder);
        clientIdByFb.set(placeholder.freshbooks_id, clientId);
        s.clients.imported++;
        s.warnings.push(`${label}: its client wasn't in the client list, so an archived client "${placeholder.company_name || placeholder.first_name}" was created`);
      }
      const payload: InvoicePayload = { ...m.payload, client_id: clientId };
      const res = dryRun ? { id: `dry-invoice-${fbId}`, action: 'imported' as const } : await target.importInvoice(payload);
      if (res.action === 'skipped_void') {
        s.invoices.skipped++;
        s.skippedReasons.push(`${label}: voided in SuiteBooks, left unchanged`);
        continue;
      }
      invoiceIdByFb.set(fbId, res.id);
      if (res.action === 'imported') s.invoices.imported++;
      else s.invoices.updated++;
      importedNumbers.push(payload.invoice_number);
      expected.set(res.id, { number: payload.invoice_number, fbTotal: m.fbTotalCents, fbPaid: m.fbPaidCents, fbStatus: m.fbStatus, computed: m.computedTotalCents });
    } catch (e) {
      s.invoices.failed++;
      s.failures.push(`${label}: ${errMsg(e)}`);
    }
  }

  // ---------------------------------------------------------------- payments
  log('Fetching payments from FreshBooks…');
  const fbPayments = await source.listPayments();
  // Oldest first so earlier payments claim the balance first.
  fbPayments.sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')));
  for (const p of fbPayments) {
    const fbId = fbPaymentId(p);
    const label = `Payment ${fbId}`;
    if (p.vis_state === VIS_DELETED) {
      s.payments.skipped++;
      s.skippedReasons.push(`${label}: deleted in FreshBooks`);
      continue;
    }
    const { row, fbInvoiceId: fbInv, error } = mapPayment(p);
    if (error) {
      s.payments.skipped++;
      s.skippedReasons.push(`${label}: ${error}`);
      continue;
    }
    const invoiceId = fbInv ? invoiceIdByFb.get(fbInv) : undefined;
    if (!invoiceId) {
      s.payments.skipped++;
      s.skippedReasons.push(`${label}: ${fbInv ? `its invoice (${fbInv}) was not imported` : 'not linked to an invoice (e.g. a credit)'}`);
      continue;
    }
    if (dryRun) {
      s.payments.imported++;
      continue;
    }
    try {
      const found = await target.findPaymentByFreshbooksId(fbId);
      if (found) {
        await target.updatePayment(found.id, row);
        s.payments.updated++;
      } else {
        await target.insertPayment(invoiceId, row);
        s.payments.imported++;
      }
    } catch (e) {
      s.payments.failed++;
      s.failures.push(`${label} on invoice ${expected.get(invoiceId)?.number ?? fbInv} (${money(row.amount_cents)}): ${errMsg(e)}`);
    }
  }

  // ---------------------------------------------------------------- verify
  log('Recalculating balances and comparing with FreshBooks…');
  for (const [id, exp] of expected) {
    let total = exp.computed;
    let paid: number | null = null;
    let status: string | null = null;
    if (!dryRun) {
      try {
        await target.recalcInvoice(id);
        const st = await target.invoiceState(id);
        total = st.total_cents;
        paid = st.amount_paid_cents;
        status = st.status;
      } catch (e) {
        s.failures.push(`Invoice ${exp.number}: recalculation failed: ${errMsg(e)}`);
        continue;
      }
    }
    const issues: string[] = [];
    if (exp.fbTotal !== null && exp.fbTotal !== total) issues.push(`total ${money(total)} vs FreshBooks ${money(exp.fbTotal)}`);
    if (paid !== null && exp.fbPaid !== null && exp.fbPaid !== paid) issues.push(`paid ${money(paid)} vs FreshBooks ${money(exp.fbPaid)}`);
    if (status && (exp.fbStatus === 'paid') !== (status === 'paid')) issues.push(`status ${status} vs FreshBooks ${exp.fbStatus}`);
    if (issues.length) s.mismatches.push({ invoice_number: exp.number, issue: issues.join('; ') });
  }

  // Keep the auto-number ahead of imported numbers that use the account's prefix.
  const re = new RegExp(`^${account.invoice_prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d{1,9})$`);
  const maxNum = importedNumbers.reduce((mx, n) => {
    const m = re.exec(n);
    return m ? Math.max(mx, Number(m[1])) : mx;
  }, 0);
  if (maxNum >= account.next_invoice_number) {
    s.nextInvoiceNumber = maxNum + 1;
    if (!dryRun) await target.setNextInvoiceNumber(maxNum + 1);
  }
  return s;
}

export function formatSummary(s: ImportSummary): string {
  const pad = (v: string | number, w: number) => String(v).padStart(w);
  const row = (name: string, c: Counts) => `  ${name.padEnd(9)}${pad(c.imported, 9)}${pad(c.updated, 9)}${pad(c.skipped, 9)}${pad(c.failed, 8)}`;
  const lines = [
    '',
    s.dryRun ? 'DRY RUN: nothing was written. Counts show what would happen.' : 'Import complete.',
    '',
    `  ${''.padEnd(9)}${pad('imported', 9)}${pad('updated', 9)}${pad('skipped', 9)}${pad('failed', 8)}`,
    row('Clients', s.clients),
    row('Invoices', s.invoices),
    row('Payments', s.payments),
  ];
  if (s.nextInvoiceNumber) lines.push('', `Next invoice number ${s.dryRun ? 'would be' : 'set to'} ${s.nextInvoiceNumber}.`);
  const section = (title: string, items: string[]) => {
    if (!items.length) return;
    lines.push('', `${title} (${items.length}):`, ...items.map((i) => `  - ${i}`));
  };
  section('Invoices whose totals or payments do not match FreshBooks', s.mismatches.map((m) => `${m.invoice_number}: ${m.issue}`));
  section('Failed', s.failures);
  section('Skipped', s.skippedReasons);
  section('Warnings', s.warnings);
  lines.push('');
  return lines.join('\n');
}
