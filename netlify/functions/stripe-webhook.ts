import type Stripe from 'stripe';
import { HttpError, handler, json, requireEnv } from './_lib/env';
import { adminClient } from './_lib/supabase';
import { stripe } from './_lib/stripe';

/**
 * POST /.netlify/functions/stripe-webhook
 * Configure in Stripe → Developers → Webhooks with events:
 *   checkout.session.completed, checkout.session.async_payment_succeeded
 * Records a "Credit card" payment against the invoice. Idempotent per session.
 */
export default handler(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const signature = req.headers.get('stripe-signature');
  if (!signature) throw new HttpError(400, 'Missing Stripe signature');
  const payload = await req.text();

  let event: Stripe.Event;
  try {
    event = await stripe().webhooks.constructEventAsync(payload, signature, requireEnv('STRIPE_WEBHOOK_SECRET'));
  } catch (err) {
    console.warn('Stripe signature verification failed', err);
    throw new HttpError(400, 'Invalid signature');
  }

  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') {
    return json(200, { received: true, ignored: event.type });
  }

  const session = event.data.object as Stripe.Checkout.Session;
  if (session.payment_status !== 'paid') return json(200, { received: true, pending: true });

  const invoiceId = session.metadata?.invoice_id ?? session.client_reference_id;
  if (!invoiceId) return json(200, { received: true, ignored: 'no invoice id' });

  const db = adminClient();
  const { data: existing } = await db.from('payments').select('id').eq('stripe_session_id', session.id).maybeSingle();
  if (existing) return json(200, { received: true, duplicate: true });

  const { data: inv, error } = await db.from('invoices').select('id, balance_cents, status').eq('id', invoiceId).maybeSingle();
  if (error) throw new HttpError(500, error.message); // 500 → Stripe retries
  if (!inv) return json(200, { received: true, ignored: 'invoice not found' });

  const paid = session.amount_total ?? 0;
  // Never record more than the balance (e.g. if a manual payment landed meanwhile).
  const amount = Math.min(paid, Number(inv.balance_cents));
  if (amount <= 0 || inv.status === 'void') {
    console.warn(`Stripe payment ${session.id} for invoice ${invoiceId} could not be applied (balance ${inv.balance_cents}, status ${inv.status}). Refund it from the Stripe dashboard if needed.`);
    return json(200, { received: true, unapplied: true });
  }

  const paymentIntent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  const { error: insErr } = await db.from('payments').insert({
    invoice_id: inv.id,
    payment_date: new Date((event.created ?? Date.now() / 1000) * 1000).toISOString().slice(0, 10),
    amount_cents: amount,
    method: 'credit_card',
    reference: paymentIntent ?? session.id,
    notes: amount < paid ? `Paid online via Stripe (${paid - amount} cents over balance not applied)` : 'Paid online via Stripe',
    stripe_session_id: session.id,
  });
  if (insErr) {
    if (insErr.code === '23505') return json(200, { received: true, duplicate: true });
    throw new HttpError(500, insErr.message);
  }
  return json(200, { received: true, recorded: amount });
});
