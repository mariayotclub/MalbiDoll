import crypto from 'node:crypto';
import { confirmarEntrega } from './avaliacaoService.js';

export function autorizarSimulacao({ambiente,habilitado,segredo,recebido,ip}) {
  if (ambiente==='production'||habilitado!=='true'||!segredo||segredo.length<32||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip)) return 404;
  const esperado=Buffer.from(`Bearer ${segredo}`), atual=Buffer.from(recebido||'');
  return atual.length===esperado.length && crypto.timingSafeEqual(atual,esperado)?200:401;
}

export async function simularEntrega(c,referencia) {
  const ref=typeof referencia==='string'?referencia.trim():'';
  const id=/^[1-9]\d{0,18}$/.test(ref)&&BigInt(ref)<=9223372036854775807n?ref:null;
  const numero=/^MB-[0-9]+-[a-f0-9]{8}$/i.test(ref)?ref:null;
  if(!id&&!numero)return {codigo:400,erro:'Informe o ID ou número do pedido.'};
  const pedido=await confirmarEntrega(c,{id,numero,origem:'simulacao'});
  if(pedido)return {codigo:200,numero:pedido.numero,status:'entregue',duplicado:false};
  const atual=(await c.query('SELECT numero,producao_status,pagamento_status,pagamento_ambiente FROM pedidos WHERE id=$1 OR numero=$2',[id,numero])).rows[0];
  if(!atual)return {codigo:404,erro:'Pedido não encontrado.'};
  if(atual.producao_status==='entregue'&&['teste','simulado'].includes(atual.pagamento_ambiente))return {codigo:200,numero:atual.numero,status:'entregue',duplicado:true};
  return {codigo:409,erro:'Somente pedidos enviados e com pagamento aprovado podem ser confirmados.',status:atual.producao_status};
}
