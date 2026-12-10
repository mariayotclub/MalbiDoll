import { randomUUID } from 'node:crypto';

export function configuracaoSMTP(env = process.env) {
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) return null;
  const port = Number(env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return {
    host: env.SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000
  };
}

const escapar = valor => String(valor).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);

function linkPedido(numero, env) {
  if (!env.APP_URL) return null;
  try {
    const url = new URL(env.APP_URL);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return new URL(`/pedidos/${encodeURIComponent(numero)}`, url).href;
  } catch { return null; }
}

export function mensagemEntrega(pedido, env = process.env) {
  const numero = String(pedido.numero).replace(/[\r\n]/g, ' ');
  const nome = String(pedido.cliente_nome || '').trim();
  const saudacao = nome ? `Olá, ${nome}!` : 'Olá!';
  const link = linkPedido(numero, env);
  const texto = `Seu pedido #${numero} foi entregue com sucesso.`;
  return {
    from: env.SMTP_FROM || env.SMTP_USER,
    to: { address: pedido.cliente_email, name: nome },
    subject: `Seu pedido #${numero} foi entregue | Malbi Doll`,
    text: `${saudacao}\n\n${texto}\n\nEsperamos que você aproveite sua compra! Agora você pode avaliar os produtos em sua conta.${link ? `\n\nAcompanhar pedido: ${link}` : '\n\nAcesse sua conta na Malbi Doll para consultar o pedido.'}\n\nObrigada pela sua compra!\nEquipe Malbi Doll`,
    html: `<div lang="pt-BR" style="max-width:560px;margin:auto;background:#fcfaf5;color:#40544d;font-family:Arial,sans-serif;padding:28px;border:1px solid #e5ded5;border-radius:16px"><h1 style="color:#3a6057;margin:0 0 24px">Malbi Doll</h1><h2 style="color:#29483f">Seu pedido foi entregue!</h2><p>${escapar(saudacao)}</p><p>${escapar(texto)}</p><p>Esperamos que você aproveite sua compra! Agora você pode avaliar os produtos em sua conta.</p>${link ? `<p style="margin:28px 0"><a style="background:#3a6057;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;display:inline-block" href="${escapar(link)}">Acompanhar pedido</a></p>` : '<p>Acesse sua conta na Malbi Doll para consultar o pedido.</p>'}<p>Obrigada pela sua compra!<br>Equipe Malbi Doll</p></div>`
  };
}

export async function enfileirarEmailEntrega(c, pedidoId) {
  await c.query(`INSERT INTO emails_entrega (pedido_id)
    SELECT id FROM pedidos WHERE id=$1 AND producao_status='entregue' AND btrim(cliente_email)<>''
    ON CONFLICT (pedido_id) DO NOTHING`, [pedidoId]);
}

export async function processarEmailEntrega(pool, transport, env = process.env) {
  const token = randomUUID();
  const { rows: [pedido] } = await pool.query(`WITH candidato AS (
    SELECT e.pedido_id FROM emails_entrega e
    WHERE e.enviado_em IS NULL AND e.proxima_tentativa_em<=now()
      AND (e.reservado_ate IS NULL OR e.reservado_ate<=now())
    ORDER BY e.proxima_tentativa_em, e.pedido_id LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE emails_entrega e SET reserva_token=$1, reservado_ate=now()+interval '5 minutes',
      tentativas=e.tentativas+1
    FROM candidato c, pedidos p WHERE e.pedido_id=c.pedido_id AND p.id=e.pedido_id
    RETURNING e.pedido_id, e.tentativas, p.numero, p.cliente_nome, p.cliente_email`, [token]);
  if (!pedido) return false;
  try {
    const resultado = await transport.sendMail(mensagemEntrega(pedido, env));
    if (!resultado.accepted?.length) throw Object.assign(new Error('SMTP'), { code:'SMTP_REJEITADO' });
  } catch (erro) {
    const atraso = Math.min(3600, 30 * 2 ** Math.min(pedido.tentativas - 1, 7));
    const codigo = /^[A-Z0-9_]+$/.test(String(erro.code || '')) ? String(erro.code).slice(0, 50) : 'SMTP_ERRO';
    await pool.query(`UPDATE emails_entrega SET reserva_token=NULL, reservado_ate=NULL,
      proxima_tentativa_em=now()+($3::integer*interval '1 second'), ultimo_erro=$4
      WHERE pedido_id=$1 AND reserva_token=$2`, [pedido.pedido_id, token, atraso, codigo]);
    return true;
  }
  await pool.query(`UPDATE emails_entrega SET enviado_em=now(), reserva_token=NULL,
    reservado_ate=NULL, ultimo_erro=NULL WHERE pedido_id=$1 AND reserva_token=$2`, [pedido.pedido_id, token]);
  return true;
}

export function iniciarEmailsEntrega(pool, transport, env = process.env) {
  let executando = false;
  const ciclo = async () => {
    if (executando) return;
    executando = true;
    try {
      for (let i = 0; i < 10; i++) if (!(await processarEmailEntrega(pool, transport, env))) break;
    } catch (erro) {
      console.error('SMTP:', erro.code || erro.name);
    } finally { executando = false; }
  };
  const timer = setInterval(ciclo, 5000);
  timer.unref();
  void ciclo();
  return timer;
}
