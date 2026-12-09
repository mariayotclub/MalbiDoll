import { normalizarPaletas, coresIniciais, coresParaPedido, aplicarCores } from './paletasItem.js';
import { associarPontos, buscarPontos, categoriaDeformavel, deformarRoupa } from './deformacaoSVG.js';

// O corpo só entra no pedido depois que seu SVG for carregado com sucesso.
const boneca = {};
const corpoPadrao = window.corpoPadrao;
let requisicaoCorpo = 0;
let corpoAtual = null;
const requisicoesItens = new Map();
const roupasSelecionadas = new Map();
// Memória por item, inclusive após removê-lo. Um reload recria este Map.
const coresPorItem = new Map();
let pecaAtiva = null;
let grupoAtivo = null;
let ultimaSelecao = 0;
const painelCores = document.getElementById('coresArmario');
const seletorPeca = document.getElementById('pecaCores');
const gruposCores = document.getElementById('gruposCores');
const opcoesCores = document.getElementById('opcoesCores');

function lerPaletas(card, svg) {
  try {
    const paletas = normalizarPaletas(JSON.parse(card?.dataset.cores || '[]'));
    return paletas.slice(0, svg.querySelectorAll('path').length);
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
  });
}

function registrosColoriveis() {
  return registrosSelecionados().filter(registro => registro.paletas.length);
}

function atualizarPainelCores(preferido = pecaAtiva) {
  const registros = registrosColoriveis();
  if (!painelCores) return;

  const anterior = pecaAtiva;
  pecaAtiva = registros.includes(preferido) ? preferido : null;
  if (anterior !== pecaAtiva) grupoAtivo = null;

  painelCores.hidden = !pecaAtiva;
  seletorPeca.replaceChildren();
  gruposCores.replaceChildren();
  opcoesCores.replaceChildren();
  opcoesCores.hidden = true;
  if (!pecaAtiva) return;

  for (const registro of registros) {
    const opcao = document.createElement('option');
    opcao.value = String(registro.item.id);
    opcao.textContent = registro.item.nome || `Item ${registro.item.id}`;
    opcao.selected = registro === pecaAtiva;
    seletorPeca.append(opcao);
  }
  seletorPeca.hidden = registros.length < 2;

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

seletorPeca?.addEventListener('change', () => {
  atualizarPainelCores(registrosColoriveis().find(r => String(r.item.id) === seletorPeca.value));
});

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
    console.warn('Não foi possível carregar as âncoras do item:', id, erro);
    return {};
  }
}

// Cada ajuste parte do SVG original, nunca de uma deformação anterior.
function atualizarRoupa(registro) {
  const { elemento, item } = registro;
  const svg = criarSvg(item.imagem);
  configurarSvg(svg);
  aplicarCores(svg, registro.selecao);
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
    console.warn('Roupa exibida sem deformação:', item.id, erro.message);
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

  const primeiroPath = svg.querySelector("path");
  if (primeiroPath) primeiroPath.classList.add("line");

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
  console.log("Boneca atual:", boneca);
}

async function carregarCorpoPadrao() {
  if (!corpoPadrao || !Number.isInteger(Number(corpoPadrao.id))) {
    console.warn("Nenhum corpo padrão definido no banco de dados.");
    return;
  }

  const versao = ++requisicaoCorpo;
  try {
    const [resposta, pontos] = await Promise.all([
      fetch(`/api/itens/${corpoPadrao.id}/svg`),
      carregarPontosSeguro(corpoPadrao.id)
    ]);
    if (!resposta.ok) throw new Error("Não foi possível carregar o corpo padrão.");
    const imagem = await resposta.text();
    // Não substitui um corpo escolhido durante o carregamento.
    if (versao !== requisicaoCorpo) return;
    const card = document.querySelector(`.item-card[data-id="${Number(corpoPadrao.id)}"]`);
    trocarCorpo({ id: Number(corpoPadrao.id), nome: card?.dataset.nome, card, categoria: "Corpo", subcategoria: corpoPadrao.subcategoria, imagem, pontos }, ultimaSelecao === 0);
  } catch (erro) {
    console.error("Erro ao carregar corpo padrão:", erro);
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

  console.log("Boneca atual:", boneca);
}

function removerItem(categoria, subcategoria, id) {
  if (categoria === 'Corpo') return;
  const chave = chaveItem(categoria, subcategoria);
  const registro = roupasSelecionadas.get(chave);
  if (!registro || registro.item.id !== id) return;
  roupasSelecionadas.delete(chave);
  atualizarPainelCores();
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
  console.log("Boneca atual:", boneca);
}

document.querySelectorAll(".item-card").forEach(card => {
  const id = Number(card.dataset.id);
  const categoria = card.dataset.categoria;
  const subcategoria = card.dataset.subcategoria;
  const chave = chaveItem(categoria, subcategoria);
  const botaoRemover = card.querySelector('.btn-remover-armario');
  const botaoCarrinho = card.querySelector('.btn-carrinho-armario');

  botaoCarrinho?.addEventListener('click', async evento => {
    evento.stopPropagation();
    if (botaoCarrinho.disabled || !window.malbiAdicionarPersonalizacao) return;

    // Comprar uma peça não altera o corpo, as roupas nem o painel de cores.
    const equipado = registrosSelecionados().find(r => r.item.id === id);
    const anteriores = equipado?.selecao ?? coresPorItem.get(chaveCores({ id, categoria }));
    const cores = {};
    if (anteriores) {
      // Completa as categorias não alteradas com o cinza padrão e revalida a paleta.
      const paletas = normalizarPaletas(JSON.parse(card.dataset.cores || '[]'));
      const selecao = paletas.map((paleta, i) => paleta.includes(anteriores[i]) ? anteriores[i] : null);
      cores[id] = coresParaPedido(selecao);
    }
    // Sem histórico de cores, o servidor aplica os padrões cadastrados.
    botaoCarrinho.disabled = true;
    try {
      await window.malbiAdicionarPersonalizacao({ modo: 'item', itens: [id], cores });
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
      ".btn-deletar-item, .btn-editar-item, .btn-remover-armario, .btn-carrinho-armario"
    )) {
      return;
    }
    // A última escolha controla o painel, independentemente da ordem das respostas.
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
        throw new Error("Não foi possível carregar o SVG.");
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
      console.error("Erro ao selecionar item:", erro);
    }
  });
});

// Resumo do rodapé: soma os preços dos itens efetivamente selecionados.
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

// Mantém o preço sincronizado também com o corpo padrão carregado assincronamente.
const observadorTotal = new MutationObserver(atualizarTotalArmario);
observadorTotal.observe(container, { childList: true, subtree: true });

// A boneca completa mantém a configuração de todos os itens equipados.
const dadosCarrinho = registros => ({
  itens:[...new Set(registros.map(r=>Number(r.item.id)))],
  cores:Object.fromEntries(registros.map(r=>[r.item.id,coresParaPedido(r.selecao)]))
});
document.getElementById('adicionarBonecaCarrinho')?.addEventListener('click',()=>{
  window.malbiAdicionarPersonalizacao?.({modo:'boneca',...dadosCarrinho(registrosSelecionados())});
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

        throw new Error("O servidor não retornou uma resposta válida para o checkout. Verifique as rotas e tente novamente.");
      }

      const resultado = await resposta.json();

      if (!resposta.ok) {
        throw new Error(resultado.erro || "Erro ao preparar compra.");
      }
      window.location.href = resultado.destino;
    } catch (erro) {
      alert(erro.message);
      finalizarPersonalizacao.disabled = false;
    }
  });
}

atualizarTotalArmario();
