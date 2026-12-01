import type { ReactNode } from 'react';
import type { ClientOption } from '../lib/useClientOptions';

const cls = 'block w-full rounded-lg border-0 bg-white px-3 py-2 text-sm shadow-sm ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-brand-500';

export function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-medium text-slate-500">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={cls}>
        {children}
      </select>
    </label>
  );
}

export function FilterDate({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-medium text-slate-500">{label}</span>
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
  const color = tone === 'red' ? 'text-rose-700' : tone === 'green' ? 'text-emerald-700' : tone === 'amber' ? 'text-amber-700' : 'text-slate-900';
  return (
    <div className="rounded-xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-200">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-lg font-semibold tabular-nums sm:text-xl ${color}`}>{value}</p>
    </div>
  );
}
