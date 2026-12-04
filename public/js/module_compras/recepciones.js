import { http, formatNumber, showToast } from '../utils.js';
import { receiptEligible } from './workflowRules.js';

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
  const get = selector => root.querySelector(selector);
  const [routePath, queryString = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(queryString);
  const solicitudFiltro = params.get('solicitud');
  const ordenId = params.get('orden');
  const submodule = ['recepciones/registrar', 'recepciones/entradas', 'recepciones/incidencias'].includes(routePath) ? routePath : 'recepciones';
  const routeForTab = name => `recepciones/${name === 'historial' ? 'entradas' : name === 'incidencias' ? 'incidencias' : 'registrar'}`;
  const detailHash = (page, order = ordenId) => `#/${page}${order ? `?orden=${encodeURIComponent(order)}&solicitud=${encodeURIComponent(solicitudFiltro || '')}` : solicitudFiltro ? `?solicitud=${encodeURIComponent(solicitudFiltro)}` : ''}`;
  let data;
  let pendingKey = null;
  let activeListTab = submodule === 'recepciones/entradas' ? 'historial' : submodule === 'recepciones/incidencias' ? 'incidencias' : 'por-recibir';
  const incidentDrafts = new Map();
  const editLineSnapshots = new Map();
  let reviewReady = false;
  let draftEditId = null;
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

  function renderListaOrdenes(ordenes) {
    const search = String(get('[data-list-search]').value || '').trim().toLocaleLowerCase('es');
    const base = ordenes.filter(o => o.estado_orden !== 'Cancelada' && o.estado_solicitud !== 'Cancelada');
    const open = base.filter(o => receiptEligible(o.estado_orden) && Number(o.cantidad_pendiente_entrega) > 0);
    const issues = base.filter(o => o.cantidad_por_reponer > 0);
    const rows = (activeListTab === 'historial' ? base.filter(o => o.cantidad_entradas > 0) : activeListTab === 'incidencias' ? issues : open)
      .filter(o => !search || [o.proveedor,o.codigo_orden,o.colegios].some(x => String(x||'').toLocaleLowerCase('es').includes(search)));
    get('[data-resumen-pedidos]').textContent = formatNumber(open.length);
    get('[data-resumen-unidades]').textContent = formatNumber(total(open,'cantidad_pendiente'));
    get('[data-resumen-incidencias]').textContent = formatNumber(issues.reduce((n,o)=>n+Number(o.cantidad_por_reponer||0),0));
    root.querySelectorAll('[data-list-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.listTab===activeListTab)));
    get('[data-listado-vacio]').hidden=rows.length>0;
    const groups=new Map(); for(const o of rows){if(!groups.has(o.proveedor))groups.set(o.proveedor,[]);groups.get(o.proveedor).push(o);}
    get('[data-lista-ordenes]').innerHTML=[...groups].map(([supplier,orders])=>`<section class="recepciones-proveedor-card"><header><div class="recepciones-proveedor-identidad"><span class="recepciones-proveedor-icono" aria-hidden="true"><i class="bi bi-shop"></i></span><h2>${esc(supplier)}</h2></div><span>${orders.length} ${orders.length===1?'pedido':'pedidos'}</span></header><div class="recepciones-pedidos-lista">${orders.map(o=>{
      const enabled=receiptEligible(o.estado_orden),complete=Number(o.cantidad_pendiente_entrega)===0,partial=Number(o.cantidad_recibida)>0;
      const pendienteEntrega=Number(o.cantidad_pendiente_entrega||0);
      const porReponer=Number(o.cantidad_por_reponer||0);
      const status=complete?'Completa':partial?'Parcial':'Por recibir';
      const schools=String(o.colegios||'').split(' / ').filter(Boolean);
      const progreso=o.cantidad_pedida>0?Math.min(100,Math.round((Number(o.cantidad_conforme)/Number(o.cantidad_pedida))*100)):0;
      const actionAttrs=`data-abrir-orden="${o.id_orden}" data-solicitud="${o.id_solicitud}"`;
      let actions='';
      if(activeListTab==='historial') actions=`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="entradas">Ver entradas <span aria-hidden="true">→</span></button>`;
      else if(activeListTab==='incidencias') actions=`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="incidencias">Ver incidencias <span aria-hidden="true">→</span></button>`;
      else if(enabled&&pendienteEntrega>0) {
        actions=`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="registrar">Registrar llegada <span aria-hidden="true">→</span></button>`;
        if(porReponer>0) actions+=`<button class="btn-secondary-action" type="button" ${actionAttrs} data-destino="incidencias">Registrar reposición</button>`;
      } else if(porReponer>0) actions=`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="incidencias">Registrar reposición <span aria-hidden="true">→</span></button>`;
      else actions=`<button class="btn-primary-action" type="button" ${actionAttrs} data-destino="entradas">Ver entradas <span aria-hidden="true">→</span></button>`;
      const alertaReponer=porReponer>0?`<span class="recepciones-alerta-reposicion"><i class="bi bi-exclamation-circle" aria-hidden="true"></i>${formatNumber(porReponer)} ${porReponer===1?'unidad':'unidades'} por reponer</span>`:'';
      return `<article class="recepciones-pedido-card"><div class="recepciones-pedido-identidad"><div class="recepciones-pedido-codigo"><strong>${esc(o.codigo_orden)}</strong><span class="recepciones-estado-orden is-enabled">${esc(o.estado_orden)}</span></div><div class="recepciones-colegios">${schools.length?schools.map(school=>`<span>${esc(school)}</span>`).join(''):'<span>Colegio sin identificar</span>'}</div><span class="recepciones-fecha">Orden · ${esc(fechaCorta(o.fecha_emision))}</span></div><div class="recepciones-pedido-centro"><div class="recepciones-pedido-metricas"><div><span>Modelos</span><strong>${formatNumber(o.cantidad_modelos)}</strong></div><div><span>Solicitadas</span><strong>${formatNumber(o.cantidad_pedida)}</strong></div><div><span>Por completar</span><strong>${formatNumber(o.cantidad_pendiente_entrega)}</strong></div></div><div class="recepciones-progreso-resumen"><div class="recepciones-progress-info"><span>Recibidas conformes</span><strong>${formatNumber(o.cantidad_conforme)} de ${formatNumber(o.cantidad_pedida)}</strong></div><div class="recepciones-pedido-progreso" role="progressbar" aria-label="Unidades conformes recibidas" aria-valuemin="0" aria-valuemax="${formatNumber(o.cantidad_pedida)}" aria-valuenow="${formatNumber(o.cantidad_conforme)}"><span style="width:${progreso}%"></span></div></div></div><div class="recepciones-pedido-final"><span class="recepciones-estado ${complete?'recepciones-estado-completa':partial?'recepciones-estado-parcial':''}">${status}</span>${alertaReponer}<div class="recepciones-pedido-acciones">${actions}</div></div></article>`;
    }).join('')}</div></section>`).join('');
    get('[data-listado]').hidden=false;get('[data-listado-contenido]').hidden=false;
  }  function renderResumen() {
    const pedidas = total(data.lineas, 'cantidad_pedida');
    const recibidasAntes = total(data.recepciones.filter(receipt => receipt.estado === 'Confirmada' && !String(receipt.codigo_lote).startsWith('REP-')), 'cantidad_recibida');
    get('[data-order-title]').textContent = data.ordenes[0]?.codigo || '';
    get('[data-order-subtitle]').textContent = data.proveedor;
    get('[data-pedidas]').textContent = formatNumber(pedidas);
    get('[data-recibido-anterior]').textContent = formatNumber(recibidasAntes);
    get('[data-conformes]').textContent = formatNumber(total(data.lineas, 'cantidad_conforme_acumulada'));
    get('[data-pendientes]').textContent = formatNumber(total(data.lineas, 'cantidad_pendiente'));
    get('[data-total-recepciones]').textContent = formatNumber(data.recepciones.length);
    get('[data-total-lotes]').textContent = formatNumber(data.recepciones.length);
    get('[data-total-incidencias]').textContent = formatNumber(data.grupos_incidencias.filter(item => item.por_reponer > 0).length);
    get('[data-recepciones-contenido]').hidden = false;
    renderLineas(); renderHistorial(); renderIncidencias(); setTab(activeTab);
  }
  function renderLineas() {
    const groups=new Map();
    for(const line of data.lineas){if(!groups.has(line.id_orden))groups.set(line.id_orden,{codigo:line.codigo_orden,lineas:[]});groups.get(line.id_orden).lineas.push(line);}
    const enabled=data.lineas.some(line=>line.puede_recibir);
    get('[data-order-disabled]').hidden=enabled;
    if(get('[data-recibir-todo]'))get('[data-recibir-todo]').disabled=!enabled;
    if(get('[data-llegada-parcial]'))get('[data-llegada-parcial]').disabled=!enabled;
    get('[data-lineas-recepcion]').innerHTML=[...groups].map(([id,group])=>`<section class="recepciones-orden-card"><header class="recepciones-orden-card-header"><h3>Productos de esta recepción</h3><span>${formatNumber(total(group.lineas,'cantidad_pendiente'))} por completar</span></header><div class="recepciones-table-scroll"><table class="recepciones-tabla recepciones-table-new"><thead><tr><th>Modelo</th><th>Pendiente antes del lote</th><th>Llegaron</th><th>Con problemas</th><th>Conformes</th></tr></thead><tbody>${group.lineas.map(line=>{const puedeRecibir=Boolean(line.puede_recibir)&&Number(line.cantidad_pendiente_entrega)>0;const porReponer=data.incidencias.filter(issue=>Number(issue.id_modelo)===Number(line.id_modelo)).reduce((sum,issue)=>sum+Number(issue.por_reponer||0),0);const detallePendiente=Number(line.cantidad_pendiente_entrega)>0?`${formatNumber(line.cantidad_pendiente_entrega)} por llegar`:porReponer>0?`0 por llegar · ${formatNumber(porReponer)} por reponer`:'0 por llegar';return `<tr data-linea="${line.id_orden_detalle}" data-receivable="${puedeRecibir}" data-pendiente="${line.cantidad_pendiente_entrega}" data-original-pendiente="${line.cantidad_pendiente_entrega}" data-pedida="${line.cantidad_pedida}" data-conforme-acumulado="${line.cantidad_conforme_acumulada}"><td data-label="Modelo"><strong>${esc(line.modelo)}</strong>${line.presentacion?`<small>${esc(line.presentacion)}</small>`:''}</td><td data-label="Pendiente antes del lote"><small class="recepciones-modelo-pendiente">${detallePendiente}</small></td><td data-label="Llegaron"><button type="button" class="recepciones-issue-toggle" data-issue-toggle hidden>Agregar incidencia</button><div class="recepciones-issue-editor" data-issue-editor hidden><p data-issue-quantity></p><div data-issue-list></div><button type="button" data-add-issue>Agregar otro motivo</button><button type="button" data-save-issue>Guardar incidencias</button></div><small class="recepciones-issue-summary" data-issue-summary></small><div class="recepciones-cantidad-control"><button type="button" data-step="menos" data-campo="recibidas" aria-label="Restar unidades recibidas" ${puedeRecibir?'':'disabled'}>−</button><input type="number" min="0" max="${line.cantidad_pendiente_entrega}" step="1" value="0" data-recibidas aria-label="Unidades que llegaron" ${puedeRecibir?'':'disabled'}><button type="button" data-step="mas" data-campo="recibidas" aria-label="Sumar unidades recibidas" ${puedeRecibir?'':'disabled'}>+</button></div></td><td data-label="Con problemas"><input type="number" min="0" max="0" step="1" value="0" data-danadas aria-label="Unidades con problemas" readonly ${puedeRecibir?'':'disabled'}></td><td data-label="Conformes"><strong class="recepciones-bien" data-bien>0</strong></td></tr>`;}).join('')}</tbody></table></div></section>`).join('');
    get('[data-receipt-preview]').hidden=false;
    actualizaPreview();
  }  function renderIssueEntries(row, entries = []) {
    const list = row.querySelector('[data-issue-list]');
    const values = entries.length ? entries : [{}];
    list.innerHTML = values.map((issue, index) => `<div class="recepciones-issue-entry" data-issue-entry>
      <label>Motivo<select data-issue-type><option value="Daño" ${issue.tipo === 'Daño' ? 'selected' : ''}>Dañado</option><option value="Modelo incorrecto" ${issue.tipo === 'Modelo incorrecto' ? 'selected' : ''}>Modelo incorrecto</option></select></label>
      <label>Cantidad<input type="number" min="1" max="1000000" step="1" value="${issue.cantidad_afectada ?? ''}" data-issue-count aria-label="Cantidad afectada"></label>
      <label>Observación (opcional)<input type="text" maxlength="1000" value="${esc(issue.descripcion || '')}" data-issue-description></label>
      <button type="button" data-remove-issue aria-label="Quitar motivo ${index + 1}">Quitar</button></div>`).join('');
  }
  function actualizarFila(row) {
    const arrived = row.querySelector('[data-recibidas]');
    const problems = row.querySelector('[data-danadas]');
    const a = entero(arrived.value) ? Number(arrived.value) : 0;
    arrived.max = String(Number(row.dataset.pendiente));
    const p = entero(problems.value) ? Number(problems.value) : 0;
    const id = Number(row.dataset.linea), snapshot = editLineSnapshots.get(id), saved = incidentDrafts.get(id);
    const unchanged = snapshot && draftEditId && snapshot.recibida === a && snapshot.problemas === p;
    const savedTotal = saved?.incidencias?.reduce((sum, issue) => sum + Number(issue.cantidad_afectada || 0), 0) || 0;
    const conforme = unchanged ? snapshot.conforme : Math.max(0, a - p);
    row.querySelector('[data-bien]').textContent = formatNumber(conforme);
    const toggle = row.querySelector('[data-issue-toggle]');
    toggle.hidden = a === 0 || row.dataset.receivable !== 'true';
    row.querySelector('[data-issue-quantity]').textContent = p ? `Registra el motivo y la cantidad para ${formatNumber(p)} ${p === 1 ? 'unidad' : 'unidades'}` : '';
    if (p === 0) {
      incidentDrafts.delete(id);
      row.querySelector('[data-issue-summary]').textContent = unchanged && snapshot.recibida - snapshot.conforme - snapshot.danada - snapshot.incorrecta > 0 ? `${snapshot.recibida-snapshot.conforme-snapshot.danada-snapshot.incorrecta} sin inspeccionar` : '';
      row.querySelector('[data-issue-editor]').hidden = true;
    } else if (saved && savedTotal === p) {
      const summary = saved.incidencias.map(issue => `${issue.tipo}: ${issue.cantidad_afectada}`).join(' · ');
      row.querySelector('[data-issue-summary]').textContent = `${unchanged && snapshot.recibida-snapshot.conforme-snapshot.danada-snapshot.incorrecta > 0 ? 'Unidades sin inspeccionar · ' : ''}${summary}`;
    } else if (saved) {
      row.querySelector('[data-issue-summary]').textContent = 'La suma de incidencias debe coincidir con las unidades con problemas.';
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
      pending += Math.max(0, Number(row.dataset.pedida)-Number(row.dataset.conformeAcumulado)-Math.max(0,a-p));
      if (a > 0) {
        try { const normalized = normalizarIncidenciasUi(issues, a); if (normalized.reduce((sum, issue) => sum+issue.cantidad_afectada, 0) !== p) valid = false; }
        catch { valid = false; }
        if (p > 0 && !incidentDrafts.has(id)) valid = false;
      }
    }
    get('[data-preview-arrived]').textContent = formatNumber(arrived);
    get('[data-preview-ordered]').textContent = formatNumber(total(data.lineas, 'cantidad_pedida'));
    get('[data-preview-previous]').textContent = formatNumber(total(data.lineas, 'cantidad_recibida_acumulada'));
    get('[data-preview-problems]').textContent = formatNumber(problems);
    get('[data-preview-good]').textContent = formatNumber(good);
    get('[data-preview-undelivered]').textContent = formatNumber(undelivered);
    get('[data-preview-pending]').textContent = formatNumber(pending);
    get('[data-review-receipt]').disabled = arrived === 0 || !valid || !data.lineas.some(line => line.puede_recibir);
  }
  function renderHistorial(){
    const history=get('[data-historial]');get('[data-vacio-historial]').hidden=data.recepciones.length>0;
    history.innerHTML=data.recepciones.map(receipt=>{const arrived=total(receipt.detalles,'cantidad_recibida'),good=total(receipt.detalles,'cantidad_conforme'),bad=arrived-good;return `<article class="recepcion-card"><header><strong>Lote · ${esc(receipt.codigo_lote)}</strong><span>${esc(fechaHora(receipt.fecha_recepcion))} · ${esc(receipt.responsable||'')} · ${esc(receipt.estado)}</span></header><div class="recepciones-batch-summary"><span>${formatNumber(arrived)} llegaron</span><span>${formatNumber(good)} conformes</span><span>${formatNumber(bad)} con problemas</span></div>${receipt.observacion?`<p class="recepcion-nota">${esc(receipt.observacion)}</p>`:''}<details><summary>Ver detalle</summary><div class="recepciones-historial-lineas">${receipt.detalles.map(line=>`<div class="recepciones-historial-linea"><div><strong>${esc(line.modelo)}</strong></div><span>Llegaron <strong>${formatNumber(line.cantidad_recibida)}</strong></span><span>Conformes <strong>${formatNumber(line.cantidad_conforme)}</strong></span><span>Con problemas <strong>${formatNumber(Number(line.cantidad_danada)+Number(line.cantidad_incorrecta))}</strong></span></div>`).join('')}</div></details>${receipt.estado==='Borrador'?`<div class="recepciones-pedido-acciones"><button class="btn-secondary-action" type="button" data-editar-lote="${receipt.id_recepcion}">Editar inspección</button><button class="btn-primary-action" type="button" data-confirmar-lote="${receipt.id_recepcion}">Confirmar lote</button><button class="btn-cancel" type="button" data-cancelar-lote="${receipt.id_recepcion}">Cancelar borrador</button></div>`:''}</article>`;}).join('');
  }
  function renderIncidencias() {
    const groups = data.grupos_incidencias;
    const open = groups.filter(group => group.por_reponer > 0);
    get('[data-vacio-incidencias]').hidden = groups.length > 0;
    get('[data-abrir-reposicion]').hidden = open.length === 0 || reposicionAbierta;
    get('[data-incidencias]').innerHTML = groups.map(group => `<article class="recepciones-incidencia-card">
      <div class="recepciones-incidencia-cabecera"><div><strong>${esc(group.modelo)}</strong>${group.presentacion ? `<span>${esc(group.presentacion)}</span>` : ''}</div><span class="recepciones-estado ${group.por_reponer ? 'recepciones-estado-cancelada' : 'recepciones-estado-completa'}">${group.por_reponer ? 'Pendiente' : 'Resuelta'}</span></div>
      <div class="recepciones-incidencia-cifras"><div><span>Con problemas</span><strong>${formatNumber(group.cantidad_danada)}</strong></div><div><span>Repuestas</span><strong>${formatNumber(group.cantidad_repuesta)}</strong></div><div><span>Por reponer</span><strong>${formatNumber(group.por_reponer)}</strong></div></div>
    </article>`).join('');
    get('[data-casos-originales]').innerHTML = groups.flatMap(group => group.casos.map(issue => `<article class="recepciones-caso">
      <strong>${esc(group.modelo)} · ${esc(issue.codigo_orden)}</strong><p>${esc(fechaHora(issue.fecha_recepcion))} · ${formatNumber(issue.cantidad_afectada)} ${esc(issue.tipo)} · ${formatNumber(issue.cantidad_repuesta)} repuestas</p>
      ${issue.descripcion ? `<p>${esc(issue.descripcion)}</p>` : ''}</article>`)).join('');
    if (reposicionAbierta) renderFormularioReposicion();
  }

  function renderFormularioReposicion() {
    const groups = data.grupos_incidencias.filter(group => group.por_reponer > 0);
    get('[data-form-reposicion]').hidden = !reposicionAbierta;
    get('[data-abrir-reposicion]').hidden = groups.length === 0 || reposicionAbierta;
    get('[data-lineas-reposicion]').innerHTML = groups.map(group => `<article class="recepciones-reposicion-modelo" data-repo-modelo="${group.id_modelo}" data-max-reposicion="${group.por_reponer}">
      <div><strong>${esc(group.modelo)}</strong>${group.presentacion ? `<span>${esc(group.presentacion)}</span>` : ''}<small>${formatNumber(group.por_reponer)} pendientes</small></div>
      <div class="recepciones-cantidad"><button type="button" data-repo-step="menos" aria-label="Restar reposición">−</button><input type="number" min="0" max="${group.por_reponer}" step="1" value="0" data-cantidad-reposicion aria-label="Cantidad de reposición"><button type="button" data-repo-step="mas" aria-label="Sumar reposición">+</button></div>
      <span>Quedarían <strong data-reposicion-quedara>${formatNumber(group.por_reponer)}</strong></span></article>`).join('');
    actualizarReparto();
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
      if (!ordenId) {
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
      if (!/^\d+$/.test(ordenId)) throw new Error('El pedido indicado no es válido.');
      get('[data-listado]').hidden = true;
      get('[data-detalle]').hidden = false;
      mensaje('[data-recepciones-estado]', 'Cargando pedido…');
      const result = await http(`/api/recepciones/ordenes/${encodeURIComponent(ordenId)}`);
      if (!result?.success || !result.data) throw new Error('No se pudo cargar el detalle del pedido.');
      data = result.data;
      mensaje('[data-recepciones-estado]', '');
      renderResumen();
    } catch (error) {
      if (ordenId) mensaje('[data-recepciones-estado]', error.message, true);
      else { get('[data-listado-estado]').textContent = error.message; get('[data-listado-estado]').classList.add('recepciones-error'); }
      showToast(error.message, 'error');
    }
  }

  root.addEventListener('click', event => {
    const editarLote=event.target.closest('[data-editar-lote]');
    if(editarLote){
      const receipt=data.recepciones.find(item=>Number(item.id_recepcion)===Number(editarLote.dataset.editarLote));
      if(!receipt||receipt.estado!=='Borrador')return;
      draftEditId=Number(receipt.id_recepcion);incidentDrafts.clear();editLineSnapshots.clear();
      for(const detail of receipt.detalles){
        const row=get(`[data-linea="${detail.id_orden_detalle}"]`);if(!row)continue;
        const problem=Number(detail.cantidad_danada)+Number(detail.cantidad_incorrecta);
        editLineSnapshots.set(Number(detail.id_orden_detalle),{recibida:Number(detail.cantidad_recibida),conforme:Number(detail.cantidad_conforme),danada:Number(detail.cantidad_danada),incorrecta:Number(detail.cantidad_incorrecta),problemas:problem});
        row.querySelector('[data-recibidas]').value=String(detail.cantidad_recibida);
        row.querySelector('[data-danadas]').value=String(problem);
        if(problem){
          const prior=data.incidencias.filter(issue=>Number(issue.id_recepcion)===draftEditId&&Number(issue.id_recepcion_detalle)===Number(detail.id_recepcion_detalle));
          const savedIssues=prior.length?prior.map(issue=>({tipo:issue.tipo,cantidad_afectada:Number(issue.cantidad_afectada),descripcion:issue.descripcion||null})):
            [Number(detail.cantidad_danada)>0?{tipo:'Daño',cantidad_afectada:Number(detail.cantidad_danada),descripcion:null}:null,
             Number(detail.cantidad_incorrecta)>0?{tipo:'Modelo incorrecto',cantidad_afectada:Number(detail.cantidad_incorrecta),descripcion:null}:null].filter(Boolean);
          incidentDrafts.set(Number(detail.id_orden_detalle),{incidencias:savedIssues,originalCantidad:problem,
            cantidad_danada:Number(detail.cantidad_danada),cantidad_incorrecta:Number(detail.cantidad_incorrecta)});
          renderIssueEntries(row,savedIssues);
        }
        actualizarFila(row);
      }
      get('[data-observacion]').value=receipt.observacion||'';
      get('[data-error-recepcion]').hidden=true;setTab('registrar');
      get('[data-receipt-preview]').scrollIntoView({behavior:'smooth',block:'start'});
      return;
    }
    const confirmarLote=event.target.closest('[data-confirmar-lote]');
    const cancelarLote=event.target.closest('[data-cancelar-lote]');
    if(confirmarLote||cancelarLote){
      const id=Number((confirmarLote||cancelarLote).dataset.confirmarLote||(confirmarLote||cancelarLote).dataset.cancelarLote);
      const action=confirmarLote?'confirmar':'cancelar';
      void http(`/api/recepciones/ordenes/${encodeURIComponent(ordenId)}/recepciones/${id}/${action}`,'POST',{})
        .then(()=>{showToast(action==='confirmar'?'Recepción confirmada.':'Borrador cancelado.','success');return cargar();})
        .catch(error=>{showToast(error.message,'error');});
      return;
    }
    const listTab=event.target.closest('[data-list-tab]'); if(listTab){activeListTab=listTab.dataset.listTab;if(window._recepcionesRows)renderListaOrdenes(window._recepcionesRows);}
    const tab = event.target.closest('[data-tab]');
    if (tab) {
      const page = routeForTab(tab.dataset.tab);
      if (page !== submodule) location.hash = detailHash(page);
      setTab(tab.dataset.tab);
    }
    const openOrder = event.target.closest('[data-abrir-orden]');
    if (openOrder) {
      const page = openOrder.dataset.destino ? `recepciones/${openOrder.dataset.destino}`
        : submodule === 'recepciones' ? (activeListTab === 'historial' ? 'recepciones/entradas' : activeListTab === 'incidencias' ? 'recepciones/incidencias' : 'recepciones/registrar') : submodule;
      location.hash = `#/${page}?orden=${encodeURIComponent(openOrder.dataset.abrirOrden)}&solicitud=${encodeURIComponent(openOrder.dataset.solicitud)}`;
    }
    if (event.target.closest('[data-volver-lista]')) location.hash = detailHash(submodule, null);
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
    if (event.target.closest('[data-cancelar-reposicion]')) { reposicionAbierta = false; pendingKey = null; renderIncidencias(); }
  });

  root.addEventListener('input', event => {
    if(event.target.matches('[data-list-search]')){if(window._recepcionesRows)renderListaOrdenes(window._recepcionesRows);}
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
    const rows = [...get('[data-lineas-recepcion]').querySelectorAll('[data-linea]')];
    const lines = rows.map(row => ({ row, a: Number(row.querySelector('[data-recibidas]').value || 0), p: Number(row.querySelector('[data-danadas]').value || 0), id: Number(row.dataset.linea) })).filter(item => item.a > 0);
    if (rows.some(row => { const a=row.querySelector('[data-recibidas]').value,p=row.querySelector('[data-danadas]').value; return !entero(a===''?'0':a)||!entero(p===''?'0':p); })) {
      get('[data-error-recepcion]').textContent='Usa cantidades enteras de cero o mayores.';get('[data-error-recepcion]').hidden=false;return false;
    }
    if (!lines.length) { get('[data-error-recepcion]').textContent='Indica las unidades que llegaron; no se puede guardar un lote vacío.';get('[data-error-recepcion]').hidden=false;return false; }
    if (lines.some(item => item.a>Number(item.row.dataset.pendiente)||item.p>item.a)) {
      get('[data-error-recepcion]').textContent='Revisa las cantidades: no pueden superar lo pendiente ni las unidades que llegaron.';get('[data-error-recepcion]').hidden=false;return false;
    }
    if (lines.some(item=>!item.row.querySelector('[data-issue-editor]').hidden)) { get('[data-error-recepcion]').textContent='Guarda o cierra las incidencias antes de revisar.';get('[data-error-recepcion]').hidden=false;return false; }
    for (const item of lines) {
      const saved=incidentDrafts.get(item.id)?.incidencias||[];
      try { if(normalizarIncidenciasUi(saved,item.a).reduce((sum,issue)=>sum+issue.cantidad_afectada,0)!==item.p) throw new Error(); }
      catch { get('[data-error-recepcion]').textContent='Registra cada motivo y su cantidad; el total debe coincidir con las unidades con problemas.';get('[data-error-recepcion]').hidden=false;return false; }
    }
    const arrived=lines.reduce((n,item)=>n+item.a,0),problems=lines.reduce((n,item)=>n+item.p,0),good=arrived-problems;
    const undelivered=rows.reduce((n,row)=>n+Math.max(0,Number(row.dataset.originalPendiente)-Number(row.querySelector('[data-recibidas]').value||0)),0);
    const pending=rows.reduce((n,row)=>n+Math.max(0,Number(row.dataset.pedida)-Number(row.dataset.conformeAcumulado)-Math.max(0,Number(row.querySelector('[data-recibidas]').value||0)-Number(row.querySelector('[data-danadas]').value||0))),0);
    const issues=lines.flatMap(item=>(incidentDrafts.get(item.id)?.incidencias||[]).map(issue=>`<p>${esc(item.row.querySelector('td strong').textContent)} · ${formatNumber(issue.cantidad_afectada)} · ${esc(issue.tipo)} · ${esc(issue.descripcion||'Sin detalle')}</p>`));
    get('[data-review-content]').innerHTML=`<p><strong>${esc(data.proveedor)} · ${esc(data.ordenes[0]?.codigo||'')}</strong></p><ul><li>${formatNumber(arrived)} llegaron</li><li>${formatNumber(good)} conformes</li><li>${formatNumber(problems)} con problemas</li><li>${formatNumber(undelivered)} aún no llegaron</li><li>${formatNumber(pending)} por completar</li></ul>${issues.join('')}`;
    get('[data-review-dialog]').showModal();return true;
  }
  async function guardarRecepcion() {
    if(busy)return;
    const lineas=[...get('[data-lineas-recepcion]').querySelectorAll('[data-linea]')].map(row=>{
      const id=Number(row.dataset.linea),arrived=Number(row.querySelector('[data-recibidas]').value||0),amount=Number(row.querySelector('[data-danadas]').value||0),saved=incidentDrafts.get(id),snapshot=editLineSnapshots.get(id);
      const sameDraft=snapshot&&snapshot.recibida===arrived&&snapshot.problemas===amount;
      const incidencias=amount&&saved?normalizarIncidenciasUi(saved.incidencias,arrived):[];
      const cantidad_danada=sameDraft?snapshot.danada:incidencias.filter(issue=>issue.tipo==='Daño').reduce((sum,issue)=>sum+issue.cantidad_afectada,0);
      const cantidad_incorrecta=sameDraft?snapshot.incorrecta:incidencias.filter(issue=>issue.tipo==='Modelo incorrecto').reduce((sum,issue)=>sum+issue.cantidad_afectada,0);
      return {id_orden_detalle:id,cantidad_recibida:arrived,cantidad_conforme:sameDraft?snapshot.conforme:arrived-amount,cantidad_danada,cantidad_incorrecta,incidencias};
    }).filter(line=>line.cantidad_recibida>0);
    const key=pendingKey||uuid();pendingKey=key;busy=true;get('[data-confirm-recepcion]').disabled=true;
    try{const result=draftEditId
      ?await http(`/api/recepciones/ordenes/${encodeURIComponent(ordenId)}/recepciones/${draftEditId}`,'PATCH',{observacion:get('[data-observacion]').value,lineas})
      :await http(`/api/recepciones/ordenes/${encodeURIComponent(ordenId)}`,'POST',{tipo:'recepcion',clave_operacion:key,observacion:get('[data-observacion]').value,lineas});
      draftEditId=null;pendingKey=null;get('[data-review-dialog]').close();location.hash=detailHash('recepciones/entradas');showToast(result.data.confirmacion||'Recepción guardada.','success');}
    catch(error){get('[data-error-recepcion]').textContent=error.message;get('[data-error-recepcion]').hidden=false;showToast(error.message,'error');}
    finally{busy=false;get('[data-confirm-recepcion]').disabled=false;}
  }
  get('[data-recibir-todo]')?.addEventListener('click',()=>{get('[data-recibir-todo]').setAttribute('aria-pressed','true');get('[data-llegada-parcial]').setAttribute('aria-pressed','false');for(const row of get('[data-lineas-recepcion]').querySelectorAll('[data-linea]')){row.querySelector('[data-recibidas]').value=row.dataset.pendiente;row.querySelector('[data-danadas]').value='0';actualizarFila(row);}revisarRecepcion();});
  get('[data-llegada-parcial]')?.addEventListener('click',()=>{get('[data-llegada-parcial]').setAttribute('aria-pressed','true');get('[data-recibir-todo]').setAttribute('aria-pressed','false');get('[data-lineas-recepcion]').scrollIntoView({behavior:'smooth',block:'center'});});
  get('[data-review-receipt]').addEventListener('click',revisarRecepcion);
  get('[data-review-back]').addEventListener('click',()=>get('[data-review-dialog]').close());
  get('[data-confirm-recepcion]').addEventListener('click',guardarRecepcion);
  get('[data-form-recepcion]').addEventListener('submit',event=>event.preventDefault());
  root.addEventListener('click', event => {
    const toggle=event.target.closest('[data-issue-toggle]');
    if(toggle){const row=toggle.closest('[data-linea]'),editor=row.querySelector('[data-issue-editor]'),saved=incidentDrafts.get(Number(row.dataset.linea));if(editor.hidden)renderIssueEntries(row,saved?.incidencias||[]);editor.hidden=!editor.hidden;}
    const add=event.target.closest('[data-add-issue]');
    if(add){const row=add.closest('[data-linea]'),list=row.querySelector('[data-issue-list]'),entries=[...list.querySelectorAll('[data-issue-entry]')].map(entry=>({tipo:entry.querySelector('[data-issue-type]').value,cantidad_afectada:entry.querySelector('[data-issue-count]').value,descripcion:entry.querySelector('[data-issue-description]').value}));entries.push({});renderIssueEntries(row,entries);}
    const remove=event.target.closest('[data-remove-issue]');
    if(remove){const row=remove.closest('[data-linea]'),entry=remove.closest('[data-issue-entry]');entry.remove();if(!row.querySelector('[data-issue-entry]'))renderIssueEntries(row,[{}]);const sum=[...row.querySelectorAll('[data-issue-count]')].reduce((n,input)=>n+(entero(input.value)?Number(input.value):0),0);row.querySelector('[data-danadas]').value=String(sum);incidentDrafts.delete(Number(row.dataset.linea));actualizarFila(row);}
    const save=event.target.closest('[data-save-issue]');
    if(save){const row=save.closest('[data-linea]'),id=Number(row.dataset.linea),arrived=Number(row.querySelector('[data-recibidas]').value||0),problemInput=row.querySelector('[data-danadas]');
      try{const issues=normalizarIncidenciasUi([...row.querySelectorAll('[data-issue-entry]')].map(entry=>({tipo:entry.querySelector('[data-issue-type]').value,cantidad_afectada:entry.querySelector('[data-issue-count]').value,descripcion:entry.querySelector('[data-issue-description]').value})),arrived);
        const sum=issues.reduce((total,issue)=>total+issue.cantidad_afectada,0);if(!issues.length||sum!==Number(problemInput.value)){throw new Error('La suma de motivos debe coincidir con las unidades con problemas.');}
        incidentDrafts.set(id,{incidencias:issues,originalCantidad:sum,cantidad_danada:issues.filter(issue=>issue.tipo==='Daño').reduce((n,issue)=>n+issue.cantidad_afectada,0),cantidad_incorrecta:issues.filter(issue=>issue.tipo==='Modelo incorrecto').reduce((n,issue)=>n+issue.cantidad_afectada,0)});
        row.querySelector('[data-issue-summary]').textContent=issues.map(issue=>`${issue.tipo}: ${issue.cantidad_afectada}`).join(' · ');row.querySelector('[data-issue-editor]').hidden=true;get('[data-error-recepcion]').hidden=true;actualizaPreview();
      }catch(error){showToast(error.message,'error');}}
  });
  root.addEventListener('input', event => {
    if(!event.target.matches('[data-issue-count]'))return;
    const row=event.target.closest('[data-linea]');
    const sum=[...row.querySelectorAll('[data-issue-count]')].reduce((total,input)=>total+(entero(input.value)?Number(input.value):0),0);
    row.querySelector('[data-danadas]').value=String(sum);actualizarFila(row);
  });
  get('[data-form-reposicion]').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const cards = [...get('[data-lineas-reposicion]').querySelectorAll('[data-repo-modelo]')];
    if (!actualizarReparto()) { get('[data-error-reposicion]').textContent = 'Revisa las cantidades de reposición.'; get('[data-error-reposicion]').hidden = false; return; }
    const modelos = cards.map(card => ({ id_modelo: Number(card.dataset.repoModelo), cantidad: card.querySelector('[data-cantidad-reposicion]').value })).filter(item => Number(item.cantidad) > 0);
    if (!modelos.length) { get('[data-error-reposicion]').textContent = 'Indica al menos una unidad recibida como reposición.'; get('[data-error-reposicion]').hidden = false; return; }
    const key = pendingKey || uuid(); pendingKey = key; busy = true;
    get('[data-error-reposicion]').hidden = true; get('[data-guardar-reposicion]').disabled = true;
    try {
      const result = await http(`/api/recepciones/ordenes/${encodeURIComponent(ordenId)}`, 'POST', { tipo: 'reposicion', clave_operacion: key, observacion: get('[data-observacion-reposicion]').value, modelos });
      pendingKey = null; reposicionAbierta = false; location.hash = detailHash('recepciones/entradas');
      showToast(result.data.confirmacion || 'Reposición guardada.', 'success');
    } catch (error) { get('[data-error-reposicion]').textContent = error.message; get('[data-error-reposicion]').hidden = false; showToast(error.message, 'error'); }
    finally { busy = false; get('[data-guardar-reposicion]').disabled = false; }
  });

  await cargar();
}
