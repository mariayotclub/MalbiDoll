import test from 'node:test';
import assert from 'node:assert/strict';
import { podeEditarPedido, diferencasEstoque } from '../services/edicaoPedidoService.js';
import { listarCarrinho, selecaoCarrinho } from '../services/carrinhoService.js';
import { readFileSync } from 'node:fs';
import ejs from 'ejs';
test('carrinho consulta somente a conta autenticada e ordena seleção',async()=>{
 const c={async query(sql,params){assert.deepEqual(params,[42]);if(sql.includes('carrinho_personalizacoes')){assert.match(sql,/WHERE usuario_id=\$1/);return {rows:[]};}assert.match(sql,/WHERE c.usuario_id=\$1/);return {rows:[{id:8,qtd:2,nome:'Boneca'}]};}};
 assert.deepEqual(await listarCarrinho(42,c),[{id:8,qtd:2,nome:'Boneca',chave:'np_8',tipo:'np',imagem:'/bonecas/8/imagem'}]);
 assert.deepEqual(selecaoCarrinho([{id:9,qtd:2},{id:1,qtd:1}]),[{id:1,qtd:1},{id:9,qtd:2}]);
});
test('edição bloqueada após produção, separação ou pagamento pendente, inclusive após retrocesso',()=>{
 const p={producao_status:'aguardando',etapa_producao:0,edicao_bloqueada:false,pagamento_status:'pago',pagamento_ambiente:'teste'};
 assert.ok(podeEditarPedido(p));for(const x of [{edicao_bloqueada:true},{etapa_producao:1},{producao_status:'separado'},{producao_status:'em_producao'},{pagamento_status:'pendente'},{pagamento_ambiente:'legado'}])assert.equal(podeEditarPedido({...p,...x}),false);
 assert.deepEqual(diferencasEstoque([{id:1,quantidade:2},{id:2,quantidade:1}],[{id:1,quantidade:1},{id:3,quantidade:2}]),[[1,-1],[2,-1],[3,2]]);
});
test('templates modificados compilam',()=>{
 for(const f of ['views/user/checkout.ejs','views/user/compraConfirmada.ejs','views/user/detalhesPedido.ejs','views/user/editarPedido.ejs','views/admin/materiasPrimas.ejs','views/admin/estoque.ejs','views/admin/bonecas.ejs','views/user/bonecas.ejs','views/user/bonecaDetalhe.ejs','components/carrinho.ejs','components/caracteristicasBoneca.ejs','components/formMateriaPrima.ejs'])assert.doesNotThrow(()=>ejs.compile(readFileSync(f,'utf8'),{filename:f}));
});
