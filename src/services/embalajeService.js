import { pool as poolPredeterminado } from '../config/db.js';
import { construirUrlCaja, getAppPublicUrl } from '../config/appPublicUrl.js';
import { cargarAvance } from './distribucionService.js';
import { construirPreparacion, cargarPreparadas } from './preparacionService.js';
import { cargarLineasRegistradas } from './despachoService.js';
import { reservarCodigosCaja } from './cajaCodigoService.js';
import { registrarAuditoria } from './auditoriaService.js';
import {
  ESTADOS_DESPACHO_BLOQUEANTE, codigoDespacho, lineasADespachar, unidadesPorModelo,
} from '../../public/js/shared/despachoCalculos.js';
import { analizarCodigoCaja, normalizarCajas } from '../../public/js/shared/cajasCalculos.js';
import {
  ESTADOS_EMBALAJE, MAX_MOTIVO_ANULACION, MAX_RESPONSABLE_CAJA, contenidoCanonico, embalajeCompleto, embaladoPorModelo,
  estadoEmbalaje, mismoContenidoCaja, modelosEmbalaje,
} from '../../public/js/shared/embalajeCalculos.js';

// Embalaje: cajas de despacho CD- por contrato, con uno o varios modelos cada una.
// - Las cajas pertenecen al contrato; el despacho se obtiene por despachos.id_contrato (UNIQUE).
// - Lo que se puede embalar sale de Distribución y Preparación (cargarAvance, cargarPreparadas,
//   construirPreparacion, lineasADespachar): aquí no se recalcula ni se modifica la preparación.
// - Nunca escribe en movimientos_inventario, preparación, distribución, despachos ni seguimiento.
// - Anular es lógico (estado='Anulada'): la caja conserva código, número y contenido. Nunca se borra una caja.
// - Con un despacho Pendiente o Confirmado del contrato, las cajas quedan congeladas (cierre automático).
// - No bloquea la confirmación del despacho: el embalaje incompleto solo genera alertas.
//
// Orden de bloqueo de toda escritura: contrato (FOR UPDATE) → despacho del contrato (lectura compartida)
// → cajas del contrato y su contenido (FOR UPDATE) → secuencia CD (solo al crear, al final).
// Preparación y Despacho también bloquean primero el contrato, de modo que estas operaciones se serializan.
// El orden consistente reduce la posibilidad de deadlocks, pero no garantiza eliminarlos: ER_LOCK_DEADLOCK y
// ER_LOCK_WAIT_TIMEOUT se informan como 409 con rollback completo. Requiere validación con MySQL/InnoDB real.

export const SCRIPT_EMBALAJE = 'database/ishume_bd_unificada.sql';
export { ESTADOS_EMBALAJE };

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const MAX_ENTERO = 2147483647;
const MAX_NUMERO_CAJA = 65535;
const AHORA_LIMA = "CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')";
const CLAVE_OPERACION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ERRORES_BLOQUEO = Object.freeze(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

const n = value => Number(value) || 0;
const idValido = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_ENTERO;
const esObjeto = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const sumar = mapa => [...mapa.values()].reduce((s, v) => s + n(v), 0);
const unidades = cantidad => `${cantidad} ${cantidad === 1 ? 'unidad' : 'unidades'}`;
const cajasTexto = cantidad => `${cantidad} ${cantidad === 1 ? 'caja' : 'cajas'}`;

// ── Validación de la entrada (antes de abrir la transacción) ────────────────────────────────────

// El responsable es siempre el usuario de la sesión; nunca se toma del cuerpo de la solicitud.
export function responsableDeSesion(usuario) {
  const nombre = typeof usuario?.username === 'string' ? usuario.username.trim() : '';
  if (!nombre) throw fail('Tu sesión no es válida. Inicia sesión nuevamente.', 401);
  return nombre.slice(0, MAX_RESPONSABLE_CAJA);
}

// Contenido de una caja { observaciones, contenidos: [{ id_modelo, cantidad }] } en forma canónica.
// Reutiliza las reglas comunes de cajas (modo despacho): modelos válidos sin repetir, cantidades enteras.
function normalizarContenido(caja, descripcion = 'La caja') {
  if (!esObjeto(caja)) throw fail(`${descripcion} no es válida.`);
  const [normalizada] = normalizarCajas([caja], 'despacho');
  return contenidoCanonico({ observaciones: normalizada.observaciones,
    contenidos: normalizada.contenidos.map(c => ({ id_modelo: c.clave, cantidad: c.cantidad_recibida })) });
}

export function normalizarCreacion(body) {
  if (!esObjeto(body)) throw fail('La solicitud no es válida.');
  const cajas = normalizarCajas(body.cajas, 'despacho');
  const vistas = new Set();
  return cajas.map((caja, i) => {
    const texto = body.cajas[i]?.clave_operacion;
    const clave = typeof texto === 'string' ? texto.trim().toLowerCase() : '';
    if (!CLAVE_OPERACION.test(clave)) throw fail(`La clave de operación de la caja ${i + 1} no es válida.`);
    if (vistas.has(clave)) throw fail('La solicitud repite una clave de operación: cada caja nueva necesita su propia clave.');
    vistas.add(clave);
    return { clave_operacion: clave, ...contenidoCanonico({ observaciones: caja.observaciones,
      contenidos: caja.contenidos.map(c => ({ id_modelo: c.clave, cantidad: c.cantidad_recibida })) }) };
  });
}

// Edición: lo que el usuario vio (anterior) y lo que quiere guardar (nuevo).
export function normalizarEdicion(body) {
  if (!esObjeto(body)) throw fail('La solicitud no es válida.');
  return { anterior: normalizarContenido(body.anterior, 'La caja que viste'), nuevo: normalizarContenido(body.nuevo, 'La caja editada') };
}

export function normalizarAnulacion(body) {
  if (!esObjeto(body)) throw fail('La solicitud no es válida.');
  const motivo = typeof body.motivo === 'string' ? body.motivo.trim() : '';
  if (!motivo) throw fail('Indica el motivo de la anulación.');
  if (motivo.length > MAX_MOTIVO_ANULACION) throw fail(`El motivo de anulación admite hasta ${MAX_MOTIVO_ANULACION} caracteres.`);
  return { motivo, anterior: normalizarContenido(body.anterior, 'La caja que viste') };
}

function codigoCajaDespacho(texto) {
  const codigo = analizarCodigoCaja(typeof texto === 'string' ? texto : '');
  if (!codigo || codigo.prefijo !== 'CD') throw fail('Caja no encontrada.', 404);
  return codigo.codigo;
}

// ── Errores de base de datos ────────────────────────────────────────────────────────────────────

export function errorEmbalaje(error) {
  if (error?.status) return error;
  if (ERRORES_BLOQUEO.includes(error?.code)) {
    return fail('Otra operación está usando este contrato. No se guardó nada: actualiza la vista e inténtalo nuevamente.', 409);
  }
  if (error?.code === 'ER_DUP_ENTRY') {
    if (/uq_dc_clave_operacion/.test(error.message || '')) {
      return fail('La clave de operación ya fue utilizada. No se guardó nada: actualiza la vista y vuelve a registrar las cajas.', 409);
    }
    return fail('Otra operación registró cajas al mismo tiempo. No se guardó nada: actualiza la vista e inténtalo nuevamente.', 409);
  }
  // Solo las tablas de cajas apuntan al esquema de Embalaje; otra tabla faltante (p. ej., auditoria_eventos)
  // se informa como error interno sin un mensaje engañoso.
  if (error?.code === 'ER_NO_SUCH_TABLE' && /despacho_caja|secuencias_codigo_caja/.test(error.message || '')) {
    return fail(`Las cajas de despacho aún no están disponibles: el esquema de la base está desactualizado. Recrea la base con ${SCRIPT_EMBALAJE}.`, 503);
  }
  if (error?.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
    return fail('Los datos de la caja no cumplen las reglas del esquema. No se guardó nada.', 400);
  }
  return error;
}

// ── Construcción de la vista ────────────────────────────────────────────────────────────────────

// Estado de preparación que se muestra, igual que en el módulo Preparación: con un despacho Pendiente o
// Confirmado, construirPreparacion lo informa como «Preparada» (no «Lista para despacho»). Solo es texto:
// la disponibilidad que usa el estado del embalaje se sigue calculando sin el despacho.
const estadoPreparacionVisible = (contrato, preparadas, despacho, prep) =>
  (despacho ? construirPreparacion(contrato, preparadas, despacho).estado : prep.estado);

function urlCaja(codigo, origen) {
  if (!origen) return null;
  try { return construirUrlCaja(codigo, origen); } catch { return null; }
}

function cajaPublica(caja, nombres, origen) {
  const contenidos = caja.contenidos.map((c) => {
    const modelo = nombres.get(c.id_modelo) || {};
    return { id_modelo: c.id_modelo, modelo: modelo.modelo || `Modelo ${c.id_modelo}`, presentacion: modelo.presentacion ?? null,
      categoria: modelo.categoria ?? null, cantidad: c.cantidad };
  });
  return {
    id_despacho_caja: caja.id_despacho_caja, codigo: caja.codigo, numero_caja: caja.numero_caja, estado: caja.estado,
    observaciones: caja.observaciones, responsable: caja.responsable, fecha_registro: caja.fecha_registro,
    fecha_actualizacion: caja.fecha_actualizacion, fecha_anulacion: caja.fecha_anulacion,
    responsable_anulacion: caja.responsable_anulacion, motivo_anulacion: caja.motivo_anulacion,
    url: urlCaja(caja.codigo, origen), cantidad_total: contenidos.reduce((s, c) => s + c.cantidad, 0), contenidos,
  };
}

// Vista de embalaje de un contrato a partir de su avance de distribución (cargarAvance).
// registradas: líneas del despacho confirmado (cargarLineasRegistradas); cajas: con su contenido.
export function construirEmbalaje({ avance, preparadas = new Map(), despacho = null, registradas = [], cajas = [], origen = null }) {
  const prep = construirPreparacion(avance, preparadas, null);
  const despachado = despacho?.estado === 'Confirmado';
  const cerrado = Boolean(despacho && ESTADOS_DESPACHO_BLOQUEANTE.includes(despacho.estado));
  const objetivo = despachado ? unidadesPorModelo(registradas) : unidadesPorModelo(lineasADespachar(prep.lineas));
  const activas = cajas.filter(c => c.estado === 'Activa');
  const embalado = embaladoPorModelo(activas);
  const estado = estadoEmbalaje({ despachado, disponible_para_despacho: prep.disponible_para_despacho, objetivo, embalado,
    cajas_activas: activas.length });
  const modelos = modelosEmbalaje(prep.lineas, objetivo, embalado);
  const nombres = new Map(modelos.map(m => [m.id_modelo, m]));
  const codigo = despacho?.codigo || codigoDespacho(prep.id_contrato);
  const cantidadADespachar = sumar(objetivo);
  const cantidadEmbalada = sumar(embalado);
  const pendiente = modelos.reduce((s, m) => s + m.cantidad_pendiente, 0);

  const alertas = [];
  if (estado === 'Despachado con embalaje incompleto') {
    alertas.push(cajas.length
      ? `El despacho ${codigo} se confirmó con el embalaje incompleto: las cajas activas no coinciden con lo despachado.`
      : `El despacho ${codigo} se confirmó sin cajas registradas en Embalaje.`);
  } else if (!despachado && cantidadADespachar > 0 && !prep.disponible_para_despacho) {
    alertas.push(`La preparación aún no está completa: el embalaje no puede completarse todavía. ${prep.motivos.join(' ')}`.trim());
  }
  for (const m of modelos.filter(x => x.cantidad_excedente > 0)) {
    alertas.push(`${m.modelo}: las cajas activas tienen ${unidades(m.cantidad_embalada)} y ${despachado ? 'se despacharon' : 'hay preparadas'} ${unidades(m.cantidad_a_despachar)}.`);
  }
  if (despacho && !cerrado) alertas.push(`El contrato tiene un despacho en estado ${despacho.estado}.`);

  return {
    id_contrato: prep.id_contrato, id_contrato_api: prep.id_contrato_api, colegio: prep.colegio, fecha_entrega: prep.fecha_entrega,
    codigo_despacho: codigo,
    despacho: despacho ? { codigo: despacho.codigo, estado: despacho.estado, fecha_despacho: despacho.fecha_despacho ?? null,
      responsable: despacho.responsable ?? null } : null,
    cerrado, estado, embalaje_completo: embalajeCompleto(estado),
    estado_preparacion: estadoPreparacionVisible(avance, preparadas, despacho, prep), disponible_para_despacho: prep.disponible_para_despacho,
    cantidad_preparada: prep.cantidad_preparada, cantidad_a_despachar: cantidadADespachar, cantidad_embalada: cantidadEmbalada,
    cantidad_pendiente: pendiente, cajas_activas: activas.length, cajas_anuladas: cajas.length - activas.length,
    alertas, modelos, cajas: cajas.map(c => cajaPublica(c, nombres, origen)),
  };
}

// ── Acceso a datos ──────────────────────────────────────────────────────────────────────────────

const SQL_CAJAS = `SELECT id_despacho_caja,codigo,id_contrato,numero_caja,clave_operacion,estado,observaciones,responsable,
  fecha_registro,fecha_actualizacion,fecha_anulacion,responsable_anulacion,motivo_anulacion FROM despacho_cajas`;

async function cargarCajas(conn, idContrato, bloquear = false) {
  const [filas] = await conn.query(`/* embalaje:${bloquear ? 'bloquear_cajas' : 'cajas'} */ ${SQL_CAJAS}
    WHERE id_contrato=? ORDER BY numero_caja${bloquear ? ' FOR UPDATE' : ''}`, [idContrato]);
  const cajas = filas.map(f => ({
    id_despacho_caja: n(f.id_despacho_caja), codigo: f.codigo, id_contrato: n(f.id_contrato), numero_caja: n(f.numero_caja),
    clave_operacion: f.clave_operacion, estado: f.estado, observaciones: f.observaciones ?? null, responsable: f.responsable ?? null,
    fecha_registro: f.fecha_registro ?? null, fecha_actualizacion: f.fecha_actualizacion ?? null, fecha_anulacion: f.fecha_anulacion ?? null,
    responsable_anulacion: f.responsable_anulacion ?? null, motivo_anulacion: f.motivo_anulacion ?? null, contenidos: [],
  }));
  if (!cajas.length) return cajas;
  const porId = new Map(cajas.map(c => [c.id_despacho_caja, c]));
  const [contenidos] = await conn.query(`/* embalaje:${bloquear ? 'bloquear_contenidos' : 'contenidos'} */
    SELECT id_despacho_caja,id_modelo,cantidad FROM despacho_caja_contenidos WHERE id_despacho_caja IN (?)
    ORDER BY id_despacho_caja,id_modelo${bloquear ? ' FOR UPDATE' : ''}`, [[...porId.keys()]]);
  for (const c of contenidos) porId.get(n(c.id_despacho_caja))?.contenidos.push({ id_modelo: n(c.id_modelo), cantidad: n(c.cantidad) });
  return cajas;
}

async function despachoDelContrato(conn, idContrato, bloquear = false) {
  const [[despacho]] = await conn.query(`/* embalaje:${bloquear ? 'despacho_compartido' : 'despacho'} */
    SELECT id_despacho,codigo,estado,fecha_despacho,responsable FROM despachos WHERE id_contrato=?${bloquear ? ' LOCK IN SHARE MODE' : ''}`,
  [idContrato]);
  return despacho || null;
}

function verificarAbierto(despacho) {
  if (despacho && ESTADOS_DESPACHO_BLOQUEANTE.includes(despacho.estado)) {
    throw fail(`El embalaje está cerrado: el contrato ya tiene el despacho ${despacho.codigo} ${String(despacho.estado).toLowerCase()}.`, 409);
  }
}

// Lo que se puede embalar por modelo antes del despacho: lo preparado (mismos criterios que Despacho).
async function preparadoPorModelo(conn, idContrato) {
  const [avance] = await cargarAvance(conn, idContrato);
  if (!avance) throw fail('El contrato no tiene unidades preparadas para embalar.', 409);
  const prep = construirPreparacion(avance, await cargarPreparadas(conn, idContrato), null);
  const nombres = new Map(prep.lineas.map(l => [n(l.id_modelo), l.modelo]));
  return { objetivo: unidadesPorModelo(lineasADespachar(prep.lineas)), nombres };
}

// Las cajas activas del contrato no pueden superar lo preparado de cada modelo afectado.
function validarContraPreparado({ objetivo, nombres, embalado, afectados }) {
  for (const idModelo of afectados) {
    const nombre = nombres.get(idModelo);
    if (!nombre) throw fail('Una caja contiene un modelo que no pertenece a este contrato.');
    const preparado = n(objetivo.get(idModelo));
    if (!preparado) throw fail(`${nombre} aún no tiene unidades preparadas para embalar.`);
    const total = n(embalado.get(idModelo));
    if (total > preparado) {
      throw fail(`Las cajas activas tendrían ${unidades(total)} de «${nombre}», pero solo hay ${unidades(preparado)} preparadas. Actualiza la vista y revisa las cajas.`, 409);
    }
  }
}

function sumarContenido(mapa, contenidos, signo = 1) {
  for (const c of contenidos) mapa.set(c.id_modelo, (mapa.get(c.id_modelo) || 0) + signo * c.cantidad);
  return mapa;
}

function buscarCaja(cajas, codigo) {
  const caja = cajas.find(c => c.codigo === codigo);
  if (!caja) throw fail(`La caja ${codigo} no pertenece a este contrato.`, 404);
  return caja;
}

const resumenCaja = caja => ({ codigo: caja.codigo, numero_caja: caja.numero_caja, estado: caja.estado });

export function createEmbalajeService({ pool = poolPredeterminado, origenPublico = getAppPublicUrl } = {}) {
  const origen = () => { try { return origenPublico(); } catch { return null; } };

  async function lectura(accion) {
    const conn = await pool.getConnection();
    try {
      await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const resultado = await accion(conn);
      await conn.commit();
      return resultado;
    } catch (error) { await conn.rollback(); throw errorEmbalaje(error); }
    finally { conn.release(); }
  }

  async function escritura(idContrato, accion) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[contrato]] = await conn.query(`/* embalaje:bloquear_contrato */
        SELECT id_contrato FROM contratos_referencia WHERE id_contrato=? FOR UPDATE`, [idContrato]);
      if (!contrato) throw fail('Contrato no encontrado en los registros de ISHUME.', 404);
      const despacho = await despachoDelContrato(conn, idContrato, true);
      const cajas = await cargarCajas(conn, idContrato, true);
      const resultado = await accion(conn, { despacho, cajas });
      await conn.commit();
      return resultado;
    } catch (error) { await conn.rollback(); throw errorEmbalaje(error); }
    finally { conn.release(); }
  }

  // Contenido de una caja para la auditoría: modelo y cantidad, ordenado para comparar antes/después.
  const contenidoAuditoria = contenidos => [...(contenidos || [])]
    .map(c => ({ id_modelo: n(c.id_modelo), ...(c.modelo ? { modelo: c.modelo } : {}), cantidad: n(c.cantidad) }))
    .sort((a, b) => a.id_modelo - b.id_modelo);

  async function ahora(conn) {
    const [[fila]] = await conn.query(`/* embalaje:ahora */ SELECT ${AHORA_LIMA} AS ahora`);
    return fila.ahora;
  }

  return {
    async listarContratos({ estado = null } = {}) {
      if (estado != null && !ESTADOS_EMBALAJE.includes(estado)) throw fail('Estado de embalaje no válido.');
      const contratos = await lectura(async (conn) => {
        const avance = await cargarAvance(conn);
        const preparadas = await cargarPreparadas(conn);
        const [despachos] = await conn.query(`/* embalaje:despachos */
          SELECT id_despacho,codigo,id_contrato,estado,fecha_despacho FROM despachos`);
        const [despachado] = await conn.query(`/* embalaje:despachado_por_modelo */
          SELECT d.id_contrato,cd.id_modelo,SUM(dd.cantidad_final) AS cantidad
          FROM despachos d JOIN despacho_detalles dd ON dd.id_despacho=d.id_despacho
          JOIN contrato_detalles cd ON cd.id_detalle_contrato=dd.id_detalle_contrato
          WHERE d.estado='Confirmado' GROUP BY d.id_contrato,cd.id_modelo`);
        const [embalado] = await conn.query(`/* embalaje:embalado_por_modelo */
          SELECT dc.id_contrato,dcc.id_modelo,SUM(dcc.cantidad) AS cantidad
          FROM despacho_cajas dc JOIN despacho_caja_contenidos dcc ON dcc.id_despacho_caja=dc.id_despacho_caja
          WHERE dc.estado='Activa' GROUP BY dc.id_contrato,dcc.id_modelo`);
        const [conteos] = await conn.query(`/* embalaje:conteo_cajas */
          SELECT id_contrato,SUM(estado='Activa') AS activas,SUM(estado='Anulada') AS anuladas
          FROM despacho_cajas GROUP BY id_contrato`);
        const porContrato = (filas) => {
          const mapa = new Map();
          for (const f of filas) {
            if (!mapa.has(n(f.id_contrato))) mapa.set(n(f.id_contrato), new Map());
            mapa.get(n(f.id_contrato)).set(n(f.id_modelo), n(f.cantidad));
          }
          return mapa;
        };
        const despachosPorContrato = new Map(despachos.map(d => [n(d.id_contrato), d]));
        const despachadoPorContrato = porContrato(despachado);
        const embaladoPorContrato = porContrato(embalado);
        const conteosPorContrato = new Map(conteos.map(c => [n(c.id_contrato), c]));
        return avance.map((contrato) => {
          const id = n(contrato.id_contrato);
          const prep = construirPreparacion(contrato, preparadas, null);
          const despacho = despachosPorContrato.get(id) || null;
          const despachadoFlag = despacho?.estado === 'Confirmado';
          const objetivo = despachadoFlag ? (despachadoPorContrato.get(id) || new Map()) : unidadesPorModelo(lineasADespachar(prep.lineas));
          const embaladoContrato = embaladoPorContrato.get(id) || new Map();
          const conteo = conteosPorContrato.get(id);
          const activas = n(conteo?.activas);
          const estadoContrato = estadoEmbalaje({ despachado: despachadoFlag, disponible_para_despacho: prep.disponible_para_despacho,
            objetivo, embalado: embaladoContrato, cajas_activas: activas });
          const modelos = modelosEmbalaje([], objetivo, embaladoContrato);
          return {
            id_contrato: id, id_contrato_api: prep.id_contrato_api, colegio: prep.colegio, fecha_entrega: prep.fecha_entrega,
            codigo_despacho: despacho?.codigo || codigoDespacho(id), estado_despacho: despacho?.estado ?? null,
            fecha_despacho: despacho?.fecha_despacho ?? null, cerrado: Boolean(despacho && ESTADOS_DESPACHO_BLOQUEANTE.includes(despacho.estado)),
            estado: estadoContrato, embalaje_completo: embalajeCompleto(estadoContrato),
            estado_preparacion: estadoPreparacionVisible(contrato, preparadas, despacho, prep),
            cantidad_preparada: prep.cantidad_preparada, cantidad_a_despachar: sumar(objetivo), cantidad_embalada: sumar(embaladoContrato),
            cantidad_pendiente: modelos.reduce((s, m) => s + m.cantidad_pendiente, 0),
            cajas_activas: activas, cajas_anuladas: n(conteo?.anuladas),
          };
        });
      });
      return estado ? contratos.filter(c => c.estado === estado) : contratos;
    },

    async obtenerContrato(idContrato) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      return lectura(async (conn) => {
        const [avance] = await cargarAvance(conn, idContrato);
        if (!avance) throw fail('Contrato no encontrado en los registros de ISHUME.', 404);
        const preparadas = await cargarPreparadas(conn, idContrato);
        const despacho = await despachoDelContrato(conn, idContrato);
        const registradas = despacho?.estado === 'Confirmado' ? await cargarLineasRegistradas(conn, n(despacho.id_despacho)) : [];
        const cajas = await cargarCajas(conn, idContrato);
        return construirEmbalaje({ avance, preparadas, despacho, registradas, cajas, origen: cajas.length ? origen() : null });
      });
    },

    // Crea una o varias cajas en una sola transacción. Cada caja trae su clave_operacion (UUID):
    // un reintento con las mismas claves y el mismo contenido devuelve las cajas existentes sin reservar códigos.
    async crearCajas(idContrato, body, usuario = null) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      const solicitud = normalizarCreacion(body);
      const responsable = responsableDeSesion(usuario);
      return escritura(idContrato, async (conn, { despacho, cajas }) => {
        const claves = solicitud.map(c => c.clave_operacion);
        const [previas] = await conn.query(`/* embalaje:buscar_claves */
          SELECT clave_operacion,id_contrato FROM despacho_cajas WHERE clave_operacion IN (?)`, [claves]);
        if (previas.length) {
          const propias = new Map(cajas.map(c => [c.clave_operacion, c]));
          const repetida = previas.length === claves.length && previas.every(p => n(p.id_contrato) === idContrato)
            && solicitud.every(s => propias.has(s.clave_operacion) && mismoContenidoCaja(propias.get(s.clave_operacion), s));
          if (!repetida) {
            throw fail('La clave de operación ya se utilizó con un contenido diferente. Actualiza la vista y vuelve a registrar las cajas.', 409);
          }
          const existentes = solicitud.map(s => resumenCaja(propias.get(s.clave_operacion)));
          return { repetida: true, cajas: existentes,
            mensaje: `${existentes.length === 1 ? 'Esta caja ya estaba registrada' : 'Estas cajas ya estaban registradas'}; no se duplicaron.` };
        }
        verificarAbierto(despacho);

        const { objetivo, nombres } = await preparadoPorModelo(conn, idContrato);
        const embalado = embaladoPorModelo(cajas);
        for (const caja of solicitud) sumarContenido(embalado, caja.contenidos);
        validarContraPreparado({ objetivo, nombres, embalado,
          afectados: new Set(solicitud.flatMap(c => c.contenidos.map(x => x.id_modelo))) });

        const ultimo = cajas.reduce((max, c) => Math.max(max, c.numero_caja), 0);
        if (ultimo + solicitud.length > MAX_NUMERO_CAJA) throw fail('El contrato alcanzó el máximo de cajas registrables.', 409);
        const codigos = await reservarCodigosCaja(conn, 'CD', solicitud.length);
        const fecha = await ahora(conn);
        const nuevas = solicitud.map((caja, i) => ({ ...caja, codigo: codigos[i], numero_caja: ultimo + i + 1 }));
        await conn.query(`/* embalaje:insertar_cajas */
          INSERT INTO despacho_cajas (codigo,id_contrato,numero_caja,clave_operacion,estado,observaciones,responsable,fecha_registro) VALUES ?`,
        [nuevas.map(c => [c.codigo, idContrato, c.numero_caja, c.clave_operacion, 'Activa', c.observaciones, responsable, fecha])]);
        const [ids] = await conn.query(`/* embalaje:ids_cajas */
          SELECT id_despacho_caja,codigo FROM despacho_cajas WHERE codigo IN (?)`, [codigos]);
        const idPorCodigo = new Map(ids.map(f => [f.codigo, n(f.id_despacho_caja)]));
        await conn.query(`/* embalaje:insertar_contenidos */
          INSERT INTO despacho_caja_contenidos (id_despacho_caja,id_modelo,cantidad) VALUES ?`,
        [nuevas.flatMap(c => c.contenidos.map(x => [idPorCodigo.get(c.codigo), x.id_modelo, x.cantidad]))]);
        const total = nuevas.reduce((s, c) => s + c.contenidos.reduce((t, x) => t + x.cantidad, 0), 0);
        await registrarAuditoria(conn, { entidad: 'contrato', id_entidad: idContrato,
          descripcion: `${nuevas.length === 1 ? `Caja ${nuevas[0].codigo} creada` : `${cajasTexto(nuevas.length)} creadas`}: ${unidades(total)}.`,
          despues: { cajas: nuevas.map(c => ({ codigo: c.codigo, numero_caja: c.numero_caja, estado: 'Activa',
            observaciones: c.observaciones ?? null, contenidos: contenidoAuditoria(c.contenidos) })) } });
        return { repetida: false, cajas: nuevas.map(c => ({ codigo: c.codigo, numero_caja: c.numero_caja, estado: 'Activa' })),
          mensaje: `${nuevas.length === 1 ? `Caja ${nuevas[0].codigo} registrada` : `${cajasTexto(nuevas.length)} registradas`}: ${unidades(total)} embaladas.` };
      });
    },

    // Edita observaciones y contenido de una caja activa. «anterior» es lo que vio el usuario:
    // si otro operador la cambió entretanto, responde 409 sin sobrescribir. Conserva el responsable original.
    async editarCaja(idContrato, codigoTexto, body, usuario = null) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      const codigo = codigoCajaDespacho(codigoTexto);
      const { anterior, nuevo } = normalizarEdicion(body);
      responsableDeSesion(usuario);
      return escritura(idContrato, async (conn, { despacho, cajas }) => {
        const caja = buscarCaja(cajas, codigo);
        if (caja.estado !== 'Activa') throw fail(`La caja ${codigo} está anulada: no se puede editar.`, 409);
        if (mismoContenidoCaja(caja, nuevo)) {
          return { repetida: true, codigo, mensaje: `La caja ${codigo} ya tenía este contenido; no se modificó.` };
        }
        if (!mismoContenidoCaja(caja, anterior)) {
          throw fail(`Otro operador modificó la caja ${codigo}. Actualiza la vista y vuelve a editarla.`, 409);
        }
        verificarAbierto(despacho);

        const { objetivo, nombres } = await preparadoPorModelo(conn, idContrato);
        const embalado = sumarContenido(embaladoPorModelo(cajas), caja.contenidos, -1);
        sumarContenido(embalado, nuevo.contenidos);
        validarContraPreparado({ objetivo, nombres, embalado, afectados: new Set(nuevo.contenidos.map(c => c.id_modelo)) });

        const fecha = await ahora(conn);
        await conn.query(`/* embalaje:actualizar_caja */
          UPDATE despacho_cajas SET observaciones=?,fecha_actualizacion=? WHERE id_despacho_caja=? AND estado='Activa'`,
        [nuevo.observaciones, fecha, caja.id_despacho_caja]);
        const previos = new Map(caja.contenidos.map(c => [c.id_modelo, c.cantidad]));
        const siguientes = new Map(nuevo.contenidos.map(c => [c.id_modelo, c.cantidad]));
        const quitados = [...previos.keys()].filter(id => !siguientes.has(id));
        if (quitados.length) {
          await conn.query(`/* embalaje:quitar_contenidos */
            DELETE FROM despacho_caja_contenidos WHERE id_despacho_caja=? AND id_modelo IN (?)`, [caja.id_despacho_caja, quitados]);
        }
        for (const [idModelo, cantidad] of siguientes) {
          if (previos.has(idModelo) && previos.get(idModelo) !== cantidad) {
            await conn.query(`/* embalaje:actualizar_contenido */
              UPDATE despacho_caja_contenidos SET cantidad=? WHERE id_despacho_caja=? AND id_modelo=?`, [cantidad, caja.id_despacho_caja, idModelo]);
          }
        }
        const agregados = [...siguientes].filter(([id]) => !previos.has(id));
        if (agregados.length) {
          await conn.query(`/* embalaje:agregar_contenidos */
            INSERT INTO despacho_caja_contenidos (id_despacho_caja,id_modelo,cantidad) VALUES ?`,
          [agregados.map(([id, cantidad]) => [caja.id_despacho_caja, id, cantidad])]);
        }
        await registrarAuditoria(conn, { entidad: 'caja_despacho', id_entidad: codigo, descripcion: `Caja ${codigo} editada.`,
          antes: { observaciones: caja.observaciones ?? null, contenidos: contenidoAuditoria(caja.contenidos) },
          despues: { observaciones: nuevo.observaciones ?? null, contenidos: contenidoAuditoria(nuevo.contenidos) } });
        return { repetida: false, codigo, mensaje: `Caja ${codigo} actualizada.` };
      });
    },

    // Anulación lógica: conserva código, número y contenido; deja de contar como embalada.
    async anularCaja(idContrato, codigoTexto, body, usuario = null) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      const codigo = codigoCajaDespacho(codigoTexto);
      const { motivo, anterior } = normalizarAnulacion(body);
      const responsable = responsableDeSesion(usuario);
      return escritura(idContrato, async (conn, { despacho, cajas }) => {
        const caja = buscarCaja(cajas, codigo);
        if (caja.estado === 'Anulada') {
          if (caja.motivo_anulacion === motivo) {
            return { repetida: true, codigo, mensaje: `La caja ${codigo} ya estaba anulada; no se modificó.` };
          }
          throw fail(`La caja ${codigo} ya fue anulada${caja.responsable_anulacion ? ` por ${caja.responsable_anulacion}` : ''}.`, 409);
        }
        if (!mismoContenidoCaja(caja, anterior)) {
          throw fail(`Otro operador modificó la caja ${codigo}. Actualiza la vista antes de anularla.`, 409);
        }
        verificarAbierto(despacho);
        const fecha = await ahora(conn);
        await conn.query(`/* embalaje:anular_caja */
          UPDATE despacho_cajas SET estado='Anulada',fecha_anulacion=?,responsable_anulacion=?,motivo_anulacion=?
          WHERE id_despacho_caja=? AND estado='Activa'`, [fecha, responsable, motivo, caja.id_despacho_caja]);
        await registrarAuditoria(conn, { entidad: 'caja_despacho', id_entidad: codigo, descripcion: `Caja ${codigo} anulada. Motivo: ${motivo}`,
          antes: { estado: caja.estado, contenidos: contenidoAuditoria(caja.contenidos) },
          despues: { estado: 'Anulada', motivo_anulacion: motivo } });
        return { repetida: false, codigo, mensaje: `Caja ${codigo} anulada: ya no cuenta como embalada. Retira su etiqueta.` };
      });
    },
  };
}

export const embalajeService = createEmbalajeService();
