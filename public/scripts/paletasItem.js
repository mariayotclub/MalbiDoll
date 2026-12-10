export const COR_PADRAO = '#808080';
export const LIMITE_GRUPOS = 40;
export const LIMITE_CORES = 40;
export const hexValido = cor => typeof cor === 'string' && /^#[0-9a-f]{6}$/i.test(cor);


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

  return paletas.map(() => null);
}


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

export function pathsContorno(svg) {
  const paths = Array.from(svg.querySelectorAll('path'));
  const explicitos = paths.filter(path => /^line/i.test(path.id || ''));
  if (explicitos.length) return explicitos;
  if (svg.querySelector('image') || paths.length < 2) return [];
  const marcados = paths.filter(path => path.classList.contains('line'));
  return marcados.length === 1 ? marcados : paths.slice(0, 1);
}

export function pathsColoriveis(svg) {
  const contornos = new Set(pathsContorno(svg));
  return Array.from(svg.querySelectorAll('path')).filter(path => !contornos.has(path));
}

export function marcarContornos(svg) {
  const contornos = new Set(pathsContorno(svg));
  for (const path of svg.querySelectorAll('path')) {
    path.classList.toggle('line', contornos.has(path));
  }
}


export function aplicarCores(svg, selecao) {
  const paths = pathsColoriveis(svg);
  selecao.forEach((escolha, indice) => {
    const cor = escolha ?? COR_PADRAO;
    if (!hexValido(cor) || !paths[indice]) return;
    paths[indice].classList.remove('line');
    paths[indice].setAttribute('fill', cor);
    paths[indice].style.setProperty('fill', cor, 'important');
  });
}
