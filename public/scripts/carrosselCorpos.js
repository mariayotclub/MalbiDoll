(() => {
  const paineis = [...document.querySelectorAll('.display-corpos')];
  let tamanhoAtivo = 'todos';
  const movimentoReduzido = window.matchMedia('(prefers-reduced-motion: reduce)');

  const cardsVisiveis = painel => [...painel.querySelectorAll('.corpos-carrossel > .item-card:not([hidden])')];

  function atualizarNavegacao(painel) {
    const trilha = painel.querySelector('.corpos-carrossel');
    const cards = cardsVisiveis(painel);
    const anterior = painel.querySelector('[data-direcao-corpos="-1"]');
    const proximo = painel.querySelector('[data-direcao-corpos="1"]');
    const contagem = painel.querySelector('.corpos-contagem');
    const maximo = Math.max(0, trilha.scrollWidth - trilha.clientWidth);
    anterior.disabled = !cards.length || trilha.scrollLeft <= 1;
    proximo.disabled = !cards.length || trilha.scrollLeft >= maximo - 1;
    const inicio = cards.findIndex(card => card.getBoundingClientRect().right > trilha.getBoundingClientRect().left + 6);
    const texto = cards.length ? `${Math.max(0, inicio) + 1}–${Math.min(cards.length, Math.max(0, inicio) + 3)} de ${cards.length}` : '0 corpos';
    if (contagem.textContent !== texto) contagem.textContent = texto;
  }

  function aplicarFiltro(painel, reiniciar = false) {
    painel.querySelectorAll('[data-filtro-tamanho]').forEach(botao => {
      botao.setAttribute('aria-pressed', String(botao.dataset.filtroTamanho === tamanhoAtivo));
    });
    painel.querySelectorAll('.corpos-carrossel > .item-card').forEach(card => {
      const tamanho = card.dataset.tamanhoCorpoId || 'sem-tamanho';
      card.hidden = tamanhoAtivo !== 'todos' && tamanho !== tamanhoAtivo;
    });
    const trilha = painel.querySelector('.corpos-carrossel');
    painel.querySelector('.corpos-vazio').hidden = cardsVisiveis(painel).length > 0;
    if (reiniciar) trilha.scrollLeft = 0;
    atualizarNavegacao(painel);
  }

  for (const painel of paineis) {
    const trilha = painel.querySelector('.corpos-carrossel');
    painel.querySelectorAll('[data-filtro-tamanho]').forEach(botao => {
      botao.addEventListener('click', () => {
        tamanhoAtivo = botao.dataset.filtroTamanho;
        paineis.forEach(p => aplicarFiltro(p, true));
      });
    });
    painel.querySelectorAll('[data-direcao-corpos]').forEach(botao => {
      botao.addEventListener('click', () => {
        const cards = cardsVisiveis(painel);
        if (!cards.length) return;
        const passo = cards.length > 1
          ? cards[1].getBoundingClientRect().left - cards[0].getBoundingClientRect().left
          : cards[0].getBoundingClientRect().width;
        trilha.scrollBy({ left: 3 * passo * Number(botao.dataset.direcaoCorpos), behavior: movimentoReduzido.matches ? 'auto' : 'smooth' });
      });
    });
    trilha.addEventListener('scroll', () => atualizarNavegacao(painel), { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => atualizarNavegacao(painel)).observe(trilha);
    } else {
      window.addEventListener('resize', () => atualizarNavegacao(painel));
    }
    aplicarFiltro(painel, true);
  }
  document.addEventListener('malbi:subcategoria-alterada', evento => {
    if (paineis.includes(evento.detail)) aplicarFiltro(evento.detail, true);
  });
  document.addEventListener('malbi:itens-atualizados', () => paineis.forEach(p => aplicarFiltro(p)));
})();
