import type { ReactNode } from 'react';
import { Icon, cx } from './ui';

export function SortHeader({ label, active, dir, onClick, align = 'left', className }: { label: string; active: boolean; dir: 'asc' | 'desc'; onClick: () => void; align?: 'left' | 'right'; className?: string }) {
  return (
    <th scope="col" className={cx('px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500', align === 'right' ? 'text-right' : 'text-left', className)} aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button onClick={onClick} className={cx('inline-flex items-center gap-1 hover:text-slate-800', align === 'right' && 'flex-row-reverse', active && 'text-slate-800')}>
        {label}
        <Icon name={active && dir === 'desc' ? 'chevron-down' : 'chevron-up'} className={cx('h-3.5 w-3.5', !active && 'opacity-0')} />
      </button>
    </th>
  );
}

export function Th({ children, align = 'left', className }: { children?: ReactNode; align?: 'left' | 'right'; className?: string }) {
  return <th scope="col" className={cx('px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500', align === 'right' ? 'text-right' : 'text-left', className)}>{children}</th>;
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
        className="block w-full rounded-lg border-0 bg-white py-2 pl-9 pr-3 text-sm shadow-sm ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500"
      />
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg bg-slate-100 p-0.5" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx('rounded-md px-3 py-1.5 text-sm font-medium transition', value === o.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
