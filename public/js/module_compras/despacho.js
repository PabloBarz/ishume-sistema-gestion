import { http, formatNumber, showToast, setError, clearErrors } from '../utils.js';
import { hasPermission } from '../auth.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { esc } from './ordenesCompraUi.js';
import { ESTADOS_DESPACHO, rutaDespachoContrato } from '../shared/despachoCalculos.js';
import { rutaPreparacionContrato } from '../shared/preparacionCalculos.js';
import { embalajeCompleto, rutaEmbalajeContrato } from '../shared/embalajeCalculos.js';
import { fechaCorta, fechaHora, kpi, etiquetar, tabla } from './distribucion.js';
import { createPagination } from '../components/dataTable.js';

// Despacho: un único despacho completo por contrato. El despacho termina al confirmarse (no hay seguimiento
// logístico): «Confirmar despacho» abre el modal compartido (#inventoryModal) con los datos que se registrarán.
// Solo la observación es editable; la validación definitiva (disponibilidad, cantidades, stock, bloqueos e
// idempotencia) y la fecha y hora del registro son del backend.

const API = '/api/despachos';
const MAX_OBSERVACION = 255;
const num = value => formatNumber(Number(value) || 0);
const normalizar = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const unidades = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'unidad' : 'unidades'}`;
const salidas = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'salida' : 'salidas'} de Kardex`;
const COLOR_DESPACHO = { 'No disponible': 'badge-neutral', 'Lista para despacho': 'badge-info', Despachado: 'badge-success' };
const badge = estado => `<span class="badge ${COLOR_DESPACHO[estado] || 'badge-neutral'}">${esc(estado)}</span>`;
const contratoSubtitulo = c => `${c.id_contrato_api ? `Contrato ${c.id_contrato_api}` : 'Contrato manual'}${c.fecha_entrega ? ` · Entrega ${fechaCorta(c.fecha_entrega)}` : ''}`;
const horaLima = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima' });
const numeroContrato = c => (c.id_contrato_api ? `N.º ${c.id_contrato_api}` : `Manual · registro ${c.id_contrato}`);
const cumple = (ok, noCumple = false) => `<span class="badge ${ok ? 'badge-success' : noCumple ? 'badge-danger' : 'badge-warning'}">${ok ? 'Cumplido' : noCumple ? 'No cumple' : 'Pendiente'}</span>`;

// Requisitos visibles antes de confirmar; el backend los vuelve a comprobar con el contrato bloqueado.
export function requisitosDespacho(c) {
  const requisitos = [
    ['Distribución completa', Boolean(c.distribucion_completa)],
    ['Compras cubren lo requerido', Boolean(c.requerimiento_cubierto)],
    ['Todo lo distribuido está preparado (extras incluidas)', Number(c.cantidad_preparada) > 0 && Number(c.cantidad_pendiente_preparar) === 0],
    ['Sin despacho registrado', !c.despacho],
  ];
  if (c.stock_suficiente !== null && c.stock_suficiente !== undefined) requisitos.push(['Stock suficiente en Kardex', Boolean(c.stock_suficiente)]);
  return requisitos;
}

// Cuerpo del POST: exactamente las líneas y cantidades que el usuario revisó. Si cambiaron, el backend responde 409.
// Reenviar el mismo cuerpo tras un error de red no duplica nada: el backend lo reconoce como el mismo despacho.
export function construirPayloadDespacho(contrato, observaciones = '') {
  return {
    observaciones: String(observaciones || '').trim() || null,
    lineas: (contrato?.lineas || []).map(l => ({ id_detalle_contrato: l.id_detalle_contrato, cantidad: l.cantidad })),
  };
}

// Contenido del modal de confirmación. Todo es de solo lectura y sale de la vista del backend:
// contrato, colegio, encargado y entrega (contratos_referencia), código DES- y líneas preparadas (extras incluidas).
// La fecha y hora se muestran como referencia; la definitiva la registra el backend al confirmar.
export function resumenConfirmacionDespacho(c, ahora = new Date()) {
  const lineas = (c?.lineas || []).map(l => ({ modelo: l.modelo || 'Modelo sin nombre', categoria: l.categoria || '',
    requerida: Number(l.cantidad_requerida) || 0, extra: Number(l.cantidad_extra) || 0, cantidad: Number(l.cantidad) || 0 }));
  return {
    contrato: [
      ['Contrato', numeroContrato(c)],
      ['Colegio', c.colegio || 'Colegio sin nombre'],
      ['Encargado', c.cliente_nombre || 'No registrado en el contrato'],
      ['Fecha de entrega', c.fecha_entrega ? fechaCorta(c.fecha_entrega) : 'Sin fecha registrada'],
    ],
    despacho: [
      ['Código de despacho', c.codigo],
      ['Fecha y hora de registro', `${horaLima.format(ahora)} (automática)`],
    ],
    lineas,
    total: lineas.reduce((suma, l) => suma + l.cantidad, 0),
    extra: lineas.reduce((suma, l) => suma + l.extra, 0),
    salidas: lineas.length,
  };
}

// Detalle de un despacho confirmado (solo lectura). Todo sale de la vista existente GET /api/despachos/contratos/:id:
// contrato y encargado de contratos_referencia; despacho de despachos; productos de despacho_detalles con su salida
// de Kardex (cantidad requerida de contrato_detalles y extra de la distribución de esa línea).
const ORIGEN_CONTRATO = { API: 'Sistema de contratos', MANUAL: 'Registro manual' };
export function resumenDetalleDespacho(c) {
  const d = c?.despacho;
  if (!d) return null;
  const valor = v => (v === null || v === undefined ? null : Number(v) || 0);
  const lineas = (d.lineas || []).map(l => ({
    modelo: l.modelo || 'Modelo sin nombre', categoria: l.categoria || '',
    requerida: valor(l.cantidad_requerida), extra: valor(l.cantidad_extra), cantidad: Number(l.cantidad) || 0,
    salida: l.id_movimiento ? `Salida de Kardex · ${fechaHora(l.fecha_movimiento)}` : 'Salida de Kardex no disponible',
    conSalida: Boolean(l.id_movimiento),
  }));
  const sumar = campo => (lineas.some(l => l[campo] === null) ? null : lineas.reduce((s, l) => s + l[campo], 0));
  return {
    contrato: [
      ['Contrato', numeroContrato(c)],
      ['Colegio', c.colegio || 'Colegio sin nombre'],
      ['Cliente o encargado', c.cliente_nombre || 'No registrado en el contrato'],
      ['Fecha de entrega', c.fecha_entrega ? fechaCorta(c.fecha_entrega) : 'Sin fecha registrada'],
      ['Origen del contrato', ORIGEN_CONTRATO[c.origen_contrato] || '—'],
      ['Registrado en ISHUME', c.fecha_registro_contrato ? fechaHora(c.fecha_registro_contrato) : '—'],
      ...(c.observaciones_contrato ? [['Observaciones del contrato', c.observaciones_contrato, true]] : []),
    ],
    despacho: [
      ['Código', d.codigo],
      ['Estado', d.estado],
      ['Fecha y hora de registro', d.fecha_despacho ? fechaHora(d.fecha_despacho) : '—'],
      ['Responsable', d.responsable || 'No registrado'],
      ['Salidas de Kardex', `${num(d.movimientos)} de ${num(lineas.length)} registradas`],
      ['Observaciones', d.observaciones || 'Sin observaciones', true],
    ],
    lineas,
    cajas: (d.cajas || []).map(caja => ({ ...caja, contenidos: (caja.contenidos || []).map(modelo => ({ ...modelo })) })),
    total: lineas.reduce((s, l) => s + l.cantidad, 0),
    requerida: sumar('requerida'),
    extra: sumar('extra'),
  };
}

// Panel informativo de Embalaje: se consulta aparte y NO interviene en la confirmación del despacho
// (no cambia el botón, la nota ni las condiciones; un embalaje incompleto no bloquea nada).
export function resumenEmbalajeDespacho(e) {
  const completo = embalajeCompleto(e.estado);
  const cajas = `${num(e.cajas_activas)} ${Number(e.cajas_activas) === 1 ? 'caja activa' : 'cajas activas'}`;
  const despachado = e.despacho?.estado === 'Confirmado';
  let texto;
  if (completo) texto = `Embalaje completo: ${cajas} con ${unidades(e.cantidad_embalada)}.`;
  else if (despachado) texto = `${e.estado}: ${unidades(e.cantidad_embalada)} embaladas de ${unidades(e.cantidad_a_despachar)} despachadas, en ${cajas}.`;
  else {
    texto = `${e.estado}: ${unidades(e.cantidad_embalada)} embaladas de ${unidades(e.cantidad_a_despachar)} preparadas, en ${cajas}.`
      + ' El despacho puede confirmarse igualmente; el embalaje quedará registrado como incompleto.';
  }
  return { completo, etiqueta: completo ? 'Completo' : 'Incompleto', clase: completo ? 'badge-success' : 'badge-warning', texto };
}

export async function init() {
  const root = document.getElementById('despachoModulo');
  if (!root) return;
  const get = selector => root.querySelector(selector);
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const idContrato = /^\d+$/.test(params.get('contrato') || '') ? Number(params.get('contrato')) : null;
  const modal = createInventoryModal(root);
  root.querySelectorAll('[data-vista]').forEach((section) => { section.hidden = section.dataset.vista !== (idContrato ? 'contrato' : 'contratos'); });
  get('[data-volver]').addEventListener('click', () => { location.hash = '#/despacho'; });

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
    filtro.insertAdjacentHTML('beforeend', ESTADOS_DESPACHO.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join(''));
    // Paginación compartida (dataTable.js) sobre las filas ya filtradas por búsqueda y estado.
    const paginacionContratos = createPagination(get('[data-paginacion-contratos]'), { unit: ['contrato', 'contratos'], label: 'Paginación de contratos', onChange: () => render() });
    const render = () => {
      const texto = normalizar(buscar.value.trim());
      const visibles = contratos.filter(c => (!filtro.value || c.estado === filtro.value)
        && (!texto || normalizar(`${c.colegio} ${c.id_contrato_api ?? ''} ${c.codigo}`).includes(texto)));
      get('[data-vacio-contratos]').hidden = visibles.length > 0;
      get('[data-vacio-contratos]').textContent = contratos.length ? 'Ningún contrato coincide con los filtros.' : 'No hay contratos registrados.';
      get('[data-lista-contratos]').hidden = !visibles.length;
      const filasPagina = paginacionContratos.paginate(visibles, `${filtro.value}|${texto}`);
      get('[data-tabla-contratos]').innerHTML = visibles.length ? tabla([['Contrato'], ['Unidades', 1], ['Preparación'], ['Despacho'], ['Detalle'], ['<span class="visually-hidden">Acciones</span>']],
        filasPagina.map(c => `<tr><td><span class="cell-primary">${esc(c.colegio || 'Colegio sin nombre')}</span><span class="cell-secondary">${esc(contratoSubtitulo(c))}</span></td>
          <td class="num">${num(c.estado === 'Despachado' ? c.cantidad_total : c.cantidad_preparada)}</td>
          <td><span class="cell-secondary">${esc(c.estado_preparacion)}</span></td><td>${badge(c.estado)}</td>
          <td><span class="cell-secondary">${esc(c.estado === 'Despachado' ? `${c.codigo} · ${fechaHora(c.fecha_despacho)}` : c.estado === 'Lista para despacho' ? `${c.codigo} · lista para confirmar` : c.motivo || '—')}</span></td>
          <td class="distribucion-accion"><a class="btn-secondary-action distribucion-link" href="${rutaDespachoContrato(c.id_contrato)}">Abrir</a></td></tr>`).join(''), 'distribucion-tabla-apilable') : '';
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

  // ── Detalle: requisitos, modelos y confirmación (o el despacho registrado) ──
  async function iniciarDetalle(id) {
    let contrato = null;
    let embalajeDetalle = null;
    let embalajeConsultado = false;
    let promesaEmbalaje = Promise.resolve();
    let payloadPendiente = null; // se conserva tras un error de red para reenviar exactamente lo mismo
    let enviando = false;
    let observacionTexto = ''; // se conserva entre aperturas del modal (p. ej., tras un error de red)
    const boton = get('[data-confirmar-despacho]');

    // Consulta independiente del módulo Embalaje: si falla, solo este panel lo indica.
    const cargarEmbalaje = async () => {
      const estadoEmbalaje = get('[data-embalaje-estado]');
      const nota = get('[data-embalaje-nota]');
      get('[data-ir-embalaje]').href = rutaEmbalajeContrato(id);
      try {
        embalajeDetalle = (await http(`/api/embalajes/contratos/${id}`)).data;
        embalajeConsultado = true;
        const resumen = resumenEmbalajeDespacho(embalajeDetalle);
        estadoEmbalaje.className = `badge ${resumen.clase}`;
        estadoEmbalaje.textContent = resumen.etiqueta;
        estadoEmbalaje.hidden = false;
        get('[data-embalaje-cajas]').textContent = num(embalajeDetalle.cajas_activas);
        get('[data-embalaje-unidades]').textContent = unidades(embalajeDetalle.cantidad_embalada);
        get('[data-embalaje-pendientes]').textContent = unidades(embalajeDetalle.cantidad_pendiente);
        const pendientes = Number(embalajeDetalle.cantidad_pendiente) || 0;
        nota.className = pendientes ? 'is-pending' : 'is-complete';
        nota.textContent = pendientes
          ? `Quedan ${unidades(pendientes)} sin embalar. El despacho puede confirmarse igualmente.`
          : 'Todo lo preparado está embalado.';
      } catch {
        embalajeDetalle = null;
        embalajeConsultado = true;
        estadoEmbalaje.hidden = true;
        get('[data-embalaje-cajas]').textContent = '—';
        get('[data-embalaje-unidades]').textContent = '—';
        get('[data-embalaje-pendientes]').textContent = '—';
        nota.textContent = 'Estado del embalaje no disponible.';
        nota.className = 'is-unavailable';
      }
    };

    const cargar = async () => {
      if (!contrato) mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', 'Cargando contrato...');
      try {
        contrato = (await http(`${API}/contratos/${id}`)).data;
        render();
        promesaEmbalaje = cargarEmbalaje();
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
      const registrado = c.despacho;
      get('[data-contrato-colegio]').textContent = c.colegio || 'Colegio sin nombre';
      const estado = get('[data-contrato-estado]');
      estado.className = `badge ${COLOR_DESPACHO[c.estado] || 'badge-neutral'}`;
      estado.textContent = c.estado;
      estado.hidden = false;
      get('[data-contrato-subtitulo]').innerHTML = [
        ['Contrato', c.id_contrato_api ? `Contrato ${c.id_contrato_api}` : 'Registro manual'],
        ['Entrega', c.fecha_entrega ? fechaCorta(c.fecha_entrega) : 'Sin fecha'],
        ['Encargado', c.cliente_nombre || 'No registrado'],
        ['Despacho', c.codigo || '—'],
      ].map(([label, valor]) => `<span><small>${esc(label)}</small><strong>${esc(valor)}</strong></span>`).join('');
      const alertas = get('[data-alertas-contrato]');
      alertas.hidden = !c.alertas.length;
      alertas.innerHTML = c.alertas.length ? `<strong>Revisa estas inconsistencias de datos:</strong><ul>${c.alertas.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : '';
      get('[data-resumen-contrato]').innerHTML = registrado ? [
        kpi('distribucion-kpi-exito', 'bi-truck', 'Unidades despachadas', registrado.cantidad_total),
        kpi('distribucion-kpi-primario', 'bi-journal-minus', 'Salidas de Kardex', registrado.movimientos),
        kpi('distribucion-kpi-primario', 'bi-boxes', 'Modelos', new Set(registrado.lineas.map(l => l.id_modelo)).size),
      ].join('') : [
        kpi('distribucion-kpi-primario', 'bi-box-seam', 'A despachar', c.cantidad_total),
        kpi('distribucion-kpi-exito', 'bi-plus-circle', 'Extras incluidas', c.cantidad_extra),
        kpi('distribucion-kpi-alerta', 'bi-hourglass-split', 'Por preparar', c.cantidad_pendiente_preparar),
      ].join('');
      get('[data-nota-contrato]').textContent = registrado
        ? `Despacho ${registrado.codigo} confirmado el ${fechaHora(registrado.fecha_despacho)}: ${unidades(registrado.cantidad_total)} y ${salidas(registrado.movimientos)}.`
        : c.disponible_para_despacho
          ? 'Listo para confirmar. El despacho es completo y definitivo.'
          : 'Completa los requisitos pendientes para habilitar la confirmación.';

      get('[data-ir-preparacion]').href = rutaPreparacionContrato(c.id_contrato);
      get('[data-requisitos]').innerHTML = requisitosDespacho(c).map(([texto, ok]) => `<div><dt>${esc(texto)}</dt><dd>${cumple(ok, /compras|stock/i.test(texto))}</dd></div>`).join('');

      if (registrado) {
        get('[data-modelos-titulo]').textContent = 'Modelos despachados';
        get('[data-modelos-conteo]').textContent = `${num(registrado.lineas.length)} ${registrado.lineas.length === 1 ? 'línea' : 'líneas'}`;
        get('[data-tabla-modelos]').innerHTML = tabla([['Modelo'], ['Cantidad', 1], ['Salida de Kardex']],
          registrado.lineas.map(l => `<tr><td><span class="cell-primary">${esc(l.modelo)}</span><span class="cell-secondary">${esc(l.categoria || '')}</span></td>
            <td class="num"><strong>${num(l.cantidad)}</strong></td>
            <td>${l.id_movimiento ? `<span class="cell-secondary">Registrada · ${esc(fechaHora(l.fecha_movimiento))}</span>` : badge('No disponible')}</td></tr>`).join(''), 'distribucion-tabla-apilable');
      } else {
        get('[data-modelos-titulo]').textContent = 'Modelos a despachar';
        get('[data-modelos-conteo]').textContent = `${num(c.lineas.length)} ${c.lineas.length === 1 ? 'línea contractual' : 'líneas contractuales'}`;
        get('[data-tabla-modelos]').innerHTML = c.lineas.length ? tabla([['Modelo'], ['Requerido', 1], ['Extra', 1], ['A despachar', 1], ['Saldo Kardex', 1]],
          c.lineas.map(l => `<tr><td><span class="cell-primary">${esc(l.modelo)}</span><span class="cell-secondary">${esc([l.categoria, l.version_vigente ? '' : 'versión anterior'].filter(Boolean).join(' · '))}</span></td>
            <td class="num">${num(l.cantidad_requerida)}</td><td class="num">${num(l.cantidad_extra)}</td><td class="num"><strong>${num(l.cantidad)}</strong></td>
            <td class="num">${l.saldo_kardex === undefined ? '—' : num(l.saldo_kardex)}</td></tr>`).join(''), 'distribucion-tabla-apilable')
          : '<p class="distribucion-vacio distribucion-vacio-panel">Aún no hay unidades preparadas para despachar.</p>';
      }
      etiquetar(get('[data-tabla-modelos]'));

      // Con el despacho registrado, los requisitos ya no aplican: se muestra el registro inmutable.
      get('[data-panel-requisitos]').hidden = Boolean(registrado);
      // Sin despacho.confirmar no se muestra el panel ni el botón que abre el modal: solo se consulta.
      get('[data-panel-confirmar]').hidden = Boolean(registrado) || !hasPermission('despacho.confirmar');
      get('[data-panel-registro]').hidden = !registrado;
      boton.disabled = !c.disponible_para_despacho;
      get('[data-confirmar-nota]').textContent = c.disponible_para_despacho
        ? 'Revisa los datos en la ventana de confirmación. El despacho es completo y definitivo: incluye todas las unidades preparadas, extras incluidas, y no se puede editar ni anular.'
        : 'El botón se habilita cuando se cumplen todos los requisitos.';
      if (registrado) {
        get('[data-registro-codigo]').textContent = registrado.codigo;
        get('[data-registro-ficha]').innerHTML = [['Código', registrado.codigo], ['Estado', registrado.estado],
          ['Fecha de despacho', fechaHora(registrado.fecha_despacho)], ['Responsable', registrado.responsable || '—'],
          ['Observación', registrado.observaciones || '—']].map(([dt, dd]) => `<div><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('');
      }
    };

    const ficha = filas => `<dl class="distribucion-ficha">${filas.map(([dt, dd]) => `<div><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('')}</dl>`;
    get('[data-ver-detalles]').addEventListener('click', () => abrirDetalles());

    boton.addEventListener('click', () => abrirConfirmacion());
    await cargar();

    // Modal de confirmación: datos del contrato y del despacho de solo lectura; solo la observación es editable.
    async function abrirConfirmacion() {
      const c = contrato;
      if (!c?.disponible_para_despacho || c.despacho || enviando) return;
      if (!embalajeConsultado) await promesaEmbalaje;
      const r = resumenConfirmacionDespacho(c);
      const cajasActivas = Array.isArray(embalajeDetalle?.cajas) ? embalajeDetalle.cajas.filter(caja => caja.estado === 'Activa') : null;
      const cantidadModelos = new Set(c.lineas.map(linea => linea.id_modelo ?? linea.modelo)).size;
      const indicadores = [
        ['bi-boxes', 'Cajas', embalajeDetalle ? num(embalajeDetalle.cajas_activas) : '—'],
        ['bi-box-seam', 'Unidades', num(r.total)],
        ['bi-plus-circle', 'Extras', num(r.extra)],
        ['bi-tags', 'Modelos', num(cantidadModelos)],
      ].map(([icono, etiqueta, valor]) => `<article><span><i class="bi ${icono}" aria-hidden="true"></i>${esc(etiqueta)}</span><strong>${esc(valor)}</strong></article>`).join('');
      const tarjetasCajas = cajasActivas === null
        ? '<p class="despacho-confirmacion-vacio">No se pudo consultar el detalle de las cajas. Puedes verificarlo en Embalaje; el despacho conserva su validación actual.</p>'
        : cajasActivas.length
          ? `<div class="despacho-confirmacion-cajas">${cajasActivas.map(caja => `<article><header><strong>Caja ${num(caja.numero_caja)} · ${esc(caja.codigo)}</strong><span>${unidades(caja.cantidad_total)}</span></header><ul>${(caja.contenidos || []).map(modelo => `<li><span>${esc(modelo.modelo || 'Modelo sin nombre')}${modelo.presentacion ? ` <small>· ${esc(modelo.presentacion)}</small>` : ''}</span><strong>× ${num(modelo.cantidad)}</strong></li>`).join('')}</ul></article>`).join('')}</div>`
          : '<p class="despacho-confirmacion-vacio">No hay cajas activas registradas para este contrato.</p>';
      const pendienteEmbalaje = Number(embalajeDetalle?.cantidad_pendiente) || 0;
      const cuerpo = document.createElement('div');
      cuerpo.className = 'despacho-confirmacion';
      cuerpo.dataset.confirmacionDespacho = '';
      cuerpo.innerHTML = `<section aria-labelledby="despachoModalContrato"><h3 class="despacho-confirmacion-titulo" id="despachoModalContrato">Datos del contrato</h3>${ficha(r.contrato)}</section>
        <section aria-labelledby="despachoModalDespacho"><h3 class="despacho-confirmacion-titulo" id="despachoModalDespacho">Datos del despacho</h3>${ficha([['Código de despacho', c.codigo]])}</section>
        <section aria-labelledby="despachoModalResumen"><h3 class="despacho-confirmacion-titulo" id="despachoModalResumen">Resumen del despacho</h3><div class="despacho-confirmacion-indicadores">${indicadores}</div></section>
        <section aria-labelledby="despachoModalCajas"><header class="despacho-confirmacion-seccion-header"><h3 class="despacho-confirmacion-titulo" id="despachoModalCajas">Contenido de las cajas</h3>${cajasActivas ? `<span class="badge badge-neutral">${num(cajasActivas.length)} ${cajasActivas.length === 1 ? 'caja activa' : 'cajas activas'}</span>` : ''}</header>${tarjetasCajas}
          ${cajasActivas ? `<p class="despacho-confirmacion-total-cajas">Total: <strong>${num(embalajeDetalle.cajas_activas)} cajas · ${unidades(embalajeDetalle.cantidad_embalada)}</strong></p>` : ''}
          ${embalajeDetalle && pendienteEmbalaje > 0 ? `<p class="despacho-confirmacion-pendiente"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> ${unidades(pendienteEmbalaje)} pendientes de embalar. El sistema permite confirmar el despacho con embalaje incompleto.</p>` : ''}</section>
        <section aria-labelledby="despachoModalModelos"><h3 class="despacho-confirmacion-titulo" id="despachoModalModelos">Modelos a despachar</h3>
          <div class="table-scroll despacho-confirmacion-tabla">${tabla([['Modelo'], ['Requerido', 1], ['Extra', 1], ['Cantidad', 1]],
            r.lineas.map(l => `<tr><td><span class="cell-primary">${esc(l.modelo)}</span>${l.categoria ? `<span class="cell-secondary">${esc(l.categoria)}</span>` : ''}</td>
              <td class="num">${num(l.requerida)}</td><td class="num">${num(l.extra)}</td><td class="num"><strong>${num(l.cantidad)}</strong></td></tr>`).join('')
            + `<tr class="despacho-confirmacion-total"><th scope="row">Total de unidades</th><td class="num">${num(r.total - r.extra)}</td><td class="num">${num(r.extra)}</td><td class="num"><strong data-total-despacho>${num(r.total)}</strong></td></tr>`)}</div></section>
        <div class="despacho-confirmacion-observacion"><label class="form-label-custom" for="despachoObservacion">Observaciones (opcional)</label>
          <textarea class="input-custom" id="despachoObservacion" rows="3" maxlength="${MAX_OBSERVACION}" autocomplete="off"></textarea>
          <small class="field-error" id="err-despachoObservacion" role="alert"></small></div>
        <p class="distribucion-nota despacho-confirmacion-nota">Se registrarán ${esc(salidas(r.salidas))}, que descuentan el stock. El despacho es definitivo: no se puede deshacer, editar ni registrar otro para este contrato.</p>`;
      const observacion = cuerpo.querySelector('#despachoObservacion');
      observacion.value = observacionTexto;
      // Cambiar la observación descarta el cuerpo pendiente: el siguiente envío usa el texto nuevo.
      observacion.addEventListener('input', () => { observacionTexto = observacion.value; payloadPendiente = null; clearErrors(['despachoObservacion']); });
      const volver = modal.createButton('Volver', 'btn-cancel', () => modal.close());
      const aceptar = modal.createButton('Confirmar despacho', 'btn-primary-action', () => enviarConfirmacion(observacion, [volver, aceptar]));
      aceptar.dataset.enviarDespacho = '';
      modal.open('Confirmar despacho', `${c.codigo} · ${c.colegio || 'Colegio sin nombre'} · ${contratoSubtitulo(c)}`, cuerpo, [volver, aceptar]);
      observacion.focus();
    }

    // Detalle del despacho confirmado: solo lectura, sin acciones (no se edita, elimina ni anula).
    // Solo presentación: toma los datos de resumenDetalleDespacho (sin peticiones nuevas).
    const ICONOS_DETALLE = {
      Contrato: 'bi-file-earmark-text', Colegio: 'bi-building', 'Cliente o encargado': 'bi-person',
      'Fecha de entrega': 'bi-calendar-event', 'Origen del contrato': 'bi-diagram-3', 'Registrado en ISHUME': 'bi-clock-history',
      'Fecha y hora de registro': 'bi-calendar-check', Responsable: 'bi-person-check', 'Salidas de Kardex': 'bi-journal-minus',
    };
    const datosDetalle = filas => `<dl class="despacho-detalle-datos">${filas.map(([dt, dd]) => `<div class="despacho-detalle-dato">
      <dt><i class="bi ${ICONOS_DETALLE[dt] || 'bi-dot'}" aria-hidden="true"></i>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('')}</dl>`;
    const notaDetalle = (titulo, texto, vacia = false) => `<div class="despacho-detalle-nota${vacia ? ' is-vacia' : ''}">
      <p class="despacho-detalle-nota-titulo"><i class="bi bi-chat-left-text" aria-hidden="true"></i>${esc(titulo)}</p><p class="despacho-detalle-nota-texto">${esc(texto)}</p></div>`;

    function imprimirDetalleDespacho() {
      const modalActual = document.querySelector('#despachoModulo #inventoryModal');
      const panelActual = modalActual?.querySelector('.modal-panel');
      if (!panelActual) { showToast('No se encontró el detalle del despacho para imprimir.', 'error'); return; }

      const ventana = window.open('', '_blank');
      if (!ventana) { showToast('Permite las ventanas emergentes para imprimir el detalle.', 'warning'); return; }

      const doc = ventana.document;
      doc.documentElement.lang = document.documentElement.lang || 'es';
      doc.head.replaceChildren();
      const titulo = doc.createElement('title');
      titulo.textContent = 'Detalle del despacho';
      doc.head.append(titulo);
      document.querySelectorAll('link[rel="stylesheet"]').forEach(enlace => {
        const copia = doc.createElement('link');
        copia.rel = 'stylesheet';
        copia.href = enlace.href;
        doc.head.append(copia);
      });
      document.querySelectorAll('style').forEach(estilo => doc.head.append(estilo.cloneNode(true)));

      const estiloImpresion = doc.createElement('style');
      estiloImpresion.textContent = `
        @page { size: A4 portrait; margin: 0; }
        @media print {
          html, body { width: auto !important; min-height: 0 !important; height: auto !important; margin: 0 !important; overflow: visible !important; background: #fff !important; }
          body { padding: 10mm !important; box-sizing: border-box !important; }
          body, #despachoModulo { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          #despachoModulo, #inventoryModal { display: block !important; position: static !important; inset: auto !important; width: auto !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; background: #fff !important; animation: none !important; }
          #inventoryModal .modal-panel { display: block !important; width: 100% !important; max-width: none !important; max-height: none !important; height: auto !important; margin: 0 !important; overflow: visible !important; box-shadow: none !important; animation: none !important; }
          #inventoryModal .modal-body-custom { display: block !important; min-height: 0 !important; max-height: none !important; height: auto !important; overflow: visible !important; }
          #inventoryModal .btn-modal-close, #inventoryModal .modal-footer-custom { display: none !important; }
          .despacho-detalle, .despacho-detalle-columnas, .despacho-detalle-cajas, .despacho-detalle-tabla, .despacho-detalle-productos { max-height: none !important; height: auto !important; overflow: visible !important; }
          /* Conserva la estructura del modal; neutraliza solo el breakpoint móvil del papel A4. */
          .despacho-detalle { display: grid !important; gap: 16px !important; }
          .despacho-detalle-hero { display: flex !important; flex-wrap: nowrap !important; align-items: center !important; justify-content: space-between !important; gap: 18px !important; padding: 20px 22px !important; break-inside: avoid; page-break-inside: avoid; }
          .despacho-detalle-identidad { min-width: 0 !important; }
          .despacho-detalle-metricas { display: flex !important; flex-wrap: nowrap !important; width: auto !important; gap: 10px !important; margin: 0 !important; }
          .despacho-detalle-metrica { flex: 0 1 auto !important; min-width: 92px !important; padding: 10px 14px !important; }
          .despacho-detalle-metrica.is-principal { flex: 0 0 132px !important; min-width: 132px !important; }
          .despacho-detalle-columnas { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; align-items: start !important; gap: 16px !important; }
          .despacho-detalle-columnas > .despacho-detalle-tarjeta { min-width: 0 !important; break-inside: avoid; page-break-inside: avoid; }
          .despacho-detalle-cajas { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; align-items: start !important; gap: 10px !important; }
          .despacho-detalle-caja { min-width: 0 !important; break-inside: avoid; page-break-inside: avoid; }
          .despacho-detalle-cajas-seccion, .despacho-detalle-productos { break-inside: auto !important; page-break-inside: auto !important; }
          .despacho-detalle-titulo { break-after: avoid-page; page-break-after: avoid; }
          .despacho-detalle-dato { break-inside: avoid; page-break-inside: avoid; }
          .despacho-detalle-caja li, .despacho-detalle-tabla tr { break-inside: avoid; page-break-inside: avoid; }
          .despacho-detalle-dato dd, .despacho-detalle-caja li span { min-width: 0; overflow-wrap: anywhere; }
          .despacho-detalle-tabla table { display: table !important; }
          .despacho-detalle-tabla thead { display: table-header-group !important; }
          .despacho-detalle-tabla tbody { display: table-row-group !important; }
          .despacho-detalle-tabla tfoot { display: table-footer-group !important; }
          .despacho-detalle-tabla tr { display: table-row !important; }
          .despacho-detalle-tabla :is(th, td) { display: table-cell !important; padding: 8px 12px !important; grid-column: auto !important; }
          .despacho-detalle-tabla .num::before { display: none !important; content: none !important; }
        }
      `;
      doc.head.append(estiloImpresion);

      const raiz = doc.createElement('main');
      raiz.id = 'despachoModulo';
      const overlay = doc.createElement('div');
      overlay.id = 'inventoryModal';
      overlay.className = 'modal-overlay open';
      const panel = panelActual.cloneNode(true);
      panel.querySelector('#inventoryModalClose')?.remove();
      panel.querySelector('#inventoryModalFooter')?.remove();
      overlay.append(panel);
      raiz.append(overlay);
      doc.body.replaceChildren(raiz);

      let impresa = false;
      const imprimir = () => {
        if (impresa || ventana.closed) return;
        impresa = true;
        ventana.focus();
        ventana.print();
      };
      ventana.addEventListener('afterprint', () => ventana.close(), { once: true });
      Promise.all([
        Promise.all([...doc.querySelectorAll('link[rel="stylesheet"]')].map(enlace => enlace.sheet
          ? Promise.resolve()
          : new Promise(resolve => { enlace.addEventListener('load', resolve, { once: true }); enlace.addEventListener('error', resolve, { once: true }); }))),
        doc.fonts?.ready || Promise.resolve(),
      ]).then(() => ventana.requestAnimationFrame(() => ventana.requestAnimationFrame(imprimir)));
      window.setTimeout(imprimir, 5000);
    }

    function abrirDetalles() {
      const r = resumenDetalleDespacho(contrato);
      if (!r) return;
      const cantidadNula = v => (v === null ? '—' : num(v));
      const valorDe = (filas, etiqueta) => filas.find(([dt]) => dt === etiqueta)?.[1] ?? '';
      // Código, estado y observaciones se destacan aparte; el resto va en las tarjetas de datos.
      const codigo = valorDe(r.despacho, 'Código');
      const estado = valorDe(r.despacho, 'Estado');
      const observaciones = contrato.despacho?.observaciones || '';
      const datosContrato = r.contrato.filter(([dt]) => dt !== 'Observaciones del contrato');
      const datosDespacho = r.despacho.filter(([dt]) => !['Código', 'Estado', 'Observaciones'].includes(dt));
      const modelos = new Set(r.lineas.map(l => l.modelo)).size;
      const extra = r.extra === null ? '—' : num(r.extra);
      const tarjetasCajas = r.cajas.length ? `<div class="despacho-detalle-cajas">${r.cajas.map(caja => `<article class="despacho-detalle-caja">
        <header><strong>${esc(caja.codigo)}</strong><span>Caja ${num(caja.numero_caja)}</span></header>
        <p class="despacho-detalle-caja-total"><strong>${num(caja.cantidad_total)}</strong> ${num(caja.cantidad_total) === 1 ? 'unidad' : 'unidades'}</p>
        <ul>${caja.contenidos.map(modelo => `<li><span>${esc(modelo.modelo || 'Modelo sin nombre')}${modelo.presentacion ? ` <small>· ${esc(modelo.presentacion)}</small>` : ''}</span><strong>× ${num(modelo.cantidad)}</strong></li>`).join('')}</ul>
      </article>`).join('')}</div>` : '<p class="despacho-detalle-cajas-vacio">No hay información de cajas disponible para este despacho.</p>';
      const cuerpo = document.createElement('div');
      cuerpo.className = 'despacho-detalle';
      cuerpo.dataset.detalleDespacho = '';
      cuerpo.innerHTML = `<header class="despacho-detalle-hero">
          <div class="despacho-detalle-identidad">
            <span class="despacho-detalle-icono" aria-hidden="true"><i class="bi bi-truck"></i></span>
            <div class="despacho-detalle-identidad-texto">
              <p class="despacho-detalle-eyebrow">Código de despacho</p>
              <p class="despacho-detalle-codigo" data-detalle-codigo>${esc(codigo)}</p>
              <span class="badge ${estado === 'Confirmado' ? 'badge-success' : 'badge-neutral'} despacho-detalle-estado" data-detalle-estado><i class="bi bi-check-circle-fill" aria-hidden="true"></i> ${esc(estado)}</span>
            </div>
          </div>
          <dl class="despacho-detalle-metricas">
            <div class="despacho-detalle-metrica is-principal"><dt>Unidades despachadas</dt><dd data-detalle-total>${num(r.total)}</dd></div>
            <div class="despacho-detalle-metrica"><dt>Extras</dt><dd>${extra}</dd></div>
            <div class="despacho-detalle-metrica"><dt>Modelos</dt><dd>${num(modelos)}</dd></div>
          </dl>
        </header>
        <div class="despacho-detalle-columnas">
          <section class="despacho-detalle-tarjeta" aria-labelledby="despachoDetalleContrato">
            <h3 class="despacho-detalle-titulo" id="despachoDetalleContrato"><i class="bi bi-building" aria-hidden="true"></i>Datos del contrato y cliente</h3>
            ${datosDetalle(datosContrato)}
            ${contrato.observaciones_contrato ? notaDetalle('Observaciones del contrato', contrato.observaciones_contrato) : ''}
          </section>
          <section class="despacho-detalle-tarjeta" aria-labelledby="despachoDetalleDespacho">
            <h3 class="despacho-detalle-titulo" id="despachoDetalleDespacho"><i class="bi bi-truck" aria-hidden="true"></i>Datos del despacho</h3>
            ${datosDetalle(datosDespacho)}
            ${notaDetalle('Observaciones', observaciones || 'Sin observaciones', !observaciones)}
          </section>
        </div>
        <section class="despacho-detalle-tarjeta despacho-detalle-cajas-seccion" aria-labelledby="despachoDetalleCajas">
          <h3 class="despacho-detalle-titulo" id="despachoDetalleCajas"><i class="bi bi-boxes" aria-hidden="true"></i>Cajas despachadas
            ${r.cajas.length ? `<span class="despacho-detalle-contador">${num(r.cajas.length)} ${r.cajas.length === 1 ? 'caja' : 'cajas'}</span>` : ''}</h3>${tarjetasCajas}
        </section>
        <section class="despacho-detalle-tarjeta despacho-detalle-productos" aria-labelledby="despachoDetalleProductos">
          <h3 class="despacho-detalle-titulo" id="despachoDetalleProductos"><i class="bi bi-box-seam" aria-hidden="true"></i>Productos despachados
            <span class="despacho-detalle-contador">${num(r.lineas.length)} ${r.lineas.length === 1 ? 'línea' : 'líneas'}</span></h3>
          <div class="table-scroll despacho-detalle-tabla"><table class="table-custom">
            <thead><tr><th scope="col">Modelo</th><th scope="col" class="num">Requerido</th><th scope="col" class="num">Extra</th><th scope="col" class="num">Despachado</th></tr></thead>
            <tbody>${r.lineas.map(l => `<tr><td><span class="despacho-detalle-modelo">${esc(l.modelo)}</span>
              ${l.categoria ? `<span class="despacho-detalle-categoria">${esc(l.categoria)}</span>` : ''}
              <span class="despacho-detalle-salida${l.conSalida ? '' : ' is-pendiente'}"><i class="bi ${l.conSalida ? 'bi-check-circle-fill' : 'bi-exclamation-circle'}" aria-hidden="true"></i>${esc(l.salida)}</span></td>
              <td class="num" data-label="Requerido">${cantidadNula(l.requerida)}</td>
              <td class="num" data-label="Extra">${l.extra ? `<span class="despacho-detalle-extra">+${num(l.extra)}</span>` : `<span class="despacho-detalle-cero">${cantidadNula(l.extra)}</span>`}</td>
              <td class="num" data-label="Despachado"><strong class="despacho-detalle-cantidad">${num(l.cantidad)}</strong></td></tr>`).join('')}</tbody>
            <tfoot><tr class="despacho-detalle-total"><th scope="row">Total despachado</th><td class="num" data-label="Requerido">${cantidadNula(r.requerida)}</td><td class="num" data-label="Extra">${extra}</td>
              <td class="num" data-label="Despachado"><strong data-total-detalle>${num(r.total)}</strong></td></tr></tfoot>
          </table></div>
        </section>
        <p class="despacho-detalle-pie"><i class="bi bi-lock" aria-hidden="true"></i>Consulta de solo lectura: el despacho confirmado es definitivo y no se puede editar, eliminar ni anular.</p>`;
      const cerrar = modal.createButton('Cerrar', 'btn-cancel', () => modal.close());
      const imprimir = modal.createButton('Imprimir', 'btn-primary-action', imprimirDetalleDespacho);
      imprimir.innerHTML = '<i class="bi bi-printer" aria-hidden="true"></i> Imprimir';
      modal.open('Detalle del despacho', `${contrato.colegio || 'Colegio sin nombre'} · ${contratoSubtitulo(contrato)}`, cuerpo, [cerrar, imprimir]);
      cerrar.focus();
    }

    async function enviarConfirmacion(observacion, botones) {
      if (enviando) return;
      clearErrors(['despachoObservacion']);
      const nota = observacion.value.trim();
      if (nota.length > MAX_OBSERVACION) {
        setError('despachoObservacion', 'err-despachoObservacion', `Máximo ${MAX_OBSERVACION} caracteres.`);
        observacion.focus();
        return;
      }
      const payload = payloadPendiente || construirPayloadDespacho(contrato, nota);
      botones.forEach((b) => { b.disabled = true; });
      observacion.readOnly = true;
      const resultado = await confirmar(payload);
      botones.forEach((b) => { b.disabled = false; });
      observacion.readOnly = false;
      // Sin respuesta del servidor (resultado 'red') el modal sigue abierto para reintentar con el mismo cuerpo.
      if (resultado !== 'red') modal.close();
    }

    async function confirmar(payload) {
      if (enviando) return 'ocupado';
      enviando = true;
      boton.disabled = true;
      payloadPendiente = payload;
      try {
        const { data } = await http(`${API}/contratos/${contrato.id_contrato}/confirmar`, 'POST', payload);
        payloadPendiente = null;
        observacionTexto = '';
        showToast(data?.mensaje || 'Despacho confirmado.', data?.repetida ? 'info' : 'success');
        enviando = false;
        await cargar();
        return 'ok';
      } catch (error) {
        if (error.status) {
          // El servidor respondió: no se registró nada. Ante un conflicto se actualiza la vista.
          payloadPendiente = null;
          showToast(error.message || 'No se pudo confirmar el despacho.', 'error');
          enviando = false;
          if (error.status === 409) await cargar();
          return 'rechazo';
        }
        // Sin respuesta: se conserva el cuerpo; reenviarlo no duplica el despacho ni las salidas.
        showToast(`${error.message} Vuelve a confirmar: el despacho no se duplicará.`, 'error');
        return 'red';
      } finally {
        enviando = false;
        if (contrato) boton.disabled = !contrato.disponible_para_despacho || Boolean(contrato.despacho);
      }
    }
  }
}
