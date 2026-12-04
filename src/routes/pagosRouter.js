import { Router } from 'express';
import { pagosController } from '../controllers/pagosController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
const router = Router();
// Además de la autenticación y permisos, el módulo financiero solo acepta acceso
// local y nunca publica documentos mediante express.static.
router.use((req,res,next)=>{
  const ip=req.socket.remoteAddress||'';
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip))return res.status(403).json({message:'Pagos está habilitado solo para acceso local.'});
  const origen=req.get('Origin');
  if(req.get('Sec-Fetch-Site')==='cross-site')return res.status(403).json({message:'Origen no autorizado.'});
  if(origen){try{if(new URL(origen).host!==req.get('host'))throw Error();}catch{return res.status(403).json({message:'Origen no autorizado.'});}}
  next();
});
router.get('/ordenes', requireAuthentication, requirePermission('pagos.consultar'), pagosController.listar);
router.get('/ordenes/:id', requireAuthentication, requirePermission('pagos.consultar'), pagosController.obtener);
router.post('/ordenes/:id/abonos', csrfProtection, requireAuthentication, requirePermission('pagos.registrar_abono'), pagosController.abonar);
router.patch('/ordenes/:id/abonos/:pagoId', csrfProtection, requireAuthentication, requirePermission('pagos.corregir_abono'), pagosController.corregirAbono);
export default router;
