(() => {
  document.addEventListener('click', evento => {
    const alvo = evento.target;
    const editar = alvo.closest('[data-editar-avaliacao]');
    if (editar) {
      document.getElementById(`editar-avaliacao-${editar.dataset.editarAvaliacao}`)?.showModal();
      return;
    }
    const denunciar = alvo.closest('[data-denuncia-abrir]');
    if (denunciar) {
      document.getElementById(denunciar.dataset.denunciaAbrir)?.showModal();
      return;
    }
    if (alvo.closest('[data-cancelar-edicao-avaliacao]')) {
      alvo.closest('dialog')?.close();
      return;
    }
    if (alvo.closest('.denuncia-fechar,.denuncia-cancelar')) alvo.closest('dialog')?.close();
    if (alvo.matches('dialog.denuncia-dialogo,dialog.avaliacao-dialogo')) alvo.close();
  });

  document.addEventListener('close', evento => {
    if (evento.target.matches?.('.avaliacao-dialogo')) evento.target.querySelector('form')?.reset();
  }, true);

  document.addEventListener('input', evento => {
    const campo = evento.target;
    if (campo.matches('.denuncia-dialogo textarea[name=detalhes]')) {
      const contador = campo.closest('dialog').querySelector('.denuncia-contador span');
      if (contador) contador.textContent = campo.value.length;
    }
    if (campo.matches('.avaliacao-dialogo input[type=file]') && campo.files.length) {
      const remover = campo.form.elements.remover_foto;
      if (remover) remover.checked = false;
    }
    if (campo.matches('.avaliacao-dialogo input[name=remover_foto]') && campo.checked) campo.form.elements.foto.value = '';
  });
})();
