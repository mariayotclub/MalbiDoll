import { gruposPedido } from './fluxoPedidoService.js';
import { enfileirarEmailEntrega } from './emailEntregaService.js';

export function itensAvaliaveis(pedido) {
  if (pedido.producao_status !== 'entregue') return [];
  return gruposPedido(pedido).map(grupo => ({
    chave: grupo.chave,
    nome: grupo.nome,
    bonecaId: grupo.tipo === 'np' ? grupo.itens[0].id : null,
    quantidade: grupo.itens[0].quantidade || 1,
    grupo
  }));
}

export async function confirmarEntrega(c, { id, numero, usuarioId, origem }) {
  const resultado = await c.query(`UPDATE pedidos SET producao_status='entregue',
    etapa_producao=CASE WHEN tipo='personalizada' THEN 5 ELSE 4 END,
    entregue_em=NOW(), entrega_confirmada_por=$1
    WHERE producao_status='enviado' AND (($1='administrador' AND id=$2) OR
      ($1='cliente' AND numero=$3 AND usuario_id=$4) OR
      ($1='simulacao' AND (id=$2 OR numero=$3) AND pagamento_status IN ('pago','aprovado') AND pagamento_ambiente IN ('teste','simulado')))
    RETURNING id, numero, usuario_id`, [origem, id ?? null, numero ?? null, usuarioId ?? null]);
  const pedido = resultado.rows[0];
  if (!pedido) return null;
  await enfileirarEmailEntrega(c, pedido.id);
  return pedido;
}

export async function publicarAvaliacao(c, { numero, usuarioId, nome, chave, estrelas, comentario, foto }) {
  const { rows: [pedido] } = await c.query(`SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2 FOR UPDATE`, [numero, usuarioId]);
  if (!pedido) return 404;
  if (pedido.producao_status !== 'entregue') return 403;
  const item = itensAvaliaveis(pedido).find(i => i.chave === chave);
  if (!item) return 404;
  const resultado = await c.query(`INSERT INTO avaliacoes_np
    (boneca_id,nome,usuario_id,estrelas,comentario,foto,pedido_id,item_chave,produto_nome)
    VALUES ((SELECT id FROM bonecas_np WHERE id=$1),$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT (pedido_id,item_chave) DO NOTHING RETURNING id`,
    [item.bonecaId, nome.slice(0,80), usuarioId, estrelas, comentario, foto, pedido.id, item.chave, item.nome]);
  return resultado.rowCount ? 201 : 409;
}

export async function editarAvaliacao(c, { id, usuarioId, estrelas, comentario, foto, removerFoto }) {
  const { rows: [avaliacao] } = await c.query(`UPDATE avaliacoes_np
    SET estrelas=$3, comentario=$4,
      foto=CASE WHEN $5::bytea IS NOT NULL THEN $5::bytea WHEN $6::boolean THEN NULL ELSE foto END
    WHERE id=$1 AND usuario_id=$2
    RETURNING boneca_id, (SELECT numero FROM pedidos WHERE id=avaliacoes_np.pedido_id AND usuario_id=$2) AS pedido_numero`,
    [id, usuarioId, estrelas, comentario, foto, removerFoto]);
  return avaliacao || null;
}

export async function excluirAvaliacao(c, { id, usuarioId }) {
  const { rows: [avaliacao] } = await c.query(`DELETE FROM avaliacoes_np
    WHERE id=$1 AND usuario_id=$2
    RETURNING boneca_id, (SELECT numero FROM pedidos WHERE id=avaliacoes_np.pedido_id AND usuario_id=$2) AS pedido_numero`,
    [id, usuarioId]);
  return avaliacao || null;
}
