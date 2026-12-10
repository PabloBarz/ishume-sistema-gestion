// Dashboard: resumen de solo lectura con datos reales de /api/dashboard/resumen.
import { http, formatNumber, showToast } from '../utils.js';
import { hasPermission } from '../auth.js';
import { esc, claseEstado } from './ordenesCompraUi.js';

const ZONA = 'America/Lima';
const formatoFechaLarga = new Intl.DateTimeFormat('es-PE', { dateStyle: 'full', timeZone: ZONA });
const formatoFechaCorta = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeZone: ZONA });
const formatoFechaHora = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short', timeZone: ZONA });
const formatoHora = new Intl.DateTimeFormat('es-PE', { timeStyle: 'short', timeZone: ZONA });

export const PERIODOS = { hoy: 'Hoy', '7d': 'Últimos 7 días', '30d': 'Últimos 30 días' };

const fecha = (valor, formato = formatoFechaCorta) => {
  if (!valor) return '';
  // Las fechas sin hora (YYYY-MM-DD) se muestran tal cual, sin desplazar por zona horaria.
  const soloFecha = typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor);
  const date = soloFecha ? new Date(`${valor}T12:00:00-05:00`) : new Date(valor);
  return Number.isNaN(date.getTime()) ? '' : formato.format(date);
};
const numero = valor => formatNumber(Number(valor) || 0) || '0';
const unidades = valor => `${numero(valor)} ${Number(valor) === 1 ? 'unidad' : 'unidades'}`;
const tono = estado => claseEstado(estado).replace('badge-', '');
const vacio = (icono, texto) => `<div class="empty-state dashboard-vacio"><i class="bi ${icono}" aria-hidden="true"></i><p>${esc(texto)}</p></div>`;
// Sin recepciones.registrar el enlace abre las entradas registradas (consulta) en vez del registro.
const enlaceRecepcion = item => item?.id_solicitud
  ? `#/recepciones/${hasPermission('recepciones.registrar') ? 'registrar' : 'entradas'}?${item.id_orden ? `orden=${encodeURIComponent(item.id_orden)}&` : ''}solicitud=${encodeURIComponent(item.id_solicitud)}`
  : item?.id_orden ? `#/recepciones/${hasPermission('recepciones.registrar') ? 'registrar' : 'entradas'}?orden=${encodeURIComponent(item.id_orden)}` : '#/recepciones';
const metrica = (etiqueta, valor, nota = '') => `<div><dt>${esc(etiqueta)}</dt><dd>${numero(valor)}</dd>${nota ? `<p>${esc(nota)}</p>` : ''}</div>`;

export function textoPeriodo(periodo, fechaDesde) {
  const nombre = PERIODOS[periodo] || '';
  const desde = fecha(fechaDesde);
  return periodo === 'hoy' || !desde ? nombre : `${nombre} · desde ${desde}`;
}

// B. Indicadores de pendientes actuales: no dependen del periodo seleccionado.
const KPIS = [
  { clave: 'ordenes_pendientes_aprobacion', etiqueta: 'Órdenes pendientes de aprobación', icono: 'bi-clipboard-check',
    descripcion: 'Órdenes enviadas a aprobación que todavía no se aprueban.', href: '#/ordenes/guardadas?vista=generadas' },
  { clave: 'ordenes_pendientes_recepcion', etiqueta: 'Órdenes pendientes de recepción', icono: 'bi-truck',
    descripcion: 'Órdenes aprobadas o parcialmente recibidas con unidades por llegar.', href: '#/recepciones' },
  { clave: 'unidades_pendientes_recibir', etiqueta: 'Unidades pendientes de recibir', icono: 'bi-box-seam',
    descripcion: 'Unidades pedidas que aún no llegan en lotes de recepción confirmados.', href: '#/recepciones' },
  { clave: 'incidencias_pendientes', etiqueta: 'Incidencias pendientes', icono: 'bi-exclamation-triangle',
    descripcion: 'Casos pendientes o en seguimiento, sin reposición completa.', href: '#/recepciones/incidencias' },
  { clave: 'unidades_pendientes_reposicion', etiqueta: 'Unidades pendientes de reposición', icono: 'bi-arrow-repeat',
    descripcion: 'Unidades dañadas o incorrectas que el proveedor aún debe reponer.', href: '#/recepciones/incidencias' },
];

export function renderKpis(indicadores = {}) {
  return KPIS.map(kpi => `<a class="stat-card dashboard-kpi" href="${kpi.href}" data-kpi="${kpi.clave}">
      <span class="stat-icon" aria-hidden="true"><i class="bi ${kpi.icono}"></i></span>
      <strong class="stat-value">${numero(indicadores[kpi.clave])}</strong>
      <span class="stat-label">${esc(kpi.etiqueta)}</span>
      <span class="dashboard-kpi-nota">${esc(kpi.descripcion)}</span>
    </a>`).join('');
}

// C. Órdenes de compra por estado (valores del ENUM ordenes_compra.estado).
export function renderEstadosOrdenes(ordenes = { estados: [], total: 0 }) {
  if (!ordenes.total) return vacio('bi-cart', 'Aún no hay órdenes de compra registradas.');
  return ordenes.estados.map(({ estado, cantidad }) => {
    const porcentaje = Math.round((cantidad / ordenes.total) * 100);
    return `<div class="chart-bar-item" data-estado-orden="${esc(estado)}">
      <div class="chart-bar-label"><span><span class="badge ${claseEstado(estado)}">${esc(estado)}</span></span>
        <span class="dashboard-barra-valor"><strong>${numero(cantidad)}</strong> · ${porcentaje}%</span></div>
      <div class="chart-bar-track" role="img" aria-label="${esc(estado)}: ${numero(cantidad)} de ${numero(ordenes.total)} órdenes">
        <div class="chart-bar-fill dashboard-tono-${tono(estado)}" style="width:${porcentaje}%"></div></div>
    </div>`;
  }).join('');
}

// D. Recepciones del periodo e incidencias actuales. Recibidas y conformes se muestran por separado.
export function renderRecepciones(compras) {
  const rec = compras.recepciones.recepcion;
  const rep = compras.recepciones.reposicion;
  const inc = compras.incidencias;
  const canceladas = inc.estados.find(item => item.estado === 'Cancelada')?.casos || 0;
  return `<h3 class="dashboard-subtitulo">Entradas del periodo</h3>
    <dl class="dashboard-metricas">
      ${metrica('Lotes de recepción confirmados', rec.lotes_periodo)}
      ${metrica('Unidades recibidas', rec.recibidas_periodo)}
      ${metrica('Unidades conformes', rec.conformes_periodo)}
      ${metrica('Unidades con incidencia', rec.observadas_periodo)}
      ${metrica('Reposiciones confirmadas', rep.lotes_periodo)}
      ${metrica('Unidades repuestas', rep.recibidas_periodo)}
    </dl>
    <p class="dashboard-nota">Histórico: ${numero(rec.lotes_total)} ${rec.lotes_total === 1 ? 'lote' : 'lotes'} de recepción y ${numero(rep.lotes_total)} de reposición confirmados.</p>
    <h3 class="dashboard-subtitulo">Incidencias</h3>
    <ul class="dashboard-incidencias">
      <li><span class="badge badge-warning">Pendientes o en seguimiento</span><strong data-incidencias-abiertas>${numero(inc.casos_abiertos)}</strong><span>${inc.casos_abiertos === 1 ? 'caso' : 'casos'}</span></li>
      <li><span class="badge badge-success">Resueltas</span><strong data-incidencias-resueltas>${numero(inc.casos_resueltos)}</strong><span>${inc.casos_resueltos === 1 ? 'caso' : 'casos'}</span></li>
      ${canceladas ? `<li><span class="badge badge-neutral">Canceladas</span><strong>${numero(canceladas)}</strong><span>${canceladas === 1 ? 'caso' : 'casos'}</span></li>` : ''}
    </ul>
    <p class="dashboard-nota">${inc.unidades_por_reponer ? `Faltan reponer <strong>${unidades(inc.unidades_por_reponer)}</strong> de los casos abiertos.` : 'No hay unidades pendientes de reposición.'}</p>`;
}

export function renderPendientes(lista = [], total = 0) {
  if (!lista.length) return vacio('bi-check2-circle', 'No hay órdenes con unidades pendientes de recibir.');
  const filas = lista.map(o => {
    const avance = o.pedidas ? Math.min(100, Math.round((o.recibidas / o.pedidas) * 100)) : 0;
    return `<tr>
      <td><span class="cell-code">${esc(o.codigo)}</span><span class="badge ${claseEstado(o.estado)}">${esc(o.estado)}</span></td>
      <td><span class="cell-primary">${esc(o.proveedor)}</span><span class="cell-secondary">Emitida el ${esc(fecha(o.fecha_emision))}</span></td>
      <td><div class="dashboard-avance"><span>${numero(o.recibidas)} de ${numero(o.pedidas)} recibidas</span>
        <div class="chart-bar-track" role="img" aria-label="${avance}% recibido"><div class="chart-bar-fill" style="width:${avance}%"></div></div></div></td>
      <td class="dashboard-numero"><strong>${numero(o.pendientes)}</strong></td>
      <td><a class="btn-secondary-action" href="${enlaceRecepcion(o)}">Ver pedido</a></td>
    </tr>`;
  }).join('');
  const nota = total > lista.length ? `<p class="panel-note">Se muestran las ${lista.length} órdenes más antiguas de ${numero(total)} con unidades pendientes.</p>` : '';
  return `<table class="table-custom dashboard-tabla"><thead><tr><th scope="col">Orden</th><th scope="col">Proveedor</th>
    <th scope="col" class="dashboard-numero">Avance de recepción</th><th scope="col" class="dashboard-numero">Por recibir</th><th scope="col"><span class="dashboard-oculto">Acciones</span></th></tr></thead>
    <tbody>${filas}</tbody></table>${nota}`;
}

export function renderRecepcionesRecientes(lista = []) {
  if (!lista.length) return vacio('bi-inbox', 'No se confirmaron recepciones en este periodo.');
  return `<table class="table-custom dashboard-tabla"><thead><tr><th scope="col">Lote</th><th scope="col">Orden</th>
    <th scope="col" class="dashboard-numero">Recibidas</th><th scope="col" class="dashboard-numero">Conformes</th></tr></thead><tbody>${lista.map(r => `<tr>
      <td><span class="cell-primary dashboard-lote"><a class="cell-code dashboard-enlace" href="${enlaceRecepcion(r)}">${esc(r.codigo_lote)}</a>
        <span class="badge ${r.tipo_lote === 'REP' ? 'badge-info' : 'badge-neutral'}">${r.tipo_lote === 'REP' ? 'Reposición' : 'Recepción'}</span></span>
        <span class="cell-secondary">${esc(fecha(r.fecha_recepcion, formatoFechaHora))}${r.responsable ? ` · ${esc(r.responsable)}` : ''}</span></td>
      <td><span class="cell-primary">${esc(r.codigo_orden)}</span><span class="cell-secondary">${esc(r.proveedor)}</span></td>
      <td class="dashboard-numero">${numero(r.recibidas)}</td>
      <td class="dashboard-numero">${numero(r.conformes)}</td>
    </tr>`).join('')}</tbody></table>`;
}

const ACTIVIDAD = {
  orden: { icono: 'bi-file-earmark-plus', tono: 'info',
    titulo: a => `Orden ${a.referencia} creada`,
    detalle: a => [a.proveedor, a.estado ? `Estado actual: ${a.estado}` : ''],
    href: () => '#/ordenes/guardadas?vista=generadas' },
  recepcion: { icono: 'bi-box-arrow-in-down', tono: 'success',
    titulo: a => `Recepción ${a.referencia} confirmada`,
    detalle: a => [a.codigo_orden, a.proveedor, `${unidades(a.unidades)} conformes`],
    href: enlaceRecepcion },
  reposicion: { icono: 'bi-arrow-repeat', tono: 'success',
    titulo: a => `Reposición ${a.referencia} confirmada`,
    detalle: a => [a.codigo_orden, a.proveedor, `${unidades(a.unidades)} conformes`],
    href: enlaceRecepcion },
  incidencia: { icono: 'bi-exclamation-triangle', tono: 'warning',
    titulo: a => `${numero(a.casos)} ${a.casos === 1 ? 'incidencia registrada' : 'incidencias registradas'} en ${a.referencia}`,
    detalle: a => [a.codigo_orden, `${unidades(a.unidades)} afectadas`],
    href: enlaceRecepcion },
};

export function renderActividad(lista = []) {
  const eventos = lista.filter(item => ACTIVIDAD[item.tipo]);
  if (!eventos.length) return vacio('bi-activity', 'No hay actividad registrada en este periodo.');
  return `<ol class="dashboard-actividad">${eventos.map(a => {
    const tipo = ACTIVIDAD[a.tipo];
    const detalle = tipo.detalle(a).filter(Boolean).map(esc).join(' · ');
    return `<li data-actividad="${esc(a.tipo)}">
      <span class="dashboard-actividad-icono dashboard-tono-${tipo.tono}" aria-hidden="true"><i class="bi ${tipo.icono}"></i></span>
      <div><a class="cell-primary dashboard-enlace" href="${tipo.href(a)}">${esc(tipo.titulo(a))}</a>
        <span class="cell-secondary">${detalle}</span>
        <span class="dashboard-actividad-meta">${esc(fecha(a.fecha, formatoFechaHora))}${a.responsable ? ` · ${esc(a.responsable)}` : ''}</span></div>
    </li>`;
  }).join('')}</ol>`;
}

// E. Inventario: el saldo sale únicamente de los movimientos del Kardex.
export function renderInventario(inv) {
  const metricas = `<dl class="dashboard-metricas">
      ${metrica('Stock disponible (unidades)', inv.stock_total)}
      ${metrica('Modelos con stock', inv.modelos_con_stock, `de ${numero(inv.modelos_con_movimientos)} con movimientos`)}
      ${metrica('Entradas del periodo', inv.periodo.entradas)}
      ${metrica('Salidas del periodo', inv.periodo.salidas)}
    </dl>
    <p class="dashboard-nota">El stock es el saldo del Kardex: entradas por unidades conformes de recepciones confirmadas y salidas por despachos confirmados.</p>`;
  if (!inv.modelos_con_movimientos) return metricas + vacio('bi-boxes', 'Aún no hay movimientos de inventario. Las entradas se generan al confirmar recepciones.');
  const mayorStock = inv.modelos_mayor_stock.length
    ? `<table class="table-custom dashboard-tabla"><thead><tr><th scope="col">Modelo</th><th scope="col" class="dashboard-numero">Entradas</th><th scope="col" class="dashboard-numero">Salidas</th><th scope="col" class="dashboard-numero">Saldo</th></tr></thead>
      <tbody>${inv.modelos_mayor_stock.map(m => `<tr><td><span class="cell-primary">${esc(m.nombre_modelo)}</span>${m.presentacion ? `<span class="cell-secondary">${esc(m.presentacion)}</span>` : ''}</td>
        <td class="dashboard-numero">${numero(m.entradas)}</td><td class="dashboard-numero">${numero(m.salidas)}</td><td class="dashboard-numero"><strong>${numero(m.saldo)}</strong></td></tr>`).join('')}</tbody></table>`
    : vacio('bi-box', 'Ningún modelo tiene saldo disponible.');
  const movimientos = inv.movimientos_recientes.length
    ? `<table class="table-custom dashboard-tabla"><thead><tr><th scope="col">Movimiento</th><th scope="col" class="dashboard-numero">Cantidad</th><th scope="col" class="dashboard-numero">Saldo</th></tr></thead>
      <tbody>${inv.movimientos_recientes.map(m => `<tr><td><span class="cell-primary">${esc(m.nombre_modelo)}</span>
        <span class="cell-secondary"><span class="badge ${m.tipo === 'Entrada' ? 'badge-success' : 'badge-warning'}">${esc(m.tipo)}</span> ${esc(m.documento_origen || '')} · ${esc(fecha(m.fecha_movimiento, formatoFechaHora))}</span></td>
        <td class="dashboard-numero">${m.tipo === 'Salida' ? '−' : '+'}${numero(m.cantidad)}</td><td class="dashboard-numero">${numero(m.saldo_modelo)}</td></tr>`).join('')}</tbody></table>`
    : vacio('bi-arrow-left-right', 'No hay movimientos de inventario en este periodo.');
  return `${metricas}<div class="dashboard-grid dashboard-grid-par">
      <div><h3 class="dashboard-subtitulo">Modelos con mayor stock</h3><div class="table-scroll">${mayorStock}</div></div>
      <div><h3 class="dashboard-subtitulo">Últimos movimientos del periodo</h3><div class="table-scroll">${movimientos}</div></div>
    </div>`;
}

export async function init() {
  const root = document.getElementById('dashboardModulo');
  if (!root) throw new Error('Falta el contenedor de la vista dashboard.');
  const get = id => document.getElementById(id);
  const estado = get('dashboardEstado');
  const contenido = get('dashboardContenido');
  const periodo = get('dashboardPeriodo');
  const actualizar = get('dashboardActualizar');
  let consulta = 0;
  let datos = null;

  const hoy = formatoFechaLarga.format(new Date());
  get('dashboardFecha').textContent = hoy.charAt(0).toUpperCase() + hoy.slice(1);

  const ocupado = valor => {
    actualizar.disabled = valor;
    actualizar.querySelector('span').textContent = valor ? 'Actualizando…' : 'Actualizar';
    contenido.setAttribute('aria-busy', String(valor));
  };

  function mostrarError(mensaje) {
    contenido.hidden = true;
    estado.hidden = false;
    estado.setAttribute('role', 'alert');
    estado.innerHTML = `<div class="empty-state"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>
      <p></p><button class="btn-secondary-action dashboard-reintentar" type="button">Reintentar</button></div>`;
    estado.querySelector('p').textContent = mensaje;
    estado.querySelector('button').addEventListener('click', () => void cargar());
  }

  function render(data) {
    const { compras, inventario } = data;
    root.querySelectorAll('[data-periodo-texto]').forEach(n => { n.textContent = textoPeriodo(data.periodo, data.fecha_desde); });
    root.querySelector('[data-seccion="compras"]').hidden = !compras;
    root.querySelector('[data-seccion="inventario"]').hidden = !inventario;
    get('dashboardSinCompras').hidden = !!compras || !inventario;
    get('dashboardSinSecciones').hidden = !!(compras || inventario);
    if (compras) {
      get('dashboardKpis').innerHTML = renderKpis(compras.indicadores);
      get('dashboardOrdenesTotal').textContent = `${numero(compras.ordenes.total)} ${compras.ordenes.total === 1 ? 'orden' : 'órdenes'} en total`;
      get('dashboardEstadosOrdenes').innerHTML = renderEstadosOrdenes(compras.ordenes);
      get('dashboardRecepciones').innerHTML = renderRecepciones(compras);
      get('dashboardPendientes').innerHTML = renderPendientes(compras.ordenes_pendientes_recepcion, compras.indicadores.ordenes_pendientes_recepcion);
      get('dashboardRecepcionesRecientes').innerHTML = renderRecepcionesRecientes(compras.recepciones_recientes);
      get('dashboardActividad').innerHTML = renderActividad(compras.actividad);
    }
    if (inventario) get('dashboardInventario').innerHTML = renderInventario(inventario);
    get('dashboardActualizado').textContent = ` · Actualizado a las ${formatoHora.format(new Date(data.generado_en))}`;
    estado.hidden = true;
    contenido.hidden = false;
  }

  async function cargar() {
    const actual = ++consulta;
    if (!datos) {
      estado.hidden = false;
      estado.setAttribute('role', 'status');
      estado.innerHTML = '<div class="empty-state"><span class="spinner-custom" aria-hidden="true"></span><p>Cargando información del sistema…</p></div>';
    }
    ocupado(true);
    try {
      const respuesta = await http(`/api/dashboard/resumen?periodo=${encodeURIComponent(periodo.value)}`);
      if (actual !== consulta || !root.isConnected) return;
      if (!respuesta?.data) throw new Error('El servidor no devolvió el resumen del Dashboard.');
      datos = respuesta.data;
      render(datos);
    } catch (error) {
      if (actual !== consulta || !root.isConnected) return;
      const mensaje = error.message || 'No se pudo consultar el resumen del Dashboard.';
      // Con datos previos se conservan en pantalla y solo se avisa del fallo.
      if (datos) showToast(`${mensaje} Se muestra la última información cargada.`, 'error');
      else mostrarError(mensaje);
    } finally {
      if (actual === consulta && root.isConnected) ocupado(false);
    }
  }

  actualizar.addEventListener('click', () => void cargar());
  periodo.addEventListener('change', () => void cargar());
  await cargar();
}
