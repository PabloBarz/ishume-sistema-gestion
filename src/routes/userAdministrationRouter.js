import { Router } from 'express';
import { csrfProtection } from '../middleware/authentication.js';
import { requireAdministrator, requireAuthentication, requirePermission } from '../services/authRuntime.js';
import { createUserAdministrationController } from '../controllers/userAdministrationController.js';
import { createUserAdministrationService } from '../services/userAdministrationService.js';
import { pool } from '../config/db.js';
import { auditar } from '../middleware/auditoria.js';

const router = Router();
// Solo el Administrador (requireAdministrator) y con los permisos usuarios.* del catálogo.
// Auditoría: cada cambio se registra en la transacción del servicio (sin contraseñas ni hashes);
// un cambio de rol o de permisos guarda quién lo hizo, a quién y qué permisos se agregaron o retiraron.
const auditarUsuario = (accion) => auditar({ modulo: 'usuarios', accion, entidad: 'usuario', idEntidad: (req) => req.params.id });
const controller = createUserAdministrationController(createUserAdministrationService({ pool }));

router.use(requireAuthentication, requireAdministrator);

router.get('/catalogos', requirePermission('usuarios.consultar'), controller.catalogs);
router.get('/', requirePermission('usuarios.consultar'), controller.list);
router.get('/:id', requirePermission('usuarios.consultar'), controller.get);
// Alta: solo datos de la persona y la cuenta; el rol es Consulta salvo que se elija Operador de
// confianza. Los permisos individuales nunca se configuran al crear.
router.post('/', csrfProtection, requirePermission('usuarios.registrar'),
  auditarUsuario('crear'), controller.create);
router.put('/:id', csrfProtection,
  requirePermission('usuarios.editar'), requirePermission('usuarios.gestionar_permisos'),
  auditarUsuario('editar'), controller.update);
// Permisos individuales: lista completa de escrituras habilitadas (códigos del catálogo central).
router.put('/:id/permisos', csrfProtection, requirePermission('usuarios.gestionar_permisos'),
  auditarUsuario('cambiar_permisos'), controller.permissions);
router.patch('/:id/estado', csrfProtection, requirePermission('usuarios.desactivar'),
  auditarUsuario('cambiar_estado'), controller.status);
router.patch('/:id/contrasena', csrfProtection, requirePermission('usuarios.editar'),
  auditarUsuario('cambiar_contrasena'), controller.password);

export default router;
