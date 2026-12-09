// A liberação depende tanto da situação atual quanto do histórico operacional.
export function podeEditarPedido(p) {
  return p.producao_status==='aguardando' && Number(p.etapa_producao)===0 && !p.edicao_bloqueada && ['aguardando','recusado','expirado','cancelado','pago','aprovado'].includes(p.pagamento_status) && p.pagamento_ambiente!=='legado';
}
export function diferencasEstoque(antes,depois) {
 const mapa=new Map();
 for(const [itens,sinal] of [[antes,-1],[depois,1]])for(const i of itens)mapa.set(Number(i.id),(mapa.get(Number(i.id))||0)+sinal*Number(i.quantidade||1));
 return [...mapa].filter(([,n])=>n!==0).sort((a,b)=>a[0]-b[0]);
}
