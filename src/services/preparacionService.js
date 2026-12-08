import { pool as poolPredeterminado } from '../config/db.js';
import { catalogoModelosSql } from './catalogoCompraService.js';
import { cargarAvance } from './distribucionService.js';
import {
  ESTADOS_PREPARACION, disponibleParaDespacho, estadoLineaPreparacion, estadoPreparacion,
  lineasSinCobertura, pendientePreparacion, porcentajePreparacion,
} from '../../public/js/shared/preparacionCalculos.js';
import { ESTADOS_DESPACHO_BLOQUEANTE } from '../../public/js/shared/despachoCalculos.js';
import { registrarAuditoria } from './auditoriaService.js';

// Preparación (armado) por contrato: registra avances progresivos sobre las unidades que Distribución
// ya clasificó hacia cada línea contractual (id_detalle_contrato), extras incluidas.
// - Historial inmutable: solo INSERT en preparacion_avances y preparacion_detalles.
// - preparaciones.estado no es fuente de verdad: el estado se calcula en cada consulta.
// - Nunca escribe en movimientos_inventario ni modifica stock: la salida del Kardex es del despacho.
// - No crea ni modifica despachos.

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const MAX_ENTERO = 2147483647;
const MAX_LINEAS = 100;
const MAX_OBSERVACION = 255;
const CLAVE_OPERACION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Un despacho pendiente o confirmado congela la preparación del contrato; uno cancelado no.
export { ESTADOS_DESPACHO_BLOQUEANTE };

const n = value => Number(value) || 0;
const idValido = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_ENTERO;
const total = (filas, campo) => filas.reduce((suma, fila) => suma + n(fila[campo]), 0);
const unidades = cantidad => `${cantidad} ${cantidad === 1 ? 'unidad' : 'unidades'}`;

// Valida la entrada antes de abrir la transacción. Cada línea indica lo preparado que vio el usuario
// (cantidad_actual) y el total que desea alcanzar (cantidad_objetivo).
export function normalizarAvance(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('La solicitud no es válida.');
  const clave = typeof body.clave_operacion === 'string' ? body.clave_operacion.trim().toLowerCase() : '';
  if (!CLAVE_OPERACION.test(clave)) throw fail('La clave de operación no es válida.');
  const { lineas } = body;
  if (!Array.isArray(lineas) || !lineas.length || lineas.length > MAX_LINEAS) {
    throw fail(`Indica entre 1 y ${MAX_LINEAS} modelos para preparar.`);
  }
  const nota = body.observaciones;
  if (nota != null && typeof nota !== 'string') throw fail('La observación no es válida.');
  const observaciones = nota?.trim() || null;
  if (observaciones && observaciones.length > MAX_OBSERVACION) throw fail(`La observación admite hasta ${MAX_OBSERVACION} caracteres.`);
  const vistos = new Set();
  return {
    clave_operacion: clave,
    observaciones,
    lineas: lineas.map((linea) => {
      const { id_detalle_contrato, cantidad_actual, cantidad_objetivo } = linea ?? {};
      if (!idValido(id_detalle_contrato)) throw fail('Selecciona modelos válidos del contrato.');
      if (!Number.isSafeInteger(cantidad_actual) || cantidad_actual < 0
        || !Number.isSafeInteger(cantidad_objetivo) || cantidad_objetivo > MAX_ENTERO) {
        throw fail('Las cantidades deben ser números enteros.');
      }
      if (cantidad_objetivo < cantidad_actual) throw fail('La cantidad objetivo no puede ser menor que la ya preparada.');
      if (cantidad_objetivo === cantidad_actual) throw fail('La cantidad a preparar debe ser un entero mayor que cero.');
      if (vistos.has(id_detalle_contrato)) throw fail('Hay modelos repetidos en el avance.');
      vistos.add(id_detalle_contrato);
      return { id_detalle_contrato, cantidad_actual, cantidad_objetivo, cantidad: cantidad_objetivo - cantidad_actual };
    }),
  };
}

// Reglas de negocio de una operación sobre datos recalculados dentro de la transacción.
// lineas: líneas del avance de distribución del contrato; preparadas: Map id_detalle_contrato → preparado.
export function planificarAvance({ solicitud, lineas, preparadas, despacho = null }) {
  if (despacho && ESTADOS_DESPACHO_BLOQUEANTE.includes(despacho.estado)) {
    throw fail(`El contrato ya tiene un despacho ${String(despacho.estado).toLowerCase()}; no admite nuevos avances de preparación.`, 409);
  }
  if (!lineas.length || total(lineas, 'cantidad_distribuida') === 0) {
    throw fail('El contrato aún no tiene unidades distribuidas para preparar.', 409);
  }
  const porId = new Map(lineas.map(linea => [n(linea.id_detalle_contrato), linea]));
  return solicitud.lineas.map((item) => {
    const linea = porId.get(item.id_detalle_contrato);
    if (!linea) throw fail('Uno de los modelos indicados no pertenece a este contrato.');
    const distribuida = n(linea.cantidad_distribuida);
    const preparada = preparadas.get(item.id_detalle_contrato) || 0;
    if (!distribuida) throw fail(`${linea.modelo} aún no tiene unidades distribuidas.`, 409);
    if (preparada >= distribuida) throw fail(`${linea.modelo} ya tiene preparadas todas sus unidades distribuidas.`, 409);
    if (item.cantidad_actual !== preparada) {
      throw fail(`El avance de ${linea.modelo} cambió: ahora tiene ${unidades(preparada)} preparadas. Actualiza la vista e inténtalo nuevamente.`, 409);
    }
    if (item.cantidad_objetivo > distribuida) {
      throw fail(`${linea.modelo}: solo puedes preparar ${unidades(distribuida - preparada)} más; lo preparado no puede superar lo distribuido (${distribuida}).`);
    }
    return { id_detalle_contrato: item.id_detalle_contrato, modelo: linea.modelo, cantidad: item.cantidad };
  });
}

// Un reintento con la misma clave es idempotente solo si describe exactamente la misma operación.
export function mismaOperacion({ solicitud, idContrato, previo, lineasPrevias }) {
  if (n(previo.id_contrato) !== idContrato || (previo.observaciones ?? null) !== solicitud.observaciones) return false;
  if (lineasPrevias.length !== solicitud.lineas.length) return false;
  const previas = new Map(lineasPrevias.map(fila => [n(fila.id_detalle_contrato), n(fila.cantidad_preparada)]));
  return solicitud.lineas.every(item => previas.get(item.id_detalle_contrato) === item.cantidad);
}

// Historial agrupado por operación (avance), del más reciente al más antiguo.
export function agruparHistorial(filas) {
  const avances = new Map();
  for (const fila of filas) {
    const id = n(fila.id_avance);
    if (!avances.has(id)) {
      avances.set(id, { id_avance: id, fecha_registro: fila.fecha_registro, observaciones: fila.observaciones ?? null,
        cantidad_total: 0, lineas: [] });
    }
    const avance = avances.get(id);
    avance.lineas.push({ id_detalle_contrato: n(fila.id_detalle_contrato), modelo: fila.modelo, cantidad: n(fila.cantidad_preparada) });
    avance.cantidad_total += n(fila.cantidad_preparada);
  }
  return [...avances.values()];
}

// Vista de preparación de un contrato a partir de su avance de distribución (cargarAvance).
export function construirPreparacion(contrato, preparadas = new Map(), despacho = null, historial = []) {
  const sinCobertura = lineasSinCobertura(contrato.lineas);
  const modelosSinCobertura = new Set(sinCobertura.map(f => n(contrato.lineas.find(l => n(l.id_detalle_contrato) === n(f.id_detalle_contrato))?.id_modelo)));
  const lineas = contrato.lineas.map((linea) => {
    const base = { cantidad_distribuida: n(linea.cantidad_distribuida), cantidad_preparada: preparadas.get(n(linea.id_detalle_contrato)) || 0 };
    const estado = estadoLineaPreparacion({ ...base, cantidad_pendiente_distribucion: n(linea.cantidad_pendiente),
      sin_cobertura: modelosSinCobertura.has(n(linea.id_modelo)) });
    return {
      id_detalle_contrato: n(linea.id_detalle_contrato), id_modelo: n(linea.id_modelo), modelo: linea.modelo,
      presentacion: linea.presentacion ?? null, categoria: linea.categoria ?? null, version_vigente: Boolean(linea.version_vigente),
      cantidad_requerida: n(linea.cantidad_requerida), cantidad_extra: n(linea.cantidad_extra), cantidad_asignada: n(linea.cantidad_asignada),
      ...base, cantidad_pendiente: pendientePreparacion(base), porcentaje_avance: porcentajePreparacion(base),
      estado, estado_distribucion: linea.estado, cantidad_pendiente_distribucion: n(linea.cantidad_pendiente),
    };
  });
  const resumen = {
    cantidad_asignada: total(lineas, 'cantidad_asignada'), cantidad_extra: total(lineas, 'cantidad_extra'),
    cantidad_distribuida: total(lineas, 'cantidad_distribuida'), cantidad_preparada: total(lineas, 'cantidad_preparada'),
    cantidad_pendiente: total(lineas, 'cantidad_pendiente'),
  };
  const despachoBloqueante = Boolean(despacho && ESTADOS_DESPACHO_BLOQUEANTE.includes(despacho.estado));
  const condiciones = { ...resumen, distribucion_completa: Boolean(contrato.distribucion_completa),
    requerimiento_cubierto: sinCobertura.length === 0, despacho_bloqueante: despachoBloqueante };
  const pendienteDistribucion = n(contrato.cantidad_pendiente);
  // Motivos por los que el contrato todavía no puede pasar a Despacho.
  const motivos = [];
  if (!resumen.cantidad_distribuida) motivos.push('El contrato aún no tiene unidades distribuidas.');
  if (pendienteDistribucion) motivos.push(`Faltan distribuir ${unidades(pendienteDistribucion)} asignadas al contrato.`);
  if (sinCobertura.length) {
    motivos.push(`${sinCobertura.length === 1 ? '1 modelo aún no tiene' : `${sinCobertura.length} modelos aún no tienen`} compra o asignación que cubra lo requerido.`);
  }
  if (resumen.cantidad_pendiente) motivos.push(`Faltan preparar ${unidades(resumen.cantidad_pendiente)} distribuidas.`);
  if (despachoBloqueante) motivos.push(`El contrato ya tiene un despacho ${String(despacho.estado).toLowerCase()}.`);
  const alertas = lineas.filter(l => l.cantidad_preparada > l.cantidad_distribuida)
    .map(l => `${l.modelo}: hay ${l.cantidad_preparada} unidades preparadas y solo ${l.cantidad_distribuida} distribuidas.`);
  return {
    id_contrato: n(contrato.id_contrato), id_contrato_api: contrato.id_contrato_api ?? null, colegio: contrato.colegio,
    fecha_entrega: contrato.fecha_entrega ?? null, cantidad_modelos: new Set(lineas.map(l => l.id_modelo)).size,
    ...resumen,
    porcentaje_avance: porcentajePreparacion({ cantidad_distribuida: resumen.cantidad_distribuida,
      cantidad_preparada: resumen.cantidad_distribuida - resumen.cantidad_pendiente }),
    distribucion_completa: condiciones.distribucion_completa, estado_distribucion: contrato.estado,
    cantidad_pendiente_distribucion: pendienteDistribucion,
    requerimiento_cubierto: condiciones.requerimiento_cubierto, lineas_sin_compra: sinCobertura,
    despacho: despacho ? { estado: despacho.estado } : null,
    estado: estadoPreparacion(condiciones), disponible_para_despacho: disponibleParaDespacho(condiciones),
    motivos, alertas, lineas, historial,
  };
}

// Exportada para Despacho: misma suma de lo preparado por línea contractual.
export async function cargarPreparadas(conn, idContrato = null) {
  const [filas] = await conn.query(`/* preparacion:preparadas */
    SELECT pd.id_detalle_contrato,SUM(pd.cantidad_preparada) AS cantidad_preparada
    FROM preparacion_detalles pd JOIN preparaciones p ON p.id_preparacion=pd.id_preparacion
    ${idContrato == null ? '' : 'WHERE p.id_contrato=?'}
    GROUP BY pd.id_detalle_contrato`, idContrato == null ? [] : [idContrato]);
  return new Map(filas.map(fila => [n(fila.id_detalle_contrato), n(fila.cantidad_preparada)]));
}

async function cargarDespachos(conn, idContrato = null) {
  const [filas] = await conn.query(`/* preparacion:despachos */
    SELECT id_contrato,estado FROM despachos WHERE estado IN (?) ${idContrato == null ? '' : 'AND id_contrato=?'}`,
  idContrato == null ? [ESTADOS_DESPACHO_BLOQUEANTE] : [ESTADOS_DESPACHO_BLOQUEANTE, idContrato]);
  return new Map(filas.map(fila => [n(fila.id_contrato), { estado: fila.estado }]));
}

async function cargarHistorial(conn, idContrato) {
  const [filas] = await conn.query(`/* preparacion:historial */
    SELECT a.id_avance,a.fecha_registro,a.observaciones,pd.id_detalle_contrato,pd.cantidad_preparada,m.nombre AS modelo
    FROM preparacion_avances a
    JOIN preparaciones p ON p.id_preparacion=a.id_preparacion
    JOIN preparacion_detalles pd ON pd.id_avance=a.id_avance
    JOIN contrato_detalles cd ON cd.id_detalle_contrato=pd.id_detalle_contrato
    JOIN ${catalogoModelosSql} m ON m.id_modelo=cd.id_modelo
    WHERE p.id_contrato=?
    ORDER BY a.fecha_registro DESC,a.id_avance DESC,pd.id_preparacion_detalle`, [idContrato]);
  return agruparHistorial(filas);
}

export function createPreparacionService({ pool = poolPredeterminado } = {}) {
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

  return {
    async listarContratos({ estado = null } = {}) {
      if (estado != null && !ESTADOS_PREPARACION.includes(estado)) throw fail('Estado de preparación no válido.');
      const contratos = await lectura(async (conn) => {
        const avance = await cargarAvance(conn);
        const preparadas = await cargarPreparadas(conn);
        const despachos = await cargarDespachos(conn);
        return avance.map((contrato) => {
          const { lineas, motivos, alertas, historial, lineas_sin_compra: sinCompra, ...resumen } = construirPreparacion(
            contrato, preparadas, despachos.get(n(contrato.id_contrato)) || null);
          return { ...resumen, cantidad_lineas: lineas.length, cantidad_modelos_sin_compra: sinCompra.length };
        });
      });
      return estado ? contratos.filter(contrato => contrato.estado === estado) : contratos;
    },

    async obtenerContrato(idContrato) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      return lectura(async (conn) => {
        const [contrato] = await cargarAvance(conn, idContrato);
        if (!contrato) throw fail('Contrato no encontrado en los registros de ISHUME.', 404);
        const preparadas = await cargarPreparadas(conn, idContrato);
        const despacho = (await cargarDespachos(conn, idContrato)).get(idContrato) || null;
        return construirPreparacion(contrato, preparadas, despacho, await cargarHistorial(conn, idContrato));
      });
    },

    // Bloqueos en orden fijo: contrato → preparación → detalles de preparación.
    // El bloqueo del contrato serializa todos los avances del mismo contrato.
    // Lo distribuido se lee sin bloqueo: solo puede crecer, así que una lectura previa es conservadora
    // y no compite con los bloqueos de Distribución.
    async registrarAvance(idContrato, body) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      const solicitud = normalizarAvance(body);
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [[contrato]] = await conn.query(`/* preparacion:bloquear_contrato */
          SELECT id_contrato FROM contratos_referencia WHERE id_contrato=? FOR UPDATE`, [idContrato]);
        if (!contrato) throw fail('Contrato no encontrado en los registros de ISHUME.', 404);

        const [[existente]] = await conn.query(`/* preparacion:bloquear_preparacion */
          SELECT id_preparacion FROM preparaciones WHERE id_contrato=? FOR UPDATE`, [idContrato]);
        let idPreparacion = existente ? n(existente.id_preparacion) : null;
        if (!idPreparacion) {
          // estado solo informativo; nunca se usa para calcular el avance.
          const [creada] = await conn.query(`/* preparacion:crear_preparacion */
            INSERT INTO preparaciones (id_contrato,fecha_inicio,estado)
            VALUES (?,CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'),'En proceso')`, [idContrato]);
          idPreparacion = n(creada.insertId);
        }

        const [[previo]] = await conn.query(`/* preparacion:buscar_clave */
          SELECT a.id_avance,a.observaciones,p.id_contrato FROM preparacion_avances a
          JOIN preparaciones p ON p.id_preparacion=a.id_preparacion
          WHERE a.clave_operacion=?`, [solicitud.clave_operacion]);
        if (previo) {
          const [lineasPrevias] = await conn.query(`/* preparacion:lineas_clave */
            SELECT id_detalle_contrato,cantidad_preparada FROM preparacion_detalles WHERE id_avance=?`, [previo.id_avance]);
          if (!mismaOperacion({ solicitud, idContrato, previo, lineasPrevias })) {
            throw fail('La clave de operación ya se utilizó con un contenido diferente. Actualiza la vista y registra el avance nuevamente.', 409);
          }
          await conn.commit();
          return { repetida: true, id_avance: n(previo.id_avance), cantidad_total: total(lineasPrevias, 'cantidad_preparada'),
            mensaje: 'Este avance ya estaba registrado; no se duplicó.' };
        }

        const [detalles] = await conn.query(`/* preparacion:bloquear_detalles */
          SELECT id_preparacion_detalle,id_detalle_contrato,cantidad_preparada FROM preparacion_detalles
          WHERE id_preparacion=? ORDER BY id_preparacion_detalle FOR UPDATE`, [idPreparacion]);
        const preparadas = new Map();
        for (const fila of detalles) {
          preparadas.set(n(fila.id_detalle_contrato), (preparadas.get(n(fila.id_detalle_contrato)) || 0) + n(fila.cantidad_preparada));
        }
        const [avance] = await cargarAvance(conn, idContrato);
        const despacho = (await cargarDespachos(conn, idContrato)).get(idContrato) || null;
        const items = planificarAvance({ solicitud, lineas: avance?.lineas || [], preparadas, despacho });

        const [insertado] = await conn.query(`/* preparacion:insertar_avance */
          INSERT INTO preparacion_avances (id_preparacion,clave_operacion,fecha_registro,observaciones)
          VALUES (?,?,CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'),?)`,
        [idPreparacion, solicitud.clave_operacion, solicitud.observaciones]);
        const idAvance = n(insertado.insertId);
        for (const item of items) {
          // Misma fecha que la operación: el detalle la copia de su avance.
          await conn.query(`/* preparacion:insertar_detalle */
            INSERT INTO preparacion_detalles (id_preparacion,id_avance,id_detalle_contrato,cantidad_preparada,fecha_registro)
            SELECT ?,a.id_avance,?,?,a.fecha_registro FROM preparacion_avances a WHERE a.id_avance=?`,
          [idPreparacion, item.id_detalle_contrato, item.cantidad, idAvance]);
        }
        await registrarAuditoria(conn, () => {
          const unidadesAvance = total(items, 'cantidad');
          return { id_entidad: idContrato, descripcion: `Avance ${idAvance} registrado: ${unidades(unidadesAvance)} ${unidadesAvance === 1 ? 'preparada' : 'preparadas'}.`,
            antes: { preparadas_por_linea: Object.fromEntries(items.map(item => [item.id_detalle_contrato, preparadas.get(n(item.id_detalle_contrato)) || 0])) },
            despues: { id_avance: idAvance, observaciones: solicitud.observaciones ?? null,
              lineas: items.map(item => ({ id_detalle_contrato: item.id_detalle_contrato, cantidad: item.cantidad })) } };
        });
        await conn.commit();
        const cantidadTotal = total(items, 'cantidad');
        return { repetida: false, id_avance: idAvance, cantidad_total: cantidadTotal, lineas: items,
          mensaje: `Avance registrado: ${unidades(cantidadTotal)} ${cantidadTotal === 1 ? 'preparada' : 'preparadas'}.` };
      } catch (error) {
        await conn.rollback();
        if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) {
          throw fail('Otra operación está registrando avances en este contrato. Actualiza la vista e inténtalo nuevamente.', 409);
        }
        if (error.code === 'ER_DUP_ENTRY') {
          throw fail('La clave de operación ya fue utilizada. Actualiza la vista y registra el avance nuevamente.', 409);
        }
        throw error;
      } finally { conn.release(); }
    },
  };
}

export const preparacionService = createPreparacionService();
