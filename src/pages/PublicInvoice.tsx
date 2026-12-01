import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { IS_DEMO } from '../lib/demo';
import { supabase } from '../lib/supabase';
import type { InvoiceDocumentData } from '../lib/types';
import { callFunction, downloadInvoicePdf } from '../lib/invoiceActions';
import { formatMoney } from '../../shared/format';
import InvoiceDocument from '../components/InvoiceDocument';
import { useAppTheme } from '../context/ThemeContext';
import { Button, Icon, PageLoader } from '../components/ui';

export default function PublicInvoicePage() {
  const { token = '' } = useParams<{ token: string }>();
  const [params] = useSearchParams();
  const [data, setData] = useState<InvoiceDocumentData | null | undefined>(undefined);
  const [busy, setBusy] = useState<null | 'pay' | 'pdf'>(null);
  const [error, setError] = useState<string | null>(null);
  const viewedRef = useRef(false);
  const navigate = useNavigate();
  const { setTheme } = useAppTheme();
  const paymentResult = params.get('payment');

  const load = useCallback(async () => {
    const { data: d, error: err } = await supabase.rpc('get_public_invoice', { p_token: token });
    if (err) setError('Could not load this invoice. Please try again later.');
    setData((d as InvoiceDocumentData | null) ?? null);
    // Clients see the invoice in the business's chosen theme.
    if (d) setTheme((d as InvoiceDocumentData).business.theme ?? 'standard');
    return d as InvoiceDocumentData | null;
  }, [token, setTheme]);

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

  const pay = async () => {
    setBusy('pay');
    setError(null);
    try {
      const { url } = await callFunction<{ url: string }>('create-checkout', { token }, false);
      window.location.href = url;
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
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
    <div className="min-h-screen bg-slate-100 py-6 sm:py-10">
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
            {canPay && (
              <Button onClick={pay} loading={busy === 'pay'}>
                Pay {formatMoney(Number(inv.balance_cents), data.business.currency)} now
              </Button>
            )}
          </div>
        </div>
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
        <p className="no-print mt-6 text-center text-xs text-slate-400">Powered by Ledgerly</p>
      </div>
    </div>
  );
}
