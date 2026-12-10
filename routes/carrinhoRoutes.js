import { Router } from 'express';
import { listarCarrinho } from '../services/carrinhoService.js';
import { buscarItens } from '../services/itensPersonalizacaoService.js';
import { transacao, erroCliente } from '../services/pagamentoService.js';
const router=Router();
router.use('/api/carrinho',(req,res,next)=>{res.set('Cache-Control','no-store'); if(!req.usuario) return res.status(401).json({erro:'Entre na sua conta para usar o carrinho.'}); if(req.get('x-carrinho-conta') && req.get('x-carrinho-conta')!==String(req.usuario.id))return res.status(409).json({erro:'A conta mudou. Recarregue a página.'}); next();});
router.get('/api/carrinho',async(req,res,next)=>{try{res.json(await listarCarrinho(req.usuario.id));}catch(e){next(e);}});
async function contar(c,usuario){return Number((await c.query('SELECT (SELECT count(*) FROM carrinho_itens WHERE usuario_id=$1)+(SELECT count(*) FROM carrinho_personalizacoes WHERE usuario_id=$1) AS n',[usuario])).rows[0].n);}
router.post('/api/carrinho/personalizacao',async(req,res,next)=>{
 try {
  const {modo,itens,cores={},cilios={}}=req.body;
  if(!['boneca','item'].includes(modo)||!Array.isArray(itens)||!itens.length||itens.length>100||itens.some(id=>!Number.isSafeInteger(id)||id<1||id>2147483647)||new Set(itens).size!==itens.length||!cores||typeof cores!=='object'||Array.isArray(cores)||Object.keys(cores).some(id=>!itens.includes(Number(id))||String(Number(id))!==id))throw erroCliente('Personalização inválida.',400);
  const resultado=await transacao(async c=>{
   await c.query('SELECT id FROM usuarios WHERE id=$1 FOR UPDATE',[req.usuario.id]);
   let pecas;try{pecas=await buscarItens(itens,cores,c,cilios);}catch(e){if(!/cores selecionadas|Paleta|categoria|cílios/.test(e.message))throw e;throw erroCliente(e.message,400);}
   if(pecas.length!==itens.length)throw erroCliente('Um item não está mais disponível.');
   if(modo==='boneca'&&pecas.filter(p=>p.categoria==='Corpo').length!==1)throw erroCliente('Selecione exatamente um corpo para salvar uma boneca.');
   const grupos=modo==='boneca'?[pecas]:pecas.map(p=>[p]);
   if(await contar(c,req.usuario.id)+grupos.length>100)throw erroCliente('Limite de 100 linhas no carrinho.');
   for(const grupo of grupos){const cfg={itens:grupo.map(p=>p.id),cores:Object.fromEntries(grupo.map(p=>[p.id,p.cores])),nome:grupo[0].nome,...(grupo.some(p=>p.cilios_ocultos)?{cilios:Object.fromEntries(grupo.filter(p=>p.cilios_ocultos).map(p=>[p.id,true]))}:{})};await c.query('INSERT INTO carrinho_personalizacoes(usuario_id,modo,configuracao) VALUES($1,$2,$3)',[req.usuario.id,modo,JSON.stringify(cfg)]);}
   return listarCarrinho(req.usuario.id,c);
  });res.json(resultado);
 }catch(e){if(e.publico)return res.status(e.code).json({erro:e.message});next(e);}
});
router.post('/api/carrinho/:id',async(req,res,next)=>{
 try {
  const chave=req.params.id, personal=/^personal_\d+$/.test(chave), np=/^(np_)?\d+$/.test(chave), id=Number(chave.replace(/^(personal_|np_)/,'')), delta=Number(req.body.delta), remover=req.body.remover===true;
  if((!personal&&!np)||!Number.isSafeInteger(id)||id<=0||id>2147483647||(!remover&&![-1,1].includes(delta)))return res.status(400).json({erro:'Alteração inválida.'});
  const itens=await transacao(async c=>{
   await c.query('SELECT id FROM usuarios WHERE id=$1 FOR UPDATE',[req.usuario.id]);
   const pendente=(await c.query("SELECT stripe_carrinho FROM pedidos WHERE usuario_id=$1 AND pagamento_ambiente='teste' AND stripe_expira_em IS NOT NULL AND pagamento_status IN ('aguardando','pendente')",[req.usuario.id])).rows[0];
   const chaveNormalizada=personal?`personal_${id}`:`np_${id}`;
   if(pendente?.stripe_carrinho.some(i=>i.chave===chaveNormalizada))throw erroCliente('Este item está em um pagamento aberto. Conclua ou cancele o pagamento antes de alterá-lo.');
   if(personal){
    const atual=(await c.query('SELECT quantidade FROM carrinho_personalizacoes WHERE usuario_id=$1 AND id=$2',[req.usuario.id,id])).rows[0]?.quantidade||0;
    if(!atual)throw erroCliente('Personalização não encontrada.',404);
    const qtd=remover?0:Math.max(0,atual+delta);
    if(qtd>99)throw erroCliente('Limite de 99 unidades.');
    if(qtd>atual&&!(await listarCarrinho(req.usuario.id,c)).find(i=>i.chave===chave)?.ativo)throw erroCliente('Personalização indisponível.');
    if(!qtd)await c.query('DELETE FROM carrinho_personalizacoes WHERE usuario_id=$1 AND id=$2',[req.usuario.id,id]);
    else await c.query('UPDATE carrinho_personalizacoes SET quantidade=$3 WHERE usuario_id=$1 AND id=$2',[req.usuario.id,id,qtd]);
   }else{
    const atual=(await c.query('SELECT quantidade FROM carrinho_itens WHERE usuario_id=$1 AND boneca_id=$2',[req.usuario.id,id])).rows[0]?.quantidade||0;
    const qtd=remover?0:Math.max(0,atual+delta);
    if(qtd>atual){const b=(await c.query('SELECT estoque,ativo FROM bonecas_np WHERE id=$1',[id])).rows[0];if(!b?.ativo||qtd>Math.min(99,b.estoque))throw erroCliente('Quantidade indisponível.');if(!atual&&await contar(c,req.usuario.id)>=100)throw erroCliente('Limite de 100 produtos.');}
    if(!qtd)await c.query('DELETE FROM carrinho_itens WHERE usuario_id=$1 AND boneca_id=$2',[req.usuario.id,id]);
    else await c.query('INSERT INTO carrinho_itens(usuario_id,boneca_id,quantidade) VALUES($1,$2,$3) ON CONFLICT(usuario_id,boneca_id) DO UPDATE SET quantidade=EXCLUDED.quantidade',[req.usuario.id,id,qtd]);
   }
   return listarCarrinho(req.usuario.id,c);
  });res.json(itens);
 }catch(e){if(e.publico)return res.status(e.code).json({erro:e.message});next(e);}
});
router.get('/carrinho',(req,res)=>res.redirect('/bonecas?carrinho=abrir'));

router.use('/api/carrinho', (e, req, res, next) => {
 if (res.headersSent) return next(e);
 console.error(e);
 if (['42P01', '42703', '42501'].includes(e.code)) return res.status(503).json({erro:'Serviço indisponível.'});
 return res.status(500).json({erro:'Erro interno.'});
});
export default router;
