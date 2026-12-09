(() => {
  'use strict';
  const grupos = [...document.querySelectorAll('[data-caracteristicas]')];
  if (!grupos.length) return;
  const normalizar = valor => String(valor).trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
  const chave = (campo, valor) => campo === 'tamanho' ? String(Number(String(valor).replace(',', '.'))) : normalizar(valor);
  const igual = (a,b) => a.campo === b.campo && chave(a.campo,a.valor) === chave(b.campo,b.valor);
  const catalogo = new Map();
  const id = item => `${item.campo}:${chave(item.campo,item.valor)}`;
  const guardar = item => catalogo.set(id(item), item);
  const titulos = JSON.parse(grupos[0].querySelector('[data-titulos-json]').dataset.titulosJson);
  JSON.parse(grupos[0].querySelector('[data-opcoes-json]').dataset.opcoesJson).forEach(guardar);
  ['sim','nao'].forEach(valor=>guardar({campo:'pcd',valor}));
  const controles = [];
  let ocupado = false;
  async function requisitar(acao,item,form) {
    const resposta = await fetch(`/admin/bonecas/caracteristicas/${acao}`, {
      method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json',Accept:'application/json','x-csrf-token':form.elements._csrf.value}, body:JSON.stringify(item)
    });
    const dados = await resposta.json().catch(()=>null);
    if (!resposta.ok || !dados || resposta.redirected) {
      const motivo = resposta.redirected || resposta.status === 401 || resposta.status === 403
        ? 'Sessão expirada ou sem autorização. Recarregue a página e entre novamente.'
        : `Não foi possível atualizar a característica${resposta.status ? ` (HTTP ${resposta.status})` : ''}.`;
      throw new Error(dados?.erro || motivo);
    }
    if (acao === 'excluir' && dados.ok !== true) throw new Error('O servidor não confirmou a exclusão. Confira se os arquivos do backend foram atualizados.');
    return dados;
  }
  function atualizarTodos() { controles.forEach(c=>c.render()); }
  for (const grupo of grupos) {
    const form = grupo.closest('form'), campo = grupo.querySelector('[data-campo]'), entrada = grupo.querySelector('[data-entrada]');
    const lista = grupo.querySelector('[data-lista]'), opcoes = grupo.querySelector('[data-opcoes]'), erro = grupo.querySelector('[data-erro]');
    const editor = grupo.querySelector('[data-editor]'), nova = grupo.querySelector('[data-nova]'), adicionar = grupo.querySelector('[data-adicionar]');
    const cancelar = grupo.querySelector('[data-cancelar]');
    let inicial = JSON.parse(lista.value), itens = inicial.slice();
    inicial.forEach(item=>{if(!catalogo.has(id(item)))guardar(item);});
    const mostrarErro = mensagem => { erro.textContent = mensagem || ''; };
    function fecharEditor() { editor.hidden=true; nova.setAttribute('aria-expanded','false'); entrada.value=''; }
    function selecionar(item,marcado) {
      const atual = itens.some(i=>igual(i,item));
      if (!marcado) itens=itens.filter(i=>!igual(i,item));
      else if (!atual) {
        if (['tamanho','pcd'].includes(item.campo)) itens=itens.filter(i=>i.campo!==item.campo);
        if (itens.filter(i=>i.campo===item.campo).length>=30 || itens.length>=180) { mostrarErro('Limite de características atingido.'); return false; }
        itens.push(item);
      }
      return true;
    }
    function render() {
      lista.value=JSON.stringify(itens);
      opcoes.replaceChildren();
      nova.hidden=campo.value==='pcd';
      campo.disabled=ocupado; nova.disabled=ocupado; entrada.disabled=ocupado; adicionar.disabled=ocupado; cancelar.disabled=ocupado;
      const valores=[...catalogo.values()].filter(i=>i.campo===campo.value).sort((a,b)=>a.valor.localeCompare(b.valor,'pt-BR',{numeric:true}));
      if(!valores.length){const p=document.createElement('p');p.className='admin-caracteristica-vazia';p.textContent='Nenhuma característica cadastrada.';opcoes.append(p);}
      for(const item of valores){
        const linha=document.createElement('div');linha.className='admin-caracteristica-linha';
        const label=document.createElement('label'); label.className='admin-caracteristica-selecao';
        const check=document.createElement('input');check.type='checkbox';check.checked=itens.some(i=>igual(i,item));check.disabled=ocupado;
        const nome=document.createElement('span');nome.textContent=item.campo==='pcd'?(item.valor==='sim'?'Sim':'Não'):item.valor;
        label.append(check,nome);linha.append(label);
        check.addEventListener('change',()=>{mostrarErro('');selecionar(item,check.checked);render();opcoes.querySelectorAll('input')[valores.indexOf(item)]?.focus();});
        if(item.campo!=='pcd'){
          const x=document.createElement('button');x.type='button';x.className='admin-caracteristica-excluir';x.textContent='X';x.disabled=ocupado;
          x.setAttribute('aria-label',`Excluir ${item.valor} do cadastro de ${titulos[item.campo]}`);
          x.addEventListener('click',async()=>{
            if(ocupado)return;
            try {
              const confirmado=await window.confirmarAcao({titulo:'Excluir característica?',mensagem:`Excluir “${item.valor}” do cadastro geral de ${titulos[item.campo]}? Esta opção será removida permanentemente de todas as bonecas que a utilizam. As demais características serão mantidas.`,acao:'Excluir',perigo:true});
              if(!confirmado||ocupado)return;
              ocupado=true;mostrarErro('');atualizarTodos();
              try {
                await requisitar('excluir',item,form);
                catalogo.delete(id(item));
                controles.forEach(c=>c.remover(item));
              } finally { ocupado=false;atualizarTodos(); }
            } catch(e) { mostrarErro(e.message); }
          });linha.append(x);
        }
        opcoes.append(linha);
      }
    }
    async function criar(){
      if(ocupado||editor.hidden)return;
      const valor=entrada.value.trim();if(!valor){mostrarErro('Digite uma característica.');entrada.focus();return;}
      const item={campo:campo.value,valor};
      if(item.campo==='tamanho'&&(!/^\d+(?:[.,]\d{1,2})?$/.test(valor)||Number(valor.replace(',','.'))<=0||Number(valor.replace(',','.'))>9999.99)){mostrarErro('Informe um tamanho válido em centímetros.');return;}
      if(catalogo.has(id(item))){mostrarErro('Esta opção já existe. Marque o quadrado ao lado dela.');return;}
      ocupado=true;mostrarErro('');atualizarTodos();
      try{const salvo=await requisitar('criar',item,form);guardar(salvo);selecionar(salvo,true);fecharEditor();}
      catch(e){mostrarErro(e.message);}
      finally{ocupado=false;atualizarTodos();if(!editor.hidden)entrada.focus();else nova.focus();}
    }
    campo.addEventListener('change',()=>{fecharEditor();mostrarErro('');render();});
    nova.addEventListener('click',()=>{editor.hidden=false;nova.setAttribute('aria-expanded','true');mostrarErro('');entrada.focus();});
    cancelar.addEventListener('click',()=>{fecharEditor();mostrarErro('');nova.focus();});
    adicionar.addEventListener('click',criar);
    entrada.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();criar();}});
    form.addEventListener('submit',e=>{if(ocupado||(!editor.hidden&&entrada.value.trim())){e.preventDefault();mostrarErro(ocupado?'Aguarde a atualização da característica.':'Adicione ou cancele a nova característica antes de salvar.');}});
    form.addEventListener('reset',()=>{queueMicrotask(()=>{itens=inicial.slice();fecharEditor();mostrarErro('');render();});});
    controles.push({render,remover(item){
      itens=itens.filter(i=>!igual(i,item));
      const mudou=inicial.some(i=>igual(i,item));
      inicial=inicial.filter(i=>!igual(i,item));
      if(mudou && grupo.dataset.bonecaId){
        const resumo=[...document.querySelectorAll('[data-resumo-caracteristicas]')].find(el=>el.dataset.resumoCaracteristicas===grupo.dataset.bonecaId);
        const gruposSalvos=new Map();
        for(const i of inicial){if(!gruposSalvos.has(i.campo))gruposSalvos.set(i.campo,[]);gruposSalvos.get(i.campo).push(i.campo==='pcd'?(i.valor==='sim'?'Sim':'Não'):i.valor);}
        if(resumo)resumo.textContent=[...gruposSalvos].map(([c,v])=>`${titulos[c]||c}: ${v.join(', ')}`).join(' · ')||'—';
      }
    }});
  }
  atualizarTodos();
})();
