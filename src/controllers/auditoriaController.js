import { auditoriaConsultaService } from '../services/auditoriaConsultaService.js';

async function responder(res, accion) {
  try {
    res.set('Cache-Control', 'no-store').json({ success: true, data: await accion() });
  } catch (error) {
    if (!error.status) console.error('Auditoría:', error);
    res.status(error.status || 500).json({ success: false,
      message: error.status ? error.message : 'No se pudo consultar la auditoría.' });
  }
}

// Solo lectura: listar, ver el detalle y cargar los catálogos de filtros.
export function createAuditoriaController(service = auditoriaConsultaService) {
  return Object.freeze({
    listar: (req, res) => responder(res, () => service.listar(req.query)),
    obtener: (req, res) => responder(res, () => service.obtener(req.params.eventoId)),
    catalogos: (req, res) => responder(res, () => service.catalogos()),
  });
}

export const auditoriaController = createAuditoriaController();
