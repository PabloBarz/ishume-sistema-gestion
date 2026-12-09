import { http } from '../utils.js';
import { createCell, createTable } from '../components/inventoryTable.js';
import { createPagination } from '../components/dataTable.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { nombreAccionAuditoria, nombreModuloAuditoria, nombreEntidadAuditoria } from '../shared/auditoriaCatalogo.js';
import { permisoDelCatalogo } from '../shared/permisosCatalogo.js';
import { compararDatosAuditoria } from '../shared/auditoriaComparacion.js';

// Auditoría: consulta de solo lectura. Filtros y paginación en el servidor (mismo patrón que Kardex);
// el detalle se abre en el modal compartido con la comparación de datos anteriores y nuevos.
// No existe ninguna acción para modificar ni eliminar eventos. Todo el texto se inserta con textContent.

const API = '/api/auditoria';
const formatoFecha = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'America/Lima' });

export function fechaHoraAuditoria(valor) {
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? '—' : formatoFecha.format(fecha);
}

export const CLASE_RESULTADO = Object.freeze({ Exitoso: 'badge-success', Rechazado: 'badge-warning', Error: 'badge-danger' });

// Usuario visible: el de la sesión. Un inicio de sesión fallido no guarda el texto escrito.
export function usuarioAuditoria(evento) {
  if (evento.usuario) return { principal: evento.usuario.username || `Usuario ${evento.usuario.id_usuario}`, secundario: evento.usuario.nombre || '' };
  return { principal: 'Sin usuario identificado', secundario: 'Sin sesión' };
}

// Los códigos de permiso (p. ej. despacho.confirmar) se muestran con su nombre del catálogo central.
// Solo se sustituyen los que existen en el catálogo; cualquier otro texto queda tal como se guardó.
const nombrePermiso = codigo => permisoDelCatalogo(codigo)?.etiqueta ?? codigo;
export const textoDescripcionAuditoria = descripcion => (descripcion
  ? String(descripcion).replace(/\b[a-z][a-z_]*\.[a-z][a-z_]*\b/g, nombrePermiso) : '');

export const registroAuditoria = (evento) => {
  const id = evento.entidad === 'permiso' && evento.id_entidad ? nombrePermiso(evento.id_entidad) : evento.id_entidad;
  return [evento.entidad ? nombreEntidadAuditoria(evento.entidad) : '', id || ''].filter(Boolean).join(' · ') || '—';
};

function badge(texto, clase) {
  const span = document.createElement('span');
  span.className = `badge ${clase}`;
  span.textContent = texto;
  return span;
}

function mensajeError(error) {
  if (error.status === 401) return 'Tu sesión expiró. Inicia sesión nuevamente para consultar la auditoría.';
  if (error.status === 403) return 'No tienes permiso para consultar la auditoría.';
  return error.message || 'No se pudo conectar con el servidor. Intenta nuevamente.';
}

export async function init() {
  const root = document.querySelector('.auditoria-page');
  if (!root) return;

  const buscar = root.querySelector('#auditoriaBuscarUsuario');
  const usuario = root.querySelector('#auditoriaUsuario');
  const modulo = root.querySelector('#auditoriaModulo');
  const accion = root.querySelector('#auditoriaAccion');
  const resultado = root.querySelector('#auditoriaResultado');
  const desde = root.querySelector('#auditoriaDesde');
  const hasta = root.querySelector('#auditoriaHasta');
  const limpiar = root.querySelector('#auditoriaLimpiar');
  const tabla = root.querySelector('#auditoriaTabla');
  const estado = root.querySelector('#auditoriaEstado');
  const errorFiltros = root.querySelector('#auditoriaErrorFiltros');
  const errorCatalogo = root.querySelector('#auditoriaErrorCatalogo');
  const modal = createInventoryModal(root);
  const controles = [buscar, usuario, modulo, accion, resultado, desde, hasta];

  const paginacion = createPagination(root.querySelector('#auditoriaPaginacion'), {
    label: 'Paginación de eventos de auditoría', unit: ['evento', 'eventos'],
    ids: { size: 'auditoriaTamanio', info: 'auditoriaInfoPagina', previous: 'auditoriaAnterior', next: 'auditoriaSiguiente' },
    onChange: () => { invalidar(); void cargarEventos(); },
  });
  let ultimaConsulta = 0;
  let temporizador;

  const hayFiltros = () => controles.some(control => control.value.trim());
  const invalidar = () => { ultimaConsulta += 1; };

  function validarFechas() {
    const invalido = Boolean(desde.value && hasta.value && desde.value > hasta.value);
    errorFiltros.textContent = invalido ? 'La fecha inicial no puede ser posterior a la fecha final.' : '';
    errorFiltros.hidden = !invalido;
    return !invalido;
  }

  function consulta() {
    const params = new URLSearchParams();
    const valores = {
      usuario: buscar.value.trim(), id_usuario: usuario.value, modulo: modulo.value, accion: accion.value,
      resultado: resultado.value, desde: desde.value, hasta: hasta.value,
      pagina: String(paginacion.page), limite: String(paginacion.pageSize),
    };
    for (const [clave, valor] of Object.entries(valores)) if (valor) params.set(clave, valor);
    return params.toString();
  }

  function mostrarEstado(texto, { alerta = false } = {}) {
    estado.hidden = false;
    estado.setAttribute('role', alerta ? 'alert' : 'status');
    estado.textContent = texto;
  }

  function filas(eventos) {
    return eventos.map(evento => {
      const persona = usuarioAuditoria(evento);
      const celdaResultado = document.createElement('td');
      celdaResultado.append(badge(evento.resultado, CLASE_RESULTADO[evento.resultado] || 'badge-neutral'));
      if (evento.codigo_http && evento.resultado !== 'Exitoso') {
        const codigo = document.createElement('span');
        codigo.className = 'cell-secondary';
        codigo.textContent = `HTTP ${evento.codigo_http}`;
        celdaResultado.append(codigo);
      }
      const celdaDetalle = document.createElement('td');
      const ver = document.createElement('button');
      ver.type = 'button';
      ver.className = 'btn-secondary-action auditoria-ver';
      ver.dataset.eventoAuditoria = String(evento.id_evento);
      ver.setAttribute('aria-label', `Ver detalle del evento ${evento.id_evento}`);
      ver.innerHTML = '<i class="bi bi-eye" aria-hidden="true"></i> Detalle';
      celdaDetalle.append(ver);
      return [
        createCell(fechaHoraAuditoria(evento.fecha_evento), `#${evento.id_evento}`),
        createCell(persona.principal, persona.secundario),
        createCell(nombreAccionAuditoria(evento.accion), nombreModuloAuditoria(evento.modulo)),
        createCell(registroAuditoria(evento)),
        celdaResultado,
        createCell(textoDescripcionAuditoria(evento.descripcion) || '—'),
        celdaDetalle,
      ];
    });
  }

  async function cargarEventos() {
    if (!root.isConnected) return;
    limpiar.hidden = !hayFiltros();
    if (!validarFechas()) {
      invalidar();
      mostrarEstado('Corrige el rango de fechas para consultar los eventos.', { alerta: true });
      tabla.replaceChildren();
      paginacion.setBusy(false);
      paginacion.setUnavailable('Rango de fechas inválido');
      return;
    }
    const id = ++ultimaConsulta;
    const vigente = () => root.isConnected && id === ultimaConsulta;
    mostrarEstado('Cargando eventos…');
    tabla.replaceChildren();
    tabla.setAttribute('aria-busy', 'true');
    paginacion.setBusy(true);
    try {
      const respuesta = await http(`${API}/eventos?${consulta()}`);
      if (!vigente()) return;
      const data = respuesta?.data;
      if (!respuesta?.success || !Array.isArray(data?.eventos) || !data.paginacion) {
        throw new Error('El servidor devolvió una respuesta inválida para la auditoría.');
      }
      estado.hidden = true;
      estado.textContent = '';
      tabla.setAttribute('aria-busy', 'false');
      paginacion.setBusy(false);
      paginacion.update({ page: Number(data.paginacion.pagina), pages: Number(data.paginacion.total_paginas),
        total: Number(data.paginacion.total_registros) });
      if (data.eventos.length) {
        tabla.replaceChildren(createTable(
          ['Fecha y hora', 'Usuario', 'Acción y módulo', 'Registro', 'Resultado', 'Descripción', ''],
          filas(data.eventos), { className: 'auditoria-table' },
        ));
      } else {
        const vacio = document.createElement('p');
        vacio.className = 'empty-state auditoria-empty-state';
        vacio.setAttribute('role', 'status');
        vacio.textContent = hayFiltros() ? 'No hay eventos que coincidan con los filtros seleccionados.' : 'Aún no hay eventos de auditoría registrados.';
        tabla.replaceChildren(vacio);
      }
    } catch (error) {
      if (!vigente()) return;
      mostrarEstado(mensajeError(error), { alerta: true });
      tabla.replaceChildren();
      tabla.setAttribute('aria-busy', 'false');
      paginacion.setBusy(false);
      paginacion.setUnavailable('No disponible');
    }
  }

  function opciones(select, lista, valor, texto) {
    select.replaceChildren(select.options[0], ...lista.map(item => new Option(texto(item), valor(item))));
  }

  async function cargarCatalogos() {
    controles.forEach(control => { if (control.tagName === 'SELECT') control.disabled = true; });
    try {
      const respuesta = await http(`${API}/catalogos`);
      if (!root.isConnected) return;
      const data = respuesta?.data;
      if (!respuesta?.success || !Array.isArray(data?.modulos) || !Array.isArray(data?.acciones)) {
        throw new Error('El servidor devolvió una respuesta inválida para los filtros de auditoría.');
      }
      opciones(usuario, data.usuarios || [], u => String(u.id_usuario),
        u => `${u.username}${u.nombre ? ` · ${u.nombre}` : ''}${u.activo ? '' : ' (inactivo)'}`);
      opciones(modulo, data.modulos, m => m.codigo, m => m.nombre);
      opciones(accion, data.acciones, a => a.codigo, a => a.nombre);
      opciones(resultado, data.resultados || [], r => r, r => r);
      errorCatalogo.hidden = true;
    } catch (error) {
      if (!root.isConnected) return;
      errorCatalogo.hidden = false;
      errorCatalogo.textContent = `${mensajeError(error)} Los filtros por lista no están disponibles.`;
    } finally {
      if (root.isConnected) controles.forEach(control => { control.disabled = false; });
    }
  }

  function dato(lista, etiqueta, valor) {
    const fila = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = etiqueta;
    const dd = document.createElement('dd');
    dd.textContent = valor === null || valor === undefined || valor === '' ? '—' : String(valor);
    fila.append(dt, dd);
    lista.append(fila);
  }

  function comparacion(evento) {
    const seccion = document.createElement('section');
    seccion.className = 'auditoria-comparacion';
    const titulo = document.createElement('h3');
    titulo.textContent = 'Cambios registrados';
    seccion.append(titulo);
    if (evento.datos_anteriores == null && evento.datos_nuevos == null) {
      const nota = document.createElement('p');
      nota.className = 'auditoria-nota';
      nota.textContent = evento.resultado === 'Exitoso'
        ? 'Este evento no registra datos anteriores ni nuevos.'
        : 'La operación no se completó: no hubo cambios en los datos.';
      seccion.append(nota);
      return seccion;
    }
    // Campos con nombres del catálogo de auditoría y su contexto («Lote 1 → Cuadro A4»), nunca la ruta técnica.
    // Los modelos se nombran con los nombres del catálogo que trae el detalle (modelos_referenciados).
    const comparadas = compararDatosAuditoria(evento.datos_anteriores, evento.datos_nuevos,
      { modulo: evento.modulo, modelos: evento.modelos_referenciados ?? {} });
    const modificadas = comparadas.filter(f => f.cambio !== 'igual');
    const resumen = document.createElement('p');
    resumen.className = 'auditoria-nota';
    resumen.textContent = `${modificadas.length} ${modificadas.length === 1 ? 'campo con cambios' : 'campos con cambios'} de ${comparadas.length}.`;
    const filtro = document.createElement('label');
    filtro.className = 'auditoria-solo-cambios';
    const casilla = document.createElement('input');
    casilla.type = 'checkbox';
    casilla.id = 'auditoriaSoloCambios';
    const textoFiltro = document.createElement('span');
    textoFiltro.textContent = 'Mostrar solo campos con cambios';
    filtro.append(casilla, textoFiltro);
    const contenedor = document.createElement('div');
    const etiquetas = { agregado: 'Nuevo', eliminado: 'Quitado', modificado: 'Modificado', igual: 'Sin cambio' };
    const clases = { agregado: 'badge-success', eliminado: 'badge-danger', modificado: 'badge-warning', igual: 'badge-neutral' };
    const dibujar = () => {
      const visibles = casilla.checked ? modificadas : comparadas;
      const filasTabla = visibles.map(f => {
        const celdaCambio = document.createElement('td');
        celdaCambio.append(badge(etiquetas[f.cambio], clases[f.cambio]));
        return [createCell(f.etiqueta, f.contexto), createCell(f.textoAntes), createCell(f.textoDespues), celdaCambio];
      });
      const tablaComparacion = createTable(['Campo', 'Antes', 'Después', 'Cambio'], filasTabla, { className: 'auditoria-comparacion-tabla' });
      tablaComparacion.querySelectorAll('tbody tr').forEach((tr, i) => tr.classList.toggle('is-cambio', visibles[i].cambio !== 'igual'));
      contenedor.replaceChildren(visibles.length ? tablaComparacion : Object.assign(document.createElement('p'),
        { className: 'auditoria-nota', textContent: 'No hay campos con cambios.' }));
    };
    casilla.addEventListener('change', dibujar);
    casilla.checked = evento.datos_anteriores != null && evento.datos_nuevos != null && modificadas.length > 0;
    dibujar();
    seccion.append(resumen, filtro, contenedor);
    return seccion;
  }

  async function abrirDetalle(idEvento, disparador) {
    disparador.disabled = true;
    try {
      const respuesta = await http(`${API}/eventos/${encodeURIComponent(idEvento)}`);
      const evento = respuesta?.data;
      if (!respuesta?.success || !evento?.id_evento) throw new Error('El servidor devolvió una respuesta inválida para el evento.');
      const cuerpo = document.createElement('div');
      cuerpo.className = 'auditoria-detalle';
      const datos = document.createElement('dl');
      datos.className = 'auditoria-datos';
      const persona = usuarioAuditoria(evento);
      dato(datos, 'Fecha y hora', fechaHoraAuditoria(evento.fecha_evento));
      dato(datos, 'Usuario', [persona.principal, persona.secundario].filter(Boolean).join(' · '));
      dato(datos, 'Módulo', nombreModuloAuditoria(evento.modulo));
      dato(datos, 'Acción', nombreAccionAuditoria(evento.accion));
      dato(datos, 'Registro', registroAuditoria(evento));
      dato(datos, 'Resultado', `${evento.resultado}${evento.codigo_http ? ` (HTTP ${evento.codigo_http})` : ''}`);
      dato(datos, 'Descripción', textoDescripcionAuditoria(evento.descripcion));
      // Operación (método y ruta), dirección IP, navegador y sesión se siguen registrando en
      // auditoria_eventos, pero la API de consulta no los devuelve ni este detalle los muestra.
      cuerpo.append(datos, comparacion(evento));
      modal.open(`Evento #${evento.id_evento}`, `${nombreModuloAuditoria(evento.modulo)} · ${nombreAccionAuditoria(evento.accion)}`,
        cuerpo, [modal.createButton('Cerrar', 'btn-cancel', () => modal.close())]);
    } catch (error) {
      mostrarEstado(mensajeError(error), { alerta: true });
    } finally {
      disparador.disabled = false;
    }
  }

  const alCambiarFiltros = () => { paginacion.reset(); clearTimeout(temporizador); invalidar(); void cargarEventos(); };
  buscar.addEventListener('input', () => {
    paginacion.reset();
    clearTimeout(temporizador);
    invalidar();
    limpiar.hidden = !hayFiltros();
    temporizador = setTimeout(() => void cargarEventos(), 300);
  });
  for (const control of [usuario, modulo, accion, resultado, desde, hasta]) control.addEventListener('change', alCambiarFiltros);
  root.querySelector('#auditoriaFiltros').addEventListener('submit', event => { event.preventDefault(); alCambiarFiltros(); });
  limpiar.addEventListener('click', () => {
    controles.forEach(control => { control.value = ''; });
    errorFiltros.hidden = true;
    alCambiarFiltros();
    buscar.focus();
  });
  tabla.addEventListener('click', event => {
    const boton = event.target.closest('[data-evento-auditoria]');
    if (boton) void abrirDetalle(boton.dataset.eventoAuditoria, boton);
  });

  await Promise.all([cargarCatalogos(), cargarEventos()]);
}
