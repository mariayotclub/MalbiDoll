import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ejs from 'ejs';
import {JSDOM} from 'jsdom';
const script = nome => readFileSync(`public/scripts/${nome}.js`, 'utf8');

test('características carregadas, inclusão, Enter, remoção, serialização e reset', async () => {
 const html = await ejs.renderFile('components/formBonecaAdmin.ejs',{csrfToken:'teste',produto:{id:1,nome:'Boneca',preco:10,cor_pele:'Clara',pcd:false,estoque:2,caracteristicas_extras:['Articulada']},caracteristicas:[{campo:'extra',valor:'Feita à mão'}]});
 const dom = new JSDOM(html,{runScripts:'outside-only'});
 try { const w=dom.window,d=w.document; w.eval(script('caracteristicasBoneca')); const campo=d.querySelector('[data-campo]'), entrada=d.querySelector('[data-entrada]'), lista=d.querySelector('[data-lista]');
 assert.equal(JSON.parse(lista.value).length,3);
 assert.equal(d.querySelectorAll('[data-tags] button').length,1);
 entrada.value='Escura'; d.querySelector('[data-adicionar]').click();
 assert.equal(d.querySelectorAll('[data-tags] button').length,2);
 campo.value='extra';campo.dispatchEvent(new w.Event('change')); entrada.value='Feita à mão';d.querySelector('[data-adicionar]').click();
 assert.ok(JSON.parse(lista.value).some(x=>x.valor==='Feita à mão'));
 entrada.value='Com bolsa';entrada.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
 assert.equal(JSON.parse(lista.value).length,6);
 d.querySelector('[data-tags] button').click(); assert.equal(JSON.parse(lista.value).length,5);
 d.querySelector('form').reset(); await Promise.resolve(); assert.equal(JSON.parse(lista.value).length,3);
 } finally {dom.window.close();}
});
test('busca ignora acentos, filtro de status combina com pesquisa e limpar restaura', () => {
 const dom=new JSDOM('<main class="dashboard-conteudo"><table><thead><tr><th>Nome</th><th>Status</th></tr></thead><tbody><tr><td>Ágata</td><td>Publicada</td></tr><tr><td>Agata II</td><td>Oculta</td></tr><tr><td>Maria</td><td>Publicada</td></tr></tbody></table></main>',{runScripts:'outside-only'});
 try{const w=dom.window,d=w.document;w.eval(script('adminUI')); const b=d.querySelector('input[type=search]'); b.value='agata';b.dispatchEvent(new w.Event('input'));assert.equal(d.querySelectorAll('tbody tr:not([hidden])').length,2); const select=d.querySelector('select');select.value='Publicada';select.dispatchEvent(new w.Event('change'));assert.equal(d.querySelectorAll('tbody tr:not([hidden])').length,1);d.querySelector('.admin-secundario').click();assert.equal(d.querySelectorAll('tbody tr:not([hidden])').length,3);}finally{dom.window.close();}
});
