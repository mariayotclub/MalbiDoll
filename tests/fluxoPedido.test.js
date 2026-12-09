import test from 'node:test';
import assert from 'node:assert/strict';
import { apresentarPedido, gruposPedido, statusConjunto, podeEnviar, dataMinimaEnvio } from '../services/fluxoPedidoService.js';
const base={tipo:'misto',producao_status:'aguardando',pagamento_status:'pago',pago_em:'2026-01-01T12:00:00Z',itens:[{id:1,tipo:'np',nome:'Pronta',quantidade:2},{id:1,tipo:'personalizada',nome:'Corpo'},{id:3,tipo:'personalizada',nome:'Cabelo'}]};
const pedido=(etapas={})=>({...base,etapas_itens:etapas});
const antes=new Date('2026-01-08T11:59:59Z'), limite=new Date('2026-01-08T12:00:00Z');
test('peças são agrupadas, IDs iguais em tabelas diferentes não colidem',()=>{
 const g=gruposPedido(pedido()); assert.equal(g.length,2); assert.equal(g[1].itens.length,2); assert.equal(g[0].chave,'np_1'); assert.equal(g[1].chave,'personalizada');
});
test('pedido misto permanece recebido durante análise mesmo com NP pronta',()=>{
 for(const np_1 of [0,1,2]) assert.equal(statusConjunto(pedido({np_1,personalizada:1})),'aguardando');
 assert.equal(statusConjunto(pedido({np_1:0,personalizada:2})),'aguardando');
});
test('pedido misto avança só quando todos chegam à fase equivalente',()=>{
 assert.equal(statusConjunto(pedido({np_1:1,personalizada:2})),'em_preparacao');
 assert.equal(statusConjunto(pedido({np_1:2,personalizada:2})),'em_preparacao');
 assert.equal(statusConjunto(pedido({np_1:1,personalizada:3})),'em_preparacao');
 assert.equal(statusConjunto(pedido({np_1:2,personalizada:3})),'nota_fiscal_emitida');
});
test('envio conjunto exige etapa fiscal, pagamento e sete dias completos',()=>{
 const p=pedido({np_1:2,personalizada:3});
 assert.equal(dataMinimaEnvio(p).toISOString(),limite.toISOString());
 assert.equal(podeEnviar(p,antes),false);assert.equal(podeEnviar(p,limite),true);
 assert.equal(podeEnviar(pedido({np_1:2,personalizada:2}),limite),false);
 assert.equal(podeEnviar({...p,pagamento_status:'reembolsado'},limite),false);
 assert.equal(podeEnviar({...p,producao_status:'enviado'},limite),false);
});
test('NP não tem espera de sete dias e acompanha o grupo mais atrasado',()=>{
 const p={...base,tipo:'np',itens:[{id:1,nome:'A'},{id:2,nome:'B'}],etapas_itens:{np_1:2,np_2:1}};
 assert.equal(statusConjunto(p),'em_separacao');assert.equal(dataMinimaEnvio(p),null);assert.equal(podeEnviar(p,antes),false);
 assert.equal(podeEnviar({...p,etapas_itens:{np_1:2,np_2:2}},antes),true);
});
test('personalizada isolada exibe análise e produção',()=>{
 const p={...base,tipo:'personalizada',itens:base.itens.slice(1),etapas_itens:{personalizada:1}};
 assert.equal(statusConjunto(p),'em_analise');assert.equal(statusConjunto({...p,etapas_itens:{personalizada:2}}),'em_producao');
});
test('envio e entrega compartilhados propagam a todos os grupos',()=>{
 for(const st of ['enviado','entregue']){const p=apresentarPedido({...pedido(),producao_status:st});assert.equal(p.statusAtual,st);assert.ok(p.grupos.every(g=>g.status===st));}
});
test('legado embalado não implica nota fiscal emitida',()=>{
 const p={...base,tipo:'np',itens:[{id:1}],producao_status:'embalado'};assert.equal(statusConjunto(p),'em_separacao');assert.equal(podeEnviar(p,limite),false);
});
