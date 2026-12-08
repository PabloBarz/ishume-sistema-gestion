import { Router } from 'express';
import { seguimientoController } from '../controllers/seguimientoController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
import { auditar } from '../middleware/auditoria.js';
import { recibirEvidencias } from '../middleware/evidenciasUpload.js';

// Consulta con compras.consultar; registrar acontecimientos con seguimiento.registrar (permiso propio del módulo).
// La subida multipart se procesa solo después de validar origen, sesión y permiso.
const router = Router();
const consultar = [requireAuthentication, requirePermission('compras.consultar')];
router.get('/contratos', ...consultar, seguimientoController.listarContratos);
router.get('/contratos/:contratoId', ...consultar, seguimientoController.obtenerContrato);
router.post('/contratos/:contratoId/eventos', csrfProtection, requireAuthentication, requirePermission('seguimiento.registrar'),
  recibirEvidencias,
  auditar({ modulo: 'seguimiento', accion: 'registrar_evento', entidad: 'contrato', idEntidad: req => req.params.contratoId }),
  seguimientoController.registrar);
// Abrir o descargar una evidencia se audita al terminar la respuesta.
router.get('/evidencias/:evidenciaId', ...consultar, auditar({ modulo: 'seguimiento', accion: 'descargar_evidencia',
  entidad: 'evidencia', idEntidad: req => req.params.evidenciaId, registro: 'respuesta' }), seguimientoController.descargarEvidencia);

export default router;
