import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { normalize, parseCsv, type DateOrder } from '../../shared/import/parse';
import {
  CLIENT_FIELDS,
  INVOICE_FIELDS,
  PAYMENT_FIELDS,
  autoMap,
  buildClientPreviews,
  buildInvoicePreviews,
  buildPaymentPreviews,
  clientDisplay,
  type ClientPreview,
  type ExistingClient,
  type ExistingPayment,
  type FieldDef,
  type InvoicePreview,
  type Mapping,
  type PaymentPreview,
  type TargetInvoice,
} from '../../shared/import/freshbooksCsv';
import { methodLabel } from '../../shared/format';
import ExportPanel from '../components/ExportPanel';
import { useAccount, useAuth, useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { Segmented } from '../components/Table';
import { Button, ButtonLink, Card, CardHeader, FormError, Icon, PageHeader, StatusBadge, cx } from '../components/ui';

type Kind = 'clients' | 'invoices' | 'payments';
type Tab = Kind | 'export';

interface ImportResult {
  imported: number;
  skipped: number;
  failed: { label: string; reason: string }[];
  mismatches: { label: string; detail: string }[];
}

export default function ImportPage() {
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get('tab') as Tab | null;
  const [tab, setTabState] = useState<Tab>(fromUrl && ['clients', 'invoices', 'payments', 'export'].includes(fromUrl) ? fromUrl : 'clients');
  const setTab = (t: Tab) => {
    setTabState(t);
    setParams({ tab: t }, { replace: true });
  };
  return (
    <>
      <PageHeader
        back={{ to: '/settings', label: 'Settings' }}
        title="Import & export"
        subtitle={
          tab === 'export'
            ? 'Download your clients, invoices and payments as CSV files.'
            : 'Bring in the CSV files you exported from FreshBooks, in order: clients, then invoices, then payments.'
        }
      />
      <div className="mb-6 overflow-x-auto">
        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'clients', label: '1. Clients' },
            { value: 'invoices', label: '2. Invoices' },
            { value: 'payments', label: '3. Payments' },
            { value: 'export', label: 'Export' },
          ]}
        />
      </div>
      {tab === 'export' ? (
        <ExportPanel />
      ) : (
        <>
          {/* key: switching tabs starts that importer fresh */}
          <CsvImporter key={tab} kind={tab} />
          <p className="mt-8 text-sm text-slate-500">
            Have a lot of history? The FreshBooks API import script brings over every line item and payment in one go. See “Importing from FreshBooks” in the README.
          </p>
        </>
      )}
    </>
  );
}

const KIND_TEXT: Record<Kind, { title: string; where: string; one: string; many: string; view: string }> = {
  clients: { title: 'Clients CSV', where: 'In FreshBooks: Clients → More actions → Export to CSV.', one: 'client', many: 'clients', view: '/clients' },
  invoices: {
    title: 'Invoices CSV',
    where: 'In FreshBooks: Reports → Invoice Details → Export as CSV (one row per line item), or Invoices → Export to CSV (one row per invoice).',
    one: 'invoice',
    many: 'invoices',
    view: '/invoices',
  },
  payments: {
    title: 'Payments CSV',
    where: 'In FreshBooks: Reports → Payments Collected → Export as CSV. Import invoices first; each payment is matched to its invoice by number.',
    one: 'payment',
    many: 'payments',
    view: '/payments',
  },
};

function CsvImporter({ kind }: { kind: Kind }) {
  const account = useAccount();
  const { refreshAccount } = useAuth();
  const fmt = useFormat();
  const { confirm, toast } = useUI();
  const fields = (kind === 'clients' ? CLIENT_FIELDS : kind === 'invoices' ? INVOICE_FIELDS : PAYMENT_FIELDS) as readonly FieldDef[];
  const text = KIND_TEXT[kind];

  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Mapping<string>>({});
  const [dateOrder, setDateOrder] = useState<DateOrder>(account.date_format.startsWith('DD') || account.date_format.startsWith('D ') ? 'DMY' : 'MDY');
  const [existingClients, setExistingClients] = useState<ExistingClient[]>([]);
  const [existingNumbers, setExistingNumbers] = useState<Set<string>>(new Set());
  const [targetInvoices, setTargetInvoices] = useState<TargetInvoice[]>([]);
  const [existingPayments, setExistingPayments] = useState<ExistingPayment[]>([]);
  // Invoice CSVs carry at most a total paid. Off by default: the Payments CSV brings the real payments.
  const [recordPaid, setRecordPaid] = useState(false);
  const [importAnyway, setImportAnyway] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const loadExisting = async () => {
    const [c, i, p] = await Promise.all([
      supabase.from('clients').select('id, first_name, last_name, company_name, email, freshbooks_id'),
      supabase.from('invoice_list').select('id, invoice_number, client_name, status, balance_cents'),
      kind === 'payments' ? supabase.from('payments').select('invoice_id, payment_date, amount_cents, reference, freshbooks_id') : Promise.resolve({ data: [] }),
    ]);
    setTargetInvoices(((i.data ?? []) as TargetInvoice[]).map((x) => ({ ...x, balance_cents: Number(x.balance_cents) })));
    setExistingPayments(((p.data ?? []) as ExistingPayment[]).map((x) => ({ ...x, amount_cents: Number(x.amount_cents) })));
    setExistingClients(
      ((c.data ?? []) as Omit<ExistingClient, 'name'>[]).map((x) => ({ ...x, email: x.email ?? '', name: clientDisplay({ ...x, email: x.email ?? '' }) })),
    );
    setExistingNumbers(new Set((i.data ?? []).map((x) => normalize(x.invoice_number as string))));
  };
  useEffect(() => {
    void loadExisting();
  }, []);

  const onFile = async (file: File) => {
    setError(null);
    setResult(null);
    if (file.size > 20 * 1024 * 1024) return setError('That file is larger than 20 MB.');
    const text = await file.text();
    const parsed = parseCsv(text);
    if (parsed.length < 2) return setError('The file needs a header row and at least one data row.');
    const [h, ...r] = parsed;
    setFileName(file.name);
    setHeaders(h);
    setRows(r);
    setMapping(autoMap(fields, h) as Mapping<string>);
    setImportAnyway(new Set());
  };

  const reset = () => {
    setFileName('');
    setHeaders([]);
    setRows([]);
    setResult(null);
  };

  const missingRequired = fields.filter((f) => f.required && (mapping[f.key] ?? -1) < 0);
  const clientPreviews = useMemo(
    () => (kind === 'clients' && rows.length ? buildClientPreviews(rows, mapping as Mapping<(typeof CLIENT_FIELDS)[number]['key']>, existingClients) : []),
    [kind, rows, mapping, existingClients],
  );
  const invoicePreviews = useMemo(
    () =>
      kind === 'invoices' && rows.length && !missingRequired.length
        ? buildInvoicePreviews(rows, mapping as Mapping<(typeof INVOICE_FIELDS)[number]['key']>, {
            dateOrder,
            accountCurrency: account.currency,
            existingNumbers,
            clients: existingClients,
          })
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kind, rows, mapping, dateOrder, account.currency, existingNumbers, existingClients, missingRequired.length],
  );
  const paymentPreviews = useMemo(
    () =>
      kind === 'payments' && rows.length && !missingRequired.length
        ? buildPaymentPreviews(rows, mapping as Mapping<(typeof PAYMENT_FIELDS)[number]['key']>, {
            dateOrder,
            accountCurrency: account.currency,
            invoices: targetInvoices,
            existing: existingPayments,
          })
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kind, rows, mapping, dateOrder, account.currency, targetInvoices, existingPayments, missingRequired.length],
  );

  // ----- import -----
  const runClients = async () => {
    const todo = clientPreviews.filter((p) => !p.error?.startsWith('Row has') && (!p.duplicateOf || importAnyway.has(p.rowNumber)));
    const res: ImportResult = { imported: 0, skipped: clientPreviews.length - todo.length, failed: [], mismatches: [] };
    setProgress({ done: 0, total: todo.length });
    for (const [n, p] of todo.entries()) {
      const { freshbooks_id, ...fieldsToSave } = p.record;
      const row = { ...fieldsToSave, ...(freshbooks_id ? { freshbooks_id } : {}) };
      const { error: err } = await supabase.from('clients').insert(row);
      if (err) res.failed.push({ label: `Row ${p.rowNumber}: ${p.displayName}`, reason: friendlyError(err) });
      else res.imported++;
      setProgress({ done: n + 1, total: todo.length });
    }
    return res;
  };

  const runInvoices = async () => {
    const todo = invoicePreviews.filter((p) => !p.errors.length && !p.duplicate);
    const res: ImportResult = { imported: 0, skipped: invoicePreviews.length - todo.length, failed: [], mismatches: [] };
    const clientIdByKey = new Map<string, string>();
    for (const c of existingClients) {
      if (c.email) clientIdByKey.set(`e:${normalize(c.email)}`, c.id);
      for (const n of [c.company_name, `${c.first_name} ${c.last_name}`, c.name]) if (n?.trim()) clientIdByKey.set(`n:${normalize(n)}`, c.id);
    }
    setProgress({ done: 0, total: todo.length });
    for (const [n, p] of todo.entries()) {
      const label = `Invoice ${p.invoice_number}`;
      try {
        let clientId = (p.client_email && clientIdByKey.get(`e:${normalize(p.client_email)}`)) || (p.client_name && clientIdByKey.get(`n:${normalize(p.client_name)}`)) || null;
        if (!clientId) {
          const { data, error: err } = await supabase
            .from('clients')
            .insert({ company_name: p.client_name || p.client_email, email: p.client_email })
            .select('id')
            .single();
          if (err) throw new Error(`Couldn't create client "${p.client_name}": ${friendlyError(err)}`);
          clientId = data.id as string;
          if (p.client_email) clientIdByKey.set(`e:${normalize(p.client_email)}`, clientId);
          if (p.client_name) clientIdByKey.set(`n:${normalize(p.client_name)}`, clientId);
        }
        const { data: invoiceId, error: saveErr } = await supabase.rpc('save_invoice', {
          p: {
            client_id: clientId,
            invoice_number: p.invoice_number,
            issue_date: p.issue_date,
            due_date: p.due_date,
            payment_terms: 'custom',
            po_number: p.po_number,
            discount_type: p.discount_percent ? 'percent' : 'none',
            discount_percent: p.discount_percent,
            discount_fixed_cents: 0,
            notes: p.notes,
            terms: p.terms,
            items: p.lines.map((l) => ({ ...l, tax_rate_id: null })),
          },
        });
        if (saveErr) throw new Error(friendlyError(saveErr));
        const sentAt = p.status !== 'draft' ? `${p.issue_date}T12:00:00Z` : null;
        const patch: Record<string, unknown> = {};
        if (sentAt) patch.sent_at = sentAt;
        if (p.status === 'viewed') patch.viewed_at = sentAt;
        if (p.freshbooks_id) patch.freshbooks_id = p.freshbooks_id;
        if (Object.keys(patch).length) {
          const { error: upErr } = await supabase.from('invoices').update(patch).eq('id', invoiceId as string);
          if (upErr) throw new Error(`Saved, but couldn't set its status: ${friendlyError(upErr)}`);
        }
        if (recordPaid && p.amount_paid_cents > 0) {
          const { error: payErr } = await supabase.from('payments').insert({
            invoice_id: invoiceId,
            payment_date: p.date_paid ?? p.issue_date,
            amount_cents: p.amount_paid_cents,
            method: 'other',
            notes: 'Imported from FreshBooks (total paid as of export)',
          });
          if (payErr) throw new Error(`Saved, but the payment failed: ${friendlyError(payErr)}`);
        }
        res.imported++;
        if (p.expected_total_cents !== null && p.expected_total_cents !== p.computed_total_cents) {
          res.mismatches.push({ label, detail: `FreshBooks ${fmt.money(p.expected_total_cents)} vs imported ${fmt.money(p.computed_total_cents)}` });
        }
      } catch (e) {
        res.failed.push({ label, reason: (e as Error).message });
      }
      setProgress({ done: n + 1, total: todo.length });
    }
    await refreshAccount();
    return res;
  };

  const runPayments = async () => {
    const todo = paymentPreviews.filter((p) => !p.errors.length && (!p.duplicate || importAnyway.has(p.rowNumber)));
    const res: ImportResult = { imported: 0, skipped: paymentPreviews.length - todo.length, failed: [], mismatches: [] };
    setProgress({ done: 0, total: todo.length });
    for (const [n, p] of todo.entries()) {
      const { error: err } = await supabase.from('payments').insert({
        invoice_id: p.invoice!.id,
        payment_date: p.payment_date,
        amount_cents: p.amount_cents,
        method: p.method,
        reference: p.reference,
        notes: p.notes,
        ...(p.freshbooks_id ? { freshbooks_id: p.freshbooks_id } : {}),
      });
      if (err) res.failed.push({ label: `Row ${p.rowNumber}: invoice ${p.invoice_number}, ${fmt.money(p.amount_cents)}`, reason: friendlyError(err) });
      else res.imported++;
      setProgress({ done: n + 1, total: todo.length });
    }
    return res;
  };

  const start = async () => {
    const count = stats.importable;
    const ok = await confirm({
      title: `Import ${count} ${count === 1 ? text.one : text.many}?`,
      message:
        kind === 'clients'
          ? 'Duplicates you didn’t tick will be skipped.'
          : kind === 'payments'
            ? 'Each payment is added to its invoice and the balance updates. Duplicates you didn’t tick will be skipped.'
            : `Invoices keep their FreshBooks numbers and dates. Clients that don’t exist yet are created.${recordPaid ? ' Paid amounts are recorded as one payment per invoice.' : ''}`,
      confirmLabel: 'Import',
    });
    if (!ok) return;
    setError(null);
    try {
      const res = kind === 'clients' ? await runClients() : kind === 'invoices' ? await runInvoices() : await runPayments();
      setResult(res);
      toast(`Imported ${res.imported} ${res.imported === 1 ? text.one : text.many}`);
      await loadExisting();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  const stats = useMemo(() => {
    if (kind === 'clients') {
      const dup = clientPreviews.filter((p) => p.duplicateOf).length;
      const bad = clientPreviews.filter((p) => p.error?.startsWith('Row has')).length;
      const importable = clientPreviews.filter((p) => !p.error?.startsWith('Row has') && (!p.duplicateOf || importAnyway.has(p.rowNumber))).length;
      return { total: clientPreviews.length, dup, bad, warn: 0, importable };
    }
    if (kind === 'payments') {
      const dup = paymentPreviews.filter((p) => p.duplicate && !p.errors.length).length;
      const bad = paymentPreviews.filter((p) => p.errors.length).length;
      const importable = paymentPreviews.filter((p) => !p.errors.length && (!p.duplicate || importAnyway.has(p.rowNumber))).length;
      return { total: paymentPreviews.length, dup, bad, warn: 0, importable };
    }
    const dup = invoicePreviews.filter((p) => p.duplicate).length;
    const bad = invoicePreviews.filter((p) => p.errors.length).length;
    const warn = invoicePreviews.filter((p) => p.warnings.length && !p.errors.length).length;
    const importable = invoicePreviews.filter((p) => !p.errors.length && !p.duplicate).length;
    return { total: invoicePreviews.length, dup, bad, warn, importable };
  }, [kind, clientPreviews, invoicePreviews, paymentPreviews, importAnyway]);

  // ----- render -----
  if (result) return <ResultCard kind={kind} result={result} onDone={reset} />;

  return (
    <div className="space-y-6">
      <FormError message={error} />
      <Card className="p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-slate-900">{text.title}</h2>
        <p className="mt-1 text-sm text-slate-500">{text.where}</p>
        <label
          className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 px-6 py-8 text-center hover:border-brand-500 hover:bg-brand-50/40"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) void onFile(f);
          }}
        >
          <Icon name="download" className="h-6 w-6 rotate-180 text-slate-400" />
          <span className="mt-2 text-sm font-medium text-slate-900">{fileName || 'Choose a CSV file or drop it here'}</span>
          {fileName && <span className="text-xs text-slate-500">{rows.length} data rows · {headers.length} columns</span>}
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onFile(f);
              e.target.value = '';
            }}
          />
        </label>
      </Card>

      {headers.length > 0 && (
        <Card>
          <CardHeader title="Match columns" action={<span className="text-xs text-slate-500">Detected automatically. Adjust if needed.</span>} />
          <div className="grid gap-x-6 gap-y-3 p-5 sm:grid-cols-2">
            {fields.map((f) => {
              const idx = mapping[f.key] ?? -1;
              const sample = idx >= 0 ? rows.find((r) => (r[idx] ?? '').trim())?.[idx] : '';
              return (
                <label key={f.key} className="block min-w-0">
                  <span className="mb-1 flex items-baseline justify-between gap-2 text-sm font-medium text-slate-700">
                    <span>
                      {f.label}
                      {f.required && <span className="text-rose-500"> *</span>}
                    </span>
                    {sample && <span className="truncate text-xs font-normal text-slate-400">e.g. {sample}</span>}
                  </span>
                  <select
                    value={idx}
                    onChange={(e) => setMapping((m) => ({ ...m, [f.key]: Number(e.target.value) }))}
                    className={cx(
                      'block w-full rounded-lg border-0 bg-surface px-3 py-2 text-sm shadow-sm ring-1 ring-inset focus:ring-2 focus:ring-brand-500',
                      f.required && idx < 0 ? 'ring-rose-400' : 'ring-slate-300',
                    )}
                  >
                    <option value={-1}>— Don’t import —</option>
                    {headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Column ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
            {kind !== 'clients' && (
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-slate-700">Dates like 03/04/2024 mean</span>
                <select value={dateOrder} onChange={(e) => setDateOrder(e.target.value as DateOrder)} className="block w-full rounded-lg border-0 bg-surface px-3 py-2 text-sm shadow-sm ring-1 ring-inset ring-slate-300">
                  <option value="MDY">March 4 (month first)</option>
                  <option value="DMY">3 April (day first)</option>
                </select>
              </label>
            )}
          </div>
          {kind === 'invoices' && (
            <label className="mx-5 mb-4 flex items-start gap-3 rounded-xl bg-paper px-4 py-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600" checked={recordPaid} onChange={(e) => setRecordPaid(e.target.checked)} />
              <span>
                <span className="font-medium text-ink-900">Record each paid invoice’s amount as one payment</span>
                <span className="block text-slate-500">
                  Only if you don’t have the Payments CSV. Leave it off and import payments in step 3 to keep each payment’s date and method.
                </span>
              </span>
            </label>
          )}
          {missingRequired.length > 0 && <p className="px-5 pb-4 text-sm font-medium text-rose-600">Choose a column for: {missingRequired.map((f) => f.label).join(', ')}.</p>}
        </Card>
      )}

      {stats.total > 0 && (
        <Card>
          {kind === 'invoices' && !recordPaid && invoicePreviews.some((p) => (p.status === 'paid' || p.status === 'partial') && !p.errors.length) && (
            <p className="mx-5 mt-4 rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900">
              {invoicePreviews.filter((p) => (p.status === 'paid' || p.status === 'partial') && !p.errors.length).length} invoices are paid or partly paid in
              FreshBooks. They’ll show as unpaid until you import the Payments CSV in step 3.
            </p>
          )}
          <CardHeader
            title="Preview"
            action={
              <span className="text-xs text-slate-500">
                {stats.total} {stats.total === 1 ? text.one : text.many} · <span className="text-emerald-700">{stats.importable} to import</span>
                {stats.dup > 0 && <> · <span className="text-amber-700">{stats.dup} duplicate{stats.dup === 1 ? '' : 's'}</span></>}
                {stats.bad > 0 && <> · <span className="text-rose-700">{stats.bad} with errors</span></>}
                {stats.warn > 0 && <> · {stats.warn} with warnings</>}
              </span>
            }
          />
          {kind === 'clients' ? (
            <ClientPreviewTable previews={clientPreviews} importAnyway={importAnyway} setImportAnyway={setImportAnyway} />
          ) : kind === 'invoices' ? (
            <InvoicePreviewTable previews={invoicePreviews} money={fmt.money} date={fmt.date} />
          ) : (
            <PaymentPreviewTable previews={paymentPreviews} money={fmt.money} date={fmt.date} importAnyway={importAnyway} setImportAnyway={setImportAnyway} />
          )}
          <div className="flex flex-col gap-3 border-t border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-slate-600">{progress ? `Importing ${progress.done} of ${progress.total}…` : `${stats.importable} will be imported.`}</span>
            {progress && (
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 sm:mx-4">
                <div className="h-full bg-brand-500 transition-all" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
              </div>
            )}
            <Button onClick={start} loading={!!progress} disabled={!stats.importable}>
              Import {stats.importable} {stats.importable === 1 ? text.one : text.many}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

const PREVIEW_LIMIT = 200;

function PaymentPreviewTable({
  previews,
  money,
  date,
  importAnyway,
  setImportAnyway,
}: {
  previews: PaymentPreview[];
  money: (c: number) => string;
  date: (d: string | null) => string;
  importAnyway: Set<number>;
  setImportAnyway: (s: Set<number>) => void;
}) {
  return (
    <div className="max-h-[480px] overflow-auto">
      <table className="min-w-full divide-y divide-slate-100 text-sm">
        <thead className="sticky top-0 bg-slate-50">
          <tr className="text-left text-[13px] font-medium text-slate-500">
            <th className="px-4 py-2">Row</th>
            <th className="px-4 py-2">Invoice</th>
            <th className="hidden px-4 py-2 md:table-cell">Date</th>
            <th className="hidden px-4 py-2 md:table-cell">Method</th>
            <th className="px-4 py-2 text-right">Amount</th>
            <th className="px-4 py-2">Result</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 align-top">
          {previews.slice(0, PREVIEW_LIMIT).map((p) => (
            <tr key={p.rowNumber} className={p.errors.length ? 'bg-rose-50/50' : p.duplicate ? 'bg-amber-50/50' : ''}>
              <td className="px-4 py-2 text-slate-400">{p.rowNumber}</td>
              <td className="px-4 py-2">
                <span className="whitespace-nowrap font-medium text-ink-900">{p.invoice_number || '—'}</span>
                {p.invoice && <div className="text-xs text-slate-500">{p.invoice.client_name}</div>}
              </td>
              <td className="hidden whitespace-nowrap px-4 py-2 text-slate-600 md:table-cell">{date(p.payment_date)}</td>
              <td className="hidden px-4 py-2 text-slate-600 md:table-cell">
                {methodLabel(p.method)}
                {p.reference && <span className="text-slate-400"> · {p.reference}</span>}
              </td>
              <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{money(p.amount_cents)}</td>
              <td className="px-4 py-2 text-xs">
                {p.errors.length ? (
                  p.errors.map((e) => (
                    <div key={e} className="text-rose-700">
                      {e}
                    </div>
                  ))
                ) : p.duplicate ? (
                  <label className="flex items-start gap-2 text-amber-800">
                    <input
                      type="checkbox"
                      className="mt-0.5 rounded border-slate-300"
                      checked={importAnyway.has(p.rowNumber)}
                      onChange={(e) => {
                        const next = new Set(importAnyway);
                        if (e.target.checked) next.add(p.rowNumber);
                        else next.delete(p.rowNumber);
                        setImportAnyway(next);
                      }}
                    />
                    <span>{p.duplicate}. Import anyway</span>
                  </label>
                ) : (
                  <span className="text-emerald-700">Ready</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {previews.length > PREVIEW_LIMIT && <p className="px-4 py-3 text-xs text-slate-500">Showing the first {PREVIEW_LIMIT} of {previews.length} rows. All rows will be imported.</p>}
    </div>
  );
}

function ClientPreviewTable({ previews, importAnyway, setImportAnyway }: { previews: ClientPreview[]; importAnyway: Set<number>; setImportAnyway: (s: Set<number>) => void }) {
  return (
    <div className="max-h-[480px] overflow-auto">
      <table className="min-w-full divide-y divide-slate-100 text-sm">
        <thead className="sticky top-0 bg-slate-50">
          <tr className="text-left text-[13px] font-medium text-slate-500">
            <th className="px-4 py-2">Row</th>
            <th className="px-4 py-2">Client</th>
            <th className="hidden px-4 py-2 md:table-cell">Email</th>
            <th className="px-4 py-2">Result</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {previews.slice(0, PREVIEW_LIMIT).map((p) => {
            const fatal = p.error?.startsWith('Row has');
            return (
              <tr key={p.rowNumber} className={fatal ? 'bg-rose-50/50' : p.duplicateOf ? 'bg-amber-50/50' : ''}>
                <td className="px-4 py-2 text-slate-400">{p.rowNumber}</td>
                <td className="px-4 py-2 font-medium text-slate-900">{p.displayName || '—'}</td>
                <td className="hidden px-4 py-2 text-slate-600 md:table-cell">{p.record.email}</td>
                <td className="px-4 py-2">
                  {fatal ? (
                    <span className="text-rose-700">{p.error}</span>
                  ) : p.duplicateOf ? (
                    <label className="flex items-start gap-2 text-amber-800">
                      <input
                        type="checkbox"
                        className="mt-0.5 rounded border-slate-300"
                        checked={importAnyway.has(p.rowNumber)}
                        onChange={(e) => {
                          const next = new Set(importAnyway);
                          if (e.target.checked) next.add(p.rowNumber);
                          else next.delete(p.rowNumber);
                          setImportAnyway(next);
                        }}
                      />
                      <span>
                        Duplicate of {p.duplicateOf.name} ({p.duplicateOf.source === 'existing' ? 'already in SuiteBooks' : 'earlier in this file'}, same {p.duplicateOf.reason}). Import anyway
                      </span>
                    </label>
                  ) : (
                    <span className="text-emerald-700">New{p.error ? ` · ${p.error}` : ''}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {previews.length > PREVIEW_LIMIT && <p className="px-4 py-3 text-xs text-slate-500">Showing the first {PREVIEW_LIMIT} of {previews.length} rows. All rows will be imported.</p>}
    </div>
  );
}

function InvoicePreviewTable({ previews, money, date }: { previews: InvoicePreview[]; money: (c: number) => string; date: (d: string | null) => string }) {
  return (
    <div className="max-h-[480px] overflow-auto">
      <table className="min-w-full divide-y divide-slate-100 text-sm">
        <thead className="sticky top-0 bg-slate-50">
          <tr className="text-left text-[13px] font-medium text-slate-500">
            <th className="px-4 py-2">Invoice</th>
            <th className="px-4 py-2">Client</th>
            <th className="hidden px-4 py-2 md:table-cell">Issued</th>
            <th className="px-4 py-2">Status</th>
            <th className="px-4 py-2 text-right">Total</th>
            <th className="hidden px-4 py-2 text-right md:table-cell">Paid</th>
            <th className="px-4 py-2">Notes</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 align-top">
          {previews.slice(0, PREVIEW_LIMIT).map((p) => (
            <tr key={p.key} className={p.errors.length ? 'bg-rose-50/50' : p.duplicate ? 'bg-amber-50/50' : ''}>
              <td className="whitespace-nowrap px-4 py-2 font-medium text-slate-900">
                {p.invoice_number || '—'}
                <div className="text-xs font-normal text-slate-400">{p.lines.length} line{p.lines.length === 1 ? '' : 's'}</div>
              </td>
              <td className="px-4 py-2 text-slate-700">
                {p.clientMatch ? p.clientMatch.name : p.client_name || p.client_email}
                {!p.clientMatch && (p.client_name || p.client_email) && <div className="text-xs text-sky-700">New client will be created</div>}
              </td>
              <td className="hidden whitespace-nowrap px-4 py-2 text-slate-600 md:table-cell">{date(p.issue_date)}</td>
              <td className="px-4 py-2">
                <StatusBadge status={p.status} />
              </td>
              <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{money(p.computed_total_cents)}</td>
              <td className="hidden whitespace-nowrap px-4 py-2 text-right tabular-nums md:table-cell">{p.amount_paid_cents ? money(p.amount_paid_cents) : '—'}</td>
              <td className="px-4 py-2 text-xs">
                {p.errors.map((e) => (
                  <div key={e} className="text-rose-700">
                    {e}
                  </div>
                ))}
                {p.duplicate && <div className="text-amber-800">Invoice number already exists; will be skipped.</div>}
                {p.warnings.map((w) => (
                  <div key={w} className="text-slate-600">
                    {w}
                  </div>
                ))}
                {!p.errors.length && !p.duplicate && !p.warnings.length && <span className="text-emerald-700">Ready</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {previews.length > PREVIEW_LIMIT && <p className="px-4 py-3 text-xs text-slate-500">Showing the first {PREVIEW_LIMIT} of {previews.length} invoices. All will be imported.</p>}
    </div>
  );
}

function ResultCard({ kind, result, onDone }: { kind: Kind; result: ImportResult; onDone: () => void }) {
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="text-lg font-semibold text-slate-900">Import finished</h2>
      <dl className="mt-4 grid grid-cols-3 gap-3 text-center">
        <Tile label="Imported" value={result.imported} tone="text-emerald-700" />
        <Tile label="Skipped" value={result.skipped} tone="text-slate-700" />
        <Tile label="Failed" value={result.failed.length} tone={result.failed.length ? 'text-rose-700' : 'text-slate-700'} />
      </dl>
      {result.failed.length > 0 && (
        <div className="mt-6">
          <h3 className="text-sm font-semibold text-slate-900">Failed</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {result.failed.map((f, i) => (
              <li key={i}>
                <span className="font-medium">{f.label}:</span> <span className="text-rose-700">{f.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {result.mismatches.length > 0 && (
        <div className="mt-6">
          <h3 className="text-sm font-semibold text-slate-900">Totals that don’t match FreshBooks ({result.mismatches.length})</h3>
          <p className="text-xs text-slate-500">Usually rounding or compound taxes. Open each invoice to review.</p>
          <ul className="mt-2 space-y-1 text-sm">
            {result.mismatches.map((m, i) => (
              <li key={i}>
                <span className="font-medium">{m.label}:</span> {m.detail}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-6 flex gap-2">
        <Button variant="secondary" onClick={onDone}>
          Import another file
        </Button>
        <ButtonLink to={KIND_TEXT[kind].view}>View {KIND_TEXT[kind].many}</ButtonLink>
      </div>
    </Card>
  );
}

function Tile({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-3">
      <dd className={`text-2xl font-semibold tabular-nums ${tone}`}>{value}</dd>
      <dt className="text-xs text-slate-500">{label}</dt>
    </div>
  );
}
