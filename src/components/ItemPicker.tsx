import { useId, useMemo, useRef, useState } from 'react';
import type { SavedItem } from '../lib/types';
import { cx } from './ui';

/**
 * Item name field with a dropdown of saved items (name and price), like FreshBooks.
 * Typing filters the list; picking an item fills in its name, price and tax.
 * Anything typed that isn't in the list is fine: it becomes a new item when the invoice is saved.
 */
export default function ItemPicker({
  value,
  onChange,
  onPick,
  items,
  money,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  onPick: (item: SavedItem) => void;
  items: SavedItem[];
  money: (cents: number) => string;
  error?: string;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => {
    const q = value.trim().toLowerCase();
    // Once an item is picked, show the whole list again so it's easy to switch.
    if (!q || items.some((i) => i.name.toLowerCase() === q)) return items;
    return items
      .filter((i) => i.name.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name));
  }, [items, value]);

  const show = open && matches.length > 0;

  const pick = (item: SavedItem) => {
    onPick(item);
    setOpen(false);
    setActive(-1);
  };

  return (
    <div className="relative">
      <input
        ref={inputRef}
        role="combobox"
        aria-label="Item"
        aria-expanded={show}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={show && active >= 0 ? `${id}-opt-${active}` : undefined}
        aria-invalid={!!error}
        autoComplete="off"
        placeholder={items.length ? 'Choose or type an item' : 'Item'}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, matches.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter' && show && active >= 0) {
            e.preventDefault();
            pick(matches[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className={cx(
          'block w-full rounded-[10px] border-0 bg-surface px-3 py-2.5 text-sm font-semibold text-ink-900 ring-1 ring-inset placeholder:font-normal placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-inset',
          error ? 'ring-rose-400 focus:ring-rose-500' : 'ring-slate-200 hover:ring-slate-300 focus:ring-brand-500',
        )}
      />
      {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}
      {show && (
        <ul
          id={listId}
          role="listbox"
          className="absolute left-0 top-full z-30 mt-1 max-h-72 w-full min-w-[18rem] overflow-y-auto rounded-xl bg-surface py-1 shadow-lift ring-1 ring-slate-200"
        >
          {matches.map((item, i) => (
            <li
              key={item.id}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault(); // keep focus in the field
                pick(item);
              }}
              onMouseEnter={() => setActive(i)}
              className={cx('flex cursor-pointer items-baseline justify-between gap-4 px-4 py-2.5 text-sm', i === active ? 'bg-brand-50 text-brand-900' : 'text-ink-900')}
            >
              <span className="min-w-0 truncate">{item.name}</span>
              <span className="shrink-0 tabular-nums text-slate-600">{money(item.rate_cents)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
