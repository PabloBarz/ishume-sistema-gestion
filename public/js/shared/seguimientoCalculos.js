// Seguimiento del despacho: criterio único para backend y frontend.
// Tres acontecimientos en orden estricto, cada uno una sola vez: Salida → Llegada → Recepción.
// El estado se calcula a partir de los acontecimientos registrados; nunca se guarda.

export const TIPOS_SEGUIMIENTO = Object.freeze(['Salida', 'Llegada', 'Recepcion']);
export const ETIQUETAS_SEGUIMIENTO = Object.freeze({
  Salida: 'Salida del almacén', Llegada: 'Llegada al colegio', Recepcion: 'Recepción por el colegio',
});
export const ESTADOS_SEGUIMIENTO = Object.freeze(['Pendiente de salida', 'En tránsito', 'En el colegio', 'Entregado']);
export const CONFORMIDADES = Object.freeze(['Conforme', 'Con observaciones']);

export const MAX_EVIDENCIAS = 5;
export const MAX_BYTES_EVIDENCIA = 10 * 1024 * 1024;
export const TIPOS_ARCHIVO_EVIDENCIA = Object.freeze(['image/jpeg', 'image/png', 'application/pdf']);
export const ACEPTAR_EVIDENCIAS = '.jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf';
export const MAX_RESPONSABLE = 120;
export const MAX_RECEPTOR = 120;
export const MAX_CARGO = 80;
export const MAX_DOCUMENTO = 30;
export const MAX_OBSERVACION = 500;
// Un acontecimiento no puede estar en el futuro; se toleran 5 minutos por diferencias de reloj.
export const TOLERANCIA_FUTURO_MS = 5 * 60 * 1000;

const registrados = (eventos = []) => new Set(eventos.map(e => e?.tipo).filter(t => TIPOS_SEGUIMIENTO.includes(t)));

// Pendiente de salida → En tránsito (salida) → En el colegio (llegada) → Entregado (recepción).
export function estadoSeguimiento(eventos = []) {
  const tipos = registrados(eventos);
  if (tipos.has('Recepcion')) return 'Entregado';
  if (tipos.has('Llegada')) return 'En el colegio';
  if (tipos.has('Salida')) return 'En tránsito';
  return 'Pendiente de salida';
}

// Primer acontecimiento aún no registrado (null cuando ya se entregó).
export function siguienteEvento(eventos = []) {
  const tipos = registrados(eventos);
  return TIPOS_SEGUIMIENTO.find(t => !tipos.has(t)) ?? null;
}

// Evidencia obligatoria solo en la recepción; opcional en la salida y la llegada.
export const evidenciaObligatoria = tipo => tipo === 'Recepcion';

const dosDigitos = n => String(n).padStart(2, '0');

// Fecha y hora de Lima como 'AAAA-MM-DD HH:MM:SS'. Acepta Date (como la entrega mysql2) o texto.
export function fechaLimaTexto(valor) {
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return null;
    const partes = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(valor).map(p => [p.type, p.value]));
    return `${partes.year}-${partes.month}-${partes.day} ${partes.hour}:${partes.minute}:${partes.second}`;
  }
  const texto = String(valor ?? '').trim();
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(texto)) return fechaLimaTexto(new Date(texto));
  return normalizarFechaEvento(texto);
}

// Fecha del acontecimiento escrita por el usuario (datetime-local, hora de Lima): 'AAAA-MM-DDTHH:MM[:SS]'.
// Devuelve 'AAAA-MM-DD HH:MM:SS' si es una fecha real; si no, null.
export function normalizarFechaEvento(texto) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(texto ?? '').trim());
  if (!m) return null;
  const [anio, mes, dia, hora, minuto, segundo] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '00'].map(Number);
  if (anio < 2000 || hora > 23 || minuto > 59 || segundo > 59) return null;
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  if (fecha.getUTCFullYear() !== anio || fecha.getUTCMonth() !== mes - 1 || fecha.getUTCDate() !== dia) return null;
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${dosDigitos(segundo)}`;
}

// Perú no tiene horario de verano: Lima es siempre UTC-5.
const instante = textoLima => Date.parse(`${textoLima.replace(' ', 'T')}-05:00`);
const aMinuto = textoLima => `${textoLima.slice(0, 16)}:00`;

// Valor por defecto del campo datetime-local: ahora en Lima ('AAAA-MM-DDTHH:MM').
export const fechaEventoPorDefecto = (ahora = new Date()) => fechaLimaTexto(ahora).slice(0, 16).replace(' ', 'T');

// Reglas de fecha: no antes del despacho ni del acontecimiento anterior, y no en el futuro.
// La comparación con el despacho y el acontecimiento anterior es por minuto (datetime-local no tiene segundos).
// Devuelve el mensaje de error o null.
export function validarFechaEvento(fechaEvento, { fechaDespacho = null, fechaAnterior = null, tipoAnterior = null, ahora = new Date() } = {}) {
  const fecha = normalizarFechaEvento(fechaEvento);
  if (!fecha) return 'Indica una fecha y hora válidas.';
  if (instante(fecha) > ahora.getTime() + TOLERANCIA_FUTURO_MS) return 'La fecha del acontecimiento no puede estar en el futuro.';
  const despacho = fechaDespacho ? fechaLimaTexto(fechaDespacho) : null;
  if (despacho && aMinuto(fecha) < aMinuto(despacho)) return `La fecha no puede ser anterior al despacho (${despacho.slice(0, 16)}).`;
  const anterior = fechaAnterior ? fechaLimaTexto(fechaAnterior) : null;
  if (anterior && aMinuto(fecha) < aMinuto(anterior)) {
    return `La fecha no puede ser anterior a la ${(ETIQUETAS_SEGUIMIENTO[tipoAnterior] || 'acontecimiento anterior').toLowerCase()} (${anterior.slice(0, 16)}).`;
  }
  return null;
}

export function rutaSeguimientoContrato(idContrato) {
  return `#/seguimiento?contrato=${encodeURIComponent(idContrato)}`;
}
