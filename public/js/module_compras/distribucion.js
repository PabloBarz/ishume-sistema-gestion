import { http, formatNumber, showToast, setError, clearErrors } from '../utils.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { esc, claseEstado } from './ordenesCompraUi.js';
import { ESTADOS_DISTRIBUCION } from '../shared/distribucionCalculos.js';
import { rutaPreparacionContrato } from '../shared/preparacionCalculos.js';
import { createPagination } from '../components/dataTable.js';

// Distribución física: el usuario elige un lote confirmado y reparte sus unidades conformes en el modal
// compartido (#inventoryModal). Las vistas por orden y por contrato son de consulta.
// La validación definitiva (cantidades, pertenencia y concurrencia) es del backend.

const API = '/api/distribuciones';
const MAX_CANTIDAD = 2147483647;
const num = value => formatNumber(Number(value) || 0);
const normalizar = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const clavePar = (idLote, idDistribucion) => `${idLote}:${idDistribucion}`;
// Utilidades de presentación (fechas, indicadores, barra y tablas) que también reutiliza Preparación.
export const fechaCorta = value => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '—';
};
export const fechaHora = value => {
  const raw = String(value || '').replace(' ', 'T');
  const date = new Date(/[zZ]|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}-05:00`);
  return Number.isNaN(date.getTime()) ? String(value || '') : new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima',
  }).format(date);
};
const COLOR_DISTRIBUCION = {
  Completa: 'badge-success', Parcial: 'badge-warning', 'Por distribuir': 'badge-info',
  'Esperando recepción': 'badge-neutral', 'Sin asignación': 'badge-neutral',
};
const badge = (estado, clase = COLOR_DISTRIBUCION[estado] || claseEstado(estado)) => `<span class="badge ${clase}">${esc(estado)}</span>`;
const contratoEtiqueta = plan => `${plan.colegio || 'Colegio sin nombre'}${plan.id_contrato_api ? ` · Contrato ${plan.id_contrato_api}` : ''}`;
export const kpi = (clase, icono, etiqueta, valor) => `<article class="stat-card stat-card-inline ${clase}"><span class="stat-icon" aria-hidden="true"><i class="bi ${icono}"></i></span><span class="stat-label">${etiqueta}</span><strong>${num(valor)}</strong></article>`;
// Barra de avance compartida (.chart-bar-*), la misma del dashboard.
export const barra = (porcentaje, etiqueta) => `<div class="distribucion-avance"><div class="chart-bar-track" role="progressbar" aria-label="${esc(etiqueta)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${porcentaje}"><div class="chart-bar-fill" style="width:${Math.min(100, porcentaje)}%"></div></div><strong>${porcentaje} %</strong></div>`;
// En móvil, las tablas .distribucion-tabla-apilable se muestran como tarjetas (patrón compartido con Recepciones):
// cada celda toma su etiqueta del encabezado de la columna.
export const etiquetar = contenedor => contenedor.querySelectorAll('table.distribucion-tabla-apilable').forEach((t) => {
  const titulos = [...t.querySelectorAll('thead th')].map(th => (th.querySelector('.visually-hidden') ? '' : th.textContent.trim()));
  t.querySelectorAll('tbody tr').forEach(tr => [...tr.children].forEach((td, i) => { td.dataset.label = titulos[i] || ''; }));
});
export const tabla = (columnas, filas, clase = '') => `<table class="table-custom distribucion-tabla ${clase}"><thead><tr>${columnas.map(([texto, num]) => `<th scope="col"${num ? ' class="num"' : ''}>${texto}</th>`).join('')}</tr></thead><tbody>${filas}</tbody></table>`;

// Campo vacío = 0. Devuelve null si no es un entero no negativo.
export function leerCantidad(texto) {
  const valor = String(texto ?? '').trim();
  if (!valor) return 0;
  return /^\d+$/.test(valor) && Number(valor) <= MAX_CANTIDAD ? Number(valor) : null;
}

// Valida lo digitado: por contrato (≤ pendiente) y por modelo del lote (Σ ≤ disponible).
// cantidades: Map clavePar(id_recepcion_detalle, id_distribucion) → número o null (inválido).
export function validarDistribucionLote(lote, cantidades) {
  const errores = [];
  const items = [];
  const porModelo = new Map();
  for (const modelo of lote.modelos) {
    let suma = 0;
    for (const contrato of modelo.contratos) {
      const clave = clavePar(modelo.id_recepcion_detalle, contrato.id_distribucion);
      const cantidad = cantidades.has(clave) ? cantidades.get(clave) : 0;
      if (cantidad === null) { errores.push({ clave, mensaje: 'Ingresa un número entero.' }); continue; }
      if (!cantidad) continue;
      if (contrato.completa || contrato.cantidad_pendiente === 0) {
        errores.push({ clave, mensaje: 'Este contrato ya completó lo planificado.' }); continue;
      }
      if (cantidad > contrato.cantidad_pendiente) {
        errores.push({ clave, mensaje: `Máximo ${num(contrato.cantidad_pendiente)}: lo pendiente del contrato.` }); continue;
      }
      suma += cantidad;
      items.push({ id_recepcion_detalle: modelo.id_recepcion_detalle, id_distribucion: contrato.id_distribucion, cantidad });
    }
    porModelo.set(modelo.id_recepcion_detalle, suma);
    if (suma > modelo.cantidad_disponible) {
      errores.push({ modelo: modelo.id_recepcion_detalle,
        mensaje: `Seleccionaste ${num(suma)} unidades y el lote solo tiene ${num(modelo.cantidad_disponible)} disponibles.` });
    }
  }
  return { errores, items, porModelo, total: items.reduce((s, i) => s + i.cantidad, 0) };
}

// Cuerpo del POST: cantidad acumulada vista por el usuario y cantidad objetivo de cada par lote/contrato.
export function construirPayload(items, pares, observaciones = null) {
  const actuales = new Map((pares || []).map(p => [clavePar(p.id_recepcion_detalle, p.id_distribucion), Number(p.cantidad) || 0]));
  return { asignaciones: items.map((item) => {
    const actual = actuales.get(clavePar(item.id_recepcion_detalle, item.id_distribucion)) || 0;
    return { id_recepcion_detalle: item.id_recepcion_detalle, id_distribucion: item.id_distribucion,
      cantidad_actual: actual, cantidad_objetivo: actual + item.cantidad, observaciones: observaciones || null };
  }) };
}

export function payloadYaAplicado(payload, pares) {
  if (!payload) return false;
  const actuales = new Map((pares || []).map(p => [clavePar(p.id_recepcion_detalle, p.id_distribucion), Number(p.cantidad) || 0]));
  return payload.asignaciones.every(a => actuales.get(clavePar(a.id_recepcion_detalle, a.id_distribucion)) === a.cantidad_objetivo);
}

// Estado visible de un lote en la tabla principal; solo «distribuible» ofrece la acción.
export function estadoLote(lote, pendienteLinea) {
  if (!lote.cantidad_disponible) {
    return lote.cantidad_distribuida ? { texto: 'Distribución completada', clase: 'badge-success', distribuible: false }
      : { texto: 'Sin unidades conformes', clase: 'badge-neutral', distribuible: false };
  }
  if (!pendienteLinea) return { texto: 'Sin contratos pendientes', clase: 'badge-neutral', distribuible: false };
  return lote.cantidad_distribuida ? { texto: 'Parcial', clase: 'badge-warning', distribuible: true }
    : { texto: 'Por distribuir', clase: 'badge-info', distribuible: true };
}

export async function init() {
  const root = document.getElementById('distribucionModulo');
  if (!root) return;
  const get = selector => root.querySelector(selector);
  const [routePath, queryString = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(queryString);
  const idDe = nombre => (/^\d+$/.test(params.get(nombre) || '') ? Number(params.get(nombre)) : null);
  const vista = routePath === 'distribucion/lote' ? 'lote'
    : routePath === 'distribucion/contratos' ? 'contratos' : (idDe('orden') ? 'orden' : 'ordenes');
  const modal = createInventoryModal(root);
  // Variante ancha del modal compartido (.modal-panel.modal-lg) para tablas de contratos.
  root.querySelector('#inventoryModal .modal-panel')?.classList.add('modal-lg');

  const mostrarVista = (nombre) => root.querySelectorAll('[data-vista]').forEach((section) => { section.hidden = section.dataset.vista !== nombre; });
  mostrarVista(vista);
  root.querySelectorAll('[data-vista-tab]').forEach((tab) => {
    tab.setAttribute('aria-selected', String(tab.dataset.vistaTab === (vista === 'contratos' ? 'contratos' : 'ordenes')));
    tab.addEventListener('click', () => { location.hash = tab.dataset.vistaTab === 'contratos' ? '#/distribucion/contratos' : '#/distribucion'; });
  });
  root.querySelectorAll('[data-volver]').forEach(button => button.addEventListener('click', () => { location.hash = '#/distribucion'; }));
  const estadoSelect = (select) => {
    select.insertAdjacentHTML('beforeend', ESTADOS_DISTRIBUCION.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join(''));
  };
  const mostrarCarga = (estadoSel, contenidoSel, texto, error = false) => {
    const estado = get(estadoSel);
    estado.textContent = texto;
    estado.hidden = !texto;
    estado.classList.toggle('distribucion-error', error);
    if (contenidoSel) get(contenidoSel).hidden = Boolean(texto);
  };
  const conReintento = (estadoSel, cargar) => {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'btn-secondary-action distribucion-reintentar';
    boton.textContent = 'Reintentar';
    boton.addEventListener('click', cargar);
    get(estadoSel).append(' ', boton);
  };
  const cuerpoModal = (html) => { const body = document.createElement('div'); body.className = 'distribucion-modal'; body.innerHTML = html; return body; };
  const abrirConsulta = (titulo, subtitulo, html) => modal.open(titulo, subtitulo, cuerpoModal(html), [modal.createButton('Cerrar', 'btn-cancel', () => modal.close())]);

  if (vista === 'ordenes') await iniciarListaOrdenes();
  else if (vista === 'orden') await iniciarDetalleOrden(idDe('orden'));
  else if (vista === 'lote') await iniciarDesdeRecepcion(idDe('recepcion'));
  else await iniciarListaContratos(idDe('contrato'));

  // ── Lista de órdenes ──
  async function iniciarListaOrdenes() {
    let ordenes = [];
    const buscar = get('[data-buscar-orden]');
    const filtro = get('[data-filtro-estado-orden]');
    estadoSelect(filtro);
    // Paginación compartida (dataTable.js) sobre las filas ya filtradas por búsqueda y estado.
    const paginacionOrdenes = createPagination(get('[data-paginacion-ordenes]'), { unit: ['orden', 'órdenes'], label: 'Paginación de órdenes', onChange: () => render() });
    const render = () => {
      const texto = normalizar(buscar.value.trim());
      const visibles = ordenes.filter(o => (!filtro.value || o.estado_distribucion === filtro.value)
        && (!texto || normalizar(`${o.codigo_orden} ${o.proveedor} ${o.colegios} ${o.codigo_solicitud}`).includes(texto)));
      get('[data-vacio-ordenes]').hidden = visibles.length > 0;
      get('[data-vacio-ordenes]').textContent = ordenes.length ? 'Ninguna orden coincide con los filtros.' : 'No hay órdenes aprobadas para distribuir.';
      get('[data-lista-ordenes]').hidden = !visibles.length;
      const filasPagina = paginacionOrdenes.paginate(visibles, `${filtro.value}|${texto}`);
      get('[data-tabla-ordenes]').innerHTML = visibles.length ? tabla([['Orden'], ['Proveedor'], ['Conforme recibido', 1], ['Distribuido', 1], ['Pendiente', 1], ['Estado'], ['<span class="visually-hidden">Acciones</span>']],
        filasPagina.map(o => `<tr><td><span class="cell-primary">${esc(o.codigo_orden)}</span><span class="cell-secondary">${esc(fechaCorta(o.fecha_emision))}${o.colegios ? ` · ${esc(o.colegios)}` : ''}</span></td>
          <td>${esc(o.proveedor)}</td><td class="num">${num(o.cantidad_conforme)}</td><td class="num">${num(o.cantidad_distribuida)}</td><td class="num">${num(o.cantidad_pendiente)}</td>
          <td>${badge(o.estado_distribucion)}</td><td class="distribucion-accion"><a class="btn-secondary-action distribucion-link" href="#/distribucion?orden=${o.id_orden}">Abrir</a></td></tr>`).join(''), 'distribucion-tabla-apilable') : '';
      etiquetar(get('[data-tabla-ordenes]'));
    };
    const cargar = async () => {
      mostrarCarga('[data-estado-ordenes]', '[data-contenido-ordenes]', 'Cargando órdenes...');
      try {
        ordenes = (await http(`${API}/ordenes`)).data || [];
        get('[data-kpi-ordenes]').textContent = num(ordenes.filter(o => !['Completa', 'Sin asignación'].includes(o.estado_distribucion)).length);
        get('[data-kpi-disponibles]').textContent = num(ordenes.reduce((s, o) => s + Math.min(o.cantidad_disponible, o.cantidad_pendiente), 0));
        get('[data-kpi-pendientes]').textContent = num(ordenes.reduce((s, o) => s + o.cantidad_pendiente, 0));
        mostrarCarga('[data-estado-ordenes]', '[data-contenido-ordenes]', '');
        render();
      } catch (error) {
        mostrarCarga('[data-estado-ordenes]', '[data-contenido-ordenes]', error.message || 'No se pudieron cargar las órdenes.', true);
        conReintento('[data-estado-ordenes]', cargar);
      }
    };
    buscar.addEventListener('input', render);
    filtro.addEventListener('change', render);
    await cargar();
  }

  // ── Detalle de orden: lotes confirmados como sección principal ──
  async function iniciarDetalleOrden(idOrden) {
    let detalle = null;
    const cargar = async () => {
      if (!detalle) mostrarCarga('[data-estado-orden]', '[data-contenido-orden]', 'Cargando orden...');
      try {
        detalle = (await http(`${API}/ordenes/${idOrden}`)).data;
        render();
        mostrarCarga('[data-estado-orden]', '[data-contenido-orden]', '');
      } catch (error) {
        const mensaje = error.status === 404 ? 'La orden no existe o no está disponible para distribución.' : (error.message || 'No se pudo cargar la orden.');
        if (detalle) { showToast(mensaje, 'error'); return; }
        mostrarCarga('[data-estado-orden]', '[data-contenido-orden]', mensaje, true);
        if (error.status !== 404) conReintento('[data-estado-orden]', cargar);
      }
    };

    const render = () => {
      const r = detalle.resumen;
      get('[data-orden-codigo]').textContent = detalle.codigo_orden;
      get('[data-orden-estado]').outerHTML = `<span class="badge ${COLOR_DISTRIBUCION[r.estado] || 'badge-info'}" data-orden-estado>${esc(r.estado)}</span>`;
      get('[data-orden-subtitulo]').textContent = `${detalle.proveedor} · ${num(r.cantidad_distribuida)} de ${num(r.cantidad_asignada)} unidades distribuidas a contratos`;
      const historial = get('[data-ver-historial]');
      historial.hidden = !detalle.historial.length;
      historial.innerHTML = `<i class="bi bi-clock-history" aria-hidden="true"></i> Ver historial (${num(detalle.historial.length)})`;
      get('[data-resumen-orden]').innerHTML = [
        kpi('distribucion-kpi-exito', 'bi-inboxes', 'Disponibles en lotes', r.cantidad_disponible),
        kpi('distribucion-kpi-primario', 'bi-box-arrow-right', 'Distribuidas', r.cantidad_distribuida),
        kpi('distribucion-kpi-alerta', 'bi-hourglass-split', 'Pendientes de distribuir', r.cantidad_pendiente),
      ].join('');
      const alertas = get('[data-alertas-orden]');
      alertas.hidden = !detalle.alertas.length;
      alertas.innerHTML = detalle.alertas.length ? `<strong>Revisa estas inconsistencias de datos:</strong><ul>${detalle.alertas.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : '';

      // Lotes: primero los que aún pueden distribuirse.
      const pendientePorLinea = new Map(detalle.lineas.map(l => [l.id_orden_detalle, l.cantidad_pendiente]));
      const lotes = detalle.lotes.map(l => ({ ...l, estado: estadoLote(l, pendientePorLinea.get(l.id_orden_detalle)) }))
        .sort((a, b) => Number(b.estado.distribuible) - Number(a.estado.distribuible));
      const distribuibles = lotes.filter(l => l.estado.distribuible).length;
      get('[data-lotes-conteo]').textContent = lotes.length ? `${num(distribuibles)} de ${num(lotes.length)} con unidades por distribuir` : '';
      get('[data-vacio-lotes]').hidden = lotes.length > 0;
      get('[data-tabla-lotes]').hidden = !lotes.length;
      get('[data-tabla-lotes]').innerHTML = lotes.length ? tabla([['Lote'], ['Modelo'], ['Conformes', 1], ['Distribuidas', 1], ['Disponibles', 1], ['Estado'], ['<span class="visually-hidden">Acción</span>']],
        lotes.map(l => `<tr><td><span class="cell-primary">${esc(l.codigo_lote)}</span><span class="cell-secondary">${l.tipo_lote === 'REP' ? 'Reposición' : 'Recepción'} · ${esc(fechaHora(l.fecha_recepcion))}</span></td>
          <td>${esc(l.modelo)}</td><td class="num">${num(l.cantidad_conforme)}</td><td class="num">${num(l.cantidad_distribuida)}</td>
          <td class="num"><strong>${num(l.cantidad_disponible)}</strong></td><td>${badge(l.estado.texto, l.estado.clase)}</td>
          <td class="distribucion-accion">${l.estado.distribuible ? `<button class="btn-primary-action" type="button" data-distribuir="${l.id_recepcion}" data-detalle="${l.id_recepcion_detalle}" data-requires-permission="distribucion.registrar">Distribuir unidades</button>` : ''}</td></tr>`).join(''), 'distribucion-tabla-apilable') : '';
      etiquetar(get('[data-tabla-lotes]'));

      // Plan por contrato: sección secundaria, plegada.
      get('[data-tabla-plan]').innerHTML = tabla([['Contrato'], ['Requerido', 1], ['Extra', 1], ['Asignado', 1], ['Distribuido', 1], ['Pendiente', 1], ['Estado']],
        detalle.lineas.map((linea) => {
          const planes = detalle.distribuciones.filter(d => d.id_orden_detalle === linea.id_orden_detalle);
          return `<tr class="distribucion-grupo"><th scope="rowgroup" colspan="7">${esc(linea.modelo)} <span class="cell-secondary">Comprado ${num(linea.cantidad_pedida)} · Conforme ${num(linea.cantidad_conforme)}</span></th></tr>${planes.length
            ? planes.map(p => `<tr><td>${esc(contratoEtiqueta(p))}</td><td class="num">${num(p.cantidad_requerida)}</td><td class="num">${num(p.cantidad_extra)}</td>
              <td class="num"><strong>${num(p.cantidad_asignada)}</strong></td><td class="num">${num(p.cantidad_distribuida)}</td><td class="num">${num(p.cantidad_pendiente)}</td><td>${badge(p.estado)}</td></tr>`).join('')
            : '<tr><td colspan="7" class="cell-secondary">Sin contratos asignados a este modelo.</td></tr>'}`;
        }).join(''));
    };

    get('[data-ver-historial]').addEventListener('click', () => abrirConsulta(`Historial · ${detalle.codigo_orden}`, `${num(detalle.historial.length)} distribuciones registradas`,
      `<div class="table-scroll">${tabla([['Fecha'], ['Lote'], ['Modelo'], ['Contrato'], ['Cantidad', 1]], detalle.historial.map(h => `<tr><td>${esc(fechaHora(h.fecha_clasificacion))}</td>
        <td>${esc(h.codigo_lote)}</td><td>${esc(h.modelo)}</td><td><span class="cell-primary">${esc(h.colegio || '—')}</span>${h.observaciones ? `<span class="cell-secondary">${esc(h.observaciones)}</span>` : ''}</td>
        <td class="num">${num(h.cantidad)}</td></tr>`).join(''))}</div>`));
    get('[data-tabla-lotes]').addEventListener('click', (event) => {
      const boton = event.target.closest('[data-distribuir]');
      if (boton) abrirDistribucion(Number(boton.dataset.distribuir), { idDetalle: Number(boton.dataset.detalle), alRegistrar: cargar });
    });
    await cargar();
    return cargar;
  }

  // Acceso desde Recepciones (#/distribucion/lote?recepcion=ID): abre la orden del lote y su modal.
  async function iniciarDesdeRecepcion(idRecepcion) {
    if (!idRecepcion) { mostrarCarga('[data-estado-lote]', null, 'Selecciona un lote confirmado desde Recepciones.', true); return; }
    try {
      const lote = (await http(`${API}/recepciones/${idRecepcion}`)).data;
      history.replaceState(null, '', `#/distribucion?orden=${lote.id_orden}`);
      mostrarVista('orden');
      const recargar = await iniciarDetalleOrden(lote.id_orden);
      abrirDistribucion(idRecepcion, { datos: lote, alRegistrar: recargar });
    } catch (error) {
      mostrarCarga('[data-estado-lote]', null, error.status === 404 ? 'La recepción no existe.' : error.message, true);
    }
  }

  // ── Modal «Distribuir unidades»: un lote (o uno de sus modelos) entre los contratos con saldo pendiente ──
  async function abrirDistribucion(idRecepcion, { idDetalle = null, datos = null, alRegistrar = async () => {} } = {}) {
    let lote = datos;
    try { if (!lote) lote = (await http(`${API}/recepciones/${idRecepcion}`)).data; } catch (error) { showToast(error.message, 'error'); return; }
    // Solo los contratos con cantidad pendiente admiten unidades.
    const vistaLote = { ...lote, modelos: lote.modelos.filter(m => !idDetalle || m.id_recepcion_detalle === idDetalle)
      .map(m => ({ ...m, completados: m.contratos.filter(c => !c.cantidad_pendiente).length, contratos: m.contratos.filter(c => c.cantidad_pendiente > 0) })) };
    const idCampo = clave => `dist-${clave.replace(':', '-')}`;
    const campos = vistaLote.modelos.flatMap(m => m.contratos.map(c => idCampo(clavePar(m.id_recepcion_detalle, c.id_distribucion))));
    const unModelo = vistaLote.modelos.length === 1 ? vistaLote.modelos[0] : null;
    const ficha = [['Lote', `${lote.codigo_lote} · ${lote.tipo_lote === 'REP' ? 'Reposición' : 'Recepción'}`], ['Orden de compra', lote.codigo_orden], ['Proveedor', lote.proveedor],
      ...(unModelo ? [['Modelo', unModelo.modelo], ['Conformes', num(unModelo.cantidad_conforme)], ['Ya distribuidas', num(unModelo.cantidad_distribuida)], ['Disponibles', num(unModelo.cantidad_disponible)]] : [])];
    const cuerpo = cuerpoModal(`<dl class="distribucion-ficha">${ficha.map(([dt, dd]) => `<div><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('')}</dl>
      ${!lote.habilitada ? `<p class="distribucion-alertas" role="alert">La orden está en estado ${esc(lote.estado_orden)} y no admite nuevas distribuciones.</p>` : ''}
      ${vistaLote.modelos.map((m) => {
        const filas = m.contratos.map((c) => {
          const id = idCampo(clavePar(m.id_recepcion_detalle, c.id_distribucion));
          return `<tr><td><span class="cell-primary">${esc(c.colegio || 'Colegio sin nombre')}</span><span class="cell-secondary">${c.id_contrato_api ? `Contrato ${esc(c.id_contrato_api)}` : 'Contrato manual'}${c.fecha_entrega ? ` · Entrega ${esc(fechaCorta(c.fecha_entrega))}` : ''}</span></td>
            <td class="num">${num(c.cantidad_requerida)}</td><td class="num">${num(c.cantidad_extra)}</td><td class="num"><strong>${num(c.cantidad_asignada)}</strong></td>
            <td class="num">${num(c.cantidad_distribuida)}</td><td class="num">${num(c.cantidad_pendiente)}</td>
            <td class="distribucion-campo-cantidad"><label class="visually-hidden" for="${id}">Unidades para ${esc(contratoEtiqueta(c))}</label>
              <input class="input-custom" id="${id}" type="number" inputmode="numeric" min="0" max="${Math.min(c.cantidad_pendiente, m.cantidad_disponible)}" step="1" placeholder="0"
              data-cantidad="${clavePar(m.id_recepcion_detalle, c.id_distribucion)}"${!lote.habilitada || !m.cantidad_disponible ? ' disabled' : ''}>
              <small class="field-error" id="err-${id}" role="alert"></small></td></tr>`;
        }).join('');
        const aviso = !m.cantidad_disponible ? 'Todas las unidades conformes de este modelo ya fueron distribuidas.'
          : !m.contratos.length ? 'Ningún contrato tiene unidades pendientes de este modelo; las disponibles quedan como excedente.'
            : m.cantidad_sin_contrato ? `${num(m.cantidad_sin_contrato)} unidades no tienen contrato pendiente y quedarán como excedente.` : '';
        return `<section class="distribucion-modelo">${unModelo ? '' : `<p class="cell-primary">${esc(m.modelo)} <span class="cell-secondary">Conformes ${num(m.cantidad_conforme)} · Distribuidas ${num(m.cantidad_distribuida)} · Disponibles ${num(m.cantidad_disponible)}</span></p>`}
          ${m.contratos.length ? `<div class="table-scroll">${tabla([['Colegio'], ['Requerido', 1], ['Extra', 1], ['Asignado', 1], ['Distribuido', 1], ['Pendiente', 1], ['A distribuir']], filas, 'distribucion-tabla-modal distribucion-tabla-apilable')}</div>` : ''}
          ${m.completados ? `<p class="cell-secondary">${num(m.completados)} ${m.completados === 1 ? 'contrato ya completó' : 'contratos ya completaron'} lo planificado.</p>` : ''}
          ${aviso ? `<p class="distribucion-nota">${esc(aviso)}</p>` : ''}
          ${m.contratos.length && m.cantidad_disponible ? `<div class="chart-bar-item distribucion-seleccion" data-seleccion="${m.id_recepcion_detalle}"><div class="chart-bar-label"><span data-seleccion-texto></span><strong data-seleccion-total></strong></div><div class="chart-bar-track"><div class="chart-bar-fill" style="width:0%"></div></div></div>` : ''}
        </section>`;
      }).join('') || '<p class="distribucion-vacio">Este lote no tiene unidades para distribuir.</p>'}
      <div class="distribucion-observacion"><label class="form-label-custom" for="distribucionObservacion">Observación (opcional)</label>
        <input class="input-custom" id="distribucionObservacion" type="text" maxlength="255" autocomplete="off"><small class="field-error" id="err-distribucionObservacion" role="alert"></small></div>`);

    etiquetar(cuerpo);
    const cantidades = () => new Map([...cuerpo.querySelectorAll('[data-cantidad]')].map(input => [input.dataset.cantidad, leerCantidad(input.value)]));
    let payloadPendiente = null; // se conserva tras un error de red para reintentar sin duplicar
    let enviando = false;

    // Resumen dinámico por modelo: seleccionadas frente a disponibles del lote.
    const actualizarResumen = () => {
      const { errores, porModelo, total } = validarDistribucionLote(vistaLote, cantidades());
      for (const m of vistaLote.modelos) {
        const bloque = cuerpo.querySelector(`[data-seleccion="${m.id_recepcion_detalle}"]`);
        if (!bloque) continue;
        const suma = porModelo.get(m.id_recepcion_detalle) || 0;
        const error = errores.find(e => e.modelo === m.id_recepcion_detalle);
        bloque.classList.toggle('distribucion-error', Boolean(error));
        bloque.querySelector('[data-seleccion-texto]').textContent = error ? error.mensaje
          : `Quedarán ${num(Math.max(0, m.cantidad_disponible - suma))} disponibles en el lote`;
        bloque.querySelector('[data-seleccion-total]').textContent = `${num(suma)} de ${num(m.cantidad_disponible)} seleccionadas`;
        bloque.querySelector('.chart-bar-fill').style.width = `${Math.min(100, Math.round(suma * 100 / m.cantidad_disponible))}%`;
      }
      revisar.disabled = !lote.habilitada || total === 0 || errores.length > 0;
    };
    // Error bajo el campo con setError/clearErrors (patrón err-{id} de utils.js); se limpia al corregir.
    const validarCampo = (input) => {
      const clave = input.dataset.cantidad;
      const error = validarDistribucionLote(vistaLote, new Map([[clave, leerCantidad(input.value)]])).errores.find(e => e.clave === clave);
      if (error) setError(input.id, `err-${input.id}`, error.mensaje); else clearErrors([input.id]);
    };
    cuerpo.addEventListener('input', (event) => {
      payloadPendiente = null;
      if (event.target.matches('[data-cantidad]')) validarCampo(event.target);
      if (event.target.id === 'distribucionObservacion') clearErrors(['distribucionObservacion']);
      actualizarResumen();
    });

    const cancelar = modal.createButton('Cancelar', 'btn-cancel', () => modal.close());
    const revisar = modal.createButton('Revisar distribución', 'btn-primary-action', () => revisarDistribucion());
    revisar.dataset.requiresPermission = 'distribucion.registrar';
    const titulo = 'Distribuir unidades';
    const subtitulo = unModelo ? `${lote.codigo_lote} · ${unModelo.modelo}` : lote.codigo_lote;
    const abrirFormulario = () => modal.open(titulo, subtitulo, cuerpo, [cancelar, revisar]);

    async function revisarDistribucion() {
      clearErrors([...campos, 'distribucionObservacion']);
      cuerpo.querySelectorAll('[data-cantidad]').forEach(validarCampo);
      const nota = cuerpo.querySelector('#distribucionObservacion').value.trim();
      if (nota.length > 255) { setError('distribucionObservacion', 'err-distribucionObservacion', 'Máximo 255 caracteres.'); return; }
      const { errores, items, total } = validarDistribucionLote(vistaLote, cantidades());
      if (errores.length || !total) {
        if (!total && campos[0]) setError(campos[0], `err-${campos[0]}`, 'Indica cuántas unidades recibirá al menos un contrato.');
        actualizarResumen();
        return;
      }
      const payload = payloadPendiente || construirPayload(items, lote.pares, nota);
      const lineas = items.map((item) => {
        const m = vistaLote.modelos.find(x => x.id_recepcion_detalle === item.id_recepcion_detalle);
        const c = m.contratos.find(x => x.id_distribucion === item.id_distribucion);
        return `• ${c.colegio}${unModelo ? '' : ` (${m.modelo})`}: ${num(item.cantidad)} ${item.cantidad === 1 ? 'unidad' : 'unidades'} — pendiente después: ${num(c.cantidad_pendiente - item.cantidad)}`;
      });
      const quedan = vistaLote.modelos.reduce((s, m) => s + m.cantidad_disponible, 0) - total;
      // Revisión con el componente de confirmación existente del modal compartido.
      const confirmado = await modal.confirm({
        title: 'Revisar distribución', subtitle: `Lote ${lote.codigo_lote} · Orden ${lote.codigo_orden}`,
        message: [`Se distribuirán ${num(total)} unidades conformes:`, ...lineas, '',
          quedan ? `Quedarán ${num(quedan)} unidades disponibles en el lote.` : 'El lote quedará completamente distribuido.',
          ...(nota ? [`Observación: ${nota}`] : []), 'Esta operación no genera movimientos de Kardex.'].join('\n'),
        confirmLabel: 'Confirmar distribución', cancelLabel: 'Volver a editar',
      });
      if (!confirmado) { abrirFormulario(); return; }
      await registrar(payload);
    }

    async function registrar(payload) {
      if (enviando) return;
      enviando = true;
      payloadPendiente = payload;
      try {
        const { data } = await http(`${API}/ordenes/${lote.id_orden}/asignaciones`, 'POST', payload);
        payloadPendiente = null;
        showToast(data?.mensaje || 'Distribución registrada.', data?.repetida ? 'info' : 'success');
        await alRegistrar();
      } catch (error) {
        if (error.status) {
          // El servidor respondió: la operación no se aplicó; se actualizan los saldos.
          payloadPendiente = null;
          showToast(error.message || 'No se pudo registrar la distribución.', 'error');
          if (error.status === 409) await alRegistrar();
        } else {
          // Sin respuesta: se conserva el cuerpo; reenviarlo no duplica la distribución.
          showToast(`${error.message} Revisa y confirma de nuevo: la misma operación no se duplicará.`, 'error');
          abrirFormulario();
        }
      } finally { enviando = false; }
    }

    abrirFormulario();
    actualizarResumen();
  }

  // ── Avance por contrato: exclusivamente de consulta ──
  async function iniciarListaContratos(idContratoInicial) {
    let contratos = [];
    const buscar = get('[data-buscar-contrato]');
    const filtro = get('[data-filtro-estado-contrato]');
    estadoSelect(filtro);
    const estadoContrato = c => (c.distribucion_completa ? badge('Lista para Preparación', 'badge-success') : badge(c.estado));
    // Paginación compartida (dataTable.js) sobre las filas ya filtradas por búsqueda y estado.
    const paginacionContratos = createPagination(get('[data-paginacion-contratos]'), { unit: ['contrato', 'contratos'], label: 'Paginación de contratos', onChange: () => render() });
    const render = () => {
      const texto = normalizar(buscar.value.trim());
      const visibles = contratos.filter(c => (!filtro.value || c.estado === filtro.value)
        && (!texto || normalizar(`${c.colegio} ${c.id_contrato_api ?? ''}`).includes(texto)));
      get('[data-vacio-contratos]').hidden = visibles.length > 0;
      get('[data-vacio-contratos]').textContent = contratos.length ? 'Ningún contrato coincide con los filtros.' : 'No hay contratos registrados.';
      get('[data-lista-contratos]').hidden = !visibles.length;
      const filasPagina = paginacionContratos.paginate(visibles, `${filtro.value}|${texto}`);
      get('[data-tabla-contratos]').innerHTML = visibles.length ? tabla([['Contrato'], ['Asignado', 1], ['Distribuido', 1], ['Pendiente', 1], ['Avance'], ['Estado'], ['<span class="visually-hidden">Consultar</span>']],
        filasPagina.map(c => `<tr><td><span class="cell-primary">${esc(c.colegio)}</span><span class="cell-secondary">${c.id_contrato_api ? `Contrato ${esc(c.id_contrato_api)}` : 'Contrato manual'}${c.fecha_entrega ? ` · Entrega ${esc(fechaCorta(c.fecha_entrega))}` : ''}</span></td>
          <td class="num">${num(c.cantidad_asignada)}</td><td class="num">${num(c.cantidad_distribuida)}</td><td class="num">${num(c.cantidad_pendiente)}</td>
          <td>${barra(c.porcentaje_avance, `Avance de ${c.colegio}`)}</td><td>${estadoContrato(c)}</td>
          <td class="distribucion-accion"><button class="btn-secondary-action" type="button" data-ver-contrato="${c.id_contrato}">Ver detalle</button>${c.cantidad_distribuida > 0 ? ` <a class="btn-secondary-action distribucion-link" href="${rutaPreparacionContrato(c.id_contrato)}">Ver en Preparación</a>` : ''}</td></tr>`).join(''), 'distribucion-tabla-apilable') : '';
      etiquetar(get('[data-tabla-contratos]'));
    };
    const abrirContrato = async (idContrato) => {
      try {
        const c = (await http(`${API}/contratos/${idContrato}`)).data;
        abrirConsulta(c.colegio, `${c.id_contrato_api ? `Contrato ${c.id_contrato_api}` : 'Contrato manual'}${c.fecha_entrega ? ` · Entrega ${fechaCorta(c.fecha_entrega)}` : ''}`,
          `<p class="distribucion-nota">${c.distribucion_completa ? 'Distribución completa: todo lo asignado, incluidas las extras, ya fue distribuido. El contrato puede pasar a Preparación.'
            : `${num(c.cantidad_distribuida)} de ${num(c.cantidad_asignada)} unidades distribuidas (${c.porcentaje_avance} %). Faltan ${num(c.cantidad_pendiente)}.`}</p>
          ${c.lineas.length ? `<div class="table-scroll">${tabla([['Modelo'], ['Asignado', 1], ['Conforme recibido', 1], ['Distribuido', 1], ['Pendiente', 1], ['Avance']],
            c.lineas.map(l => `<tr><td><span class="cell-primary">${esc(l.modelo)}</span><span class="cell-secondary">Requerido ${num(l.cantidad_requerida)} + extra ${num(l.cantidad_extra)} · ${l.distribuciones.map(d => esc(d.codigo_orden)).join(', ') || 'sin compra asignada'}${l.version_vigente ? '' : ' · versión anterior'}</span></td>
              <td class="num"><strong>${num(l.cantidad_asignada)}</strong></td>
              <td class="num">${num(l.cantidad_conforme)}</td><td class="num">${num(l.cantidad_distribuida)}</td><td class="num">${num(l.cantidad_pendiente)}</td>
              <td>${barra(l.porcentaje_avance, `Avance de ${l.modelo}`)}</td></tr>`).join(''))}</div>` : '<p class="distribucion-vacio">Este contrato no tiene modelos registrados.</p>'}`);
      } catch (error) {
        showToast(error.status === 404 ? 'El contrato no existe en los registros de ISHUME.' : error.message, 'error');
      }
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
    get('[data-tabla-contratos]').addEventListener('click', (event) => {
      const boton = event.target.closest('[data-ver-contrato]');
      if (boton) abrirContrato(Number(boton.dataset.verContrato));
    });
    await cargar();
    if (idContratoInicial) await abrirContrato(idContratoInicial);
  }
}
