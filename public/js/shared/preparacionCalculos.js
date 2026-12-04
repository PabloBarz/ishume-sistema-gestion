// Preparación: criterio único de cantidades y estados para backend y frontend.
// - Distribuido: lo que Distribución ya clasificó físicamente hacia la línea contractual (extras incluidas).
// - Preparado: suma de preparacion_detalles.cantidad_preparada de la línea.
// Los estados se calculan siempre; nunca se leen de preparaciones.estado.
// Preparar no mueve el Kardex ni cambia el stock.

const cantidad = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
};

export const ESTADOS_PREPARACION = Object.freeze([
  'Esperando distribución', 'Sin preparar', 'En preparación', 'Preparada', 'Lista para despacho',
]);

// Unidades distribuidas a la línea que todavía no se prepararon.
export function pendientePreparacion({ cantidad_distribuida, cantidad_preparada } = {}) {
  return Math.max(0, cantidad(cantidad_distribuida) - cantidad(cantidad_preparada));
}

// Avance sobre lo distribuido. Se trunca: solo muestra 100 % cuando todo lo distribuido está preparado.
export function porcentajePreparacion({ cantidad_distribuida, cantidad_preparada } = {}) {
  const distribuida = cantidad(cantidad_distribuida);
  if (!distribuida) return 0;
  return Math.floor(Math.min(cantidad(cantidad_preparada), distribuida) * 100 / distribuida);
}

// Estado de una línea contractual. Solo figura «Preparada» cuando además no le falta distribuir
// ni comprar nada: con distribución incompleta, la preparación nunca se muestra como completa.
export function estadoLineaPreparacion({
  cantidad_distribuida, cantidad_preparada, cantidad_pendiente_distribucion = 0, sin_cobertura = false,
} = {}) {
  const distribuida = cantidad(cantidad_distribuida);
  const preparada = cantidad(cantidad_preparada);
  if (!distribuida) return 'Esperando distribución';
  if (!preparada) return 'Sin preparar';
  if (preparada < distribuida || cantidad(cantidad_pendiente_distribucion) > 0 || sin_cobertura) return 'En preparación';
  return 'Preparada';
}

// Requerimiento contractual cubierto por compras: por modelo, la versión vigente de la línea fija
// lo requerido y se compara con lo asignado de todas sus versiones sin contar las extras.
// Devuelve las líneas vigentes que aún no tienen compra o asignación suficiente.
export function lineasSinCobertura(lineas = []) {
  const porModelo = new Map();
  for (const linea of lineas) {
    const clave = Number(linea.id_modelo) || 0;
    if (!porModelo.has(clave)) porModelo.set(clave, { vigente: null, cubierta: 0 });
    const grupo = porModelo.get(clave);
    grupo.cubierta += Math.max(0, cantidad(linea.cantidad_asignada) - cantidad(linea.cantidad_extra));
    if (linea.version_vigente) grupo.vigente = linea;
  }
  const faltantes = [];
  for (const { vigente, cubierta } of porModelo.values()) {
    if (!vigente) continue;
    const requerida = cantidad(vigente.cantidad_requerida);
    if (cubierta < requerida) {
      faltantes.push({ id_detalle_contrato: vigente.id_detalle_contrato, modelo: vigente.modelo,
        cantidad_requerida: requerida, cantidad_cubierta: cubierta, cantidad_sin_compra: requerida - cubierta });
    }
  }
  return faltantes;
}

// Lista para despacho exige las tres condiciones: distribución completa del contrato (con todas sus
// líneas cubiertas por compras), todo lo distribuido preparado (extras incluidas) y ningún despacho bloqueante.
export function disponibleParaDespacho({
  cantidad_distribuida, cantidad_pendiente, distribucion_completa, requerimiento_cubierto, despacho_bloqueante,
} = {}) {
  return cantidad(cantidad_distribuida) > 0 && cantidad(cantidad_pendiente) === 0
    && Boolean(distribucion_completa) && Boolean(requerimiento_cubierto) && !despacho_bloqueante;
}

// Estado del contrato. La preparación solo se considera completa («Preparada» o «Lista para despacho»)
// cuando todo el contrato está distribuido, cubierto por compras y preparado, extras incluidas.
// «Preparada» sin «Lista» indica que ya existe un despacho registrado para el contrato.
export function estadoPreparacion(contrato = {}) {
  const distribuida = cantidad(contrato.cantidad_distribuida);
  const preparada = cantidad(contrato.cantidad_preparada);
  if (!distribuida) return 'Esperando distribución';
  if (!preparada) return 'Sin preparar';
  if (cantidad(contrato.cantidad_pendiente) > 0 || !contrato.distribucion_completa || !contrato.requerimiento_cubierto) return 'En preparación';
  return contrato.despacho_bloqueante ? 'Preparada' : 'Lista para despacho';
}

// Máximo que una operación puede preparar en una línea: lo distribuido que aún falta preparar.
export function maximoPreparable(linea = {}) {
  return pendientePreparacion(linea);
}

export function rutaPreparacionContrato(idContrato) {
  return `#/preparacion?contrato=${encodeURIComponent(idContrato)}`;
}
