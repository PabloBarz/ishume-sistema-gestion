import { http, formatNumber, showToast, setError, clearErrors } from '../utils.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { esc } from './ordenesCompraUi.js';
import { ESTADOS_PREPARACION, maximoPreparable, rutaPreparacionContrato } from '../shared/preparacionCalculos.js';
import { rutaDespachoContrato } from '../shared/despachoCalculos.js';
import { leerCantidad, fechaCorta, fechaHora, kpi, barra, etiquetar, tabla } from './distribucion.js';
import { createPagination } from '../components/dataTable.js';

// Preparación: avance progresivo del armado por contrato sobre lo ya distribuido (extras incluidas).
// El registro usa el modal compartido (#inventoryModal); la validación definitiva
// (cantidades, pertenencia, concurrencia e idempotencia) es del backend.
// No genera movimientos de Kardex: la salida la registra Despacho (enlace «Ir a Despacho»).

const API = '/api/preparaciones';
const MAX_OBSERVACION = 255;
const num = value => formatNumber(Number(value) || 0);
const normalizar = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const unidades = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'unidad' : 'unidades'}`;
const COLOR_PREPARACION = {
  'Esperando distribución': 'badge-neutral', 'Sin preparar': 'badge-neutral', 'En preparación': 'badge-warning',
  Preparada: 'badge-info', 'Lista para despacho': 'badge-success',
};
const badge = estado => `<span class="badge ${COLOR_PREPARACION[estado] || 'badge-neutral'}">${esc(estado)}</span>`;
const contratoSubtitulo = c => `${c.id_contrato_api ? `Contrato ${c.id_contrato_api}` : 'Contrato manual'}${c.fecha_entrega ? ` · Entrega ${fechaCorta(c.fecha_entrega)}` : ''}`;

export { leerCantidad };

// Clave de operación (UUID v4) para que un reintento por error de red no duplique el avance.
// crypto.randomUUID solo existe en contextos seguros; getRandomValues también funciona por HTTP en la red local.
export function generarClaveOperacion(cripto = globalThis.crypto) {
  if (typeof cripto?.randomUUID === 'function') return cripto.randomUUID();
  const bytes = cripto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Valida lo digitado por línea: entero, mayor que cero en algún modelo y ≤ pendiente de preparar.
// cantidades: Map id_detalle_contrato → número o null (inválido).
export function validarAvance(lineas, cantidades) {
  const errores = [];
  const items = [];
  for (const linea of lineas) {
    const id = linea.id_detalle_contrato;
    const cantidad = cantidades.has(id) ? cantidades.get(id) : 0;
    if (cantidad === null) { errores.push({ id, mensaje: 'Ingresa un número entero.' }); continue; }
    if (!cantidad) continue;
    const maximo = maximoPreparable(linea);
    if (!maximo) { errores.push({ id, mensaje: 'Este modelo ya tiene preparadas todas sus unidades distribuidas.' }); continue; }
    if (cantidad > maximo) { errores.push({ id, mensaje: `Máximo ${num(maximo)}: lo distribuido pendiente de preparar.` }); continue; }
    items.push({ id_detalle_contrato: id, cantidad });
  }
  return { errores, items, total: items.reduce((suma, item) => suma + item.cantidad, 0) };
}

// Cuerpo del POST: lo preparado que vio el usuario y el total que desea alcanzar por línea.
export function construirPayload(items, lineas, observaciones = null, clave = generarClaveOperacion()) {
  const preparadas = new Map((lineas || []).map(l => [l.id_detalle_contrato, Number(l.cantidad_preparada) || 0]));
  return {
    clave_operacion: clave,
    observaciones: observaciones || null,
    lineas: items.map((item) => {
      const actual = preparadas.get(item.id_detalle_contrato) || 0;
      return { id_detalle_contrato: item.id_detalle_contrato, cantidad_actual: actual, cantidad_objetivo: actual + item.cantidad };
    }),
  };
}

export async function init() {
  const root = document.getElementById('preparacionModulo');
  if (!root) return;
  const get = selector => root.querySelector(selector);
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const idContrato = /^\d+$/.test(params.get('contrato') || '') ? Number(params.get('contrato')) : null;
  const modal = createInventoryModal(root);
  // Variante ancha del modal compartido para la tabla de modelos.
  root.querySelector('#inventoryModal .modal-panel')?.classList.add('modal-lg');
  root.querySelectorAll('[data-vista]').forEach((section) => { section.hidden = section.dataset.vista !== (idContrato ? 'contrato' : 'contratos'); });
  get('[data-volver]').addEventListener('click', () => { location.hash = '#/preparacion'; });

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
    filtro.insertAdjacentHTML('beforeend', ESTADOS_PREPARACION.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join(''));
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
      get('[data-tabla-contratos]').innerHTML = visibles.length ? tabla([['Contrato'], ['Distribuido', 1], ['Preparado', 1], ['Pendiente', 1], ['Avance'], ['Estado'], ['<span class="visually-hidden">Acciones</span>']],
        filasPagina.map(c => `<tr><td><span class="cell-primary">${esc(c.colegio || 'Colegio sin nombre')}</span><span class="cell-secondary">${esc(contratoSubtitulo(c))}</span></td>
          <td class="num">${num(c.cantidad_distribuida)}</td><td class="num">${num(c.cantidad_preparada)}</td><td class="num">${num(c.cantidad_pendiente)}</td>
          <td>${barra(c.porcentaje_avance, `Preparación de ${c.colegio}`)}</td><td>${badge(c.estado)}</td>
          <td class="distribucion-accion"><a class="btn-secondary-action distribucion-link" href="${rutaPreparacionContrato(c.id_contrato)}">Abrir</a></td></tr>`).join(''), 'distribucion-tabla-apilable') : '';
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

  // ── Detalle del contrato: modelos, registro de avance e historial ──
  async function iniciarDetalle(id) {
    let contrato = null;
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
      estado.className = `badge ${COLOR_PREPARACION[c.estado] || 'badge-neutral'}`;
      estado.textContent = c.estado;
      estado.hidden = false;
      get('[data-contrato-subtitulo]').textContent = `${contratoSubtitulo(c)} · Distribución: ${c.distribucion_completa ? 'completa' : String(c.estado_distribucion || '').toLowerCase()}`;
      const alertas = get('[data-alertas-contrato]');
      alertas.hidden = !c.alertas.length;
      alertas.innerHTML = c.alertas.length ? `<strong>Revisa estas inconsistencias de datos:</strong><ul>${c.alertas.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : '';
      get('[data-resumen-contrato]').innerHTML = [
        kpi('distribucion-kpi-primario', 'bi-box-arrow-right', 'Distribuido', c.cantidad_distribuida),
        kpi('distribucion-kpi-exito', 'bi-check2-square', 'Preparado', c.cantidad_preparada),
        kpi('distribucion-kpi-alerta', 'bi-hourglass-split', 'Pendiente de preparar', c.cantidad_pendiente),
      ].join('');
      const sinCompra = c.lineas_sin_compra.map(l => `${l.modelo} (faltan ${unidades(l.cantidad_sin_compra)})`).join(', ');
      get('[data-nota-contrato]').textContent = c.disponible_para_despacho
        ? 'Lista para despacho: la distribución del contrato está completa y todas las unidades distribuidas, incluidas las extras, están preparadas.'
        : `${c.cantidad_distribuida ? `${c.porcentaje_avance} % de lo distribuido está preparado. ` : ''}Aún no puede pasar a Despacho: ${c.motivos.join(' ')}${sinCompra ? ` Sin compra suficiente: ${sinCompra}.` : ''}`;
      // Enlace a Despacho cuando el contrato está listo o ya tiene un despacho registrado.
      get('[data-despacho-enlace]').hidden = !(c.disponible_para_despacho || c.despacho);
      get('[data-ir-despacho]').href = rutaDespachoContrato(c.id_contrato);
      get('[data-ir-despacho-texto]').textContent = c.despacho ? 'Ver despacho' : 'Ir a Despacho';

      get('[data-modelos-conteo]').textContent = `${num(c.lineas.length)} ${c.lineas.length === 1 ? 'línea contractual' : 'líneas contractuales'}`;
      get('[data-tabla-modelos]').innerHTML = c.lineas.length ? tabla([['Modelo'], ['Distribuido', 1], ['Preparado', 1], ['Pendiente', 1], ['Avance'], ['Estado']],
        c.lineas.map(l => `<tr><td><span class="cell-primary">${esc(l.modelo)}</span><span class="cell-secondary">${esc([l.categoria, `Requerido ${num(l.cantidad_requerida)} + extra ${num(l.cantidad_extra)}`, l.version_vigente ? '' : 'versión anterior'].filter(Boolean).join(' · '))}</span></td>
          <td class="num">${num(l.cantidad_distribuida)}</td><td class="num">${num(l.cantidad_preparada)}</td><td class="num"><strong>${num(l.cantidad_pendiente)}</strong></td>
          <td>${barra(l.porcentaje_avance, `Preparación de ${l.modelo}`)}</td><td>${badge(l.estado)}</td></tr>`).join(''), 'distribucion-tabla-apilable')
        : '<p class="distribucion-vacio distribucion-vacio-panel">Este contrato no tiene modelos registrados.</p>';
      etiquetar(get('[data-tabla-modelos]'));

      const pendientes = c.lineas.filter(l => l.cantidad_pendiente > 0);
      const bloqueado = Boolean(c.despacho);
      get('[data-registrar-avance]').disabled = bloqueado || !pendientes.length;
      get('[data-registrar-nota]').textContent = bloqueado
        ? `El contrato tiene un despacho ${String(c.despacho.estado).toLowerCase()}; no admite nuevos avances de preparación.`
        : pendientes.length ? `Hay ${unidades(c.cantidad_pendiente)} distribuidas pendientes de preparar en ${num(pendientes.length)} ${pendientes.length === 1 ? 'modelo' : 'modelos'}. Puedes registrar el avance de varios modelos en una sola operación.`
          : c.cantidad_distribuida ? 'Todas las unidades distribuidas ya están preparadas. Si Distribución entrega más unidades, podrás registrar nuevos avances.'
            : 'Aún no hay unidades distribuidas para preparar.';

      const historial = c.historial;
      get('[data-historial-conteo]').textContent = historial.length ? `${num(historial.length)} ${historial.length === 1 ? 'avance' : 'avances'}` : '';
      get('[data-vacio-historial]').hidden = historial.length > 0;
      get('[data-tabla-historial]').hidden = !historial.length;
      get('[data-tabla-historial]').innerHTML = historial.length ? tabla([['Fecha'], ['Modelos preparados'], ['Unidades', 1], ['Observación']],
        historial.map(a => `<tr><td>${esc(fechaHora(a.fecha_registro))}</td>
          <td>${a.lineas.map(l => `<span class="cell-primary">${esc(l.modelo)}: ${num(l.cantidad)}</span>`).join('')}</td>
          <td class="num"><strong>${num(a.cantidad_total)}</strong></td><td>${a.observaciones ? esc(a.observaciones) : '<span class="cell-secondary">—</span>'}</td></tr>`).join(''), 'distribucion-tabla-apilable') : '';
      etiquetar(get('[data-tabla-historial]'));
    };

    get('[data-registrar-avance]').addEventListener('click', () => abrirRegistro());
    await cargar();

    // ── Modal «Registrar avance»: varios modelos del contrato en una sola operación ──
    function abrirRegistro() {
      const c = contrato;
      const lineas = c.lineas.filter(l => l.cantidad_pendiente > 0);
      if (!lineas.length) return;
      const idCampo = idLinea => `prep-${idLinea}`;
      const campos = lineas.map(l => idCampo(l.id_detalle_contrato));
      const cuerpo = document.createElement('div');
      cuerpo.className = 'distribucion-modal';
      cuerpo.innerHTML = `<dl class="distribucion-ficha">${[['Contrato', contratoSubtitulo(c)], ['Distribuido', num(c.cantidad_distribuida)],
        ['Preparado', num(c.cantidad_preparada)], ['Pendiente de preparar', num(c.cantidad_pendiente)]].map(([dt, dd]) => `<div><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('')}</dl>
        <div class="table-scroll">${tabla([['Modelo'], ['Distribuido', 1], ['Preparado', 1], ['Pendiente', 1], ['A preparar']], lineas.map((l) => {
          const id = idCampo(l.id_detalle_contrato);
          return `<tr><td><span class="cell-primary">${esc(l.modelo)}</span><span class="cell-secondary">Incluye extras: ${num(l.cantidad_extra)}</span></td>
            <td class="num">${num(l.cantidad_distribuida)}</td><td class="num">${num(l.cantidad_preparada)}</td><td class="num">${num(l.cantidad_pendiente)}</td>
            <td class="distribucion-campo-cantidad"><label class="visually-hidden" for="${id}">Unidades a preparar de ${esc(l.modelo)}</label>
              <input class="input-custom" id="${id}" type="number" inputmode="numeric" min="0" max="${l.cantidad_pendiente}" step="1" placeholder="0" data-linea="${l.id_detalle_contrato}">
              <small class="field-error" id="err-${id}" role="alert"></small></td></tr>`;
        }).join(''), 'distribucion-tabla-modal distribucion-tabla-apilable')}</div>
        ${c.lineas.length > lineas.length ? `<p class="cell-secondary">${num(c.lineas.length - lineas.length)} ${c.lineas.length - lineas.length === 1 ? 'modelo no tiene' : 'modelos no tienen'} unidades distribuidas pendientes de preparar.</p>` : ''}
        <div class="distribucion-observacion"><label class="form-label-custom" for="preparacionObservacion">Observación (opcional)</label>
          <input class="input-custom" id="preparacionObservacion" type="text" maxlength="${MAX_OBSERVACION}" autocomplete="off"><small class="field-error" id="err-preparacionObservacion" role="alert"></small></div>`;
      etiquetar(cuerpo);

      const cantidades = () => new Map([...cuerpo.querySelectorAll('[data-linea]')].map(input => [Number(input.dataset.linea), leerCantidad(input.value)]));
      let payloadPendiente = null; // se conserva tras un error de red para reintentar con la misma clave
      let enviando = false;
      // Error bajo el campo con setError/clearErrors (patrón err-{id} de utils.js); se limpia al corregir.
      const validarCampo = (input) => {
        const idLinea = Number(input.dataset.linea);
        const error = validarAvance(lineas, new Map([[idLinea, leerCantidad(input.value)]])).errores[0];
        if (error) setError(input.id, `err-${input.id}`, error.mensaje); else clearErrors([input.id]);
      };
      cuerpo.addEventListener('input', (event) => {
        payloadPendiente = null;
        if (event.target.matches('[data-linea]')) validarCampo(event.target);
        if (event.target.id === 'preparacionObservacion') clearErrors(['preparacionObservacion']);
      });

      const cancelar = modal.createButton('Cancelar', 'btn-cancel', () => modal.close());
      const revisar = modal.createButton('Revisar avance', 'btn-primary-action', () => revisarAvance());
      revisar.dataset.requiresPermission = 'preparacion.registrar';
      const abrirFormulario = () => modal.open('Registrar avance de preparación', c.colegio || contratoSubtitulo(c), cuerpo, [cancelar, revisar]);

      async function revisarAvance() {
        clearErrors([...campos, 'preparacionObservacion']);
        cuerpo.querySelectorAll('[data-linea]').forEach(validarCampo);
        const nota = cuerpo.querySelector('#preparacionObservacion').value.trim();
        if (nota.length > MAX_OBSERVACION) { setError('preparacionObservacion', 'err-preparacionObservacion', `Máximo ${MAX_OBSERVACION} caracteres.`); return; }
        const { errores, items, total } = validarAvance(lineas, cantidades());
        if (errores.length) return;
        if (!total) { setError(campos[0], `err-${campos[0]}`, 'Indica cuántas unidades preparaste de al menos un modelo.'); return; }
        const payload = payloadPendiente || construirPayload(items, lineas, nota);
        const detalle = items.map((item) => {
          const l = lineas.find(x => x.id_detalle_contrato === item.id_detalle_contrato);
          return `• ${l.modelo}: ${unidades(item.cantidad)} — pendiente después: ${num(l.cantidad_pendiente - item.cantidad)}`;
        });
        const quedan = c.cantidad_pendiente - total;
        // Revisión con el componente de confirmación existente del modal compartido.
        const confirmado = await modal.confirm({
          title: 'Revisar avance', subtitle: `${c.colegio || ''} · ${contratoSubtitulo(c)}`,
          message: [`Se registrarán ${unidades(total)} preparadas:`, ...detalle, '',
            quedan ? `Quedarán ${unidades(quedan)} distribuidas pendientes de preparar.` : 'Todas las unidades distribuidas quedarán preparadas.',
            ...(nota ? [`Observación: ${nota}`] : []), 'El avance queda en el historial y no genera movimientos de Kardex.',
            'Por ahora, un avance registrado no se puede editar ni eliminar: revisa las cantidades antes de confirmar.'].join('\n'),
          confirmLabel: 'Confirmar avance', cancelLabel: 'Volver a editar',
        });
        if (!confirmado) { abrirFormulario(); return; }
        await registrar(payload);
      }

      async function registrar(payload) {
        if (enviando) return;
        enviando = true;
        payloadPendiente = payload;
        try {
          const { data } = await http(`${API}/contratos/${c.id_contrato}/avances`, 'POST', payload);
          payloadPendiente = null;
          modal.close();
          showToast(data?.mensaje || 'Avance registrado.', data?.repetida ? 'info' : 'success');
          await cargar();
        } catch (error) {
          if (error.status) {
            // El servidor respondió: el avance no se aplicó. Ante un conflicto se actualizan los saldos.
            payloadPendiente = null;
            showToast(error.message || 'No se pudo registrar el avance.', 'error');
            if (error.status === 409) await cargar();
            else abrirFormulario();
          } else {
            // Sin respuesta: se conserva el cuerpo con su clave; reenviarlo no duplica el avance.
            showToast(`${error.message} Revisa y confirma de nuevo: el mismo avance no se duplicará.`, 'error');
            abrirFormulario();
          }
        } finally { enviando = false; }
      }

      abrirFormulario();
    }
  }
}
