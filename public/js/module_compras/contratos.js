import { esc } from './ordenesCompraUi.js';
import { http, formatDate, formatNumber, openOverlay, closeOverlay, showToast } from '../utils.js';

const cantidadValida = (n, minimo = 0) => Number.isInteger(n) && n >= minimo && n <= 2147483647;
const cantidadExtra = p => Number.isSafeInteger(p.cantidad_pedir)
  ? Math.max(0, p.cantidad_pedir - Number(p.cantidad_pendiente || 0)) : 0;
const textoExtra = p => {
  const extra = cantidadExtra(p);
  return extra ? `+${formatNumber(extra)} ${extra === 1 ? 'extra' : 'extras'}` : '';
};
const categoria = (p) => {
  const name = String(p.categoria ?? '').trim().toLowerCase();
  if (['cuadro', 'cuadros'].includes(name)) return 'Cuadros';
  if (['anuario', 'anuarios', 'book', 'books'].includes(name)) return 'Book';
  return p.categoria || 'Sin categoría';
};
// Borrador de esta pestaña: sobrevive a la navegación SPA, sin persistir compras.
const contratosBorrador = new Map();
let observadorEncabezadoCompras = null;

export async function init() {
  const el = (id) => document.getElementById(id);
  const form = el('contratoForm');
  const input = el('colegioBusqueda');
  const resultados = el('colegioResultados');
  const estadoBusqueda = el('colegioBusquedaEstado');
  const reintentar = el('colegioReintentar');
  const agregarColegio=el('colegioAgregar'),cancelarColegio=el('colegioCancelar'),buscadorPanel=el('colegioBuscadorPanel');
  const accionesColegio=el('colegioAcciones'),accionesGrupoColegio=el('colegioAccionesGrupo');
  const expandirTodos=el('colegiosExpandirTodos'),colapsarTodos=el('colegiosColapsarTodos');
  observadorEncabezadoCompras?.disconnect();
  const encabezadoCompras=el('ordenesCompraHeader'),sentinelaEncabezado=el('ordenesCompraHeaderSentinel');
  if (encabezadoCompras && sentinelaEncabezado && 'IntersectionObserver' in window) {
    const altoTopbar=document.querySelector('.topbar')?.getBoundingClientRect().height || 0;
    const observer=new IntersectionObserver(([entrada])=>{
      if (!encabezadoCompras.isConnected) { observer.disconnect(); return; }
      encabezadoCompras.classList.toggle('is-compact',!entrada.isIntersecting);
    },{rootMargin:`-${altoTopbar}px 0px 0px 0px`,threshold:0});
    observadorEncabezadoCompras=observer;
    observer.observe(sentinelaEncabezado);
  }
  const cancelarColegioTexto=el('colegioCancelarTexto');
  const agregarSeleccionados=el('colegioAgregarSeleccionados');
  const contadorSeleccion=el('colegioSeleccionContador');
  let buscadorDesplegado=false;
  let scrollYBuscador=0;
  let listado = [];
  let cargandoListado = false;
  let busquedaAbierta = false;
  const seleccionTemporal = new Set();
  let procesandoSeleccion = false;
  const estado = el('contratoEstado');
  const colegios = el('contratoColegios');
  const resumen = el('compraResumen');
  const revision = el('compraRevision');
  const avisoAdicional = el('compraAdicionalAviso');
  const confirmar = el('compraConfirmar');
  const preparar = el('compraPreparar');
  const editor = el('ordenEditor');
  let proveedores = [];
  const contratos = contratosBorrador;
  let pending = false;
  let token = null;
  let bloqueado = false;
  let guardado = false;
  let resumenValido = false;

  function preguntarOrdenAdicional() {
    return new Promise(resolve => {
      const cancelar = el('compraAdicionalCancelar');
      const continuar = el('compraAdicionalContinuar');
      const cerrar = aceptado => {
        cancelar.removeEventListener('click', alCancelar);
        continuar.removeEventListener('click', alContinuar);
        avisoAdicional.removeEventListener('click', alFondo);
        avisoAdicional.removeEventListener('keydown', alTeclado);
        closeOverlay('compraAdicionalAviso');
        avisoAdicional.hidden = true;
        resolve(aceptado);
      };
      const alCancelar = () => cerrar(false);
      const alContinuar = () => cerrar(true);
      const alFondo = event => { if (event.target === avisoAdicional) cerrar(false); };
      const alTeclado = event => { if (event.key === 'Escape') { event.preventDefault(); cerrar(false); } };
      cancelar.addEventListener('click', alCancelar);
      continuar.addEventListener('click', alContinuar);
      avisoAdicional.addEventListener('click', alFondo);
      avisoAdicional.addEventListener('keydown', alTeclado);
      avisoAdicional.hidden = false;
      openOverlay('compraAdicionalAviso');
    });
  }

  const proveedoresPara = p => proveedores.filter(v => Number(v.id_proveedor) === Number(p.id_proveedor));
  const proveedorPara = p => proveedoresPara(p).find(v => v.id_proveedor === p.id_proveedor) ?? (proveedoresPara(p).length === 1 ? proveedoresPara(p)[0] : null);
  function ajustarProveedores() {
    for (const c of contratos.values()) c.productos.forEach(p => {
      p.cantidad_minima_pedir ??= c.pedido_registrado ? 0 : p.cantidad_pendiente;
      p.id_proveedor = proveedorPara(p)?.id_proveedor ?? null;
    });
  }

  function setBloqueado(value) {
    bloqueado = value;
    actualizarBuscador();
    form.querySelectorAll('input, button').forEach((n) => { n.disabled = value || !proveedores.length || cargandoListado; });
    colegios.querySelectorAll('input, select, button').forEach((n) => { n.disabled = value; });
    ajustarProveedores();
    preparar.disabled = value || pending || !resumenValido;
    if (!value) filtrarColegios();
  }

  function renderOrdenes(ordenes) {
    const colegiosIncluidos = new Set();
    const unidadesTexto = n => `${formatNumber(n)} ${n === 1 ? 'unidad' : 'unidades'}`;
    const proveedoresRevision = ordenes.map(o => {
      const colegiosProveedor = new Map();
      for (const p of o.productos) for (const d of p.distribuciones) {
        colegiosIncluidos.add(d.id_contrato);
        if (!colegiosProveedor.has(d.id_contrato)) colegiosProveedor.set(d.id_contrato, { nombre: d.colegio, productos: [] });
        colegiosProveedor.get(d.id_contrato).productos.push({ modelo: p.modelo, cantidad: d.cantidad });
      }
      return { ...o, colegios: [...colegiosProveedor.values()], total: o.productos.reduce((s,p) => s + p.cantidad, 0) };
    });
    const total = proveedoresRevision.reduce((s,p) => s + p.total, 0);
    const anteriores = [...contratos.values()].filter(c => c.pedido_registrado);
    const referenciaPrevia = anteriores.length ? `<aside class="revision-ordenes-previas" aria-label="Referencia de órdenes anteriores"><strong>Órdenes anteriores (solo referencia)</strong>${anteriores.map(c => {
      const cantidad = Number.isSafeInteger(c.cantidad_comprada_total) ? c.cantidad_comprada_total : c.productos.reduce((s, p) => s + Number(p.cantidad_comprada || 0), 0);
      return `<p>${esc(c.colegio)}: ${unidadesTexto(cantidad)}. Las órdenes anteriores no se modificarán.</p>`;
    }).join('')}</aside>` : '';
    return `${referenciaPrevia}<p class="revision-resumen-linea">${colegiosIncluidos.size} ${colegiosIncluidos.size === 1 ? 'colegio' : 'colegios'} · ${proveedoresRevision.length} ${proveedoresRevision.length === 1 ? 'proveedor' : 'proveedores'} · ${unidadesTexto(total)}</p>
    <div class="revision-proveedores">${proveedoresRevision.map(o => `<details class="revision-proveedor">
      <summary class="revision-proveedor-header"><span class="revision-proveedor-nombre">${esc(o.razon_social)}</span><strong class="revision-proveedor-total">${unidadesTexto(o.total)}</strong><small>Ver detalle</small></summary>
      ${o.colegios.map(c => `<section class="revision-colegio"><h4>${esc(c.nombre)}</h4>
        <table class="table-custom revision-tabla"><thead><tr><th scope="col">Modelo</th><th scope="col">Cantidad</th></tr></thead>
        <tbody>${c.productos.map(p => `<tr><td>${esc(p.modelo)}</td><td>${formatNumber(p.cantidad)}</td></tr>`).join('')}</tbody></table>
      </section>`).join('')}
    </details>`).join('')}</div>`;
  }

  function actualizarResumen() {
    ajustarProveedores();
    token = null;
    revision.hidden = true;
    const productos = [...contratos.values()].flatMap(c => c.productos);
    el('pedidoIndicadorColegios').textContent=formatNumber(contratos.size);
    el('pedidoIndicadorProveedores').textContent=formatNumber(new Set(productos
      .filter(p=>p.cantidad_pedir>0&&proveedores.some(v=>v.id_proveedor===p.id_proveedor))
      .map(p=>p.id_proveedor)).size);
    el('pedidoIndicadorUnidades').textContent=formatNumber(productos.reduce((s,p)=>s+(Number.isInteger(p.cantidad_pedir)&&p.cantidad_pedir>=0&&p.cantidad_pedir<=2147483647?p.cantidad_pedir:0),0));
    const pedidos = new Map();
    let unidades = 0;
    for (const p of productos) {
      if (!cantidadValida(p.cantidad_pedir, p.cantidad_minima_pedir)) continue;
      unidades += p.cantidad_pedir;
      const proveedor = proveedores.find(v => v.id_proveedor === p.id_proveedor);
      if (!proveedor) continue;
      const pedido = pedidos.get(proveedor.id_proveedor) || { nombre: proveedor.razon_social, cantidad: 0 };
      pedido.cantidad += p.cantidad_pedir;
      pedidos.set(proveedor.id_proveedor, pedido);
    }
    const asignados = productos.filter(p => p.cantidad_pedir>0&&proveedores.some(v => v.id_proveedor === p.id_proveedor)).length;
    el('compraAccionResumen').textContent = `${contratos.size} ${contratos.size === 1 ? 'colegio' : 'colegios'} · ${asignados} de ${productos.length} modelos asignados · ${formatNumber(unidades)} ${unidades === 1 ? 'unidad' : 'unidades'} a pedir`;
    const asignadas = [...pedidos.values()].reduce((s,p) => s + p.cantidad, 0);
    el('compraPedidosProveedor').innerHTML = [...pedidos.values()].map(p => `<div><dt>${esc(p.nombre)}</dt><dd>${formatNumber(p.cantidad)} ${p.cantidad === 1 ? 'unidad' : 'unidades'}</dd></div>`).join('');
    const invalidos = productos.filter((p) => (p.cantidad_pedir>0&&!p.id_proveedor) || !cantidadValida(p.cantidad_pedir, p.cantidad_minima_pedir)).length;
    resumenValido = productos.length > 0 && unidades>0 && invalidos === 0 && asignadas === unidades;
    resumen.hidden = !resumenValido;
    if (resumenValido) el('compraAccionResumen').textContent = `Total a solicitar: ${formatNumber(unidades)} ${unidades === 1 ? 'unidad' : 'unidades'}`;
    el('compraValidacionTexto').textContent = invalidos
      ? `${invalidos} ${invalidos === 1 ? 'modelo requiere' : 'modelos requieren'} proveedor o una cantidad válida. Las cantidades inválidas no se suman.`
      : resumenValido ? 'Pedido completo. Listo para preparar las órdenes.' : unidades===0 ? 'Indica las cantidades que deseas solicitar.' : 'Revisa la asignación de unidades antes de preparar las órdenes.';
    el('compraValidacionIcono').hidden = !resumenValido;
    el('compraValidacion').classList.toggle('is-complete', resumenValido);
    preparar.disabled = bloqueado || pending || !resumenValido;
  }

  function actualizarTotal(c, card) {
    const valido=c.productos.every((p) => cantidadValida(p.cantidad_pedir, p.cantidad_minima_pedir));
    const subtotal=valido?formatNumber(c.productos.reduce((s, p) => s + p.cantidad_pedir, 0)):null;
    card.querySelector('[data-total]').textContent = valido ? `Subtotal solicitado: ${subtotal} ${c.productos.reduce((s,p)=>s+p.cantidad_pedir,0)===1?'unidad':'unidades'}` : 'Revisa las cantidades';
    card.querySelector('[data-total-header]').textContent = valido ? `${subtotal} ${c.productos.reduce((s,p)=>s+p.cantidad_pedir,0)===1?'unidad':'unidades'} a solicitar` : 'Cantidades por revisar';
  }

  function actualizarAccionesColegio() {
    const tarjetas=[...colegios.querySelectorAll('[data-contrato]')];
    accionesColegio.hidden=bloqueado||!proveedores.length;
    accionesGrupoColegio.hidden=tarjetas.length===0;
    const expandida=tarjetas.some(card=>!card.querySelector('[data-colegio-detalle]').hidden);
    const colapsada=tarjetas.some(card=>card.querySelector('[data-colegio-detalle]').hidden);
    expandirTodos.disabled=!colapsada||bloqueado;
    colapsarTodos.disabled=!expandida||bloqueado;
  }

  function actualizarBuscador() {
    colegios.parentElement.hidden = contratos.size === 0;
    input.placeholder = contratos.size ? 'Buscar otro colegio...' : 'Buscar colegio por nombre...';
    agregarColegio.hidden=bloqueado||!proveedores.length;
    agregarColegio.disabled=pending||bloqueado||!proveedores.length;
    agregarColegio.setAttribute('aria-expanded',String(buscadorDesplegado));
    actualizarAccionesColegio();
  }
  function abrirBuscador() {
    if (pending || bloqueado || !proveedores.length || buscadorDesplegado) return;
    scrollYBuscador=window.scrollY;
    buscadorDesplegado=true;
    input.value='';
    buscadorPanel.hidden=false;
    document.body.classList.add('colegio-busqueda-abierta');
    openOverlay(buscadorPanel.id);
    agregarColegio.setAttribute('aria-expanded','true');
    busquedaAbierta=true;
    filtrarColegios();
    input.focus({preventScroll:true});
  }
  function cancelarBusqueda() {
    if (!buscadorDesplegado) return;
    buscadorDesplegado=false;
    busquedaAbierta=false;
    seleccionTemporal.clear();
    input.value='';
    resultados.hidden=true;
    resultados.replaceChildren();
    actualizarContadorSeleccion();
    closeOverlay(buscadorPanel.id);
    buscadorPanel.hidden=true;
    document.body.classList.remove('colegio-busqueda-abierta');
    window.scrollTo(0,scrollYBuscador);
    actualizarBuscador();
    agregarColegio.focus({preventScroll:true});
  }
  form.addEventListener('submit',event=>event.preventDefault());
  agregarColegio.addEventListener('click',abrirBuscador);
  cancelarColegio.addEventListener('click',cancelarBusqueda);
  cancelarColegioTexto.addEventListener('click',cancelarBusqueda);
  buscadorPanel.addEventListener('click',event=>{if(!procesandoSeleccion&&event.target===buscadorPanel)cancelarBusqueda();});
  buscadorPanel.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(!procesandoSeleccion)cancelarBusqueda();return;}
    if(event.key!=='Tab')return;
    const elementos=[...buscadorPanel.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
      .filter(n=>!n.closest('[hidden]')&&n.getClientRects().length);
    if(!elementos.length)return;
    const primero=elementos[0],ultimo=elementos.at(-1);
    if(event.shiftKey&&document.activeElement===primero){event.preventDefault();ultimo.focus();}
    else if(!event.shiftKey&&document.activeElement===ultimo){event.preventDefault();primero.focus();}
  });
  // Foto oficial del catálogo local: imagen_url llega del backend (completarModelos, por id_modelo
  // = id_modelo_compras de Contratos). Sin foto, o si no carga, se muestra un recuadro neutro.
  const fotoVacia = modelo => `<span class="compra-modelo-foto sin-foto" role="img" aria-label="Sin imagen de ${esc(modelo)}"><i class="bi bi-image" aria-hidden="true"></i></span>`;
  const fotoModelo = p => p.imagen_url
    ? `<span class="compra-modelo-foto"><img src="${esc(p.imagen_url)}" alt="${esc(p.modelo)}" loading="lazy" decoding="async" data-foto-modelo="${esc(p.modelo)}"></span>`
    : fotoVacia(p.modelo);
  const celdaModelo = p => `<div class="compra-modelo">${fotoModelo(p)}<div class="compra-modelo-texto"><strong>${esc(p.modelo)}</strong><span>ID: ${esc(p.id_modelo)}</span></div></div>`;
  const celdaProveedor = proveedor => proveedor
    ? `<span class="compra-proveedor"><span class="proveedor-icono" aria-hidden="true"><i class="bi bi-shop"></i></span><span data-proveedor>${esc(proveedor.razon_social)}</span></span>`
    : '<span class="cell-secondary">Sin proveedor activo asignado al diseño</span>';
  // Una foto que no carga se reemplaza por el recuadro neutro (el evento error no burbujea: captura).
  colegios.addEventListener('error', event => {
    const foto = event.target;
    if (foto.tagName === 'IMG' && foto.dataset.fotoModelo !== undefined) foto.parentElement.outerHTML = fotoVacia(foto.dataset.fotoModelo);
  }, true);
  function renderColegio(c) {
    const card = document.createElement('section');
    card.className = 'card-panel colegio-card';
    card.id = `colegio-${c.id_contrato}`;
    card.dataset.contrato = c.id_contrato;
    const detalleId=`colegio-detalle-${c.id_contrato}`;
    const expandida=c.colapsado!==true;
    card.innerHTML = `<div class="panel-header colegio-header"><div class="colegio-header-identidad"><span class="colegio-icono" aria-hidden="true"><i class="bi bi-clipboard-check"></i></span><div class="colegio-header-texto"><h2 class="panel-title">${esc(c.colegio)}</h2><p><span>${c.productos.length} ${c.productos.length===1?'modelo':'modelos'}</span><span aria-hidden="true"> · </span><span data-total-header></span>${c.orden_adicional ? '<span> · Nueva orden adicional</span>' : ''}</p></div></div>
      <div class="colegio-header-acciones"><button type="button" class="btn-cancel colegio-toggle" data-toggle-colegio aria-expanded="${expandida}" aria-controls="${detalleId}" aria-label="${expandida?'Contraer':'Expandir'} modelos de ${esc(c.colegio)}"><i class="bi ${expandida?'bi-chevron-up':'bi-chevron-down'}" aria-hidden="true"></i><span class="colegio-toggle-label">${expandida?'Contraer':'Expandir'}</span></button><button type="button" class="btn-action btn-action-delete" data-quitar aria-label="Quitar ${esc(c.colegio)}"><i class="bi bi-trash" aria-hidden="true"></i> Quitar colegio</button></div></div>
      <div class="colegio-detalle" id="${detalleId}" data-colegio-detalle ${expandida?'':'hidden'}><div class="table-scroll"><table class="table-custom compra-table"><thead><tr><th scope="col">Modelo</th><th scope="col">Cantidad</th><th scope="col">Proveedor</th></tr></thead><tbody>
      ${c.productos.map((producto,index) => {const p={...producto,index};const proveedor=proveedorPara(p);return `<tr><td>${celdaModelo(p)}</td><td><div class="compra-cantidad-control"><button type="button" data-cantidad-step="-1" data-index="${p.index}" aria-label="Reducir cantidad: ${esc(p.modelo)}">−</button><input type="number" class="input-custom" data-cantidad="${p.index}" value="${p.cantidad_pedir}" min="${p.cantidad_minima_pedir}" max="2147483647" step="1" aria-label="Cantidad: ${esc(p.modelo)}" aria-describedby="extra-${c.id_contrato}-${p.index}"><button type="button" data-cantidad-step="1" data-index="${p.index}" aria-label="Aumentar cantidad: ${esc(p.modelo)}">+</button></div><span class="cell-secondary compra-extra" id="extra-${c.id_contrato}-${p.index}" data-extra="${p.index}">${textoExtra(p)}</span></td><td>${celdaProveedor(proveedor)}</td></tr>`;}).join('')}
      </tbody></table></div>
      <div class="table-footer compra-totals"><span data-total></span></div></div>`;
    colegios.append(card);
    actualizarTotal(c, card);
    actualizarAccionesColegio();
    return card;
  }

  const normalizar = texto => String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const fecha = valor => valor ? formatDate(valor) || valor : 'Sin fecha registrada';
  function filtrarColegios() {
    if (cargandoListado || !reintentar.hidden) return;
    const texto = normalizar(input.value);
    if (!busquedaAbierta) {
      resultados.hidden = true; resultados.replaceChildren();
      estadoBusqueda.textContent = listado.length ? '' : 'No hay contratos escolares en proceso con colegio registrado.';
      return;
    }
    resultados.hidden = false;
    const idBuscado=texto.replace(/^contrato\s*#?\s*/, '');
    const coincidencias = listado.filter(c => !texto || normalizar(c.colegio).includes(texto) || String(c.id_contrato).includes(idBuscado));
    estadoBusqueda.textContent = !listado.length ? 'No hay contratos escolares en proceso con colegio registrado.'
      : !coincidencias.length ? 'No se encontraron colegios' : `${coincidencias.length} contratos encontrados. Selecciona sus tarjetas para agregarlos.`;
    resultados.innerHTML = coincidencias.map(c => {
      const id=Number(c.id_contrato), seleccionado=seleccionTemporal.has(id), agregado=contratos.has(id);
      return `<li><button type="button" class="colegio-resultado${c.pedido_registrado ? ' colegio-pedido-registrado' : ''}${seleccionado ? ' is-selected' : ''}" data-colegio="${id}" aria-pressed="${seleccionado}" ${c.modelos_disponibles === false || agregado || pending || procesandoSeleccion || bloqueado || !proveedores.length ? 'disabled' : ''}><span class="colegio-resultado-check" aria-hidden="true"><i class="bi bi-check-lg"></i></span><strong>${esc(c.colegio)}</strong><span>Contrato #${id} · Entrega: ${esc(fecha(c.fecha_entrega))}</span><span class="colegio-orden-estado ${c.pedido_registrado ? 'con-orden' : 'sin-orden'}">${c.pedido_registrado ? 'Con orden' : 'Sin orden'}${agregado ? ' · Agregado al pedido actual' : ''}</span>${c.modelos_disponibles === false ? `<span class="colegio-sin-modelos">${esc(c.aviso_modelos || 'Sin modelos disponibles')}</span>` : ''}</button></li>`;
    }).join('');
    actualizarContadorSeleccion();
  }
  function actualizarContadorSeleccion(){
    const cantidad=seleccionTemporal.size;
    agregarSeleccionados.textContent=`Agregar seleccionados (${cantidad})`;
    agregarSeleccionados.disabled=!cantidad||pending||procesandoSeleccion||bloqueado||!proveedores.length;
    contadorSeleccion.textContent=`${cantidad} ${cantidad===1?'seleccionado':'seleccionados'}`;
  }
  async function cargarColegios() {
    if (cargandoListado) return;
    cargandoListado = true; input.disabled = true; reintentar.hidden = true;
    estadoBusqueda.textContent = 'Cargando colegios…'; resultados.replaceChildren();
    try {
      const { data } = await http('/api/contratos/colegios');
      if (!form.isConnected) return;
      if (!Array.isArray(data)) throw new Error('El listado de colegios no es válido.');
      listado = data;
      cargandoListado = false; filtrarColegios();
    } catch (error) {
      if (form.isConnected) { estadoBusqueda.textContent = error.message; reintentar.hidden = false; showToast(error.message,'error'); }
    } finally { cargandoListado = false; input.disabled = bloqueado || pending || !proveedores.length; }
  }
  input.addEventListener('input', () => { busquedaAbierta = true; filtrarColegios(); });
  input.addEventListener('focus', () => { if(buscadorDesplegado){busquedaAbierta = true; filtrarColegios();} });
  function cerrarBusqueda() { busquedaAbierta = false; resultados.hidden = true; }
  form.addEventListener('submit', event => event.preventDefault());
  reintentar.addEventListener('click', cargarColegios);
  async function agregarContrato(id, {mantenerModal=false, silencioso=false}={}) {
    if (pending || bloqueado || !proveedores.length) return;
    if(!Number.isSafeInteger(id)||id<1) {estado.textContent='Contrato no válido.';return {ok:false,message:'Contrato no válido.'};}
    if (contratos.has(id)) { estado.textContent = `El contrato ${id} ya está agregado.`;return {ok:false,message:estado.textContent}; }
    pending = true; preparar.disabled = true; input.disabled = true;
    filtrarColegios(); form.setAttribute('aria-busy', 'true');
    estado.textContent = `Consultando contrato ${id}…`;
    try {
      const { data } = await http(`/api/contratos?id=${id}`);
      if (!form.isConnected) return;
      if (typeof data.colegio !== 'string' || !data.colegio.trim()) { listado=listado.filter(c=>c.id_contrato!==id); throw new Error('El contrato no tiene un colegio registrado.'); }
      if (data.estado_trabajo !== 'en_proceso' || normalizar(data.promocion || '') !== 'promocion') { listado=listado.filter(c=>c.id_contrato!==id); throw new Error('El contrato ya no es un contrato escolar en proceso.'); }
      if (!data.productos.length || data.modelos_disponibles === false) {
        listado=listado.map(c=>c.id_contrato===id?{...c,modelos_disponibles:false,aviso_modelos:data.aviso_modelos || 'Sin modelos disponibles'}:c);
        throw new Error(data.aviso_modelos || 'Sin modelos disponibles. Completa los modelos en el sistema de contratos.');
      }
      const pedidoRegistrado = data.pedido_registrado === true;
      listado = listado.map(colegio => colegio.id_contrato === id ? { ...colegio, pedido_registrado: pedidoRegistrado } : colegio);
      if (pedidoRegistrado && !(await preguntarOrdenAdicional())) {
        estado.textContent = '';
        return {ok:false,cancelado:true,message:'Se omitió un contrato que ya tenía una orden.'};
      }
      const c = { ...data, pedido_registrado: pedidoRegistrado, orden_adicional: pedidoRegistrado,
        colapsado: false,
        productos: data.productos.map(p => ({ ...p, cantidad_minima_pedir: pedidoRegistrado ? 0 : p.cantidad_pendiente,
          cantidad_pedir: pedidoRegistrado ? 0 : p.cantidad_pendiente,
          id_proveedor: proveedorPara(p)?.id_proveedor ?? null })) };
      renderColegio(c);
      contratos.set(c.id_contrato, c);actualizarResumen(); actualizarBuscador();
      if(!mantenerModal){
        buscadorDesplegado=false;input.value = '';cerrarBusqueda();
        closeOverlay(buscadorPanel.id);buscadorPanel.hidden=true;
        document.body.classList.remove('colegio-busqueda-abierta');
        window.scrollTo(0,scrollYBuscador);agregarColegio.focus({ preventScroll: true });
      }
      estado.textContent = '';
      return {ok:true};
    } catch (error) { if (form.isConnected) { if(error.status===404)listado=listado.filter(c=>c.id_contrato!==id); estado.textContent = error.message; if(!silencioso)showToast(error.message,'error'); }return {ok:false,message:error.message}; }
    finally {
      pending = false; preparar.disabled = bloqueado || !resumenValido; input.disabled = bloqueado||!proveedores.length||procesandoSeleccion;
      form.setAttribute('aria-busy', 'false'); filtrarColegios();
      actualizarBuscador();

    }
  }
  resultados.addEventListener('click', event => {
    const seleccion = event.target.closest('[data-colegio]');
    if (!seleccion || seleccion.disabled || pending || procesandoSeleccion) return;
    const id=Number(seleccion.dataset.colegio);
    if(seleccionTemporal.has(id))seleccionTemporal.delete(id);else seleccionTemporal.add(id);
    filtrarColegios();
    [...resultados.querySelectorAll('[data-colegio]')].find(item=>Number(item.dataset.colegio)===id)?.focus({preventScroll:true});
  });
  agregarSeleccionados.addEventListener('click',async()=>{
    if(procesandoSeleccion||pending||!seleccionTemporal.size)return;
    procesandoSeleccion=true;input.disabled=true;agregarSeleccionados.disabled=true;cancelarColegio.disabled=true;cancelarColegioTexto.disabled=true;
    form.setAttribute('aria-busy','true');
    const ids=[...seleccionTemporal],agregados=[],fallidos=[],omitidos=[];
    for(const id of ids){
      const resultado=await agregarContrato(id,{mantenerModal:true,silencioso:true});
      if(resultado?.ok){seleccionTemporal.delete(id);agregados.push(id);}
      else if(resultado?.cancelado)omitidos.push(id);
      else fallidos.push({id,message:resultado?.message||'No se pudo cargar el contrato.'});
    }
    procesandoSeleccion=false;form.setAttribute('aria-busy','false');input.disabled=bloqueado||!proveedores.length||cargandoListado;cancelarColegio.disabled=false;cancelarColegioTexto.disabled=false;
    filtrarColegios();
    if(fallidos.length||omitidos.length){
      const resumenFallos=fallidos.map(x=>`#${x.id}: ${x.message}`).join(' · ');
      const resumenOmitidos=omitidos.map(id=>`#${id}`).join(', ');
      const partes=[`Agregados: ${agregados.length}.`];
      if(fallidos.length)partes.push(`No se cargaron y siguen seleccionados: ${resumenFallos}.`);
      if(omitidos.length)partes.push(`Omitidos tras cancelar la confirmación: ${resumenOmitidos}.`);
      estadoBusqueda.textContent=partes.join(' ');
      if(fallidos.length)showToast(`${agregados.length} agregados; ${fallidos.length} no se pudieron cargar. Puedes reintentar los seleccionados.`,'error');
      else showToast(agregados.length?`${agregados.length} agregados; ${omitidos.length} omitidos.`:'No se agregó ningún contrato. La selección sigue disponible.','info');
      actualizarContadorSeleccion();
      return;
    }
    cancelarBusqueda();
    if(agregados.length)showToast(`${agregados.length} ${agregados.length===1?'colegio agregado':'colegios agregados'} al pedido.`,'success');
  });

  colegios.addEventListener('click', (event) => {
    const toggle=event.target.closest('[data-toggle-colegio]');
    if(toggle){
      const card=toggle.closest('[data-contrato]');
      const detalle=card.querySelector('[data-colegio-detalle]');
      const expandir=detalle.hidden;
      detalle.hidden=!expandir;
      const contrato=contratos.get(Number(card.dataset.contrato));
      if(contrato)contrato.colapsado=!expandir;
      toggle.setAttribute('aria-expanded',String(expandir));
      toggle.setAttribute('aria-label',`${expandir?'Contraer':'Expandir'} modelos de ${card.querySelector('h2').textContent}`);
      toggle.querySelector('.colegio-toggle-label').textContent=expandir?'Contraer':'Expandir';
      toggle.querySelector('i').className=`bi ${expandir?'bi-chevron-up':'bi-chevron-down'}`;
      actualizarAccionesColegio();
      return;
    }
    const paso=event.target.closest('[data-cantidad-step]');
    if(paso){
      if(bloqueado||paso.disabled)return;
      const control=paso.closest('[data-contrato]').querySelector(`[data-cantidad="${paso.dataset.index}"]`);
      if(paso.dataset.cantidadStep==='1')control.stepUp();else control.stepDown();
      control.dispatchEvent(new Event('input',{bubbles:true}));
      return;
    }
    const quitar = event.target.closest('[data-quitar]');
    if (!quitar || bloqueado) return;
    const card = quitar.closest('[data-contrato]');
    contratos.delete(Number(card.dataset.contrato)); card.remove(); actualizarResumen(); actualizarBuscador(); filtrarColegios(); showToast('Colegio quitado del pedido','info');
  });
  function cambiarExpansionColegios(expandir){
    colegios.querySelectorAll('[data-contrato]').forEach(card=>{
      const detalle=card.querySelector('[data-colegio-detalle]');
      detalle.hidden=!expandir;
      const contrato=contratos.get(Number(card.dataset.contrato));
      if(contrato)contrato.colapsado=!expandir;
      const toggle=card.querySelector('[data-toggle-colegio]');
      toggle.setAttribute('aria-expanded',String(expandir));
      toggle.setAttribute('aria-label',`${expandir?'Contraer':'Expandir'} modelos de ${card.querySelector('h2').textContent}`);
      toggle.querySelector('.colegio-toggle-label').textContent=expandir?'Contraer':'Expandir';
      toggle.querySelector('i').className=`bi ${expandir?'bi-chevron-up':'bi-chevron-down'}`;
    });
    actualizarAccionesColegio();
  }
  expandirTodos.addEventListener('click',()=>cambiarExpansionColegios(true));
  colapsarTodos.addEventListener('click',()=>cambiarExpansionColegios(false));
  function cambiar(event) {
    if (bloqueado) return;
    const control = event.target;
    const card = control.closest('[data-contrato]');
    if (!card) return;
    const c = contratos.get(Number(card.dataset.contrato));
    if (control.matches('[data-cantidad]')) {
      const p = c.productos[Number(control.dataset.cantidad)];
      p.cantidad_pedir = control.value === '' ? NaN : Number(control.value);
      const valida = cantidadValida(p.cantidad_pedir, p.cantidad_minima_pedir);
      control.setAttribute('aria-invalid', String(!valida)); control.classList.toggle('is-invalid', !valida);
      card.querySelector(`[data-extra="${control.dataset.cantidad}"]`).textContent = !valida
        ? `Usa un entero entre ${formatNumber(p.cantidad_minima_pedir)} y 2147483647.` : textoExtra(p);
      actualizarTotal(c, card);
    } else return;
    actualizarResumen();
  }
  colegios.addEventListener('input', cambiar); colegios.addEventListener('change', cambiar);

  preparar.addEventListener('click', async () => {
    if (pending || bloqueado) return;
    actualizarResumen();
    const productos = [...contratos.values()].flatMap((c) => c.productos);
    if (!productos.length || productos.some((p) => (p.cantidad_pedir>0&&!p.id_proveedor) || !cantidadValida(p.cantidad_pedir, p.cantidad_minima_pedir)) || productos.every(p=>p.cantidad_pedir===0)) {
      estado.textContent = 'Completa todos los proveedores y cantidades antes de preparar las \u00f3rdenes.'; showToast(estado.textContent,'warning'); return;
    }
    setBloqueado(true); estado.textContent = 'Verificando contratos y proveedores antes de guardar…';
    try {
      const payload = [...contratos.values()].map((c) => ({ id_contrato: c.id_contrato, productos: c.productos.map((p) => ({ id_modelo: p.id_modelo, cantidad: p.cantidad_pedir, id_proveedor: p.id_proveedor })) }));
      const { data } = await http('/api/compras-masivas/revisar', 'POST', { contratos: payload });
      if (!form.isConnected) return;
      token = data.token;
      el('compraRevisionContenido').innerHTML = renderOrdenes(data.ordenes);
      editor.inert = true;
      el('compraRevisionEstado').textContent = '';
      revision.hidden = false; openOverlay('compraRevision'); estado.textContent = '';
    } catch (error) { if (form.isConnected) { estado.textContent = error.message; showToast(error.message,'error'); setBloqueado(false); } }
  });
  el('compraEditar').addEventListener('click', () => {
    token = null; editor.inert = false; setBloqueado(false); closeOverlay('compraRevision'); revision.hidden = true;
    el('contratos-title').textContent = 'Órdenes de compra';
    el('ordenPaso').textContent = 'Selecciona colegios; cada modelo ya tiene su proveedor asignado';
    estado.textContent = 'Puedes continuar editando los colegios y modelos seleccionados.';
    preparar.focus();
  });
  revision.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!pending) el('compraEditar').click(); }
    if (event.key === 'Tab') {
      const controles = [...revision.querySelectorAll('button:not(:disabled), summary')];
      const primero = controles[0], ultimo = controles.at(-1);
      if (event.shiftKey && document.activeElement === primero) { event.preventDefault(); ultimo?.focus(); }
      else if (!event.shiftKey && document.activeElement === ultimo) { event.preventDefault(); primero?.focus(); }
    }
  });
  revision.addEventListener('click', event => { if (event.target === revision && !pending) el('compraEditar').click(); });
  confirmar.addEventListener('click', async () => {
    if (!token || pending || guardado) return;
    pending = true; confirmar.disabled = true; el('compraEditar').disabled = true;
    estado.textContent = 'Guardando órdenes…';
    el('compraRevisionEstado').textContent = 'Guardando pedidos…';
    try {
      const { data } = await http('/api/compras-masivas/confirmar', 'POST', { token });
      if (!form.isConnected) return;
      guardado=true;closeOverlay('compraRevision');revision.hidden=true;editor.inert=false;
      const cantidad=data.ordenes.length;
      const guardados=new Set(contratos.keys());
      listado=listado.map(c=>guardados.has(c.id_contrato)?{...c,pedido_registrado:true}:c);
      nuevoPedido();
      showToast(cantidad+' '+(cantidad===1?'pedido guardado':'pedidos guardados'),'success');
    } catch (error) { if (form.isConnected) { estado.textContent = error.status===409&&error.message.includes('ya tiene un pedido registrado')?error.message:`${error.message} Puedes reintentar con esta misma revisión.`; el('compraRevisionEstado').textContent = estado.textContent; showToast(error.message,'error'); if(error.status===409)void cargarColegios(); } }
    finally { pending = false; confirmar.disabled = guardado; if (form.isConnected) {el('compraEditar').disabled = guardado;actualizarBuscador();} }
  });
  function nuevoPedido() {
    contratos.clear(); buscadorDesplegado=false;colegios.replaceChildren(); actualizarBuscador(); guardado = false; token = null;
    confirmar.disabled = false; el('compraEditar').disabled = false;
    actualizarResumen(); setBloqueado(false); editor.hidden = false; input.value = ''; filtrarColegios();
    el('contratos-title').textContent = 'Órdenes de compra';
    el('ordenPaso').textContent = 'Selecciona colegios; cada modelo ya tiene su proveedor asignado';
    cerrarBusqueda();
    estado.textContent = ''; input.focus();
  }
  if(!contratos.size)actualizarResumen();
  void cargarColegios();
  try {
    const { data } = await http('/api/proveedores');
    if (!form.isConnected) return;
    proveedores = data;
    for(const c of contratos.values())renderColegio(c);
    ajustarProveedores();
    colegios.querySelectorAll('[data-cantidad]').forEach(control=>cambiar({target:control}));
    actualizarResumen();actualizarBuscador();filtrarColegios();
    input.disabled=bloqueado||pending||cargandoListado;
    estado.textContent = proveedores.length ? '' : 'No hay proveedores activos en MySQL. Activa un proveedor antes de comenzar.';
    const params=new URLSearchParams(location.hash.split('?')[1]||'');
    const destino=params.get('contrato');
    if(destino!==null){
      if(!/^[1-9]\d*$/.test(destino))estado.textContent='Contrato no válido.';
      else await agregarContrato(Number(destino));
    }
  } catch (error) { if (form.isConnected) { estado.textContent = error.message; showToast(error.message,'error'); } }
}
