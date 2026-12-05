(() => {
  const root = document.getElementById('malbiChat');
  if (!root) return;

  const $ = (id) => document.getElementById(id);
  const area = $('chatConteudo');
  const janela = $('chatJanela');
  const form = $('chatFormulario');
  const campo = $('chatTexto');
  const logado = root.dataset.login === 'sim';
  const csrf = root.dataset.csrf;
  const parametros = new URLSearchParams(location.search);
  const pedidoInicial = parametros.get('atendimento_pedido');
  let chatInicial = parametros.get('atendimento_id');
  const fotos = $('chatFotos');
  let tipoAtual = 'geral';
  let triagem = false;
  const resumoFotos = $('chatFotosResumo');
  let atual = null;
  let historicoAberto = false;
  let sessaoEncerrada = false;
  let aberto = false;
  let enviando = false;
  let pedidos = [];
  let pedidoSelecionado = pedidoInicial || '';

  const elemento = (tag, texto, classe) => {
    const node = document.createElement(tag);
    if (texto !== undefined) node.textContent = texto;
    if (classe) node.className = classe;
    return node;
  };

  function confirmarAtendimento(titulo, descricao, rotulo = 'Excluir') {
    const modal = $('modalConfirmarAtendimento');
    const voltar = $('voltarConfirmarAtendimento');
    const aceitar = $('aceitarConfirmarAtendimento');
    const focoAnterior = document.activeElement;
    $('tituloConfirmarAtendimento').textContent = titulo;
    $('descricaoConfirmarAtendimento').textContent = descricao;
    aceitar.textContent = rotulo;
    modal.hidden = false;
    voltar.focus();

    return new Promise((resolve) => {
      function concluir(valor) {
        modal.hidden = true;
        voltar.removeEventListener('click', cancelar);
        aceitar.removeEventListener('click', confirmar);
        modal.removeEventListener('click', fundo);
        modal.removeEventListener('keydown', teclado);
        focoAnterior?.focus();
        resolve(valor);
      }
      const cancelar = () => concluir(false);
      const confirmar = () => concluir(true);
      const fundo = (event) => { if (event.target === modal) cancelar(); };
      const teclado = (event) => {
        if (event.key === 'Escape') cancelar();
        if (event.key === 'Tab') {
          event.preventDefault();
          (document.activeElement === voltar ? aceitar : voltar).focus();
        }
      };
      voltar.addEventListener('click', cancelar);
      aceitar.addEventListener('click', confirmar);
      modal.addEventListener('click', fundo);
      modal.addEventListener('keydown', teclado);
    });
  }

  window.confirmarAtendimento = confirmarAtendimento;

  async function api(url, method = 'GET', body) {
    const response = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.erro || 'Não foi possível concluir a operação.');
    return data;
  }

  function aviso(mensagem) {
    area.append(elemento('p', mensagem, 'malbi-chat-erro'));
  }

  async function carregarPedidos() {
    try {
      pedidos = await api('/api/atendimentos/pedidos');
    } catch (error) {
      pedidos = [];
      aviso(error.message);
    }
  }

  function seletorPedido(pedidoAtual) {
    const grupo = elemento('label', 'Número do pedido (opcional)', 'malbi-chat-pedido');
    const select = elemento('select');
    const vazio = elemento('option', pedidos.length ? 'Nenhum pedido selecionado' : 'Nenhum pedido realizado');
    vazio.value = '';
    select.append(vazio);
    pedidos.forEach((pedido) => {
      const data = new Date(pedido.criado_em).toLocaleDateString('pt-BR');
      const option = elemento('option', `#${pedido.numero} — ${data}`);
      option.value = String(pedido.id);
      select.append(option);
    });
    select.value = pedidos.some((pedido) => String(pedido.id) === String(pedidoAtual))
      ? String(pedidoAtual)
      : '';
    select.disabled = !pedidos.length;
    select.addEventListener('change', async () => {
      const anterior = pedidoSelecionado;
      pedidoSelecionado = select.value;
      if (!atual) return;
      try {
        await api(`/api/atendimentos/${atual}/pedido`, 'POST', {
          pedido_id: pedidoSelecionado || null
        });
      } catch (error) {
        pedidoSelecionado = anterior;
        select.value = anterior;
        aviso(error.message);
      }
    });
    grupo.append(select);
    return grupo;
  }

  function mostrarMensagens(mensagens) {
    const lista = elemento('div', undefined, 'malbi-chat-mensagens');
    if (!mensagens.length) {
      lista.append(elemento('p', 'Olá! 💚 Como podemos ajudar?'));
    }
    mensagens.forEach((mensagem) => {
      const minha = String(mensagem.autor_id) === root.dataset.user;
      const bolha = elemento('div', mensagem.mensagem, `malbi-chat-mensagem${minha ? ' minha' : ''}`);
      if (!minha) bolha.prepend(elemento('strong', mensagem.autor_id == null ? 'Malbi Doll · Assistente automático' : 'Malbi Doll', 'malbi-oficial'));
      (mensagem.anexos || []).forEach((foto) => {
        const link = elemento('a', foto.nome, 'malbi-foto-link');
        link.href = `/api/atendimentos/${atual}/anexos/${foto.id}`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        const img = elemento('img');
        img.src = link.href;
        img.alt = foto.nome;
        img.loading = 'lazy';
        link.replaceChildren(img);
        bolha.append(link);
      });
      bolha.append(elemento('small', new Date(mensagem.criado_em).toLocaleString('pt-BR')));
      lista.append(bolha);
    });
    area.append(lista);
    return lista;
  }

  async function mostrarConversa(inicio = false) {
    const focado = document.activeElement === campo;
    const posicao = area.scrollTop;
    const noFim = area.scrollHeight - area.scrollTop - area.clientHeight < 70;
    const idConsulta = atual;
    const dados = idConsulta ? await api(`/api/atendimentos/${idConsulta}`) : null;
    if (String(idConsulta) !== String(atual) || !dados) return;
    area.replaceChildren();
    tipoAtual = dados?.atendimento.tipo || 'geral';
    const encerrado = dados?.atendimento.status === 'resolvido';
    sessaoEncerrada = encerrado;
    if (tipoAtual === 'reembolso') {
      area.append(elemento('h3', 'Reembolso · Atendimento oficial Malbi Doll'));
    } else if (!encerrado) {
      area.append(seletorPedido(dados?.atendimento.pedido_id || pedidoSelecionado));
    }
    triagem = !encerrado && !dados?.atendimento.reembolso_id && (tipoAtual === 'reembolso' || dados?.atendimento.etapa !== 'humano');
    $('chatAnexarLabel').hidden = true;
    fotos.value = '';
    resumoFotos.hidden = true;
    const lista = mostrarMensagens(dados?.mensagens || []);
    form.hidden = encerrado;
    if (!encerrado) {
      form.hidden = triagem;
      const grupo = elemento('div', undefined, 'malbi-triagem');
      const motivos = ['Produto com defeito', 'Produto danificado no transporte', 'Produto diferente do solicitado', 'Insatisfação com o produto', 'Dúvidas sobre a marca e produtos', 'Arrependimento da compra', 'Produto não recebido', 'Outro motivo'];
      const concluir = async (motivo, arquivos = []) => {
        if (enviando) return;
        enviando = true;
        try {
          const body = new FormData();
          body.append('motivo', motivo);
          body.append('detalhes', motivo);
          for (const arquivo of arquivos) body.append('fotos', arquivo);
          const resposta = await fetch(`/api/atendimentos/${atual}/${tipoAtual === 'reembolso' ? 'reembolso' : 'fotos'}`, {
            method: 'POST', headers: { 'x-csrf-token': csrf }, body
          });
          const data = await resposta.json().catch(() => ({}));
          if (!resposta.ok) throw new Error(data.erro || 'Não foi possível enviar.');
          triagem = false;
          await mostrarConversa();
        } catch (error) { aviso(error.message); }
        finally { enviando = false; }
      };
      const indiceInicial = tipoAtual === 'reembolso' ? dados.mensagens.findLastIndex(m => m.autor_id == null && m.mensagem.startsWith('Olá! Vamos ajudar com o reembolso')) : 0;
      const escolha = dados.mensagens.slice(Math.max(0, indiceInicial)).reverse().find(m => String(m.autor_id) === root.dataset.user && motivos.includes(m.mensagem));
      const ultimaBolha = lista.lastElementChild;
      const menu = elemento('div', undefined, 'malbi-triagem');
      {
        for (const motivo of motivos) {
          const opcao = botao(motivo, async () => {
            if (enviando) return;
            enviando = true;
            try {
              await api(`/api/atendimentos/${atual}/triagem`, 'POST', { motivo });
              await mostrarConversa();
              if (tipoAtual === 'reembolso' && !motivos.slice(0, 4).includes(motivo) && motivo !== 'Dúvidas sobre a marca e produtos') {
                enviando = false;
                await concluir(motivo);
              }
            } catch (error) { aviso(error.message); }
            finally { enviando = false; }
          });
          opcao.disabled = Boolean(dados.atendimento.reembolso_id);
          menu.append(opcao);
        }
      }
      (lista.children[Math.max(0, indiceInicial)] || lista.firstElementChild || lista).append(menu);
      if (triagem && escolha?.mensagem === 'Dúvidas sobre a marca e produtos') {
        const link = elemento('a', 'Conhecer a Malbi Doll', 'malbi-chat-acao');
        link.href = '/sobre';
        grupo.append(link);
      } else if (triagem && escolha && motivos.slice(0, 4).includes(escolha.mensagem)) {
        const arquivo = elemento('input');
        arquivo.type = 'file';
        arquivo.accept = 'image/jpeg,image/png,image/webp';
        arquivo.multiple = true;
        const confirmar = botao('Confirmar envio', () => concluir(escolha.mensagem, [...arquivo.files]));
        confirmar.disabled = true;
        arquivo.addEventListener('change', () => {
          confirmar.disabled = !arquivo.files.length || arquivo.files.length > 5 || [...arquivo.files].some(f => f.size > 5 * 1024 * 1024);
        });
        grupo.append(arquivo, confirmar);
      } else if (triagem && escolha && tipoAtual === 'reembolso') {
        grupo.append(botao('Confirmar encaminhamento', () => concluir(escolha.mensagem)));
      }
      if (ultimaBolha && grupo.childElementCount) ultimaBolha.append(grupo);
      else if (grupo.childElementCount) lista.append(grupo);
    }
    if (!encerrado) {
      const encerrar = async () => {
        if (enviando) return;
        enviando = true;
        try {
          if (!await confirmarAtendimento('Finalizar atendimento?', 'A conversa será movida para o histórico. Solicitações de reembolso já registradas não serão canceladas.', 'Finalizar Atendimento')) return;
          await api(`/api/atendimentos/${atual}/status`, 'POST', { status: 'resolvido' });
          await mostrarConversa();
        } catch (error) { aviso(error.message); }
        finally { enviando = false; }
      };
      lista.querySelectorAll('.malbi-chat-mensagem:not(.minha)').forEach(bolha => bolha.append(botao('Finalizar Atendimento', encerrar)));
    } else {
      area.append(elemento('p', 'Atendimento finalizado.'));
      if (!historicoAberto) area.append(botao('Iniciar atendimento', abrirSessao));
    }
    $('chatVoltar').hidden = !historicoAberto;
    if (inicio === true) {
      const primeira = lista.querySelector('.malbi-chat-mensagem');
      area.scrollTop = primeira ? primeira.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - 14 : 0;
    } else if (enviando || noFim) {
      area.scrollTop = area.scrollHeight;
    } else {
      area.scrollTop = posicao;
    }
    if (focado) campo.focus();
  }

  function botao(rotulo, acao, classe = 'malbi-chat-acao') {
    const item = elemento('button', rotulo, classe);
    item.type = 'button';
    item.addEventListener('click', acao);
    return item;
  }

  async function listar() {
    historicoAberto = true;
    atual = null;
    triagem = false;
    area.replaceChildren();
    form.hidden = true;
    $('chatVoltar').hidden = false;
    const conversas = (await api('/api/atendimentos')).filter(c => c.status === 'resolvido');
    if (!conversas.length) area.append(elemento('p', 'Nenhum atendimento encerrado.'));
    for (const conversa of conversas) {
      const item = botao(conversa.assunto, async () => {
        atual = conversa.id;
        await mostrarConversa(true);
      }, 'malbi-chat-item');
      item.append(elemento('small', new Date(conversa.atualizado_em).toLocaleDateString('pt-BR'), 'malbi-chat-status'));
      area.append(item);
    }
  }

  async function abrirSessao() {
    historicoAberto = false;
    const conversas = await api('/api/atendimentos');
    const existente = conversas.find(c => c.status !== 'resolvido');
    const conversa = existente || await api('/api/atendimentos', 'POST', { assunto: 'Atendimento', pedido_id: pedidoInicial || null });
    atual = conversa.id;
    await mostrarConversa(true);
  }

  async function iniciar() {
    area.replaceChildren();
    form.hidden = true;
    if (!logado) {
      area.append(elemento('p', 'Entre na sua conta para conversar com a loja.'));
      const link = elemento('a', 'Entrar ou criar conta');
      link.href = `/login?retorno=${encodeURIComponent(location.pathname + location.search)}`;
      area.append(link);
      return;
    }
    try {
      await carregarPedidos();
      if (chatInicial && /^\d+$/.test(chatInicial)) {
        const conversas = await api('/api/atendimentos');
        const conversa = conversas.find(c => String(c.id) === chatInicial);
        if (conversa) {
          atual = conversa.id;
          historicoAberto = conversa.status === 'resolvido';
          chatInicial = null;
          await mostrarConversa(true);
          if (parametros.has('atendimento_conflito')) aviso('Já existe um atendimento de reembolso para outro pedido. Finalize a conversa atual para iniciar outra solicitação.');
          return;
        }
      }
      await abrirSessao();
    } catch (error) {
      aviso(error.message);
    }
  }

  async function enviar(event) {
    event.preventDefault();
    const mensagem = campo.value.trim();
    if ((!mensagem && !fotos.files.length) || enviando) return;
    enviando = true;
    const botao = form.querySelector('[type="submit"]');
    botao.disabled = true;
    try {
      if (!atual) {
        const conversa = await api('/api/atendimentos', 'POST', {
          assunto: $('chatAssunto')?.value.trim() || '',
          pedido_id: pedidoSelecionado || null
        });
        atual = conversa.id;
      }
      await api(`/api/atendimentos/${atual}/mensagens`, 'POST', { mensagem });
      fotos.value = '';
      resumoFotos.hidden = true;
      campo.value = '';
      await mostrarConversa();
      $('chatVoltar').hidden = false;
      campo.focus();
    } catch (error) {
      aviso(error.message);
    } finally {
      enviando = false;
      botao.disabled = false;
    }
  }

  function abrir() {
    aberto = true;
    janela.hidden = false;
    $('chatAlternar').setAttribute('aria-expanded', 'true');
    iniciar();
  }

  function fechar() {
    aberto = false;
    janela.hidden = true;
    $('chatAlternar').setAttribute('aria-expanded', 'false');
  }

  fotos.addEventListener('change', () => {
    if (fotos.files.length > 5 || [...fotos.files].some(f => f.size > 5 * 1024 * 1024)) {
      aviso('Selecione até 5 fotos de no máximo 5 MB.');
      fotos.value = '';
    }
    resumoFotos.textContent = fotos.files.length ? `${fotos.files.length} foto(s)` : '';
    resumoFotos.hidden = !fotos.files.length;
    campo.required = !fotos.files.length;
    const resumo = document.getElementById('chatFotosResumo');
    resumo.querySelectorAll('img').forEach(img => img.remove());
    [...fotos.files].forEach(foto => {
      const img = document.createElement('img');
      img.src = URL.createObjectURL(foto);
      img.alt = foto.name;
      img.className = 'malbi-miniatura-anexo';
      img.addEventListener('load', () => URL.revokeObjectURL(img.src), { once: true });
      resumo.append(img);
    });
  });
  form.addEventListener('submit', enviar);
  campo.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (campo.value.trim() || fotos.files.length) form.requestSubmit();
    }
  });
  $('chatAlternar').addEventListener('click', () => aberto ? fechar() : abrir());
  $('chatVoltar').addEventListener('click', () => listar().catch(error => aviso(error.message)));
  $('chatAbaAtendimento')?.addEventListener('click', () => abrirSessao().catch(error => aviso(error.message)));
  $('chatAbaHistorico')?.addEventListener('click', () => listar().catch(error => aviso(error.message)));
  $('chatMinimizar').addEventListener('click', fechar);
  $('chatFechar').addEventListener('click', fechar);
  document.querySelectorAll('[data-abrir-atendimento]').forEach((botao) => {
    botao.addEventListener('click', abrir);
  });
  if (parametros.has('abrir_atendimento')) abrir();

  setInterval(async () => {
    if (!aberto || !atual || document.hidden || enviando || historicoAberto || sessaoEncerrada || area.querySelector('input[type="file"]')?.files.length) return;
    try {
      await mostrarConversa();
    } catch { /* A próxima atualização tentará novamente. */ }
  }, 15000);

  async function notificacoes() {
    if (!logado || document.hidden) return;
    try {
      const conversas = await api('/api/atendimentos');
      $('chatNotificacao').hidden = !conversas.some((conversa) => conversa.nao_lidas > 0);
    } catch { /* Mantém o estado anterior. */ }
  }
  notificacoes();
  setInterval(notificacoes, 45000);
})();
