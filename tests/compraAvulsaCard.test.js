import test from 'node:test';
import assert from 'node:assert/strict';
import ejs from 'ejs';
import { JSDOM } from 'jsdom';

const categorias = [
  { id: 1, nome: 'Corpo', subcategorias: [{ id: 1, nome: 'Fem' }] },
  { id: 2, nome: 'Top', subcategorias: [{ id: 2, nome: 'Camisas' }] }
];
const itens = [
  { id: 1, nome: 'Corpo', categoria_id: 1, categoria_nome: 'Corpo', subcategoria_id: 1, preco: 10, z_index: 0, cores: [] },
  { id: 2, nome: 'Camisa A', categoria_id: 2, categoria_nome: 'Top', subcategoria_id: 2, preco: 20, z_index: 1, cores: [['#FF0000', '#00FF00']] },
  { id: 3, nome: 'Camisa B', categoria_id: 2, categoria_nome: 'Top', subcategoria_id: 2, preco: 30, z_index: 1, cores: [] }
];
const dados = { categorias, itens, usuario: null, csrfToken: 'teste', corpoPadrao: null, tamanhosCorpo: [] };
const abrir = async admin => new JSDOM(await ejs.renderFile('views/user/armarioUser.ejs', { ...dados, isAdmin: admin }), { runScripts: 'outside-only' });

test('ícone de compra em cada card do cliente, sem modal antigo ou botões de compra no admin', async () => {
  for (const admin of [false, true]) {
    const dom = await abrir(admin);
    try {
      const d = dom.window.document;
      assert.equal(d.querySelectorAll('.btn-carrinho-armario').length, admin ? 0 : itens.length);
      assert.equal(d.querySelector('#adicionarItensCarrinho'), null);
      assert.equal(d.querySelector('#dialogPecasCarrinho'), null);
      assert.equal(Boolean(d.querySelector('#adicionarBonecaCarrinho')), !admin);
      assert.equal(Boolean(d.querySelector('#finalizarPersonalizacao')), !admin);
      for (const botao of d.querySelectorAll('.btn-carrinho-armario')) {
        assert.ok(botao.querySelector('svg'));
        assert.match(botao.getAttribute('aria-label'), /Adicionar .+ ao carrinho/);
      }
    } finally { dom.window.close(); }
  }
});

test('compra apenas o card clicado, conserva cor e não altera a boneca', async () => {
  const dom = await abrir(false);
  const w = dom.window, d = w.document;
  const originais = new Map();
  const chamadas = [], acessos = [];
  const aguardar = () => new Promise(r => setTimeout(r, 0));
  w.corpoPadrao = { id: 1, subcategoria: 'Fem' };
  w.malbiAdicionarPersonalizacao = async dados => chamadas.push(dados);
  for (const [nome, valor] of Object.entries({ window: w, document: d, DOMParser: w.DOMParser, MutationObserver: w.MutationObserver,
    fetch: async url => { acessos.push(url); return { ok: true, text: async () => '<svg xmlns="http://www.w3.org/2000/svg"><path fill="#FFFFFF"/></svg>', json: async () => ({}) }; }
  })) { originais.set(nome, globalThis[nome]); globalThis[nome] = valor; }
  try {
    await import('../public/scripts/personalizaCorpo.js');
    await aguardar();
    const card = id => d.querySelector(`.item-card[data-id="${id}"]`);
    const comprar = id => card(id).querySelector('.btn-carrinho-armario').click();
    const antes = acessos.length;
    comprar(3); await aguardar();
    assert.deepEqual(chamadas.at(-1), { modo: 'item', itens: [3], cores: {} });
    assert.equal(acessos.length, antes);
    assert.equal(card(3).classList.contains('item-selecionado'), false);
    card(2).click(); await aguardar();
    d.querySelector('.cores-armario-numero').click();
    d.querySelectorAll('.cores-armario-amostra')[1].click();
    comprar(2); await aguardar();
    assert.deepEqual(chamadas.at(-1), { modo: 'item', itens: [2], cores: { 2: ['#00FF00'] } });
    assert.equal(card(2).classList.contains('item-selecionado'), true);
    card(2).querySelector('.btn-remover-armario').click(); await aguardar();
    comprar(2); await aguardar();
    assert.deepEqual(chamadas.at(-1), { modo: 'item', itens: [2], cores: { 2: ['#00FF00'] } });
    assert.equal(card(2).classList.contains('item-selecionado'), false);
    comprar(1); await aguardar();
    assert.deepEqual(chamadas.at(-1), { modo: 'item', itens: [1], cores: { 1: [] } });
    d.getElementById('adicionarBonecaCarrinho').click(); await aguardar();
    assert.deepEqual(chamadas.at(-1), { modo: 'boneca', itens: [1], cores: { 1: [] } });
  } finally {
    for (const [nome, valor] of originais) { if (valor === undefined) delete globalThis[nome]; else globalThis[nome] = valor; }
    dom.window.close();
  }
});
