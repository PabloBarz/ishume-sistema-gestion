import { pool as poolPredeterminado } from '../config/db.js';
import { MODULOS_AUDITORIA, ACCIONES_AUDITORIA, RESULTADOS_AUDITORIA } from '../../public/js/shared/auditoriaCatalogo.js';

// Consulta de la auditoría (solo lectura). No existe ninguna operación de modificación ni de
// eliminación de eventos: la tabla es de solo inserción y lo refuerzan sus triggers.

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
export const TAMANIOS_PAGINA_AUDITORIA = Object.freeze([20, 50, 100]);

const COLUMNAS_LISTA = `a.id_evento, a.fecha_evento, a.id_usuario, a.modulo, a.accion,
  a.entidad, a.id_entidad, a.resultado, a.codigo_http, a.descripcion,
  u.username, p.nombres, p.apellidos`;
const ORIGEN = `FROM auditoria_eventos AS a
  LEFT JOIN usuarios AS u ON u.id_usuario = a.id_usuario
  LEFT JOIN personas AS p ON p.id_persona = u.id_persona`;

function fechaValida(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const fecha = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(fecha.valueOf()) && fecha.toISOString().slice(0, 10) === valor;
}

const enteroPositivo = valor => typeof valor === 'string' && /^\d{1,15}$/.test(valor)
  && Number.isSafeInteger(Number(valor)) && Number(valor) > 0;

const textoOpcional = valor => (typeof valor === 'string' ? valor.trim() : '');

// Valida los filtros de la consulta (parámetros de URL). Devuelve valores normalizados o lanza 400.
export function validarFiltrosAuditoria(query = {}) {
  const usuario = textoOpcional(query.usuario);
  const idUsuario = textoOpcional(query.id_usuario);
  const modulo = textoOpcional(query.modulo);
  const accion = textoOpcional(query.accion);
  const resultado = textoOpcional(query.resultado);
  const desde = textoOpcional(query.desde);
  const hasta = textoOpcional(query.hasta);
  const entidad = textoOpcional(query.id_entidad);
  const pagina = textoOpcional(query.pagina) || '1';
  const limite = textoOpcional(query.limite) || String(TAMANIOS_PAGINA_AUDITORIA[0]);

  if (usuario.length > 60) throw fail('La búsqueda de usuario admite hasta 60 caracteres.');
  if (idUsuario && !enteroPositivo(idUsuario)) throw fail('El usuario seleccionado no es válido.');
  if (modulo && !Object.hasOwn(MODULOS_AUDITORIA, modulo)) throw fail('El módulo seleccionado no es válido.');
  if (accion && !Object.hasOwn(ACCIONES_AUDITORIA, accion)) throw fail('El tipo de acción seleccionado no es válido.');
  if (resultado && !RESULTADOS_AUDITORIA.includes(resultado)) throw fail('El resultado seleccionado no es válido.');
  if (desde && !fechaValida(desde)) throw fail('La fecha inicial debe tener formato AAAA-MM-DD y ser válida.');
  if (hasta && !fechaValida(hasta)) throw fail('La fecha final debe tener formato AAAA-MM-DD y ser válida.');
  if (desde && hasta && desde > hasta) throw fail('La fecha inicial no puede ser posterior a la fecha final.');
  if (entidad.length > 64) throw fail('El identificador del registro admite hasta 64 caracteres.');
  if (!enteroPositivo(pagina)) throw fail('La página debe ser un entero mayor que cero.');
  if (!TAMANIOS_PAGINA_AUDITORIA.includes(Number(limite)) || !/^\d+$/.test(limite)) {
    throw fail(`El tamaño de página debe ser ${TAMANIOS_PAGINA_AUDITORIA.join(', ')}.`);
  }
  const numeroPagina = Number(pagina);
  const numeroLimite = Number(limite);
  if (!Number.isSafeInteger((numeroPagina - 1) * numeroLimite)) throw fail('La página solicitada excede el rango permitido.');
  return {
    usuario, idUsuario: idUsuario ? Number(idUsuario) : null, modulo, accion, resultado, desde, hasta,
    idEntidad: entidad, pagina: numeroPagina, limite: numeroLimite,
  };
}

const escaparLike = texto => texto.replace(/[=%_]/g, caracter => `=${caracter}`);

// Condiciones parametrizadas: nunca se interpola texto del usuario en el SQL.
export function condicionesAuditoria(filtros) {
  const condiciones = [];
  const parametros = [];
  if (filtros.idUsuario) { condiciones.push('a.id_usuario = ?'); parametros.push(filtros.idUsuario); }
  if (filtros.usuario) {
    const patron = `%${escaparLike(filtros.usuario)}%`;
    condiciones.push(`(u.username LIKE ? ESCAPE '=' OR CONCAT_WS(' ', p.nombres, p.apellidos) LIKE ? ESCAPE '=')`);
    parametros.push(patron, patron);
  }
  if (filtros.modulo) { condiciones.push('a.modulo = ?'); parametros.push(filtros.modulo); }
  if (filtros.accion) { condiciones.push('a.accion = ?'); parametros.push(filtros.accion); }
  if (filtros.resultado) { condiciones.push('a.resultado = ?'); parametros.push(filtros.resultado); }
  // Fechas de Lima (la sesión de MySQL usa -05:00): [desde 00:00, hasta + 1 día).
  if (filtros.desde) { condiciones.push('a.fecha_evento >= ?'); parametros.push(`${filtros.desde} 00:00:00`); }
  if (filtros.hasta) { condiciones.push('a.fecha_evento < DATE_ADD(?, INTERVAL 1 DAY)'); parametros.push(`${filtros.hasta} 00:00:00`); }
  if (filtros.idEntidad) { condiciones.push('a.id_entidad = ?'); parametros.push(filtros.idEntidad); }
  return { where: condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '', parametros };
}

const nombreCompleto = fila => [fila.nombres, fila.apellidos].filter(Boolean).join(' ') || null;

function usuarioDe(fila) {
  if (!fila.id_usuario) return null;
  return { id_usuario: Number(fila.id_usuario), username: fila.username ?? null, nombre: nombreCompleto(fila) };
}

function resumen(fila) {
  return {
    id_evento: Number(fila.id_evento),
    fecha_evento: fila.fecha_evento,
    usuario: usuarioDe(fila),
    modulo: fila.modulo,
    accion: fila.accion,
    entidad: fila.entidad ?? null,
    id_entidad: fila.id_entidad ?? null,
    resultado: fila.resultado,
    codigo_http: fila.codigo_http === null || fila.codigo_http === undefined ? null : Number(fila.codigo_http),
    descripcion: fila.descripcion ?? null,
  };
}

// mysql2 devuelve JSON ya interpretado; MariaDB lo entrega como texto.
function json(valor) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor !== 'string') return valor;
  try { return JSON.parse(valor); } catch { return null; }
}

export function createAuditoriaConsultaService({ pool = poolPredeterminado } = {}) {
  async function lectura(accion) {
    const conn = await pool.getConnection();
    try {
      await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const data = await accion(conn);
      await conn.commit();
      return data;
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    } finally {
      conn.release();
    }
  }

  return Object.freeze({
    async listar(query) {
      const filtros = validarFiltrosAuditoria(query);
      const { where, parametros } = condicionesAuditoria(filtros);
      return lectura(async conn => {
        const [[conteo]] = await conn.query(`SELECT /* auditoria:contar */ COUNT(*) AS total ${ORIGEN} ${where}`, parametros);
        const total = Number(conteo?.total || 0);
        const [filas] = await conn.query(
          `SELECT /* auditoria:listar */ ${COLUMNAS_LISTA} ${ORIGEN} ${where}
           ORDER BY a.fecha_evento DESC, a.id_evento DESC LIMIT ? OFFSET ?`,
          [...parametros, filtros.limite, (filtros.pagina - 1) * filtros.limite],
        );
        return {
          eventos: filas.map(resumen),
          paginacion: {
            pagina: filtros.pagina, limite: filtros.limite,
            total_registros: total, total_paginas: Math.ceil(total / filtros.limite),
          },
        };
      });
    },

    async obtener(idTexto) {
      const texto = String(idTexto ?? '');
      if (!enteroPositivo(texto)) throw fail('Evento de auditoría inválido.');
      const [filas] = await pool.query(
        `SELECT /* auditoria:detalle */ ${COLUMNAS_LISTA}, a.id_sesion, a.datos_anteriores, a.datos_nuevos,
                a.metodo_http, a.ruta, a.ip, a.agente_usuario
         ${ORIGEN} WHERE a.id_evento = ? LIMIT 1`,
        [Number(texto)],
      );
      const fila = filas[0];
      if (!fila) throw fail('El evento de auditoría no existe.', 404);
      return {
        ...resumen(fila),
        id_sesion: fila.id_sesion === null || fila.id_sesion === undefined ? null : Number(fila.id_sesion),
        datos_anteriores: json(fila.datos_anteriores),
        datos_nuevos: json(fila.datos_nuevos),
        metodo_http: fila.metodo_http ?? null,
        ruta: fila.ruta ?? null,
        ip: fila.ip ?? null,
        agente_usuario: fila.agente_usuario ?? null,
      };
    },

    // Usuarios para el filtro: todos los registrados (activos o no), sin datos sensibles.
    async catalogos() {
      const [usuarios] = await pool.query(
        `SELECT /* auditoria:usuarios */ u.id_usuario, u.username, p.nombres, p.apellidos, u.estado
         FROM usuarios AS u JOIN personas AS p ON p.id_persona = u.id_persona
         ORDER BY u.username`,
      );
      return {
        modulos: Object.entries(MODULOS_AUDITORIA).map(([codigo, nombre]) => ({ codigo, nombre })),
        acciones: Object.entries(ACCIONES_AUDITORIA).map(([codigo, nombre]) => ({ codigo, nombre })),
        resultados: [...RESULTADOS_AUDITORIA],
        usuarios: usuarios.map(fila => ({
          id_usuario: Number(fila.id_usuario), username: fila.username, nombre: nombreCompleto(fila),
          activo: Number(fila.estado) === 1,
        })),
      };
    },
  });
}

export const auditoriaConsultaService = createAuditoriaConsultaService();
