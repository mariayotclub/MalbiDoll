import { movimentarEstoque } from './estoqueService.js';
import pool from '../config/database.js';
import { mensagemReembolso } from './emailReembolsoService.js';
export { mensagemReembolso } from './emailReembolsoService.js';


export const ambiente = () => 'teste';
export const metodosSimulados = Object.freeze(['pix', 'cartao', 'boleto']);
export const metodoValido = metodo => metodosSimulados.includes(metodo);
export async function transacao(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch(e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}
export const erroCliente = (msg, code = 409) => Object.assign(new Error(msg), {publico: true, code});


export async function confirmarSimulacao(c, pedidoId, itens, tipo, total) {
  if (tipo === 'np' || tipo === 'misto') {
    const prontas = tipo === 'misto' ? itens.filter(i=>i.tipo==='np') : itens;
    await movimentarEstoque(c, prontas, 'reserva', pedidoId);
    await movimentarEstoque(c, prontas, 'venda', pedidoId);
  }
  await c.query("UPDATE pedidos SET pagamento_status='pago', pago_em=now(), estoque_reservado=false WHERE id=$1 AND pagamento_ambiente='simulado'", [pedidoId]);
  await c.query("INSERT INTO pagamento_historico(pedido_id,status_anterior,status_novo,valor,observacao) VALUES($1,'aguardando','pago',$2,'Pagamento simulado: nenhum valor foi cobrado')", [pedidoId,total]);
}

export async function reembolsar(id,admin) {
  const p=(await pool.query('SELECT p.pagamento_ambiente,p.stripe_expira_em FROM pedidos p JOIN solicitacoes_reembolso s ON s.pedido_id=p.id WHERE s.id=$1',[id])).rows[0];
  if(p?.pagamento_ambiente==='teste' && p.stripe_expira_em) return (await import('./stripeService.js')).iniciarReembolsoStripe(id,admin);
  return transacao(async c => {
    const inicial = (await c.query('SELECT pedido_id FROM solicitacoes_reembolso WHERE id=$1',[id])).rows[0];
    if (!inicial) throw erroCliente('Solicitação não disponível.');
    const p = (await c.query('SELECT * FROM pedidos WHERE id=$1 FOR UPDATE',[inicial.pedido_id])).rows[0];
    const s = (await c.query('SELECT * FROM solicitacoes_reembolso WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if (!p || !s || s.status !== 'pendente' || p.pagamento_ambiente !== 'simulado' || !['pago','aprovado'].includes(p.pagamento_status)) throw erroCliente('Solicitação não elegível para reembolso.');
    await c.query("UPDATE solicitacoes_reembolso SET status='concluido',analisado_em=now() WHERE id=$1",[id]);
    await c.query("UPDATE pedidos SET pagamento_status='reembolsado' WHERE id=$1",[p.id]);
    await c.query("INSERT INTO pagamento_historico(pedido_id,status_anterior,status_novo,valor,administrador_id,observacao) VALUES($1,$2,'reembolsado',$3,$4,'Reembolso simulado: nenhum valor foi estornado')",[p.id,p.pagamento_status,p.total,admin]);
    await mensagemReembolso(c,id,'Sua solicitação foi aprovada e encerrada.');
  });
}
