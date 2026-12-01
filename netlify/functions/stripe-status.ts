import { env, handler, json } from './_lib/env';

/** GET: whether Stripe keys are configured on the server (never returns the keys). */
export default handler(async () => {
  const key = env('STRIPE_SECRET_KEY');
  const configured = Boolean(key && env('STRIPE_WEBHOOK_SECRET'));
  return json(200, { configured, mode: key ? (key.startsWith('sk_live') || key.startsWith('rk_live') ? 'live' : 'test') : null });
});
