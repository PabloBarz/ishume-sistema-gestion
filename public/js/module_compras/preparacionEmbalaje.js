import { http, formatNumber, showToast } from '../utils.js';
import { hasPermission } from '../auth.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { createCajasEditor } from '../components/cajasEditor.js';
import { createPagination } from '../components/dataTable.js';
import { esc } from './ordenesCompraUi.js';
import { fechaHora, barra, etiquetar, tabla } from './distribucion.js';
import { abrirRegistroAvance, badgePreparacion, contratoSubtitulo } from './preparacion.js';
import {
  abrirAnulacionCaja, abrirEdicionCaja, abrirQrCaja, badgeEmbalaje, cajaHtml, createRegistroCajas, modelosParaNuevas, notaEmbalaje,
  pendientesPorModelo,
} from './embalaje.js';
import { ESTADOS_PREPARACION } from '../shared/preparacionCalculos.js';
import { ESTADOS_EMBALAJE } from '../shared/embalajeCalculos.js';
import { rutaDespachoContrato } from '../shared/despachoCalculos.js';
import { rutaEtiquetasContrato } from '../shared/cajasCalculos.js';
import {
  RUTA_PREPARACION_EMBALAJE, SECCIONES_PREPARACION_EMBALAJE, alertasCombinadas, combinarContratos, consolidarModelos,
  filtrarContratos, resumenContrato, rutaPreparacionEmbalajeContrato,
} from '../shared/preparacionEmbalajeCalculos.js';

// Preparación y embalaje: una sola pantalla de trabajo por contrato.
// - Lee con las API existentes: GET /api/preparaciones/... y GET /api/embalajes/... (consulta: compras.consultar).
// - Escribe con las API existentes, sin capa nueva: avances (preparacion.registrar) y cajas (embalaje.gestionar).
//   Cada operación pasa por su servicio, su transacción, sus bloqueos, su idempotencia y su auditoría de siempre.
// - Preparado y embalado son cantidades distintas: registrar un avance no embala nada; las cajas solo admiten
//   unidades ya preparadas (lo valida el backend de Embalaje).
// - Despacho sigue siendo un módulo aparte: aquí solo hay un enlace.

const API_PREPARACION = '/api/preparaciones';
const API_EMBALAJE = '/api/embalajes';
const num = value => formatNumber(Number(value) || 0);
const normalizar = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const unidades = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'unidad' : 'unidades'}`;
const NO_DISPONIBLE = '<span class="cell-secondary">No disponible</span>';

// Estado de la preparación (mismo texto que mostraba el módulo Preparación).
export function notaPreparacion(c) {
  if (c.despacho) return `Despacho ${String(c.despacho.estado).toLowerCase()}: no admite nuevos avances de preparación.`;
  if (c.disponible_para_despacho) return 'Preparación completa.';
  const sinCompra = (c.lineas_sin_compra || []).map(l => `${l.modelo} (faltan ${unidades(l.cantidad_sin_compra)})`).join(', ');
  return [...(c.motivos || []), sinCompra ? `Sin compra suficiente: ${sinCompra}.` : ''].filter(Boolean).join(' ') || 'Hay unidades pendientes de preparación.';
}

// Fila de la lista de contratos (contrato, estado general, avances, cajas).
export function filaContratoHtml(f) {
  const emb = f.embalaje;
  const p = f.preparacion;
  return `<tr><td><span class="cell-primary">${esc(f.colegio || 'Colegio sin nombre')}</span><span class="cell-secondary">${esc([contratoSubtitulo(f), f.codigo_despacho].filter(Boolean).join(' · '))}</span></td>
    <td><span class="prep-emb-estados">${badgePreparacion(p.estado)}${emb ? badgeEmbalaje(emb.estado) : ''}</span></td>
    <td><div class="prep-emb-progreso ${tonoEstado(p.estado)}">${barra(p.porcentaje_avance, `Preparación de ${f.colegio}`)}</div><span class="cell-secondary">${num(p.cantidad_preparada)} de ${num(p.cantidad_distribuida)} preparadas</span></td>
    <td>${emb ? `<div class="prep-emb-progreso ${tonoEstado(emb.estado)}">${barra(emb.porcentaje_avance, `Embalaje de ${f.colegio}`)}</div><span class="cell-secondary">${num(emb.cantidad_embalada)} de ${num(p.cantidad_distribuida)} embaladas</span>` : NO_DISPONIBLE}</td>
    <td class="num">${emb ? `${num(emb.cajas_activas)}${emb.cajas_anuladas ? `<span class="cell-secondary">${num(emb.cajas_anuladas)} ${emb.cajas_anuladas === 1 ? 'anulada' : 'anuladas'}</span>` : ''}` : '—'}</td>
    <td class="distribucion-accion"><a class="btn-secondary-action distribucion-link" href="${rutaPreparacionEmbalajeContrato(f.id_contrato)}">Abrir</a></td></tr>`;
}

// Indicadores del contrato en dos grupos: preparación y embalaje.
export function resumenHtml(r) {
  const preparacion = `<article class="prep-emb-etapa ${tonoEstado(r.estado_preparacion)}" aria-label="Preparación"><header><h3><i class="bi bi-clipboard-check" aria-hidden="true"></i> Preparación</h3>${badgePreparacion(r.estado_preparacion)}</header>
    <p class="prep-emb-etapa-cantidad"><strong>${num(r.cantidad_preparada)}</strong> de ${num(r.cantidad_distribuida)} distribuidas · <strong>${num(r.cantidad_pendiente_preparar)}</strong> por preparar</p>
    <div class="prep-emb-progreso ${tonoEstado(r.estado_preparacion)}">${barra(r.porcentaje_preparacion, 'Avance de la preparación')}</div></article>`;
  const embalaje = r.embalaje_disponible
    ? `<article class="prep-emb-etapa ${tonoEstado(r.estado_embalaje)}" aria-label="Embalaje"><header><h3><i class="bi bi-box-seam" aria-hidden="true"></i> Embalaje</h3>${badgeEmbalaje(r.estado_embalaje)}</header>
    <p class="prep-emb-etapa-cantidad"><strong>${num(r.cantidad_embalada)}</strong> embaladas · <strong>${num(r.cantidad_pendiente_embalar)}</strong> disponibles para embalar</p>
    <div class="prep-emb-progreso ${tonoEstado(r.estado_embalaje)}">${barra(r.porcentaje_embalaje, 'Avance del embalaje')}</div></article>`
    : `<article class="prep-emb-etapa is-pending" aria-label="Embalaje"><header><h3><i class="bi bi-box-seam" aria-hidden="true"></i> Embalaje</h3></header><p class="cell-secondary">Embalaje no disponible.</p></article>`;
  return preparacion + embalaje;
}

// Solo presentación: el estado existente decide el tono, sin alterar cálculos ni transiciones.
const tonoEstado = estado => ({
  Preparada: 'is-complete', 'Lista para despacho': 'is-complete', 'Embalaje completo': 'is-complete', Despachado: 'is-complete',
  'En preparación': 'is-progress', 'En embalaje': 'is-progress',
  'Despachado con embalaje incompleto': 'is-warning',
  'Esperando distribución': 'is-pending', 'Sin preparar': 'is-pending', 'Sin unidades preparadas': 'is-pending', 'Sin embalar': 'is-pending',
}[estado] || 'is-pending');

// Productos agrupados por modelo: lo preparado (Preparación) y lo embalado (Embalaje) en columnas separadas.
export function tablaModelosHtml(modelos) {
  if (!modelos.length) return '<p class="distribucion-vacio distribucion-vacio-panel">Este contrato no tiene modelos registrados.</p>';
  return tabla([['Modelo'], ['Distribuidas', 1], ['Preparadas', 1], ['Por preparar', 1], ['Embaladas', 1], ['Disponibles para embalar', 1]], modelos.map((m) => {
    const detalle = [m.categoria, m.presentacion].filter(Boolean).join(' · ');
    const lineasHistoricas = m.lineas.length > 1 && m.lineas.some(l => !l.version_vigente)
      ? `${m.lineas.length} líneas contractuales (incluye versión anterior)` : '';
    const embalaje = m.embalaje_disponible ? num(m.cantidad_embalada) : NO_DISPONIBLE;
    const pendienteEmbalaje = m.embalaje_disponible ? num(m.cantidad_pendiente_embalar) : NO_DISPONIBLE;
    return `<tr data-modelo="${m.id_modelo}"><td><span class="cell-primary"${lineasHistoricas ? ` title="${esc(lineasHistoricas)}"` : ''}>${esc(m.modelo)}</span>${detalle ? `<span class="cell-secondary">${esc(detalle)}</span>` : ''}</td>
      <td class="num">${num(m.cantidad_distribuida)}</td><td class="num">${num(m.cantidad_preparada)}</td>
      <td class="num"><strong>${num(m.cantidad_pendiente_preparar)}</strong></td>
      <td class="num">${embalaje}</td><td class="num">${pendienteEmbalaje}</td></tr>`;
  }).join(''), 'distribucion-tabla-apilable prep-emb-tabla');
}

export async function init() {
  const root = document.getElementById('preparacionEmbalajeModulo');
  if (!root) return;
  const get = selector => root.querySelector(selector);
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const idContrato = /^\d+$/.test(params.get('contrato') || '') ? Number(params.get('contrato')) : null;
  const seccion = SECCIONES_PREPARACION_EMBALAJE.includes(params.get('seccion')) ? params.get('seccion') : null;
  const modal = createInventoryModal(root);
  // Variante ancha del modal compartido para la tabla de modelos del registro de avance.
  root.querySelector('#inventoryModal .modal-panel')?.classList.add('modal-lg');
  root.querySelectorAll('[data-vista]').forEach((section) => { section.hidden = section.dataset.vista !== (idContrato ? 'contrato' : 'contratos'); });
  get('[data-volver]').addEventListener('click', () => { location.hash = `#/${RUTA_PREPARACION_EMBALAJE}`; });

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

  // ── Lista de contratos: Preparación y Embalaje unidos por contrato ──
  async function iniciarLista() {
    let filas = [];
    const buscar = get('[data-buscar-contrato]');
    const filtroPreparacion = get('[data-filtro-preparacion]');
    const filtroEmbalaje = get('[data-filtro-embalaje]');
    filtroPreparacion.insertAdjacentHTML('beforeend', ESTADOS_PREPARACION.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join(''));
    filtroEmbalaje.insertAdjacentHTML('beforeend', ESTADOS_EMBALAJE.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join(''));
    const paginacion = createPagination(get('[data-paginacion-contratos]'), { unit: ['contrato', 'contratos'], label: 'Paginación de contratos', onChange: () => render() });
    const render = () => {
      const visibles = filtrarContratos(filas, { texto: buscar.value, estadoPreparacion: filtroPreparacion.value, estadoEmbalaje: filtroEmbalaje.value }, normalizar);
      get('[data-vacio-contratos]').hidden = visibles.length > 0;
      get('[data-vacio-contratos]').textContent = filas.length ? 'Ningún contrato coincide con los filtros.' : 'No hay contratos registrados.';
      get('[data-lista-contratos]').hidden = !visibles.length;
      const pagina = paginacion.paginate(visibles, `${filtroPreparacion.value}|${filtroEmbalaje.value}|${normalizar(buscar.value.trim())}`);
      get('[data-tabla-contratos]').innerHTML = visibles.length ? tabla([['Contrato'], ['Estado'], ['Preparación'], ['Embalaje'], ['Cajas', 1], ['<span class="visually-hidden">Acciones</span>']],
        pagina.map(filaContratoHtml).join(''), 'distribucion-tabla-apilable prep-emb-tabla') : '';
      etiquetar(get('[data-tabla-contratos]'));
    };
    const cargar = async () => {
      mostrarCarga('[data-estado-contratos]', '[data-contenido-contratos]', 'Cargando contratos...');
      const [preparacion, embalaje] = await Promise.allSettled([http(`${API_PREPARACION}/contratos`), http(`${API_EMBALAJE}/contratos`)]);
      if (preparacion.status === 'rejected') {
        mostrarCarga('[data-estado-contratos]', '[data-contenido-contratos]', preparacion.reason?.message || 'No se pudieron cargar los contratos.', true);
        conReintento('[data-estado-contratos]', cargar);
        return;
      }
      const datosEmbalaje = embalaje.status === 'fulfilled' ? embalaje.value.data || [] : null;
      filas = combinarContratos(preparacion.value.data || [], datosEmbalaje);
      const aviso = get('[data-aviso-lista]');
      aviso.hidden = Boolean(datosEmbalaje);
      aviso.textContent = datosEmbalaje ? '' : `No se pudo consultar el embalaje (${embalaje.reason?.message || 'error desconocido'}). Se muestran solo los datos de preparación.`;
      filtroEmbalaje.hidden = !datosEmbalaje;
      if (!datosEmbalaje) filtroEmbalaje.value = '';
      mostrarCarga('[data-estado-contratos]', '[data-contenido-contratos]', '');
      render();
    };
    buscar.addEventListener('input', render);
    filtroPreparacion.addEventListener('change', render);
    filtroEmbalaje.addEventListener('change', render);
    await cargar();
  }

  // ── Detalle del contrato: resumen, productos (preparación), cajas (embalaje) e historial ──
  async function iniciarDetalle(id) {
    let preparacion = null;
    let embalaje = null;
    let errorEmbalaje = null;
    let primeraCarga = true;
    let registro = null;
    const editor = createCajasEditor(get('[data-editor-nuevas]'), {
      modo: 'despacho', duplicable: false, ocultarModelosCompletados: true,
      textoVacio: 'Aún no hay cajas nuevas. Agrega una caja por cada caja física que armes o usa «Una caja por modelo pendiente».',
      onChange: () => registro?.invalidar(),
    });
    const puedeEmbalar = () => hasPermission('embalaje.gestionar');
    const actualizarGuardar = () => {
      get('[data-guardar-cajas]').disabled = Boolean(registro?.enviando) || !embalaje || embalaje.cerrado || embalaje.cantidad_pendiente === 0;
    };

    // Ambas consultas en paralelo. Si Embalaje falla, Preparación sigue disponible (y al revés no tiene sentido:
    // sin Preparación no hay contrato que mostrar).
    const cargar = async () => {
      if (!preparacion) mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', 'Cargando contrato...');
      const [prep, emb] = await Promise.allSettled([http(`${API_PREPARACION}/contratos/${id}`), http(`${API_EMBALAJE}/contratos/${id}`)]);
      if (prep.status === 'rejected') {
        const error = prep.reason || {};
        const mensaje = error.status === 404 ? 'El contrato no existe en los registros de ISHUME.' : (error.message || 'No se pudo cargar el contrato.');
        if (preparacion) { showToast(mensaje, 'error'); return; }
        mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', mensaje, true);
        if (error.status !== 404) conReintento('[data-estado-contrato]', cargar);
        return;
      }
      preparacion = prep.value.data;
      if (emb.status === 'fulfilled') { embalaje = emb.value.data; errorEmbalaje = null; }
      else { embalaje = null; errorEmbalaje = emb.reason?.message || 'No se pudo consultar el embalaje.'; }
      render();
      mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', '');
      if (primeraCarga && seccion) get(`[data-seccion="${seccion}"]`)?.scrollIntoView({ block: 'start' });
      if (primeraCarga && seccion === 'historial') get('[data-seccion="historial"]').open = true;
      primeraCarga = false;
    };

    const render = () => {
      const p = preparacion;
      const e = embalaje;
      get('[data-contrato-colegio]').textContent = p.colegio || 'Colegio sin nombre';
      get('[data-contrato-subtitulo]').textContent = [contratoSubtitulo(p), e ? `Despacho ${e.codigo_despacho}${e.despacho ? ` (${String(e.despacho.estado).toLowerCase()})` : ''}` : ''].filter(Boolean).join(' · ');
      get('[data-ir-despacho]').href = rutaDespachoContrato(p.id_contrato);
      const alertas = alertasCombinadas(p.alertas || [], e?.alertas || []);
      const caja = get('[data-alertas-contrato]');
      caja.hidden = !alertas.length;
      caja.innerHTML = alertas.length ? `<ul>${alertas.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : '';
      get('[data-resumen-contrato]').innerHTML = resumenHtml(resumenContrato(p, e));

      // Productos: preparación por modelo (registro por línea contractual en el modal) y su embalaje.
      const modelos = consolidarModelos(p, e);
      get('[data-modelos-conteo]').textContent = `${num(modelos.length)} ${modelos.length === 1 ? 'modelo' : 'modelos'}`;
      get('[data-tabla-modelos]').innerHTML = tablaModelosHtml(modelos);
      etiquetar(get('[data-tabla-modelos]'));
      const pendientes = p.lineas.filter(l => l.cantidad_pendiente > 0);
      const registrar = get('[data-registrar-avance]');
      registrar.disabled = Boolean(p.despacho) || !pendientes.length;
      registrar.title = p.despacho ? 'El contrato ya tiene un despacho registrado.' : pendientes.length ? '' : 'No hay unidades distribuidas pendientes de preparar.';
      const notaPrep = get('[data-nota-preparacion]');
      notaPrep.textContent = notaPreparacion(p);
      notaPrep.hidden = p.disponible_para_despacho || !notaPrep.textContent;

      renderCajas();
      renderHistorial();
    };

    const renderCajas = () => {
      const e = embalaje;
      const estado = get('[data-estado-embalaje]');
      estado.hidden = Boolean(e);
      estado.classList.toggle('distribucion-error', !e);
      get('[data-contenido-embalaje]').hidden = !e;
      get('[data-imprimir-etiquetas]').hidden = true;
      if (!e) {
        estado.textContent = `${errorEmbalaje || 'El embalaje no está disponible.'} La preparación sigue disponible.`;
        conReintento('[data-estado-embalaje]', cargar);
        get('[data-activas-conteo]').textContent = '';
        return;
      }
      const notaEmb = get('[data-nota-embalaje]');
      notaEmb.textContent = notaEmbalaje(e);
      notaEmb.hidden = !e.cerrado && e.cantidad_a_despachar > 0;
      const abiertas = !e.cerrado && e.cantidad_pendiente > 0;
      get('[data-panel-nueva]').hidden = !abiertas || !puedeEmbalar();
      editor.setModelos(modelosParaNuevas(e));
      actualizarGuardar();

      const activas = e.cajas.filter(c => c.estado === 'Activa');
      const anuladas = e.cajas.filter(c => c.estado !== 'Activa');
      const editable = !e.cerrado && puedeEmbalar();
      get('[data-activas-conteo]').textContent = `${num(activas.length)} ${activas.length === 1 ? 'caja activa' : 'cajas activas'} · ${unidades(e.cantidad_embalada)}`;
      get('[data-cajas-activas]').innerHTML = activas.length
        ? activas.map(c => cajaHtml(c, { idContrato: e.id_contrato, editable })).join('')
        : `<p class="distribucion-vacio">${e.cerrado ? 'El contrato se despachó sin cajas activas registradas.' : 'Aún no hay cajas activas.'}</p>`;
      const imprimir = get('[data-imprimir-etiquetas]');
      imprimir.hidden = !activas.length;
      imprimir.href = rutaEtiquetasContrato(e.id_contrato);
      get('[data-panel-anuladas]').hidden = !anuladas.length;
      get('[data-anuladas-conteo]').textContent = `(${num(anuladas.length)})`;
      get('[data-cajas-anuladas]').innerHTML = anuladas.map(c => cajaHtml(c, { idContrato: e.id_contrato })).join('');
    };

    const renderHistorial = () => {
      const historial = preparacion.historial || [];
      get('[data-historial-conteo]').textContent = historial.length ? `${num(historial.length)} ${historial.length === 1 ? 'avance' : 'avances'}` : 'Sin avances';
      get('[data-vacio-historial]').hidden = historial.length > 0;
      get('[data-tabla-historial]').hidden = !historial.length;
      get('[data-tabla-historial]').innerHTML = historial.length ? tabla([['Fecha'], ['Modelos preparados'], ['Unidades', 1], ['Observación']],
        historial.map(a => `<tr><td>${esc(fechaHora(a.fecha_registro))}</td>
          <td>${a.lineas.map(l => `<span class="cell-primary">${esc(l.modelo)}: ${num(l.cantidad)}</span>`).join('')}</td>
          <td class="num"><strong>${num(a.cantidad_total)}</strong></td><td>${a.observaciones ? esc(a.observaciones) : '<span class="cell-secondary">—</span>'}</td></tr>`).join(''), 'distribucion-tabla-apilable') : '';
      etiquetar(get('[data-tabla-historial]'));
    };

    registro = createRegistroCajas({ modal, editor, obtenerContrato: () => embalaje, recargar: cargar, alCambiar: actualizarGuardar });

    get('[data-registrar-avance]').addEventListener('click', () => {
      if (preparacion) abrirRegistroAvance({ modal, contrato: preparacion, alTerminar: cargar });
    });
    get('[data-una-por-modelo]').addEventListener('click', () => {
      if (embalaje) editor.unaCajaPorModelo(pendientesPorModelo(embalaje));
    });
    get('[data-guardar-cajas]').addEventListener('click', () => { void registro.guardar(); });
    get('[data-cajas-activas]').addEventListener('click', (event) => {
      const boton = event.target.closest('[data-editar-caja],[data-anular-caja],[data-ver-qr]');
      const codigo = boton && (boton.dataset.editarCaja || boton.dataset.anularCaja || boton.dataset.verQr);
      const caja = codigo ? embalaje?.cajas.find(x => x.codigo === codigo && x.estado === 'Activa') : null;
      if (!caja) return;
      if ('verQr' in boton.dataset) abrirQrCaja({ modal, contrato: embalaje, caja });
      else if ('editarCaja' in boton.dataset) abrirEdicionCaja({ modal, contrato: embalaje, caja, recargar: cargar });
      else if ('anularCaja' in boton.dataset) abrirAnulacionCaja({ modal, contrato: embalaje, caja, recargar: cargar });
    });

    await cargar();
  }
}
