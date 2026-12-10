import { pool } from '../config/db.js';
import { kardexService } from './kardexService.js';

// Resumen de solo lectura para el Dashboard. Reutiliza las reglas de Recepciones:
// solo cuentan lotes confirmados; REC (recepción original) y REP (reposición) se
// suman por separado para no contar dos veces la misma unidad.

export const PERIODOS = Object.freeze({ hoy: 0, '7d': 6, '30d': 29 });
export const PERIODO_PREDETERMINADO = '7d';
export const ESTADOS_ORDEN = Object.freeze(['Borrador', 'Pendiente de aprobación', 'Aprobada',
  'Parcialmente recibida', 'Recibida', 'Cancelada']);
export const ESTADOS_INCIDENCIA = Object.freeze(['Pendiente', 'En seguimiento', 'Resuelta', 'Cancelada']);
const INCIDENCIA_ABIERTA = new Set(['Pendiente', 'En seguimiento']);
const LIMITE_LISTAS = 5;
const LIMITE_RECEPCIONES = 6;
const LIMITE_ACTIVIDAD = 10;
const LIMITE_MOVIMIENTOS = 6;

const entero = value => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : 0;
};

const fechaLima = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
});

// Primer día incluido en el periodo, en hora de Lima (la base guarda fechas en -05:00).
export function fechaInicioPeriodo(periodo, ahora = new Date()) {
  if (!Object.hasOwn(PERIODOS, periodo)) throw Object.assign(new Error('Periodo no válido.'), { status: 400 });
  const hoy = fechaLima.format(ahora);
  const [anio, mes, dia] = hoy.split('-').map(Number);
  const inicio = new Date(Date.UTC(anio, mes - 1, dia - PERIODOS[periodo]));
  return inicio.toISOString().slice(0, 10);
}

export function resumirEstadosOrdenes(rows = []) {
  const conteo = new Map(rows.map(row => [row.estado, entero(row.cantidad)]));
  const estados = ESTADOS_ORDEN.map(estado => ({ estado, cantidad: conteo.get(estado) ?? 0 }));
  return { estados, total: estados.reduce((sum, item) => sum + item.cantidad, 0) };
}

// Pendiente de reposición = afectadas − repuestas de cada caso abierto, como en Recepciones.
export function resumirIncidencias(rows = []) {
  const porEstado = new Map(rows.map(row => [row.estado, row]));
  const estados = ESTADOS_INCIDENCIA.map(estado => ({
    estado,
    casos: entero(porEstado.get(estado)?.casos),
    unidades: entero(porEstado.get(estado)?.unidades),
  }));
  const abiertas = rows.filter(row => INCIDENCIA_ABIERTA.has(row.estado));
  return {
    estados,
    casos_abiertos: abiertas.reduce((sum, row) => sum + entero(row.casos), 0),
    casos_resueltos: entero(porEstado.get('Resuelta')?.casos),
    unidades_por_reponer: abiertas.reduce((sum, row) => sum + Math.max(0, entero(row.por_reponer)), 0),
  };
}

export function resumirRecepciones(rows = []) {
  const vacio = { lotes_total: 0, lotes_periodo: 0, recibidas_periodo: 0, conformes_periodo: 0, observadas_periodo: 0 };
  const leer = tipo => {
    const row = rows.find(item => item.tipo_lote === tipo);
    if (!row) return { ...vacio };
    return Object.fromEntries(Object.keys(vacio).map(key => [key, entero(row[key])]));
  };
  return { recepcion: leer('REC'), reposicion: leer('REP') };
}

export function resumirPendientesRecepcion(rows = []) {
  const primera = rows[0];
  return {
    ordenes: entero(primera?.total_ordenes),
    unidades: entero(primera?.total_pendientes),
    lista: rows.map(row => ({
      id_orden: entero(row.id_orden),
      id_solicitud: row.id_solicitud == null ? null : entero(row.id_solicitud),
      codigo: row.codigo,
      estado: row.estado,
      proveedor: row.proveedor,
      fecha_emision: row.fecha_emision,
      pedidas: entero(row.pedidas),
      recibidas: entero(row.recibidas),
      pendientes: entero(row.pendientes),
    })),
  };
}

// El stock es el saldo de movimientos (entradas − salidas); no existe otro stock que mantener.
export function resumirInventario(rows = []) {
  const modelos = rows.map(row => {
    const entradas = entero(row.entradas);
    const salidas = entero(row.salidas);
    return { id_modelo: entero(row.id_modelo), nombre_modelo: row.nombre_modelo,
      presentacion: row.presentacion ?? null, entradas, salidas, saldo: entradas - salidas };
  });
  const conStock = modelos.filter(item => item.saldo > 0);
  return {
    stock_total: modelos.reduce((sum, item) => sum + item.saldo, 0),
    entradas_total: modelos.reduce((sum, item) => sum + item.entradas, 0),
    salidas_total: modelos.reduce((sum, item) => sum + item.salidas, 0),
    modelos_con_movimientos: modelos.length,
    modelos_con_stock: conStock.length,
    modelos_mayor_stock: conStock
      .sort((a, b) => b.saldo - a.saldo || String(a.nombre_modelo).localeCompare(String(b.nombre_modelo), 'es'))
      .slice(0, LIMITE_LISTAS),
  };
}

const SQL_ORDENES_POR_ESTADO = 'SELECT estado,COUNT(*) AS cantidad FROM ordenes_compra GROUP BY estado';

// Igual que Recepciones: pendiente por línea = pedida − recibida en lotes REC confirmados.
// Solo órdenes que pueden recibir (Aprobada o Parcialmente recibida) y ya enviadas al proveedor.
const SQL_PENDIENTES_RECEPCION = `SELECT x.*,COUNT(*) OVER () AS total_ordenes,SUM(x.pendientes) OVER () AS total_pendientes
  FROM (
    SELECT o.id_orden,o.codigo,o.estado,o.fecha_emision,p.razon_social AS proveedor,so.id_solicitud,
      SUM(od.cantidad_pedida) AS pedidas,
      SUM(COALESCE(rec.recibidas,0)) AS recibidas,
      SUM(GREATEST(CAST(od.cantidad_pedida AS SIGNED)-COALESCE(rec.recibidas,0),0)) AS pendientes
    FROM ordenes_compra o
    JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    JOIN orden_detalles od ON od.id_orden=o.id_orden
    LEFT JOIN (SELECT rd.id_orden_detalle,SUM(rd.cantidad_recibida) AS recibidas
      FROM recepcion_detalles rd JOIN recepciones r ON r.id_recepcion=rd.id_recepcion
      WHERE r.estado='Confirmada' AND r.tipo_lote='REC' GROUP BY rd.id_orden_detalle) rec
      ON rec.id_orden_detalle=od.id_orden_detalle
    WHERE o.estado IN ('Aprobada','Parcialmente recibida')
    GROUP BY o.id_orden,o.codigo,o.estado,o.fecha_emision,p.razon_social,so.id_solicitud
    HAVING pendientes>0
  ) x
  ORDER BY x.fecha_emision ASC,x.id_orden ASC
  LIMIT ${LIMITE_LISTAS}`;

// Incidencias de lotes REC confirmados; lo repuesto sale de incidencia_reposiciones.
const SQL_INCIDENCIAS = `SELECT i.estado,COUNT(*) AS casos,SUM(i.cantidad_afectada) AS unidades,
    SUM(GREATEST(CAST(i.cantidad_afectada AS SIGNED)-COALESCE(rep.cantidad_repuesta,0),0)) AS por_reponer
  FROM incidencias i
  JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=i.id_recepcion_detalle
  JOIN recepciones r ON r.id_recepcion=rd.id_recepcion AND r.estado='Confirmada' AND r.tipo_lote='REC'
  LEFT JOIN (SELECT id_incidencia,SUM(cantidad_repuesta) AS cantidad_repuesta
    FROM incidencia_reposiciones GROUP BY id_incidencia) rep ON rep.id_incidencia=i.id_incidencia
  GROUP BY i.estado`;

// Cada detalle de recepción se suma una sola vez; recibidas y conformes se informan por separado.
const SQL_RECEPCIONES = `SELECT r.tipo_lote,
    COUNT(DISTINCT r.id_recepcion) AS lotes_total,
    COUNT(DISTINCT CASE WHEN r.fecha_recepcion>=? THEN r.id_recepcion END) AS lotes_periodo,
    COALESCE(SUM(CASE WHEN r.fecha_recepcion>=? THEN rd.cantidad_recibida END),0) AS recibidas_periodo,
    COALESCE(SUM(CASE WHEN r.fecha_recepcion>=? THEN rd.cantidad_conforme END),0) AS conformes_periodo,
    COALESCE(SUM(CASE WHEN r.fecha_recepcion>=? THEN rd.cantidad_danada+rd.cantidad_incorrecta END),0) AS observadas_periodo
  FROM recepciones r LEFT JOIN recepcion_detalles rd ON rd.id_recepcion=r.id_recepcion
  WHERE r.estado='Confirmada'
  GROUP BY r.tipo_lote`;

const SQL_RECEPCIONES_RECIENTES = `SELECT r.id_recepcion,IF(r.id_solicitud IS NULL,MIN(od.id_orden),NULL) AS id_orden,r.codigo_lote,r.tipo_lote,r.fecha_recepcion,r.responsable,
    IF(r.id_solicitud IS NULL,MIN(o.codigo),s.codigo) AS codigo_orden,p.razon_social AS proveedor,COALESCE(r.id_solicitud,MIN(so.id_solicitud)) AS id_solicitud,
    COALESCE(SUM(rd.cantidad_recibida),0) AS recibidas,COALESCE(SUM(rd.cantidad_conforme),0) AS conformes
  FROM recepciones r
  JOIN recepcion_detalles rd ON rd.id_recepcion=r.id_recepcion
  JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
  JOIN ordenes_compra o ON o.id_orden=COALESCE(r.id_orden,od.id_orden)
  JOIN proveedores p ON p.id_proveedor=o.id_proveedor
  LEFT JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
  LEFT JOIN solicitudes_cotizacion s ON s.id_solicitud=COALESCE(r.id_solicitud,so.id_solicitud)
  WHERE r.estado='Confirmada' AND r.fecha_recepcion>=?
  GROUP BY r.id_recepcion,r.id_orden,r.id_solicitud,r.codigo_lote,r.tipo_lote,r.fecha_recepcion,r.responsable,s.codigo,p.razon_social
  ORDER BY r.fecha_recepcion DESC,r.id_recepcion DESC
  LIMIT ${LIMITE_RECEPCIONES}`;

// Solo hechos con fecha propia: creación de órdenes, lotes confirmados e incidencias
// registradas (agrupadas por lote). Las órdenes no guardan fecha de modificación.
const SQL_ACTIVIDAD = `SELECT * FROM (
    SELECT 'orden' AS tipo,o.fecha_creacion AS fecha,o.codigo AS referencia,o.id_orden,so.id_solicitud,
      NULL AS codigo_orden,p.razon_social AS proveedor,NULL AS responsable,o.estado,NULL AS casos,NULL AS unidades
    FROM ordenes_compra o JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    LEFT JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    WHERE o.fecha_creacion>=?
    UNION ALL
    SELECT CASE WHEN r.tipo_lote='REP' THEN 'reposicion' ELSE 'recepcion' END,r.fecha_recepcion,r.codigo_lote,IF(r.id_solicitud IS NULL,MIN(od.id_orden),NULL),COALESCE(r.id_solicitud,MIN(so.id_solicitud)),
      IF(r.id_solicitud IS NULL,MIN(o.codigo),s.codigo),p.razon_social,r.responsable,NULL,NULL,COALESCE(SUM(rd.cantidad_conforme),0)
    FROM recepciones r JOIN recepcion_detalles rd ON rd.id_recepcion=r.id_recepcion
    JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    JOIN ordenes_compra o ON o.id_orden=COALESCE(r.id_orden,od.id_orden)
    JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    LEFT JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    LEFT JOIN solicitudes_cotizacion s ON s.id_solicitud=COALESCE(r.id_solicitud,so.id_solicitud)
    WHERE r.estado='Confirmada' AND r.fecha_recepcion>=?
    GROUP BY r.id_recepcion,r.tipo_lote,r.fecha_recepcion,r.codigo_lote,r.id_orden,r.id_solicitud,s.codigo,p.razon_social,r.responsable
    UNION ALL
    SELECT 'incidencia',MIN(i.fecha_registro),r.codigo_lote,IF(r.id_solicitud IS NULL,MIN(od.id_orden),NULL),COALESCE(r.id_solicitud,MIN(so.id_solicitud)),
      IF(r.id_solicitud IS NULL,MIN(o.codigo),s.codigo),p.razon_social,r.responsable,NULL,COUNT(*),SUM(i.cantidad_afectada)
    FROM incidencias i
    JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=i.id_recepcion_detalle
    JOIN recepciones r ON r.id_recepcion=rd.id_recepcion AND r.estado='Confirmada'
    JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    JOIN ordenes_compra o ON o.id_orden=COALESCE(r.id_orden,od.id_orden)
    JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    LEFT JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    LEFT JOIN solicitudes_cotizacion s ON s.id_solicitud=COALESCE(r.id_solicitud,so.id_solicitud)
    WHERE i.fecha_registro>=?
    GROUP BY r.id_recepcion,r.codigo_lote,r.id_orden,r.id_solicitud,s.codigo,p.razon_social,r.responsable
  ) actividad
  ORDER BY fecha DESC,referencia DESC
  LIMIT ${LIMITE_ACTIVIDAD}`;

// Saldo por modelo con la misma correspondencia que el Kardex: entradas por línea de
// compra recibida y salidas por línea contractual despachada.
const SQL_INVENTARIO = `SELECT m.id_modelo,m.nombre_modelo,m.presentacion,
    SUM(CASE WHEN mi.tipo='Entrada' THEN mi.cantidad ELSE 0 END) AS entradas,
    SUM(CASE WHEN mi.tipo='Salida' THEN mi.cantidad ELSE 0 END) AS salidas
  FROM movimientos_inventario mi
  LEFT JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=mi.id_recepcion_detalle
  LEFT JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
  LEFT JOIN despacho_detalles dd ON dd.id_despacho_detalle=mi.id_despacho_detalle
  LEFT JOIN contrato_detalles cd ON cd.id_detalle_contrato=dd.id_detalle_contrato
  JOIN modelos m ON m.id_modelo=COALESCE(od.id_modelo,cd.id_modelo)
  GROUP BY m.id_modelo,m.nombre_modelo,m.presentacion`;

const filas = async (sql, params = []) => (await pool.query(sql, params))[0];

const actividad = row => ({
  tipo: row.tipo,
  fecha: row.fecha,
  referencia: row.referencia,
  id_orden: row.id_orden == null ? null : entero(row.id_orden),
  id_solicitud: row.id_solicitud == null ? null : entero(row.id_solicitud),
  codigo_orden: row.codigo_orden ?? null,
  proveedor: row.proveedor ?? null,
  responsable: row.responsable ?? null,
  estado: row.estado ?? null,
  casos: row.casos == null ? null : entero(row.casos),
  unidades: row.unidades == null ? null : entero(row.unidades),
});

async function resumenCompras(desde) {
  const [estados, pendientes, incidencias, recepciones, recientes, eventos] = await Promise.all([
    filas(SQL_ORDENES_POR_ESTADO),
    filas(SQL_PENDIENTES_RECEPCION),
    filas(SQL_INCIDENCIAS),
    filas(SQL_RECEPCIONES, [desde, desde, desde, desde]),
    filas(SQL_RECEPCIONES_RECIENTES, [desde]),
    filas(SQL_ACTIVIDAD, [desde, desde, desde]),
  ]);
  const ordenes = resumirEstadosOrdenes(estados);
  const pendientesRecepcion = resumirPendientesRecepcion(pendientes);
  const resumenIncidencias = resumirIncidencias(incidencias);
  return {
    indicadores: {
      ordenes_pendientes_aprobacion: ordenes.estados.find(item => item.estado === 'Pendiente de aprobación').cantidad,
      ordenes_pendientes_recepcion: pendientesRecepcion.ordenes,
      unidades_pendientes_recibir: pendientesRecepcion.unidades,
      incidencias_pendientes: resumenIncidencias.casos_abiertos,
      unidades_pendientes_reposicion: resumenIncidencias.unidades_por_reponer,
    },
    ordenes,
    ordenes_pendientes_recepcion: pendientesRecepcion.lista,
    incidencias: resumenIncidencias,
    recepciones: resumirRecepciones(recepciones),
    recepciones_recientes: recientes.map(row => ({
      id_recepcion: entero(row.id_recepcion), id_orden: entero(row.id_orden),
      id_solicitud: row.id_solicitud == null ? null : entero(row.id_solicitud),
      codigo_lote: row.codigo_lote, tipo_lote: row.tipo_lote, fecha_recepcion: row.fecha_recepcion,
      responsable: row.responsable ?? null, codigo_orden: row.codigo_orden, proveedor: row.proveedor,
      recibidas: entero(row.recibidas), conformes: entero(row.conformes),
    })),
    actividad: eventos.map(actividad),
  };
}

async function resumenInventario(desde) {
  const [modelos, periodo] = await Promise.all([
    filas(SQL_INVENTARIO),
    kardexService.listar({ nombreModelo: undefined, idModelo: null, tipo: null, fechaDesde: desde,
      fechaHasta: null, referencia: undefined, pagina: 1, limite: LIMITE_MOVIMIENTOS }),
  ]);
  return {
    ...resumirInventario(modelos),
    periodo: {
      entradas: entero(periodo.resumen?.total_entradas),
      salidas: entero(periodo.resumen?.total_salidas),
      movimientos: entero(periodo.paginacion?.total_registros),
    },
    movimientos_recientes: (periodo.data || []).map(row => ({
      id_movimiento: row.id_movimiento, fecha_movimiento: row.fecha_movimiento,
      nombre_modelo: row.nombre_modelo, tipo: row.tipo, cantidad: row.cantidad,
      documento_origen: row.documento_origen ?? null, saldo_modelo: row.saldo_modelo,
    })),
  };
}

export const dashboardService = {
  // Cada sección solo se consulta si el usuario tiene el permiso del módulo de origen.
  async obtenerResumen({ periodo = PERIODO_PREDETERMINADO, compras = false, inventario = false, ahora = new Date() } = {}) {
    const desde = fechaInicioPeriodo(periodo, ahora);
    const [datosCompras, datosInventario] = await Promise.all([
      compras ? resumenCompras(desde) : null,
      inventario ? resumenInventario(desde) : null,
    ]);
    return { periodo, fecha_desde: desde, generado_en: ahora.toISOString(),
      compras: datosCompras, inventario: datosInventario };
  },
};
