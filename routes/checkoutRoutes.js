import { normalizarPaletas, coresIniciais, coresParaPedido, validarSelecao } from "../public/scripts/paletasItem.js";
import { Router } from "express";
import crypto from "node:crypto";
import pool from "../config/database.js";
import { Usuario } from "../models/usuarioModel.js";
import { exigirLogin, csrf } from "../middlewares/acesso.js";
import { responderCheckoutPreparado } from "../utils/retornoLogin.js";

const router = Router();
const fretes = { economico: 12.9, expresso: 24.9 };
import { ambiente, configurado } from "../services/mercadoPagoService.js";
import { disponiveis, quantidades } from "../services/estoqueService.js";
import { reservarEstoque } from "../services/pagamentoService.js";
const moeda = valor => Number(valor).toLocaleString("pt-BR", {
  style: "currency",
  currency: "BRL"
});

async function buscarItens(ids, cores = {}) {
  const resultado = await pool.query(
    `SELECT i.id, i.nome, i.preco, i.miniatura,
      CASE WHEN c.nome = 'Corpo' THEN COALESCE(c.cores_compartilhadas, '[]'::jsonb) ELSE i.cores END AS cores
      FROM itens i JOIN subcategoria s ON s.id = i.subcategoria_id
      JOIN categoria c ON c.id = s.categoria_id WHERE i.id = ANY($1::int[]) ORDER BY i.id`,
    [ids]
  );
  return resultado.rows.map(item => ({
    id: item.id,
    nome: item.nome,
    preco: Number(item.preco),
    imagem: item.miniatura || null,
    quantidade: 1,
    cores: Object.hasOwn(cores, item.id)
      ? coresParaPedido(validarSelecao(normalizarPaletas(item.cores || []), cores[item.id]))
      : coresParaPedido(coresIniciais(normalizarPaletas(item.cores || [])))
  }));
}

// A preparação apenas valida a seleção e grava um rascunho na sessão.
// O GET /checkout e a compra continuam exigindo autenticação.
router.post("/checkout/preparar", async (req, res, next) => {
  try {
    const recebidos = req.body.itens;
    if (!Array.isArray(recebidos) || recebidos.length > 100 ||
      !recebidos.every(id => Number.isSafeInteger(id) && id > 0)) {
      return res.status(400).json({ erro: "Seleção inválida." });
    }

    const ids = [...new Set(recebidos)];
    const cores = req.body.cores ?? {};
    if (!cores || typeof cores !== 'object' || Array.isArray(cores) ||
      Object.keys(cores).some(id => !ids.includes(Number(id)) || String(Number(id)) !== id)) {
      return res.status(400).json({ erro: 'Seleção de cores inválida.' });
    }
    let itens;
    try { itens = await buscarItens(ids, cores); }
    catch (erro) {
      if (erro.message.includes('cores selecionadas') || erro.message.includes('Paleta') || erro.message.includes('categoria')) {
        return res.status(400).json({ erro: erro.message });
      }
      throw erro;
    }
    if (!ids.length || itens.length !== ids.length) {
      return res.status(400).json({ erro: "Selecione itens válidos." });
    }

    req.session.checkoutItens = ids;
    req.session.checkoutCores = Object.fromEntries(itens.map(item => [item.id, item.cores]));
    delete req.session.checkoutCarrinho;
    req.session.checkoutChave = crypto.randomUUID();
    responderCheckoutPreparado(req, res, next);
  } catch (erro) {
    next(erro);
  }
});

router.post("/checkout/preparar-carrinho", async (req, res, next) => {
  try {
    const recebidos = req.body.itens;
    if (!Array.isArray(recebidos) || !recebidos.length || recebidos.length > 100 ||
      !recebidos.every(item => Number.isSafeInteger(item.id) && item.id > 0 &&
        Number.isSafeInteger(item.qtd) && item.qtd >= 1 && item.qtd <= 99)) {
      return res.status(400).json({ erro: "Carrinho inválido." });
    }
    const ids = [...new Set(recebidos.map(item => item.id))];
    const { rows } = await pool.query(
      "SELECT id, estoque FROM bonecas_np WHERE id = ANY($1::int[]) AND ativo = TRUE", [ids]
    );
    if (rows.length !== ids.length || !disponiveis(recebidos, rows)) {
      return res.status(400).json({ erro: "Há produtos indisponíveis ou com quantidade insuficiente no carrinho." });
    }
    req.session.checkoutCarrinho = quantidades(recebidos).map(([id,qtd])=>({id,qtd}));
    delete req.session.checkoutItens;
    delete req.session.checkoutCores;
    req.session.checkoutChave = crypto.randomUUID();
    responderCheckoutPreparado(req, res, next);
  } catch (erro) { next(erro); }
});

async function itensDoCheckout(req) {
  if (!req.session.checkoutCarrinho) {
    return { itens: await buscarItens(req.session.checkoutItens || [], req.session.checkoutCores || {}), tipo: "personalizada" };
  }
  const carrinho = req.session.checkoutCarrinho;
  const { rows } = await pool.query(
    "SELECT id, nome, preco, estoque FROM bonecas_np WHERE id = ANY($1::int[]) AND ativo = TRUE",
    [carrinho.map(item => item.id)]
  );
  if (!disponiveis(carrinho, rows)) return { itens: [], tipo: "np" };
  const itens = carrinho.flatMap(item => {
    const produto = rows.find(row => row.id === item.id);
    return produto ? [{
      id: produto.id, nome: produto.nome, preco: Number(produto.preco) * item.qtd,
      preco_unitario: Number(produto.preco), quantidade: item.qtd,
      imagem: `/bonecas/${produto.id}/imagem`
    }] : [];
  });
  return { itens: itens.length === carrinho.length ? itens : [], tipo: "np" };
}

router.get("/checkout", exigirLogin, async (req, res, next) => {
  try {
    let itens;
    try { ({ itens } = await itensDoCheckout(req)); }
    catch (erro) {
      if (!erro.message.includes('cores selecionadas')) throw erro;
      itens = [];
      req.session.erroCheckout = erro.message;
    }
    const enderecos = await Usuario.enderecos(req.usuario.id);
    if (!itens.length && req.session.checkoutCarrinho) req.session.erroCheckout = "Uma ou mais bonecas não têm a quantidade solicitada disponível. Revise seu carrinho.";
    if (!req.session.checkoutChave) req.session.checkoutChave = crypto.randomUUID();
    res.render("user/checkout", {
      itens,
      enderecos,
      moeda,
      fretes,
      checkoutChave: req.session.checkoutChave,
      disponivel: configurado(),
      ambientePagamento: ambiente(),
      erroCheckout: req.session.erroCheckout || null
    });
    delete req.session.erroCheckout;
  } catch (erro) {
    next(erro);
  }
});

router.post("/checkout/endereco", exigirLogin, async (req, res, next) => {
  try {
    const campos = ["cep", "logradouro", "numero", "bairro", "cidade", "estado"];
    const dados = Object.fromEntries(
      ["cep", "logradouro", "numero", "complemento", "bairro", "cidade", "estado"]
        .map(campo => [campo, String(req.body[campo] || "").trim()])
    );
    if (campos.some(campo => !dados[campo]) ||
      !/^\d{5}-?\d{3}$/.test(dados.cep) ||
      !/^[A-Za-z]{2}$/.test(dados.estado) ||
      Object.values(dados).some(valor => valor.length > 150)) {
      req.session.erroCheckout = "Preencha um endereço válido.";
      return res.redirect("/checkout");
    }

    await Usuario.salvarEndereco(req.usuario.id, {
      ...dados,
      apelido: null,
      principal: req.body.principal === "on"
    });
    res.redirect("/checkout");
  } catch (erro) {
    next(erro);
  }
});

router.post("/checkout/comprar", exigirLogin, async (req, res, next) => {
  try {
    if (!configurado()) { req.session.erroCheckout = "Pagamento temporariamente indisponível."; return res.redirect("/checkout"); }
    const chave = String(req.body.checkout_chave || "");
    if (!/^[0-9a-f-]{36}$/i.test(chave)) return res.sendStatus(400);
    const existente = (await pool.query("SELECT numero FROM pedidos WHERE checkout_chave=$1 AND usuario_id=$2", [chave,req.usuario.id])).rows[0];
    if (existente) return res.redirect("/pedidos/"+encodeURIComponent(existente.numero)+"/pagar");
    if (chave !== req.session.checkoutChave) return res.sendStatus(409);
    const ids = req.session.checkoutItens || [];
    let itens, tipo;
    try { ({ itens, tipo } = await itensDoCheckout(req)); }
    catch (erro) {
      if (!erro.message.includes('cores selecionadas')) throw erro;
      req.session.erroCheckout = erro.message;
      return res.redirect('/checkout');
    }
    const nome = String(req.body.nome || "").trim();
    const sobrenome = String(req.body.sobrenome || "").trim();
    if (!/^[\p{L}][\p{L} '\-]{0,79}$/u.test(nome) ||
      !/^[\p{L}][\p{L} '\-]{0,79}$/u.test(sobrenome)) {
      req.session.erroCheckout = "Informe nome e sobrenome válidos.";
      return res.redirect("/checkout");
    }
    const enderecoId = Number(Array.isArray(req.body.endereco_id) ? req.body.endereco_id[0] : req.body.endereco_id);
    const enderecos = await Usuario.enderecos(req.usuario.id);
    const endereco = enderecos.find(item => Number(item.id) === enderecoId);
    const frete = String(Array.isArray(req.body.frete) ? req.body.frete[0] : (req.body.frete || ""));
    const pagamento = "a_definir";

    if (!itens.length || (tipo === "personalizada" && itens.length !== ids.length) || !endereco ||
      !Object.hasOwn(fretes, frete)) {
      req.session.erroCheckout = "Confira os itens, endereço, frete e pagamento antes de comprar.";
      return res.redirect("/checkout");
    }

    const subtotal = itens.reduce((soma, item) => soma + item.preco, 0);
    const numero = `MB-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    const client = await pool.connect();
    let pedidoId;
    try {
      await client.query("BEGIN");
      const resultado = await client.query(`
        INSERT INTO pedidos (numero, usuario_id, cliente_nome, cliente_email, tipo,
          itens, endereco, frete, valor_frete, total, pagamento_metodo, pagamento_status, pagamento_ambiente, checkout_chave, estoque_reservado)
        VALUES ($1,$2,$3,$4,$11,$5,$6,$7,$8,$9,$10,'aguardando',$12,$13,$14) RETURNING id
      `, [numero, req.usuario.id, `${nome} ${sobrenome}`, req.usuario.email,
        JSON.stringify(itens), JSON.stringify({
          logradouro: endereco.logradouro, numero: endereco.numero,
          bairro: endereco.bairro, cidade: endereco.cidade,
          estado: endereco.estado, cep: endereco.cep, complemento: endereco.complemento
        }), frete, fretes[frete], subtotal + fretes[frete], pagamento, tipo, ambiente(), chave, tipo === "np"]);
      if (tipo === "np") await reservarEstoque(client,itens,resultado.rows[0].id);
      pedidoId = resultado.rows[0].id;
      await client.query("COMMIT");
    } catch (erro) {
      await client.query("ROLLBACK");
      if (erro.code === "23505") {
        const repetido = (await client.query("SELECT numero FROM pedidos WHERE checkout_chave=$1 AND usuario_id=$2",[chave,req.usuario.id])).rows[0];
        if (repetido) return res.redirect("/pedidos/"+encodeURIComponent(repetido.numero)+"/pagar");
      }
      if (erro.publico) { req.session.erroCheckout = erro.message; return res.redirect("/checkout"); }
      throw erro;
    } finally {
      client.release();
    }

    delete req.session.checkoutChave;
    req.session.ultimoPedidoNumero = numero;
    delete req.session.checkoutItens;
    delete req.session.checkoutCores;
    delete req.session.checkoutCarrinho;
    req.session.save(erro => {
      if (erro) return next(erro);
      res.redirect("/pedidos/"+encodeURIComponent(numero)+"/pagar");
    });
  } catch (erro) {
    next(erro);
  }
});

router.get("/compra/confirmacao", exigirLogin, async (req, res, next) => {
  try {
    const pedido = (await pool.query(
      "SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2",
      [req.session.ultimoPedidoNumero || "", req.usuario.id]
    )).rows[0];
    if (!pedido) return res.redirect("/");
    if (pedido.pagamento_status !== "pago") return res.redirect("/pedidos/"+encodeURIComponent(pedido.numero)+"/pagar");
    res.render("user/compraConfirmada", { pedido });
  } catch (erro) { next(erro); }
});

router.get("/pedidos/:numero", exigirLogin, async (req, res, next) => {
  try {
    const pedido = (await pool.query(
      "SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2",
      [req.params.numero, req.usuario.id]
    )).rows[0];
    if (!pedido) return res.sendStatus(404);
    const solicitacao = (await pool.query('SELECT motivo, detalhes, status, criado_em FROM solicitacoes_reembolso WHERE pedido_id=$1 AND usuario_id=$2 AND status<>\'cancelado\'', [pedido.id, req.usuario.id])).rows[0] || null;
    const chatReembolso = (await pool.query(`
      SELECT a.id FROM atendimentos a
      LEFT JOIN solicitacoes_reembolso r ON r.id=a.reembolso_id
      WHERE a.pedido_id=$1 AND a.usuario_id=$2 AND a.tipo='reembolso'
        AND NOT a.oculto_cliente AND ((a.reembolso_id IS NULL AND a.status<>'resolvido') OR r.status='pendente')
      ORDER BY a.id DESC LIMIT 1
    `, [pedido.id, req.usuario.id])).rows[0] || null;
    res.render("user/detalhesPedido", { pedido, moeda, solicitacao, chatReembolso, reembolsoMensagem: req.query.reembolso === 'enviado' });
  } catch (erro) { next(erro); }
});

router.get('/pedidos/:numero/reembolso', exigirLogin, async (req, res, next) => {
  try {
    const pedido = (await pool.query(
      'SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2',
      [req.params.numero, req.usuario.id]
    )).rows[0];
    if (!pedido) return res.sendStatus(404);
    const solicitacao = (await pool.query(
      'SELECT * FROM solicitacoes_reembolso WHERE pedido_id=$1 AND usuario_id=$2',
      [pedido.id, req.usuario.id]
    )).rows[0] || null;
    res.render('user/reembolso', { pedido, solicitacao, moeda });
  } catch (erro) { next(erro); }
});

router.post('/pedidos/:numero/reembolso', exigirLogin, csrf, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [pedido] } = await client.query(
      'SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2 FOR UPDATE',
      [req.params.numero, req.usuario.id]
    );
    if (!pedido) {
      await client.query('ROLLBACK');
      return res.sendStatus(404);
    }
    await client.query('SELECT id FROM usuarios WHERE id=$1 FOR UPDATE', [req.usuario.id]);
    const { rows: [ativo] } = await client.query("SELECT * FROM atendimentos WHERE usuario_id=$1 AND status<>'resolvido' FOR UPDATE", [req.usuario.id]);
    const { rows: [solicitacao] } = await client.query("SELECT id FROM solicitacoes_reembolso WHERE pedido_id=$1 AND usuario_id=$2 AND status<>'cancelado'", [pedido.id, req.usuario.id]);
    let chat;
    if (solicitacao) {
      ({ rows: [chat] } = await client.query('SELECT id FROM atendimentos WHERE reembolso_id=$1 ORDER BY id DESC LIMIT 1', [solicitacao.id]));
    }
    if (!chat && ativo) {
      if (ativo.tipo === 'reembolso' && String(ativo.pedido_id) !== String(pedido.id)) {
        await client.query('ROLLBACK');
        return res.redirect('/pedidos/' + encodeURIComponent(pedido.numero) + '?abrir_atendimento=1&atendimento_id=' + ativo.id + '&atendimento_conflito=1');
      }
      chat = ativo;
    }
    if (!chat || (ativo && String(chat.id) === String(ativo.id) && ativo.tipo !== 'reembolso')) {
      if (pedido.pagamento_ambiente === 'legado' || !['pago', 'aprovado'].includes(pedido.pagamento_status) || pedido.producao_status === 'cancelado') {
        await client.query('ROLLBACK');
        return res.sendStatus(409);
      }
      if (chat) {
        await client.query("UPDATE atendimentos SET assunto=$2,pedido_id=$3,tipo='reembolso',reembolso_id=$4,etapa='triagem',atualizado_em=now() WHERE id=$1", [chat.id, 'Reembolso · Pedido #' + pedido.numero, pedido.id, solicitacao?.id || null]);
      } else {
        ({ rows: [chat] } = await client.query(`INSERT INTO atendimentos (usuario_id, assunto, pedido_id, tipo, reembolso_id, etapa) VALUES ($1,$2,$3,'reembolso',$4,'triagem') RETURNING id`, [req.usuario.id, 'Reembolso · Pedido #' + pedido.numero, pedido.id, solicitacao?.id || null]));
      }
      await client.query('INSERT INTO atendimento_mensagens (atendimento_id, autor_id, mensagem) VALUES ($1,NULL,$2)', [chat.id, 'Olá! Vamos ajudar com o reembolso do pedido #' + pedido.numero + '. Escolha uma das opções para continuar.']);
    }
    await client.query('COMMIT');
    res.redirect('/pedidos/' + encodeURIComponent(pedido.numero) + '?abrir_atendimento=1&atendimento_id=' + chat.id);
  } catch (error) {
    await client.query('ROLLBACK');
    next(error);
  } finally {
    client.release();
  }
});

router.post('/pedidos/:numero/entregue', exigirLogin, csrf, async (req, res, next) => {
  try {
    const resultado = await pool.query(`UPDATE pedidos
      SET producao_status = 'entregue', entregue_em = NOW(), entrega_confirmada_por = 'cliente'
      WHERE numero = $1 AND usuario_id = $2 AND producao_status = 'enviado'
      RETURNING numero`, [req.params.numero, req.usuario.id]);
    if (!resultado.rowCount) return res.status(409).send('Pedido não encontrado ou ainda não enviado.');
    res.redirect('/pedidos/' + encodeURIComponent(resultado.rows[0].numero));
  } catch (erro) { next(erro); }
});

export default router;
