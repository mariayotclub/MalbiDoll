(() => {
  'use strict';
  const normalizar = valor => String(valor ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();

  function inicializarFiltros() {
  for (const tabela of document.querySelectorAll('.dashboard-conteudo table:not([data-filtro-proprio])')) {
    if (tabela.dataset.filtroInicializado) continue;
    const corpo = tabela.tBodies[0];
    if (!corpo || !tabela.tHead) continue;
    tabela.dataset.filtroInicializado = "sim";
    const cabecalhos = [...tabela.tHead.rows[0].cells];
    const linhas = () => [...corpo.rows].filter(r=>r.cells.length>1);
    const caixa = document.createElement('div'); caixa.className = 'admin-filtros'; caixa.dataset.filtrosAutomaticos = '';
    const busca = document.createElement('input'); busca.type='search'; busca.placeholder='Pesquisar nesta tabela'; busca.setAttribute('aria-label','Pesquisar nesta tabela');
    const label = document.createElement('label'); label.append('Pesquisa',busca); caixa.append(label);
    const selects = [];
    for (const [i,th] of cabecalhos.entries()) {
      if (!/^(status|situação|publicação|visibilidade|estoque|categoria|tipo|ambiente|movimento|data|pagamento)$/i.test(th.textContent.trim())) continue;
      const valores = [...new Set(linhas().map(r=>r.cells[i]?.textContent.trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
      if (!valores.length || valores.length>100) continue;
      if (th.textContent.trim() === 'Visibilidade') { for (const v of ['Visível','Oculta']) if (!valores.includes(v)) valores.push(v); }
      const select=document.createElement('select'); select.add(new Option('Todos','')); for(const v of valores) select.add(new Option(v,v));
      const l=document.createElement('label'); l.append(th.textContent.trim(),select); caixa.append(l); selects.push({i,select});
    }
    const limpar=document.createElement('button'); limpar.type='button'; limpar.className='admin-secundario'; limpar.textContent='Limpar filtros'; caixa.append(limpar);
    const contador=document.createElement('span'); contador.className='admin-contagem'; contador.setAttribute('role','status'); caixa.append(contador);
    let wrap=tabela.parentElement;
    if (!wrap.matches('.dashboard-tabela-rolagem,.clientes-tabela,.pag-tabela-wrap,.pedidos-tabela-wrap,.tabela-wrap,.admin-tabela-rolagem') || wrap.querySelectorAll('table').length!==1) { const novo=document.createElement('div'); novo.className='admin-tabela-rolagem'; tabela.before(novo); novo.append(tabela); wrap=novo; }
    wrap.classList.add('admin-tabela-rolagem'); wrap.before(caixa); tabela.classList.add('admin-tabela');
    function filtrar(){ const termos=normalizar(busca.value).split(/\s+/).filter(Boolean); let n=0; for(const r of linhas()){ const texto=normalizar([...r.cells].filter((c,i)=>!/^ações$/i.test(cabecalhos[i]?.textContent.trim())).map(c=>c.textContent).join(' ')); r.hidden=!termos.every(t=>texto.includes(t)) || selects.some(({i,select})=>select.value && r.cells[i]?.textContent.trim()!==select.value); if(!r.hidden)n++; } contador.textContent=`${n} de ${linhas().length} registros`; }
    tabela.addEventListener('admin-dados-atualizados',filtrar); busca.addEventListener('input',filtrar); selects.forEach(({select})=>select.addEventListener('change',filtrar)); limpar.addEventListener('click',()=>{busca.value=''; selects.forEach(({select})=>select.value=''); filtrar(); busca.focus();}); filtrar();
  }
  }
  window.malbiFiltrosAdmin = inicializarFiltros;
  inicializarFiltros();
  if (window.malbiAdminDelegado) return;
  window.malbiAdminDelegado = true;
  document.addEventListener('click', e=>{
    const abrir=e.target.closest('[data-admin-abrir]');
    if(abrir){const modal=document.getElementById(abrir.dataset.adminAbrir); if(modal instanceof HTMLDialogElement){modal.querySelector('form[data-form-boneca]')?.reset(); modal.showModal();} return;}
    const fechar=e.target.closest('[data-admin-fechar]'); if(fechar){fechar.closest('dialog')?.close(); return;}
    if(e.target.matches('dialog.admin-modal') && e.target.open) e.target.close();
  });
})();
