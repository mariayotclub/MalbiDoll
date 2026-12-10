window.malbiCheckoutPagamento = () => {
  const form = document.getElementById('formComprar');
  if (!form || form.dataset.freteInicializado) return;
  form.dataset.freteInicializado = 'sim';
  const opcoes = document.getElementById('checkoutFreteOpcoes');
  const mensagem = document.getElementById('checkoutFreteMensagem');
  const consultar = document.getElementById('checkoutRecalcularFrete');
  const botao = form.querySelector('button[type="submit"]');
  const moeda = n => n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const endereco = () => document.querySelector('input[name="endereco_id"]:checked');
  let requisicao, versao=0;
  function atualizarTotal() {
    const frete=opcoes.querySelector('input:checked');
    const valor=frete?Number(frete.dataset.frete):0;
    document.getElementById('checkoutValorFrete').textContent=frete?moeda(valor):'Selecione';
    document.getElementById('checkoutValorTotal').textContent=moeda(Number(form.dataset.subtotal)+valor);
    botao.disabled=!frete || !endereco() || form.dataset.nomeCompleto!=='sim';
  }
  async function carregarFrete() {
    const atual=++versao;
    requisicao?.abort();
    opcoes.replaceChildren();
    atualizarTotal();
    const selecionado=endereco();
    if(!selecionado){mensagem.textContent='Cadastre um endereço para consultar o frete.';consultar.disabled=true;return;}
    requisicao=new AbortController();
    consultar.disabled=true;
    mensagem.textContent='Consultando opções de entrega...';
    try {
      const r=await fetch('/checkout/frete',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json','X-CSRF-Token':form.elements._csrf.value},body:JSON.stringify({endereco_id:selecionado.value}),signal:requisicao.signal});
      if(r.status===429)throw new Error('Muitas consultas. Tente novamente em um minuto.');
      const dados=await r.json();
      if(atual!==versao || !form.isConnected)return;
      if(!r.ok)throw new Error(dados.erro || 'Não foi possível consultar o frete.');
      mensagem.textContent=dados.opcoes.length?'Escolha a modalidade de entrega.':'Nenhuma modalidade disponível para este endereço.';
      for(const opcao of dados.opcoes){
        const label=document.createElement('label');label.className='checkout-opcao checkout-frete-opcao';
        const input=document.createElement('input');input.type='radio';input.name='frete';input.setAttribute('form',form.id);input.required=true;input.value=opcao.token;input.dataset.frete=opcao.valor;
        const span=document.createElement('span');const nome=document.createElement('strong');nome.textContent=`${opcao.transportadora} — ${opcao.servico}`;
        const prazo=document.createElement('small');prazo.textContent=`Até ${opcao.prazo} dias úteis após o envio`;
        const preco=document.createElement('strong');preco.className='checkout-preco';preco.textContent=moeda(opcao.valor);
        span.append(nome,prazo);label.append(input,span,preco);opcoes.append(label);
      }
    } catch(e){if(atual===versao && form.isConnected && e.name!=='AbortError')mensagem.textContent=e instanceof SyntaxError?'Não foi possível consultar o frete. Recarregue a página.':e.message;}
    finally{if(atual===versao && form.isConnected){consultar.disabled=false;atualizarTotal();}}
  }
  opcoes.addEventListener('change',atualizarTotal);
  document.querySelectorAll('input[name="endereco_id"]').forEach(input=>input.addEventListener('change',carregarFrete));
  consultar.addEventListener('click',carregarFrete);
  form.addEventListener('submit',e=>{if(botao.disabled){e.preventDefault();return;}botao.disabled=true;});
  window.addEventListener('pageshow',e=>{if(form.isConnected && e.persisted)carregarFrete();});
  carregarFrete();
};
window.malbiCheckoutPagamento();
