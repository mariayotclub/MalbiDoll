import { Router, json } from 'express';
import { autorizarSimulacao, simularEntrega } from '../services/entregaSimuladaService.js';
import { transacao } from '../services/pagamentoService.js';

const router=Router();
router.post('/webhooks/entrega/simulacao',(req,res,next)=>{
  const codigo=autorizarSimulacao({ambiente:process.env.NODE_ENV,habilitado:process.env.DELIVERY_SIMULATION_ENABLED,segredo:process.env.DELIVERY_SIMULATION_SECRET,recebido:req.get('authorization'),ip:req.socket.remoteAddress});
  if(codigo!==200)return res.status(codigo).json({erro:codigo===401?'Não autorizado.':'Rota indisponível.'});
  next();
},json({limit:'4kb'}),async(req,res,next)=>{
  try {
    if(req.body?.event!=='order.delivered')return res.status(400).json({erro:'Evento inválido.'});
    const {codigo,...resultado}=await transacao(c=>simularEntrega(c,req.body?.data?.pedido));
    res.status(codigo).json(resultado);
  } catch(e){next(e);}
});
export default router;
