import { pool as poolPredeterminado } from '../config/db.js';
import { catalogoModelosSql } from './catalogoCompraService.js';
import { withModelImageUrl } from './modelImageService.js';
import {
  ESTADOS_DISTRIBUCION, disponibleLote, estadoDistribucion, extraDistribuida,
  pendienteDistribucion, porcentajeAvance, requeridaPlanificada,
} from '../../public/js/shared/distribucionCalculos.js';
import { ESTADOS_DESPACHO_BLOQUEANTE } from '../../public/js/shared/despachoCalculos.js';
import { registrarAuditoria } from './auditoriaService.js';

// Distribución física: clasifica unidades conformes de lotes confirmados (REC/REP) hacia
// la distribución planificada (orden_distribuciones) mediante recepcion_asignaciones.
// No crea ni modifica orden_distribuciones y nunca escribe en movimientos_inventario:
// la salida del Kardex corresponde únicamente al despacho confirmado.
// Un contrato con despacho Pendiente o Confirmado no recibe nuevas distribuciones.

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const MAX_ENTERO = 2147483647;
const MAX_ASIGNACIONES = 100;
const MAX_OBSERVACION = 255;
// Solo órdenes aprobadas pueden tener recepciones confirmadas; Cancelada nunca se distribuye.
export const ESTADOS_ORDEN_DISTRIBUIBLE = Object.freeze(['Aprobada', 'Parcialmente recibida', 'Recibida']);

const n = value => Number(value) || 0;
const idValido = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_ENTERO;
const sumar = (mapa, clave, valor) => mapa.set(clave, (mapa.get(clave) || 0) + valor);
const total = (filas, campo) => filas.reduce((suma, fila) => suma + n(fila[campo]), 0);
const clavePar = (idLote, idDistribucion) => `${idLote}:${idDistribucion}`;

// Valida la entrada antes de abrir una transacción. Cada asignación indica la cantidad
// acumulada del par lote/contrato que el usuario vio (cantidad_actual) y la que desea
// alcanzar (cantidad_objetivo): así un reintento de la misma operación no se duplica.
export function normalizarAsignaciones(body) {
  const lineas = body?.asignaciones;
  if (!Array.isArray(lineas) || !lineas.length || lineas.length > MAX_ASIGNACIONES) {
    throw fail(`Indica entre 1 y ${MAX_ASIGNACIONES} asignaciones.`);
  }
  const pares = new Set();
  return lineas.map((linea) => {
    const { id_recepcion_detalle, id_distribucion, cantidad_actual, cantidad_objetivo } = linea ?? {};
    if (!idValido(id_recepcion_detalle) || !idValido(id_distribucion)) throw fail('Selecciona un lote y un contrato válidos.');
    if (!Number.isSafeInteger(cantidad_actual) || cantidad_actual < 0
      || !Number.isSafeInteger(cantidad_objetivo) || cantidad_objetivo > MAX_ENTERO) {
      throw fail('Las cantidades deben ser números enteros.');
    }
    if (cantidad_objetivo <= cantidad_actual) throw fail('La cantidad a distribuir debe ser un entero mayor que cero.');
    const clave = clavePar(id_recepcion_detalle, id_distribucion);
    if (pares.has(clave)) throw fail('Hay asignaciones repetidas para el mismo lote y contrato.');
    pares.add(clave);
    const nota = linea.observaciones;
    if (nota != null && typeof nota !== 'string') throw fail('La observación no es válida.');
    const observaciones = nota?.trim() || null;
    if (observaciones && observaciones.length > MAX_OBSERVACION) throw fail(`La observación admite hasta ${MAX_OBSERVACION} caracteres.`);
    return { id_recepcion_detalle, id_distribucion, cantidad_actual, cantidad_objetivo, observaciones };
  });
}

// Reglas de negocio de una operación, sobre datos ya bloqueados dentro de la transacción.
// lotes y distribuciones son Map por id; asignaciones son las filas existentes de recepcion_asignaciones.
export function planificarAsignaciones({ idOrden = null, idSolicitud = null, solicitudes, lotes, distribuciones, asignaciones }) {
  for (const solicitud of solicitudes) {
    const lote = lotes.get(solicitud.id_recepcion_detalle);
    const distribucion = distribuciones.get(solicitud.id_distribucion);
    if (!lote) throw fail('El lote de recepción seleccionado no existe.', 404);
    if (!distribucion) throw fail('La distribución planificada seleccionada no existe.', 404);
    if (idSolicitud != null
      ? n(lote.id_solicitud) !== idSolicitud || n(lote.id_orden_linea) !== n(distribucion.id_orden)
      : n(lote.id_orden_linea) !== idOrden) throw fail('El lote no corresponde a esta compra y a la línea original seleccionada.', 409);
    if (idSolicitud != null && !ESTADOS_ORDEN_DISTRIBUIBLE.includes(distribucion.estado_orden)) {
      throw fail('El pedido original de esta distribución no está habilitado para distribuir unidades.', 409);
    }
    if (lote.estado !== 'Confirmada') {
      throw fail(`El lote ${lote.codigo_lote} no está confirmado; solo se distribuyen recepciones confirmadas.`, 409);
    }
    if (idSolicitud != null ? n(distribucion.id_solicitud) !== idSolicitud : n(distribucion.id_orden) !== idOrden) {
      throw fail('La distribución planificada no pertenece a esta compra.', 409);
    }
    if (n(distribucion.id_modelo) !== n(distribucion.id_modelo_contrato)) {
      throw fail('La distribución planificada no coincide con el modelo del contrato.', 409);
    }
    if (n(lote.id_orden_detalle) !== n(distribucion.id_orden_detalle) || n(lote.id_modelo) !== n(distribucion.id_modelo)) {
      throw fail(`El lote ${lote.codigo_lote} y el contrato seleccionado no corresponden a la misma línea de compra y modelo.`, 409);
    }
  }

  const vistas = new Set(), porLote = new Map(), porDistribucion = new Map(), porPar = new Map();
  for (const fila of asignaciones) {
    if (vistas.has(n(fila.id_asignacion))) continue;
    vistas.add(n(fila.id_asignacion));
    const cantidad = n(fila.cantidad_clasificada);
    sumar(porLote, n(fila.id_recepcion_detalle), cantidad);
    sumar(porDistribucion, n(fila.id_distribucion), cantidad);
    sumar(porPar, clavePar(n(fila.id_recepcion_detalle), n(fila.id_distribucion)), cantidad);
  }

  const actuales = solicitudes.map(s => porPar.get(clavePar(s.id_recepcion_detalle, s.id_distribucion)) || 0);
  // Reintento de una operación ya guardada: todos los pares están en su objetivo.
  if (solicitudes.every((s, i) => actuales[i] === s.cantidad_objetivo)) return { repetida: true, inserciones: [] };
  if (solicitudes.some((s, i) => actuales[i] !== s.cantidad_actual)) {
    throw fail('Las cantidades distribuidas cambiaron mientras revisabas la operación. Actualiza la vista e inténtalo nuevamente.', 409);
  }

  const inserciones = solicitudes.map(s => ({
    id_recepcion_detalle: s.id_recepcion_detalle, id_distribucion: s.id_distribucion,
    cantidad: s.cantidad_objetivo - s.cantidad_actual, observaciones: s.observaciones,
  }));
  const nuevosLote = new Map(), nuevosDistribucion = new Map();
  for (const item of inserciones) {
    sumar(nuevosLote, item.id_recepcion_detalle, item.cantidad);
    sumar(nuevosDistribucion, item.id_distribucion, item.cantidad);
  }
  for (const [id, agregada] of nuevosLote) {
    const lote = lotes.get(id);
    const distribuida = porLote.get(id) || 0;
    if (distribuida + agregada > n(lote.cantidad_conforme)) {
      const libre = disponibleLote({ cantidad_conforme: lote.cantidad_conforme, cantidad_distribuida: distribuida });
      throw fail(`El lote ${lote.codigo_lote} solo tiene ${libre} unidades conformes disponibles.`, 409);
    }
  }
  for (const [id, agregada] of nuevosDistribucion) {
    const distribucion = distribuciones.get(id);
    const distribuida = porDistribucion.get(id) || 0;
    if (distribuida + agregada > n(distribucion.cantidad_asignada)) {
      const pendiente = pendienteDistribucion({ cantidad_asignada: distribucion.cantidad_asignada, cantidad_distribuida: distribuida });
      throw fail(`El contrato${distribucion.colegio ? ` ${distribucion.colegio}` : ''} solo tiene ${pendiente} unidades pendientes de distribuir en esta línea.`, 409);
    }
  }
  return { repetida: false, inserciones };
}

function numerosLinea(linea) {
  return withModelImageUrl({ ...linea, id_orden_detalle: n(linea.id_orden_detalle), id_modelo: n(linea.id_modelo),
    cantidad_pedida: n(linea.cantidad_pedida) });
}

// Calcula disponibles por lote, avance por distribución planificada y totales por línea.
export function construirDetalleOrden({ cabecera, lineas, distribuciones, lotes, asignaciones }) {
  const alertas = [];
  const porLote = new Map(), porDistribucion = new Map(), porPar = new Map();
  for (const fila of asignaciones) {
    const cantidad = n(fila.cantidad_clasificada);
    sumar(porLote, n(fila.id_recepcion_detalle), cantidad);
    sumar(porDistribucion, n(fila.id_distribucion), cantidad);
    sumar(porPar, clavePar(n(fila.id_recepcion_detalle), n(fila.id_distribucion)), cantidad);
    if (n(fila.linea_lote) !== n(fila.linea_distribucion)) {
      alertas.push(`La asignación #${n(fila.id_asignacion)} relaciona un lote y un contrato de líneas de compra distintas.`);
    }
    if (fila.estado_lote !== 'Confirmada') alertas.push(`La asignación #${n(fila.id_asignacion)} procede de un lote no confirmado.`);
  }

  const lineasBase = lineas.map(numerosLinea);
  const lineaPorId = new Map(lineasBase.map(linea => [linea.id_orden_detalle, linea]));
  const lotesDetalle = lotes.map((lote) => {
    const id = n(lote.id_recepcion_detalle);
    const linea = lineaPorId.get(n(lote.id_orden_detalle));
    const distribuida = porLote.get(id) || 0;
    if (distribuida > n(lote.cantidad_conforme)) alertas.push(`El lote ${lote.codigo_lote} tiene más unidades distribuidas que conformes.`);
    return { ...lote, id_recepcion_detalle: id, id_recepcion: n(lote.id_recepcion), id_orden_detalle: n(lote.id_orden_detalle),
      id_modelo: linea?.id_modelo ?? null, modelo: linea?.modelo ?? null, presentacion: linea?.presentacion ?? null,
      cantidad_recibida: n(lote.cantidad_recibida), cantidad_conforme: n(lote.cantidad_conforme),
      cantidad_danada: n(lote.cantidad_danada), cantidad_incorrecta: n(lote.cantidad_incorrecta),
      cantidad_distribuida: distribuida,
      cantidad_disponible: disponibleLote({ cantidad_conforme: lote.cantidad_conforme, cantidad_distribuida: distribuida }) };
  });

  const distribucionesDetalle = distribuciones.map((fila) => {
    const id = n(fila.id_distribucion);
    const distribuida = porDistribucion.get(id) || 0;
    const plan = { cantidad_asignada: n(fila.cantidad_asignada), cantidad_extra: n(fila.cantidad_extra), cantidad_distribuida: distribuida };
    if (n(fila.id_modelo) !== n(fila.id_modelo_contrato)) alertas.push(`La distribución #${id} no coincide con el modelo del contrato.`);
    if (distribuida > plan.cantidad_asignada) alertas.push(`La distribución #${id} supera la cantidad asignada al contrato.`);
    const linea = lineaPorId.get(n(fila.id_orden_detalle));
    return { ...fila, id_distribucion: id, id_orden_detalle: n(fila.id_orden_detalle), id_detalle_contrato: n(fila.id_detalle_contrato),
      id_contrato: n(fila.id_contrato), id_contrato_api: fila.id_contrato_api == null ? null : n(fila.id_contrato_api),
      id_modelo: n(fila.id_modelo), id_modelo_contrato: n(fila.id_modelo_contrato), modelo: linea?.modelo ?? null,
      cantidad_requerida_contrato: n(fila.cantidad_requerida_contrato),
      ...plan, cantidad_requerida: requeridaPlanificada(plan), cantidad_extra_distribuida: extraDistribuida(plan),
      cantidad_pendiente: pendienteDistribucion(plan) };
  });

  const lineasDetalle = lineasBase.map((linea) => {
    const lotesLinea = lotesDetalle.filter(lote => lote.id_orden_detalle === linea.id_orden_detalle);
    const planesLinea = distribucionesDetalle.filter(d => d.id_orden_detalle === linea.id_orden_detalle);
    const resumen = {
      cantidad_asignada: total(planesLinea, 'cantidad_asignada'), cantidad_extra: total(planesLinea, 'cantidad_extra'),
      cantidad_conforme: total(lotesLinea, 'cantidad_conforme'), cantidad_distribuida: total(lotesLinea, 'cantidad_distribuida'),
      cantidad_disponible: total(lotesLinea, 'cantidad_disponible'), cantidad_pendiente: total(planesLinea, 'cantidad_pendiente'),
    };
    return { ...linea, ...resumen, cantidad_por_recibir: Math.max(0, resumen.cantidad_asignada - resumen.cantidad_conforme),
      estado: estadoDistribucion(resumen) };
  });
  const disponiblePorLinea = new Map(lineasDetalle.map(linea => [linea.id_orden_detalle, linea.cantidad_disponible]));
  for (const plan of distribucionesDetalle) {
    plan.estado = estadoDistribucion({ ...plan, cantidad_disponible: disponiblePorLinea.get(plan.id_orden_detalle) || 0 });
  }

  const lotePorId = new Map(lotesDetalle.map(lote => [lote.id_recepcion_detalle, lote]));
  const planPorId = new Map(distribucionesDetalle.map(plan => [plan.id_distribucion, plan]));
  const historial = asignaciones.map((fila) => {
    const lote = lotePorId.get(n(fila.id_recepcion_detalle));
    const plan = planPorId.get(n(fila.id_distribucion));
    return { id_asignacion: n(fila.id_asignacion), id_recepcion_detalle: n(fila.id_recepcion_detalle),
      id_distribucion: n(fila.id_distribucion), cantidad: n(fila.cantidad_clasificada),
      fecha_clasificacion: fila.fecha_clasificacion, observaciones: fila.observaciones ?? null,
      codigo_lote: lote?.codigo_lote ?? fila.codigo_lote ?? null, tipo_lote: lote?.tipo_lote ?? null,
      modelo: plan?.modelo ?? lote?.modelo ?? null, colegio: plan?.colegio ?? null, id_contrato_api: plan?.id_contrato_api ?? null };
  });

  const resumen = {
    cantidad_comprada: total(lineasDetalle, 'cantidad_pedida'), cantidad_asignada: total(lineasDetalle, 'cantidad_asignada'),
    cantidad_extra: total(lineasDetalle, 'cantidad_extra'), cantidad_conforme: total(lineasDetalle, 'cantidad_conforme'),
    cantidad_distribuida: total(lineasDetalle, 'cantidad_distribuida'), cantidad_disponible: total(lineasDetalle, 'cantidad_disponible'),
    cantidad_pendiente: total(lineasDetalle, 'cantidad_pendiente'), cantidad_por_recibir: total(lineasDetalle, 'cantidad_por_recibir'),
  };
  return {
    ...cabecera, id_orden: cabecera.id_orden == null ? null : n(cabecera.id_orden), id_solicitud: cabecera.id_solicitud == null ? null : n(cabecera.id_solicitud),
    resumen: { ...resumen, estado: estadoDistribucion(resumen) },
    lineas: lineasDetalle, distribuciones: distribucionesDetalle, lotes: lotesDetalle,
    pares: [...porPar].map(([clave, cantidad]) => {
      const [id_recepcion_detalle, id_distribucion] = clave.split(':').map(Number);
      return { id_recepcion_detalle, id_distribucion, cantidad };
    }),
    historial, alertas: [...new Set(alertas)],
  };
}

// Distribución de un lote confirmado: cada modelo del lote con los contratos planificados de su línea de compra.
// Reutiliza construirDetalleOrden, de modo que lote y orden comparten exactamente los mismos saldos.
export function construirDetalleLote(detalleOrden, recepcion) {
  const idRecepcion = n(recepcion.id_recepcion);
  const lotes = detalleOrden.lotes.filter(lote => lote.id_recepcion === idRecepcion);
  const idsLote = new Set(lotes.map(lote => lote.id_recepcion_detalle));
  const pares = detalleOrden.pares.filter(par => idsLote.has(par.id_recepcion_detalle));
  const desdeLote = new Map(pares.map(par => [clavePar(par.id_recepcion_detalle, par.id_distribucion), par.cantidad]));
  const habilitada = ESTADOS_ORDEN_DISTRIBUIBLE.includes(detalleOrden.estado_orden);
  const modelos = lotes.map((lote) => {
    const contratos = detalleOrden.distribuciones.filter(plan => plan.id_orden_detalle === lote.id_orden_detalle)
      .map(plan => ({ ...plan, cantidad_desde_lote: desdeLote.get(clavePar(lote.id_recepcion_detalle, plan.id_distribucion)) || 0,
        completa: plan.cantidad_asignada > 0 && plan.cantidad_pendiente === 0 }));
    const pendienteContratos = total(contratos, 'cantidad_pendiente');
    return { ...lote, contratos, cantidad_pendiente_contratos: pendienteContratos,
      // Conformes que no tienen contrato pendiente: quedan como excedente y nunca se asignan solas.
      cantidad_sin_contrato: Math.max(0, lote.cantidad_disponible - pendienteContratos) };
  });
  const resumen = { cantidad_recibida: total(modelos, 'cantidad_recibida'), cantidad_conforme: total(modelos, 'cantidad_conforme'),
    cantidad_distribuida: total(modelos, 'cantidad_distribuida'), cantidad_disponible: total(modelos, 'cantidad_disponible') };
  return {
    id_recepcion: idRecepcion, codigo_lote: recepcion.codigo_lote, tipo_lote: recepcion.tipo_lote, estado: recepcion.estado,
    fecha_recepcion: recepcion.fecha_recepcion, responsable: recepcion.responsable ?? null,
    id_orden: detalleOrden.id_orden, id_solicitud: recepcion.id_solicitud ?? null,
    codigo_orden: detalleOrden.codigo_orden, estado_orden: detalleOrden.estado_orden,
    proveedor: detalleOrden.proveedor, codigo_solicitud: detalleOrden.codigo_solicitud ?? null,
    habilitada, resumen, modelos, pares, alertas: detalleOrden.alertas,
  };
}

export function resumirOrden(fila) {
  const cantidades = {
    cantidad_modelos: n(fila.cantidad_modelos), cantidad_comprada: n(fila.cantidad_comprada),
    cantidad_asignada: n(fila.cantidad_asignada), cantidad_extra: n(fila.cantidad_extra),
    cantidad_conforme: n(fila.cantidad_conforme), cantidad_distribuida: n(fila.cantidad_distribuida),
  };
  const cantidad_disponible = disponibleLote(cantidades);
  return { ...fila, id_orden: n(fila.id_orden), id_solicitud: fila.id_solicitud == null ? null : n(fila.id_solicitud),
    ...cantidades, cantidad_disponible, cantidad_pendiente: pendienteDistribucion(cantidades),
    cantidad_por_recibir: Math.max(0, cantidades.cantidad_asignada - cantidades.cantidad_conforme),
    estado_distribucion: estadoDistribucion({ ...cantidades, cantidad_disponible }) };
}

// Avance por línea contractual (id_detalle_contrato): es la unidad que usará Preparación.
// Se muestra la versión vigente de cada contrato/modelo y cualquier versión histórica con compras.
export function construirAvanceContratos(detalles, distribuciones) {
  const porDetalle = new Map();
  for (const fila of distribuciones) {
    const id = n(fila.id_detalle_contrato);
    if (!porDetalle.has(id)) porDetalle.set(id, []);
    porDetalle.get(id).push(fila);
  }
  const contratos = new Map();
  for (const detalle of detalles) {
    const filas = porDetalle.get(n(detalle.id_detalle_contrato)) || [];
    const vigente = Boolean(Number(detalle.vigente));
    if (!vigente && !filas.length) continue;
    const idContrato = n(detalle.id_contrato);
    if (!contratos.has(idContrato)) {
      contratos.set(idContrato, { id_contrato: idContrato, id_contrato_api: detalle.id_contrato_api == null ? null : n(detalle.id_contrato_api),
        colegio: detalle.colegio, fecha_entrega: detalle.fecha_entrega ?? null, lineas: [] });
    }
    const planes = filas.map((fila) => {
      const plan = { cantidad_asignada: n(fila.cantidad_asignada), cantidad_extra: n(fila.cantidad_extra),
        cantidad_distribuida: n(fila.cantidad_distribuida) };
      const disponible_linea = disponibleLote({ cantidad_conforme: fila.conforme_linea, cantidad_distribuida: fila.distribuida_linea });
      const pendiente = pendienteDistribucion(plan);
      return { id_distribucion: n(fila.id_distribucion), id_orden_detalle: n(fila.id_orden_detalle), id_orden: n(fila.id_orden),
        codigo_orden: fila.codigo_orden, estado_orden: fila.estado_orden, proveedor: fila.proveedor, ...plan,
        cantidad_requerida: requeridaPlanificada(plan), cantidad_extra_distribuida: extraDistribuida(plan),
        cantidad_pendiente: pendiente, cantidad_conforme_linea: n(fila.conforme_linea), cantidad_disponible_linea: disponible_linea,
        cantidad_disponible: Math.min(pendiente, disponible_linea) };
    });
    const conformePorLinea = new Map(planes.map(plan => [plan.id_orden_detalle, plan.cantidad_conforme_linea]));
    const resumen = { cantidad_asignada: total(planes, 'cantidad_asignada'), cantidad_extra: total(planes, 'cantidad_extra'),
      cantidad_distribuida: total(planes, 'cantidad_distribuida'), cantidad_disponible: total(planes, 'cantidad_disponible') };
    contratos.get(idContrato).lineas.push({
      id_detalle_contrato: n(detalle.id_detalle_contrato), id_modelo: n(detalle.id_modelo), modelo: detalle.modelo,
      presentacion: detalle.presentacion ?? null, tipo: detalle.tipo ?? null, categoria: detalle.categoria ?? null,
      cantidad_requerida: n(detalle.cantidad_requerida), version_vigente: vigente, ...resumen,
      cantidad_conforme_lineas: [...conformePorLinea.values()].reduce((suma, valor) => suma + valor, 0),
      cantidad_extra_distribuida: total(planes, 'cantidad_extra_distribuida'),
      // Conforme atribuible al contrato: lo ya distribuido más lo que aún puede clasificarse (sin exceder lo asignado).
      cantidad_conforme: resumen.cantidad_distribuida + resumen.cantidad_disponible,
      cantidad_pendiente: pendienteDistribucion(resumen),
      // Preparación deberá completar exactamente lo distribuido, extras incluidas.
      cantidad_para_preparar: resumen.cantidad_distribuida,
      porcentaje_avance: porcentajeAvance(resumen),
      estado: estadoDistribucion(resumen), distribuciones: planes,
    });
  }
  return [...contratos.values()].map((contrato) => {
    const resumen = { cantidad_requerida: total(contrato.lineas, 'cantidad_requerida'),
      cantidad_extra: total(contrato.lineas, 'cantidad_extra'), cantidad_asignada: total(contrato.lineas, 'cantidad_asignada'),
      cantidad_distribuida: total(contrato.lineas, 'cantidad_distribuida'), cantidad_disponible: total(contrato.lineas, 'cantidad_disponible'),
      cantidad_conforme: total(contrato.lineas, 'cantidad_conforme'), cantidad_pendiente: total(contrato.lineas, 'cantidad_pendiente') };
    return { ...contrato, cantidad_modelos: new Set(contrato.lineas.map(linea => linea.id_modelo)).size, ...resumen,
      porcentaje_avance: porcentajeAvance(resumen), estado: estadoDistribucion(resumen),
      distribucion_completa: resumen.cantidad_asignada > 0 && resumen.cantidad_pendiente === 0 };
  });
}

const SQL_ORDENES = `/* distribucion:listar_ordenes */
  SELECT o.id_orden,o.codigo AS codigo_orden,o.estado AS estado_orden,DATE_FORMAT(o.fecha_emision,'%Y-%m-%d') AS fecha_emision,
    p.razon_social AS proveedor,so.id_solicitud,s.codigo AS codigo_solicitud,COALESCE(pla.colegios,'') AS colegios,
    COALESCE(ped.modelos,0) AS cantidad_modelos,COALESCE(ped.unidades,0) AS cantidad_comprada,
    COALESCE(pla.asignada,0) AS cantidad_asignada,COALESCE(pla.extra,0) AS cantidad_extra,
    COALESCE(rec.conforme,0) AS cantidad_conforme,COALESCE(cla.distribuida,0) AS cantidad_distribuida
  FROM ordenes_compra o
  JOIN proveedores p ON p.id_proveedor=o.id_proveedor
  JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
  JOIN solicitudes_cotizacion s ON s.id_solicitud=so.id_solicitud
  LEFT JOIN (SELECT id_orden,COUNT(*) AS modelos,SUM(cantidad_pedida) AS unidades FROM orden_detalles GROUP BY id_orden) ped
    ON ped.id_orden=o.id_orden
  LEFT JOIN (SELECT od.id_orden,SUM(d.cantidad_asignada) AS asignada,SUM(d.cantidad_extra) AS extra,
      GROUP_CONCAT(DISTINCT cr.cliente_colegio ORDER BY cr.cliente_colegio SEPARATOR ' / ') AS colegios
    FROM orden_distribuciones d JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle
    JOIN contrato_detalles cd ON cd.id_detalle_contrato=d.id_detalle_contrato
    JOIN contratos_referencia cr ON cr.id_contrato=cd.id_contrato GROUP BY od.id_orden) pla ON pla.id_orden=o.id_orden
  LEFT JOIN (SELECT od.id_orden,SUM(rd.cantidad_conforme) AS conforme FROM recepcion_detalles rd
    JOIN recepciones r ON r.id_recepcion=rd.id_recepcion AND r.estado='Confirmada'
    JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle GROUP BY od.id_orden) rec ON rec.id_orden=o.id_orden
  LEFT JOIN (SELECT od.id_orden,SUM(ra.cantidad_clasificada) AS distribuida FROM recepcion_asignaciones ra
    JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=ra.id_recepcion_detalle
    JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle GROUP BY od.id_orden) cla ON cla.id_orden=o.id_orden
  WHERE o.estado IN (?)
  ORDER BY o.fecha_emision DESC,o.id_orden DESC`;

async function cargarDetalleOrden(conn, idOrden) {
  const [[cabecera]] = await conn.query(`/* distribucion:orden_cabecera */
    SELECT o.id_orden,o.codigo AS codigo_orden,o.estado AS estado_orden,DATE_FORMAT(o.fecha_emision,'%Y-%m-%d') AS fecha_emision,
      p.razon_social AS proveedor,so.id_solicitud,s.codigo AS codigo_solicitud
    FROM ordenes_compra o JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    JOIN solicitudes_cotizacion s ON s.id_solicitud=so.id_solicitud
    WHERE o.id_orden=?`, [idOrden]);
  if (!cabecera) throw fail('Orden de compra no encontrada o aún no enviada al proveedor.', 404);
  const [lineas] = await conn.query(`/* distribucion:orden_lineas */
    SELECT od.id_orden_detalle,od.id_modelo,m.nombre AS modelo,m.presentacion,m.tipo,m.categoria,m.imagen_path,od.cantidad_pedida
    FROM orden_detalles od JOIN ${catalogoModelosSql} m ON m.id_modelo=od.id_modelo
    WHERE od.id_orden=? ORDER BY m.categoria,m.nombre,od.id_orden_detalle`, [idOrden]);
  const [distribuciones] = await conn.query(`/* distribucion:orden_distribuciones */
    SELECT d.id_distribucion,d.id_orden_detalle,d.id_detalle_contrato,d.cantidad_asignada,d.cantidad_extra,
      od.id_modelo,cd.id_modelo AS id_modelo_contrato,cd.cantidad_requerida AS cantidad_requerida_contrato,
      cr.id_contrato,cr.id_contrato_api,cr.cliente_colegio AS colegio,DATE_FORMAT(cr.fecha_entrega,'%Y-%m-%d') AS fecha_entrega
    FROM orden_distribuciones d JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle
    JOIN contrato_detalles cd ON cd.id_detalle_contrato=d.id_detalle_contrato
    JOIN contratos_referencia cr ON cr.id_contrato=cd.id_contrato
    WHERE od.id_orden=? ORDER BY cr.cliente_colegio,cr.id_contrato,d.id_distribucion`, [idOrden]);
  // Solo lotes confirmados: los borradores y cancelados nunca aportan unidades disponibles.
  const [lotes] = await conn.query(`/* distribucion:orden_lotes */
    SELECT rd.id_recepcion_detalle,rd.id_recepcion,rd.id_orden_detalle,od.id_orden AS id_orden_linea,r.id_solicitud,r.codigo_lote,r.tipo_lote,r.fecha_recepcion,r.responsable,
      rd.cantidad_recibida,rd.cantidad_conforme,rd.cantidad_danada,rd.cantidad_incorrecta
    FROM recepcion_detalles rd JOIN recepciones r ON r.id_recepcion=rd.id_recepcion
    JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    WHERE od.id_orden=? AND r.estado='Confirmada'
    ORDER BY r.fecha_recepcion,r.id_recepcion,rd.id_recepcion_detalle`, [idOrden]);
  const [asignaciones] = await conn.query(`/* distribucion:orden_asignaciones */
    SELECT ra.id_asignacion,ra.id_recepcion_detalle,ra.id_distribucion,ra.cantidad_clasificada,ra.fecha_clasificacion,ra.observaciones,
      r.codigo_lote,r.estado AS estado_lote,rd.id_orden_detalle AS linea_lote,d.id_orden_detalle AS linea_distribucion
    FROM recepcion_asignaciones ra
    JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=ra.id_recepcion_detalle
    JOIN recepciones r ON r.id_recepcion=rd.id_recepcion
    JOIN orden_distribuciones d ON d.id_distribucion=ra.id_distribucion
    JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle
    WHERE od.id_orden=?
    ORDER BY ra.fecha_clasificacion DESC,ra.id_asignacion DESC`, [idOrden]);
  return construirDetalleOrden({ cabecera, lineas, distribuciones, lotes, asignaciones });
}

async function cargarDetalleSolicitud(conn, idSolicitud) {
  const [ordenes] = await conn.query(`SELECT o.id_orden,o.codigo AS codigo_orden,o.estado AS estado_orden,
      DATE_FORMAT(o.fecha_emision,'%Y-%m-%d') AS fecha_emision,p.razon_social AS proveedor,
      s.id_solicitud,s.codigo AS codigo_solicitud
    FROM solicitud_ordenes so JOIN ordenes_compra o ON o.id_orden=so.id_orden
    JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    JOIN solicitudes_cotizacion s ON s.id_solicitud=so.id_solicitud
    WHERE so.id_solicitud=? ORDER BY o.fecha_emision,o.id_orden`, [idSolicitud]);
  if (!ordenes.length) throw fail('Compra consolidada no encontrada.', 404);
  const ids = ordenes.map(row => Number(row.id_orden));
  const [lineas] = await conn.query(`SELECT od.id_orden_detalle,od.id_orden,od.id_modelo,m.nombre AS modelo,m.presentacion,m.tipo,m.categoria,m.imagen_path,od.cantidad_pedida
    FROM orden_detalles od JOIN ${catalogoModelosSql} m ON m.id_modelo=od.id_modelo
    WHERE od.id_orden IN (?) ORDER BY m.categoria,m.nombre,od.id_orden_detalle`, [ids]);
  const [distribuciones] = await conn.query(`SELECT d.id_distribucion,d.id_orden_detalle,d.id_detalle_contrato,d.cantidad_asignada,d.cantidad_extra,
      od.id_orden,od.id_modelo,cd.id_modelo AS id_modelo_contrato,cd.cantidad_requerida AS cantidad_requerida_contrato,
      cr.id_contrato,cr.id_contrato_api,cr.cliente_colegio AS colegio,DATE_FORMAT(cr.fecha_entrega,'%Y-%m-%d') AS fecha_entrega,
      s.id_solicitud
    FROM orden_distribuciones d JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle
    JOIN contrato_detalles cd ON cd.id_detalle_contrato=d.id_detalle_contrato JOIN contratos_referencia cr ON cr.id_contrato=cd.id_contrato
    JOIN solicitud_ordenes s ON s.id_orden=od.id_orden WHERE s.id_solicitud=?
    ORDER BY cr.cliente_colegio,cr.id_contrato,d.id_distribucion`, [idSolicitud]);
  const [lotes] = await conn.query(`SELECT rd.id_recepcion_detalle,rd.id_recepcion,rd.id_orden_detalle,r.id_orden,
      od.id_orden AS id_orden_linea,r.id_solicitud,r.codigo_lote,r.tipo_lote,r.fecha_recepcion,r.responsable,
      rd.cantidad_recibida,rd.cantidad_conforme,rd.cantidad_danada,rd.cantidad_incorrecta
    FROM recepcion_detalles rd JOIN recepciones r ON r.id_recepcion=rd.id_recepcion
    JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    WHERE (r.id_solicitud=? OR r.id_orden IN (?)) AND r.estado='Confirmada'
    ORDER BY r.fecha_recepcion,r.id_recepcion,rd.id_recepcion_detalle`, [idSolicitud,ids]);
  const [asignaciones] = await conn.query(`SELECT ra.id_asignacion,ra.id_recepcion_detalle,ra.id_distribucion,ra.cantidad_clasificada,ra.fecha_clasificacion,ra.observaciones,
      r.codigo_lote,r.estado AS estado_lote,rd.id_orden_detalle AS linea_lote,d.id_orden_detalle AS linea_distribucion
    FROM recepcion_asignaciones ra JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=ra.id_recepcion_detalle
    JOIN recepciones r ON r.id_recepcion=rd.id_recepcion JOIN orden_distribuciones d ON d.id_distribucion=ra.id_distribucion
    JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle
    WHERE od.id_orden IN (?) ORDER BY ra.fecha_clasificacion DESC,ra.id_asignacion DESC`, [ids]);
  const cabecera = { id_orden:null,id_solicitud:Number(idSolicitud),codigo_orden:ordenes[0].codigo_solicitud,
    codigo_solicitud:ordenes[0].codigo_solicitud,estado_orden:ordenes.every(o=>ESTADOS_ORDEN_DISTRIBUIBLE.includes(o.estado_orden))?'Aprobada':'Pendiente',
    proveedor:ordenes[0].proveedor,ordenes:ordenes.map(o=>({id_orden:Number(o.id_orden),codigo:o.codigo_orden,estado:o.estado_orden})) };
  return construirDetalleOrden({ cabecera,lineas,distribuciones,lotes,asignaciones });
}

// Exportada para Preparación: misma fuente de cantidades distribuidas, sin duplicar cálculos.
export async function cargarAvance(conn, idContrato = null) {
  const filtroContrato = idContrato == null ? '' : 'WHERE cr.id_contrato=?';
  const [detalles] = await conn.query(`/* distribucion:avance_detalles */
    SELECT cr.id_contrato,cr.id_contrato_api,cr.cliente_colegio AS colegio,DATE_FORMAT(cr.fecha_entrega,'%Y-%m-%d') AS fecha_entrega,
      cd.id_detalle_contrato,cd.id_modelo,cd.cantidad_requerida,m.nombre AS modelo,m.presentacion,m.tipo,m.categoria,
      (cd.id_detalle_contrato=(SELECT MAX(x.id_detalle_contrato) FROM contrato_detalles x
        WHERE x.id_contrato=cd.id_contrato AND x.id_modelo=cd.id_modelo)) AS vigente
    FROM contratos_referencia cr JOIN contrato_detalles cd ON cd.id_contrato=cr.id_contrato
    JOIN ${catalogoModelosSql} m ON m.id_modelo=cd.id_modelo
    ${filtroContrato}
    ORDER BY cr.cliente_colegio,cr.id_contrato,m.categoria,m.nombre,cd.id_detalle_contrato`, idContrato == null ? [] : [idContrato]);
  const [distribuciones] = await conn.query(`/* distribucion:avance_distribuciones */
    SELECT d.id_distribucion,d.id_detalle_contrato,d.id_orden_detalle,d.cantidad_asignada,d.cantidad_extra,cd.id_contrato,
      o.id_orden,o.codigo AS codigo_orden,o.estado AS estado_orden,p.razon_social AS proveedor,
      COALESCE(dd.distribuida,0) AS cantidad_distribuida,COALESCE(lc.conforme,0) AS conforme_linea,
      COALESCE(ld.distribuida,0) AS distribuida_linea
    FROM orden_distribuciones d
    JOIN contrato_detalles cd ON cd.id_detalle_contrato=d.id_detalle_contrato
    JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle
    JOIN ordenes_compra o ON o.id_orden=od.id_orden
    JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    LEFT JOIN (SELECT id_distribucion,SUM(cantidad_clasificada) AS distribuida
      FROM recepcion_asignaciones GROUP BY id_distribucion) dd ON dd.id_distribucion=d.id_distribucion
    LEFT JOIN (SELECT rd.id_orden_detalle,SUM(rd.cantidad_conforme) AS conforme FROM recepcion_detalles rd
      JOIN recepciones r ON r.id_recepcion=rd.id_recepcion AND r.estado='Confirmada'
      GROUP BY rd.id_orden_detalle) lc ON lc.id_orden_detalle=d.id_orden_detalle
    LEFT JOIN (SELECT rd.id_orden_detalle,SUM(ra.cantidad_clasificada) AS distribuida FROM recepcion_asignaciones ra
      JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=ra.id_recepcion_detalle
      GROUP BY rd.id_orden_detalle) ld ON ld.id_orden_detalle=d.id_orden_detalle
    WHERE o.estado<>'Cancelada' ${idContrato == null ? '' : 'AND cd.id_contrato=?'}
    ORDER BY o.id_orden,d.id_distribucion`, idContrato == null ? [] : [idContrato]);
  return construirAvanceContratos(detalles, distribuciones);
}

export function createDistribucionService({ pool = poolPredeterminado } = {}) {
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
    async listarOrdenes({ estado = null } = {}) {
      if (estado != null && !ESTADOS_DISTRIBUCION.includes(estado)) throw fail('Estado de distribución no válido.');
      const [filas] = await pool.query(SQL_ORDENES, [ESTADOS_ORDEN_DISTRIBUIBLE]);
      const ordenes = filas.map(resumirOrden);
      return estado ? ordenes.filter(orden => orden.estado_distribucion === estado) : ordenes;
    },

    async obtenerOrden(idOrden) {
      if (!idValido(idOrden)) throw fail('Orden de compra inválida.');
      return lectura(conn => cargarDetalleOrden(conn, idOrden));
    },

    // Punto de partida de la distribución física: un lote (recepción REC o REP) confirmado.
    async obtenerLote(idRecepcion) {
      if (!idValido(idRecepcion)) throw fail('Recepción inválida.');
      return lectura(async (conn) => {
        const [[recepcion]] = await conn.query(`/* distribucion:lote_recepcion */
          SELECT id_recepcion,id_orden,id_solicitud,codigo_lote,tipo_lote,estado,fecha_recepcion,responsable
          FROM recepciones WHERE id_recepcion=?`, [idRecepcion]);
        if (!recepcion) throw fail('La recepción no existe.', 404);
        if (recepcion.estado !== 'Confirmada') {
          throw fail(`La recepción ${recepcion.codigo_lote} está en estado ${recepcion.estado}; solo se distribuyen recepciones confirmadas.`, 409);
        }
        const detalle = recepcion.id_solicitud != null
          ? await cargarDetalleSolicitud(conn, n(recepcion.id_solicitud))
          : await cargarDetalleOrden(conn, n(recepcion.id_orden));
        return construirDetalleLote(detalle, recepcion);
      });
    },

    // Bloqueos en orden fijo: orden de compra → lotes → distribuciones → asignaciones.
    // El bloqueo de la fila de la orden serializa toda distribución de sus líneas.
    async registrarAsignaciones(idOrden, body, idSolicitud = null) {
      if (idSolicitud != null ? !idValido(idSolicitud) : !idValido(idOrden)) throw fail('Orden de compra inválida.');
      const solicitudes = normalizarAsignaciones(body);
      const idsLote = [...new Set(solicitudes.map(s => s.id_recepcion_detalle))].sort((a, b) => a - b);
      const idsDistribucion = [...new Set(solicitudes.map(s => s.id_distribucion))].sort((a, b) => a - b);
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [ordenesBloqueadas] = idSolicitud != null
          ? await conn.query(`SELECT o.id_orden,o.estado FROM solicitud_ordenes so JOIN ordenes_compra o ON o.id_orden=so.id_orden
              WHERE so.id_solicitud=? ORDER BY o.id_orden FOR UPDATE`, [idSolicitud])
          : await conn.query(`/* distribucion:bloquear_orden */ SELECT id_orden,estado FROM ordenes_compra WHERE id_orden=? FOR UPDATE`, [idOrden]);
        if (!ordenesBloqueadas.length) throw fail('Orden de compra no encontrada.', 404);
        if (idSolicitud == null && ordenesBloqueadas.some(orden => !ESTADOS_ORDEN_DISTRIBUIBLE.includes(orden.estado))) throw fail('La orden de compra no está habilitada para distribuir unidades.', 409);
        const idsOrden = ordenesBloqueadas.map(row => Number(row.id_orden));

        const [infoLotes] = await conn.query(`/* distribucion:lotes_solicitados */
          SELECT rd.id_recepcion_detalle,rd.id_orden_detalle,r.id_orden,r.id_solicitud,r.estado,r.codigo_lote,r.tipo_lote,
            od.id_orden AS id_orden_linea,od.id_modelo
          FROM recepcion_detalles rd JOIN recepciones r ON r.id_recepcion=rd.id_recepcion
          JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
          WHERE rd.id_recepcion_detalle IN (?)`, [idsLote]);
        const [infoDistribuciones] = await conn.query(`/* distribucion:distribuciones_solicitadas */
          SELECT d.id_distribucion,d.id_orden_detalle,d.cantidad_extra,od.id_orden,o.estado AS estado_orden,od.id_modelo,
            cd.id_modelo AS id_modelo_contrato,cd.id_contrato,cr.cliente_colegio AS colegio,so.id_solicitud
          FROM orden_distribuciones d JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle
          JOIN contrato_detalles cd ON cd.id_detalle_contrato=d.id_detalle_contrato
          JOIN contratos_referencia cr ON cr.id_contrato=cd.id_contrato
          JOIN solicitud_ordenes so ON so.id_orden=od.id_orden
          JOIN ordenes_compra o ON o.id_orden=od.id_orden
          WHERE d.id_distribucion IN (?)`, [idsDistribucion]);
        // Un contrato despachado queda cerrado: no recibe nuevas distribuciones.
        // El bloqueo compartido del contrato espera a un despacho en curso (que lo bloquea en exclusiva)
        // y la lectura con bloqueo ve el despacho recién confirmado.
        const idsContrato = [...new Set(infoDistribuciones.map(fila => n(fila.id_contrato)))].sort((a, b) => a - b);
        if (idsContrato.length) {
          await conn.query(`/* distribucion:bloquear_contratos */
            SELECT id_contrato FROM contratos_referencia WHERE id_contrato IN (?) ORDER BY id_contrato LOCK IN SHARE MODE`, [idsContrato]);
          const [despachados] = await conn.query(`/* distribucion:despachos_contratos */
            SELECT d.codigo,cr.cliente_colegio AS colegio FROM despachos d
            JOIN contratos_referencia cr ON cr.id_contrato=d.id_contrato
            WHERE d.id_contrato IN (?) AND d.estado IN (?) ORDER BY d.id_contrato LOCK IN SHARE MODE`,
          [idsContrato, ESTADOS_DESPACHO_BLOQUEANTE]);
          if (despachados.length) {
            throw fail(`No se puede distribuir hacia contratos ya despachados: ${despachados
              .map(fila => `${fila.colegio} (${fila.codigo})`).join(', ')}.`, 409);
          }
        }
        const [lotesBloqueados] = await conn.query(`/* distribucion:bloquear_lotes */
          SELECT id_recepcion_detalle,cantidad_conforme FROM recepcion_detalles
          WHERE id_recepcion_detalle IN (?) ORDER BY id_recepcion_detalle FOR UPDATE`, [idsLote]);
        const [distribucionesBloqueadas] = await conn.query(`/* distribucion:bloquear_distribuciones */
          SELECT id_distribucion,cantidad_asignada FROM orden_distribuciones
          WHERE id_distribucion IN (?) ORDER BY id_distribucion FOR UPDATE`, [idsDistribucion]);
        // Lecturas con bloqueo: siempre ven la última versión confirmada y frenan inserciones concurrentes.
        const [asignacionesLote] = await conn.query(`/* distribucion:bloquear_asignaciones_lote */
          SELECT id_asignacion,id_recepcion_detalle,id_distribucion,cantidad_clasificada
          FROM recepcion_asignaciones WHERE id_recepcion_detalle IN (?) FOR UPDATE`, [idsLote]);
        const [asignacionesDistribucion] = await conn.query(`/* distribucion:bloquear_asignaciones_distribucion */
          SELECT id_asignacion,id_recepcion_detalle,id_distribucion,cantidad_clasificada
          FROM recepcion_asignaciones WHERE id_distribucion IN (?) FOR UPDATE`, [idsDistribucion]);

        const conformes = new Map(lotesBloqueados.map(fila => [n(fila.id_recepcion_detalle), n(fila.cantidad_conforme)]));
        const asignadas = new Map(distribucionesBloqueadas.map(fila => [n(fila.id_distribucion), n(fila.cantidad_asignada)]));
        const lotes = new Map(infoLotes.filter(fila => conformes.has(n(fila.id_recepcion_detalle)))
          .map(fila => [n(fila.id_recepcion_detalle), { ...fila, cantidad_conforme: conformes.get(n(fila.id_recepcion_detalle)) }]));
        const distribuciones = new Map(infoDistribuciones.filter(fila => asignadas.has(n(fila.id_distribucion)))
          .map(fila => [n(fila.id_distribucion), { ...fila, cantidad_asignada: asignadas.get(n(fila.id_distribucion)) }]));

        const plan = planificarAsignaciones({ idOrden, idSolicitud, solicitudes, lotes, distribuciones,
          asignaciones: [...asignacionesLote, ...asignacionesDistribucion] });
        if (plan.repetida) {
          await conn.commit();
          return { repetida: true, registradas: [], cantidad_total: 0,
            mensaje: 'Esta distribución ya estaba registrada; no se duplicó.' };
        }
        for (const item of plan.inserciones) {
          await conn.query(`/* distribucion:insertar_asignacion */
            INSERT INTO recepcion_asignaciones (id_recepcion_detalle,id_distribucion,cantidad_clasificada,fecha_clasificacion,observaciones)
            VALUES (?,?,?,CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'),?)`,
          [item.id_recepcion_detalle, item.id_distribucion, item.cantidad, item.observaciones]);
        }
        await registrarAuditoria(conn, () => {
          const unidades = total(plan.inserciones, 'cantidad');
          return { id_entidad: idSolicitud ?? idOrden, descripcion: `Distribución registrada: ${unidades} ${unidades === 1 ? 'unidad' : 'unidades'}.`,
            despues: { asignaciones: plan.inserciones.map(item => ({ id_recepcion_detalle: item.id_recepcion_detalle,
              id_distribucion: item.id_distribucion, cantidad: item.cantidad, observaciones: item.observaciones ?? null })) } };
        });
        await conn.commit();
        const cantidadTotal = total(plan.inserciones, 'cantidad');
        return { repetida: false, registradas: plan.inserciones, cantidad_total: cantidadTotal,
          mensaje: `Distribución registrada: ${cantidadTotal} ${cantidadTotal === 1 ? 'unidad' : 'unidades'}.` };
      } catch (error) {
        await conn.rollback();
        if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) {
          throw fail('Otra operación está distribuyendo estas unidades. Actualiza la vista e inténtalo nuevamente.', 409);
        }
        throw error;
      } finally { conn.release(); }
    },

    async listarContratos() {
      const contratos = await lectura(conn => cargarAvance(conn));
      return contratos.map(({ lineas, ...contrato }) => ({ ...contrato, cantidad_lineas: lineas.length }));
    },

    async obtenerContrato(idContrato) {
      if (!idValido(idContrato)) throw fail('Contrato inválido.');
      const [contrato] = await lectura(conn => cargarAvance(conn, idContrato));
      if (!contrato) throw fail('Contrato no encontrado en los registros de ISHUME.', 404);
      return contrato;
    },
  };
}

export const distribucionService = createDistribucionService();
