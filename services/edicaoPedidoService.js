import { gruposPedido } from './fluxoPedidoService.js';

export function podeEditarPedido(p) {
  return p.producao_status==='aguardando' && Number(p.etapa_producao)===0 && !p.edicao_bloqueada && ['aguardando','recusado','expirado','cancelado','pago','aprovado'].includes(p.pagamento_status) && p.pagamento_ambiente!=='legado' && (p.pagamento_ambiente!=='teste' || ['pago','aprovado'].includes(p.pagamento_status));
}
export function diferencasEstoque(antes,depois) {
 const mapa=new Map();
 for(const [itens,sinal] of [[antes,-1],[depois,1]])for(const i of itens)mapa.set(Number(i.id),(mapa.get(Number(i.id))||0)+sinal*Number(i.quantidade||1));
 return [...mapa].filter(([,n])=>n!==0).sort((a,b)=>a[0]-b[0]);
}

export function podeCancelarPedido(p) {
  if (!p || ['nota_fiscal_emitida','enviado','entregue','cancelado'].includes(p.producao_status)) return false;
  if (p.pagamento_ambiente !== 'simulado' && !(p.pagamento_ambiente === 'teste' && p.stripe_expira_em)) return false;
  if (!['aguardando','pendente','pago','aprovado','recusado'].includes(p.pagamento_status)) return false;
  return !gruposPedido(p).some(g => g.etapa >= g.limite);
}
