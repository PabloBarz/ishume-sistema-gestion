import { Router } from 'express';
import { modeloController } from '../controllers/modeloController.js';
import { receiveModelImage } from '../middleware/modelImageUpload.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { csrfProtection } from '../middleware/authentication.js';
import { auditar } from '../middleware/auditoria.js';

const router = Router();
const auditarCatalogo = accion => auditar({ modulo: 'modelos', accion, entidad: 'modelo', idEntidad: req => req.params.id });

router.get('/', requireAuthentication, requirePermission('modelos.consultar'), modeloController.listar);
router.post('/', csrfProtection, requireAuthentication, requirePermission('modelos.registrar'), receiveModelImage, auditarCatalogo('crear'), modeloController.crear);
router.get('/:id', requireAuthentication, requirePermission('modelos.consultar'), modeloController.obtener);
router.put('/:id', csrfProtection, requireAuthentication, requirePermission('modelos.editar'), receiveModelImage, auditarCatalogo('editar'), modeloController.actualizar);
router.patch('/:id/estado', csrfProtection, requireAuthentication, requirePermission('modelos.cambiar_estado'), auditarCatalogo('cambiar_estado'), modeloController.cambiarEstado);

export default router;
