import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { centsToInput, parseMoney } from '../lib/money';
import { todayISO } from '../lib/dates';
import type { InvoiceListRow, Payment, PaymentMethod } from '../lib/types';
import { PAYMENT_METHODS } from '../../shared/format';
import { useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { Button, FormError, Input, Modal, Select, Textarea } from './ui';

type InvoiceRef = Pick<InvoiceListRow, 'id' | 'invoice_number' | 'balance_cents' | 'client_name'>;

export default function PaymentFormModal({
  open,
  invoice,
  payment,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** Invoice to pay. When omitted, the user picks an open invoice. */
  invoice?: InvoiceRef | null;
  /** Existing payment to edit. */
  payment?: Payment | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const fmt = useFormat();
  const { confirm, toast } = useUI();
  const [openInvoices, setOpenInvoices] = useState<InvoiceRef[]>([]);
  const [fresh, setFresh] = useState<InvoiceRef | null>(null);
  const [invoiceId, setInvoiceId] = useState('');
  const [date, setDate] = useState(todayISO());
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('bank_transfer');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormError(null);
    if (payment) {
      setInvoiceId(payment.invoice_id);
      setDate(payment.payment_date);
      setAmount(centsToInput(Number(payment.amount_cents)));
      setMethod(payment.method);
      setReference(payment.reference);
      setNotes(payment.notes);
    } else {
      setInvoiceId(invoice?.id ?? '');
      setDate(todayISO());
      setAmount(invoice ? centsToInput(Number(invoice.balance_cents)) : '');
      setMethod('bank_transfer');
      setReference('');
      setNotes('');
    }
    // Always use the invoice's current balance from the database.
    setFresh(null);
    const knownId = payment?.invoice_id ?? invoice?.id;
    if (knownId) {
      supabase
        .from('invoice_list')
        .select('id, invoice_number, balance_cents, client_name')
        .eq('id', knownId)
        .maybeSingle()
        .then(({ data }) => setFresh((data as InvoiceRef) ?? null));
    }
    if (!invoice && !payment) {
      supabase
        .from('invoice_list')
        .select('id, invoice_number, balance_cents, client_name')
        .neq('status', 'void')
        .gt('balance_cents', 0)
        .order('due_date')
        .then(({ data }) => setOpenInvoices((data as InvoiceRef[]) ?? []));
    }
  }, [open, invoice, payment]);

  const target = fresh ?? invoice ?? openInvoices.find((i) => i.id === invoiceId) ?? null;
  // When editing, this payment's own amount is available to re-allocate.
  const maxCents = target ? Number(target.balance_cents) + (payment ? Number(payment.amount_cents) : 0) : 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!invoiceId) errs.invoice = 'Choose an invoice.';
    if (!date) errs.date = 'Enter the payment date.';
    const cents = parseMoney(amount);
    if (cents === null || cents <= 0) errs.amount = 'Enter an amount greater than zero.';
    else if (target && cents > maxCents) errs.amount = `Amount can't exceed the remaining balance of ${fmt.money(maxCents)}.`;
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setSaving(true);
    setFormError(null);
    const row = { invoice_id: invoiceId, payment_date: date, amount_cents: cents, method, reference: reference.trim(), notes: notes.trim() };
    const { error } = payment ? await supabase.from('payments').update(row).eq('id', payment.id) : await supabase.from('payments').insert(row);
    setSaving(false);
    if (error) return setFormError(friendlyError(error));
    toast(payment ? 'Payment updated' : 'Payment recorded');
    onSaved();
  };

  const remove = async () => {
    if (!payment) return;
    const ok = await confirm({
      title: 'Delete payment?',
      message: `This removes the ${fmt.money(payment.amount_cents)} payment and increases the invoice balance.`,
      confirmLabel: 'Delete payment',
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    const { error } = await supabase.from('payments').delete().eq('id', payment.id);
    setDeleting(false);
    if (error) return setFormError(friendlyError(error));
    toast('Payment deleted');
    onSaved();
  };

  return (
    <Modal open={open} onClose={onClose} title={payment ? 'Edit payment' : 'Record payment'}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <FormError message={formError} />
        {invoice || payment ? (
          <div className="rounded-lg bg-slate-50 px-4 py-3 text-sm">
            <span className="font-medium text-slate-900">{target?.invoice_number ?? 'Invoice'}</span>
            {target?.client_name && <span className="text-slate-500"> · {target.client_name}</span>}
            {target && <div className="mt-0.5 text-slate-600">Balance due: {fmt.money(maxCents)}</div>}
          </div>
        ) : (
          <Select
            label="Invoice"
            required
            value={invoiceId}
            error={errors.invoice}
            onChange={(e) => {
              setInvoiceId(e.target.value);
              const inv = openInvoices.find((i) => i.id === e.target.value);
              if (inv) setAmount(centsToInput(Number(inv.balance_cents)));
            }}
            hint={openInvoices.length === 0 ? 'No invoices with a balance due.' : undefined}
          >
            <option value="">Select an invoice…</option>
            {openInvoices.map((i) => (
              <option key={i.id} value={i.id}>
                {i.invoice_number} · {i.client_name} · {fmt.money(i.balance_cents)} due
              </option>
            ))}
          </Select>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Payment date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} error={errors.date} />
          <Input label={`Amount (${fmt.currency})`} required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} error={errors.amount} />
          <Select label="Method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </Select>
          <Input label={method === 'check' ? 'Check number' : 'Reference'} value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
        <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-between">
          <div>
            {payment && (
              <Button variant="ghost" className="text-rose-600" onClick={remove} loading={deleting}>
                Delete payment
              </Button>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {payment ? 'Save payment' : 'Record payment'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
