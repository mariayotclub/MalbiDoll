import pool from './database.js';
import { ambiente, configurado } from '../services/mercadoPagoService.js';
import { sincronizar, cancelarPedido } from '../services/pagamentoService.js';
try {
  if(!configurado()) throw new Error('Configure o Mercado Pago antes da conciliação.');
  const {rows}=await pool.query("SELECT * FROM pagamentos WHERE ambiente=$1 AND status IN ('criando','pendente','pago','contestacao') AND (status<>'pago' OR EXISTS (SELECT 1 FROM reembolsos_financeiros r WHERE r.pagamento_id=pagamentos.id AND r.status<>'concluido')) ORDER BY atualizado_em LIMIT 100",[ambiente()]);
  for(const t of rows){try{await sincronizar(t);await pool.query('UPDATE pagamentos SET atualizado_em=now() WHERE id=$1',[t.id]);}catch(e){console.error(t.id,e.message);}}
  const {rows:pedidos}=await pool.query("SELECT id FROM pedidos WHERE pagamento_ambiente=$1 AND criado_em<now()-interval '24 hours' AND producao_status='aguardando' AND pagamento_status IN ('aguardando','recusado','cancelado','expirado') LIMIT 100",[ambiente()]);
  for(const p of pedidos){try{await cancelarPedido(p.id);}catch(e){console.error(p.id,e.message);}}
} catch(e){console.error(e.message);process.exitCode=1;} finally {await pool.end();}
