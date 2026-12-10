import crypto from 'node:crypto';

export const cepNormalizado = valor => String(valor ?? '').replace(/\D/g, '');
const erroFrete = (message, code = 409) => Object.assign(new Error(message), {publico:true, code});
const centavos = valor => Math.round(Number(valor)*100);
const medida = (nome, padrao) => {
  const n = Number(process.env[nome] ?? padrao);
  if (!Number.isFinite(n) || n <= 0) throw erroFrete('Configuração de dimensões do frete inválida.',503);
  return n;
};

export function produtosFrete(itens) {
  const grupos = new Map();
  for (const item of itens) {
    const chave = item.tipo === 'np' ? `np_${item.id}` : item.grupo_personalizacao || 'personalizada';
    const qtd = Number(item.quantidade || 1);
    if (!Number.isSafeInteger(qtd) || qtd < 1 || !Number.isSafeInteger(centavos(item.preco)) || Number(item.preco) < 0) throw erroFrete('Produtos inválidos para cotação.');
    const grupo = grupos.get(chave) || {qtd, valor:0, avulsa:item.modo_personalizacao === 'item'};
    if (grupo.qtd !== qtd) throw erroFrete('Quantidades inconsistentes para cotação.');
    grupo.valor += centavos(item.preco);
    grupos.set(chave, grupo);
  }
  return [...grupos].map(([id,g]) => {
    const prefixo = g.avulsa ? 'MELHOR_ENVIO_PECA_' : 'MELHOR_ENVIO_BONECA_';
    return {id, width:medida(prefixo+'LARGURA',g.avulsa?11:15), height:medida(prefixo+'ALTURA',g.avulsa?2:10), length:medida(prefixo+'COMPRIMENTO',g.avulsa?16:25), weight:medida(prefixo+'PESO',g.avulsa?0.1:0.5), insurance_value:Math.round(g.valor/g.qtd)/100, quantity:g.qtd};
  });
}

export function contextoFrete({usuarioId,chave,endereco,itens}) {
  const origem=cepNormalizado(process.env.MELHOR_ENVIO_CEP_ORIGEM);
  const destino=cepNormalizado(endereco.cep);
  if (!/^\d{8}$/.test(origem)) throw erroFrete('CEP de origem não configurado.',503);
  if (!/^\d{8}$/.test(destino)) throw erroFrete('CEP de entrega inválido.',400);
  const produtos=produtosFrete(itens);
  const assinatura=crypto.createHash('sha256').update(JSON.stringify({usuarioId:String(usuarioId),chave,enderecoId:String(endereco.id),origem,destino,produtos,itens:itens.map(i=>[i.id,i.tipo,i.grupo_personalizacao,i.modo_personalizacao,i.quantidade,centavos(i.preco),i.cores])})).digest('hex');
  return {origem,destino,produtos,assinatura};
}

export function normalizarCotacoes(dados) {
  if (!Array.isArray(dados)) throw erroFrete('Resposta de cotação inválida.',502);
  const opcoes=new Map();
  for (const r of dados) {
     if (!r || r.error || (r.currency && !['BRL', 'R$'].includes(r.currency))) continue;
    const id=Number(r.id), valor=r.custom_price ?? r.price, preco=centavos(valor), prazo=Number(r.custom_delivery_time ?? r.delivery_time);
    if (!Number.isSafeInteger(id)||id<1||valor==null||String(valor).trim()===''||!Number.isSafeInteger(preco)||preco<0||preco>99999999||!Number.isSafeInteger(prazo)||prazo<0) continue;
    const transportadora=String(r.company?.name || '').trim().slice(0,100), servico=String(r.name || '').trim().slice(0,100);
    if (!transportadora || !servico) continue;
    opcoes.set(id,{id,transportadora,servico,valor:preco/100,prazo});
  }
  return [...opcoes.values()].sort((a,b)=>a.valor-b.valor || a.prazo-b.prazo);
}

export async function cotarFrete(contexto, requisicao=fetch) {
  const base=(process.env.MELHOR_ENVIO_BASE_URL || 'https://sandbox.melhorenvio.com.br').replace(/\/$/,'');
  const token=process.env.MELHOR_ENVIO_TOKEN?.trim(), agente=process.env.MELHOR_ENVIO_USER_AGENT?.trim();
  if (base !== 'https://sandbox.melhorenvio.com.br' || !token || !agente) throw erroFrete('Cotação de frete não configurada no servidor.',503);
  let resposta;
  try {
    resposta=await requisicao(`${base}/api/v2/me/shipment/calculate`,{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${token}`,Accept:'application/json','Content-Type':'application/json','User-Agent':agente},body:JSON.stringify({from:{postal_code:contexto.origem},to:{postal_code:contexto.destino},products:contexto.produtos}),signal:AbortSignal.timeout(12000)});
  } catch { throw erroFrete('Não foi possível consultar o frete. Tente novamente.',502); }
  if (!resposta.ok) {
    console.error('Melhor Envio HTTP',resposta.status);
    throw erroFrete('Não foi possível consultar o frete. Tente novamente.',502);
  }
  let dados;
  try { dados=await resposta.json(); } catch { throw erroFrete('Resposta de cotação inválida.',502); }
  return normalizarCotacoes(dados);
}

const assinar = texto => crypto.createHmac('sha256',process.env.SESSION_SECRET).update('malbi-frete-v1:'+texto).digest('base64url');
export function emitirCotacao(opcao,contexto,agora=Date.now()) {
  const dados=Buffer.from(JSON.stringify({opcao,contexto:contexto.assinatura,exp:agora+15*60000})).toString('base64url');
  return `${dados}.${assinar(dados)}`;
}
export function validarCotacao(token,contexto,agora=Date.now()) {
  const invalido=()=>erroFrete('Selecione uma cotação de frete válida e atualizada.');
  if (typeof token !== 'string' || token.length>4096 || !/^[\w-]+\.[\w-]+$/.test(token)) throw invalido();
  const [dados,assinatura]=token.split('.');
  const a=Buffer.from(assinatura), b=Buffer.from(assinar(dados));
  if (a.length!==b.length || !crypto.timingSafeEqual(a,b)) throw invalido();
  let cotacao;
  try {cotacao=JSON.parse(Buffer.from(dados,'base64url').toString('utf8'));} catch {throw invalido();}
  if (cotacao.contexto!==contexto.assinatura || cotacao.exp<=agora) throw invalido();
  return {...cotacao.opcao,cep_origem:contexto.origem,cep_destino:contexto.destino,cotado_em:new Date(cotacao.exp-15*60000).toISOString()};
}
