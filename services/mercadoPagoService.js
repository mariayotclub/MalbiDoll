import crypto from 'node:crypto';
export function ambiente() { return process.env.PAGAMENTOS_AMBIENTE || 'teste'; }
// Exibe somente nomes de variaveis e erros, nunca credenciais.
export function problemasConfiguracao(env = process.env) {
  const erros = [];
  const a = env.PAGAMENTOS_AMBIENTE;
  if (!['teste','producao'].includes(a)) erros.push('PAGAMENTOS_AMBIENTE deve ser teste ou producao.');
  if (env.MP_ENVIRONMENT && ({test:'teste',production:'producao',teste:'teste',producao:'producao'}[env.MP_ENVIRONMENT] !== a)) erros.push('MP_ENVIRONMENT conflita com PAGAMENTOS_AMBIENTE. Remova a variavel antiga.');
  for (const nome of ['MP_PUBLIC_KEY','MP_ACCESS_TOKEN','MP_WEBHOOK_SECRET']) {
    if (!env[nome]?.trim()) erros.push(nome + ' nao configurada.');
  }
  if (!/^\d+$/.test(env.MP_COLLECTOR_ID || '')) erros.push('MP_COLLECTOR_ID deve ser o ID numerico do vendedor.');
  try {
    const u = new URL(env.APP_URL || '');
    if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error();
  } catch { erros.push('APP_URL deve ser a origem HTTPS publica, sem caminho, consulta ou fragmento.'); }
  if (a === 'producao' && (env.MP_ATIVAR_PRODUCAO !== 'sim' || env.MP_ACCESS_TOKEN?.startsWith('TEST-') || env.MP_PUBLIC_KEY?.startsWith('TEST-'))) erros.push('Producao exige habilitacao explicita e credenciais de producao.');
  if (a === 'teste' && env.MP_ATIVAR_PRODUCAO === 'sim') erros.push('Ambiente de teste nao deve habilitar producao.');
  return erros;
}
export function configurado() { return problemasConfiguracao().length === 0; }
export async function mp(path, { method = 'GET', body, key } = {}) {
  if (!configurado()) throw new Error('Gateway não configurado.');
  const r = await fetch('https://api.mercadopago.com' + path, {
    method, headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`, 'Content-Type': 'application/json', ...(key ? {'X-Idempotency-Key': key} : {}) },
    ...(body ? {body: JSON.stringify(body)} : {}), signal: AbortSignal.timeout(12000)
  });
  if (!r.ok) { const e = new Error(`Mercado Pago: HTTP ${r.status}`); e.httpStatus = r.status; throw e; }
  return r.json();
}
export function assinaturaValida({signature, requestId, id}, secret = process.env.MP_WEBHOOK_SECRET) {
  if (!secret || !signature || !requestId || !/^\d+$/.test(id || '')) return false;
  const campos = Object.fromEntries(signature.split(',').map(v => v.trim().split('=')));
  if (!/^\d+$/.test(campos.ts || '') || !/^[a-f0-9]{64}$/i.test(campos.v1 || '')) return false;
  const expected = crypto.createHmac('sha256', secret).update(`id:${id};request-id:${requestId};ts:${campos.ts};`).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(campos.v1,'hex'));
}
export function statusInterno(status, detalhe) {
  if (status === 'approved') return detalhe === 'partially_refunded' ? 'contestacao' : 'pago';
  if (status === 'rejected') return 'recusado';
  if (status === 'cancelled') return detalhe === 'expired' ? 'expirado' : 'cancelado';
  if (status === 'refunded') return 'reembolsado';
  if (status === 'charged_back' || status === 'in_mediation') return 'contestacao';
  return 'pendente';
}
export const centavos = valor => Math.round(Number(valor) * 100);
export async function conferirConta() {
  const conta = await mp('/users/me');
  if (String(conta.id) !== process.env.MP_COLLECTOR_ID) throw new Error('Conta recebedora incompatível.');
}

export function conferirPagamento(p, tentativa, pedido) {
  if (String(p.external_reference) !== tentativa.id || centavos(p.transaction_amount) !== centavos(pedido.total) || p.currency_id !== 'BRL' || String(p.collector_id) !== process.env.MP_COLLECTOR_ID || p.live_mode !== (tentativa.ambiente === 'producao') || (tentativa.gateway_id && String(p.id) !== tentativa.gateway_id)) throw new Error('Transação incompatível com o pedido.');
}

// Usa exclusivamente o snapshot persistido do pedido, nunca o preço enviado pelo navegador.
export function itensParaPagamento(pedido) {
  return pedido.itens.map(i=>({id:String(i.id),title:String(i.nome).slice(0,120),quantity:Number(i.quantidade),unit_price:Number(i.preco_unitario ?? i.preco)}));
}
