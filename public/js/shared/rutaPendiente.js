// Ruta que el usuario intentaba abrir sin sesión (por ejemplo, al escanear el QR de una caja).
// Se guarda en sessionStorage (solo esta pestaña), se usa una vez tras iniciar sesión y vence a los 30 minutos.
// Solo se aceptan rutas internas de la SPA (#/...): nunca una URL externa.

const CLAVE = 'ishume.rutaPendiente';
export const VIGENCIA_RUTA_PENDIENTE_MS = 30 * 60 * 1000;
const PATRON_RUTA = /^#\/[A-Za-z0-9/_-]+(?:\?[A-Za-z0-9=&%._~+-]*)?$/;

const almacenPredeterminado = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);

export function esRutaInterna(hash) {
  return typeof hash === 'string' && hash.length <= 300 && PATRON_RUTA.test(hash)
    && !/^#\/login(?:[/?]|$)/.test(hash);
}

export function guardarRutaPendiente(hash, almacen = almacenPredeterminado(), ahora = Date.now()) {
  if (!almacen || !esRutaInterna(hash)) return false;
  try { almacen.setItem(CLAVE, JSON.stringify({ hash, guardada: ahora })); return true; }
  catch { return false; }
}

// Devuelve la ruta pendiente válida y la elimina, o null.
export function tomarRutaPendiente(almacen = almacenPredeterminado(), ahora = Date.now()) {
  if (!almacen) return null;
  try {
    const texto = almacen.getItem(CLAVE);
    almacen.removeItem(CLAVE);
    if (!texto) return null;
    const { hash, guardada } = JSON.parse(texto);
    const vigente = Number.isFinite(guardada) && ahora - guardada >= 0 && ahora - guardada <= VIGENCIA_RUTA_PENDIENTE_MS;
    return vigente && esRutaInterna(hash) ? hash : null;
  } catch { return null; }
}
