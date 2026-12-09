(() => {
  const $ = (id) => document.getElementById(id);
  const config = window.atdConfig;
  let atual = null;
  let clienteAtual = null;
  let retorno = null;
  let carregando = false;
  let tipoAtual = 'geral';
  const fotos = $('atdFotos');

  function texto(tag, valor, classe) {
    const elemento = document.createElement(tag);
    elemento.textContent = valor;
    if (classe) elemento.className = classe;
    return elemento;
  }

  async function api(url, method = 'GET', body) {
    const resposta = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': config.csrf },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const dados = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(dados.erro || 'Falha ao atualizar.');
    return dados;
  }

  async function selecionar(id, contextual = false) {
    if (carregando) return;
    carregando = true;
    atual = id;
    document.querySelectorAll('.atd-item').forEach((botao) => {
      botao.classList.toggle('ativo', botao.dataset.id === String(contextual ? retorno : id));
    });

    const cabecalho = $('atdCabecalho');
    const mensagens = $('atdMensagens');
    const detalhes = $('atdDetalhes');
    try {
      const dados = await api(`/api/atendimentos/${id}`);
      tipoAtual = dados.atendimento.tipo || 'geral';
      $('atdAnexarLabel').hidden = true;
      fotos.value = '';
      $('atdFotosResumo').textContent = '';
      $('atdTexto').required = true;
      const botao = document.querySelector(`.atd-item[data-id="${id}"]`) || clienteAtual;
      if (!contextual) { clienteAtual = botao; retorno = id; }
      if (!botao) throw new Error('Selecione um atendimento.');
      cabecalho.replaceChildren();
      mensagens.replaceChildren();
      detalhes.replaceChildren();
      cabecalho.append(texto('h2', botao.dataset.cliente));

      const encerrado = dados.atendimento.status === 'resolvido';
      const status = texto('div', '', 'atd-status');
      const salvar = texto('button', encerrado ? 'Reabrir Atendimento' : 'Finalizar Atendimento');
      salvar.type = 'button';
      salvar.addEventListener('click', async () => {
        if (!await window.confirmarAcao({ titulo: salvar.textContent + '?', mensagem: encerrado ? 'A conversa retornará aos atendimentos ativos.' : 'A conversa será movida para os atendimentos encerrados.', acao: salvar.textContent })) return;
        salvar.disabled = true;
        try {
          await api(`/api/atendimentos/${id}/status`, 'POST', { status: encerrado ? 'aberto' : 'resolvido' });
          const item = document.querySelector(`.atd-item[data-id="${id}"]`);
          if (item) item.remove();
          // Atualiza a seção de destino e os contadores renderizados pelo servidor.
          const destino = `/admin/atendimento?aba=${encerrado ? 'ativos' : 'historico'}&atendimento_id=${id}`;
          const resposta = await fetch(destino);
          if (!resposta.ok) throw new Error('Atendimento atualizado. Atualize a página para consultar a lista.');
          const pagina = new DOMParser().parseFromString(await resposta.text(), 'text/html');
          $('atdItens').replaceChildren(...pagina.getElementById('atdItens').childNodes);
          const menu = document.querySelector('#dashboardMenuLinks a[href="/admin/atendimento"]');
          const novoMenu = pagina.querySelector('#dashboardMenuLinks a[href="/admin/atendimento"]');
          if (menu && novoMenu) menu.replaceChildren(...novoMenu.childNodes);
          document.querySelectorAll('.atd-abas a').forEach((link, i) => { const ativa = encerrado ? i === 0 : i === 1; link.classList.toggle('selecionada', ativa); if (ativa) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); });
          history.replaceState(null, '', destino);
          carregando = false;
          await selecionar(id);
        } catch (error) {
          mensagens.append(texto('p', error.message));
        } finally { salvar.disabled = false; }
      });
      status.append(salvar);
      cabecalho.append(status);

      detalhes.append(texto('h3', 'Informações do atendimento'));

      const informacoes = document.createElement('div');
      informacoes.className = 'atd-detalhes-info';
      informacoes.append(texto('strong', botao.dataset.cliente));
      informacoes.append(texto('p', `Atendimento #${id}`));
      informacoes.append(texto('p', dados.atendimento.pedido_numero
        ? `Pedido #${dados.atendimento.pedido_numero}`
        : 'Nenhum pedido vinculado'));
      informacoes.append(texto('p', encerrado ? 'Finalizado' : 'Ativo'));
      detalhes.append(informacoes);

      const configuracoes = document.createElement('div');
      configuracoes.className = 'atd-detalhes-config';
      configuracoes.append(texto('h4', 'Permissões e restrições'));

      const excecao = document.createElement('label');
      excecao.className = 'atd-checkbox';
      const liberar = document.createElement('input');
      liberar.type = 'checkbox';
      liberar.checked = botao.dataset.semLimites === 'true';
      excecao.append(liberar, document.createTextNode('Isentar dos limites de atendimento'));

      const rotulo = texto('label', 'Restringir mensagens por');
      rotulo.className = 'atd-campo';
      const bloqueio = document.createElement('select');
      [
        [0, 'Sem restrição'],
        [1, '1 dia'],
        [3, '3 dias'],
        [5, '5 dias'],
        [7, '7 dias']
      ].forEach(([valor, descricao]) => {
        const opcao = texto('option', descricao);
        opcao.value = String(valor);
        bloqueio.append(opcao);
      });

      const bloqueadoAte = botao.dataset.bloqueado;
      const bloqueioAtivo = bloqueadoAte && new Date(bloqueadoAte) > new Date();
      if (bloqueioAtivo) {
        const termino = texto('p',
          `Restrição atual até ${new Date(bloqueadoAte).toLocaleString('pt-BR')}`,
          'atd-restricao-atual');
        configuracoes.append(termino);
      }
      rotulo.append(bloqueio);

      const aplicar = texto('button', 'Salvar exceções');
      aplicar.type = 'button';
      aplicar.className = 'atd-salvar-excecoes';
      aplicar.addEventListener('click', async () => {
        aplicar.disabled = true;
        try {
          const resultado = await api(`/api/admin/atendimento/excecoes/${botao.dataset.usuario}`, 'POST', {
            sem_limites: liberar.checked,
            bloqueio_dias: Number(bloqueio.value)
          });
          document.querySelectorAll(`.atd-item[data-usuario="${botao.dataset.usuario}"]`)
            .forEach((item) => {
              item.dataset.semLimites = String(resultado.sem_limites);
              item.dataset.bloqueado = resultado.bloqueado_ate || '';
            });
          await selecionar(id, contextual);
        } catch (error) {
          $('atdMensagens').append(texto('p', error.message));
        } finally {
          aplicar.disabled = false;
        }
      });
      configuracoes.append(excecao, rotulo, aplicar);
      detalhes.append(configuracoes);
      const historico = document.createElement('section');
      historico.className = 'atd-historico-cliente';
      historico.append(texto('h4', 'Histórico do cliente'));
      if (contextual && String(retorno) !== String(id)) {
        const voltar = texto('button', 'Voltar ao atendimento selecionado');
        voltar.type = 'button';
        voltar.addEventListener('click', () => selecionar(retorno));
        historico.append(voltar);
      }
      const anteriores = await api(`/api/admin/atendimento/${id}/historico`);
      if (!anteriores.length) historico.append(texto('p', 'Nenhum atendimento anterior.'));
      for (const anterior of anteriores) {
        const item = texto('button', anterior.assunto, 'atd-item');
        item.type = 'button';
        item.append(texto('small', new Date(anterior.atualizado_em).toLocaleDateString('pt-BR')));
        item.addEventListener('click', () => selecionar(anterior.id, true));
        historico.append(item);
      }
      detalhes.append(historico);


      dados.mensagens.forEach((mensagem) => {
        const automatica = mensagem.autor_id == null;
        const doCliente = !automatica && String(mensagem.autor_id) === String(dados.atendimento.usuario_id);
        const bolha = texto('div', mensagem.mensagem, `atd-msg${doCliente ? '' : ' minha'}`);

        if (automatica) {
          bolha.prepend(texto('strong', 'Malbi Doll · Assistente automático', 'malbi-oficial'));
        } else if (!doCliente) {
          bolha.prepend(texto('strong', 'Malbi Doll ✓', 'malbi-oficial'));
        }
        (mensagem.anexos || []).forEach((foto) => {
          const link = document.createElement('a');
          link.href = `/api/atendimentos/${atual}/anexos/${foto.id}`;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          const img = document.createElement('img');
          img.src = link.href;
          img.alt = foto.nome;
          img.loading = 'lazy';
          link.append(img);
          bolha.append(link);
        });
        bolha.append(texto('small', new Date(mensagem.criado_em).toLocaleString('pt-BR')));
        mensagens.append(bolha);
      });
      mensagens.scrollTop = mensagens.scrollHeight;
      $('atdForm').hidden = dados.atendimento.status === 'resolvido';
    } catch (error) {
      mensagens.replaceChildren(texto('p', error.message));
    } finally {
      carregando = false;
    }
  }

  let atualizandoLista = false;

  function criarItem(chat) {
    const item = texto('tr', '', 'atd-item');
    Object.assign(item.dataset, {
      id: String(chat.id),
      reembolso: chat.reembolso_id || '',
      usuario: String(chat.usuario_id),
      semLimites: String(chat.sem_limites),
      bloqueado: chat.bloqueado_ate || '',
      assunto: chat.assunto,
      cliente: chat.cliente,
      pedido: chat.pedido_numero || '',
      status: chat.status
    });
    const celula = texto('td','');
    const botao = texto('button','','admin-secundario'); botao.type='button';
    botao.append(texto('strong',chat.cliente), document.createElement('br'), texto('span', `${chat.tipo === 'reembolso' ? 'Reembolso · ' : ''}${chat.assunto}`));
    celula.append(botao); item.append(celula, texto('td',chat.nao_lidas || '—'));
    item.classList.toggle('ativo', String(retorno) === String(chat.id));
    const busca = $('atdBusca').value.toLowerCase();
    item.hidden = !(item.textContent + ' ' + item.dataset.pedido).toLowerCase().includes(busca);
    return item;
  }

  async function atualizarLista() {
    if (atualizandoLista || carregando || document.hidden) return;
    atualizandoLista = true;
    const aba = new URLSearchParams(location.search).get('aba') === 'historico' ? 'historico' : 'ativos';
    const endereco = location.href;
    try {
      const chats = await api(`/api/admin/atendimento/lista?aba=${aba}`);
      if (carregando || endereco !== location.href || !Array.isArray(chats)) return;
      const itens = chats.map(criarItem);
      const vazio = texto('tr',''); const celulaVazia = texto('td','Nenhum atendimento nesta aba.'); celulaVazia.colSpan=2; vazio.append(celulaVazia);
      $('atdItens').replaceChildren(...(itens.length ? itens : [vazio]));
      if (retorno !== null) {
        const selecionado = itens.find(item => item.dataset.id === String(retorno));
        if (selecionado) {
          clienteAtual = selecionado;
        } else {
          atual = null;
          retorno = null;
          clienteAtual = null;
          $('atdCabecalho').replaceChildren(texto('h2', 'Selecione uma conversa'));
          $('atdMensagens').replaceChildren();
          $('atdDetalhes').replaceChildren(texto('h3', 'Informações do cliente'), texto('p', 'Selecione uma conversa.'));
          $('atdForm').hidden = true;
        }
      }
    } catch (error) {
      // A lista existente continua disponível se a atualização falhar.
    } finally {
      atualizandoLista = false;
    }
  }

  setInterval(atualizarLista, 5000);
  document.addEventListener('visibilitychange', atualizarLista);

  $('atdItens').addEventListener('click', event => {
    const botao = event.target.closest('.atd-item[data-id]');
    if (botao) selecionar(botao.dataset.id);
  });
  $('atdBusca').addEventListener('input', (event) => {
    const busca = event.target.value.toLowerCase();
    $('atdItens').querySelectorAll('.atd-item').forEach((botao) => {
      botao.hidden = !(botao.textContent + ' ' + botao.dataset.pedido).toLowerCase().includes(busca);
    });
  });
  $('atdForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!atual || (!$('atdTexto').value.trim() && !fotos.files.length)) return;
    try {
      await api(`/api/atendimentos/${atual}/mensagens`, 'POST', {
        mensagem: $('atdTexto').value
      });
      fotos.value = '';
      $('atdTexto').value = '';
      await selecionar(atual);
    } catch (error) {
      $('atdMensagens').append(texto('p', error.message));
    }
  });
  fotos.addEventListener('change', () => {
    if (fotos.files.length > 5 || [...fotos.files].some(f => f.size > 5 * 1024 * 1024)) {
      $('atdMensagens').append(texto('p', 'Selecione até 5 fotos de no máximo 5 MB.'));
      fotos.value = '';
    }
    $('atdFotosResumo').textContent = fotos.files.length ? `${fotos.files.length} foto(s)` : '';
    $('atdTexto').required = !fotos.files.length;
    const resumo = document.getElementById('atdFotosResumo');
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
  const atendimentoInicial = new URLSearchParams(location.search).get('atendimento_id');
  if (atendimentoInicial && /^\d+$/.test(atendimentoInicial) && document.querySelector(`.atd-item[data-id="${atendimentoInicial}"]`)) selecionar(atendimentoInicial);
  const reembolsoInicial = new URLSearchParams(location.search).get('reembolso_id');
  if (reembolsoInicial) {
    const item = [...document.querySelectorAll('.atd-item')]
      .find(botao => botao.dataset.reembolso === reembolsoInicial);
    if (item) selecionar(item.dataset.id);
  }
  $('atdTexto').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if ($('atdTexto').value.trim() || fotos.files.length) $('atdForm').requestSubmit();
    }
  });
})();
