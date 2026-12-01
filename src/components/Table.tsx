import { useMemo, useState, type ReactNode } from 'react';
import { Icon, cx } from './ui';

/** A column title you can click to sort by it; click again to reverse. */
export function SortHeader({ label, active, dir, onClick, align = 'left', className }: { label: string; active: boolean; dir: 'asc' | 'desc'; onClick: () => void; align?: 'left' | 'right'; className?: string }) {
  return (
    <th scope="col" className={cx('px-2 py-1.5 text-[13px] font-medium', align === 'right' ? 'text-right' : 'text-left', className)} aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={onClick}
        title={`Sort by ${label.toLowerCase()}`}
        className={cx(
          'group inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 font-medium hover:bg-slate-100 hover:text-ink-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500',
          align === 'right' && 'flex-row-reverse',
          active ? 'text-ink-900' : 'text-slate-500',
        )}
      >
        {label}
        <Icon
          name={active && dir === 'asc' ? 'chevron-up' : 'chevron-down'}
          className={cx('h-3.5 w-3.5 transition-opacity', active ? 'text-brand-600 opacity-100' : 'opacity-0 group-hover:opacity-60')}
        />
      </button>
    </th>
  );
}

/**
 * Sort state for a table. `descFirst` lists the columns that start largest / newest first
 * (numbers and dates); the rest start A→Z. Sorting is stable, so ties keep the incoming order.
 */
export function useSort<K extends string, R>(rows: R[], initial: { key: K; desc: boolean }, descFirst: K[], compare: (key: K, a: R, b: R) => number) {
  const [sort, setSort] = useState(initial);
  const sortBy = (key: K) => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: descFirst.includes(key) }));
  const sorted = useMemo(() => {
    const dir = sort.desc ? -1 : 1;
    return [...rows].sort((a, b) => compare(sort.key, a, b) * dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  /** Props for <SortHeader> of one column. */
  const header = (key: K) => ({ active: sort.key === key, dir: (sort.key === key && !sort.desc ? 'asc' : 'desc') as 'asc' | 'desc', onClick: () => sortBy(key) });
  return { sorted, sort, sortBy, header };
}

/** Compare text the way people expect ("INV-2" before "INV-10", case-insensitive). */
export const compareText = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').localeCompare(b ?? '', undefined, { sensitivity: 'base', numeric: true });

export function Th({ children, align = 'left', className }: { children?: ReactNode; align?: 'left' | 'right'; className?: string }) {
  return <th scope="col" className={cx('px-4 py-3 text-[13px] font-medium text-slate-500', align === 'right' ? 'text-right' : 'text-left', className)}>{children}</th>;
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative w-full sm:max-w-xs">
      <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="block w-full rounded-[10px] border-0 bg-surface py-2.5 pl-9 pr-3 text-sm ring-1 ring-inset ring-slate-200 placeholder:text-slate-400 hover:ring-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-500"
      />
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-xl bg-ink-900/[0.05] p-1" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx('rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors', value === o.value ? 'bg-surface text-ink-900 shadow-[0_1px_2px_rgba(18,20,43,0.08)]' : 'text-slate-500 hover:text-ink-900')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
