const normalizar = v => v.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
for (const grupo of document.querySelectorAll('[data-caracteristica]')) {
 const select = grupo.querySelector('[data-opcoes]');
 const valor = grupo.querySelector('[data-valor]');
 const nova = grupo.querySelector('[data-nova]');
 const cancelar = grupo.querySelector('[data-cancelar]');
 function modoNovo(ativo) {
  valor.hidden = !ativo;
  valor.style.display = ativo ? '' : 'none';
  valor.required = ativo;
  select.disabled = ativo;
  nova.hidden = ativo;
  cancelar.hidden = !ativo;
  valor.value = ativo ? '' : select.value;
  if (ativo) valor.focus();
 }
 select.addEventListener('change', () => { valor.value = select.value; });
 nova.addEventListener('click', () => modoNovo(true));
 cancelar.addEventListener('click', () => modoNovo(false));
 valor.addEventListener('change', () => {
  if (!select.disabled || !valor.value.trim()) return;
  const existente = Array.from(select.options).find(o => o.value && (valor.type === 'number' ? Number(o.value) === Number(valor.value) : normalizar(o.value) === normalizar(valor.value)));
  if (existente) { select.value = existente.value; modoNovo(false); }
 });
}
