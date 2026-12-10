import { pool } from '../config/db.js';
import { cumplimientoLinea, resumirCumplimiento } from '../../public/js/shared/cumplimientoRecepcion.js';
import { TIPOS_INCIDENCIA } from '../../public/js/shared/incidencias.js';
import { asignarCajasRecepcion, asignarCajasReposicion, cargarCajasPorRecepcion, errorDeConcurrencia, insertarCajasRecepcion,
  prepararCajasRecepcion, prepararCajasReposicion, verificarCajasRepetidas } from './recepcionCajasService.js';
import { registrarAuditoria } from './auditoriaService.js';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const idValido = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const cantidadValida = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 1000000;
const textoOpcional = (value, max = 2000) => {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > max) throw fail('La observación no es válida.');
  return value.trim() || null;
};
const uuidValido = value => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export const formatearCodigoLote = (tipo, numero) => `${tipo}-${String(numero).padStart(4,'0')}`;

async function siguienteCodigoLote(conn, tipo) {
  const [[row]] = await conn.query('SELECT ultimo_numero FROM secuencias_codigo_recepcion WHERE tipo=? FOR UPDATE',[tipo]);
  if (!row) throw fail('No está configurada la secuencia de códigos de recepción.',500);
  const siguiente=Number(row.ultimo_numero)+1;
  await conn.query('UPDATE secuencias_codigo_recepcion SET ultimo_numero=? WHERE tipo=?',[siguiente,tipo]);
  return formatearCodigoLote(tipo,siguiente);
}

async function existeSolicitud(conn, idSolicitud, bloquear = false) {
  const [[solicitud]] = await conn.query(`SELECT s.id_solicitud,s.codigo,s.id_proveedor,s.estado AS estado_solicitud,p.razon_social AS proveedor
    FROM solicitudes_cotizacion s JOIN proveedores p ON p.id_proveedor=s.id_proveedor
    WHERE s.id_solicitud=? ${bloquear ? 'FOR UPDATE' : ''}`, [idSolicitud]);
  if (!solicitud) throw fail('Orden de compra no encontrada.', 404);
  return solicitud;
}

async function obtenerContextoOrden(conn, idOrden, bloquear = false) {
  const [[orden]] = await conn.query(`SELECT o.id_orden,o.codigo,o.estado,o.id_proveedor,p.razon_social AS proveedor,
      so.id_solicitud,s.codigo AS codigo_solicitud,s.estado AS estado_solicitud
    FROM ordenes_compra o JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    JOIN solicitudes_cotizacion s ON s.id_solicitud=so.id_solicitud
    WHERE o.id_orden=? ${bloquear ? 'FOR UPDATE' : ''}`, [idOrden]);
  if (!orden) throw fail('Pedido de compra no encontrado o aún no enviado al proveedor.', 404);
  return orden;
}

function restringirDatosAOrden(data, idOrden) {
  const id = Number(idOrden);
  data.ordenes = data.ordenes.filter(row => Number(row.id_orden) === id);
  data.lineas = data.lineas.filter(row => Number(row.id_orden) === id);
  const lineasId = new Set(data.lineas.map(row=>Number(row.id_orden_detalle)));
  data.recepciones = data.recepciones.filter(row => Number(row.id_orden) === id ||
    (row.detalles||[]).some(detail=>lineasId.has(Number(detail.id_orden_detalle))));
  for (const receipt of data.recepciones) receipt.detalles=(receipt.detalles||[]).filter(detail=>lineasId.has(Number(detail.id_orden_detalle)));
  data.incidencias = data.incidencias.filter(row => Number(row.id_orden) === id);
  const groups = new Map();
  for (const issue of data.incidencias) {
    let group = groups.get(Number(issue.id_modelo));
    if (!group) {
      group = { id_modelo: issue.id_modelo, modelo: issue.modelo, presentacion: issue.presentacion,
        cantidad_danada: 0, cantidad_repuesta: 0, por_reponer: 0, casos: [] };
      groups.set(Number(issue.id_modelo), group);
    }
    group.cantidad_danada += issue.cantidad_afectada;
    group.cantidad_repuesta += issue.cantidad_repuesta;
    group.por_reponer += issue.por_reponer;
    group.casos.push(issue);
  }
  data.grupos_incidencias = [...groups.values()];
  return data;
}

async function listarOrdenes(idSolicitud = null) {
  if (idSolicitud != null && !idValido(idSolicitud)) throw fail('Solicitud de compra inválida.');
  const where = idSolicitud == null ? '' : 'AND so.id_solicitud=?';
  // Unidades por reponer de cada tipo, con la misma expresión y las mismas incidencias pendientes
  // que cantidad_por_reponer: solo desglosan ese total para poder filtrar la lista por tipo.
  const porReponerPorTipo = TIPOS_INCIDENCIA.map((_, i) =>
    `SUM(CASE WHEN i.tipo=? THEN GREATEST(i.cantidad_afectada-COALESCE(rep.cantidad_repuesta,0),0) ELSE 0 END) AS por_reponer_tipo_${i}`).join(',');
  const params = [...TIPOS_INCIDENCIA, ...(idSolicitud == null ? [] : [Number(idSolicitud)])];
  const [rows] = await pool.query(`SELECT o.id_orden,o.codigo AS codigo_orden,o.estado AS estado_orden,
      o.fecha_emision,p.razon_social AS proveedor,so.id_solicitud,s.codigo AS codigo_solicitud,
      s.estado AS estado_solicitud,COALESCE(colegios.colegios,'') AS colegios,
      COALESCE(ped.modelos,0) AS cantidad_modelos,
      COALESCE(ped.unidades,0) AS cantidad_pedida,COALESCE(rec.recibidas,0) AS cantidad_recibida,
      COALESCE(rec.conformes,0) AS cantidad_conforme,COALESCE(rec.problemas,0) AS cantidad_problemas,
      COALESCE(rec.entradas,0) AS cantidad_entradas,COALESCE(rec.reposiciones,0) AS cantidad_reposiciones,
      COALESCE(rec.repuestas,0) AS cantidad_repuesta,COALESCE(inc.por_reponer,0) AS cantidad_por_reponer,
      ${TIPOS_INCIDENCIA.map((_, i) => `COALESCE(inc.por_reponer_tipo_${i},0) AS por_reponer_tipo_${i}`).join(',')}
    FROM ordenes_compra o JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    JOIN solicitudes_cotizacion s ON s.id_solicitud=so.id_solicitud
    LEFT JOIN (SELECT id_orden,COUNT(*) AS modelos,SUM(cantidad_pedida) AS unidades
      FROM orden_detalles GROUP BY id_orden) ped ON ped.id_orden=o.id_orden
    LEFT JOIN (SELECT od.id_orden,GROUP_CONCAT(DISTINCT cr.cliente_colegio ORDER BY cr.cliente_colegio SEPARATOR ' / ') AS colegios
      FROM orden_detalles od JOIN orden_distribuciones ds ON ds.id_orden_detalle=od.id_orden_detalle
      JOIN contrato_detalles cd ON cd.id_detalle_contrato=ds.id_detalle_contrato
      JOIN contratos_referencia cr ON cr.id_contrato=cd.id_contrato GROUP BY od.id_orden) colegios ON colegios.id_orden=o.id_orden
    LEFT JOIN (SELECT od.id_orden,SUM(CASE WHEN r.tipo_lote='REC' THEN rd.cantidad_recibida ELSE 0 END) AS recibidas,
        SUM(CASE WHEN r.estado='Confirmada' AND r.tipo_lote='REC' THEN rd.cantidad_conforme ELSE 0 END) AS conformes,
        SUM(CASE WHEN r.estado='Confirmada' AND r.tipo_lote='REC' THEN rd.cantidad_danada+rd.cantidad_incorrecta ELSE 0 END) AS problemas,
        SUM(CASE WHEN r.estado='Confirmada' AND r.tipo_lote='REP' THEN rd.cantidad_recibida ELSE 0 END) AS repuestas,
        COUNT(DISTINCT CASE WHEN r.estado='Confirmada' THEN r.id_recepcion END) AS entradas,
        COUNT(DISTINCT CASE WHEN r.estado='Confirmada' AND r.tipo_lote='REP' THEN r.id_recepcion END) AS reposiciones
      FROM recepcion_detalles rd JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
      JOIN recepciones r ON r.id_recepcion=rd.id_recepcion AND r.estado='Confirmada' GROUP BY od.id_orden) rec ON rec.id_orden=o.id_orden
    LEFT JOIN (SELECT od.id_orden,SUM(GREATEST(i.cantidad_afectada-COALESCE(rep.cantidad_repuesta,0),0)) AS por_reponer,
        ${porReponerPorTipo}
      FROM incidencias i JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=i.id_recepcion_detalle
      JOIN recepciones r ON r.id_recepcion=rd.id_recepcion AND r.estado='Confirmada' AND r.tipo_lote='REC'
      JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
      LEFT JOIN (SELECT id_incidencia,SUM(cantidad_repuesta) AS cantidad_repuesta
        FROM incidencia_reposiciones GROUP BY id_incidencia) rep ON rep.id_incidencia=i.id_incidencia
      WHERE i.estado IN ('Pendiente','En seguimiento') GROUP BY od.id_orden) inc ON inc.id_orden=o.id_orden
    WHERE 1=1 ${where}
    ORDER BY o.fecha_emision DESC,o.id_orden DESC`, params);
  const cumplimientoPorOrden = await cargarCumplimientoOrdenes(rows.map(row => Number(row.id_orden)));
  const normalizadas = rows.map(fila => {
    const row = { ...fila };
    const por_reponer_por_tipo = Object.fromEntries(TIPOS_INCIDENCIA.map((tipo, i) => {
      const cantidad = Number(row[`por_reponer_tipo_${i}`] || 0);
      delete row[`por_reponer_tipo_${i}`];
      return [tipo, cantidad];
    }));
    const pedidas = Number(row.cantidad_pedida);
    const recibidas = Number(row.cantidad_recibida);
    const estadoHabilitado = ['Aprobada','Parcialmente recibida'].includes(row.estado_orden);
    const cumplimiento = cumplimientoPorOrden.get(Number(row.id_orden)) || resumirCumplimiento([]);
    return { ...row, cantidad_modelos: Number(row.cantidad_modelos), cantidad_pedida: pedidas,
      cantidad_conforme_reposicion: cumplimiento.cantidad_conforme_reposicion,
      cantidad_cumplida: cumplimiento.cantidad_cumplida,
      cantidad_por_completar: cumplimiento.cantidad_por_completar,
      cantidad_recibida: recibidas, cantidad_conforme: Number(row.cantidad_conforme),
      cantidad_entradas: Number(row.cantidad_entradas),
      cantidad_pendiente: Math.max(0, pedidas - recibidas + Number(row.cantidad_por_reponer)),
      cantidad_pendiente_entrega: Math.max(0, pedidas - recibidas),
      cantidad_problemas: Number(row.cantidad_problemas), cantidad_reposiciones: Number(row.cantidad_reposiciones),
      cantidad_repuesta: Number(row.cantidad_repuesta), puede_recibir: estadoHabilitado,
      cantidad_por_reponer: Number(row.cantidad_por_reponer), por_reponer_por_tipo };
  });
  const grupos = new Map();
  for (const row of normalizadas) {
    if (!grupos.has(Number(row.id_solicitud))) grupos.set(Number(row.id_solicitud), []);
    grupos.get(Number(row.id_solicitud)).push(row);
  }
  const multiples = [...grupos.values()].filter(items => items.length > 1).map(items => Number(items[0].id_solicitud));
  if (!multiples.length) return normalizadas;
  const [modelos] = await pool.query(`SELECT so.id_solicitud,COUNT(DISTINCT od.id_modelo) AS modelos
    FROM solicitud_ordenes so JOIN orden_detalles od ON od.id_orden=so.id_orden
    WHERE so.id_solicitud IN (?) GROUP BY so.id_solicitud`, [multiples]);
  const [entradas] = await pool.query(`SELECT so.id_solicitud,
      COUNT(DISTINCT CASE WHEN r.estado='Confirmada' THEN r.id_recepcion END) AS recepciones,
      COUNT(DISTINCT CASE WHEN r.estado='Confirmada' AND r.tipo_lote='REP' THEN r.id_recepcion END) AS reposiciones
    FROM solicitud_ordenes so JOIN orden_detalles od ON od.id_orden=so.id_orden
    JOIN recepcion_detalles rd ON rd.id_orden_detalle=od.id_orden_detalle
    JOIN recepciones r ON r.id_recepcion=rd.id_recepcion
    WHERE so.id_solicitud IN (?) GROUP BY so.id_solicitud`, [multiples]);
  const cantidadModelos = new Map(modelos.map(row=>[Number(row.id_solicitud),Number(row.modelos)]));
  const cantidadEntradas = new Map(entradas.map(row=>[Number(row.id_solicitud),row]));
  const resultado = [];
  for (const [id, items] of grupos) {
    if (items.length === 1) { resultado.push(items[0]); continue; }
    const first = items[0], sum = campo => items.reduce((total,row)=>total+Number(row[campo]||0),0);
    const pedidosIncluidos = items.map(row=>({id_orden:Number(row.id_orden),codigo:row.codigo_orden,
      colegios:row.colegios,fecha_emision:row.fecha_emision}));
    const unidades = sum('cantidad_pedida'), recibidas = sum('cantidad_recibida');
    const estados = new Set(items.map(row=>row.estado_orden));
    const estado = estados.size===1 ? items[0].estado_orden
      : items.some(row=>row.estado_orden==='Parcialmente recibida'||Number(row.cantidad_recibida)>0) ? 'Parcialmente recibida' : 'Aprobada';
    const por_reponer_por_tipo = Object.fromEntries(TIPOS_INCIDENCIA.map(tipo=>[tipo,items.reduce((total,row)=>total+Number(row.por_reponer_por_tipo[tipo]||0),0)]));
    const counts = cantidadEntradas.get(id) || {};
    const colegios = [...new Set(items.flatMap(row=>String(row.colegios||'').split(' / ').filter(Boolean)))].join(' / ');
    resultado.push({ ...first, id_orden:null, codigo_orden:first.codigo_solicitud, pedidos_incluidos:pedidosIncluidos,
      cantidad_pedidos:items.length, colegios, fecha_emision:items.reduce((min,row)=>String(row.fecha_emision)<String(min)?row.fecha_emision:min,first.fecha_emision),
      estado_orden:estado, cantidad_modelos:cantidadModelos.get(id)||0, cantidad_pedida:unidades,
      cantidad_recibida:recibidas, cantidad_conforme:sum('cantidad_conforme'), cantidad_problemas:sum('cantidad_problemas'),
      cantidad_entradas:Number(counts.recepciones||0),cantidad_reposiciones:Number(counts.reposiciones||0),
      cantidad_repuesta:sum('cantidad_repuesta'),cantidad_por_reponer:sum('cantidad_por_reponer'),
      cantidad_por_completar:sum('cantidad_por_completar'),cantidad_cumplida:sum('cantidad_cumplida'),
      cantidad_conforme_reposicion:sum('cantidad_conforme_reposicion'),cantidad_pendiente:Math.max(0,unidades-recibidas+sum('cantidad_por_reponer')),
      cantidad_pendiente_entrega:Math.max(0,unidades-recibidas),puede_recibir:items.some(row=>row.puede_recibir),por_reponer_por_tipo });
  }
  return resultado.sort((a,b)=>String(b.fecha_emision).localeCompare(String(a.fecha_emision))||Number(b.id_solicitud)-Number(a.id_solicitud));
}

// Conformes por línea, separados en recepción original (REC) y reposición (REP).
// Solo cuentan lotes confirmados; cada detalle de recepción se suma una sola vez.
async function cargarCumplimientoOrdenes(idsOrden) {
  if (!idsOrden.length) return new Map();
  const [lineas] = await pool.query(`SELECT od.id_orden,od.id_orden_detalle,od.cantidad_pedida,
      COALESCE(SUM(CASE WHEN r.tipo_lote='REC' THEN rd.cantidad_conforme ELSE 0 END),0) AS cantidad_conforme_original,
      COALESCE(SUM(CASE WHEN r.tipo_lote='REP' THEN rd.cantidad_conforme ELSE 0 END),0) AS cantidad_conforme_reposicion
    FROM orden_detalles od
    LEFT JOIN recepcion_detalles rd ON rd.id_orden_detalle=od.id_orden_detalle
    LEFT JOIN recepciones r ON r.id_recepcion=rd.id_recepcion AND r.estado='Confirmada'
    WHERE od.id_orden IN (?)
    GROUP BY od.id_orden,od.id_orden_detalle,od.cantidad_pedida`, [idsOrden]);
  const porOrden = new Map();
  for (const linea of lineas) {
    const id = Number(linea.id_orden);
    if (!porOrden.has(id)) porOrden.set(id, []);
    porOrden.get(id).push(linea);
  }
  return new Map([...porOrden].map(([id, items]) => [id, resumirCumplimiento(items)]));
}

async function cargarDatos(conn, idSolicitud) {
  const solicitud = await existeSolicitud(conn, idSolicitud);
  const [ordenes] = await conn.query(`SELECT o.id_orden,o.codigo,o.estado
    FROM solicitud_ordenes so JOIN ordenes_compra o ON o.id_orden=so.id_orden
    WHERE so.id_solicitud=? ORDER BY o.id_orden`, [idSolicitud]);
  if (!ordenes.length) throw fail('La orden consolidada no tiene pedidos internos.', 409);

  const [lineasRaw] = await conn.query(`SELECT o.id_orden,o.codigo AS codigo_orden,o.estado AS estado_orden,
      od.id_orden_detalle,od.id_modelo,m.nombre_modelo AS modelo,d.nombre_diseno AS tipo,c.nombre_categoria AS categoria,
      m.nivel_educativo,m.presentacion,
      od.cantidad_pedida,COALESCE(r.recibida,0) AS cantidad_recibida_acumulada,
      COALESCE(r.conforme,0) AS cantidad_conforme_acumulada,COALESCE(r.problemas,0) AS cantidad_problemas_acumulada,
      COALESCE(r.repuesta,0) AS cantidad_repuesta_acumulada,COALESCE(r.conforme_reposicion,0) AS cantidad_conforme_reposicion_acumulada
    FROM solicitud_ordenes so JOIN ordenes_compra o ON o.id_orden=so.id_orden
    JOIN orden_detalles od ON od.id_orden=o.id_orden JOIN modelos m ON m.id_modelo=od.id_modelo
    JOIN disenios d ON d.id_diseno=m.id_diseno JOIN categorias c ON c.id_categoria=d.id_categoria
    LEFT JOIN (
      SELECT rd.id_orden_detalle,
        SUM(CASE WHEN r0.estado='Confirmada' AND r0.tipo_lote='REC' THEN rd.cantidad_recibida ELSE 0 END) AS recibida,
        SUM(CASE WHEN r0.estado='Confirmada' AND r0.tipo_lote='REC' THEN rd.cantidad_conforme ELSE 0 END) AS conforme,
        SUM(CASE WHEN r0.estado='Confirmada' AND r0.tipo_lote='REC' THEN rd.cantidad_danada+rd.cantidad_incorrecta ELSE 0 END) AS problemas,
        SUM(CASE WHEN r0.estado='Confirmada' AND r0.tipo_lote='REP' THEN rd.cantidad_recibida ELSE 0 END) AS repuesta,
        SUM(CASE WHEN r0.estado='Confirmada' AND r0.tipo_lote='REP' THEN rd.cantidad_conforme ELSE 0 END) AS conforme_reposicion
      FROM recepcion_detalles rd JOIN recepciones r0 ON r0.id_recepcion=rd.id_recepcion
      GROUP BY rd.id_orden_detalle
    ) r ON r.id_orden_detalle=od.id_orden_detalle
    WHERE so.id_solicitud=? ORDER BY o.id_orden,od.id_orden_detalle`, [idSolicitud]);
  const lineas = lineasRaw.map(row => {
    const pedida = Number(row.cantidad_pedida);
    const recibida = Number(row.cantidad_recibida_acumulada);
    const conforme = Number(row.cantidad_conforme_acumulada);
    const cumplimiento = cumplimientoLinea({ cantidad_pedida: pedida, cantidad_conforme_original: conforme,
      cantidad_conforme_reposicion: row.cantidad_conforme_reposicion_acumulada });
    return { ...row, cantidad_pedida: pedida, cantidad_recibida_acumulada: recibida,
      cantidad_conforme_reposicion_acumulada: cumplimiento.cantidad_conforme_reposicion,
      cantidad_cumplida: cumplimiento.cantidad_cumplida,
      cantidad_por_completar: cumplimiento.cantidad_por_completar,
      cantidad_conforme_acumulada: conforme,
      cantidad_problemas_acumulada: Number(row.cantidad_problemas_acumulada),
      cantidad_repuesta_acumulada:Number(row.cantidad_repuesta_acumulada),
      cantidad_pendiente: Math.max(0, pedida - recibida),
      cantidad_pendiente_entrega: Math.max(0, pedida - recibida),
      puede_recibir: ['Aprobada','Parcialmente recibida'].includes(row.estado_orden) };
  });

  const [recepcionesRaw] = await conn.query(`SELECT r.id_recepcion,COALESCE(r.id_orden,od.id_orden) AS id_orden,
      IF(r.id_solicitud IS NULL,o.codigo,s.codigo) AS codigo_orden,r.id_solicitud,s.codigo AS codigo_solicitud,r.codigo_lote,
      r.fecha_recepcion,r.responsable,r.estado,r.tipo_lote,r.observaciones AS observacion,p.razon_social AS proveedor,
      rd.id_recepcion_detalle,rd.id_orden_detalle,od.id_modelo,m.nombre_modelo AS modelo,d.nombre_diseno AS tipo,
      c.nombre_categoria AS categoria,m.presentacion,
      rd.cantidad_recibida,rd.cantidad_conforme,rd.cantidad_danada,rd.cantidad_incorrecta
    FROM recepciones r
    LEFT JOIN recepcion_detalles rd ON rd.id_recepcion=r.id_recepcion
    LEFT JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    JOIN ordenes_compra o ON o.id_orden=COALESCE(r.id_orden,od.id_orden)
    JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    JOIN solicitudes_cotizacion s ON s.id_solicitud=so.id_solicitud
    LEFT JOIN modelos m ON m.id_modelo=od.id_modelo LEFT JOIN disenios d ON d.id_diseno=m.id_diseno
    LEFT JOIN categorias c ON c.id_categoria=d.id_categoria
    WHERE COALESCE(r.id_solicitud,so.id_solicitud)=? ORDER BY r.fecha_recepcion DESC,r.id_recepcion DESC,rd.id_recepcion_detalle`, [idSolicitud]);
  const recepcionesMap = new Map();
  for (const row of recepcionesRaw) {
    let receipt = recepcionesMap.get(row.id_recepcion);
    if (!receipt) {
      receipt = { id_recepcion: row.id_recepcion, id_orden: row.id_orden, id_solicitud: row.id_solicitud,
        codigo_orden: row.codigo_orden, codigo_solicitud: row.codigo_solicitud,
        codigo_lote: row.codigo_lote, fecha_recepcion: row.fecha_recepcion, responsable: row.responsable,
        proveedor:row.proveedor,tipo_lote:row.tipo_lote,estado: row.estado, observacion: row.observacion, detalles: [] };
      recepcionesMap.set(row.id_recepcion, receipt);
    }
    if (row.id_recepcion_detalle != null) receipt.detalles.push({
      id_recepcion_detalle: row.id_recepcion_detalle, id_orden_detalle: row.id_orden_detalle,
      id_modelo: row.id_modelo, modelo: row.modelo, presentacion: row.presentacion,
      cantidad_recibida: Number(row.cantidad_recibida), cantidad_conforme: Number(row.cantidad_conforme),
      cantidad_danada: Number(row.cantidad_danada), cantidad_incorrecta: Number(row.cantidad_incorrecta),
    });
  }
  // Cajas CR- de todos los lotes con una sola consulta; los lotes anteriores a las cajas quedan con [].
  const cajasPorRecepcion = await cargarCajasPorRecepcion(conn, [...recepcionesMap.keys()]);
  for (const receipt of recepcionesMap.values()) receipt.cajas = cajasPorRecepcion.get(Number(receipt.id_recepcion)) || [];

  const [incidenciasRaw] = await conn.query(`SELECT i.id_incidencia,i.tipo,i.cantidad_afectada,i.descripcion,i.estado,
      i.resolucion,i.fecha_registro,i.fecha_resolucion,r.id_recepcion,od.id_orden,r.codigo_lote,r.fecha_recepcion,
      o.codigo AS codigo_orden,p.razon_social AS proveedor,rd.id_recepcion_detalle,od.id_orden_detalle,od.id_modelo,m.nombre_modelo AS modelo,
      d.nombre_diseno AS tipo,c.nombre_categoria AS categoria,m.presentacion,
      COALESCE(rep.cantidad_repuesta,0) AS cantidad_repuesta
    FROM incidencias i JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=i.id_recepcion_detalle
    JOIN recepciones r ON r.id_recepcion=rd.id_recepcion JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    JOIN ordenes_compra o ON o.id_orden=od.id_orden JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    JOIN modelos m ON m.id_modelo=od.id_modelo JOIN disenios d ON d.id_diseno=m.id_diseno
    JOIN categorias c ON c.id_categoria=d.id_categoria
    LEFT JOIN (SELECT id_incidencia,SUM(cantidad_repuesta) AS cantidad_repuesta
      FROM incidencia_reposiciones GROUP BY id_incidencia) rep ON rep.id_incidencia=i.id_incidencia
    WHERE so.id_solicitud=? AND r.estado='Confirmada' AND r.tipo_lote='REC' ORDER BY i.fecha_registro,i.id_incidencia`, [idSolicitud]);
  const incidencias = incidenciasRaw.map(row => ({ ...row, cantidad_afectada: Number(row.cantidad_afectada),
    cantidad_repuesta: Number(row.cantidad_repuesta), por_reponer: Math.max(0, Number(row.cantidad_afectada) - Number(row.cantidad_repuesta)) }));
  const [reposicionesRaw] = await conn.query(`SELECT ir.id_incidencia,ir.cantidad_repuesta,rr.id_recepcion,rr.codigo_lote,
      rr.fecha_recepcion,rr.estado,rr_d.id_orden_detalle,ro.id_orden,ro.codigo AS codigo_orden,rp.razon_social AS proveedor,
      od.id_modelo,m.nombre_modelo AS modelo
    FROM incidencia_reposiciones ir
    JOIN incidencias i ON i.id_incidencia=ir.id_incidencia
    JOIN recepcion_detalles origen_rd ON origen_rd.id_recepcion_detalle=i.id_recepcion_detalle
    JOIN recepciones origen ON origen.id_recepcion=origen_rd.id_recepcion
    JOIN orden_detalles origen_od ON origen_od.id_orden_detalle=origen_rd.id_orden_detalle
    JOIN solicitud_ordenes so ON so.id_orden=origen_od.id_orden
    JOIN recepcion_detalles rr_d ON rr_d.id_recepcion_detalle=ir.id_recepcion_detalle
    JOIN recepciones rr ON rr.id_recepcion=rr_d.id_recepcion
    JOIN orden_detalles od ON od.id_orden_detalle=rr_d.id_orden_detalle
    JOIN ordenes_compra ro ON ro.id_orden=od.id_orden JOIN proveedores rp ON rp.id_proveedor=ro.id_proveedor
    JOIN modelos m ON m.id_modelo=od.id_modelo
    WHERE so.id_solicitud=? AND rr.tipo_lote='REP' AND rr.estado='Confirmada' ORDER BY rr.fecha_recepcion,rr.id_recepcion,ir.id_reposicion`,[idSolicitud]);
  const reposByIssue=new Map();
  for(const row of reposicionesRaw){
    if(!reposByIssue.has(Number(row.id_incidencia)))reposByIssue.set(Number(row.id_incidencia),[]);
    reposByIssue.get(Number(row.id_incidencia)).push({...row,cantidad_repuesta:Number(row.cantidad_repuesta)});
  }
  for(const issue of incidencias)issue.reposiciones=reposByIssue.get(Number(issue.id_incidencia))||[];
  for (const line of lineas) {
    const incidenciaPendiente=incidencias.filter(issue=>Number(issue.id_orden_detalle)===Number(line.id_orden_detalle))
      .reduce((sum,issue)=>sum+issue.por_reponer,0);
    line.cantidad_pendiente=Math.max(0,line.cantidad_pendiente_entrega)+incidenciaPendiente;
  }
  const gruposMap = new Map();
  const detalleRecepcionMap = new Map([...recepcionesMap.values()].flatMap(receipt => receipt.detalles.map(detail => {
    detail.por_reponer = 0;
    const linea = lineas.find(row => Number(row.id_orden_detalle) === Number(detail.id_orden_detalle));
    detail.pendiente_por_recibir = linea?.cantidad_pendiente ?? 0;
    return [Number(detail.id_recepcion_detalle), detail];
  })));
  for (const incidencia of incidencias) {
    const detalleRecepcion = detalleRecepcionMap.get(Number(incidencia.id_recepcion_detalle));
    if (detalleRecepcion) detalleRecepcion.por_reponer += incidencia.por_reponer;
    let group = gruposMap.get(incidencia.id_modelo);
    if (!group) {
      group = { id_modelo: incidencia.id_modelo, modelo: incidencia.modelo, presentacion: incidencia.presentacion,
        cantidad_danada: 0, cantidad_repuesta: 0, por_reponer: 0, casos: [] };
      gruposMap.set(incidencia.id_modelo, group);
    }
    group.cantidad_danada += incidencia.cantidad_afectada;
    group.cantidad_repuesta += incidencia.cantidad_repuesta;
    group.por_reponer += incidencia.por_reponer;
    group.casos.push(incidencia);
  }
  return { ...solicitud, ordenes, lineas, recepciones: [...recepcionesMap.values()], incidencias,
    grupos_incidencias: [...gruposMap.values()] };
}

async function validarLineas(conn, idSolicitud, lineas, idOrden = null) {
  if (!Array.isArray(lineas) || !lineas.length || lineas.length > 500) throw fail('Agrega al menos una línea de recepción.');
  const ids = lineas.map(line => Number(line?.id_orden_detalle));
  if (ids.some(id => !idValido(id)) || new Set(ids).size !== ids.length) throw fail('Hay líneas de compra inválidas o repetidas.');
  const [rows] = await conn.query(`SELECT od.id_orden_detalle,od.id_orden,od.id_modelo,o.estado,s.estado AS estado_solicitud
    FROM solicitud_ordenes so JOIN ordenes_compra o ON o.id_orden=so.id_orden
    JOIN solicitudes_cotizacion s ON s.id_solicitud=so.id_solicitud
    JOIN orden_detalles od ON od.id_orden=o.id_orden
    WHERE so.id_solicitud=? ${idOrden == null ? '' : 'AND o.id_orden=?'} AND od.id_orden_detalle IN (?) ORDER BY o.id_orden,od.id_orden_detalle FOR UPDATE`,
    idOrden == null ? [idSolicitud, ids] : [idSolicitud, idOrden, ids]);
  if (rows.length !== ids.length) throw fail('Una línea no pertenece a esta orden consolidada.', 409);
  if (rows.some(row => row.estado_solicitud === 'Cancelada' || row.estado === 'Cancelada')) throw fail('No se puede recibir una orden cancelada.', 409);
  if (rows.some(row => !['Aprobada','Parcialmente recibida'].includes(row.estado))) {
    throw fail('Solo se pueden recibir órdenes aprobadas.', 409);
  }
  return new Map(rows.map(row => [Number(row.id_orden_detalle), row]));
}

// Saldo por modelo con datos de la base, dentro de la transacción. Lectura con bloqueo (FOR UPDATE):
// lee lo último confirmado aunque la transacción ya tenga una instantánea y bloquea las líneas, de
// modo que registrar y confirmarBorrador (por orden o por solicitud) no consumen a la vez el mismo saldo.
async function validarCantidadPendiente(conn, lineas) {
  const ids = lineas.map(line => line.id_orden_detalle);
  const [rows] = await conn.query(`SELECT od.id_orden_detalle,od.cantidad_pedida,
      COALESCE(SUM(CASE WHEN r.tipo_lote='REC' THEN rd.cantidad_recibida ELSE 0 END),0) AS recibida
    FROM orden_detalles od
    LEFT JOIN recepcion_detalles rd ON rd.id_orden_detalle=od.id_orden_detalle
    LEFT JOIN recepciones r ON r.id_recepcion=rd.id_recepcion AND r.estado='Confirmada'
    WHERE od.id_orden_detalle IN (?) GROUP BY od.id_orden_detalle,od.cantidad_pedida FOR UPDATE`, [ids]);
  const actuales = new Map(rows.map(row => [Number(row.id_orden_detalle), row]));
  for (const line of lineas) {
    const actual = actuales.get(Number(line.id_orden_detalle));
    const pendiente = Math.max(0, Number(actual.cantidad_pedida) - Number(actual.recibida));
    if (Number(line.cantidad_recibida) > pendiente) {
      throw fail(`Solo quedan ${pendiente} unidades por recibir de este modelo. Registra las reposiciones en Incidencias.`, 409);
    }
  }
}

export function normalizarLineasRecepcion(lineas) {
  if (!Array.isArray(lineas) || !lineas.length || lineas.length > 500) throw fail('Agrega al menos una linea recibida.');
  return lineas.map(line => {
    const id_orden_detalle = Number(line?.id_orden_detalle);
    const cantidad_recibida = Number(line?.cantidad_recibida);
    if (!idValido(id_orden_detalle) || !cantidadValida(cantidad_recibida)) throw fail('Revisa las cantidades recibidas.');
    const incidencias = Array.isArray(line.incidencias) ? line.incidencias : [];
    if (incidencias.length > 20) throw fail('Hay demasiadas incidencias para un modelo.');
    const problemas = incidencias.map(issue => {
      const tipo = typeof issue?.tipo === 'string' ? issue.tipo.trim() : '';
      const cantidad_afectada = Number(issue?.cantidad_afectada);
      if (!TIPOS_INCIDENCIA.includes(tipo) || !cantidadValida(cantidad_afectada) || cantidad_afectada < 1) throw fail('Revisa el tipo y la cantidad de la incidencia.');
      return { tipo, cantidad_afectada, descripcion: textoOpcional(issue.descripcion, 1000) };
    });
    const cantidad_problemas = problemas.reduce((sum, issue) => sum + issue.cantidad_afectada, 0);
    if (cantidad_problemas > cantidad_recibida) throw fail('Las unidades con problemas no pueden superar las unidades que llegaron.');
    const danadasPorIncidencia = problemas.filter(issue => issue.tipo === 'Daño').reduce((sum, issue) => sum + issue.cantidad_afectada, 0);
    const incorrectasPorIncidencia = problemas.filter(issue => issue.tipo === 'Modelo incorrecto').reduce((sum, issue) => sum + issue.cantidad_afectada, 0);
    const cantidad_danada = line.cantidad_danada == null ? danadasPorIncidencia : Number(line.cantidad_danada);
    const cantidad_incorrecta = line.cantidad_incorrecta == null ? incorrectasPorIncidencia : Number(line.cantidad_incorrecta);
    const cantidad_conforme = line.cantidad_conforme == null ? cantidad_recibida-cantidad_danada-cantidad_incorrecta : Number(line.cantidad_conforme);
    if (![cantidad_conforme,cantidad_danada,cantidad_incorrecta].every(cantidadValida)
      || cantidad_conforme+cantidad_danada+cantidad_incorrecta!==cantidad_recibida
      || danadasPorIncidencia>cantidad_danada || incorrectasPorIncidencia>cantidad_incorrecta) throw fail('La inspección supera las unidades recibidas o sus incidencias no coinciden.');
    return { id_orden_detalle, cantidad_recibida, cantidad_problemas, incidencias: problemas, cantidad_danada, cantidad_incorrecta, cantidad_conforme };
  }).filter(line => line.cantidad_recibida > 0);
}

async function buscarRepetida(conn, tipo, clave, esperado, modo) {
  const idsOrden = [...new Set(esperado.map(item => item.id_orden))].sort((a, b) => a - b);
  const [rows] = await conn.query('SELECT id_recepcion,id_orden,codigo_lote,observaciones FROM recepciones WHERE tipo_lote=? AND clave_operacion=? AND id_orden IN (?) FOR UPDATE', [tipo,clave,idsOrden]);
  if (!rows.length) return null;
  if (rows.length !== idsOrden.length) throw fail('La operación ya se inició parcialmente; contacta al administrador antes de reintentar.', 409);
  const esperadoPorOrden = new Map(idsOrden.map(id => [id, esperado.filter(item => item.id_orden === id)]));
  const reposiciones = modo === 'reposicion' ? esperado.flatMap(item => item.aplicaciones.map(app => ({
    id_orden: item.id_orden, id_incidencia: app.id_incidencia, id_orden_detalle: item.id_orden_detalle, cantidad: app.cantidad,
  }))) : [];
  for (const receipt of rows) {
    const expectedLines = esperadoPorOrden.get(Number(receipt.id_orden)) || [];
    if ((receipt.observaciones || null) !== expectedLines[0]?.observacion) throw fail('La clave de operación ya se utilizó con otros datos.', 409);
    const [saved] = await conn.query(`SELECT rd.id_recepcion_detalle,rd.id_orden_detalle,rd.cantidad_recibida,rd.cantidad_conforme,rd.cantidad_danada,rd.cantidad_incorrecta
      FROM recepcion_detalles rd WHERE rd.id_recepcion=? ORDER BY rd.id_orden_detalle`, [receipt.id_recepcion]);
    const wanted = expectedLines.map(item => ({ id_orden_detalle: item.id_orden_detalle, cantidad_recibida: item.cantidad_recibida,
      cantidad_conforme: item.cantidad_conforme, cantidad_danada: item.cantidad_danada, cantidad_incorrecta: item.cantidad_incorrecta,
      incidencias: item.incidencias || [] })).sort((a,b)=>a.id_orden_detalle-b.id_orden_detalle);
    if(saved.length!==wanted.length) throw fail('La clave de operacion ya se utilizo con otros datos.',409);
    for(let index=0;index<saved.length;index++){
      const row=saved[index],want=wanted[index];
      const numeric={id_orden_detalle:Number(row.id_orden_detalle),cantidad_recibida:Number(row.cantidad_recibida),cantidad_conforme:Number(row.cantidad_conforme),cantidad_danada:Number(row.cantidad_danada),cantidad_incorrecta:Number(row.cantidad_incorrecta)};
      const expected={id_orden_detalle:want.id_orden_detalle,cantidad_recibida:want.cantidad_recibida,cantidad_conforme:want.cantidad_conforme,cantidad_danada:want.cantidad_danada,cantidad_incorrecta:want.cantidad_incorrecta};
      if(JSON.stringify(numeric)!==JSON.stringify(expected)) throw fail('La clave de operacion ya se utilizo con otros datos.',409);
      const [savedIssues]=await conn.query('SELECT tipo,cantidad_afectada,descripcion FROM incidencias WHERE id_recepcion_detalle=? ORDER BY id_incidencia',[row.id_recepcion_detalle]);
      const issues=savedIssues.map(issue=>({tipo:issue.tipo,cantidad_afectada:Number(issue.cantidad_afectada),descripcion:issue.descripcion||null}));
      if(JSON.stringify(issues)!==JSON.stringify(want.incidencias)) throw fail('La clave de operacion ya se utilizo con otros datos.',409);
    }
  }
  if (modo === 'reposicion') {
    const [saved] = await conn.query(`SELECT r.id_orden,i.id_incidencia,rd.id_orden_detalle,ir.cantidad_repuesta
      FROM incidencia_reposiciones ir JOIN incidencias i ON i.id_incidencia=ir.id_incidencia
      JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=ir.id_recepcion_detalle
      JOIN recepciones r ON r.id_recepcion=rd.id_recepcion WHERE r.tipo_lote=? AND r.clave_operacion=? AND r.id_orden IN (?)
      ORDER BY r.id_orden,i.id_incidencia,rd.id_orden_detalle`, [tipo,clave,idsOrden]);
    const wanted = reposiciones.sort((a, b) => a.id_orden - b.id_orden || a.id_incidencia - b.id_incidencia || a.id_orden_detalle - b.id_orden_detalle)
      .map(({ id_orden, id_incidencia, id_orden_detalle, cantidad }) => ({ id_orden, id_incidencia, id_orden_detalle, cantidad_repuesta: cantidad }));
    if (JSON.stringify(saved.map(row => ({ id_orden: Number(row.id_orden), id_incidencia: Number(row.id_incidencia),
      id_orden_detalle: Number(row.id_orden_detalle), cantidad_repuesta: Number(row.cantidad_repuesta) }))) !== JSON.stringify(wanted)) {
      throw fail('La clave de operación ya se utilizó con otros datos.', 409);
    }
  }
  return rows.map(row => Number(row.id_recepcion));
}

async function buscarReposicionRepetida(conn, idSolicitud, clave, solicitados, observacion, idOrden = null) {
  if (idOrden == null) {
    const [receipts] = await conn.query("SELECT id_recepcion,observaciones FROM recepciones WHERE id_solicitud=? AND tipo_lote='REP' AND clave_operacion=? FOR UPDATE", [idSolicitud,clave]);
    let idsRecepcion = receipts.map(row=>Number(row.id_recepcion));
    if (!receipts.length) {
      const [legacy] = await conn.query(`SELECT r.id_recepcion,r.observaciones FROM solicitud_ordenes so
        JOIN recepciones r ON r.id_orden=so.id_orden WHERE so.id_solicitud=? AND r.tipo_lote='REP' AND r.clave_operacion=? ORDER BY r.id_orden FOR UPDATE`, [idSolicitud,clave]);
      if (!legacy.length) return null;
      if (legacy.some(row=>(row.observaciones||null)!==(observacion||'Reposición de incidencias'))) throw fail('La clave de operación ya se utilizó con otros datos.',409);
      idsRecepcion=legacy.map(row=>Number(row.id_recepcion));
    } else if (receipts.length !== 1 || (receipts[0].observaciones || null) !== (observacion || 'Reposición de incidencias')) throw fail('La clave de operación ya se utilizó con otros datos.',409);
    const [lineas] = await conn.query(`SELECT od.id_modelo,SUM(rd.cantidad_recibida) AS cantidad FROM recepcion_detalles rd
      JOIN recepciones r ON r.id_recepcion=rd.id_recepcion JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
      WHERE r.id_recepcion IN (?) GROUP BY od.id_modelo`, [idsRecepcion]);
    const existentes = new Map(lineas.map(row=>[Number(row.id_modelo),Number(row.cantidad)]));
    if (existentes.size!==solicitados.size || [...solicitados].some(([id,cantidad])=>existentes.get(id)!==cantidad)) throw fail('La clave de operación ya se utilizó con otros datos.',409);
    return idsRecepcion;
  }
  const [ordenes] = idOrden == null
    ? await conn.query(`SELECT o.id_orden FROM solicitud_ordenes so
      JOIN ordenes_compra o ON o.id_orden=so.id_orden WHERE so.id_solicitud=? ORDER BY o.id_orden`, [idSolicitud])
    : [[{ id_orden: Number(idOrden) }]];
  const idsOrden=ordenes.map(row=>Number(row.id_orden));
  const [receipts] = await conn.query("SELECT id_recepcion,id_orden,codigo_lote,observaciones FROM recepciones WHERE tipo_lote='REP' AND clave_operacion=? AND id_orden IN (?) FOR UPDATE", [clave,idsOrden]);
  if (!receipts.length) return null;
  if (receipts.some(row => (row.observaciones || null) !== (observacion || 'Reposición de incidencias'))) {
    throw fail('La clave de operación ya se utilizó con otros datos.', 409);
  }
  const [lineas] = await conn.query(`SELECT od.id_modelo,SUM(rd.cantidad_recibida) AS cantidad
    FROM recepcion_detalles rd JOIN recepciones r ON r.id_recepcion=rd.id_recepcion
    JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    WHERE r.tipo_lote='REP' AND r.clave_operacion=? AND r.id_orden IN (?) GROUP BY od.id_modelo ORDER BY od.id_modelo`, [clave,idsOrden]);
  const existentes = new Map(lineas.map(row => [Number(row.id_modelo), Number(row.cantidad)]));
  if (existentes.size !== solicitados.size || [...solicitados].some(([id, cantidad]) => existentes.get(id) !== cantidad)) {
    throw fail('La clave de operación ya se utilizó con otros datos.', 409);
  }
  const [aplicaciones] = await conn.query(`SELECT od.id_modelo,SUM(ir.cantidad_repuesta) AS cantidad
    FROM incidencia_reposiciones ir JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=ir.id_recepcion_detalle
    JOIN recepciones r ON r.id_recepcion=rd.id_recepcion JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    WHERE r.tipo_lote='REP' AND r.clave_operacion=? AND r.id_orden IN (?) GROUP BY od.id_modelo ORDER BY od.id_modelo`, [clave,idsOrden]);
  const aplicadas = new Map(aplicaciones.map(row => [Number(row.id_modelo), Number(row.cantidad)]));
  if (aplicadas.size !== solicitados.size || [...solicitados].some(([id, cantidad]) => aplicadas.get(id) !== cantidad)) {
    throw fail('La clave de operación ya se utilizó con otros datos.', 409);
  }
  return receipts.map(row => Number(row.id_recepcion));
}

async function insertarLotes(conn, idSolicitud, tipo, clave, preparados, estadoRecepcion = 'Borrador') {
  const idsRecepcion = [];
  for (const item of preparados) {
    const code = await siguienteCodigoLote(conn,tipo);
    const [header] = await conn.execute(`INSERT INTO recepciones (id_orden,tipo_lote,clave_operacion,codigo_lote,fecha_recepcion,responsable,estado,observaciones)
      VALUES (?,?,?,?,CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'),?,?,?)`,
    [item.id_orden,tipo,clave,code,item.responsable || null,estadoRecepcion,item.observacion]);
    idsRecepcion.push(Number(header.insertId));
    const details = new Map();
    for (const line of item.lineas) {
      const [detail] = await conn.execute(`INSERT INTO recepcion_detalles
        (id_recepcion,id_orden_detalle,cantidad_recibida,cantidad_conforme,cantidad_danada,cantidad_incorrecta,observaciones)
        VALUES (?,?,?,?,?,?,NULL)`, [header.insertId, line.id_orden_detalle, line.cantidad_recibida,
        line.cantidad_conforme, line.cantidad_danada || 0, line.cantidad_incorrecta || 0]);
      details.set(line.id_orden_detalle, Number(detail.insertId));
      for (const application of line.aplicaciones || []) {
        await conn.execute('INSERT INTO incidencia_reposiciones (id_incidencia,id_recepcion_detalle,cantidad_repuesta) VALUES (?,?,?)',
          [application.id_incidencia, detail.insertId, application.cantidad]);
      }
      for (const issue of line.incidencias || []) {
        await conn.execute(`INSERT INTO incidencias (id_recepcion_detalle,tipo,cantidad_afectada,descripcion,estado)
          VALUES (?,?,?,?,'Pendiente')`, [detail.insertId, issue.tipo, issue.cantidad_afectada, issue.descripcion]);
      }
    }
    item.detallesGuardados = details;
  }
  return idsRecepcion;
}

async function cargarLineasParaAsignacion(conn, idSolicitud, idsModelos) {
  const [rows] = await conn.query(`SELECT od.id_orden_detalle,od.id_orden,od.id_modelo,od.cantidad_pedida,
      o.fecha_emision,o.estado,COALESCE(rec.cantidad,0) AS recibida
    FROM solicitud_ordenes so JOIN ordenes_compra o ON o.id_orden=so.id_orden
    JOIN orden_detalles od ON od.id_orden=o.id_orden
    LEFT JOIN (SELECT rd.id_orden_detalle,SUM(rd.cantidad_recibida) AS cantidad
      FROM recepcion_detalles rd JOIN recepciones r ON r.id_recepcion=rd.id_recepcion
      WHERE r.estado='Confirmada' AND r.tipo_lote='REC' GROUP BY rd.id_orden_detalle) rec
      ON rec.id_orden_detalle=od.id_orden_detalle
    WHERE so.id_solicitud=? AND od.id_modelo IN (?)
    ORDER BY o.fecha_emision,o.id_orden,od.id_orden_detalle FOR UPDATE`, [idSolicitud, idsModelos]);
  const lineas = rows.map(row => ({ ...row, id_orden: Number(row.id_orden), id_modelo: Number(row.id_modelo),
    id_orden_detalle: Number(row.id_orden_detalle), pendiente: Math.max(0, Number(row.cantidad_pedida)-Number(row.recibida)) }));
  if (lineas.some(row => row.pendiente > 0 && !['Aprobada','Parcialmente recibida'].includes(row.estado))) {
    throw fail('La compra incluye unidades pendientes de un pedido que no está habilitado para recibir.', 409);
  }
  return lineas;
}

export function asignarRecepcionPorModelo(lineasModelo, cajas, lineasOrigen) {
  const tieneCajas = Array.isArray(cajas);
  const cajasFuente = tieneCajas ? cajas : lineasModelo.map(line => ({ observaciones: null, contenidos: [{ clave: line.id_orden_detalle,
    cantidad_recibida: line.cantidad_recibida, cantidad_conforme: line.cantidad_conforme,
    cantidad_danada: line.cantidad_danada, cantidad_incorrecta: line.cantidad_incorrecta }] }));
  const porModelo = new Map();
  for (const line of lineasModelo) porModelo.set(Number(line.id_orden_detalle), line);
  const origenPorModelo = new Map();
  for (const line of lineasOrigen) {
    if (!origenPorModelo.has(line.id_modelo)) origenPorModelo.set(line.id_modelo, []);
    origenPorModelo.get(line.id_modelo).push(line);
  }
  const porDetalle = new Map();
  const restantes = new Map(lineasOrigen.map(line => [line.id_orden_detalle, line.pendiente]));
  const cajasAsignadas = tieneCajas ? cajas.map(caja => ({ ...caja, contenidos: [] })) : null;
  for (let ci=0; ci<cajasFuente.length; ci++) {
    for (const contenido of cajasFuente[ci].contenidos) {
      const idModelo = Number(contenido.clave);
      const solicitudModelo = porModelo.get(idModelo);
      const destinos = origenPorModelo.get(idModelo) || [];
      if (!solicitudModelo || !destinos.length) throw fail('Una caja contiene un modelo que no pertenece a esta compra consolidada.', 409);
      let porTipo = { cantidad_danada: contenido.cantidad_danada, cantidad_incorrecta: contenido.cantidad_incorrecta,
        cantidad_conforme: contenido.cantidad_conforme };
      let falta = contenido.cantidad_recibida;
      for (const destino of destinos) {
        if (!falta) break;
        const cantidad = Math.min(falta, restantes.get(destino.id_orden_detalle) || 0);
        if (!cantidad) continue;
        falta -= cantidad;
        restantes.set(destino.id_orden_detalle, restantes.get(destino.id_orden_detalle)-cantidad);
        const fragmento = { id_orden_detalle: destino.id_orden_detalle, cantidad_recibida: cantidad,
          cantidad_danada: 0, cantidad_incorrecta: 0, cantidad_conforme: 0 };
        // La caja conserva su conteo físico; al atribuir unidades fungibles, los problemas se
        // imputan primero a las líneas más antiguas y lo restante queda conforme.
        for (const tipo of ['cantidad_danada','cantidad_incorrecta','cantidad_conforme']) {
          const asignada = Math.min(cantidad-fragmento.cantidad_danada-fragmento.cantidad_incorrecta-fragmento.cantidad_conforme, porTipo[tipo]);
          fragmento[tipo] += asignada; porTipo[tipo] -= asignada;
        }
        const detalle = porDetalle.get(destino.id_orden_detalle) || { ...destino, cantidad_recibida: 0,
          cantidad_conforme: 0, cantidad_danada: 0, cantidad_incorrecta: 0, incidencias: [] };
        for (const campo of ['cantidad_recibida','cantidad_conforme','cantidad_danada','cantidad_incorrecta']) detalle[campo] += fragmento[campo];
        porDetalle.set(destino.id_orden_detalle, detalle);
        if (tieneCajas) cajasAsignadas[ci].contenidos.push({ ...contenido, clave: destino.id_orden_detalle,
          id_orden_detalle: destino.id_orden_detalle, ...fragmento });
      }
      if (falta || porTipo.cantidad_danada || porTipo.cantidad_incorrecta || porTipo.cantidad_conforme) {
        throw fail(`La recepción del modelo ${solicitudModelo.modelo} supera el pendiente de sus pedidos originales.`, 409);
      }
    }
  }
  for (const [idModelo, solicitudModelo] of porModelo) {
    const detalles = [...porDetalle.values()].filter(line => line.id_modelo === idModelo)
      .sort((a,b) => lineasOrigen.findIndex(x=>x.id_orden_detalle===a.id_orden_detalle)-lineasOrigen.findIndex(x=>x.id_orden_detalle===b.id_orden_detalle));
    const categorias = [ ['Daño','cantidad_danada'], ['Modelo incorrecto','cantidad_incorrecta'] ];
    for (const [tipo, campo] of categorias) {
      const capacidades = detalles.map(line => ({ line, restante: line[campo] }));
      for (const issue of (solicitudModelo.incidencias || []).filter(item => item.tipo === tipo)) {
        let falta = issue.cantidad_afectada;
        for (const destino of capacidades) {
          if (!falta) break;
          const cantidad = Math.min(falta, destino.restante);
          if (!cantidad) continue;
          destino.restante -= cantidad; falta -= cantidad;
          destino.line.incidencias.push({ ...issue, cantidad_afectada: cantidad });
        }
        if (falta) throw fail('Las incidencias no coinciden con las unidades dañadas o incorrectas recibidas.', 409);
      }
      if (capacidades.some(destino => destino.restante)) throw fail('Registra todos los motivos de las unidades con problemas.', 409);
    }
  }
  const preparados = [...porDetalle.values()].sort((a,b)=>a.id_orden_detalle-b.id_orden_detalle);
  return { lineas: preparados, cajas: cajasAsignadas };
}

async function buscarRecepcionConsolidadaRepetida(conn, idSolicitud, tipo, clave, esperado, observacion) {
  const [[receipt]] = await conn.query(`SELECT id_recepcion,codigo_lote,observaciones FROM recepciones
    WHERE id_solicitud=? AND tipo_lote=? AND clave_operacion=? FOR UPDATE`, [idSolicitud,tipo,clave]);
  if (!receipt) return null;
  if ((receipt.observaciones || null) !== (observacion || null)) throw fail('La clave de operación ya se utilizó con otros datos.',409);
  const [details] = await conn.query(`SELECT id_recepcion_detalle,id_orden_detalle,cantidad_recibida,cantidad_conforme,cantidad_danada,cantidad_incorrecta
    FROM recepcion_detalles WHERE id_recepcion=? ORDER BY id_orden_detalle`, [receipt.id_recepcion]);
  const wanted = esperado.map(line => ({ id_orden_detalle:Number(line.id_orden_detalle), cantidad_recibida:Number(line.cantidad_recibida),
    cantidad_conforme:Number(line.cantidad_conforme), cantidad_danada:Number(line.cantidad_danada), cantidad_incorrecta:Number(line.cantidad_incorrecta) }))
    .sort((a,b)=>a.id_orden_detalle-b.id_orden_detalle);
  const saved = details.map(line => ({ id_orden_detalle:Number(line.id_orden_detalle), cantidad_recibida:Number(line.cantidad_recibida),
    cantidad_conforme:Number(line.cantidad_conforme), cantidad_danada:Number(line.cantidad_danada), cantidad_incorrecta:Number(line.cantidad_incorrecta) }));
  if (JSON.stringify(saved)!==JSON.stringify(wanted)) throw fail('La clave de operación ya se utilizó con otros datos.',409);
  for (const detail of details) {
    const [issues] = await conn.query('SELECT tipo,cantidad_afectada,descripcion FROM incidencias WHERE id_recepcion_detalle=? ORDER BY id_incidencia', [detail.id_recepcion_detalle]);
    const expectedIssues = esperado.find(line=>Number(line.id_orden_detalle)===Number(detail.id_orden_detalle))?.incidencias || [];
    if (JSON.stringify(issues.map(issue=>({tipo:issue.tipo,cantidad_afectada:Number(issue.cantidad_afectada),descripcion:issue.descripcion||null})))
      !== JSON.stringify(expectedIssues.map(issue=>({tipo:issue.tipo,cantidad_afectada:Number(issue.cantidad_afectada),descripcion:issue.descripcion||null})))) {
      throw fail('La clave de operación ya se utilizó con otros datos.',409);
    }
  }
  return Number(receipt.id_recepcion);
}

async function insertarRecepcionConsolidada(conn, idSolicitud, tipo, clave, item, responsable, estado) {
  const codigo = await siguienteCodigoLote(conn,tipo);
  const [header] = await conn.execute(`INSERT INTO recepciones
    (id_orden,id_solicitud,tipo_lote,clave_operacion,codigo_lote,fecha_recepcion,responsable,estado,observaciones)
    VALUES (NULL,?,?,?,?,CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'),?,?,?)`,
  [idSolicitud,tipo,clave,codigo,responsable,estado,item.observacion]);
  const details = new Map();
  for (const line of item.lineas) {
    const [detail] = await conn.execute(`INSERT INTO recepcion_detalles
      (id_recepcion,id_orden_detalle,cantidad_recibida,cantidad_conforme,cantidad_danada,cantidad_incorrecta,observaciones)
      VALUES (?,?,?,?,?,?,NULL)`, [header.insertId,line.id_orden_detalle,line.cantidad_recibida,line.cantidad_conforme,
      line.cantidad_danada || 0,line.cantidad_incorrecta || 0]);
    details.set(Number(line.id_orden_detalle),Number(detail.insertId));
    for (const application of line.aplicaciones || []) await conn.execute(
      'INSERT INTO incidencia_reposiciones (id_incidencia,id_recepcion_detalle,cantidad_repuesta) VALUES (?,?,?)',
      [application.id_incidencia,detail.insertId,application.cantidad]);
    for (const issue of line.incidencias || []) await conn.execute(`INSERT INTO incidencias
      (id_recepcion_detalle,tipo,cantidad_afectada,descripcion,estado) VALUES (?,?,?,?,'Pendiente')`,
    [detail.insertId,issue.tipo,issue.cantidad_afectada,issue.descripcion]);
  }
  item.id_orden = null; item.detallesGuardados = details;
  return Number(header.insertId);
}

async function registrarEntradasKardex(conn, preparados) {
  for (const item of preparados) {
    for (const [idDetalle, idRecepcionDetalle] of item.detallesGuardados) {
      const line = item.lineas.find(row => Number(row.id_orden_detalle) === Number(idDetalle));
      const conformes = Number(line?.cantidad_conforme || 0);
      if (conformes > 0) await conn.execute(
        "INSERT INTO movimientos_inventario (tipo,cantidad,id_recepcion_detalle,descripcion) VALUES ('Entrada',?,?,?)",
        [conformes, idRecepcionDetalle, 'Entrada por recepción confirmada']);
    }
  }
}

// Resumen de líneas para la auditoría (cantidades por línea de la orden; sin datos de cajas).
const lineasAuditoria = lineas => lineas.map(l => ({ id_orden_detalle: Number(l.id_orden_detalle),
  recibida: Number(l.cantidad_recibida || 0), conforme: Number(l.cantidad_conforme || 0),
  danada: Number(l.cantidad_danada || 0), incorrecta: Number(l.cantidad_incorrecta || 0) }));

async function actualizarEstadoOrdenTrasRecepcion(conn, idOrden) {
  const [[totales]] = await conn.query(`SELECT COUNT(*) AS total,SUM(CASE WHEN COALESCE(x.recibidas,0)>=od.cantidad_pedida THEN 1 ELSE 0 END) AS completas
    FROM orden_detalles od LEFT JOIN (SELECT rd.id_orden_detalle,SUM(rd.cantidad_recibida) AS recibidas FROM recepcion_detalles rd
      JOIN recepciones r ON r.id_recepcion=rd.id_recepcion WHERE r.estado='Confirmada' AND r.tipo_lote='REC' GROUP BY rd.id_orden_detalle) x ON x.id_orden_detalle=od.id_orden_detalle
    WHERE od.id_orden=?`, [Number(idOrden)]);
  const state = Number(totales.total)>0 && Number(totales.completas)===Number(totales.total) ? 'Recibida' : 'Parcialmente recibida';
  await conn.query("UPDATE ordenes_compra SET estado=? WHERE id_orden=? AND estado IN ('Aprobada','Parcialmente recibida')", [state,Number(idOrden)]);
}

export const recepcionesService = {
  async confirmarBorrador(idOrden, idRecepcion) {
    if (!idValido(idOrden) || !idValido(idRecepcion)) throw fail('Recepción inválida.');
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[orden]] = await conn.query('SELECT id_orden,estado FROM ordenes_compra WHERE id_orden=? FOR UPDATE', [Number(idOrden)]);
      const [[recepcion]] = await conn.query('SELECT id_recepcion,estado FROM recepciones WHERE id_recepcion=? AND id_orden=? FOR UPDATE', [Number(idRecepcion), Number(idOrden)]);
      if (!orden || !recepcion) throw fail('Orden o recepción no encontrada.', 404);
      if (!['Aprobada','Parcialmente recibida'].includes(orden.estado)) throw fail('Solo se reciben órdenes aprobadas.', 409);
      if (recepcion.estado !== 'Borrador') throw fail('La recepción ya no está en borrador.', 409);
      const [details] = await conn.query(`SELECT rd.id_recepcion_detalle,rd.id_orden_detalle,rd.cantidad_recibida,rd.cantidad_conforme,
        rd.cantidad_danada,rd.cantidad_incorrecta FROM recepcion_detalles rd WHERE rd.id_recepcion=? ORDER BY rd.id_orden_detalle FOR UPDATE`, [Number(idRecepcion)]);
      if (!details.length || details.some(d => Number(d.cantidad_conforme)+Number(d.cantidad_danada)+Number(d.cantidad_incorrecta)!==Number(d.cantidad_recibida)))
        throw fail('No se puede confirmar: completa la inspección de todas las unidades.', 409);
      await validarCantidadPendiente(conn, details.map(d => ({id_orden_detalle:Number(d.id_orden_detalle),cantidad_recibida:Number(d.cantidad_recibida)})));
      await conn.query("UPDATE recepciones SET estado='Confirmada' WHERE id_recepcion=? AND estado='Borrador'", [Number(idRecepcion)]);
      for (const d of details) if (Number(d.cantidad_conforme)>0) await conn.query("INSERT INTO movimientos_inventario (tipo,cantidad,id_recepcion_detalle,descripcion) VALUES ('Entrada',?,?,?)",
        [Number(d.cantidad_conforme),Number(d.id_recepcion_detalle),'Entrada por recepción confirmada']);
      await actualizarEstadoOrdenTrasRecepcion(conn, Number(idOrden));
      await registrarAuditoria(conn, { id_entidad: Number(idRecepcion),
        descripcion: `Recepción ${idRecepcion} de la orden ${idOrden} confirmada; entradas registradas en Kardex.`,
        antes: { estado: recepcion.estado, estado_orden: orden.estado },
        despues: { estado: 'Confirmada', lineas: lineasAuditoria(details),
          entradas_kardex: details.reduce((total, d) => total + Number(d.cantidad_conforme), 0) } });
      await conn.commit();
      return this.obtenerRecepcionOrden(Number(idOrden), Number(idRecepcion));
    } catch (error) { await conn.rollback(); throw errorDeConcurrencia(error) || error; }
    finally { conn.release(); }
  },
  async cancelarBorrador(idOrden,idRecepcion) {
    const conn=await pool.getConnection();
    try { await conn.beginTransaction();
      const [[row]]=await conn.query('SELECT estado FROM recepciones WHERE id_recepcion=? AND id_orden=? FOR UPDATE',[Number(idRecepcion),Number(idOrden)]);
      if(!row)throw fail('Recepción no encontrada.',404);
      if(row.estado!=='Borrador')throw fail('Solo se pueden cancelar recepciones en borrador.',409);
      await conn.query("UPDATE recepciones SET estado='Cancelada' WHERE id_recepcion=?",[Number(idRecepcion)]);
      await registrarAuditoria(conn,{id_entidad:Number(idRecepcion),descripcion:`Borrador de recepción ${idRecepcion} cancelado.`,
        antes:{estado:row.estado},despues:{estado:'Cancelada'}});
      await conn.commit(); return {id_recepcion:Number(idRecepcion),estado:'Cancelada'};
    } catch(error){await conn.rollback();throw error;} finally{conn.release();}
  },
  async confirmarBorradorSolicitud(idSolicitud,idRecepcion) {
    if(!idValido(idSolicitud)||!idValido(idRecepcion))throw fail('Recepción inválida.');
    const conn=await pool.getConnection();
    try{
      await conn.beginTransaction();
      const [[receipt]]=await conn.query(`SELECT id_recepcion,estado FROM recepciones
        WHERE id_recepcion=? AND id_solicitud=? FOR UPDATE`,[Number(idRecepcion),Number(idSolicitud)]);
      if(!receipt)throw fail('Recepción consolidada no encontrada.',404);
      if(receipt.estado!=='Borrador')throw fail('La recepción ya no está en borrador.',409);
      const [details]=await conn.query(`SELECT rd.id_recepcion_detalle,rd.id_orden_detalle,rd.cantidad_recibida,rd.cantidad_conforme,
          rd.cantidad_danada,rd.cantidad_incorrecta,o.id_orden,o.estado
        FROM recepcion_detalles rd JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
        JOIN ordenes_compra o ON o.id_orden=od.id_orden WHERE rd.id_recepcion=? ORDER BY o.fecha_emision,o.id_orden,od.id_orden_detalle FOR UPDATE`,[Number(idRecepcion)]);
      if(!details.length||details.some(row=>!['Aprobada','Parcialmente recibida'].includes(row.estado)))throw fail('La compra incluye un pedido que no está habilitado para recibir.',409);
      if(details.some(row=>Number(row.cantidad_conforme)+Number(row.cantidad_danada)+Number(row.cantidad_incorrecta)!==Number(row.cantidad_recibida)))throw fail('No se puede confirmar: completa la inspección de todas las unidades.',409);
      await validarCantidadPendiente(conn,details.map(row=>({id_orden_detalle:Number(row.id_orden_detalle),cantidad_recibida:Number(row.cantidad_recibida)})));
      await conn.query("UPDATE recepciones SET estado='Confirmada' WHERE id_recepcion=? AND estado='Borrador'",[Number(idRecepcion)]);
      for(const row of details)if(Number(row.cantidad_conforme)>0)await conn.query("INSERT INTO movimientos_inventario (tipo,cantidad,id_recepcion_detalle,descripcion) VALUES ('Entrada',?,?,?)",
        [Number(row.cantidad_conforme),Number(row.id_recepcion_detalle),'Entrada por recepción consolidada confirmada']);
      for(const id of new Set(details.map(row=>Number(row.id_orden))))await actualizarEstadoOrdenTrasRecepcion(conn,id);
      await registrarAuditoria(conn,{id_entidad:Number(idRecepcion),descripcion:`Recepción consolidada ${idRecepcion} confirmada; entradas únicas registradas en Kardex.`,
        antes:{estado:receipt.estado},despues:{estado:'Confirmada',lineas:lineasAuditoria(details),entradas_kardex:details.reduce((sum,row)=>sum+Number(row.cantidad_conforme),0)}});
      await conn.commit();return this.obtenerRecepcion(Number(idSolicitud),Number(idRecepcion));
    }catch(error){await conn.rollback();throw errorDeConcurrencia(error)||error;}finally{conn.release();}
  },
  async cancelarBorradorSolicitud(idSolicitud,idRecepcion) {
    const conn=await pool.getConnection();
    try{await conn.beginTransaction();
      const [[row]]=await conn.query('SELECT estado FROM recepciones WHERE id_recepcion=? AND id_solicitud=? FOR UPDATE',[Number(idRecepcion),Number(idSolicitud)]);
      if(!row)throw fail('Recepción consolidada no encontrada.',404);
      if(row.estado!=='Borrador')throw fail('Solo se pueden cancelar recepciones en borrador.',409);
      await conn.query("UPDATE recepciones SET estado='Cancelada' WHERE id_recepcion=?",[Number(idRecepcion)]);
      await registrarAuditoria(conn,{id_entidad:Number(idRecepcion),descripcion:`Borrador de recepción consolidada ${idRecepcion} cancelado.`,antes:{estado:row.estado},despues:{estado:'Cancelada'}});
      await conn.commit();return {id_recepcion:Number(idRecepcion),estado:'Cancelada'};
    }catch(error){await conn.rollback();throw error;}finally{conn.release();}
  },
  listarOrdenes: idSolicitud => listarOrdenes(idSolicitud),

  async obtener(idSolicitud) {
    if (!idValido(idSolicitud)) throw fail('Orden consolidada inválida.');
    const conn = await pool.getConnection();
    try {
      await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const data = await cargarDatos(conn, Number(idSolicitud));
      await conn.commit();
      return data;
    } catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
  },

  async obtenerOrden(idOrden) {
    if (!idValido(idOrden)) throw fail('Pedido de compra inválido.');
    const contexto = await obtenerContextoOrden(pool, Number(idOrden));
    const data = await this.obtener(Number(contexto.id_solicitud));
    return restringirDatosAOrden(data, Number(idOrden));
  },

  async obtenerRecepcion(idSolicitud, idRecepcion) {
    if (!idValido(idSolicitud) || !idValido(idRecepcion)) throw fail('Recepción inválida.');
    const data = await this.obtener(Number(idSolicitud));
    const recepcion = data.recepciones.find(item => item.id_recepcion === Number(idRecepcion));
    if (!recepcion) throw fail('Recepción no encontrada para esta orden.', 404);
    return recepcion;
  },

  async registrar(idSolicitud, body = {}, responsable = null, idOrden = null) {
    if (!idValido(idSolicitud)) throw fail('Orden consolidada inválida.');
    const clave = body.clave_operacion;
    if (!uuidValido(clave)) throw fail('La clave de operación debe ser un UUID v4 válido.');
    const observacion = textoOpcional(body.observacion);
    const tipo = body.tipo === 'reposicion' ? 'reposicion' : body.tipo === 'recepcion' ? 'recepcion' : null;
    if (!tipo) throw fail('Tipo de recepción inválido.');

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      if (idOrden == null) await existeSolicitud(conn, Number(idSolicitud), true);
      else {
        const contexto = await obtenerContextoOrden(conn, Number(idOrden), true);
        if (Number(contexto.id_solicitud) !== Number(idSolicitud)) throw fail('El pedido no pertenece a esta solicitud.', 409);
      }
      if (tipo === 'recepcion') {
        // La pantalla de solicitud masiva envía una sola línea por modelo; se reparte en
        // orden FIFO entre las líneas originales y se guarda una sola cabecera REC.
        if (idOrden == null && Array.isArray(body.lineas) && body.lineas.every(line => line?.id_modelo != null)) {
          const lineasModelo = normalizarLineasRecepcion(body.lineas.map(line => ({ ...line, id_orden_detalle: line.id_modelo })));
          if (!lineasModelo.length) throw fail('Indica al menos una pieza que llegó hoy.');
          const cajasModelo = prepararCajasRecepcion(body.cajas,
            lineasModelo.map(line => ({ ...line, id_modelo: line.id_orden_detalle })), 'id_modelo');
          const idsModelos = [...new Set(lineasModelo.map(line => line.id_orden_detalle))];
          const lineasOrigen = await cargarLineasParaAsignacion(conn, Number(idSolicitud), idsModelos);
          const asignacion = asignarRecepcionPorModelo(lineasModelo, cajasModelo, lineasOrigen);
          const lineasOrden = await validarLineas(conn, Number(idSolicitud), asignacion.lineas);
          const lineasAsignadas = asignacion.lineas.map(line => ({ ...line,
            id_orden: Number(lineasOrden.get(Number(line.id_orden_detalle)).id_orden) }));
          const item = { id_orden: null, lineas: lineasAsignadas, observacion, responsable };
          asignarCajasRecepcion(asignacion.cajas, [item]);
          const repetida = await buscarRecepcionConsolidadaRepetida(conn, Number(idSolicitud), 'REC', clave, lineasAsignadas, observacion);
          if (repetida) {
            await verificarCajasRepetidas(conn, [repetida], asignacion.cajas, 'recepcion');
            await conn.commit();
            return { repetida: true, recepciones: [await this.obtenerRecepcion(idSolicitud, repetida)] };
          }
          await validarCantidadPendiente(conn, lineasAsignadas);
          const confirmarAhora = body.confirmar === true;
          const idRecepcion = await insertarRecepcionConsolidada(conn, Number(idSolicitud), 'REC', clave, item,
            responsable, confirmarAhora ? 'Confirmada' : 'Borrador');
          await insertarCajasRecepcion(conn, [item], [idRecepcion]);
          if (confirmarAhora) {
            await registrarEntradasKardex(conn, [item]);
            for (const id of new Set(lineasAsignadas.map(line => line.id_orden))) await actualizarEstadoOrdenTrasRecepcion(conn, id);
          }
          await registrarAuditoria(conn, { accion: confirmarAhora ? 'confirmar_recepcion' : 'registrar_recepcion',
            entidad: 'recepcion', id_entidad: idRecepcion,
            descripcion: confirmarAhora ? `Recepción consolidada ${idRecepcion} confirmada; una entrada por detalle conforme.`
              : `Borrador de recepción consolidada ${idRecepcion} guardado.`,
            despues: { id_solicitud: Number(idSolicitud), tipo: 'REC', estado: confirmarAhora ? 'Confirmada' : 'Borrador',
              lineas: lineasAuditoria(lineasAsignadas), cajas: asignacion.cajas.length } });
          await conn.commit();
          return { repetida: false, recepciones: [await this.obtenerRecepcion(idSolicitud, idRecepcion)],
            confirmacion: confirmarAhora ? 'Recepción consolidada confirmada.' : 'Borrador consolidado guardado.' };
        }
        if (!Array.isArray(body.lineas) || !body.lineas.length || body.lineas.length > 500) throw fail('Agrega al menos una línea recibida.');
        const recibidas = normalizarLineasRecepcion(body.lineas);
        if (!recibidas.length) throw fail('Indica al menos una pieza que llegó hoy.');
        // Cajas opcionales: si llegan, deben sumar exactamente cada línea (sin cajas, comportamiento anterior).
        const cajas = prepararCajasRecepcion(body.cajas, recibidas);
        const lineasOrden = await validarLineas(conn, Number(idSolicitud), recibidas, idOrden);
        const preparadosMap = new Map();
        for (const line of recibidas) {
          const orden = lineasOrden.get(line.id_orden_detalle);
          line.id_orden = Number(orden.id_orden);
          let item = preparadosMap.get(line.id_orden);
          if (!item) {
            item = { id_orden: line.id_orden, lineas: [], observacion, responsable };
            preparadosMap.set(line.id_orden, item);
          }
          item.lineas.push(line);
        }
        const preparados = [...preparadosMap.values()].sort((a, b) => a.id_orden - b.id_orden);
        asignarCajasRecepcion(cajas, preparados);
        const expected = preparados.flatMap(item => item.lineas.map(line => ({ ...line, observacion, id_orden: item.id_orden })));
        const repetida = await buscarRepetida(conn, 'REC', clave, expected, 'recepcion');
        if (repetida) {
          await verificarCajasRepetidas(conn, repetida, cajas, 'recepcion');
          await conn.commit();
          return { repetida: true, recepciones: await Promise.all(repetida.map(id => idOrden == null
            ? this.obtenerRecepcion(idSolicitud, id) : this.obtenerRecepcionOrden(idOrden, id))) };
        }
        await validarCantidadPendiente(conn, recibidas);
        if ([...lineasOrden.values()].some(row => row.estado === 'Cancelada')) throw fail('No se puede recibir una orden interna cancelada.', 409);
        const confirmarAhora = body.confirmar === true;
        const ids = await insertarLotes(conn, Number(idSolicitud), 'REC', clave, preparados, confirmarAhora ? 'Confirmada' : 'Borrador');
        await insertarCajasRecepcion(conn, preparados, ids);
        if (confirmarAhora) {
          await registrarEntradasKardex(conn, preparados);
          for (const item of preparados) await actualizarEstadoOrdenTrasRecepcion(conn, item.id_orden);
        }
        await registrarAuditoria(conn, { accion: confirmarAhora ? 'confirmar_recepcion' : 'registrar_recepcion',
          entidad: 'recepcion', id_entidad: ids.join(','),
          descripcion: confirmarAhora ? `Recepción confirmada: ${ids.length} lote(s); entradas registradas en Kardex.` : `Borrador de recepción guardado: ${ids.length} lote(s).`,
          despues: { tipo: 'REC', estado: confirmarAhora ? 'Confirmada' : 'Borrador', observacion,
            lotes: preparados.map((item, i) => ({ id_recepcion: ids[i], id_orden: item.id_orden, lineas: lineasAuditoria(item.lineas) })),
            cajas: Array.isArray(cajas) ? cajas.length : 0 } });
        await conn.commit();
        return { repetida: false, recepciones: await Promise.all(ids.map(id => idOrden == null
          ? this.obtenerRecepcion(idSolicitud, id) : this.obtenerRecepcionOrden(idOrden, id))),
          confirmacion: confirmarAhora ? `Recepción confirmada: ${ids.length} lote(s).` : `Borrador guardado: ${ids.length} lote(s).` };
      }

      if (!Array.isArray(body.modelos) || !body.modelos.length || body.modelos.length > 500) throw fail('Agrega al menos un modelo para reponer.');
      const solicitados = new Map();
      for (const row of body.modelos) {
        const id_modelo = Number(row?.id_modelo), cantidad = Number(row?.cantidad);
        if (!idValido(id_modelo) || !cantidadValida(cantidad) || solicitados.has(id_modelo)) throw fail('Hay cantidades de reposición inválidas o repetidas.');
        if (cantidad) solicitados.set(id_modelo, cantidad);
      }
      if (!solicitados.size) throw fail('Indica al menos una unidad recibida como reposición.');
      const cajasReposicion = prepararCajasReposicion(body.cajas, solicitados);
      const observacionReposicion = observacion || 'Reposición de incidencias';
      const reposicionRepetida = await buscarReposicionRepetida(conn, Number(idSolicitud), clave, solicitados, observacion, idOrden);
      if (reposicionRepetida) {
        await verificarCajasRepetidas(conn, reposicionRepetida, cajasReposicion, 'reposicion');
        await conn.commit();
        return { repetida: true, recepciones: await Promise.all(reposicionRepetida.map(id => idOrden == null
          ? this.obtenerRecepcion(idSolicitud, id) : this.obtenerRecepcionOrden(idOrden, id))) };
      }

      const [casos] = await conn.query(`SELECT i.id_incidencia,i.cantidad_afectada,i.estado,i.fecha_registro,
          rd.id_orden_detalle,od.id_orden,od.id_modelo,
          COALESCE(rep.cantidad_repuesta,0) AS cantidad_repuesta
        FROM incidencias i JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=i.id_recepcion_detalle
        JOIN recepciones r ON r.id_recepcion=rd.id_recepcion
        JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
        JOIN solicitud_ordenes so ON so.id_orden=od.id_orden
        LEFT JOIN (SELECT id_incidencia,SUM(cantidad_repuesta) AS cantidad_repuesta
          FROM incidencia_reposiciones GROUP BY id_incidencia) rep ON rep.id_incidencia=i.id_incidencia
        WHERE so.id_solicitud=? AND (r.id_solicitud=? OR r.id_orden=od.id_orden) ${idOrden == null ? '' : 'AND od.id_orden=?'} AND i.estado IN ('Pendiente','En seguimiento')
        ORDER BY i.fecha_registro,i.id_incidencia FOR UPDATE`, idOrden == null ? [idSolicitud,idSolicitud] : [idSolicitud,idSolicitud,idOrden]);
      const abiertas = casos.map(row => ({ ...row, id_incidencia: Number(row.id_incidencia), id_orden: Number(row.id_orden),
        id_orden_detalle: Number(row.id_orden_detalle), id_modelo: Number(row.id_modelo),
        por_reponer: Math.max(0, Number(row.cantidad_afectada) - Number(row.cantidad_repuesta)) }));
      const disponibles = new Map();
      for (const caso of abiertas) disponibles.set(caso.id_modelo, (disponibles.get(caso.id_modelo) || 0) + caso.por_reponer);
      for (const [idModelo, cantidad] of solicitados) {
        if (!disponibles.has(idModelo)) throw fail('El modelo seleccionado no tiene incidencias abiertas en esta orden.', 409);
        if (cantidad > disponibles.get(idModelo)) throw fail(`La reposición supera las ${disponibles.get(idModelo)} unidades pendientes de ese modelo.`, 409);
      }
      const preparadosMap = new Map();
      const aplicacionesPorIncidencia = new Map();
      for (const [idModelo, cantidadSolicitada] of solicitados) {
        let restantes = cantidadSolicitada;
        for (const caso of abiertas.filter(item => item.id_modelo === idModelo && item.por_reponer > 0)) {
          if (!restantes) break;
          const cantidad = Math.min(restantes, caso.por_reponer);
          restantes -= cantidad;
          const claveItem = idOrden == null ? Number(idSolicitud) : caso.id_orden;
          let item = preparadosMap.get(claveItem);
          if (!item) {
            item = { id_orden: idOrden == null ? null : caso.id_orden, observacion: observacionReposicion, responsable, lineasMap: new Map() };
            preparadosMap.set(claveItem, item);
          }
          let line = item.lineasMap.get(caso.id_orden_detalle);
          if (!line) {
            line = { id_orden_detalle: caso.id_orden_detalle, cantidad_recibida: 0, cantidad_conforme: 0,
              cantidad_danada: 0, aplicaciones: [] };
            item.lineasMap.set(caso.id_orden_detalle, line);
          }
          line.cantidad_recibida += cantidad;
          line.cantidad_conforme += cantidad;
          line.aplicaciones.push({ id_incidencia: caso.id_incidencia, cantidad });
          aplicacionesPorIncidencia.set(caso.id_incidencia, (aplicacionesPorIncidencia.get(caso.id_incidencia) || 0) + cantidad);
        }
      }
      const preparados = [...preparadosMap.values()].sort((a, b) => Number(a.id_orden || 0) - Number(b.id_orden || 0)).map(item => ({
        ...item, lineas: [...item.lineasMap.values()].sort((a, b) => a.id_orden_detalle - b.id_orden_detalle),
      }));
      if (idOrden == null) {
        const item = preparados[0];
        const porModelo = new Map();
        for (const caso of abiertas) {
          const line = item.lineas.find(row=>row.id_orden_detalle===caso.id_orden_detalle);
          const cantidad = line?.aplicaciones.filter(app=>app.id_incidencia===caso.id_incidencia).reduce((sum,app)=>sum+app.cantidad,0)||0;
          if (cantidad) {
            if(!porModelo.has(caso.id_modelo))porModelo.set(caso.id_modelo,[]);
            const destinos=porModelo.get(caso.id_modelo);
            const existente=destinos.find(row=>row.id_orden_detalle===caso.id_orden_detalle);
            if(existente)existente.restante+=cantidad;
            else destinos.push({ id_orden_detalle:caso.id_orden_detalle,restante:cantidad });
          }
        }
        item.cajas = (cajasReposicion || []).map(caja=>({ numero_caja:caja.numero,observaciones:caja.observaciones,contenidos:[] }));
        for (let index=0;index<(cajasReposicion||[]).length;index++) for (const contenido of cajasReposicion[index].contenidos) {
          let falta=contenido.cantidad_recibida;
          for(const destino of porModelo.get(Number(contenido.clave))||[]){
            if(!falta)break; const cantidad=Math.min(falta,destino.restante); if(!cantidad)continue;
            destino.restante-=cantidad; falta-=cantidad;
            item.cajas[index].contenidos.push({ ...contenido,id_orden_detalle:destino.id_orden_detalle,
              cantidad_recibida:cantidad,cantidad_conforme:cantidad,cantidad_danada:0,cantidad_incorrecta:0 });
          }
          if(falta)throw fail('El contenido de las cajas no coincide con las incidencias pendientes de reposición.',409);
        }
        if([...porModelo.values()].some(rows=>rows.some(row=>row.restante)))throw fail('Faltan unidades de reposición por asignar a las cajas.',409);
      } else asignarCajasReposicion(cajasReposicion, preparados, new Map(abiertas.map(caso => [caso.id_orden_detalle, caso.id_modelo])));
      const expected = preparados.flatMap(item => item.lineas.map(line => ({ ...line, observacion: item.observacion, id_orden: item.id_orden })));
      const repetida = idOrden == null ? null : await buscarRepetida(conn, 'REP', clave, expected, 'reposicion');
      if (repetida) {
        await verificarCajasRepetidas(conn, repetida, cajasReposicion, 'reposicion');
        await conn.commit();
        return { repetida: true, recepciones: await Promise.all(repetida.map(id => idOrden == null
          ? this.obtenerRecepcion(idSolicitud, id) : this.obtenerRecepcionOrden(idOrden, id))) };
      }
      for (const item of preparados) item.responsable = responsable;
      const ids = idOrden == null
        ? [await insertarRecepcionConsolidada(conn, Number(idSolicitud), 'REP', clave, preparados[0], responsable, 'Confirmada')]
        : await insertarLotes(conn, Number(idSolicitud), 'REP', clave, preparados, 'Confirmada');
      await insertarCajasRecepcion(conn, preparados, ids);
      await registrarEntradasKardex(conn, preparados);
      for (const [idIncidencia, aplicada] of aplicacionesPorIncidencia) {
        const caso = abiertas.find(item => item.id_incidencia === idIncidencia);
        const nuevoTotal = Number(caso.cantidad_repuesta) + aplicada;
        const resuelta = nuevoTotal >= Number(caso.cantidad_afectada);
        await conn.execute(`UPDATE incidencias SET estado=?,fecha_resolucion=${resuelta ? "CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')" : 'NULL'}
          WHERE id_incidencia=?`, [resuelta ? 'Resuelta' : 'En seguimiento', idIncidencia]);
      }
      await registrarAuditoria(conn, { entidad: 'recepcion', id_entidad: ids.join(','),
        descripcion: `Reposición registrada y confirmada: ${ids.length} lote(s); entradas registradas en Kardex.`,
        despues: { tipo: 'REP', estado: 'Confirmada', observacion: observacionReposicion,
          lotes: preparados.map((item, i) => ({ id_recepcion: ids[i], id_orden: item.id_orden, id_solicitud: idOrden == null ? Number(idSolicitud) : null, lineas: lineasAuditoria(item.lineas) })),
          incidencias: [...aplicacionesPorIncidencia].map(([id_incidencia, cantidad]) => ({ id_incidencia, cantidad_repuesta: cantidad })),
          cajas: Array.isArray(cajasReposicion) ? cajasReposicion.length : 0 } });
      await conn.commit();
      const data = idOrden == null ? await cargarDatos(pool, Number(idSolicitud)) : await this.obtenerOrden(Number(idOrden));
      const casosActualizados = data.incidencias.filter(item => aplicacionesPorIncidencia.has(Number(item.id_incidencia)));
      return { repetida: false, recepciones: await Promise.all(ids.map(id => idOrden == null
        ? this.obtenerRecepcion(idSolicitud, id) : this.obtenerRecepcionOrden(idOrden, id))),
        incidencias_atendidas: casosActualizados, confirmacion: 'Reposición guardada y distribuida por antigüedad.' };
    } catch (error) {
      await conn.rollback();
      if (error.code === 'ER_DUP_ENTRY' && /uq_recepcion_(lote|operacion|solicitud_operacion)/.test(error.message)) throw fail('Esta recepción ya se registró. Actualiza la vista para ver el lote guardado.', 409);
      throw errorDeConcurrencia(error) || error;
    } finally { conn.release(); }
  },

  async registrarOrden(idOrden, body = {}, responsable = null) {
    if (!idValido(idOrden)) throw fail('Pedido de compra inválido.');
    const contexto = await obtenerContextoOrden(pool, Number(idOrden));
    return this.registrar(Number(contexto.id_solicitud), body, responsable, Number(idOrden));
  },

  async obtenerRecepcionOrden(idOrden, idRecepcion) {
    if (!idValido(idOrden) || !idValido(idRecepcion)) throw fail('Recepción inválida.');
    const data = await this.obtenerOrden(Number(idOrden));
    const recepcion = data.recepciones.find(item => item.id_recepcion === Number(idRecepcion));
    if (!recepcion) throw fail('Recepción no encontrada para este pedido.', 404);
    return recepcion;
  },
};
