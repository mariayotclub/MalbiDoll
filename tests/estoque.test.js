import test from 'node:test';
import assert from 'node:assert/strict';
import {quantidades,disponiveis,movimentarEstoque} from '../services/estoqueService.js';
test('agrega duplicados e recusa quantidade acima do saldo',()=>{
 const itens=[{id:2,qtd:2},{id:1,qtd:1},{id:2,qtd:3}];
 assert.deepEqual(quantidades(itens),[[1,1],[2,5]]);
 assert.equal(disponiveis(itens,[{id:1,estoque:1},{id:2,estoque:4}]),false);
 assert.equal(disponiveis(itens,[{id:1,estoque:1},{id:2,estoque:5}]),true);
 assert.throws(()=>quantidades([{id:1,qtd:-1}]));
});
test('reserva, venda e liberação alteram saldos distintos',async()=>{
 const queries=[]; const c={query:async(sql,args)=>{queries.push([sql,args]);return {rowCount:1};}};
 for(const tipo of ['reserva','venda','liberacao']) await movimentarEstoque(c,[{id:1,quantidade:2}],tipo,99);
 assert.match(queries[1][0],/estoque=estoque-\$2, estoque_reservado=estoque_reservado\+\$2/);
 assert.match(queries[3][0],/SET estoque_reservado=estoque_reservado-\$2/);
 assert.match(queries[5][0],/estoque=estoque\+\$2, estoque_reservado=estoque_reservado-\$2/);
 assert.deepEqual(queries[0][1],['reserva','99']);
});
test('falha de reserva é conflito público e venda sem reserva falha',async()=>{
 const c={query:async()=>({rowCount:0})}; const itens=[{id:1,quantidade:1}];
 await assert.rejects(movimentarEstoque(c,itens,'reserva',1),{code:409});
 await assert.rejects(movimentarEstoque(c,itens,'venda',1),/Reserva inconsistente/);
});
