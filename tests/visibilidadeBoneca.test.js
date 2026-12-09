import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import express from 'express';
import pool from '../config/database.js';
import lojaRoutes from '../routes/lojaRoutes.js';
import Loja from '../models/lojaModel.js';

const script = nome => readFileSync(`public/scripts/${nome}.js`, 'utf8');

test('visibilidade: rota administrativa, CSRF, persistência isolada e filtros públicos', async () => {
  const original = pool.query;
  const boneca = {id: 1, nome: 'Ágata', ativo: true, estoque: 5};
  let auditorias = 0;
  pool.query = async (sql, params) => {
    if (/UPDATE bonecas_np SET ativo = \$2 WHERE id = \$1/.test(sql)) {
      assert.match(sql, /RETURNING id, nome, ativo/);
      if (params[0] !== 1) return {rows: []};
      boneca.ativo = params[1];
      return {rows: [{id: 1, nome: boneca.nome, ativo: boneca.ativo}]};
    }
    if (sql.includes('INSERT INTO auditoria_admin')) { auditorias++; return {rows: []}; }
    if (sql.includes('WHERE b.id = $1')) return {rows: params[0] === 1 ? [{...boneca}] : []};
    if (sql.includes('FROM bonecas_np b')) return {rows: sql.includes('WHERE b.ativo = TRUE') && !boneca.ativo ? [] : [{...boneca}]};
    if (sql.includes('FROM favoritos_np f')) { assert.match(sql, /b.ativo = TRUE/); return {rows: boneca.ativo ? [{...boneca}] : []}; }
    throw new Error('Consulta não prevista: '+sql);
  };
  const app = express(); app.use(express.urlencoded({extended:false}));
  app.use((req,res,next)=>{req.session={usuarioId:2,csrfToken:'teste'}; req.usuario={id:2,tipo:req.get('x-perfil') || 'admin'};next();});
  app.use(lojaRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (id,ativo,csrf='teste',perfil='admin',accept='application/json') => fetch(`${base}/admin/bonecas/${id}/visibilidade`,{method:'POST',headers:{Accept:accept,'x-perfil':perfil},body:new URLSearchParams({ativo,_csrf:csrf}),redirect:'manual'});
  try {
    assert.equal((await post(1,'false','teste','cliente')).status,403);
    assert.equal((await post(1,'false','errado')).status,403);
    assert.equal((await post(1,'invalido')).status,400);
    assert.equal((await post(99,'false')).status,404);
    assert.equal(boneca.ativo,true);
    assert.deepEqual(await (await post(1,'false')).json(),{id:1,ativo:false});
    assert.equal((await Loja.listar()).length,0);
    assert.equal((await Loja.listar(false)).length,1);
    assert.equal((await Loja.favoritos(2)).length,0);
    assert.equal((await fetch(`${base}/api/bonecas/1`)).status,404);
    assert.equal((await fetch(`${base}/bonecas/1`)).status,404);
    assert.equal(boneca.estoque,5);
    const resposta = await post(1,'true','teste','admin','text/html');
    assert.equal(resposta.status,303); assert.match(resposta.headers.get('location'),/msg=exibida/);
    assert.equal((await Loja.listar()).length,1);
    assert.equal((await fetch(`${base}/api/bonecas/1`)).status,200);
    assert.equal(auditorias,2);
  } finally { pool.query=original; await new Promise(resolve=>server.close(resolve)); }
});

test('visibilidade: atualização da linha, filtro e modal somente após resposta de sucesso', async () => {
  const dom = new JSDOM(`<main class="dashboard-conteudo"><p id="boneca-visibilidade-feedback"></p><table><thead><tr><th>Foto</th><th>Nome</th><th>Visibilidade</th><th>Ações</th></tr></thead><tbody><tr><td>—</td><td>Ágata</td><td><span data-visibilidade-status data-ativo="true">Visível</span></td><td><form data-boneca-visibilidade="1" action="/admin/bonecas/1/visibilidade"><input name="ativo" value="false"><button>Ocultar na loja</button></form></td></tr></tbody></table></main><dialog id="boneca-1"><form><input type="checkbox" name="ativo" checked></form></dialog>`, {url:'http://localhost',runScripts:'outside-only'});
  try {
    const w=dom.window,d=w.document; let sucesso=false;
    w.fetch=async(url,opts)=>({ok:sucesso,json:async()=>sucesso?{id:1,ativo:opts.body.get('ativo')==='true'}:{erro:'Falha de teste'}});
    w.eval(script('adminUI')); w.eval(script('bonecasAdmin'));
    const form=d.querySelector('[data-boneca-visibilidade]'),btn=form.querySelector('button'), status=d.querySelector('[data-visibilidade-status]'),check=d.querySelector('dialog input'),select=d.querySelector('select');
    const submit=async()=>{form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,0));};
    select.value='Visível';select.dispatchEvent(new w.Event('change'));
    await submit(); assert.equal(status.textContent,'Visível'); assert.equal(check.checked,true); assert.equal(btn.disabled,false);
    sucesso=true; await submit(); assert.equal(status.textContent,'Oculta'); assert.equal(check.checked,false); assert.equal(check.defaultChecked,false); assert.equal(form.elements.ativo.value,'true'); assert.equal(btn.textContent,'Exibir na loja'); assert.equal(form.closest('tr').hidden,true);
    select.value='Oculta';select.dispatchEvent(new w.Event('change')); assert.equal(form.closest('tr').hidden,false);
    await submit(); assert.equal(status.textContent,'Visível'); assert.equal(check.checked,true); assert.equal(form.closest('tr').hidden,true);
  } finally {dom.window.close();}
});
