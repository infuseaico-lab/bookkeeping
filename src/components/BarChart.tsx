import { useState } from 'react';

export interface BarDatum {
  key: string;
  label: string; // short axis label, e.g. "Mar"
  fullLabel: string; // tooltip label, e.g. "March 2026"
  value: number; // cents
}

/** Nice round axis maximum and 4 gridline steps. */
function niceScale(max: number): number[] {
  if (max <= 0) return [0, 1, 2, 3, 4].map((i) => i * 2500);
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  return [0, 1, 2, 3, 4].map((i) => i * step);
}

/**
 * Single-series column chart (payments by month). One brand hue, no legend
 * (the card title names the series), recessive grid, per-bar hover tooltip,
 * and a visually hidden table for screen readers.
 */
export default function BarChart({ data, format, formatAxis }: { data: BarDatum[]; format: (v: number) => string; formatAxis: (v: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const ticks = niceScale(Math.max(...data.map((d) => d.value), 0));
  const top = ticks[ticks.length - 1];

  return (
    <div>
      <div className="relative flex h-56 gap-2 sm:h-64" aria-hidden>
        {/* y-axis labels */}
        <div className="relative w-12 shrink-0 text-right text-[11px] tabular-nums text-slate-400">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0" style={{ bottom: `${(t / top) * 100}%`, transform: "translateY(50%)" }}>
              {formatAxis(t)}
            </span>
          ))}
        </div>
        <div className="relative flex-1">
          {/* gridlines */}
          {ticks.map((t) => (
            <div key={t} className={`absolute inset-x-0 border-t ${t === 0 ? 'border-slate-300' : 'border-dashed border-slate-200/80'}`} style={{ bottom: `${(t / top) * 100}%` }} />
          ))}
          {/* bars: 2px gap between columns, 4px rounded data-end, anchored to baseline */}
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {data.map((d, i) => (
              <div
                key={d.key}
                className="group relative flex h-full flex-1 items-end justify-center"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onTouchStart={() => setHover(i)}
              >
                <div
                  className={`w-full max-w-[28px] rounded-t-[4px] transition-colors ${
                    hover === i ? 'bg-brand-700' : i === data.length - 1 ? 'bg-brand-600' : 'bg-brand-200'
                  }`}
                  style={{ height: d.value > 0 ? `max(${(d.value / top) * 100}%, 2px)` : 0 }}
                />
                {hover === i && (
                  <div className="pointer-events-none absolute bottom-full z-10 mb-1.5 whitespace-nowrap rounded-lg bg-ink-900 px-3 py-2 text-xs text-white shadow-lift" style={{ bottom: `${(d.value / top) * 100}%` }}>
                    <div className="text-slate-300">{d.fullLabel}</div>
                    <div className="num text-sm font-semibold">{format(d.value)}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="ml-14 mt-2 flex gap-[2px] text-[11px] text-slate-500" aria-hidden>
        {data.map((d, i) => (
          <span key={d.key} className={`flex-1 text-center ${i % 2 === 1 ? 'invisible sm:visible' : ''}`}>
            {d.label}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>Payments collected by month</caption>
        <thead>
          <tr>
            <th>Month</th>
            <th>Collected</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.key}>
              <td>{d.fullLabel}</td>
              <td>{format(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
