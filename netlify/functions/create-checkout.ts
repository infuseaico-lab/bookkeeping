import { HttpError, appUrl, handler, json } from './_lib/env';
import { loadInvoiceDocument } from './_lib/invoices';
import { asService } from './_lib/db';
import { stripe } from './_lib/stripe';
import { amountDueNow } from '../../shared/calc';

/**
 * POST /.netlify/functions/create-checkout   Body: { token, amount_cents? }
 * Creates a Stripe Checkout Session. Without amount_cents it charges the balance. With it, the
 * amount must be the full balance or the deposit still due, unless the invoice allows partial payments.
 * The webhook records whatever Stripe actually collected.
 * Public: the unguessable invoice token is the credential.
 */
export default handler(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const body = (await req.json().catch(() => null)) as { token?: string; amount_cents?: number } | null;
  const token = String(body?.token ?? '');

  // As the server, so we always read the live balance; drafts are refused below.
  const doc = await asService((db) => loadInvoiceDocument(db, token));
  const inv = doc.invoice;
  if (inv.status === 'draft') throw new HttpError(404, 'Invoice not found.');
  if (!doc.business.stripe_enabled) throw new HttpError(400, 'Online payments are not enabled for this invoice.');
  if (inv.status === 'void') throw new HttpError(400, 'This invoice has been voided.');
  const balance = Number(inv.balance_cents);
  if (balance <= 0) throw new HttpError(400, 'This invoice is already paid.');
  const dueNow = amountDueNow(balance, Number(inv.deposit_cents ?? 0), Number(inv.amount_paid_cents));
  const amount = body?.amount_cents === undefined || body?.amount_cents === null ? balance : Math.round(Number(body.amount_cents));
  if (!Number.isFinite(amount) || amount < 50) throw new HttpError(400, 'The amount is too small to pay by card.');
  if (amount > balance) throw new HttpError(400, 'That is more than the balance due.');
  if (!inv.allow_partial_payments && amount !== balance && amount !== dueNow) {
    throw new HttpError(400, 'This invoice can only be paid in full or by its deposit.');
  }
  const kind = amount === balance ? '' : amount === dueNow && dueNow < balance ? ' (deposit)' : ' (partial payment)';

  const base = appUrl(req);
  const email = doc.client.email?.trim();
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: doc.business.currency.toLowerCase(),
          unit_amount: amount,
          product_data: {
            name: `Invoice ${inv.invoice_number}${kind}`,
            description: doc.business.business_name ? `Payment to ${doc.business.business_name}` : undefined,
          },
        },
      },
    ],
    customer_email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined,
    client_reference_id: inv.id,
    metadata: { invoice_id: inv.id, invoice_number: inv.invoice_number },
    payment_intent_data: { metadata: { invoice_id: inv.id, invoice_number: inv.invoice_number } },
    success_url: `${base}/i/${token}?payment=success`,
    cancel_url: `${base}/i/${token}?payment=cancelled`,
  });
  if (!session.url) throw new HttpError(502, 'Stripe did not return a checkout URL.');
  return json(200, { url: session.url });
});
