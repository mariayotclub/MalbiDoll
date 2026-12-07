import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import ejs from 'ejs';

const categorias = [
  { id: 1, nome: 'Corpo', subcategorias: [{ id: 1, nome: 'Fem' }, { id: 2, nome: 'Masc' }, { id: 3, nome: 'N' }] },
  { id: 2, nome: 'Rosto', subcategorias: [{ id: 4, nome: 'Olhos' }] }
];
const corpo = (id, subcategoria_id, tamanho_corpo_id) => ({ id, nome: `Corpo ${id}`, categoria_id: 1, categoria_nome: 'Corpo', subcategoria_id, tamanho_corpo_id, preco: 10, z_index: 0, cores: [] });
const itens = [corpo(1, 1, 10), corpo(2, 1, 20), corpo(3, 1, null), corpo(4, 2, 20),
  { id: 5, nome: 'Olhos', categoria_id: 2, categoria_nome: 'Rosto', subcategoria_id: 4, miniatura: 'miniatura.png', preco: 2, z_index: 1 }];
const dados = { categorias, itens, csrfToken: 'teste', usuario: null, corpoPadrao: null, tamanhosCorpo: [{ id: 10, nome: 'Pequeno' }, { id: 20, nome: 'Grande' }, { id: 30, nome: 'Médio' }] };

async function abrir(admin = false) {
  const html = await ejs.renderFile(admin ? 'views/admin/armarioAdmin.ejs' : 'views/user/armarioUser.ejs', { ...dados, isAdmin: admin });
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const { window } = dom;
  window.matchMedia = () => ({ matches: true });
  window.eval(readFileSync('public/scripts/trocarCat.js', 'utf8'));
  window.eval(readFileSync('public/scripts/carrosselCorpos.js', 'utf8'));
  return dom;
}

test('corpos usam SVG original, tamanhos cadastrados e layout exclusivo nas duas páginas', async () => {
  for (const admin of [false, true]) {
    const dom = await abrir(admin);
    try {
      const d = dom.window.document;
      assert.equal(d.querySelectorAll('.display-corpos').length, 3);
      assert.equal(d.querySelector('#catFem .item-card img').getAttribute('src'), '/api/itens/1/svg');
      assert.equal(d.querySelector('#catOlhos .item-card img').getAttribute('src'), 'miniatura.png');
      assert.equal(d.querySelector('#catFem [data-filtro-tamanho="30"]').textContent, 'Médio');
      assert.equal(d.querySelector('#catFem > .btn-card-add') !== null, admin);
    } finally { dom.window.close(); }
  }
});

test('filtrar tamanho preserva seleção, reinicia scroll e sincroniza subcategorias', async () => {
  const dom = await abrir();
  try {
    const d = dom.window.document;
    const painel = d.querySelector('#catFem');
    const trilha = painel.querySelector('.corpos-carrossel');
    const selecionado = painel.querySelector('[data-id="1"]');
    selecionado.classList.add('item-selecionado');
    trilha.scrollLeft = 80;
    painel.querySelector('[data-filtro-tamanho="20"]').click();
    assert.equal(trilha.scrollLeft, 0);
    assert.equal(selecionado.hidden, true);
    assert.ok(selecionado.classList.contains('item-selecionado'));
    assert.equal(painel.querySelectorAll('.item-card:not([hidden])').length, 1);
    assert.equal(d.querySelector('#catMasc [data-filtro-tamanho="20"]').getAttribute('aria-pressed'), 'true');
    painel.querySelector('[data-filtro-tamanho="30"]').click();
    assert.equal(painel.querySelector('.corpos-vazio').hidden, false);
    painel.querySelector('[data-filtro-tamanho="sem-tamanho"]').click();
    assert.equal(painel.querySelector('.item-card:not([hidden])').dataset.id, '3');
    painel.querySelector('[data-filtro-tamanho="todos"]').click();
    assert.equal(painel.querySelectorAll('.item-card:not([hidden])').length, 3);
    assert.equal(selecionado.hidden, false);
    assert.equal(painel.querySelector('.corpos-vazio').hidden, true);
  } finally { dom.window.close(); }
});
