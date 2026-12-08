import { Router } from 'express';
import { cajasController } from '../controllers/cajasController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';

// Consulta de cajas (recepción CR- y despacho CD-) con compras.consultar, el mismo permiso de consulta
// de Recepciones, Distribución, Preparación, Despacho y Seguimiento. Todas las rutas son de solo lectura.
export function createCajasRouter(controller = cajasController) {
  const router = Router();
  const consultar = [requireAuthentication, requirePermission('compras.consultar')];
  router.get('/:codigo/qr.svg', ...consultar, controller.qr);
  router.get('/:codigo', ...consultar, controller.consultar);
  return router;
}

export default createCajasRouter();
