import { clearErrors, formatNumber, setError } from '../utils.js';
import { normalizarCajas, totalizarCajas } from '../shared/cajasCalculos.js';

// Editor de cajas físicas para Recepciones (modo 'recepcion'), Reposiciones (modo 'reposicion')
// y Embalaje (modo 'despacho': cajas CD- con uno o varios modelos y solo la cantidad embalada).
// Una caja agrupa uno o varios modelos. En recepción, por modelo se indican las unidades que llegaron
// en la caja y cuántas están dañadas o son de un modelo incorrecto; las conformes se calculan.
// En reposición todas las unidades son conformes y solo se indica la cantidad.
// Los códigos CR-/CD- los asigna el servidor al guardar: aquí las cajas solo se numeran 1..n.
//
// createCajasEditor(contenedor, { modo, onChange, unaSola, duplicable, textoVacio, titulo }) →
//   setModelos([{ clave, nombre, detalle, maximo }])  modelos disponibles y su máximo (pendiente)
//   unaCajaPorModelo(Map clave→cantidad)            una caja por modelo («Una caja por modelo pendiente» en Embalaje)
//   limpiar(), totales() → Map(clave → totales), cantidadCajas()
//   validar() → { ok, mensaje }                      mismas reglas que el servidor + máximos
//   (además, cada cantidad se valida al escribirla: mensaje junto al campo y tope en el saldo del modelo)
//   payload() → cajas para la API
//   cargar([{ observaciones, contenidos: [{ id_modelo, cantidad }] }])  cajas existentes (edición)
// unaSola: edita una única caja (sin agregar, duplicar ni quitar cajas).
// duplicable: false oculta «Duplicar» en cada caja (Recepciones); las demás acciones no cambian.
// En recepción, la cantidad que llegó se elige con una barra (0..lo que admite la caja) y los botones
// Nada, −, + y Todo; el campo numérico se conserva para escribir una cantidad exacta. Las dañadas,
// las de modelo incorrecto y las observaciones de la caja van en «Inspección y observaciones», contraída.
// Es solo presentación: la barra y los botones pasan por el mismo evento 'input' que el campo numérico.

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const numero = value => (/^\d+$/.test(String(value).trim()) ? Number(value) : 0);
let secuenciaEditor = 0;

export function modelosConPendienteDisponible(modelos, cantidadesAsignadas, seleccionada = '', cantidadPropia = 0) {
  return modelos.map(modelo => ({
    ...modelo,
    disponible: Math.max(0, Number(modelo.maximo || 0) - Number(cantidadesAsignadas.get(Number(modelo.clave)) || 0)
      + (String(modelo.clave) === String(seleccionada) ? Math.max(0, Number(cantidadPropia) || 0) : 0)),
  })).filter(modelo => modelo.disponible > 0 || String(modelo.clave) === String(seleccionada));
}

export function createCajasEditor(contenedor, {
  modo = 'recepcion', onChange = () => {}, unaSola = false, duplicable = true,
  ocultarModelosCompletados = false,
  claveRecepcion = 'id_orden_detalle',
  textoVacio = 'Aún no hay cajas. Agrega una caja por cada caja física recibida.', titulo = numeroCaja => `Caja ${numeroCaja}`,
} = {}) {
  const conClasificacion = modo === 'recepcion';
  const selectorPendientes = ocultarModelosCompletados && (conClasificacion || modo === 'despacho');
  const idEditor = `cajasEditor${++secuenciaEditor}`;
  let modelos = [];
  let cajas = [];

  const contenidoVacio = (clave = '', nueva = false) => ({ clave: String(clave), recibida: '', danada: '', incorrecta: '', nueva });
  const nombreModelo = clave => modelos.find(m => String(m.clave) === String(clave))?.nombre || 'Modelo';

  function payload() {
    return cajas.map(caja => ({
      observaciones: caja.observaciones.trim() || null,
      contenidos: caja.contenidos.map(c => (conClasificacion
        ? { [claveRecepcion]: Number(c.clave), cantidad_recibida: numero(c.recibida), cantidad_danada: numero(c.danada), cantidad_incorrecta: numero(c.incorrecta) }
        : { id_modelo: Number(c.clave), cantidad: numero(c.recibida) })),
    }));
  }

  function totales() {
    const resultado = new Map();
    for (const caja of cajas) {
      for (const c of caja.contenidos) {
        if (!c.clave) continue;
        const clave = Number(c.clave);
        const t = resultado.get(clave) || { cantidad_recibida: 0, cantidad_danada: 0, cantidad_incorrecta: 0, cantidad_conforme: 0 };
        const recibida = numero(c.recibida), danada = conClasificacion ? numero(c.danada) : 0, incorrecta = conClasificacion ? numero(c.incorrecta) : 0;
        t.cantidad_recibida += recibida; t.cantidad_danada += danada; t.cantidad_incorrecta += incorrecta;
        t.cantidad_conforme += Math.max(0, recibida - danada - incorrecta);
        resultado.set(clave, t);
      }
    }
    return resultado;
  }

  function validar() {
    if (cajas.some(caja => caja.contenidos.some(c => !c.clave))) return { ok: false, mensaje: 'Elige el modelo de cada fila de las cajas.' };
    const campos = conClasificacion ? ['recibida', 'danada', 'incorrecta'] : ['recibida'];
    if (cajas.some(caja => caja.contenidos.some(c => campos.some(campo => String(c[campo]).trim() !== '' && !/^\d+$/.test(String(c[campo]).trim()))))) {
      return { ok: false, mensaje: 'Usa cantidades enteras de cero o mayores en las cajas.' };
    }
    let normalizadas;
    try { normalizadas = normalizarCajas(payload(), modo, claveRecepcion); } catch (error) { return { ok: false, mensaje: error.message }; }
    for (const [clave, total] of totalizarCajas(normalizadas)) {
      const modelo = modelos.find(m => Number(m.clave) === clave);
      if (!modelo) return { ok: false, mensaje: 'Una caja contiene un modelo que no está disponible.' };
      if (total.cantidad_recibida > modelo.maximo) {
        return { ok: false, mensaje: `Las cajas tienen ${formatNumber(total.cantidad_recibida)} unidades de «${modelo.nombre}», pero solo quedan ${formatNumber(modelo.maximo)}.` };
      }
    }
    return { ok: true, mensaje: '' };
  }

  // Unidades que admite esta fila: el saldo del modelo menos lo ya puesto en las otras cajas.
  function disponiblePara(contenido) {
    const modelo = modelos.find(m => String(m.clave) === String(contenido.clave));
    if (!modelo) return { modelo: null, disponible: null };
    const enCajas = totales().get(Number(modelo.clave))?.cantidad_recibida || 0;
    return { modelo, disponible: Math.max(0, modelo.maximo - (enCajas - numero(contenido.recibida))) };
  }

  function opciones(seleccionada, cantidadPropia = 0) {
    const cantidades = new Map([...totales()].map(([clave, valores]) => [clave, valores.cantidad_recibida]));
    const lista = selectorPendientes ? modelosConPendienteDisponible(modelos, cantidades, seleccionada, cantidadPropia) : modelos;
    return `<option value="">Elige un modelo</option>${lista.map(m => {
      const detalle = selectorPendientes && modo === 'despacho' ? '' : m.detalle;
      const pendiente = selectorPendientes
        ? modo === 'despacho' ? ` · Pendiente: ${formatNumber(m.disponible)}` : ` · ${formatNumber(m.disponible)} pendientes`
        : '';
      return `<option value="${esc(m.clave)}" ${String(m.clave) === String(seleccionada) ? 'selected' : ''}>${esc(m.nombre)}${detalle ? ` · ${esc(detalle)}` : ''}${pendiente}</option>`;
    }).join('')}`;
  }

  function modelosAunDisponibles() {
    const asignadas = new Map([...totales()].map(([clave, valores]) => [clave, valores.cantidad_recibida]));
    return modelosConPendienteDisponible(modelos, asignadas);
  }

  function actualizarDisponibilidad() {
    if (!selectorPendientes) return;
    const disponibles = modelosAunDisponibles();
    const sinPendientes = disponibles.length === 0;
    contenedor.querySelectorAll('[data-caja-agregar-modelo]').forEach(boton => { boton.disabled = sinPendientes; });
    const agregarCaja = contenedor.querySelector('[data-cajas-agregar]');
    if (agregarCaja) agregarCaja.disabled = sinPendientes || (unaSola && cajas.length > 0);
    const mensajeDisponibilidad = contenedor.querySelector('[data-caja-disponibilidad]');
    const hayModelosPreparados = modo !== 'despacho' || modelos.some(modelo => modelo.maximo > 0);
    if (mensajeDisponibilidad) {
      mensajeDisponibilidad.textContent = modo === 'despacho'
        ? 'Todos los modelos preparados ya están asignados a cajas'
        : 'Todos los modelos pendientes ya fueron registrados.';
      mensajeDisponibilidad.hidden = !sinPendientes || !hayModelosPreparados;
    }
    actualizarOpciones();
  }

  function actualizarOpciones() {
    if (!selectorPendientes) return;
    cajas.forEach((caja, i) => caja.contenidos.forEach((contenido, j) => {
      const select = globalThis.document?.getElementById(`${idEditor}-${i}-${j}-modelo`);
      if (select && select.value !== String(contenido.clave)) select.value = String(contenido.clave);
      if (select) select.innerHTML = opciones(contenido.clave, modo === 'despacho' ? numero(contenido.recibida) : 0);
    }));
  }

  function actualizarCabeceras() {
    if (!conClasificacion) return;
    contenedor.querySelectorAll('[data-caja]').forEach(articulo => {
      const caja = cajas[Number(articulo.dataset.caja)];
      if (!caja) return;
      const unidades = caja.contenidos.reduce((sum, contenido) => sum + numero(contenido.recibida), 0);
      const modelosEnCaja = new Set(caja.contenidos.filter(contenido => contenido.clave && numero(contenido.recibida) > 0).map(contenido => String(contenido.clave))).size;
      const conIncidencias = caja.contenidos.some(contenido => numero(contenido.danada) + numero(contenido.incorrecta) > 0);
      const unidadesEl = articulo.querySelector('[data-caja-unidades]');
      const modelosEl = articulo.querySelector('[data-caja-modelos]');
      const estadoEl = articulo.querySelector('[data-caja-estado]');
      if (unidadesEl) unidadesEl.textContent = `${formatNumber(unidades)} ${unidades === 1 ? 'unidad' : 'unidades'}`;
      if (modelosEl) modelosEl.textContent = `${formatNumber(modelosEnCaja)} ${modelosEnCaja === 1 ? 'modelo' : 'modelos'}`;
      if (estadoEl) {
        estadoEl.textContent = conIncidencias ? 'Con incidencias' : 'Sin incidencias';
        estadoEl.classList.toggle('is-issue', conIncidencias);
        estadoEl.classList.toggle('is-clear', !conIncidencias);
      }
    });
  }

  function quitarContenidoConTransicion(caja, contenido, fila) {
    const inspeccion = fila.nextElementSibling?.classList.contains('caja-editor-fila-inspeccion') ? fila.nextElementSibling : null;
    fila.classList.add('is-removing');
    inspeccion?.classList.add('is-removing');
    fila.querySelectorAll('button').forEach(boton => { boton.disabled = true; });
    globalThis.setTimeout(() => {
      const indice = caja.contenidos.indexOf(contenido);
      if (indice >= 0 && caja.contenidos.length > 1) caja.contenidos.splice(indice, 1);
      render();
    }, 180);
  }

  const control = (id, i, nombre, etiqueta, valor, maximo = null) => `<input class="input-custom caja-editor-numero" id="${id}-${nombre}" type="number" min="0"${modo === 'despacho' && nombre === 'recibida' && maximo !== null ? ` max="${maximo}"` : ''} step="1" inputmode="numeric" value="${esc(valor)}" data-caja-campo="${nombre}" aria-label="${etiqueta} · caja ${i + 1}"><small class="field-error" id="err-${id}-${nombre}" role="alert"></small>`;
  const campo = (id, i, nombre, etiqueta, valor, maximo = null) => `<td data-label="${etiqueta}">${control(id, i, nombre, etiqueta, valor, maximo)}</td>`;
  const conformesDe = c => Math.max(0, numero(c.recibida) - numero(c.danada) - numero(c.incorrecta));

  // Recepción: modelo y su pendiente; barra con la cantidad elegida (campo exacto) y botones rápidos.
  function filaBarraHtml(c, i, j, inspeccionAbierta = false) {
    const id = `${idEditor}-${i}-${j}`;
    const { modelo, disponible } = disponiblePara(c);
    const actual = numero(c.recibida);
    const sinModelo = modelo ? '' : 'disabled';
    const paso = (valor, texto, etiqueta) => `<button class="btn-secondary-action caja-paso" type="button" id="${id}-paso-${valor}" data-caja-paso="${valor}" aria-label="${etiqueta} · caja ${i + 1}" ${sinModelo}>${texto}</button>`;
    return `<tr class="caja-editor-fila${selectorPendientes && c.nueva ? ' is-entering' : ''}" data-caja-fila="${j}">
      <td data-label="Modelo"><select class="input-custom" id="${id}-modelo" data-caja-campo="clave" aria-label="Modelo · caja ${i + 1}">${opciones(c.clave)}</select>
        <small class="caja-pendiente" id="${id}-pendiente">${modelo ? `Pendiente: <strong>${formatNumber(modelo.maximo)}</strong> ${modelo.maximo === 1 ? 'unidad' : 'unidades'}` : 'Elige el modelo para indicar la cantidad.'}</small></td>
      <td data-label="Llegaron" class="caja-cantidad"><div class="caja-cantidad-barra">
        <input class="caja-barra" id="${id}-recibida-barra" type="range" min="0" max="${Math.max(disponible ?? 0, actual)}" step="1" value="${actual}" data-caja-campo="recibida" aria-label="Llegaron · caja ${i + 1}" ${sinModelo}>
        ${control(id, i, 'recibida', 'Llegaron', c.recibida, modo === 'despacho' ? (disponible ?? 0) : null)}</div>
        <div class="caja-pasos" role="group" aria-label="Cantidad rápida · caja ${i + 1}">${paso('nada', 'Nada', 'Ninguna unidad')}${paso('menos', '<i class="bi bi-dash-lg" aria-hidden="true"></i>', 'Una unidad menos')}${paso('mas', '<i class="bi bi-plus-lg" aria-hidden="true"></i>', 'Una unidad más')}${paso('todo', 'Todo', 'Todas las unidades que admite la caja')}</div></td>
      <td class="caja-editor-quitar-fila"><button class="btn-icon-outline" type="button" data-caja-quitar-modelo aria-label="Quitar modelo de la caja ${i + 1}" ${cajas[i].contenidos.length === 1 ? 'disabled' : ''}><i class="bi bi-x-lg" aria-hidden="true"></i></button></td></tr>${filaInspeccionHtml(c, i, j, inspeccionAbierta)}`;
  }

  // Inspección individual por modelo; las notas detalladas se conservan en el formulario de incidencias.
  function filaInspeccionHtml(c, i, j, abierta) {
    const id = `${idEditor}-${i}-${j}`;
    const danadas = numero(c.danada), incorrectas = numero(c.incorrecta);
    const detalle = [danadas ? `${formatNumber(danadas)} ${danadas === 1 ? 'dañada' : 'dañadas'}` : '', incorrectas ? `${formatNumber(incorrectas)} de modelo incorrecto` : ''].filter(Boolean).join(' · ');
    return `<tr class="caja-editor-fila-inspeccion" data-caja-fila="${j}"><td colspan="3"><details class="caja-inspeccion" data-caja-inspeccion="${j}" ${abierta ? 'open' : ''}>
      <summary><span>Hay productos dañados o incorrectos</span><small class="cell-secondary" id="${idEditor}-${i}-${j}-inspeccion">${detalle}</small></summary>
      <div class="caja-inspeccion-campos"><label><span>Dañadas</span>${control(id, i, 'danada', 'Unidades dañadas', c.danada)}</label><label><span>Modelo incorrecto</span>${control(id, i, 'incorrecta', 'Unidades de modelo incorrecto', c.incorrecta)}</label><div class="caja-inspeccion-conformes"><span>Conformes</span><strong data-caja-conformes="${j}">${formatNumber(conformesDe(c))}</strong></div><button class="recepciones-issue-toggle" type="button" data-issue-toggle data-issue-line="${esc(c.clave)}" hidden>Registrar incidencia</button></div>
      </details></td></tr>`;
  }

  // Reposición y Embalaje: modelo y unidades, como hasta ahora.
  function filaHtml(c, i, j, inspeccionAbierta) {
    if (conClasificacion) return filaBarraHtml(c, i, j, inspeccionAbierta);
    const id = `${idEditor}-${i}-${j}`;
    const { disponible } = disponiblePara(c);
    return `<tr data-caja-fila="${j}">
      <td data-label="Modelo"><select class="input-custom" id="${id}-modelo" data-caja-campo="clave" aria-label="Modelo · caja ${i + 1}">${opciones(c.clave, modo === 'despacho' ? numero(c.recibida) : 0)}</select></td>
      ${campo(id, i, 'recibida', 'Unidades', c.recibida, modo === 'despacho' ? (disponible ?? 0) : null)}
      <td class="caja-editor-quitar-fila"><button class="btn-icon-outline" type="button" data-caja-quitar-modelo aria-label="Quitar modelo de la caja ${i + 1}" ${cajas[i].contenidos.length === 1 ? 'disabled' : ''}><i class="bi bi-x-lg" aria-hidden="true"></i></button></td></tr>`;
  }

  function cajaHtml(caja, i, abiertas = new Set()) {
    const unidades = caja.contenidos.reduce((s, c) => s + numero(c.recibida), 0);
    const modelosEnCaja = new Set(caja.contenidos.filter(c => c.clave && numero(c.recibida) > 0).map(c => String(c.clave))).size;
    const conIncidencias = caja.contenidos.some(c => numero(c.danada) + numero(c.incorrecta) > 0);
    const encabezadoRecepcion = conClasificacion ? `<div class="caja-editor-identidad"><span class="caja-editor-icono" aria-hidden="true"><i class="bi bi-box-seam"></i></span><div><h4 id="${idEditor}-titulo-${i}">${esc(titulo(i + 1))}</h4><p><span data-caja-unidades>${formatNumber(unidades)} ${unidades === 1 ? 'unidad' : 'unidades'}</span><span aria-hidden="true"> · </span><span data-caja-modelos>${formatNumber(modelosEnCaja)} ${modelosEnCaja === 1 ? 'modelo' : 'modelos'}</span></p></div></div><div class="caja-editor-acciones"><span class="caja-editor-estado ${conIncidencias ? 'is-issue' : 'is-clear'}" data-caja-estado>${conIncidencias ? 'Con incidencias' : 'Sin incidencias'}</span>${duplicable ? '<button class="btn-secondary-action" type="button" data-caja-duplicar>Duplicar</button>' : ''}<button class="btn-cancel" type="button" data-caja-quitar>Quitar caja</button><button class="btn-secondary-action caja-editor-contraer" type="button" data-caja-toggle aria-expanded="${!caja.contraida}" aria-controls="${idEditor}-cuerpo-${i}"><i class="bi ${caja.contraida ? 'bi-chevron-down' : 'bi-chevron-up'}" aria-hidden="true"></i><span>${caja.contraida ? 'Expandir' : 'Contraer'}</span></button></div>` : `<h4 id="${idEditor}-titulo-${i}"><i class="bi bi-box-seam" aria-hidden="true"></i> ${esc(titulo(i + 1))}</h4><span class="cell-secondary" data-caja-unidades>${formatNumber(unidades)} ${unidades === 1 ? 'unidad' : 'unidades'}</span>${unaSola ? '' : `<div class="caja-editor-acciones">${duplicable ? '<button class="btn-secondary-action" type="button" data-caja-duplicar>Duplicar</button>' : ''}<button class="btn-cancel" type="button" data-caja-quitar>Quitar caja</button></div>`}`;
    const tabla = `<div class="table-scroll"><table class="recepciones-tabla caja-editor-tabla${conClasificacion ? ' caja-editor-tabla-barra' : ''}"><thead><tr><th>Modelo</th><th>${conClasificacion ? 'Llegaron' : 'Unidades'}</th><th><span class="caja-oculto">Quitar</span></th></tr></thead>
      <tbody>${caja.contenidos.map((c, j) => filaHtml(c, i, j, abiertas.has(`${i}-${j}`) || Boolean(numero(c.danada) || numero(c.incorrecta)))).join('')}</tbody></table></div>`;
    const pie = `<div class="caja-editor-pie"><button class="btn-secondary-action" type="button" data-caja-agregar-modelo ${!selectorPendientes && caja.contenidos.length >= modelos.length ? 'disabled' : ''}><i class="bi bi-plus-lg" aria-hidden="true"></i> Agregar modelo</button>
        ${conClasificacion ? `<details class="caja-observacion-recepcion"><summary>Nota de la caja (opcional)</summary><label class="caja-editor-observacion"><input class="input-custom" type="text" maxlength="255" value="${esc(caja.observaciones)}" data-caja-observaciones aria-label="Nota de la caja ${i + 1}"></label></details>` : `<label class="caja-editor-observacion"><span class="form-label-custom">Observaciones de la caja (opcional)</span><input class="input-custom" type="text" maxlength="255" value="${esc(caja.observaciones)}" data-caja-observaciones></label>`}</div>`;
    const contenido = conClasificacion
      ? `<div class="caja-editor-cuerpo${caja.contraida ? ' is-collapsed' : ''}" id="${idEditor}-cuerpo-${i}" data-caja-cuerpo${caja.contraida ? ' inert aria-hidden="true"' : ''}><div class="caja-editor-cuerpo-interior">${tabla}${pie}</div></div>`
      : `${tabla}${pie}`;
    return `<article class="caja-editor-caja${conClasificacion ? ' caja-editor-caja--recepcion' : ''}${caja.contraida ? ' is-collapsed' : ''}" data-caja="${i}" aria-labelledby="${idEditor}-titulo-${i}"><header>${encabezadoRecepcion}</header>${contenido}</article>`;
  }
  // Resumen breve: las cantidades por modelo se muestran en la tabla de modelos del formulario.
  function resumenHtml() {
    const unidades = [...totales().values()].reduce((suma, t) => suma + t.cantidad_recibida, 0);
    return `<p class="caja-editor-total"><strong>${formatNumber(cajas.length)}</strong> ${cajas.length === 1 ? 'caja' : 'cajas'} · <strong>${formatNumber(unidades)}</strong> ${unidades === 1 ? 'unidad' : 'unidades'}</p>`;
  }

  function render() {
    const lista = contenedor.querySelector('[data-cajas-lista]');
    // Al redibujar (agregar, duplicar o quitar) se conservan abiertas las inspecciones que lo estaban.
    const abiertas = new Set([...(lista.querySelectorAll?.('[data-caja-inspeccion][open]') ?? [])].map(d => `${d.closest('[data-caja]').dataset.caja}-${d.dataset.cajaInspeccion}`));
    lista.innerHTML = `${cajas.length ? cajas.map((caja, i) => cajaHtml(caja, i, abiertas)).join('')
      : `<p class="recepciones-vacio">${esc(textoVacio)}</p>`}${selectorPendientes ? `<p class="caja-editor-disponibilidad" data-caja-disponibilidad role="status" hidden>${modo === 'despacho' ? 'Todos los modelos preparados ya están asignados a cajas' : 'Todos los modelos pendientes ya fueron registrados.'}</p>` : ''}`;
    if (selectorPendientes) {
      const entradas = lista.querySelectorAll('.caja-editor-fila.is-entering');
      if (entradas.length) globalThis.requestAnimationFrame?.(() => entradas.forEach(fila => fila.classList.remove('is-entering')));
      cajas.forEach(caja => caja.contenidos.forEach(contenido => { contenido.nueva = false; }));
    }
    const agregar = contenedor.querySelector('[data-cajas-agregar]');
    agregar.disabled = !modelos.length || (selectorPendientes && modelosAunDisponibles().length === 0) || (unaSola && cajas.length > 0);
    agregar.hidden = unaSola && cajas.length > 0;
    actualizarResumen();
  }

  function actualizarResumen() {
    contenedor.querySelector('[data-cajas-resumen]').innerHTML = resumenHtml();
    revisarCantidades();
    actualizarCabeceras();
    actualizarDisponibilidad();
    onChange();
  }

  // Mensajes junto a cada cantidad, recalculados desde las cajas en cada cambio (escribir, agregar,
  // duplicar o quitar cajas y modelos): entero ≥ 0, dañadas + incorrectas ≤ llegaron y, por modelo,
  // la suma de todas las cajas ≤ su máximo (lo pendiente de recibir que entrega el servidor).
  function revisarCantidades() {
    const porModelo = totales();
    cajas.forEach((caja, i) => caja.contenidos.forEach((c, j) => {
      const id = `${idEditor}-${i}-${j}`;
      const modelo = modelos.find(m => String(m.clave) === String(c.clave));
      const total = porModelo.get(Number(c.clave))?.cantidad_recibida || 0;
      for (const nombre of conClasificacion ? ['recibida', 'danada', 'incorrecta'] : ['recibida']) {
        const input = globalThis.document?.getElementById(`${id}-${nombre}`);
        if (!input) continue; // sin DOM (pruebas con contenedor simulado) no hay campos que marcar
        if (selectorPendientes && modo === 'despacho' && nombre === 'recibida' && modelo) {
          input.max = String(Math.max(0, modelo.maximo - (total - numero(c.recibida))));
        }
        const texto = String(c[nombre]).trim();
        let mensaje = '';
        if (input.validity?.badInput || (texto !== '' && !/^\d+$/.test(texto))) mensaje = 'Usa una cantidad entera de cero o mayor.';
        else if (nombre === 'recibida' && modelo && total > modelo.maximo) {
          mensaje = `Las cajas suman ${formatNumber(total)} de «${modelo.nombre}»; solo quedan ${formatNumber(modelo.maximo)}.`;
        } else if (nombre === 'danada' && numero(c.danada) + numero(c.incorrecta) > numero(c.recibida)) {
          mensaje = 'Dañadas e incorrectas no pueden superar las que llegaron.';
        }
        if (mensaje && !(modo === 'despacho' && nombre === 'recibida' && modelo && total <= modelo.maximo)) setError(input.id, `err-${input.id}`, mensaje); else clearErrors([input.id]);
        const inspeccion = input.closest?.('details');
        if (mensaje && inspeccion && !inspeccion.open) inspeccion.open = true;
      }
      if (conClasificacion) {
        sincronizarBarra(id, c, modelo, total);
        const { disponible } = disponiblePara(c);
        const pendiente = globalThis.document?.getElementById(`${id}-pendiente`);
        if (pendiente) pendiente.innerHTML = modelo ? `Disponible para esta fila: <strong>${formatNumber(disponible)}</strong> ${disponible === 1 ? 'unidad' : 'unidades'}` : 'Elige un modelo para indicar la cantidad.';
      }
    }));
    if (conClasificacion) cajas.forEach((caja, i) => caja.contenidos.forEach((c, j) => {
      const resumen = globalThis.document?.getElementById(`${idEditor}-${i}-${j}-inspeccion`);
      if (resumen) resumen.textContent = [numero(c.danada) ? `${formatNumber(numero(c.danada))} dañadas` : '', numero(c.incorrecta) ? `${formatNumber(numero(c.incorrecta))} modelo incorrecto` : ''].filter(Boolean).join(' · ');
    }));
  }

  // Presentación de la fila: la barra llega hasta lo que admite la caja (o la cantidad actual si la supera,
  // para que el mensaje de exceso se vea), el campo exacto muestra la cantidad y los botones se habilitan.
  function sincronizarBarra(id, c, modelo, total) {
    const doc = globalThis.document;
    const barra = doc?.getElementById(`${id}-recibida-barra`);
    if (!barra) return;
    const actual = numero(c.recibida);
    const disponible = modelo ? Math.max(0, modelo.maximo - (total - actual)) : 0;
    barra.max = String(Math.max(disponible, actual));
    barra.value = String(actual);
    barra.disabled = !modelo;
    const exacta = doc.getElementById(`${id}-recibida`);
    if (exacta && exacta !== doc.activeElement && exacta.value !== String(c.recibida)) exacta.value = c.recibida;
    for (const [paso, inactivo] of [['nada', actual === 0], ['menos', actual === 0], ['mas', actual >= disponible], ['todo', actual === disponible]]) {
      const boton = doc.getElementById(`${id}-paso-${paso}`);
      if (boton) boton.disabled = !modelo || inactivo;
    }
  }

  contenedor.innerHTML = `<div class="caja-editor-lista" data-cajas-lista></div>
    <div class="caja-editor-barra"><button class="btn-secondary-action" type="button" data-cajas-agregar><i class="bi bi-plus-lg" aria-hidden="true"></i> Agregar caja</button></div>
    <div class="caja-editor-resumen-panel" data-cajas-resumen aria-live="polite"></div>`;

  contenedor.addEventListener('click', (event) => {
    if (event.target.closest('[data-cajas-agregar]')) {
      const disponibles = selectorPendientes ? modelosAunDisponibles() : modelos;
      const libre = disponibles[0];
      if (selectorPendientes && !disponibles.length) return;
      const claveInicial = selectorPendientes
        ? (modelos.length === 1 && disponibles.length === 1 ? libre.clave : '')
        : (modelos.length === 1 ? libre?.clave : '');
      cajas.push({ observaciones: '', contraida: false, contenidos: [contenidoVacio(claveInicial)] });
      render();
      contenedor.querySelector(`[data-caja="${cajas.length - 1}"] select`)?.focus();
      return;
    }
    const articulo = event.target.closest('[data-caja]');
    if (!articulo) return;
    const i = Number(articulo.dataset.caja);
    if (event.target.closest('[data-caja-toggle]')) {
      const caja = cajas[i];
      caja.contraida = !caja.contraida;
      articulo.classList.toggle('is-collapsed', caja.contraida);
      const cuerpo = articulo.querySelector('[data-caja-cuerpo]');
      const boton = articulo.querySelector('[data-caja-toggle]');
      boton.setAttribute('aria-expanded', String(!caja.contraida));
      boton.querySelector('span').textContent = caja.contraida ? 'Expandir' : 'Contraer';
      boton.querySelector('i').className = `bi ${caja.contraida ? 'bi-chevron-down' : 'bi-chevron-up'}`;
      cuerpo?.classList.toggle('is-collapsed', caja.contraida);
      if (cuerpo) {
        cuerpo.inert = caja.contraida;
        cuerpo.setAttribute('aria-hidden', String(caja.contraida));
      }
      return;
    }
    if (duplicable && event.target.closest('[data-caja-duplicar]')) {
      cajas.splice(i + 1, 0, structuredClone(cajas[i]));
      render();
      contenedor.querySelector(`[data-caja="${i + 1}"] [data-caja-duplicar]`)?.focus();
    } else if (event.target.closest('[data-caja-quitar]')) {
      cajas.splice(i, 1);
      render();
      contenedor.querySelector('[data-cajas-agregar]')?.focus();
    } else if (event.target.closest('[data-caja-agregar-modelo]')) {
      cajas[i].contenidos.push(contenidoVacio('', selectorPendientes));
      render();
      contenedor.querySelector(`[data-caja="${i}"] [data-caja-fila]:last-child select`)?.focus();
    } else if (event.target.closest('[data-caja-paso]')) {
      const boton = event.target.closest('[data-caja-paso]');
      const fila = boton.closest('[data-caja-fila]');
      const contenido = cajas[i].contenidos[Number(fila.dataset.cajaFila)];
      const { disponible } = disponiblePara(contenido);
      if (disponible === null) return;
      const actual = numero(contenido.recibida);
      const nueva = { nada: 0, menos: Math.max(0, actual - 1), mas: Math.min(disponible, actual + 1), todo: disponible }[boton.dataset.cajaPaso];
      const barra = fila.querySelector('input[type="range"][data-caja-campo="recibida"]');
      barra.value = String(nueva);
      barra.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (event.target.closest('[data-caja-quitar-modelo]')) {
      const j = Number(event.target.closest('[data-caja-fila]').dataset.cajaFila);
      if (cajas[i].contenidos.length > 1) {
        if (selectorPendientes && modo !== 'despacho') quitarContenidoConTransicion(cajas[i], cajas[i].contenidos[j], event.target.closest('[data-caja-fila]'));
        else { cajas[i].contenidos.splice(j, 1); render(); }
      }
    }
  });

  // Escribir en una cantidad no vuelve a dibujar el editor: se conserva el foco y solo se actualizan los totales.
  contenedor.addEventListener('input', (event) => {
    const articulo = event.target.closest('[data-caja]');
    if (!articulo) return;
    const caja = cajas[Number(articulo.dataset.caja)];
    if (event.target.matches('[data-caja-observaciones]')) { caja.observaciones = event.target.value; onChange(); return; }
    const campo = event.target.dataset.cajaCampo;
    const fila = event.target.closest('[data-caja-fila]');
    if (!campo || !fila) return;
    const contenido = caja.contenidos[Number(fila.dataset.cajaFila)];
    // Llegaron/unidades: no se admite más que el saldo del modelo menos lo ya puesto en las otras cajas.
    const { modelo, disponible } = campo === 'recibida' ? disponiblePara(contenido) : { modelo: null, disponible: null };
    const ajustada = modelo && /^\d+$/.test(event.target.value.trim()) && Number(event.target.value) > disponible;
    if (ajustada) event.target.value = String(disponible);
    if (modo === 'despacho' && campo === 'recibida' && modelo) event.target.max = String(disponible);
    contenido[campo] = event.target.value;
    if (conClasificacion) {
      const conformes = numero(contenido.recibida) - numero(contenido.danada) - numero(contenido.incorrecta);
      articulo.querySelector(`[data-caja-conformes="${fila.dataset.cajaFila}"]`).textContent = formatNumber(Math.max(0, conformes));
    }
    const unidades = caja.contenidos.reduce((s, c) => s + numero(c.recibida), 0);
    articulo.querySelector('[data-caja-unidades]').textContent = `${formatNumber(unidades)} ${unidades === 1 ? 'unidad' : 'unidades'}`;
    actualizarResumen();
    if (ajustada && modo !== 'despacho') {
      const idCampo = event.target.id.replace(/-barra$/, ''); // el mensaje va junto al campo exacto
      setError(idCampo, `err-${idCampo}`, `Máximo ${formatNumber(disponible)} en esta caja: quedan ${formatNumber(modelo.maximo)} de «${modelo.nombre}» entre todas las cajas.`);
    }
  });
  contenedor.addEventListener('change', (event) => {
    if (!event.target.matches('select[data-caja-campo="clave"]')) return;
    if (!selectorPendientes) { render(); return; }
    const articulo = event.target.closest('[data-caja]');
    const i = Number(articulo.dataset.caja), caja = cajas[i];
    const j = Number(event.target.closest('[data-caja-fila]').dataset.cajaFila), contenido = caja.contenidos[j];
    contenido.clave = event.target.value;
    if (contenido.clave) {
      const { disponible } = disponiblePara(contenido);
      const recibida = Math.min(numero(contenido.recibida), disponible ?? 0);
      contenido.recibida = String(recibida);
      contenido.danada = String(Math.min(numero(contenido.danada), recibida));
      contenido.incorrecta = String(Math.min(numero(contenido.incorrecta), Math.max(0, recibida - numero(contenido.danada))));
    } else {
      contenido.recibida = ''; contenido.danada = ''; contenido.incorrecta = '';
    }
    render();
    globalThis.document?.getElementById(`${idEditor}-${i}-${j}-modelo`)?.focus();
  });

  render();

  return {
    setModelos(lista) {
      modelos = lista.map(m => ({ ...m, clave: Number(m.clave), maximo: Math.max(0, Number(m.maximo) || 0) }));
      const claves = new Set(modelos.map(m => String(m.clave)));
      cajas = cajas.map(caja => ({ ...caja, contenidos: caja.contenidos.filter(c => !c.clave || claves.has(String(c.clave))) }))
        .filter(caja => caja.contenidos.length);
      render();
    },
    unaCajaPorModelo(cantidades) {
      cajas = [...cantidades].filter(([, cantidad]) => cantidad > 0)
        .map(([clave, cantidad]) => ({ observaciones: '', contenidos: [{ ...contenidoVacio(clave), recibida: String(cantidad), danada: '0', incorrecta: '0' }] }));
      render();
    },
    limpiar() { cajas = []; render(); },
    cargar(lista = []) {
      cajas = lista.map(caja => ({ observaciones: caja.observaciones || '', contenidos: (caja.contenidos || []).map(c => ({
        ...contenidoVacio(c.id_modelo ?? c.clave), recibida: String(c.cantidad ?? c.cantidad_recibida ?? ''), danada: '0', incorrecta: '0' })) }));
      render();
    },
    totales,
    cantidadCajas: () => cajas.length,
    hayModelosDisponibles: () => modelosAunDisponibles().length > 0,
    validar,
    payload,
    resumenTexto() {
      return cajas.map((caja, i) => `Caja ${i + 1}: ${caja.contenidos.map(c => `${nombreModelo(c.clave)} × ${formatNumber(numero(c.recibida))}`).join(', ')}`);
    },
  };
}
