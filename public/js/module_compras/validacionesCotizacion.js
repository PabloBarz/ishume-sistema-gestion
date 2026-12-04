// Reglas de los modales de cotización: las mismas que aplica el backend, adelantadas
// para mostrarlas junto a cada campo. Devuelven { idDelCampo: mensaje }; los campos
// válidos no aparecen. El backend sigue validando todo de forma independiente.
import { centimos, validarArchivo } from './pagos.js';

const MAX_TEXTO = 2000;

export const CAMPOS_RESPUESTA = ['respuestaImporte', 'respuestaDocumento', 'respuestaFecha',
  'respuestaCondiciones', 'respuestaFechaEntrega', 'respuestaObservaciones'];
export const CAMPOS_ACEPTACION = ['compraImporteAcordado', 'compraFechaPrimerLote', 'compraCantidadPrimerLote',
  'compraAdelanto', 'compraFechaLimite', 'compraObservaciones'];

function fechaValida(valor) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(valor || ''));
  if (!m) return false;
  const [anio, mes, dia] = m.slice(1).map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}
const fechaTexto = valor => valor.split('-').reverse().join('/');
const vacio = valor => String(valor ?? '').trim() === '';
const textoLargo = valor => String(valor ?? '').trim().length > MAX_TEXTO;

// Importe a enviar: mismo valor escrito, con coma decimal convertida a punto.
export const importeNormalizado = valor => String(valor ?? '').trim().replace(',', '.');

export function erroresRespuesta({ importe, archivo, fecha, fechaMin, fechaMax, condiciones,
  fechaEntrega, fechaEntregaMin, observaciones } = {}) {
  const errores = {};
  if (vacio(importe)) errores.respuestaImporte = 'Ingresa el importe total que ofrece el proveedor.';
  else if (centimos(importe) === null) errores.respuestaImporte = 'Ingresa un importe mayor que cero con máximo dos decimales.';

  if (archivo) {
    const error = validarArchivo(archivo);
    if (error) errores.respuestaDocumento = error;
  }

  if (vacio(fecha)) errores.respuestaFecha = 'Indica la fecha en que respondió el proveedor.';
  else if (!fechaValida(fecha)) errores.respuestaFecha = 'Ingresa una fecha de respuesta válida.';
  else if (fechaMax && fecha > fechaMax) errores.respuestaFecha = 'La fecha de respuesta no puede ser posterior a hoy.';
  else if (fechaMin && fecha < fechaMin) errores.respuestaFecha = `La fecha de respuesta no puede ser anterior al envío de la solicitud (${fechaTexto(fechaMin)}).`;

  if (textoLargo(condiciones)) errores.respuestaCondiciones = `Las condiciones admiten hasta ${MAX_TEXTO} caracteres.`;

  if (vacio(fechaEntrega)) errores.respuestaFechaEntrega = 'Indica la fecha estimada de entrega ofrecida.';
  else if (!fechaValida(fechaEntrega)) errores.respuestaFechaEntrega = 'Ingresa una fecha de entrega válida.';
  else if (fechaEntregaMin && fechaEntrega < fechaEntregaMin) errores.respuestaFechaEntrega = 'La fecha de entrega ofrecida debe ser hoy o una fecha posterior.';

  if (textoLargo(observaciones)) errores.respuestaObservaciones = `Las observaciones admiten hasta ${MAX_TEXTO} caracteres.`;
  return errores;
}

export function erroresAceptacion({ importe, fechaPrimerLote, fechaPrimerLoteMin, cantidad, cantidadMax,
  adelanto, fechaLimite, fechaLimiteMin, observaciones } = {}) {
  const errores = {};
  const total = centimos(importe);
  if (vacio(importe)) errores.compraImporteAcordado = 'Ingresa el importe total acordado con el proveedor.';
  else if (total === null) errores.compraImporteAcordado = 'Ingresa un importe mayor que cero con máximo dos decimales.';

  if (vacio(fechaPrimerLote)) errores.compraFechaPrimerLote = 'Indica la fecha estimada de llegada del primer lote.';
  else if (!fechaValida(fechaPrimerLote)) errores.compraFechaPrimerLote = 'Ingresa una fecha válida para el primer lote.';
  else if (fechaPrimerLoteMin && fechaPrimerLote < fechaPrimerLoteMin) errores.compraFechaPrimerLote = 'La fecha del primer lote debe ser hoy o una fecha posterior.';

  const unidades = Number(cantidad);
  const maximo = Number(cantidadMax);
  if (vacio(cantidad)) errores.compraCantidadPrimerLote = 'Indica cuántas unidades llegarán en el primer lote.';
  else if (!/^\d+$/.test(String(cantidad).trim()) || !Number.isSafeInteger(unidades) || unidades < 1) errores.compraCantidadPrimerLote = 'Ingresa una cantidad entera mayor que cero.';
  else if (Number.isSafeInteger(maximo) && maximo > 0 && unidades > maximo) errores.compraCantidadPrimerLote = `No puede superar las ${maximo} unidades de la orden.`;

  const anticipo = centimos(adelanto, true);
  if (vacio(adelanto)) errores.compraAdelanto = 'Indica el adelanto acordado; puede ser 0.00.';
  else if (anticipo === null) errores.compraAdelanto = 'Ingresa un adelanto válido con máximo dos decimales.';
  else if (total !== null && anticipo > total) errores.compraAdelanto = 'El adelanto no puede superar el importe total acordado.';

  if (!vacio(fechaLimite)) {
    if (!fechaValida(fechaLimite)) errores.compraFechaLimite = 'Ingresa una fecha límite válida.';
    else if (fechaLimiteMin && fechaLimite < fechaLimiteMin) errores.compraFechaLimite = 'La fecha límite de pago debe ser hoy o una fecha posterior.';
  }

  if (textoLargo(observaciones)) errores.compraObservaciones = `Las observaciones admiten hasta ${MAX_TEXTO} caracteres.`;
  return errores;
}
