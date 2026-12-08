import { Router } from 'express';
import { despachoController } from '../controllers/despachoController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
import { auditar } from '../middleware/auditoria.js';

// Consulta con compras.consultar; confirmar el despacho con compras.confirmar (mismos permisos que Preparación).
const router = Router();
const consultar = [requireAuthentication, requirePermission('compras.consultar')];
router.get('/contratos', ...consultar, despachoController.listarContratos);
router.get('/contratos/:contratoId', ...consultar, despachoController.obtenerContrato);
router.post('/contratos/:contratoId/confirmar', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'),
  auditar({ modulo: 'despacho', accion: 'confirmar_despacho', entidad: 'contrato', idEntidad: req => req.params.contratoId }),
  despachoController.confirmar);

export default router;
