import type { ReactNode } from 'react';
import type { ClientOption } from '../lib/useClientOptions';

const cls = 'block w-full rounded-[10px] border-0 bg-surface px-3 py-2.5 text-sm text-ink-900 ring-1 ring-inset ring-slate-200 hover:ring-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-500';

export function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-[13px] font-medium text-slate-500">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={cls}>
        {children}
      </select>
    </label>
  );
}

export function FilterDate({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-[13px] font-medium text-slate-500">{label}</span>
      <input type="date" value={value} onChange={(e) => onChange(e.target.value)} className={cls} />
    </label>
  );
}

export function ClientFilter({ clients, value, onChange }: { clients: ClientOption[]; value: string; onChange: (v: string) => void }) {
  return (
    <FilterSelect label="Client" value={value} onChange={onChange}>
      <option value="">All clients</option>
      {clients.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
          {c.archived ? ' (archived)' : ''}
        </option>
      ))}
    </FilterSelect>
  );
}

export function SummaryTile({ label, value, tone }: { label: string; value: string; tone?: 'red' | 'green' | 'amber' }) {
  const color = tone === 'red' ? 'text-rose-700' : tone === 'green' ? 'text-emerald-700' : tone === 'amber' ? 'text-amber-700' : 'text-ink-900';
  const bar = tone === 'red' ? 'bg-rose-500' : tone === 'green' ? 'bg-emerald-500' : tone === 'amber' ? 'bg-amber-400' : 'bg-brand-400';
  return (
    <div className="relative overflow-hidden rounded-2xl bg-surface px-5 py-4 ring-1 ring-ink-900/[0.07]">
      <span className={`absolute inset-y-4 left-0 w-1 rounded-r-full ${bar}`} aria-hidden />
      <p className="text-[13px] font-medium text-slate-500">{label}</p>
      <p className={`figure-condensed mt-1.5 text-[26px] font-semibold leading-none tracking-[-0.01em] sm:text-[30px] ${color}`}>{value}</p>
    </div>
  );
}
