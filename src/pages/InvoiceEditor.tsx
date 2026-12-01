import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { centsToInput, parseDecimal, parseMoney } from '../lib/money';
import { dueDateForTerms, todayISO } from '../lib/dates';
import { clientDisplayName } from '../lib/status';
import type { Client, Invoice, InvoiceItem, PaymentTerms, SavedItem, TaxRate } from '../lib/types';
import ItemPicker from '../components/ItemPicker';
import TaxPopover, { type LineTax } from '../components/TaxPopover';
import { calcInvoice, depositAmount, taxSummary, type DepositType, type DiscountType } from '../../shared/calc';
import { PAYMENT_TERMS } from '../../shared/format';
import { useAccount, useAuth, useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import ClientFormModal from '../components/ClientFormModal';
import { Button, Card, FormError, Icon, Input, PageHeader, PageLoader, Select, Textarea, cx } from '../components/ui';

interface LineDraft {
  key: string;
  name: string;
  description: string;
  quantity: string;
  rate: string;
  /** Up to two taxes, each a copy of name, rate and number */
  taxes: LineTax[];
}

interface FormState {
  client_id: string;
  invoice_number: string;
  issue_date: string;
  due_date: string;
  payment_terms: PaymentTerms;
  po_number: string;
  discount_type: DiscountType;
  discount_value: string;
  notes: string;
  terms: string;
  /** Partial payment requested up front */
  deposit_type: DepositType;
  deposit_value: string;
  allow_partial_payments: boolean;
}

type Errors = Partial<Record<keyof FormState | 'items', string>> & { lines?: Record<string, Partial<Record<'name' | 'quantity' | 'rate', string>>> };

let keySeq = 0;
const newKey = () => `l${++keySeq}`;
const blankLine = (): LineDraft => ({ key: newKey(), name: '', description: '', quantity: '1', rate: '', taxes: [] });

/** Remount on every navigation so /invoices/new?from=… always starts fresh. */
export default function InvoiceEditorRoute() {
  const location = useLocation();
  return <InvoiceEditorPage key={location.key} />;
}

function InvoiceEditorPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const account = useAccount();
  const { refreshAccount } = useAuth();
  const fmt = useFormat();
  const { toast } = useUI();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [clients, setClients] = useState<Client[]>([]);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [existing, setExisting] = useState<Invoice | null>(null);
  const [form, setForm] = useState<FormState>(() => ({
    client_id: params.get('client') ?? '',
    invoice_number: `${account.invoice_prefix}${String(account.next_invoice_number).padStart(4, '0')}`,
    issue_date: todayISO(),
    due_date: dueDateForTerms(todayISO(), account.default_payment_terms) ?? todayISO(),
    payment_terms: account.default_payment_terms,
    po_number: '',
    discount_type: 'none',
    discount_value: '',
    deposit_type: 'none',
    deposit_value: '',
    allow_partial_payments: false,
    notes: account.default_notes,
    terms: account.default_terms,
  }));
  const [lines, setLines] = useState<LineDraft[]>([blankLine()]);
  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [taxFor, setTaxFor] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState<null | 'save' | 'send'>(null);
  const [addingClient, setAddingClient] = useState(false);
  const loadedRef = useRef(false);

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    (async () => {
      const sourceId = id ?? params.get('from');
      supabase
        .from('items')
        .select('id, name, description, rate_cents, tax_rate_id, tax2_rate_id')
        .order('name')
        .then(({ data }) => setSavedItems(((data as SavedItem[]) ?? []).map((x) => ({ ...x, rate_cents: Number(x.rate_cents) }))));
      const [c, t, inv, items] = await Promise.all([
        supabase.from('clients').select('*').order('company_name').order('last_name'),
        supabase.from('tax_rates').select('id, name, rate, number').order('name'),
        sourceId ? supabase.from('invoices').select('*').eq('id', sourceId).maybeSingle() : Promise.resolve({ data: null, error: null }),
        sourceId ? supabase.from('invoice_items').select('*').eq('invoice_id', sourceId).order('position') : Promise.resolve({ data: [], error: null }),
      ]);
      const rates = ((t.data as TaxRate[]) ?? []).map((r) => ({ ...r, rate: Number(r.rate) }));
      setClients((c.data as Client[]) ?? []);
      setTaxRates(rates);

      const src = inv.data as Invoice | null;
      if (sourceId && !src) {
        setFormError('Invoice not found.');
      } else if (src) {
        const duplicating = !id;
        if (!duplicating) setExisting(src);
        setForm((f) => ({
          ...f,
          client_id: src.client_id,
          invoice_number: duplicating ? f.invoice_number : src.invoice_number,
          issue_date: duplicating ? f.issue_date : src.issue_date,
          due_date: duplicating ? (dueDateForTerms(f.issue_date, src.payment_terms) ?? f.due_date) : src.due_date,
          payment_terms: duplicating && src.payment_terms === 'custom' ? f.payment_terms : src.payment_terms,
          po_number: src.po_number,
          discount_type: src.discount_type,
          discount_value:
            src.discount_type === 'percent' ? String(Number(src.discount_percent)) : src.discount_type === 'fixed' ? centsToInput(Number(src.discount_fixed_cents)) : '',
          deposit_type: src.deposit_type ?? 'none',
          deposit_value:
            src.deposit_type === 'percent' ? String(Number(src.deposit_percent)) : src.deposit_type === 'fixed' ? centsToInput(Number(src.deposit_fixed_cents)) : '',
          allow_partial_payments: Boolean(src.allow_partial_payments),
          notes: src.notes,
          terms: src.terms,
        }));
        const srcItems = (items.data as InvoiceItem[]) ?? [];
        if (srcItems.length) {
          setLines(
            srcItems.map((it) => ({
              key: newKey(),
              name: it.name,
              description: it.description,
              quantity: String(Number(it.quantity)),
              rate: centsToInput(Number(it.rate_cents)),
              taxes: [
                { rateId: it.tax_rate_id, name: it.tax_name || 'Tax', rate: Number(it.tax_rate), number: it.tax_number ?? '' },
                { rateId: it.tax2_rate_id, name: it.tax2_name || 'Tax', rate: Number(it.tax2_rate ?? 0), number: it.tax2_number ?? '' },
              ].filter((t) => t.rate > 0),
            })),
          );
        }
      }
      setLoading(false);
    })();
  }, [id, params]);

  // Parsed lines drive the live totals. Invalid inputs count as 0 until fixed.
  const parsed = useMemo(
    () =>
      lines.map((l) => {
        const [t1, t2] = l.taxes;
        return {
          quantity: parseDecimal(l.quantity) ?? 0,
          rate_cents: parseMoney(l.rate) ?? 0,
          tax_rate_id: t1?.rateId ?? null,
          tax_name: t1?.name ?? '',
          tax_rate: t1?.rate ?? 0,
          tax_number: t1?.number ?? '',
          tax2_rate_id: t2?.rateId ?? null,
          tax2_name: t2?.name ?? '',
          tax2_rate: t2?.rate ?? 0,
          tax2_number: t2?.number ?? '',
        };
      }),
    [lines],
  );

  const discount = useMemo(() => {
    const t = form.discount_type;
    return {
      type: t,
      percent: t === 'percent' ? (parseDecimal(form.discount_value) ?? 0) : 0,
      fixed_cents: t === 'fixed' ? (parseMoney(form.discount_value) ?? 0) : 0,
    };
  }, [form.discount_type, form.discount_value]);

  const totals = useMemo(() => calcInvoice(parsed, discount), [parsed, discount]);
  const amountPaid = existing ? Number(existing.amount_paid_cents) : 0;
  const taxRows = useMemo(() => taxSummary(parsed, totals.lineTax1, totals.lineTax2), [parsed, totals]);
  const deposit = useMemo(
    () =>
      depositAmount(
        totals.total,
        form.deposit_type,
        form.deposit_type === 'percent' ? (parseDecimal(form.deposit_value) ?? 0) : 0,
        form.deposit_type === 'fixed' ? (parseMoney(form.deposit_value) ?? 0) : 0,
      ),
    [totals.total, form.deposit_type, form.deposit_value],
  );

  // ----- form helpers -----
  const setField = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const onIssueDate = (v: string) =>
    setForm((f) => ({ ...f, issue_date: v, due_date: (v && dueDateForTerms(v, f.payment_terms)) || f.due_date }));
  const onTerms = (v: PaymentTerms) =>
    setForm((f) => ({ ...f, payment_terms: v, due_date: dueDateForTerms(f.issue_date, v) ?? f.due_date }));
  const onDueDate = (v: string) =>
    setForm((f) => ({ ...f, due_date: v, payment_terms: dueDateForTerms(f.issue_date, f.payment_terms) === v ? f.payment_terms : 'custom' }));

  const updateLine = (key: string, patch: Partial<LineDraft>) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    if (errors.lines?.[key]) {
      setErrors((e) => {
        const ln = { ...e.lines };
        const cur = { ...ln[key] };
        for (const k of Object.keys(patch)) delete cur[k as 'name'];
        ln[key] = cur;
        return { ...e, lines: ln };
      });
    }
  };
  const removeLine = (key: string) => setLines((ls) => (ls.length === 1 ? [blankLine()] : ls.filter((l) => l.key !== key)));
  const moveLine = (idx: number, delta: -1 | 1) =>
    setLines((ls) => {
      const j = idx + delta;
      if (j < 0 || j >= ls.length) return ls;
      const copy = [...ls];
      [copy[idx], copy[j]] = [copy[j], copy[idx]];
      return copy;
    });

  const validate = (): boolean => {
    const e: Errors = { lines: {} };
    if (!form.client_id) e.client_id = 'Choose a client.';
    if (!form.invoice_number.trim()) e.invoice_number = 'Enter an invoice number.';
    if (!form.issue_date) e.issue_date = 'Enter an issue date.';
    if (!form.due_date) e.due_date = 'Enter a due date.';
    else if (form.issue_date && form.due_date < form.issue_date) e.due_date = 'Due date cannot be before the issue date.';

    const meaningful = lines.filter((l) => l.name.trim() || l.description.trim() || l.rate.trim());
    if (meaningful.length === 0) e.items = 'Add at least one line item.';
    for (const l of meaningful) {
      const le: Partial<Record<'name' | 'quantity' | 'rate', string>> = {};
      if (!l.name.trim()) le.name = 'Choose or type an item';
      if (parseDecimal(l.quantity) === null) le.quantity = 'Invalid';
      const r = parseMoney(l.rate);
      if (r === null || r < 0) le.rate = 'Invalid';
      if (Object.keys(le).length) e.lines![l.key] = le;
    }

    if (form.discount_type === 'percent') {
      const p = parseDecimal(form.discount_value);
      if (p === null || p > 100) e.discount_value = 'Enter a percent between 0 and 100.';
    } else if (form.discount_type === 'fixed') {
      const c = parseMoney(form.discount_value);
      if (c === null || c < 0) e.discount_value = 'Enter a valid amount.';
    }

    if (form.deposit_type === 'percent') {
      const p = parseDecimal(form.deposit_value);
      if (p === null || p <= 0 || p > 100) e.deposit_value = 'Enter a percent between 1 and 100.';
    } else if (form.deposit_type === 'fixed') {
      const c = parseMoney(form.deposit_value);
      if (c === null || c <= 0) e.deposit_value = 'Enter an amount greater than zero.';
      else if (c > totals.total) e.deposit_value = `Can't be more than the invoice total of ${fmt.money(totals.total)}.`;
    }

    if (totals.total < amountPaid) e.items = `Total can't be less than the ${fmt.money(amountPaid)} already paid on this invoice.`;

    const hasLineErrors = Object.keys(e.lines!).length > 0;
    if (!hasLineErrors) delete e.lines;
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (mode: 'save' | 'send', ev?: FormEvent) => {
    ev?.preventDefault();
    setFormError(null);
    if (!validate()) {
      setFormError('Please fix the highlighted fields.');
      return;
    }
    setSaving(mode);
    const items = lines
      .map((l, i) => ({ l, p: parsed[i] }))
      .filter(({ l }) => l.name.trim() || l.description.trim() || l.rate.trim())
      .map(({ l, p }) => ({
        name: l.name.trim(),
        description: l.description.trim(),
        quantity: p.quantity,
        rate_cents: p.rate_cents,
        tax_rate_id: p.tax_rate_id,
        tax_name: p.tax_name,
        tax_rate: p.tax_rate,
        tax_number: p.tax_number,
        tax2_rate_id: p.tax2_rate_id,
        tax2_name: p.tax2_name,
        tax2_rate: p.tax2_rate,
        tax2_number: p.tax2_number,
      }));
    const payload = {
      id: existing?.id ?? null,
      client_id: form.client_id,
      invoice_number: form.invoice_number.trim(),
      issue_date: form.issue_date,
      due_date: form.due_date,
      payment_terms: form.payment_terms,
      po_number: form.po_number.trim(),
      discount_type: form.discount_type,
      discount_percent: discount.percent,
      discount_fixed_cents: discount.fixed_cents,
      notes: form.notes,
      terms: form.terms,
      deposit_type: form.deposit_type,
      deposit_percent: form.deposit_type === 'percent' ? (parseDecimal(form.deposit_value) ?? 0) : 0,
      deposit_fixed_cents: form.deposit_type === 'fixed' ? (parseMoney(form.deposit_value) ?? 0) : 0,
      allow_partial_payments: form.allow_partial_payments,
      items,
    };
    const { data, error } = await supabase.rpc('save_invoice', { p: payload });
    setSaving(null);
    if (error) {
      const msg = friendlyError(error);
      if (msg.includes('invoice number')) setErrors((e) => ({ ...e, invoice_number: msg }));
      setFormError(msg);
      return;
    }
    if (!existing) void refreshAccount();
    toast(existing ? 'Invoice saved' : 'Invoice created');
    navigate(`/invoices/${data as string}${mode === 'send' ? '?send=1' : ''}`, { replace: true });
  };

  if (loading) return <PageLoader />;
  if (existing?.status === 'void') {
    return (
      <Card className="p-8 text-center">
        <p className="font-medium">Void invoices can't be edited.</p>
        <Button className="mt-4" variant="secondary" onClick={() => navigate(`/invoices/${existing.id}`)}>
          Back to invoice
        </Button>
      </Card>
    );
  }

  const clientOptions = clients
    .filter((c) => !c.archived || c.id === form.client_id)
    .sort((a, b) => clientDisplayName(a).localeCompare(clientDisplayName(b)));
  const selectedClient = clients.find((c) => c.id === form.client_id);
  const lineErr = (key: string, f: 'name' | 'quantity' | 'rate') => errors.lines?.[key]?.[f];

  const pickItem = (key: string, item: SavedItem) => {
    const l = lines.find((x) => x.key === key);
    updateLine(key, {
      name: item.name,
      rate: centsToInput(Number(item.rate_cents)),
      description: item.description || l?.description || '',
      taxes: savedTaxesFor(item) ?? l?.taxes ?? [],
    });
  };

  const savedTaxesFor = (item: SavedItem): LineTax[] | null => {
    const ids = [item.tax_rate_id, item.tax2_rate_id].filter(Boolean) as string[];
    const found = ids.map((tid) => taxRates.find((r) => r.id === tid)).filter((r): r is TaxRate => !!r);
    return found.length ? found.map((r) => ({ rateId: r.id, name: r.name, rate: r.rate, number: r.number ?? '' })) : null;
  };

  /** Save edited/new taxes from the popover, then put the chosen taxes on the line. */
  const applyTaxes = async (key: string, chosen: LineTax[], changes: { updates: TaxRate[]; creates: Omit<TaxRate, 'id'>[] }) => {
    let rates = taxRates;
    for (const u of changes.updates) {
      const { error } = await supabase.from('tax_rates').update({ name: u.name, rate: u.rate, number: u.number }).eq('id', u.id);
      if (error) throw new Error(friendlyError(error));
      rates = rates.map((r) => (r.id === u.id ? u : r));
    }
    const createdIds: string[] = [];
    for (const c of changes.creates) {
      const existing = rates.find((r) => r.name.toLowerCase() === c.name.toLowerCase() && r.rate === c.rate);
      if (existing) {
        createdIds.push(existing.id);
        continue;
      }
      const { data, error } = await supabase.from('tax_rates').insert(c).select('id, name, rate, number').single();
      if (error) throw new Error(friendlyError(error));
      const r = { ...(data as TaxRate), rate: Number((data as TaxRate).rate) };
      rates = [...rates, r];
      createdIds.push(r.id);
    }
    let n = 0;
    const final = chosen.map((t) => (t.rateId ? t : { ...t, rateId: createdIds[n++] ?? null }));
    setTaxRates(rates.sort((a, b) => a.name.localeCompare(b.name)));
    // An edited saved tax applies to every line on this invoice that uses it.
    const byId = new Map(changes.updates.map((u) => [u.id, u]));
    setLines((ls) =>
      ls.map((l) =>
        l.key === key
          ? { ...l, taxes: final }
          : { ...l, taxes: l.taxes.map((t) => (t.rateId && byId.has(t.rateId) ? { ...t, name: byId.get(t.rateId)!.name, rate: byId.get(t.rateId)!.rate, number: byId.get(t.rateId)!.number } : t)) },
      ),
    );
    setTaxFor(null);
  };

  // Drag to reorder: the handle captures the pointer; the row moves to where the pointer is.
  const onHandleMove = (e: React.PointerEvent) => {
    if (!dragKey || !listRef.current) return;
    const others = Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-line]')).filter((el) => el.dataset.line !== dragKey);
    const target = others.filter((el) => {
      const b = el.getBoundingClientRect();
      return b.top + b.height / 2 < e.clientY;
    }).length;
    setLines((ls) => {
      const from = ls.findIndex((x) => x.key === dragKey);
      if (from < 0 || from === target) return ls;
      const copy = [...ls];
      const [moved] = copy.splice(from, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };
  const isDraft = !existing || existing.status === 'draft';

  return (
    <form onSubmit={(e) => submit('save', e)} noValidate>
      <PageHeader
        back={existing ? { to: `/invoices/${existing.id}`, label: existing.invoice_number } : { to: '/invoices', label: 'Invoices' }}
        title={existing ? `Edit ${existing.invoice_number}` : params.get('from') ? 'Duplicate invoice' : 'New invoice'}
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate(-1)}>
              Cancel
            </Button>
            <Button type="submit" variant={isDraft ? 'secondary' : 'primary'} loading={saving === 'save'} disabled={!!saving}>
              {isDraft ? 'Save draft' : 'Save'}
            </Button>
            {isDraft && (
              <Button onClick={() => submit('send')} loading={saving === 'send'} disabled={!!saving}>
                <Icon name="send" className="h-4 w-4" /> Save & send
              </Button>
            )}
          </>
        }
      />

      <div className="space-y-6">
        <FormError message={formError} />

        <Card className="p-5 sm:p-6">
          <div className="grid gap-5 lg:grid-cols-2">
            <div>
              <Select label="Client" required value={form.client_id} onChange={(e) => setField('client_id', e.target.value)} error={errors.client_id}>
                <option value="">Select a client…</option>
                {clientOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {clientDisplayName(c)}
                    {c.archived ? ' (archived)' : ''}
                  </option>
                ))}
              </Select>
              <button type="button" onClick={() => setAddingClient(true)} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:text-brand-700">
                <Icon name="plus" className="h-4 w-4" /> Add a new client
              </button>
              {selectedClient && (
                <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
                  {selectedClient.email || <span className="text-amber-700">No email on file — add one to send this invoice by email.</span>}
                </div>
              )}
            </div>
            <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
              <Input label="Invoice number" required value={form.invoice_number} onChange={(e) => setField('invoice_number', e.target.value)} error={errors.invoice_number} />
              <Input label="PO / Reference" value={form.po_number} onChange={(e) => setField('po_number', e.target.value)} />
              <Input label="Issue date" type="date" required value={form.issue_date} onChange={(e) => onIssueDate(e.target.value)} error={errors.issue_date} />
              <Select label="Payment terms" value={form.payment_terms} onChange={(e) => onTerms(e.target.value as PaymentTerms)}>
                {PAYMENT_TERMS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </Select>
              <Input label="Due date" type="date" required value={form.due_date} onChange={(e) => onDueDate(e.target.value)} error={errors.due_date} wrapperClassName="col-span-full" />
            </div>
          </div>
        </Card>

        <Card>
          <div className="border-b border-slate-100 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">Line items</h2>
          </div>
          <div className="hidden grid-cols-[24px_minmax(0,1fr)_150px_90px_120px_36px] gap-3 border-b border-slate-100 bg-slate-50/60 px-5 py-2 text-[13px] font-medium text-slate-500 md:grid">
            <span />
            <span>Item</span>
            <span>Rate</span>
            <span>Qty</span>
            <span className="text-right">Line total</span>
            <span />
          </div>
          <ul ref={listRef} className="divide-y divide-slate-100">
            {lines.map((l, i) => (
              <li
                key={l.key}
                data-line={l.key}
                className={cx(
                  'grid grid-cols-[24px_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-2 px-5 py-4 md:grid-cols-[24px_minmax(0,1fr)_150px_90px_120px_36px] md:items-start md:gap-3',
                  dragKey === l.key && 'relative z-10 bg-brand-50/70 shadow-lift',
                )}
              >
                <button
                  type="button"
                  aria-label={`Move line ${i + 1}. Drag, or use the up and down arrow keys.`}
                  title="Drag to reorder"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    setDragKey(l.key);
                  }}
                  onPointerMove={onHandleMove}
                  onPointerUp={() => setDragKey(null)}
                  onPointerCancel={() => setDragKey(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      moveLine(i, e.key === 'ArrowUp' ? -1 : 1);
                    }
                  }}
                  className={cx(
                    'row-span-3 flex h-10 w-6 touch-none items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 md:row-span-1',
                    dragKey === l.key ? 'cursor-grabbing' : 'cursor-grab',
                  )}
                >
                  <Icon name="menu" className="h-4 w-4" />
                </button>
                <div className="col-span-2 space-y-1.5 md:col-span-1">
                  <ItemPicker
                    value={l.name}
                    onChange={(v) => updateLine(l.key, { name: v })}
                    onPick={(item) => pickItem(l.key, item)}
                    items={savedItems}
                    money={fmt.money}
                    error={lineErr(l.key, 'name')}
                  />
                  <Textarea
                    aria-label="Description"
                    placeholder="Description (optional)"
                    rows={1}
                    value={l.description}
                    onChange={(e) => updateLine(l.key, { description: e.target.value })}
                    className="min-h-[36px] resize-y py-2 text-[13px] text-slate-600"
                  />
                </div>
                <div className="relative">
                  <Input aria-label="Rate" inputMode="decimal" placeholder="0.00" value={l.rate} onChange={(e) => updateLine(l.key, { rate: e.target.value })} error={lineErr(l.key, 'rate')} />
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={taxFor === l.key}
                    onClick={() => setTaxFor(taxFor === l.key ? null : l.key)}
                    className="mt-1 block max-w-full truncate text-left text-xs font-semibold text-brand-600 hover:text-brand-700"
                  >
                    {l.taxes.length ? l.taxes.map((t) => `${t.name} ${t.rate}%`).join(', ') : 'Add taxes'}
                  </button>
                  {taxFor === l.key && (
                    <TaxPopover
                      applied={l.taxes}
                      saved={taxRates}
                      onApply={(chosen, changes) => applyTaxes(l.key, chosen, changes)}
                      onClose={() => setTaxFor(null)}
                    />
                  )}
                </div>
                <Input aria-label="Quantity" inputMode="decimal" placeholder="Qty" value={l.quantity} onChange={(e) => updateLine(l.key, { quantity: e.target.value })} error={lineErr(l.key, 'quantity')} />
                <div className="flex items-center text-sm font-medium tabular-nums text-ink-900 md:justify-end md:pr-1 md:pt-2.5">
                  <span className="mr-2 text-xs font-normal text-slate-500 md:hidden">Amount</span>
                  {fmt.money(totals.lineTotals[i])}
                </div>
                <div className="flex items-center justify-end md:pt-1">
                  <IconBtn label="Remove line" icon="trash" onClick={() => removeLine(l.key)} danger />
                </div>
              </li>
            ))}
          </ul>
          <div className="border-t border-slate-100 px-5 py-3">
            <Button variant="ghost" size="sm" onClick={() => setLines((ls) => [...ls, blankLine()])}>
              <Icon name="plus" className="h-4 w-4" /> Add line
            </Button>
            {errors.items && <p className="mt-2 text-xs font-medium text-rose-600">{errors.items}</p>}
          </div>
        </Card>

        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <Card className="space-y-4 p-5 sm:p-6">
            <Textarea label="Notes" rows={3} value={form.notes} onChange={(e) => setField('notes', e.target.value)} hint="Shown on the invoice." />
            <Textarea label="Terms" rows={3} value={form.terms} onChange={(e) => setField('terms', e.target.value)} />
            <div className="border-t border-slate-100 pt-4">
              <h3 className="text-[15px] font-semibold text-ink-900">Partial payment</h3>
              <p className="mt-0.5 text-sm text-slate-500">Ask for part of the total up front, or let the client decide how much to pay online.</p>
              <div className="mt-3 grid gap-3 grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">
                <Select label="Request up front" value={form.deposit_type} onChange={(e) => setField('deposit_type', e.target.value as DepositType)}>
                  <option value="none">Nothing (full amount)</option>
                  <option value="percent">A percent of the total</option>
                  <option value="fixed">A fixed amount</option>
                </Select>
                {form.deposit_type !== 'none' && (
                  <Input
                    label={form.deposit_type === 'percent' ? 'Percent' : `Amount (${fmt.currency})`}
                    inputMode="decimal"
                    value={form.deposit_value}
                    onChange={(e) => setField('deposit_value', e.target.value)}
                    error={errors.deposit_value}
                    placeholder={form.deposit_type === 'percent' ? '50' : '0.00'}
                    hint={deposit > 0 ? `Client is asked to pay ${fmt.money(deposit)} first.` : undefined}
                  />
                )}
              </div>
              <label className="mt-3 flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600"
                  checked={form.allow_partial_payments}
                  onChange={(e) => setField('allow_partial_payments', e.target.checked)}
                />
                <span>
                  <span className="font-medium text-ink-900">Let the client choose how much to pay online</span>
                  <span className="block text-slate-500">They can pay any amount up to the balance, in as many payments as they like.</span>
                </span>
              </label>
            </div>
          </Card>

          <Card className="p-5 sm:p-6">
            <div className="mb-4 grid grid-cols-[1fr_1fr] gap-3">
              <Select label="Discount" value={form.discount_type} onChange={(e) => setField('discount_type', e.target.value as DiscountType)}>
                <option value="none">None</option>
                <option value="percent">Percent (%)</option>
                <option value="fixed">Fixed amount</option>
              </Select>
              {form.discount_type !== 'none' && (
                <Input
                  label={form.discount_type === 'percent' ? 'Percent' : `Amount (${fmt.currency})`}
                  inputMode="decimal"
                  value={form.discount_value}
                  onChange={(e) => setField('discount_value', e.target.value)}
                  error={errors.discount_value}
                  placeholder={form.discount_type === 'percent' ? '10' : '0.00'}
                />
              )}
            </div>
            <dl className="space-y-2 text-sm">
              <Row label="Subtotal" value={fmt.money(totals.subtotal)} />
              {totals.discount > 0 && <Row label="Discount" value={`−${fmt.money(totals.discount)}`} />}
              {taxRows.length ? (
                taxRows.map((t) => <Row key={`${t.name}|${t.rate}`} label={`${t.name} (${t.rate}%)`} value={fmt.money(t.cents)} />)
              ) : (
                <Row label="Tax" value={fmt.money(0)} />
              )}
              <div className="border-t border-slate-200 pt-2">
                <Row label="Total" value={fmt.money(totals.total)} strong />
              </div>
              {amountPaid > 0 && <Row label="Amount paid" value={`−${fmt.money(amountPaid)}`} />}
              <div className={cx('rounded-lg bg-slate-50 px-3 py-2', amountPaid > 0 ? '' : 'mt-1')}>
                <Row label="Balance due" value={fmt.money(totals.total - amountPaid)} strong />
              </div>
              {deposit > 0 && <Row label={form.deposit_type === 'percent' ? `Deposit requested (${parseDecimal(form.deposit_value) ?? 0}%)` : 'Deposit requested'} value={fmt.money(deposit)} />}
            </dl>
          </Card>
        </div>
      </div>

      <ClientFormModal
        open={addingClient}
        onClose={() => setAddingClient(false)}
        onSaved={(c) => {
          setClients((cs) => [...cs, c]);
          setField('client_id', c.id);
          setAddingClient(false);
          toast('Client created');
        }}
      />
    </form>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cx('flex items-center justify-between', strong ? 'text-base font-semibold text-slate-900' : 'text-slate-600')}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function IconBtn({ label, icon, onClick, disabled, danger }: { label: string; icon: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cx('rounded-md p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent', danger ? 'hover:text-rose-600' : 'hover:text-slate-700')}
    >
      <Icon name={icon} className="h-4 w-4" />
    </button>
  );
}
