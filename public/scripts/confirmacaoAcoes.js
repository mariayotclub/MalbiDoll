(() => {
  'use strict';

  const modal = document.getElementById('modalConfirmacaoAcao');
  if (!modal) return;

  const titulo = document.getElementById('tituloConfirmacaoAcao');
  const descricao = document.getElementById('descricaoConfirmacaoAcao');
  const cancelar = document.getElementById('cancelarConfirmacaoAcao');
  const aceitar = document.getElementById('aceitarConfirmacaoAcao');
  const formulariosLiberados = new WeakSet();
  let resolver = null;
  let focoAnterior = null;

  function fechar(confirmado) {
    if (!resolver) return;

    const finalizar = resolver;
    resolver = null;
    modal.close();

    if (focoAnterior?.isConnected) focoAnterior.focus();
    focoAnterior = null;
    finalizar(confirmado);
  }

  // Pode ser utilizado também por ações assíncronas, como a exclusão de chats.
  window.confirmarAcao = ({
    titulo: novoTitulo = 'Confirmar ação?',
    mensagem = 'Deseja continuar?',
    acao = 'Confirmar',
    perigo = false
  } = {}) => {
    // Impede que duas ações compartilhem o mesmo modal simultaneamente.
    if (resolver) return Promise.resolve(false);

    titulo.textContent = novoTitulo;
    descricao.textContent = mensagem;
    aceitar.textContent = acao;
    aceitar.classList.toggle('confirmacao-excluir', perigo);
    aceitar.classList.toggle('confirmacao-salvar', !perigo);
    focoAnterior = document.activeElement;

    return new Promise((resolve) => {
      resolver = resolve;
      modal.showModal();
      cancelar.focus();
    });
  };

  cancelar.addEventListener('click', () => fechar(false));
  aceitar.addEventListener('click', () => fechar(true));
  modal.addEventListener('cancel', (evento) => {
    evento.preventDefault();
    fechar(false);
  });
  modal.addEventListener('click', (evento) => {
    if (evento.target === modal) fechar(false);
  });

  // Formulários declarativos: preserva o botão original (name/value) ao reenviar.
  document.addEventListener('submit', async (evento) => {
    const formulario = evento.target;
    if (!(formulario instanceof HTMLFormElement)) return;

    if (formulariosLiberados.has(formulario)) {
      formulariosLiberados.delete(formulario);
      return;
    }

    const botao = evento.submitter;
    const configuracao = botao?.dataset.confirmacao
      ? botao.dataset
      : formulario.dataset.confirmacao
        ? formulario.dataset
        : null;
    if (!configuracao) return;

    evento.preventDefault();
    const confirmado = await window.confirmarAcao({
      titulo: configuracao.confirmacaoTitulo || 'Confirmar ação?',
      mensagem: configuracao.confirmacao,
      acao: configuracao.confirmacaoAcao || 'Confirmar',
      perigo: configuracao.confirmacaoPerigo === 'true'
    });
    if (!confirmado || !formulario.isConnected) return;

    formulariosLiberados.add(formulario);
    try {
      if (botao?.isConnected) {
        formulario.requestSubmit(botao);
      } else {
        formulario.requestSubmit();
      }
    } finally {
      // Se a validação impedir o novo evento submit, não mantém liberação futura.
      formulariosLiberados.delete(formulario);
    }
  }, true);
})();
