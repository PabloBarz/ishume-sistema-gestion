import { embalajeService } from '../services/embalajeService.js';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// Los identificadores de ruta deben ser enteros positivos; cualquier otro valor se rechaza antes del servicio.
function id(valor, mensaje) {
  const texto = String(valor ?? '');
  if (!/^\d+$/.test(texto) || Number(texto) < 1 || !Number.isSafeInteger(Number(texto))) throw fail(mensaje);
  return Number(texto);
}

async function responder(res, action) {
  try { res.set('Cache-Control', 'no-store').json({ success: true, data: await action() }); }
  catch (error) {
    if (!error.status) console.error('Embalaje:', error);
    res.status(error.status || 500).json({ success: false,
      message: error.status ? error.message : 'No se pudo completar la operación de embalaje.' });
  }
}

// El responsable de crear o anular una caja es el usuario autenticado (req.auth); nunca se toma del cuerpo.
export function createEmbalajeController(service = embalajeService) {
  const contrato = req => id(req.params.contratoId, 'Contrato inválido.');
  return {
    listarContratos: (req, res) => responder(res, () => service.listarContratos({
      estado: typeof req.query.estado === 'string' && req.query.estado ? req.query.estado : null,
    })),
    obtenerContrato: (req, res) => responder(res, () => service.obtenerContrato(contrato(req))),
    crearCajas: (req, res) => responder(res, () => service.crearCajas(contrato(req), req.body, req.auth)),
    editarCaja: (req, res) => responder(res, () => service.editarCaja(contrato(req), req.params.codigo, req.body, req.auth)),
    anularCaja: (req, res) => responder(res, () => service.anularCaja(contrato(req), req.params.codigo, req.body, req.auth)),
  };
}

export const embalajeController = createEmbalajeController();
