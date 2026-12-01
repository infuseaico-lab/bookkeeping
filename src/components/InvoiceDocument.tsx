import type { InvoiceDocumentData } from '../lib/types';
import { formatAddress, clientDisplayName } from '../lib/status';
import { formatDate, formatMoney, methodLabel } from '../../shared/format';
import { StatusBadge } from './ui';
import { amountDueNow, taxSummary } from '../../shared/calc';

/** The invoice as the client sees it. Used by the invoice detail page and the public page. */
export default function InvoiceDocument({ data }: { data: InvoiceDocumentData }) {
  const { invoice: inv, items, business: biz, client, payments } = data;
  const money = (c: number) => formatMoney(Number(c), biz.currency);
  const isVoid = inv.status === 'void';
  const deposit = Number(inv.deposit_cents ?? 0);
  const depositLeft = Math.max(0, deposit - Number(inv.amount_paid_cents));
  const dueNow = isVoid ? 0 : amountDueNow(Number(inv.balance_cents), deposit, Number(inv.amount_paid_cents));
  const date = (d: string) => formatDate(d, biz.date_format);
  const clientName = clientDisplayName(client);
  const contact = `${client.first_name} ${client.last_name}`.trim();
  const hasTax = items.some((i) => Number(i.tax_rate) > 0 || Number(i.tax2_rate ?? 0) > 0);
  const lineTaxLabel = (it: (typeof items)[number]) =>
    [
      [it.tax_name, it.tax_rate],
      [it.tax2_name, it.tax2_rate],
    ]
      .filter(([, r]) => Number(r) > 0)
      .map(([n, r]) => `${n} ${Number(r)}%`)
      .join(', ') || '—';
  const taxes = taxSummary(
    items,
    items.map((i) => Number(i.tax_cents)),
    items.map((i) => Number(i.tax2_cents ?? 0)),
  );

  return (
    <div data-app-theme="light" className="overflow-hidden rounded-2xl bg-surface text-sm text-slate-700 ring-1 ring-ink-900/[0.07] [color-scheme:light]">
      <div className="h-1.5 bg-brand-600" aria-hidden />
      <div className="p-6 sm:p-10">
      <div className="flex flex-col-reverse justify-between gap-6 sm:flex-row">
        <div>
          {biz.logo_url ? <img src={biz.logo_url} alt={biz.business_name} className="mb-3 max-h-16 max-w-[200px] object-contain" /> : null}
          <p className="text-base font-semibold text-slate-900">{biz.business_name}</p>
          {formatAddress(biz).map((l) => (
            <p key={l}>{l}</p>
          ))}
          {biz.phone && <p>{biz.phone}</p>}
          {biz.email && <p>{biz.email}</p>}
        </div>
        <div className="sm:text-right">
          <p className="text-[34px] font-semibold leading-none tracking-[-0.03em] text-ink-900">Invoice</p>
          <p className="num mt-2 text-[15px] font-medium text-slate-500">{inv.invoice_number}</p>
          <div className="mt-2">
            <StatusBadge status={data.display_status} />
          </div>
        </div>
      </div>

      <div className="mt-8 grid gap-6 border-t border-slate-100 pt-6 sm:grid-cols-3">
        <div>
          <p className="text-[13px] font-medium text-slate-500">Billed to</p>
          <p className="mt-1 font-medium text-slate-900">{clientName}</p>
          {client.company_name && contact && <p>{contact}</p>}
          {formatAddress(client).map((l) => (
            <p key={l}>{l}</p>
          ))}
          {client.email && <p>{client.email}</p>}
        </div>
        <div className="space-y-2">
          <Meta label="Issue date" value={date(inv.issue_date)} />
          <Meta label="Due date" value={date(inv.due_date)} />
          {inv.po_number && <Meta label="PO / Reference" value={inv.po_number} />}
        </div>
        <div className="sm:text-right">
          <p className="text-[13px] font-medium text-slate-500">{depositLeft > 0 && !isVoid ? 'Deposit due now' : 'Amount due'}</p>
          <p className="figure-condensed mt-1 text-[40px] font-semibold leading-none text-ink-900">{money(dueNow)}</p>
          {depositLeft > 0 && !isVoid && <p className="mt-1.5 text-[13px] text-slate-500">of {money(inv.balance_cents)} balance</p>}
        </div>
      </div>

      <div className="-mx-6 mt-8 overflow-x-auto sm:mx-0">
        <table className="min-w-full">
          <thead>
            <tr className="border-b-2 border-slate-200 text-[13px] font-medium text-slate-500">
              <th className="px-6 py-2 text-left sm:pl-0">Description</th>
              <th className="px-3 py-2 text-right">Qty</th>
              <th className="px-3 py-2 text-right">Rate</th>
              {hasTax && <th className="hidden px-3 py-2 text-right sm:table-cell">Tax</th>}
              <th className="px-6 py-2 text-right sm:pr-0">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((it, i) => (
              <tr key={it.id ?? i}>
                <td className="px-6 py-3 sm:pl-0">
                  <div className="font-semibold text-slate-900">{it.name || it.description}</div>
                  {it.name && it.description && <div className="mt-0.5 whitespace-pre-wrap text-[13px] text-slate-500">{it.description}</div>}
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{Number(it.quantity)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{money(it.rate_cents)}</td>
                {hasTax && <td className="hidden px-3 py-3 text-right text-slate-500 sm:table-cell">{lineTaxLabel(it)}</td>}
                <td className="px-6 py-3 text-right tabular-nums text-slate-900 sm:pr-0">{money(it.line_total_cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-6 flex justify-end">
        <dl className="w-full max-w-xs space-y-1.5">
          <TotalRow label="Subtotal" value={money(inv.subtotal_cents)} />
          {Number(inv.discount_cents) > 0 && (
            <TotalRow label={inv.discount_type === 'percent' ? `Discount (${Number(inv.discount_percent)}%)` : 'Discount'} value={`−${money(inv.discount_cents)}`} />
          )}
          {taxes.map((t) => (
            <TotalRow key={`${t.name}|${t.rate}`} label={`${t.name} (${t.rate}%)${t.number ? ` · No. ${t.number}` : ''}`} value={money(t.cents)} />
          ))}
          <div className="border-t border-slate-200 pt-1.5">
            <TotalRow label="Total" value={money(inv.total_cents)} strong />
          </div>
          {deposit > 0 && (
            <TotalRow
              label={`${inv.deposit_type === 'percent' ? `Deposit requested (${Number(inv.deposit_percent)}%)` : 'Deposit requested'}${depositLeft === 0 ? ', paid' : ''}`}
              value={money(deposit)}
            />
          )}
          {Number(inv.amount_paid_cents) > 0 && <TotalRow label="Amount paid" value={`−${money(inv.amount_paid_cents)}`} />}
          <div className="rounded-xl bg-brand-50 px-3 py-2.5 text-brand-900">
            <TotalRow label="Balance due" value={inv.status === 'void' ? money(0) : money(inv.balance_cents)} strong />
          </div>
        </dl>
      </div>

      {payments.length > 0 && (
        <div className="mt-8">
          <p className="text-[13px] font-medium text-slate-500">Payments received</p>
          <ul className="mt-2 divide-y divide-slate-100">
            {payments.map((p, i) => (
              <li key={i} className="flex justify-between py-1.5">
                <span>
                  {date(p.payment_date)} · {methodLabel(p.method)}
                </span>
                <span className="tabular-nums">{money(p.amount_cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(inv.notes || inv.terms) && (
        <div className="mt-8 grid gap-6 border-t border-slate-100 pt-6 sm:grid-cols-2">
          {inv.notes && (
            <div>
              <p className="text-[13px] font-medium text-slate-500">Notes</p>
              <p className="mt-1 whitespace-pre-wrap">{inv.notes}</p>
            </div>
          )}
          {inv.terms && (
            <div>
              <p className="text-[13px] font-medium text-slate-500">Terms</p>
              <p className="mt-1 whitespace-pre-wrap">{inv.terms}</p>
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[13px] font-medium text-slate-500">{label}</p>
      <p className="text-slate-900">{value}</p>
    </div>
  );
}

function TotalRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? 'font-semibold text-slate-900' : ''}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
