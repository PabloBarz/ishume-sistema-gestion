import { pagosService } from '../services/pagosService.js';

async function responder(res,accion){try{res.set('Cache-Control','no-store').json({success:true,data:await accion()});}catch(e){if(!e.status)console.error('Pagos:',e);res.status(e.status||500).json({success:false,message:e.status?e.message:'No se completó la operación. Reintenta con la misma clave para evitar duplicados.'});}}

export const pagosController = {
  obtener:(req,res)=>responder(res,()=>pagosService.obtener(Number(req.params.id))),
  abonar:(req,res)=>responder(res,()=>pagosService.abonar(Number(req.params.id),req.body)),
  corregirAbono:(req,res)=>responder(res,()=>pagosService.corregirAbono(Number(req.params.id),Number(req.params.pagoId),req.body)),
  async listar(req, res) {
    try {
      const data = await pagosService.listar({ q: req.query.q ?? '', pagina: Number(req.query.pagina ?? 1), estado: req.query.estado ?? 'todos', vencidas: req.query.vencidas ?? '0' });
      res.set('Cache-Control','no-store').json({ success:true, data });
    } catch (error) {
      if (!error.status) console.error('Consulta de Pagos:',error);
      res.status(error.status || 500).json({ success:false, message:error.status ? error.message : 'No se pudieron consultar las órdenes. Reintenta.' });
    }
  },
};
