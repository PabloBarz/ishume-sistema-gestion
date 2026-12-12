import { http, formatNumber } from '../utils.js';
import { clearAuthContext } from '../auth.js';
import { esc } from './ordenesCompraUi.js';
import { etiquetar, fechaHora, tabla } from './distribucion.js';
import { ETIQUETAS_TIPO_CAJA, analizarCodigoCaja } from '../shared/cajasCalculos.js';
import { guardarRutaPendiente } from '../shared/rutaPendiente.js';

// Consulta de una caja (CR- recepción, CD- despacho) abierta desde su QR. Solo lectura:
// cada apertura o «Actualizar» consulta la base; no hay formularios ni acciones de escritura.
// La autenticación y el permiso los valida el backend; aquí solo se presentan sus respuestas.

const API = '/api/cajas';
const CLASE_TONO = Object.freeze({
  neutral: 'badge-neutral', info: 'badge-info', success: 'badge-success', warning: 'badge-warning', danger: 'badge-danger',
});
const ICONO_TIPO = Object.freeze({ recepcion: 'bi-box-arrow-in-down', despacho: 'bi-truck' });

export function codigoDesdeHash(hash = globalThis.location?.hash || '') {
  const params = new URLSearchParams(String(hash).split('?')[1] || '');
  return analizarCodigoCaja(params.get('codigo') || '');
}

function tonoColumna(texto = '', titulo = '') {
  const nombre = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const seccion = titulo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/incidencia/.test(seccion) && /unidad|repuesta/.test(nombre)) return 'danger';
  if (/danad|incorrect|incidencia|anulad|cancelad/.test(nombre)) return 'danger';
  if (/pendiente|por confirmar/.test(nombre)) return 'warning';
  if (/conforme|recibid|repuest|embalad|despachad|confirmad/.test(nombre)) return 'success';
  if (/a despachar|destino|contrato|colegio|lote|llegaron|unidades/.test(nombre)) return 'info';
  return '';
}

function tonoEvento(evento = '') {
  const nombre = evento.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/incidencia|anulad|cancelad|incorrect|danad/.test(nombre)) return 'danger';
  if (/pendiente|borrador|espera/.test(nombre)) return 'warning';
  return 'success';
}

const celda = (valor, columna, titulo) => {
  const numerica = Boolean(columna?.numerica);
  const tono = numerica ? tonoColumna(columna.texto, titulo) : '';
  const contenido = esc(typeof valor === 'number' ? formatNumber(valor) : valor);
  return `<td${numerica ? ' class="num"' : ''}>${numerica
    ? `<span class="caja-valor-num${tono ? ` caja-valor-num--${tono}` : ''}">${contenido}</span>` : contenido}</td>`;
};

function claseSeccion(titulo = '') {
  const nombre = titulo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/contenido/.test(nombre)) return 'caja-seccion--contenido';
  if (/incidencia/.test(nombre)) return 'caja-seccion--incidencias';
  if (/distribucion/.test(nombre)) return 'caja-seccion--distribucion';
  if (/embalaje/.test(nombre)) return 'caja-seccion--embalaje';
  return '';
}

function seccionHtml(seccion, indice) {
  const id = `cajaSeccion${indice}`;
  const filas = seccion.filas.length
    ? seccion.filas.map(fila => `<tr>${fila.map((valor, i) => celda(valor, seccion.columnas[i], seccion.titulo)).join('')}</tr>`).join('')
    : `<tr><td colspan="${Math.max(1, seccion.columnas.length)}" class="cell-secondary">Sin registros.</td></tr>`;
  return `<section class="card-panel caja-seccion ${claseSeccion(seccion.titulo)}" aria-labelledby="${id}"><div class="panel-header"><h3 class="panel-title" id="${id}">${esc(seccion.titulo)}</h3></div>
    ${seccion.nota ? `<p class="distribucion-nota distribucion-vacio-panel">${esc(seccion.nota)}</p>` : ''}
    <div class="table-scroll">${tabla(seccion.columnas.map(col => [esc(col.texto), col.numerica]), filas, 'distribucion-tabla-apilable')}</div></section>`;
}

function historialHtml(historial) {
  if (!historial.length) return '<p class="distribucion-nota distribucion-vacio-panel">Aún no hay acontecimientos registrados para esta caja.</p>';
  return `<ol class="caja-historial">${historial.map(evento => `<li class="caja-historial-paso caja-historial-paso--${tonoEvento(evento.evento)}">
    <span class="caja-historial-marca" aria-hidden="true"><i class="bi bi-clock-history"></i></span>
    <div class="caja-historial-contenido"><div class="caja-historial-cabecera"><h4>${esc(evento.evento)}</h4><span class="cell-secondary">${esc(evento.fecha ? fechaHora(evento.fecha) : '')}</span></div>
    ${evento.detalle ? `<p class="caja-historial-texto">${esc(evento.detalle)}</p>` : ''}</div></li>`).join('')}</ol>`;
}

// Ficha completa de la caja. Todo texto recibido se escapa: la vista nunca interpreta HTML del servidor.
export function fichaHtml(caja) {
  const tipo = ETIQUETAS_TIPO_CAJA[caja.tipo] || 'Caja';
  const sinIncidencias = caja.tipo === 'recepcion' && !caja.secciones.some(seccion => /incidencia/i.test(seccion.titulo));
  const resumen = caja.resumen.length
    ? `<dl class="distribucion-ficha">${caja.resumen.map(item => `<div><dt>${esc(item.etiqueta)}</dt><dd>${esc(item.valor || '—')}</dd></div>`).join('')}</dl>`
    : '<p class="distribucion-nota">Sin datos adicionales.</p>';
  const qr = caja.url
    ? `<img class="caja-qr" data-qr src="${API}/${encodeURIComponent(caja.codigo)}/qr.svg" alt="QR de la caja ${esc(caja.codigo)}" width="160" height="160">
       <p class="caja-url"><span class="cell-secondary">Dirección del QR</span><br><code>${esc(caja.url)}</code></p>`
    : '<p class="distribucion-nota">La URL pública de la aplicación (APP_PUBLIC_URL) no está configurada correctamente; el QR no está disponible.</p>';
  return `<header class="distribucion-encabezado"><div>
      <p class="caja-tipo"><i class="bi ${ICONO_TIPO[caja.tipo] || 'bi-box'}" aria-hidden="true"></i> ${esc(tipo)}</p>
      <h2><span>${esc(caja.codigo)}</span> <span class="badge ${CLASE_TONO[caja.estado.tono] || 'badge-neutral'}">${esc(caja.estado.texto)}</span></h2>
      ${caja.titulo ? `<p>${esc(caja.titulo)}${caja.subtitulo ? ` · ${esc(caja.subtitulo)}` : ''}</p>` : ''}
    </div><button class="btn-secondary-action" type="button" data-actualizar><i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Actualizar</button></header>
    ${caja.aviso ? `<p class="distribucion-error caja-aviso" role="alert"><i class="bi bi-exclamation-octagon" aria-hidden="true"></i> ${esc(caja.aviso)}</p>` : ''}
    ${sinIncidencias ? '<p class="caja-incidencias-ok"><i class="bi bi-check-circle" aria-hidden="true"></i> Sin incidencias</p>' : ''}
    <section class="card-panel" aria-labelledby="cajaDatosTitulo"><div class="panel-header"><h3 class="panel-title" id="cajaDatosTitulo">Datos de la caja</h3></div>
      <div class="distribucion-vacio-panel">${resumen}</div></section>
    ${caja.secciones.map(seccionHtml).join('')}
    <section class="card-panel" aria-labelledby="cajaHistorialTitulo"><div class="panel-header"><h3 class="panel-title" id="cajaHistorialTitulo">Historial</h3></div>${historialHtml(caja.historial)}</section>
    <section class="card-panel" aria-labelledby="cajaQrTitulo"><div class="panel-header"><h3 class="panel-title" id="cajaQrTitulo">Identificación</h3></div>
      <div class="caja-identificacion distribucion-vacio-panel">${qr}</div></section>
    <p class="distribucion-nota">Consulta de solo lectura. Información actualizada al ${esc(fechaHora(caja.consultado_en))}.</p>`;
}

// Mensaje para cada respuesta de error del backend.
export function mensajeError(error) {
  if (error?.status === 403) return 'Acceso denegado: no tienes permiso para consultar cajas.';
  if (error?.status === 404) return 'Caja no encontrada. Verifica que el código del QR sea correcto.';
  return error?.message || 'No se pudo consultar la caja. Intenta nuevamente.';
}

export async function init() {
  const raiz = document.getElementById('cajaModulo');
  const estado = raiz.querySelector('[data-estado]');
  const contenido = raiz.querySelector('[data-contenido]');
  const mostrarMensaje = (texto, error = false) => {
    contenido.hidden = true;
    estado.hidden = false;
    estado.textContent = texto;
    estado.classList.toggle('distribucion-error', error);
    estado.setAttribute('role', error ? 'alert' : 'status');
  };

  const codigo = codigoDesdeHash();
  if (!codigo) {
    mostrarMensaje('El código de caja no es válido. Escanea nuevamente el QR o revisa el enlace.', true);
    return;
  }

  async function cargar() {
    mostrarMensaje(`Consultando la caja ${codigo.codigo}…`);
    try {
      const { data } = await http(`${API}/${encodeURIComponent(codigo.codigo)}`);
      contenido.innerHTML = fichaHtml(data);
      etiquetar(contenido);
      contenido.querySelector('[data-actualizar]').addEventListener('click', () => { void cargar(); });
      contenido.querySelector('[data-qr]')?.addEventListener('error', (event) => {
        event.currentTarget.replaceWith(Object.assign(document.createElement('p'), {
          className: 'distribucion-nota', textContent: 'No se pudo generar el QR de esta caja.',
        }));
      });
      estado.hidden = true;
      contenido.hidden = false;
    } catch (error) {
      // Sesión vencida con la pestaña abierta: se inicia sesión y se vuelve a esta misma caja.
      if (error.status === 401) {
        clearAuthContext();
        guardarRutaPendiente(location.hash);
        location.hash = '#/login';
        return;
      }
      mostrarMensaje(mensajeError(error), true);
    }
  }

  await cargar();
}
