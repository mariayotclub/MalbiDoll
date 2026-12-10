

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

    if (window.matchMedia('(max-width: 900px)').matches) definirFechado(true);
    botao.addEventListener('click', () => definirFechado(!menu.classList.contains('dashboard-menu-fechado')));
  });
});
