import { Router } from 'express';
import { csrfProtection } from '../middleware/authentication.js';
import { requireAdministrator, requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { createUserAdministrationController } from '../controllers/userAdministrationController.js';
import { createUserAdministrationService } from '../services/userAdministrationService.js';
import { pool } from '../config/db.js';
import { auditar } from '../middleware/auditoria.js';

const router = Router();
// Auditoría: cada cambio se registra en la transacción del servicio (sin contraseñas ni hashes).
const auditarUsuario = (accion) => auditar({ modulo: 'usuarios', accion, entidad: 'usuario', idEntidad: (req) => req.params.id });
const controller = createUserAdministrationController(createUserAdministrationService({ pool }));

router.use(requireAuthentication, requireAdministrator);

router.get('/catalogos', requirePermission('usuarios.consultar'), controller.catalogs);
router.get('/', requirePermission('usuarios.consultar'), controller.list);
router.get('/:id', requirePermission('usuarios.consultar'), controller.get);
router.post('/', csrfProtection,
  requirePermission('usuarios.registrar'), requirePermission('usuarios.gestionar_permisos'),
  auditarUsuario('crear'), controller.create);
router.put('/:id', csrfProtection,
  requirePermission('usuarios.editar'), requirePermission('usuarios.gestionar_permisos'),
  auditarUsuario('editar'), controller.update);
router.put('/:id/permisos', csrfProtection, requirePermission('usuarios.gestionar_permisos'),
  auditarUsuario('cambiar_permisos'), controller.permissions);
router.patch('/:id/estado', csrfProtection, requirePermission('usuarios.desactivar'),
  auditarUsuario('cambiar_estado'), controller.status);
router.patch('/:id/contrasena', csrfProtection, requirePermission('usuarios.editar'),
  auditarUsuario('cambiar_contrasena'), controller.password);

export default router;
