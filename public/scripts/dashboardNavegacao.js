// A navegação completa permanece sempre visível nas páginas administrativas de desktop.
// Em telas menores e no editor, o usuário pode ocultar a lista temporariamente.
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.dashboard-menu').forEach(menu => {
    const botao = menu.querySelector('.dashboard-menu-toggle');
    const links = menu.querySelector('.dashboard-menu-links');
    const texto = menu.querySelector('.dashboard-menu-toggle-texto');

    if (!botao || !links || !texto) return;

    function definirFechado(fechado) {
      menu.classList.toggle('dashboard-menu-fechado', fechado);

      botao.setAttribute('aria-expanded', String(!fechado));
      botao.setAttribute(
        'aria-label',
        fechado ? 'Mostrar categorias administrativas' : 'Ocultar categorias administrativas'
      );
      texto.textContent = fechado ? 'Mostrar menu' : 'Ocultar';
    }
    // Evita que a navegação inteira anteceda o conteúdo nas telas pequenas.
    if (window.matchMedia('(max-width: 900px)').matches) definirFechado(true);
    botao.addEventListener('click', () => definirFechado(!menu.classList.contains('dashboard-menu-fechado')));
  });
});

// Somente atendimentos encaminhados à equipe entram no contador.
document.addEventListener('DOMContentLoaded', () => {
  const links = [...document.querySelectorAll('.dashboard-menu a[href="/admin/atendimento"]')];
  if (!links.length) return;

  let consultando = false;
  async function atualizarContador() {
    if (consultando || document.hidden) return;
    consultando = true;
    try {
      const resposta = await fetch('/api/admin/atendimento/pendentes', { cache: 'no-store' });
      if (!resposta.ok) return;
      const { total } = await resposta.json();
      if (!Number.isInteger(total) || total < 0) return;

      for (const link of links) {
        let contador = link.querySelector('.admin-contador');
        if (!total) {
          contador?.remove();
          continue;
        }
        if (!contador) {
          contador = document.createElement('span');
          contador.className = 'admin-contador';
          link.append(contador);
        }
        contador.textContent = String(total);
        contador.setAttribute('aria-label', `${total} pendentes`);
      }
    } catch (error) {
      // Preserva o último valor em caso de falha temporária de conexão.
    } finally {
      consultando = false;
    }
  }

  atualizarContador();
  setInterval(atualizarContador, 5000);
  document.addEventListener('visibilitychange', atualizarContador);
});
