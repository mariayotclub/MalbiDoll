import { apresentarPedido, rotulos } from '../services/fluxoPedidoService.js';
import { normalizarPaletas } from "../public/scripts/paletasItem.js";
import { Router } from "express";
import crypto from "node:crypto";
import pool from "../config/database.js";
import { Usuario } from "../models/usuarioModel.js";
import { exigirLogin, csrf } from "../middlewares/acesso.js";
import { responderCheckoutPreparado } from "../utils/retornoLogin.js";

const router = Router();
const fretes = { economico: 12.9, expresso: 24.9 };
import { listarCarrinho, consumirCarrinho } from "../services/carrinhoService.js";
import { buscarItens } from "../services/itensPersonalizacaoService.js";
import { validarSelecaoCarrinho, expandirCompra } from "../services/selecaoCarrinho.js";
import { podeEditarPedido, diferencasEstoque } from "../services/edicaoPedidoService.js";
import { ambiente, metodoValido, confirmarSimulacao, transacao, erroCliente } from "../services/pagamentoService.js";
const moeda = valor => Number(valor).toLocaleString("pt-BR", {
  style: "currency",
  currency: "BRL"
});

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

    req.session.checkoutUsuario = req.usuario?.id ?? null;
    req.session.checkoutItens = ids;
    req.session.checkoutCores = Object.fromEntries(itens.map(item => [item.id, item.cores]));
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
    delete req.session.checkoutCores;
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
  if(req.session.checkoutCarrinho?.length)return vazio; // rascunho antigo: selecionar novamente
  const ids=req.session.checkoutItens||[];
  const itens=ids.length?await buscarItens(ids,req.session.checkoutCores||{},c):[];
  return itens.length===ids.length?{itens,tipo:'personalizada'}:vazio;
}

router.get("/checkout", exigirLogin, async (req, res, next) => {
  try {
    let itens, tipo;
    try { ({ itens, tipo } = await itensDoCheckout(req)); }
    catch (erro) {
      if (!erro.publico && !erro.message.includes('cores selecionadas')) throw erro;
      itens = [];
      tipo = "personalizada";
      req.session.erroCheckout = erro.message;
    }
    const enderecos = await Usuario.enderecos(req.usuario.id);
    if (!itens.length && req.session.checkoutCarrinho) req.session.erroCheckout = "Uma ou mais bonecas não têm a quantidade solicitada disponível. Revise seu carrinho.";
    if (!req.session.checkoutChave) req.session.checkoutChave = crypto.randomUUID();
    res.render("user/checkout", {
      itens, tipo,
      enderecos,
      moeda,
      fretes,
      checkoutChave: req.session.checkoutChave,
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

// Copia as fotos das bonecas prontas no mesmo commit do pedido.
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

router.post("/checkout/comprar", exigirLogin, async (req, res, next) => {
  try {
    const chave = String(req.body.checkout_chave || "");
    if (!/^[0-9a-f-]{36}$/i.test(chave)) return res.sendStatus(400);
    const existente = (await pool.query("SELECT numero FROM pedidos WHERE checkout_chave=$1 AND usuario_id=$2", [chave,req.usuario.id])).rows[0];
    const json = req.accepts(["html","json"]) === "json";
    const responder = numero => json ? res.json({numero}) : res.redirect(303,"/compra/confirmacao?numero="+encodeURIComponent(numero));
    if (existente) return responder(existente.numero);
    if (chave !== req.session.checkoutChave) return res.sendStatus(409);
    let itens, tipo;
    try { ({ itens, tipo } = await itensDoCheckout(req)); }
    catch (erro) {
      if (!erro.publico && !erro.message.includes('cores selecionadas')) throw erro;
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
    const pagamento = req.body.pagamento_metodo;

    if (!itens.length || !endereco ||
      !Object.hasOwn(fretes, frete) || !metodoValido(pagamento)) {
      req.session.erroCheckout = "Confira os itens, endereço, frete e pagamento antes de comprar.";
      return res.redirect("/checkout");
    }

    let subtotal = itens.reduce((soma, item) => soma + item.preco, 0);
    const numero = `MB-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query('SELECT id FROM usuarios WHERE id=$1 FOR UPDATE',[req.usuario.id]);
      const repetido = (await client.query('SELECT numero FROM pedidos WHERE checkout_chave=$1 AND usuario_id=$2',[chave,req.usuario.id])).rows[0];
      if (repetido) { await client.query('ROLLBACK'); return responder(repetido.numero); }
      const atual = await itensDoCheckout(req,client);
      if(!atual.itens.length || JSON.stringify(atual.itens)!==JSON.stringify(itens) || atual.tipo!==tipo) throw erroCliente('Os produtos mudaram. Revise a compra novamente.');
      itens=atual.itens;
      subtotal=itens.reduce((s,i)=>s+i.preco,0);
      const resultado = await client.query(`
        INSERT INTO pedidos (numero, usuario_id, cliente_nome, cliente_email, tipo,
          itens, endereco, frete, valor_frete, total, pagamento_metodo, pagamento_status, pagamento_ambiente, checkout_chave, estoque_reservado)
        VALUES ($1,$2,$3,$4,$11,$5,$6,$7,$8,$9,$10,'aguardando',$12,$13,$14) RETURNING id
      `, [numero, req.usuario.id, `${nome} ${sobrenome}`, req.usuario.email,
        JSON.stringify(itens), JSON.stringify({
          logradouro: endereco.logradouro, numero: endereco.numero,
          bairro: endereco.bairro, cidade: endereco.cidade,
          estado: endereco.estado, cep: endereco.cep, complemento: endereco.complemento
        }), frete, fretes[frete], subtotal + fretes[frete], pagamento, tipo, ambiente(), chave, false]);
      await confirmarSimulacao(client, resultado.rows[0].id, itens, tipo, subtotal + fretes[frete]);
      if(tipo!=='personalizada') {
        await congelarImagensNP(client,resultado.rows[0].id,numero,itens,tipo);
        await client.query('UPDATE pedidos SET itens=$2 WHERE id=$1',[resultado.rows[0].id,JSON.stringify(itens)]);
      }
      if(req.session.checkoutSelecao?.length) await consumirCarrinho(client,req.usuario.id,req.session.checkoutSelecao);
      await client.query("COMMIT");
    } catch (erro) {
      await client.query("ROLLBACK");
      if (erro.code === "23505") {
        const repetido = (await client.query("SELECT numero FROM pedidos WHERE checkout_chave=$1 AND usuario_id=$2",[chave,req.usuario.id])).rows[0];
        if (repetido) return responder(repetido.numero);
      }
      if (erro.publico) { if(json) return res.status(409).json({erro:erro.message}); req.session.erroCheckout = erro.message; return res.redirect("/checkout"); }
      throw erro;
    } finally {
      client.release();
    }

    delete req.session.checkoutChave;
    req.session.ultimoPedidoNumero = numero;
    delete req.session.checkoutItens;
    delete req.session.checkoutCores;
    delete req.session.checkoutCarrinho;
    delete req.session.checkoutSelecao;
    delete req.session.checkoutUsuario;
    req.session.save(erro => {
      if (erro) return next(erro);
      responder(numero);
    });
  } catch (erro) {
    next(erro);
  }
});

router.get("/compra/confirmacao", exigirLogin, async (req, res, next) => {
  try {
    const pedido = (await pool.query(
      "SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2",
      [typeof req.query.numero === "string" ? req.query.numero : req.session.ultimoPedidoNumero || "", req.usuario.id]
    )).rows[0];
    if (!pedido) return res.redirect("/");
    if (!["pago","aprovado"].includes(pedido.pagamento_status)) return res.redirect("/pedidos/"+encodeURIComponent(pedido.numero));
    res.render("user/compraConfirmada", { pedido, moeda });
  } catch (erro) { next(erro); }
});

async function opcoesEdicao(p) {
  const prontas=p.tipo==='personalizada'?[]:(await pool.query("SELECT id,nome,preco,estoque,ativo FROM bonecas_np WHERE ativo OR id=ANY($1::int[]) ORDER BY nome",[p.itens.filter(i=>(i.tipo||p.tipo)==='np').map(i=>i.id)])).rows.map(i=>({...i,tipo:'np'}));
  const pecas=p.tipo==='np'||p.itens.some(i=>i.grupo_personalizacao)?[]:(await pool.query(`SELECT i.id,i.nome,i.preco,c.nome AS categoria, CASE WHEN c.nome='Corpo' THEN COALESCE(c.cores_compartilhadas,'[]'::jsonb) ELSE i.cores END AS cores FROM itens i JOIN subcategoria s ON s.id=i.subcategoria_id JOIN categoria c ON c.id=s.categoria_id ORDER BY c.nome,i.nome`)).rows.map(i=>({...i,tipo:'personalizada',paletas:normalizarPaletas(i.cores||[])}));
  return [...prontas,...pecas];
}
async function verificarEdicao(c,p) {
  if(!podeEditarPedido(p)||p.pagamento_ambiente!==ambiente())throw erroCliente('O pedido não está disponível para edição.');
  if((await c.query("SELECT 1 FROM solicitacoes_reembolso WHERE pedido_id=$1 AND status NOT IN ('cancelado','recusado')",[p.id])).rowCount)throw erroCliente('Existe uma solicitação de reembolso.');
  if((await c.query("SELECT 1 FROM atendimentos WHERE pedido_id=$1 AND tipo='reembolso' AND status<>'resolvido'",[p.id])).rowCount)throw erroCliente('Existe um atendimento de reembolso.');
}
router.get('/pedidos/:numero/editar',exigirLogin,async(req,res,next)=>{
 try {const p=(await pool.query('SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2',[req.params.numero,req.usuario.id])).rows[0];if(!p)return res.sendStatus(404);await verificarEdicao(pool,p);res.render('user/editarPedido',{pedido:p,opcoes:await opcoesEdicao(p),enderecos:await Usuario.enderecos(req.usuario.id),fretes,moeda,erro:null});}catch(e){if(e.publico)return res.status(e.code).send(e.message);next(e);}
});
router.post('/pedidos/:numero/editar',exigirLogin,csrf,async(req,res,next)=>{
 try {
  await transacao(async c=>{
   const p=(await c.query('SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2 FOR UPDATE',[req.params.numero,req.usuario.id])).rows[0];
   if(!p)throw erroCliente('Pedido não encontrado.',404);await verificarEdicao(c,p);
   const nome=String(req.body.cliente_nome||'').trim();if(!nome||nome.length>160||!/^[\p{L}][\p{L} '\-]{0,159}$/u.test(nome))throw erroCliente('Nome inválido.',400);
   const frete=String(req.body.frete||'');if(!Object.hasOwn(fretes,frete))throw erroCliente('Frete inválido.',400);
   let endereco=p.endereco;
   if(req.body.endereco_id!=='atual') {const e=(await Usuario.enderecos(req.usuario.id)).find(i=>String(i.id)===String(req.body.endereco_id));if(!e)throw erroCliente('Endereço inválido.',400);endereco=Object.fromEntries(['logradouro','numero','bairro','cidade','estado','cep','complemento'].map(k=>[k,e[k]]));}
   const qtd=req.body.qtd||{}, selecionados=req.body.selecionados||[];
   let itens=[];
   const prontasAntes=p.itens.filter(i=>(i.tipo||p.tipo)==='np');
   const pecasAntes=p.itens.filter(i=>(i.tipo||p.tipo)==='personalizada');
   if(p.tipo!=='personalizada') {
    if(typeof qtd!=='object'||Array.isArray(qtd))throw erroCliente('Itens inválidos.',400);
    const entradas=Object.entries(qtd).filter(([,v])=>Number(v)!==0);
    if(!entradas.length||entradas.length>100||entradas.some(([id,v])=>!/^\d+$/.test(id)||!Number.isSafeInteger(Number(id))||Number(id)<=0||!Number.isInteger(Number(v))||Number(v)<1||Number(v)>99))throw erroCliente('Selecione quantidades válidas.',400);
    const ids=entradas.map(([id])=>Number(id));
    const todos=[...new Set([...ids,...prontasAntes.map(i=>Number(i.id))])].sort((a,b)=>a-b);
    const rows=(await c.query('SELECT id,nome,preco,ativo,estoque,estoque_reservado FROM bonecas_np WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE',[todos])).rows;
    itens=entradas.map(([id,v])=>{const b=rows.find(r=>r.id===Number(id)),anterior=prontasAntes.find(i=>Number(i.id)===Number(id));if(!b||(!b.ativo&&(!anterior||Number(v)>Number(anterior.quantidade))))throw erroCliente('Produto indisponível.');const unit=Number(anterior?.preco_unitario??(anterior?Number(anterior.preco)/Number(anterior.quantidade||1):b.preco));return {id:b.id,tipo:'np',nome:anterior?.nome??b.nome,preco:Math.round(unit*Number(v)*100)/100,preco_unitario:unit,quantidade:Number(v),imagem:anterior?.imagem||`/bonecas/${b.id}/imagem`};});
    const pago=['pago','aprovado'].includes(p.pagamento_status);
    if(!pago&&!p.estoque_reservado)throw erroCliente('O pedido não possui reserva de estoque válida.');
    for(const [id,delta] of diferencasEstoque(prontasAntes,itens)) {
     await c.query("SELECT set_config('malbidoll.movimento_estoque','ajuste_edicao',true),set_config('malbidoll.pedido_estoque',$1,true)",[String(p.id)]);
     const r=pago?await c.query('UPDATE bonecas_np SET estoque=estoque-$2 WHERE id=$1 AND estoque-$2>=0 RETURNING id',[id,delta]):await c.query('UPDATE bonecas_np SET estoque=estoque-$2,estoque_reservado=estoque_reservado+$2 WHERE id=$1 AND estoque-$2>=0 AND estoque_reservado+$2>=0 RETURNING id',[id,delta]);
     if(!r.rowCount)throw erroCliente('Estoque insuficiente ou produto removido.');
    }
   }
   if(p.tipo!=='np' && pecasAntes.some(i=>i.grupo_personalizacao)) {
    itens.push(...pecasAntes); // não colapsar configurações distintas
   } else if(p.tipo!=='np') {
    const ids=[...new Set((Array.isArray(selecionados)?selecionados:[selecionados]).map(Number))];
    if(!ids.length||ids.length>100||ids.some(id=>!Number.isSafeInteger(id)||id<=0))throw erroCliente('Selecione itens válidos.',400);
    const cores={};for(const id of ids){const v=req.body.cores?.[id];if(v!==undefined)cores[id]=Array.isArray(v)?v:[v];}
    let pecas;
    try{pecas=await buscarItens(ids,cores,c);}catch(e){throw erroCliente(e.message,400);}
    if(pecas.length!==ids.length)throw erroCliente('Um item não está mais disponível.');
    itens.push(...pecas.map(i=>{const a=pecasAntes.find(x=>Number(x.id)===i.id);return a?{...i,preco:Number(a.preco)}:i;}));
   }
   const total=Math.round((itens.reduce((a,i)=>a+i.preco,0)+fretes[frete])*100)/100;
   if(['pago','aprovado'].includes(p.pagamento_status)&&Math.round(total*100)!==Math.round(Number(p.total)*100))throw erroCliente('Pedido pago: a edição deve manter o valor total. Para alterar o valor, solicite atendimento.');
   if(p.tipo!=='personalizada') await congelarImagensNP(c,p.id,p.numero,itens,p.tipo);
   await c.query('UPDATE pedidos SET cliente_nome=$2,endereco=$3,frete=$4,valor_frete=$5,total=$6,itens=$7 WHERE id=$1',[p.id,nome,JSON.stringify(endereco),frete,fretes[frete],total,JSON.stringify(itens)]);
  });res.redirect(303,'/pedidos/'+encodeURIComponent(req.params.numero));
 }catch(e){if(e.publico)return res.status(e.code).send(e.message);next(e);}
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
    res.render("user/detalhesPedido", { pedido: apresentarPedido(pedido), rotulos, moeda, podeEditar: podeEditarPedido(pedido) && pedido.pagamento_ambiente===ambiente() && !solicitacao && !chatReembolso, solicitacao, chatReembolso, reembolsoMensagem: req.query.reembolso === 'enviado' });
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
      if (pedido.pagamento_ambiente !== 'simulado' || !['pago', 'aprovado'].includes(pedido.pagamento_status) || pedido.producao_status === 'cancelado') {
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
      SET producao_status = 'entregue', etapa_producao = CASE WHEN tipo='personalizada' THEN 5 ELSE 4 END, entregue_em = NOW(), entrega_confirmada_por = 'cliente'
      WHERE numero = $1 AND usuario_id = $2 AND producao_status = 'enviado'
      RETURNING numero`, [req.params.numero, req.usuario.id]);
    if (!resultado.rowCount) return res.status(409).send('Pedido não encontrado ou ainda não enviado.');
    res.redirect('/pedidos/' + encodeURIComponent(resultado.rows[0].numero));
  } catch (erro) { next(erro); }
});

export default router;
