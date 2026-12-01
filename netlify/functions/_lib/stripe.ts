import Stripe from 'stripe';
import { requireEnv } from './env';

let instance: Stripe | null = null;

export function stripe(): Stripe {
  instance ??= new Stripe(requireEnv('STRIPE_SECRET_KEY'));
  return instance;
}
