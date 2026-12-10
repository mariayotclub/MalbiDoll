import 'dotenv/config';

const pedido=process.argv[2];
const segredo=process.env.DELIVERY_SIMULATION_SECRET;
if (!pedido || process.env.DELIVERY_SIMULATION_ENABLED!=='true' || !segredo || segredo.length<32) {
  console.error('Uso: node scripts/simularEntrega.js <ID ou número do pedido>. Confira as variáveis de simulação no .env.');
  process.exit(1);
}
try {
  const porta=Number(process.env.PORT||3000);
  if (!Number.isInteger(porta)||porta<1||porta>65535)throw new Error('Porta inválida.');
  const r=await fetch(`http://127.0.0.1:${porta}/webhooks/entrega/simulacao`,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:`Bearer ${segredo}`},body:JSON.stringify({event:'order.delivered',data:{pedido}}),signal:AbortSignal.timeout(15000)});
  console.log(`HTTP ${r.status}`);
  console.log(await r.text());
  if(!r.ok)process.exitCode=1;
} catch(e){console.error('Não foi possível enviar a confirmação:',e.message);process.exitCode=1;}
