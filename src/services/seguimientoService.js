import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool as poolPredeterminado } from '../config/db.js';
import { cargarLineasRegistradas } from './despachoService.js';
import { registrarAuditoria } from './auditoriaService.js';
import { crearAlmacenArchivos, validarContenidoArchivo } from './archivoPagoService.js';
import { contratoService } from './contratoService.js';
import {
  CONFORMIDADES, ESTADOS_SEGUIMIENTO, ETIQUETAS_SEGUIMIENTO, MAX_CARGO, MAX_DOCUMENTO, MAX_EVIDENCIAS, MAX_OBSERVACION,
  MAX_RECEPTOR, MAX_RESPONSABLE, TIPOS_SEGUIMIENTO, estadoSeguimiento, evidenciaObligatoria, fechaLimaTexto,
  normalizarFechaEvento, siguienteEvento, validarFechaEvento,
} from '../../public/js/shared/seguimientoCalculos.js';

// Seguimiento del despacho confirmado: Salida del almacén → Llegada al colegio → Recepción por el colegio.
// - Cada acontecimiento se registra una sola vez y en orden; el historial es inmutable (solo INSERT).
// - El estado se calcula desde los acontecimientos; no modifica el despacho ni genera movimientos de Kardex.
// - Las evidencias se validan por su contenido real, se guardan fuera de public/ y se descargan con sesión.
// - Quien registra es el usuario de la sesión (id_usuario); nunca se toma del cuerpo de la petición.

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const MAX_ENTERO = 2147483647;
const AHORA_LIMA = "CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')";
const CLAVE_OPERACION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONTROL_LINEA = /[\u0000-\u001f\u007f]/; // texto de una línea
const CONTROL_TEXTO = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/; // observaciones: admite saltos de línea
const CAMPOS_RECEPCION = ['receptor_nombre', 'receptor_cargo', 'receptor_documento', 'conformidad'];

const n = value => Number(value) || 0;
const idValido = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_ENTERO;
const etiqueta = tipo => ETIQUETAS_SEGUIMIENTO[tipo] || tipo;
const minuscula = tipo => etiqueta(tipo).charAt(0).toLowerCase() + etiqueta(tipo).slice(1);

const porDefecto = fileURLToPath(new URL('../../storage/despachos/', import.meta.url));
export const directorioEvidencias = () => resolve(process.env.DESPACHOS_STORAGE_DIR || porDefecto);
export const almacenEvidencias = crearAlmacenArchivos(directorioEvidencias);
export const rutaEvidencia = idEvidencia => `/api/seguimientos/evidencias/${idEvidencia}`;

// Texto opcional: null si está vacío; error si no es texto, supera el máximo o tiene caracteres de control.
function texto(valor, maximo, nombre, { multilinea = false } = {}) {
  if (valor == null) return null;
  if (typeof valor !== 'string') throw fail(`${nombre} no es válido.`);
  const limpio = valor.trim();
  if (!limpio) return null;
  if (limpio.length > maximo) throw fail(`${nombre} admite hasta ${maximo} caracteres.`);
  if ((multilinea ? CONTROL_TEXTO : CONTROL_LINEA).test(limpio)) throw fail(`${nombre} contiene caracteres no permitidos.`);
  return limpio;
}

// Valida los datos del acontecimiento y el contenido real de cada evidencia. No toca la base de datos.
// archivos: [{ buffer, nombre, mime }] tal como los entrega multer (en memoria).
export function normalizarEvento(datos, archivos = []) {
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) throw fail('La solicitud no es válida.');
  const tipo = datos.tipo;
  if (!TIPOS_SEGUIMIENTO.includes(tipo)) throw fail('El tipo de acontecimiento no es válido.');
  const clave = typeof datos.clave_operacion === 'string' ? datos.clave_operacion.trim().toLowerCase() : '';
  if (!CLAVE_OPERACION.test(clave)) throw fail('La clave de operación no es válida.');
  const fecha_evento = normalizarFechaEvento(datos.fecha_evento);
  if (!fecha_evento) throw fail('Indica una fecha y hora válidas para el acontecimiento.');

  const evento = {
    tipo, clave_operacion: clave, fecha_evento,
    responsable: texto(datos.responsable, MAX_RESPONSABLE, 'El responsable'),
    observaciones: texto(datos.observaciones, MAX_OBSERVACION, 'La observación', { multilinea: true }),
    receptor_nombre: null, receptor_cargo: null, receptor_documento: null, conformidad: null,
  };
  if (tipo === 'Recepcion') {
    evento.receptor_nombre = texto(datos.receptor_nombre, MAX_RECEPTOR, 'El nombre de quien recibe');
    if (!evento.receptor_nombre) throw fail('Indica el nombre de quien recibe en el colegio.');
    evento.receptor_cargo = texto(datos.receptor_cargo, MAX_CARGO, 'El cargo de quien recibe');
    evento.receptor_documento = texto(datos.receptor_documento, MAX_DOCUMENTO, 'El documento de quien recibe');
    if (!CONFORMIDADES.includes(datos.conformidad)) throw fail('Indica la conformidad de la recepción: Conforme o Con observaciones.');
    evento.conformidad = datos.conformidad;
    if (evento.conformidad === 'Con observaciones' && !evento.observaciones) {
      throw fail('Registra la observación de la recepción «Con observaciones».');
    }
  } else if (CAMPOS_RECEPCION.some(campo => datos[campo] != null && String(datos[campo]).trim() !== '')) {
    throw fail('Los datos de quien recibe y la conformidad solo se registran en la recepción.');
  }

  if (!Array.isArray(archivos)) throw fail('Las evidencias no son válidas.');
  if (archivos.length > MAX_EVIDENCIAS) throw fail(`Adjunta como máximo ${MAX_EVIDENCIAS} evidencias.`);
  if (evidenciaObligatoria(tipo) && !archivos.length) {
    throw fail('La recepción requiere al menos una evidencia (foto o acta firmada en JPG, PNG o PDF).');
  }
  const huellas = new Set();
  evento.evidencias = archivos.map((archivo) => {
    const nombre = typeof archivo?.nombre === 'string' ? archivo.nombre : '';
    let meta;
    try { meta = validarContenidoArchivo(archivo?.buffer, nombre, archivo?.mime); }
    catch (error) { throw fail(`${nombre || 'Evidencia'}: ${error.message}`, error.status === 413 ? 413 : 400); }
    if (huellas.has(meta.sha)) throw fail(`El archivo ${nombre} se adjuntó más de una vez.`);
    huellas.add(meta.sha);
    return { buffer: archivo.buffer, meta };
  });
  return evento;
}

const huellasOrdenadas = lista => lista.map(x => String(x)).sort().join(',');

// Un reintento con la misma clave es idempotente solo si describe exactamente el mismo acontecimiento.
function mismoEvento(previo, idDespacho, evento, responsable, huellasPrevias) {
  return n(previo.id_despacho) === idDespacho && previo.tipo === evento.tipo
    && fechaLimaTexto(previo.fecha_evento) === evento.fecha_evento && previo.responsable === responsable
    && (previo.observaciones ?? null) === evento.observaciones
    && CAMPOS_RECEPCION.every(campo => (previo[campo] ?? null) === evento[campo])
    && huellasOrdenadas(huellasPrevias) === huellasOrdenadas(evento.evidencias.map(e => e.meta.sha));
}

const SQL_DESPACHO = `SELECT d.id_despacho,d.codigo,d.id_contrato,d.fecha_despacho,d.estado,d.responsable,d.observaciones,
  cr.id_contrato_api,cr.cliente_colegio AS colegio,cr.fecha_entrega
  FROM despachos d JOIN contratos_referencia cr ON cr.id_contrato=d.id_contrato`;

const nombreUsuario = fila => [fila.nombres, fila.apellidos].filter(Boolean).join(' ').trim() || fila.username || null;

function eventoPublico(fila, evidencias = []) {
  return {
    id_seguimiento: n(fila.id_seguimiento), tipo: fila.tipo, etiqueta: etiqueta(fila.tipo),
    fecha_evento: fechaLimaTexto(fila.fecha_evento), fecha_registro: fechaLimaTexto(fila.fecha_registro),
    responsable: fila.responsable, registrado_por: nombreUsuario(fila),
    receptor_nombre: fila.receptor_nombre ?? null, receptor_cargo: fila.receptor_cargo ?? null,
    receptor_documento: fila.receptor_documento ?? null, conformidad: fila.conformidad ?? null,
    observaciones: fila.observaciones ?? null,
    evidencias: evidencias.map(e => ({ id_evidencia: n(e.id_evidencia), nombre: e.archivo_nombre, mime: e.archivo_mime,
      bytes: n(e.archivo_bytes), url: rutaEvidencia(n(e.id_evidencia)) })),
  };
}

// Vista del seguimiento: los tres pasos con su acontecimiento (si existe) y el siguiente por registrar.
export function construirSeguimiento(despacho, eventos = [], lineas = [], direccion = null) {
  const estado = estadoSeguimiento(eventos);
  const siguiente = despacho.estado === 'Confirmado' ? siguienteEvento(eventos) : null;
  const porTipo = new Map(eventos.map(e => [e.tipo, e]));
  return {
    id_contrato: n(despacho.id_contrato), id_contrato_api: despacho.id_contrato_api == null ? null : n(despacho.id_contrato_api),
    colegio: despacho.colegio ?? null, fecha_entrega: despacho.fecha_entrega ?? null, direccion,
    estado, siguiente, evidencia_obligatoria: siguiente ? evidenciaObligatoria(siguiente) : false,
    despacho: {
      id_despacho: n(despacho.id_despacho), codigo: despacho.codigo, estado: despacho.estado,
      fecha_despacho: fechaLimaTexto(despacho.fecha_despacho), responsable: despacho.responsable ?? null,
      observaciones: despacho.observaciones ?? null, cantidad_total: lineas.reduce((s, l) => s + n(l.cantidad), 0), lineas,
    },
    pasos: TIPOS_SEGUIMIENTO.map(tipo => ({ tipo, etiqueta: etiqueta(tipo), evento: porTipo.get(tipo) || null,
      siguiente: tipo === siguiente })),
    eventos,
  };
}

export function createSeguimientoService({
  pool = poolPredeterminado, almacen = almacenEvidencias, reloj = () => new Date(),
  consultarDireccion = id => contratoService.consultarDireccion(id),
} = {}) {
  async function lectura(accion) {
    const conn = await pool.getConnection();
    try {
      await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const resultado = await accion(conn);
      await conn.commit();
      return resultado;
    } catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
  }

  async function despachoDeContrato(conn, idContrato, bloquear = false) {
    const [[despacho]] = await conn.query(`/* seguimiento:${bloquear ? 'bloquear_despacho' : 'despacho'} */ ${SQL_DESPACHO}
      WHERE d.id_contrato=?${bloquear ? ' FOR UPDATE' : ''}`, [idContrato]);
    if (despacho) return despacho;
    const [[contrato]] = await conn.query(`/* seguimiento:contrato */
      SELECT id_contrato FROM contratos_referencia WHERE id_contrato=?`, [idContrato]);
    throw contrato ? fail('El contrato aún no tiene un despacho confirmado.', 404) : fail('Contrato no encontrado en los registros de ISHUME.', 404);
  }

  return {
    async listarContratos({ estado = null } = {}) {
      if (estado != null && !ESTADOS_SEGUIMIENTO.includes(estado)) throw fail('Estado de seguimiento no válido.');
      const contratos = await lectura(async (conn) => {
        const [despachos] = await conn.query(`/* seguimiento:despachos */
          SELECT d.id_despacho,d.codigo,d.id_contrato,d.fecha_despacho,cr.id_contrato_api,cr.cliente_colegio AS colegio,cr.fecha_entrega,
            (SELECT COALESCE(SUM(dd.cantidad_final),0) FROM despacho_detalles dd WHERE dd.id_despacho=d.id_despacho) AS cantidad_total
          FROM despachos d JOIN contratos_referencia cr ON cr.id_contrato=d.id_contrato
          WHERE d.estado='Confirmado'
          ORDER BY d.fecha_despacho DESC,d.id_despacho DESC`);
        if (!despachos.length) return [];
        const [eventos] = await conn.query(`/* seguimiento:eventos_lista */
          SELECT id_despacho,tipo,fecha_evento FROM despacho_seguimientos WHERE id_despacho IN (?)
          ORDER BY id_seguimiento`, [despachos.map(d => n(d.id_despacho))]);
        const porDespacho = new Map();
        for (const e of eventos) porDespacho.set(n(e.id_despacho), [...(porDespacho.get(n(e.id_despacho)) || []), e]);
        return despachos.map((d) => {
          const propios = porDespacho.get(n(d.id_despacho)) || [];
          const ultimo = propios.at(-1) || null;
          return {
            id_contrato: n(d.id_contrato), id_contrato_api: d.id_contrato_api == null ? null : n(d.id_contrato_api),
            colegio: d.colegio ?? null, fecha_entrega: d.fecha_entrega ?? null, codigo: d.codigo,
            fecha_despacho: fechaLimaTexto(d.fecha_despacho), cantidad_total: n(d.cantidad_total),
            estado: estadoSeguimiento(propios), siguiente: siguienteEvento(propios),
            ultimo_evento: ultimo ? { tipo: ultimo.tipo, etiqueta: etiqueta(ultimo.tipo), fecha_evento: fechaLimaTexto(ultimo.fecha_evento) } : null,
          };
        });
      });
      return estado ? contratos.filter(c => c.estado === estado) : contratos;
    },

    async obtenerContrato(idContrato) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      const { despacho, eventos, lineas } = await lectura(async (conn) => {
        const despacho = await despachoDeContrato(conn, idContrato);
        const lineas = await cargarLineasRegistradas(conn, n(despacho.id_despacho));
        const [filas] = await conn.query(`/* seguimiento:eventos */
          SELECT s.id_seguimiento,s.id_despacho,s.tipo,s.fecha_evento,s.fecha_registro,s.responsable,s.receptor_nombre,s.receptor_cargo,
            s.receptor_documento,s.conformidad,s.observaciones,u.username,p.nombres,p.apellidos
          FROM despacho_seguimientos s
          JOIN usuarios u ON u.id_usuario=s.id_usuario
          LEFT JOIN personas p ON p.id_persona=u.id_persona
          WHERE s.id_despacho=? ORDER BY s.id_seguimiento`, [n(despacho.id_despacho)]);
        const [evidencias] = filas.length ? await conn.query(`/* seguimiento:evidencias */
          SELECT e.id_evidencia,e.id_seguimiento,e.archivo_nombre,e.archivo_mime,e.archivo_bytes
          FROM despacho_evidencias e WHERE e.id_seguimiento IN (?) ORDER BY e.id_evidencia`, [filas.map(f => n(f.id_seguimiento))]) : [[]];
        const eventos = filas.map(f => eventoPublico(f, evidencias.filter(e => n(e.id_seguimiento) === n(f.id_seguimiento))));
        return { despacho, eventos, lineas };
      });
      // Dirección del colegio: solo se muestra si la API de Contratos la entrega; no se guarda ni bloquea.
      let direccion = null;
      if (despacho.id_contrato_api != null) {
        try { direccion = await consultarDireccion(n(despacho.id_contrato_api)); } catch { direccion = null; }
      }
      return construirSeguimiento(despacho, eventos, lineas, typeof direccion === 'string' && direccion.trim() ? direccion.trim() : null);
    },

    // Registra un acontecimiento con sus evidencias. Los archivos se escriben antes de la transacción y se
    // eliminan si no se confirma (error, rechazo o reintento repetido). Bloqueo: despacho → acontecimientos.
    async registrar(idContrato, datos, archivos = [], usuario = null) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      const idUsuario = Number(usuario?.id_usuario);
      if (!idValido(idUsuario)) throw fail('Sesión no válida o vencida.', 401);
      const evento = normalizarEvento(datos, archivos);
      const sesion = typeof usuario?.username === 'string' ? usuario.username.trim().slice(0, MAX_RESPONSABLE) : '';
      const responsable = evento.responsable || sesion;
      if (!responsable) throw fail('Indica el responsable de la operación.');
      const errorFecha = validarFechaEvento(evento.fecha_evento, { ahora: reloj() });
      if (errorFecha) throw fail(errorFecha);

      const claves = [];
      let guardado = false;
      try {
        for (const evidencia of evento.evidencias) claves.push(await almacen.almacenar(evidencia.buffer, evidencia.meta));
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          const despacho = await despachoDeContrato(conn, idContrato, true);
          if (despacho.estado !== 'Confirmado') {
            throw fail(`El despacho ${despacho.codigo} está en estado ${despacho.estado}; el seguimiento solo aplica a despachos confirmados.`, 409);
          }
          const idDespacho = n(despacho.id_despacho);
          const [eventos] = await conn.query(`/* seguimiento:bloquear_eventos */
            SELECT id_seguimiento,tipo,fecha_evento FROM despacho_seguimientos WHERE id_despacho=?
            ORDER BY id_seguimiento FOR UPDATE`, [idDespacho]);

          const [[previo]] = await conn.query(`/* seguimiento:buscar_clave */
            SELECT id_seguimiento,id_despacho,tipo,fecha_evento,responsable,receptor_nombre,receptor_cargo,receptor_documento,
              conformidad,observaciones FROM despacho_seguimientos WHERE clave_operacion=?`, [evento.clave_operacion]);
          if (previo) {
            const [huellas] = await conn.query(`/* seguimiento:huellas_clave */
              SELECT archivo_sha256 FROM despacho_evidencias WHERE id_seguimiento=?`, [n(previo.id_seguimiento)]);
            if (!mismoEvento(previo, idDespacho, evento, responsable, huellas.map(h => h.archivo_sha256))) {
              throw fail('La clave de operación ya se utilizó con un contenido diferente. Actualiza la vista y registra el acontecimiento nuevamente.', 409);
            }
            await conn.commit();
            return { repetida: true, id_seguimiento: n(previo.id_seguimiento), tipo: previo.tipo, estado: estadoSeguimiento(eventos),
              evidencias: huellas.length, mensaje: `La ${minuscula(previo.tipo)} ya estaba registrada; no se duplicó.` };
          }

          if (eventos.some(e => e.tipo === evento.tipo)) {
            throw fail(`La ${minuscula(evento.tipo)} ya fue registrada para el despacho ${despacho.codigo}; el historial no se puede modificar.`, 409);
          }
          const siguiente = siguienteEvento(eventos);
          if (siguiente !== evento.tipo) {
            throw fail(`Primero registra la ${minuscula(siguiente)}. El orden es salida del almacén, llegada al colegio y recepción.`, 409);
          }
          const anterior = eventos.at(-1) || null;
          const errorOrden = validarFechaEvento(evento.fecha_evento, { fechaDespacho: despacho.fecha_despacho,
            fechaAnterior: anterior?.fecha_evento ?? null, tipoAnterior: anterior?.tipo ?? null, ahora: reloj() });
          if (errorOrden) throw fail(errorOrden);

          const [insertado] = await conn.query(`/* seguimiento:insertar_evento */
            INSERT INTO despacho_seguimientos (id_despacho,tipo,fecha_evento,fecha_registro,id_usuario,responsable,
              receptor_nombre,receptor_cargo,receptor_documento,conformidad,observaciones,clave_operacion)
            VALUES (?,?,?,${AHORA_LIMA},?,?,?,?,?,?,?,?)`,
          [idDespacho, evento.tipo, evento.fecha_evento, idUsuario, responsable, evento.receptor_nombre, evento.receptor_cargo,
            evento.receptor_documento, evento.conformidad, evento.observaciones, evento.clave_operacion]);
          const idSeguimiento = n(insertado.insertId);
          for (const [i, evidencia] of evento.evidencias.entries()) {
            await conn.query(`/* seguimiento:insertar_evidencia */
              INSERT INTO despacho_evidencias (id_seguimiento,archivo_clave,archivo_nombre,archivo_mime,archivo_bytes,archivo_sha256,
                fecha_registro,id_usuario)
              VALUES (?,?,?,?,?,?,${AHORA_LIMA},?)`,
            [idSeguimiento, claves[i], evidencia.meta.nombre, evidencia.meta.tipo, evidencia.meta.bytes, evidencia.meta.sha, idUsuario]);
          }
          // El documento del receptor no se copia a la auditoría; queda solo en despacho_seguimientos.
          await registrarAuditoria(conn, { entidad: 'seguimiento', id_entidad: idSeguimiento,
            descripcion: `${etiqueta(evento.tipo)} registrada para el despacho ${despacho.codigo}.`,
            antes: { estado: estadoSeguimiento(eventos) },
            despues: { estado: estadoSeguimiento([...eventos, { tipo: evento.tipo }]), tipo: evento.tipo, fecha_evento: evento.fecha_evento,
              responsable, receptor_nombre: evento.receptor_nombre ?? null, receptor_cargo: evento.receptor_cargo ?? null,
              conformidad: evento.conformidad ?? null, observaciones: evento.observaciones ?? null,
              evidencias: evento.evidencias.map(e => ({ nombre: e.meta.nombre, tipo: e.meta.tipo, bytes: e.meta.bytes })) } });
          await conn.commit();
          guardado = true;
          const cantidad = evento.evidencias.length;
          return { repetida: false, id_seguimiento: idSeguimiento, tipo: evento.tipo,
            estado: estadoSeguimiento([...eventos, { tipo: evento.tipo }]), evidencias: cantidad,
            mensaje: `${etiqueta(evento.tipo)} registrada${cantidad ? ` con ${cantidad} ${cantidad === 1 ? 'evidencia' : 'evidencias'}` : ''}.` };
        } catch (error) {
          await conn.rollback();
          if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) {
            throw fail('Otra operación está registrando el seguimiento de este despacho. Actualiza la vista e inténtalo nuevamente.', 409);
          }
          if (error.code === 'ER_DUP_ENTRY') {
            throw fail('El acontecimiento ya fue registrado por otra operación. Actualiza la vista.', 409);
          }
          throw error;
        } finally { conn.release(); }
      } finally {
        if (!guardado) await Promise.all(claves.map(clave => almacen.borrar(clave).catch(() => {})));
      }
    },

    async obtenerEvidencia(idEvidencia) {
      if (!idValido(idEvidencia)) throw fail('Evidencia inválida.');
      const [[fila]] = await pool.query(`/* seguimiento:evidencia */
        SELECT id_evidencia,archivo_clave,archivo_nombre,archivo_mime FROM despacho_evidencias WHERE id_evidencia=?`, [idEvidencia]);
      if (!fila) throw fail('La evidencia no existe.', 404);
      return { nombre: fila.archivo_nombre, mime: fila.archivo_mime, ruta: await almacen.comprobar(fila.archivo_clave) };
    },
  };
}

export const seguimientoService = createSeguimientoService();
