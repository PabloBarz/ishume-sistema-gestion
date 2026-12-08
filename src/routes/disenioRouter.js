import { Router } from 'express';
import { disenioController } from '../controllers/disenioController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
import { auditar } from '../middleware/auditoria.js';

const router = Router();
const auditarCatalogo = accion => auditar({ modulo: 'disenios', accion, entidad: 'diseno', idEntidad: req => req.params.id });

router.get('/', requireAuthentication, requirePermission('disenios.consultar'), disenioController.listar);
router.post('/', csrfProtection, requireAuthentication, requirePermission('disenios.registrar'), auditarCatalogo('crear'), disenioController.crear);
router.get('/:id', requireAuthentication, requirePermission('disenios.consultar'), disenioController.obtener);
router.put('/:id', csrfProtection, requireAuthentication, requirePermission('disenios.editar'), auditarCatalogo('editar'), disenioController.actualizar);
router.patch('/:id/estado', csrfProtection, requireAuthentication, requirePermission('disenios.cambiar_estado'), auditarCatalogo('cambiar_estado'), disenioController.cambiarEstado);

export default router;
