import 'dotenv/config';
import Stripe from 'stripe';

let cliente;
export function stripeTeste() {
  const chave = process.env.STRIPE_SECRET_KEY?.trim();
  if (!chave?.startsWith('sk_test_')) throw new Error('STRIPE_SECRET_KEY deve ser uma chave de teste.');
  if (!process.env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')) throw new Error('STRIPE_WEBHOOK_SECRET inválido.');
  return cliente ??= new Stripe(chave, { maxNetworkRetries: 2, timeout: 15000 });
}

export function urlAplicacao() {
  const url = new URL(process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('APP_URL inválida.');
  return url.origin;
}
