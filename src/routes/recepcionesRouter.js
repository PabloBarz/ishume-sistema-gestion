import { Router } from 'express';
import { recepcionesController } from '../controllers/recepcionesController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';

const router = Router();
router.get('/ordenes', requireAuthentication, requirePermission('compras.consultar'), recepcionesController.listarOrdenes);
router.get('/ordenes/:ordenId', requireAuthentication, requirePermission('compras.consultar'), recepcionesController.obtenerOrden);
router.get('/ordenes/:ordenId/recepciones/:recepcionId', requireAuthentication, requirePermission('compras.consultar'), recepcionesController.detalleOrden);
router.post('/ordenes/:ordenId', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), recepcionesController.registrarOrden);
router.patch('/ordenes/:ordenId/recepciones/:recepcionId', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), recepcionesController.editarBorrador);
router.post('/ordenes/:ordenId/recepciones/:recepcionId/confirmar', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), recepcionesController.confirmarBorrador);
router.post('/ordenes/:ordenId/recepciones/:recepcionId/cancelar', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), recepcionesController.cancelarBorrador);
router.get('/solicitudes/:solicitudId', requireAuthentication, requirePermission('compras.consultar'), recepcionesController.obtener);
router.get('/solicitudes/:solicitudId/recepciones/:recepcionId', requireAuthentication, requirePermission('compras.consultar'), recepcionesController.detalle);
router.post('/solicitudes/:solicitudId', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), recepcionesController.registrar);

export default router;
