import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { assinaturaValida, statusInterno, conferirPagamento, configurado } from '../services/mercadoPagoService.js';
test('valida assinatura HMAC e rejeita alteração do identificador',()=>{
 const id='1234', requestId='request', ts='1700000000', secret='secret';
 const v1=crypto.createHmac('sha256',secret).update(`id:${id};request-id:${requestId};ts:${ts};`).digest('hex');
 const assinatura={id,requestId,signature:`ts=${ts},v1=${v1}`};
 assert.equal(assinaturaValida(assinatura,secret),true);
 assert.equal(assinaturaValida({...assinatura,id:'1235'},secret),false);
 assert.equal(assinaturaValida({...assinatura,signature:'ts=abc,v1=fff'},secret),false);
});
test('mapeia pagamento sem aprovar estado desconhecido',()=>{
 assert.equal(statusInterno('approved'),'pago');assert.equal(statusInterno('pending'),'pendente');assert.equal(statusInterno('rejected'),'recusado');assert.equal(statusInterno('refunded'),'reembolsado');assert.equal(statusInterno('charged_back'),'contestacao');assert.equal(statusInterno('unknown'),'pendente');assert.equal(statusInterno('approved','partially_refunded'),'contestacao');
});
test('confere referência, valor, moeda, conta, ambiente e ID',()=>{
 process.env.MP_COLLECTOR_ID='123';
 const tentativa={id:'ref',ambiente:'teste',gateway_id:'55'},pedido={total:'112.90'};
 const p={id:55,external_reference:'ref',transaction_amount:112.90,currency_id:'BRL',collector_id:123,live_mode:false};
 assert.doesNotThrow(()=>conferirPagamento(p,tentativa,pedido));
 for(const alteracao of [{transaction_amount:1},{external_reference:'outra'},{currency_id:'USD'},{collector_id:9},{live_mode:true},{id:99}]) assert.throws(()=>conferirPagamento({...p,...alteracao},tentativa,pedido));
});
test('produção exige habilitação explícita e não aceita chaves TEST',()=>{
 Object.assign(process.env,{PAGAMENTOS_AMBIENTE:'producao',MP_PUBLIC_KEY:'APP_USR-fake',MP_ACCESS_TOKEN:'APP_USR-fake',MP_WEBHOOK_SECRET:'s',MP_COLLECTOR_ID:'123',APP_URL:'https://example.com',MP_ATIVAR_PRODUCAO:'nao'});
 assert.equal(configurado(),false);process.env.MP_ATIVAR_PRODUCAO='sim';assert.equal(configurado(),true);process.env.MP_ACCESS_TOKEN='TEST-fake';assert.equal(configurado(),false);
});

test('diagnostico exige ambiente explicito, origem HTTPS e rejeita variaveis conflitantes', async()=>{
 const {problemasConfiguracao}=await import('../services/mercadoPagoService.js');
 const env={PAGAMENTOS_AMBIENTE:'teste',MP_ATIVAR_PRODUCAO:'nao',MP_PUBLIC_KEY:'fake',MP_ACCESS_TOKEN:'fake',MP_WEBHOOK_SECRET:'fake',MP_COLLECTOR_ID:'123',APP_URL:'https://example.com'};
 assert.deepEqual(problemasConfiguracao(env),[]);
 for(const alteracao of [{PAGAMENTOS_AMBIENTE:undefined},{MP_ENVIRONMENT:'production'},{MP_ATIVAR_PRODUCAO:'sim'},{APP_URL:'https://example.com?x=1'},{MP_COLLECTOR_ID:'abc'},{MP_ACCESS_TOKEN:' '}]) assert.ok(problemasConfiguracao({...env,...alteracao}).length);
 assert.deepEqual(problemasConfiguracao({...env,MP_ENVIRONMENT:'test'}),[]);
});

test('cliente REST envia autenticacao e chave idempotente sem depender do navegador', async()=>{
 const {mp}=await import('../services/mercadoPagoService.js');
 const originalFetch=globalThis.fetch;
 const anterior={...process.env};
 try {
  Object.assign(process.env,{PAGAMENTOS_AMBIENTE:'teste',MP_ATIVAR_PRODUCAO:'nao',MP_PUBLIC_KEY:'fake',MP_ACCESS_TOKEN:'fake',MP_WEBHOOK_SECRET:'fake',MP_COLLECTOR_ID:'123',APP_URL:'https://example.com'});
  delete process.env.MP_ENVIRONMENT;
  globalThis.fetch=async (url,options)=>{
   assert.equal(url,'https://api.mercadopago.com/v1/payments');
   assert.equal(options.method,'POST');
   assert.equal(options.headers.Authorization,'Bearer fake');
   assert.equal(options.headers['X-Idempotency-Key'],'tentativa-1');
   assert.deepEqual(JSON.parse(options.body),{transaction_amount:12.9});
   return {ok:true,json:async()=>({id:123,status:'pending'})};
  };
  assert.deepEqual(await mp('/v1/payments',{method:'POST',key:'tentativa-1',body:{transaction_amount:12.9}}),{id:123,status:'pending'});
  globalThis.fetch=async()=>({ok:false,status:401});
  await assert.rejects(mp('/v1/payments'),{httpStatus:401});
 } finally {
  globalThis.fetch=originalFetch;
  for(const k of Object.keys(process.env)) if(!(k in anterior)) delete process.env[k];
  Object.assign(process.env,anterior);
 }
});

test('envia itens congelados com preço unitário e quantidade corretos',async()=>{
 const {itensParaPagamento}=await import('../services/mercadoPagoService.js');
 assert.deepEqual(itensParaPagamento({itens:[{id:1,nome:'Boneca',preco:60,preco_unitario:20,quantidade:3},{id:2,nome:'Roupa',preco:5,quantidade:1}]}),[{id:'1',title:'Boneca',quantity:3,unit_price:20},{id:'2',title:'Roupa',quantity:1,unit_price:5}]);
});
