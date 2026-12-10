import { Router, raw } from 'express';
import { stripeTeste } from '../config/stripe.js';
import { processarEventoStripe } from '../services/stripeService.js';
const router=Router();
router.post('/webhooks/stripe',raw({type:'application/json',limit:'1mb'}),async(req,res)=>{
  let evento;
  try { evento=stripeTeste().webhooks.constructEvent(req.body,req.get('stripe-signature'),process.env.STRIPE_WEBHOOK_SECRET); }
  catch { return res.sendStatus(400); }
  if(evento.livemode!==false) return res.sendStatus(400);
  try { await processarEventoStripe(evento); res.sendStatus(200); }
  catch(e) { console.error('Stripe webhook',evento.id,e.code||e.type||e.name);res.sendStatus(500); }
});
export default router;
