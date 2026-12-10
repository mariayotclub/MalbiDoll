import pool from '../config/database.js';
import { buscarItens } from './itensPersonalizacaoService.js';
export async function listarCarrinho(usuario, c=pool) {
  const {rows}=await c.query(`SELECT b.id,b.nome,b.preco::float AS preco,b.estoque,b.ativo,c.quantidade AS qtd FROM carrinho_itens c JOIN bonecas_np b ON b.id=c.boneca_id WHERE c.usuario_id=$1 ORDER BY c.boneca_id`,[usuario]);
  const prontas=rows.map(b=>({...b,chave:`np_${b.id}`,tipo:'np',imagem:`/bonecas/${b.id}/imagem`}));
  const personal=(await c.query('SELECT id,modo,configuracao,quantidade FROM carrinho_personalizacoes WHERE usuario_id=$1 ORDER BY id',[usuario])).rows;
  const salvas=await Promise.all(personal.map(async r=>{
    const cfg=r.configuracao;
    let pecas=[], ativo=true;
    try {pecas=await buscarItens(cfg.itens,cfg.cores,c,cfg.cilios||{}); ativo=pecas.length===cfg.itens.length;}
    catch(e){if(!/cores selecionadas|Paleta|categoria|cílios/.test(e.message))throw e;ativo=false;}
    const nome=r.modo==='boneca'?'Boneca personalizada':pecas[0]?.nome||cfg.nome||'Item de personalização';
    return {id:r.id,chave:`personal_${r.id}`,tipo:r.modo,nome,qtd:r.quantidade,estoque:99,ativo,pecas,preco:Math.round(pecas.reduce((a,p)=>a+p.preco,0)*100)/100,imagem:(pecas.find(p=>p.categoria==='Corpo')||pecas[0])?.imagem||null};
  }));
  return [...prontas,...salvas];
}
export const selecaoCarrinho = itens => itens.map(({id,qtd})=>({id:Number(id),qtd:Number(qtd)})).sort((a,b)=>a.id-b.id);
export async function consumirCarrinho(c, usuario, selecao) {
  for(const {chave,qtd} of selecao){
    const np=chave.startsWith('np_'), tabela=np?'carrinho_itens':'carrinho_personalizacoes', coluna=np?'boneca_id':'id', id=Number(chave.split('_')[1]);
    const r=await c.query(`DELETE FROM ${tabela} WHERE usuario_id=$1 AND ${coluna}=$2 AND quantidade=$3 RETURNING quantidade`,[usuario,id,qtd]);
    if(!r.rowCount){
      const u=await c.query(`UPDATE ${tabela} SET quantidade=quantidade-$3 WHERE usuario_id=$1 AND ${coluna}=$2 AND quantidade>$3 RETURNING quantidade`,[usuario,id,qtd]);
      if(!u.rowCount)throw Object.assign(new Error('O carrinho mudou. Revise a compra.'),{publico:true,code:409});
    }
  }
}
