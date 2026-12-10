document.addEventListener('DOMContentLoaded', () => {
  const lista = document.getElementById('listaItens');
  const pesquisa = document.getElementById('pesquisaItens');
  const categoria = document.getElementById('filtroCategoria');
  const subcategoria = document.getElementById('filtroSubcategoria');
  const adicionar = document.getElementById('adicionarItem');
  const vazio = document.getElementById('itensVazio');
  const status = document.getElementById('statusItens');
  const normalizar = valor => valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  function filtrar() {
    let total = 0;
    for (const card of lista.children) {
      card.hidden = !normalizar(card.dataset.nome).includes(normalizar(pesquisa.value.trim())) ||
        (categoria.value !== '' && categoria.value !== card.dataset.cat) ||
        (subcategoria.value !== '' && subcategoria.value !== card.dataset.subcat);
      if (!card.hidden) total++;
    }
    vazio.hidden = total !== 0;
    adicionar.dataset.categoriaId = categoria.value || String(window.categoriasData.find(cat => cat.subcategorias.some(sub => String(sub.id) === subcategoria.value))?.id || '');
    adicionar.dataset.subcategoriaId = subcategoria.value;
  }

  categoria.addEventListener('change', () => {
    subcategoria.replaceChildren(new Option('Todas', ''));
    const categorias = window.categoriasData.filter(cat => !categoria.value || String(cat.id) === categoria.value);
    for (const cat of categorias) {
      for (const sub of cat.subcategorias) {
        subcategoria.add(new Option(categoria.value ? sub.nome : `${cat.nome} — ${sub.nome}`, sub.id));
      }
    }
    filtrar();
  });
  document.getElementById('limparFiltrosItens').addEventListener('click', () => {
    pesquisa.value = '';
    categoria.value = '';
    categoria.dispatchEvent(new Event('change'));
    pesquisa.focus();
  });
  pesquisa.addEventListener('input', filtrar);
  subcategoria.addEventListener('change', filtrar);
  document.addEventListener('malbi:itens-atualizados', filtrar);
  categoria.dispatchEvent(new Event('change'));

  async function atualizarLista() {
    const resposta = await fetch('/admin/itens', { cache: 'no-store' });
    if (!resposta.ok) throw new Error('Erro interno.');
    const pagina = new DOMParser().parseFromString(await resposta.text(), 'text/html');
    const novaLista = pagina.getElementById('listaItens');
    if (!novaLista) throw new Error('Erro interno.');
    const novasCategorias = pagina.getElementById('categoriasData');
    if (novasCategorias) {
      const dados = JSON.parse(novasCategorias.dataset.categorias);
      window.categoriasData.splice(0, window.categoriasData.length, ...dados);
      document.getElementById('categoriasData').dataset.categorias = novasCategorias.dataset.categorias;
    }
    lista.replaceChildren(...novaLista.children);
    filtrar();
  }

  document.addEventListener('submit', async evento => {
    const form = evento.target;
    if (!['formCadastrarItem', 'formEditarItem'].includes(form.id) || evento.defaultPrevented) return;
    evento.preventDefault();
    const botao = form.querySelector('button[type="submit"]');
    form.querySelector('.item-erro')?.remove();
    const dados = new FormData(form);
    botao.disabled = true;
    let salvo = false;
    try {
      const resposta = await fetch(form.action, {
        method: 'POST',
        body: dados,
        headers: { Accept: 'application/json' }
      });
      if (!resposta.ok) throw new Error(await resposta.text());
      if (!(await resposta.json()).sucesso) throw new Error('Erro interno.');
      salvo = true;
      form.closest('.modal-overlay').style.display = 'none';
      form.reset();
      form.dispatchEvent(new Event('malbi:limpar-editor'));
      await atualizarLista();
      status.textContent = 'Item salvo com sucesso.';
    } catch (erro) {
      if (salvo) {
        status.textContent = 'Item salvo, mas não foi possível atualizar a lista. Recarregue a página.';
      } else {
        let aviso = form.querySelector('.item-erro');
        if (!aviso) {
          aviso = document.createElement('p');
          aviso.className = 'item-erro';
          aviso.setAttribute('role', 'alert');
          botao.before(aviso);
        }
        aviso.textContent = erro.message;
      }
    } finally {
      botao.disabled = false;
    }
  });
});
