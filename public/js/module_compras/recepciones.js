import { http, formatNumber, showToast, setError, clearErrors } from '../utils.js';
import { hasPermission } from '../auth.js';
import { receiptEligible } from './workflowRules.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { porcentajeCumplimiento } from '../shared/cumplimientoRecepcion.js';
import { claseEstado } from './ordenesCompraUi.js';
import { ESTADOS_RECEPCION, TIPOS_INCIDENCIA, estadoRecepcion, filtrarListaRecepciones, proveedoresDeLista } from './filtrosRecepciones.js';
import { puedeDistribuirRecepcion, rutaDistribuirLote } from '../shared/distribucionCalculos.js';
import { createCajasEditor } from '../components/cajasEditor.js';
import { rutaConsultaCaja, rutaEtiquetasCajas } from '../shared/cajasCalculos.js';
import { etiquetar, tabla } from './distribucion.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const entero = value => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) <= 1000000;
const uuid = () => globalThis.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
  const random = Math.random() * 16 | 0;
  return (char === 'x' ? random : (random & 3 | 8)).toString(16);
});
const fechaHora = value => {
  const raw = String(value || '').replace(' ', 'T');
  const date = new Date(/[zZ]|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}-05:00`);
  return Number.isNaN(date.getTime()) ? String(value || '') : new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima',
  }).format(date);
};
const fechaCorta = value => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value || '');
};

export function normalizarIncidenciasUi(incidencias, recibidas) {
  const totalRecibidas = Number(recibidas);
  if (!Array.isArray(incidencias) || incidencias.length > 20 || !entero(String(totalRecibidas))) {
    throw new Error('Revisa las incidencias y las unidades que llegaron.');
  }
  const normalizadas = incidencias.map(issue => {
    const tipo = String(issue?.tipo || '').trim();
    const cantidad_afectada = Number(issue?.cantidad_afectada);
    const descripcion = String(issue?.descripcion || '').trim();
    if (!['Daño', 'Modelo incorrecto'].includes(tipo) || !entero(String(cantidad_afectada)) || cantidad_afectada < 1) {
      throw new Error('Cada incidencia debe tener un motivo y una cantidad mayor que cero.');
    }
    if (descripcion.length > 1000) throw new Error('La observación de una incidencia no puede superar 1000 caracteres.');
    return { tipo, cantidad_afectada, descripcion: descripcion || null };
  });
  if (normalizadas.reduce((sum, issue) => sum + issue.cantidad_afectada, 0) > totalRecibidas) {
    throw new Error('Las unidades con problemas no pueden superar las unidades que llegaron.');
  }
  return normalizadas;
}

export async function init() {
  const root = document.getElementById('recepcionesModulo');
  if (!root) return;
  // Sin recepciones.registrar la pantalla es de consulta: no hay pestaña de registro, ni
  // reposiciones, ni confirmación o cancelación de lotes (el backend también las rechaza).
  const puedeEscribir = () => hasPermission('recepciones.registrar');
  const get = selector => root.querySelector(selector);
  const [routePath, queryString = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(queryString);
  const solicitudFiltro = params.get('solicitud');
  const ordenId = params.get('orden');
  const solicitudId = solicitudFiltro && !ordenId ? solicitudFiltro : null;
  const recepcionConsolidada = Boolean(solicitudId);
  const submodule = ['recepciones/registrar', 'recepciones/entradas', 'recepciones/incidencias'].includes(routePath) ? routePath : 'recepciones';
  const routeForTab = name => `recepciones/${name === 'historial' ? 'entradas' : name === 'incidencias' ? 'incidencias' : 'registrar'}`;
  const detailHash = (page, order = ordenId) => `#/${page}${order ? `?orden=${encodeURIComponent(order)}&solicitud=${encodeURIComponent(solicitudFiltro || '')}` : solicitudFiltro ? `?solicitud=${encodeURIComponent(solicitudFiltro)}` : ''}`;
  let data;
  let lineasFormulario = [];
  let pendingKey = null;
  let activeListTab = submodule === 'recepciones/entradas' ? 'historial' : submodule === 'recepciones/incidencias' ? 'incidencias' : 'por-recibir';
  const incidentDrafts = new Map();
  // Cajas físicas: obligatorias en la interfaz para registrar recepciones y reposiciones.
  // Las cantidades por modelo se calculan desde las cajas (ver sincronizarDesdeCajas).
  let editorRecepcion = null, editorReposicion = null;
  editorRecepcion = createCajasEditor(get('[data-cajas-recepcion]'), { modo: 'recepcion',
    claveRecepcion: recepcionConsolidada ? 'id_modelo' : 'id_orden_detalle', duplicable: false,
    ocultarModelosCompletados: true, onChange: () => sincronizarDesdeCajas() });
  editorReposicion = createCajasEditor(get('[data-cajas-reposicion]'), { modo: 'reposicion', onChange: () => sincronizarReposicionDesdeCajas() });
  let reviewReady = false;
  let reposicionAbierta = false;
  let busy = false;
  let activeTab = submodule === 'recepciones/entradas' ? 'historial'
    : submodule === 'recepciones/incidencias' ? 'incidencias' : 'registrar';

  const setTab = name => {
    activeTab = name;
    root.querySelectorAll('[data-tab]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.tab === name)));
    root.querySelectorAll('[data-panel]').forEach(panel => { panel.hidden = panel.dataset.panel !== name; });
  };
  const total = (values, prop) => values.reduce((sum, row) => sum + Number(row[prop] || 0), 0);
  const mensaje = (selector, value, error = false) => {
    const el = get(selector);
    el.textContent = value;
    el.classList.toggle('recepciones-error', error);
    el.hidden = !value;
  };

  // Filtros de la lista: se conservan al volver del detalle o cambiar de submódulo.
  const claveFiltros = 'ishume.recepciones.filtros';
  const filtroListaEl = {
    busqueda: get('[data-list-search]'), proveedor: get('[data-filtro-proveedor]'),
    estado: get('[data-filtro-estado]'), tipo: get('[data-filtro-tipo]'),
  };
  filtroListaEl.estado.append(...ESTADOS_RECEPCION.map(valor => new Option(valor, valor)));
  filtroListaEl.tipo.append(...TIPOS_INCIDENCIA.map(valor => new Option(valor, valor)));
  let filtrosGuardados = {};
  try { filtrosGuardados = JSON.parse(sessionStorage.getItem(claveFiltros) || '{}') || {}; } catch { filtrosGuardados = {}; }
  filtroListaEl.busqueda.value = typeof filtrosGuardados.busqueda === 'string' ? filtrosGuardados.busqueda.slice(0, 200) : '';
  filtroListaEl.estado.value = ESTADOS_RECEPCION.includes(filtrosGuardados.estado) ? filtrosGuardados.estado : '';
  filtroListaEl.tipo.value = TIPOS_INCIDENCIA.includes(filtrosGuardados.tipo) ? filtrosGuardados.tipo : '';
  // El proveedor se restaura al conocer la lista (sus opciones salen de los pedidos cargados).
  let proveedorGuardado = typeof filtrosGuardados.proveedor === 'string' ? filtrosGuardados.proveedor : '';
  const filtrosLista = () => ({
    busqueda: filtroListaEl.busqueda.value, proveedor: filtroListaEl.proveedor.value,
    // En Incidencias todos los pedidos están en «Reposición pendiente»: allí se filtra por tipo.
    estado: activeListTab === 'incidencias' ? '' : filtroListaEl.estado.value,
    tipo: activeListTab === 'incidencias' ? filtroListaEl.tipo.value : '',
  });
  function guardarFiltros() {
    try { sessionStorage.setItem(claveFiltros, JSON.stringify({ busqueda: filtroListaEl.busqueda.value,
      proveedor: filtroListaEl.proveedor.value, estado: filtroListaEl.estado.value, tipo: filtroListaEl.tipo.value })); } catch { /* sin almacenamiento */ }
  }
  function opcionesProveedor(ordenes) {
    const actual = proveedorGuardado || filtroListaEl.proveedor.value;
    const nombres = proveedoresDeLista(ordenes);
    filtroListaEl.proveedor.replaceChildren(new Option('Todos los proveedores', ''), ...nombres.map(nombre => new Option(nombre, nombre)));
    filtroListaEl.proveedor.value = nombres.includes(actual) ? actual : '';
    proveedorGuardado = '';
  }

  function renderListaOrdenes(ordenes) {
    const base = ordenes.filter(o => o.estado_orden !== 'Cancelada' && o.estado_solicitud !== 'Cancelada');
    const open = base.filter(o => receiptEligible(o.estado_orden) && Number(o.cantidad_pendiente_entrega) > 0);
    const issues = base.filter(o => o.cantidad_por_reponer > 0);
    opcionesProveedor(base);
    filtroListaEl.estado.hidden = activeListTab === 'incidencias';
    filtroListaEl.tipo.hidden = activeListTab !== 'incidencias';
    const pestana = activeListTab === 'historial' ? base.filter(o => o.cantidad_entradas > 0) : activeListTab === 'incidencias' ? issues : open;
    const criterios = filtrosLista();
    const rows = filtrarListaRecepciones(pestana, criterios);
    const conFiltros = Object.values(criterios).some(valor => String(valor || '').trim());
    get('[data-resumen-pedidos]').textContent = formatNumber(open.length);
    get('[data-resumen-unidades]').textContent = formatNumber(total(open,'cantidad_por_completar'));
    get('[data-resumen-incidencias]').textContent = formatNumber(issues.reduce((n,o)=>n+Number(o.cantidad_por_reponer||0),0));
    root.querySelectorAll('[data-list-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.listTab===activeListTab)));
    get('[data-listado-vacio]').hidden=rows.length>0;
    get('[data-listado-vacio]').textContent=pestana.length&&conFiltros?'No hay pedidos que coincidan con los filtros seleccionados.':'No hay pedidos para mostrar.';
    const groups=new Map(); for(const o of rows){if(!groups.has(o.proveedor))groups.set(o.proveedor,[]);groups.get(o.proveedor).push(o);}
    get('[data-lista-ordenes]').innerHTML=[...groups].map(([supplier,orders])=>{
      const consolidadas=orders.filter(order=>Number(order.cantidad_pedidos)>1).length;
      const originales=orders.reduce((sum,order)=>sum+(Number(order.cantidad_pedidos)>1?Number(order.cantidad_pedidos):1),0);
      const etiquetaOrdenes=consolidadas
        ? `${formatNumber(consolidadas)} ${consolidadas===1?'orden consolidada':'órdenes consolidadas'}${consolidadas<orders.length?` + ${formatNumber(orders.length-consolidadas)} ${orders.length-consolidadas===1?'orden individual':'órdenes individuales'}`:''}`
        : `${formatNumber(orders.length)} ${orders.length===1?'orden':'órdenes'}`;
      return `<section class="recepciones-proveedor-card"><header><div class="recepciones-proveedor-identidad"><span class="recepciones-proveedor-icono" aria-hidden="true"><i class="bi bi-shop"></i></span><h2>${esc(supplier)}</h2></div><span class="recepciones-proveedor-conteo">${etiquetaOrdenes} · ${formatNumber(originales)} ${originales===1?'pedido original':'pedidos originales'}</span></header><div class="recepciones-pedidos-lista">${orders.map(o=>{
      const enabled=receiptEligible(o.estado_orden);
      const pendienteEntrega=Number(o.cantidad_pendiente_entrega||0);
      const porReponer=Number(o.cantidad_por_reponer||0);
      const status=estadoRecepcion(o);
      const schools=String(o.colegios||'').split(' / ').filter(Boolean);
      const progreso=porcentajeCumplimiento(o.cantidad_cumplida,o.cantidad_pedida);
      const actionAttrs=`data-abrir-orden="${o.id_orden}" data-solicitud="${o.id_solicitud}"`;
      let actions='';
      if(activeListTab==='historial') actions=`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="entradas">Ver entradas <span aria-hidden="true">→</span></button>`;
      else if(activeListTab==='incidencias') actions=`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="incidencias">Ver incidencias <span aria-hidden="true">→</span></button>`;
      else if(!puedeEscribir()) actions=porReponer>0&&!(enabled&&pendienteEntrega>0)
        ?`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="incidencias">Ver incidencias <span aria-hidden="true">→</span></button>`
        :`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="entradas">Ver entradas <span aria-hidden="true">→</span></button>`;
      else if(enabled&&pendienteEntrega>0) {
        actions=`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="registrar">Registrar llegada <span aria-hidden="true">→</span></button>`;
        if(porReponer>0) actions+=`<button class="btn-secondary-action" type="button" ${actionAttrs} data-destino="incidencias">Registrar reposición</button>`;
      } else if(porReponer>0) actions=`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="incidencias">Registrar reposición <span aria-hidden="true">→</span></button>`;
      else actions=`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="entradas">Ver entradas <span aria-hidden="true">→</span></button>`;
      const alertaReponer=porReponer>0?`<span class="badge badge-warning recepciones-alerta-reposicion"><i class="bi bi-exclamation-circle" aria-hidden="true"></i>${formatNumber(porReponer)} ${porReponer===1?'unidad':'unidades'} por reponer</span>`:'';
      if(Number(o.cantidad_pedidos)>1){
        const requestAttrs=`data-abrir-solicitud="${o.id_solicitud}" data-destino="${activeListTab==='historial'?'entradas':activeListTab==='incidencias'?'incidencias':'registrar'}"`;
        let requestAction=activeListTab==='por-recibir'&&enabled&&puedeEscribir()&&pendienteEntrega>0
          ?`Registrar llegada <span aria-hidden="true">→</span>`:activeListTab==='incidencias'?'Ver incidencias <span aria-hidden="true">→</span>':'Ver entradas <span aria-hidden="true">→</span>';
        const included=(o.pedidos_incluidos||[]).map(item=>`<div class="recepciones-pedido-incluido"><i class="bi bi-file-earmark-text" aria-hidden="true"></i><div><strong>${esc(item.codigo)}</strong><span>${esc(item.colegios||'Colegio sin identificar')}</span></div></div>`).join('');
        return `<article class="recepciones-pedido-card recepciones-pedido-consolidado"><div class="recepciones-pedido-identidad"><div class="recepciones-pedido-codigo"><strong>${esc(o.codigo_solicitud||o.codigo_orden)}</strong><span class="badge ${claseEstado(status)}">${esc(status)}</span></div><div class="recepciones-colegios"><span>${formatNumber(o.cantidad_pedidos)} pedidos originales</span></div><span class="recepciones-fecha">Compra consolidada · ${esc(fechaCorta(o.fecha_emision))}</span><details class="recepciones-pedidos-incluidos"><summary><span>Pedidos incluidos</span><span class="recepciones-pedidos-incluidos-cantidad">${formatNumber((o.pedidos_incluidos||[]).length)}</span></summary><div class="recepciones-pedidos-incluidos-lista">${included}</div></details></div><div class="recepciones-pedido-centro"><div class="recepciones-pedido-metricas"><div><span>Modelos</span><strong>${formatNumber(o.cantidad_modelos)}</strong></div><div><span>Solicitadas</span><strong>${formatNumber(o.cantidad_pedida)}</strong></div><div><span>Recibidas</span><strong>${formatNumber(o.cantidad_recibida)}</strong></div><div><span>Pendientes</span><strong>${formatNumber(o.cantidad_pendiente_entrega)}</strong></div></div></div><div class="recepciones-pedido-final"><span class="badge ${claseEstado(status)}">${esc(status)}</span>${alertaReponer}<div class="recepciones-pedido-acciones"><button class="btn-primary-action" type="button" ${requestAttrs}>${requestAction}</button></div></div></article>`;
      }
      return `<article class="recepciones-pedido-card"><div class="recepciones-pedido-identidad"><div class="recepciones-pedido-codigo"><strong>${esc(o.codigo_orden)}</strong><span class="badge ${claseEstado(o.estado_orden)}">${esc(o.estado_orden)}</span></div><div class="recepciones-colegios">${schools.length?schools.map(school=>`<span>${esc(school)}</span>`).join(''):'<span>Colegio sin identificar</span>'}</div><span class="recepciones-fecha">Orden · ${esc(fechaCorta(o.fecha_emision))}</span></div><div class="recepciones-pedido-centro"><div class="recepciones-pedido-metricas"><div><span>Modelos</span><strong>${formatNumber(o.cantidad_modelos)}</strong></div><div><span>Solicitadas</span><strong>${formatNumber(o.cantidad_pedida)}</strong></div><div><span>Por completar</span><strong>${formatNumber(o.cantidad_por_completar)}</strong></div></div><div class="recepciones-progreso-resumen"><div class="recepciones-batch-summary"><span>Conformes originales: ${formatNumber(o.cantidad_conforme)}</span><span>Con incidencias originales: ${formatNumber(o.cantidad_problemas)}</span><span>Repuestas: ${formatNumber(o.cantidad_repuesta)}</span><span>Incidencias pendientes: ${formatNumber(o.cantidad_por_reponer)}</span></div><div class="recepciones-progress-info"><span>${Number(o.cantidad_conforme_reposicion)>0?'Cumplimiento (incluye reposiciones)':'Cumplimiento'}</span><strong>${formatNumber(o.cantidad_cumplida)} de ${formatNumber(o.cantidad_pedida)}</strong></div><div class="recepciones-pedido-progreso" role="progressbar" aria-label="Cumplimiento de la orden" aria-valuemin="0" aria-valuemax="${Number(o.cantidad_pedida)}" aria-valuenow="${Number(o.cantidad_cumplida)}" aria-valuetext="${Number(o.cantidad_cumplida)} de ${Number(o.cantidad_pedida)} unidades cumplidas"><span style="width:${progreso}%"></span></div></div></div><div class="recepciones-pedido-final"><span class="badge ${claseEstado(status)}">${status}</span>${alertaReponer}<div class="recepciones-pedido-acciones">${actions}</div></div></article>`;
    }).join('')}</div></section>`;
    }).join('');
    get('[data-listado]').hidden=false;get('[data-listado-contenido]').hidden=false;
  }  function renderResumen() {
    const pedidas = total(data.lineas, 'cantidad_pedida');
    const recibidasAntes = total(data.lineas, 'cantidad_recibida_acumulada');
    get('[data-order-title]').textContent = recepcionConsolidada ? (data.codigo || data.codigo_solicitud || '') : (data.ordenes[0]?.codigo || '');
    get('[data-order-subtitle]').textContent = data.proveedor;
    get('[data-pedidas]').textContent = formatNumber(pedidas);
    get('[data-recibido-anterior]').textContent = formatNumber(recibidasAntes);
    get('[data-conformes]').textContent = formatNumber(total(data.lineas, 'cantidad_conforme_acumulada'));
    get('[data-cumplidas]').textContent = `${formatNumber(total(data.lineas, 'cantidad_cumplida'))} de ${formatNumber(pedidas)}`;
    get('[data-incidencias-originales]').textContent = formatNumber(total(data.lineas, 'cantidad_problemas_acumulada'));
    get('[data-reposiciones-recibidas]').textContent = formatNumber(total(data.lineas, 'cantidad_repuesta_acumulada'));
    get('[data-incidencias-pendientes]').textContent = formatNumber(total(data.incidencias, 'por_reponer'));
    get('[data-pendientes]').textContent = formatNumber(total(data.lineas, 'cantidad_pendiente_entrega'));
    get('[data-total-recepciones]').textContent = formatNumber(data.recepciones.length);
    get('[data-total-lotes]').textContent = formatNumber(data.recepciones.length);
    get('[data-total-incidencias]').textContent = formatNumber(total(data.incidencias, 'por_reponer'));
    get('[data-recepciones-contenido]').hidden = false;
    // Sin unidades pendientes (o sin orden habilitada) no se muestra un formulario inactivo: se consulta el historial.
    const habilitada = data.lineas.some(line => line.puede_recibir && Number(line.cantidad_pendiente_entrega) > 0);
    const puedeRegistrar = habilitada && puedeEscribir();
    const todoRecibido = data.lineas.every(line => Number(line.cantidad_pendiente_entrega) === 0);
    get('[data-tab="registrar"]').hidden = !puedeRegistrar;
    const cerrado = get('[data-registro-cerrado]');
    cerrado.hidden = puedeRegistrar || !puedeEscribir();
    cerrado.textContent = puedeRegistrar ? '' : todoRecibido
      ? 'Esta orden ya recibió todas las unidades solicitadas. Consulta aquí los lotes registrados.'
      : 'Esta orden no está habilitada para registrar recepciones. Consulta aquí los lotes registrados.';
    if (!puedeRegistrar && activeTab === 'registrar') {
      activeTab = 'historial';
      window.history.replaceState(null, '', detailHash('recepciones/entradas'));
    }
    renderLineas(); renderHistorial(); renderIncidencias(); setTab(activeTab);
  }
  function renderLineas() {
    if (recepcionConsolidada) {
      const agrupadas = new Map();
      for (const line of data.lineas) {
        const id = Number(line.id_modelo);
        let group = agrupadas.get(id);
        if (!group) { group = { ...line, id_orden_detalle:id, cantidad_pedida:0,cantidad_recibida_acumulada:0,
          cantidad_conforme_acumulada:0,cantidad_por_completar:0,cantidad_pendiente_entrega:0,cantidad_pendiente:0,
          cantidad_repuesta_acumulada:0,cantidad_problemas_acumulada:0,puede_recibir:false }; agrupadas.set(id,group); }
        for (const field of ['cantidad_pedida','cantidad_recibida_acumulada','cantidad_conforme_acumulada','cantidad_por_completar',
          'cantidad_pendiente_entrega','cantidad_pendiente','cantidad_repuesta_acumulada','cantidad_problemas_acumulada']) group[field]+=Number(line[field]||0);
        group.puede_recibir ||= Boolean(line.puede_recibir);
      }
      lineasFormulario=[...agrupadas.values()];
    } else lineasFormulario=data.lineas;
    const groups=new Map();
    if (recepcionConsolidada) groups.set(Number(solicitudId),{codigo:data.codigo||data.codigo_solicitud,lineas:lineasFormulario});
    else for(const line of lineasFormulario){if(!groups.has(line.id_orden))groups.set(line.id_orden,{codigo:line.codigo_orden,lineas:[]});groups.get(line.id_orden).lineas.push(line);}
    const enabled=lineasFormulario.some(line=>line.puede_recibir);
    if(get('[data-agregar-caja-recepcion]'))get('[data-agregar-caja-recepcion]').disabled=!enabled;
    if(get('[data-llegada-parcial]'))get('[data-llegada-parcial]').disabled=!enabled;
    get('[data-lineas-recepcion]').innerHTML=[...groups].map(([id,group])=>`<section class="recepciones-orden-card"><header class="recepciones-orden-card-header"><h3>${recepcionConsolidada?'Modelos de esta compra':`Productos de ${esc(group.codigo)}`}</h3><span>${formatNumber(total(group.lineas,'cantidad_por_completar'))} por completar</span></header><div class="recepciones-table-scroll"><table class="recepciones-tabla recepciones-table-new"><thead><tr><th>Modelo</th><th>Pendiente antes del lote</th><th>Llegaron</th><th>Con problemas</th><th>Conformes</th></tr></thead><tbody>${group.lineas.map(line=>{const puedeRecibir=Boolean(line.puede_recibir)&&Number(line.cantidad_pendiente_entrega)>0;const porReponer=data.incidencias.filter(issue=>Number(issue.id_modelo)===Number(line.id_modelo)).reduce((sum,issue)=>sum+Number(issue.por_reponer||0),0);const detallePendiente=[Number(line.cantidad_pendiente_entrega)>0?`<span class="recepciones-pendiente-llegada">${formatNumber(line.cantidad_pendiente_entrega)} por llegar</span>`:'',porReponer>0?`<span class="recepciones-pendiente-reposicion">${formatNumber(porReponer)} por reponer</span>`:''].filter(Boolean).join('')||'Sin pendientes';return `<tr data-linea="${lineasFormulario.indexOf(line) >= 0 ? (recepcionConsolidada?line.id_modelo:line.id_orden_detalle) : line.id_orden_detalle}" data-receivable="${puedeRecibir}" data-pendiente="${line.cantidad_pendiente_entrega}" data-original-pendiente="${line.cantidad_pendiente_entrega}" data-pedida="${line.cantidad_pedida}" data-conforme-acumulado="${line.cantidad_conforme_acumulada}"><td data-label="Modelo"><strong>${esc(line.modelo)}</strong>${line.presentacion?`<small>${esc(line.presentacion)}</small>`:''}</td><td data-label="Pendiente antes del lote"><small class="recepciones-modelo-pendiente">${detallePendiente}</small></td><td data-label="Llegaron"><input class="recepciones-cantidad-calculada" type="number" min="0" max="${line.cantidad_pendiente_entrega}" step="1" value="0" data-recibidas aria-label="Unidades que llegaron (suma de las cajas)" readonly ${puedeRecibir?'':'disabled'}><button type="button" class="recepciones-issue-toggle" data-issue-toggle data-issue-line="${recepcionConsolidada?line.id_modelo:line.id_orden_detalle}" hidden>Agregar incidencia</button><small class="recepciones-issue-summary" data-issue-summary></small></td><td data-label="Con problemas"><input type="number" min="0" max="0" step="1" value="0" data-danadas aria-label="Unidades con problemas" readonly ${puedeRecibir?'':'disabled'}></td><td data-label="Conformes"><strong class="recepciones-bien" data-bien>0</strong></td></tr>`;}).join('')}</tbody></table></div></section>`).join('');
    get('[data-receipt-preview]').hidden=false;
    actualizaPreview();
    editorRecepcion.setModelos(lineasFormulario.filter(line=>line.puede_recibir&&Number(line.cantidad_pendiente_entrega)>0)
      .map(line=>({clave:recepcionConsolidada?line.id_modelo:line.id_orden_detalle,nombre:line.modelo,detalle:line.presentacion,maximo:Number(line.cantidad_pendiente_entrega)})));
  }
  // Totales de las cajas → fila de cada modelo. Las incidencias sin editar se generan por tipo desde las cajas;
  // las que el usuario describió se conservan y deben seguir sumando lo mismo que las cajas.
  function sincronizarDesdeCajas() {
    if (!editorRecepcion || !data) return;
    pendingKey = null;
    const totales = editorRecepcion.totales();
    const agregarCaja = get('[data-agregar-caja-recepcion]');
    if (agregarCaja) agregarCaja.disabled = !lineasFormulario.some(line => line.puede_recibir && Number(line.cantidad_pendiente_entrega) > 0) || !editorRecepcion.hayModelosDisponibles();
    for (const row of get('[data-lineas-recepcion]').querySelectorAll('[data-linea]')) {
      const id = Number(row.dataset.linea);
      const t = totales.get(id) || { cantidad_recibida: 0, cantidad_danada: 0, cantidad_incorrecta: 0 };
      row.querySelector('[data-recibidas]').value = String(t.cantidad_recibida);
      row.querySelector('[data-danadas]').value = String(t.cantidad_danada + t.cantidad_incorrecta);
      row.dataset.cajaDanadas = String(t.cantidad_danada);
      row.dataset.cajaIncorrectas = String(t.cantidad_incorrecta);
      const saved = incidentDrafts.get(id);
      if (!saved || saved.auto) {
        const incidencias = [['Daño', t.cantidad_danada], ['Modelo incorrecto', t.cantidad_incorrecta]]
          .filter(([, cantidad]) => cantidad > 0).map(([tipo, cantidad_afectada]) => ({ tipo, cantidad_afectada, descripcion: null }));
        if (incidencias.length) incidentDrafts.set(id, { incidencias, auto: true });
        else incidentDrafts.delete(id);
      }
      actualizarFila(row);
    }
  }
  // Las incidencias de cada tipo deben sumar exactamente las unidades dañadas/incorrectas de las cajas.
  function incidenciasCoincidenConCajas(row, incidencias) {
    const porTipo = tipo => incidencias.filter(issue => issue.tipo === tipo).reduce((sum, issue) => sum + Number(issue.cantidad_afectada || 0), 0);
    return porTipo('Daño') === Number(row.dataset.cajaDanadas || 0) && porTipo('Modelo incorrecto') === Number(row.dataset.cajaIncorrectas || 0);
  }
  function renderIssueEntries(form, linea, entries = []) {
    const list = form.querySelector('[data-issue-list]');
    const values = entries.length ? entries : [{}];
    list.innerHTML = values.map((issue, index) => `<div class="form-stack recepciones-issue-entry" data-issue-entry>
      <div><label class="form-label-custom" for="issue-type-${linea}-${index}">Motivo</label><select class="input-custom" id="issue-type-${linea}-${index}" data-issue-type><option value="Daño" ${issue.tipo === 'Daño' ? 'selected' : ''}>Dañado</option><option value="Modelo incorrecto" ${issue.tipo === 'Modelo incorrecto' ? 'selected' : ''}>Modelo incorrecto</option></select></div>
      <div><label class="form-label-custom" for="issue-count-${linea}-${index}">Cantidad</label><input class="input-custom" id="issue-count-${linea}-${index}" type="number" min="1" max="1000000" step="1" value="${issue.cantidad_afectada ?? ''}" data-issue-count><small id="err-issue-count-${linea}-${index}" class="field-error" role="alert"></small></div>
      <div><label class="form-label-custom" for="issue-description-${linea}-${index}">Observación (opcional)</label><textarea class="input-custom" id="issue-description-${linea}-${index}" maxlength="1000" data-issue-description rows="2">${esc(issue.descripcion || '')}</textarea></div>
      <button class="btn-cancel" type="button" data-remove-issue aria-label="Quitar motivo ${index + 1}">Quitar motivo</button></div>`).join('');
  }
  const leerIncidencias = form => [...form.querySelectorAll('[data-issue-entry]')].map(entry => ({ tipo: entry.querySelector('[data-issue-type]').value,
    cantidad_afectada: entry.querySelector('[data-issue-count]').value, descripcion: entry.querySelector('[data-issue-description]').value }));
  function validarCantidadIncidencia(form, arrived, input, force = false) {
    const siblings=[...form.querySelectorAll('[data-issue-count]')];
    const otherTotal=siblings.filter(item=>item!==input).reduce((sum,item)=>sum+(entero(item.value)?Number(item.value):0),0);
    const available=Math.max(0,Number(arrived)-otherTotal);
    input.max=String(available);
    if(input.value===''&&!force&&input.getAttribute('aria-invalid')!=='true')return true;
    if(!entero(input.value)||Number(input.value)<1){setError(input.id,`err-${input.id}`,'Ingresa una cantidad entera mayor que cero.');return false;}
    if(Number(input.value)>available){setError(input.id,`err-${input.id}`,`No puede superar las ${formatNumber(available)} unidades disponibles de las que llegaron.`);return false;}
    clearErrors([input.id]);return true;
  }
  function actualizarFila(row) {
    const arrived = row.querySelector('[data-recibidas]');
    const problems = row.querySelector('[data-danadas]');
    const a = entero(arrived.value) ? Number(arrived.value) : 0;
    arrived.max = String(Number(row.dataset.pendiente));
    const p = entero(problems.value) ? Number(problems.value) : 0;
    const id = Number(row.dataset.linea), saved = incidentDrafts.get(id);
    const savedTotal = saved?.incidencias?.reduce((sum, issue) => sum + Number(issue.cantidad_afectada || 0), 0) || 0;
    const conforme = Math.max(0, a - p);
    row.querySelector('[data-bien]').textContent = formatNumber(conforme);
    const toggle = row.querySelector('[data-issue-toggle]');
    toggle.hidden = a === 0 || p === 0 || row.dataset.receivable !== 'true';
    toggle.textContent = saved && !saved.auto ? 'Editar incidencias' : 'Describir incidencias';
    if (p === 0) {
      incidentDrafts.delete(id);
      row.querySelector('[data-issue-summary]').textContent = '';
      toggle.textContent = 'Agregar incidencia';
    } else if (saved && savedTotal > a) {
      row.querySelector('[data-issue-summary]').textContent = 'Las incidencias registradas superan las unidades que llegaron. Edítalas.';
    } else if (saved && savedTotal === p && !incidenciasCoincidenConCajas(row, saved.incidencias)) {
      row.querySelector('[data-issue-summary]').textContent = 'Los motivos no coinciden con las dañadas e incorrectas de las cajas. Edítalos.';
    } else if (saved && savedTotal === p) {
      const summary = saved.incidencias.map(issue => `${issue.tipo}: ${issue.cantidad_afectada}`).join(' · ');
      row.querySelector('[data-issue-summary]').textContent = summary;
    } else if (saved) {
      row.querySelector('[data-issue-summary]').textContent = 'La suma de incidencias debe coincidir con las unidades con problemas.';
    }
    for (const action of root.querySelectorAll(`[data-issue-line="${id}"]`)) {
      action.hidden = toggle.hidden;
      action.textContent = saved && !saved.auto ? 'Editar incidencia' : 'Registrar incidencia';
    }
    actualizaPreview();
  }
  function actualizaPreview() {
    let arrived = 0, problems = 0, good = 0, undelivered = 0, pending = 0, valid = true;
    for (const row of get('[data-lineas-recepcion]').querySelectorAll('[data-linea]')) {
      const a = Number(row.querySelector('[data-recibidas]').value || 0), p = Number(row.querySelector('[data-danadas]').value || 0);
      const id = Number(row.dataset.linea), issues = incidentDrafts.get(id)?.incidencias || [];
      arrived += a; problems += p; good += Math.max(0, a-p);
      undelivered += Math.max(0, Number(row.dataset.originalPendiente)-a);
      pending += Math.max(0, Number(row.dataset.originalPendiente)-a);
      if (a > 0) {
        try { const normalized = normalizarIncidenciasUi(issues, a); if (normalized.reduce((sum, issue) => sum+issue.cantidad_afectada, 0) !== p) valid = false; }
        catch { valid = false; }
        if (p > 0 && !incidentDrafts.has(id)) valid = false;
        if (!incidenciasCoincidenConCajas(row, issues)) valid = false;
      }
    }
    if (!editorRecepcion.cantidadCajas() || !editorRecepcion.validar().ok) valid = false;
    get('[data-preview-arrived]').textContent = formatNumber(arrived);
    get('[data-preview-ordered]').textContent = formatNumber(total(data.lineas, 'cantidad_pedida'));
    get('[data-preview-previous]').textContent = formatNumber(total(data.lineas, 'cantidad_recibida_acumulada'));
    get('[data-preview-problems]').textContent = formatNumber(problems);
    get('[data-preview-good]').textContent = formatNumber(good);
    get('[data-preview-undelivered]').textContent = formatNumber(undelivered);
    get('[data-preview-pending]').textContent = formatNumber(pending);
    get('[data-review-receipt]').disabled = arrived === 0 || !valid || !data.lineas.some(line => line.puede_recibir);
  }
  // Distribución física: solo para lotes confirmados; borradores y cancelados no la ofrecen.
  function botonDistribuir(receipt){
    return puedeDistribuirRecepcion(receipt)?`<a class="btn-primary-action btn-distribuir-lote" href="${rutaDistribuirLote(receipt.id_recepcion)}" data-requires-permission="distribucion.registrar"><i class="bi bi-diagram-3" aria-hidden="true"></i> Distribuir unidades</a>`:'';
  }
  function tarjetaRecepcion(receipt){
    const esReposicion=receipt.tipo_lote==='REP',arrived=total(receipt.detalles,'cantidad_recibida'),good=total(receipt.detalles,'cantidad_conforme'),bad=arrived-good;
    const resumen=esReposicion?`<span><strong>${formatNumber(arrived)}</strong> repuestas</span><span><strong>${formatNumber(good)}</strong> conformes</span>`:`<span><strong>${formatNumber(arrived)}</strong> llegaron</span><span><strong>${formatNumber(good)}</strong> conformes</span><span><strong>${formatNumber(bad)}</strong> con incidencias</span>`;
    const cajasResumen=(receipt.cajas||[]).length?`<span><strong>${formatNumber(receipt.cajas.length)}</strong> ${receipt.cajas.length===1?'caja':'cajas'}</span>`:'';
    const acciones=`<button class="btn-secondary-action" type="button" ${esReposicion?'data-ver-reposicion':'data-ver-entrada'}="${receipt.id_recepcion}">Ver detalle</button>${receipt.estado==='Borrador'&&puedeEscribir()?`<button class="btn-primary-action" type="button" data-confirmar-lote="${receipt.id_recepcion}" data-requires-permission="recepciones.registrar">Confirmar lote</button><button class="btn-cancel" type="button" data-cancelar-lote="${receipt.id_recepcion}" data-requires-permission="recepciones.registrar">Cancelar borrador</button>`:''}${botonDistribuir(receipt)}`;
    return `<article class="recepcion-card"><header><div class="recepcion-card-proveedor"><span class="recepciones-proveedor-icono" aria-hidden="true"><i class="bi bi-shop"></i></span><div><strong>${esc(receipt.proveedor)}</strong><small>Recepción del proveedor</small></div></div><div class="recepcion-card-meta"><span class="badge ${claseEstado(receipt.estado)}">${esc(receipt.estado)}</span><time datetime="${esc(receipt.fecha_recepcion)}">${esc(fechaHora(receipt.fecha_recepcion))}</time></div></header><div class="recepcion-card-codigos"><div><small>${esReposicion?'Reposición':'Recepción'}</small><strong>${esc(receipt.codigo_lote)}</strong></div><div><small>Orden del proveedor</small><strong>${esc(receipt.codigo_orden)}</strong></div></div><div class="recepcion-card-footer"><div class="recepciones-batch-summary">${resumen}${cajasResumen}</div><div class="recepciones-acciones">${acciones}</div></div>${receipt.observacion?`<p class="recepcion-nota">${esc(receipt.observacion)}</p>`:''}</article>`;
  }
  function renderHistorial(){
    const cards=data.recepciones.map(tarjetaRecepcion).join('');
    get('[data-vacio-historial]').hidden=data.recepciones.length>0;
    get('[data-historial]').innerHTML=cards;
    // En «Nueva recepción» también se consultan los lotes anteriores de una orden parcial.
    get('[data-historial-previo]').hidden=data.recepciones.length===0;
    get('[data-historial-registrar]').innerHTML=cards;
  }
  function renderIncidencias() {
    const groups = data.grupos_incidencias;
    const open = groups.filter(group => group.por_reponer > 0);
    const resueltas = data.incidencias.filter(issue => Number(issue.por_reponer) === 0);
    const reposiciones = data.recepciones.filter(receipt => receipt.tipo_lote === 'REP');
    if (!open.length) reposicionAbierta = false;
    get('[data-vacio-incidencias]').hidden = groups.length > 0 || reposiciones.length > 0;
    get('[data-seccion-pendientes]').hidden = open.length === 0;
    get('[data-seccion-historial-incidencias]').hidden = resueltas.length === 0 && reposiciones.length === 0;
    get('[data-form-reposicion]').hidden = !reposicionAbierta;
    get('[data-abrir-reposicion]').hidden = open.length === 0 || reposicionAbierta || !puedeEscribir();
    get('[data-incidencias-historial]').innerHTML = resueltas.map(issue => `<article class="recepciones-incidencia-card">
      <div class="recepciones-incidencia-cabecera"><div><strong>${esc(issue.modelo)}</strong><span>${esc(issue.tipo)} · Recepción original ${esc(issue.codigo_lote)}</span></div><span class="badge ${claseEstado(issue.estado)}">${esc(issue.estado)}</span></div>
      <div class="recepciones-incidencia-cifras"><div><span>Afectadas</span><strong>${formatNumber(issue.cantidad_afectada)}</strong></div><div><span>Repuestas</span><strong>${formatNumber(issue.cantidad_repuesta)}</strong></div><div><span>Registrada</span><strong>${esc(fechaCorta(issue.fecha_registro))}</strong></div></div>
      <div class="recepciones-acciones"><button class="btn-secondary-action" type="button" data-ver-incidencia="${issue.id_modelo}">Ver detalle</button>${(issue.reposiciones || []).map(rep => `<button class="btn-secondary-action" type="button" data-ver-reposicion="${rep.id_recepcion}">Ver ${esc(rep.codigo_lote)}</button>`).join('')}</div>
    </article>`).join('');
    get('[data-reposiciones-historial]').innerHTML = reposiciones.map(tarjetaRecepcion).join('');
    get('[data-incidencias]').innerHTML = open.map(group => `<article class="recepciones-incidencia-card">
      <div class="recepciones-incidencia-cabecera"><div><strong>${esc(group.modelo)}</strong>${group.presentacion ? `<span>${esc(group.presentacion)}</span>` : ''}</div><span class="badge ${group.por_reponer ? 'badge-warning' : 'badge-success'}">${group.por_reponer ? 'Pendiente' : 'Resuelta'}</span></div>
      <div class="recepciones-incidencia-cifras"><div><span>Con problemas</span><strong>${formatNumber(group.cantidad_danada)}</strong></div><div><span>Repuestas</span><strong>${formatNumber(group.cantidad_repuesta)}</strong></div><div><span>Por reponer</span><strong>${formatNumber(group.por_reponer)}</strong></div></div>
      <div class="recepciones-acciones"><button class="btn-secondary-action" type="button" data-ver-incidencia="${group.id_modelo}">Ver detalle (${formatNumber(group.casos.length)} ${group.casos.length === 1 ? 'caso' : 'casos'})</button></div>
    </article>`).join('');
    if (reposicionAbierta) renderFormularioReposicion();
  }

  // Detalles en el modal compartido (mismo componente que Catálogo → Categorías).
  const modal = createInventoryModal(root);
  // Las tablas del detalle usan el patrón compartido .distribucion-tabla-apilable (tarjetas en móvil).
  const cuerpoModal = html => { const body = document.createElement('div'); body.className = 'recepciones-modal-detalle'; body.innerHTML = html; etiquetar(body); return body; };
  // Al pasar de un detalle a otro el contenido se reemplaza: el foco vuelve al botón de cierre.
  const abrirModal = (titulo, subtitulo, html, receipt = null) => {
    const botones = [modal.createButton('Cerrar', 'btn-cancel', () => modal.close())];
    if (puedeDistribuirRecepcion(receipt)) {
      const distribuir = modal.createButton('Distribuir unidades', 'btn-primary-action', () => { modal.close(); location.hash = rutaDistribuirLote(receipt.id_recepcion); });
      distribuir.dataset.requiresPermission = 'distribucion.registrar';
      botones.push(distribuir);
    }
    modal.open(titulo, subtitulo, cuerpoModal(html), botones);
    root.querySelector('#inventoryModalBody')?.scrollTo?.(0, 0);
    root.querySelector('#inventoryModalClose')?.focus();
  };
  // Detalle por secciones: información general, resumen de cantidades, modelos, incidencias/reposiciones y cajas.
  const datosModal = items => `<dl class="recepciones-modal-datos">${items.filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${value?.html ?? esc(value)}</dd></div>`).join('')}</dl>`;
  const seccionModal = (titulo, contenido, acciones = '') => `<section class="recepciones-modal-seccion"><header><h3>${esc(titulo)}</h3>${acciones}</header>${contenido}</section>`;
  const cifrasModal = items => `<div class="recepciones-incidencia-cifras">${items.map(([label, value]) => `<div><span>${esc(label)}</span><strong>${formatNumber(value)}</strong></div>`).join('')}</div>`;
  const notaModal = (etiqueta, texto) => (texto ? `<p class="recepciones-modal-nota"><strong>${esc(etiqueta)}:</strong> ${esc(texto)}</p>` : '');
  const unidades = cantidad => `${formatNumber(cantidad)} ${Number(cantidad) === 1 ? 'unidad' : 'unidades'}`;
  const badgeEstado = estado => `<span class="badge ${claseEstado(estado)}">${esc(estado)}</span>`;
  const problemas = linea => Number(linea.cantidad_danada) + Number(linea.cantidad_incorrecta);
  const contenidoCajaResumen = caja => {
    const grupos = new Map();
    for (const item of caja.contenidos || []) {
      const clave = `${item.id_modelo ?? item.modelo}:${item.presentacion || ''}`;
      const grupo = grupos.get(clave) || { ...item, cantidad_recibida:0,cantidad_danada:0,cantidad_incorrecta:0 };
      grupo.cantidad_recibida += Number(item.cantidad_recibida || 0);
      grupo.cantidad_danada += Number(item.cantidad_danada || 0);
      grupo.cantidad_incorrecta += Number(item.cantidad_incorrecta || 0);
      grupos.set(clave,grupo);
    }
    return [...grupos.values()];
  };
  const generalModal = (receipt, extra = []) => `${datosModal([
    ['Código', receipt.codigo_lote], ['Proveedor', receipt.proveedor], ['Orden de compra', receipt.codigo_orden],
    ['Fecha', fechaHora(receipt.fecha_recepcion)], ['Estado', { html: badgeEstado(receipt.estado) }], ['Responsable', receipt.responsable], ...extra])}${notaModal('Observación', receipt.observacion)}`;
  const modelosModal = (detalles, columna) => (detalles.length ? `<div class="table-scroll">${tabla([['Modelo'], [columna, 1], ['Conformes', 1], ['Con incidencias', 1]],
    detalles.map(line => `<tr><td><span class="cell-primary">${esc(line.modelo)}</span>${line.presentacion ? `<span class="cell-secondary">${esc(line.presentacion)}</span>` : ''}</td>
      <td class="num">${formatNumber(line.cantidad_recibida)}</td><td class="num">${formatNumber(line.cantidad_conforme)}</td><td class="num">${formatNumber(problemas(line))}</td></tr>`).join(''), 'distribucion-tabla-apilable')}</div>`
    : '<p class="recepciones-modal-nota">Sin modelos registrados.</p>');
  // Cajas CR- del lote: código (abre su consulta por QR), contenido y etiquetas para imprimir o reimprimir.
  const cajasLoteHtml = receipt => {
    const cajas = receipt.cajas || [];
    if (!cajas.length) return seccionModal('Cajas recibidas', '<p class="recepciones-modal-nota">Este lote se registró sin cajas.</p>');
    const imprimir = `<a class="btn-secondary-action" href="${rutaEtiquetasCajas(receipt.id_orden, receipt.id_recepcion, null, receipt.id_solicitud)}"><i class="bi bi-printer" aria-hidden="true"></i> Imprimir etiquetas</a>`;
    return seccionModal(`Cajas recibidas (${formatNumber(cajas.length)})`, `<div class="table-scroll">${tabla([['Caja'], ['Modelos y cantidades'], ['Etiqueta', 1]],
      cajas.map(caja => `<tr><td><a class="cell-primary" href="${rutaConsultaCaja(caja.codigo)}">${esc(caja.codigo)}</a><span class="cell-secondary">Caja ${formatNumber(caja.numero_caja)} de ${formatNumber(cajas.length)}</span></td>
        <td class="recepciones-modal-contenido"><ul class="recepciones-modal-lista">${contenidoCajaResumen(caja).map(c => `<li>${esc(c.modelo)} <strong>× ${formatNumber(c.cantidad_recibida)}</strong>${problemas(c) ? ` <span class="badge badge-warning">${formatNumber(problemas(c))} con problemas</span>` : ''}</li>`).join('')}</ul>${caja.observaciones ? `<small class="recepciones-modal-nota">${esc(caja.observaciones)}</small>` : ''}</td>
        <td class="distribucion-accion"><a class="btn-secondary-action" href="${rutaEtiquetasCajas(receipt.id_orden, receipt.id_recepcion, caja.codigo, receipt.id_solicitud)}"><i class="bi bi-qr-code" aria-hidden="true"></i> Etiqueta QR</a></td></tr>`).join(''), 'distribucion-tabla-apilable')}</div>`, imprimir);
  };
  const noDisponible = () => showToast('El registro ya no está disponible. Actualiza la vista.', 'warning');
  const incidenciasDeDetalle = idDetalle => data.incidencias.filter(issue => Number(issue.id_recepcion_detalle) === Number(idDetalle));
  const botonReposicion = rep => `<button class="btn-secondary-action" type="button" data-ver-reposicion="${rep.id_recepcion}">Ver ${esc(rep.codigo_lote)} · ${unidades(rep.cantidad_repuesta)}</button>`;
  // Cada incidencia es un registro propio: tipo, estado, cifras y las reposiciones que la atendieron.
  // `conOrigen`: en el detalle de la propia entrada no se repite su código ni su orden.
  const casoHtml = (issue, { conOrigen = true } = {}) => `<article class="recepciones-caso">
    <header class="recepciones-incidencia-cabecera"><div><strong>${esc(issue.tipo)}</strong><span>Registrada ${esc(fechaHora(issue.fecha_registro))}${conOrigen ? ` · Recepción original ${esc(issue.codigo_lote)} · Orden ${esc(issue.codigo_orden)}` : ''}</span></div>${badgeEstado(issue.estado)}</header>
    ${cifrasModal([['Afectadas', issue.cantidad_afectada], ['Repuestas', issue.cantidad_repuesta], ['Por reponer', issue.por_reponer]])}
    ${notaModal('Observación', issue.descripcion)}${notaModal('Resolución', issue.resolucion)}
    ${(issue.reposiciones || []).length ? `<div class="recepciones-caso-reposiciones"><span>Reposiciones</span><div class="recepciones-acciones">${issue.reposiciones.map(botonReposicion).join('')}</div></div>` : ''}</article>`;

  function abrirDetalleEntrada(idRecepcion) {
    const receipt = data.recepciones.find(item => Number(item.id_recepcion) === Number(idRecepcion));
    if (!receipt) { noDisponible(); return; }
    const arrived = total(receipt.detalles, 'cantidad_recibida'), good = total(receipt.detalles, 'cantidad_conforme');
    // Incidencias agrupadas por modelo, sin fusionar registros: cada una conserva su tarjeta y sus reposiciones.
    const incidencias = receipt.detalles.map(line => ({ line, issues: incidenciasDeDetalle(line.id_recepcion_detalle) })).filter(item => item.issues.length)
      .map(({ line, issues }) => `<div class="recepciones-modal-grupo"><h4>${esc(line.modelo)} · ${formatNumber(issues.length)} ${issues.length === 1 ? 'incidencia' : 'incidencias'}</h4>${issues.map(issue => casoHtml(issue, { conOrigen: false })).join('')}</div>`).join('');
    abrirModal(`Recepción ${receipt.codigo_lote}`, `${receipt.proveedor} · Orden ${receipt.codigo_orden}`, [
      seccionModal('Información general', generalModal(receipt)),
      seccionModal('Resumen de unidades', cifrasModal([['Llegaron', arrived], ['Conformes', good], ['Con incidencias', arrived - good]])),
      seccionModal('Modelos recibidos', modelosModal(receipt.detalles, 'Llegaron')),
      seccionModal('Incidencias y reposiciones', incidencias || '<p class="recepciones-modal-nota">Sin incidencias registradas en esta entrada.</p>'),
      cajasLoteHtml(receipt)].join(''), receipt);
  }

  function abrirDetalleReposicion(idRecepcion) {
    const receipt = data.recepciones.find(item => Number(item.id_recepcion) === Number(idRecepcion) && item.tipo_lote === 'REP');
    if (!receipt) { noDisponible(); return; }
    const atendidas = data.incidencias.flatMap(issue => (issue.reposiciones || [])
      .filter(rep => Number(rep.id_recepcion) === Number(receipt.id_recepcion)).map(rep => ({ issue, cantidad: rep.cantidad_repuesta })));
    const originales = [...new Set(atendidas.map(item => item.issue.codigo_lote))];
    const repuestas = total(receipt.detalles, 'cantidad_recibida'), conformes = total(receipt.detalles, 'cantidad_conforme');
    const casos = atendidas.map(({ issue, cantidad }) => `<article class="recepciones-caso">
      <header class="recepciones-incidencia-cabecera"><div><strong>${esc(issue.modelo)} · ${esc(issue.tipo)}</strong><span>${unidades(cantidad)} ${Number(cantidad) === 1 ? 'aplicada' : 'aplicadas'} a la incidencia de la recepción ${esc(issue.codigo_lote)} (${esc(fechaHora(issue.fecha_recepcion))})</span></div>${badgeEstado(issue.estado)}</header>
      ${notaModal('Observación', issue.descripcion)}
      <div class="recepciones-acciones"><button class="btn-secondary-action" type="button" data-ver-entrada="${issue.id_recepcion}">Ver ${esc(issue.codigo_lote)}</button></div></article>`).join('');
    abrirModal(`Reposición ${receipt.codigo_lote}`, `${receipt.proveedor} · Orden ${receipt.codigo_orden}`, [
      seccionModal('Información general', generalModal(receipt, [['Recepción original', originales.join(', ')]])),
      seccionModal('Resumen de unidades', cifrasModal([['Repuestas', repuestas], ['Conformes', conformes], ['Con incidencias', repuestas - conformes]])),
      seccionModal('Modelos repuestos', modelosModal(receipt.detalles, 'Repuestas')),
      seccionModal('Incidencias atendidas', casos || '<p class="recepciones-modal-nota">No hay incidencias vinculadas a esta reposición.</p>'),
      cajasLoteHtml(receipt)].join(''), receipt);
  }

  function abrirDetalleIncidencias(idModelo) {
    const group = data.grupos_incidencias.find(item => Number(item.id_modelo) === Number(idModelo));
    if (!group) { noDisponible(); return; }
    abrirModal(`Incidencias · ${group.modelo}`, `${data.proveedor} · Orden ${data.ordenes[0]?.codigo || ''}`, `${datosModal([
      ['Modelo', group.presentacion ? `${group.modelo} · ${group.presentacion}` : group.modelo], ['Proveedor', data.proveedor],
      ['Orden de compra', data.ordenes[0]?.codigo], ['Con problemas', formatNumber(group.cantidad_danada)],
      ['Repuestas', formatNumber(group.cantidad_repuesta)], ['Por reponer', formatNumber(group.por_reponer)],
      ['Estado', group.por_reponer ? 'Pendiente' : 'Resuelta']])}<h3>Casos registrados</h3>${group.casos.map(issue => casoHtml(issue)).join('')}`);
  }

  function renderFormularioReposicion() {
    const groups = data.grupos_incidencias.filter(group => group.por_reponer > 0);
    get('[data-form-reposicion]').hidden = !reposicionAbierta;
    get('[data-abrir-reposicion]').hidden = groups.length === 0 || reposicionAbierta || !puedeEscribir();
    get('[data-lineas-reposicion]').innerHTML = groups.map(group => `<article class="recepciones-reposicion-modelo" data-repo-modelo="${group.id_modelo}" data-max-reposicion="${group.por_reponer}">
      <div><strong>${esc(group.modelo)}</strong>${group.presentacion ? `<span>${esc(group.presentacion)}</span>` : ''}<small>${formatNumber(group.por_reponer)} pendientes</small></div>
      <input class="recepciones-cantidad-calculada" type="number" min="0" max="${group.por_reponer}" step="1" value="0" data-cantidad-reposicion aria-label="Cantidad de reposición (suma de las cajas)" readonly>
      <span>Quedarían <strong data-reposicion-quedara>${formatNumber(group.por_reponer)}</strong></span></article>`).join('');
    editorReposicion.setModelos(groups.map(group => ({ clave: group.id_modelo, nombre: group.modelo, detalle: group.presentacion, maximo: Number(group.por_reponer) })));
    actualizarReparto();
  }
  // Cantidad repuesta por modelo = suma de las cajas de la reposición.
  function sincronizarReposicionDesdeCajas() {
    if (!editorReposicion) return;
    pendingKey = null;
    const totales = editorReposicion.totales();
    for (const card of get('[data-lineas-reposicion]').querySelectorAll('[data-repo-modelo]')) {
      card.querySelector('[data-cantidad-reposicion]').value = String(totales.get(Number(card.dataset.repoModelo))?.cantidad_recibida || 0);
    }
    if (data) actualizarReparto();
  }

  function actualizarReparto() {
    const allocations = [];
    let valid = true;
    for (const row of get('[data-lineas-reposicion]').querySelectorAll('[data-repo-modelo]')) {
      const value = row.querySelector('[data-cantidad-reposicion]').value;
      const amount = entero(value) ? Number(value) : null;
      const maximum = Number(row.dataset.maxReposicion);
      if (amount === null || amount > maximum) { valid = false; row.querySelector('[data-reposicion-quedara]').textContent = '—'; continue; }
      row.querySelector('[data-reposicion-quedara]').textContent = formatNumber(maximum - amount);
      let remaining = amount;
      const group = data.grupos_incidencias.find(item => Number(item.id_modelo) === Number(row.dataset.repoModelo));
      for (const issue of group.casos.filter(item => item.por_reponer > 0)) {
        if (!remaining) break;
        const assigned = Math.min(remaining, issue.por_reponer);
        remaining -= assigned;
        allocations.push(`<li>${esc(group.modelo)} · ${formatNumber(assigned)} para incidencia #${issue.id_incidencia}</li>`);
      }
    }
    get('[data-reparto-detalle]').innerHTML = allocations.length ? `<ul>${allocations.join('')}</ul>` : '';
    get('[data-reparto]').hidden = !reposicionAbierta || !allocations.length;
    return valid;
  }

  async function cargar() {
    try {
      if (!ordenId && !solicitudId) {
        get('.recepciones-page > .page-header').hidden = false;
        get('[data-detalle]').hidden = true;
        get('[data-listado]').hidden = false;
        get('[data-listado-estado]').textContent = 'Cargando pedidos…';
        const suffix = solicitudFiltro ? `?solicitud=${encodeURIComponent(solicitudFiltro)}` : '';
        const result = await http(`/api/recepciones/ordenes${suffix}`);
        if (!result?.success || !Array.isArray(result.data)) throw new Error('No se pudo cargar la lista de pedidos.');
        window._recepcionesRows=result.data; renderListaOrdenes(result.data);
        get('[data-listado-estado]').textContent = '';
        return;
      }
      if ((ordenId && !/^\d+$/.test(ordenId)) || (solicitudId && !/^\d+$/.test(solicitudId))) throw new Error('El pedido indicado no es válido.');
      get('.recepciones-page > .page-header').hidden = true;
      get('[data-listado]').hidden = true;
      get('[data-detalle]').hidden = false;
      mensaje('[data-recepciones-estado]', 'Cargando pedido…');
      const result = await http(recepcionConsolidada
        ? `/api/recepciones/solicitudes/${encodeURIComponent(solicitudId)}`
        : `/api/recepciones/ordenes/${encodeURIComponent(ordenId)}`);
      if (!result?.success || !result.data) throw new Error('No se pudo cargar el detalle del pedido.');
      data = result.data;
      mensaje('[data-recepciones-estado]', '');
      renderResumen();
    } catch (error) {
      if (ordenId || solicitudId) mensaje('[data-recepciones-estado]', error.message, true);
      else { get('[data-listado-estado]').textContent = error.message; get('[data-listado-estado]').classList.add('recepciones-error'); }
      showToast(error.message, 'error');
    }
  }

  root.addEventListener('click', event => {
    if(event.target.closest('[data-agregar-caja-recepcion]')){
      get('[data-cajas-recepcion] [data-cajas-agregar]')?.click();
      const enfocarCajaNueva=()=>get('[data-cajas-recepcion] [data-caja]:last-of-type')?.scrollIntoView({behavior:'smooth',block:'nearest'});
      if(typeof requestAnimationFrame==='function')requestAnimationFrame(enfocarCajaNueva);else enfocarCajaNueva();
      return;
    }
    const confirmarLote=event.target.closest('[data-confirmar-lote]');
    const cancelarLote=event.target.closest('[data-cancelar-lote]');
    if(confirmarLote||cancelarLote){
      const id=Number((confirmarLote||cancelarLote).dataset.confirmarLote||(confirmarLote||cancelarLote).dataset.cancelarLote);
      const action=confirmarLote?'confirmar':'cancelar';
      const scope=recepcionConsolidada?`/api/recepciones/solicitudes/${encodeURIComponent(solicitudId)}`:`/api/recepciones/ordenes/${encodeURIComponent(ordenId)}`;
      void http(`${scope}/recepciones/${id}/${action}`,'POST',{})
        .then(()=>{showToast(action==='confirmar'?'Recepción confirmada.':'Borrador cancelado.','success');return cargar();})
        .catch(error=>{showToast(error.message,'error');});
      return;
    }
    const verEntrada=event.target.closest('[data-ver-entrada]'),verReposicion=event.target.closest('[data-ver-reposicion]'),verIncidencia=event.target.closest('[data-ver-incidencia]');
    if(verEntrada){abrirDetalleEntrada(verEntrada.dataset.verEntrada);return;}
    if(verReposicion){abrirDetalleReposicion(verReposicion.dataset.verReposicion);return;}
    if(verIncidencia){abrirDetalleIncidencias(verIncidencia.dataset.verIncidencia);return;}
    const listTab=event.target.closest('[data-list-tab]'); if(listTab){activeListTab=listTab.dataset.listTab;if(window._recepcionesRows)renderListaOrdenes(window._recepcionesRows);}
    const tab = event.target.closest('[data-tab]');
    if (tab) {
      const page = routeForTab(tab.dataset.tab);
      if (page !== submodule) location.hash = detailHash(page);
      setTab(tab.dataset.tab);
    }
    const openRequest = event.target.closest('[data-abrir-solicitud]');
    if (openRequest) {
      const page = `recepciones/${openRequest.dataset.destino || 'registrar'}`;
      location.hash = `#/${page}?solicitud=${encodeURIComponent(openRequest.dataset.abrirSolicitud)}`;
      return;
    }
    const openOrder = event.target.closest('[data-abrir-orden]');
    if (openOrder) {
      const page = openOrder.dataset.destino ? `recepciones/${openOrder.dataset.destino}`
        : submodule === 'recepciones' ? (activeListTab === 'historial' ? 'recepciones/entradas' : activeListTab === 'incidencias' ? 'recepciones/incidencias' : puedeEscribir() ? 'recepciones/registrar' : 'recepciones/entradas') : submodule;
      location.hash = `#/${page}?orden=${encodeURIComponent(openOrder.dataset.abrirOrden)}&solicitud=${encodeURIComponent(openOrder.dataset.solicitud)}`;
    }
    if (event.target.closest('[data-volver-lista]')) location.hash = '#/recepciones';
    const step = event.target.closest('[data-step]');
    if (step) { if (step.closest('[data-linea]').dataset.receivable !== 'true') return;
      const row = step.closest('[data-linea]');
      const input = row.querySelector(step.dataset.campo === 'danadas' ? '[data-danadas]' : '[data-recibidas]');
      const value = entero(input.value) ? Number(input.value) : 0;
      const requested = Math.max(0, value + (step.dataset.step === 'mas' ? 1 : -1));
      const next = step.dataset.campo === 'recibidas' ? Math.min(Number(row.dataset.pendiente), requested) : requested;
      const received = Number(row.querySelector('[data-recibidas]').value || 0);
      input.value = String(step.dataset.campo === 'danadas' ? Math.min(received, next) : next);
      pendingKey = null; actualizarFila(row);
    }
    const repoStep = event.target.closest('[data-repo-step]');
    if (repoStep) {
      const card = repoStep.closest('[data-repo-modelo]');
      const input = card.querySelector('[data-cantidad-reposicion]');
      const value = entero(input.value) ? Number(input.value) : 0;
      input.value = String(Math.max(0, Math.min(Number(card.dataset.maxReposicion), value + (repoStep.dataset.repoStep === 'mas' ? 1 : -1))));
      pendingKey = null; actualizarReparto();
    }
    if (event.target.closest('[data-abrir-reposicion]')) {
      reposicionAbierta = true; renderFormularioReposicion();
      get('[data-form-reposicion]').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    if (event.target.closest('[data-cancelar-reposicion]')) { reposicionAbierta = false; pendingKey = null; editorReposicion.limpiar(); renderIncidencias(); }
  });

  root.addEventListener('change', event => {
    if (!event.target.matches('[data-filtro-proveedor],[data-filtro-estado],[data-filtro-tipo]')) return;
    guardarFiltros();
    if (window._recepcionesRows) renderListaOrdenes(window._recepcionesRows);
  });
  get('[data-limpiar-filtros]').addEventListener('click', () => {
    for (const control of Object.values(filtroListaEl)) control.value = '';
    guardarFiltros();
    if (window._recepcionesRows) renderListaOrdenes(window._recepcionesRows);
    filtroListaEl.busqueda.focus();
  });

  root.addEventListener('input', event => {
    if(event.target.matches('[data-list-search]')){guardarFiltros();if(window._recepcionesRows)renderListaOrdenes(window._recepcionesRows);}
    if (event.target.matches('[data-recibidas],[data-danadas]')) {
      pendingKey = null;
      const row = event.target.closest('[data-linea]');
      if (event.target.value!=='' && Number.isFinite(Number(event.target.value)) && Number(event.target.value)<0) event.target.value='0';
      else if (entero(event.target.value)) { const max=event.target.matches('[data-recibidas]')?Number(row.dataset.pendiente):Number(row.querySelector('[data-recibidas]').value||0); event.target.value=String(Math.min(Number(event.target.value),max)); }
      actualizarFila(row);
    }
    if (event.target.matches('[data-cantidad-reposicion]')) {
      const card = event.target.closest('[data-repo-modelo]');
      if (entero(event.target.value)) event.target.value = String(Math.min(Number(event.target.value), Number(card.dataset.maxReposicion)));
      pendingKey = null; actualizarReparto();
    }
    if (event.target.matches('[data-observacion],[data-observacion-reposicion]')) pendingKey = null;
  });

  function revisarRecepcion() {
    const validacionCajas = editorRecepcion.validar();
    if (!validacionCajas.ok) { get('[data-error-recepcion]').textContent=validacionCajas.mensaje;get('[data-error-recepcion]').hidden=false;return false; }
    const rows = [...get('[data-lineas-recepcion]').querySelectorAll('[data-linea]')];
    const lines = rows.map(row => ({ row, a: Number(row.querySelector('[data-recibidas]').value || 0), p: Number(row.querySelector('[data-danadas]').value || 0), id: Number(row.dataset.linea) })).filter(item => item.a > 0);
    if (rows.some(row => { const a=row.querySelector('[data-recibidas]').value,p=row.querySelector('[data-danadas]').value; return !entero(a===''?'0':a)||!entero(p===''?'0':p); })) {
      get('[data-error-recepcion]').textContent='Usa cantidades enteras de cero o mayores.';get('[data-error-recepcion]').hidden=false;return false;
    }
    if (!lines.length) { get('[data-error-recepcion]').textContent='Indica las unidades que llegaron; no se puede guardar un lote vacío.';get('[data-error-recepcion]').hidden=false;return false; }
    if (lines.some(item => item.a>Number(item.row.dataset.pendiente)||item.p>item.a)) {
      get('[data-error-recepcion]').textContent='Revisa las cantidades: no pueden superar lo pendiente ni las unidades que llegaron.';get('[data-error-recepcion]').hidden=false;return false;
    }
    for (const item of lines) {
      const saved=incidentDrafts.get(item.id)?.incidencias||[];
      try { if(normalizarIncidenciasUi(saved,item.a).reduce((sum,issue)=>sum+issue.cantidad_afectada,0)!==item.p||!incidenciasCoincidenConCajas(item.row,saved)) throw new Error(); }
      catch { get('[data-error-recepcion]').textContent='Registra cada motivo y su cantidad; por tipo deben coincidir con las unidades dañadas e incorrectas de las cajas.';get('[data-error-recepcion]').hidden=false;return false; }
    }
    const arrived=lines.reduce((n,item)=>n+item.a,0),problems=lines.reduce((n,item)=>n+item.p,0),good=arrived-problems;
    const pending=rows.reduce((n,row)=>n+Math.max(0,Number(row.dataset.originalPendiente)-Number(row.querySelector('[data-recibidas]').value||0)),0);
    const pendingIssues=total(data.incidencias,'por_reponer')+problems;
    const formatStat=(label,value,icon,modifier='')=>`<div class="recepciones-review-stat ${modifier}"><span class="recepciones-review-stat-icon" aria-hidden="true"><i class="bi ${icon}"></i></span><span>${label}</span><strong>${formatNumber(value)}</strong></div>`;
    const stats=`<section class="recepciones-review-stats" aria-label="Resumen de recepción">
      ${formatStat('Cajas registradas',editorRecepcion.cantidadCajas(),'bi-box-seam')}
      ${formatStat('Unidades recibidas',arrived,'bi-box-arrow-in-down')}
      ${formatStat('Unidades conformes',good,'bi-check-circle','is-success')}
      ${formatStat('Unidades con incidencias',problems,'bi-exclamation-circle','is-warning')}
      ${formatStat('Pendientes de entrega',pending,'bi-clock-history')}
      ${formatStat('Pendientes de reposición',pendingIssues,'bi-arrow-repeat',pendingIssues?'is-warning':'')}
    </section>`;
    const claveCaja=recepcionConsolidada?'id_modelo':'id_orden_detalle';
    const cajas=editorRecepcion.payload().map((caja,index)=>{
      const grupos=new Map();
      for(const item of caja.contenidos.filter(contenido=>Number(contenido.cantidad_recibida)>0)){
        const id=Number(item[claveCaja]);
        const line=lineasFormulario.find(modelo=>Number(recepcionConsolidada?modelo.id_modelo:modelo.id_orden_detalle)===id);
        const grupo=grupos.get(id)||{line,cantidad:0,conProblemas:0};
        grupo.cantidad+=Number(item.cantidad_recibida);
        grupo.conProblemas+=Number(item.cantidad_danada||0)+Number(item.cantidad_incorrecta||0);
        grupos.set(id,grupo);
      }
      const contenidos=[...grupos.values()].map(({line,cantidad,conProblemas})=>
        `<li><span>${esc(line?.modelo||'Modelo')}${line?.presentacion?` <small>${esc(line.presentacion)}</small>`:''}</span><strong>× ${formatNumber(cantidad)}</strong>${conProblemas?`<small class="recepciones-review-problema">${formatNumber(conProblemas)} con incidencia</small>`:''}</li>`).join('');
      const unidades=[...grupos.values()].reduce((sum,grupo)=>sum+grupo.cantidad,0);
      const modelos=grupos.size;
      const conIncidencias=[...grupos.values()].some(grupo=>grupo.conProblemas>0);
      return `<article class="recepciones-review-box"><header class="recepciones-review-box-header"><span class="recepciones-review-box-icon" aria-hidden="true"><i class="bi bi-box-seam"></i></span><div><h3>Caja ${formatNumber(index+1)}</h3><p>${formatNumber(unidades)} ${unidades===1?'unidad':'unidades'} · ${formatNumber(modelos)} ${modelos===1?'modelo':'modelos'}</p></div><span class="recepciones-review-box-status ${conIncidencias?'is-issue':'is-clear'}">${conIncidencias?'Con incidencias':'Sin incidencias'}</span></header>${contenidos?`<ul>${contenidos}</ul>`:'<p>Sin modelos registrados.</p>'}</article>`;
    }).join('');
    const issueRows=lines.map(item=>(incidentDrafts.get(item.id)?.incidencias||[]).map(issue=>`<li><strong>${esc(item.row.querySelector('td strong').textContent)}</strong><span>${formatNumber(issue.cantidad_afectada)} · ${esc(issue.tipo)} · ${esc(issue.descripcion||'Sin detalle')}</span></li>`).join('')).join('');
    const complete=pending===0&&pendingIssues===0&&problems===0;
    const status=complete
      ? '<p class="recepciones-review-status is-complete"><i class="bi bi-check-circle-fill" aria-hidden="true"></i> Todas las unidades solicitadas están registradas como conformes</p>'
      : `<p class="recepciones-review-status">${pending>0?`Quedan ${formatNumber(pending)} ${pending===1?'unidad':'unidades'} por recibir.`:'No quedan unidades pendientes de entrega.'}${pendingIssues>0?` Hay ${formatNumber(pendingIssues)} ${pendingIssues===1?'unidad':'unidades'} pendientes de reposición.`:''}</p>`;
    get('[data-review-subtitle]').textContent=`${data.proveedor} · Orden ${data.ordenes[0]?.codigo||data.codigo||''}`;
    get('[data-review-content]').innerHTML=`${stats}<section class="recepciones-review-section"><h3>Contenido de las cajas</h3><div class="recepciones-review-boxes">${cajas}</div></section>${issueRows?`<section class="recepciones-review-section"><h3>Incidencias de esta llegada</h3><ul class="recepciones-review-issues">${issueRows}</ul></section>`:''}${status}`;
    get('[data-review-dialog]').showModal();return true;
  }
  async function guardarRecepcion() {
    if(busy)return;
    const lineas=[...get('[data-lineas-recepcion]').querySelectorAll('[data-linea]')].map(row=>{
      const id=Number(row.dataset.linea),arrived=Number(row.querySelector('[data-recibidas]').value||0),amount=Number(row.querySelector('[data-danadas]').value||0),saved=incidentDrafts.get(id);
      const incidencias=amount&&saved?normalizarIncidenciasUi(saved.incidencias,arrived):[];
      const cantidad_danada=incidencias.filter(issue=>issue.tipo==='Daño').reduce((sum,issue)=>sum+issue.cantidad_afectada,0);
      const cantidad_incorrecta=incidencias.filter(issue=>issue.tipo==='Modelo incorrecto').reduce((sum,issue)=>sum+issue.cantidad_afectada,0);
      return { ...(recepcionConsolidada?{id_modelo:id}:{id_orden_detalle:id}),cantidad_recibida:arrived,
        cantidad_conforme:arrived-amount,cantidad_danada,cantidad_incorrecta,incidencias };
    }).filter(line=>line.cantidad_recibida>0);
    const key=pendingKey||uuid();pendingKey=key;busy=true;get('[data-confirm-recepcion]').disabled=true;
    const scope=recepcionConsolidada?`/api/recepciones/solicitudes/${encodeURIComponent(solicitudId)}`:`/api/recepciones/ordenes/${encodeURIComponent(ordenId)}`;
    try{const result=await http(scope,'POST',{tipo:'recepcion',confirmar:true,clave_operacion:key,observacion:get('[data-observacion]').value,lineas,cajas:editorRecepcion.payload()});
      pendingKey=null;get('[data-review-dialog]').close();incidentDrafts.clear();editorRecepcion.limpiar();get('[data-observacion]').value='';get('[data-error-recepcion]').hidden=true;
      showToast(result.data.confirmacion||'Recepción confirmada.','success');await cargar();}
    catch(error){get('[data-error-recepcion]').textContent=error.message;get('[data-error-recepcion]').hidden=false;showToast(error.message,'error');}
    finally{busy=false;get('[data-confirm-recepcion]').disabled=false;}
  }
  get('[data-llegada-parcial]')?.addEventListener('click',()=>{get('[data-llegada-parcial]').setAttribute('aria-pressed','true');get('[data-lineas-recepcion]').scrollIntoView({behavior:'smooth',block:'center'});});
  get('[data-review-receipt]').addEventListener('click',revisarRecepcion);
  get('[data-review-back]').addEventListener('click',()=>get('[data-review-dialog]').close());
  get('[data-confirm-recepcion]').addEventListener('click',guardarRecepcion);
  get('[data-form-recepcion]').addEventListener('submit',event=>event.preventDefault());
  // Registro de incidencias en el modal compartido. El formulario se crea en cada apertura,
  // así sus eventos no se acumulan; Cancelar no modifica la fila.
  function abrirModalIncidencias(row) {
    const id = Number(row.dataset.linea);
    const arrived = Number(row.querySelector('[data-recibidas]').value || 0);
    const modelo = row.querySelector('td strong')?.textContent || 'Modelo';
    const form = document.createElement('form');
    form.id = 'recepcionIncidenciasForm';
    form.className = 'form-stack';
    form.noValidate = true;
    const cajaDanadas = Number(row.dataset.cajaDanadas || 0), cajaIncorrectas = Number(row.dataset.cajaIncorrectas || 0);
    form.innerHTML = `<p class="category-confirm-message">Llegaron <strong>${formatNumber(arrived)}</strong> ${arrived === 1 ? 'unidad' : 'unidades'} de este modelo. Según las cajas, <strong>${formatNumber(cajaDanadas)}</strong> están dañadas y <strong>${formatNumber(cajaIncorrectas)}</strong> son de un modelo incorrecto. Describe cada motivo; por tipo deben sumar lo registrado en las cajas.</p>
      <div class="form-stack" data-issue-list></div><button class="btn-secondary-action" type="button" data-add-issue>Agregar otro motivo</button>
      <p class="field-error" data-issue-form-error role="alert"></p>`;
    renderIssueEntries(form, id, incidentDrafts.get(id)?.incidencias || [['Daño', cajaDanadas], ['Modelo incorrecto', cajaIncorrectas]]
      .filter(([, cantidad]) => cantidad > 0).map(([tipo, cantidad_afectada]) => ({ tipo, cantidad_afectada })));
    const formError = form.querySelector('[data-issue-form-error]');
    form.addEventListener('click', event => {
      if (event.target.closest('[data-add-issue]')) { renderIssueEntries(form, id, [...leerIncidencias(form), {}]); form.querySelector('[data-issue-entry]:last-child [data-issue-count]')?.focus(); }
      const remove = event.target.closest('[data-remove-issue]');
      if (remove) { remove.closest('[data-issue-entry]').remove(); const restantes = leerIncidencias(form); renderIssueEntries(form, id, restantes); }
    });
    form.addEventListener('input', event => {
      if (!event.target.matches('[data-issue-count]')) return;
      formError.textContent = '';
      form.querySelectorAll('[data-issue-count]').forEach(input => validarCantidadIncidencia(form, arrived, input, input === event.target));
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      formError.textContent = '';
      const entries = leerIncidencias(form);
      if (entries.every(entry => String(entry.cantidad_afectada).trim() === '') && cajaDanadas + cajaIncorrectas === 0) {
        incidentDrafts.delete(id);
        modal.close(); actualizarFila(row);
        return;
      }
      if (![...form.querySelectorAll('[data-issue-count]')].map(input => validarCantidadIncidencia(form, arrived, input, true)).every(Boolean)) return;
      try {
        const issues = normalizarIncidenciasUi(entries, arrived);
        const sum = issues.reduce((totalIssues, issue) => totalIssues + issue.cantidad_afectada, 0);
        if (!incidenciasCoincidenConCajas(row, issues)) {
          formError.textContent = `Los motivos deben sumar lo registrado en las cajas: ${formatNumber(cajaDanadas)} dañadas y ${formatNumber(cajaIncorrectas)} de modelo incorrecto.`;
          return;
        }
        incidentDrafts.set(id, { incidencias: issues, originalCantidad: sum, auto: false,
          cantidad_danada: issues.filter(issue => issue.tipo === 'Daño').reduce((n, issue) => n + issue.cantidad_afectada, 0),
          cantidad_incorrecta: issues.filter(issue => issue.tipo === 'Modelo incorrecto').reduce((n, issue) => n + issue.cantidad_afectada, 0) });
        modal.close(); actualizarFila(row);
        get('[data-error-recepcion]').hidden = true;
        showToast('Incidencias registradas en el lote. Se guardarán al confirmar la recepción.', 'success');
      } catch (error) { formError.textContent = error.message; }
    });
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'btn-primary-action';
    submit.setAttribute('form', form.id);
    submit.textContent = 'Guardar incidencias';
    modal.open(`Incidencias · ${modelo}`, 'Unidades con problemas en este lote', form, [modal.createButton('Cancelar', 'btn-cancel', () => modal.close()), submit]);
    form.querySelector('[data-issue-type]')?.focus();
  }
  root.addEventListener('click', event => {
    const toggle = event.target.closest('[data-issue-toggle]');
    if (toggle) {
      const row = toggle.closest('[data-linea]') || get(`[data-lineas-recepcion] [data-linea="${toggle.dataset.issueLine}"]`);
      if (row) abrirModalIncidencias(row);
    }
  });
  get('[data-form-reposicion]').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const cards = [...get('[data-lineas-reposicion]').querySelectorAll('[data-repo-modelo]')];
    const validacionCajas = editorReposicion.validar();
    if (!validacionCajas.ok) { get('[data-error-reposicion]').textContent = validacionCajas.mensaje; get('[data-error-reposicion]').hidden = false; return; }
    if (!actualizarReparto()) { get('[data-error-reposicion]').textContent = 'Revisa las cantidades de reposición.'; get('[data-error-reposicion]').hidden = false; return; }
    const modelos = cards.map(card => ({ id_modelo: Number(card.dataset.repoModelo), cantidad: card.querySelector('[data-cantidad-reposicion]').value })).filter(item => Number(item.cantidad) > 0);
    if (!modelos.length) { get('[data-error-reposicion]').textContent = 'Indica al menos una unidad recibida como reposición.'; get('[data-error-reposicion]').hidden = false; return; }
    const key = pendingKey || uuid(); pendingKey = key; busy = true;
    get('[data-error-reposicion]').hidden = true; get('[data-guardar-reposicion]').disabled = true;
    try {
      const scope=recepcionConsolidada?`/api/recepciones/solicitudes/${encodeURIComponent(solicitudId)}`:`/api/recepciones/ordenes/${encodeURIComponent(ordenId)}`;
      const result = await http(scope, 'POST', { tipo: 'reposicion', clave_operacion: key, observacion: get('[data-observacion-reposicion]').value, modelos, cajas: editorReposicion.payload() });
      pendingKey = null; reposicionAbierta = false; get('[data-observacion-reposicion]').value = ''; editorReposicion.limpiar();
      showToast(result.data.confirmacion || 'Reposición guardada.', 'success');
      await cargar();
    } catch (error) { get('[data-error-reposicion]').textContent = error.message; get('[data-error-reposicion]').hidden = false; showToast(error.message, 'error'); }
    finally { busy = false; get('[data-guardar-reposicion]').disabled = false; }
  });

  await cargar();
}
