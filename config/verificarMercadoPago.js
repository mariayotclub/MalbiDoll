import 'dotenv/config';
import { problemasConfiguracao, conferirConta, mp } from '../services/mercadoPagoService.js';

// Diagnostico somente leitura: nenhuma cobranca, reembolso ou alteracao no banco.
const problemas = problemasConfiguracao();
let falhas = 0;
console.log('Diagnostico Mercado Pago — nenhuma cobranca sera criada.');
if (problemas.length) {
  console.error('Configuracao incompleta ou inconsistente:');
  for (const problema of problemas) console.error('- ' + problema);
  falhas++;
} else {
  console.log('Variaveis: OK (valores nao exibidos).');
  try {
    await conferirConta();
    console.log('API: credencial autenticada e recebedor confere.');
    const meios = await mp('/v1/payment_methods');
    if (Array.isArray(meios)) {
      const tipos = new Set(meios.filter(m => m.status === 'active').map(m => m.payment_type_id));
      console.log('Tipos ativos informados pela API: ' + [...tipos].sort().join(', '));
    }
    console.log('Confira no painel se as credenciais pertencem ao ambiente selecionado.');
  } catch (e) {
    console.error('API: falha de autenticacao, recebedor ou conexao. HTTP:', e.httpStatus || 'indisponivel');
    falhas++;
  }
}
let pool;
try {
  ({default: pool} = await import('./database.js'));
  const tabelas = {
    pedidos: ['pagamento_ambiente','checkout_chave','estoque_reservado','mercado_pago_pagamento_id','pago_em'],
    pagamentos: ['id','pedido_id','ambiente','gateway_id','status','gateway_atualizado_em'],
    reembolsos_financeiros: ['id','solicitacao_id','pagamento_id','status'],
    pagamento_historico: ['pagamento_id'],
    solicitacoes_reembolso: ['status'],
    bonecas_np: ['estoque','estoque_reservado','estoque_fisico','estoque_minimo'],
    movimentacoes_estoque: ['id','saldo','reservado','variacao_fisica']
  };
  const {rows} = await pool.query(`SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name=ANY($1::text[])`,[Object.keys(tabelas)]);
  const existentes = new Set(rows.map(r => `${r.table_name}.${r.column_name}`));
  const faltam = Object.entries(tabelas).flatMap(([t,cs]) => cs.map(c => `${t}.${c}`).filter(c => !existentes.has(c)));
  if (faltam.length) {
    console.error('Banco: colunas ausentes ou sem permissao: ' + faltam.join(', '));
    falhas++;
  } else {
    const {rows: permissoes} = await pool.query(`SELECT t AS tabela,
      has_table_privilege(format('public.%I',t),'SELECT') AS ler,
      has_table_privilege(format('public.%I',t),'INSERT') AS inserir,
      has_table_privilege(format('public.%I',t),'UPDATE') AS atualizar
      FROM unnest($1::text[]) t`,[Object.keys(tabelas)]);
    const semPermissao = permissoes.filter(r => !r.ler || (r.tabela!=='movimentacoes_estoque' && !r.atualizar) || (r.tabela==='movimentacoes_estoque' && !r.inserir) || (['pedidos','pagamentos','reembolsos_financeiros','pagamento_historico','solicitacoes_reembolso'].includes(r.tabela) && !r.inserir));
    if (semPermissao.length) { console.error('Banco: permissoes insuficientes: ' + semPermissao.map(r=>r.tabela).join(', ')); falhas++; }
    else console.log('Banco: colunas e permissoes principais verificadas.');
  }
} catch (e) {
  console.error('Banco: nao foi possivel verificar a conexao. Codigo:', e.code || 'indisponivel');
  falhas++;
} finally { if (pool) await pool.end(); }
console.log('O diagnostico nao comprova a entrega de Webhooks nem a aprovacao de pagamentos.');
process.exitCode = falhas ? 1 : 0;
