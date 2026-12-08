import { http, formatNumber, showToast, setError, clearErrors } from '../utils.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { appState } from '../appState.js';
import { esc } from './ordenesCompraUi.js';
import { fechaCorta, fechaHora, kpi, etiquetar, tabla } from './distribucion.js';
import { generarClaveOperacion } from './preparacion.js';
import { rutaDespachoContrato } from '../shared/despachoCalculos.js';
import {
  ACEPTAR_EVIDENCIAS, CONFORMIDADES, ESTADOS_SEGUIMIENTO, ETIQUETAS_SEGUIMIENTO, MAX_BYTES_EVIDENCIA, MAX_CARGO, MAX_DOCUMENTO,
  MAX_EVIDENCIAS, MAX_OBSERVACION, MAX_RECEPTOR, MAX_RESPONSABLE, TIPOS_ARCHIVO_EVIDENCIA, evidenciaObligatoria,
  fechaEventoPorDefecto, normalizarFechaEvento, rutaSeguimientoContrato, validarFechaEvento,
} from '../shared/seguimientoCalculos.js';
import { createPagination } from '../components/dataTable.js';

// Seguimiento: línea de tiempo Salida → Llegada → Recepción de cada despacho confirmado.
// El formulario usa el modal compartido (#inventoryModal) y se revisa con modal.confirm() antes de enviar.
// La validación definitiva (orden, fechas, contenido real de los archivos, bloqueos e idempotencia) es del backend.

const API = '/api/seguimientos';
const num = value => formatNumber(Number(value) || 0);
const normalizar = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const unidades = cantidad => `${num(cantidad)} ${Number(cantidad) === 1 ? 'unidad' : 'unidades'}`;
const COLOR_ESTADO = { 'Pendiente de salida': 'badge-neutral', 'En tránsito': 'badge-info', 'En el colegio': 'badge-warning', Entregado: 'badge-success' };
const ICONO_PASO = { Salida: 'bi-box-arrow-right', Llegada: 'bi-geo-alt', Recepcion: 'bi-clipboard2-check' };
const ACCION = { Salida: 'Registrar salida', Llegada: 'Registrar llegada', Recepcion: 'Registrar recepción' };
const badge = estado => `<span class="badge ${COLOR_ESTADO[estado] || 'badge-neutral'}">${esc(estado)}</span>`;
const contratoSubtitulo = c => `${c.id_contrato_api ? `Contrato ${c.id_contrato_api}` : 'Contrato manual'}${c.fecha_entrega ? ` · Entrega ${fechaCorta(c.fecha_entrega)}` : ''}`;
const tamano = bytes => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const EXTENSION = /\.(?:jpe?g|png|pdf)$/i;

// Campos del formulario: id del input → clave en los datos enviados.
export const CAMPOS_EVENTO = Object.freeze({
  segFecha: 'fecha_evento', segResponsable: 'responsable', segReceptor: 'receptor_nombre', segCargo: 'receptor_cargo',
  segDocumento: 'receptor_documento', segConformidad: 'conformidad', segObservaciones: 'observaciones', segEvidencias: 'evidencias',
});

// Validación previa en el navegador (mismas reglas que el backend). Devuelve { idCampo: mensaje }.
export function validarFormularioEvento(tipo, valores = {}, archivos = [], contexto = {}) {
  const errores = {};
  const largo = (id, valor, maximo) => { if (String(valor ?? '').trim().length > maximo) errores[id] = `Máximo ${maximo} caracteres.`; };
  const errorFecha = validarFechaEvento(valores.fecha_evento, contexto);
  if (errorFecha) errores.segFecha = errorFecha;
  if (!String(valores.responsable ?? '').trim()) errores.segResponsable = 'Indica el responsable de la operación.';
  largo('segResponsable', valores.responsable, MAX_RESPONSABLE);
  largo('segObservaciones', valores.observaciones, MAX_OBSERVACION);
  if (tipo === 'Recepcion') {
    if (!String(valores.receptor_nombre ?? '').trim()) errores.segReceptor = 'Indica el nombre de quien recibe.';
    largo('segReceptor', valores.receptor_nombre, MAX_RECEPTOR);
    largo('segCargo', valores.receptor_cargo, MAX_CARGO);
    largo('segDocumento', valores.receptor_documento, MAX_DOCUMENTO);
    if (!CONFORMIDADES.includes(valores.conformidad)) errores.segConformidad = 'Elige la conformidad.';
    if (valores.conformidad === 'Con observaciones' && !String(valores.observaciones ?? '').trim()) {
      errores.segObservaciones = 'Describe las observaciones de la recepción.';
    }
  }
  if (archivos.length > MAX_EVIDENCIAS) errores.segEvidencias = `Adjunta como máximo ${MAX_EVIDENCIAS} evidencias.`;
  else if (evidenciaObligatoria(tipo) && !archivos.length) errores.segEvidencias = 'La recepción requiere al menos una evidencia (foto o acta firmada).';
  else {
    const invalido = archivos.find(a => !a.size || a.size > MAX_BYTES_EVIDENCIA || !TIPOS_ARCHIVO_EVIDENCIA.includes(a.type) || !EXTENSION.test(a.name));
    if (invalido) errores.segEvidencias = `${invalido.name}: debe ser JPG, PNG o PDF, con contenido y de hasta 10 MB.`;
  }
  return errores;
}

// Datos del campo «datos» (JSON). El usuario que registra lo toma el backend de la sesión.
export function construirDatosEvento(tipo, valores = {}, clave) {
  const limpio = valor => String(valor ?? '').trim() || null;
  const datos = { tipo, clave_operacion: clave, fecha_evento: normalizarFechaEvento(valores.fecha_evento) || valores.fecha_evento,
    responsable: limpio(valores.responsable), observaciones: limpio(valores.observaciones) };
  if (tipo === 'Recepcion') {
    Object.assign(datos, { receptor_nombre: limpio(valores.receptor_nombre), receptor_cargo: limpio(valores.receptor_cargo),
      receptor_documento: limpio(valores.receptor_documento), conformidad: valores.conformidad || null });
  }
  return datos;
}

export function construirFormData(datos, archivos = [], Formulario = FormData) {
  const formulario = new Formulario();
  formulario.append('datos', JSON.stringify(datos));
  for (const archivo of archivos) formulario.append('evidencias', archivo, archivo.name);
  return formulario;
}

// Firma del contenido: si tras un error de red se reenvía lo mismo, se reutiliza la clave y no se duplica.
export const firmaEvento = (tipo, valores = {}, archivos = []) => JSON.stringify([
  construirDatosEvento(tipo, valores, ''), archivos.map(a => [a.name, a.size, a.lastModified ?? 0]),
]);

const nombreSesion = () => {
  const usuario = appState.auth?.user;
  return [usuario?.nombres, usuario?.apellidos].filter(Boolean).join(' ').trim() || usuario?.username || '';
};

export async function init() {
  const root = document.getElementById('seguimientoModulo');
  if (!root) return;
  const get = selector => root.querySelector(selector);
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const idContrato = /^\d+$/.test(params.get('contrato') || '') ? Number(params.get('contrato')) : null;
  const modal = createInventoryModal(root);
  root.querySelectorAll('[data-vista]').forEach((section) => { section.hidden = section.dataset.vista !== (idContrato ? 'contrato' : 'contratos'); });
  get('[data-volver]').addEventListener('click', () => { location.hash = '#/seguimiento'; });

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

  // ── Lista de despachos confirmados ──
  async function iniciarLista() {
    let contratos = [];
    const buscar = get('[data-buscar-contrato]');
    const filtro = get('[data-filtro-estado]');
    filtro.insertAdjacentHTML('beforeend', ESTADOS_SEGUIMIENTO.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join(''));
    // Paginación compartida (dataTable.js) sobre las filas ya filtradas por búsqueda y estado.
    const paginacionContratos = createPagination(get('[data-paginacion-contratos]'), { unit: ['contrato', 'contratos'], label: 'Paginación de contratos', onChange: () => render() });
    const render = () => {
      const texto = normalizar(buscar.value.trim());
      const visibles = contratos.filter(c => (!filtro.value || c.estado === filtro.value)
        && (!texto || normalizar(`${c.colegio} ${c.id_contrato_api ?? ''} ${c.codigo}`).includes(texto)));
      get('[data-vacio-contratos]').hidden = visibles.length > 0;
      get('[data-vacio-contratos]').textContent = contratos.length ? 'Ningún despacho coincide con los filtros.' : 'Aún no hay despachos confirmados.';
      get('[data-lista-contratos]').hidden = !visibles.length;
      const filasPagina = paginacionContratos.paginate(visibles, `${filtro.value}|${texto}`);
      get('[data-tabla-contratos]').innerHTML = visibles.length ? tabla([['Contrato'], ['Despacho'], ['Unidades', 1], ['Último acontecimiento'], ['Estado'], ['<span class="visually-hidden">Acciones</span>']],
        filasPagina.map(c => `<tr><td><span class="cell-primary">${esc(c.colegio || 'Colegio sin nombre')}</span><span class="cell-secondary">${esc(contratoSubtitulo(c))}</span></td>
          <td><span class="cell-primary">${esc(c.codigo)}</span><span class="cell-secondary">${esc(fechaHora(c.fecha_despacho))}</span></td>
          <td class="num">${num(c.cantidad_total)}</td>
          <td>${c.ultimo_evento ? `<span class="cell-primary">${esc(c.ultimo_evento.etiqueta)}</span><span class="cell-secondary">${esc(fechaHora(c.ultimo_evento.fecha_evento))}</span>` : '<span class="cell-secondary">Sin acontecimientos</span>'}</td>
          <td>${badge(c.estado)}</td>
          <td class="distribucion-accion"><a class="btn-secondary-action distribucion-link" href="${rutaSeguimientoContrato(c.id_contrato)}">Abrir</a></td></tr>`).join(''), 'distribucion-tabla-apilable') : '';
      etiquetar(get('[data-tabla-contratos]'));
    };
    const cargar = async () => {
      mostrarCarga('[data-estado-contratos]', '[data-contenido-contratos]', 'Cargando despachos...');
      try {
        contratos = (await http(`${API}/contratos`)).data || [];
        mostrarCarga('[data-estado-contratos]', '[data-contenido-contratos]', '');
        render();
      } catch (error) {
        mostrarCarga('[data-estado-contratos]', '[data-contenido-contratos]', error.message || 'No se pudieron cargar los despachos.', true);
        conReintento('[data-estado-contratos]', cargar);
      }
    };
    buscar.addEventListener('input', render);
    filtro.addEventListener('change', render);
    await cargar();
  }

  // ── Detalle: línea de tiempo, datos del despacho y modelos ──
  async function iniciarDetalle(id) {
    let seguimiento = null;
    let enviando = false;
    let reintento = null; // { firma, clave } tras un error de red: reenviar lo mismo no duplica

    const cargar = async () => {
      if (!seguimiento) mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', 'Cargando seguimiento...');
      try {
        seguimiento = (await http(`${API}/contratos/${id}`)).data;
        render();
        mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', '');
      } catch (error) {
        const mensaje = error.message || 'No se pudo cargar el seguimiento.';
        if (seguimiento) { showToast(mensaje, 'error'); return; }
        mostrarCarga('[data-estado-contrato]', '[data-contenido-contrato]', mensaje, true);
        if (error.status !== 404) conReintento('[data-estado-contrato]', cargar);
      }
    };

    const ficha = pares => `<dl class="distribucion-ficha">${pares.filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([dt, dd]) => `<div><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('')}</dl>`;
    const evidencias = lista => (lista.length ? `<ul class="seguimiento-evidencias" aria-label="Evidencias">${lista.map(e => `<li><a class="seguimiento-evidencia" href="${esc(e.url)}" target="_blank" rel="noopener" title="${esc(e.nombre)} · ${esc(tamano(e.bytes))}">${
      e.mime === 'application/pdf' ? '<i class="bi bi-file-earmark-pdf" aria-hidden="true"></i>' : `<img src="${esc(e.url)}" alt="" loading="lazy">`}<span>${esc(e.nombre)}</span></a></li>`).join('')}</ul>`
      : '<p class="seguimiento-texto">Sin evidencias.</p>');

    const render = () => {
      const s = seguimiento;
      get('[data-contrato-colegio]').textContent = s.colegio || 'Colegio sin nombre';
      const estado = get('[data-contrato-estado]');
      estado.className = `badge ${COLOR_ESTADO[s.estado] || 'badge-neutral'}`;
      estado.textContent = s.estado;
      estado.hidden = false;
      get('[data-contrato-subtitulo]').textContent = `${contratoSubtitulo(s)} · ${s.despacho.codigo}`;
      get('[data-ir-despacho]').href = rutaDespachoContrato(s.id_contrato);
      const registrados = s.eventos.length;
      get('[data-resumen-contrato]').innerHTML = [
        kpi('distribucion-kpi-primario', 'bi-truck', 'Unidades despachadas', s.despacho.cantidad_total),
        kpi('distribucion-kpi-exito', 'bi-check2-circle', 'Acontecimientos registrados', registrados),
        kpi('distribucion-kpi-primario', 'bi-paperclip', 'Evidencias', s.eventos.reduce((t, e) => t + e.evidencias.length, 0)),
      ].join('');
      get('[data-nota-contrato]').textContent = s.siguiente
        ? `Siguiente paso: ${ETIQUETAS_SEGUIMIENTO[s.siguiente].toLowerCase()}${s.evidencia_obligatoria ? ' (requiere al menos una evidencia)' : ''}.`
        : s.estado === 'Entregado' ? 'El despacho fue entregado y recibido por el colegio. El seguimiento está completo.'
          : `El despacho está en estado ${s.despacho.estado}; no admite seguimiento.`;
      get('[data-linea-conteo]').textContent = `${registrados} de 3`;

      get('[data-linea-tiempo]').innerHTML = s.pasos.map((paso) => {
        const e = paso.evento;
        const clase = e ? 'is-hecho' : paso.siguiente ? 'is-siguiente' : 'is-pendiente';
        const estadoPaso = e ? '<span class="badge badge-success">Registrado</span>' : paso.siguiente ? '<span class="badge badge-info">Siguiente</span>' : '<span class="badge badge-neutral">Pendiente</span>';
        const cuerpo = e ? `${ficha([['Fecha del acontecimiento', fechaHora(e.fecha_evento)], ['Responsable', e.responsable],
          ...(e.tipo === 'Recepcion' ? [['Recibió', e.receptor_nombre], ['Cargo', e.receptor_cargo], ['Documento', e.receptor_documento], ['Conformidad', e.conformidad]] : []),
          ['Registrado por', e.registrado_por || '—'], ['Registrado el', fechaHora(e.fecha_registro)]])}
          ${e.observaciones ? `<p class="seguimiento-texto"><strong>Observaciones:</strong> ${esc(e.observaciones)}</p>` : ''}${evidencias(e.evidencias)}`
          : paso.siguiente ? `<button class="btn-primary-action" type="button" data-registrar="${esc(paso.tipo)}" data-requires-permission="seguimiento.registrar"><i class="bi ${ICONO_PASO[paso.tipo]}" aria-hidden="true"></i> ${esc(ACCION[paso.tipo])}</button>`
            : `<p class="seguimiento-texto">Se habilita después de registrar la ${esc(ETIQUETAS_SEGUIMIENTO[s.pasos[s.pasos.indexOf(paso) - 1]?.tipo]?.toLowerCase() || 'etapa anterior')}.</p>`;
        return `<li class="seguimiento-paso ${clase}"><span class="seguimiento-marca" aria-hidden="true"><i class="bi ${e ? 'bi-check-lg' : ICONO_PASO[paso.tipo]}"></i></span>
          <div class="seguimiento-contenido"><div class="seguimiento-cabecera"><h4>${esc(paso.etiqueta)}</h4>${estadoPaso}</div>${cuerpo}</div></li>`;
      }).join('');

      get('[data-despacho-codigo]').textContent = s.despacho.codigo;
      get('[data-despacho-ficha]').innerHTML = [['Código', s.despacho.codigo], ['Fecha de despacho', fechaHora(s.despacho.fecha_despacho)],
        ['Confirmado por', s.despacho.responsable || '—'], ['Dirección del colegio', s.direccion || 'No disponible en Contratos'],
        ['Entrega pactada', s.fecha_entrega ? fechaCorta(s.fecha_entrega) : '—'], ['Observación del despacho', s.despacho.observaciones || '—']]
        .map(([dt, dd]) => `<div><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('');
      const lineas = s.despacho.lineas;
      get('[data-modelos-conteo]').textContent = `${num(lineas.length)} ${lineas.length === 1 ? 'línea' : 'líneas'} · ${unidades(s.despacho.cantidad_total)}`;
      get('[data-tabla-modelos]').innerHTML = tabla([['Modelo'], ['Cantidad', 1]],
        lineas.map(l => `<tr><td><span class="cell-primary">${esc(l.modelo)}</span><span class="cell-secondary">${esc(l.categoria || '')}</span></td>
          <td class="num"><strong>${num(l.cantidad)}</strong></td></tr>`).join(''), 'distribucion-tabla-apilable');
      etiquetar(get('[data-tabla-modelos]'));
    };

    get('[data-linea-tiempo]').addEventListener('click', (event) => {
      const boton = event.target.closest('[data-registrar]');
      if (boton && !enviando) abrirFormulario(boton.dataset.registrar);
    });
    await cargar();

    // ── Formulario del acontecimiento (modal compartido) ──
    function abrirFormulario(tipo) {
      const s = seguimiento;
      if (!s || s.siguiente !== tipo) return;
      const anterior = s.eventos.at(-1) || null;
      const contexto = () => ({ fechaDespacho: s.despacho.fecha_despacho, fechaAnterior: anterior?.fecha_evento ?? null, tipoAnterior: anterior?.tipo ?? null, ahora: new Date() });
      let archivos = [];
      const recepcion = tipo === 'Recepcion';
      const form = document.createElement('form');
      form.className = 'form-stack';
      form.noValidate = true;
      const campo = (idCampo, etiquetaCampo, control, { requerido = false, ancho = false, ayuda = '' } = {}) => `<div class="${ancho ? 'seguimiento-ancho' : ''}">
        <label class="form-label-custom" for="${idCampo}">${etiquetaCampo}${requerido ? ' <span class="required">*</span>' : ''}</label>${control}
        ${ayuda ? `<small class="seguimiento-ayuda">${ayuda}</small>` : ''}<small class="field-error" id="err-${idCampo}" role="alert"></small></div>`;
      const entrada = (idCampo, maximo, extra = '') => `<input class="input-custom" id="${idCampo}" type="text" maxlength="${maximo}" autocomplete="off"${extra}>`;
      form.innerHTML = `<div class="seguimiento-form-grid">
        ${campo('segFecha', 'Fecha y hora del acontecimiento', `<input class="input-custom" id="segFecha" type="datetime-local" required value="${esc(fechaEventoPorDefecto())}">`, { requerido: true, ayuda: 'Hora de Lima. Puede ser anterior a hoy, pero no futura.' })}
        ${campo('segResponsable', recepcion ? 'Entregó (responsable)' : 'Responsable de la operación', entrada('segResponsable', MAX_RESPONSABLE, ` value="${esc(nombreSesion())}"`), { requerido: true, ayuda: tipo === 'Salida' ? 'Por ejemplo, el encargado de almacén o el chofer.' : '' })}
        ${recepcion ? `${campo('segReceptor', 'Nombre de quien recibe', entrada('segReceptor', MAX_RECEPTOR), { requerido: true })}
          ${campo('segCargo', 'Cargo', entrada('segCargo', MAX_CARGO))}
          ${campo('segDocumento', 'Documento de identidad', entrada('segDocumento', MAX_DOCUMENTO))}
          ${campo('segConformidad', 'Conformidad', `<select class="input-custom" id="segConformidad" required><option value="">Elige una opción</option>${CONFORMIDADES.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>`, { requerido: true })}` : ''}
        ${campo('segObservaciones', `Observaciones${recepcion ? ' (obligatorias si hay observaciones)' : ' (opcional)'}`, `<textarea class="input-custom" id="segObservaciones" rows="3" maxlength="${MAX_OBSERVACION}"></textarea>`, { ancho: true })}
        ${campo('segEvidencias', `Evidencias${recepcion ? '' : ' (opcional)'}`, `<input class="input-custom" id="segEvidencias" type="file" multiple accept="${ACEPTAR_EVIDENCIAS}">`, {
          requerido: recepcion, ancho: true,
          ayuda: `JPG, PNG o PDF · hasta ${MAX_EVIDENCIAS} archivos de 10 MB.${recepcion ? ' Adjunta el acta firmada o una foto de la entrega.' : ''} No se pueden agregar después.` })}
        <ul class="seguimiento-archivos seguimiento-ancho" data-archivos aria-label="Archivos elegidos"></ul></div>`;
      const q = selector => form.querySelector(selector);
      const ids = Object.keys(CAMPOS_EVENTO).filter(idCampo => q(`#${idCampo}`));
      const valores = () => Object.fromEntries(ids.filter(i => i !== 'segEvidencias').map(i => [CAMPOS_EVENTO[i], q(`#${i}`).value]));
      const pintarArchivos = () => {
        q('[data-archivos]').innerHTML = archivos.map((a, i) => `<li><span>${esc(a.name)} · ${esc(tamano(a.size))}</span><button class="btn-cancel" type="button" data-quitar="${i}">Quitar</button></li>`).join('');
      };
      q('#segEvidencias').addEventListener('change', (event) => {
        // Se acumulan los archivos elegidos en varias selecciones; se descartan duplicados por nombre y tamaño.
        for (const archivo of event.target.files) {
          if (!archivos.some(a => a.name === archivo.name && a.size === archivo.size)) archivos.push(archivo);
        }
        event.target.value = '';
        clearErrors(['segEvidencias']);
        pintarArchivos();
      });
      q('[data-archivos]').addEventListener('click', (event) => {
        const quitar = event.target.closest('[data-quitar]');
        if (!quitar) return;
        archivos.splice(Number(quitar.dataset.quitar), 1);
        pintarArchivos();
      });
      form.addEventListener('input', event => clearErrors([event.target.id]));
      form.addEventListener('submit', (event) => { event.preventDefault(); revisar(); });

      const titulo = ACCION[tipo];
      const subtitulo = `${s.colegio || ''} · ${s.despacho.codigo}`;
      const mostrar = () => modal.open(titulo, subtitulo, form, [
        modal.createButton('Cancelar', 'btn-cancel', () => modal.close()),
        modal.createButton('Revisar y registrar', 'btn-primary-action', () => revisar()),
      ]);
      mostrar();
      q('#segFecha').focus();

      async function revisar() {
        if (enviando) return;
        clearErrors(ids);
        const v = valores();
        const errores = validarFormularioEvento(tipo, v, archivos, contexto());
        const primero = Object.keys(errores)[0];
        if (primero) {
          Object.entries(errores).forEach(([idCampo, mensaje]) => setError(idCampo, `err-${idCampo}`, mensaje));
          q(`#${primero}`)?.focus();
          return;
        }
        const confirmado = await modal.confirm({
          title: `Confirmar: ${ETIQUETAS_SEGUIMIENTO[tipo].toLowerCase()}`, subtitle: subtitulo,
          message: [`Fecha: ${fechaHora(normalizarFechaEvento(v.fecha_evento))}`, `Responsable: ${v.responsable.trim()}`,
            ...(recepcion ? [`Recibió: ${v.receptor_nombre.trim()}${v.receptor_cargo.trim() ? ` (${v.receptor_cargo.trim()})` : ''}`, `Conformidad: ${v.conformidad}`] : []),
            ...(v.observaciones.trim() ? [`Observaciones: ${v.observaciones.trim()}`] : []),
            archivos.length ? `Evidencias (${archivos.length}):\n${archivos.map(a => `• ${a.name}`).join('\n')}` : 'Sin evidencias.', '',
            'El acontecimiento es definitivo: no se podrá editar, eliminar ni agregar evidencias después.'].join('\n'),
          confirmLabel: titulo, cancelLabel: 'Volver al formulario',
        });
        if (!confirmado) { mostrar(); return; }
        await enviar(v);
      }

      async function enviar(v) {
        const firma = firmaEvento(tipo, v, archivos);
        const clave = reintento?.firma === firma ? reintento.clave : generarClaveOperacion();
        reintento = { firma, clave };
        enviando = true;
        try {
          const { data } = await http(`${API}/contratos/${s.id_contrato}/eventos`, 'POST',
            construirFormData(construirDatosEvento(tipo, v, clave), archivos), { timeoutMs: 120000 });
          reintento = null;
          showToast(data?.mensaje || 'Acontecimiento registrado.', data?.repetida ? 'info' : 'success');
          await cargar();
        } catch (error) {
          if (error.status) {
            // El servidor respondió: no se registró nada.
            reintento = null;
            showToast(error.message || 'No se pudo registrar el acontecimiento.', 'error');
            if (error.status === 409) await cargar();
            else if (error.status !== 401 && error.status !== 403) mostrar(); // conserva lo escrito para corregirlo
          } else {
            // Sin respuesta: se conserva la clave; reenviar el mismo contenido no duplica el acontecimiento.
            showToast(`${error.message} Vuelve a registrar: el acontecimiento no se duplicará.`, 'error');
            mostrar();
          }
        } finally { enviando = false; }
      }
    }
  }
}
