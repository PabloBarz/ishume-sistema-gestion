import { http, formatNumber } from '../utils.js';
import { esc } from './ordenesCompraUi.js';
import { fechaCorta, fechaHora } from './distribucion.js';
import { rutaEmbalajeContrato } from '../shared/embalajeCalculos.js';

// Etiquetas imprimibles (A4, dos por fila) de las cajas CR- de un lote y de las cajas CD- activas de un contrato.
// Cada etiqueta lleva el código, el QR (que solo contiene la URL pública /cajas/CODIGO), la URL legible y
// los datos de su origen. Los códigos ya existen: imprimir o reimprimir no crea ni cambia nada.

const idValido = valor => /^\d+$/.test(String(valor || '')) && Number(valor) > 0;
export const NOTA_CONTENIDO_VARIABLE = 'Contenido sujeto a cambios hasta confirmar el despacho.';

const contenidosCaja = caja => {
  const agrupados = new Map();
  for (const item of caja.contenidos || []) {
    const clave = `${item.id_modelo ?? item.modelo}:${item.presentacion || ''}`;
    const grupo = agrupados.get(clave) || { ...item, cantidad_recibida:0,cantidad_conforme:0,cantidad_danada:0,cantidad_incorrecta:0,cantidad:0 };
    for (const campo of ['cantidad_recibida','cantidad_conforme','cantidad_danada','cantidad_incorrecta','cantidad']) grupo[campo] += Number(item[campo] || 0);
    agrupados.set(clave,grupo);
  }
  return [...agrupados.values()];
};

// CR-: { orden, recepcion, caja }. CD-: { contrato, caja }. null si el enlace no es válido.
export function parametrosEtiquetas(hash = globalThis.location?.hash || '') {
  const params = new URLSearchParams(String(hash).split('?')[1] || '');
  const orden = params.get('orden'), solicitud = params.get('solicitud'), recepcion = params.get('recepcion'), caja = params.get('caja'), contrato = params.get('contrato');
  if (contrato != null && orden == null && recepcion == null) {
    return idValido(contrato) ? { contrato: Number(contrato), caja: caja || null } : null;
  }
  if (!idValido(recepcion) || (!idValido(orden) && !idValido(solicitud))) return null;
  return { orden: idValido(orden) ? Number(orden) : null, solicitud: idValido(solicitud) ? Number(solicitud) : null,
    recepcion: Number(recepcion), caja: caja || null };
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
  const contenido = contenidosCaja(caja).map(c => `<li><span>${esc(c.modelo)}${c.presentacion ? ` · ${esc(c.presentacion)}` : ''}</span><strong>${formatNumber(c.cantidad_recibida)}</strong>${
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

const imagenQr = codigo => `<img class="caja-etiqueta-qr" src="/api/cajas/${encodeURIComponent(codigo)}/qr.svg" alt="QR de la caja ${esc(codigo)}" width="120" height="120">`;

// Etiqueta de una caja de despacho CD- activa. Mientras no se confirme el despacho, avisa que el contenido puede cambiar.
export function etiquetaDespachoHtml(caja, embalaje) {
  const despacho = embalaje.despacho?.estado === 'Confirmado' ? embalaje.despacho : null;
  const contenido = caja.contenidos.map(c => `<li><span>${esc(c.modelo)}${c.presentacion ? ` · ${esc(c.presentacion)}` : ''}</span><strong>${formatNumber(c.cantidad)}</strong></li>`).join('');
  return `<article class="caja-etiqueta" aria-label="Etiqueta ${esc(caja.codigo)}">
    <header><strong class="caja-etiqueta-codigo">${esc(caja.codigo)}</strong><span>Caja ${formatNumber(caja.numero_caja)}</span></header>
    <div class="caja-etiqueta-cuerpo">
      ${imagenQr(caja.codigo)}
      <dl><div><dt>Colegio</dt><dd>${esc(embalaje.colegio || '—')}</dd></div>
        <div><dt>Contrato</dt><dd>${esc(embalaje.id_contrato_api ? `Contrato ${embalaje.id_contrato_api}` : 'Contrato manual')}</dd></div>
        <div><dt>Despacho</dt><dd>${esc(embalaje.codigo_despacho)}${despacho ? '' : ' (pendiente)'}</dd></div>
        <div><dt>Entrega</dt><dd>${esc(embalaje.fecha_entrega ? fechaCorta(embalaje.fecha_entrega) : '—')}</dd></div></dl>
    </div>
    <ul class="caja-etiqueta-contenido">${contenido}</ul>
    ${caja.observaciones ? `<p class="caja-etiqueta-nota">${esc(caja.observaciones)}</p>` : ''}
    ${despacho ? '' : `<p class="caja-etiqueta-nota caja-etiqueta-aviso">${esc(NOTA_CONTENIDO_VARIABLE)}</p>`}
    <p class="caja-etiqueta-url">${esc(caja.url || '')}</p>
  </article>`;
}

// Cajas CD- imprimibles: solo activas. Pedir una anulada o ajena se informa en lugar de imprimirla.
export function cajasDespachoImprimibles(embalaje, codigo = null) {
  const cajas = embalaje.cajas || [];
  if (codigo) {
    const caja = cajas.find(c => c.codigo === codigo);
    if (!caja) return { error: 'La caja indicada no pertenece a este contrato.' };
    if (caja.estado !== 'Activa') return { error: `La caja ${caja.codigo} está anulada: no se imprime su etiqueta. Retira la etiqueta anterior si existe.` };
    return { cajas: [caja] };
  }
  const activas = cajas.filter(c => c.estado === 'Activa');
  return activas.length ? { cajas: activas } : { error: 'El contrato no tiene cajas activas: no hay etiquetas que imprimir.' };
}

export async function init() {
  const raiz = document.getElementById('cajasEtiquetasModulo');
  const estado = raiz.querySelector('[data-estado]');
  const advertencia = raiz.querySelector('[data-advertencia]');
  const hoja = raiz.querySelector('[data-hoja]');
  const imprimir = raiz.querySelector('[data-imprimir]');
  const error = (texto) => { estado.textContent = texto; estado.classList.add('distribucion-error'); estado.setAttribute('role', 'alert'); hoja.hidden = true; };

  const nota = raiz.querySelector('[data-nota]');

  const params = parametrosEtiquetas();
  if (!params) { error('El enlace de etiquetas no es válido. Ábrelo desde el detalle de un lote en Recepciones o de un contrato en Embalaje.'); return; }
  const despacho = params.contrato != null;
  raiz.querySelector('[data-volver]').href = despacho ? rutaEmbalajeContrato(params.contrato)
    : params.solicitud ? `#/recepciones/entradas?solicitud=${params.solicitud}` : `#/recepciones/entradas?orden=${params.orden}`;
  try {
    let cajas;
    if (despacho) {
      const { data: embalaje } = await http(`/api/embalajes/contratos/${params.contrato}`);
      const imprimibles = cajasDespachoImprimibles(embalaje, params.caja);
      if (imprimibles.error) { error(imprimibles.error); return; }
      cajas = imprimibles.cajas;
      hoja.innerHTML = cajas.map(caja => etiquetaDespachoHtml(caja, embalaje)).join('');
      estado.textContent = `${embalaje.colegio || 'Contrato'} · ${embalaje.codigo_despacho} · ${formatNumber(cajas.length)} ${cajas.length === 1 ? 'etiqueta' : 'etiquetas'}`;
      if (nota && embalaje.despacho?.estado !== 'Confirmado') {
        nota.textContent = `El despacho aún no está confirmado: ${NOTA_CONTENIDO_VARIABLE.toLowerCase()} Si cambias una caja, reimprime su etiqueta; conserva el mismo código.`;
        nota.hidden = false;
      }
    } else {
      const endpoint = params.solicitud
        ? `/api/recepciones/solicitudes/${params.solicitud}/recepciones/${params.recepcion}`
        : `/api/recepciones/ordenes/${params.orden}/recepciones/${params.recepcion}`;
      const { data: recepcion } = await http(endpoint);
      cajas = (recepcion.cajas || []).filter(caja => !params.caja || caja.codigo === params.caja);
      if (!cajas.length) { error(params.caja ? 'La caja indicada no pertenece a este lote.' : 'Este lote se registró sin cajas: no hay etiquetas que imprimir.'); return; }
      hoja.innerHTML = cajas.map(caja => etiquetaHtml(caja, recepcion)).join('');
      estado.textContent = `${recepcion.codigo_lote} · ${formatNumber(cajas.length)} ${cajas.length === 1 ? 'etiqueta' : 'etiquetas'}${recepcion.estado !== 'Confirmada' ? ` · Lote ${recepcion.estado.toLowerCase()}` : ''}`;
    }
    const aviso = advertenciaOrigen(cajas[0].url);
    advertencia.textContent = aviso;
    advertencia.hidden = !aviso;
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
    error(e?.status === 403 ? `Acceso denegado: no tienes permiso para consultar ${despacho ? 'el embalaje' : 'recepciones'}.` : e?.message || 'No se pudieron cargar las etiquetas.');
  }
}
