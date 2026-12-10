window.malbiVisibilidadeBonecas = () => {
  'use strict';
  const feedback = document.getElementById('boneca-visibilidade-feedback');
  for (const form of document.querySelectorAll('[data-boneca-visibilidade]')) {
    if (form.dataset.visibilidadeInicializada) continue;
    form.dataset.visibilidadeInicializada='sim';
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button');
      if (button.disabled) return;
      const row = form.closest('tr');
      const status = row.querySelector('[data-visibilidade-status]');
      const campo = form.elements.ativo;
      button.disabled = true;
      row.setAttribute('aria-busy', 'true');
      feedback.textContent = '';
      feedback.classList.remove('admin-erro');
      try {
        const resposta = await fetch(form.action, {
          method: 'POST', headers: { Accept: 'application/json' },
          body: new URLSearchParams(new FormData(form)),
          credentials: 'same-origin'
        });
        const dados = await resposta.json().catch(() => null);
        if (!resposta.ok || !dados || typeof dados.ativo !== 'boolean' || String(dados.id) !== form.dataset.bonecaVisibilidade) {
          throw new Error(dados?.erro || 'Erro interno.');
        }
        const ativo = dados.ativo;
        status.dataset.ativo = String(ativo);
        status.textContent = ativo ? 'Visível' : 'Oculta';
        campo.value = String(!ativo);
        button.textContent = ativo ? 'Ocultar na loja' : 'Exibir na loja';
        const nome = row.cells[1].textContent.trim();
        button.setAttribute('aria-label', `${ativo ? 'Ocultar' : 'Exibir'} ${nome} na loja`);
        const checkbox = document.getElementById(`boneca-${dados.id}`)?.querySelector('input[name="ativo"]');
        if (checkbox) { checkbox.defaultChecked = ativo; checkbox.checked = ativo; }
        feedback.textContent = `${nome}: ${ativo ? 'visível' : 'oculta'} na loja.`;
        row.closest('table').dispatchEvent(new Event('admin-dados-atualizados'));
      } catch (erro) {
        feedback.textContent = erro.message;
        feedback.classList.add('admin-erro');
      } finally {
        button.disabled = false;
        row.removeAttribute('aria-busy');
      }
    });
  }
};
window.malbiVisibilidadeBonecas();
