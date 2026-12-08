import { pool } from '../config/db.js';
import {
  crearContextoAuditoria,
  ejecutarConAuditoria,
  registrarAuditoriaIndependiente,
} from '../services/auditoriaService.js';

// Declara una ruta auditada. Se coloca como ÚLTIMO middleware antes del controlador (después de
// CSRF, sesión, permiso y la recepción de archivos) para que el contexto llegue al servicio.
//
//   auditar({ modulo, accion, entidad, idEntidad: req => req.params.id, registro })
//
// registro = 'transaccion' (predeterminado): el servicio registra el evento dentro de su
//   transacción. Si responde 2xx sin registrar (reintento idempotente o sin cambios), no se
//   duplica nada. Si responde 4xx/5xx, la transacción se revirtió y aquí se guarda el intento
//   como «Rechazado» o «Error» en una escritura independiente.
// registro = 'respuesta': operaciones sin transacción (cierre de sesión, descargas, consultas
//   auditadas); el evento se guarda al terminar la respuesta, con su resultado.
//
// El cuerpo de la petición nunca se copia al evento. Sin sesión no se registra nada, salvo en las
// rutas declaradas con sinSesion: true (inicio de sesión). Un intento de inicio de sesión fallido
// se registra SIN el texto escrito en el campo de usuario: podría ser una contraseña tecleada por
// error. Queda solo el resultado, la ruta, la IP y el navegador.
export function crearAuditar({ ejecutor = pool } = {}) {
  return function auditar(definicion) {
    if (!definicion?.modulo || !definicion?.accion) throw new TypeError('auditar() requiere módulo y acción.');
    const registro = definicion.registro || 'transaccion';
    if (!['transaccion', 'respuesta'].includes(registro)) throw new TypeError(`Registro de auditoría desconocido: ${registro}`);

    function middlewareAuditoria(req, res, next) {
      const contexto = crearContextoAuditoria(req, definicion);
      let mensaje = null;
      const json = res.json.bind(res);
      res.json = cuerpo => {
        if (res.statusCode >= 400 && cuerpo && typeof cuerpo === 'object') {
          const texto = cuerpo.message ?? cuerpo.error;
          if (typeof texto === 'string') mensaje = texto;
        }
        return json(cuerpo);
      };

      res.once('finish', () => {
        const estado = res.statusCode;
        const fallo = estado >= 400;
        if (!fallo && (registro === 'transaccion' || contexto.eventos > 0)) return;
        // Un acceso denegado por permisos ya quedó registrado (registrarAccesoDenegado): no se duplica.
        if (req[ACCESO_DENEGADO_REGISTRADO]) return;
        // Sin sesión no hay acción de usuario que auditar, salvo el intento de inicio de sesión.
        if (!req.auth?.id_usuario && definicion.sinSesion !== true) return;
        const anotacion = contexto.anotacion || {};
        let idEntidad = anotacion.id_entidad ?? null;
        try { idEntidad ??= definicion.idEntidad?.(req) ?? null; } catch { idEntidad = null; }
        registrarAuditoriaIndependiente(ejecutor, contexto, {
          ...anotacion,
          id_entidad: idEntidad,
          resultado: !fallo ? 'Exitoso' : estado >= 500 ? 'Error' : 'Rechazado',
          codigo_http: estado,
          descripcion: fallo
            ? (estado >= 500 ? 'Error interno del servidor.' : (mensaje || anotacion.descripcion || 'Operación rechazada.'))
            : (anotacion.descripcion ?? definicion.descripcion),
          // Un intento fallido no cambió nada: no se guardan datos anteriores ni nuevos.
          antes: fallo ? null : anotacion.antes,
          despues: fallo ? null : anotacion.despues,
        });
      });

      return ejecutarConAuditoria(contexto, () => next());
    }
    middlewareAuditoria.auditoria = Object.freeze({ ...definicion, registro });
    return middlewareAuditoria;
  };
}

export const auditar = crearAuditar();

// ── Accesos denegados por falta de permisos ─────────────────────────────────────────────────
// Lo invocan requirePermission y requireAdministrator (authRuntime) DESPUÉS de responder 403:
// la decisión de autorización no cambia, solo se deja constancia. La escritura es independiente
// y nunca lanza. La marca en req evita un segundo evento si la petición llegara a pasar por auditar().
export const ACCESO_DENEGADO_REGISTRADO = Symbol('auditoria.accesoDenegadoRegistrado');

export function crearRegistroAccesoDenegado({ ejecutor = pool } = {}) {
  return async function registrarAccesoDenegado(req, { entidad, requisito, descripcion }) {
    if (!req?.auth?.id_usuario || req[ACCESO_DENEGADO_REGISTRADO]) return false;
    req[ACCESO_DENEGADO_REGISTRADO] = true;
    const contexto = crearContextoAuditoria(req, { modulo: 'autorizacion', accion: 'acceso_denegado', entidad });
    return registrarAuditoriaIndependiente(ejecutor, contexto, {
      resultado: 'Rechazado', codigo_http: 403, id_entidad: requisito, descripcion,
    });
  };
}

export const registrarAccesoDenegado = crearRegistroAccesoDenegado();
