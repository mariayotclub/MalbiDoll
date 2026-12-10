export function quantidades(itens) {
  const mapa = new Map();
  for (const i of itens) {
    const id = Number(i.id), n = Number(i.quantidade ?? i.qtd);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(n) || n <= 0 || n > 9900) throw new Error('Quantidade inválida.');
    mapa.set(id, (mapa.get(id) || 0) + n);
  }
  return [...mapa].sort((a,b)=>a[0]-b[0]);
}
export function disponiveis(itens, produtos) {
  const mapa = new Map(produtos.map(p=>[Number(p.id),Number(p.estoque)]));
  return quantidades(itens).every(([id,n])=> (mapa.get(id) ?? 0) >= n);
}
export async function movimentarEstoque(c, itens, tipo, pedidoId) {
  const sql = {
    reserva: 'UPDATE bonecas_np SET estoque=estoque-$2, estoque_reservado=estoque_reservado+$2 WHERE id=$1 AND ativo AND estoque >= $2 RETURNING id',
    venda: 'UPDATE bonecas_np SET estoque_reservado=estoque_reservado-$2 WHERE id=$1 AND estoque_reservado >= $2 RETURNING id',
    cancelamento: 'UPDATE bonecas_np SET estoque=estoque+$2 WHERE id=$1 RETURNING id',
    liberacao: 'UPDATE bonecas_np SET estoque=estoque+$2, estoque_reservado=estoque_reservado-$2 WHERE id=$1 AND estoque_reservado >= $2 RETURNING id'
  }[tipo];
  if (!sql) throw new Error('Movimentação inválida.');
  await c.query("SELECT set_config('malbidoll.movimento_estoque',$1,true), set_config('malbidoll.pedido_estoque',$2,true)",[tipo,String(pedidoId)]);
  for (const [id,n] of quantidades(itens)) {
    const r=await c.query(sql,[id,n]);
    if(!r.rowCount) {
      if(tipo==='cancelamento') continue;
      if(tipo==='reserva') throw Object.assign(new Error('Estoque insuficiente para uma das bonecas.'),{publico:true,code:409});
      throw new Error('Reserva inconsistente: verifique o estoque antes de conciliar.');
    }
  }
}
