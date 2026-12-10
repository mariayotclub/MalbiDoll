import pool from '../config/database.js';
import { stripeTeste, urlAplicacao } from '../config/stripe.js';
import { transacao, erroCliente, mensagemReembolso } from './pagamentoService.js';
import { podeCancelarPedido } from './edicaoPedidoService.js';
import { movimentarEstoque } from './estoqueService.js';

export const centavos = valor => Math.round(Number(valor) * 100);
export const pendenteStripe = p => p.pagamento_ambiente === 'teste' && !!p.stripe_expira_em && ['aguardando','pendente'].includes(p.pagamento_status);
const prontas = p => p.itens.filter(i => (i.tipo || p.tipo) === 'np');
const objetoId = obj => typeof obj === 'string' ? obj : obj?.id;
const idValido = id => typeof id === 'string' && /^\d+$/.test(id);

export function linhasStripe(p) {
  const linha = (nome, valor, quantidade=1) => ({ price_data: { currency:'brl', product_data:{name:String(nome).slice(0,200)}, unit_amount:valor }, quantity:quantidade });
  const itens = p.itens.map(i => {
    const qtd = Number(i.quantidade || 1), total = centavos(i.preco), unitario = centavos(i.preco_unitario ?? Number(i.preco)/qtd);
    if (!Number.isSafeInteger(qtd) || qtd<1 || !Number.isSafeInteger(total) || total<0) throw erroCliente('Valor de produto inválido.');
    return unitario*qtd===total ? linha(i.nome,unitario,qtd) : linha(`${i.nome} (${qtd} un.)`,total);
  });
  const soma = itens.reduce((s,i)=>s+i.price_data.unit_amount*i.quantity,0), frete=centavos(p.valor_frete);
  if (!Number.isSafeInteger(frete) || frete<0 || soma+frete!==centavos(p.total) || soma+frete<50 || soma+frete>99999999) throw erroCliente('Total inválido para pagamento.');
  const produtos = itens.length>99 ? [linha(`Produtos do pedido ${p.numero}`,soma)] : itens;
  return [...produtos, ...(frete ? [linha('Frete',frete)] : [])];
}

export async function reservarPedido(c,id,itens,tipo,selecao) {
  const produtos=prontas({itens,tipo});
  if(produtos.length) await movimentarEstoque(c,produtos,'reserva',id);
  await c.query("UPDATE pedidos SET estoque_reservado=$2,stripe_carrinho=$3,stripe_expira_em=date_trunc('second',now())+interval '2 hours' WHERE id=$1",[id,!!produtos.length,JSON.stringify(selecao||[])]);
  await c.query("INSERT INTO pagamento_historico(pedido_id,status_anterior,status_novo,valor,observacao) SELECT id,'aguardando','aguardando',total,'Sessão de pagamento Stripe pendente' FROM pedidos WHERE id=$1",[id]);
}

async function pedidoBloqueado(c,id) {
  const inicial=(await c.query('SELECT usuario_id FROM pedidos WHERE id=$1',[id])).rows[0];
  if(inicial?.usuario_id) await c.query('SELECT id FROM usuarios WHERE id=$1 FOR UPDATE',[inicial.usuario_id]);
  return (await c.query('SELECT * FROM pedidos WHERE id=$1 FOR UPDATE',[id])).rows[0];
}

async function consumirSelecao(c,p) {
  if(!p.usuario_id) return;
  for(const {chave,qtd} of p.stripe_carrinho||[]) {
    const np=chave.startsWith('np_'), tabela=np?'carrinho_itens':'carrinho_personalizacoes', coluna=np?'boneca_id':'id', id=Number(chave.split('_')[1]);
    await c.query(`DELETE FROM ${tabela} WHERE usuario_id=$1 AND ${coluna}=$2 AND quantidade<=$3`,[p.usuario_id,id,qtd]);
    await c.query(`UPDATE ${tabela} SET quantidade=quantidade-$3 WHERE usuario_id=$1 AND ${coluna}=$2 AND quantidade>$3`,[p.usuario_id,id,qtd]);
  }
}

export function validarSessao(p,s) {
  if(s.livemode!==false || s.mode!=='payment' || s.currency!=='brl' || s.amount_total!==centavos(p.total) || s.metadata?.pedido_id!==String(p.id) || s.metadata?.checkout_chave!==String(p.checkout_chave) || s.client_reference_id!==String(p.numero) || (p.stripe_session_id && p.stripe_session_id!==s.id)) throw new Error('Sessão Stripe incompatível com o pedido.');
}

export async function aplicarSessao(c,p,s) {
  validarSessao(p,s);
  if(!pendenteStripe(p)) return;
  await c.query('UPDATE pedidos SET stripe_session_id=$2,stripe_payment_intent_id=COALESCE($3,stripe_payment_intent_id) WHERE id=$1',[p.id,s.id,objetoId(s.payment_intent)||null]);
  if(s.status==='complete' && s.payment_status==='paid') {
    if(!objetoId(s.payment_intent)) throw new Error('Pagamento Stripe sem identificador.');
    if(prontas(p).length && !p.estoque_reservado) throw new Error('Pedido sem reserva de estoque.');
    if(p.estoque_reservado) await movimentarEstoque(c,prontas(p),'venda',p.id);
    await consumirSelecao(c,p);
    await c.query("UPDATE pedidos SET pagamento_status='pago',pago_em=now(),estoque_reservado=false WHERE id=$1",[p.id]);
    await c.query("INSERT INTO pagamento_historico(pedido_id,status_anterior,status_novo,valor,observacao) VALUES($1,$2,'pago',$3,'Pagamento de teste confirmado pela Stripe')",[p.id,p.pagamento_status,p.total]);
  } else if(s.status==='expired' && s.payment_status==='unpaid') await liberarPedido(c,p);
}

async function liberarPedido(c,p) {
  if(!pendenteStripe(p)) return;
  if(p.estoque_reservado) await movimentarEstoque(c,prontas(p),'liberacao',p.id);
  await c.query("UPDATE pedidos SET pagamento_status='expirado',producao_status='cancelado',estoque_reservado=false,edicao_bloqueada=true WHERE id=$1",[p.id]);
  await c.query("INSERT INTO pagamento_historico(pedido_id,status_anterior,status_novo,valor,observacao) VALUES($1,$2,'expirado',$3,'Sessão Stripe encerrada sem pagamento')",[p.id,p.pagamento_status,p.total]);
}

async function localizarSessao(p) {
  const stripe=stripeTeste();
  if(p.stripe_session_id) return stripe.checkout.sessions.retrieve(p.stripe_session_id);
  const inicio=Math.floor(new Date(p.criado_em).getTime()/1000)-60;
  const fim=Math.floor(new Date(p.stripe_expira_em).getTime()/1000)+60;
  for await(const s of stripe.checkout.sessions.list({created:{gte:inicio,lte:fim},limit:100})) {
    if(s.metadata?.pedido_id===String(p.id) && s.metadata?.checkout_chave===String(p.checkout_chave)) return s;
  }
  return null;
}

export async function sincronizarPedido(p) {
  if(!pendenteStripe(p)) return p;
  const s=await localizarSessao(p);
  await transacao(async c=>{
    const atual=await pedidoBloqueado(c,p.id);
    if(!atual || !pendenteStripe(atual)) return;
    if(s) await aplicarSessao(c,atual,s);
    else if(!atual.stripe_session_id && Date.now()>new Date(atual.stripe_expira_em).getTime()+60000) await liberarPedido(c,atual);
  });
  return (await pool.query('SELECT * FROM pedidos WHERE id=$1',[p.id])).rows[0];
}

async function obterSessaoParaAbrir(p) {
  const stripe=stripeTeste(), expira=Math.floor(new Date(p.stripe_expira_em).getTime()/1000);
  if(p.stripe_session_id || expira-Math.floor(Date.now()/1000)<1860) return localizarSessao(p);
  const base=urlAplicacao(), numero=encodeURIComponent(p.numero), metadata={pedido_id:String(p.id),checkout_chave:String(p.checkout_chave)};
  return stripe.checkout.sessions.create({mode:'payment',allowed_payment_method_types:['card'],payment_method_options:{card:{request_three_d_secure:'challenge'}},locale:'pt-BR',line_items:linhasStripe(p),client_reference_id:p.numero,metadata,payment_intent_data:{metadata},customer_email:p.cliente_email,expires_at:expira,success_url:`${base}/compra/confirmacao?numero=${numero}&session_id={CHECKOUT_SESSION_ID}`,cancel_url:`${base}/compra/confirmacao?numero=${numero}`},{idempotencyKey:`malbi-checkout-v2-${p.checkout_chave}`});
}

export async function abrirSessao(p) {
  return transacao(async c=>{
    const atual=await pedidoBloqueado(c,p.id);
    if(!atual || !pendenteStripe(atual)) return null;
    const s=await obterSessaoParaAbrir(atual);
    if(!s) {
      if(Date.now()>new Date(atual.stripe_expira_em).getTime()+60000) await liberarPedido(c,atual);
      return null;
    }
    await aplicarSessao(c,atual,s);
    return s.status==='open' ? s.url : null;
  });
}

export async function cancelarPedidoCliente(id,usuarioId) {
  const resultado=await transacao(async c=>{
    let p=await pedidoBloqueado(c,id);
    if(!p || String(p.usuario_id)!==String(usuarioId)) throw erroCliente('Pedido não encontrado.',404);
    if(p.producao_status==='cancelado') return {};
    if(!podeCancelarPedido(p)) throw erroCliente('O pedido não pode mais ser cancelado.');
    const anterior=(await c.query('SELECT * FROM solicitacoes_reembolso WHERE pedido_id=$1 FOR UPDATE',[id])).rows[0];
    if(anterior && !['cancelado','recusado','pendente'].includes(anterior.status)) throw erroCliente('Já existe uma solicitação de reembolso para este pedido.');
    if(pendenteStripe(p)) {
      const stripe=stripeTeste();
      let s=await localizarSessao(p);
      if(!s && !p.stripe_session_id && Date.now()+1860000<new Date(p.stripe_expira_em).getTime()) s=await obterSessaoParaAbrir(p);
      if(s) {
        validarSessao(p,s);
        if(s.status==='open') {
          try { s=await stripe.checkout.sessions.expire(s.id); }
          catch(e) { s=await stripe.checkout.sessions.retrieve(s.id); if(s.status==='open') throw e; }
        }
        if(s.status==='complete' && s.payment_status==='paid') {
          await aplicarSessao(c,p,s);
          p=(await c.query('SELECT * FROM pedidos WHERE id=$1',[id])).rows[0];
        } else if(s.status!=='expired' || s.payment_status!=='unpaid') throw erroCliente('O pagamento está sendo confirmado. Tente novamente em instantes.');
        else await c.query('UPDATE pedidos SET stripe_session_id=$2,stripe_payment_intent_id=COALESCE($3,stripe_payment_intent_id) WHERE id=$1',[id,s.id,objetoId(s.payment_intent)||null]);
      } else if(p.stripe_session_id) throw erroCliente('Não foi possível verificar o pagamento.');
    }
    const pago=['pago','aprovado'].includes(p.pagamento_status);
    const stripe=p.pagamento_ambiente==='teste' && !!p.stripe_expira_em;
    if(pago && stripe && !p.stripe_payment_intent_id) throw erroCliente('Não foi possível localizar o pagamento para reembolso.');
    const produtos=prontas(p);
    if(produtos.length && (pago || p.estoque_reservado)) await movimentarEstoque(c,produtos,pago?'cancelamento':'liberacao',id);
    await c.query("UPDATE pedidos SET producao_status='cancelado',edicao_bloqueada=true,estoque_reservado=false,pagamento_status=$2 WHERE id=$1",[id,pago?(stripe?p.pagamento_status:'reembolsado'):'cancelado']);
    if(!pago || !stripe) await c.query('INSERT INTO pagamento_historico(pedido_id,status_anterior,status_novo,valor,observacao) VALUES($1,$2,$3,$4,$5)',[id,p.pagamento_status,pago?'reembolsado':'cancelado',p.total,pago?'Reembolso por cancelamento do pedido':'Cancelamento solicitado pelo cliente']);
    if(!pago) return {};
    const status=stripe?'processando':'concluido';
    const r=(await c.query(`INSERT INTO solicitacoes_reembolso(pedido_id,usuario_id,motivo,detalhes,status,analisado_em) VALUES($1,$2,'Cancelamento do pedido','',$3,now()) ON CONFLICT(pedido_id) DO UPDATE SET motivo=EXCLUDED.motivo,detalhes='',status=EXCLUDED.status,analisado_em=now(),criado_em=now(),stripe_refund_id=NULL,stripe_admin_id=NULL RETURNING id`,[id,usuarioId,status])).rows[0];
    if(stripe) await c.query('INSERT INTO pagamento_historico(pedido_id,status_anterior,status_novo,valor,observacao) VALUES($1,$2,$2,$3,$4)',[id,p.pagamento_status,p.total,'Pedido cancelado; reembolso solicitado']);
    return {reembolso:stripe?r.id:null};
  });
  if(resultado.reembolso) {
    try { await iniciarReembolsoStripe(resultado.reembolso,null); }
    catch(e) { console.error('Stripe reembolso',resultado.reembolso,e.code||e.type||e.name); }
  }
}

export async function aplicarReembolso(c,r) {
  const id=r.metadata?.solicitacao_id;
  if(!idValido(id)) return;
  const inicial=(await c.query('SELECT pedido_id FROM solicitacoes_reembolso WHERE id=$1',[id])).rows[0];
  if(!inicial) return;
  const p=await pedidoBloqueado(c,inicial.pedido_id);
  const s=(await c.query('SELECT * FROM solicitacoes_reembolso WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(!p || !s || p.pagamento_ambiente!=='teste' || !p.stripe_expira_em || !['processando','falha'].includes(s.status)) return;
  if(r.metadata?.pedido_id!==String(p.id) || objetoId(r.payment_intent)!==p.stripe_payment_intent_id || r.amount!==centavos(p.total) || r.currency!=='brl' || (s.stripe_refund_id && s.stripe_refund_id!==r.id)) throw new Error('Reembolso Stripe incompatível.');
  const status=r.status==='succeeded'?'concluido':['failed','canceled'].includes(r.status)?'falha':'processando';
  await c.query('UPDATE solicitacoes_reembolso SET status=$2,stripe_refund_id=$3 WHERE id=$1',[id,status,r.id]);
  if(status==='concluido') {
    await c.query("UPDATE pedidos SET pagamento_status='reembolsado' WHERE id=$1",[p.id]);
    await c.query("INSERT INTO pagamento_historico(pedido_id,status_anterior,status_novo,valor,administrador_id,observacao) VALUES($1,$2,'reembolsado',$3,$4,'Reembolso de teste confirmado pela Stripe')",[p.id,p.pagamento_status,p.total,s.stripe_admin_id]);
    await mensagemReembolso(c,id,'O reembolso foi confirmado pela Stripe.');
  } else if(status==='falha' && s.status!=='falha') await mensagemReembolso(c,id,'A Stripe informou uma falha no reembolso. Nossa equipe verificará o resultado.');
}

export async function iniciarReembolsoStripe(id,admin) {
  const dados=await transacao(async c=>{
    const inicial=(await c.query('SELECT pedido_id FROM solicitacoes_reembolso WHERE id=$1',[id])).rows[0];
    if(!inicial) throw erroCliente('Solicitação não disponível.');
    const p=await pedidoBloqueado(c,inicial.pedido_id);
    const s=(await c.query('SELECT * FROM solicitacoes_reembolso WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!p || !s || p.pagamento_ambiente!=='teste' || !p.stripe_expira_em || !['pago','aprovado'].includes(p.pagamento_status) || !p.stripe_payment_intent_id || !['pendente','processando','falha'].includes(s.status)) throw erroCliente('Solicitação não disponível.');
    if(s.status==='pendente') {
      await c.query("UPDATE solicitacoes_reembolso SET status='processando',analisado_em=now(),stripe_admin_id=$2 WHERE id=$1",[id,admin]);
      await mensagemReembolso(c,id,'Sua solicitação foi aprovada. Aguardando confirmação do reembolso pela Stripe.');
    }
    return {p,s};
  });
  const {p,s}=dados, stripe=stripeTeste();
  let r;
  if(s.stripe_refund_id) r=await stripe.refunds.retrieve(s.stripe_refund_id);
  else {
    for await(const existente of stripe.refunds.list({payment_intent:p.stripe_payment_intent_id,limit:100})) {if(existente.metadata?.solicitacao_id===String(id)){r=existente;break;}}
    if(!r) {
      if(s.status!=='pendente' && Date.now()-new Date(s.analisado_em).getTime()>23*3600000) throw erroCliente('Confira o reembolso no painel Stripe antes de uma nova tentativa.');
      r=await stripe.refunds.create({payment_intent:p.stripe_payment_intent_id,amount:centavos(p.total),metadata:{solicitacao_id:String(id),pedido_id:String(p.id)}},{idempotencyKey:`malbi-refund-${p.checkout_chave}-${id}`});
    }
  }
  await transacao(c=>aplicarReembolso(c,r));
}

export async function processarEventoStripe(evento) {
  if(evento.livemode!==false) throw new Error('Evento não pertence ao ambiente de testes.');
  const obj=evento.data.object;
  const sessao=['checkout.session.completed','checkout.session.expired','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed'].includes(evento.type);
  const reembolso=['refund.created','refund.updated','refund.failed'].includes(evento.type);
  if(!sessao && !reembolso && evento.type!=='payment_intent.payment_failed') return;
  const atual=sessao && idValido(obj.metadata?.pedido_id) ? await stripeTeste().checkout.sessions.retrieve(obj.id) : reembolso && idValido(obj.metadata?.solicitacao_id) ? await stripeTeste().refunds.retrieve(obj.id) : obj;
  await transacao(async c=>{
    const registro=await c.query('INSERT INTO stripe_eventos(id,tipo) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id',[evento.id,evento.type]);
    if(!registro.rowCount) return;
    if(sessao && idValido(atual.metadata?.pedido_id)) {
      const p=await pedidoBloqueado(c,atual.metadata.pedido_id);
      if(p?.pagamento_ambiente==='teste' && p.stripe_expira_em && String(p.checkout_chave)===atual.metadata.checkout_chave) await aplicarSessao(c,p,atual);
    } else if(reembolso) await aplicarReembolso(c,atual);
    else if(evento.type==='payment_intent.payment_failed' && idValido(obj.metadata?.pedido_id)) {
      const p=await pedidoBloqueado(c,obj.metadata.pedido_id);
      if(p && pendenteStripe(p) && String(p.checkout_chave)===obj.metadata.checkout_chave) await c.query("INSERT INTO pagamento_historico(pedido_id,status_anterior,status_novo,valor,observacao) VALUES($1,$2,$2,$3,'Tentativa de cartão recusada pela Stripe; sessão ainda disponível')",[p.id,p.pagamento_status,p.total]);
    }
  });
}

export function iniciarConciliacaoStripe() {
  let executando=false;
  const timer=setInterval(async()=>{
    if(executando) return;
    executando=true;
    try {
      const {rows}=await pool.query("SELECT * FROM pedidos WHERE pagamento_ambiente='teste' AND stripe_expira_em IS NOT NULL AND pagamento_status IN ('aguardando','pendente') AND (stripe_session_id IS NOT NULL OR stripe_expira_em<now()) ORDER BY criado_em LIMIT 100");
      for(const p of rows) {try{await sincronizarPedido(p);}catch(e){console.error('Stripe: conciliação de pedido',p.id,e.code||e.type||e.name);}}
      const reembolsos=(await pool.query("SELECT id,stripe_admin_id FROM solicitacoes_reembolso WHERE status='processando' AND (stripe_refund_id IS NOT NULL OR analisado_em>now()-interval '23 hours') ORDER BY id LIMIT 100")).rows;
      for(const r of reembolsos){try{await iniciarReembolsoStripe(r.id,r.stripe_admin_id);}catch(e){console.error('Stripe: conciliação de reembolso',r.id,e.code||e.type||e.name);}}
    } catch(e){console.error('Stripe: conciliação',e.code||e.name);} finally{executando=false;}
  },60000);
  timer.unref();
}
