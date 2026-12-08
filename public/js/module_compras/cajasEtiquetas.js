import { http, formatNumber } from '../utils.js';
import { esc } from './ordenesCompraUi.js';
import { fechaHora } from './distribucion.js';

// Etiquetas imprimibles de las cajas CR- de un lote (A4, dos por fila). Cada etiqueta lleva el código,
// el QR (que solo contiene la URL pública /cajas/CODIGO), la URL legible y los datos del lote.
// Los códigos ya existen: imprimir o reimprimir no crea ni cambia nada.

const idValido = valor => /^\d+$/.test(String(valor || '')) && Number(valor) > 0;

export function parametrosEtiquetas(hash = globalThis.location?.hash || '') {
  const params = new URLSearchParams(String(hash).split('?')[1] || '');
  const orden = params.get('orden'), recepcion = params.get('recepcion'), caja = params.get('caja');
  if (!idValido(orden) || !idValido(recepcion)) return null;
  return { orden: Number(orden), recepcion: Number(recepcion), caja: caja || null };
}

// Advierte cuando el QR no abrirá desde otro dispositivo: APP_PUBLIC_URL en localhost o distinta del sitio actual.
export function advertenciaOrigen(url, origenActual = globalThis.location?.origin || '') {
  if (!url) return 'La URL pública de la aplicación (APP_PUBLIC_URL) no está configurada correctamente: no se pueden imprimir los QR.';
  let origen;
  try { origen = new URL(url).origin; } catch { return 'La URL del QR no es válida. Revisa APP_PUBLIC_URL.'; }
  if (/^https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(?::\d+)?$/i.test(origen)) {
    return `Los QR apuntan a ${origen}, que no abre desde un celular ni desde otro equipo. Configura APP_PUBLIC_URL antes de imprimir.`;
  }
  if (origenActual && origen !== origenActual) {
    return `Los QR apuntan a ${origen}, distinto del sitio actual (${origenActual}). Verifica que esa dirección sea la correcta antes de imprimir.`;
  }
  return '';
}

export function etiquetaHtml(caja, recepcion) {
  const total = recepcion.cajas.length;
  const contenido = caja.contenidos.map(c => `<li><span>${esc(c.modelo)}${c.presentacion ? ` · ${esc(c.presentacion)}` : ''}</span><strong>${formatNumber(c.cantidad_recibida)}</strong>${
    c.cantidad_danada + c.cantidad_incorrecta ? `<small>${formatNumber(c.cantidad_conforme)} conformes · ${formatNumber(c.cantidad_danada)} dañadas · ${formatNumber(c.cantidad_incorrecta)} modelo incorrecto</small>` : ''}</li>`).join('');
  return `<article class="caja-etiqueta" aria-label="Etiqueta ${esc(caja.codigo)}">
    <header><strong class="caja-etiqueta-codigo">${esc(caja.codigo)}</strong><span>Caja ${formatNumber(caja.numero_caja)} de ${formatNumber(total)}</span></header>
    <div class="caja-etiqueta-cuerpo">
      <img class="caja-etiqueta-qr" src="/api/cajas/${encodeURIComponent(caja.codigo)}/qr.svg" alt="QR de la caja ${esc(caja.codigo)}" width="120" height="120">
      <dl><div><dt>Lote</dt><dd>${esc(recepcion.codigo_lote)}${recepcion.tipo_lote === 'REP' ? ' (reposición)' : ''}</dd></div>
        <div><dt>Orden</dt><dd>${esc(recepcion.codigo_orden)}</dd></div>
        <div><dt>Proveedor</dt><dd>${esc(recepcion.proveedor)}</dd></div>
        <div><dt>Fecha</dt><dd>${esc(fechaHora(recepcion.fecha_recepcion))}</dd></div></dl>
    </div>
    <ul class="caja-etiqueta-contenido">${contenido}</ul>
    ${caja.observaciones ? `<p class="caja-etiqueta-nota">${esc(caja.observaciones)}</p>` : ''}
    <p class="caja-etiqueta-url">${esc(caja.url || '')}</p>
  </article>`;
}

export async function init() {
  const raiz = document.getElementById('cajasEtiquetasModulo');
  const estado = raiz.querySelector('[data-estado]');
  const advertencia = raiz.querySelector('[data-advertencia]');
  const hoja = raiz.querySelector('[data-hoja]');
  const imprimir = raiz.querySelector('[data-imprimir]');
  const error = (texto) => { estado.textContent = texto; estado.classList.add('distribucion-error'); estado.setAttribute('role', 'alert'); hoja.hidden = true; };

  const params = parametrosEtiquetas();
  if (!params) { error('El enlace de etiquetas no es válido. Ábrelo desde el detalle de un lote en Recepciones.'); return; }
  raiz.querySelector('[data-volver]').href = `#/recepciones/entradas?orden=${params.orden}`;
  try {
    const { data: recepcion } = await http(`/api/recepciones/ordenes/${params.orden}/recepciones/${params.recepcion}`);
    const cajas = (recepcion.cajas || []).filter(caja => !params.caja || caja.codigo === params.caja);
    if (!cajas.length) { error(params.caja ? 'La caja indicada no pertenece a este lote.' : 'Este lote se registró sin cajas: no hay etiquetas que imprimir.'); return; }
    hoja.innerHTML = cajas.map(caja => etiquetaHtml(caja, recepcion)).join('');
    const aviso = advertenciaOrigen(cajas[0].url);
    advertencia.textContent = aviso;
    advertencia.hidden = !aviso;
    estado.textContent = `${recepcion.codigo_lote} · ${formatNumber(cajas.length)} ${cajas.length === 1 ? 'etiqueta' : 'etiquetas'}${recepcion.estado !== 'Confirmada' ? ` · Lote ${recepcion.estado.toLowerCase()}` : ''}`;
    hoja.hidden = false;
    // Se imprime cuando los QR terminaron de cargar; si alguno falla, se avisa en lugar de imprimir una etiqueta sin QR.
    const resultados = await Promise.allSettled([...hoja.querySelectorAll('img')].map(img => img.decode()));
    if (resultados.some(r => r.status === 'rejected') || !cajas[0].url) {
      advertencia.textContent = `${aviso ? `${aviso} ` : ''}Algunos QR no se pudieron generar; no imprimas estas etiquetas hasta resolverlo.`;
      advertencia.hidden = false;
      return;
    }
    imprimir.disabled = false;
    imprimir.addEventListener('click', () => window.print());
  } catch (e) {
    error(e?.status === 403 ? 'Acceso denegado: no tienes permiso para consultar recepciones.' : e?.message || 'No se pudieron cargar las etiquetas.');
  }
}
