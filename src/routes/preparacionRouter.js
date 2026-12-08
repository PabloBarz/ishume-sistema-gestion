import { Router } from 'express';
import { preparacionController } from '../controllers/preparacionController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
import { auditar } from '../middleware/auditoria.js';

// Consulta con compras.consultar; registrar avances de preparación con preparacion.registrar (permiso propio del módulo).
const router = Router();
const consultar = [requireAuthentication, requirePermission('compras.consultar')];
router.get('/contratos', ...consultar, preparacionController.listarContratos);
router.get('/contratos/:contratoId', ...consultar, preparacionController.obtenerContrato);
router.post('/contratos/:contratoId/avances', csrfProtection, requireAuthentication, requirePermission('preparacion.registrar'),
  auditar({ modulo: 'preparacion', accion: 'registrar_avance', entidad: 'contrato', idEntidad: req => req.params.contratoId }),
  preparacionController.registrarAvance);

export default router;
