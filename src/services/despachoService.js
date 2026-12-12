import { pool as poolPredeterminado } from '../config/db.js';
import { catalogoModelosSql } from './catalogoCompraService.js';
import { cargarAvance } from './distribucionService.js';
import { construirPreparacion, cargarPreparadas } from './preparacionService.js';
import { saldosPorModelo } from './kardexService.js';
import { registrarAuditoria } from './auditoriaService.js';
import {
  ESTADOS_DESPACHO, MAX_LINEAS_DESPACHO, codigoDespacho, estadoDespacho, lineasADespachar, mismasLineas, unidadesPorModelo,
} from '../../public/js/shared/despachoCalculos.js';

// Despacho: un único despacho completo por contrato, registrado directamente como Confirmado.
// En una sola transacción inserta despachos, despacho_detalles y la salida de Kardex de cada línea.
// - La disponibilidad se calcula con Preparación (construirPreparacion), sin duplicar reglas.
// - uq_despacho_contrato y uq_mi_despacho_detalle impiden despachos y salidas duplicadas.
// - El despacho confirmado es inmutable: no hay UPDATE ni DELETE sobre despachos ni movimientos.

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const MAX_ENTERO = 2147483647;
const MAX_OBSERVACION = 255;
const MAX_RESPONSABLE = 120;
const AHORA_LIMA = "CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')";

const n = value => Number(value) || 0;
const idValido = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_ENTERO;
const total = (filas, campo) => filas.reduce((suma, fila) => suma + n(fila[campo]), 0);
const unidades = cantidad => `${cantidad} ${cantidad === 1 ? 'unidad' : 'unidades'}`;

// Cuerpo de la confirmación: las líneas y cantidades que el usuario revisó, y una observación opcional.
export function normalizarConfirmacion(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('La solicitud no es válida.');
  const { lineas } = body;
  if (!Array.isArray(lineas) || !lineas.length || lineas.length > MAX_LINEAS_DESPACHO) {
    throw fail(`Indica entre 1 y ${MAX_LINEAS_DESPACHO} líneas del despacho.`);
  }
  const nota = body.observaciones;
  if (nota != null && typeof nota !== 'string') throw fail('La observación no es válida.');
  const observaciones = nota?.trim() || null;
  if (observaciones && observaciones.length > MAX_OBSERVACION) throw fail(`La observación admite hasta ${MAX_OBSERVACION} caracteres.`);
  const vistas = new Set();
  return {
    observaciones,
    lineas: lineas.map((linea) => {
      const { id_detalle_contrato, cantidad } = linea ?? {};
      if (!idValido(id_detalle_contrato)) throw fail('Las líneas del despacho no son válidas.');
      if (!Number.isSafeInteger(cantidad) || cantidad < 1 || cantidad > MAX_ENTERO) throw fail('Las cantidades deben ser enteros mayores que cero.');
      if (vistas.has(id_detalle_contrato)) throw fail('Hay líneas repetidas en el despacho.');
      vistas.add(id_detalle_contrato);
      return { id_detalle_contrato, cantidad };
    }),
  };
}

// Modelos cuyo saldo en Kardex no alcanza para el despacho (varias líneas pueden compartir modelo).
export function faltantesStock(lineas, saldos) {
  const nombres = new Map(lineas.map(l => [Number(l.id_modelo), l.modelo]));
  return [...unidadesPorModelo(lineas)].map(([idModelo, requerida]) => ({
    id_modelo: idModelo, modelo: nombres.get(idModelo), saldo: saldos.get(idModelo) ?? 0, requerida,
  })).filter(f => f.saldo < f.requerida);
}
const textoFaltantes = faltantes => faltantes.map(f => `${f.modelo} (saldo ${f.saldo}, se requieren ${f.requerida})`).join(', ');

// Ninguna salida puede dejar el saldo del Kardex en negativo.
export function validarStock(lineas, saldos) {
  const faltantes = faltantesStock(lineas, saldos);
  if (faltantes.length) throw fail(`Stock insuficiente en Kardex: ${textoFaltantes(faltantes)}. No se registró el despacho.`, 409);
}

// Vista de despacho de un contrato. Para uno despachado, las líneas registradas forman el historial.
// saldos (opcional): saldo actual del Kardex por modelo, para avisar antes de confirmar si no alcanza.
export function construirDespacho(contrato, preparadas = new Map(), despacho = null, lineasRegistradas = [], saldos = null, cajasRegistradas = []) {
  const prep = construirPreparacion(contrato, preparadas, null);
  const lineas = lineasADespachar(prep.lineas).map(l => (saldos ? { ...l, saldo_kardex: saldos.get(l.id_modelo) ?? 0 } : l));
  const faltantes = saldos && !despacho ? faltantesStock(lineas, saldos) : [];
  const estado = estadoDespacho({ despacho, disponible_para_despacho: prep.disponible_para_despacho && !faltantes.length });
  const motivos = [...prep.motivos];
  if (faltantes.length) motivos.push(`Stock insuficiente en Kardex: ${textoFaltantes(faltantes)}.`);
  // Extra de cada línea registrada: la asignación de Distribución de esa línea (congelada desde el despacho).
  const extraPorLinea = new Map(prep.lineas.map(l => [n(l.id_detalle_contrato), n(l.cantidad_extra)]));
  if (despacho && despacho.estado !== 'Confirmado') {
    motivos.push(`Existe un despacho en estado ${despacho.estado}; el esquema solo admite un despacho por contrato.`);
  }
  return {
    id_contrato: prep.id_contrato, id_contrato_api: prep.id_contrato_api, colegio: prep.colegio, fecha_entrega: prep.fecha_entrega,
    codigo: despacho?.codigo || codigoDespacho(prep.id_contrato), estado,
    disponible_para_despacho: estado === 'Lista para despacho',
    estado_preparacion: prep.estado, cantidad_distribuida: prep.cantidad_distribuida, cantidad_preparada: prep.cantidad_preparada,
    cantidad_pendiente_preparar: prep.cantidad_pendiente, cantidad_pendiente_distribucion: prep.cantidad_pendiente_distribucion,
    distribucion_completa: prep.distribucion_completa, requerimiento_cubierto: prep.requerimiento_cubierto,
    lineas_sin_compra: prep.lineas_sin_compra, stock_suficiente: saldos && !despacho ? !faltantes.length : null, faltantes_stock: faltantes,
    motivos: estado === 'Lista para despacho' ? [] : motivos, alertas: prep.alertas,
    cantidad_total: total(lineas, 'cantidad'), cantidad_extra: total(lineas, 'cantidad_extra'),
    cantidad_modelos: new Set(lineas.map(l => l.id_modelo)).size, lineas,
    despacho: despacho ? {
      id_despacho: n(despacho.id_despacho), codigo: despacho.codigo, estado: despacho.estado,
      fecha_creacion: despacho.fecha_creacion ?? null, fecha_despacho: despacho.fecha_despacho ?? null,
      responsable: despacho.responsable ?? null, observaciones: despacho.observaciones ?? null,
      cantidad_total: total(lineasRegistradas, 'cantidad'), movimientos: lineasRegistradas.filter(l => l.id_movimiento).length,
      lineas: lineasRegistradas.map(l => ({ ...l, cantidad_extra: extraPorLinea.get(l.id_detalle_contrato) ?? null })),
      cajas: cajasRegistradas,
    } : null,
  };
}

async function cargarCajasRegistradas(conn, idContrato, lineasContrato) {
  const [filas] = await conn.query(`/* despacho:cajas */
    SELECT id_despacho_caja,codigo,numero_caja FROM despacho_cajas
    WHERE id_contrato=? AND estado='Activa' ORDER BY numero_caja`, [idContrato]);
  if (!filas.length) return [];
  const cajas = filas.map(f => ({ id_despacho_caja: n(f.id_despacho_caja), codigo: f.codigo,
    numero_caja: n(f.numero_caja), cantidad_total: 0, contenidos: [] }));
  const porId = new Map(cajas.map(c => [c.id_despacho_caja, c]));
  const modeloPorId = new Map(lineasContrato.map(l => [n(l.id_modelo), l]));
  const [contenidos] = await conn.query(`/* despacho:cajas_contenidos */
    SELECT id_despacho_caja,id_modelo,cantidad FROM despacho_caja_contenidos
    WHERE id_despacho_caja IN (?) ORDER BY id_despacho_caja,id_modelo`, [[...porId.keys()]]);
  for (const f of contenidos) {
    const caja = porId.get(n(f.id_despacho_caja));
    if (!caja) continue;
    const modelo = modeloPorId.get(n(f.id_modelo));
    const cantidad = n(f.cantidad);
    caja.cantidad_total += cantidad;
    caja.contenidos.push({ id_modelo: n(f.id_modelo), modelo: modelo?.modelo || `Modelo ${n(f.id_modelo)}`,
      presentacion: modelo?.presentacion ?? null, cantidad });
  }
  return cajas;
}

const SQL_DESPACHO = `SELECT id_despacho,codigo,id_contrato,fecha_creacion,fecha_despacho,estado,responsable,observaciones FROM despachos`;

async function cargarDespachos(conn, idContrato = null) {
  const [filas] = await conn.query(`/* despacho:despachos */ ${SQL_DESPACHO}
    ${idContrato == null ? '' : 'WHERE id_contrato=?'}`, idContrato == null ? [] : [idContrato]);
  return new Map(filas.map(fila => [n(fila.id_contrato), fila]));
}

export async function cargarLineasRegistradas(conn, idDespacho) {
  const [filas] = await conn.query(`/* despacho:lineas_registradas */
    SELECT dd.id_despacho_detalle,dd.id_detalle_contrato,dd.cantidad_final,cd.id_modelo,cd.cantidad_requerida,m.nombre AS modelo,m.categoria,
      mi.id_movimiento,mi.fecha_movimiento
    FROM despacho_detalles dd
    JOIN contrato_detalles cd ON cd.id_detalle_contrato=dd.id_detalle_contrato
    JOIN ${catalogoModelosSql} m ON m.id_modelo=cd.id_modelo
    LEFT JOIN movimientos_inventario mi ON mi.id_despacho_detalle=dd.id_despacho_detalle AND mi.tipo='Salida'
    WHERE dd.id_despacho=?
    ORDER BY m.categoria,m.nombre,dd.id_despacho_detalle`, [idDespacho]);
  return filas.map(f => ({ id_despacho_detalle: n(f.id_despacho_detalle), id_detalle_contrato: n(f.id_detalle_contrato),
    id_modelo: n(f.id_modelo), modelo: f.modelo, categoria: f.categoria ?? null,
    cantidad_requerida: f.cantidad_requerida == null ? null : n(f.cantidad_requerida), cantidad: n(f.cantidad_final),
    id_movimiento: f.id_movimiento == null ? null : n(f.id_movimiento), fecha_movimiento: f.fecha_movimiento ?? null }));
}

export function createDespachoService({ pool = poolPredeterminado } = {}) {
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
      if (estado != null && !ESTADOS_DESPACHO.includes(estado)) throw fail('Estado de despacho no válido.');
      const contratos = await lectura(async (conn) => {
        const avance = await cargarAvance(conn);
        const preparadas = await cargarPreparadas(conn);
        const despachos = await cargarDespachos(conn);
        const saldos = await saldosPorModelo(conn, avance.filter(c => !despachos.has(n(c.id_contrato)))
          .flatMap(c => c.lineas.map(l => l.id_modelo)));
        return avance.map((contrato) => {
          const despacho = despachos.get(n(contrato.id_contrato)) || null;
          const { lineas, motivos, alertas, lineas_sin_compra: sinCompra, faltantes_stock: faltantes, despacho: registrado, ...resumen } = construirDespacho(contrato, preparadas, despacho, [], saldos);
          return { ...resumen, cantidad_lineas: lineas.length, cantidad_modelos_sin_compra: sinCompra.length,
            fecha_despacho: registrado?.fecha_despacho ?? null, motivo: motivos[0] || null };
        });
      });
      return estado ? contratos.filter(c => c.estado === estado) : contratos;
    },

    async obtenerContrato(idContrato) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      return lectura(async (conn) => {
        const [contrato] = await cargarAvance(conn, idContrato);
        if (!contrato) throw fail('Contrato no encontrado en los registros de ISHUME.', 404);
        const preparadas = await cargarPreparadas(conn, idContrato);
        const despacho = (await cargarDespachos(conn, idContrato)).get(idContrato) || null;
        const registradas = despacho ? await cargarLineasRegistradas(conn, n(despacho.id_despacho)) : [];
        const cajas = despacho ? await cargarCajasRegistradas(conn, idContrato, registradas) : [];
        const saldos = despacho ? null : await saldosPorModelo(conn, contrato.lineas.map(l => l.id_modelo));
        // Datos del contrato registrados con la compra (solo lectura): los muestran el modal de confirmación
        // y el de detalles del despacho. Una sola consulta por la clave primaria.
        const [[referencia]] = await conn.query(`/* despacho:contrato_referencia */
          SELECT cliente_nombre,origen,fecha_registro,observaciones FROM contratos_referencia WHERE id_contrato=?`, [idContrato]);
        const texto = valor => (typeof valor === 'string' ? valor.trim() : '') || null;
        return { ...construirDespacho(contrato, preparadas, despacho, registradas, saldos, cajas), cliente_nombre: texto(referencia?.cliente_nombre),
          origen_contrato: referencia?.origen ?? null, fecha_registro_contrato: referencia?.fecha_registro ?? null,
          observaciones_contrato: texto(referencia?.observaciones) };
      });
    },

    // Bloqueos en orden fijo, todos antes de la primera lectura consistente de la transacción:
    // contrato → preparación → despacho → detalles de preparación → líneas del contrato → modelos.
    // El bloqueo de los modelos serializa las salidas de un mismo modelo y garantiza que el saldo leído
    // incluya los despachos confirmados por otras transacciones.
    async confirmar(idContrato, body, usuario = null) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      const solicitud = normalizarConfirmacion(body);
      const responsable = typeof usuario?.username === 'string' && usuario.username.trim()
        ? usuario.username.trim().slice(0, MAX_RESPONSABLE) : null;
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [[contrato]] = await conn.query(`/* despacho:bloquear_contrato */
          SELECT id_contrato FROM contratos_referencia WHERE id_contrato=? FOR UPDATE`, [idContrato]);
        if (!contrato) throw fail('Contrato no encontrado en los registros de ISHUME.', 404);

        const [[preparacion]] = await conn.query(`/* despacho:bloquear_preparacion */
          SELECT id_preparacion FROM preparaciones WHERE id_contrato=? FOR UPDATE`, [idContrato]);

        const [[existente]] = await conn.query(`/* despacho:bloquear_despacho */ ${SQL_DESPACHO}
          WHERE id_contrato=? FOR UPDATE`, [idContrato]);
        if (existente) {
          if (existente.estado !== 'Confirmado') {
            throw fail(`El contrato tiene un despacho en estado ${existente.estado}; el esquema solo admite un despacho por contrato.`, 409);
          }
          const [previas] = await conn.query(`/* despacho:lineas_previas */
            SELECT id_detalle_contrato,cantidad_final AS cantidad FROM despacho_detalles WHERE id_despacho=? FOR UPDATE`, [existente.id_despacho]);
          // Reintento de la misma confirmación (doble clic o error de red): no se duplica nada.
          if (mismasLineas(previas, solicitud.lineas) && (existente.observaciones ?? null) === solicitud.observaciones) {
            await conn.commit();
            return { repetida: true, id_despacho: n(existente.id_despacho), codigo: existente.codigo,
              cantidad_total: total(previas, 'cantidad'), movimientos: previas.length,
              mensaje: `El despacho ${existente.codigo} ya estaba confirmado; no se duplicó.` };
          }
          throw fail(`El contrato ya tiene el despacho ${existente.codigo} confirmado; no se permite otro despacho.`, 409);
        }

        const preparadas = new Map();
        if (preparacion) {
          const [detalles] = await conn.query(`/* despacho:bloquear_preparacion_detalles */
            SELECT id_preparacion_detalle,id_detalle_contrato,cantidad_preparada FROM preparacion_detalles
            WHERE id_preparacion=? ORDER BY id_preparacion_detalle FOR UPDATE`, [preparacion.id_preparacion]);
          for (const fila of detalles) {
            preparadas.set(n(fila.id_detalle_contrato), (preparadas.get(n(fila.id_detalle_contrato)) || 0) + n(fila.cantidad_preparada));
          }
        }
        const [lineasContrato] = await conn.query(`/* despacho:bloquear_lineas_contrato */
          SELECT id_detalle_contrato,id_modelo FROM contrato_detalles WHERE id_contrato=?
          ORDER BY id_detalle_contrato LOCK IN SHARE MODE`, [idContrato]);
        const idsModelo = [...new Set(lineasContrato.map(l => n(l.id_modelo)))].sort((a, b) => a - b);
        if (idsModelo.length) {
          await conn.query(`/* despacho:bloquear_modelos */
            SELECT id_modelo FROM modelos WHERE id_modelo IN (?) ORDER BY id_modelo FOR UPDATE`, [idsModelo]);
        }

        // Recalcula con los mismos criterios de Distribución y Preparación.
        const [avance] = await cargarAvance(conn, idContrato);
        if (!avance) throw fail('El contrato no tiene líneas registradas para despachar.', 409);
        const prep = construirPreparacion(avance, preparadas, null);
        if (!prep.disponible_para_despacho) {
          throw fail(`El contrato aún no puede despacharse. ${prep.motivos.join(' ')}`.trim(), 409);
        }
        const lineas = lineasADespachar(prep.lineas);
        if (!lineas.length) throw fail('El contrato no tiene unidades preparadas para despachar.', 409);
        if (!mismasLineas(lineas, solicitud.lineas)) {
          throw fail('Las líneas o cantidades a despachar cambiaron. Actualiza la vista y revisa el despacho nuevamente.', 409);
        }
        validarStock(lineas, await saldosPorModelo(conn, lineas.map(l => l.id_modelo)));

        const codigo = codigoDespacho(idContrato);
        const [insertado] = await conn.query(`/* despacho:insertar_despacho */
          INSERT INTO despachos (codigo,id_contrato,fecha_creacion,fecha_despacho,estado,responsable,observaciones)
          VALUES (?,?,${AHORA_LIMA},${AHORA_LIMA},'Confirmado',?,?)`,
        [codigo, idContrato, responsable, solicitud.observaciones]);
        const idDespacho = n(insertado.insertId);
        for (const linea of lineas) {
          const [detalle] = await conn.query(`/* despacho:insertar_detalle */
            INSERT INTO despacho_detalles (id_despacho,id_detalle_contrato,cantidad_final) VALUES (?,?,?)`,
          [idDespacho, linea.id_detalle_contrato, linea.cantidad]);
          // La salida de Kardex toma la fecha del despacho; uq_mi_despacho_detalle impide duplicarla.
          await conn.query(`/* despacho:insertar_salida */
            INSERT INTO movimientos_inventario (tipo,cantidad,fecha_movimiento,id_despacho_detalle,descripcion)
            SELECT 'Salida',?,d.fecha_despacho,?,? FROM despachos d WHERE d.id_despacho=?`,
          [linea.cantidad, n(detalle.insertId), `Salida por despacho ${codigo}`, idDespacho]);
        }
        await registrarAuditoria(conn, () => {
          const unidadesDespacho = total(lineas, 'cantidad');
          return { entidad: 'despacho', id_entidad: idDespacho,
            descripcion: `Despacho ${codigo} del contrato ${idContrato} confirmado: ${unidades(unidadesDespacho)} y ${lineas.length} ${lineas.length === 1 ? 'salida' : 'salidas'} de Kardex.`,
            despues: { codigo, id_contrato: idContrato, estado: 'Confirmado', observaciones: solicitud.observaciones ?? null,
              lineas: lineas.map(l => ({ id_detalle_contrato: l.id_detalle_contrato, id_modelo: l.id_modelo, cantidad: l.cantidad })) } };
        });
        await conn.commit();
        const cantidadTotal = total(lineas, 'cantidad');
        return { repetida: false, id_despacho: idDespacho, codigo, cantidad_total: cantidadTotal, movimientos: lineas.length,
          mensaje: `Despacho ${codigo} confirmado: ${unidades(cantidadTotal)} y ${lineas.length} ${lineas.length === 1 ? 'salida' : 'salidas'} de Kardex.` };
      } catch (error) {
        await conn.rollback();
        if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) {
          throw fail('Otra operación está usando este contrato o sus modelos. Actualiza la vista e inténtalo nuevamente.', 409);
        }
        if (error.code === 'ER_DUP_ENTRY') {
          throw fail('El contrato ya fue despachado por otra operación. Actualiza la vista.', 409);
        }
        throw error;
      } finally { conn.release(); }
    },
  };
}

export const despachoService = createDespachoService();
