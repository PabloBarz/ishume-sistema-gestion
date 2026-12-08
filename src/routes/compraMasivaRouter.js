import express, { Router } from 'express';
import { compraMasivaController } from '../controllers/compraMasivaController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
import { auditar } from '../middleware/auditoria.js';
const router = Router();
// Auditoría: los cambios de estado se registran en la transacción de cada servicio; las descargas
// de documentos, al terminar la respuesta. «revisar» solo prepara una vista previa y no se audita.
const solicitud = (accion, extra = {}) => auditar({ modulo: 'compras', accion, entidad: 'solicitud_cotizacion',
  idEntidad: req => req.params.solicitudId, ...extra });
const orden = (accion, extra = {}) => auditar({ modulo: 'compras', accion, entidad: 'orden_compra',
  idEntidad: req => req.params.id, ...extra });
router.get('/pendientes', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.pendientes);
router.get('/pendientes/proveedor/:id/detalle', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.vistaProveedor);
router.get('/pendientes/:id/detalle', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.vistaPedido);
router.get('/solicitudes', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.realizadas);
router.post('/solicitudes/revisar', csrfProtection, requireAuthentication, requirePermission('compras.revisar'), compraMasivaController.revisarSolicitud);
router.post('/solicitudes/confirmar', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), solicitud('confirmar_solicitud'), compraMasivaController.confirmarSolicitud);
router.patch('/solicitudes/:solicitudId/enviada', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), solicitud('marcar_enviada'), compraMasivaController.marcarSolicitudEnviada);
router.patch('/solicitudes/:solicitudId/respondida', csrfProtection, requireAuthentication, requirePermission('compras.revisar'), express.raw({type:'application/octet-stream',limit:'10mb'}), solicitud('registrar_respuesta'), compraMasivaController.responderSolicitud);
router.patch('/solicitudes/:solicitudId/aceptar', csrfProtection, requireAuthentication, requirePermission('compras.revisar'), solicitud('aceptar_cotizacion'), compraMasivaController.aceptarCotizacion);
// Registro único de cotización: incluye lo que hacían «respondida», «aceptar» (compras.revisar) y
// «enviar-aprobacion» (compras.confirmar), por eso exige ambos permisos.
router.patch('/solicitudes/:solicitudId/cotizacion', csrfProtection, requireAuthentication, requirePermission('compras.revisar'), requirePermission('compras.confirmar'), express.raw({type:'application/octet-stream',limit:'10mb'}), solicitud('registrar_cotizacion'), compraMasivaController.registrarCotizacion);
router.post('/solicitudes/:solicitudId/aprobar', csrfProtection, requireAuthentication, requirePermission('compras.aprobar'), solicitud('aprobar_solicitud'), compraMasivaController.aprobarSolicitud);
router.get('/solicitudes/:solicitudId/documento-cotizacion', requireAuthentication, requirePermission('compras.consultar'), solicitud('descargar_documento', { registro: 'respuesta' }), compraMasivaController.archivoCotizacion);
router.get('/solicitudes/:solicitudId', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.obtenerSolicitud);
router.get('/ordenes', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.buscarOrdenes);
router.get('/ordenes/:id/pdf', requireAuthentication, requirePermission('compras.consultar'), orden('descargar_pdf', { registro: 'respuesta' }), compraMasivaController.descargarPdf);
router.get('/ordenes/:id', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.obtenerOrden);
router.post('/ordenes/:id/aprobar', csrfProtection, requireAuthentication, requirePermission('compras.aprobar'), orden('aprobar_orden'), compraMasivaController.aprobarOrden);
router.post('/ordenes/:id/enviar-aprobacion', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), orden('enviar_aprobacion'), compraMasivaController.enviarOrdenAprobacion);
router.post('/revisar', csrfProtection, requireAuthentication, requirePermission('compras.revisar'), compraMasivaController.revisar);
router.post('/confirmar', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), orden('confirmar_compra'), compraMasivaController.confirmar);
export default router;
