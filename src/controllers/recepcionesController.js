import { recepcionesService } from '../services/recepcionesService.js';

async function responder(res, action) {
  try { res.set('Cache-Control', 'no-store').json({ success: true, data: await action() }); }
  catch (error) {
    if (!error.status) console.error('Recepciones:', error);
    res.status(error.status || 500).json({ success: false,
      message: error.status ? error.message : 'No se pudo completar la operación de recepción.' });
  }
}

export const recepcionesController = {
  listarOrdenes: (req, res) => responder(res, () => recepcionesService.listarOrdenes(
    req.query.solicitud == null ? null : Number(req.query.solicitud),
  )),
  obtener: (req, res) => responder(res, () => recepcionesService.obtener(Number(req.params.solicitudId))),
  detalle: (req, res) => responder(res, () => recepcionesService.obtenerRecepcion(Number(req.params.solicitudId), Number(req.params.recepcionId))),
  obtenerOrden: (req, res) => responder(res, () => recepcionesService.obtenerOrden(Number(req.params.ordenId))),
  detalleOrden: (req, res) => responder(res, () => recepcionesService.obtenerRecepcionOrden(Number(req.params.ordenId), Number(req.params.recepcionId))),
  registrarOrden: (req, res) => responder(res, () => recepcionesService.registrarOrden(
    Number(req.params.ordenId), req.body, String(req.auth?.username || req.auth?.nombres || '').slice(0, 120) || null,
  )),
  registrar: (req, res) => responder(res, () => recepcionesService.registrar(
    Number(req.params.solicitudId), req.body, String(req.auth?.username || req.auth?.nombres || '').slice(0, 120) || null,
  )),
  confirmarSolicitud: (req,res) => responder(res,()=>recepcionesService.confirmarBorradorSolicitud(Number(req.params.solicitudId),Number(req.params.recepcionId))),
  cancelarSolicitud: (req,res) => responder(res,()=>recepcionesService.cancelarBorradorSolicitud(Number(req.params.solicitudId),Number(req.params.recepcionId))),
  confirmarBorrador: (req,res) => responder(res,()=>recepcionesService.confirmarBorrador(Number(req.params.ordenId),Number(req.params.recepcionId))),
  cancelarBorrador: (req,res) => responder(res,()=>recepcionesService.cancelarBorrador(Number(req.params.ordenId),Number(req.params.recepcionId))),
};
