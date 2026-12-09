// Despacho: criterio único para backend y frontend.
// Un contrato tiene un único despacho completo, que se registra directamente como Confirmado.
// La disponibilidad se toma de Preparación (disponible_para_despacho); aquí no se recalcula.

const cantidad = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
};

export const ESTADOS_DESPACHO = Object.freeze(['No disponible', 'Lista para despacho', 'Despachado']);
// Estados de despachos que congelan el contrato (Preparación, Distribución y Compras).
// El flujo actual solo crea despachos Confirmado; Pendiente se conserva por compatibilidad con el esquema.
export const ESTADOS_DESPACHO_BLOQUEANTE = Object.freeze(['Pendiente', 'Confirmado']);
export const MAX_LINEAS_DESPACHO = 500;

// Código visible: DES- y el id interno del contrato con seis dígitos. Es único porque
// despachos.id_contrato es UNIQUE (un despacho por contrato).
export function codigoDespacho(idContrato) {
  const id = Number(idContrato);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Contrato inválido para generar el código de despacho.');
  return `DES-${String(id).padStart(6, '0')}`;
}

// Líneas a despachar: cada línea contractual con unidades preparadas despacha exactamente lo preparado,
// extras incluidas. Con el contrato listo, lo preparado coincide con lo distribuido.
export function lineasADespachar(lineas = []) {
  return lineas.filter(l => cantidad(l.cantidad_preparada) > 0).map(l => ({
    id_detalle_contrato: Number(l.id_detalle_contrato), id_modelo: Number(l.id_modelo), modelo: l.modelo,
    categoria: l.categoria ?? null, cantidad_requerida: cantidad(l.cantidad_requerida), cantidad_extra: cantidad(l.cantidad_extra),
    version_vigente: Boolean(l.version_vigente), cantidad: cantidad(l.cantidad_preparada),
  }));
}

// Mismo conjunto de líneas y cantidades (sin importar el orden).
export function mismasLineas(a = [], b = []) {
  if (a.length !== b.length) return false;
  const mapa = new Map(a.map(l => [Number(l.id_detalle_contrato), cantidad(l.cantidad)]));
  return b.every(l => mapa.get(Number(l.id_detalle_contrato)) === cantidad(l.cantidad));
}

export function estadoDespacho({ despacho = null, disponible_para_despacho = false } = {}) {
  if (despacho && despacho.estado === 'Confirmado') return 'Despachado';
  if (!despacho && disponible_para_despacho) return 'Lista para despacho';
  return 'No disponible';
}

// Unidades por modelo que saldrán del Kardex (varias líneas contractuales pueden compartir modelo).
export function unidadesPorModelo(lineas = []) {
  const mapa = new Map();
  for (const l of lineas) mapa.set(Number(l.id_modelo), (mapa.get(Number(l.id_modelo)) || 0) + cantidad(l.cantidad));
  return mapa;
}

export function rutaDespachoContrato(idContrato) {
  return `#/despacho?contrato=${encodeURIComponent(idContrato)}`;
}

// El módulo Seguimiento se retiró: el despacho termina al confirmarse. Los enlaces y marcadores anteriores
// (#/seguimiento y #/seguimiento?contrato=ID) llevan a Despacho, conservando el contrato si es válido.
export function redirigirSeguimiento(hash = '') {
  const [ruta, consulta = ''] = String(hash).replace(/^#/, '').split('?');
  if (ruta.replace(/^\/+/, '').replace(/\/+$/, '') !== 'seguimiento') return null;
  const contrato = new URLSearchParams(consulta).get('contrato') || '';
  return /^\d+$/.test(contrato) ? rutaDespachoContrato(contrato) : '#/despacho';
}
