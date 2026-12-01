import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { IS_DEMO } from '../lib/demo';
import { todayISO } from '../lib/dates';
import { copyToClipboard } from '../lib/invoiceActions';
import { clientsCsv, invoicesCsv, paymentsCsv, type ExportClient, type ExportInvoice, type ExportItem, type ExportPayment } from '../../shared/export/csv';
import { useAccount } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { Button, Card, Icon, Modal } from './ui';

type What = 'clients' | 'invoices' | 'payments';
const PAGE = 1000;

/** Read every row of a query, 1,000 at a time (Supabase caps a single response). */
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data as T[]) ?? [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

const EXPORTS: { what: What; title: string; description: string }[] = [
  { what: 'clients', title: 'Clients', description: 'Contact details, addresses and notes for every client, archived ones included.' },
  {
    what: 'invoices',
    title: 'Invoices',
    description: 'One row per line item, with each invoice’s dates, status, discount, totals, amount paid and balance. Drafts and void invoices included.',
  },
  { what: 'payments', title: 'Payments', description: 'Every payment with its date, invoice, client, amount, method and reference.' },
];

export default function ExportPanel() {
  const account = useAccount();
  const { toast } = useUI();
  const [busy, setBusy] = useState<What | null>(null);
  const [preview, setPreview] = useState<{ name: string; csv: string; count: number; what: What } | null>(null);

  const build = async (what: What): Promise<{ csv: string; count: number }> => {
    if (what === 'clients') {
      const rows = await fetchAll<ExportClient>((a, b) => supabase.from('clients').select('*').order('company_name').order('last_name').range(a, b));
      return { csv: clientsCsv(rows), count: rows.length };
    }
    if (what === 'invoices') {
      const invoices = await fetchAll<ExportInvoice>((a, b) => supabase.from('invoice_list').select('*').order('issue_date').order('invoice_number').range(a, b));
      const items = await fetchAll<ExportItem>((a, b) => supabase.from('invoice_items').select('invoice_id, position, name, description, quantity, rate_cents, tax_name, tax_rate, tax2_name, tax2_rate, line_total_cents').range(a, b));
      return { csv: invoicesCsv(invoices, items, account.currency), count: invoices.length };
    }
    const rows = await fetchAll<ExportPayment>((a, b) => supabase.from('payment_list').select('*').order('payment_date').range(a, b));
    return { csv: paymentsCsv(rows, account.currency), count: rows.length };
  };

  const run = async (what: What) => {
    setBusy(what);
    try {
      const { csv, count } = await build(what);
      const name = `suitebooks-${what}-${todayISO()}.csv`;
      if (IS_DEMO) {
        setPreview({ name, csv, count, what });
      } else {
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast(`Exported ${count} ${count === 1 ? what.slice(0, -1) : what}`);
      }
    } catch (e) {
      toast(friendlyError(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        {EXPORTS.map((e) => (
          <Card key={e.what} className="flex flex-col p-5">
            <h2 className="text-[15px] font-semibold text-ink-900">{e.title}</h2>
            <p className="mt-1 flex-1 text-sm text-slate-500">{e.description}</p>
            <Button variant="secondary" className="mt-4 self-start" onClick={() => void run(e.what)} loading={busy === e.what} disabled={!!busy}>
              <Icon name="download" className="h-4 w-4" /> Download CSV
            </Button>
          </Card>
        ))}
      </div>
      <p className="text-sm text-slate-500">
        Files open in Excel, Numbers or Google Sheets, and use FreshBooks’ column names, so SuiteBooks can import them again without any column matching.
      </p>

      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview?.name ?? ''} size="lg">
        {preview && (
          <>
            <p className="text-sm text-slate-600">
              {preview.count} {preview.count === 1 ? preview.what.slice(0, -1) : preview.what} exported. Downloads are turned off in this demo, so here is the file’s content; in the app it downloads as a CSV file.
            </p>
            <pre className="mt-4 max-h-80 overflow-auto rounded-xl bg-paper p-3 text-xs leading-relaxed text-ink-800 ring-1 ring-slate-200">{preview.csv.replace(/^﻿/, '')}</pre>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setPreview(null)}>
                Close
              </Button>
              <Button
                onClick={async () => {
                  const ok = await copyToClipboard(preview.csv.replace(/^﻿/, ''));
                  toast(ok ? 'CSV copied' : 'Couldn’t copy. Select the text and copy it instead.', ok ? 'success' : 'error');
                }}
              >
                <Icon name="copy" className="h-4 w-4" /> Copy CSV
              </Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
