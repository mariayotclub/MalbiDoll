import { Router } from 'express';
import crypto from 'node:crypto';
import pool from '../config/database.js';
import { exigirLogin, exigirAdmin, csrf } from '../middlewares/acesso.js';
import { ambiente, configurado, mp, assinaturaValida, conferirConta, problemasConfiguracao } from '../services/mercadoPagoService.js';
import { transacao, erroCliente, atualizarPagamento, sincronizar, cancelarPedido } from '../services/pagamentoService.js';
const router = Router();
export const webhookRouter = Router();
webhookRouter.post('/webhooks/mercadopago', async (req,res) => {
  console.log('[Webhook] Requisição recebida');
  console.log('[Webhook] Configurado:', configurado());
  console.log('[Webhook] Problemas:', problemasConfiguracao());
  if (!configurado()) {
    console.error(problemasConfiguracao());
    return res.sendStatus(503);
  }
  const id = req.query['data.id'];
  if (typeof id !== 'string' || !assinaturaValida({id, signature:req.get('x-signature'),requestId:req.get('x-request-id')})) return res.sendStatus(401);
  if ((req.query.type || req.body?.type) !== 'payment') return res.sendStatus(200);
  try { await atualizarPagamento(await mp('/v1/payments/'+id)); return res.sendStatus(200); }
  catch(e) { console.error('Falha Webhook Mercado Pago:',e.message); return res.sendStatus(503); }
});
async function pedidoCliente(req) {
  return (await pool.query('SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2',[req.params.numero,req.usuario.id])).rows[0];
}
const ultima = async id => (await pool.query('SELECT * FROM pagamentos WHERE pedido_id=$1 ORDER BY criado_em DESC LIMIT 1',[id])).rows[0];
const erro = (res,e) => res.status(e.publico?e.code:503).json({erro:e.publico?e.message:'Não foi possível confirmar a operação. Consulte o status antes de tentar novamente.'});
router.get('/pedidos/:numero/pagar',exigirLogin,async(req,res,next)=>{
  try {
    const p = await pedidoCliente(req); if(!p) return res.sendStatus(404);
    if (p.pagamento_ambiente==='legado' || p.producao_status==='cancelado') return res.redirect('/pedidos/'+encodeURIComponent(p.numero));
    const t=await ultima(p.id);
    res.render('user/pagarPedido',{pedido:p,tentativa:t||null,disponivel:configurado()&&p.pagamento_ambiente===ambiente(),publicKey:process.env.MP_PUBLIC_KEY||''});
  } catch(e){next(e);}
});
router.post('/pedidos/:numero/pagar',exigirLogin,csrf,async(req,res)=>{
  try {
    if(!configurado()) throw erroCliente('Pagamento indisponível.',503);
    const f=req.body;
    const method=String(f.payment_method_id||'');
    if(!/^[a-z0-9_]{1,40}$/.test(method)) throw erroCliente('Meio de pagamento inválido.',400);
    const pix=method==='pix', boleto=method==='bolbradesco';
    const email=String(f.payer?.email||'').trim();
    const installments=Number(f.installments||1);
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254) throw erroCliente('E-mail inválido.',400);
    if(!pix&&!boleto&&(typeof f.token!=='string'||f.token.length>256||!f.token||!Number.isInteger(installments)||installments<1||installments>12)) throw erroCliente('Dados de pagamento inválidos.',400);
    const doc=f.payer?.identification;
    if (doc && (!['CPF','CNPJ'].includes(doc.type)||!/^\d{11}$|^\d{14}$/.test(String(doc.number)))) throw erroCliente('Documento inválido.',400);
    await conferirConta();
    const {p,t}=await transacao(async c=>{
      const p=(await c.query('SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2 FOR UPDATE',[req.params.numero,req.usuario.id])).rows[0];
      if(!p) throw erroCliente('Pedido não encontrado.',404);
      if(p.pagamento_ambiente!==ambiente()||p.producao_status==='cancelado'||!['aguardando','recusado','cancelado','expirado'].includes(p.pagamento_status)) throw erroCliente('Pedido não disponível para nova cobrança.');
      if((await c.query("SELECT 1 FROM pagamentos WHERE pedido_id=$1 AND status NOT IN ('recusado','cancelado','expirado')",[p.id])).rowCount) throw erroCliente('Já existe uma tentativa em andamento. Atualize o status.');
      const t=(await c.query('INSERT INTO pagamentos(id,pedido_id,ambiente,valor) VALUES($1,$2,$3,$4) RETURNING *',[crypto.randomUUID(),p.id,ambiente(),p.total])).rows[0];
      await c.query("UPDATE pedidos SET pagamento_status='pendente' WHERE id=$1",[p.id]);
      await c.query("INSERT INTO pagamento_historico(pedido_id,pagamento_id,status_anterior,status_novo,valor,observacao) VALUES($1,$2,$3,'pendente',$4,'Tentativa de pagamento criada')",[p.id,t.id,p.pagamento_status,p.total]);
      return {p,t};
    });
    const payer={email,...(doc?{identification:{type:doc.type,number:String(doc.number)}}:{})};
    if(boleto){const a=p.endereco; const nomes=p.cliente_nome.split(' ');Object.assign(payer,{first_name:nomes[0],last_name:nomes.slice(1).join(' '),address:{zip_code:a.cep.replace(/\D/g,''),street_name:a.logradouro,street_number:a.numero,neighborhood:a.bairro,city:a.cidade,federal_unit:a.estado}});}
    const body={transaction_amount:Number(p.total),description:'Malbi Doll - '+p.numero,payment_method_id:method,payer,external_reference:t.id,notification_url:process.env.APP_URL.replace(/\/$/,'')+'/webhooks/mercadopago?source_news=webhooks', ...(!pix&&!boleto?{token:f.token,installments,...(f.issuer_id?{issuer_id:String(f.issuer_id)}:{})}:{}),...(pix?{date_of_expiration:new Date(Date.now()+30*60*1000).toISOString()}: {})};
    let r;
    try {
      r=await mp('/v1/payments',{method:'POST',key:t.id,body});
      await atualizarPagamento(r);
      res.json({ok:true});
    } catch(e) {
      if (!r && [400,422].includes(e.httpStatus)) {
        await transacao(async c=>{
          await c.query('SELECT id FROM pedidos WHERE id=$1 FOR UPDATE',[p.id]);
          const q=await c.query("UPDATE pagamentos SET status='recusado',status_gateway='http_rejeitado',atualizado_em=now() WHERE id=$1 AND gateway_id IS NULL AND status='criando' RETURNING id",[t.id]);
          if(q.rowCount){await c.query("UPDATE pedidos SET pagamento_status='recusado' WHERE id=$1",[p.id]);await c.query("INSERT INTO pagamento_historico(pedido_id,pagamento_id,status_anterior,status_novo,valor,observacao) VALUES($1,$2,'pendente','recusado',$3,'Gateway rejeitou a requisição')",[p.id,t.id,p.total]);}
        });
        return res.status(400).json({erro:'O Mercado Pago rejeitou os dados. Revise o formulário ou escolha outro meio.'});
      }
      // Erro de comunicação: nunca criar outra cobrança até reconciliar a referência.
      console.error('Tentativa de pagamento não confirmada:',t.id,e.message);
      res.status(503).json({erro:'Resultado ainda não confirmado. Atualize o status desta tentativa antes de pagar novamente.'});
    }
  } catch(e){erro(res,e);}
});
router.post('/pedidos/:numero/sincronizar-pagamento',exigirLogin,csrf,async(req,res)=>{
  try {
    const p=await pedidoCliente(req); if(!p)return res.sendStatus(404);
    const t=await ultima(p.id); if(t)await sincronizar(t);
    res.redirect('/pedidos/'+encodeURIComponent(p.numero)+'/pagar');
  }catch(e){erro(res,e);}
});
router.post('/pedidos/:numero/cancelar-pagamento',exigirLogin,csrf,async(req,res)=>{
  try {
    const p=await pedidoCliente(req);
    if(!p) return res.sendStatus(404);
    await cancelarPedido(p.id,req.usuario.id);
    res.redirect('/pedidos/'+encodeURIComponent(req.params.numero));
  }catch(e){erro(res,e);}
});
router.post('/admin/pagamentos/:id/sincronizar',exigirAdmin,csrf,async(req,res)=>{
  try {const t=(await pool.query('SELECT * FROM pagamentos WHERE id::text=$1',[req.params.id])).rows[0]; if(!t)return res.sendStatus(404);await sincronizar(t);res.redirect('/admin/pagamentos?aba=transacoes');}catch(e){erro(res,e);}
});
export default router;
