import { preparacionService } from '../services/preparacionService.js';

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
    if (!error.status) console.error('Preparación:', error);
    res.status(error.status || 500).json({ success: false,
      message: error.status ? error.message : 'No se pudo completar la operación de preparación.' });
  }
}

export function createPreparacionController(service = preparacionService) {
  return {
    listarContratos: (req, res) => responder(res, () => service.listarContratos({
      estado: typeof req.query.estado === 'string' && req.query.estado ? req.query.estado : null,
    })),
    obtenerContrato: (req, res) => responder(res, () => service.obtenerContrato(id(req.params.contratoId, 'Contrato inválido.'))),
    registrarAvance: (req, res) => responder(res, () => service.registrarAvance(
      id(req.params.contratoId, 'Contrato inválido.'), req.body,
    )),
  };
}

export const preparacionController = createPreparacionController();
