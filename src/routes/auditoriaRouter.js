import { Router } from 'express';
import { auditoriaController } from '../controllers/auditoriaController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';

// Auditoría: consulta protegida con auditoria.consultar (solo Administrador en los datos iniciales;
// puede concederse a otro usuario como excepción). No hay rutas para modificar ni eliminar eventos,
// y consultar la auditoría no genera eventos nuevos.
export function createAuditoriaRouter(controller = auditoriaController) {
  const router = Router();
  const consultar = [requireAuthentication, requirePermission('auditoria.consultar')];
  router.get('/catalogos', ...consultar, controller.catalogos);
  router.get('/eventos', ...consultar, controller.listar);
  router.get('/eventos/:eventoId', ...consultar, controller.obtener);
  return router;
}

export default createAuditoriaRouter();
