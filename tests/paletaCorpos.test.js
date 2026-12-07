import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import ejs from 'ejs';
import db from '../config/database.js';
import ItemModel from '../models/itemModel.js';
import { unirPaletasCorpos, validarPaletaSvg } from '../utils/paletaCorpos.js';

const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path/><path/><path/></svg>';
const svgCurto = '<svg xmlns="http://www.w3.org/2000/svg"><path/><path/></svg>';

test('migração reúne paletas antigas e novas por camada, sem duplicatas', () => {
  assert.deepEqual(unirPaletasCorpos([
    { cores: ['#abcdef'] },
    { cores: [['#ABCDEF', '#000000'], ['#FF0000']] },
    { cores: [] }
  ]), [['#ABCDEF', '#000000'], ['#FF0000']]);
  assert.throws(() => unirPaletasCorpos([{ cores: [['red']] }]));
  assert.doesNotThrow(() => validarPaletaSvg([['#FFFFFF']], svgCurto));
  assert.doesNotThrow(() => validarPaletaSvg([['#FFFFFF'], ['#000000']], svgCurto));
  assert.throws(() => validarPaletaSvg([['#FFFFFF'], ['#000000'], ['#FF0000']], svgCurto, 'Modelo B'), /Modelo B/);
});

test('CRUD usa paleta central, herda no cadastro e reverte atualização incompatível', async () => {
  const original = db.connect;
  let paleta = [['#FFFFFF']];
  let outroSvg = svg;
  let ultimoItem;
  const comandos = [];
  db.connect = async () => ({
    release() {},
    async query(sql, args = []) {
      const comando = sql.trim();
      comandos.push(comando);
      if (comando.startsWith('SELECT id, cores_compartilhadas')) return { rows: [{ id: 1, cores_compartilhadas: paleta }] };
      if (comando.startsWith('SELECT categoria_id')) return { rows: [{ categoria_id: args[0] === 1 ? 1 : 2 }] };
      if (comando.startsWith('SELECT imagem FROM')) return { rows: [{ imagem: svg }] };
      if (comando.startsWith('SELECT i.nome, i.imagem')) return { rows: [{ nome: 'Outro corpo', imagem: outroSvg }] };
      if (comando.startsWith('UPDATE categoria')) {
        paleta = JSON.parse(args[0]);
        return { rows: [] };
      }
      if (comando.startsWith('INSERT INTO itens')) {
        ultimoItem = JSON.parse(args[8]);
        return { rows: [{ id: 5 }] };
      }
      if (comando.startsWith('UPDATE itens')) {
        ultimoItem = JSON.parse(args[9]);
        return { rows: [{ id: args[7] }] };
      }
      return { rows: [] };
    }
  });
  const dados = { nome: 'Corpo novo', imagem: svg, subcategoria_id: 1, cores: [], coresAlteradas: false, pontos_referencia: {} };
  try {
    await ItemModel.criarItem(dados);
    assert.deepEqual(paleta, [['#FFFFFF']]);
    assert.deepEqual(ultimoItem, []);
    await ItemModel.atualizarItem(5, { ...dados, cores: [['#AABBCC']], coresAlteradas: true });
    assert.deepEqual(paleta, [['#AABBCC']]);
    await ItemModel.criarItem({ ...dados, cores: [['#FFFFFF']] });
    assert.deepEqual(paleta, [['#AABBCC']]);
    await ItemModel.criarItem({ ...dados, subcategoria_id: 2, cores: [['#112233']], coresAlteradas: true });
    assert.deepEqual(ultimoItem, [['#112233']]);
    assert.deepEqual(paleta, [['#AABBCC']]);
    outroSvg = svgCurto;
    await assert.rejects(ItemModel.atualizarItem(5, {
      ...dados, cores: [['#FF0000'], ['#00FF00'], ['#0000FF']], coresAlteradas: true
    }), /Outro corpo/);
    assert.equal(comandos.at(-1), 'ROLLBACK');
    assert.deepEqual(paleta, [['#AABBCC']]);
  } finally {
    db.connect = original;
  }
});

test('cadastro de corpo preenche paleta comum sem alterar o tamanho do editor', async () => {
  const parcial = readFileSync(new URL('../components/editorCores.ejs', import.meta.url), 'utf8');
  const dom = new JSDOM(`<form id="formCadastrarItem"><select id="categoria_select"><option value="1">Corpo</option><option value="2">Top</option></select>${parcial}</form>`);
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  window.categoriasData = [{ id: 1, nome: 'Corpo', cores_compartilhadas: [['#FF0000', '#FFFFFF']] }, { id: 2, nome: 'Top' }];
  try {
    await import('../public/scripts/editorCores.js');
    const campo = document.querySelector('[name="cores"]');
    const alteradas = document.querySelector('[name="cores_alteradas"]');
    assert.deepEqual(JSON.parse(campo.value), [['#FF0000', '#FFFFFF']]);
    assert.equal(alteradas.value, '0');
    assert.equal(document.querySelectorAll('.editor-cor-linha > input[type="color"]').length, 2);
    document.querySelector('[data-adicionar-grupo]').click();
    assert.equal(alteradas.value, '1');
    const select = document.querySelector('select');
    select.value = '2';
    select.dispatchEvent(new window.Event('change'));
    assert.deepEqual(JSON.parse(campo.value), []);
    select.value = '1';
    select.dispatchEvent(new window.Event('change'));
    assert.deepEqual(JSON.parse(campo.value), [['#FF0000', '#FFFFFF']]);
    assert.equal(alteradas.value, '0');
  } finally {
    delete globalThis.window;
    delete globalThis.document;
    dom.window.close();
  }
});

test('registros de pedidos exibem HEX e amostras apenas para cores válidas', () => {
  const template = readFileSync(new URL('../components/coresPedido.ejs', import.meta.url), 'utf8');
  const html = ejs.render(template, { cores: ['#808080', '#ffffff', null, 'red; background:url(x)'] });
  const dom = new JSDOM(html);
  try {
    assert.equal(dom.window.document.querySelectorAll('.cores-pedido-amostra').length, 2);
    assert.match(dom.window.document.body.textContent, /#FFFFFF/);
    assert.match(dom.window.document.body.textContent, /original/);
    assert.doesNotMatch(html, /url\(x\)/);
  } finally { dom.window.close(); }
});
