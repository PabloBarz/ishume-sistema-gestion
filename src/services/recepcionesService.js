import { createHash } from 'node:crypto';
import { pool } from '../config/db.js';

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
const codigoLote = (tipo, clave, idOrden) => `${tipo}-${createHash('sha256').update(`${clave}:${idOrden}`).digest('hex').slice(0, 32)}`;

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
  data.recepciones = data.recepciones.filter(row => Number(row.id_orden) === id);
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
  const params = idSolicitud == null ? [] : [Number(idSolicitud)];
  const [rows] = await pool.query(`SELECT o.id_orden,o.codigo AS codigo_orden,o.estado AS estado_orden,
      o.fecha_emision,p.razon_social AS proveedor,so.id_solicitud,s.codigo AS codigo_solicitud,
      s.estado AS estado_solicitud,COALESCE(colegios.colegios,'') AS colegios,
      COALESCE(ped.modelos,0) AS cantidad_modelos,
      COALESCE(ped.unidades,0) AS cantidad_pedida,COALESCE(rec.recibidas,0) AS cantidad_recibida,
      COALESCE(rec.conformes,0) AS cantidad_conforme,COALESCE(rec.problemas,0) AS cantidad_problemas,
      COALESCE(rec.entradas,0) AS cantidad_entradas,COALESCE(inc.por_reponer,0) AS cantidad_por_reponer
    FROM ordenes_compra o JOIN proveedores p ON p.id_proveedor=o.id_proveedor
    JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    JOIN solicitudes_cotizacion s ON s.id_solicitud=so.id_solicitud
    LEFT JOIN (SELECT id_orden,COUNT(*) AS modelos,SUM(cantidad_pedida) AS unidades
      FROM orden_detalles GROUP BY id_orden) ped ON ped.id_orden=o.id_orden
    LEFT JOIN (SELECT od.id_orden,GROUP_CONCAT(DISTINCT cr.cliente_colegio ORDER BY cr.cliente_colegio SEPARATOR ' / ') AS colegios
      FROM orden_detalles od JOIN orden_distribuciones ds ON ds.id_orden_detalle=od.id_orden_detalle
      JOIN contrato_detalles cd ON cd.id_detalle_contrato=ds.id_detalle_contrato
      JOIN contratos_referencia cr ON cr.id_contrato=cd.id_contrato GROUP BY od.id_orden) colegios ON colegios.id_orden=o.id_orden
    LEFT JOIN (SELECT od.id_orden,SUM(CASE WHEN r.codigo_lote NOT LIKE 'REP-%' THEN rd.cantidad_recibida ELSE 0 END) AS recibidas,
        SUM(CASE WHEN r.estado='Confirmada' THEN rd.cantidad_conforme ELSE 0 END) AS conformes,
        SUM(CASE WHEN r.estado='Confirmada' THEN rd.cantidad_danada+rd.cantidad_incorrecta ELSE 0 END) AS problemas,
        COUNT(DISTINCT CASE WHEN r.estado='Confirmada' THEN r.id_recepcion END) AS entradas
      FROM recepcion_detalles rd JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
      JOIN recepciones r ON r.id_recepcion=rd.id_recepcion AND r.estado='Confirmada' GROUP BY od.id_orden) rec ON rec.id_orden=o.id_orden
    LEFT JOIN (SELECT od.id_orden,SUM(GREATEST(i.cantidad_afectada-COALESCE(rep.cantidad_repuesta,0),0)) AS por_reponer
      FROM incidencias i JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=i.id_recepcion_detalle
      JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
      LEFT JOIN (SELECT id_incidencia,SUM(cantidad_repuesta) AS cantidad_repuesta
        FROM incidencia_reposiciones GROUP BY id_incidencia) rep ON rep.id_incidencia=i.id_incidencia
      WHERE i.estado IN ('Pendiente','En seguimiento') GROUP BY od.id_orden) inc ON inc.id_orden=o.id_orden
    WHERE 1=1 ${where}
    ORDER BY o.fecha_emision DESC,o.id_orden DESC`, params);
  return rows.map(row => {
    const pedidas = Number(row.cantidad_pedida);
    const recibidas = Number(row.cantidad_recibida);
    const conformes = Number(row.cantidad_conforme);
    const estadoHabilitado = ['Aprobada','Parcialmente recibida'].includes(row.estado_orden);
    return { ...row, cantidad_modelos: Number(row.cantidad_modelos), cantidad_pedida: pedidas,
      cantidad_recibida: recibidas, cantidad_conforme: Number(row.cantidad_conforme),
      cantidad_problemas: Number(row.cantidad_problemas), cantidad_entradas: Number(row.cantidad_entradas),
      cantidad_pendiente: Math.max(0, pedidas - conformes),
      cantidad_pendiente_entrega: Math.max(0, pedidas - recibidas),
      puede_recibir: estadoHabilitado, cantidad_por_reponer: Number(row.cantidad_por_reponer) };
  });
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
      COALESCE(r.conforme,0) AS cantidad_conforme_acumulada,COALESCE(r.problemas,0) AS cantidad_problemas_acumulada
    FROM solicitud_ordenes so JOIN ordenes_compra o ON o.id_orden=so.id_orden
    JOIN orden_detalles od ON od.id_orden=o.id_orden JOIN modelos m ON m.id_modelo=od.id_modelo
    JOIN disenios d ON d.id_diseno=m.id_diseno JOIN categorias c ON c.id_categoria=d.id_categoria
    LEFT JOIN (
      SELECT rd.id_orden_detalle,
        SUM(CASE WHEN r0.estado='Confirmada' AND r0.codigo_lote NOT LIKE 'REP-%' THEN rd.cantidad_recibida ELSE 0 END) AS recibida,
        SUM(CASE WHEN r0.estado='Confirmada' THEN rd.cantidad_conforme ELSE 0 END) AS conforme,
        SUM(CASE WHEN r0.estado='Confirmada' THEN rd.cantidad_danada+rd.cantidad_incorrecta ELSE 0 END) AS problemas
      FROM recepcion_detalles rd JOIN recepciones r0 ON r0.id_recepcion=rd.id_recepcion
      GROUP BY rd.id_orden_detalle
    ) r ON r.id_orden_detalle=od.id_orden_detalle
    WHERE so.id_solicitud=? ORDER BY o.id_orden,od.id_orden_detalle`, [idSolicitud]);
  const lineas = lineasRaw.map(row => {
    const pedida = Number(row.cantidad_pedida);
    const recibida = Number(row.cantidad_recibida_acumulada);
    const conforme = Number(row.cantidad_conforme_acumulada);
    return { ...row, cantidad_pedida: pedida, cantidad_recibida_acumulada: recibida,
      cantidad_conforme_acumulada: conforme,
      cantidad_problemas_acumulada: Number(row.cantidad_problemas_acumulada),
      cantidad_pendiente: Math.max(0, pedida - conforme),
      cantidad_pendiente_entrega: Math.max(0, pedida - recibida),
      puede_recibir: ['Aprobada','Parcialmente recibida'].includes(row.estado_orden) };
  });

  const [recepcionesRaw] = await conn.query(`SELECT r.id_recepcion,r.id_orden,o.codigo AS codigo_orden,r.codigo_lote,
      r.fecha_recepcion,r.responsable,r.estado,r.observaciones AS observacion,
      rd.id_recepcion_detalle,rd.id_orden_detalle,od.id_modelo,m.nombre_modelo AS modelo,d.nombre_diseno AS tipo,
      c.nombre_categoria AS categoria,m.presentacion,
      rd.cantidad_recibida,rd.cantidad_conforme,rd.cantidad_danada,rd.cantidad_incorrecta
    FROM recepciones r JOIN ordenes_compra o ON o.id_orden=r.id_orden
    JOIN solicitud_ordenes so ON so.id_orden=o.id_orden
    LEFT JOIN recepcion_detalles rd ON rd.id_recepcion=r.id_recepcion
    LEFT JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    LEFT JOIN modelos m ON m.id_modelo=od.id_modelo LEFT JOIN disenios d ON d.id_diseno=m.id_diseno
    LEFT JOIN categorias c ON c.id_categoria=d.id_categoria
    WHERE so.id_solicitud=? ORDER BY r.fecha_recepcion DESC,r.id_recepcion DESC,rd.id_recepcion_detalle`, [idSolicitud]);
  const recepcionesMap = new Map();
  for (const row of recepcionesRaw) {
    let receipt = recepcionesMap.get(row.id_recepcion);
    if (!receipt) {
      receipt = { id_recepcion: row.id_recepcion, id_orden: row.id_orden, codigo_orden: row.codigo_orden,
        codigo_lote: row.codigo_lote, fecha_recepcion: row.fecha_recepcion, responsable: row.responsable,
        estado: row.estado, observacion: row.observacion, detalles: [] };
      recepcionesMap.set(row.id_recepcion, receipt);
    }
    if (row.id_recepcion_detalle != null) receipt.detalles.push({
      id_recepcion_detalle: row.id_recepcion_detalle, id_orden_detalle: row.id_orden_detalle,
      id_modelo: row.id_modelo, modelo: row.modelo, presentacion: row.presentacion,
      cantidad_recibida: Number(row.cantidad_recibida), cantidad_conforme: Number(row.cantidad_conforme),
      cantidad_danada: Number(row.cantidad_danada), cantidad_incorrecta: Number(row.cantidad_incorrecta),
    });
  }

  const [incidenciasRaw] = await conn.query(`SELECT i.id_incidencia,i.tipo,i.cantidad_afectada,i.descripcion,i.estado,
      i.resolucion,i.fecha_registro,i.fecha_resolucion,r.id_recepcion,r.id_orden,r.codigo_lote,r.fecha_recepcion,
      o.codigo AS codigo_orden,rd.id_recepcion_detalle,od.id_orden_detalle,od.id_modelo,m.nombre_modelo AS modelo,
      d.nombre_diseno AS tipo,c.nombre_categoria AS categoria,m.presentacion,
      COALESCE(rep.cantidad_repuesta,0) AS cantidad_repuesta
    FROM incidencias i JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=i.id_recepcion_detalle
    JOIN recepciones r ON r.id_recepcion=rd.id_recepcion JOIN ordenes_compra o ON o.id_orden=r.id_orden
    JOIN solicitud_ordenes so ON so.id_orden=o.id_orden JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    JOIN modelos m ON m.id_modelo=od.id_modelo JOIN disenios d ON d.id_diseno=m.id_diseno
    JOIN categorias c ON c.id_categoria=d.id_categoria
    LEFT JOIN (SELECT id_incidencia,SUM(cantidad_repuesta) AS cantidad_repuesta
      FROM incidencia_reposiciones GROUP BY id_incidencia) rep ON rep.id_incidencia=i.id_incidencia
    WHERE so.id_solicitud=? ORDER BY i.fecha_registro,i.id_incidencia`, [idSolicitud]);
  const incidencias = incidenciasRaw.map(row => ({ ...row, cantidad_afectada: Number(row.cantidad_afectada),
    cantidad_repuesta: Number(row.cantidad_repuesta), por_reponer: Math.max(0, Number(row.cantidad_afectada) - Number(row.cantidad_repuesta)) }));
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

async function validarCantidadPendiente(conn, lineas) {
  const ids = lineas.map(line => line.id_orden_detalle);
  const [rows] = await conn.query(`SELECT od.id_orden_detalle,od.cantidad_pedida,
      COALESCE(SUM(CASE WHEN r.codigo_lote NOT LIKE 'REP-%' THEN rd.cantidad_recibida ELSE 0 END),0) AS recibida
    FROM orden_detalles od
    LEFT JOIN recepcion_detalles rd ON rd.id_orden_detalle=od.id_orden_detalle
    LEFT JOIN recepciones r ON r.id_recepcion=rd.id_recepcion AND r.estado='Confirmada'
    WHERE od.id_orden_detalle IN (?) GROUP BY od.id_orden_detalle,od.cantidad_pedida`, [ids]);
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
      if (!['Daño','Modelo incorrecto'].includes(tipo) || !cantidadValida(cantidad_afectada) || cantidad_afectada < 1) throw fail('Revisa el tipo y la cantidad de la incidencia.');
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
  const codigos = idsOrden.map(id => codigoLote(tipo, clave, id));
  const [rows] = await conn.query('SELECT id_recepcion,id_orden,codigo_lote,observaciones FROM recepciones WHERE codigo_lote IN (?) FOR UPDATE', [codigos]);
  if (!rows.length) return null;
  if (rows.length !== codigos.length) throw fail('La operación ya se inició parcialmente; contacta al administrador antes de reintentar.', 409);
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
      JOIN recepciones r ON r.id_recepcion=rd.id_recepcion WHERE r.codigo_lote IN (?)
      ORDER BY r.id_orden,i.id_incidencia,rd.id_orden_detalle`, [codigos]);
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
  const [ordenes] = idOrden == null
    ? await conn.query(`SELECT o.id_orden FROM solicitud_ordenes so
      JOIN ordenes_compra o ON o.id_orden=so.id_orden WHERE so.id_solicitud=? ORDER BY o.id_orden`, [idSolicitud])
    : [[{ id_orden: Number(idOrden) }]];
  const codigos = ordenes.map(row => codigoLote('REP', clave, Number(row.id_orden)));
  const [receipts] = await conn.query('SELECT id_recepcion,id_orden,codigo_lote,observaciones FROM recepciones WHERE codigo_lote IN (?) FOR UPDATE', [codigos]);
  if (!receipts.length) return null;
  if (receipts.some(row => (row.observaciones || null) !== (observacion || 'Reposición de incidencias'))) {
    throw fail('La clave de operación ya se utilizó con otros datos.', 409);
  }
  const [lineas] = await conn.query(`SELECT od.id_modelo,SUM(rd.cantidad_recibida) AS cantidad
    FROM recepcion_detalles rd JOIN recepciones r ON r.id_recepcion=rd.id_recepcion
    JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    WHERE r.codigo_lote IN (?) GROUP BY od.id_modelo ORDER BY od.id_modelo`, [codigos]);
  const existentes = new Map(lineas.map(row => [Number(row.id_modelo), Number(row.cantidad)]));
  if (existentes.size !== solicitados.size || [...solicitados].some(([id, cantidad]) => existentes.get(id) !== cantidad)) {
    throw fail('La clave de operación ya se utilizó con otros datos.', 409);
  }
  const [aplicaciones] = await conn.query(`SELECT od.id_modelo,SUM(ir.cantidad_repuesta) AS cantidad
    FROM incidencia_reposiciones ir JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=ir.id_recepcion_detalle
    JOIN recepciones r ON r.id_recepcion=rd.id_recepcion JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
    WHERE r.codigo_lote IN (?) GROUP BY od.id_modelo ORDER BY od.id_modelo`, [codigos]);
  const aplicadas = new Map(aplicaciones.map(row => [Number(row.id_modelo), Number(row.cantidad)]));
  if (aplicadas.size !== solicitados.size || [...solicitados].some(([id, cantidad]) => aplicadas.get(id) !== cantidad)) {
    throw fail('La clave de operación ya se utilizó con otros datos.', 409);
  }
  return receipts.map(row => Number(row.id_recepcion));
}

async function insertarLotes(conn, idSolicitud, tipo, clave, preparados, estadoRecepcion = 'Borrador') {
  const idsRecepcion = [];
  for (const item of preparados) {
    const code = codigoLote(tipo, clave, item.id_orden);
    const [header] = await conn.execute(`INSERT INTO recepciones (id_orden,codigo_lote,fecha_recepcion,responsable,estado,observaciones)
      VALUES (?,?,CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'),?,?,?)`,
    [item.id_orden, code, item.responsable || null, estadoRecepcion, item.observacion]);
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

export const recepcionesService = {
  async editarBorrador(idOrden, idRecepcion, body = {}) {
    if (!idValido(idOrden) || !idValido(idRecepcion)) throw fail('Recepción inválida.');
    const lineas = normalizarLineasRecepcion(body.lineas);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[orden]] = await conn.query('SELECT id_orden,estado FROM ordenes_compra WHERE id_orden=? FOR UPDATE', [Number(idOrden)]);
      const [[recepcion]] = await conn.query('SELECT id_recepcion,estado FROM recepciones WHERE id_recepcion=? AND id_orden=? FOR UPDATE', [Number(idRecepcion), Number(idOrden)]);
      if (!orden || !recepcion) throw fail('Orden o recepción no encontrada.', 404);
      if (!['Aprobada','Parcialmente recibida'].includes(orden.estado)) throw fail('La orden ya no admite recepciones.', 409);
      if (recepcion.estado !== 'Borrador') throw fail('Solo se pueden editar recepciones en borrador.', 409);
      const [raw] = await conn.query(`SELECT od.id_orden_detalle,od.id_orden,o.estado,o.id_proveedor,
        (SELECT so.id_solicitud FROM solicitud_ordenes so WHERE so.id_orden=o.id_orden LIMIT 1) AS id_solicitud
        FROM orden_detalles od JOIN ordenes_compra o ON o.id_orden=od.id_orden
        WHERE od.id_orden=? AND od.id_orden_detalle IN (?) FOR UPDATE`, [Number(idOrden), lineas.map(x => x.id_orden_detalle)]);
      if (raw.length !== lineas.length) throw fail('Una línea no pertenece a esta orden.', 409);
      await validarCantidadPendiente(conn, lineas);
      const [existing] = await conn.query('SELECT id_recepcion_detalle,id_orden_detalle FROM recepcion_detalles WHERE id_recepcion=? FOR UPDATE', [Number(idRecepcion)]);
      const byLine = new Map(existing.map(row => [Number(row.id_orden_detalle), Number(row.id_recepcion_detalle)]));
      for (const row of existing) await conn.query('DELETE FROM incidencias WHERE id_recepcion_detalle=?', [row.id_recepcion_detalle]);
      const keep = new Set();
      for (const line of lineas) {
        let detailId = byLine.get(line.id_orden_detalle);
        if (detailId) await conn.query(`UPDATE recepcion_detalles SET cantidad_recibida=?,cantidad_conforme=?,cantidad_danada=?,cantidad_incorrecta=? WHERE id_recepcion_detalle=?`,
          [line.cantidad_recibida,line.cantidad_conforme,line.cantidad_danada,line.cantidad_incorrecta,detailId]);
        else {
          const [result] = await conn.query(`INSERT INTO recepcion_detalles (id_recepcion,id_orden_detalle,cantidad_recibida,cantidad_conforme,cantidad_danada,cantidad_incorrecta)
            VALUES (?,?,?,?,?,?)`, [Number(idRecepcion),line.id_orden_detalle,line.cantidad_recibida,line.cantidad_conforme,line.cantidad_danada,line.cantidad_incorrecta]);
          detailId = Number(result.insertId);
        }
        keep.add(line.id_orden_detalle);
        for (const issue of line.incidencias) await conn.query(`INSERT INTO incidencias (id_recepcion_detalle,tipo,cantidad_afectada,descripcion,estado)
          VALUES (?,?,?,?,'Pendiente')`, [detailId,issue.tipo,issue.cantidad_afectada,issue.descripcion]);
      }
      for (const row of existing) if (!keep.has(Number(row.id_orden_detalle))) {
        await conn.query('DELETE FROM recepcion_detalles WHERE id_recepcion_detalle=?', [row.id_recepcion_detalle]);
      }
      await conn.commit();
      return this.obtenerRecepcionOrden(Number(idOrden), Number(idRecepcion));
    } catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
  },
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
      const [[totales]] = await conn.query(`SELECT COUNT(*) AS total,SUM(CASE WHEN COALESCE(x.recibidas,0)>=od.cantidad_pedida THEN 1 ELSE 0 END) AS completas
        FROM orden_detalles od LEFT JOIN (SELECT rd.id_orden_detalle,SUM(rd.cantidad_recibida) AS recibidas FROM recepcion_detalles rd
          JOIN recepciones r ON r.id_recepcion=rd.id_recepcion WHERE r.estado='Confirmada' AND r.codigo_lote NOT LIKE 'REP-%' GROUP BY rd.id_orden_detalle) x ON x.id_orden_detalle=od.id_orden_detalle
        WHERE od.id_orden=?`, [Number(idOrden)]);
      const state = Number(totales.total)>0 && Number(totales.completas)===Number(totales.total) ? 'Recibida' : 'Parcialmente recibida';
      await conn.query("UPDATE ordenes_compra SET estado=? WHERE id_orden=? AND estado IN ('Aprobada','Parcialmente recibida')", [state,Number(idOrden)]);
      await conn.commit();
      return this.obtenerRecepcionOrden(Number(idOrden), Number(idRecepcion));
    } catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
  },
  async cancelarBorrador(idOrden,idRecepcion) {
    const conn=await pool.getConnection();
    try { await conn.beginTransaction();
      const [[row]]=await conn.query('SELECT estado FROM recepciones WHERE id_recepcion=? AND id_orden=? FOR UPDATE',[Number(idRecepcion),Number(idOrden)]);
      if(!row)throw fail('Recepción no encontrada.',404);
      if(row.estado!=='Borrador')throw fail('Solo se pueden cancelar recepciones en borrador.',409);
      await conn.query("UPDATE recepciones SET estado='Cancelada' WHERE id_recepcion=?",[Number(idRecepcion)]);
      await conn.commit(); return {id_recepcion:Number(idRecepcion),estado:'Cancelada'};
    } catch(error){await conn.rollback();throw error;} finally{conn.release();}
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
        if (!Array.isArray(body.lineas) || !body.lineas.length || body.lineas.length > 500) throw fail('Agrega al menos una línea recibida.');
        const recibidas = normalizarLineasRecepcion(body.lineas);
        if (!recibidas.length) throw fail('Indica al menos una pieza que llegó hoy.');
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
        for (const item of preparados) item.codigo_lote = codigoLote('REC', clave, item.id_orden);
        const expected = preparados.flatMap(item => item.lineas.map(line => ({ ...line, observacion, id_orden: item.id_orden })));
        const repetida = await buscarRepetida(conn, 'REC', clave, expected, 'recepcion');
        if (repetida) {
          await conn.commit();
          return { repetida: true, recepciones: await Promise.all(repetida.map(id => idOrden == null
            ? this.obtenerRecepcion(idSolicitud, id) : this.obtenerRecepcionOrden(idOrden, id))) };
        }
        await validarCantidadPendiente(conn, recibidas);
        if ([...lineasOrden.values()].some(row => row.estado === 'Cancelada')) throw fail('No se puede recibir una orden interna cancelada.', 409);
        const ids = await insertarLotes(conn, Number(idSolicitud), 'REC', clave, preparados);
        await conn.commit();
        return { repetida: false, recepciones: await Promise.all(ids.map(id => idOrden == null
          ? this.obtenerRecepcion(idSolicitud, id) : this.obtenerRecepcionOrden(idOrden, id))),
          confirmacion: `Borrador guardado: ${ids.length} lote(s).` };
      }

      if (!Array.isArray(body.modelos) || !body.modelos.length || body.modelos.length > 500) throw fail('Agrega al menos un modelo para reponer.');
      const solicitados = new Map();
      for (const row of body.modelos) {
        const id_modelo = Number(row?.id_modelo), cantidad = Number(row?.cantidad);
        if (!idValido(id_modelo) || !cantidadValida(cantidad) || solicitados.has(id_modelo)) throw fail('Hay cantidades de reposición inválidas o repetidas.');
        if (cantidad) solicitados.set(id_modelo, cantidad);
      }
      if (!solicitados.size) throw fail('Indica al menos una unidad recibida como reposición.');
      const observacionReposicion = observacion || 'Reposición de incidencias';
      const reposicionRepetida = await buscarReposicionRepetida(conn, Number(idSolicitud), clave, solicitados, observacion, idOrden);
      if (reposicionRepetida) {
        await conn.commit();
        return { repetida: true, recepciones: await Promise.all(reposicionRepetida.map(id => idOrden == null
          ? this.obtenerRecepcion(idSolicitud, id) : this.obtenerRecepcionOrden(idOrden, id))) };
      }

      const [casos] = await conn.query(`SELECT i.id_incidencia,i.cantidad_afectada,i.estado,i.fecha_registro,
          rd.id_orden_detalle,od.id_orden,od.id_modelo,
          COALESCE(rep.cantidad_repuesta,0) AS cantidad_repuesta
        FROM incidencias i JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=i.id_recepcion_detalle
        JOIN recepciones r ON r.id_recepcion=rd.id_recepcion JOIN solicitud_ordenes so ON so.id_orden=r.id_orden
        JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle
        LEFT JOIN (SELECT id_incidencia,SUM(cantidad_repuesta) AS cantidad_repuesta
          FROM incidencia_reposiciones GROUP BY id_incidencia) rep ON rep.id_incidencia=i.id_incidencia
        WHERE so.id_solicitud=? ${idOrden == null ? '' : 'AND od.id_orden=?'} AND i.estado IN ('Pendiente','En seguimiento')
        ORDER BY i.fecha_registro,i.id_incidencia FOR UPDATE`, idOrden == null ? [idSolicitud] : [idSolicitud, idOrden]);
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
          let item = preparadosMap.get(caso.id_orden);
          if (!item) {
            item = { id_orden: caso.id_orden, observacion: observacionReposicion, responsable, lineasMap: new Map() };
            preparadosMap.set(caso.id_orden, item);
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
      const preparados = [...preparadosMap.values()].sort((a, b) => a.id_orden - b.id_orden).map(item => ({
        ...item, lineas: [...item.lineasMap.values()].sort((a, b) => a.id_orden_detalle - b.id_orden_detalle),
      }));
      const expected = preparados.flatMap(item => item.lineas.map(line => ({ ...line, observacion: item.observacion, id_orden: item.id_orden })));
      const repetida = await buscarRepetida(conn, 'REP', clave, expected, 'reposicion');
      if (repetida) {
        await conn.commit();
        return { repetida: true, recepciones: await Promise.all(repetida.map(id => idOrden == null
          ? this.obtenerRecepcion(idSolicitud, id) : this.obtenerRecepcionOrden(idOrden, id))) };
      }
      for (const item of preparados) item.responsable = responsable;
      const ids = await insertarLotes(conn, Number(idSolicitud), 'REP', clave, preparados, 'Confirmada');
      await registrarEntradasKardex(conn, preparados);
      for (const [idIncidencia, aplicada] of aplicacionesPorIncidencia) {
        const caso = abiertas.find(item => item.id_incidencia === idIncidencia);
        const nuevoTotal = Number(caso.cantidad_repuesta) + aplicada;
        const resuelta = nuevoTotal >= Number(caso.cantidad_afectada);
        await conn.execute(`UPDATE incidencias SET estado=?,fecha_resolucion=${resuelta ? "CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')" : 'NULL'}
          WHERE id_incidencia=?`, [resuelta ? 'Resuelta' : 'En seguimiento', idIncidencia]);
      }
      await conn.commit();
      const data = idOrden == null ? await cargarDatos(pool, Number(idSolicitud)) : await this.obtenerOrden(Number(idOrden));
      const casosActualizados = data.incidencias.filter(item => aplicacionesPorIncidencia.has(Number(item.id_incidencia)));
      return { repetida: false, recepciones: await Promise.all(ids.map(id => idOrden == null
        ? this.obtenerRecepcion(idSolicitud, id) : this.obtenerRecepcionOrden(idOrden, id))),
        incidencias_atendidas: casosActualizados, confirmacion: 'Reposición guardada y distribuida por antigüedad.' };
    } catch (error) {
      await conn.rollback();
      if (error.code === 'ER_DUP_ENTRY' && /uq_recepcion_lote/.test(error.message)) throw fail('Esta recepción ya se registró. Actualiza la vista para ver el lote guardado.', 409);
      throw error;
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
