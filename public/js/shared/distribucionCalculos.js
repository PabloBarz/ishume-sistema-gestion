// Distribución física: criterio único de cantidades para backend y frontend.
// - Planificado: orden_distribuciones.cantidad_asignada (ya incluye cantidad_extra).
// - Conforme: unidades conformes de recepciones confirmadas (REC y REP).
// - Distribuido: suma de recepcion_asignaciones.cantidad_clasificada.
// Ninguna de estas cantidades proviene del saldo global del Kardex.

const cantidad = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
};

export const ESTADOS_DISTRIBUCION = Object.freeze([
  'Por distribuir', 'Parcial', 'Esperando recepción', 'Completa', 'Sin asignación',
]);

// Unidades conformes de un lote que todavía no se clasificaron hacia ningún contrato.
export function disponibleLote({ cantidad_conforme, cantidad_distribuida } = {}) {
  return Math.max(0, cantidad(cantidad_conforme) - cantidad(cantidad_distribuida));
}

// Unidades planificadas para el contrato que aún no se clasificaron físicamente.
export function pendienteDistribucion({ cantidad_asignada, cantidad_distribuida } = {}) {
  return Math.max(0, cantidad(cantidad_asignada) - cantidad(cantidad_distribuida));
}

// La parte de la asignación que cubre el requerimiento; el resto son extras del mismo contrato.
export function requeridaPlanificada({ cantidad_asignada, cantidad_extra } = {}) {
  return Math.max(0, cantidad(cantidad_asignada) - cantidad(cantidad_extra));
}

// Las extras se consideran las últimas unidades: solo cuentan cuando se cubrió lo requerido.
export function extraDistribuida({ cantidad_asignada, cantidad_extra, cantidad_distribuida } = {}) {
  const extra = Math.min(cantidad(cantidad_extra), cantidad(cantidad_asignada));
  const requerida = cantidad(cantidad_asignada) - extra;
  return Math.min(extra, Math.max(0, cantidad(cantidad_distribuida) - requerida));
}

// Máximo que puede clasificarse en una operación: lo disponible del lote y lo pendiente del contrato.
export function maximoClasificable({ disponible_lote, pendiente_contrato } = {}) {
  return Math.min(cantidad(disponible_lote), cantidad(pendiente_contrato));
}

export function estadoDistribucion({ cantidad_asignada, cantidad_distribuida, cantidad_disponible } = {}) {
  const asignada = cantidad(cantidad_asignada);
  const distribuida = cantidad(cantidad_distribuida);
  if (!asignada) return 'Sin asignación';
  if (distribuida >= asignada) return 'Completa';
  if (cantidad(cantidad_disponible) > 0) return distribuida ? 'Parcial' : 'Por distribuir';
  return 'Esperando recepción';
}

// Avance de distribución sobre lo asignado (extras incluidas). Se trunca: solo muestra 100 % cuando está completa.
export function porcentajeAvance({ cantidad_asignada, cantidad_distribuida } = {}) {
  const asignada = cantidad(cantidad_asignada);
  if (!asignada) return 0;
  return Math.floor(Math.min(cantidad(cantidad_distribuida), asignada) * 100 / asignada);
}

// Solo los lotes confirmados (REC o REP) ofrecen la acción «Distribuir unidades».
export function puedeDistribuirRecepcion(recepcion) {
  return recepcion?.estado === 'Confirmada' && ['REC', 'REP'].includes(recepcion?.tipo_lote);
}

export function rutaDistribuirLote(idRecepcion) {
  return `#/distribucion/lote?recepcion=${encodeURIComponent(idRecepcion)}`;
}
