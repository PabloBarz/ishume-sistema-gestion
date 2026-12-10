import { distribucionService } from '../services/distribucionService.js';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// Los identificadores de ruta deben ser enteros positivos; cualquier otro valor se rechaza antes del servicio.
function id(valor, mensaje) {
  if (valor == null || valor === '') return null;
  const texto = String(valor);
  if (!/^\d+$/.test(texto) || Number(texto) < 1 || !Number.isSafeInteger(Number(texto))) throw fail(mensaje);
  return Number(texto);
}

async function responder(res, action) {
  try { res.set('Cache-Control', 'no-store').json({ success: true, data: await action() }); }
  catch (error) {
    if (!error.status) console.error('Distribución:', error);
    res.status(error.status || 500).json({ success: false,
      message: error.status ? error.message : 'No se pudo completar la operación de distribución.' });
  }
}

export function createDistribucionController(service = distribucionService) {
  return {
    listarOrdenes: (req, res) => responder(res, () => service.listarOrdenes({
      estado: typeof req.query.estado === 'string' && req.query.estado ? req.query.estado : null,
    })),
    obtenerOrden: (req, res) => responder(res, () => service.obtenerOrden(id(req.params.ordenId, 'Orden de compra inválida.'))),
    obtenerLote: (req, res) => responder(res, () => service.obtenerLote(id(req.params.recepcionId, 'Recepción inválida.'))),
    registrarAsignaciones: (req, res) => responder(res, () => service.registrarAsignaciones(
      id(req.params.ordenId, 'Orden de compra inválida.'), req.body,
    )),
    registrarAsignacionesSolicitud: (req, res) => responder(res, () => service.registrarAsignaciones(
      null, req.body, id(req.params.solicitudId, 'Compra consolidada inválida.'),
    )),
    listarContratos: (req, res) => responder(res, () => service.listarContratos()),
    obtenerContrato: (req, res) => responder(res, () => service.obtenerContrato(id(req.params.contratoId, 'Contrato inválido.'))),
  };
}

export const distribucionController = createDistribucionController();
