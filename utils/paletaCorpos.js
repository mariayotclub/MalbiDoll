import { JSDOM } from 'jsdom';
import { normalizarPaletas, pathsColoriveis } from '../public/scripts/paletasItem.js';

export function validarPaletaSvg(paletas, imagem, nome = 'Item') {
  if (!paletas.length) return;
  const dom = new JSDOM(imagem, { contentType: 'image/svg+xml' });
  try {
    const quantidade = pathsColoriveis(dom.window.document).length;
    if (paletas.length > quantidade) {
      throw new Error(`${nome}: o SVG permite somente ${quantidade} categorias de cor. Ajuste o SVG ou a paleta compartilhada.`);
    }
  } finally {
    dom.window.close();
  }
}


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
