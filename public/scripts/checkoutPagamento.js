(() => {
  const form = document.getElementById('formComprar');
  if (!form) return;
  const moeda = n => n.toLocaleString('pt-BR', {style:'currency',currency:'BRL'});
  function atualizarTotal() {
    const frete = document.querySelector('input[name="frete"]:checked');
    if (!frete) return;
    const valor = Number(frete.dataset.frete);
    document.getElementById('checkoutValorFrete').textContent = moeda(valor);
    document.getElementById('checkoutValorTotal').textContent = moeda(Number(form.dataset.subtotal) + valor);
  }
  document.querySelectorAll('input[name="frete"]').forEach(input => input.addEventListener('change', atualizarTotal));
  atualizarTotal();
  form.addEventListener('submit', () => { form.querySelector('button[type="submit"]').disabled = true; });
  window.addEventListener('pageshow', () => {
    const botao = form.querySelector('button[type="submit"]');
    botao.disabled = !document.querySelector('input[name="endereco_id"]:checked');
  });
})();
