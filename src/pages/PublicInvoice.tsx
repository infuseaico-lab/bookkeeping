import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { IS_DEMO } from '../lib/demo';
import { supabase } from '../lib/supabase';
import type { InvoiceDocumentData } from '../lib/types';
import { callFunction, downloadInvoicePdf } from '../lib/invoiceActions';
import { formatDate, formatMoney } from '../../shared/format';
import { amountDueNow } from '../../shared/calc';
import { parseMoney } from '../lib/money';
import InvoiceDocument from '../components/InvoiceDocument';
import { Button, Icon, PageLoader } from '../components/ui';

export default function PublicInvoicePage() {
  const { token = '' } = useParams<{ token: string }>();
  const [params] = useSearchParams();
  const [data, setData] = useState<InvoiceDocumentData | null | undefined>(undefined);
  const [busy, setBusy] = useState<null | 'pay' | 'pdf'>(null);
  const [error, setError] = useState<string | null>(null);
  const viewedRef = useRef(false);
  const navigate = useNavigate();
  const [paymentResult, setPaymentResult] = useState(params.get('payment'));
  const [customOpen, setCustomOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: d, error: err } = await supabase.rpc('get_public_invoice', { p_token: token });
    if (err) setError('Could not load this invoice. Please try again later.');
    setData((d as InvoiceDocumentData | null) ?? null);
    return d as InvoiceDocumentData | null;
  }, [token]);

  useEffect(() => {
    (async () => {
      if (!viewedRef.current) {
        viewedRef.current = true;
        await supabase.rpc('mark_invoice_viewed', { p_token: token });
      }
      const d = await load();
      // After Stripe redirects back, the webhook may land a moment later — poll briefly.
      if (paymentResult === 'success' && d && Number(d.invoice.balance_cents) > 0) {
        for (let i = 0; i < 5; i++) {
          await new Promise((r) => setTimeout(r, 2000));
          const next = await load();
          if (!next || Number(next.invoice.balance_cents) < Number(d.invoice.balance_cents)) break;
        }
      }
    })();
  }, [token, load, paymentResult]);

  if (data === undefined) return <PageLoader />;
  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="text-center">
          <h1 className="text-xl font-semibold text-slate-900">Invoice not found</h1>
          <p className="mt-2 text-sm text-slate-500">{error ?? 'This link may be incorrect or the invoice is no longer available.'}</p>
        </div>
      </div>
    );
  }

  const inv = data.invoice;
  const canPay = data.business.stripe_enabled && inv.status !== 'void' && inv.status !== 'draft' && Number(inv.balance_cents) > 0;

  const money = (c: number) => formatMoney(c, data.business.currency);
  const balance = Number(inv.balance_cents);
  const paid = Number(inv.amount_paid_cents);
  const depositLeft = Math.max(0, Number(inv.deposit_cents ?? 0) - paid);
  const dueNow = amountDueNow(balance, Number(inv.deposit_cents ?? 0), paid);
  const MIN_CARD = 50; // card processors won't take tiny charges

  const pay = async (amountCents: number) => {
    setBusy('pay');
    setError(null);
    try {
      const res = await callFunction<{ url?: string; simulated?: boolean }>('create-checkout', { token, amount_cents: amountCents }, false);
      if (res.simulated) {
        // Demo: the payment was recorded without a card processor.
        await load();
        setPaymentResult('success');
        setCustomOpen(false);
        setCustom('');
        setBusy(null);
        return;
      }
      window.location.href = res.url!;
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const payCustom = () => {
    const cents = parseMoney(custom);
    if (cents === null || cents < MIN_CARD) return setCustomError(`Enter at least ${money(MIN_CARD)}.`);
    if (cents > balance) return setCustomError(`That's more than the ${money(balance)} balance.`);
    setCustomError(null);
    void pay(cents);
  };

  const pdf = async () => {
    setBusy('pdf');
    setError(null);
    try {
      await downloadInvoicePdf(token, inv.invoice_number);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-app-theme="light" className="min-h-screen bg-slate-100 py-6 [color-scheme:light] sm:py-10">
      <div className="mx-auto max-w-4xl px-4">
        {IS_DEMO && (
          <button onClick={() => navigate(-1)} className="no-print mb-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:text-brand-700">
            <Icon name="chevron-left" className="h-4 w-4" /> Back to the app (you are viewing this invoice as your client would)
          </button>
        )}
        <div className="no-print mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm text-slate-600">
            Invoice from <span className="font-medium text-slate-900">{data.business.business_name}</span>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={pdf} loading={busy === 'pdf'}>
              <Icon name="download" className="h-4 w-4" /> Download PDF
            </Button>
          </div>
        </div>
        {canPay && (
          <section className="no-print mb-4 rounded-2xl bg-white p-5 ring-1 ring-slate-200 sm:p-6" aria-label="Pay this invoice">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-sm text-slate-500">{depositLeft > 0 ? 'Deposit due now' : 'Amount due'}</p>
                <p className="figure-condensed mt-1 text-4xl text-ink-900">{money(dueNow)}</p>
                {depositLeft > 0 && (
                  <p className="mt-1 text-sm text-slate-500">
                    The remaining {money(balance - dueNow)} is due by {formatDate(inv.due_date, data.business.date_format)}.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {depositLeft > 0 && (
                  <Button variant="secondary" onClick={() => void pay(balance)} disabled={busy === 'pay'}>
                    Pay full balance, {money(balance)}
                  </Button>
                )}
                <Button onClick={() => void pay(dueNow)} loading={busy === 'pay'}>
                  {depositLeft > 0 ? `Pay deposit, ${money(dueNow)}` : `Pay ${money(dueNow)}`}
                </Button>
              </div>
            </div>
            {inv.allow_partial_payments && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                {customOpen ? (
                  <form
                    className="flex flex-col gap-2 sm:flex-row sm:items-start"
                    onSubmit={(e) => {
                      e.preventDefault();
                      payCustom();
                    }}
                    noValidate
                  >
                    <div className="sm:w-56">
                      <label htmlFor="custom-amount" className="sr-only">
                        Amount to pay
                      </label>
                      <input
                        id="custom-amount"
                        inputMode="decimal"
                        autoFocus
                        placeholder={`Amount, up to ${money(balance)}`}
                        value={custom}
                        onChange={(e) => setCustom(e.target.value)}
                        aria-invalid={!!customError}
                        className="block w-full rounded-[10px] border-0 bg-white px-3 py-2.5 text-sm text-ink-900 ring-1 ring-inset ring-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-500"
                      />
                      {customError && <p className="mt-1 text-xs font-medium text-rose-600">{customError}</p>}
                    </div>
                    <Button type="submit" loading={busy === 'pay'}>
                      Pay this amount
                    </Button>
                    <Button variant="ghost" onClick={() => setCustomOpen(false)}>
                      Cancel
                    </Button>
                  </form>
                ) : (
                  <button onClick={() => setCustomOpen(true)} className="text-sm font-semibold text-brand-600 hover:text-brand-700">
                    Pay a different amount
                  </button>
                )}
              </div>
            )}
          </section>
        )}
        {paymentResult === 'success' && (
          <div className="no-print mb-4 rounded-xl bg-emerald-50 px-5 py-4 text-sm text-emerald-800 ring-1 ring-emerald-200">
            <strong>Thank you!</strong> Your payment was received{Number(inv.balance_cents) > 0 ? ' and is being processed. This page will update shortly.' : '.'}
          </div>
        )}
        {paymentResult === 'cancelled' && (
          <div className="no-print mb-4 rounded-xl bg-amber-50 px-5 py-4 text-sm text-amber-800 ring-1 ring-amber-200">Payment was cancelled. You have not been charged.</div>
        )}
        {error && <div className="no-print mb-4 rounded-xl bg-rose-50 px-5 py-4 text-sm text-rose-700 ring-1 ring-rose-200">{error}</div>}
        <InvoiceDocument data={data} />
        <p className="no-print mt-6 text-center text-xs text-slate-400">Powered by SuiteBooks</p>
      </div>
    </div>
  );
}
