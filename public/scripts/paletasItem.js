export const COR_PADRAO = '#808080';
export const LIMITE_GRUPOS = 40;
export const LIMITE_CORES = 40;
export const hexValido = cor => typeof cor === 'string' && /^#[0-9a-f]{6}$/i.test(cor);

// Paletas antigas (lista de HEX) representam a primeira camada colorida.
export function normalizarPaletas(valor) {
  if (!Array.isArray(valor)) throw new Error('Paleta de cores inválida.');
  const grupos = valor.length && valor.every(c => typeof c === 'string') ? [valor] : valor;
  if (grupos.length > LIMITE_GRUPOS || grupos.some(grupo =>
    !Array.isArray(grupo) || !grupo.length || grupo.length > LIMITE_CORES ||
    !grupo.every(hexValido))) {
    throw new Error('Cada categoria deve conter de 1 a 40 cores HEX válidas (até 40 categorias).');
  }
  return grupos.map(grupo => [...new Set(grupo.map(c => c.toUpperCase()))]);
}

export function coresIniciais(paletas) {
  // null representa uma camada ainda não alterada pelo usuário (cinza).
  return paletas.map(() => null);
}

// O pedido registra o HEX efetivamente exibido, inclusive o cinza inicial.
export function coresParaPedido(selecao) {
  return selecao.map(cor => cor ?? COR_PADRAO);
}

export function validarSelecao(paletas, selecao) {
  if (!Array.isArray(selecao) || selecao.length !== paletas.length ||
    selecao.some((cor, i) => cor !== null &&
      (!hexValido(cor) || (cor.toUpperCase() !== COR_PADRAO && !paletas[i].includes(cor.toUpperCase()))))) {
    throw new Error('As cores selecionadas não estão mais disponíveis. Volte ao armário.');
  }
  return selecao.map(cor => cor === null ? null : cor.toUpperCase());
}

export function aplicarCores(svg, selecao) {
  const paths = svg.querySelectorAll('path');
  selecao.forEach((escolha, indice) => {
    const cor = escolha ?? COR_PADRAO;
    if (!hexValido(cor) || !paths[indice + 1]) return;
    paths[indice + 1].setAttribute('fill', cor);
    paths[indice + 1].style.setProperty('fill', cor, 'important');
  });
}
