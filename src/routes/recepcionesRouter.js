import { Router } from 'express';
import { recepcionesController } from '../controllers/recepcionesController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
import { auditar } from '../middleware/auditoria.js';

const router = Router();
// Auditoría en la transacción de cada servicio. Registrar con «confirmar» se guarda como
// confirmar_recepcion (incluye las entradas de Kardex); un borrador, como registrar_recepcion.
const recepcion = (accion, idEntidad) => auditar({ modulo: 'recepciones', accion, entidad: 'recepcion', idEntidad });
router.get('/ordenes', requireAuthentication, requirePermission('compras.consultar'), recepcionesController.listarOrdenes);
router.get('/ordenes/:ordenId', requireAuthentication, requirePermission('compras.consultar'), recepcionesController.obtenerOrden);
router.get('/ordenes/:ordenId/recepciones/:recepcionId', requireAuthentication, requirePermission('compras.consultar'), recepcionesController.detalleOrden);
router.post('/ordenes/:ordenId', csrfProtection, requireAuthentication, requirePermission('recepciones.registrar'), recepcion('registrar_recepcion', req => req.params.ordenId), recepcionesController.registrarOrden);
router.post('/ordenes/:ordenId/recepciones/:recepcionId/confirmar', csrfProtection, requireAuthentication, requirePermission('recepciones.registrar'), recepcion('confirmar_recepcion', req => req.params.recepcionId), recepcionesController.confirmarBorrador);
router.post('/ordenes/:ordenId/recepciones/:recepcionId/cancelar', csrfProtection, requireAuthentication, requirePermission('recepciones.registrar'), recepcion('cancelar_recepcion', req => req.params.recepcionId), recepcionesController.cancelarBorrador);
router.get('/solicitudes/:solicitudId', requireAuthentication, requirePermission('compras.consultar'), recepcionesController.obtener);
router.get('/solicitudes/:solicitudId/recepciones/:recepcionId', requireAuthentication, requirePermission('compras.consultar'), recepcionesController.detalle);
router.post('/solicitudes/:solicitudId', csrfProtection, requireAuthentication, requirePermission('recepciones.registrar'), recepcion('registrar_recepcion', req => req.params.solicitudId), recepcionesController.registrar);
router.post('/solicitudes/:solicitudId/recepciones/:recepcionId/confirmar', csrfProtection, requireAuthentication, requirePermission('recepciones.registrar'), recepcion('confirmar_recepcion', req => req.params.recepcionId), recepcionesController.confirmarSolicitud);
router.post('/solicitudes/:solicitudId/recepciones/:recepcionId/cancelar', csrfProtection, requireAuthentication, requirePermission('recepciones.registrar'), recepcion('cancelar_recepcion', req => req.params.recepcionId), recepcionesController.cancelarSolicitud);

export default router;
