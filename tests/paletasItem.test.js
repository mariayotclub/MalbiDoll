import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import ejs from 'ejs';
import { normalizarPaletas, coresIniciais, coresParaPedido, validarSelecao, aplicarCores } from '../public/scripts/paletasItem.js';

const svgTexto = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="#123456"/><g><path fill="#AAAAAA"/><path fill="#BBBBBB"/></g><path fill="#CCCCCC"/></svg>';

test('normaliza paletas antigas, mantém grupos independentes e remove duplicatas', () => {
  assert.deepEqual(normalizarPaletas(['#abcdef', '#ABCDEF']), [['#ABCDEF']]);
  assert.deepEqual(normalizarPaletas([['#abcdef'], ['#123456', '#ffffff']]), [['#ABCDEF'], ['#123456', '#FFFFFF']]);
  assert.deepEqual(normalizarPaletas([]), []);
  assert.throws(() => normalizarPaletas([[]]));
  assert.throws(() => normalizarPaletas([['red']]));
});

test('valida seleção por categoria e não aceita cor de outro grupo', () => {
  const paletas = [['#ABCDEF', '#FFFFFF'], ['#123456']];
  assert.deepEqual(coresIniciais(paletas), [null, null]);
  assert.deepEqual(coresParaPedido([null, '#123456']), ['#808080', '#123456']);
  assert.deepEqual(validarSelecao(paletas, ['#808080', '#808080']), ['#808080', '#808080']);
  assert.deepEqual(validarSelecao(paletas, [null, '#123456']), [null, '#123456']);
  assert.throws(() => validarSelecao(paletas, [false, '#123456']));
  assert.deepEqual(validarSelecao(paletas, ['#ffffff', '#123456']), ['#FFFFFF', '#123456']);
  assert.throws(() => validarSelecao(paletas, ['#123456', '#FFFFFF']));
  assert.throws(() => validarSelecao(paletas, ['#FFFFFF']));
});

test('colore o primeiro, segundo e terceiro path sem alterar stroke ou geometria', () => {
  const dom = new JSDOM(svgTexto, { contentType: 'image/svg+xml' });
  const svg = dom.window.document.documentElement;
  const paths = svg.querySelectorAll('path');
  paths[0].setAttribute('d', 'M0 0L2 2');
  paths[0].setAttribute('stroke', '#111111');
  paths[0].classList.add('line');
  aplicarCores(svg, ['#FF0000', '#00FF00', '#0000FF']);
  assert.deepEqual([...paths].map(p => p.getAttribute('fill')), ['#FF0000', '#00FF00', '#0000FF', '#CCCCCC']);
  assert.equal(paths[0].getAttribute('d'), 'M0 0L2 2');
  assert.equal(paths[0].getAttribute('stroke'), '#111111');
  assert.equal(paths[0].style.getPropertyPriority('fill'), 'important');
  dom.window.close();
});

test('aplica cinza só às camadas configuradas sem seleção e preserva os demais paths', () => {
  const dom = new JSDOM(svgTexto, { contentType: 'image/svg+xml' });
  const svg = dom.window.document.documentElement;
  aplicarCores(svg, coresIniciais([['#FF0000'], ['#00FF00']]));
  assert.deepEqual([...svg.querySelectorAll('path')].map(p => p.getAttribute('fill')),
    ['#808080', '#808080', '#BBBBBB', '#CCCCCC']);
  aplicarCores(svg, ['#FF0000', null]);
  assert.deepEqual([...svg.querySelectorAll('path')].map(p => p.getAttribute('fill')),
    ['#FF0000', '#808080', '#BBBBBB', '#CCCCCC']);
  dom.window.close();
});

test('um SVG de path único aceita a Cor 1 e todos os paths podem ser coloridos', () => {
  const dom = new JSDOM('<svg xmlns="http://www.w3.org/2000/svg"><path fill="#123456"/></svg>', { contentType: 'image/svg+xml' });
  try {
    const svg = dom.window.document.documentElement;
    aplicarCores(svg, coresIniciais([['#FF0000']]));
    assert.equal(svg.querySelector('path').getAttribute('fill'), '#808080');
    aplicarCores(svg, ['#FF0000']);
    assert.equal(svg.querySelector('path').getAttribute('fill'), '#FF0000');
  } finally { dom.window.close(); }
  const completo = new JSDOM(svgTexto, { contentType: 'image/svg+xml' });
  try {
    const svg = completo.window.document.documentElement;
    aplicarCores(svg, ['#111111', '#222222', '#333333', '#444444']);
    assert.deepEqual([...svg.querySelectorAll('path')].map(p => p.getAttribute('fill')), ['#111111', '#222222', '#333333', '#444444']);
  } finally { completo.window.close(); }
});

test('compila templates modificados e o componente compartilhado', () => {
  for (const arquivo of [
    'components/editorCores.ejs', 'components/modalCadastro.ejs', 'components/modalEdicao.ejs',
    'views/admin/itens.ejs', 'views/user/armarioUser.ejs', 'views/user/checkout.ejs',
    'views/user/detalhesPedido.ejs', 'views/admin/pedidos.ejs', 'views/admin/entregas.ejs', 'components/coresPedido.ejs'
  ]) {
    const url = new URL(`../${arquivo}`, import.meta.url);
    assert.doesNotThrow(() => ejs.compile(readFileSync(url, 'utf8'), { filename: url.pathname }));
  }
});

test('editor adiciona categorias, sincroniza HEX e restaura paletas de edição', async () => {
  const parcial = readFileSync(new URL('../components/editorCores.ejs', import.meta.url), 'utf8');
  const dom = new JSDOM(`<form id="formEditarItem">${parcial}</form>`);
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  try {
    await import('../public/scripts/editorCores.js');
    const campo = document.querySelector('[name="cores"]');
    document.querySelector('[data-adicionar-grupo]').click();
    document.querySelector('[data-adicionar-grupo]').click();
    assert.deepEqual(JSON.parse(campo.value), [['#FFFFFF'], ['#FFFFFF']]);
    assert.deepEqual([...document.querySelectorAll('.editor-cor-grupo strong')].map(t => t.textContent), ['Cor 1 · path 1', 'Cor 2 · path 2']);
    const codigo = document.querySelector('input[type="text"]');
    codigo.value = '#ff0000';
    codigo.dispatchEvent(new window.Event('input'));
    assert.deepEqual(JSON.parse(campo.value), [['#FF0000'], ['#FFFFFF']]);
    assert.equal(document.querySelector('input[type="color"]').value.toLowerCase(), '#ff0000');
    assert.equal(document.querySelector('[name="cores_alteradas"]').value, '1');
    document.querySelector('.editor-cor-grupo .cores-cabecalho button').click();
    assert.deepEqual(JSON.parse(campo.value), [['#FF0000', '#FFFFFF'], ['#FFFFFF']]);
    window.dispatchEvent(new window.CustomEvent('malbi:editar-cores', { detail: { cores: '["#123456"]' } }));
    assert.deepEqual(JSON.parse(campo.value), [['#123456']]);
    assert.equal(document.querySelector('[name="cores_alteradas"]').value, '0');
  } finally {
    delete globalThis.document;
    delete globalThis.window;
    dom.window.close();
  }
});

test('armário mantém as cores por peça, reaplica ao trocar corpo e envia a seleção ao checkout', async () => {
  const dom = new JSDOM(`
    <div id="bonecaContainer"></div>
    <aside id="coresArmario" hidden><select id="pecaCores"></select><div id="gruposCores"></div><div id="opcoesCores" hidden></div></aside>
    <div class="item-card" data-id="1" data-categoria="Corpo" data-subcategoria="Fem" data-preco="10" data-nome="Corpo" data-cores='[["#DDBBAA","#995533"]]'></div>
    <div class="item-card" data-id="2" data-categoria="Top" data-subcategoria="Camisas" data-preco="20" data-nome="Camisa" data-cores='[["#FF0000","#00FF00","#111111","#222222","#333333"],["#0000FF","#FFFFFF"]]'><button class="btn-remover-armario" hidden>X</button></div>
    <div class="item-card" data-id="3" data-categoria="Bottom" data-subcategoria="Saias" data-preco="30" data-nome="Saia" data-cores='[["#123456"]]'><button class="btn-remover-armario" hidden>X</button></div>
    <div class="item-card" data-id="4" data-categoria="Corpo" data-subcategoria="Fem" data-preco="10" data-nome="Outro corpo" data-cores='[["#DDBBAA","#995533"]]'></div>
    <div class="item-card" data-id="5" data-categoria="Top" data-subcategoria="Camisas" data-preco="20" data-nome="Outra camisa" data-cores='[["#ABCDEF"]]'><button class="btn-remover-armario" hidden>X</button></div>
    <div class="item-card" data-id="6" data-categoria="Extra" data-subcategoria="Geral" data-preco="5" data-nome="Sem paleta" data-cores='[]' tabindex="0"><button class="btn-remover-armario" hidden>X</button></div>
    <strong id="valorTotal"></strong><button id="finalizarPersonalizacao"></button>
  `);
  const originais = new Map();
  for (const [nome, valor] of Object.entries({
    window: dom.window, document: dom.window.document,
    DOMParser: dom.window.DOMParser, MutationObserver: dom.window.MutationObserver,
    alert: () => {}
  })) {
    originais.set(nome, globalThis[nome]);
    globalThis[nome] = valor;
  }
  let payload;
  let liberarSvg;
  const chamadasSvg = [];
  originais.set('fetch', globalThis.fetch);
  globalThis.fetch = async (url, opcoes) => {
    if (url.endsWith('/svg')) chamadasSvg.push(url);
    if (url === '/api/itens/3/svg' && liberarSvg === null) {
      await new Promise(resolve => { liberarSvg = resolve; });
    }
    if (url === '/checkout/preparar') {
      payload = JSON.parse(opcoes.body);
      return { ok: false, redirected: false, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ erro: 'Teste' }) };
    }
    return { ok: true, text: async () => svgTexto, json: async () => ({ pontos_referencia: {} }) };
  };
  dom.window.corpoPadrao = { id: 1, subcategoria: 'Fem' };
  const aguardar = () => new Promise(resolve => setImmediate(resolve));
  const escolher = async id => {
    document.querySelector(`.item-card[data-id="${id}"]`).click();
    await aguardar();
  };
  const card = id => document.querySelector(`.item-card[data-id="${id}"]`);
  const remover = id => card(id).querySelector('.btn-remover-armario').click();
  const preenchimentosCamisa = () => [...document.querySelectorAll('#camadaItens [data-categoria="Top"] path')].map(p => p.getAttribute('fill'));
  try {
    await import('../public/scripts/personalizaCorpo.js');
    await aguardar();
    assert.equal(document.querySelector('#svgBase path:nth-of-type(1)').getAttribute('fill'), '#808080');
    document.querySelector('.cores-armario-numero').click();
    document.querySelectorAll('.cores-armario-amostra')[1].click();
    await escolher(2);
    assert.equal(document.querySelector('#coresArmario').hidden, false);
    assert.equal(document.querySelectorAll('.cores-armario-numero').length, 2);
    assert.deepEqual(preenchimentosCamisa(), ['#808080', '#808080', '#BBBBBB', '#CCCCCC']);
    document.querySelectorAll('.cores-armario-numero')[0].click();
    assert.equal(document.querySelectorAll('.cores-armario-amostra').length, 5);
    assert.equal(document.querySelectorAll('.cores-armario-amostra[aria-pressed="true"]').length, 0);
    document.querySelectorAll('.cores-armario-amostra')[1].click();
    assert.deepEqual(preenchimentosCamisa(), ['#00FF00', '#808080', '#BBBBBB', '#CCCCCC']);
    document.querySelector('.item-card[data-id="3"]').click();
    assert.equal(document.querySelector('#coresArmario').hidden, true);
    assert.equal(document.querySelectorAll('.cores-armario-amostra').length, 0);
    await aguardar();
    assert.equal(document.querySelector('#pecaCores').value, '3');
    assert.equal(document.querySelectorAll('.cores-armario-numero').length, 1);
    const seletor = document.querySelector('#pecaCores');
    seletor.value = '2';
    seletor.dispatchEvent(new window.Event('change'));
    assert.equal(document.querySelectorAll('.cores-armario-numero').length, 2);
    await escolher(4);
    assert.equal(document.querySelectorAll('#svgBase path')[0].getAttribute('fill'), '#995533');
    assert.deepEqual(preenchimentosCamisa(), ['#00FF00', '#808080', '#BBBBBB', '#CCCCCC']);
    document.querySelector('#finalizarPersonalizacao').click();
    await aguardar();
    assert.equal(document.querySelector('#coresArmario').hidden, false);
    assert.deepEqual(payload.cores, { 2: ['#00FF00', '#808080'], 3: ['#808080'], 4: ['#995533'] });
    assert.equal(card(4).classList.contains('item-selecionado'), true);
    assert.equal(card(1).classList.contains('item-selecionado'), false);
    assert.equal(card(4).querySelector('.btn-remover-armario'), null);
    const chamadasAntes = chamadasSvg.length;
    await escolher(2);
    assert.equal(document.querySelector('#pecaCores').value, '2');
    assert.equal(card(2).querySelector('.btn-remover-armario').hidden, false);
    assert.deepEqual(preenchimentosCamisa(), ['#00FF00', '#808080', '#BBBBBB', '#CCCCCC']);
    document.querySelector('.cores-armario-numero').click();
    await escolher(2);
    assert.equal(document.querySelector('#opcoesCores').hidden, false);
    assert.equal(chamadasSvg.length, chamadasAntes);
    remover(3);
    assert.equal(card(3).querySelector('.btn-remover-armario').hidden, true);
    assert.equal(document.querySelector('#pecaCores').value, '2');
    assert.equal(document.querySelector('#opcoesCores').hidden, false);
    remover(2);
    assert.equal(card(2).querySelector('.btn-remover-armario').hidden, true);
    assert.equal(document.querySelector('#coresArmario').hidden, true);
    assert.equal(preenchimentosCamisa().length, 0);
    await aguardar();
    assert.equal(document.querySelector('#valorTotal').textContent.replace(/\s/g, ''), 'R$10,00');
    // A saia termina de carregar depois da camisa: não pode assumir o painel.
    liberarSvg = null;
    document.querySelector('.item-card[data-id="3"]').click();
    await escolher(2);
    assert.equal(document.querySelector('#pecaCores').value, '2');
    liberarSvg();
    await aguardar();
    assert.equal(document.querySelector('#pecaCores').value, '2');
    assert.equal(document.querySelectorAll('.cores-armario-numero').length, 2);
    assert.deepEqual(preenchimentosCamisa(), ['#00FF00', '#808080', '#BBBBBB', '#CCCCCC']);
    // Substituição na mesma subcategoria não perde a escolha da camisa anterior.
    await escolher(5);
    assert.equal(card(2).querySelector('.btn-remover-armario').hidden, true);
    assert.equal(card(5).querySelector('.btn-remover-armario').hidden, false);
    assert.deepEqual(preenchimentosCamisa(), ['#808080', '#AAAAAA', '#BBBBBB', '#CCCCCC']);
    await escolher(2);
    assert.deepEqual(preenchimentosCamisa(), ['#00FF00', '#808080', '#BBBBBB', '#CCCCCC']);
    document.querySelectorAll('.cores-armario-numero')[0].click();
    assert.equal(document.querySelectorAll('.cores-armario-amostra[aria-pressed="true"]').length, 1);
    document.querySelectorAll('.cores-armario-amostra')[0].click();
    await escolher(5);
    await escolher(2);
    assert.deepEqual(preenchimentosCamisa(), ['#FF0000', '#808080', '#BBBBBB', '#CCCCCC']);
    await escolher(4);
    assert.equal(document.querySelector('#pecaCores').value, '4');
    assert.equal(document.querySelectorAll('.cores-armario-numero').length, 1);
    assert.equal(document.querySelector('#opcoesCores').hidden, true);
    assert.equal(document.querySelectorAll('#svgBase path')[0].getAttribute('fill'), '#995533');
    await escolher(2);
    assert.equal(document.querySelector('#pecaCores').value, '2');
    assert.equal(document.querySelectorAll('.cores-armario-numero').length, 2);
    card(6).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await aguardar();
    assert.equal(document.querySelector('#coresArmario').hidden, true);
    assert.equal(document.querySelectorAll('.cores-armario-numero').length, 0);
    assert.equal(card(6).querySelector('.btn-remover-armario').hidden, false);
    remover(6);
    await escolher(2);
    assert.equal(document.querySelector('#pecaCores').value, '2');
    // Simula uma nova inicialização da página: o estado não usa armazenamento persistente.
    document.querySelector('#camadaItens').remove();
    document.querySelector('#svgBase').remove();
    for (const card of document.querySelectorAll('.item-card')) card.replaceWith(card.cloneNode(true));
    await import('../public/scripts/personalizaCorpo.js?reload');
    await aguardar();
    await escolher(2);
    assert.deepEqual(preenchimentosCamisa(), ['#808080', '#808080', '#BBBBBB', '#CCCCCC']);
  } finally {
    for (const [nome, valor] of originais) {
      if (valor === undefined) delete globalThis[nome];
      else globalThis[nome] = valor;
    }
    dom.window.close();
  }
});
