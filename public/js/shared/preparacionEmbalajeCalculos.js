// Preparación y embalaje: pantalla de trabajo unificada.
// Solo COMBINA lo que ya calculan los servicios existentes; no define reglas ni estados nuevos:
// - Preparación (GET /api/preparaciones/...): asignado, distribuido, preparado y pendiente por línea contractual.
// - Embalaje (GET /api/embalajes/...): a despachar (= preparado), embalado (cajas CD- activas) y pendiente por modelo.
// Preparado y embalado son cantidades distintas: preparar no embala nada, y lo embalado nunca supera lo preparado
// (lo valida el backend de Embalaje). Las líneas de un mismo modelo se agrupan por id_modelo, como en Embalaje,
// sin sumar dos veces las cantidades de Embalaje.
import { porcentajePreparacion } from './preparacionCalculos.js';

const cantidad = (valor) => {
  const numero = Number(valor);
  return Number.isFinite(numero) && numero > 0 ? Math.trunc(numero) : 0;
};

export const RUTA_PREPARACION_EMBALAJE = 'preparacion-embalaje';
// Secciones de la pantalla a las que puede llevar un enlace (p. ej., el antiguo #/embalaje abre las cajas).
export const SECCIONES_PREPARACION_EMBALAJE = Object.freeze(['productos', 'cajas', 'historial']);

export function rutaPreparacionEmbalajeContrato(idContrato, seccion = null) {
  const params = new URLSearchParams({ contrato: String(idContrato) });
  if (seccion && SECCIONES_PREPARACION_EMBALAJE.includes(seccion)) params.set('seccion', seccion);
  return `#/${RUTA_PREPARACION_EMBALAJE}?${params}`;
}

// Rutas anteriores (#/preparacion y #/embalaje) → pantalla unificada, conservando sus parámetros.
// Los enlaces que aún las usan (Despacho, Distribución, etiquetas, marcadores del navegador) siguen funcionando.
// Devuelve el hash nuevo o null si la ruta no es una de las anteriores.
export function redirigirRutaAnterior(hash = '') {
  const texto = String(hash).replace(/^#/, '');
  const [ruta, consulta = ''] = texto.split('?');
  const nombre = ruta.replace(/^\/+/, '').replace(/\/+$/, '');
  if (nombre !== 'preparacion' && nombre !== 'embalaje') return null;
  const params = new URLSearchParams(consulta);
  if (nombre === 'embalaje' && params.has('contrato') && !params.has('seccion')) params.set('seccion', 'cajas');
  const resto = params.toString();
  return `#/${RUTA_PREPARACION_EMBALAJE}${resto ? `?${resto}` : ''}`;
}

// Avance del embalaje sobre la misma base que el de Preparación (lo distribuido al contrato), con el mismo
// redondeo: así ambas barras se leen igual (p. ej., 8 de 14 preparadas y 6 de 14 embaladas).
export function porcentajeEmbalaje({ cantidad_distribuida, cantidad_embalada } = {}) {
  return porcentajePreparacion({ cantidad_distribuida, cantidad_preparada: cantidad_embalada });
}

const datosEmbalaje = emb => (emb ? {
  estado: emb.estado, codigo_despacho: emb.codigo_despacho ?? null, estado_despacho: emb.estado_despacho ?? emb.despacho?.estado ?? null,
  cerrado: Boolean(emb.cerrado), cantidad_a_despachar: cantidad(emb.cantidad_a_despachar), cantidad_embalada: cantidad(emb.cantidad_embalada),
  cantidad_pendiente: cantidad(emb.cantidad_pendiente), cajas_activas: cantidad(emb.cajas_activas), cajas_anuladas: cantidad(emb.cajas_anuladas),
} : null);

// Lista de contratos: une por id_contrato las listas de Preparación y Embalaje (ambas parten de cargarAvance).
// embalaje = null cuando su consulta no está disponible: la lista se muestra igual, sin datos de cajas.
export function combinarContratos(preparacion = [], embalaje = null) {
  const porId = new Map((embalaje || []).map(c => [Number(c.id_contrato), c]));
  return preparacion.map((p) => {
    const emb = embalaje ? porId.get(Number(p.id_contrato)) || null : null;
    const distribuida = cantidad(p.cantidad_distribuida);
    const embalajeFila = datosEmbalaje(emb);
    return {
      id_contrato: Number(p.id_contrato), id_contrato_api: p.id_contrato_api ?? null, colegio: p.colegio, fecha_entrega: p.fecha_entrega ?? null,
      codigo_despacho: embalajeFila?.codigo_despacho ?? null,
      preparacion: {
        estado: p.estado, cantidad_asignada: cantidad(p.cantidad_asignada), cantidad_distribuida: distribuida,
        cantidad_preparada: cantidad(p.cantidad_preparada), cantidad_pendiente: cantidad(p.cantidad_pendiente),
        porcentaje_avance: cantidad(p.porcentaje_avance),
      },
      embalaje: embalajeFila && { ...embalajeFila, porcentaje_avance: porcentajeEmbalaje({ cantidad_distribuida: distribuida, cantidad_embalada: embalajeFila.cantidad_embalada }) },
    };
  });
}

// Búsqueda y filtros de la lista: los mismos criterios que tenían Preparación (colegio, contrato, estado de
// preparación) y Embalaje (código de despacho, estado del embalaje).
export function filtrarContratos(filas = [], { texto = '', estadoPreparacion = '', estadoEmbalaje = '' } = {}, normalizar = v => String(v ?? '').toLowerCase()) {
  const buscado = normalizar(String(texto).trim());
  return filas.filter(f => (!estadoPreparacion || f.preparacion.estado === estadoPreparacion)
    && (!estadoEmbalaje || f.embalaje?.estado === estadoEmbalaje)
    && (!buscado || normalizar(`${f.colegio ?? ''} ${f.id_contrato_api ?? ''} ${f.codigo_despacho ?? ''}`).includes(buscado)));
}

// Productos del contrato agrupados por id_modelo. preparacion: detalle de GET /api/preparaciones/contratos/:id;
// embalaje: detalle de GET /api/embalajes/contratos/:id (o null si no está disponible).
// Lo preparado se suma por línea contractual; lo embalado se toma tal cual de Embalaje (ya agrupado por modelo).
export function consolidarModelos(preparacion, embalaje = null) {
  const porModelo = new Map();
  for (const linea of preparacion?.lineas || []) {
    const id = Number(linea.id_modelo);
    if (!porModelo.has(id)) {
      porModelo.set(id, { id_modelo: id, modelo: linea.modelo, presentacion: linea.presentacion ?? null, categoria: linea.categoria ?? null,
        lineas: [], cantidad_requerida: 0, cantidad_extra: 0, cantidad_asignada: 0, cantidad_distribuida: 0, cantidad_preparada: 0,
        cantidad_pendiente_preparar: 0, cantidad_pendiente_distribucion: 0 });
    }
    const m = porModelo.get(id);
    m.lineas.push(linea);
    // Lo requerido lo fija la versión vigente de la línea (mismo criterio que lineasSinCobertura): no se suman versiones.
    const vigente = m.lineas.find(l => l.version_vigente);
    m.cantidad_requerida = vigente ? cantidad(vigente.cantidad_requerida) : Math.max(...m.lineas.map(l => cantidad(l.cantidad_requerida)));
    m.cantidad_extra += cantidad(linea.cantidad_extra);
    m.cantidad_asignada += cantidad(linea.cantidad_asignada);
    m.cantidad_distribuida += cantidad(linea.cantidad_distribuida);
    m.cantidad_preparada += cantidad(linea.cantidad_preparada);
    m.cantidad_pendiente_preparar += cantidad(linea.cantidad_pendiente);
    m.cantidad_pendiente_distribucion += cantidad(linea.cantidad_pendiente_distribucion);
  }
  const embalados = new Map((embalaje?.modelos || []).map(m => [Number(m.id_modelo), m]));
  // Un modelo con cajas que ya no figura entre las líneas (dato inconsistente) se muestra igual: nada se oculta.
  for (const [id, m] of embalados) {
    if (!porModelo.has(id)) {
      porModelo.set(id, { id_modelo: id, modelo: m.modelo, presentacion: m.presentacion ?? null, categoria: m.categoria ?? null, lineas: [],
        cantidad_requerida: 0, cantidad_extra: 0, cantidad_asignada: 0, cantidad_distribuida: 0, cantidad_preparada: 0,
        cantidad_pendiente_preparar: 0, cantidad_pendiente_distribucion: 0 });
    }
  }
  return [...porModelo.values()].map((m) => {
    const emb = embalados.get(m.id_modelo);
    return {
      ...m,
      porcentaje_preparacion: porcentajePreparacion({ cantidad_distribuida: m.cantidad_distribuida, cantidad_preparada: m.cantidad_preparada }),
      embalaje_disponible: Boolean(embalaje),
      cantidad_a_despachar: cantidad(emb?.cantidad_a_despachar),
      cantidad_embalada: cantidad(emb?.cantidad_embalada),
      cantidad_pendiente_embalar: cantidad(emb?.cantidad_pendiente),
      cantidad_excedente: cantidad(emb?.cantidad_excedente),
      embalaje_completo: Boolean(emb?.completo) && cantidad(emb?.cantidad_a_despachar) > 0,
    };
  });
}

// Indicadores del contrato. Cada valor sale del servicio que lo calcula; aquí no se recalcula ninguno.
export function resumenContrato(preparacion, embalaje = null) {
  return {
    cantidad_asignada: cantidad(preparacion?.cantidad_asignada),
    cantidad_distribuida: cantidad(preparacion?.cantidad_distribuida),
    cantidad_preparada: cantidad(preparacion?.cantidad_preparada),
    cantidad_pendiente_preparar: cantidad(preparacion?.cantidad_pendiente),
    cantidad_pendiente_distribucion: cantidad(preparacion?.cantidad_pendiente_distribucion),
    estado_preparacion: preparacion?.estado ?? null,
    porcentaje_preparacion: cantidad(preparacion?.porcentaje_avance),
    embalaje_disponible: Boolean(embalaje),
    cantidad_embalada: cantidad(embalaje?.cantidad_embalada),
    // Preparadas que todavía no están en una caja activa (a despachar − embalado, por modelo, según Embalaje).
    cantidad_pendiente_embalar: cantidad(embalaje?.cantidad_pendiente),
    cajas_activas: cantidad(embalaje?.cajas_activas),
    cajas_anuladas: cantidad(embalaje?.cajas_anuladas),
    estado_embalaje: embalaje?.estado ?? null,
    porcentaje_embalaje: embalaje ? porcentajeEmbalaje({ cantidad_distribuida: preparacion?.cantidad_distribuida, cantidad_embalada: embalaje.cantidad_embalada }) : 0,
  };
}

// «Duplicar caja»: copia el contenido de una caja como borrador de caja nueva, limitado a lo que aún falta embalar
// de cada modelo (descontando lo que ya ocupan los borradores). Devuelve null si no queda nada por embalar.
// El backend vuelve a validar todo al guardar.
export function borradorDuplicado(caja, pendientes = new Map(), enBorradores = new Map()) {
  const contenidos = (caja?.contenidos || []).map((c) => {
    const id = Number(c.id_modelo);
    const libre = Math.max(0, cantidad(pendientes.get(id)) - cantidad(enBorradores.get(id)));
    return { id_modelo: id, cantidad: Math.min(cantidad(c.cantidad), libre) };
  }).filter(c => c.cantidad > 0);
  if (!contenidos.length) return null;
  const recortada = contenidos.some(c => c.cantidad !== cantidad(caja.contenidos.find(x => Number(x.id_modelo) === c.id_modelo)?.cantidad))
    || contenidos.length !== caja.contenidos.length;
  return { caja: { observaciones: caja.observaciones || null, contenidos }, recortada };
}

// Alertas de ambos servicios sin repetir el mismo texto.
export function alertasCombinadas(...listas) {
  return [...new Set(listas.flat().filter(a => typeof a === 'string' && a.trim()))];
}
