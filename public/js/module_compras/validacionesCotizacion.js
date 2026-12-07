// Reglas del formulario de cotización: las mismas que aplica el backend, adelantadas
// para mostrarlas junto a cada campo. Devuelven { idDelCampo: mensaje }; los campos
// válidos no aparecen. El backend sigue validando todo de forma independiente.
import { centimos, validarArchivo } from './pagos.js';
import { fechaManualAIso, isoAFechaManual } from '../shared/fechaManual.js';

// Formulario único «Registrar cotización» (Órdenes generadas).
export const CAMPOS_COTIZACION = ['cotizacionArchivo', 'cotizacionImporte', 'cotizacionFechaEntrega', 'cotizacionFechaPago'];

const vacio = valor => String(valor ?? '').trim() === '';

// Importe a enviar: mismo valor escrito, con coma decimal convertida a punto.
export const importeNormalizado = valor => String(valor ?? '').trim().replace(',', '.');

// Acepta el valor del calendario (AAAA-MM-DD) o DD/MM/AAAA; ambos pasan por fechaManualAIso,
// que aplica las mismas reglas que el backend (fecha real y año desde 2000).
function errorFecha(valor, etiqueta, hoy, opcional = false) {
  if (vacio(valor)) return opcional ? '' : `Escribe la ${etiqueta}.`;
  const texto = String(valor).trim();
  const iso = fechaManualAIso(/^\d{4}-\d{2}-\d{2}$/.test(texto) ? isoAFechaManual(texto) : texto);
  if (!iso) return `Ingresa una ${etiqueta} válida.`;
  if (hoy && iso < hoy) return `La ${etiqueta} no puede ser anterior a hoy.`;
  return '';
}

// `archivoGuardado`: la orden ya tiene un documento (respuesta registrada con el flujo anterior).
export function erroresCotizacion({ archivo, archivoGuardado = false, importe, fechaEntrega, fechaPago, hoy } = {}) {
  const errores = {};
  if (archivo) {
    const error = validarArchivo(archivo);
    if (error) errores.cotizacionArchivo = error;
  } else if (!archivoGuardado) errores.cotizacionArchivo = 'Adjunta la cotización del proveedor (imagen JPG/PNG o PDF).';

  if (vacio(importe)) errores.cotizacionImporte = 'Ingresa el importe total acordado.';
  else if (centimos(importeNormalizado(importe)) === null) errores.cotizacionImporte = 'Ingresa un importe mayor que cero con máximo dos decimales.';

  const entrega = errorFecha(fechaEntrega, 'fecha estimada de entrega', hoy, true);
  if (entrega) errores.cotizacionFechaEntrega = entrega;
  const pago = errorFecha(fechaPago, 'fecha límite de pago', hoy, true);
  if (pago) errores.cotizacionFechaPago = pago;
  return errores;
}
