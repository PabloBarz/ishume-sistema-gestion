import { Router } from 'express';
import { distribucionController } from '../controllers/distribucionController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';

// Consulta con compras.consultar; registrar distribución física con compras.confirmar (mismo permiso que Recepciones).
const router = Router();
const consultar = [requireAuthentication, requirePermission('compras.consultar')];
router.get('/ordenes', ...consultar, distribucionController.listarOrdenes);
router.get('/ordenes/:ordenId', ...consultar, distribucionController.obtenerOrden);
router.get('/recepciones/:recepcionId', ...consultar, distribucionController.obtenerLote);
router.post('/ordenes/:ordenId/asignaciones', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'),
  distribucionController.registrarAsignaciones);
router.get('/contratos', ...consultar, distribucionController.listarContratos);
router.get('/contratos/:contratoId', ...consultar, distribucionController.obtenerContrato);

export default router;
