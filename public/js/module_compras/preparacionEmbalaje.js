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
  RUTA_PREPARACION_EMBALAJE, SECCIONES_PREPARACION_EMBALAJE, alertasCombinadas, borradorDuplicado, combinarContratos, consolidarModelos,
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
const cajasTexto = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'caja' : 'cajas'}`;
const NO_DISPONIBLE = '<span class="cell-secondary">No disponible</span>';

// Estado de la preparación (mismo texto que mostraba el módulo Preparación).
export function notaPreparacion(c) {
  if (c.despacho) return `El contrato tiene un despacho ${String(c.despacho.estado).toLowerCase()}; no admite nuevos avances de preparación.`;
  if (c.disponible_para_despacho) {
    return 'Preparación completa: la distribución del contrato está completa y todas las unidades distribuidas, incluidas las extras, están preparadas.';
  }
  const sinCompra = (c.lineas_sin_compra || []).map(l => `${l.modelo} (faltan ${unidades(l.cantidad_sin_compra)})`).join(', ');
  return `${c.cantidad_distribuida ? `${c.porcentaje_avance} % de lo distribuido está preparado. ` : ''}Aún no puede pasar a Despacho: ${(c.motivos || []).join(' ')}${sinCompra ? ` Sin compra suficiente: ${sinCompra}.` : ''}`;
}

// Fila de la lista de contratos (contrato, estado general, avances, cajas).
export function filaContratoHtml(f) {
  const emb = f.embalaje;
  const p = f.preparacion;
  return `<tr><td><span class="cell-primary">${esc(f.colegio || 'Colegio sin nombre')}</span><span class="cell-secondary">${esc([contratoSubtitulo(f), f.codigo_despacho].filter(Boolean).join(' · '))}</span></td>
    <td><span class="prep-emb-estados">${badgePreparacion(p.estado)}${emb ? badgeEmbalaje(emb.estado) : ''}</span></td>
    <td>${barra(p.porcentaje_avance, `Preparación de ${f.colegio}`)}<span class="cell-secondary">${num(p.cantidad_preparada)} de ${num(p.cantidad_distribuida)} preparadas</span></td>
    <td>${emb ? `${barra(emb.porcentaje_avance, `Embalaje de ${f.colegio}`)}<span class="cell-secondary">${num(emb.cantidad_embalada)} de ${num(p.cantidad_distribuida)} embaladas</span>` : NO_DISPONIBLE}</td>
    <td class="num">${emb ? `${num(emb.cajas_activas)}${emb.cajas_anuladas ? `<span class="cell-secondary">${num(emb.cajas_anuladas)} ${emb.cajas_anuladas === 1 ? 'anulada' : 'anuladas'}</span>` : ''}` : '—'}</td>
    <td class="distribucion-accion"><a class="btn-secondary-action distribucion-link" href="${rutaPreparacionEmbalajeContrato(f.id_contrato)}">Abrir</a></td></tr>`;
}

// Indicadores del contrato en dos grupos: preparación y embalaje.
export function resumenHtml(r) {
  const dato = (etiqueta, valor, clase = '') => `<div class="prep-emb-dato ${clase}"><span>${etiqueta}</span><strong>${num(valor)}</strong></div>`;
  const preparacion = `<article class="prep-emb-grupo" aria-label="Preparación"><header><h3><i class="bi bi-clipboard-check" aria-hidden="true"></i> Preparación</h3>${badgePreparacion(r.estado_preparacion)}</header>
    <div class="prep-emb-datos">${dato('Asignadas', r.cantidad_asignada)}${dato('Preparadas', r.cantidad_preparada, 'is-exito')}${dato('Por preparar', r.cantidad_pendiente_preparar, 'is-alerta')}</div>
    ${barra(r.porcentaje_preparacion, 'Avance de la preparación')}
    <p class="cell-secondary">${num(r.cantidad_distribuida)} distribuidas${r.cantidad_pendiente_distribucion ? ` · ${unidades(r.cantidad_pendiente_distribucion)} aún sin distribuir` : ''}</p></article>`;
  const embalaje = r.embalaje_disponible
    ? `<article class="prep-emb-grupo" aria-label="Embalaje"><header><h3><i class="bi bi-box-seam" aria-hidden="true"></i> Embalaje</h3>${badgeEmbalaje(r.estado_embalaje)}</header>
    <div class="prep-emb-datos">${dato('Embaladas', r.cantidad_embalada, 'is-exito')}${dato('Preparadas por embalar', r.cantidad_pendiente_embalar, 'is-alerta')}${dato('Cajas activas', r.cajas_activas)}</div>
    ${barra(r.porcentaje_embalaje, 'Avance del embalaje')}
    <p class="cell-secondary">${num(r.cantidad_embalada)} de ${num(r.cantidad_distribuida)} distribuidas están en cajas activas${r.cajas_anuladas ? ` · ${cajasTexto(r.cajas_anuladas)} ${r.cajas_anuladas === 1 ? 'anulada' : 'anuladas'}` : ''}</p></article>`
    : `<article class="prep-emb-grupo" aria-label="Embalaje"><header><h3><i class="bi bi-box-seam" aria-hidden="true"></i> Embalaje</h3></header><p class="cell-secondary">El estado del embalaje no está disponible en este momento.</p></article>`;
  return preparacion + embalaje;
}

// Productos agrupados por modelo: lo preparado (Preparación) y lo embalado (Embalaje) en columnas separadas.
export function tablaModelosHtml(modelos) {
  if (!modelos.length) return '<p class="distribucion-vacio distribucion-vacio-panel">Este contrato no tiene modelos registrados.</p>';
  return tabla([['Modelo'], ['Asignado', 1], ['Preparado', 1], ['Por preparar', 1], ['Avance'], ['Embalado', 1], ['Por embalar', 1]], modelos.map((m) => {
    const detalle = [m.categoria, m.presentacion, `Requerido ${num(m.cantidad_requerida)} + extra ${num(m.cantidad_extra)}`,
      m.lineas.length > 1 ? `${m.lineas.length} líneas contractuales${m.lineas.some(l => !l.version_vigente) ? ' (incluye versión anterior)' : ''}` : ''].filter(Boolean).join(' · ');
    const embalaje = !m.embalaje_disponible ? [NO_DISPONIBLE, NO_DISPONIBLE]
      : [`${num(m.cantidad_embalada)}${m.cantidad_excedente ? `<span class="embalaje-diferencia">${num(m.cantidad_excedente)} de más</span>` : ''}`,
        m.embalaje_completo ? '<span class="embalaje-ok"><i class="bi bi-check-circle" aria-hidden="true"></i> 0</span>' : `<strong>${num(m.cantidad_pendiente_embalar)}</strong>`];
    return `<tr data-modelo="${m.id_modelo}"><td><span class="cell-primary">${esc(m.modelo)}</span><span class="cell-secondary">${esc(detalle)}</span></td>
      <td class="num">${num(m.cantidad_asignada)}</td><td class="num">${num(m.cantidad_preparada)}</td>
      <td class="num"><strong>${num(m.cantidad_pendiente_preparar)}</strong>${m.cantidad_pendiente_distribucion ? `<span class="cell-secondary">+${num(m.cantidad_pendiente_distribucion)} sin distribuir</span>` : ''}</td>
      <td>${barra(m.porcentaje_preparacion, `Preparación de ${m.modelo}`)}</td>
      <td class="num">${embalaje[0]}</td><td class="num">${embalaje[1]}</td></tr>`;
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
      modo: 'despacho', textoVacio: 'Aún no hay cajas nuevas. Agrega una caja por cada caja física que armes o usa «Una caja por modelo pendiente».',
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
      get('[data-contrato-subtitulo]').textContent = [contratoSubtitulo(p), e ? `Despacho ${e.codigo_despacho}${e.despacho ? ` (${String(e.despacho.estado).toLowerCase()})` : ' (pendiente)'}` : '',
        `Distribución: ${p.distribucion_completa ? 'completa' : String(p.estado_distribucion || '').toLowerCase()}`].filter(Boolean).join(' · ');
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
      get('[data-nota-preparacion]').textContent = notaPreparacion(p);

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
      get('[data-nota-embalaje]').textContent = notaEmbalaje(e);
      const abiertas = !e.cerrado && e.cantidad_pendiente > 0;
      get('[data-panel-nueva]').hidden = !abiertas || !puedeEmbalar();
      editor.setModelos(modelosParaNuevas(e));
      actualizarGuardar();

      const activas = e.cajas.filter(c => c.estado === 'Activa');
      const anuladas = e.cajas.filter(c => c.estado !== 'Activa');
      const editable = !e.cerrado && puedeEmbalar();
      get('[data-activas-conteo]').textContent = `${num(activas.length)} ${activas.length === 1 ? 'caja activa' : 'cajas activas'} · ${unidades(e.cantidad_embalada)}`;
      get('[data-cajas-activas]').innerHTML = activas.length
        ? activas.map(c => cajaHtml(c, { idContrato: e.id_contrato, editable, duplicable: editable && e.cantidad_pendiente > 0 })).join('')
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
      const boton = event.target.closest('[data-editar-caja],[data-anular-caja],[data-ver-qr],[data-duplicar-caja]');
      const codigo = boton && (boton.dataset.editarCaja || boton.dataset.anularCaja || boton.dataset.verQr || boton.dataset.duplicarCaja);
      const caja = codigo ? embalaje?.cajas.find(x => x.codigo === codigo && x.estado === 'Activa') : null;
      if (!caja) return;
      if ('verQr' in boton.dataset) abrirQrCaja({ modal, contrato: embalaje, caja });
      else if ('editarCaja' in boton.dataset) abrirEdicionCaja({ modal, contrato: embalaje, caja, recargar: cargar });
      else if ('anularCaja' in boton.dataset) abrirAnulacionCaja({ modal, contrato: embalaje, caja, recargar: cargar });
      else duplicar(caja);
    });

    // «Duplicar»: agrega a las cajas nuevas (sin guardar) una copia del contenido, hasta lo que falta embalar.
    function duplicar(caja) {
      const enBorradores = new Map([...editor.totales()].map(([clave, t]) => [Number(clave), t.cantidad_recibida]));
      const copia = borradorDuplicado(caja, pendientesPorModelo(embalaje), enBorradores);
      if (!copia) { showToast('No quedan unidades preparadas por embalar de los modelos de esta caja.', 'info'); return; }
      const borradores = editor.payload().map(b => ({ ...b, contenidos: b.contenidos.filter(c => c.id_modelo > 0) }));
      editor.cargar([...borradores, copia.caja]);
      registro.invalidar();
      showToast(copia.recortada
        ? `Copia de ${caja.codigo} agregada a las cajas nuevas, ajustada a lo que falta embalar. Revísala y guarda.`
        : `Copia de ${caja.codigo} agregada a las cajas nuevas. Revísala y guarda para asignarle su código CD-.`, 'info');
      get('[data-panel-nueva]').scrollIntoView({ block: 'nearest' });
    }

    await cargar();
  }
}
