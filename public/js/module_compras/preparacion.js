import { http, formatNumber, showToast, setError, clearErrors } from '../utils.js';
import { esc } from './ordenesCompraUi.js';
import { maximoPreparable } from '../shared/preparacionCalculos.js';
import { leerCantidad, fechaCorta, etiquetar, tabla } from './distribucion.js';

// Preparación: avance progresivo del armado por contrato sobre lo ya distribuido (extras incluidas).
// La pantalla de trabajo es «Preparación y embalaje» (preparacionEmbalaje.js); aquí quedan las reglas de la
// interfaz de Preparación y su modal de registro, que usa el modal compartido (#inventoryModal).
// La validación definitiva (cantidades, pertenencia, concurrencia e idempotencia) es del backend.
// No genera movimientos de Kardex: la salida la registra Despacho.

const API = '/api/preparaciones';
const MAX_OBSERVACION = 255;
const num = value => formatNumber(Number(value) || 0);
const unidades = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'unidad' : 'unidades'}`;
export const COLOR_PREPARACION = Object.freeze({
  'Esperando distribución': 'badge-neutral', 'Sin preparar': 'badge-neutral', 'En preparación': 'badge-warning',
  Preparada: 'badge-info', 'Lista para despacho': 'badge-success',
});
export const badgePreparacion = estado => `<span class="badge ${COLOR_PREPARACION[estado] || 'badge-neutral'}">${esc(estado)}</span>`;
export const contratoSubtitulo = c => `${c.id_contrato_api ? `Contrato ${c.id_contrato_api}` : 'Contrato manual'}${c.fecha_entrega ? ` · Entrega ${fechaCorta(c.fecha_entrega)}` : ''}`;

export { leerCantidad };

// Clave de operación (UUID v4) para que un reintento por error de red no duplique el avance.
// crypto.randomUUID solo existe en contextos seguros; getRandomValues también funciona por HTTP en la red local.
export function generarClaveOperacion(cripto = globalThis.crypto) {
  if (typeof cripto?.randomUUID === 'function') return cripto.randomUUID();
  const bytes = cripto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Valida lo digitado por línea: entero, mayor que cero en algún modelo y ≤ pendiente de preparar.
// cantidades: Map id_detalle_contrato → número o null (inválido).
export function validarAvance(lineas, cantidades) {
  const errores = [];
  const items = [];
  for (const linea of lineas) {
    const id = linea.id_detalle_contrato;
    const cantidad = cantidades.has(id) ? cantidades.get(id) : 0;
    if (cantidad === null) { errores.push({ id, mensaje: 'Ingresa un número entero.' }); continue; }
    if (!cantidad) continue;
    const maximo = maximoPreparable(linea);
    if (!maximo) { errores.push({ id, mensaje: 'Este modelo ya tiene preparadas todas sus unidades distribuidas.' }); continue; }
    if (cantidad > maximo) { errores.push({ id, mensaje: `Máximo ${num(maximo)}: lo distribuido pendiente de preparar.` }); continue; }
    items.push({ id_detalle_contrato: id, cantidad });
  }
  return { errores, items, total: items.reduce((suma, item) => suma + item.cantidad, 0) };
}

// Cuerpo del POST: lo preparado que vio el usuario y el total que desea alcanzar por línea.
export function construirPayload(items, lineas, observaciones = null, clave = generarClaveOperacion()) {
  const preparadas = new Map((lineas || []).map(l => [l.id_detalle_contrato, Number(l.cantidad_preparada) || 0]));
  return {
    clave_operacion: clave,
    observaciones: observaciones || null,
    lineas: items.map((item) => {
      const actual = preparadas.get(item.id_detalle_contrato) || 0;
      return { id_detalle_contrato: item.id_detalle_contrato, cantidad_actual: actual, cantidad_objetivo: actual + item.cantidad };
    }),
  };
}

// ── Modal «Registrar avance»: varios modelos del contrato en una sola operación ──
// Lo usa la pantalla «Preparación y embalaje». contrato: detalle de GET /api/preparaciones/contratos/:id.
// alTerminar(): recarga la vista después de registrar o ante un conflicto (409). Registrar un avance de
// preparación no embala unidades: solo las deja disponibles para las cajas.
export function abrirRegistroAvance({ modal, contrato: c, alTerminar }) {
  const lineas = c.lineas.filter(l => l.cantidad_pendiente > 0);
  if (!lineas.length) return;
  const idCampo = idLinea => `prep-${idLinea}`;
  const campos = lineas.map(l => idCampo(l.id_detalle_contrato));
  const cuerpo = document.createElement('div');
  cuerpo.className = 'distribucion-modal';
  cuerpo.innerHTML = `<dl class="distribucion-ficha">${[['Contrato', contratoSubtitulo(c)], ['Distribuido', num(c.cantidad_distribuida)],
    ['Preparado', num(c.cantidad_preparada)], ['Pendiente de preparar', num(c.cantidad_pendiente)]].map(([dt, dd]) => `<div><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('')}</dl>
    <div class="table-scroll">${tabla([['Modelo'], ['Distribuido', 1], ['Preparado', 1], ['Pendiente', 1], ['A preparar']], lineas.map((l) => {
      const id = idCampo(l.id_detalle_contrato);
      return `<tr><td><span class="cell-primary">${esc(l.modelo)}</span><span class="cell-secondary">${l.version_vigente === false ? 'Línea de una versión anterior del contrato · ' : ''}Incluye extras: ${num(l.cantidad_extra)}</span></td>
        <td class="num">${num(l.cantidad_distribuida)}</td><td class="num">${num(l.cantidad_preparada)}</td><td class="num">${num(l.cantidad_pendiente)}</td>
        <td class="distribucion-campo-cantidad"><label class="visually-hidden" for="${id}">Unidades a preparar de ${esc(l.modelo)}</label>
          <input class="input-custom" id="${id}" type="number" inputmode="numeric" min="0" max="${l.cantidad_pendiente}" step="1" placeholder="0" data-linea="${l.id_detalle_contrato}">
          <small class="field-error" id="err-${id}" role="alert"></small></td></tr>`;
    }).join(''), 'distribucion-tabla-modal distribucion-tabla-apilable')}</div>
    ${c.lineas.length > lineas.length ? `<p class="cell-secondary">${num(c.lineas.length - lineas.length)} ${c.lineas.length - lineas.length === 1 ? 'modelo no tiene' : 'modelos no tienen'} unidades distribuidas pendientes de preparar.</p>` : ''}
    <div class="distribucion-observacion"><label class="form-label-custom" for="preparacionObservacion">Observación (opcional)</label>
      <input class="input-custom" id="preparacionObservacion" type="text" maxlength="${MAX_OBSERVACION}" autocomplete="off"><small class="field-error" id="err-preparacionObservacion" role="alert"></small></div>`;
  etiquetar(cuerpo);

  const cantidades = () => new Map([...cuerpo.querySelectorAll('[data-linea]')].map(input => [Number(input.dataset.linea), leerCantidad(input.value)]));
  let payloadPendiente = null; // se conserva tras un error de red para reintentar con la misma clave
  let enviando = false;
  // Error bajo el campo con setError/clearErrors (patrón err-{id} de utils.js); se limpia al corregir.
  const validarCampo = (input) => {
    const idLinea = Number(input.dataset.linea);
    const error = validarAvance(lineas, new Map([[idLinea, leerCantidad(input.value)]])).errores[0];
    if (error) setError(input.id, `err-${input.id}`, error.mensaje); else clearErrors([input.id]);
  };
  cuerpo.addEventListener('input', (event) => {
    payloadPendiente = null;
    if (event.target.matches('[data-linea]')) validarCampo(event.target);
    if (event.target.id === 'preparacionObservacion') clearErrors(['preparacionObservacion']);
  });

  const cancelar = modal.createButton('Cancelar', 'btn-cancel', () => modal.close());
  const revisar = modal.createButton('Revisar avance', 'btn-primary-action', () => revisarAvance());
  revisar.dataset.requiresPermission = 'preparacion.registrar';
  const abrirFormulario = () => modal.open('Registrar avance de preparación', c.colegio || contratoSubtitulo(c), cuerpo, [cancelar, revisar]);

  async function revisarAvance() {
    clearErrors([...campos, 'preparacionObservacion']);
    cuerpo.querySelectorAll('[data-linea]').forEach(validarCampo);
    const nota = cuerpo.querySelector('#preparacionObservacion').value.trim();
    if (nota.length > MAX_OBSERVACION) { setError('preparacionObservacion', 'err-preparacionObservacion', `Máximo ${MAX_OBSERVACION} caracteres.`); return; }
    const { errores, items, total } = validarAvance(lineas, cantidades());
    if (errores.length) return;
    if (!total) { setError(campos[0], `err-${campos[0]}`, 'Indica cuántas unidades preparaste de al menos un modelo.'); return; }
    const payload = payloadPendiente || construirPayload(items, lineas, nota);
    const detalle = items.map((item) => {
      const l = lineas.find(x => x.id_detalle_contrato === item.id_detalle_contrato);
      return `• ${l.modelo}: ${unidades(item.cantidad)} — pendiente después: ${num(l.cantidad_pendiente - item.cantidad)}`;
    });
    const quedan = c.cantidad_pendiente - total;
    // Revisión con el componente de confirmación existente del modal compartido.
    const confirmado = await modal.confirm({
      title: 'Revisar avance', subtitle: `${c.colegio || ''} · ${contratoSubtitulo(c)}`,
      message: [`Se registrarán ${unidades(total)} preparadas:`, ...detalle, '',
        quedan ? `Quedarán ${unidades(quedan)} distribuidas pendientes de preparar.` : 'Todas las unidades distribuidas quedarán preparadas.',
        ...(nota ? [`Observación: ${nota}`] : []), 'El avance queda en el historial y no genera movimientos de Kardex.',
        'Por ahora, un avance registrado no se puede editar ni eliminar: revisa las cantidades antes de confirmar.'].join('\n'),
      confirmLabel: 'Confirmar avance', cancelLabel: 'Volver a editar',
    });
    if (!confirmado) { abrirFormulario(); return; }
    await registrar(payload);
  }

  async function registrar(payload) {
    if (enviando) return;
    enviando = true;
    payloadPendiente = payload;
    try {
      const { data } = await http(`${API}/contratos/${c.id_contrato}/avances`, 'POST', payload);
      payloadPendiente = null;
      modal.close();
      showToast(data?.mensaje || 'Avance registrado.', data?.repetida ? 'info' : 'success');
      await alTerminar();
    } catch (error) {
      if (error.status) {
        // El servidor respondió: el avance no se aplicó. Ante un conflicto se actualizan los saldos.
        payloadPendiente = null;
        showToast(error.message || 'No se pudo registrar el avance.', 'error');
        if (error.status === 409) await alTerminar();
        else abrirFormulario();
      } else {
        // Sin respuesta: se conserva el cuerpo con su clave; reenviarlo no duplica el avance.
        showToast(`${error.message} Revisa y confirma de nuevo: el mismo avance no se duplicará.`, 'error');
        abrirFormulario();
      }
    } finally { enviando = false; }
  }

  abrirFormulario();
}
