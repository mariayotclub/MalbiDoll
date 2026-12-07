import { movimentarEstoque } from './estoqueService.js';
import pool from '../config/database.js';
import crypto from 'node:crypto';
import { ambiente, mp, conferirPagamento, statusInterno, centavos } from './mercadoPagoService.js';
export async function transacao(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch(e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}
export const erroCliente = (msg, code = 409) => Object.assign(new Error(msg), {publico: true, code});
export async function reservarEstoque(c, itens, pedidoId) { return movimentarEstoque(c,itens,'reserva',pedidoId); }
export async function atualizarPagamento(p) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(p.external_reference))) return false;
  return transacao(async c => {
    const t0 = (await c.query('SELECT * FROM pagamentos WHERE id=$1',[p.external_reference])).rows[0];
    if (!t0) return false;
    const pedido = (await c.query('SELECT * FROM pedidos WHERE id=$1 FOR UPDATE',[t0.pedido_id])).rows[0];
    const t = (await c.query('SELECT * FROM pagamentos WHERE id=$1 FOR UPDATE',[t0.id])).rows[0];
    conferirPagamento(p,t,pedido);
    if (t.ambiente !== ambiente()) throw new Error('Ambiente incompatível.');
    const data = p.date_last_updated || p.date_created;
    if (t.gateway_atualizado_em && (!data || new Date(data) < t.gateway_atualizado_em)) return true;
    const status = statusInterno(p.status,p.status_detail);
    if (['reembolsado','contestacao'].includes(t.status) && status === 'pago' && t.gateway_atualizado_em && new Date(data) <= t.gateway_atualizado_em) return true;
    const taxa = Array.isArray(p.fee_details) && p.fee_details.length ? p.fee_details.reduce((a,b)=>a+Number(b.amount||0),0) : null;
    await c.query(`UPDATE pagamentos SET gateway_id=$2,status=$3,status_gateway=$4,metodo=$5,taxa=$6,valor_liquido=$7,atualizado_em=now(),aprovado_em=COALESCE($8,aprovado_em),gateway_atualizado_em=$9 WHERE id=$1`,[t.id,String(p.id),status,p.status,p.payment_method_id||null,taxa,p.transaction_details?.net_received_amount??null,p.date_approved||null,data||null]);
    // Uma notificação antiga de tentativa recusada não pode sobrescrever a nova tentativa.
    const outra = (await c.query("SELECT id FROM pagamentos WHERE pedido_id=$1 AND id<>$2 AND status NOT IN ('recusado','cancelado','expirado')",[pedido.id,t.id])).rowCount;
    if (outra || pedido.producao_status === 'cancelado') return true;
    // Um reembolso recebido antes da aprovação local libera a reserva ainda não utilizada.
    const concluirReserva = ['pago','reembolsado'].includes(status) || (status==='contestacao' && Boolean(p.date_approved));
    if (concluirReserva && pedido.estoque_reservado && pedido.tipo === 'np') await movimentarEstoque(c,pedido.itens,status==='reembolsado'?'liberacao':'venda',pedido.id);
    const metodo = p.payment_type_id === 'credit_card' ? 'cartao' : p.payment_method_id === 'pix' ? 'pix' : p.payment_type_id === 'ticket' ? 'boleto' : pedido.pagamento_metodo;
    await c.query(`UPDATE pedidos SET pagamento_status=$2,pagamento_metodo=$3,mercado_pago_pagamento_id=$4,pago_em=COALESCE($5,pago_em),estoque_reservado=CASE WHEN $6::boolean THEN false ELSE estoque_reservado END WHERE id=$1`,[pedido.id,status,metodo,String(p.id),p.date_approved||null,concluirReserva]);
    if (pedido.pagamento_status !== status) await c.query(`INSERT INTO pagamento_historico(pedido_id,pagamento_id,status_anterior,status_novo,valor,observacao) VALUES($1,$2,$3,$4,$5,'Mercado Pago: confirmação pela API')`,[pedido.id,t.id,pedido.pagamento_status,status,pedido.total]);
    if (status === 'reembolsado') {
      const r = await c.query("UPDATE reembolsos_financeiros SET status='concluido',concluido_em=now() WHERE pagamento_id=$1 AND status<>'concluido' RETURNING solicitacao_id",[t.id]);
      for (const s of r.rows) {
        await c.query("UPDATE solicitacoes_reembolso SET status='concluido' WHERE id=$1",[s.solicitacao_id]);
        await mensagemReembolso(c,s.solicitacao_id,'O Mercado Pago confirmou o reembolso integral do seu pedido. O prazo de crédito depende do meio de pagamento.');
      }
    }
    return true;
  });
}
export async function sincronizar(t) {
  if (t.ambiente !== ambiente()) throw erroCliente('Pagamento pertence a outro ambiente.');
  if (t.gateway_id) return atualizarPagamento(await mp('/v1/payments/'+encodeURIComponent(t.gateway_id)));
  const r = await mp('/v1/payments/search?external_reference='+encodeURIComponent(t.id));
  if (r.results?.length === 1) return atualizarPagamento(await mp('/v1/payments/'+encodeURIComponent(r.results[0].id)));
  if (r.results?.length > 1) throw new Error('Mais de uma transação para a tentativa.');
  return false; // Não liberar nova cobrança quando o resultado da anterior é desconhecido.
}
export async function mensagemReembolso(c,id,msg) {
  await c.query('INSERT INTO atendimento_mensagens(atendimento_id,autor_id,mensagem) SELECT id,NULL,$2 FROM atendimentos WHERE reembolso_id=$1',[id,msg]);
  await c.query('UPDATE atendimentos SET atualizado_em=now() WHERE reembolso_id=$1',[id]);
}
export async function reembolsar(id,admin) {
  const r = await transacao(async c => {
    const inicial = (await c.query('SELECT pedido_id FROM solicitacoes_reembolso WHERE id=$1',[id])).rows[0];
    if (!inicial) throw erroCliente('Solicitação não disponível.');
    const p = (await c.query('SELECT * FROM pedidos WHERE id=$1 FOR UPDATE',[inicial.pedido_id])).rows[0];
    const s = (await c.query('SELECT * FROM solicitacoes_reembolso WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if (!s || !['pendente','processando','falha'].includes(s.status)) throw erroCliente('Solicitação não disponível.');
    if (p.pagamento_ambiente !== ambiente() || !['pago','aprovado'].includes(p.pagamento_status)) throw erroCliente('Pagamento não elegível neste ambiente.');
    const t = (await c.query("SELECT * FROM pagamentos WHERE pedido_id=$1 AND status='pago'",[p.id])).rows[0];
    if (!t?.gateway_id) throw erroCliente('Transação original não encontrada.');
    let r = (await c.query('SELECT * FROM reembolsos_financeiros WHERE solicitacao_id=$1',[id])).rows[0];
    if (!r) {
      r = (await c.query('INSERT INTO reembolsos_financeiros(id,solicitacao_id,pagamento_id,administrador_id,valor) VALUES($1,$2,$3,$4,$5) RETURNING *',[crypto.randomUUID(),id,t.id,admin,p.total])).rows[0];
      await mensagemReembolso(c,id,'Sua solicitação foi aprovada. O reembolso está sendo processado pelo Mercado Pago.');
    }
    await c.query("UPDATE solicitacoes_reembolso SET status='processando',analisado_em=now() WHERE id=$1",[id]);
    return {...r, pagamento_gateway:t.gateway_id};
  });
  try {
    const resultado = await mp('/v1/payments/'+r.pagamento_gateway+'/refunds',{method:'POST',key:r.id,body:{amount:Number(r.valor)}});
    await pool.query('UPDATE reembolsos_financeiros SET gateway_id=$2 WHERE id=$1',[r.id,String(resultado.id)]);
    await atualizarPagamento(await mp('/v1/payments/'+r.pagamento_gateway));
  } catch(e) {
    // Resposta perdida também é possível: manter a mesma chave no próximo acionamento.
    await transacao(async c => {
      const q=await c.query("UPDATE reembolsos_financeiros SET status='falha' WHERE id=$1 AND status<>'concluido' RETURNING id",[r.id]);
      if(q.rowCount) await c.query("UPDATE solicitacoes_reembolso SET status='falha' WHERE id=$1 AND status<>'concluido'",[id]);
    });
    throw erroCliente('Não foi possível confirmar o reembolso. Sincronize a transação ou tente novamente com a mesma solicitação.');
  }
}

export async function cancelarPedido(id, usuario = null) {
  return transacao(async c=>{
    const p=(await c.query('SELECT * FROM pedidos WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!p || (usuario!==null && String(p.usuario_id)!==String(usuario)) || p.pagamento_ambiente!==ambiente() || p.producao_status!=='aguardando' || !['aguardando','recusado','cancelado','expirado'].includes(p.pagamento_status)) throw erroCliente('Não é possível cancelar enquanto há pagamento em andamento.');
    if((await c.query("SELECT 1 FROM pagamentos WHERE pedido_id=$1 AND status NOT IN ('recusado','cancelado','expirado')",[p.id])).rowCount) throw erroCliente('Existe uma cobrança em andamento.');
    if(p.estoque_reservado && p.tipo==='np') await movimentarEstoque(c,p.itens,'liberacao',p.id);
    await c.query("UPDATE pedidos SET estoque_reservado=false,pagamento_status='cancelado',producao_status='cancelado' WHERE id=$1",[p.id]);
    await c.query("INSERT INTO pagamento_historico(pedido_id,status_anterior,status_novo,valor,observacao) VALUES($1,$2,'cancelado',$3,$4)",[p.id,p.pagamento_status,p.total,usuario===null?'Reserva expirada':'Cancelado pelo cliente']);
  });
}
