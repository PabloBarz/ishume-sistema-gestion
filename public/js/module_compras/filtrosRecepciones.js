// Filtros de la lista de pedidos de Recepciones. El listado llega completo al navegador,
// así que búsqueda, proveedor, estado y tipo se combinan aquí sin nuevas consultas.
export { TIPOS_INCIDENCIA } from '../shared/incidencias.js';

export const ESTADOS_RECEPCION = Object.freeze(['Por recibir', 'Parcial', 'Reposición pendiente', 'Completa']);

// Misma regla que la etiqueta de cada tarjeta: la tarjeta y el filtro usan esta función.
export function estadoRecepcion(orden) {
  const completa = Number(orden.cantidad_pendiente_entrega) === 0 && Number(orden.cantidad_por_reponer) === 0;
  if (completa) return 'Completa';
  if (Number(orden.cantidad_por_reponer || 0) > 0) return 'Reposición pendiente';
  return Number(orden.cantidad_recibida) > 0 ? 'Parcial' : 'Por recibir';
}

const normalizar = valor => String(valor || '').trim().toLocaleLowerCase('es');

// Un criterio vacío no filtra. El tipo exige unidades pendientes de reponer de ese tipo,
// igual que la pestaña Incidencias exige unidades pendientes en total.
export function filtrarListaRecepciones(ordenes, { busqueda = '', proveedor = '', estado = '', tipo = '' } = {}) {
  const texto = normalizar(busqueda);
  return ordenes.filter(orden =>
    (!texto || [orden.proveedor, orden.codigo_orden, orden.colegios].some(valor => normalizar(valor).includes(texto)))
    && (!proveedor || orden.proveedor === proveedor)
    && (!estado || estadoRecepcion(orden) === estado)
    && (!tipo || Number(orden.por_reponer_por_tipo?.[tipo] || 0) > 0));
}

export const proveedoresDeLista = ordenes =>
  [...new Set(ordenes.map(orden => orden.proveedor).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
