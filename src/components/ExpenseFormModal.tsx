import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { centsToInput, parseMoney } from '../lib/money';
import { todayISO } from '../lib/dates';
import type { Expense } from '../lib/types';
import { categorize } from '../../shared/expenses/categorize';
import { useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import CategorySelect from './CategorySelect';
import { Button, Field, FormError, Input, Modal, Textarea } from './ui';

/** Add an expense by hand, or edit one (including ones from a statement). */
export default function ExpenseFormModal({
  open,
  expense,
  custom,
  onClose,
  onSaved,
}: {
  open: boolean;
  expense: Expense | null;
  custom: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const fmt = useFormat();
  const { toast, confirm } = useUI();
  const [date, setDate] = useState(todayISO());
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Uncategorized');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [categoryTouched, setCategoryTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormError(null);
    setCategoryTouched(false);
    setDate(expense?.expense_date ?? todayISO());
    setMerchant(expense?.merchant || expense?.description || '');
    setAmount(expense ? centsToInput(Number(expense.amount_cents)) : '');
    setCategory(expense?.category ?? 'Uncategorized');
    setNotes(expense?.notes ?? '');
  }, [open, expense]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!date) errs.date = 'Enter a date.';
    if (!merchant.trim()) errs.merchant = 'Enter who you paid.';
    const cents = parseMoney(amount);
    if (cents === null || cents <= 0) errs.amount = 'Enter an amount greater than zero.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    const row = { expense_date: date, merchant: merchant.trim(), amount_cents: cents, category, notes: notes.trim() };
    const { error } = expense
      ? await supabase.from('expenses').update(row).eq('id', expense.id)
      : await supabase.from('expenses').insert({ ...row, description: merchant.trim() });
    setSaving(false);
    if (error) return setFormError(friendlyError(error));
    toast(expense ? 'Expense updated' : 'Expense added');
    onSaved();
  };

  const remove = async () => {
    if (!expense) return;
    const ok = await confirm({ title: 'Delete this expense?', message: `${expense.merchant || expense.description}, ${fmt.money(expense.amount_cents)}. This can’t be undone.`, confirmLabel: 'Delete expense', danger: true });
    if (!ok) return;
    const { error } = await supabase.from('expenses').delete().eq('id', expense.id);
    if (error) return setFormError(friendlyError(error));
    toast('Expense deleted');
    onSaved();
  };

  return (
    <Modal open={open} onClose={onClose} title={expense ? 'Edit expense' : 'Add expense'}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <FormError message={formError} />
        {expense && expense.description !== expense.merchant && (
          <p className="rounded-lg bg-paper px-3 py-2 text-xs text-slate-500">
            On the statement: <span className="break-words text-slate-700">{expense.description}</span>
          </p>
        )}
        <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">
          <Input
            label="Paid to"
            required
            value={merchant}
            onChange={(e) => {
              setMerchant(e.target.value);
              // Suggest a category for a new expense until one is picked by hand.
              if (!expense && !categoryTouched) setCategory(categorize(e.target.value).category);
            }}
            error={errors.merchant}
            wrapperClassName="sm:col-span-2"
            placeholder="e.g. Staples"
          />
          <Input label="Date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} error={errors.date} />
          <Input label={`Amount (${fmt.currency})`} required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} error={errors.amount} />
          <Field label="Category" className="sm:col-span-2">
            {() => (
              <CategorySelect
                value={category}
                custom={custom}
                onChange={(c) => {
                  setCategory(c);
                  setCategoryTouched(true);
                }}
              />
            )}
          </Field>
        </div>
        <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-between">
          <div>
            {expense && (
              <Button variant="ghost" className="text-rose-600" onClick={remove}>
                Delete expense
              </Button>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {expense ? 'Save' : 'Add expense'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
