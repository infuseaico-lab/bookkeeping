import { useState } from 'react';
import { CATEGORIES } from '../../shared/expenses/categorize';
import { cx } from './ui';

const NEW = '__new__';

/** Category dropdown with the standard categories, any custom ones in use, and "New category…". */
export default function CategorySelect({
  value,
  onChange,
  custom = [],
  label = 'Category',
  placeholder,
  className,
}: {
  value: string;
  onChange: (category: string) => void;
  custom?: string[];
  label?: string;
  placeholder?: string;
  className?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const all = [...CATEGORIES, ...custom.filter((c) => !(CATEGORIES as readonly string[]).includes(c)).sort()];
  const base = 'block w-full rounded-[10px] border-0 bg-surface py-2 pl-2.5 pr-1 text-sm text-ink-900 ring-1 ring-inset ring-slate-200 hover:ring-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-500';

  if (adding) {
    const save = () => {
      const t = text.trim();
      if (t) onChange(t);
      setAdding(false);
      setText('');
    };
    return (
      <div className={cx('flex gap-1', className)}>
        <input
          autoFocus
          aria-label="New category name"
          placeholder="New category"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              save();
            }
            if (e.key === 'Escape') setAdding(false);
          }}
          onBlur={save}
          className={base}
        />
      </div>
    );
  }
  return (
    <select
      aria-label={label}
      value={value}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => (e.target.value === NEW ? setAdding(true) : onChange(e.target.value))}
      className={cx(base, className)}
    >
      {placeholder && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {all.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
      <option value={NEW}>New category…</option>
    </select>
  );
}
