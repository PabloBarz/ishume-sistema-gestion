import express, { Router } from 'express';
import { compraMasivaController } from '../controllers/compraMasivaController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
const router = Router();
router.get('/pendientes', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.pendientes);
router.get('/pendientes/proveedor/:id/detalle', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.vistaProveedor);
router.get('/pendientes/:id/detalle', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.vistaPedido);
router.get('/solicitudes', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.realizadas);
router.post('/solicitudes/revisar', csrfProtection, requireAuthentication, requirePermission('compras.revisar'), compraMasivaController.revisarSolicitud);
router.post('/solicitudes/confirmar', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), compraMasivaController.confirmarSolicitud);
router.patch('/solicitudes/:solicitudId/enviada', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), compraMasivaController.marcarSolicitudEnviada);
router.patch('/solicitudes/:solicitudId/respondida', csrfProtection, requireAuthentication, requirePermission('compras.revisar'), express.raw({type:'application/octet-stream',limit:'10mb'}), compraMasivaController.responderSolicitud);
router.patch('/solicitudes/:solicitudId/aceptar', csrfProtection, requireAuthentication, requirePermission('compras.revisar'), compraMasivaController.aceptarCotizacion);
// Registro único de cotización: incluye lo que hacían «respondida», «aceptar» (compras.revisar) y
// «enviar-aprobacion» (compras.confirmar), por eso exige ambos permisos.
router.patch('/solicitudes/:solicitudId/cotizacion', csrfProtection, requireAuthentication, requirePermission('compras.revisar'), requirePermission('compras.confirmar'), express.raw({type:'application/octet-stream',limit:'10mb'}), compraMasivaController.registrarCotizacion);
router.post('/solicitudes/:solicitudId/aprobar', csrfProtection, requireAuthentication, requirePermission('compras.aprobar'), compraMasivaController.aprobarSolicitud);
router.get('/solicitudes/:solicitudId/documento-cotizacion', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.archivoCotizacion);
router.get('/solicitudes/:solicitudId', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.obtenerSolicitud);
router.get('/ordenes', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.buscarOrdenes);
router.get('/ordenes/:id/pdf', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.descargarPdf);
router.get('/ordenes/:id', requireAuthentication, requirePermission('compras.consultar'), compraMasivaController.obtenerOrden);
router.post('/ordenes/:id/aprobar', csrfProtection, requireAuthentication, requirePermission('compras.aprobar'), compraMasivaController.aprobarOrden);
router.post('/ordenes/:id/enviar-aprobacion', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), compraMasivaController.enviarOrdenAprobacion);
router.post('/revisar', csrfProtection, requireAuthentication, requirePermission('compras.revisar'), compraMasivaController.revisar);
router.post('/confirmar', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'), compraMasivaController.confirmar);
export default router;
