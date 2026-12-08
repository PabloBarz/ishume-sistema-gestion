import { seguimientoService } from '../services/seguimientoService.js';
import { anotarAuditoria } from '../services/auditoriaService.js';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// Los identificadores de ruta deben ser enteros positivos; cualquier otro valor se rechaza antes del servicio.
function id(valor, mensaje) {
  const texto = String(valor ?? '');
  if (!/^\d+$/.test(texto) || Number(texto) < 1 || !Number.isSafeInteger(Number(texto))) throw fail(mensaje);
  return Number(texto);
}

// El acontecimiento llega como multipart: «datos» es un JSON de texto y los archivos van en «evidencias».
function leerDatos(valor) {
  if (typeof valor !== 'string' || !valor.trim()) throw fail('Envía los datos del acontecimiento.');
  try { return JSON.parse(valor); } catch { throw fail('Los datos del acontecimiento no son válidos.'); }
}

async function responder(res, action) {
  try { res.set('Cache-Control', 'no-store').json({ success: true, data: await action() }); }
  catch (error) {
    if (!error.status) console.error('Seguimiento:', error);
    res.status(error.status || 500).json({ success: false,
      message: error.status ? error.message : 'No se pudo completar la operación de seguimiento.' });
  }
}

export function createSeguimientoController(service = seguimientoService) {
  return {
    listarContratos: (req, res) => responder(res, () => service.listarContratos({
      estado: typeof req.query.estado === 'string' && req.query.estado ? req.query.estado : null,
    })),
    obtenerContrato: (req, res) => responder(res, () => service.obtenerContrato(id(req.params.contratoId, 'Contrato inválido.'))),
    // Quien registra es el usuario autenticado (req.auth); el cuerpo nunca define el usuario.
    registrar: (req, res) => responder(res, () => service.registrar(
      id(req.params.contratoId, 'Contrato inválido.'),
      leerDatos(req.body?.datos),
      (Array.isArray(req.files) ? req.files : []).map(f => ({ buffer: f.buffer, nombre: f.originalname, mime: f.mimetype })),
      req.auth,
    )),
    // Descarga protegida: nunca se sirve como contenido activo ni se guarda en caché.
    async descargarEvidencia(req, res) {
      try {
        const evidencia = await service.obtenerEvidencia(id(req.params.evidenciaId, 'Evidencia inválida.'));
        const disposicion = req.query.descargar === '1' ? 'attachment' : 'inline';
        anotarAuditoria({ descripcion: `Evidencia ${evidencia.nombre} ${disposicion === 'attachment' ? 'descargada' : 'abierta'}.` });
        res.set({
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'", 'Cross-Origin-Resource-Policy': 'same-origin',
          'Content-Disposition': `${disposicion}; filename*=UTF-8''${encodeURIComponent(evidencia.nombre)}`,
        }).type(evidencia.mime).sendFile(evidencia.ruta, (error) => {
          if (error && !res.headersSent) res.status(404).json({ success: false, message: 'La evidencia no está disponible.' });
        });
      } catch (error) {
        if (!error.status) console.error('Seguimiento:', error);
        res.status(error.status || 500).set('Cache-Control', 'no-store').json({ success: false,
          message: error.status ? error.message : 'No se pudo descargar la evidencia.' });
      }
    },
  };
}

export const seguimientoController = createSeguimientoController();
