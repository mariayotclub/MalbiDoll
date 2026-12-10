
export const fluxos = Object.freeze({
  np: ['aguardando','em_separacao','nota_fiscal_emitida','enviado','entregue'],
  personalizada: ['aguardando','em_analise','em_producao','nota_fiscal_emitida','enviado','entregue'],
  misto: ['aguardando','em_preparacao','nota_fiscal_emitida','enviado','entregue']
});
export const rotulos = Object.freeze({aguardando:'Pedido recebido',em_separacao:'Em separação',em_analise:'Em análise',em_producao:'Em produção',em_preparacao:'Em preparação',nota_fiscal_emitida:'Nota fiscal emitida',enviado:'Enviado',entregue:'Entregue',cancelado:'Cancelado'});
export const tipos = {np:'Boneca NP',personalizada:'Personalizada',misto:'Misto'};
export const tipoItem = (pedido,item) => item.tipo || pedido.tipo;
export const temPersonalizada = p => ['personalizada','misto'].includes(p.tipo);
export const dataMinimaEnvio = p => temPersonalizada(p) && (p.pago_em || p.criado_em) ? new Date(new Date(p.pago_em || p.criado_em).getTime()+7*86400000) : null;
export function gruposPedido(p) {
  const grupos = [];
  const personalizacoes = new Map();
  for (const item of p.itens || []) {
    if (tipoItem(p,item)==='np') grupos.push({chave:`np_${item.id}`,tipo:'np',nome:item.nome,itens:[item]});
    else if (tipoItem(p,item)==='personalizada') {
      const chave=item.grupo_personalizacao||'personalizada';
      if(!personalizacoes.has(chave))personalizacoes.set(chave,{chave,tipo:'personalizada',modo:item.modo_personalizacao||'boneca',nome:item.modo_personalizacao==='item'?'Peça avulsa: '+item.nome:'Boneca personalizada',itens:[]});
      personalizacoes.get(chave).itens.push(item);
    }
  }
  let numero=0;
  for(const g of personalizacoes.values()){
    if(g.modo==='boneca'&&g.chave!=='personalizada')g.nome+=' '+(++numero)+' ('+(g.itens[0].quantidade||1)+' un.)';
    grupos.push(g);
  }
  return grupos.map(g=>{
    const fluxo=fluxos[g.tipo];

    const legado = g.tipo==='np' ? ['separado','conferido','embalado','pronto','em_separacao'].includes(p.producao_status)?1: p.producao_status==='nota_fiscal_emitida'?2:0
      : ['em_producao','producao_finalizada','conferido','embalado','pronto'].includes(p.producao_status)?2:p.producao_status==='em_analise'?1:p.producao_status==='nota_fiscal_emitida'?3:0;
    const etapa = p.producao_status==='entregue'?fluxo.length-1:p.producao_status==='enviado'?fluxo.length-2:Number(p.etapas_itens?.[g.chave] ?? legado);
    return {...g,fluxo,etapa,status:p.producao_status==='cancelado'?'cancelado':fluxo[etapa],limite:fluxo.length-3};
  });
}
export function statusConjunto(p, grupos=gruposPedido(p)) {
  if (['enviado','entregue','cancelado'].includes(p.producao_status)) return p.producao_status;
  if (!grupos.length) return 'aguardando';
  if (grupos.every(g=>g.etapa>=g.limite)) return 'nota_fiscal_emitida';
  if(p.tipo==='misto') return grupos.every(g=>g.etapa >= (g.tipo==='np'?1:2))?'em_preparacao':'aguardando';
  return grupos[0].fluxo[Math.min(...grupos.map(g=>g.etapa))];
}
export function podeEnviar(p, agora=new Date()) {
  const grupos=gruposPedido(p), minimo=dataMinimaEnvio(p);
  return grupos.length>0 && !['enviado','entregue','cancelado'].includes(p.producao_status) && ['pago','aprovado'].includes(p.pagamento_status) && grupos.every(g=>g.etapa===g.limite) && (!temPersonalizada(p) || (minimo && agora>=minimo));
}
export function apresentarPedido(p) {
  const grupos=gruposPedido(p), status=statusConjunto(p,grupos);
  return {...p,grupos,statusAtual:status,rotuloStatus:rotulos[status],fluxo:fluxos[p.tipo],dataMinimaEnvio:dataMinimaEnvio(p),podeEnviar:podeEnviar(p)};
}

export function rotuloAcompanhamento(pedido) {
  return pedido.statusAtual !== 'cancelado' && pedido.pagamento_ambiente === 'teste' && pedido.stripe_expira_em && ['aguardando', 'pendente'].includes(pedido.pagamento_status)
    ? 'Aguardando pagamento' : pedido.rotuloStatus;
}

export function resumirPedido(p) {
  const pedido = apresentarPedido(p);
  const itens = pedido.itens || [];
  const ordenados = [...itens.filter(item => item.imagem), ...itens.filter(item => !item.imagem)];
  return {
    numero: pedido.numero,
    criado_em: pedido.criado_em,
    total: pedido.total,
    status: rotuloAcompanhamento(pedido),
    quantidade: itens.reduce((total, item) => total + Number(item.quantidade || 1), 0),
    miniaturas: ordenados.slice(0, 5).map(({ nome, imagem, quantidade }) => ({ nome, imagem, quantidade: quantidade || 1 })),
    itensRestantes: Math.max(0, itens.length - 5)
  };
}
