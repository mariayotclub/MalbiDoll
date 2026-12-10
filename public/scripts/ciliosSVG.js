export function nomeCilios(valor) {
  return String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase() === 'cilios';
}

export function elementosCilios(svg) {
  return [...svg.querySelectorAll('*')].filter(elemento =>
    nomeCilios(elemento.getAttribute('id')) ||
    nomeCilios(elemento.getAttribute('data-parte')) ||
    nomeCilios(elemento.getAttributeNS('http://www.inkscape.org/namespaces/inkscape', 'label'))
  );
}

export function aplicarVisibilidadeCilios(svg, ocultos) {
  if (!ocultos) return;
  for (const elemento of elementosCilios(svg)) elemento.style.setProperty('display', 'none', 'important');
}

export function validarCilios(ids, cilios) {
  if (!cilios || typeof cilios !== 'object' || Array.isArray(cilios) ||
      Object.entries(cilios).some(([id, valor]) => !ids.includes(Number(id)) || String(Number(id)) !== id || typeof valor !== 'boolean')) {
    throw new Error('Seleção de cílios inválida.');
  }
}
