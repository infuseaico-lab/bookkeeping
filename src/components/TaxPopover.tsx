import { useEffect, useRef, useState } from 'react';
import type { TaxRate } from '../lib/types';
import { parseDecimal } from '../lib/money';
import { Button, Icon, cx } from './ui';

/** A tax applied to one invoice line (a copy, so later edits to the saved tax don't rewrite old invoices). */
export interface LineTax {
  rateId: string | null;
  name: string;
  rate: number;
  number: string;
}

export const MAX_LINE_TAXES = 2;

interface Row {
  key: string;
  id: string | null;
  checked: boolean;
  rate: string;
  name: string;
  number: string;
}

let seq = 0;
const blankRow = (): Row => ({ key: `new-${++seq}`, id: null, checked: true, rate: '', name: '', number: '' });

/**
 * "Add taxes" popover for an invoice line, like FreshBooks: tick up to two taxes, edit a saved tax's
 * rate, name or number, or add a new one. New and edited taxes are saved for next time.
 */
export default function TaxPopover({
  applied,
  saved,
  onApply,
  onClose,
}: {
  applied: LineTax[];
  saved: TaxRate[];
  /** Persist edits/new taxes, then apply. Resolves to the saved records for new rows, in order. */
  onApply: (taxes: LineTax[], changes: { updates: TaxRate[]; creates: Omit<TaxRate, 'id'>[] }) => Promise<void>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Row[]>(() => {
    const isApplied = (r: TaxRate) => applied.some((a) => a.rateId === r.id || (a.name.toLowerCase() === r.name.toLowerCase() && a.rate === r.rate));
    const fromSaved = saved.map((r) => ({ key: r.id, id: r.id, checked: isApplied(r), rate: String(r.rate), name: r.name, number: r.number ?? '' }));
    // Taxes on this line that aren't in the saved list (e.g. imported, or the saved one was deleted)
    const extra = applied
      .filter((a) => !saved.some((r) => r.id === a.rateId || (r.name.toLowerCase() === a.name.toLowerCase() && r.rate === a.rate)))
      .map((a) => ({ key: `line-${++seq}`, id: null, checked: true, rate: String(a.rate), name: a.name, number: a.number }));
    const all = [...fromSaved, ...extra];
    return all.length ? all : [blankRow()];
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Click outside or Escape cancels.
  useEffect(() => {
    const down = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [onClose]);

  const set = (key: string, patch: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setErrors((e) => ({ ...e, [key]: '' }));
    setFormError(null);
  };

  const apply = async () => {
    const errs: Record<string, string> = {};
    const checked = rows.filter((r) => r.checked);
    for (const r of checked) {
      const rate = parseDecimal(r.rate);
      if (!r.name.trim()) errs[r.key] = 'Enter a tax name.';
      else if (rate === null || rate <= 0 || rate > 100) errs[r.key] = 'Enter a rate between 0 and 100.';
    }
    // A saved tax that was edited but not ticked still needs valid values to be saved.
    for (const r of rows.filter((x) => x.id && !x.checked)) {
      const s = saved.find((x) => x.id === r.id)!;
      const changed = r.name !== s.name || r.rate !== String(s.rate) || r.number !== (s.number ?? '');
      const rate = parseDecimal(r.rate);
      if (changed && (!r.name.trim() || rate === null || rate <= 0 || rate > 100)) errs[r.key] = 'Enter a name and a rate between 0 and 100.';
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    if (checked.length > MAX_LINE_TAXES) return setFormError(`A line can have up to ${MAX_LINE_TAXES} taxes. Untick one.`);

    const updates: TaxRate[] = rows
      .filter((r) => r.id)
      .filter((r) => {
        const s = saved.find((x) => x.id === r.id)!;
        return r.name.trim() !== s.name || parseDecimal(r.rate) !== s.rate || r.number.trim() !== (s.number ?? '');
      })
      .map((r) => ({ id: r.id!, name: r.name.trim(), rate: parseDecimal(r.rate)!, number: r.number.trim() }));
    const creates = checked.filter((r) => !r.id).map((r) => ({ name: r.name.trim(), rate: parseDecimal(r.rate)!, number: r.number.trim() }));
    const taxes: LineTax[] = checked.map((r) => ({ rateId: r.id, name: r.name.trim(), rate: parseDecimal(r.rate)!, number: r.number.trim() }));

    setSaving(true);
    try {
      await onApply(taxes, { updates, creates });
    } catch (e) {
      setFormError((e as Error).message);
      setSaving(false);
    }
  };

  const field =
    'block w-full rounded-[10px] border-0 bg-surface px-3 py-2 text-sm text-ink-900 ring-1 ring-inset ring-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500';

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Add taxes"
      className="fixed inset-x-3 bottom-3 z-50 overflow-hidden rounded-2xl bg-surface shadow-2xl ring-1 ring-slate-200 md:absolute md:inset-x-auto md:bottom-auto md:right-0 md:top-full md:mt-2 md:w-[36rem]"
    >
      <div className="bg-slate-100 px-5 py-3">
        <h3 className="text-lg font-bold text-ink-900">Add taxes</h3>
      </div>
      <div className="max-h-[60vh] space-y-3 overflow-y-auto px-5 py-4">
        <div className="hidden grid-cols-[24px_96px_minmax(0,1fr)_minmax(0,1fr)] gap-3 text-[13px] font-medium text-slate-600 sm:grid">
          <span />
          <span>Rate</span>
          <span>Tax name</span>
          <span>Tax number (optional)</span>
        </div>
        {rows.map((r) => (
          <div key={r.key}>
            <div className="grid grid-cols-[24px_96px_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[24px_96px_minmax(0,1fr)_minmax(0,1fr)]">
              <input
                type="checkbox"
                aria-label={`Apply ${r.name || 'this tax'}`}
                checked={r.checked}
                onChange={(e) => set(r.key, { checked: e.target.checked })}
                className="h-5 w-5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              <div className="flex overflow-hidden rounded-[10px] ring-1 ring-inset ring-slate-200 focus-within:ring-2 focus-within:ring-brand-500">
                <input
                  aria-label="Rate"
                  inputMode="decimal"
                  placeholder="0"
                  value={r.rate}
                  onChange={(e) => set(r.key, { rate: e.target.value })}
                  className="w-full min-w-0 border-0 bg-surface px-3 py-2 text-sm text-ink-900 focus:outline-none focus:ring-0"
                />
                <span className="flex items-center bg-slate-100 px-2.5 text-sm font-semibold text-slate-500">%</span>
              </div>
              <input aria-label="Tax name" placeholder="Tax name" value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} className={field} />
              <input
                aria-label="Tax number (optional)"
                placeholder="Tax number"
                value={r.number}
                onChange={(e) => set(r.key, { number: e.target.value })}
                className={cx(field, 'col-span-2 col-start-2 sm:col-span-1 sm:col-start-auto')}
              />
            </div>
            {errors[r.key] && <p className="ml-9 mt-1 text-xs font-medium text-rose-600">{errors[r.key]}</p>}
          </div>
        ))}
        <button
          type="button"
          onClick={() => setRows((rs) => [...rs, blankRow()])}
          className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 py-3 text-sm font-semibold text-ink-800 hover:border-brand-400 hover:text-brand-700"
        >
          <Icon name="plus" className="h-4 w-4" /> Add another tax
        </button>
        {formError && <p className="text-sm font-medium text-rose-600">{formError}</p>}
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-5 py-3">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void apply()} loading={saving}>
          Apply taxes
        </Button>
      </div>
    </div>
  );
}
