import { pool as poolPredeterminado } from '../config/db.js';
import { recepcionesService } from './recepcionesService.js';
import { distribucionService } from './distribucionService.js';

// Consultor de cajas de recepción (CR-) para la consulta por QR. Solo lectura: arma la ficha común
// (ver normalizarFicha en cajasService) a partir de los servicios existentes, siempre con datos actuales.
// - El estado de la caja se deriva del lote: Borrador → pendiente de confirmación, Confirmada → recibida,
//   Cancelada → recepción cancelada (las cajas se conservan).
// - Las incidencias y la distribución se registran por modelo y por lote, no por caja: se muestran como
//   información del lote, filtrada a los modelos que contiene esta caja.

const ESTADOS = Object.freeze({
  Borrador: { texto: 'Pendiente de confirmación', tono: 'warning' },
  Confirmada: { texto: 'Recibida', tono: 'success' },
  Cancelada: { texto: 'Recepción cancelada', tono: 'danger' },
});
const TIPOS_LOTE = Object.freeze({ REC: 'Recepción del pedido', REP: 'Reposición de incidencias' });
const TABLA_FALTANTE = 'ER_NO_SUCH_TABLE';

const FORMATO_FECHA = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima' });
const aFecha = (valor) => {
  if (valor == null || valor === '') return null;
  const fecha = valor instanceof Date ? valor : new Date(String(valor).replace(' ', 'T') + (/[zZ]|[+-]\d{2}:\d{2}$/.test(String(valor)) ? '' : '-05:00'));
  return Number.isNaN(fecha.getTime()) ? null : fecha;
};
const fechaTexto = valor => { const fecha = aFecha(valor); return fecha ? FORMATO_FECHA.format(fecha) : ''; };
const fechaIso = valor => aFecha(valor)?.toISOString() || '';

function seccionContenido(caja) {
  const contenidos = new Map();
  for (const contenido of caja.contenidos) {
    const clave = `${contenido.id_modelo}:${contenido.presentacion || ''}`;
    const fila = contenidos.get(clave) || { ...contenido, cantidad_recibida:0,cantidad_conforme:0,cantidad_danada:0,cantidad_incorrecta:0 };
    for (const campo of ['cantidad_recibida','cantidad_conforme','cantidad_danada','cantidad_incorrecta']) fila[campo] += Number(contenido[campo] || 0);
    contenidos.set(clave,fila);
  }
  return {
    titulo: 'Contenido de la caja',
    columnas: [{ texto: 'Modelo' }, { texto: 'Presentación' }, { texto: 'Llegaron', numerica: true }, { texto: 'Conformes', numerica: true },
      { texto: 'Dañadas', numerica: true }, { texto: 'Modelo incorrecto', numerica: true }],
    filas: [...contenidos.values()].map(c => [c.modelo, c.presentacion || '—', c.cantidad_recibida, c.cantidad_conforme, c.cantidad_danada, c.cantidad_incorrecta]),
  };
}

function seccionIncidencias(recepcion, incidencias) {
  if (recepcion.tipo_lote === 'REP') {
    return {
      titulo: 'Incidencias atendidas por esta reposición',
      nota: 'La reposición se aplica por modelo a las incidencias más antiguas del pedido; puede incluir unidades de otras cajas del lote.',
      columnas: [{ texto: 'Modelo' }, { texto: 'Lote de origen' }, { texto: 'Tipo' }, { texto: 'Repuestas', numerica: true }, { texto: 'Observación' }, { texto: 'Estado' }],
      filas: incidencias.map(i => [i.modelo, i.codigo_lote_origen || '—', i.tipo, Number(i.cantidad_repuesta), i.descripcion || '—', i.estado]),
    };
  }
  return {
    titulo: 'Incidencias de los modelos de esta caja',
    nota: 'Las incidencias se registran por modelo en el lote; pueden incluir unidades de otras cajas del mismo lote.',
    columnas: [{ texto: 'Modelo' }, { texto: 'Tipo' }, { texto: 'Unidades', numerica: true }, { texto: 'Observación' }, { texto: 'Estado' }, { texto: 'Repuestas', numerica: true }],
    filas: incidencias.map(i => [i.modelo, i.tipo, Number(i.cantidad_afectada), i.descripcion || '—', i.estado, Number(i.cantidad_repuesta)]),
  };
}

function seccionDistribucion(recepcion, caja, lote) {
  const seccion = { titulo: `Distribución del lote ${recepcion.codigo_lote}`, columnas: [{ texto: 'Modelo' }, { texto: 'Destino' }, { texto: 'Unidades del lote', numerica: true }], filas: [] };
  if (recepcion.estado !== 'Confirmada') {
    seccion.nota = recepcion.estado === 'Cancelada'
      ? 'La recepción fue cancelada: sus unidades no ingresaron al inventario ni se distribuyen.'
      : 'Las unidades se distribuyen cuando se confirma la recepción.';
    return seccion;
  }
  seccion.nota = 'Información del lote completo, no de esta caja: la distribución a los contratos se registra por lote.';
  if (!lote) { seccion.nota += ' No se pudo cargar la distribución del lote.'; return seccion; }
  const detalles = new Set(caja.contenidos.map(c => c.id_recepcion_detalle));
  for (const modelo of lote.modelos.filter(m => detalles.has(Number(m.id_recepcion_detalle)))) {
    for (const contrato of modelo.contratos.filter(c => Number(c.cantidad_desde_lote) > 0)) {
      seccion.filas.push([modelo.modelo, contrato.colegio || 'Contrato', Number(contrato.cantidad_desde_lote)]);
    }
    // Solo si realmente quedan unidades del lote sin distribuir (un lote distribuido por completo no muestra la fila en 0).
    const disponible = Number(modelo.cantidad_disponible);
    if (disponible > 0) seccion.filas.push([modelo.modelo, 'Disponible en el lote (sin distribuir)', disponible]);
  }
  return seccion;
}

export function construirFichaCajaRecepcion({ recepcion, caja, incidencias = [], reposiciones = [], fechaKardex = null, lote = null }) {
  const totalCajas = recepcion.cajas.length;
  const unidades = caja.contenidos.reduce((s, c) => s + c.cantidad_recibida, 0);
  const historial = [
    { fecha: fechaIso(recepcion.fecha_recepcion), evento: recepcion.estado === 'Borrador' ? 'Caja registrada en un borrador' : 'Caja registrada con el lote',
      detalle: `${recepcion.codigo_lote}${recepcion.responsable ? ` · ${recepcion.responsable}` : ''}` },
  ];
  if (fechaKardex) historial.push({ fecha: fechaIso(fechaKardex), evento: 'Entrada a Kardex', detalle: 'Las unidades conformes del lote ingresaron al inventario.' });
  if (recepcion.estado === 'Cancelada') historial.push({ fecha: '', evento: 'Recepción cancelada', detalle: 'El borrador se canceló; la caja se conserva como registro.' });
  if (recepcion.tipo_lote === 'REC') {
    for (const i of incidencias) {
      historial.push({ fecha: fechaIso(i.fecha_registro), evento: `Incidencia registrada: ${i.tipo}`, detalle: `${i.modelo} · ${Number(i.cantidad_afectada)} unidad(es)` });
      if (i.fecha_resolucion) historial.push({ fecha: fechaIso(i.fecha_resolucion), evento: `Incidencia resuelta: ${i.tipo}`, detalle: i.modelo });
    }
    for (const r of reposiciones) {
      historial.push({ fecha: fechaIso(r.fecha_recepcion), evento: 'Reposición recibida', detalle: `${r.codigo_lote} · ${r.modelo} · ${Number(r.cantidad_repuesta)} unidad(es)` });
    }
  }
  historial.sort((a, b) => (a.fecha && b.fecha ? a.fecha.localeCompare(b.fecha) : a.fecha ? -1 : b.fecha ? 1 : 0));

  const secciones = [seccionContenido(caja)];
  if (recepcion.tipo_lote === 'REP' || incidencias.length || caja.contenidos.some(c => c.cantidad_danada || c.cantidad_incorrecta)) {
    secciones.push(seccionIncidencias(recepcion, incidencias));
  }
  secciones.push(seccionDistribucion(recepcion, caja, lote));

  return {
    estado: ESTADOS[recepcion.estado] || { texto: recepcion.estado, tono: 'neutral' },
    titulo: `Lote ${recepcion.codigo_lote} · Orden ${recepcion.codigo_orden}`,
    subtitulo: recepcion.proveedor,
    resumen: [
      { etiqueta: 'Caja', valor: `${caja.numero_caja} de ${totalCajas} del lote` },
      { etiqueta: 'Unidades en la caja', valor: String(unidades) },
      { etiqueta: 'Lote', valor: `${recepcion.codigo_lote} (${TIPOS_LOTE[recepcion.tipo_lote] || recepcion.tipo_lote})` },
      { etiqueta: 'Orden de compra', valor: recepcion.codigo_orden },
      { etiqueta: 'Proveedor', valor: recepcion.proveedor },
      { etiqueta: 'Fecha de recepción', valor: fechaTexto(recepcion.fecha_recepcion) },
      { etiqueta: 'Registrado por', valor: recepcion.responsable || '' },
      { etiqueta: 'Estado de la recepción', valor: recepcion.estado },
      { etiqueta: 'Observaciones de la caja', valor: caja.observaciones || '' },
      { etiqueta: 'Observación del lote', valor: recepcion.observacion || '' },
    ],
    secciones,
    historial,
  };
}

export function createConsultorCajaRecepcion({ pool = poolPredeterminado, recepciones = recepcionesService, distribucion = distribucionService } = {}) {
  async function ubicar(codigo) {
    try {
      const [[ubicacion]] = await pool.query(`/* cajas:ubicar_caja */ SELECT rc.id_recepcion,r.id_orden,r.id_solicitud
        FROM recepcion_cajas rc JOIN recepciones r ON r.id_recepcion=rc.id_recepcion WHERE rc.codigo=?`, [codigo]);
      return ubicacion || null;
    } catch (error) {
      if (error?.code === TABLA_FALTANTE) return null;
      throw error;
    }
  }

  async function consultarCajaRecepcion(codigo) {
    const ubicacion = await ubicar(codigo);
    if (!ubicacion) return null;
    const idRecepcion = Number(ubicacion.id_recepcion);
    const data = ubicacion.id_solicitud != null
      ? await recepciones.obtener(Number(ubicacion.id_solicitud))
      : await recepciones.obtenerOrden(Number(ubicacion.id_orden));
    const recepcion = data.recepciones.find(item => Number(item.id_recepcion) === idRecepcion);
    const caja = recepcion?.cajas?.find(item => item.codigo === codigo);
    if (!caja) return null;

    const idsCaja = caja.contenidos.map(c => c.id_recepcion_detalle);
    const idsLote = recepcion.detalles.map(d => Number(d.id_recepcion_detalle));
    const [incidencias] = recepcion.tipo_lote === 'REP'
      ? await pool.query(`/* cajas:incidencias_reposicion */ SELECT i.id_incidencia,i.tipo,i.descripcion,i.estado,m.nombre_modelo AS modelo,
            origen.codigo_lote AS codigo_lote_origen,SUM(ir.cantidad_repuesta) AS cantidad_repuesta
          FROM incidencia_reposiciones ir JOIN incidencias i ON i.id_incidencia=ir.id_incidencia
          JOIN recepcion_detalles ord ON ord.id_recepcion_detalle=i.id_recepcion_detalle
          JOIN recepciones origen ON origen.id_recepcion=ord.id_recepcion
          JOIN orden_detalles od ON od.id_orden_detalle=ord.id_orden_detalle JOIN modelos m ON m.id_modelo=od.id_modelo
          WHERE ir.id_recepcion_detalle IN (?)
          GROUP BY i.id_incidencia,i.tipo,i.descripcion,i.estado,m.nombre_modelo,origen.codigo_lote ORDER BY i.id_incidencia`, [idsCaja])
      : await pool.query(`/* cajas:incidencias_caja */ SELECT i.id_incidencia,i.tipo,i.cantidad_afectada,i.descripcion,i.estado,
            i.fecha_registro,i.fecha_resolucion,m.nombre_modelo AS modelo,COALESCE(rep.cantidad_repuesta,0) AS cantidad_repuesta
          FROM incidencias i JOIN recepcion_detalles rd ON rd.id_recepcion_detalle=i.id_recepcion_detalle
          JOIN orden_detalles od ON od.id_orden_detalle=rd.id_orden_detalle JOIN modelos m ON m.id_modelo=od.id_modelo
          LEFT JOIN (SELECT id_incidencia,SUM(cantidad_repuesta) AS cantidad_repuesta
            FROM incidencia_reposiciones GROUP BY id_incidencia) rep ON rep.id_incidencia=i.id_incidencia
          WHERE i.id_recepcion_detalle IN (?) ORDER BY i.fecha_registro,i.id_incidencia`, [idsCaja]);
    const idsIncidencia = new Set(incidencias.map(i => Number(i.id_incidencia)));
    const reposiciones = recepcion.tipo_lote === 'REC'
      ? (data.incidencias || []).filter(i => idsIncidencia.has(Number(i.id_incidencia))).flatMap(i => i.reposiciones || [])
      : [];
    let fechaKardex = null;
    if (recepcion.estado === 'Confirmada' && idsLote.length) {
      const [[kardex]] = await pool.query(`/* cajas:entrada_kardex */ SELECT MIN(fecha_movimiento) AS fecha
        FROM movimientos_inventario WHERE tipo='Entrada' AND id_recepcion_detalle IN (?)`, [idsLote]);
      fechaKardex = kardex?.fecha || null;
    }
    let lote = null;
    if (recepcion.estado === 'Confirmada') {
      try { lote = await distribucion.obtenerLote(idRecepcion); } catch { lote = null; }
    }
    return construirFichaCajaRecepcion({ recepcion, caja, incidencias, reposiciones, fechaKardex, lote });
  }
  // Verificación liviana para generar el QR: una sola consulta.
  consultarCajaRecepcion.existe = async codigo => Boolean(await ubicar(codigo));
  return consultarCajaRecepcion;
}

export const consultarCajaRecepcion = createConsultorCajaRecepcion();
