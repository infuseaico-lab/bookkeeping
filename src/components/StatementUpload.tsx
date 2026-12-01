import { useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { fetchAll } from '../lib/fetchAll';
import { readStatement } from '../lib/statementFile';
import type { ParsedStatement } from '../../shared/expenses/statement';
import { NOT_SPENDING, categorize, merchantKey, merchantName, type Rule } from '../../shared/expenses/categorize';
import { useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import CategorySelect from './CategorySelect';
import { Button, FormError, Icon, Modal, Spinner, cx } from './ui';

interface PreviewRow {
  fingerprint: string;
  date: string;
  description: string;
  merchant: string;
  key: string;
  amount_cents: number;
  category: string;
  duplicate: boolean;
}

const CHUNK = 200;

/**
 * Upload a bank statement (PDF or CSV): it is read on this device, every withdrawal is shown with a
 * suggested category, and the chosen ones are saved as expenses. Re-uploading skips what's already in.
 */
export default function StatementUpload({ open, rules, custom, onClose, onImported }: { open: boolean; rules: Rule[]; custom: string[]; onClose: () => void; onImported: (importId: string) => void }) {
  const fmt = useFormat();
  const { toast } = useUI();
  const [stage, setStage] = useState<'pick' | 'reading' | 'preview' | 'saving'>('pick');
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<ParsedStatement | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [learned, setLearned] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  const reset = () => {
    setStage('pick');
    setFileName('');
    setParsed(null);
    setRows([]);
    setLearned(new Map());
    setError(null);
    setProgress(0);
  };
  const close = () => {
    if (stage === 'saving') return;
    reset();
    onClose();
  };

  const onFile = async (file: File) => {
    setError(null);
    if (file.size > 25 * 1024 * 1024) return setError('That file is larger than 25 MB.');
    setFileName(file.name);
    setStage('reading');
    try {
      const p = await readStatement(file);
      // Which of these are already in SuiteBooks (same statement uploaded before)?
      const existing = new Set<string>();
      if (p.debits.length) {
        const dates = p.debits.map((d) => d.date).sort();
        const have = await fetchAll<{ fingerprint: string | null }>((a, b) =>
          supabase.from('expenses').select('fingerprint').gte('expense_date', dates[0]).lte('expense_date', dates[dates.length - 1]).not('fingerprint', 'is', null).range(a, b),
        );
        have.forEach((h) => h.fingerprint && existing.add(h.fingerprint));
      }
      setParsed(p);
      setRows(
        p.debits.map((d) => ({
          fingerprint: d.fingerprint,
          date: d.date,
          description: d.description,
          merchant: merchantName(d.description),
          key: merchantKey(d.description),
          amount_cents: d.amount_cents,
          category: categorize(d.description, rules).category,
          duplicate: existing.has(d.fingerprint),
        })),
      );
      setStage('preview');
    } catch (e) {
      console.error(e);
      setError(`Couldn’t read ${file.name}. If it’s a scanned image rather than a downloaded statement, use the bank’s CSV export instead.`);
      setStage('pick');
    }
  };

  /** Changing one row files every row from the same merchant the same way, and remembers it. */
  const setCategory = (key: string, category: string) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, category } : r)));
    setLearned((m) => new Map(m).set(key, category));
  };

  const fresh = rows.filter((r) => !r.duplicate);
  const dupCount = rows.length - fresh.length;
  const byCategory = useMemo(() => {
    const m = new Map<string, { n: number; cents: number }>();
    for (const r of fresh) {
      const v = m.get(r.category) ?? { n: 0, cents: 0 };
      v.n++;
      v.cents += r.amount_cents;
      m.set(r.category, v);
    }
    return [...m].sort((a, b) => b[1].cents - a[1].cents);
  }, [fresh]);

  const save = async () => {
    if (!parsed || !fresh.length) return;
    setStage('saving');
    setError(null);
    try {
      const { data: imp, error: impErr } = await supabase
        .from('expense_imports')
        .insert({
          file_name: fileName,
          bank: parsed.bank,
          account_last4: parsed.accountLast4,
          period_start: parsed.periodStart,
          period_end: parsed.periodEnd,
          transaction_count: fresh.length,
          total_cents: fresh.reduce((s, r) => s + r.amount_cents, 0),
        })
        .select('id')
        .single();
      if (impErr) throw impErr;
      const importId = (imp as { id: string }).id;
      for (let i = 0; i < fresh.length; i += CHUNK) {
        const chunk = fresh.slice(i, i + CHUNK).map((r) => ({
          import_id: importId,
          expense_date: r.date,
          description: r.description,
          merchant: r.merchant,
          amount_cents: r.amount_cents,
          category: r.category,
          fingerprint: r.fingerprint,
        }));
        const { error: insErr } = await supabase.from('expenses').insert(chunk);
        if (insErr) throw insErr;
        setProgress(Math.min(fresh.length, i + CHUNK));
      }
      if (learned.size) {
        const { error: ruleErr } = await supabase
          .from('expense_rules')
          .upsert([...learned].map(([match, category]) => ({ match, category })), { onConflict: 'account_id,match' });
        if (ruleErr) console.warn('Could not save category rules', ruleErr);
      }
      toast(`Imported ${fresh.length} expense${fresh.length === 1 ? '' : 's'}`);
      reset();
      onImported(importId);
    } catch (e) {
      setError(friendlyError(e));
      setStage('preview');
    }
  };

  const spentCents = fresh.filter((r) => !NOT_SPENDING.has(r.category)).reduce((s, r) => s + r.amount_cents, 0);
  const foundCents = rows.reduce((s, r) => s + r.amount_cents, 0);
  const matches = parsed?.statedDebitCents !== null && parsed?.statedDebitCents === foundCents;

  return (
    <Modal open={open} onClose={close} title={stage === 'preview' || stage === 'saving' ? 'Review statement' : 'Upload a bank statement'} size="lg">
      <FormError message={error} />
      {(stage === 'pick' || stage === 'reading') && (
        <div className="space-y-3">
          <label
            className={cx(
              'mt-2 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 px-6 py-10 text-center hover:border-brand-500 hover:bg-brand-50/40',
              stage === 'reading' && 'pointer-events-none opacity-70',
            )}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files[0];
              if (f) void onFile(f);
            }}
          >
            {stage === 'reading' ? <Spinner className="h-7 w-7 text-brand-600" /> : <Icon name="upload" className="h-7 w-7 text-slate-400" />}
            <span className="mt-3 text-[15px] font-semibold text-ink-900">{stage === 'reading' ? `Reading ${fileName}…` : 'Choose a statement or drop it here'}</span>
            <span className="mt-1 text-sm text-slate-500">PDF statement downloaded from your bank, or its CSV export</span>
            <input
              type="file"
              accept=".pdf,.csv,application/pdf,text/csv"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onFile(f);
                e.target.value = '';
              }}
            />
          </label>
          <p className="text-xs text-slate-500">
            The file is read on this device and isn’t uploaded or kept. Only the transactions you import are saved. Bank of America PDFs are read directly; for other banks, the CSV export always works.
          </p>
        </div>
      )}

      {(stage === 'preview' || stage === 'saving') && parsed && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm text-slate-600">
            <span className="font-medium text-ink-900">
              {[parsed.bank || fileName, parsed.accountLast4 && `account ending ${parsed.accountLast4}`].filter(Boolean).join(', ')}
            </span>
            {parsed.periodStart && (
              <span>
                {fmt.date(parsed.periodStart)} to {fmt.date(parsed.periodEnd)}
              </span>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-paper px-4 py-3">
              <p className="text-[13px] text-slate-500">Money out</p>
              <p className="figure-condensed mt-1 text-2xl text-ink-900">{fmt.money(foundCents)}</p>
              <p className="text-xs text-slate-500">{rows.length} transactions</p>
            </div>
            <div className="rounded-xl bg-paper px-4 py-3">
              <p className="text-[13px] text-slate-500">To import</p>
              <p className="figure-condensed mt-1 text-2xl text-ink-900">{fresh.length}</p>
              <p className="text-xs text-slate-500">{dupCount ? `${dupCount} already imported, skipped` : 'none imported before'}</p>
            </div>
            <div className={cx('rounded-xl px-4 py-3', matches ? 'bg-emerald-50' : parsed.statedDebitCents !== null ? 'bg-amber-50' : 'bg-paper')}>
              <p className="text-[13px] text-slate-500">Checked against statement</p>
              {parsed.statedDebitCents !== null ? (
                <p className={cx('mt-1 text-sm font-semibold', matches ? 'text-emerald-700' : 'text-amber-800')}>
                  {matches ? `Matches its total of ${fmt.money(parsed.statedDebitCents)}` : `Statement says ${fmt.money(parsed.statedDebitCents)}`}
                </p>
              ) : (
                <p className="mt-1 text-sm text-slate-600">No total printed to compare</p>
              )}
              <p className="text-xs text-slate-500">
                {parsed.credits.length} deposit{parsed.credits.length === 1 ? '' : 's'} not imported
              </p>
            </div>
          </div>

          {parsed.warnings.map((w) => (
            <p key={w} className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {w}
            </p>
          ))}

          {byCategory.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {byCategory.map(([c, v]) => (
                <span key={c} className={cx('rounded-full px-3 py-1 text-xs font-medium', c === 'Uncategorized' ? 'bg-amber-50 text-amber-800' : 'bg-paper text-slate-700')}>
                  {c} · {v.n} · {fmt.money(v.cents)}
                </span>
              ))}
            </div>
          )}

          <div className="max-h-[42vh] overflow-auto rounded-xl ring-1 ring-slate-200">
            <table className="min-w-full text-sm">
              <thead className="sticky top-0 z-10 bg-paper text-left text-[13px] font-medium text-slate-500">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Paid to</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.fingerprint} className={r.duplicate ? 'opacity-50' : ''}>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">{fmt.date(r.date)}</td>
                    <td className="max-w-[16rem] px-3 py-2">
                      <div className="truncate font-medium text-ink-900">{r.merchant}</div>
                      <div className="truncate text-xs text-slate-500" title={r.description}>
                        {r.duplicate ? 'Already imported' : r.description}
                      </div>
                    </td>
                    <td className="min-w-[12rem] px-3 py-1.5">
                      {r.duplicate ? <span className="text-xs text-slate-500">{r.category}</span> : <CategorySelect value={r.category} custom={custom} onChange={(c) => setCategory(r.key, c)} />}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-ink-900">{fmt.money(r.amount_cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">Changing a category changes it for every transaction from that merchant, and SuiteBooks remembers it for your next statement.</p>

          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-slate-600">
              {stage === 'saving' ? `Saving ${progress} of ${fresh.length}…` : `${fmt.money(spentCents)} of spending will be added.`}
            </span>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={reset} disabled={stage === 'saving'}>
                Choose another file
              </Button>
              <Button onClick={save} loading={stage === 'saving'} disabled={!fresh.length}>
                Import {fresh.length} expense{fresh.length === 1 ? '' : 's'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
