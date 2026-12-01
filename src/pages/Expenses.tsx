import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { fetchAll } from '../lib/fetchAll';
import { startOfMonthISO, startOfYearISO, toISODate } from '../lib/dates';
import type { Expense, ExpenseImport } from '../lib/types';
import { CATEGORIES, NOT_SPENDING, UNCATEGORIZED, merchantKey, type Rule } from '../../shared/expenses/categorize';
import { useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import StatementUpload from '../components/StatementUpload';
import ExpenseFormModal from '../components/ExpenseFormModal';
import CategorySelect from '../components/CategorySelect';
import { SelectBox, SelectionBar, useRowSelection } from '../components/InvoiceTable';
import { SearchInput } from '../components/Table';
import { FilterSelect } from '../components/Filters';
import { Button, Card, CardHeader, EmptyState, Icon, PageHeader, PageLoader, cx } from '../components/ui';

type Period = 'all' | 'this_month' | 'last_month' | 'this_year' | 'last_year' | `import:${string}`;

function periodRange(p: Period): { from?: string; to?: string; importId?: string } {
  const now = new Date();
  if (p === 'this_month') return { from: startOfMonthISO() };
  if (p === 'last_month') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { from: toISODate(start), to: toISODate(end) };
  }
  if (p === 'this_year') return { from: startOfYearISO() };
  if (p === 'last_year') return { from: `${now.getFullYear() - 1}-01-01`, to: `${now.getFullYear() - 1}-12-31` };
  if (p.startsWith('import:')) return { importId: p.slice(7) };
  return {};
}

export default function ExpensesPage() {
  const fmt = useFormat();
  const { toast, confirm } = useUI();
  const [period, setPeriod] = useState<Period>('all');
  const [expenses, setExpenses] = useState<Expense[] | null>(null);
  const [imports, setImports] = useState<ExpenseImport[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState<{ open: boolean; expense: Expense | null }>({ open: false, expense: null });
  const [bulkBusy, setBulkBusy] = useState(false);
  const selection = useRowSelection();

  const load = useCallback(async () => {
    const range = periodRange(period);
    try {
      const [ex, ru, im] = await Promise.all([
        fetchAll<Expense>((a, b) => {
          let q = supabase.from('expenses').select('*').order('expense_date', { ascending: false }).order('created_at', { ascending: false });
          if (range.from) q = q.gte('expense_date', range.from);
          if (range.to) q = q.lte('expense_date', range.to);
          if (range.importId) q = q.eq('import_id', range.importId);
          return q.range(a, b);
        }),
        supabase.from('expense_rules').select('match, category'),
        supabase.from('expense_imports').select('*').order('period_start', { ascending: false }).order('created_at', { ascending: false }),
      ]);
      setExpenses(ex.map((e) => ({ ...e, amount_cents: Number(e.amount_cents) })));
      setRules((ru.data as Rule[]) ?? []);
      setImports(((im.data as ExpenseImport[]) ?? []).map((i) => ({ ...i, total_cents: Number(i.total_cents) })));
    } catch (e) {
      toast(friendlyError(e), 'error');
      setExpenses([]);
    }
  }, [period, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const custom = useMemo(() => [...new Set((expenses ?? []).map((e) => e.category))].filter((c) => !(CATEGORIES as readonly string[]).includes(c)), [expenses]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (expenses ?? []).filter((e) => (!category || e.category === category) && (!q || e.merchant.toLowerCase().includes(q) || e.description.toLowerCase().includes(q) || e.notes.toLowerCase().includes(q)));
  }, [expenses, category, search]);

  // Column sorting for the table. Text columns start A→Z, date and amount start newest / largest first.
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'date', desc: true });
  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key === 'date' || key === 'amount' }));
  const sorted = useMemo(() => {
    const dir = sort.desc ? -1 : 1;
    const text = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
    const byKey = (a: (typeof shown)[number], b: (typeof shown)[number]) =>
      sort.key === 'date'
        ? a.expense_date.localeCompare(b.expense_date)
        : sort.key === 'merchant'
          ? text(a.merchant || a.description, b.merchant || b.description)
          : sort.key === 'category'
            ? text(a.category, b.category)
            : a.amount_cents - b.amount_cents;
    // Ties keep the newest first.
    return [...shown].sort((a, b) => byKey(a, b) * dir || b.expense_date.localeCompare(a.expense_date) || b.created_at.localeCompare(a.created_at));
  }, [shown, sort]);

  const summary = useMemo(() => {
    const list = (expenses ?? []).filter((e) => !search.trim() || shown.includes(e));
    const cats = new Map<string, { cents: number; n: number }>();
    let spent = 0;
    let n = 0;
    for (const e of list) {
      const v = cats.get(e.category) ?? { cents: 0, n: 0 };
      v.cents += e.amount_cents;
      v.n++;
      cats.set(e.category, v);
      if (!NOT_SPENDING.has(e.category)) {
        spent += e.amount_cents;
        n++;
      }
    }
    const rows = [...cats].map(([name, v]) => ({ name, ...v })).sort((a, b) => Number(NOT_SPENDING.has(a.name)) - Number(NOT_SPENDING.has(b.name)) || b.cents - a.cents);
    const uncategorized = cats.get(UNCATEGORIZED)?.n ?? 0;
    return { spent, n, rows, max: Math.max(1, ...rows.filter((r) => !NOT_SPENDING.has(r.name)).map((r) => r.cents)), uncategorized };
  }, [expenses, shown, search]);

  // ----- category changes -----
  const saveRule = async (key: string, cat: string) => {
    if (!key) return;
    const { error } = await supabase.from('expense_rules').upsert({ match: key, category: cat }, { onConflict: 'account_id,match' });
    if (error) console.warn('Could not save rule', error);
  };

  const changeCategory = async (e: Expense, cat: string) => {
    if (cat === e.category) return;
    const key = merchantKey(e.description);
    const others = (expenses ?? []).filter((x) => x.id !== e.id && merchantKey(x.description) === key && x.category !== cat);
    let ids = [e.id];
    let remember = true;
    if (others.length) {
      const all = await confirm({
        title: `File all ${e.merchant || 'of these'} expenses under ${cat}?`,
        message: `${others.length} other expense${others.length === 1 ? '' : 's'} from ${e.merchant || 'this merchant'} ${others.length === 1 ? 'is' : 'are'} filed elsewhere. Move ${others.length === 1 ? 'it' : 'them'} too? SuiteBooks will also use ${cat} for this merchant on future statements.`,
        confirmLabel: `Move all ${others.length + 1}`,
        cancelLabel: 'Just this one',
      });
      if (all) ids = [e.id, ...others.map((o) => o.id)];
      remember = all;
    }
    const { error } = await supabase.from('expenses').update({ category: cat }).in('id', ids);
    if (error) return toast(friendlyError(error), 'error');
    if (remember) await saveRule(key, cat);
    setExpenses((xs) => (xs ?? []).map((x) => (ids.includes(x.id) ? { ...x, category: cat } : x)));
    toast(ids.length > 1 ? `${ids.length} expenses moved to ${cat}` : remember ? `Filed under ${cat}. Future ${e.merchant || 'charges'} will be too.` : `Filed under ${cat}`);
  };

  const selected = shown.filter((e) => selection.selected.has(e.id));

  const bulkCategory = async (cat: string) => {
    setBulkBusy(true);
    const ids = selected.map((e) => e.id);
    const { error } = await supabase.from('expenses').update({ category: cat }).in('id', ids);
    if (!error) for (const key of new Set(selected.map((e) => merchantKey(e.description)))) await saveRule(key, cat);
    setBulkBusy(false);
    if (error) return toast(friendlyError(error), 'error');
    toast(`${ids.length} expense${ids.length === 1 ? '' : 's'} moved to ${cat}`);
    selection.clear();
    void load();
  };

  const bulkDelete = async () => {
    const total = selected.reduce((s, e) => s + e.amount_cents, 0);
    const ok = await confirm({
      title: `Delete ${selected.length} expense${selected.length === 1 ? '' : 's'}?`,
      message: `${fmt.money(total)} in total. This can’t be undone. If they came from a statement, uploading it again brings them back.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    setBulkBusy(true);
    const { error } = await supabase.from('expenses').delete().in('id', selected.map((e) => e.id));
    setBulkBusy(false);
    if (error) return toast(friendlyError(error), 'error');
    toast(`${selected.length} expense${selected.length === 1 ? '' : 's'} deleted`);
    selection.clear();
    void load();
  };

  const deleteImport = async (imp: ExpenseImport) => {
    const ok = await confirm({
      title: 'Delete this statement?',
      message: `Its ${imp.transaction_count} imported expense${imp.transaction_count === 1 ? '' : 's'} (${fmt.money(imp.total_cents)}) will be deleted. Expenses you added by hand are not affected.`,
      confirmLabel: 'Delete statement',
      danger: true,
    });
    if (!ok) return;
    const { error } = await supabase.from('expense_imports').delete().eq('id', imp.id);
    if (error) return toast(friendlyError(error), 'error');
    toast('Statement deleted');
    if (period === `import:${imp.id}`) setPeriod('all');
    else void load();
  };

  const importLabel = (i: ExpenseImport) =>
    [i.bank || i.file_name, i.account_last4 && `••${i.account_last4}`, i.period_start && `${fmt.date(i.period_start)} to ${fmt.date(i.period_end)}`].filter(Boolean).join(', ');

  const allOn = shown.length > 0 && shown.every((e) => selection.selected.has(e.id));

  return (
    <>
      <PageHeader
        title="Expenses"
        subtitle="Upload bank statements and SuiteBooks sorts your spending by type."
        actions={
          <>
            <Button variant="secondary" onClick={() => setEditing({ open: true, expense: null })}>
              <Icon name="plus" className="h-4 w-4" /> Add expense
            </Button>
            <Button onClick={() => setUploading(true)}>
              <Icon name="upload" className="h-4 w-4" /> Upload statement
            </Button>
          </>
        }
      />

      {!expenses ? (
        <PageLoader />
      ) : expenses.length === 0 && period === 'all' ? (
        <Card>
          <EmptyState
            title="No expenses yet"
            message="Upload a bank statement (PDF or CSV). Every withdrawal is listed with a category you can change before anything is saved."
            action={
              <Button onClick={() => setUploading(true)}>
                <Icon name="upload" className="h-4 w-4" /> Upload statement
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div className="w-full sm:w-72">
              <FilterSelect label="Period" value={period} onChange={(v) => { selection.clear(); setPeriod(v as Period); }}>
                <option value="all">All time</option>
                <option value="this_month">This month</option>
                <option value="last_month">Last month</option>
                <option value="this_year">This year</option>
                <option value="last_year">Last year</option>
                {imports.length > 0 && (
                  <optgroup label="Statements">
                    {imports.map((i) => (
                      <option key={i.id} value={`import:${i.id}`}>
                        {importLabel(i)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </FilterSelect>
            </div>
          </div>

          <section className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
            <Card className="flex flex-col p-6">
              <p className="text-[15px] font-medium text-slate-500">Spent</p>
              {/* Sized to the narrow card: at most 2.5rem, smaller for long amounts, so it never touches the edge. */}
              <p
                className="figure-condensed mt-2 whitespace-nowrap leading-none text-ink-900"
                style={{ fontSize: `min(2.5rem, ${Math.floor(400 / Math.max(fmt.money(summary.spent).length, 1))}px)` }}
              >
                {fmt.money(summary.spent)}
              </p>
              <p className="mt-2 text-sm text-slate-500">
                {summary.n} expense{summary.n === 1 ? '' : 's'}
              </p>
              {summary.uncategorized > 0 && (
                <button
                  onClick={() => setCategory(category === UNCATEGORIZED ? '' : UNCATEGORIZED)}
                  className="mt-auto inline-flex items-center gap-2 self-start rounded-full bg-amber-50 px-3 py-1.5 text-sm font-semibold text-amber-800 hover:bg-amber-100"
                  style={{ marginTop: 24 }}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
                  {summary.uncategorized} need{summary.uncategorized === 1 ? 's' : ''} a category
                </button>
              )}
            </Card>
            <Card>
              <CardHeader title="By category" action={category && <button onClick={() => setCategory('')} className="text-sm font-semibold text-brand-600 hover:text-brand-700">Show all</button>} />
              <ul className="px-3 pb-3">
                {summary.rows.map((r) => {
                  const off = NOT_SPENDING.has(r.name);
                  const pct = summary.spent ? Math.round((r.cents / summary.spent) * 100) : 0;
                  return (
                    <li key={r.name}>
                      <button
                        onClick={() => setCategory(category === r.name ? '' : r.name)}
                        aria-pressed={category === r.name}
                        className={cx('grid w-full grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-paper sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_7rem_3rem]', category === r.name && 'bg-brand-50/70')}
                      >
                        <span className={cx('truncate', off ? 'text-slate-400' : r.name === UNCATEGORIZED ? 'font-medium text-amber-800' : 'font-medium text-ink-900')}>
                          {r.name}
                          {off && ' (not counted)'}
                        </span>
                        <span className="h-2.5 overflow-hidden rounded-full bg-slate-100">
                          {!off && <span className={cx('block h-full rounded-full', r.name === UNCATEGORIZED ? 'bg-amber-400' : 'bg-brand-500')} style={{ width: `${(r.cents / summary.max) * 100}%` }} />}
                        </span>
                        <span className={cx('text-right tabular-nums', off ? 'text-slate-400' : 'text-ink-900')}>{fmt.money(r.cents)}</span>
                        <span className="hidden text-right text-xs tabular-nums text-slate-500 sm:block">{off ? '' : `${pct}%`}</span>
                      </button>
                    </li>
                  );
                })}
                {summary.rows.length === 0 && <li className="px-2 py-6 text-center text-sm text-slate-500">No expenses in this period.</li>}
              </ul>
            </Card>
          </section>

          <Card className="mb-6">
            <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
              <SearchInput value={search} onChange={setSearch} placeholder="Search expenses" />
              <div className="sm:w-64">
                <select
                  aria-label="Filter by category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="block w-full rounded-[10px] border-0 bg-surface px-3 py-2.5 text-sm text-ink-900 ring-1 ring-inset ring-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <option value="">All categories</option>
                  {[...CATEGORIES, ...custom].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <SelectionBar count={selected.length} noun={['expense', 'expenses']} onClear={selection.clear}>
              <div className="w-48">
                <CategorySelect value="" placeholder="Move to category…" custom={custom} onChange={(c) => void bulkCategory(c)} label="Move selected to category" />
              </div>
              <Button size="sm" variant="danger" onClick={bulkDelete} loading={bulkBusy}>
                <Icon name="trash" className="h-4 w-4" /> Delete
              </Button>
            </SelectionBar>
            {shown.length === 0 ? (
              <EmptyState title="No matching expenses" message="Try another period, category or search." />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="border-y border-ink-900/[0.06] bg-paper/70 text-left text-[13px] font-medium text-slate-500">
                    <tr>
                      <th className="w-10 py-3 pl-4">
                        <SelectBox checked={allOn} onChange={(on) => selection.setAll(shown.map((e) => e.id), on)} label="Select all expenses shown" />
                      </th>
                      <SortHeader label="Date" k="date" sort={sort} onSort={sortBy} />
                      <SortHeader label="Paid to" k="merchant" sort={sort} onSort={sortBy} />
                      <SortHeader label="Category" k="category" sort={sort} onSort={sortBy} className="hidden md:table-cell" />
                      <SortHeader label="Amount" k="amount" sort={sort} onSort={sortBy} align="right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sorted.slice(0, 1000).map((e) => (
                      <tr key={e.id} onClick={() => setEditing({ open: true, expense: e })} className={cx('cursor-pointer hover:bg-brand-50/50', selection.selected.has(e.id) && 'bg-brand-50/60')}>
                        <td className="w-10 py-2.5 pl-4" onClick={(ev) => ev.stopPropagation()}>
                          <SelectBox checked={selection.selected.has(e.id)} onChange={() => selection.toggle(e.id)} label={`Select ${e.merchant}`} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">{fmt.date(e.expense_date)}</td>
                        <td className="max-w-[22rem] px-4 py-2.5">
                          <div className="truncate font-medium text-ink-900">{e.merchant || e.description}</div>
                          <div className="truncate text-xs text-slate-500 md:hidden">{e.category}</div>
                          {e.notes && <div className="truncate text-xs text-slate-500">{e.notes}</div>}
                        </td>
                        <td className="hidden w-60 px-4 py-1.5 md:table-cell" onClick={(ev) => ev.stopPropagation()}>
                          <CategorySelect value={e.category} custom={custom} onChange={(c) => void changeCategory(e, c)} className={e.category === UNCATEGORIZED ? 'ring-amber-300' : ''} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums text-ink-900">{fmt.money(e.amount_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {shown.length > 1000 && <p className="px-4 py-3 text-xs text-slate-500">Showing the first 1,000. Narrow the period to see the rest.</p>}
              </div>
            )}
          </Card>

          {imports.length > 0 && (
            <Card>
              <CardHeader title="Uploaded statements" />
              <ul className="divide-y divide-slate-100">
                {imports.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink-900">{importLabel(i)}</p>
                      <p className="truncate text-xs text-slate-500">
                        {i.file_name} · {i.transaction_count} expenses · {fmt.money(i.total_cents)}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setPeriod(`import:${i.id}`)}>
                        View
                      </Button>
                      <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => void deleteImport(i)}>
                        Delete
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      <StatementUpload
        open={uploading}
        rules={rules}
        custom={custom}
        onClose={() => setUploading(false)}
        onImported={(id) => {
          setUploading(false);
          setCategory('');
          if (period === `import:${id}`) void load();
          else setPeriod(`import:${id}`);
        }}
      />
      <ExpenseFormModal
        open={editing.open}
        expense={editing.expense}
        custom={custom}
        onClose={() => setEditing({ open: false, expense: null })}
        onSaved={() => {
          setEditing({ open: false, expense: null });
          void load();
        }}
      />
    </>
  );
}

type SortKey = 'date' | 'merchant' | 'category' | 'amount';

/** A column title you can click to sort by it; click again to reverse. */
function SortHeader({
  label,
  k,
  sort,
  onSort,
  align = 'left',
  className = '',
}: {
  label: string;
  k: SortKey;
  sort: { key: SortKey; desc: boolean };
  onSort: (k: SortKey) => void;
  align?: 'left' | 'right';
  className?: string;
}) {
  const active = sort.key === k;
  return (
    <th className={cx('px-2 py-1.5', align === 'right' && 'text-right', className)} aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button
        type="button"
        onClick={() => onSort(k)}
        className={cx(
          'group inline-flex items-center gap-1 rounded-md px-2 py-1.5 font-medium hover:bg-slate-100 hover:text-ink-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500',
          align === 'right' && 'flex-row-reverse',
          active ? 'text-ink-900' : 'text-slate-500',
        )}
        title={`Sort by ${label.toLowerCase()}`}
      >
        {label}
        <Icon
          name={active && !sort.desc ? 'chevron-up' : 'chevron-down'}
          className={cx('h-3.5 w-3.5 transition-opacity', active ? 'opacity-100 text-brand-600' : 'opacity-0 group-hover:opacity-60')}
        />
      </button>
    </th>
  );
}
