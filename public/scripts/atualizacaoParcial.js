(() => {
  const ocupados = new WeakSet();
  const normalizar = url => new URL(url, location.href);
  const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content;
  const feedback = (texto, erro = false) => {
    let caixa = document.getElementById('malbiFeedbackAtualizacao');
    if (!caixa) {
      caixa = document.createElement('div'); caixa.id='malbiFeedbackAtualizacao';
      caixa.setAttribute('aria-live','polite'); document.body.append(caixa);
    }
    caixa.textContent=texto; caixa.classList.toggle('erro',erro); caixa.hidden=false;
    clearTimeout(caixa.timer); caixa.timer=setTimeout(()=>{caixa.hidden=true;},6000);
  };
  const html = async r => {
    if (!r.ok) throw new Error((await r.text()).replace(/<[^>]*>/g,' ').trim().slice(0,250)||`HTTP ${r.status}`);
    if (!r.headers.get('content-type')?.includes('text/html')) throw new Error('Resposta inesperada do servidor.');
    return new DOMParser().parseFromString(await r.text(),'text/html');
  };
  function atualizarMenu(pagina) {
    document.querySelectorAll('#dashboardMenuLinks a[href]').forEach(a=>{
      const novo=[...pagina.querySelectorAll('#dashboardMenuLinks a[href]')].find(b=>b.getAttribute('href')===a.getAttribute('href'));
      if (!novo) return;
      a.querySelector('.admin-contador')?.remove();
      const contador=novo.querySelector('.admin-contador'); if(contador)a.append(contador.cloneNode(true));
    });
  }
  function atualizarPerfil(pagina) {
    const perfil=document.getElementById('perfilPainel'), novo=pagina.getElementById('perfilPainel');
    if (!perfil||!novo) return;
    const detalhes=[...perfil.querySelectorAll('details[open]')].map(d=>d.querySelector(':scope > summary')?.textContent.trim());
    for (const seletor of ['.perfil-identidade','.perfil-acordeao-conteudo.perfil-subcategorias']) {
      const a=perfil.querySelector(seletor), b=novo.querySelector(seletor); if(a&&b)a.replaceWith(b);
    }
    perfil.querySelectorAll('details').forEach(d=>{if(detalhes.includes(d.querySelector(':scope > summary')?.textContent.trim()))d.open=true;});
    for (const id of ['modalPerfilNome','modalNomeCompleto','modalPerfilExibicao','modalPerfilApelido','modalPerfilEmail']) {
      const a=document.getElementById(id),b=pagina.getElementById(id); if(a&&b){a.value=b.value;a.defaultValue=b.value;}
    }
    const foto=document.getElementById('modalEditarFoto');
    if(foto){foto.querySelector('.confirmacao-remover-foto')?.remove();const nova=pagina.querySelector('#modalEditarFoto .confirmacao-remover-foto');if(nova)foto.querySelector('section').append(nova);}
    window.lucide?.createIcons();
  }
  function atualizarPrincipal(pagina, destino) {
    const atual=document.querySelector('main'),novo=pagina.querySelector('main');
    if(!atual||!novo) throw new Error('Não foi possível atualizar esta página.');
    const filtros=[...atual.querySelectorAll('[data-filtros-automaticos]')].map(f=>[...f.querySelectorAll('input,select')].map(i=>i.value));
    const rolagens=[...atual.querySelectorAll('.admin-tabela-rolagem,.dashboard-tabela-rolagem,.pedidos-tabela-wrap')].map(e=>[e.scrollLeft,e.scrollTop]);
    const checkout=destino.pathname==='/checkout';
    const valores=checkout?[...atual.querySelectorAll('[form="formComprar"]')].filter(e=>!['cpf','senha_compra','responsavel','nome_completo'].includes(e.name)).map(e=>({nome:e.name,valor:e.value,marcado:e.checked,tipo:e.type})):[];
    novo.querySelectorAll('script').forEach(s=>s.remove());
    atual.replaceWith(novo);
    if(destino.pathname.startsWith('/admin')) {
      document.querySelectorAll('dialog.admin-modal:not(#modalBloqueio)').forEach(d=>d.remove());
      pagina.querySelectorAll('dialog.admin-modal:not(#modalBloqueio)').forEach(d=>{if(!d.isConnected||!document.getElementById(d.id))document.body.append(d);});
      window.malbiFiltrosAdmin?.();
      window.malbiCaracteristicasBonecas?.();
      window.malbiVisibilidadeBonecas?.();
      window.malbiAbasEntregas?.(destino.searchParams.get('aba'));
      [...novo.querySelectorAll('[data-filtros-automaticos]')].forEach((f,j)=>[...f.querySelectorAll('input,select')].forEach((i,k)=>{const v=filtros[j]?.[k];if(v!==undefined&&(i.tagName!=='SELECT'||[...i.options].some(o=>o.value===v))){i.value=v;i.dispatchEvent(new Event('input'));i.dispatchEvent(new Event('change'));}}));
      [...novo.querySelectorAll('.admin-tabela-rolagem,.dashboard-tabela-rolagem,.pedidos-tabela-wrap')].forEach((e,i)=>{if(rolagens[i]){e.scrollLeft=rolagens[i][0];e.scrollTop=rolagens[i][1];}});
      atualizarMenu(pagina);
    }
    if(checkout){
      for(const e of novo.querySelectorAll('[form="formComprar"]')){
        if(e.name==='endereco_id')continue;
        const v=valores.find(v=>v.nome===e.name&&(e.type!=='radio'||v.valor===e.value));
        if(v){if(e.type==='radio'||e.type==='checkbox')e.checked=v.marcado;else e.value=v.valor;}
      }
      window.malbiCheckoutPagamento?.();
    }
    window.lucide?.createIcons();
  }
  window.malbiAtualizarPagina=async()=>{const r=await fetch(location.pathname+location.search,{cache:'no-store'});atualizarPrincipal(await html(r),normalizar(r.url));};
  document.addEventListener('submit',async evento=>{
    const form=evento.target;
    if(evento.defaultPrevented||!(form instanceof HTMLFormElement)||form.method.toLowerCase()!=='post'||!form.getAttribute('action')||form.hasAttribute('data-boneca-visibilidade'))return;
    const url=normalizar(form.action), atual=normalizar(location.href);
    if(url.origin!==atual.origin)return;
    const perfil=/^\/perfil\/(dados|nome-completo|foto(?:\/remover)?|senha|enderecos(?:\/\d+\/(?:editar|excluir|principal))?)$/.test(url.pathname);
    const admin=atual.pathname.startsWith('/admin')&&url.pathname.startsWith('/admin/')&&!atual.pathname.includes('/itens');
    const avaliar=/^\/pedidos\/[^/]+\/avaliar$/.test(url.pathname);
    const alterarAvaliacao=/^\/avaliacoes\/\d+\/(editar|excluir)$/.test(url.pathname);
    const cancelarPedido=/^\/pedidos\/[^/]+\/cancelar$/.test(url.pathname);
    const entrega=/^\/pedidos\/[^/]+\/entregue$/.test(url.pathname);
    const endereco=url.pathname==='/checkout/endereco';
    const denuncia=/^\/avaliacoes\/\d+\/denunciar$/.test(url.pathname);
    if(!perfil&&!admin&&!avaliar&&!alterarAvaliacao&&!entrega&&!cancelarPedido&&!endereco&&!denuncia)return;
    evento.preventDefault();
    if(ocupados.has(form))return; ocupados.add(form);
    const botao=evento.submitter;
    const dados=botao?new FormData(form,botao):new FormData(form);
    const multipart=form.enctype==='multipart/form-data';
    if(botao)botao.disabled=true; form.setAttribute('aria-busy','true');
    try{
      const r=await fetch(url.href,{method:'POST',body:multipart?dados:new URLSearchParams(dados),headers:{'x-csrf-token':csrf()||'',Accept:'text/html'},credentials:'same-origin'});
      const destino=normalizar(r.url);
      if(destino.pathname==='/login'||destino.pathname==='/conta-bloqueada'){location.assign(destino.href);return;}
      const pagina=await html(r);
      if(perfil){
        const msg=destino.searchParams.get('perfil_msg');
        const ok=!msg||/^(Dados atualizados|Nome completo atualizado|Foto removida|Senha alterada|Endereço (adicionado|atualizado|excluído|principal atualizado))\./.test(msg);
        if(ok) atualizarPerfil(pagina);
        const erroModal=form.querySelector('.confirmacao-erro');
        if(erroModal){erroModal.hidden=ok;erroModal.textContent=ok?'':msg;}
        form.querySelectorAll('input[type="password"]').forEach(input=>{input.value='';});
        if(ok && ['/perfil/dados','/perfil/nome-completo'].includes(url.pathname) && atual.pathname==='/checkout'){
          const resposta=await fetch(atual.href,{cache:'no-store'});
          atualizarPrincipal(await html(resposta),normalizar(resposta.url));
        }
        if(ok){form.closest('.confirmacao-fundo')?.querySelector('[data-fechar-modal-perfil]')?.click();if(form.closest('dialog')?.open)form.closest('dialog').close();}
        feedback(msg||'Alterações salvas.',!ok);
      }else if(denuncia){
        form.closest('dialog')?.close();form.reset();feedback('Denúncia enviada.');
      }else{
        if(destino.pathname!==atual.pathname){location.assign(destino.href);return;}
        const dialogo=form.closest('dialog'); if(dialogo?.open)dialogo.close();
        if(admin||entrega||cancelarPedido||endereco){
          if(admin&&atual.search&&atual.pathname===destino.pathname&&!destino.searchParams.has('aba')) {
            const filtrado=new URL(atual.href);for(const [k,v] of destino.searchParams)filtrado.searchParams.set(k,v);
            const rf=await fetch(filtrado.href,{cache:'no-store'});atualizarPrincipal(await html(rf),normalizar(rf.url));destino.search=filtrado.search;
          }else atualizarPrincipal(pagina,destino);
        }else if(avaliar||alterarAvaliacao){
          const item=form.closest('[data-avaliacao-item]');
          if(item){
            const novo=[...pagina.querySelectorAll('[data-avaliacao-item]')].find(e=>e.dataset.avaliacaoItem===item.dataset.avaliacaoItem);
            if(novo)item.replaceWith(novo);else atualizarPrincipal(pagina,destino);
          }else if(alterarAvaliacao){
            for(const seletor of ['#avaliacoes','.produto-info .estrelas-grandes']){
              const anterior=document.querySelector(seletor),novo=pagina.querySelector(seletor);
              if(anterior&&novo)anterior.replaceWith(novo);
            }
          }else atualizarPrincipal(pagina,destino);
          feedback(avaliar?'Sua avaliação foi publicada.':url.pathname.endsWith('/editar')?'Avaliação atualizada.':'Avaliação excluída.');
        }

        if(admin)history.replaceState(null,'',destino.pathname+destino.search);
        const alerta=pagina.querySelector('main [role="alert"]');
        if(alerta)feedback(alerta.textContent.trim(),true);
      }
    }catch(e){const erroModal=form.querySelector('.confirmacao-erro');if(erroModal){erroModal.hidden=false;erroModal.textContent=e.message;}feedback(e.message,true);}finally{ocupados.delete(form);form.removeAttribute('aria-busy');if(botao?.isConnected)botao.disabled=false;}
  });
})();
