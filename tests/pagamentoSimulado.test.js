import test from 'node:test';
import assert from 'node:assert/strict';
import { ambiente, metodoValido, confirmarSimulacao } from '../services/pagamentoService.js';

test('aceita apenas os três métodos simulados', () => {
  assert.equal(ambiente(), 'simulado');
  for (const m of ['pix','cartao','boleto']) assert.equal(metodoValido(m), true);
  for (const m of [undefined,'','a_definir',['pix'],{},'outro']) assert.equal(metodoValido(m), false);
});
test('boneca pronta: reserva, venda e confirmação na mesma transação', async () => {
  const chamadas=[];
  const c={query:async(sql,params)=>{chamadas.push({sql,params});return {rowCount:1};}};
  await confirmarSimulacao(c,42,[{id:7,quantidade:2}],'np',100);
  assert.match(chamadas[1].sql,/estoque=estoque-\$2/);
  assert.match(chamadas[3].sql,/estoque_reservado=estoque_reservado-\$2/);
  assert.match(chamadas[4].sql,/pagamento_status='pago'/);
  assert.match(chamadas[5].sql,/pagamento_historico/);
});
test('personalizada: confirma sem movimentar estoque de bonecas prontas', async () => {
  const chamadas=[];
  await confirmarSimulacao({query:async(sql)=>{chamadas.push(sql);return {rowCount:1};}},43,[],'personalizada',100);
  assert.equal(chamadas.length,2);
  assert.match(chamadas[0],/pagamento_status='pago'/);
});
