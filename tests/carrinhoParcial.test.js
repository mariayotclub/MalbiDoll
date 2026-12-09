import test from 'node:test';
import assert from 'node:assert/strict';
import { validarSelecaoCarrinho, expandirCompra } from '../services/selecaoCarrinho.js';
import { consumirCarrinho } from '../services/carrinhoService.js';
import { gruposPedido, statusConjunto } from '../services/fluxoPedidoService.js';
const p=(id,nome,preco,cores=[])=>({id,nome,preco,cores,tipo:'personalizada'});
const cart=[{chave:'np_1',id:1,tipo:'np',nome:'Pronta',qtd:5,estoque:4,ativo:true,preco:30},{chave:'personal_1',id:1,tipo:'boneca',qtd:3,estoque:99,ativo:true,pecas:[p(1,'Corpo',20),p(2,'Cabelo',10,['#FF0000'])]},{chave:'personal_2',id:2,tipo:'boneca',qtd:1,estoque:99,ativo:true,pecas:[p(1,'Corpo',20),p(2,'Cabelo',10,['#0000FF'])]},{chave:'personal_3',id:3,tipo:'item',qtd:4,estoque:99,ativo:true,pecas:[p(2,'Cabelo',10,['#00FF00'])]},{chave:'np_8',id:8,tipo:'np',qtd:2,estoque:0,ativo:false}];
test('seleção parcial permite quantidade menor e ignora indisponíveis não selecionados',()=>{
 const s=validarSelecaoCarrinho([{chave:'np_1',qtd:2},{chave:'personal_1',qtd:1}],cart);
 const itens=expandirCompra(cart,s);assert.equal(itens.length,3);assert.equal(itens.reduce((a,i)=>a+i.preco,0),90);assert.equal(itens[0].quantidade,2);
});
test('rejeita seleção vazia, chave desconhecida, repetição, estoque insuficiente e quantidade inválida',()=>{
 for(const s of [[],[{chave:'np_1',qtd:5}],[{chave:'np_8',qtd:1}],[{chave:'np_2',qtd:1}],[{chave:'np_1',qtd:1},{chave:'np_1',qtd:1}],[{chave:'personal_1',qtd:4}],[{chave:'personal_1',qtd:0}],[{chave:'personal_1',qtd:'1'}]])assert.throws(()=>validarSelecaoCarrinho(s,cart));
});
test('duas bonecas distintas e peça avulsa conservam cores, agrupamento e quantidade',()=>{
 const itens=expandirCompra(cart,validarSelecaoCarrinho([{chave:'personal_1',qtd:2},{chave:'personal_2',qtd:1},{chave:'personal_3',qtd:3}],cart));
 const pedido={tipo:'personalizada',itens,producao_status:'aguardando',etapas_itens:{personal_1:2,personal_2:1,personal_3:3}};
 const grupos=gruposPedido(pedido);assert.equal(grupos.length,3);assert.deepEqual(grupos.map(g=>g.chave),['personal_1','personal_2','personal_3']);assert.equal(grupos[0].itens[1].cores[0],'#FF0000');assert.equal(grupos[1].itens[1].cores[0],'#0000FF');assert.equal(grupos[2].modo,'item');assert.equal(itens.reduce((a,i)=>a+i.preco,0),120);assert.equal(statusConjunto(pedido),'em_analise');
});
test('consumo só toca linhas selecionadas, com conta e quantidade; subtrai saldo ou exclui linha exata',async()=>{
 const chamadas=[];const c={async query(sql,params){chamadas.push({sql,params});return {rowCount:sql.startsWith('DELETE')&&params[1]===1&&sql.includes('personalizacoes')?1:sql.startsWith('UPDATE')?1:0};}};
 await consumirCarrinho(c,42,[{chave:'np_1',qtd:2},{chave:'personal_1',qtd:3}]);
 assert.equal(chamadas.length,3);assert.match(chamadas[1].sql,/quantidade=quantidade-\$3/);assert.deepEqual(chamadas[1].params,[42,1,2]);assert.match(chamadas[2].sql,/carrinho_personalizacoes/);assert.deepEqual(chamadas[2].params,[42,1,3]);
 await assert.rejects(()=>consumirCarrinho({query:async()=>({rowCount:0})},42,[{chave:'np_1',qtd:2}]),/carrinho mudou/);
});

test('painel envia apenas produtos marcados e quantidades escolhidas',async()=>{
 const {JSDOM}=await import('jsdom');const {readFileSync}=await import('node:fs');const {default:ejs}=await import('ejs');
 const html=ejs.render(readFileSync('components/carrinho.ejs','utf8'),{usuario:{id:42},csrfToken:'teste'});
 const dom=new JSDOM(html,{url:'http://localhost/bonecas',runScripts:'outside-only'});
 try{
  const w=dom.window,d=w.document;let enviado;
  w.fetch=async(url,opt)=>{if(url==='/api/carrinho')return {ok:true,json:async()=>cart.map(i=>({...i,preco:i.preco??30,nome:i.nome||'Item'}))};enviado=JSON.parse(opt.body);return {ok:false,status:400,json:async()=>({erro:'Teste concluído'})};};
  w.eval(readFileSync('public/scripts/carrinho.js','utf8'));await new Promise(r=>setTimeout(r,0));
  const rows=d.querySelectorAll('.carrinho-item');assert.equal(rows.length,5);
  const q=rows[0].querySelector('select');q.value='2';q.dispatchEvent(new w.Event('change'));
  for(let n=1;n<4;n++)d.querySelectorAll('.carrinho-item')[n].querySelector('input[type=checkbox]').click();
  assert.match(d.getElementById('totalCarrinho').textContent,/60,00/);
  d.getElementById('finalizarCarrinho').click();await new Promise(r=>setTimeout(r,0));
  assert.deepEqual(enviado,{selecao:[{chave:'np_1',qtd:2}]});
 }finally{dom.window.close();}
});
