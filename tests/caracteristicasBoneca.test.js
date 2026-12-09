import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ejs from 'ejs';
import {JSDOM} from 'jsdom';
import {validarOpcao,criarOpcao,excluirOpcao,salvarBonecaComCatalogo} from '../services/caracteristicasBonecaService.js';
const template=readFileSync('components/caracteristicasBoneca.ejs','utf8');
const script=readFileSync('public/scripts/caracteristicasBoneca.js','utf8');
const opcoes=[{campo:'cor_olhos',valor:'Azul'},{campo:'cor_olhos',valor:'Castanho'},{campo:'cor_cabelo',valor:'Preto'},{campo:'tamanho',valor:'25.00'}];
function montar(){
  const html=(produto)=>`<form><input name="_csrf" value="token">${ejs.render(template,{produto,caracteristicas:opcoes})}</form>`;
  const dom=new JSDOM('<div data-resumo-caracteristicas="1">Olhos: Castanho</div>'+html({})+html({id:1,estoque:1,caracteristicas_categorizadas:{cor_olhos:['Castanho'],tamanho:['25']}}),{runScripts:'outside-only'});
  const w=dom.window;w.confirmarAcao=async()=>true;
  const chamadas=[];w.fetch=async(url,opts)=>{const item=JSON.parse(opts.body);chamadas.push({url,item,opts});return {ok:true,json:async()=>url.endsWith('/criar')?item:{ok:true}};};
  w.eval(script);return {dom,w,chamadas,grupos:[...w.document.querySelectorAll('[data-caracteristicas]')]};
}
function categoria(w,g,c){const el=g.querySelector('[data-campo]');el.value=c;el.dispatchEvent(new w.Event('change'));}
const checks=g=>[...g.querySelectorAll('[data-opcoes] input')];
const selecionadas=g=>JSON.parse(g.querySelector('[data-lista]').value);
const tick=()=>new Promise(r=>setImmediate(r));
test('lista mostra opções globais, pré-seleciona as salvas e mantém seleção entre categorias',()=>{
 const {dom,w,grupos:[novo,edit]}=montar();
 categoria(w,novo,'cor_olhos');categoria(w,edit,'cor_olhos');
 assert.deepEqual(checks(novo).map(c=>c.checked),[false,false]);assert.deepEqual(checks(edit).map(c=>c.checked),[false,true]);
 checks(novo)[0].click();categoria(w,novo,'cor_cabelo');checks(novo)[0].click();categoria(w,novo,'cor_olhos');
 assert.deepEqual(checks(novo).map(c=>c.checked),[true,false]);assert.deepEqual(selecionadas(novo),[{campo:'cor_olhos',valor:'Azul'},{campo:'cor_cabelo',valor:'Preto'}]);
 checks(novo)[0].click();assert.equal(selecionadas(novo).length,1);
 categoria(w,edit,'tamanho');assert.equal(checks(edit)[0].checked,true);
 dom.window.close();
});
test('nova opção é persistida e aparece em todos os formulários; X remove do catálogo',async()=>{
 const {dom,w,chamadas,grupos:[novo,edit]}=montar();categoria(w,novo,'cor_olhos');categoria(w,edit,'cor_olhos');
 novo.querySelector('[data-nova]').click();novo.querySelector('[data-entrada]').value='Verde';novo.querySelector('[data-adicionar]').click();await tick();
 assert.equal(chamadas[0].url,'/admin/bonecas/caracteristicas/criar');assert.equal(chamadas[0].opts.headers['x-csrf-token'],'token');
 assert.equal(checks(novo).length,3);assert.equal(checks(edit).length,3);assert.equal(checks(novo)[2].checked,true);assert.equal(checks(edit)[2].checked,false);
 novo.querySelectorAll('.admin-caracteristica-excluir')[2].click();await tick();assert.equal(chamadas[1].url,'/admin/bonecas/caracteristicas/excluir');assert.equal(checks(novo).length,2);assert.equal(checks(edit).length,2);assert.deepEqual(selecionadas(novo),[]);
 dom.window.close();
});
test('falha de exclusão mantém a opção; PCD só permite uma seleção',async()=>{
 const {dom,w,grupos:[novo]}=montar();categoria(w,novo,'cor_olhos');w.fetch=async()=>({ok:false,json:async()=>({erro:'Falha de banco'})});novo.querySelector('.admin-caracteristica-excluir').click();await tick();
 assert.equal(checks(novo).length,2);assert.equal(novo.querySelector('[data-erro]').textContent,'Falha de banco');
 categoria(w,novo,'pcd');assert.equal(novo.querySelector('[data-nova]').hidden,true);assert.equal(novo.querySelectorAll('.admin-caracteristica-excluir').length,0);checks(novo)[0].click();checks(novo)[1].click();assert.equal(checks(novo).filter(c=>c.checked).length,1);dom.window.close();
});
test('exclusão de opção vinculada remove seleção salva de todos os formulários e não reaparece após reset',async()=>{
 const {dom,w,grupos:[novo,edit]}=montar();categoria(w,novo,'cor_olhos');categoria(w,edit,'cor_olhos');
 checks(novo)[1].click();assert.equal(checks(edit)[1].checked,true);
 novo.querySelectorAll('.admin-caracteristica-excluir')[1].click();await tick();
 assert.equal(checks(novo).length,1);assert.equal(checks(edit).length,1);assert.deepEqual(selecionadas(novo),[]);
 assert.deepEqual(selecionadas(edit),[{campo:'tamanho',valor:'25'}]);
 edit.closest('form').reset();await tick();assert.deepEqual(selecionadas(edit),[{campo:'tamanho',valor:'25'}]);
 assert.equal(w.document.querySelector('[data-resumo-caracteristicas]').textContent,'Tamanho (cm): 25');dom.window.close();
});
test('validação e criação de opções de catálogo',async()=>{
 assert.throws(()=>validarOpcao({campo:'pcd',valor:'talvez'}));assert.throws(()=>validarOpcao({campo:'tamanho',valor:'0'}));assert.deepEqual(validarOpcao({campo:'tamanho',valor:'25,00'}),{campo:'tamanho',valor:'25'});
 assert.deepEqual(await criarOpcao({query:async(sql,p)=>{assert.match(sql,/reutilizar_caracteristica_boneca/);assert.deepEqual(p,['extra','Óculos']);return {rows:[{valor:'Óculos'}]};}},{campo:'extra',valor:'Óculos'}),{campo:'extra',valor:'Óculos'});
});
test('exclusão global limpa JSON, coluna legada ou array de extras antes de apagar catálogo, em transação',async()=>{
 for(const [campo,valor] of [['cor_olhos','Azul'],['extra','Óculos'],['tamanho','25']]){
  const sqls=[];const cliente={query:async(sql,params)=>{sqls.push(sql);if(params)assert.deepEqual(params,[campo,valor]);return {rowCount:2};},release(){}};
  assert.equal(await excluirOpcao({connect:async()=>cliente},{campo,valor}),true);
  assert.equal(sqls[0],'BEGIN');assert.match(sqls[1],/LOCK TABLE bonecas_np/);
  assert.match(sqls[2],/jsonb_set/);assert.match(sqls[2],/WHERE NOT/);assert.match(sqls[2],/WITH ORDINALITY/);
  assert.match(sqls[3],new RegExp('SET '+(campo==='extra'?'caracteristicas_extras':campo)+'='));
  assert.match(sqls[4],/^DELETE FROM boneca_caracteristicas/);assert.equal(sqls[5],'COMMIT');
 }
});
test('exclusão reverte toda a transação em caso de erro',async()=>{
 const sqls=[];let liberado=false;
 const cliente={query:async(sql)=>{sqls.push(sql);if(sql.startsWith('DELETE'))throw new Error('falha');},release(){liberado=true;}};
 await assert.rejects(excluirOpcao({connect:async()=>cliente},{campo:'cor_olhos',valor:'Azul'}),/falha/);
 assert.equal(sqls.at(-1),'ROLLBACK');assert.equal(liberado,true);
});
test('formulário antigo não recria opção excluída ao salvar',async()=>{
 const boneca={caracteristicas_categorizadas:{cor_olhos:['Azul','Castanho']}};
 for(const excluida of [true,false]){
  let salvou=false;const sqls=[];const cliente={query:async(sql,params)=>{sqls.push(sql);if(sql.includes('jsonb_to_recordset')){assert.deepEqual(JSON.parse(params[0]),[{campo:'cor_olhos',valor:'Azul'},{campo:'cor_olhos',valor:'Castanho'}]);return {rows:excluida?[{campo:'cor_olhos',valor:'Azul'}]:[]};}return {};},release(){}};
  const p=salvarBonecaComCatalogo({connect:async()=>cliente},boneca,async()=>{salvou=true;return 1;});
  if(excluida)await assert.rejects(p,/não está mais cadastrada/);else assert.equal(await p,1);
  assert.equal(salvou,!excluida);assert.equal(sqls.at(-1),excluida?'ROLLBACK':'COMMIT');
 }
});


test('exclusão só remove opção quando o servidor confirma; sessão expirada é identificada',async()=>{
 const {dom,w,grupos:[novo]}=montar();categoria(w,novo,'cor_olhos');
 w.fetch=async()=>({ok:true,json:async()=>({})});
 novo.querySelector('.admin-caracteristica-excluir').click();await tick();
 assert.equal(checks(novo).length,2);assert.match(novo.querySelector('[data-erro]').textContent,/não confirmou/);
 w.fetch=async()=>({ok:false,status:403,json:async()=>{throw new Error('HTML');}});
 novo.querySelector('.admin-caracteristica-excluir').click();await tick();
 assert.equal(checks(novo).length,2);assert.match(novo.querySelector('[data-erro]').textContent,/Sessão expirada/);dom.window.close();
});
