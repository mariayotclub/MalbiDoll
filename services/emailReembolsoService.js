import { randomUUID } from 'node:crypto';

export async function mensagemReembolso(c, id, mensagem) {
  await c.query('INSERT INTO emails_reembolso (solicitacao_id,mensagem) VALUES ($1,$2)', [id,mensagem]);
}

export function prepararEmailReembolso(dados, env = process.env) {
  const numero = String(dados.numero).replace(/[\r\n]/g,' ');
  const nome = String(dados.cliente_nome || '').trim();
  return {
    from: env.SMTP_FROM || env.SMTP_USER,
    replyTo: env.SMTP_REPLY_TO || env.SMTP_USER,
    to: {address:dados.cliente_email, name:nome},
    subject: `Malbi Doll | Reembolso do pedido #${numero}`,
    text: `${nome ? `Olá, ${nome}!` : 'Olá!'}\n\n${dados.mensagem}\n\nPedido: #${numero}\n\nVocê pode consultar o status em sua conta na Malbi Doll.\n\nAtenciosamente,\nEquipe Malbi Doll`
  };
}

export async function processarEmailReembolso(pool, transport, env = process.env) {
  const token = randomUUID();
  const {rows:[dados]} = await pool.query(`WITH candidato AS (
    SELECT e.id FROM emails_reembolso e
    WHERE e.enviado_em IS NULL AND e.proxima_tentativa_em<=now()
      AND (e.reservado_ate IS NULL OR e.reservado_ate<=now())
      AND NOT EXISTS (SELECT 1 FROM emails_reembolso anterior WHERE anterior.solicitacao_id=e.solicitacao_id AND anterior.id<e.id AND anterior.enviado_em IS NULL)
    ORDER BY e.proxima_tentativa_em,e.id LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE emails_reembolso e SET reserva_token=$1,reservado_ate=now()+interval '5 minutes',tentativas=e.tentativas+1
    FROM candidato c,solicitacoes_reembolso s,pedidos p
    WHERE e.id=c.id AND s.id=e.solicitacao_id AND p.id=s.pedido_id
    RETURNING e.id,e.mensagem,e.tentativas,p.numero,p.cliente_nome,p.cliente_email`,[token]);
  if (!dados) return false;
  try {
    const resultado = await transport.sendMail(prepararEmailReembolso(dados,env));
    if (!resultado.accepted?.length) throw Object.assign(new Error('SMTP'),{code:'SMTP_REJEITADO'});
  } catch (erro) {
    const atraso=Math.min(3600,30*2**Math.min(dados.tentativas-1,7));
    const codigo=/^[A-Z0-9_]+$/.test(String(erro.code||'')) ? String(erro.code).slice(0,50) : 'SMTP_ERRO';
    await pool.query(`UPDATE emails_reembolso SET reserva_token=NULL,reservado_ate=NULL,proxima_tentativa_em=now()+($3::integer*interval '1 second'),ultimo_erro=$4 WHERE id=$1 AND reserva_token=$2`,[dados.id,token,atraso,codigo]);
    return true;
  }
  await pool.query('UPDATE emails_reembolso SET enviado_em=now(),reserva_token=NULL,reservado_ate=NULL,ultimo_erro=NULL WHERE id=$1 AND reserva_token=$2',[dados.id,token]);
  return true;
}

export function iniciarEmailsReembolso(pool,transport,env=process.env) {
  let executando=false;
  const ciclo=async()=>{
    if(executando)return;
    executando=true;
    try { for(let i=0;i<10;i++)if(!await processarEmailReembolso(pool,transport,env))break; }
    catch(erro){console.error('SMTP:',erro.code||erro.name);}
    finally{executando=false;}
  };
  const timer=setInterval(ciclo,5000);
  timer.unref();
  void ciclo();
  return timer;
}
