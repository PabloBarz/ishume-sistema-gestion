import { construirUrlCaja, getAppPublicUrl } from '../config/appPublicUrl.js';
import { normalizarCajas, verificarCajasContraLineas } from '../../public/js/shared/cajasCalculos.js';
import { reservarCodigosCaja } from './cajaCodigoService.js';

// Cajas físicas (CR-) de los lotes de recepción (REC) y reposición (REP).
// - Se registran en la MISMA transacción que el lote: si algo falla, el rollback revierte lote, cajas y contador.
// - Son opcionales para la API (compatibilidad); la interfaz las exige en los registros nuevos.
// - No alteran Kardex, incidencias ni distribución: solo describen cómo llegaron empacadas las unidades del lote.
// - Una vez creadas no se editan; las de un borrador cancelado se conservan.
// Este módulo no importa recepcionesService: recibe lo que necesita como argumentos.

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
export const SCRIPT_CAJAS = 'database/ishume_bd_unificada.sql';
const TABLA_FALTANTE = 'ER_NO_SUCH_TABLE';
const ERRORES_CONCURRENCIA = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

// Bloqueo mutuo o espera agotada entre transacciones simultáneas: MySQL ya revirtió la sentencia
// (o la transacción), por lo que el cliente puede reintentar con la misma clave de operación.
export function errorDeConcurrencia(error) {
  if (ERRORES_CONCURRENCIA.has(error?.code)) {
    return fail('Otra operación estaba registrando al mismo tiempo. Intenta nuevamente: no se guardó nada.', 409);
  }
  if (error?.code === 'ER_DUP_ENTRY' && /uq_rc_codigo|uq_rc_recepcion_numero|uq_rcc_caja_linea/.test(error.message || '')) {
    return fail('No se pudo numerar las cajas por una operación simultánea. Intenta nuevamente: no se guardó nada.', 409);
  }
  return null;
}

const tablasFaltantes = () => fail(`Las tablas de cajas no están instaladas: el esquema de la base está desactualizado. Recrea la base con ${SCRIPT_CAJAS}.`, 503);

// Recepción: valida las cajas contra las líneas ya normalizadas (normalizarLineasRecepcion).
// Además, con cajas, las incidencias de cada tipo deben sumar exactamente las dañadas/incorrectas.
// Devuelve null si la solicitud no trae cajas (comportamiento anterior).
export function prepararCajasRecepcion(cajas, lineas, claveRecepcion = 'id_orden_detalle') {
  if (cajas == null) return null;
  const normalizadas = normalizarCajas(cajas, 'recepcion', claveRecepcion);
  verificarCajasContraLineas(normalizadas, lineas.map(linea => ({ clave: linea[claveRecepcion],
    cantidad_recibida: linea.cantidad_recibida, cantidad_conforme: linea.cantidad_conforme,
    cantidad_danada: linea.cantidad_danada, cantidad_incorrecta: linea.cantidad_incorrecta })));
  for (const linea of lineas) {
    const porTipo = tipo => (linea.incidencias || []).filter(issue => issue.tipo === tipo).reduce((s, issue) => s + issue.cantidad_afectada, 0);
    if (porTipo('Daño') !== linea.cantidad_danada || porTipo('Modelo incorrecto') !== linea.cantidad_incorrecta) {
      throw fail('Las incidencias de cada modelo deben sumar exactamente las unidades dañadas e incorrectas de sus cajas.');
    }
  }
  return normalizadas;
}

// Reposición: todas las unidades son conformes; la suma por modelo debe ser la cantidad repuesta.
// solicitados: Map(id_modelo → cantidad).
export function prepararCajasReposicion(cajas, solicitados) {
  if (cajas == null) return null;
  const normalizadas = normalizarCajas(cajas, 'reposicion');
  verificarCajasContraLineas(normalizadas, [...solicitados].map(([idModelo, cantidad]) => ({ clave: idModelo,
    cantidad_recibida: cantidad, cantidad_conforme: cantidad, cantidad_danada: 0, cantidad_incorrecta: 0 })));
  return normalizadas;
}

// Reparte las cajas entre los lotes preparados (uno por orden) y numera las cajas de cada lote 1..n.
// resolver(clave) → { item, id_orden_detalle }. Una caja no puede mezclar órdenes: pertenece a un solo lote.
function asignarCajas(cajas, preparados, resolver) {
  for (const item of preparados) item.cajas = [];
  if (!cajas) return;
  for (const caja of cajas) {
    const destinos = caja.contenidos.map(contenido => ({ contenido, ...resolver(contenido.clave) }));
    const item = destinos[0].item;
    if (destinos.some(destino => destino.item !== item)) {
      throw fail(`La caja ${caja.numero} contiene modelos de órdenes diferentes; cada caja pertenece a una sola orden.`);
    }
    item.cajas.push({ numero_caja: item.cajas.length + 1, observaciones: caja.observaciones,
      contenidos: destinos.map(({ contenido, id_orden_detalle }) => ({ ...contenido, id_orden_detalle })) });
  }
}

export function asignarCajasRecepcion(cajas, preparados) {
  const porLinea = new Map(preparados.flatMap(item => item.lineas.map(linea => [Number(linea.id_orden_detalle), item])));
  asignarCajas(cajas, preparados, (clave) => {
    const item = porLinea.get(clave);
    if (!item) throw fail('Una caja contiene un modelo que no forma parte de este registro.');
    return { item, id_orden_detalle: clave };
  });
}

// modeloPorLinea: Map(id_orden_detalle → id_modelo) de las incidencias atendidas.
// En una orden cada modelo tiene una sola línea (uq_od_orden_modelo); a nivel de solicitud un modelo puede
// repartirse entre varias órdenes, y entonces no se sabe a qué lote pertenece cada caja.
export function asignarCajasReposicion(cajas, preparados, modeloPorLinea) {
  const destinosPorModelo = new Map();
  for (const item of preparados) {
    for (const linea of item.lineas) {
      const idModelo = modeloPorLinea.get(Number(linea.id_orden_detalle));
      if (!destinosPorModelo.has(idModelo)) destinosPorModelo.set(idModelo, []);
      destinosPorModelo.get(idModelo).push({ item, id_orden_detalle: Number(linea.id_orden_detalle) });
    }
  }
  asignarCajas(cajas, preparados, (clave) => {
    const destinos = destinosPorModelo.get(clave) || [];
    if (!destinos.length) throw fail('Una caja contiene un modelo que no forma parte de esta reposición.');
    if (destinos.length > 1) {
      throw fail('La reposición de un modelo se reparte entre varias órdenes; regístrala desde cada orden para asignar sus cajas.', 409);
    }
    return destinos[0];
  });
}

// Inserta las cajas de todos los lotes con consultas agrupadas: un bloqueo del contador, una inserción
// de cajas, una lectura de sus ids y una inserción de contenidos. Debe llamarse después de insertarLotes
// (que bloquea secuencias_codigo_recepcion y deja item.detallesGuardados) y dentro de su transacción.
export async function insertarCajasRecepcion(conn, preparados, idsRecepcion) {
  const total = preparados.reduce((suma, item) => suma + (item.cajas?.length || 0), 0);
  if (!total) return [];
  try {
    const codigos = await reservarCodigosCaja(conn, 'CR', total);
    const filasCaja = [];
    const pendientes = [];
    let indice = 0;
    preparados.forEach((item, posicion) => {
      for (const caja of item.cajas || []) {
        const codigo = codigos[indice++];
        filasCaja.push([codigo, idsRecepcion[posicion], caja.numero_caja, caja.observaciones]);
        pendientes.push({ codigo, item, caja });
      }
    });
    await conn.query('/* cajas:insertar_cajas */ INSERT INTO recepcion_cajas (codigo,id_recepcion,numero_caja,observaciones) VALUES ?', [filasCaja]);
    const [guardadas] = await conn.query('/* cajas:ids_cajas */ SELECT id_recepcion_caja,codigo FROM recepcion_cajas WHERE codigo IN (?)', [codigos]);
    const idPorCodigo = new Map(guardadas.map(fila => [fila.codigo, Number(fila.id_recepcion_caja)]));
    const filasContenido = pendientes.flatMap(({ codigo, item, caja }) => caja.contenidos.map((contenido) => {
      const idCaja = idPorCodigo.get(codigo);
      const idDetalle = item.detallesGuardados?.get(contenido.id_orden_detalle);
      if (!idCaja || !idDetalle) throw fail('No se pudo relacionar una caja con su lote.', 500);
      return [idCaja, idDetalle, contenido.cantidad_recibida, contenido.cantidad_conforme, contenido.cantidad_danada, contenido.cantidad_incorrecta];
    }));
    await conn.query(`/* cajas:insertar_contenidos */ INSERT INTO recepcion_caja_contenidos
      (id_recepcion_caja,id_recepcion_detalle,cantidad_recibida,cantidad_conforme,cantidad_danada,cantidad_incorrecta) VALUES ?`, [filasContenido]);
    return codigos;
  } catch (error) {
    if (error?.code === TABLA_FALTANTE) throw tablasFaltantes();
    throw error;
  }
}

// Forma comparable de un conjunto de cajas: el orden de las cajas y de sus filas no importa.
function huella(cajas, porModelo) {
  return cajas.map(caja => JSON.stringify({
    o: caja.observaciones || null,
    c: caja.contenidos.map(c => (porModelo ? [c.clave, c.cantidad_recibida]
      : [c.clave, c.cantidad_recibida, c.cantidad_conforme, c.cantidad_danada, c.cantidad_incorrecta]))
      .sort((a, b) => a[0] - b[0]),
  })).sort().join('|');
}

// Reintento con la misma clave de operación: el lote ya existe y sus líneas coinciden (buscarRepetida).
// Se devuelve el resultado guardado solo si las cajas también coinciden; si no, 409.
export async function verificarCajasRepetidas(conn, idsRecepcion, cajas, modo) {
  const porModelo = modo === 'reposicion';
  let filas = [];
  try {
    [filas] = await conn.query(`/* cajas:cajas_repetidas */ SELECT rc.id_recepcion_caja,rc.observaciones,rd.id_orden_detalle,od.id_modelo,
        rcc.cantidad_recibida,rcc.cantidad_conforme,rcc.cantidad_danada,rcc.cantidad_incorrecta
      FROM recepcion_cajas rc JOIN recepcion_caja_contenidos rcc ON rcc.id_recepcion_caja=rc.id_recepcion_caja
      JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=rcc.id_recepcion_detalle
      JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
      WHERE rc.id_recepcion IN (?) ORDER BY rc.id_recepcion,rc.numero_caja,rd.id_orden_detalle`, [idsRecepcion]);
  } catch (error) {
    // Sin las tablas no puede haber cajas guardadas.
    if (error?.code !== TABLA_FALTANTE) throw error;
  }
  const guardadas = new Map();
  for (const fila of filas) {
    const id = Number(fila.id_recepcion_caja);
    if (!guardadas.has(id)) guardadas.set(id, { observaciones: fila.observaciones, contenidos: [] });
    const clave = Number(porModelo ? fila.id_modelo : fila.id_orden_detalle);
    const existente = guardadas.get(id).contenidos.find(contenido => contenido.clave === clave);
    const contenido = { clave,
      cantidad_recibida: Number(fila.cantidad_recibida), cantidad_conforme: Number(fila.cantidad_conforme),
      cantidad_danada: Number(fila.cantidad_danada), cantidad_incorrecta: Number(fila.cantidad_incorrecta) };
    if (existente) for (const campo of ['cantidad_recibida','cantidad_conforme','cantidad_danada','cantidad_incorrecta']) existente[campo] += contenido[campo];
    else guardadas.get(id).contenidos.push(contenido);
  }
  if (huella([...guardadas.values()], porModelo) !== huella(cajas || [], porModelo)) {
    throw fail('La clave de operación ya se utilizó con otras cajas.', 409);
  }
}

function origenPublico() {
  try { return getAppPublicUrl(); } catch { return null; }
}

// Cajas de varios lotes con una sola consulta: Map(id_recepcion → cajas[]).
// Si la base aún no tiene las tablas (script de la Fase 2 sin ejecutar), los lotes se muestran sin cajas.
export async function cargarCajasPorRecepcion(conn, idsRecepcion) {
  const resultado = new Map();
  const ids = [...new Set(idsRecepcion.map(Number))];
  if (!ids.length) return resultado;
  let filas;
  try {
    [filas] = await conn.query(`/* cajas:cajas_lotes */ SELECT rc.id_recepcion,rc.id_recepcion_caja,rc.codigo,rc.numero_caja,rc.observaciones,
        rcc.id_recepcion_detalle,rd.id_orden_detalle,od.id_modelo,m.nombre_modelo AS modelo,m.presentacion,
        rcc.cantidad_recibida,rcc.cantidad_conforme,rcc.cantidad_danada,rcc.cantidad_incorrecta
      FROM recepcion_cajas rc JOIN recepcion_caja_contenidos rcc ON rcc.id_recepcion_caja=rc.id_recepcion_caja
      JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=rcc.id_recepcion_detalle
      JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
      JOIN modelos m ON m.id_modelo=od.id_modelo
      WHERE rc.id_recepcion IN (?) ORDER BY rc.id_recepcion,rc.numero_caja,rd.id_orden_detalle`, [ids]);
  } catch (error) {
    if (error?.code === TABLA_FALTANTE) return resultado;
    throw error;
  }
  const origen = filas.length ? origenPublico() : null;
  const porCaja = new Map();
  for (const fila of filas) {
    const idCaja = Number(fila.id_recepcion_caja);
    let caja = porCaja.get(idCaja);
    if (!caja) {
      caja = { id_recepcion_caja: idCaja, codigo: fila.codigo, numero_caja: Number(fila.numero_caja),
        observaciones: fila.observaciones || null, url: origen ? construirUrlCaja(fila.codigo, origen) : null, contenidos: [] };
      porCaja.set(idCaja, caja);
      const idRecepcion = Number(fila.id_recepcion);
      if (!resultado.has(idRecepcion)) resultado.set(idRecepcion, []);
      resultado.get(idRecepcion).push(caja);
    }
    caja.contenidos.push({ id_recepcion_detalle: Number(fila.id_recepcion_detalle), id_orden_detalle: Number(fila.id_orden_detalle),
      id_modelo: Number(fila.id_modelo), modelo: fila.modelo, presentacion: fila.presentacion,
      cantidad_recibida: Number(fila.cantidad_recibida), cantidad_conforme: Number(fila.cantidad_conforme),
      cantidad_danada: Number(fila.cantidad_danada), cantidad_incorrecta: Number(fila.cantidad_incorrecta) });
  }
  return resultado;
}
