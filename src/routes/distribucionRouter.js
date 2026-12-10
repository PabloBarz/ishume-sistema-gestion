import { Router } from 'express';
import { distribucionController } from '../controllers/distribucionController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
import { auditar } from '../middleware/auditoria.js';

// Consulta con compras.consultar; registrar la distribución física con distribucion.registrar (permiso propio del módulo).
const router = Router();
const consultar = [requireAuthentication, requirePermission('compras.consultar')];
router.get('/ordenes', ...consultar, distribucionController.listarOrdenes);
router.get('/ordenes/:ordenId', ...consultar, distribucionController.obtenerOrden);
router.get('/recepciones/:recepcionId', ...consultar, distribucionController.obtenerLote);
router.post('/ordenes/:ordenId/asignaciones', csrfProtection, requireAuthentication, requirePermission('distribucion.registrar'),
  auditar({ modulo: 'distribucion', accion: 'registrar_asignaciones', entidad: 'orden_compra', idEntidad: req => req.params.ordenId }),
  distribucionController.registrarAsignaciones);
router.post('/solicitudes/:solicitudId/asignaciones', csrfProtection, requireAuthentication, requirePermission('distribucion.registrar'),
  auditar({ modulo: 'distribucion', accion: 'registrar_asignaciones', entidad: 'solicitud_cotizacion', idEntidad: req => req.params.solicitudId }),
  distribucionController.registrarAsignacionesSolicitud);
router.get('/contratos', ...consultar, distribucionController.listarContratos);
router.get('/contratos/:contratoId', ...consultar, distribucionController.obtenerContrato);

export default router;
