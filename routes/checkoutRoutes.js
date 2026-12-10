import { confirmarEntrega } from '../services/avaliacaoService.js';
import { apresentarPedido, rotulos, resumirPedido, rotuloAcompanhamento } from '../services/fluxoPedidoService.js';
import { Router } from "express";
import crypto from "node:crypto";
import argon2 from "argon2";
import { cpfValido, normalizarNome, senhaValida, limitarTentativas } from "../utils/segurancaConta.js";
import pool from "../config/database.js";
import { Usuario } from "../models/usuarioModel.js";
import { exigirLogin, csrf } from "../middlewares/acesso.js";
import { responderCheckoutPreparado } from "../utils/retornoLogin.js";

const router = Router();
const limiteCompra = limitarTentativas('compra', 10, 15 * 60 * 1000, true);
import { contextoFrete, cotarFrete, emitirCotacao, validarCotacao, cepNormalizado } from '../services/melhorEnvioService.js';
const limiteFrete = limitarTentativas('frete', 30, 60 * 1000, true);
import { listarCarrinho } from "../services/carrinhoService.js";
import { buscarItens } from "../services/itensPersonalizacaoService.js";
import { validarSelecaoCarrinho, expandirCompra } from "../services/selecaoCarrinho.js";
import { podeEditarPedido, podeCancelarPedido } from "../services/edicaoPedidoService.js";
import { ambiente, transacao, erroCliente, mensagemReembolso } from "../services/pagamentoService.js";
import { stripeTeste } from '../config/stripe.js';
import { reservarPedido, linhasStripe, abrirSessao, cancelarPedidoCliente, sincronizarPedido, pendenteStripe } from '../services/stripeService.js';
const moeda = valor => Number(valor).toLocaleString("pt-BR", {
  style: "currency",
  currency: "BRL"
});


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
    try { itens = await buscarItens(ids, cores, pool, req.body.cilios ?? {}); }
    catch (erro) {
      if (erro.message.includes('cores selecionadas') || erro.message.includes('Paleta') || erro.message.includes('categoria') || erro.message.includes('cílios')) {
        return res.status(400).json({ erro: erro.message });
      }
      throw erro;
    }
    if (!ids.length || itens.length !== ids.length) {
      return res.status(400).json({ erro: "Selecione itens válidos." });
    }

    req.session.checkoutUsuario = req.usuario?.id ?? null;
    req.session.checkoutItens = ids;
    req.session.checkoutCores = Object.fromEntries(itens.map(item => [item.id, item.cores]));
    req.session.checkoutCilios = Object.fromEntries(itens.filter(item => item.cilios_ocultos).map(item => [item.id, true]));
    delete req.session.checkoutCarrinho;
    delete req.session.checkoutSelecao;
    req.session.checkoutChave = crypto.randomUUID();
    responderCheckoutPreparado(req, res, next);
  } catch (erro) {
    next(erro);
  }
});

router.post("/checkout/preparar-carrinho", async (req,res,next)=>{
  try {
    if(!req.usuario) return res.status(401).json({erro:'Entre na sua conta.'});
    if(req.get('x-carrinho-conta') && req.get('x-carrinho-conta')!==String(req.usuario.id)) return res.status(409).json({erro:'A conta mudou. Recarregue a página.'});
    let selecao;
    try {selecao=validarSelecaoCarrinho(req.body.selecao,await listarCarrinho(req.usuario.id));}
    catch(e){return res.status(400).json({erro:e.message});}
    req.session.checkoutUsuario=req.usuario.id;
    req.session.checkoutSelecao=selecao;
    delete req.session.checkoutItens;
    delete req.session.checkoutCores; delete req.session.checkoutCilios;
    delete req.session.checkoutCarrinho;
    req.session.checkoutChave=crypto.randomUUID();
    responderCheckoutPreparado(req,res,next);
  }catch(e){next(e);}
});

async function itensDoCheckout(req,c=pool) {
  const vazio={itens:[],tipo:'personalizada'};
  if(String(req.session.checkoutUsuario)!==String(req.usuario.id))return vazio;
  if(req.session.checkoutSelecao?.length){
    const carrinho=await listarCarrinho(req.usuario.id,c);
    let selecao;
    try {selecao=validarSelecaoCarrinho(req.session.checkoutSelecao,carrinho);}
    catch(e){throw erroCliente(e.message);}
    const itens=expandirCompra(carrinho,selecao);
    const np=itens.some(i=>i.tipo==='np'), personal=itens.some(i=>i.tipo==='personalizada');
    return {itens,tipo:np&&personal?'misto':np?'np':'personalizada'};
  }
  if(req.session.checkoutCarrinho?.length)return vazio; 
  const ids=req.session.checkoutItens||[];
  const itens=ids.length?await buscarItens(ids,req.session.checkoutCores||{},c,req.session.checkoutCilios||{}):[];
  return itens.length===ids.length?{itens,tipo:'personalizada'}:vazio;
}

router.get("/checkout", exigirLogin, async (req, res, next) => {
  try {
    if (!req.session.checkoutChave && req.session.ultimoPedidoNumero) {
      const anterior=(await pool.query('SELECT pagamento_status FROM pedidos WHERE numero=$1 AND usuario_id=$2',[req.session.ultimoPedidoNumero,req.usuario.id])).rows[0];
      if(['pago','aprovado','reembolsado'].includes(anterior?.pagamento_status)) {
        delete req.session.checkoutItens; delete req.session.checkoutCores; delete req.session.checkoutCilios; delete req.session.checkoutCarrinho; delete req.session.checkoutSelecao; delete req.session.checkoutUsuario;
      }
    }
    let itens, tipo;
    try { ({ itens, tipo } = await itensDoCheckout(req)); }
    catch (erro) {
      if (!erro.publico && !erro.message.includes('cores selecionadas') && !erro.message.includes('cílios')) throw erro;
      itens = [];
      tipo = "personalizada";
      req.session.erroCheckout = erro.message;
    }
    const pendente = (await pool.query("SELECT numero FROM pedidos WHERE usuario_id=$1 AND pagamento_ambiente='teste' AND stripe_expira_em IS NOT NULL AND pagamento_status IN ('aguardando','pendente')",[req.usuario.id])).rows[0];
    if (pendente) return res.redirect('/compra/confirmacao?numero='+encodeURIComponent(pendente.numero));
    const enderecos = await Usuario.enderecos(req.usuario.id);
    if (!itens.length && req.session.checkoutCarrinho) req.session.erroCheckout = "Uma ou mais bonecas não têm a quantidade solicitada disponível. Revise seu carrinho.";
    if (!req.session.checkoutChave) req.session.checkoutChave = crypto.randomUUID();
    res.render("user/checkout", {
      itens, tipo,
      enderecos,
      moeda,
      checkoutChave: req.session.checkoutChave,
      erroCheckout: req.session.erroCheckout || null
    });
    delete req.session.erroCheckout;
  } catch (erro) {
    next(erro);
  }
});

router.post('/checkout/frete', exigirLogin, limiteFrete, async (req,res,next) => {
  try {
    if (!req.usuario || !req.session.checkoutChave) return res.status(409).json({erro:'Reabra o checkout.'});
    const {itens}=await itensDoCheckout(req);
    const endereco=(await Usuario.enderecos(req.usuario.id)).find(e=>String(e.id)===String(req.body.endereco_id));
    if (!endereco || !itens.length) return res.status(400).json({erro:'Selecione um endereço e produtos válidos.'});
    const contexto=contextoFrete({usuarioId:req.usuario.id,chave:req.session.checkoutChave,endereco,itens});
    const opcoes=await cotarFrete(contexto);
    res.json({opcoes:opcoes.map(opcao=>({...opcao,token:emitirCotacao(opcao,contexto)}))});
  } catch(e) { if(e.publico)return res.status(e.code).json({erro:e.message}); next(e); }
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


async function congelarImagensNP(c,pedidoId,numero,itens,tipo) {
  for(const item of itens.filter(i=>(i.tipo||tipo)==='np')) {
    const r=await c.query(`INSERT INTO pedido_imagens_np(pedido_id,boneca_id,imagem)
      SELECT $1,id,imagem FROM bonecas_np WHERE id=$2 AND imagem IS NOT NULL
      ON CONFLICT(pedido_id,boneca_id) DO NOTHING`,[pedidoId,item.id]);
    if(r.rowCount || (await c.query('SELECT 1 FROM pedido_imagens_np WHERE pedido_id=$1 AND boneca_id=$2',[pedidoId,item.id])).rowCount) {
      item.imagem=`/pedidos/${encodeURIComponent(numero)}/imagem-np/${item.id}`;
    }
  }
}
router.get('/pedidos/:numero/imagem-np/:id',exigirLogin,async(req,res,next)=>{
  try {
    const id=Number(req.params.id);
    if(!Number.isSafeInteger(id)||id<=0||id>2147483647) return res.sendStatus(404);
    const {rows}=await pool.query(`SELECT f.imagem FROM pedido_imagens_np f JOIN pedidos p ON p.id=f.pedido_id
      WHERE p.numero=$1 AND f.boneca_id=$2 AND (p.usuario_id=$3 OR $4::boolean)`,[req.params.numero,id,req.usuario.id,req.usuario.tipo==='admin']);
    const b=rows[0]?.imagem;
    if(!Buffer.isBuffer(b))return res.sendStatus(404);
    const mime=b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':b[0]===255&&b[1]===216&&b[2]===255?'image/jpeg':b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'?'image/webp':['GIF87a','GIF89a'].includes(b.toString('ascii',0,6))?'image/gif':null;
    if(!mime)return res.sendStatus(404);
    res.set({'Content-Type':mime,'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'}).send(b);
  }catch(e){next(e);}
});

router.post("/checkout/comprar", exigirLogin, limiteCompra, async (req, res, next) => {
  try {
    const chave = String(req.body.checkout_chave || "");
    if (!/^[0-9a-f-]{36}$/i.test(chave)) return res.sendStatus(400);
    const existente = (await pool.query("SELECT * FROM pedidos WHERE checkout_chave=$1 AND usuario_id=$2", [chave,req.usuario.id])).rows[0];
    const json = req.accepts(["html","json"]) === "json";
    const responder = async pedido => {
      const retorno = '/compra/confirmacao?numero='+encodeURIComponent(pedido.numero);
      let destino=retorno;
      if(pendenteStripe(pedido)) {
        try { destino=await abrirSessao(pedido)||retorno; }
        catch(e) { console.error('Stripe checkout',pedido.id,e.code||e.type||e.name); destino=retorno+'&erro=1'; }
      }
      return json ? res.json({numero:pedido.numero,url:destino}) : res.redirect(303,destino);
    };
    if (existente) return await responder(existente);
    stripeTeste();
    if (chave !== req.session.checkoutChave) return res.sendStatus(409);
    let itens, tipo;
    try { ({ itens, tipo } = await itensDoCheckout(req)); }
    catch (erro) {
      if (!erro.publico && !erro.message.includes('cores selecionadas') && !erro.message.includes('cílios')) throw erro;
      req.session.erroCheckout = erro.message;
      return res.redirect('/checkout');
    }
    const nome = normalizarNome(req.usuario.nome_completo);
    if (!nome) {
      req.session.erroCheckout = "Informe seu nome completo em Meus dados antes de comprar.";
      return res.redirect("/checkout");
    }
    if (!cpfValido(req.body.cpf) || req.body.responsavel !== 'sim') {
      req.session.erroCheckout = "Informe um CPF válido e confirme que é o comprador responsável.";
      return res.redirect("/checkout");
    }
    const senha = req.body.senha_compra;
    const credencial = await Usuario.senha(req.usuario.id);
    if (!senhaValida(senha) || !credencial || !(await argon2.verify(credencial.senha_hash, senha))) {
      req.session.erroCheckout = "Senha da conta incorreta.";
      return res.redirect("/checkout");
    }
    const enderecoId = Number(Array.isArray(req.body.endereco_id) ? req.body.endereco_id[0] : req.body.endereco_id);
    const enderecos = await Usuario.enderecos(req.usuario.id);
    const endereco = enderecos.find(item => Number(item.id) === enderecoId);
    const frete = req.body.frete;
    const pagamento = 'cartao';

    if (!itens.length || !endereco ||
      typeof frete !== 'string') {
      req.session.erroCheckout = "Confira os itens, endereço, frete e pagamento antes de comprar.";
      return res.redirect("/checkout");
    }

    let subtotal = itens.reduce((soma, item) => soma + Math.round(item.preco*100), 0)/100;
    const numero = `MB-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    let pedidoCriado;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query('SELECT id FROM usuarios WHERE id=$1 FOR UPDATE',[req.usuario.id]);
      const repetido = (await client.query('SELECT * FROM pedidos WHERE checkout_chave=$1 AND usuario_id=$2',[chave,req.usuario.id])).rows[0];
      if (repetido) { await client.query('ROLLBACK'); return res.redirect(303,'/compra/confirmacao?numero='+encodeURIComponent(repetido.numero)); }
      const pendente=(await client.query("SELECT numero FROM pedidos WHERE usuario_id=$1 AND pagamento_ambiente='teste' AND stripe_expira_em IS NOT NULL AND pagamento_status IN ('aguardando','pendente')",[req.usuario.id])).rows[0];
      if(pendente){await client.query('ROLLBACK');return res.redirect(303,'/compra/confirmacao?numero='+encodeURIComponent(pendente.numero));}
      const atual = await itensDoCheckout(req,client);
      if(!atual.itens.length || JSON.stringify(atual.itens)!==JSON.stringify(itens) || atual.tipo!==tipo) throw erroCliente('Os produtos mudaram. Revise a compra novamente.');
      itens=atual.itens;
      subtotal=itens.reduce((s,i)=>s+Math.round(i.preco*100),0)/100;
      const enderecoAtual=(await client.query('SELECT * FROM usuario_enderecos WHERE id=$1 AND usuario_id=$2 FOR SHARE',[enderecoId,req.usuario.id])).rows[0];
      if(!enderecoAtual || ['logradouro','numero','bairro','cidade','estado','cep','complemento'].some(k=>enderecoAtual[k]!==endereco[k])) throw erroCliente('O endereço mudou. Revise a compra novamente.');
      const cotacao=validarCotacao(frete,contextoFrete({usuarioId:req.usuario.id,chave,endereco:enderecoAtual,itens}));
      const total=(Math.round(subtotal*100)+Math.round(cotacao.valor*100))/100;
      linhasStripe({itens,numero,total,valor_frete:cotacao.valor});
      const resultado = await client.query(`
        INSERT INTO pedidos (numero, usuario_id, cliente_nome, cliente_email, tipo,
          itens, endereco, frete, valor_frete, total, pagamento_metodo, pagamento_status, pagamento_ambiente, checkout_chave, estoque_reservado, frete_cotacao)
        VALUES ($1,$2,$3,$4,$11,$5,$6,$7,$8,$9,$10,'aguardando',$12,$13,$14,$15) RETURNING id
      `, [numero, req.usuario.id, nome, req.usuario.email,
        JSON.stringify(itens), JSON.stringify({
          logradouro: endereco.logradouro, numero: endereco.numero,
          bairro: endereco.bairro, cidade: endereco.cidade,
          estado: endereco.estado, cep: endereco.cep, complemento: endereco.complemento
        }), `${cotacao.transportadora} — ${cotacao.servico}`, cotacao.valor, total, pagamento, tipo, ambiente(), chave, false, JSON.stringify(cotacao)]);
      await reservarPedido(client, resultado.rows[0].id, itens, tipo, req.session.checkoutSelecao);
      if(tipo!=='personalizada') {
        await congelarImagensNP(client,resultado.rows[0].id,numero,itens,tipo);
        await client.query('UPDATE pedidos SET itens=$2 WHERE id=$1',[resultado.rows[0].id,JSON.stringify(itens)]);
      }
      pedidoCriado=(await client.query('SELECT * FROM pedidos WHERE id=$1',[resultado.rows[0].id])).rows[0];
      await client.query("COMMIT");
    } catch (erro) {
      await client.query("ROLLBACK");
      if (erro.code === "23505") {
        const repetido = (await client.query("SELECT * FROM pedidos WHERE checkout_chave=$1 AND usuario_id=$2",[chave,req.usuario.id])).rows[0];
        if (repetido) return res.redirect(303,'/compra/confirmacao?numero='+encodeURIComponent(repetido.numero));
      }
      if (erro.publico) { if(json) return res.status(409).json({erro:erro.message}); req.session.erroCheckout = erro.message; return res.redirect("/checkout"); }
      throw erro;
    } finally {
      client.release();
    }

    delete req.session.checkoutChave;
    req.session.ultimoPedidoNumero = numero;
    await new Promise((resolve,reject)=>req.session.save(e=>e?reject(e):resolve()));
    return await responder(pedidoCriado);
  } catch (erro) {
    next(erro);
  }
});

router.get("/compra/confirmacao", exigirLogin, async (req, res, next) => {
  try {
    let pedido = (await pool.query(
      "SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2",
      [typeof req.query.numero === "string" ? req.query.numero : req.session.ultimoPedidoNumero || "", req.usuario.id]
    )).rows[0];
    if (!pedido) return res.redirect("/");
    if(pendenteStripe(pedido) && (pedido.stripe_session_id || req.query.session_id || new Date(pedido.stripe_expira_em)<new Date())) {
      try { pedido=await sincronizarPedido(pedido); }
      catch(e){console.error('Stripe retorno',pedido.id,e.code||e.type||e.name);}
    }
    if(['pago','aprovado'].includes(pedido.pagamento_status) && req.session.ultimoPedidoNumero===pedido.numero && !req.session.checkoutChave) {
      delete req.session.checkoutItens; delete req.session.checkoutCores; delete req.session.checkoutCilios; delete req.session.checkoutCarrinho; delete req.session.checkoutSelecao; delete req.session.checkoutUsuario;
    }
    res.render("user/compraConfirmada", { pedido, moeda, erroPagamento: req.query.erro==='1' });
  } catch (erro) { next(erro); }
});

async function pedidoDoCliente(req) {
  return (await pool.query('SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2',[req.params.numero,req.usuario.id])).rows[0];
}
router.get('/pedidos/:numero/pagamento/status',exigirLogin,async(req,res,next)=>{
  try { const p=await pedidoDoCliente(req); if(!p)return res.sendStatus(404); res.json({status:p.pagamento_status}); } catch(e){next(e);}
});
router.post('/pedidos/:numero/pagamento/continuar',exigirLogin,async(req,res,next)=>{
  try { const p=await pedidoDoCliente(req); if(!p)return res.sendStatus(404); const retorno='/compra/confirmacao?numero='+encodeURIComponent(p.numero); if(!pendenteStripe(p))return res.redirect(303,retorno); try{const url=await abrirSessao(p);return res.redirect(303,url||retorno);}catch(e){console.error('Stripe continuar',p.id,e.code||e.type||e.name);return res.redirect(303,retorno+'&erro=1');} }catch(e){next(e);}
});
router.post(['/pedidos/:numero/cancelar','/pedidos/:numero/pagamento/cancelar'],exigirLogin,csrf,async(req,res,next)=>{
  try {
    const p=await pedidoDoCliente(req);
    if(!p)return res.sendStatus(404);
    await cancelarPedidoCliente(p.id,req.usuario.id);
    return res.redirect(303,'/pedidos/'+encodeURIComponent(p.numero));
  } catch(e) { if(e.publico)return res.status(e.code).send(e.message);next(e); }
});

async function verificarEdicao(c,p) {
  if(!podeEditarPedido(p)||!(p.pagamento_ambiente==='simulado'||(p.pagamento_ambiente==='teste'&&p.stripe_expira_em)))throw erroCliente('O pedido não está disponível para edição.');
  if((await c.query("SELECT 1 FROM solicitacoes_reembolso WHERE pedido_id=$1 AND status NOT IN ('cancelado','recusado')",[p.id])).rowCount)throw erroCliente('Existe uma solicitação de reembolso.');
}
router.get('/pedidos/:numero/editar',exigirLogin,async(req,res,next)=>{
 try {const p=(await pool.query('SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2',[req.params.numero,req.usuario.id])).rows[0];if(!p)return res.sendStatus(404);await verificarEdicao(pool,p);res.render('user/editarPedido',{pedido:p,enderecos:await Usuario.enderecos(req.usuario.id)});}catch(e){if(e.publico)return res.status(e.code).send(e.message);next(e);}
});
router.post('/pedidos/:numero/editar',exigirLogin,csrf,async(req,res,next)=>{
 try {
  await transacao(async c=>{
   const p=(await c.query('SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2 FOR UPDATE',[req.params.numero,req.usuario.id])).rows[0];
   if(!p)throw erroCliente('Pedido não encontrado.',404);await verificarEdicao(c,p);
   if(Object.keys(req.body).some(k=>!['_csrf','endereco_id'].includes(k)))throw erroCliente('Apenas o endereço pode ser alterado.',400);
   if(req.body.endereco_id==='atual')return;
   const id=String(req.body.endereco_id||'');
   if(!/^\d+$/.test(id))throw erroCliente('Endereço inválido.',400);
   const e=(await c.query('SELECT logradouro,numero,bairro,cidade,estado,cep,complemento FROM usuario_enderecos WHERE id=$1 AND usuario_id=$2',[id,req.usuario.id])).rows[0];
   if(!e)throw erroCliente('Endereço inválido.',400);
   if(p.frete_cotacao && cepNormalizado(e.cep)!==cepNormalizado(p.endereco.cep))throw erroCliente('O frete já foi calculado para o CEP original. Cancele e refaça a compra para outro CEP.');
   await c.query('UPDATE pedidos SET endereco=$2 WHERE id=$1',[p.id,JSON.stringify(e)]);
  });res.redirect(303,'/pedidos/'+encodeURIComponent(req.params.numero));
 }catch(e){if(e.publico)return res.status(e.code).send(e.message);next(e);}
});

router.get('/pedidos', exigirLogin, async (req, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT numero, criado_em, total, tipo, itens, producao_status,
      etapas_itens, pagamento_ambiente, pagamento_status, stripe_expira_em
      FROM pedidos WHERE usuario_id=$1 ORDER BY criado_em DESC, id DESC`, [req.usuario.id]);
    res.render('user/meusPedidos', { pedidos: rows.map(resumirPedido), moeda });
  } catch (erro) {
    next(erro);
  }
});

router.get("/pedidos/:numero", exigirLogin, async (req, res, next) => {
  try {
    const pedido = (await pool.query(
      "SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2",
      [req.params.numero, req.usuario.id]
    )).rows[0];
    if (!pedido) return res.sendStatus(404);
    const solicitacao = (await pool.query('SELECT motivo, detalhes, status, criado_em FROM solicitacoes_reembolso WHERE pedido_id=$1 AND usuario_id=$2 AND status<>\'cancelado\'', [pedido.id, req.usuario.id])).rows[0] || null;
    res.render("user/detalhesPedido", { pedido: apresentarPedido(pedido), rotulos, moeda, rotuloAcompanhamento, podeEditar: podeEditarPedido(pedido) && (pedido.pagamento_ambiente==='simulado'||(pedido.pagamento_ambiente==='teste'&&pedido.stripe_expira_em)) && !solicitacao, podeCancelar: podeCancelarPedido(pedido) && !['aprovado','processando','falha','concluido'].includes(solicitacao?.status), solicitacao, reembolsoMensagem: req.query.reembolso === 'enviado' });
  } catch (erro) { next(erro); }
});

const motivosReembolso = ['Arrependimento da compra','Produto com defeito','Produto danificado','Produto diferente do pedido','Item faltante','Problema na entrega','Outro motivo'];
function podeSolicitarReembolso(p) {
  return (p.pagamento_ambiente==='simulado'||(p.pagamento_ambiente==='teste'&&p.stripe_expira_em)) && ['pago','aprovado'].includes(p.pagamento_status) && p.producao_status!=='cancelado' && !podeCancelarPedido(p);
}
router.get('/pedidos/:numero/reembolso', exigirLogin, async (req,res,next)=>{
  try {
    const pedido=await pedidoDoCliente(req);
    if(!pedido)return res.sendStatus(404);
    const solicitacao=(await pool.query("SELECT id FROM solicitacoes_reembolso WHERE pedido_id=$1 AND usuario_id=$2 AND status<>'cancelado'",[pedido.id,req.usuario.id])).rows[0];
    if(solicitacao || !podeSolicitarReembolso(pedido))return res.redirect(303,'/pedidos/'+encodeURIComponent(pedido.numero));
    res.render('user/reembolso',{pedido,motivos:motivosReembolso,moeda});
  }catch(e){next(e);}
});
router.post('/pedidos/:numero/reembolso', exigirLogin, csrf, async (req,res,next)=>{
  try {
    const motivo=typeof req.body?.motivo==='string'?req.body.motivo.trim():'';
    const detalhes=typeof req.body?.detalhes==='string'?req.body.detalhes.trim():'';
    if(!motivosReembolso.includes(motivo)||!detalhes||detalhes.length>3000)throw erroCliente('Informe um motivo válido e uma descrição de até 3000 caracteres.',400);
    await transacao(async c=>{
      const pedido=(await c.query('SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2 FOR UPDATE',[req.params.numero,req.usuario.id])).rows[0];
      if(!pedido)throw erroCliente('Pedido não encontrado.',404);
      if(!podeSolicitarReembolso(pedido))throw erroCliente('O pedido não está disponível para reembolso.');
      const anterior=(await c.query('SELECT id,status FROM solicitacoes_reembolso WHERE pedido_id=$1 FOR UPDATE',[pedido.id])).rows[0];
      if(anterior && anterior.status!=='cancelado')throw erroCliente('Já existe uma solicitação para este pedido.');
      const s=(await c.query(`INSERT INTO solicitacoes_reembolso(pedido_id,usuario_id,motivo,detalhes,status) VALUES($1,$2,$3,$4,'pendente') ON CONFLICT(pedido_id) DO UPDATE SET motivo=EXCLUDED.motivo,detalhes=EXCLUDED.detalhes,status='pendente',criado_em=now(),analisado_em=NULL,stripe_refund_id=NULL,stripe_admin_id=NULL WHERE solicitacoes_reembolso.status='cancelado' RETURNING id`,[pedido.id,req.usuario.id,motivo,detalhes])).rows[0];
      if(!s)throw erroCliente('Já existe uma solicitação para este pedido.');
      await mensagemReembolso(c,s.id,'Recebemos sua solicitação de reembolso. Nossa equipe analisará o pedido. Responda a este e-mail caso precise enviar fotografias ou informações adicionais.');
    });
    res.redirect(303,'/pedidos/'+encodeURIComponent(req.params.numero)+'?reembolso=enviado');
  }catch(e){if(e.publico)return res.status(e.code).send(e.message);next(e);}
});
router.post('/pedidos/:numero/reembolso/cancelar', exigirLogin, csrf, async (req,res,next)=>{
  try {
    await transacao(async c=>{
      const p=(await c.query('SELECT id,producao_status FROM pedidos WHERE numero=$1 AND usuario_id=$2 FOR UPDATE',[req.params.numero,req.usuario.id])).rows[0];
      if(!p)throw erroCliente('Pedido não encontrado.',404);
      if(p.producao_status==='cancelado')throw erroCliente('O pedido está cancelado.');
      const s=(await c.query("UPDATE solicitacoes_reembolso SET status='cancelado',analisado_em=now() WHERE pedido_id=$1 AND usuario_id=$2 AND status='pendente' RETURNING id",[p.id,req.usuario.id])).rows[0];
      if(!s)throw erroCliente('A solicitação não pode mais ser cancelada.');
      await mensagemReembolso(c,s.id,'Sua solicitação de reembolso foi cancelada.');
    });
    res.redirect(303,'/pedidos/'+encodeURIComponent(req.params.numero));
  }catch(e){if(e.publico)return res.status(e.code).send(e.message);next(e);}
});
router.post('/pedidos/:numero/entregue', exigirLogin, csrf, async (req, res, next) => {
  try {
    const pedido = await transacao(c => confirmarEntrega(c, { numero: req.params.numero, usuarioId: req.usuario.id, origem: 'cliente' }));
    if (!pedido) return res.sendStatus(409);
    res.redirect(303, '/pedidos/' + encodeURIComponent(pedido.numero));
  } catch (erro) { next(erro); }
});

export default router;
