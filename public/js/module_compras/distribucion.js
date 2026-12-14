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

// Agrupa los planes por colegio y modelo conservando cada par lote/contrato como hoja de asignación.
export function agruparDistribucionPorColegio(modelos) {
  const colegios = new Map();
  for (const modelo of modelos) for (const contrato of modelo.contratos) {
    const idColegio = contrato.id_contrato_api ?? contrato.id_contrato;
    const keyColegio = idColegio != null ? `colegio:${idColegio}` : `nombre:${normalizar(contrato.colegio)}`;
    if (!colegios.has(keyColegio)) colegios.set(keyColegio, { key: keyColegio, nombre: contrato.colegio || 'Colegio sin nombre', modelos: new Map() });
    const colegio = colegios.get(keyColegio);
    const idModelo = contrato.id_modelo_contrato ?? modelo.id_modelo ?? modelo.id_recepcion_detalle;
    const keyModelo = String(idModelo);
    if (!colegio.modelos.has(keyModelo)) colegio.modelos.set(keyModelo, { key: `${keyColegio}|modelo:${keyModelo}`, id_modelo: idModelo, nombre: modelo.modelo, hojas: [] });
    colegio.modelos.get(keyModelo).hojas.push({ modelo, contrato, key: clavePar(modelo.id_recepcion_detalle, contrato.id_distribucion) });
  }
  return [...colegios.values()].map(colegio => ({ ...colegio, modelos: [...colegio.modelos.values()] }));
}

export function cantidadAsignadaGrupo(grupo, seleccion) {
  return grupo.hojas.reduce((total, hoja) => total + (leerCantidad(seleccion.get(hoja.key)) ?? 0), 0);
}

// Máximo posible para un colegio/modelo sin tomar unidades ya reservadas para otros colegios.
export function capacidadGrupoDistribucion(grupo, seleccion) {
  const claves = new Set(grupo.hojas.map(hoja => hoja.key));
  const porLote = new Map();
  for (const hoja of grupo.hojas) {
    const id = hoja.modelo.id_recepcion_detalle;
    const actual = porLote.get(id) || { modelo: hoja.modelo, pendiente: 0 };
    actual.pendiente += Number(hoja.contrato.cantidad_pendiente) || 0;
    porLote.set(id, actual);
  }
  let maximo = 0;
  for (const [id, grupoLote] of porLote) {
    const otras = [...seleccion].reduce((suma, [key, valor]) => key !== '' && !claves.has(key)
      && Number(key.split(':')[0]) === Number(id) ? suma + (leerCantidad(valor) ?? 0) : suma, 0);
    maximo += Math.min(grupoLote.pendiente, Math.max(0, Number(grupoLote.modelo.cantidad_disponible) - otras));
  }
  return maximo;
}

// Ajusta el total visible de una fila sin modificar las asignaciones de otros colegios.
export function fijarCantidadGrupoDistribucion(grupo, objetivo, seleccion) {
  if (!Number.isInteger(objetivo) || objetivo < 0 || objetivo > capacidadGrupoDistribucion(grupo, seleccion)) return false;
  const claves = new Set(grupo.hojas.map(hoja => hoja.key));
  const anteriores = new Map(grupo.hojas.map(hoja => [hoja.key, leerCantidad(seleccion.get(hoja.key)) ?? 0]));
  for (const key of claves) seleccion.delete(key);
  const capacidadLote = new Map();
  for (const hoja of grupo.hojas) {
    const id = hoja.modelo.id_recepcion_detalle;
    if (capacidadLote.has(id)) continue;
    const otras = [...seleccion].reduce((suma, [key, valor]) => Number(key.split(':')[0]) === Number(id) ? suma + (leerCantidad(valor) ?? 0) : suma, 0);
    capacidadLote.set(id, Math.max(0, Number(hoja.modelo.cantidad_disponible) - otras));
  }
  let restante = objetivo;
  const asignadas = new Map();
  for (const hoja of grupo.hojas) {
    const id = hoja.modelo.id_recepcion_detalle;
    const cantidad = Math.min(anteriores.get(hoja.key), Number(hoja.contrato.cantidad_pendiente) || 0, capacidadLote.get(id), restante);
    asignadas.set(hoja.key, cantidad);
    capacidadLote.set(id, capacidadLote.get(id) - cantidad);
    restante -= cantidad;
  }
  for (const hoja of grupo.hojas) {
    if (!restante) break;
    const id = hoja.modelo.id_recepcion_detalle;
    const actual = asignadas.get(hoja.key) || 0;
    const adicional = Math.min((Number(hoja.contrato.cantidad_pendiente) || 0) - actual, capacidadLote.get(id), restante);
    asignadas.set(hoja.key, actual + adicional);
    capacidadLote.set(id, capacidadLote.get(id) - adicional);
    restante -= adicional;
  }
  if (restante) return false;
  for (const [key, cantidad] of asignadas) if (cantidad > 0) seleccion.set(key, cantidad);
  return true;
}

export function limitarIndiceColegio(indice, cantidadColegios) {
  const ultimo = Math.max(0, Math.trunc(Number(cantidadColegios) || 0) - 1);
  return Math.max(0, Math.min(ultimo, Math.trunc(Number(indice) || 0)));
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
      get('[data-total-ordenes]').textContent = num(visibles.length);
      const filasPagina = paginacionOrdenes.paginate(visibles, `${filtro.value}|${texto}`);
      get('[data-tarjetas-ordenes]').innerHTML = filasPagina.map(o => `<article class="distribucion-orden-card">
        <div class="distribucion-orden-identidad"><span class="distribucion-orden-icono" aria-hidden="true"><i class="bi bi-building"></i></span><div class="distribucion-orden-datos">
          <h3>${esc(o.colegios || 'Colegio sin identificar')}</h3><p class="distribucion-orden-codigo">${esc(o.codigo_orden)} · ${esc(fechaCorta(o.fecha_emision))}</p><span class="distribucion-orden-proveedor"><span>Proveedor</span><strong>${esc(o.proveedor)}</strong></span>
        </div></div><div class="distribucion-orden-estado">${badge(o.estado_distribucion)}</div>
        <dl class="distribucion-orden-metricas"><div><dt>Conforme recibido</dt><dd>${num(o.cantidad_conforme)}</dd></div><div><dt>Distribuido</dt><dd>${num(o.cantidad_distribuida)}</dd></div><div><dt>Pendiente</dt><dd>${num(o.cantidad_pendiente)}</dd></div></dl>
        <div class="distribucion-orden-accion"><a class="btn-secondary-action distribucion-link" href="#/distribucion?orden=${o.id_orden}"><i class="bi bi-box-arrow-in-right" aria-hidden="true"></i> Abrir</a></div>
      </article>`).join('');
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
    return cargar;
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
      history.replaceState(null, '', lote.id_solicitud
        ? `#/distribucion?solicitud=${lote.id_solicitud}` : `#/distribucion?orden=${lote.id_orden}`);
      mostrarVista(lote.id_solicitud ? 'ordenes' : 'orden');
      const recargar = lote.id_solicitud ? await iniciarListaOrdenes() : await iniciarDetalleOrden(lote.id_orden);
      abrirDistribucion(idRecepcion, { datos: lote, alRegistrar: recargar });
    } catch (error) {
      mostrarCarga('[data-estado-lote]', null, error.status === 404 ? 'La recepción no existe.' : error.message, true);
    }
  }

  // ── Modal «Distribuir a colegios»: asignación por colegio con límites de lote y contrato ──
  async function abrirDistribucion(idRecepcion, { idDetalle = null, datos = null, alRegistrar = async () => {} } = {}) {
    let lote = datos;
    try { if (!lote) lote = (await http(`${API}/recepciones/${idRecepcion}`)).data; } catch (error) { showToast(error.message, 'error'); return; }
    // Solo los contratos con cantidad pendiente admiten unidades.
    const vistaLote = { ...lote, modelos: lote.modelos.filter(m => (!idDetalle || m.id_recepcion_detalle === idDetalle) && m.cantidad_disponible > 0)
      .map(m => ({ ...m, completados: m.contratos.filter(c => !c.cantidad_pendiente).length, contratos: m.contratos.filter(c => c.cantidad_pendiente > 0) })) };
    const seleccion = new Map();
    const colegios = agruparDistribucionPorColegio(vistaLote.modelos);
    let colegioActual = 0;
    const borradores = new Map();
    const gruposDelColegio = () => colegios[colegioActual]?.modelos || [];
    const idGrupo = grupo => `dist-grupo-${normalizar(grupo.key).replace(/[^a-z0-9]+/g, '-')}`;
    const totalGrupo = grupo => cantidadAsignadaGrupo(grupo, seleccion);
    const totalPendiente = vistaLote.modelos.reduce((s, m) => s + m.contratos.reduce((pendiente, contrato) =>
      pendiente + (Number(contrato.cantidad_pendiente) || 0), 0), 0);
    const cantidades = () => new Map([...seleccion].map(([key, value]) => [key, leerCantidad(value)]));
    const cuerpo = cuerpoModal(`<div class="dist-wizard" data-dist-wizard>
      <div class="dist-overall-summary"><div><span>Unidades asignadas</span><strong data-total-progress></strong></div><div><span>Pendientes de asignación</span><strong>${num(totalPendiente)}</strong></div></div>
      <div class="dist-overall-track" role="progressbar" aria-label="Unidades asignadas" aria-valuemin="0" aria-valuemax="${totalPendiente}" aria-valuenow="0"><span data-overall-bar></span></div>
      ${!lote.habilitada ? `<p class="distribucion-alertas" role="alert">La orden está en estado ${esc(lote.estado_orden)} y no admite nuevas distribuciones.</p>` : ''}
      <section class="dist-college-section"><div class="dist-college-heading"><span class="dist-college-icon" aria-hidden="true"><i class="bi bi-mortarboard"></i></span><div class="dist-college-picker" data-college-picker></div><span class="dist-college-status" data-college-status></span></div></section>
      <section class="dist-products-section"><header><h3>Productos del colegio</h3><button type="button" class="dist-complete-college" data-complete-college>Completar cantidades</button></header><div class="dist-products-list" data-products-list></div></section>
      <nav class="dist-school-nav" data-school-navigation aria-label="Navegación de colegios"${colegios.length <= 1 ? ' hidden' : ''}><button type="button" class="btn-cancel" data-school-previous>← Anterior</button><span data-school-position></span><button type="button" class="btn-cancel" data-school-next>Siguiente →</button></nav>
      <div class="dist-modal-summary"><span data-dist-status></span><strong data-dist-pending></strong></div>
      <details class="dist-observation"><summary>Agregar observación (opcional)</summary><div><input class="input-custom" id="distribucionObservacion" type="text" maxlength="255" autocomplete="off"><small class="field-error" id="err-distribucionObservacion" role="alert"></small></div></details>
    </div>`);
    const wizard = cuerpo.querySelector('[data-dist-wizard]');
    const productos = wizard.querySelector('[data-products-list]');
    const colegioStatus = wizard.querySelector('[data-college-status]');
    const picker = wizard.querySelector('[data-college-picker]');
    if (colegios.length > 1) picker.innerHTML = `<label class="dist-college-label" for="distSchoolSelect">Colegio</label><select class="input-custom" id="distSchoolSelect" data-school-select aria-label="Seleccionar colegio">${colegios.map((c,i)=>`<option value="${i}">${esc(c.nombre)}</option>`).join('')}</select>`;
    else picker.innerHTML = `<strong>${esc(colegios[0]?.nombre || 'Colegio')}</strong>`;
    const selectorColegio = picker.querySelector('[data-school-select]');
    const navegacionColegios = wizard.querySelector('[data-school-navigation]');
    const anteriorColegio = wizard.querySelector('[data-school-previous]');
    const siguienteColegio = wizard.querySelector('[data-school-next]');
    const posicionColegio = wizard.querySelector('[data-school-position]');
    const actualizarNavegacionColegios = () => {
      if (!colegios.length) return;
      posicionColegio.textContent = `Colegio ${colegioActual + 1} de ${colegios.length}`;
      anteriorColegio.disabled = colegioActual === 0;
      siguienteColegio.disabled = colegioActual >= colegios.length - 1;
    };
    const renderColegio = () => {
      const actual = colegios[colegioActual];
      if (!actual) { productos.innerHTML = '<p class="distribucion-vacio">No hay colegios con productos pendientes.</p>'; colegioStatus.textContent = ''; return; }
      productos.innerHTML = actual.modelos.map(grupo => {
        const key = idGrupo(grupo), assigned = totalGrupo(grupo), need = grupo.hojas.reduce((s,h)=>s+(Number(h.contrato.cantidad_pendiente)||0),0);
        const draft = borradores.get(grupo.key), raw = draft ? draft.valor : String(assigned), complete = need > 0 && assigned >= need;
        return `<article class="dist-product-row" data-product-row="${esc(key)}"><div class="dist-product-name"><strong>${esc(grupo.nombre)}</strong><span>Necesita ${num(need)}</span></div><div class="dist-product-controls"><button type="button" data-group-step="-1" data-group="${esc(grupo.key)}" aria-label="Quitar una unidad" ${assigned<=0||!lote.habilitada?'disabled':''}>−</button><input class="input-custom" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${esc(raw)}" data-group-input="${esc(grupo.key)}" aria-label="Unidades asignadas: ${esc(grupo.nombre)}" ${!lote.habilitada?'disabled':''}><button type="button" data-group-step="1" data-group="${esc(grupo.key)}" aria-label="Agregar una unidad" ${assigned>=capacidadGrupoDistribucion(grupo,seleccion)||!lote.habilitada?'disabled':''}>+</button><span class="dist-product-check" data-group-check${complete?'':' hidden'} aria-label="Cantidad completa"><i class="bi bi-check-circle-fill" aria-hidden="true"></i></span></div><small class="field-error" data-group-error="${esc(grupo.key)}" role="alert">${esc(draft?.mensaje || '')}</small></article>`;
      }).join('') || '<p class="distribucion-vacio">Este colegio no tiene modelos pendientes.</p>';
      actualizarColegioActual();
    };
    let payloadPendiente = null; // se conserva tras un error de red para reintentar sin duplicar
    let enviando = false;

    const actualizarColegioActual = () => {
      const actual = colegios[colegioActual];
      if (!actual) return;
      const requeridas = actual.modelos.reduce((suma, grupo) => suma + grupo.hojas.reduce((s, h) => s + (Number(h.contrato.cantidad_pendiente) || 0), 0), 0);
      const asignadas = actual.modelos.reduce((suma, grupo) => suma + totalGrupo(grupo), 0);
      colegioStatus.textContent = asignadas >= requeridas && requeridas ? 'Completo' : asignadas ? 'Parcial' : 'Pendiente';
      colegioStatus.dataset.state = asignadas >= requeridas && requeridas ? 'complete' : asignadas ? 'partial' : 'pending';
      wizard.querySelector('[data-complete-college]').disabled = !lote.habilitada || !actual.modelos.length;
      for (const grupo of actual.modelos) {
        const row = productos.querySelector(`[data-product-row="${idGrupo(grupo)}"]`);
        if (!row) continue;
        const assigned = totalGrupo(grupo);
        const need = grupo.hojas.reduce((s, h) => s + (Number(h.contrato.cantidad_pendiente) || 0), 0);
        const capacity = capacidadGrupoDistribucion(grupo, seleccion);
        const input = row.querySelector('[data-group-input]');
        const draft = borradores.get(grupo.key);
        const value = draft ? draft.valor : String(assigned);
        if (input !== document.activeElement && !draft) input.value = value;
        input.setAttribute('aria-invalid', String(Boolean(draft)));
        row.querySelector('[data-group-check]').hidden = !(need > 0 && assigned >= need);
        row.querySelector('[data-group-step="-1"]').disabled = !lote.habilitada || assigned <= 0;
        row.querySelector('[data-group-step="1"]').disabled = !lote.habilitada || assigned >= capacity;
        const error = row.querySelector('[data-group-error]');
        error.textContent = draft?.mensaje || '';
        error.hidden = !draft;
      }
    };

    const actualizarResumen = () => {
      const { errores, total } = validarDistribucionLote(vistaLote, cantidades());
      const invalido = borradores.size > 0;
      const faltan = Math.max(0, totalPendiente - total);
      wizard.querySelector('[data-total-progress]').textContent = `${num(total)} de ${num(totalPendiente)} asignadas`;
      wizard.querySelector('[data-overall-bar]').style.width = `${totalPendiente ? Math.min(100, Math.round(total * 100 / totalPendiente)) : 0}%`;
      const track = wizard.querySelector('[role="progressbar"]');
      track.setAttribute('aria-valuenow', String(total));
      wizard.querySelector('[data-dist-status]').textContent = faltan ? `Faltan ${num(faltan)} unidades por asignar` : totalPendiente ? 'Todos los productos asignados' : 'No hay unidades pendientes';
      wizard.querySelector('[data-dist-pending]').textContent = faltan ? `${num(faltan)} pendientes` : 'Completo';
      revisar.disabled = !lote.habilitada || total === 0 || errores.length > 0 || invalido;
      actualizarColegioActual();
    };

    const seleccionarColegio = indice => {
      if (!colegios.length) return;
      colegioActual = limitarIndiceColegio(indice, colegios.length);
      if (selectorColegio) selectorColegio.value = String(colegioActual);
      renderColegio();
      actualizarNavegacionColegios();
      actualizarResumen();
    };

    const fijarGrupo = (grupo, value) => {
      if (!lote.habilitada || !Number.isInteger(value) || value < 0 || value > capacidadGrupoDistribucion(grupo, seleccion)) return false;
      if (!fijarCantidadGrupoDistribucion(grupo, value, seleccion)) return false;
      borradores.delete(grupo.key);
      payloadPendiente = null;
      actualizarResumen();
      return true;
    };

    const leerInputGrupo = input => {
      const grupo = gruposDelColegio().find(g => g.key === input.dataset.groupInput);
      if (!grupo) return;
      const value = leerCantidad(input.value);
      const max = capacidadGrupoDistribucion(grupo, seleccion);
      if (value === null) borradores.set(grupo.key, { valor: input.value, mensaje: 'Escribe un número entero igual o mayor que cero.' });
      else if (value > max) borradores.set(grupo.key, { valor: input.value, mensaje: `Máximo ${num(max)} unidades disponibles para este colegio.` });
      else fijarGrupo(grupo, value);
      if (borradores.has(grupo.key)) payloadPendiente = null;
      actualizarResumen();
    };

    cuerpo.addEventListener('input', event => {
      if (event.target.matches('[data-group-input]')) leerInputGrupo(event.target);
      if (event.target.id === 'distribucionObservacion') clearErrors(['distribucionObservacion']);
    });
    cuerpo.addEventListener('change', event => {
      if (event.target.matches('[data-school-select]')) {
        seleccionarColegio(Number(event.target.value));
      } else if (event.target.matches('[data-group-input]')) {
        leerInputGrupo(event.target);
        if (!borradores.has(event.target.dataset.groupInput)) event.target.value = String(totalGrupo(gruposDelColegio().find(g => g.key === event.target.dataset.groupInput)) || 0);
      }
    });
    cuerpo.addEventListener('wheel', event => {
      const input = event.target.closest('[data-group-input]');
      if (!input || !event.deltaY) return;
      event.preventDefault();
      const grupo = gruposDelColegio().find(g => g.key === input.dataset.groupInput);
      if (grupo) fijarGrupo(grupo, Math.max(0, Math.min(capacidadGrupoDistribucion(grupo, seleccion), totalGrupo(grupo) + (event.deltaY < 0 ? 1 : -1))));
    }, { passive: false });
    cuerpo.addEventListener('click', event => {
      if (event.target.closest('[data-school-previous]')) seleccionarColegio(colegioActual - 1);
      if (event.target.closest('[data-school-next]')) seleccionarColegio(colegioActual + 1);
      const step = event.target.closest('[data-group-step]');
      if (step) {
        const grupo = gruposDelColegio().find(g => g.key === step.dataset.group);
        if (grupo) fijarGrupo(grupo, Math.max(0, Math.min(capacidadGrupoDistribucion(grupo, seleccion), totalGrupo(grupo) + Number(step.dataset.groupStep))));
      }
      if (event.target.closest('[data-complete-college]')) {
        for (const grupo of gruposDelColegio()) fijarGrupo(grupo, capacidadGrupoDistribucion(grupo, seleccion));
      }
    });

    const cancelar = modal.createButton('Cancelar selección', 'btn-cancel', () => modal.close());
    const revisar = modal.createButton('Revisar distribución', 'btn-primary-action', () => revisarDistribucion());
    revisar.dataset.requiresPermission = 'distribucion.registrar';
    const titulo = 'Distribuir a colegios';
    const abrirFormulario = () => modal.open(titulo, `${lote.proveedor} · ${lote.codigo_lote}`, cuerpo, [cancelar, revisar]);

    async function revisarDistribucion() {
      clearErrors(['distribucionObservacion']);
      const nota = cuerpo.querySelector('#distribucionObservacion').value.trim();
      if (nota.length > 255) { setError('distribucionObservacion', 'err-distribucionObservacion', 'Máximo 255 caracteres.'); return; }
      const { errores, items, total } = validarDistribucionLote(vistaLote, cantidades());
      if (borradores.size) { showToast('Corrige las cantidades marcadas antes de continuar.', 'warning'); actualizarResumen(); return; }
      if (errores.length || !total) {
        if (!total) {
          showToast('Indica las cantidades que vas a asignar antes de continuar.', 'warning');
        }
        actualizarResumen();
        return;
      }
      const payload = payloadPendiente || construirPayload(items, lote.pares, nota);
      const resumenColegios = new Map();
      for (const item of items) {
        const modelo = vistaLote.modelos.find(m => m.id_recepcion_detalle === item.id_recepcion_detalle);
        const contrato = modelo?.contratos.find(c => c.id_distribucion === item.id_distribucion);
        if (!modelo || !contrato) continue;
        const idColegio = contrato.id_contrato_api ?? contrato.id_contrato;
        const keyColegio = idColegio != null ? `colegio:${idColegio}` : `nombre:${normalizar(contrato.colegio)}`;
        if (!resumenColegios.has(keyColegio)) resumenColegios.set(keyColegio, { nombre: contrato.colegio || 'Colegio sin nombre', modelos: new Map() });
        const colegio = resumenColegios.get(keyColegio);
        const idModelo = contrato.id_modelo_contrato ?? modelo.id_modelo ?? modelo.id_recepcion_detalle;
        const keyModelo = String(idModelo);
        if (!colegio.modelos.has(keyModelo)) colegio.modelos.set(keyModelo, { nombre: modelo.modelo, cantidad: 0 });
        colegio.modelos.get(keyModelo).cantidad += item.cantidad;
      }
      const grupos = [...resumenColegios.values()];
      const modelosIncluidos = new Set(items.map(item => {
        const modelo = vistaLote.modelos.find(m => m.id_recepcion_detalle === item.id_recepcion_detalle);
        const contrato = modelo?.contratos.find(c => c.id_distribucion === item.id_distribucion);
        return contrato?.id_modelo_contrato ?? modelo?.id_modelo ?? item.id_recepcion_detalle;
      })).size;
      const cantidadColegios = grupos.length;
      const quedan = totalPendiente-total;
      const completa = quedan === 0;
      const review = cuerpoModal(`<section class="dist-review">
        <div class="dist-review-heading"><span class="dist-review-icon" aria-hidden="true"><i class="bi bi-shop"></i></span><div><strong>${esc(lote.proveedor)}</strong><small>Recepción ${esc(lote.codigo_lote)} · Orden ${esc(lote.codigo_orden)}</small></div></div>
        <div class="dist-review-kpis"><div><span><i class="bi bi-box-seam" aria-hidden="true"></i> Unidades</span><strong>${num(total)}</strong></div><div><span><i class="bi bi-grid" aria-hidden="true"></i> Modelos</span><strong>${num(modelosIncluidos)}</strong></div><div><span><i class="bi bi-building" aria-hidden="true"></i> Colegios</span><strong>${num(cantidadColegios)}</strong></div></div>
        <div class="dist-review-section-heading"><strong>Distribución por colegio</strong><button type="button" class="dist-show-more" data-review-toggle aria-expanded="true">Contraer modelos</button></div>
        <div class="dist-review-list" data-review-list>${grupos.map(colegio=>`<section class="dist-review-school"><header><span class="dist-review-school-name"><i class="bi bi-building" aria-hidden="true"></i><strong>${esc(colegio.nombre)}</strong></span><b>${num([...colegio.modelos.values()].reduce((s,m)=>s+m.cantidad,0))} uds.</b></header><div class="dist-review-models">${[...colegio.modelos.values()].map(modelo=>`<div class="dist-review-row"><span>${esc(modelo.nombre)}</span><strong>${num(modelo.cantidad)}</strong></div>`).join('')}</div></section>`).join('')}</div>
        <p class="dist-review-status ${completa?'is-complete':'is-pending'}"><i class="bi ${completa?'bi-check-circle-fill':'bi-info-circle'}" aria-hidden="true"></i>${completa?'Todas las unidades están asignadas correctamente.':`Aún quedan ${num(quedan)} unidades pendientes por asignar.`}</p>${nota?`<p class="dist-review-note">${esc(nota)}</p>`:''}</section>`);
      const toggle = review.querySelector('[data-review-toggle]');
      toggle?.addEventListener('click',()=>{const expand=toggle.getAttribute('aria-expanded')!=='true';review.querySelectorAll('.dist-review-models').forEach(list=>{list.hidden=!expand;});toggle.setAttribute('aria-expanded',String(expand));toggle.textContent=expand?'Contraer modelos':'Expandir modelos';});
      const volver = modal.createButton('Volver a editar', 'btn-cancel', abrirFormulario);
      const confirmar = modal.createButton('Confirmar distribución', 'btn-primary-action', () => registrar(payload));
      confirmar.dataset.requiresPermission='distribucion.registrar';
      modal.open('Revisar distribución', '', review, [volver, confirmar]);
    }

    async function registrar(payload) {
      if (enviando) return;
      enviando = true;
      payloadPendiente = payload;
      try {
        const endpoint = lote.id_solicitud
          ? `${API}/solicitudes/${lote.id_solicitud}/asignaciones`
          : `${API}/ordenes/${lote.id_orden}/asignaciones`;
        const { data } = await http(endpoint, 'POST', payload);
        payloadPendiente = null;
        modal.close();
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

    renderColegio();
    actualizarNavegacionColegios();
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
