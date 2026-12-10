import { normalizarPaletas, coresIniciais, coresParaPedido, aplicarCores, pathsColoriveis, marcarContornos } from './paletasItem.js';
import { associarPontos, buscarPontos, categoriaDeformavel, deformarRoupa } from './deformacaoSVG.js';


import { elementosCilios, aplicarVisibilidadeCilios } from './ciliosSVG.js';

const boneca = {};
const ciliosPorItem = new Map();
const corpoPadrao = window.corpoPadrao;
let requisicaoCorpo = 0;
let corpoAtual = null;
const requisicoesItens = new Map();
const roupasSelecionadas = new Map();

const coresPorItem = new Map();
let pecaAtiva = null;
let grupoAtivo = null;
let ultimaSelecao = 0;
const painelCores = document.getElementById('coresArmario');
const pecasEquipadas = document.getElementById('pecasEquipadas');
const gruposCores = document.getElementById('gruposCores');
const opcoesCores = document.getElementById('opcoesCores');

function lerPaletas(card, svg) {
  try {
    const paletas = normalizarPaletas(JSON.parse(card?.dataset.cores || '[]'));
    return paletas.slice(0, pathsColoriveis(svg).length);
  } catch { return []; }
}

function registrosSelecionados() {
  return [corpoAtual, ...roupasSelecionadas.values()].filter(Boolean);
}

function atualizarCardsSelecionados() {
  const selecionados = new Set(registrosSelecionados().map(registro => registro.item.card));
  document.querySelectorAll('.item-card').forEach(card => {
    const selecionado = selecionados.has(card);
    card.classList.toggle('item-selecionado', selecionado);
    const botao = card.querySelector('.btn-remover-armario');
    if (botao) botao.hidden = !selecionado || card.dataset.categoria === 'Corpo';
    const botaoCilios = card.querySelector('.btn-cilios-armario');
    if (botaoCilios) {
      const registro = roupasSelecionadas.get(chaveItem(card.dataset.categoria, card.dataset.subcategoria));
      const ocultos = ciliosPorItem.get(Number(card.dataset.id)) === true;
      botaoCilios.hidden = !selecionado || !registro?.temCilios;
      botaoCilios.textContent = ocultos ? 'Mostrar cílios' : 'Ocultar cílios';
      botaoCilios.setAttribute('aria-label', botaoCilios.textContent);
      botaoCilios.setAttribute('aria-pressed', String(ocultos));
    }
  });
}

function atualizarPecasEquipadas(registros) {
  if (!pecasEquipadas) return;
  const foco = document.activeElement;
  const idFoco = foco?.closest('.peca-equipada')?.dataset.id;
  const scroll = pecasEquipadas.scrollTop;
  pecasEquipadas.replaceChildren();

  for (const registro of registros) {
    const { item } = registro;
    const nome = item.nome || `Item ${item.id}`;
    const miniatura = document.createElement('div');
    miniatura.className = 'peca-equipada';
    miniatura.dataset.id = String(item.id);

    const selecionar = document.createElement('button');
    selecionar.type = 'button';
    selecionar.className = 'peca-equipada-selecionar';
    selecionar.title = nome;
    selecionar.setAttribute('aria-label', `Selecionar ${nome}`);
    selecionar.setAttribute('aria-pressed', String(registro === pecaAtiva));
    const imagem = document.createElement('img');
    imagem.src = item.card?.querySelector('.svg-wrapper img')?.getAttribute('src') || `/api/itens/${item.id}/svg`;
    imagem.alt = '';
    selecionar.append(imagem);
    selecionar.addEventListener('click', () => {
      ++ultimaSelecao;
      atualizarPainelCores(registro);
    });
    miniatura.append(selecionar);

    if (item.categoria !== 'Corpo') {
      const remover = document.createElement('button');
      remover.type = 'button';
      remover.className = 'peca-equipada-remover';
      remover.title = `Remover ${nome}`;
      remover.setAttribute('aria-label', remover.title);
      remover.textContent = '×';
      remover.addEventListener('click', () => {
        removerItem(item.categoria, item.subcategoria, item.id);
        if (pecaAtiva) pecasEquipadas.querySelector(`[data-id="${pecaAtiva.item.id}"] .peca-equipada-selecionar`)?.focus();
      });
      miniatura.append(remover);
    }
    pecasEquipadas.append(miniatura);
  }
  pecasEquipadas.scrollTop = scroll;
  if (idFoco) {
    pecasEquipadas.querySelector(`[data-id="${idFoco}"] .peca-equipada-selecionar`)?.focus({ preventScroll: true });
  }
}

function atualizarPainelCores(preferido = pecaAtiva) {
  const registros = registrosSelecionados();
  if (!painelCores) return;

  const anterior = pecaAtiva;
  pecaAtiva = registros.includes(preferido) ? preferido : null;
  if (anterior !== pecaAtiva) grupoAtivo = null;

  painelCores.hidden = registros.length === 0;
  atualizarPecasEquipadas(registros);
  gruposCores.replaceChildren();
  gruposCores.hidden = !pecaAtiva?.paletas.length;
  opcoesCores.replaceChildren();
  opcoesCores.hidden = true;
  if (!pecaAtiva) return;

  const registro = pecaAtiva;
  registro.paletas.forEach((paleta, i) => {
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'cores-armario-numero';
    botao.textContent = i + 1;
    botao.setAttribute('aria-label', `Cor ${i + 1}`);
    botao.setAttribute('aria-controls', 'opcoesCores');
    botao.setAttribute('aria-expanded', String(grupoAtivo === i));
    botao.addEventListener('click', () => {
      if (pecaAtiva !== registro) return;
      grupoAtivo = grupoAtivo === i ? null : i;
      atualizarPainelCores();
      gruposCores.children[i]?.focus();
    });
    gruposCores.append(botao);

    if (grupoAtivo !== i) return;
    opcoesCores.hidden = false;
    opcoesCores.setAttribute('aria-label', `Opções da Cor ${i + 1}`);
    paleta.forEach((cor, j) => {
      const amostra = document.createElement('button');
      amostra.type = 'button';
      amostra.className = 'cores-armario-amostra';
      amostra.style.backgroundColor = cor;
      amostra.title = cor;
      amostra.setAttribute('aria-label', `Cor ${i + 1}: ${cor}`);
      amostra.setAttribute('aria-pressed', String(registro.selecao[i] === cor));
      amostra.addEventListener('click', () => {
        if (pecaAtiva !== registro) return;
        registro.selecao[i] = cor;
        coresPorItem.set(chaveCores(registro.item), [...registro.selecao]);
        const svg = registro.svg || registro.elemento.querySelector('svg');
        aplicarCores(svg, registro.selecao);
        atualizarPainelCores();
        opcoesCores.children[j]?.focus();
      });
      opcoesCores.append(amostra);
    });
  });
}

function chaveCores(item) {
  return item.categoria === 'Corpo' || item.card?.dataset.categoria === 'Corpo'
    ? 'corpo:compartilhado'
    : `item:${item.id}`;
}

function configurarPaletas(item, svg) {
  const paletas = lerPaletas(item.card, svg);
  const anteriores = coresPorItem.get(chaveCores(item));
  const selecao = anteriores
    ? paletas.map((paleta, i) => paleta.includes(anteriores[i]) ? anteriores[i] : null)
    : coresIniciais(paletas);
  return { paletas, selecao };
}

function chaveItem(categoria, subcategoria) {
  return JSON.stringify([categoria, subcategoria]);
}

async function carregarPontosSeguro(id) {
  try {
    return await buscarPontos(id);
  } catch (erro) {
    console.warn(erro);
    return {};
  }
}


function atualizarRoupa(registro) {
  const { elemento, item } = registro;
  const svg = criarSvg(item.imagem);
  configurarSvg(svg);
  aplicarCores(svg, registro.selecao);
  registro.temCilios = item.subcategoria === 'Olhos' && elementosCilios(svg).length > 0;
  if (registro.temCilios) aplicarVisibilidadeCilios(svg, ciliosPorItem.get(item.id) === true);
  else ciliosPorItem.delete(item.id);
  elemento.replaceChildren(svg);
  delete elemento.dataset.deformacao;
  if (!corpoAtual || !categoriaDeformavel(item.categoria)) return;
  const pares = associarPontos(item.pontos, corpoAtual.pontos);
  if (pares.length < 3) {
    elemento.dataset.deformacao = 'sem-ancoras-suficientes';
    return;
  }
  try {
    deformarRoupa(svg, corpoAtual.svg, pares);
    elemento.dataset.deformacao = 'tps';
  } catch (erro) {
    elemento.dataset.deformacao = 'incompativel';
    console.warn(erro.message);
  }
}

const container = document.getElementById("bonecaContainer");
container.style.position = "relative";

const camadaItens = document.createElement("div");

camadaItens.id = "camadaItens";
camadaItens.style.position = "absolute";
camadaItens.style.inset = "0";
camadaItens.style.width = "100%";
camadaItens.style.height = "100%";
camadaItens.style.pointerEvents = "none";

container.appendChild(camadaItens);

function configurarSvg(svg) {
  svg.style.position = "absolute";
  svg.style.inset = "0";
  svg.style.width = "100%";
  svg.style.height = "100%";
}

function criarSvg(conteudo) {
  const documento = new DOMParser().parseFromString(
    conteudo,
    "image/svg+xml"
  );

  if (documento.querySelector("parsererror")) {
    throw new Error("SVG inválido.");
  }

  const svg = documento.documentElement;

  if (svg.localName !== "svg" ||
    svg.namespaceURI !== "http://www.w3.org/2000/svg") {
    throw new Error("O conteúdo não é um SVG.");
  }

  marcarContornos(svg);

  return document.importNode(svg, true);
}

function trocarCorpo(item, ativarPainel = true) {
  const novoCorpo = criarSvg(item.imagem);

  novoCorpo.id = "svgBase";
  configurarSvg(novoCorpo);

  const anterior = container.querySelector("#svgBase");

  if (anterior) {
    anterior.replaceWith(novoCorpo);
  } else {
    container.insertBefore(novoCorpo, camadaItens);
  }

  const cores = configurarPaletas(item, novoCorpo);
  corpoAtual = { svg: novoCorpo, pontos: item.pontos || {}, item, ...cores };
  aplicarCores(novoCorpo, corpoAtual.selecao);
  for (const registro of roupasSelecionadas.values()) atualizarRoupa(registro);

  boneca.Corpo = {
    [item.subcategoria]: item.id
  };

  atualizarCardsSelecionados();
  atualizarPainelCores(ativarPainel ? corpoAtual : pecaAtiva);

}

async function carregarCorpoPadrao() {
  if (!corpoPadrao || !Number.isInteger(Number(corpoPadrao.id))) {

    return;
  }

  const versao = ++requisicaoCorpo;
  try {
    const [resposta, pontos] = await Promise.all([
      fetch(`/api/itens/${corpoPadrao.id}/svg`),
      carregarPontosSeguro(corpoPadrao.id)
    ]);
    if (!resposta.ok) throw new Error("Erro interno.");
    const imagem = await resposta.text();

    if (versao !== requisicaoCorpo) return;
    const card = document.querySelector(`.item-card[data-id="${Number(corpoPadrao.id)}"]`);
    trocarCorpo({ id: Number(corpoPadrao.id), nome: card?.dataset.nome, card, categoria: "Corpo", subcategoria: corpoPadrao.subcategoria, imagem, pontos }, ultimaSelecao === 0);
  } catch (erro) {
    console.error(erro);
  }
}

carregarCorpoPadrao();

function selecionarItem(item, ativarPainel = true) {
  const { id, categoria, subcategoria, imagem, z_index } = item;

  if (categoria === "Corpo") {
    trocarCorpo(item, ativarPainel);
    return;
  }

  if (!boneca[categoria]) {
    boneca[categoria] = {};
  }

  const svg = criarSvg(imagem);
  configurarSvg(svg);

  const novoItem = document.createElement("div");

  novoItem.dataset.categoria = categoria;
  novoItem.dataset.subcategoria = subcategoria;
  novoItem.style.position = "absolute";
  novoItem.style.inset = "0";
  novoItem.style.width = "100%";
  novoItem.style.height = "100%";
  novoItem.style.zIndex = Number(z_index) || 0;

  novoItem.appendChild(svg);

  const itemAnterior = [...camadaItens.children].find(
    elemento =>
      elemento.dataset.categoria === categoria &&
      elemento.dataset.subcategoria === subcategoria
  );

  if (itemAnterior) {
    itemAnterior.replaceWith(novoItem);
  } else {
    camadaItens.appendChild(novoItem);
  }

  const chave = chaveItem(categoria, subcategoria);
  const registro = { elemento: novoItem, item, ...configurarPaletas(item, svg) };
  roupasSelecionadas.set(chave, registro);
  atualizarRoupa(registro);
  atualizarPainelCores(ativarPainel ? registro : pecaAtiva);

  boneca[categoria][subcategoria] = id;
  atualizarCardsSelecionados();

}

function removerItem(categoria, subcategoria, id) {
  if (categoria === 'Corpo') return;
  const chave = chaveItem(categoria, subcategoria);
  const registro = roupasSelecionadas.get(chave);
  if (!registro || registro.item.id !== id) return;
  requisicoesItens.set(chave, (requisicoesItens.get(chave) || 0) + 1);
  roupasSelecionadas.delete(chave);
  const item = [...camadaItens.children].find(
    elemento =>
      elemento.dataset.categoria === categoria &&
      elemento.dataset.subcategoria === subcategoria
  );

  if (item) {
    item.remove();
  }

  if (boneca[categoria]) {
    delete boneca[categoria][subcategoria];

    if (Object.keys(boneca[categoria]).length === 0) {
      delete boneca[categoria];
    }
  }

  atualizarCardsSelecionados();
  atualizarPainelCores(registro === pecaAtiva ? null : pecaAtiva);

}

const cardsVinculados = new WeakSet();
function vincularCardsArmario() {
document.querySelectorAll(".item-card").forEach(card => {
  if(cardsVinculados.has(card))return;
  cardsVinculados.add(card);
  const id = Number(card.dataset.id);
  const categoria = card.dataset.categoria;
  const subcategoria = card.dataset.subcategoria;
  const chave = chaveItem(categoria, subcategoria);
  const botaoRemover = card.querySelector('.btn-remover-armario');
  const botaoCarrinho = card.querySelector('.btn-carrinho-armario');
  const botaoCilios = card.querySelector('.btn-cilios-armario');

  botaoCilios?.addEventListener('click', evento => {
    evento.stopPropagation();
    const registro = roupasSelecionadas.get(chave);
    if (registro?.item.id !== id || !registro.temCilios) return;
    ciliosPorItem.set(id, ciliosPorItem.get(id) !== true);
    atualizarRoupa(registro);
    atualizarCardsSelecionados();
  });

  botaoCarrinho?.addEventListener('click', async evento => {
    evento.stopPropagation();
    if (botaoCarrinho.disabled) return;

    botaoCarrinho.disabled = true;
    try {

      const equipado = registrosSelecionados().find(r => r.item.id === id);
      const anteriores = equipado?.selecao ?? coresPorItem.get(chaveCores({ id, categoria }));
      const cores = {};
      if (anteriores) {
        const paletas = normalizarPaletas(JSON.parse(card.dataset.cores || '[]'));
        cores[id] = coresParaPedido(paletas.map((paleta, i) => paleta.includes(anteriores[i]) ? anteriores[i] : null));
      }
      await enviarAoCarrinho({ modo: 'item', itens: [id], cores, ...dadosCilios([id]) });
    } catch (erro) {
      informarCarrinho(erro.message);
    } finally {
      botaoCarrinho.disabled = false;
    }
  });

  botaoRemover?.addEventListener('click', evento => {
    evento.stopPropagation();
    removerItem(categoria, subcategoria, id);
    card.focus();
  });

  card.addEventListener('keydown', evento => {
    if (evento.target !== card || !['Enter', ' '].includes(evento.key)) return;
    evento.preventDefault();
    card.click();
  });

  card.addEventListener("click", async evento => {
    if (evento.target.closest(
      ".btn-deletar-item, .btn-editar-item, .btn-remover-armario, .btn-carrinho-armario, .btn-cilios-armario"
    )) {
      return;
    }

    const selecaoPainel = ++ultimaSelecao;
    const versao = categoria === 'Corpo'
      ? ++requisicaoCorpo
      : (requisicoesItens.get(chave) || 0) + 1;
    if (categoria !== 'Corpo') requisicoesItens.set(chave, versao);

    const equipado = categoria === 'Corpo' ? corpoAtual : roupasSelecionadas.get(chave);
    if (equipado?.item.id === id) {
      atualizarPainelCores(equipado);
      return;
    }

    atualizarPainelCores(null);
    try {
      const [resposta, pontos] = await Promise.all([
        fetch(`/api/itens/${id}/svg`),
        categoria === 'Corpo' || categoriaDeformavel(categoria) ? carregarPontosSeguro(id) : Promise.resolve({})
      ]);

      if (!resposta.ok) {
        throw new Error("Erro interno.");
      }
      const imagem = await resposta.text();
      if (categoria === "Corpo" ? versao !== requisicaoCorpo : requisicoesItens.get(chave) !== versao) return;

      selecionarItem({
        id,
        card,
        nome: card.dataset.nome,
        categoria: card.dataset.categoria,
        subcategoria: card.dataset.subcategoria,
        imagem,
        pontos,
        z_index: Number(card.dataset.zindex)
      }, selecaoPainel === ultimaSelecao);
    } catch (erro) {
      console.error(erro);
    }
  });
});
}
vincularCardsArmario();

const valorTotalRodape = document.getElementById("valorTotal");
const finalizarPersonalizacao = document.getElementById("finalizarPersonalizacao");
const precosItens = new Map(
  [...document.querySelectorAll(".item-card")].map(card => [
    String(card.dataset.id),
    Number(card.dataset.preco) || 0
  ])
);

function atualizarTotalArmario() {
  const ids = Object.values(boneca).flatMap(subcategorias => Object.values(subcategorias));
  const total = ids.reduce((soma, id) => soma + (precosItens.get(String(id)) || 0), 0);

  if (valorTotalRodape) {
    valorTotalRodape.textContent = total.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL"
    });
  }
}


const observadorTotal = new MutationObserver(atualizarTotalArmario);
observadorTotal.observe(container, { childList: true, subtree: true });


function informarCarrinho(mensagem) {
  const status = document.getElementById('statusCarrinhoArmario');
  if (status) { status.textContent = mensagem; status.hidden = !mensagem; }
}
async function enviarAoCarrinho(dados) {
  informarCarrinho('');
  if (typeof window.malbiAdicionarPersonalizacao !== 'function') {
    throw new Error('Erro interno.');
  }
  const resultado = await window.malbiAdicionarPersonalizacao(dados);
  if (resultado === false) informarCarrinho('Erro interno.');
  return resultado;
}
const dadosCilios = ids => {
  const cilios = Object.fromEntries(ids.filter(id => ciliosPorItem.get(id) === true).map(id => [id, true]));
  return Object.keys(cilios).length ? { cilios } : {};
};
const dadosCarrinho = registros => ({
  ...dadosCilios(registros.map(r => r.item.id)),
  itens: [...new Set(registros.map(r => Number(r.item.id)))],
  cores: Object.fromEntries(registros.map(r => {
    const paletas = normalizarPaletas(JSON.parse(r.item.card?.dataset.cores || '[]'));
    return [r.item.id, coresParaPedido(paletas.map((paleta, i) => paleta.includes(r.selecao[i]) ? r.selecao[i] : null))];
  }))
});
const botaoBonecaCarrinho = document.getElementById('adicionarBonecaCarrinho');
botaoBonecaCarrinho?.addEventListener('click', async () => {
  if (botaoBonecaCarrinho.disabled) return;
  if (!corpoAtual) { informarCarrinho('Selecione um corpo e aguarde seu carregamento antes de adicionar a boneca.'); return; }
  botaoBonecaCarrinho.disabled = true;
  try { await enviarAoCarrinho({ modo: 'boneca', ...dadosCarrinho(registrosSelecionados()) }); }
  catch (erro) { informarCarrinho(erro.message); }
  finally { botaoBonecaCarrinho.disabled = false; }
});

if (finalizarPersonalizacao) {
  finalizarPersonalizacao.addEventListener("click", async () => {
    const itens = [...new Set(
      Object.values(boneca).flatMap(subcategorias => Object.values(subcategorias))
    )];

    if (!itens.length) {
      alert("Selecione pelo menos um item.");
      return;
    }

    finalizarPersonalizacao.disabled = true;

    try {
      const resposta = await fetch("/checkout/preparar", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": document.querySelector('meta[name="csrf-token"]')?.content || ""
        },
        body: JSON.stringify({
          itens,
          ...dadosCilios(itens),
          cores: Object.fromEntries(registrosSelecionados().map(r => [r.item.id, coresParaPedido(r.selecao)]))
        })
      });

      if (resposta.redirected) {
        window.location.href = resposta.url;
        return;
      }

      const tipoResposta = resposta.headers.get("content-type") || "";

      if (!tipoResposta.includes("application/json")) {
        if (resposta.status === 403) {
          throw new Error("Sua sessão expirou. Atualize a página e tente novamente.");
        }

        throw new Error("Erro interno.");
      }

      const resultado = await resposta.json();

      if (!resposta.ok) {
        throw new Error(resultado.erro || "Erro interno.");
      }
      window.location.href = resultado.destino;
    } catch (erro) {
      alert(erro.message);
      finalizarPersonalizacao.disabled = false;
    }
  });
}

atualizarTotalArmario();

window.malbiAtualizarCardsArmario = async (id) => {
  vincularCardsArmario();
  precosItens.clear();
  document.querySelectorAll('.item-card').forEach(card=>precosItens.set(card.dataset.id,Number(card.dataset.preco)||0));
  for(const registro of registrosSelecionados()) {
    if(String(registro.item.id)!==String(id))continue;
    const card=[...document.querySelectorAll('.item-card')].find(c=>c.dataset.id===String(id));
    if(!card) {
      if (registro.item.categoria === 'Corpo') {
        ++requisicaoCorpo;
        corpoAtual.svg.remove();
        corpoAtual = null;
        delete boneca.Corpo;
        atualizarPainelCores(null);
        document.querySelector('.item-card[data-categoria="Corpo"]')?.click();
      } else {
        removerItem(registro.item.categoria, registro.item.subcategoria, registro.item.id);
      }
      continue;
    }
    if(registro.item.categoria!=='Corpo'&&(registro.item.categoria!==card.dataset.categoria||registro.item.subcategoria!==card.dataset.subcategoria)) removerItem(registro.item.categoria,registro.item.subcategoria,registro.item.id);
    const resposta=await fetch(`/api/itens/${id}/svg`,{cache:'no-store'});
    if(!resposta.ok)continue;
    const pontos=await carregarPontosSeguro(Number(id));
    selecionarItem({id:Number(id),card,nome:card.dataset.nome,categoria:card.dataset.categoria,subcategoria:card.dataset.subcategoria,imagem:await resposta.text(),pontos,z_index:Number(card.dataset.zindex)},registro===pecaAtiva);
  }
  atualizarCardsSelecionados();atualizarTotalArmario();
};
