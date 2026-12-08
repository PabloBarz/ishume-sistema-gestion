import { AsyncLocalStorage } from 'node:async_hooks';
import { RESULTADOS_AUDITORIA } from '../../public/js/shared/auditoriaCatalogo.js';

// Auditoría centralizada del sistema (tabla auditoria_eventos, solo inserción).
//
// Contexto: cada ruta auditada declara su módulo y acción con el middleware auditar()
// (src/middleware/auditoria.js), que abre aquí un contexto por petición. Los servicios no reciben
// parámetros nuevos: llaman a registrarAuditoria(conn, evento) DENTRO de su propia transacción,
// justo antes del commit, de modo que el evento se confirma o se deshace junto con la operación.
// Sin contexto (scripts, pruebas unitarias que llaman al servicio directamente) no se registra nada.
//
// Nunca se guardan contraseñas, hashes, JWT, cookies, claves CSRF ni otras credenciales: los datos
// anteriores/nuevos pasan por sanearDatos(), que elimina esas claves a cualquier profundidad.

const almacen = new AsyncLocalStorage();

// Claves que nunca se guardan (comparación sin mayúsculas, guiones ni acentos).
const CLAVE_SENSIBLE = /(pass|contrasen|clave(?!_?operacion)|secret|token|jwt|jti|cookie|csrf|xsrf|authoriz|credencial|credential|hash|huella|api_?key|firma|signature|session|sesion)/;
// clave_operacion es una clave de idempotencia generada por el cliente, no una credencial;
// aun así no aporta nada al historial y se omite junto con las demás claves técnicas.
const CLAVE_TECNICA = /^(clave_?operacion|archivo_?clave|imagen_?path|ruta_?archivo)$/;

const LIMITE_TEXTO = 1000;
const LIMITE_ELEMENTOS = 200;
const LIMITE_PROFUNDIDAD = 6;
export const LIMITE_JSON_AUDITORIA = 60000;

const normalizarClave = clave => String(clave).normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[\s-]+/g, '_').toLowerCase();

export const esClaveSensible = clave => {
  const normalizada = normalizarClave(clave);
  return CLAVE_SENSIBLE.test(normalizada) || CLAVE_TECNICA.test(normalizada);
};

function sanear(valor, profundidad) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'string') return valor.length > LIMITE_TEXTO ? `${valor.slice(0, LIMITE_TEXTO)}…` : valor;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (typeof valor === 'boolean') return valor;
  if (typeof valor === 'bigint') return valor.toString();
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor.toISOString();
  if (Buffer.isBuffer(valor) || ArrayBuffer.isView(valor) || valor instanceof ArrayBuffer) return '[archivo omitido]';
  if (typeof valor !== 'object') return null;
  if (profundidad >= LIMITE_PROFUNDIDAD) return '[omitido por profundidad]';
  if (Array.isArray(valor)) {
    const lista = valor.slice(0, LIMITE_ELEMENTOS).map(v => sanear(v, profundidad + 1));
    if (valor.length > LIMITE_ELEMENTOS) lista.push(`[${valor.length - LIMITE_ELEMENTOS} elementos más omitidos]`);
    return lista;
  }
  const salida = {};
  for (const [clave, v] of Object.entries(valor)) {
    if (esClaveSensible(clave) || typeof v === 'function' || v === undefined) continue;
    salida[clave] = sanear(v, profundidad + 1);
  }
  return salida;
}

// Copia segura y acotada para auditoria: sin credenciales, archivos ni estructuras circulares profundas.
export function sanearDatos(valor) {
  if (valor === null || valor === undefined) return null;
  return sanear(valor, 0);
}

// JSON para la columna; si supera el límite se guarda un aviso en lugar de truncar a un JSON inválido.
export function datosJson(valor) {
  const limpio = sanearDatos(valor);
  if (limpio === null) return null;
  const texto = JSON.stringify(limpio);
  if (texto.length <= LIMITE_JSON_AUDITORIA) return texto;
  return JSON.stringify({ omitido: true, motivo: 'Datos demasiado extensos para el registro de auditoría.', longitud: texto.length });
}

const recortar = (valor, maximo) => {
  if (valor === null || valor === undefined) return null;
  const texto = String(valor).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return texto ? texto.slice(0, maximo) : null;
};

// Ruta sin consulta (?q=...) y sin identificadores de archivo: solo método y patrón visitado.
const rutaDe = req => recortar(String(req?.originalUrl || req?.url || '').split('?')[0], 255);

export function ipDe(req) {
  const ip = req?.ip || req?.socket?.remoteAddress || null;
  return recortar(typeof ip === 'string' ? ip.replace(/^::ffff:/, '') : null, 45);
}

export function crearContextoAuditoria(req, definicion) {
  return { req, definicion, eventos: 0 };
}

export const contextoAuditoria = () => almacen.getStore() || null;
// true dentro de una petición auditada: permite leer valores anteriores solo cuando se registrarán.
export const auditoriaActiva = () => Boolean(almacen.getStore());

export function ejecutarConAuditoria(contexto, callback) {
  return almacen.run(contexto, callback);
}

// Fila lista para insertar. Los datos del usuario salen de la sesión autenticada (req.auth) o,
// en el inicio de sesión, del propio evento; nunca del cuerpo de la petición.
export function construirFilaAuditoria(contexto, evento = {}) {
  const req = contexto?.req || null;
  const definicion = contexto?.definicion || {};
  const usuario = evento.usuario || req?.auth || null;
  const idUsuario = Number(usuario?.id_usuario);
  const idSesion = Number(evento.id_sesion ?? usuario?.id_sesion);
  const resultado = RESULTADOS_AUDITORIA.includes(evento.resultado) ? evento.resultado : 'Exitoso';
  const fila = {
    id_usuario: Number.isSafeInteger(idUsuario) && idUsuario > 0 ? idUsuario : null,
    id_sesion: Number.isSafeInteger(idSesion) && idSesion > 0 ? idSesion : null,
    modulo: recortar(evento.modulo ?? definicion.modulo, 40),
    accion: recortar(evento.accion ?? definicion.accion, 60),
    entidad: recortar(evento.entidad ?? definicion.entidad, 60),
    id_entidad: recortar(evento.id_entidad, 64),
    resultado,
    codigo_http: Number.isInteger(evento.codigo_http) ? evento.codigo_http : null,
    descripcion: recortar(evento.descripcion, 255),
    datos_anteriores: datosJson(evento.antes),
    datos_nuevos: datosJson(evento.despues),
    metodo_http: recortar(req?.method, 10),
    ruta: rutaDe(req),
    ip: ipDe(req),
    agente_usuario: recortar(req?.get?.('user-agent') ?? req?.headers?.['user-agent'], 255),
  };
  // La columna usuario_intento no se escribe nunca (y la tabla exige NULL): un inicio de sesión
  // fallido no guarda el texto del campo de usuario, que podría ser una contraseña tecleada por error.
  if (!fila.modulo || !fila.accion) throw new TypeError('El evento de auditoría requiere módulo y acción.');
  return fila;
}

const COLUMNAS = ['id_usuario', 'id_sesion', 'modulo', 'accion', 'entidad', 'id_entidad',
  'resultado', 'codigo_http', 'descripcion', 'datos_anteriores', 'datos_nuevos', 'metodo_http', 'ruta', 'ip', 'agente_usuario'];
export const SQL_INSERTAR_AUDITORIA = `INSERT INTO auditoria_eventos /* auditoria:registrar */ (${COLUMNAS.join(', ')})
  VALUES (${COLUMNAS.map(() => '?').join(', ')})`;

async function insertar(ejecutor, fila) {
  await ejecutor.execute(SQL_INSERTAR_AUDITORIA, COLUMNAS.map(columna => fila[columna]));
}

// Registra el evento en la MISMA conexión de la transacción de negocio: si la transacción se
// revierte, el evento desaparece con ella; si el INSERT falla, la operación también falla.
// Devuelve false cuando no hay contexto (llamada fuera de una petición auditada).
// evento puede ser una función (async) que lo construye: así las consultas que solo sirven para
// la auditoría (valores anteriores, nombres) no se ejecutan fuera de una petición auditada.
export async function registrarAuditoria(conn, evento = {}) {
  const contexto = contextoAuditoria();
  if (!contexto) return false;
  if (!conn || typeof conn.execute !== 'function') throw new TypeError('registrarAuditoria requiere la conexión de la transacción.');
  const datos = typeof evento === 'function' ? await evento() : evento;
  await insertar(conn, construirFilaAuditoria(contexto, datos || {}));
  contexto.eventos += 1;
  return true;
}

// Anota datos para un evento que se registrará al terminar la respuesta (operaciones sin
// transacción: cierre de sesión, descargas y consultas auditadas).
export function anotarAuditoria(datos = {}) {
  const contexto = contextoAuditoria();
  if (!contexto) return false;
  contexto.anotacion = { ...(contexto.anotacion || {}), ...datos };
  return true;
}

// Escritura fuera de una transacción de negocio (resultado de la respuesta). Nunca lanza: un
// fallo aquí no puede alterar una respuesta ya enviada; se informa en la consola del servidor.
export async function registrarAuditoriaIndependiente(ejecutor, contexto, evento) {
  try {
    await insertar(ejecutor, construirFilaAuditoria(contexto, evento));
    return true;
  } catch (error) {
    console.error('Auditoría: no se pudo registrar el evento.', error?.code || error?.message || error);
    return false;
  }
}
