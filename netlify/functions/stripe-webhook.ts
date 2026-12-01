import type Stripe from 'stripe';
import { HttpError, handler, json, requireEnv } from './_lib/env';
import { asService } from './_lib/db';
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

  const outcome = await asService(async (db) => {
    const existing = await db.query('select id from public.payments where stripe_session_id = $1', [session.id]);
    if (existing.rows[0]) return { received: true, duplicate: true };

    const r = await db.query('select id, balance_cents, status from public.invoices where id = $1', [invoiceId]);
    const inv = r.rows[0] as { id: string; balance_cents: string | number; status: string } | undefined;
    if (!inv) return { received: true, ignored: 'invoice not found' };

    const paid = session.amount_total ?? 0;
    // Never record more than the balance (e.g. if a manual payment landed meanwhile).
    const amount = Math.min(paid, Number(inv.balance_cents));
    if (amount <= 0 || inv.status === 'void') {
      console.warn(`Stripe payment ${session.id} for invoice ${invoiceId} could not be applied (balance ${inv.balance_cents}, status ${inv.status}). Refund it from the Stripe dashboard if needed.`);
      return { received: true, unapplied: true };
    }

    const paymentIntent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
    try {
      await db.query(
        `insert into public.payments (invoice_id, payment_date, amount_cents, method, reference, notes, stripe_session_id)
         values ($1, $2, $3, 'credit_card', $4, $5, $6)`,
        [
          inv.id,
          new Date((event.created ?? Date.now() / 1000) * 1000).toISOString().slice(0, 10),
          amount,
          paymentIntent ?? session.id,
          amount < paid ? `Paid online via Stripe (${paid - amount} cents over balance not applied)` : 'Paid online via Stripe',
          session.id,
        ],
      );
    } catch (e) {
      if ((e as { code?: string }).code === '23505') return { received: true, duplicate: true };
      throw e; // 500 -> Stripe retries
    }
    return { received: true, recorded: amount };
  });
  return json(200, outcome);
});
