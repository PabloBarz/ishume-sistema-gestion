// URL pública de la aplicación: la que abren los usuarios desde el navegador o el celular.
// Es distinta de PUBLIC_BASE_URL, que solo construye los enlaces de imágenes del catálogo
// para el sistema externo (puede ser una IP de red local que un celular no alcanza).
// Nunca se deduce de la cabecera Host: el QR queda impreso y no debe depender de quién lo generó.

const LOOPBACK = /^(?:localhost|.*\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\])$/i;

const fail = message => Object.assign(new Error(message), { status: 503 });

function booleano(valor, nombre) {
  if (valor === undefined || valor === '') return false;
  const texto = String(valor).trim().toLowerCase();
  if (!['true', 'false'].includes(texto)) throw fail(`${nombre} debe ser true o false.`);
  return texto === 'true';
}

// Valida y devuelve el origen (protocolo + dominio + puerto), sin barra final.
// En producción es obligatoria, con HTTPS y un dominio o IP alcanzable (no localhost).
// APP_PUBLIC_URL_ALLOW_HTTP=true permite HTTP en producción para una instalación solo de red local.
export function resolverAppPublicUrl(env = process.env) {
  const produccion = env.NODE_ENV === 'production';
  const permitirHttp = booleano(env.APP_PUBLIC_URL_ALLOW_HTTP, 'APP_PUBLIC_URL_ALLOW_HTTP');
  const configurada = typeof env.APP_PUBLIC_URL === 'string' ? env.APP_PUBLIC_URL.trim() : '';
  if (!configurada) {
    if (produccion) throw fail('APP_PUBLIC_URL es obligatoria en producción para generar los QR de las cajas.');
    return { origen: `http://localhost:${env.PORT || 3000}`, predeterminada: true };
  }

  let url;
  try { url = new URL(configurada); } catch { throw fail('APP_PUBLIC_URL debe ser una URL absoluta HTTP o HTTPS.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw fail('APP_PUBLIC_URL debe ser una URL absoluta HTTP o HTTPS sin credenciales.');
  }
  // La aplicación sirve /api y /views desde la raíz: no admite un prefijo de ruta.
  if (url.pathname !== '/' || url.search || url.hash) {
    throw fail('APP_PUBLIC_URL solo debe indicar el dominio (y puerto), sin ruta, parámetros ni #.');
  }
  if (produccion) {
    if (LOOPBACK.test(url.hostname)) throw fail('APP_PUBLIC_URL no puede apuntar a localhost en producción.');
    if (url.protocol !== 'https:' && !permitirHttp) {
      throw fail('APP_PUBLIC_URL debe usar HTTPS en producción (o define APP_PUBLIC_URL_ALLOW_HTTP=true para una red local).');
    }
  }
  return { origen: url.origin, predeterminada: false };
}

let cache;

// Origen validado y memorizado para el proceso. Lanza un error con status 503 si la configuración es inválida.
export function getAppPublicUrl() {
  if (!cache) cache = resolverAppPublicUrl();
  return cache.origen;
}

// Verificación al arrancar: informa el origen usado o el error, sin detener el resto del sistema
// (las rutas de QR responderán 503 mientras la configuración sea inválida).
export function verificarAppPublicUrl(log = console) {
  try {
    const resultado = resolverAppPublicUrl();
    cache = resultado;
    if (resultado.predeterminada) {
      log.warn(`APP_PUBLIC_URL no está definida: los QR usarán ${resultado.origen}, que no abre desde otro dispositivo.`);
    } else {
      log.info?.(`QR de cajas: ${resultado.origen}`);
    }
    return resultado.origen;
  } catch (error) {
    log.error(`QR de cajas no disponible: ${error.message}`);
    return null;
  }
}

export function construirUrlCaja(codigo, origen = getAppPublicUrl()) {
  return `${origen}/cajas/${encodeURIComponent(codigo)}`;
}
