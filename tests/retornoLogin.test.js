import test from 'node:test';
import assert from 'node:assert/strict';
import { seguroRetorno, destinoLogin, iniciarSessaoAutenticada, responderCheckoutPreparado } from '../utils/retornoLogin.js';
import { exigirLogin, csrf } from '../middlewares/acesso.js';

test('retornos legados de POST apontam a páginas navegáveis', () => {
  assert.equal(seguroRetorno('/checkout/preparar'), '/personalizar');
  assert.equal(seguroRetorno('/CHECKOUT/preparar-carrinho/?x=1'), '/bonecas');
  assert.equal(seguroRetorno('/checkout'), '/checkout');
  assert.equal(seguroRetorno('/favoritos?x=1'), '/favoritos?x=1');
  assert.equal(seguroRetorno('', '/admin'), '/admin');
  for (const valor of ['https://example.com', '//example.com', '/\\example.com', '/a/..//example.com', '/\n/example.com']) {
    assert.equal(seguroRetorno(valor), '/perfil');
  }
  assert.equal(destinoLogin({body:{retorno:'/checkout'}}), '/checkout');
});

test('middleware não direciona ao POST após autenticação', () => {
  let destino;
  const res = {redirect(status, url) { assert.equal(status, 303); destino=url; }};
  exigirLogin({method:'POST', session:{}, originalUrl:'/checkout/comprar'}, res, assert.fail);
  assert.equal(destino, '/login?retorno=%2Fperfil');
  exigirLogin({method:'GET', session:{}, originalUrl:'/favoritos'}, res, assert.fail);
  assert.equal(destino, '/login?retorno=%2Ffavoritos');
  let passou = false;
  exigirLogin({method:'POST', session:{usuarioId:2}}, res, ()=>{ passou=true; });
  assert.ok(passou);
});

test('preparação retorna JSON e espera persistência da sessão', () => {
  for (const [usuarioId, destino] of [[undefined, '/login?retorno=%2Fcheckout'], [1, '/checkout']]) {
    let salvar, resposta;
    responderCheckoutPreparado({session:{usuarioId, save(cb){salvar=cb;}}}, {json(v){resposta=v;}}, assert.fail);
    assert.equal(resposta, undefined);
    salvar();
    assert.deepEqual(resposta, {destino});
  }
});

test('login regenera sessão, preserva seleção personalizada ou carrinho e salva antes do redirect', () => {
  for (const dados of [{checkoutItens:[5], checkoutCores:{5:['#FFFFFF']}}, {checkoutCarrinho:[{id:2,qtd:3}],checkoutUsuario:7}]) {
    let salvar, redirect;
    const req={session:{...dados, csrfToken:'antigo', contaBloqueadaId:1, regenerate(cb){req.session={save(cb){salvar=cb;}};cb();}}};
    iniciarSessaoAutenticada(req, {redirect(...args){redirect=args;}}, assert.fail, {id:7}, '/checkout');
    assert.equal(redirect, undefined);
    assert.equal(req.session.usuarioId, 7);
    assert.equal(req.session.csrfToken, undefined);
    assert.equal(req.session.contaBloqueadaId, undefined);
    for(const key of Object.keys(dados)) assert.deepEqual(req.session[key], dados[key]);
    salvar();
    assert.deepEqual(redirect, [303,'/checkout']);
  }
});

test('falha ao salvar sessão não redireciona nem responde sucesso', () => {
  const erro = new Error('falha');
  let recebido;
  responderCheckoutPreparado({session:{save(cb){cb(erro);}}}, {json:assert.fail}, e=>{recebido=e;});
  assert.equal(recebido, erro);
  const req={session:{regenerate(cb){cb(erro);}}};
  iniciarSessaoAutenticada(req, {redirect:assert.fail}, e=>{recebido=e;}, {id:1}, '/checkout');
  assert.equal(recebido, erro);
});

test('preparação anônima ainda exige CSRF válido', () => {
  const req={path:'/checkout/preparar', method:'POST', is:()=>false, get:()=>undefined, session:{csrfToken:'token'}, body:{}};
  let status;
  csrf(req, {status(n){status=n;return this;},send(){}}, assert.fail);
  assert.equal(status,403);
  req.body._csrf='token';
  let passou=false;
  csrf(req, {}, ()=>{passou=true;});
  assert.ok(passou);
});

test('troca de conta não reaproveita carrinho ou personalização de outro usuário',()=>{
 for(const dados of [{checkoutCarrinho:[{id:2,qtd:3}],checkoutUsuario:4},{checkoutItens:[5],checkoutCores:{},checkoutUsuario:4},{checkoutCarrinho:[{id:2,qtd:3}]}]){
 const req={session:{...dados,regenerate(cb){req.session={save(cb){cb();}};cb();}}};
 iniciarSessaoAutenticada(req,{redirect(){}},assert.fail,{id:7},'/checkout');
 assert.equal(req.session.checkoutCarrinho,undefined);assert.equal(req.session.checkoutItens,undefined);
 }
});
