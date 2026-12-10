(() => {
  const painel=document.getElementById('stripePagamentoPendente');
  if(!painel) return;
  let consultando=false;
  const consultar=async()=>{
    if(consultando)return;
    consultando=true;
    try {
      const resposta=await fetch(painel.dataset.statusUrl,{cache:'no-store',headers:{Accept:'application/json'}});
      if(!resposta.ok || resposta.redirected) return;
      const {status}=await resposta.json();
      if(!['aguardando','pendente'].includes(status)) {
        const pagina=await fetch(location.href,{cache:'no-store'});
        if(!pagina.ok || pagina.redirected) return;
        const novo=new DOMParser().parseFromString(await pagina.text(),'text/html').querySelector('main');
        if(!novo)return;
        document.querySelector('main').replaceWith(novo);
        clearInterval(timer);
      }
    } catch {} finally {consultando=false;}
  };
  const timer=setInterval(consultar,3000);
  consultar();
})();
