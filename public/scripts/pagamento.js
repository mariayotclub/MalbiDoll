(async () => {
  const config = document.getElementById('mpConfig')?.dataset;
  if (!config) return;
  const feedback = document.getElementById('pagamentoFeedback');
  const mensagem = sessionStorage.getItem("mp-feedback:"+config.numero);
  if(mensagem){feedback.textContent=mensagem;sessionStorage.removeItem("mp-feedback:"+config.numero);}
  const csrf = document.querySelector('meta[name="csrf-token"]').content;
  try {
    const builder = new MercadoPago(config.key,{locale:'pt-BR'}).bricks();
    if (config.pagar === 'true') {
      await builder.create('payment','paymentBrick_container',{
        initialization:{amount:Number(config.amount),payer:{email:config.email}},
        customization:{visual:{style:{theme:document.documentElement.dataset.tema==='escuro'?'dark':'default'}},paymentMethods:{creditCard:'all',bankTransfer:'all',ticket:'all',maxInstallments:12}},
        callbacks:{onReady:()=>{},onError:()=>{feedback.textContent='Não foi possível carregar o formulário de pagamento.';},onSubmit:async ({formData})=>{
          try {
            const response=await fetch('/pedidos/'+encodeURIComponent(config.numero)+'/pagar',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify(formData)});
            const data=await response.json();
            if(!response.ok)throw new Error(data.erro||'Não foi possível confirmar.');
          }catch(e){sessionStorage.setItem("mp-feedback:"+config.numero,e.message);feedback.textContent=e.message;}
          // Recarregar a partir do estado persistido, inclusive após resposta perdida.
          window.location.reload();
        }}
      });
    } else if(config.id) {
      await builder.create('statusScreen','statusScreenBrick_container',{
        initialization:{paymentId:Number(config.id)},callbacks:{onReady:()=>{},onError:()=>{feedback.textContent='Não foi possível exibir os dados da cobrança. Atualize o status.';}}
      });
    }
  }catch(e){feedback.textContent='Não foi possível carregar o Mercado Pago. Recarregue a página.';}
})();
