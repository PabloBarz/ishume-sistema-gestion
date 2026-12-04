import { Router } from 'express';
import { seguimientoController } from '../controllers/seguimientoController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
import { recibirEvidencias } from '../middleware/evidenciasUpload.js';

// Consulta con compras.consultar; registrar acontecimientos con compras.confirmar (mismos permisos que Despacho).
// La subida multipart se procesa solo después de validar origen, sesión y permiso.
const router = Router();
const consultar = [requireAuthentication, requirePermission('compras.consultar')];
router.get('/contratos', ...consultar, seguimientoController.listarContratos);
router.get('/contratos/:contratoId', ...consultar, seguimientoController.obtenerContrato);
router.post('/contratos/:contratoId/eventos', csrfProtection, requireAuthentication, requirePermission('compras.confirmar'),
  recibirEvidencias, seguimientoController.registrar);
router.get('/evidencias/:evidenciaId', ...consultar, seguimientoController.descargarEvidencia);

export default router;
