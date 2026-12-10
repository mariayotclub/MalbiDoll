let catAtual = null;
let subcatAtual = null;

function trocarCat(botaoClick) {
  if (!botaoClick) return;
  catAtual = botaoClick.id;
  document.querySelectorAll('.quadrado > div[id^="cat"]').forEach(cat => {
    cat.style.display = 'none';
  });

  const categoria = document.getElementById('cat' + catAtual);
  if (!categoria) return;
  categoria.style.display = 'block';
  trocarsubCat(categoria.querySelector('.linhaSubCat button'));
}

function trocarsubCat(botaoClick) {
  if (!botaoClick) return;
  const categoria = botaoClick.closest('.quadrado > div');
  if (!categoria) return;
  const todos = botaoClick.dataset.todos === 'true';
  subcatAtual = todos ? null : botaoClick.id;
  const grade = categoria.querySelector('.grade-catalogo');

  categoria.querySelectorAll('.displayItens').forEach(painel => {
    const visivel = todos || painel.id === 'cat' + subcatAtual;
    painel.style.display = visivel ? (grade ? 'contents' : 'flex') : 'none';
    if (visivel && !grade) {
      document.dispatchEvent(new CustomEvent('malbi:subcategoria-alterada', { detail: painel }));
    }
  });
  if (grade) {
    grade.querySelectorAll('.btn-adicionar-todos').forEach(botao => { botao.hidden = !todos; });
    grade.querySelectorAll('.btn-adicionar-subcategoria').forEach(botao => { botao.hidden = todos; });
    grade.scrollTop = 0;
  }

  categoria.querySelectorAll('.linhaSubCat button').forEach(botao => {
    botao.setAttribute('aria-pressed', String(botao === botaoClick));
  });
  const subtitulo = categoria.querySelector('.subtitulo');
  if (subtitulo) subtitulo.textContent = botaoClick.dataset.nome || subcatAtual;
}

const btnCorpo = document.getElementById('Corpo');
if (btnCorpo) trocarCat(btnCorpo);
