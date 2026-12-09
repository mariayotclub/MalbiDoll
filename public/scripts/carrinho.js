(() => {
  if (window.malbiCarrinhoInicializado) return;
  window.malbiCarrinhoInicializado = true;
  let itens = [], ocupado = false;
  const selecionados = new Map();
  try { localStorage.removeItem('malbidoll_carrinho_v1'); } catch {}

  const $ = id => document.getElementById(id);
  const painel = $('carrinhoPainel');
  const fundo = $('carrinhoFundo');
  const lista = $('listaCarrinho');
  const finalizar = $('finalizarCarrinho');

  if (!painel || !fundo || !lista) return;

  const dinheiro = n => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const logado = Boolean(painel.dataset.usuario);
  const csrf = painel.dataset.csrf;
  const conta = painel.dataset.usuario;
  let versao=0, carregado=false;
  const chaveSelecao='malbi_selecao_carrinho_'+conta;
  if(logado)try {for(const [chave,qtd] of JSON.parse(sessionStorage.getItem(chaveSelecao)||'[]'))if(typeof chave==='string'&&Number.isInteger(qtd)&&qtd>=0)selecionados.set(chave,qtd);}catch{}
  function guardarSelecao(){if(logado&&carregado)try{sessionStorage.setItem(chaveSelecao,JSON.stringify([...selecionados]));}catch{}}
  function erro(mensagem) { const el=$('erroCarrinho'); el.textContent=mensagem; el.hidden=!mensagem; }
  async function carregar() {
    if (!logado || ocupado) return;
    const atual=++versao;
    try { const r=await fetch('/api/carrinho',{cache:'no-store',headers:{'X-Carrinho-Conta':conta}}); if(atual!==versao)return; if(r.status===401||r.status===409){itens=[];render();return;} if(!r.ok)throw Error('Não foi possível carregar o carrinho.'); const dados=await r.json();if(atual===versao){itens=dados;carregado=true;render();} }
    catch(e){if(atual===versao){erro(e.message);}}
  }
  async function alterar(id, dados, personalizacao = false) {
    if (!logado) { if(personalizacao){erro('Entre na sua conta antes de salvar a personalização.'); abrir(); return;} location.href='/login?retorno='+encodeURIComponent(location.pathname); return; }
    if (ocupado) return;
    ocupado=true;versao++;erro('');render();
    try { const r=await fetch('/api/carrinho/'+id,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'X-Carrinho-Conta':conta},body:JSON.stringify(dados)}); const v=await r.json(); if(!r.ok){if(r.status===401||r.status===409){itens=[];render();}throw Error(v.erro||'Não foi possível alterar o carrinho.');} const chave=/^\d+$/.test(String(id))?'np_'+id:String(id);
      const antes=itens.find(i=>i.chave===chave), depois=v.find(i=>i.chave===chave);
      if(antes&&depois&&selecionados.get(chave)===quantidadeMaxima(antes)&&dados.delta===1)selecionados.set(chave,quantidadeMaxima(depois));
      itens=v; carregado=true; render(); abrir(); }
    catch(e){erro(e.message);abrir();} finally {ocupado=false;render();carregar();}
  }

  const abrir = () => {
    if (!ocupado) carregar();
    painel.classList.add('aberto');
    painel.setAttribute('aria-hidden', 'false');
    fundo.hidden = false;
    document.body.classList.add('carrinho-aberto');
    $('fecharCarrinho').focus();
  };

  const fechar = () => {
    painel.classList.remove('aberto');
    painel.setAttribute('aria-hidden', 'true');
    fundo.hidden = true;
    document.body.classList.remove('carrinho-aberto');
  };

  window.malbiAdicionarPersonalizacao = dados => alterar('personalizacao', dados, true);
  const quantidadeMaxima = i => i.ativo ? Math.min(i.qtd,i.estoque) : 0;
  const selecaoAtual = () => itens.flatMap(i=>{const qtd=selecionados.get(i.chave)||0;return qtd>0?[{chave:i.chave,qtd}]:[];});
  function render() {
    lista.replaceChildren();
    let total = 0, quantidade = 0, unidades = 0;
    if(carregado)for(const chave of selecionados.keys()) if(!itens.some(i=>i.chave===chave)) selecionados.delete(chave);
    for(const i of itens){const max=quantidadeMaxima(i);if(!selecionados.has(i.chave))selecionados.set(i.chave,max);else selecionados.set(i.chave,Math.min(selecionados.get(i.chave),max));}
    const atualizarResumo=()=>{
      guardarSelecao();total=0;unidades=0;
      for(const i of itens){const n=selecionados.get(i.chave)||0;total+=i.preco*n;unidades+=n;}
      $('totalCarrinho').textContent=dinheiro(total);
      $('quantidadeSelecionadaCarrinho').textContent=unidades+' unidade(s) selecionada(s)';
      finalizar.disabled=ocupado||!unidades;
      const elegiveis=itens.filter(i=>quantidadeMaxima(i)>0);
      const todos=$('selecionarTodosCarrinho');todos.disabled=ocupado||!elegiveis.length; todos.checked=elegiveis.length>0&&elegiveis.every(i=>selecionados.get(i.chave)===quantidadeMaxima(i)); todos.indeterminate=!todos.checked&&unidades>0;
    };

    if (!itens.length) {
      const p = document.createElement('p');
      p.className = 'estado-vazio';
      p.textContent = logado ? 'Seu carrinho está vazio por enquanto.' : 'Entre na sua conta para adicionar produtos.';
      if(!logado){const link=document.createElement('a');link.href='/login?retorno='+encodeURIComponent(location.pathname);link.textContent=' Entrar';p.append(link);}
      lista.append(p);
    }

    itens.forEach(i => {

      quantidade += i.qtd;

      const row = document.createElement('div');
      row.className = 'carrinho-item';

      const img = document.createElement('img');
      if(i.imagem) img.src = i.imagem; else img.hidden=true;
      img.alt = '';
      img.loading='lazy';

      const info = document.createElement('div');

      const title = document.createElement('strong');
      title.textContent = i.nome;
      const tipo=document.createElement('small'); tipo.className='carrinho-tipo';tipo.textContent=i.tipo==='np'?'Boneca pronta':i.tipo==='boneca'?'Personalização completa':'Item avulso';
      const escolha=document.createElement('label');escolha.className='carrinho-escolha';
      const check=document.createElement('input');check.type='checkbox';check.checked=selecionados.get(i.chave)>0;check.disabled=ocupado||!quantidadeMaxima(i);
      check.addEventListener('change',()=>{selecionados.set(i.chave,check.checked?quantidadeMaxima(i):0);render();});
      escolha.append(check,document.createTextNode(' Comprar agora'));
      const comprar=document.createElement('label');comprar.className='carrinho-escolha';comprar.append('Quantidade a comprar ');
      const numero=document.createElement('select');numero.setAttribute('aria-label','Quantidade a comprar: '+i.nome);numero.disabled=ocupado||!check.checked;
      for(let n=1;n<=quantidadeMaxima(i);n++){const op=document.createElement('option');op.value=n;op.textContent=n;numero.append(op);}
      numero.value=String(selecionados.get(i.chave)||1);numero.addEventListener('change',()=>{selecionados.set(i.chave,Number(numero.value));atualizarResumo();});comprar.append(numero);
      const detalhes=document.createElement('details');
      if(i.pecas?.length){const resumo=document.createElement('summary');resumo.textContent=i.tipo==='boneca'?'Ver peças e cores':'Ver cores';detalhes.append(resumo);for(const p of i.pecas){const linha=document.createElement('p');linha.textContent=p.nome+(p.cores?.length?' — '+p.cores.join(', '):'');detalhes.append(linha);}}else detalhes.hidden=true;

      const price = document.createElement('p');
      price.textContent = dinheiro(i.preco) + (!i.ativo ? ' — indisponível' : i.qtd>i.estoque ? ' — disponíveis: '+i.estoque : '');

      const actions = document.createElement('div');
      actions.className = 'carrinho-acoes';

      const minus = document.createElement('button');
      minus.textContent = '−';
      minus.setAttribute('aria-label', 'Diminuir quantidade');
      minus.onclick = () => {
        alterar(i.chave,{delta:-1});
      };

      const qty = document.createElement('span');
      qty.textContent = i.qtd;

      const plus = document.createElement('button');
      plus.textContent = '+';
      plus.setAttribute('aria-label', 'Aumentar quantidade');
      plus.onclick = () => {
        alterar(i.chave,{delta:1});
      };

      const del = document.createElement('button');
      del.textContent = 'Remover';
      del.className = 'remover-carrinho';
      del.onclick = () => {
        alterar(i.chave,{remover:true});
      };

      minus.disabled=del.disabled=ocupado;plus.disabled=ocupado||!i.ativo||i.qtd>=Math.min(99,i.estoque);
      actions.append(minus, qty, plus, del);
      info.append(tipo,title,price,detalhes,actions,escolha,comprar);
      row.append(img, info);
      lista.append(row);
    });

    $('contadorCarrinho').textContent = quantidade;
    atualizarResumo();

    document.querySelectorAll('[data-carrinho-contagem]').forEach(el => {
      el.textContent = quantidade;
    });
  }

  document.querySelectorAll('[data-abrir-carrinho]').forEach(btn => {
    btn.addEventListener('click', abrir);
  });

  $('selecionarTodosCarrinho').addEventListener('change', e=>{for(const i of itens)selecionados.set(i.chave,e.target.checked?quantidadeMaxima(i):0);render();});
  $('fecharCarrinho').addEventListener('click', fechar);
  fundo.addEventListener('click', fechar);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') fechar();
  });

  document.querySelectorAll('[data-adicionar]').forEach(btn => {
    if (/^\d+$/.test(btn.dataset.adicionar)) btn.addEventListener('click', () => alterar(Number(btn.dataset.adicionar),{delta:1}));
  });

  finalizar.addEventListener('click', async () => {
    if(ocupado||!selecaoAtual().length)return;
    ocupado=true;versao++;render();
    try {
      const resposta = await fetch('/checkout/preparar-carrinho', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          'X-Carrinho-Conta': conta
        },
        body: JSON.stringify({selecao:selecaoAtual()})
      });
      if (resposta.status === 401) {
        window.location.href = '/login';
        return;
      }
      const resultado = await resposta.json();
      if (!resposta.ok) throw new Error(resultado.erro || 'Não foi possível preparar a compra.');
      window.location.href = resultado.destino;
    } catch (erro) {
      $('erroCarrinho').textContent=erro.message; $('erroCarrinho').hidden=false;
      ocupado=false;render();
    }
  });

  render(); carregar();
  if(new URLSearchParams(location.search).get('carrinho')==='abrir') abrir();
  window.addEventListener('pageshow', e=>{if(e.persisted){ocupado=false;}carregar();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)carregar();});

  document.addEventListener('DOMContentLoaded', () => {
    if (window.lucide) lucide.createIcons();
  });
})();