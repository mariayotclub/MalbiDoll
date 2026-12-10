(() => {
  const ocupados=new WeakSet();
  document.addEventListener('submit',async e=>{
    const form=e.target;
    if(e.defaultPrevented||!['formCadastrarItem','formEditarItem'].includes(form.id)||ocupados.has(form))return;
    e.preventDefault(); ocupados.add(form);
    const botao=form.querySelector('button[type="submit"]');
    const dados=new FormData(form); if(botao)botao.disabled=true;
    form.querySelector('.item-erro')?.remove();
    let salvo=false;
    try {
      const r=await fetch(form.action,{method:'POST',body:dados,headers:{Accept:'application/json'}});
      if(!r.ok)throw new Error(await r.text());
      const info=await r.json();if(!info.sucesso)throw new Error('Não foi possível salvar.');
      salvo=true;
      const resposta=await fetch('/armario',{cache:'no-store'});if(!resposta.ok)throw new Error('Não foi possível atualizar o armário.');
      const pagina=new DOMParser().parseFromString(await resposta.text(),'text/html');
      const novo=[...pagina.querySelectorAll('.item-card')].find(c=>c.dataset.id===String(info.id));
      const antigo=[...document.querySelectorAll('.item-card')].find(c=>c.dataset.id===String(info.id));
      if(novo){
        const origem=novo.closest('.displayItens');const destino=document.getElementById(origem.id);
        if(destino){if(antigo)antigo.remove(); const trilha=destino.querySelector('.corpos-carrossel')||destino;trilha.insertBefore(novo,trilha.querySelector('.corpos-vazio,.btn-card-add')||null);}
      }else antigo?.remove();
      const categorias=pagina.getElementById('categoriasData');if(categorias&&window.categoriasData){const d=JSON.parse(categorias.dataset.categorias);window.categoriasData.splice(0,window.categoriasData.length,...d);}
      await window.malbiAtualizarCardsArmario?.(info.id);
      document.dispatchEvent(new Event('malbi:itens-atualizados'));
      form.closest('.modal-overlay').style.display='none'; form.reset(); form.dispatchEvent(new Event('malbi:limpar-editor'));
    }catch(err){const aviso=document.createElement('p');aviso.className='item-erro';aviso.setAttribute('role','alert');aviso.textContent=salvo?'Item salvo. Não foi possível atualizar a visualização.':err.message;botao?.before(aviso);}
    finally{ocupados.delete(form);if(botao)botao.disabled=false;}
  });
})();
