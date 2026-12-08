import { clearErrors, formatNumber, setError } from '../utils.js';
import { normalizarCajas, totalizarCajas } from '../shared/cajasCalculos.js';

// Editor de cajas físicas para Recepciones (modo 'recepcion'), Reposiciones (modo 'reposicion')
// y Embalaje (modo 'despacho': cajas CD- con uno o varios modelos y solo la cantidad embalada).
// Una caja agrupa uno o varios modelos. En recepción, por modelo se indican las unidades que llegaron
// en la caja y cuántas están dañadas o son de un modelo incorrecto; las conformes se calculan.
// En reposición todas las unidades son conformes y solo se indica la cantidad.
// Los códigos CR-/CD- los asigna el servidor al guardar: aquí las cajas solo se numeran 1..n.
//
// createCajasEditor(contenedor, { modo, onChange, unaSola, textoVacio, titulo }) →
//   setModelos([{ clave, nombre, detalle, maximo }])  modelos disponibles y su máximo (pendiente)
//   unaCajaPorModelo(Map clave→cantidad)            «Recibir todo»: una caja por modelo
//   limpiar(), totales() → Map(clave → totales), cantidadCajas()
//   validar() → { ok, mensaje }                      mismas reglas que el servidor + máximos
//   (además, cada cantidad se valida al escribirla: mensaje junto al campo y tope en el saldo del modelo)
//   payload() → cajas para la API
//   cargar([{ observaciones, contenidos: [{ id_modelo, cantidad }] }])  cajas existentes (edición)
// unaSola: edita una única caja (sin agregar, duplicar ni quitar cajas).

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const numero = value => (/^\d+$/.test(String(value).trim()) ? Number(value) : 0);
let secuenciaEditor = 0;

export function createCajasEditor(contenedor, {
  modo = 'recepcion', onChange = () => {}, unaSola = false,
  textoVacio = 'Aún no hay cajas. Agrega una caja por cada caja física recibida.', titulo = numeroCaja => `Caja ${numeroCaja}`,
} = {}) {
  const conClasificacion = modo === 'recepcion';
  const idEditor = `cajasEditor${++secuenciaEditor}`;
  let modelos = [];
  let cajas = [];

  const contenidoVacio = (clave = '') => ({ clave: String(clave), recibida: '', danada: '', incorrecta: '' });
  const nombreModelo = clave => modelos.find(m => String(m.clave) === String(clave))?.nombre || 'Modelo';

  function payload() {
    return cajas.map(caja => ({
      observaciones: caja.observaciones.trim() || null,
      contenidos: caja.contenidos.map(c => (conClasificacion
        ? { id_orden_detalle: Number(c.clave), cantidad_recibida: numero(c.recibida), cantidad_danada: numero(c.danada), cantidad_incorrecta: numero(c.incorrecta) }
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
    try { normalizadas = normalizarCajas(payload(), modo); } catch (error) { return { ok: false, mensaje: error.message }; }
    for (const [clave, total] of totalizarCajas(normalizadas)) {
      const modelo = modelos.find(m => Number(m.clave) === clave);
      if (!modelo) return { ok: false, mensaje: 'Una caja contiene un modelo que no está disponible.' };
      if (total.cantidad_recibida > modelo.maximo) {
        return { ok: false, mensaje: `Las cajas tienen ${formatNumber(total.cantidad_recibida)} unidades de «${modelo.nombre}», pero solo quedan ${formatNumber(modelo.maximo)}.` };
      }
    }
    return { ok: true, mensaje: '' };
  }

  const opciones = seleccionada => `<option value="">Elige un modelo</option>${modelos.map(m => `<option value="${esc(m.clave)}" ${String(m.clave) === String(seleccionada) ? 'selected' : ''}>${esc(m.nombre)}${m.detalle ? ` · ${esc(m.detalle)}` : ''}</option>`).join('')}`;

  function filaHtml(c, i, j) {
    const id = `${idEditor}-${i}-${j}`;
    const campo = (nombre, etiqueta, valor) => `<td data-label="${etiqueta}"><input class="input-custom caja-editor-numero" id="${id}-${nombre}" type="number" min="0" step="1" inputmode="numeric" value="${esc(valor)}" data-caja-campo="${nombre}" aria-label="${etiqueta} · caja ${i + 1}"><small class="field-error" id="err-${id}-${nombre}" role="alert"></small></td>`;
    const recibida = numero(c.recibida), conforme = Math.max(0, recibida - numero(c.danada) - numero(c.incorrecta));
    return `<tr data-caja-fila="${j}">
      <td data-label="Modelo"><select class="input-custom" id="${id}-modelo" data-caja-campo="clave" aria-label="Modelo · caja ${i + 1}">${opciones(c.clave)}</select></td>
      ${campo('recibida', conClasificacion ? 'Llegaron' : 'Unidades', c.recibida)}
      ${conClasificacion ? `${campo('danada', 'Dañadas', c.danada)}${campo('incorrecta', 'Modelo incorrecto', c.incorrecta)}
      <td data-label="Conformes" class="num"><strong data-caja-conformes>${formatNumber(conforme)}</strong></td>` : ''}
      <td class="caja-editor-quitar-fila"><button class="btn-icon-outline" type="button" data-caja-quitar-modelo aria-label="Quitar modelo de la caja ${i + 1}" ${cajas[i].contenidos.length === 1 ? 'disabled' : ''}><i class="bi bi-x-lg" aria-hidden="true"></i></button></td></tr>`;
  }

  function cajaHtml(caja, i) {
    const unidades = caja.contenidos.reduce((s, c) => s + numero(c.recibida), 0);
    return `<article class="caja-editor-caja" data-caja="${i}" aria-labelledby="${idEditor}-titulo-${i}">
      <header><h4 id="${idEditor}-titulo-${i}"><i class="bi bi-box-seam" aria-hidden="true"></i> ${esc(titulo(i + 1))}</h4><span class="cell-secondary" data-caja-unidades>${formatNumber(unidades)} ${unidades === 1 ? 'unidad' : 'unidades'}</span>
        ${unaSola ? '' : '<div class="caja-editor-acciones"><button class="btn-secondary-action" type="button" data-caja-duplicar>Duplicar</button><button class="btn-cancel" type="button" data-caja-quitar>Quitar caja</button></div>'}</header>
      <div class="table-scroll"><table class="recepciones-tabla caja-editor-tabla"><thead><tr><th>Modelo</th><th>${conClasificacion ? 'Llegaron' : 'Unidades'}</th>${conClasificacion ? '<th>Dañadas</th><th>Modelo incorrecto</th><th>Conformes</th>' : ''}<th><span class="caja-oculto">Quitar</span></th></tr></thead>
      <tbody>${caja.contenidos.map((c, j) => filaHtml(c, i, j)).join('')}</tbody></table></div>
      <div class="caja-editor-pie"><button class="btn-secondary-action" type="button" data-caja-agregar-modelo ${caja.contenidos.length >= modelos.length ? 'disabled' : ''}><i class="bi bi-plus-lg" aria-hidden="true"></i> Agregar modelo</button>
        <label class="caja-editor-observacion"><span class="form-label-custom">Observaciones de la caja (opcional)</span><input class="input-custom" type="text" maxlength="255" value="${esc(caja.observaciones)}" data-caja-observaciones></label></div>
    </article>`;
  }

  // Resumen breve: las cantidades por modelo se muestran en la tabla de modelos del formulario.
  function resumenHtml() {
    const unidades = [...totales().values()].reduce((suma, t) => suma + t.cantidad_recibida, 0);
    return `<p class="caja-editor-total"><strong>${formatNumber(cajas.length)}</strong> ${cajas.length === 1 ? 'caja' : 'cajas'} · <strong>${formatNumber(unidades)}</strong> ${unidades === 1 ? 'unidad' : 'unidades'}</p>`;
  }

  function render() {
    const lista = contenedor.querySelector('[data-cajas-lista]');
    lista.innerHTML = cajas.length ? cajas.map(cajaHtml).join('')
      : `<p class="recepciones-vacio">${esc(textoVacio)}</p>`;
    const agregar = contenedor.querySelector('[data-cajas-agregar]');
    agregar.disabled = !modelos.length || (unaSola && cajas.length > 0);
    agregar.hidden = unaSola && cajas.length > 0;
    actualizarResumen();
  }

  function actualizarResumen() {
    contenedor.querySelector('[data-cajas-resumen]').innerHTML = resumenHtml();
    revisarCantidades();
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
        const texto = String(c[nombre]).trim();
        let mensaje = '';
        if (input.validity?.badInput || (texto !== '' && !/^\d+$/.test(texto))) mensaje = 'Usa una cantidad entera de cero o mayor.';
        else if (nombre === 'recibida' && modelo && total > modelo.maximo) {
          mensaje = `Las cajas suman ${formatNumber(total)} de «${modelo.nombre}»; solo quedan ${formatNumber(modelo.maximo)}.`;
        } else if (nombre === 'danada' && numero(c.danada) + numero(c.incorrecta) > numero(c.recibida)) {
          mensaje = 'Dañadas e incorrectas no pueden superar las que llegaron.';
        }
        if (mensaje) setError(input.id, `err-${input.id}`, mensaje); else clearErrors([input.id]);
      }
    }));
  }

  contenedor.innerHTML = `<div class="caja-editor-lista" data-cajas-lista></div>
    <div class="caja-editor-barra"><button class="btn-secondary-action" type="button" data-cajas-agregar><i class="bi bi-plus-lg" aria-hidden="true"></i> Agregar caja</button></div>
    <div class="caja-editor-resumen-panel" data-cajas-resumen aria-live="polite"></div>`;

  contenedor.addEventListener('click', (event) => {
    if (event.target.closest('[data-cajas-agregar]')) {
      const libre = modelos.find(m => m.maximo > 0) || modelos[0];
      cajas.push({ observaciones: '', contenidos: [contenidoVacio(modelos.length === 1 ? libre?.clave : '')] });
      render();
      contenedor.querySelector(`[data-caja="${cajas.length - 1}"] select`)?.focus();
      return;
    }
    const articulo = event.target.closest('[data-caja]');
    if (!articulo) return;
    const i = Number(articulo.dataset.caja);
    if (event.target.closest('[data-caja-duplicar]')) {
      cajas.splice(i + 1, 0, structuredClone(cajas[i]));
      render();
      contenedor.querySelector(`[data-caja="${i + 1}"] [data-caja-duplicar]`)?.focus();
    } else if (event.target.closest('[data-caja-quitar]')) {
      cajas.splice(i, 1);
      render();
      contenedor.querySelector('[data-cajas-agregar]')?.focus();
    } else if (event.target.closest('[data-caja-agregar-modelo]')) {
      cajas[i].contenidos.push(contenidoVacio());
      render();
      contenedor.querySelector(`[data-caja="${i}"] [data-caja-fila]:last-child select`)?.focus();
    } else if (event.target.closest('[data-caja-quitar-modelo]')) {
      const j = Number(event.target.closest('[data-caja-fila]').dataset.cajaFila);
      if (cajas[i].contenidos.length > 1) cajas[i].contenidos.splice(j, 1);
      render();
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
    const modelo = campo === 'recibida' ? modelos.find(m => String(m.clave) === String(contenido.clave)) : null;
    const disponible = modelo ? Math.max(0, modelo.maximo - ((totales().get(Number(modelo.clave))?.cantidad_recibida || 0) - numero(contenido.recibida))) : null;
    const ajustada = modelo && /^\d+$/.test(event.target.value.trim()) && Number(event.target.value) > disponible;
    if (ajustada) event.target.value = String(disponible);
    contenido[campo] = event.target.value;
    if (conClasificacion) {
      const conformes = numero(contenido.recibida) - numero(contenido.danada) - numero(contenido.incorrecta);
      fila.querySelector('[data-caja-conformes]').textContent = formatNumber(Math.max(0, conformes));
    }
    const unidades = caja.contenidos.reduce((s, c) => s + numero(c.recibida), 0);
    articulo.querySelector('[data-caja-unidades]').textContent = `${formatNumber(unidades)} ${unidades === 1 ? 'unidad' : 'unidades'}`;
    actualizarResumen();
    if (ajustada) {
      setError(event.target.id, `err-${event.target.id}`, `Máximo ${formatNumber(disponible)} en esta caja: quedan ${formatNumber(modelo.maximo)} de «${modelo.nombre}» entre todas las cajas.`);
    }
  });
  contenedor.addEventListener('change', (event) => {
    if (event.target.matches('select[data-caja-campo="clave"]')) render();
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
    validar,
    payload,
    resumenTexto() {
      return cajas.map((caja, i) => `Caja ${i + 1}: ${caja.contenidos.map(c => `${nombreModelo(c.clave)} × ${formatNumber(numero(c.recibida))}`).join(', ')}`);
    },
  };
}
