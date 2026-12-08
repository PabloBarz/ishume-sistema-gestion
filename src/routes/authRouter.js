import { Router } from 'express';
import { getAuthRuntime, requireAuthentication, optionalAuthentication } from '../services/authRuntime.js';
import { createAuthController } from '../controllers/authController.js';
import { csrfProtection } from '../middleware/authentication.js';
import { auditar } from '../middleware/auditoria.js';

const router = Router();
const controller = createAuthController(getAuthRuntime);

// Auditoría: el inicio de sesión exitoso se registra en la misma transacción que crea la sesión;
// un intento fallido se registra sin usuario y sin el texto escrito (podría ser una contraseña).
router.post('/login', csrfProtection, auditar({
  modulo: 'autenticacion', accion: 'iniciar_sesion', entidad: 'usuario', sinSesion: true,
}), controller.login);
router.get('/me', requireAuthentication, controller.me);
// El cierre de sesión es una sola sentencia sin transacción: se registra al terminar la respuesta.
router.post('/logout', csrfProtection, optionalAuthentication, auditar({
  modulo: 'autenticacion', accion: 'cerrar_sesion', entidad: 'sesion', registro: 'respuesta',
  idEntidad: (req) => req.auth?.id_sesion,
}), controller.logout);

export default router;
