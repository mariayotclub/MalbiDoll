// Chaves distinguem bonecas prontas e configurações salvas, mesmo com IDs iguais.
export function validarSelecaoCarrinho(selecao, carrinho) {
  if (!Array.isArray(selecao) || !selecao.length || selecao.length > 100) throw new Error('Selecione pelo menos um produto (máximo de 100 linhas).');
  const mapa = new Map(carrinho.map(i=>[i.chave,i]));
  const vistas = new Set();
  return selecao.map(s=>{
    const i=mapa.get(s?.chave), qtd=s?.qtd;
    if (!i || vistas.has(s.chave) || !Number.isInteger(qtd) || qtd<1 || qtd>i.qtd || !i.ativo || qtd>i.estoque) throw new Error('A seleção contém produtos ou quantidades indisponíveis. Revise o carrinho.');
    vistas.add(s.chave);
    return {chave:i.chave,qtd};
  });
}
export function expandirCompra(carrinho, selecao) {
  const mapa=new Map(carrinho.map(i=>[i.chave,i]));
  return selecao.flatMap(({chave,qtd})=>{
    const i=mapa.get(chave);
    const preco = n=>Math.round(n*100)/100;
    if(i.tipo==='np')return [{id:i.id,tipo:'np',nome:i.nome,imagem:i.imagem,quantidade:qtd,preco_unitario:i.preco,preco:preco(i.preco*qtd)}];
    return i.pecas.map(p=>({...p,grupo_personalizacao:chave,modo_personalizacao:i.tipo,quantidade:qtd,preco_unitario:p.preco,preco:preco(p.preco*qtd)}));
  });
}
