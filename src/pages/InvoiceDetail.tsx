import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import type { InvoiceDocumentData, InvoiceEmail, InvoiceListRow, Payment } from '../lib/types';
import { canRemind, type EmailKind } from '../lib/invoiceEmail';
import { copyToClipboard, downloadInvoicePdf, publicInvoiceUrl } from '../lib/invoiceActions';
import { methodLabel } from '../../shared/format';
import { toISODate } from '../lib/dates';
import { useFormat } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { IS_DEMO } from '../lib/demo';
import InvoiceDocument from '../components/InvoiceDocument';
import PaymentFormModal from '../components/PaymentFormModal';
import SendInvoiceModal from '../components/SendInvoiceModal';
import Dropdown from '../components/Dropdown';
import { Button, ButtonLink, Card, CardHeader, EmptyState, Icon, PageHeader, PageLoader, StatusBadge } from '../components/ui';

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [params, setParams] = useSearchParams();
  const fmt = useFormat();
  const { toast, confirm } = useUI();
  const navigate = useNavigate();

  const [inv, setInv] = useState<InvoiceListRow | null>(null);
  const [doc, setDoc] = useState<InvoiceDocumentData | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [paymentModal, setPaymentModal] = useState<{ open: boolean; payment: Payment | null }>({ open: false, payment: null });
  const [emails, setEmails] = useState<InvoiceEmail[]>([]);
  const [sendKind, setSendKind] = useState<EmailKind | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('invoice_list').select('*').eq('id', id!).maybeSingle();
    if (error) toast(friendlyError(error), 'error');
    const row = data as InvoiceListRow | null;
    setInv(row);
    if (row) {
      const [d, p, e] = await Promise.all([
        supabase.rpc('get_public_invoice', { p_token: row.public_token }),
        supabase.from('payments').select('*').eq('invoice_id', row.id).order('payment_date', { ascending: false }),
        supabase.from('invoice_emails').select('*').eq('invoice_id', row.id).order('created_at', { ascending: false }),
      ]);
      setDoc((d.data as InvoiceDocumentData) ?? null);
      setPayments((p.data as Payment[]) ?? []);
      setEmails((e.data as InvoiceEmail[]) ?? []);
    }
    setLoading(false);
  }, [id, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // "Save & send" from the editor lands here with ?send=1
  useEffect(() => {
    if (inv && params.get('send') === '1') {
      setSendKind('invoice');
      params.delete('send');
      setParams(params, { replace: true });
    }
  }, [inv, params, setParams]);

  if (loading) return <PageLoader />;
  if (!inv) return <EmptyState title="Invoice not found" action={<ButtonLink to="/invoices">Back to invoices</ButtonLink>} />;

  const isVoid = inv.status === 'void';
  const isDraft = inv.status === 'draft';
  const canPay = !isVoid && Number(inv.balance_cents) > 0;
  const remind = canRemind(inv);

  const markSent = async (silent = false) => {
    const { error } = await supabase.from('invoices').update({ sent_at: new Date().toISOString() }).eq('id', inv.id);
    if (error) {
      toast(friendlyError(error), 'error');
      return false;
    }
    if (!silent) toast('Marked as sent');
    await load();
    return true;
  };

  const copyLink = async () => {
    if (isDraft) {
      const ok = await confirm({
        title: 'Mark as sent?',
        message: 'Draft invoices can’t be opened by clients. Mark this invoice as sent and copy its link?',
        confirmLabel: 'Mark as sent & copy',
      });
      if (!ok || !(await markSent(true))) return;
    }
    const ok = await copyToClipboard(publicInvoiceUrl(inv.public_token));
    toast(ok ? 'Public link copied' : 'Could not copy the link', ok ? 'success' : 'error');
  };

  const downloadPdf = async () => {
    setBusy('pdf');
    try {
      await downloadInvoicePdf(inv.public_token, inv.invoice_number);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const voidInvoice = async () => {
    if (Number(inv.amount_paid_cents) > 0) {
      await confirm({ title: 'Can’t void yet', message: 'This invoice has payments recorded. Delete its payments first, then void it.', confirmLabel: 'OK' });
      return;
    }
    const ok = await confirm({
      title: `Void ${inv.invoice_number}?`,
      message: 'Voiding cancels the invoice. It stays in your records marked Void and can no longer be edited or paid. This cannot be undone.',
      confirmLabel: 'Void invoice',
      danger: true,
    });
    if (!ok) return;
    const { error } = await supabase.from('invoices').update({ voided_at: new Date().toISOString() }).eq('id', inv.id);
    if (error) return toast(friendlyError(error), 'error');
    toast('Invoice voided');
    void load();
  };

  const deleteInvoice = async () => {
    const paidCents = payments.reduce((n, p) => n + Number(p.amount_cents), 0);
    const ok = await confirm({
      title: `Delete ${inv.invoice_number}?`,
      message: (
        <>
          <p>This permanently deletes the invoice and its line items.</p>
          {payments.length > 0 && (
            <p className="mt-2 font-medium text-rose-700">
              Its {payments.length} payment{payments.length === 1 ? '' : 's'} ({fmt.money(paidCents)}) will be deleted too.
            </p>
          )}
          <p className="mt-2">This can’t be undone.{!isDraft && !isVoid && payments.length === 0 ? ' To keep a record of it, void it instead.' : ''}</p>
        </>
      ),
      confirmLabel: payments.length ? `Delete invoice and ${payments.length} payment${payments.length === 1 ? '' : 's'}` : 'Delete invoice',
      danger: true,
    });
    if (!ok) return;
    const { error } = await supabase.from('invoices').delete().eq('id', inv.id);
    if (error) return toast(friendlyError(error), 'error');
    toast(`${inv.invoice_number} deleted`);
    navigate('/invoices');
  };

  return (
    <>
      <PageHeader
        back={{ to: '/invoices', label: 'Invoices' }}
        title={
          <span className="flex items-center gap-3">
            {inv.invoice_number} <StatusBadge status={inv.display_status} />
          </span>
        }
        subtitle={
          <span className="flex flex-wrap gap-x-5 gap-y-1">
            <Link to={`/clients/${inv.client_id}`} className="font-medium text-ink-800 hover:text-brand-600">
              {inv.client_name}
            </Link>
            <span>Due {fmt.date(inv.due_date)}</span>
            {inv.viewed_at && <span>Viewed by client {fmt.date(toISODate(new Date(inv.viewed_at)))}</span>}
          </span>
        }
        actions={
          <>
            {!isVoid && (
              <ButtonLink to={`/invoices/${inv.id}/edit`} variant="secondary">
                <Icon name="edit" className="h-4 w-4" /> Edit
              </ButtonLink>
            )}
            <Dropdown
              label="More"
              items={[
                { label: 'Mark as sent', icon: 'check', onClick: () => void markSent(), hidden: !isDraft },
                { label: 'Resend invoice', icon: 'send', onClick: () => setSendKind('invoice'), hidden: isDraft || isVoid || !remind },
                { label: 'Download PDF', icon: 'download', onClick: downloadPdf, disabled: busy === 'pdf' },
                { label: 'Copy public link', icon: 'link', onClick: copyLink, hidden: isVoid },
                {
                  label: 'View as client',
                  icon: 'invoices',
                  hidden: isDraft,
                  onClick: () => (IS_DEMO ? navigate(`/i/${inv.public_token}`) : window.open(publicInvoiceUrl(inv.public_token), '_blank', 'noopener')),
                },
                { label: 'Duplicate', icon: 'copy', onClick: () => navigate(`/invoices/new?from=${inv.id}`) },
                { label: 'Void invoice', icon: 'ban', onClick: voidInvoice, hidden: isVoid || isDraft, danger: true },
                { label: 'Delete invoice', icon: 'trash', onClick: deleteInvoice, danger: true },
              ]}
            />
            {canPay && (
              <Button variant="secondary" onClick={() => setPaymentModal({ open: true, payment: null })}>
                <Icon name="payments" className="h-4 w-4" /> Record payment
              </Button>
            )}
            {remind ? (
              <Button onClick={() => setSendKind('reminder')}>
                <Icon name="bell" className="h-4 w-4" /> Send reminder
              </Button>
            ) : (
              !isVoid && (
                <Button onClick={() => setSendKind('invoice')}>
                  <Icon name="send" className="h-4 w-4" /> {isDraft ? 'Send invoice' : 'Resend'}
                </Button>
              )
            )}
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="min-w-0">{doc ? <InvoiceDocument data={doc} /> : <Card className="p-6">Could not load invoice.</Card>}</div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Summary" />
            <dl className="space-y-2 px-5 py-4 text-sm">
              <SummaryRow label="Total" value={fmt.money(inv.total_cents)} />
              {Number(inv.deposit_cents) > 0 && (
                <SummaryRow
                  label={Number(inv.amount_paid_cents) >= Number(inv.deposit_cents) ? 'Deposit requested (paid)' : 'Deposit requested'}
                  value={fmt.money(inv.deposit_cents)}
                />
              )}
              <SummaryRow label="Paid" value={fmt.money(inv.amount_paid_cents)} />
              <SummaryRow label="Balance due" value={isVoid ? '—' : fmt.money(inv.balance_cents)} strong />
            </dl>
          </Card>
          <Card>
            <CardHeader
              title="Payments"
              action={
                canPay && (
                  <Button size="sm" variant="ghost" onClick={() => setPaymentModal({ open: true, payment: null })}>
                    <Icon name="plus" className="h-4 w-4" /> Add
                  </Button>
                )
              }
            />
            {payments.length === 0 ? (
              <p className="px-5 py-6 text-center text-sm text-slate-500">No payments recorded.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <li key={p.id}>
                    <button onClick={() => setPaymentModal({ open: true, payment: p })} className="flex w-full items-center justify-between px-5 py-3 text-left hover:bg-slate-50">
                      <span>
                        <span className="block text-sm font-medium text-slate-900">{fmt.date(p.payment_date)}</span>
                        <span className="block text-xs text-slate-500">
                          {methodLabel(p.method)}
                          {p.reference && ` · ${p.reference}`}
                        </span>
                      </span>
                      <span className="text-sm font-medium tabular-nums text-emerald-700">{fmt.money(p.amount_cents)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardHeader title="Emails" />
            {emails.length === 0 ? (
              <p className="px-5 py-6 text-center text-sm text-slate-500">{isDraft ? 'Not emailed yet.' : 'No emails sent from SuiteBooks.'}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {emails.map((e) => (
                  <li key={e.id} className="flex gap-3 px-5 py-3">
                    <span className={`mt-0.5 flex h-7 w-7 flex-none items-center justify-center rounded-full ${e.kind === 'reminder' ? 'bg-amber-50 text-amber-600' : 'bg-brand-50 text-brand-600'}`}>
                      <Icon name={e.kind === 'reminder' ? 'bell' : 'send'} className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 text-sm">
                      <span className="block font-medium text-slate-900">
                        {e.kind === 'reminder' ? 'Reminder sent' : 'Invoice sent'} <span className="font-normal text-slate-500">· {fmt.date(toISODate(new Date(e.created_at)))}</span>
                      </span>
                      <span className="block truncate text-xs text-slate-500" title={[...e.to_emails, ...e.cc_emails].join(', ')}>
                        To {e.to_emails.join(', ')}
                        {e.cc_emails.length > 0 && ` · CC ${e.cc_emails.join(', ')}`}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <PaymentFormModal
        open={paymentModal.open}
        invoice={inv}
        payment={paymentModal.payment}
        onClose={() => setPaymentModal({ open: false, payment: null })}
        onSaved={() => {
          setPaymentModal({ open: false, payment: null });
          void load();
        }}
      />
      <SendInvoiceModal
        open={sendKind !== null}
        kind={sendKind ?? 'invoice'}
        invoice={inv}
        onClose={() => setSendKind(null)}
        onSent={() => {
          setSendKind(null);
          void load();
        }}
      />
    </>
  );
}

function SummaryRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
