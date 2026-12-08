import { http, formatNumber, showToast, setError, clearErrors } from '../utils.js';
import { hasPermission } from '../auth.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { createCajasEditor } from '../components/cajasEditor.js';
import { createPagination } from '../components/dataTable.js';
import { esc } from './ordenesCompraUi.js';
import { fechaCorta, fechaHora, kpi, etiquetar, tabla } from './distribucion.js';
import { generarClaveOperacion } from './preparacion.js';
import { ESTADOS_EMBALAJE, MAX_MOTIVO_ANULACION, rutaEmbalajeContrato } from '../shared/embalajeCalculos.js';
import { rutaConsultaCaja, rutaEtiquetasContrato } from '../shared/cajasCalculos.js';
import { rutaPreparacionContrato } from '../shared/preparacionCalculos.js';
import { rutaDespachoContrato } from '../shared/despachoCalculos.js';

// Embalaje: cajas de despacho CD- por contrato con las unidades ya preparadas.
// Crear, editar y anular usan el modal compartido (#inventoryModal); la validación definitiva
// (preparado, pertenencia, cierre por despacho, cambios simultáneos e idempotencia) es del backend.
// No genera movimientos de Kardex ni modifica Preparación ni Despacho.

const API = '/api/embalajes';
const num = value => formatNumber(Number(value) || 0);
const normalizar = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const unidades = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'unidad' : 'unidades'}`;
const cajasTexto = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'caja' : 'cajas'}`;
export const COLOR_EMBALAJE = Object.freeze({
  'Sin unidades preparadas': 'badge-neutral', 'Sin embalar': 'badge-neutral', 'En embalaje': 'badge-warning',
  'Embalaje completo': 'badge-success', Despachado: 'badge-success', 'Despachado con embalaje incompleto': 'badge-danger',
});
export const badgeEmbalaje = estado => `<span class="badge ${COLOR_EMBALAJE[estado] || 'badge-neutral'}">${esc(estado)}</span>`;
const contratoSubtitulo = c => `${c.id_contrato_api ? `Contrato ${c.id_contrato_api}` : 'Contrato manual'}${c.fecha_entrega ? ` · Entrega ${fechaCorta(c.fecha_entrega)}` : ''}`;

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

export function cajaHtml(caja, { idContrato, editable = false } = {}) {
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
    : `<div class="embalaje-caja-acciones"><a class="btn-secondary-action" href="${rutaEtiquetasContrato(idContrato, caja.codigo)}"><i class="bi bi-printer" aria-hidden="true"></i> Etiqueta</a>
      ${editable ? `<button class="btn-secondary-action" type="button" data-editar-caja="${esc(caja.codigo)}" data-requires-permission="embalaje.gestionar"><i class="bi bi-pencil" aria-hidden="true"></i> Editar</button>
      <button class="btn-cancel" type="button" data-anular-caja="${esc(caja.codigo)}" data-requires-permission="embalaje.gestionar"><i class="bi bi-x-circle" aria-hidden="true"></i> Anular</button>` : ''}</div>`}
  </article>`;
}

export function notaEmbalaje(c) {
  if (c.cerrado) {
    const fecha = c.despacho?.fecha_despacho ? ` el ${fechaHora(c.despacho.fecha_despacho)}` : '';
    return `Embalaje cerrado por el despacho ${c.codigo_despacho}${c.despacho?.estado === 'Confirmado' ? ` confirmado${fecha}` : ''}: las cajas ya no se pueden crear, editar ni anular.`;
  }
  if (!c.cantidad_a_despachar) return 'Aún no hay unidades preparadas: registra avances en Preparación para poder embalarlas.';
  if (c.estado === 'Embalaje completo') return 'Embalaje completo: las cajas activas coinciden con lo que se despachará. El contenido puede cambiar hasta confirmar el despacho.';
  return `Faltan embalar ${unidades(c.cantidad_pendiente)} preparadas. El contenido de las cajas puede cambiar hasta confirmar el despacho; la confirmación del despacho no se bloquea si el embalaje está incompleto.`;
}

export async function init() {
  const root = document.getElementById('embalajeModulo');
  if (!root) return;
  const get = selector => root.querySelector(selector);
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const idContrato = /^\d+$/.test(params.get('contrato') || '') ? Number(params.get('contrato')) : null;
  const modal = createInventoryModal(root);
  root.querySelectorAll('[data-vista]').forEach((section) => { section.hidden = section.dataset.vista !== (idContrato ? 'contrato' : 'contratos'); });
  get('[data-volver]').addEventListener('click', () => { location.hash = '#/embalaje'; });

  const mostrarCarga = (estadoSel, contenidoSel, texto, error = false) => {
    const estado = get(estadoSel);
    estado.textContent = texto;
    estado.hidden = !texto;
    estado.classList.toggle('distribucion-error', error);
    get(contenidoSel).hidden = Boolean(texto);
  };
  const conReintento = (estadoSel, cargar) => {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'btn-secondary-action distribucion-reintentar';
    boton.textContent = 'Reintentar';
    boton.addEventListener('click', cargar);
    get(estadoSel).append(' ', boton);
  };

  if (idContrato) await iniciarDetalle(idContrato);
  else await iniciarLista();

  // ── Lista de contratos ──
  async function iniciarLista() {
    let contratos = [];
    const buscar = get('[data-buscar-contrato]');
    const filtro = get('[data-filtro-estado]');
    filtro.insertAdjacentHTML('beforeend', ESTADOS_EMBALAJE.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join(''));
    const paginacion = createPagination(get('[data-paginacion-contratos]'), { unit: ['contrato', 'contratos'], label: 'Paginación de contratos', onChange: () => render() });
    const render = () => {
      const texto = normalizar(buscar.value.trim());
      const visibles = contratos.filter(c => (!filtro.value || c.estado === filtro.value)
        && (!texto || normalizar(`${c.colegio} ${c.id_contrato_api ?? ''} ${c.codigo_despacho}`).includes(texto)));
      get('[data-vacio-contratos]').hidden = visibles.length > 0;
      get('[data-vacio-contratos]').textContent = contratos.length ? 'Ningún contrato coincide con los filtros.' : 'No hay contratos registrados.';
      get('[data-lista-contratos]').hidden = !visibles.length;
      const pagina = paginacion.paginate(visibles, `${filtro.value}|${texto}`);
      get('[data-tabla-contratos]').innerHTML = visibles.length ? tabla([['Contrato'], ['A despachar', 1], ['Embalado', 1], ['Pendiente', 1], ['Cajas', 1], ['Embalaje'], ['<span class="visually-hidden">Acciones</span>']],
        pagina.map(c => `<tr><td><span class="cell-primary">${esc(c.colegio || 'Colegio sin nombre')}</span><span class="cell-secondary">${esc(`${contratoSubtitulo(c)} · ${c.codigo_despacho}`)}</span></td>
          <td class="num">${num(c.cantidad_a_despachar)}</td><td class="num">${num(c.cantidad_embalada)}</td><td class="num">${num(c.cantidad_pendiente)}</td>
          <td class="num">${num(c.cajas_activas)}${c.cajas_anuladas ? `<span class="cell-secondary">${num(c.cajas_anuladas)} ${Number(c.cajas_anuladas) === 1 ? 'anulada' : 'anuladas'}</span>` : ''}</td>
          <td>${badgeEmbalaje(c.estado)}<span class="cell-secondary">${esc(c.estado_preparacion)}</span></td>
          <td class="distribucion-accion"><a class="btn-secondary-action distribucion-link" href="${rutaEmbalajeContrato(c.id_contrato)}">Abrir</a></td></tr>`).join(''), 'distribucion-tabla-apilable') : '';
      etiquetar(get('[data-tabla-contratos]'));
    };
    const cargar = async () => {
      mostrarCarga('[data-estado-contratos]', '[data-contenido-contratos]', 'Cargando contratos...');
      try {
        contratos = (await http(`${API}/contratos`)).data || [];
        mostrarCarga('[data-estado-contratos]', '[data-contenido-contratos]', '');
        render();
      } catch (error) {
        mostrarCarga('[data-estado-contratos]', '[data-contenido-contratos]', error.message || 'No se pudieron cargar los contratos.', true);
        conReintento('[data-estado-contratos]', cargar);
      }
    };
    buscar.addEventListener('input', render);
    filtro.addEventListener('change', render);
    await cargar();
  }

  // ── Detalle: modelos, cajas nuevas, cajas activas y anuladas ──
  async function iniciarDetalle(id) {
    let contrato = null;
    let payloadNuevas = null; // se conserva tras un error de red para reenviar las mismas claves
    let enviando = false;
    const editor = createCajasEditor(get('[data-editor-nuevas]'), {
      modo: 'despacho', textoVacio: 'Aún no hay cajas nuevas. Agrega una caja por cada caja física que armes o usa «Una caja por modelo pendiente».',
      onChange: () => { payloadNuevas = null; },
    });
    const puedeEditar = () => hasPermission('embalaje.gestionar');

    const cargar = async () => {
      if (!contrato) mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', 'Cargando contrato...');
      try {
        contrato = (await http(`${API}/contratos/${id}`)).data;
        render();
        mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', '');
      } catch (error) {
        const mensaje = error.status === 404 ? 'El contrato no existe en los registros de ISHUME.' : (error.message || 'No se pudo cargar el contrato.');
        if (contrato) { showToast(mensaje, 'error'); return; }
        mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', mensaje, true);
        if (error.status !== 404) conReintento('[data-estado-contrato]', cargar);
      }
    };

    const render = () => {
      const c = contrato;
      get('[data-contrato-colegio]').textContent = c.colegio || 'Colegio sin nombre';
      const estado = get('[data-contrato-estado]');
      estado.className = `badge ${COLOR_EMBALAJE[c.estado] || 'badge-neutral'}`;
      estado.textContent = c.estado;
      estado.hidden = false;
      get('[data-contrato-subtitulo]').textContent = `${contratoSubtitulo(c)} · Despacho ${c.codigo_despacho}${c.despacho ? ` (${c.despacho.estado.toLowerCase()})` : ' (pendiente)'}`;
      get('[data-ir-preparacion]').href = rutaPreparacionContrato(c.id_contrato);
      get('[data-ir-despacho]').href = rutaDespachoContrato(c.id_contrato);
      const alertas = get('[data-alertas-contrato]');
      alertas.hidden = !c.alertas.length;
      alertas.innerHTML = c.alertas.length ? `<ul>${c.alertas.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : '';
      const despachado = c.despacho?.estado === 'Confirmado';
      get('[data-resumen-contrato]').innerHTML = [
        kpi('distribucion-kpi-primario', 'bi-box-seam', despachado ? 'Unidades despachadas' : 'Unidades a despachar', c.cantidad_a_despachar),
        kpi('distribucion-kpi-exito', 'bi-check2-square', 'Unidades embaladas', c.cantidad_embalada),
        kpi('distribucion-kpi-alerta', 'bi-hourglass-split', 'Pendientes de embalar', c.cantidad_pendiente),
        kpi('distribucion-kpi-primario', 'bi-boxes', 'Cajas activas', c.cajas_activas),
      ].join('');
      get('[data-nota-contrato]').textContent = notaEmbalaje(c);

      get('[data-modelos-conteo]').textContent = `${num(c.modelos.length)} ${c.modelos.length === 1 ? 'modelo' : 'modelos'}`;
      get('[data-tabla-modelos]').innerHTML = c.modelos.length ? tabla([['Modelo'], ['Distribuido', 1], ['Preparado', 1], [despachado ? 'Despachado' : 'A despachar', 1], ['Embalado', 1], ['Pendiente', 1], ['Embalaje']],
        c.modelos.map(m => `<tr><td><span class="cell-primary">${esc(m.modelo)}</span><span class="cell-secondary">${esc([m.categoria, m.presentacion].filter(Boolean).join(' · '))}</span></td>
          <td class="num">${num(m.cantidad_distribuida)}</td><td class="num">${num(m.cantidad_preparada)}</td><td class="num"><strong>${num(m.cantidad_a_despachar)}</strong></td>
          <td class="num">${num(m.cantidad_embalada)}</td><td class="num">${num(m.cantidad_pendiente)}</td>
          <td>${!m.cantidad_a_despachar && !m.cantidad_embalada ? '<span class="cell-secondary">Sin unidades preparadas</span>'
            : m.completo ? '<span class="embalaje-ok"><i class="bi bi-check-circle" aria-hidden="true"></i> Embalado</span>'
              : `<span class="embalaje-diferencia">${m.cantidad_excedente ? `${num(m.cantidad_excedente)} de más` : `Faltan ${num(m.cantidad_pendiente)}`}</span>`}</td></tr>`).join(''), 'distribucion-tabla-apilable')
        : '<p class="distribucion-vacio distribucion-vacio-panel">El contrato no tiene modelos registrados.</p>';
      etiquetar(get('[data-tabla-modelos]'));

      // Cajas nuevas: solo con unidades pendientes de embalar y sin despacho.
      const abiertas = !c.cerrado && c.cantidad_pendiente > 0;
      get('[data-panel-nueva]').hidden = !abiertas || !puedeEditar();
      editor.setModelos(modelosParaNuevas(c));
      get('[data-guardar-cajas]').disabled = enviando || !abiertas;

      const activas = c.cajas.filter(caja => caja.estado === 'Activa');
      const anuladas = c.cajas.filter(caja => caja.estado !== 'Activa');
      const editable = !c.cerrado && puedeEditar();
      get('[data-activas-conteo]').textContent = `${cajasTexto(activas.length)} · ${unidades(c.cantidad_embalada)}`;
      get('[data-cajas-activas]').innerHTML = activas.length ? activas.map(caja => cajaHtml(caja, { idContrato: c.id_contrato, editable })).join('')
        : `<p class="distribucion-vacio">${c.cerrado ? 'El contrato se despachó sin cajas activas registradas.' : 'Aún no hay cajas activas.'}</p>`;
      const imprimir = get('[data-imprimir-etiquetas]');
      imprimir.hidden = !activas.length;
      imprimir.href = rutaEtiquetasContrato(c.id_contrato);
      get('[data-panel-anuladas]').hidden = !anuladas.length;
      get('[data-anuladas-conteo]').textContent = cajasTexto(anuladas.length);
      get('[data-cajas-anuladas]').innerHTML = anuladas.map(caja => cajaHtml(caja, { idContrato: c.id_contrato })).join('');
    };

    get('[data-una-por-modelo]').addEventListener('click', () => {
      if (contrato) editor.unaCajaPorModelo(pendientesPorModelo(contrato));
    });
    get('[data-guardar-cajas]').addEventListener('click', () => { void guardarNuevas(); });
    get('[data-cajas-activas]').addEventListener('click', (event) => {
      const editar = event.target.closest('[data-editar-caja]');
      const anular = event.target.closest('[data-anular-caja]');
      const codigo = editar?.dataset.editarCaja || anular?.dataset.anularCaja;
      const caja = codigo ? contrato?.cajas.find(x => x.codigo === codigo && x.estado === 'Activa') : null;
      if (!caja) return;
      if (editar) abrirEdicion(caja); else abrirAnulacion(caja);
    });
    await cargar();

    // Respuesta común de las escrituras. Devuelve 'ok', 'conflicto' (409: se actualiza la vista), 'rechazo' (otro error
    // del servidor: no se guardó nada) o 'red' (sin respuesta: se conserva el cuerpo para reenviarlo sin duplicar).
    async function enviar({ url, metodo, cuerpo, alExito }) {
      try {
        const { data } = await http(url, metodo, cuerpo);
        showToast(data?.mensaje || 'Cambios guardados.', data?.repetida ? 'info' : 'success');
        await alExito();
        return 'ok';
      } catch (error) {
        if (error.status) {
          showToast(error.message || 'No se pudo guardar el embalaje.', 'error');
          if (error.status === 409) { await cargar(); return 'conflicto'; }
          return 'rechazo';
        }
        showToast(`${error.message} Vuelve a intentarlo: la operación no se duplicará.`, 'error');
        return 'red';
      }
    }

    async function guardarNuevas() {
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
      get('[data-guardar-cajas]').disabled = true;
      payloadNuevas = payload;
      const resultado = await enviar({ url: `${API}/contratos/${id}/cajas`, metodo: 'POST', cuerpo: payload,
        alExito: async () => { editor.limpiar(); payloadNuevas = null; await cargar(); } });
      if (resultado === 'conflicto' || resultado === 'rechazo') payloadNuevas = null;
      enviando = false;
      if (contrato) get('[data-guardar-cajas]').disabled = contrato.cerrado || contrato.cantidad_pendiente === 0;
    }

    function abrirEdicion(caja) {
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
        const resultado = await enviar({ url: `${API}/contratos/${id}/cajas/${encodeURIComponent(caja.codigo)}`, metodo: 'PUT', cuerpo: cuerpoPut,
          alExito: async () => { modal.close(); await cargar(); } });
        if (resultado === 'conflicto' || resultado === 'rechazo') pendiente = null;
        if (resultado === 'conflicto') modal.close();
        guardando = false; guardar.disabled = false;
      });
      guardar.dataset.requiresPermission = 'embalaje.gestionar';
      modal.open(`Editar caja ${caja.codigo}`, `${contrato.colegio || ''} · Caja ${caja.numero_caja}`, cuerpo, [cancelar, guardar]);
    }

    function abrirAnulacion(caja) {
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
        const resultado = await enviar({ url: `${API}/contratos/${id}/cajas/${encodeURIComponent(caja.codigo)}/anulacion`, metodo: 'PATCH', cuerpo: cuerpoPatch,
          alExito: async () => { modal.close(); await cargar(); } });
        if (resultado === 'conflicto' || resultado === 'rechazo') pendiente = null;
        if (resultado === 'conflicto') modal.close();
        guardando = false; anular.disabled = false;
      });
      anular.dataset.requiresPermission = 'embalaje.gestionar';
      modal.open(`Anular caja ${caja.codigo}`, `${contrato.colegio || ''} · ${contratoSubtitulo(contrato)}`, cuerpo, [cancelar, anular]);
      motivo.focus();
    }
  }
}
