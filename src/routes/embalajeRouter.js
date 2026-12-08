import { Router } from 'express';
import { embalajeController } from '../controllers/embalajeController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
import { auditar } from '../middleware/auditoria.js';

// Embalaje (cajas de despacho CD-): consulta con compras.consultar; crear, editar y anular cajas con
// compras.confirmar, los mismos permisos de Preparación y Despacho. No se crean permisos nuevos.
export function createEmbalajeRouter(controller = embalajeController) {
  const router = Router();
  const consultar = [requireAuthentication, requirePermission('compras.consultar')];
  const confirmar = [csrfProtection, requireAuthentication, requirePermission('compras.confirmar')];
  router.get('/contratos', ...consultar, controller.listarContratos);
  router.get('/contratos/:contratoId', ...consultar, controller.obtenerContrato);
  // Auditoría en la transacción de cada operación (crear, editar y anular cajas).
  const caja = accion => auditar({ modulo: 'embalaje', accion, entidad: 'caja_despacho', idEntidad: req => req.params.codigo });
  router.post('/contratos/:contratoId/cajas', ...confirmar,
    auditar({ modulo: 'embalaje', accion: 'crear_cajas', entidad: 'contrato', idEntidad: req => req.params.contratoId }), controller.crearCajas);
  router.put('/contratos/:contratoId/cajas/:codigo', ...confirmar, caja('editar_caja'), controller.editarCaja);
  router.patch('/contratos/:contratoId/cajas/:codigo/anulacion', ...confirmar, caja('anular_caja'), controller.anularCaja);
  return router;
}

export default createEmbalajeRouter();
