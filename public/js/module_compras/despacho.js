import { http, formatNumber, showToast, setError, clearErrors } from '../utils.js';
import { hasPermission } from '../auth.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { esc } from './ordenesCompraUi.js';
import { ESTADOS_DESPACHO, rutaDespachoContrato } from '../shared/despachoCalculos.js';
import { rutaPreparacionContrato } from '../shared/preparacionCalculos.js';
import { rutaSeguimientoContrato } from '../shared/seguimientoCalculos.js';
import { embalajeCompleto, rutaEmbalajeContrato } from '../shared/embalajeCalculos.js';
import { fechaCorta, fechaHora, kpi, etiquetar, tabla } from './distribucion.js';
import { createPagination } from '../components/dataTable.js';

// Despacho: un único despacho completo por contrato, confirmado en un solo paso.
// La confirmación usa modal.confirm() del modal compartido (#inventoryModal); la validación definitiva
// (disponibilidad, cantidades, stock, bloqueos e idempotencia) es del backend.

const API = '/api/despachos';
const MAX_OBSERVACION = 255;
const num = value => formatNumber(Number(value) || 0);
const normalizar = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const unidades = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'unidad' : 'unidades'}`;
const salidas = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'salida' : 'salidas'} de Kardex`;
const COLOR_DESPACHO = { 'No disponible': 'badge-neutral', 'Lista para despacho': 'badge-info', Despachado: 'badge-success' };
const badge = estado => `<span class="badge ${COLOR_DESPACHO[estado] || 'badge-neutral'}">${esc(estado)}</span>`;
const contratoSubtitulo = c => `${c.id_contrato_api ? `Contrato ${c.id_contrato_api}` : 'Contrato manual'}${c.fecha_entrega ? ` · Entrega ${fechaCorta(c.fecha_entrega)}` : ''}`;
const cumple = (ok, texto = ok ? 'Cumplido' : 'Pendiente') => `<span class="badge ${ok ? 'badge-success' : 'badge-warning'}">${esc(texto)}</span>`;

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
    let payloadPendiente = null; // se conserva tras un error de red para reenviar exactamente lo mismo
    let enviando = false;
    const observacion = get('#despachoObservacion');
    const boton = get('[data-confirmar-despacho]');

    // Consulta independiente del módulo Embalaje: si falla, solo este panel lo indica.
    const cargarEmbalaje = async () => {
      const estadoEmbalaje = get('[data-embalaje-estado]');
      const nota = get('[data-embalaje-nota]');
      get('[data-ir-embalaje]').href = rutaEmbalajeContrato(id);
      try {
        const resumen = resumenEmbalajeDespacho((await http(`/api/embalajes/contratos/${id}`)).data);
        estadoEmbalaje.className = `badge ${resumen.clase}`;
        estadoEmbalaje.textContent = resumen.etiqueta;
        estadoEmbalaje.hidden = false;
        nota.textContent = resumen.texto;
      } catch {
        estadoEmbalaje.hidden = true;
        nota.textContent = 'Estado del embalaje no disponible.';
      }
    };

    const cargar = async () => {
      if (!contrato) mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', 'Cargando contrato...');
      try {
        contrato = (await http(`${API}/contratos/${id}`)).data;
        render();
        void cargarEmbalaje();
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
      get('[data-contrato-subtitulo]').textContent = `${contratoSubtitulo(c)} · ${c.codigo}`;
      const alertas = get('[data-alertas-contrato]');
      alertas.hidden = !c.alertas.length;
      alertas.innerHTML = c.alertas.length ? `<strong>Revisa estas inconsistencias de datos:</strong><ul>${c.alertas.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : '';
      get('[data-resumen-contrato]').innerHTML = registrado ? [
        kpi('distribucion-kpi-exito', 'bi-truck', 'Unidades despachadas', registrado.cantidad_total),
        kpi('distribucion-kpi-primario', 'bi-journal-minus', 'Salidas de Kardex', registrado.movimientos),
        kpi('distribucion-kpi-primario', 'bi-boxes', 'Modelos', new Set(registrado.lineas.map(l => l.id_modelo)).size),
      ].join('') : [
        kpi('distribucion-kpi-primario', 'bi-box-seam', 'Unidades a despachar', c.cantidad_total),
        kpi('distribucion-kpi-exito', 'bi-plus-circle', 'Extras incluidas', c.cantidad_extra),
        kpi('distribucion-kpi-alerta', 'bi-hourglass-split', 'Pendiente de preparar', c.cantidad_pendiente_preparar),
      ].join('');
      const sinCompra = c.lineas_sin_compra.map(l => `${l.modelo} (faltan ${unidades(l.cantidad_sin_compra)})`).join(', ');
      get('[data-nota-contrato]').textContent = registrado
        ? `Despacho ${registrado.codigo} confirmado el ${fechaHora(registrado.fecha_despacho)}: ${unidades(registrado.cantidad_total)} y ${salidas(registrado.movimientos)}.`
        : c.disponible_para_despacho
          ? `Listo para despachar: se registrarán ${unidades(c.cantidad_total)} (incluye ${unidades(c.cantidad_extra)} extra) y ${salidas(c.lineas.length)}.`
          : `Aún no se puede despachar: ${c.motivos.join(' ')}${sinCompra ? ` Sin compra suficiente: ${sinCompra}.` : ''}`;

      get('[data-ir-preparacion]').href = rutaPreparacionContrato(c.id_contrato);
      get('[data-requisitos]').innerHTML = requisitosDespacho(c).map(([texto, ok]) => `<div><dt>${esc(texto)}</dt><dd>${cumple(ok)}</dd></div>`).join('');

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
      // Sin despacho.confirmar no se muestra el panel (ni la observación editable): solo se consulta.
      get('[data-panel-confirmar]').hidden = Boolean(registrado) || !hasPermission('despacho.confirmar');
      get('[data-panel-registro]').hidden = !registrado;
      boton.disabled = !c.disponible_para_despacho;
      observacion.disabled = !c.disponible_para_despacho;
      get('[data-confirmar-nota]').textContent = c.disponible_para_despacho
        ? 'El despacho es completo y definitivo: incluye todas las unidades preparadas, extras incluidas, y no se puede editar ni anular.'
        : 'El botón se habilita cuando se cumplen todos los requisitos.';
      if (registrado) {
        get('[data-registro-codigo]').textContent = registrado.codigo;
        get('[data-ir-seguimiento]').href = rutaSeguimientoContrato(c.id_contrato);
        get('[data-registro-ficha]').innerHTML = [['Código', registrado.codigo], ['Estado', registrado.estado],
          ['Fecha de despacho', fechaHora(registrado.fecha_despacho)], ['Responsable', registrado.responsable || '—'],
          ['Observación', registrado.observaciones || '—']].map(([dt, dd]) => `<div><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('');
      }
    };

    observacion.addEventListener('input', () => { payloadPendiente = null; clearErrors(['despachoObservacion']); });
    boton.addEventListener('click', () => revisarDespacho());
    await cargar();

    async function revisarDespacho() {
      const c = contrato;
      if (!c?.disponible_para_despacho || enviando) return;
      clearErrors(['despachoObservacion']);
      const nota = observacion.value.trim();
      if (nota.length > MAX_OBSERVACION) { setError('despachoObservacion', 'err-despachoObservacion', `Máximo ${MAX_OBSERVACION} caracteres.`); return; }
      const payload = payloadPendiente || construirPayloadDespacho(c, nota);
      const confirmado = await modal.confirm({
        title: `Confirmar despacho ${c.codigo}`, subtitle: `${c.colegio || ''} · ${contratoSubtitulo(c)}`,
        message: [`Se despacharán ${unidades(c.cantidad_total)} (incluye ${unidades(c.cantidad_extra)} extra):`,
          ...c.lineas.map(l => `• ${l.modelo}: ${unidades(l.cantidad)}`), '',
          `Se registrarán ${salidas(c.lineas.length)}, que descuentan el stock.`,
          ...(nota ? [`Observación: ${nota}`] : []),
          'El despacho es definitivo: no se puede deshacer, editar ni registrar otro para este contrato.'].join('\n'),
        confirmLabel: 'Confirmar despacho', cancelLabel: 'Volver',
      });
      if (!confirmado) return;
      await confirmar(payload);
    }

    async function confirmar(payload) {
      if (enviando) return;
      enviando = true;
      boton.disabled = true;
      payloadPendiente = payload;
      try {
        const { data } = await http(`${API}/contratos/${contrato.id_contrato}/confirmar`, 'POST', payload);
        payloadPendiente = null;
        observacion.value = '';
        showToast(data?.mensaje || 'Despacho confirmado.', data?.repetida ? 'info' : 'success');
        await cargar();
      } catch (error) {
        if (error.status) {
          // El servidor respondió: no se registró nada. Ante un conflicto se actualiza la vista.
          payloadPendiente = null;
          showToast(error.message || 'No se pudo confirmar el despacho.', 'error');
          if (error.status === 409) await cargar();
        } else {
          // Sin respuesta: se conserva el cuerpo; reenviarlo no duplica el despacho ni las salidas.
          showToast(`${error.message} Vuelve a confirmar: el despacho no se duplicará.`, 'error');
        }
      } finally {
        enviando = false;
        if (contrato) boton.disabled = !contrato.disponible_para_despacho || Boolean(contrato.despacho);
      }
    }
  }
}
