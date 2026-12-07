import { hexValido, normalizarPaletas, LIMITE_GRUPOS, LIMITE_CORES } from './paletasItem.js';

for (const editor of document.querySelectorAll('[data-editor-cores]')) {
  const form = editor.closest('form');
  const campo = editor.querySelector('[name="cores"]');
  const lista = editor.querySelector('.editor-cores-lista');
  const adicionarGrupo = editor.querySelector('[data-adicionar-grupo]');
  let grupos = [];
  const alteradas = editor.querySelector('[name="cores_alteradas"]');
  const categoriaSelect = form.querySelector('#categoria_select, #edit_categoria_select');
  const corpoSelecionado = () => (window.categoriasData || []).find(c =>
    String(c.id) === categoriaSelect?.value && c.nome === 'Corpo');
  let eraCorpo = false;
  const marcarAlteracao = () => { if (alteradas) alteradas.value = '1'; };
  const limparAlteracao = () => { if (alteradas) alteradas.value = '0'; };

  const sincronizar = () => { campo.value = JSON.stringify(grupos); };
  function botao(texto, rotulo, acao) {
    const elemento = document.createElement('button');
    elemento.type = 'button';
    elemento.className = 'cores-acao';
    elemento.textContent = texto;
    elemento.setAttribute('aria-label', rotulo);
    elemento.title = rotulo;
    elemento.addEventListener('click', acao);
    return elemento;
  }

  function renderizar() {
    sincronizar();
    lista.replaceChildren();
    adicionarGrupo.disabled = grupos.length >= LIMITE_GRUPOS;
    grupos.forEach((grupo, i) => {
      const bloco = document.createElement('div');
      bloco.className = 'editor-cor-grupo';
      const cabecalho = document.createElement('div');
      cabecalho.className = 'cores-cabecalho';
      const titulo = document.createElement('strong');
      titulo.textContent = `Cor ${i + 1} · path ${i + 1}`;
      const adicionar = botao('+', `Adicionar opção à Cor ${i + 1}`, () => {
        marcarAlteracao();
        grupo.push('#FFFFFF');
        renderizar();
      });
      adicionar.disabled = grupo.length >= LIMITE_CORES;
      cabecalho.append(titulo, adicionar);
      // Remover a última categoria evita deslocar o path das demais.
      if (i === grupos.length - 1) {
        cabecalho.append(botao('×', `Remover Cor ${i + 1}`, () => {
          marcarAlteracao();
          grupos.pop();
          renderizar();
        }));
      }
      bloco.append(cabecalho);
      grupo.forEach((cor, j) => {
        const linha = document.createElement('div');
        linha.className = 'editor-cor-linha';
        const picker = document.createElement('input');
        picker.type = 'color';
        picker.value = cor;
        picker.setAttribute('aria-label', `Selecionar Cor ${i + 1}, opção ${j + 1}`);
        const codigo = document.createElement('input');
        codigo.type = 'text';
        codigo.required = true;
        codigo.pattern = '#[0-9a-fA-F]{6}';
        codigo.maxLength = 7;
        codigo.value = cor;
        codigo.setAttribute('aria-label', `HEX da Cor ${i + 1}, opção ${j + 1}`);
        picker.addEventListener('input', () => {
          codigo.value = picker.value.toUpperCase();
          codigo.setCustomValidity('');
          marcarAlteracao();
          grupo[j] = codigo.value;
          sincronizar();
        });
        codigo.addEventListener('input', () => {
          const valido = hexValido(codigo.value);
          codigo.setCustomValidity(valido ? '' : 'Informe uma cor no formato #RRGGBB.');
          if (!valido) return;
          marcarAlteracao();
          grupo[j] = codigo.value.toUpperCase();
          picker.value = grupo[j];
          sincronizar();
        });
        const excluir = botao('×', 'Remover opção de cor', () => {
          marcarAlteracao();
          grupo.splice(j, 1);
          renderizar();
        });
        excluir.disabled = grupo.length === 1;
        linha.append(picker, codigo, excluir);
        bloco.append(linha);
      });
      lista.append(bloco);
    });
  }

  adicionarGrupo.addEventListener('click', () => {
    marcarAlteracao();
    grupos.push(['#FFFFFF']);
    renderizar();
  });
  function atualizarCategoria() {
    const corpo = corpoSelecionado();
    if (corpo) {
      grupos = normalizarPaletas(corpo.cores_compartilhadas || []);
      limparAlteracao();
    } else if (eraCorpo) {
      grupos = [];
      limparAlteracao();
    }
    eraCorpo = Boolean(corpo);
    renderizar();
  }
  categoriaSelect?.addEventListener('change', atualizarCategoria);
  categoriaSelect?.addEventListener('malbi:categoria-atualizada', atualizarCategoria);
  function limparEditor() {
    grupos = [];
    limparAlteracao();
    atualizarCategoria();
  }
  form.addEventListener('reset', limparEditor);
  form.addEventListener('malbi:limpar-editor', limparEditor);
  if (form.id === 'formEditarItem') {
    window.addEventListener('malbi:editar-cores', evento => {
      try { grupos = normalizarPaletas(JSON.parse(evento.detail.cores || '[]')); }
      catch { grupos = []; }
      limparAlteracao();
      renderizar();
    });
  }
  atualizarCategoria();
}
