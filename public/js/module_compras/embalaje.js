import { http, formatNumber, showToast, setError, clearErrors } from '../utils.js';
import { createCajasEditor } from '../components/cajasEditor.js';
import { esc } from './ordenesCompraUi.js';
import { fechaCorta, fechaHora } from './distribucion.js';
import { generarClaveOperacion } from './preparacion.js';
import { MAX_MOTIVO_ANULACION } from '../shared/embalajeCalculos.js';
import { rutaConsultaCaja, rutaEtiquetasContrato } from '../shared/cajasCalculos.js';

// Embalaje: cajas de despacho CD- por contrato con las unidades ya preparadas.
// La pantalla de trabajo es «Preparación y embalaje» (preparacionEmbalaje.js); aquí quedan las reglas de la
// interfaz de Embalaje y sus operaciones (crear, editar y anular cajas), que usan el modal compartido
// (#inventoryModal). La validación definitiva (preparado, pertenencia, cierre por despacho, cambios
// simultáneos e idempotencia) es del backend. No genera movimientos de Kardex ni modifica Preparación ni Despacho.

const API = '/api/embalajes';
const num = value => formatNumber(Number(value) || 0);
const unidades = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'unidad' : 'unidades'}`;
const cajasTexto = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'caja' : 'cajas'}`;
export const COLOR_EMBALAJE = Object.freeze({
  'Sin unidades preparadas': 'badge-neutral', 'Sin embalar': 'badge-neutral', 'En embalaje': 'badge-warning',
  'Embalaje completo': 'badge-success', Despachado: 'badge-success', 'Despachado con embalaje incompleto': 'badge-danger',
});
export const badgeEmbalaje = estado => `<span class="badge ${COLOR_EMBALAJE[estado] || 'badge-neutral'}">${esc(estado)}</span>`;
export const contratoSubtitulo = c => `${c.id_contrato_api ? `Contrato ${c.id_contrato_api}` : 'Contrato manual'}${c.fecha_entrega ? ` · Entrega ${fechaCorta(c.fecha_entrega)}` : ''}`;

// Modelos disponibles para cajas nuevas: con unidades preparadas; máximo = pendiente de embalar.
export function modelosParaNuevas(contrato) {
  return (contrato?.modelos || []).filter(m => m.cantidad_a_despachar > 0).map(m => ({
    clave: m.id_modelo, nombre: m.modelo, detalle: [m.presentacion, `pendiente ${num(m.cantidad_pendiente)}`].filter(Boolean).join(' · '),
    maximo: m.cantidad_pendiente,
  }));
}

// Modelos para editar una caja: el máximo de cada modelo suma lo pendiente y lo que ya tiene esta caja.
export function modelosParaEdicion(contrato, caja) {
  const propios = new Map((caja?.contenidos || []).map(c => [Number(c.id_modelo), Number(c.cantidad)]));
  return (contrato?.modelos || []).filter(m => m.cantidad_a_despachar > 0 || propios.has(m.id_modelo)).map(m => ({
    clave: m.id_modelo, nombre: m.modelo, detalle: m.presentacion || '', maximo: m.cantidad_pendiente + (propios.get(m.id_modelo) || 0),
  }));
}

// «Una caja por modelo pendiente»: Map id_modelo → unidades pendientes de embalar.
export const pendientesPorModelo = contrato => new Map((contrato?.modelos || [])
  .filter(m => m.cantidad_pendiente > 0).map(m => [m.id_modelo, m.cantidad_pendiente]));

// Lo que el usuario vio de una caja: se envía como «anterior» para no sobrescribir cambios de otro operador.
export const contenidoDeCaja = caja => ({ observaciones: caja.observaciones || null,
  contenidos: caja.contenidos.map(c => ({ id_modelo: c.id_modelo, cantidad: c.cantidad })) });

// Cuerpo del POST: una clave de operación por caja. Reenviar el mismo cuerpo tras un error de red no duplica cajas.
export function construirPayloadCreacion(cajas, generar = generarClaveOperacion) {
  return { cajas: cajas.map(caja => ({ clave_operacion: generar(), ...caja })) };
}

// editable: con embalaje.gestionar y el contrato sin despacho. duplicable: además queda algo por embalar.
export function cajaHtml(caja, { idContrato, editable = false, duplicable = false } = {}) {
  const anulada = caja.estado !== 'Activa';
  const meta = [`${unidades(caja.cantidad_total)}`, caja.responsable ? `Registrada por ${caja.responsable}` : '', caja.fecha_registro ? fechaHora(caja.fecha_registro) : '',
    caja.fecha_actualizacion ? `Última modificación ${fechaHora(caja.fecha_actualizacion)}` : ''].filter(Boolean).join(' · ');
  return `<article class="embalaje-caja${anulada ? ' is-anulada' : ''}" data-codigo="${esc(caja.codigo)}" aria-label="Caja ${esc(caja.codigo)}">
    <header><a href="${rutaConsultaCaja(caja.codigo)}" title="Consultar la caja como desde su QR">${esc(caja.codigo)}</a>
      <span class="badge ${anulada ? 'badge-danger' : 'badge-info'}">${anulada ? 'Anulada' : `Caja ${num(caja.numero_caja)}`}</span></header>
    <ul>${caja.contenidos.map(c => `<li>${esc(c.modelo)}${c.presentacion ? ` · ${esc(c.presentacion)}` : ''}: <strong>${num(c.cantidad)}</strong></li>`).join('')}</ul>
    <p class="embalaje-caja-meta">${esc(meta)}</p>
    ${caja.observaciones ? `<p class="embalaje-caja-meta">Observación: ${esc(caja.observaciones)}</p>` : ''}
    ${anulada ? `<p class="embalaje-caja-meta">Caja ${num(caja.numero_caja)} anulada${caja.responsable_anulacion ? ` por ${esc(caja.responsable_anulacion)}` : ''}${caja.fecha_anulacion ? ` el ${esc(fechaHora(caja.fecha_anulacion))}` : ''}. Motivo: ${esc(caja.motivo_anulacion || '—')}</p>`
    : `<div class="embalaje-caja-acciones"><button class="btn-secondary-action" type="button" data-ver-qr="${esc(caja.codigo)}"><i class="bi bi-qr-code" aria-hidden="true"></i> QR</button>
      <a class="btn-secondary-action" href="${rutaEtiquetasContrato(idContrato, caja.codigo)}"><i class="bi bi-printer" aria-hidden="true"></i> Etiqueta</a>
      ${editable ? `<button class="btn-secondary-action" type="button" data-editar-caja="${esc(caja.codigo)}" data-requires-permission="embalaje.gestionar"><i class="bi bi-pencil" aria-hidden="true"></i> Editar</button>
      ${duplicable ? `<button class="btn-secondary-action" type="button" data-duplicar-caja="${esc(caja.codigo)}" data-requires-permission="embalaje.gestionar" title="Copia su contenido como una caja nueva sin guardar"><i class="bi bi-copy" aria-hidden="true"></i> Duplicar</button>` : ''}
      <button class="btn-cancel" type="button" data-anular-caja="${esc(caja.codigo)}" data-requires-permission="embalaje.gestionar"><i class="bi bi-x-circle" aria-hidden="true"></i> Anular</button>` : ''}</div>`}
  </article>`;
}

export function notaEmbalaje(c) {
  if (c.cerrado) {
    const fecha = c.despacho?.fecha_despacho ? ` el ${fechaHora(c.despacho.fecha_despacho)}` : '';
    return `Embalaje cerrado por el despacho ${c.codigo_despacho}${c.despacho?.estado === 'Confirmado' ? ` confirmado${fecha}` : ''}: las cajas ya no se pueden crear, editar ni anular.`;
  }
  if (!c.cantidad_a_despachar) return 'Aún no hay unidades preparadas: registra avances de preparación para poder embalarlas.';
  if (c.estado === 'Embalaje completo') return 'Embalaje completo: las cajas activas coinciden con lo que se despachará. El contenido puede cambiar hasta confirmar el despacho.';
  return `Faltan embalar ${unidades(c.cantidad_pendiente)} preparadas. El contenido de las cajas puede cambiar hasta confirmar el despacho; la confirmación del despacho no se bloquea si el embalaje está incompleto.`;
}

// ── Operaciones de escritura (las usa la pantalla «Preparación y embalaje») ──
// Mismos endpoints, cuerpos, claves de operación y respuestas que antes de unificar las pantallas.

// Respuesta común de las escrituras. Devuelve 'ok', 'conflicto' (409: se actualiza la vista), 'rechazo' (otro error
// del servidor: no se guardó nada) o 'red' (sin respuesta: se conserva el cuerpo para reenviarlo sin duplicar).
export async function enviarEmbalaje({ url, metodo, cuerpo, alExito, recargar }) {
  try {
    const { data } = await http(url, metodo, cuerpo);
    showToast(data?.mensaje || 'Cambios guardados.', data?.repetida ? 'info' : 'success');
    await alExito();
    return 'ok';
  } catch (error) {
    if (error.status) {
      showToast(error.message || 'No se pudo guardar el embalaje.', 'error');
      if (error.status === 409) { await recargar(); return 'conflicto'; }
      return 'rechazo';
    }
    showToast(`${error.message} Vuelve a intentarlo: la operación no se duplicará.`, 'error');
    return 'red';
  }
}

// Registro de las cajas nuevas que se arman en el editor (POST .../cajas, una clave por caja).
// Tras un error de red conserva el mismo cuerpo (mismas claves): reenviarlo no duplica cajas.
// obtenerContrato(): detalle de Embalaje vigente; alCambiar(): actualiza el botón «Guardar cajas».
export function createRegistroCajas({ modal, editor, obtenerContrato, recargar, alCambiar = () => {} }) {
  let payloadNuevas = null;
  let enviando = false;
  return {
    invalidar() { payloadNuevas = null; },
    get enviando() { return enviando; },
    async guardar() {
      const contrato = obtenerContrato();
      if (enviando || !contrato || contrato.cerrado) return;
      const validacion = editor.validar();
      if (!validacion.ok) { showToast(validacion.mensaje, 'error'); return; }
      const payload = payloadNuevas || construirPayloadCreacion(editor.payload());
      const total = payload.cajas.reduce((s, caja) => s + caja.contenidos.reduce((t, x) => t + x.cantidad, 0), 0);
      const confirmado = await modal.confirm({
        title: 'Registrar cajas de despacho', subtitle: `${contrato.colegio || ''} · ${contratoSubtitulo(contrato)}`,
        message: [`Se registrarán ${cajasTexto(payload.cajas.length)} con ${unidades(total)}:`, ...editor.resumenTexto().map(t => `• ${t}`), '',
          'Cada caja recibirá un código CD- y su QR. Podrás editarlas o anularlas hasta confirmar el despacho.',
          'Embalar no genera movimientos de Kardex.'].join('\n'),
        confirmLabel: 'Registrar cajas', cancelLabel: 'Volver',
      });
      if (!confirmado) return;
      enviando = true;
      alCambiar();
      payloadNuevas = payload;
      const resultado = await enviarEmbalaje({ url: `${API}/contratos/${contrato.id_contrato}/cajas`, metodo: 'POST', cuerpo: payload, recargar,
        alExito: async () => { editor.limpiar(); payloadNuevas = null; await recargar(); } });
      if (resultado === 'conflicto' || resultado === 'rechazo') payloadNuevas = null;
      enviando = false;
      alCambiar();
    },
  };
}

// Editar el contenido de una caja activa (PUT): el código y el número no cambian. Envía lo que el usuario vio
// («anterior») para no sobrescribir cambios de otro operador.
export function abrirEdicionCaja({ modal, contrato, caja, recargar }) {
  const cuerpo = document.createElement('div');
  cuerpo.className = 'caja-editor';
  const contenedor = document.createElement('div');
  cuerpo.append(contenedor);
  let pendiente = null;
  let guardando = false;
  const editorCaja = createCajasEditor(contenedor, { modo: 'despacho', unaSola: true,
    titulo: () => `${caja.codigo} · Caja ${caja.numero_caja}`, onChange: () => { pendiente = null; } });
  editorCaja.setModelos(modelosParaEdicion(contrato, caja));
  editorCaja.cargar([contenidoDeCaja(caja)]);
  const nota = document.createElement('p');
  nota.className = 'cell-secondary';
  nota.textContent = 'El código y el número de la caja no cambian: si cambias el contenido, reimprime su etiqueta.';
  cuerpo.append(nota);
  const cancelar = modal.createButton('Cancelar', 'btn-cancel', () => modal.close());
  const guardar = modal.createButton('Guardar cambios', 'btn-primary-action', async () => {
    if (guardando) return;
    const validacion = editorCaja.validar();
    if (!validacion.ok) { showToast(validacion.mensaje, 'error'); return; }
    const cuerpoPut = pendiente || { anterior: contenidoDeCaja(caja), nuevo: editorCaja.payload()[0] };
    guardando = true; guardar.disabled = true; pendiente = cuerpoPut;
    const resultado = await enviarEmbalaje({ url: `${API}/contratos/${contrato.id_contrato}/cajas/${encodeURIComponent(caja.codigo)}`, metodo: 'PUT',
      cuerpo: cuerpoPut, recargar, alExito: async () => { modal.close(); await recargar(); } });
    if (resultado === 'conflicto' || resultado === 'rechazo') pendiente = null;
    if (resultado === 'conflicto') modal.close();
    guardando = false; guardar.disabled = false;
  });
  guardar.dataset.requiresPermission = 'embalaje.gestionar';
  modal.open(`Editar caja ${caja.codigo}`, `${contrato.colegio || ''} · Caja ${caja.numero_caja}`, cuerpo, [cancelar, guardar]);
}

// Anulación lógica (PATCH .../anulacion): la caja conserva código, número y contenido, y deja de contar como embalada.
export function abrirAnulacionCaja({ modal, contrato, caja, recargar }) {
  const cuerpo = document.createElement('div');
  cuerpo.innerHTML = `<p>La caja <strong>${esc(caja.codigo)}</strong> (caja ${num(caja.numero_caja)}) dejará de contar como embalada. Conservará su código y su contenido, y su QR mostrará «Caja anulada». La anulación no se puede revertir: para volver a embalar estas unidades, registra una caja nueva.</p>
    <ul>${caja.contenidos.map(c => `<li>${esc(c.modelo)}: ${num(c.cantidad)}</li>`).join('')}</ul>
    <label class="form-label-custom" for="embalajeMotivo">Motivo de la anulación (obligatorio)</label>
    <textarea class="input-custom embalaje-motivo" id="embalajeMotivo" maxlength="${MAX_MOTIVO_ANULACION}" required></textarea>
    <small class="field-error" id="err-embalajeMotivo" role="alert"></small>`;
  const motivo = cuerpo.querySelector('#embalajeMotivo');
  let pendiente = null;
  let guardando = false;
  motivo.addEventListener('input', () => { pendiente = null; clearErrors(['embalajeMotivo']); });
  const cancelar = modal.createButton('Cancelar', 'btn-cancel', () => modal.close());
  const anular = modal.createButton('Anular caja', 'btn-danger-action', async () => {
    if (guardando) return;
    const texto = motivo.value.trim();
    if (!texto) { setError('embalajeMotivo', 'err-embalajeMotivo', 'Indica el motivo de la anulación.'); return; }
    if (texto.length > MAX_MOTIVO_ANULACION) { setError('embalajeMotivo', 'err-embalajeMotivo', `Máximo ${MAX_MOTIVO_ANULACION} caracteres.`); return; }
    const cuerpoPatch = pendiente || { motivo: texto, anterior: contenidoDeCaja(caja) };
    guardando = true; anular.disabled = true; pendiente = cuerpoPatch;
    const resultado = await enviarEmbalaje({ url: `${API}/contratos/${contrato.id_contrato}/cajas/${encodeURIComponent(caja.codigo)}/anulacion`, metodo: 'PATCH',
      cuerpo: cuerpoPatch, recargar, alExito: async () => { modal.close(); await recargar(); } });
    if (resultado === 'conflicto' || resultado === 'rechazo') pendiente = null;
    if (resultado === 'conflicto') modal.close();
    guardando = false; anular.disabled = false;
  });
  anular.dataset.requiresPermission = 'embalaje.gestionar';
  modal.open(`Anular caja ${caja.codigo}`, `${contrato.colegio || ''} · ${contratoSubtitulo(contrato)}`, cuerpo, [cancelar, anular]);
  motivo.focus();
}

// QR de una caja activa: la misma imagen que la etiqueta (/api/cajas/:codigo/qr.svg, solo la URL pública)
// y acceso a su consulta y a su etiqueta. No crea ni cambia nada.
export function qrCajaHtml(caja, idContrato) {
  return `<div class="embalaje-qr">
    <img src="/api/cajas/${encodeURIComponent(caja.codigo)}/qr.svg" alt="QR de la caja ${esc(caja.codigo)}" width="180" height="180">
    <p><strong>${esc(caja.codigo)}</strong> · Caja ${num(caja.numero_caja)} · ${esc(unidades(caja.cantidad_total))}</p>
    ${caja.url ? `<p class="cell-secondary embalaje-qr-url">${esc(caja.url)}</p>` : '<p class="cell-secondary">La URL pública (APP_PUBLIC_URL) no está configurada: revisa la etiqueta antes de imprimir.</p>'}
    <div class="embalaje-caja-acciones"><a class="btn-secondary-action" href="${rutaConsultaCaja(caja.codigo)}"><i class="bi bi-search" aria-hidden="true"></i> Consultar caja</a>
      <a class="btn-secondary-action" href="${rutaEtiquetasContrato(idContrato, caja.codigo)}"><i class="bi bi-printer" aria-hidden="true"></i> Imprimir etiqueta</a></div>
  </div>`;
}

export function abrirQrCaja({ modal, contrato, caja }) {
  const cuerpo = document.createElement('div');
  cuerpo.innerHTML = qrCajaHtml(caja, contrato.id_contrato);
  // Al seguir un enlace se cierra el modal: la vista cambia por el router.
  cuerpo.addEventListener('click', (event) => { if (event.target.closest('a')) modal.close(); });
  modal.open(`QR de la caja ${caja.codigo}`, `${contrato.colegio || ''} · ${contratoSubtitulo(contrato)}`, cuerpo,
    [modal.createButton('Cerrar', 'btn-cancel', () => modal.close())]);
}
