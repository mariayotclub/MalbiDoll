import { JSDOM } from 'jsdom';
import { normalizarPaletas } from '../public/scripts/paletasItem.js';

export function validarPaletaSvg(paletas, imagem, nome = 'Item') {
  if (!paletas.length) return;
  const dom = new JSDOM(imagem, { contentType: 'image/svg+xml' });
  try {
    const quantidade = Math.max(0, dom.window.document.querySelectorAll('path').length - 1);
    if (paletas.length > quantidade) {
      throw new Error(`${nome}: o SVG permite somente ${quantidade} categorias de cor. Ajuste o SVG ou a paleta compartilhada.`);
    }
  } finally {
    dom.window.close();
  }
}

// Une opções por camada, sem mudar a ordem dos paths nem apagar cores existentes.
export function unirPaletasCorpos(corpos) {
  const grupos = [];
  for (const corpo of corpos) {
    normalizarPaletas(corpo.cores || []).forEach((grupo, i) => {
      grupos[i] = [...new Set([...(grupos[i] || []), ...grupo])];
    });
  }
  return normalizarPaletas(grupos);
}

export function escolherPaletaCorpo(compartilhada, enviada, alterada) {
  return normalizarPaletas((alterada ? enviada : compartilhada) || []);
}
