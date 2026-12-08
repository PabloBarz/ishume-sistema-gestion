// Embalaje: criterio único de cantidades y estados para backend y frontend.
// - A despachar: lo preparado por modelo (lineasADespachar + unidadesPorModelo de Despacho); después del
//   despacho, lo efectivamente despachado. Aquí no se recalcula la preparación.
// - Embalado: suma de las cajas CD- ACTIVAS por modelo. Las anuladas nunca cuentan.
// - Todos los estados se calculan; solo Activa/Anulada se guarda en despacho_cajas.
// Embalar no genera movimientos de Kardex ni cambia la preparación.

export const ESTADOS_EMBALAJE = Object.freeze([
  'Sin unidades preparadas', 'Sin embalar', 'En embalaje', 'Embalaje completo', 'Despachado', 'Despachado con embalaje incompleto',
]);
export const ESTADOS_CAJA_DESPACHO = Object.freeze(['Activa', 'Anulada']);
export const MAX_MOTIVO_ANULACION = 255;
export const MAX_RESPONSABLE_CAJA = 120;

const cantidad = (valor) => {
  const numero = Number(valor);
  return Number.isFinite(numero) && numero > 0 ? Math.trunc(numero) : 0;
};
const sumar = mapa => [...mapa.values()].reduce((suma, valor) => suma + cantidad(valor), 0);

// Unidades embaladas por modelo: solo cajas activas. cajas: [{ estado, contenidos: [{ id_modelo, cantidad }] }]
export function embaladoPorModelo(cajas = []) {
  const mapa = new Map();
  for (const caja of cajas) {
    if (caja?.estado && caja.estado !== 'Activa') continue;
    for (const c of caja?.contenidos || []) {
      const id = Number(c.id_modelo);
      mapa.set(id, (mapa.get(id) || 0) + cantidad(c.cantidad));
    }
  }
  return mapa;
}

// Mismas unidades por modelo (los modelos con cero se ignoran).
export function mismasUnidades(a = new Map(), b = new Map()) {
  const claves = new Set([...a.keys(), ...b.keys()].map(Number));
  return [...claves].every(id => cantidad(a.get(id)) === cantidad(b.get(id)));
}

// Estado del embalaje de un contrato.
// Completo: preparación disponible para despacho y cajas activas = lo que se despachará, modelo por modelo.
export function estadoEmbalaje({
  despachado = false, disponible_para_despacho = false, objetivo = new Map(), embalado = new Map(), cajas_activas = 0,
} = {}) {
  const coincide = mismasUnidades(objetivo, embalado);
  if (despachado) return coincide && sumar(objetivo) > 0 ? 'Despachado' : 'Despachado con embalaje incompleto';
  if (!sumar(objetivo)) return 'Sin unidades preparadas';
  if (!cantidad(cajas_activas)) return 'Sin embalar';
  return disponible_para_despacho && coincide ? 'Embalaje completo' : 'En embalaje';
}

export const embalajeCompleto = estado => estado === 'Embalaje completo' || estado === 'Despachado';

// Filas por modelo: distribuido y preparado (contexto), a despachar, embalado y pendiente.
// lineas: líneas contractuales de construirPreparacion (un modelo puede tener varias versiones).
export function modelosEmbalaje(lineas = [], objetivo = new Map(), embalado = new Map()) {
  const porModelo = new Map();
  const fila = (id, datos = {}) => {
    if (!porModelo.has(id)) {
      porModelo.set(id, { id_modelo: id, modelo: datos.modelo || `Modelo ${id}`, categoria: datos.categoria ?? null,
        presentacion: datos.presentacion ?? null, cantidad_distribuida: 0, cantidad_preparada: 0 });
    }
    return porModelo.get(id);
  };
  for (const linea of lineas) {
    const actual = fila(Number(linea.id_modelo), linea);
    actual.cantidad_distribuida += cantidad(linea.cantidad_distribuida);
    actual.cantidad_preparada += cantidad(linea.cantidad_preparada);
  }
  for (const id of [...objetivo.keys(), ...embalado.keys()]) fila(Number(id));
  return [...porModelo.values()].map((m) => {
    const aDespachar = cantidad(objetivo.get(m.id_modelo));
    const embaladas = cantidad(embalado.get(m.id_modelo));
    return { ...m, cantidad_a_despachar: aDespachar, cantidad_embalada: embaladas,
      cantidad_pendiente: Math.max(0, aDespachar - embaladas), cantidad_excedente: Math.max(0, embaladas - aDespachar),
      completo: aDespachar === embaladas };
  });
}

// Forma canónica del contenido de una caja para comparar (idempotencia y cambios simultáneos).
export function contenidoCanonico({ observaciones = null, contenidos = [] } = {}) {
  return {
    observaciones: typeof observaciones === 'string' && observaciones.trim() ? observaciones.trim() : null,
    contenidos: contenidos.map(c => ({ id_modelo: Number(c.id_modelo), cantidad: Number(c.cantidad) }))
      .sort((a, b) => a.id_modelo - b.id_modelo),
  };
}

export function mismoContenidoCaja(a, b) {
  const x = contenidoCanonico(a), y = contenidoCanonico(b);
  return x.observaciones === y.observaciones && x.contenidos.length === y.contenidos.length
    && x.contenidos.every((c, i) => c.id_modelo === y.contenidos[i].id_modelo && c.cantidad === y.contenidos[i].cantidad);
}

export function rutaEmbalajeContrato(idContrato) {
  return `#/embalaje?contrato=${encodeURIComponent(idContrato)}`;
}
