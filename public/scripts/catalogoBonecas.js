const grade = document.querySelector('#gradeCatalogo');
const filtros = document.querySelector('#catalogoFiltros');
const busca = document.querySelector('#buscaBonecas');
const ordem = document.querySelector('#ordenarBonecas');
const cards = [...grade.querySelectorAll('[data-produto]')].map(elemento => ({
  elemento,
  dados: JSON.parse(elemento.dataset.produto)
}));
const normalizar = valor => String(valor ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function atualizar() {
  const selecionados = new Map();
  filtros.querySelectorAll('[data-filtro]:checked').forEach(input => {
    const campo = input.dataset.filtro;
    if (!selecionados.has(campo)) selecionados.set(campo, []);
    selecionados.get(campo).push(input.value);
  });
  const termo = normalizar(busca.value.trim());
  const pontuar = dados => normalizar(dados.nome).includes(termo) ? 1 : 0;
  const ordenados = [...cards].sort((a, b) => {
    if (ordem.value === 'menor') return Number(a.dados.preco) - Number(b.dados.preco);
    if (ordem.value === 'maior') return Number(b.dados.preco) - Number(a.dados.preco);
    if (ordem.value === 'nome') return a.dados.nome.localeCompare(b.dados.nome, 'pt-BR');
    if (ordem.value === 'relevancia' && termo) return pontuar(b.dados) - pontuar(a.dados);
    return new Date(b.dados.criado_em) - new Date(a.dados.criado_em);
  });
  let total = 0;
  for (const { elemento, dados } of ordenados) {
    const texto = normalizar(`${dados.nome} ${dados.descricao ?? ''} ${dados.tipo ?? ''}`);
    const categorias = [...selecionados].every(([campo, valores]) => (Array.isArray(dados[campo]) ? dados[campo].some(v=>valores.includes(v)) : valores.includes(dados[campo])));
    const intervalos = ['preco', 'tamanho'].every(campo => {
      const min = document.querySelector(`#${campo}Min`).value;
      const max = document.querySelector(`#${campo}Max`).value;
      if (min === '' && max === '') return true;
      if (dados[campo] == null) return false;
      return (min === '' || Number(dados[campo]) >= Number(min)) &&
        (max === '' || Number(dados[campo]) <= Number(max));
    });
    elemento.hidden = !(texto.includes(termo) && categorias && intervalos);
    if (!elemento.hidden) total++;
    grade.append(elemento);
  }
  document.querySelector('#contagemBonecas').textContent = `${total} ${total === 1 ? 'boneca encontrada' : 'bonecas encontradas'}`;
  document.querySelector('#catalogoVazio').hidden = total !== 0;
}

busca.addEventListener('input', atualizar);
ordem.addEventListener('change', atualizar);
filtros.addEventListener('input', atualizar);
document.querySelector('#limparFiltros').addEventListener('click', () => {
  filtros.querySelectorAll('input').forEach(input => {
    if (input.type === 'checkbox') input.checked = false;
    else input.value = '';
  });
  busca.value = '';
  atualizar();
});
document.querySelector('#abrirFiltros').addEventListener('click', event => {
  const aberto = filtros.classList.toggle('catalogo-filtros-abertos');
  event.currentTarget.setAttribute('aria-expanded', String(aberto));
});
atualizar();
