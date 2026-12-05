import {consolidarOrden} from '../shared/consolidacionProductos.js';
import { http, formatNumber, formatCurrencyPEN, openOverlay, closeOverlay, showToast, setError, clearErrors } from '../utils.js';
import { CAMPOS_COTIZACION, erroresCotizacion, importeNormalizado } from './validacionesCotizacion.js';
import { esc, conectarTarjetas, claseEstado } from './ordenesCompraUi.js';
import { etapaCompra, paymentEligible } from './workflowRules.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { hoyLimaIso, isoAFechaManual } from '../shared/fechaManual.js';
import { createPagination } from '../components/dataTable.js';

export async function init() {
  const root = document.getElementById('ordenesGuardadas');
  const el = id => root.querySelector(`#${id}`);
  const results = el('ordenConsultada');
  // Tamaño fijo en el servidor: sin selector de registros por página.
  const paginacion = createPagination(el('ordenesPaginacion'), { pageSizes: null, unit: ['orden', 'órdenes'], label: 'Páginas de órdenes',
    ids: { info: 'ordenesPagina', previous: 'ordenesAnterior', next: 'ordenesSiguiente' }, onChange: ({ page }) => void cargar(page) });
  const estado = el('solicitudEstado');
  const tabs = [el('tabPendientes'), el('tabRealizados')];
  let tab = 'pendientes';
  let pagina = 1;
  let filtro = '';
  let filtroMostrado = '';
  // El estado de compra se filtra en el servidor junto con la búsqueda (solo en «Órdenes generadas»).
  let estadoFiltro = 'todas';
  let paginas = 1;
  let totalResultados = 0;
  const claveConsulta = () => `${tab}|${filtro}|${tab === 'realizadas' ? estadoFiltro : ''}`;
  let ocupado = false;
  let hayMas = false;
  let revision = null;
  let grupos = [];
  let solicitudesGeneradas = [];
  let solicitudActiva = null;
  // Formulario de cotización: la clave se conserva entre reintentos para no duplicar el registro.
  let claveCotizacion = null;
  let archivoGuardado = false;
  let vistaAbierta = false;
  let consultaVista = 0;
  let versionBusqueda = 0;
  let temporizadorBusqueda;
  let busquedaEnCola = false;
  const seleccionPendientes = new Map();
  const modal = createInventoryModal(root);
  const cuerpoModal = root.querySelector('#inventoryModalBody');
  conectarTarjetas(results, estado);
  conectarTarjetas(cuerpoModal, estado);

  function tabla(productos) {
    return `<div class="table-scroll"><table class="table-custom solicitud-tabla"><thead><tr><th scope="col">Modelo</th><th scope="col">Cantidad</th></tr></thead><tbody>${productos.map(p=>`<tr><td>${esc(p.modelo)}</td><td>${formatNumber(p.cantidad)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function detalle(data, revisar = false) {
    const consolidado=consolidarOrden(data);
    const ordenes=data.ordenes??[];
    const multiple=revisar===true||revisar==='proveedor';
    let informacion;
    if(multiple){
      informacion='<dl class="orden-consulta-datos"><div><dt>Proveedor</dt><dd>'+esc(data.proveedor)+'</dd></div><div><dt>Pedidos incluidos</dt><dd>'+formatNumber(ordenes.length)+'</dd></div></dl>'+ 
        '<div class="orden-consulta-pedidos"><span class="orden-consulta-etiqueta">Códigos de los pedidos</span><ul class="orden-consulta-codigos">'+ordenes.map(o=>'<li>'+esc(o.codigo)+'</li>').join('')+'</ul></div>';
    }else{
      const generada=revisar==='orden';
      const codigo=generada?data.codigo:ordenes[0]?.codigo??data.codigo;
      const fecha=generada?data.fecha:ordenes[0]?.fecha??data.fecha;
      informacion='<dl class="orden-consulta-datos"><div><dt>'+ (generada?'Orden':'Pedido')+'</dt><dd>'+esc(codigo)+'</dd></div><div><dt>Proveedor</dt><dd>'+esc(data.proveedor)+'</dd></div>'+(fecha?'<div><dt>Fecha '+(generada?'de emisión':'del pedido')+'</dt><dd>'+esc(fecha)+'</dd></div>':'')+'</dl>';
    }
    if(!multiple&&(data.importe_cotizado!=null||data.importe_acordado!=null))informacion+=cotizacionRegistrada(data);
    return informacion+tabla(consolidado.productos)+'<p class="orden-consulta-total">Total de unidades: <strong>'+formatNumber(consolidado.total)+' unidades</strong></p>';
  }
  const fecha = valor => isoAFechaManual(valor) || 'No indicada';
  const moneda = valor => valor == null ? '—' : formatCurrencyPEN(Number(valor));
  // Cotización y acuerdo guardados una sola vez; los datos del flujo anterior se muestran si existen.
  function cotizacionRegistrada(data) {
    const filas = [
      data.importe_acordado != null ? ['Importe acordado', moneda(data.importe_acordado)] : ['Importe cotizado (sin acuerdo)', moneda(data.importe_cotizado)],
      // Vencimiento de pago: solo el guardado; nunca se reemplaza por la fecha de entrega.
      ['Fecha límite de pago', data.fecha_limite_pago ? fecha(data.fecha_limite_pago) : 'Sin definir'],
      ['Fecha límite de entrega', fecha(data.fecha_primer_lote || data.fecha_entrega_ofrecida)],
      ...(Number(data.adelanto_acordado) > 0 ? [['Adelanto acordado', moneda(data.adelanto_acordado)]] : []),
      ...(data.condiciones_comerciales_cotizadas ? [['Condiciones', data.condiciones_comerciales_cotizadas]] : []),
      ...(data.observaciones_cotizacion ? [['Documento', data.observaciones_cotizacion]] : []),
      ...(data.observaciones_compra ? [['Observaciones', data.observaciones_compra]] : []),
    ];
    return '<section class="orden-consulta-cotizacion"><h4>Cotización registrada</h4>'+filas.map(([dt,dd])=>'<p>'+esc(dt)+': '+esc(dd)+'</p>').join('')
      +(data.archivo_cotizacion_url?'<a class="btn-link" target="_blank" rel="noopener" href="'+esc(data.archivo_cotizacion_url)+'">Ver cotización del proveedor</a>':'<p>Sin documento adjunto</p>')+'</section>';
  }
  function vistaOrdenCompra(data) {
    const consolidado=consolidarOrden(data);
    return `<dl class="orden-consulta-datos"><div><dt>Orden de compra</dt><dd>${esc(data.codigo)}</dd></div><div><dt>Proveedor</dt><dd>${esc(data.proveedor)}</dd></div><div><dt>Fecha de emisión</dt><dd>${esc(data.fecha)}</dd></div><div><dt>Estado</dt><dd>${esc(data.estado)}</dd></div></dl>${tabla(consolidado.productos)}<p class="orden-consulta-total">Total de unidades: <strong>${formatNumber(consolidado.total)}</strong></p>`;
  }
  function controles(value, permitirBusqueda = false) {
    ocupado = value;
    el('ordenesBuscador').querySelectorAll('input, button').forEach(n=>{n.disabled=value&&!permitirBusqueda;});
    tabs.forEach(n=>{n.disabled=value||!!revision||vistaAbierta;});
    results.querySelectorAll('input, button').forEach(n=>{n.disabled=value;});
    paginacion.setBusy(value);
    if(!value&&tab==='pendientes')actualizarSeleccion();
  }
  function abrirModal(id){const modal=el(id);modal.hidden=false;openOverlay(id);}
  function cerrarModal(id){closeOverlay(id);el(id).hidden=true;}
  // Validación visual con los helpers compartidos de utils.js (borde rojo y mensaje bajo el campo).
  const valoresCotizacion=()=>({archivo:el('cotizacionArchivo').files[0]||null,archivoGuardado,
    importe:el('cotizacionImporte').value,fechaEntrega:fechaEntregaElegida(),hoy:hoyLimaIso()});
  // Calendario nativo: entrega AAAA-MM-DD; si lo escrito está incompleto (badInput) se marca inválido.
  function fechaEntregaElegida(){const campo=el('cotizacionFechaEntrega');return campo.validity.badInput?'invalida':campo.value;}
  function mostrarErrores(campos,errores){
    clearErrors(campos.filter(id=>!errores[id]));
    for(const id of campos)if(errores[id])setError(id,`err-${id}`,errores[id]);
    const primero=campos.find(id=>errores[id]);
    if(primero)el(primero).focus();
    return !primero;
  }
  // Al corregir, solo se revisan los campos ya marcados: se quita el error o se actualiza su mensaje.
  function revisarMarcados(campos,errores){
    for(const id of campos){
      if(el(id).getAttribute('aria-invalid')!=='true')continue;
      if(errores[id])setError(id,`err-${id}`,errores[id]);else clearErrors([id]);
    }
  }
  function renderPendientes() {
    return `<div class="ordenes-tarjetas">${grupos.map(g=>`<article class="orden-tarjeta" data-grupo="${g.id_proveedor}">
      <div class="compra-totals pendientes-proveedor-encabezado"><div class="pendientes-proveedor-identidad"><span class="proveedor-icono" aria-hidden="true"><i class="bi bi-shop"></i></span><div><h3 class="panel-title">${esc(g.razon_social)}</h3><p>${formatNumber(g.ordenes.length)} ${g.ordenes.length===1?'pedido':'pedidos'}</p></div></div><div class="pendientes-proveedor-total"><strong>${formatNumber(g.total)} unidades pendientes</strong><button class="btn-icon-outline pedido-ver-todos" type="button" data-ver-proveedor="${g.id_proveedor}" aria-label="Ver todos los pedidos de ${esc(g.razon_social)}"><i class="bi bi-eye" aria-hidden="true"></i></button></div></div>
      <div class="solicitud-pedidos">${g.ordenes.map(o=>`<div class="solicitud-pedido"><label class="pedido-eleccion"><input type="checkbox" data-orden="${o.id_orden}" ${seleccionPendientes.get(o.id_orden) === false ? '' : 'checked'}><span><strong class="cell-code">${esc(o.codigo)}</strong></span></label><strong>${formatNumber(o.total)} unidades</strong><button class="btn-icon-outline pedido-ver" type="button" data-ver-pedido="${o.id_orden}" aria-label="Ver detalle del pedido ${esc(o.codigo)}"><i class="bi bi-eye" aria-hidden="true"></i></button></div>`).join('')}</div>
      <div class="solicitud-seleccion"><p data-seleccion></p><button class="btn-primary-action" type="button" data-requires-permission="compras.revisar" data-preparar="${g.id_proveedor}">Preparar orden de compra</button></div>
    </article>`).join('')}</div>`;
  }
  // Una sola acción principal según la etapa (etapaCompra); Pago, PDF y Detalle quedan como secundarias.
  function accionPrincipal(o, accion) {
    const id = o.id_solicitud;
    switch (accion) {
      case 'ver-envio': return `<button class="btn-primary-action" type="button" data-ver-envio="${id}">Ver orden para enviar</button>`;
      case 'registrar-cotizacion': return `<button class="btn-primary-action" type="button" data-registrar-cotizacion="${id}" data-requires-permission="compras.revisar compras.confirmar">Registrar cotización</button>`;
      case 'enviar-aprobacion': return `<button class="btn-primary-action" type="button" data-enviar-aprobacion-solicitud="${id}" data-requires-permission="compras.confirmar">Enviar a aprobación</button>`;
      case 'aprobar': return `<button class="btn-primary-action" type="button" data-aprobar-solicitud="${id}" data-requires-permission="compras.aprobar">Aprobar orden</button>`;
      case 'recepcion': return `<a class="btn-primary-action" href="#/recepciones?solicitud=${id}" aria-label="Ver recepción de ${esc(o.codigo)}">Ver recepción</a>`;
      default: return '';
    }
  }
  // Fila compacta: código, etapa, fecha y unidades a la izquierda; acciones a la derecha.
  // Importe, fechas y órdenes internas se consultan en «Detalle».
  function filaGenerada(o) {
    const { etapa, accion } = etapaCompra(o);
    const internas = o.ordenes || [];
    const unica = internas.length === 1 ? internas[0] : null;
    // Con varias órdenes internas, sus PDF están en «Detalle»: no se repite un segundo botón.
    const pdf = unica
      ? (x => `<a class="btn-cancel" href="/api/compras-masivas/ordenes/${x.id_orden}/pdf" download aria-label="Descargar PDF de la orden ${esc(x.codigo)}">PDF</a>`)(unica)
      : '';
    // «Pago» solo cuando la compra ya admite abonos (cotización registrada y órdenes aprobadas).
    // El backend de Pagos vuelve a comprobarlo antes de aceptar cualquier abono.
    const pago = paymentEligible(o.estado, internas.map(x => x.estado))
      ? `<a class="btn-cancel" href="#/pagos?localizar=${o.id_solicitud}" data-requires-permission="pagos.consultar" aria-label="Pago de ${esc(o.codigo)}">Pago</a>`
      : '';
    return `<li class="orden-generada-fila" data-orden-generada="${o.id_solicitud}">
        <div class="orden-generada-identidad"><div class="orden-generada-codigo"><strong class="cell-code">${esc(o.codigo)}</strong><span class="badge ${claseEstado(etapa)}">${esc(etapa)}</span></div><div class="orden-generada-meta"><span class="orden-generada-fecha"><i class="bi bi-calendar3" aria-hidden="true"></i>${esc(o.fecha)}</span><strong class="orden-generada-unidades"><i class="bi bi-box-seam" aria-hidden="true"></i>${formatNumber(o.total)} unidades</strong></div></div>
        <div class="orden-generada-lado"><div class="orden-generada-acciones">${accionPrincipal(o, accion)}${pago}${pdf}<button class="btn-cancel" type="button" data-detalle-solicitud="${o.id_solicitud}" aria-label="Detalle de ${esc(o.codigo)}">Detalle</button></div></div>
      </li>`;
  }
  function renderGeneradas(ordenes) {
    solicitudesGeneradas=ordenes;
    const proveedores=new Map();
    for(const orden of ordenes){
      const clave=orden.id_proveedor ?? orden.proveedor;
      if(!proveedores.has(clave))proveedores.set(clave,{nombre:orden.proveedor,ordenes:[],total:0});
      const grupo=proveedores.get(clave);grupo.ordenes.push(orden);grupo.total+=orden.total;
    }
    if(!proveedores.size)return '';
    return `<div class="ordenes-generadas-grupos">${[...proveedores.values()].map((g,index)=>`<section class="ordenes-generadas-proveedor" aria-labelledby="ordenes-proveedor-${index}">
      <header class="ordenes-generadas-encabezado"><div class="ordenes-generadas-identidad"><span class="proveedor-icono" aria-hidden="true"><i class="bi bi-shop"></i></span><h3 id="ordenes-proveedor-${index}">${esc(g.nombre)}</h3></div><p>${g.ordenes.length} ${g.ordenes.length===1?'orden':'órdenes'}${hayMas||pagina>1?' en esta página':''} · ${formatNumber(g.total)} unidades</p></header>
      <ul class="ordenes-generadas-lista">${g.ordenes.map(o=>filaGenerada(o)).join('')}</ul>
    </section>`).join('')}</div>`;
  }
  function actualizarSeleccion() {
    for(const g of grupos){
      const card=results.querySelector(`[data-grupo="${g.id_proveedor}"]`);
      if(!card)continue;
      const seleccionados=new Set([...card.querySelectorAll('[data-orden]:checked')].map(n=>Number(n.dataset.orden)));
      const ordenes=g.ordenes.filter(o=>seleccionados.has(o.id_orden));
      card.querySelector('[data-seleccion]').textContent=`${ordenes.length} seleccionadas · ${formatNumber(ordenes.reduce((s,o)=>s+o.total,0))} unidades`;
      card.querySelector('[data-preparar]').disabled=ocupado||!ordenes.length;
    }
  }
  async function cargar(next=1) {
    if(ocupado)return;
    const version=versionBusqueda;
    controles(true,true);el('ordenesBuscador').setAttribute('aria-busy','true');el('ordenesEstado').textContent='Buscando…';estado.textContent='';
    try{
      const endpoint=tab==='pendientes'?'pendientes':'solicitudes';
      const params=new URLSearchParams({q:filtro,pagina:String(next)});
      if(tab==='realizadas')params.set('estado',estadoFiltro);
      const {data}=await http(`/api/compras-masivas/${endpoint}?${params}`);
      if(!root.isConnected||version!==versionBusqueda)return;
      filtroMostrado=claveConsulta();
      pagina=data.pagina;hayMas=data.hayMas;
      paginas=Number(data.paginas)||null;totalResultados=Number(data.total)||0;
      if(tab==='pendientes'){
        grupos=data.proveedores;
        results.innerHTML=renderPendientes();
        el('ordenesEstado').textContent=grupos.length?'':'No hay pedidos pendientes para esta búsqueda.';
      }else{
        grupos=[];
        results.innerHTML=renderGeneradas(data.solicitudes);
        el('ordenesEstado').textContent=data.solicitudes.length?''
          :estadoFiltro!=='todas'?'No hay órdenes generadas con este estado para los filtros seleccionados.'
          :filtro?'No hay órdenes generadas para esta búsqueda.':'Aún no hay órdenes generadas.';
      }
      const destino=new URLSearchParams(location.hash.split('?')[1]||'');
      const id=destino.get('localizar');
      if(/^\d+$/.test(id||'')){
        const fila=tab==='pendientes'?results.querySelector('[data-orden="'+id+'"]')?.closest('.solicitud-pedido'):results.querySelector('[data-orden-generada="'+id+'"]');
        if(fila){fila.classList.add('colegio-orden-localizada');fila.scrollIntoView({block:'nearest'});}
      }
      // Pendientes solo informa si hay más páginas; Realizadas también informa el total.
      paginacion.update(tab==='realizadas'&&paginas?{page:pagina,pages:paginas,total:totalResultados,hasMore:hayMas}:{page:pagina,hasMore:hayMas});
    }catch(error){if(root.isConnected&&version===versionBusqueda){el('ordenesEstado').textContent=error.message;results.replaceChildren();paginacion.update({page:pagina,hasMore:hayMas});showToast(error.message,'error');}}
    finally{
      controles(false);el('ordenesBuscador').setAttribute('aria-busy','false');
      if(busquedaEnCola&&root.isConnected){busquedaEnCola=false;void cargar();}
    }
  }
  // cargar() ignora llamadas mientras ocupado=true; por eso se libera el estado antes de recargar.
  async function refrescar() {
    if (ocupado) { busquedaEnCola = true; return; }
    await cargar(pagina);
  }
  async function ejecutarAccion(mensaje, peticion, exito) {
    controles(true); estado.textContent = mensaje;
    let completada = false;
    try { await peticion(); completada = true; }
    catch (error) { if (root.isConnected) { estado.textContent = error.message; showToast(error.message, 'error'); } }
    finally { controles(false); }
    if (!completada || !root.isConnected) return;
    estado.textContent = '';
    showToast(exito, 'success');
    await refrescar();
  }
  // «Limpiar filtros» aparece solo si hay búsqueda o (en «Órdenes generadas») un estado elegido.
  function actualizarLimpiar() {
    el('ordenesLimpiarFiltros').hidden=!el('ordenesFiltro').value.trim()&&!(tab==='realizadas'&&el('ordenesEstadoFiltro').value!=='todas');
  }
  function activarTab(nombre) {
    tab=nombre;
    tabs.forEach((button,index)=>{const active=(index===0)===(nombre==='pendientes');button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;});
    el('pedidosPanel').setAttribute('aria-labelledby',nombre==='pendientes'?'tabPendientes':'tabRealizados');
    el('ordenesFiltroEstadoWrap').hidden=nombre!=='realizadas';
    actualizarLimpiar();
  }
  tabs.forEach((button,index)=>{
    button.addEventListener('click',()=>{if(ocupado||revision||vistaAbierta)return;clearTimeout(temporizadorBusqueda);versionBusqueda++;activarTab(index===0?'pendientes':'realizadas');filtro='';el('ordenesFiltro').value='';actualizarLimpiar();void cargar();});
    button.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const target=tabs[event.key==='Home'?0:event.key==='End'?1:1-index];target.focus();target.click();}});
  });
  const filaSolicitud=id=>solicitudesGeneradas.find(x=>Number(x.id_solicitud)===Number(id));
  const parrafo=texto=>Object.assign(document.createElement('p'),{textContent:texto});
  const bloque=html=>{const div=document.createElement('div');div.className='orden-modal-contenido';div.innerHTML=html;return div;};
  const cerrarBoton=()=>modal.createButton('Cerrar','btn-cancel',()=>modal.close());
  // PDF de cada orden interna; en «Detalle» se suma la vista previa existente (data-ver-orden).
  const pdfsOrden=(ordenes,{vistaPrevia=false}={})=>`<ul class="orden-envio-pdfs">${ordenes.map(x=>`<li><span><strong class="cell-code">${esc(x.codigo)}</strong>${x.estado?` <span class="badge ${claseEstado(x.estado)}">${esc(x.estado)}</span>`:''}</span><span class="orden-envio-pdf-acciones">${vistaPrevia?`<button class="btn-cancel" type="button" data-ver-orden="${x.id_orden}" aria-label="Ver la orden ${esc(x.codigo)}">Ver</button>`:''}<a class="btn-secondary-action" href="/api/compras-masivas/ordenes/${x.id_orden}/pdf?vista=1" target="_blank" rel="noopener">Abrir PDF</a><a class="btn-cancel" href="/api/compras-masivas/ordenes/${x.id_orden}/pdf" download aria-label="Descargar PDF de la orden ${esc(x.codigo)}">Descargar</a></span></li>`).join('')}</ul>`;
  let consultaModal=0;
  // Abre el modal compartido mientras se consulta la orden consolidada; descarta respuestas viejas.
  async function cargarEnModal(row,titulo){
    const turno=++consultaModal;
    modal.open(titulo,`${row.proveedor} · ${row.codigo}`,parrafo('Cargando orden…'),[cerrarBoton()]);
    try{const {data}=await http(`/api/compras-masivas/solicitudes/${row.id_solicitud}`);return turno===consultaModal&&root.isConnected?data:null;}
    catch(error){if(turno===consultaModal){modal.open(titulo,`${row.proveedor} · ${row.codigo}`,parrafo(error.message),[cerrarBoton()]);showToast(error.message,'error');}return null;}
  }
  // «Ver orden para enviar»: datos de la orden, PDF y un solo botón para registrar que se envió.
  async function abrirEnvio(row){
    const data=await cargarEnModal(row,'Orden para enviar');
    if(!data)return;
    const consolidado=consolidarOrden(data);
    const cuerpo=bloque(`<dl class="orden-consulta-datos"><div><dt>Proveedor</dt><dd>${esc(data.proveedor)}</dd></div><div><dt>Orden</dt><dd>${esc(data.codigo)}</dd></div><div><dt>Fecha de emisión</dt><dd>${esc(data.fecha)}</dd></div></dl>${tabla(consolidado.productos)}<p class="orden-consulta-total">Total de unidades: <strong>${formatNumber(consolidado.total)} unidades</strong></p>
      <section class="orden-envio-pasos"><h4>PDF para el proveedor</h4>${pdfsOrden(data.ordenes||[])}<p class="panel-note">Descarga el PDF y compártelo con el proveedor por WhatsApp desde tu teléfono o WhatsApp Web. El sistema no envía mensajes: «Ya la envié por WhatsApp» solo registra que la orden fue enviada.</p></section>`);
    const botones=[cerrarBoton()];
    if(data.estado==='Generada'){
      const enviada=modal.createButton('Ya la envié por WhatsApp','btn-primary-action',async()=>{
        enviada.disabled=true;
        try{await http(`/api/compras-masivas/solicitudes/${row.id_solicitud}/enviada`,'PATCH',{});modal.close();showToast('Orden marcada como enviada. El siguiente paso es registrar la cotización.','success');await refrescar();}
        catch(error){enviada.disabled=false;showToast(error.message,'error');}
      });
      enviada.dataset.requiresPermission='compras.confirmar';
      botones.push(enviada);
    }else cuerpo.append(parrafo(`Esta orden ya figura como ${data.estado==='Enviada'?'enviada al proveedor':'atendida por el proveedor'}.`));
    modal.open('Orden para enviar',`${row.proveedor} · ${row.codigo}`,cuerpo,botones);
  }
  async function abrirDetalle(row){
    const data=await cargarEnModal(row,'Detalle de la orden');
    if(!data)return;
    modal.open('Detalle de la orden',`${row.proveedor} · ${row.codigo}`,bloque(`${detalle(data,'orden')}<section class="orden-envio-pasos"><h4>Órdenes internas y PDF</h4>${pdfsOrden(data.ordenes||[],{vistaPrevia:true})}</section>`),[cerrarBoton()]);
  }
  // Ventana única de aprobación: muestra lo que se aprueba y respeta las reglas del backend.
  function abrirAprobacion(row){
    const pendientes=(row.ordenes||[]).filter(x=>x.estado==='Pendiente de aprobación');
    const cuerpo=bloque(`<dl class="orden-consulta-datos"><div><dt>Proveedor</dt><dd>${esc(row.proveedor)}</dd></div><div><dt>Orden</dt><dd>${esc(row.codigo)}</dd></div><div><dt>Importe acordado</dt><dd>${esc(moneda(row.importe_acordado))}</dd></div><div><dt>Fecha límite de entrega</dt><dd>${esc(fecha(row.fecha_primer_lote||row.fecha_entrega_ofrecida))}</dd></div><div><dt>Unidades</dt><dd>${formatNumber(row.total)}</dd></div></dl>
      <p>Órdenes internas que se aprobarán: <strong>${pendientes.map(x=>esc(x.codigo)).join(', ')}</strong></p>${row.archivo_cotizacion_url?`<p><a class="btn-link" target="_blank" rel="noopener" href="${esc(row.archivo_cotizacion_url)}">Ver cotización del proveedor</a></p>`:''}
      <p class="panel-note">Al aprobar, la orden queda disponible en Recepciones y se habilitan los abonos en Pagos. No registra recepciones ni pagos.</p>`);
    const aprobar=modal.createButton('Aprobar orden','btn-primary-action',async()=>{
      aprobar.disabled=true;
      try{
        const {data}=await http(`/api/compras-masivas/solicitudes/${row.id_solicitud}/aprobar`,'POST',{});
        modal.close();showToast(data.repetida?'La orden ya estaba aprobada.':'Orden aprobada. Ya está disponible en Recepciones.','success');await refrescar();
      }catch(error){aprobar.disabled=false;showToast(error.message,'error');}
    });
    aprobar.dataset.requiresPermission='compras.aprobar';
    modal.open('Aprobar orden',`${row.proveedor} · ${row.codigo}`,cuerpo,[modal.createButton('Cancelar','btn-cancel',()=>modal.close()),aprobar]);
  }
  function abrirCotizacion(row){
    solicitudActiva=Number(row.id_solicitud);archivoGuardado=Boolean(row.archivo_cotizacion_url);claveCotizacion=crypto.randomUUID();
    el('registrarCotizacionForm').reset();clearErrors(CAMPOS_COTIZACION);
    el('cotizacionFechaEntrega').min=hoyLimaIso(); // hoy en Lima: el calendario no ofrece días anteriores
    el('registrarCotizacionContexto').textContent=`${row.proveedor} · ${row.codigo}`;
    el('cotizacionImporte').value=row.importe_cotizado??'';
    el('registrarCotizacionEstado').textContent=archivoGuardado?'Ya hay un documento del proveedor guardado; adjunta otro solo si quieres reemplazarlo.':'';
    abrirModal('registrarCotizacionModal');el('cotizacionArchivo').focus();
  }
  // Vista previa de pedidos pendientes o de una orden interna (modal #pedidoVista).
  async function abrirVistaPrevia({verPedido=null,verProveedor=null,verOrden=null}){
      clearTimeout(temporizadorBusqueda);
      const consulta=++consultaVista;vistaAbierta=true;controles(true);el('pedidosPanel').inert=true;
      el('pedidoVista').classList.toggle('orden-consulta',!!verOrden);
      const vistaPdf=el('pedidoVistaPdf');vistaPdf.hidden=true;vistaPdf.removeAttribute('href');
      el('pedido-vista-title').textContent=verOrden?'Previsualización de orden de compra':verPedido?'Detalle del pedido':'Todos los pedidos pendientes del proveedor';
      el('pedidoVistaContenido').textContent=verOrden?'Cargando orden…':'Cargando pedidos…';el('pedidoVista').hidden=false;openOverlay('pedidoVista');
      try{
        const url=verOrden?`/api/compras-masivas/ordenes/${verOrden.dataset.verOrden}`:verPedido?`/api/compras-masivas/pendientes/${verPedido.dataset.verPedido}/detalle`:`/api/compras-masivas/pendientes/proveedor/${verProveedor.dataset.verProveedor}/detalle`;
        const {data}=await http(url);
        if(!root.isConnected||consulta!==consultaVista)return;
        el('pedidoVistaContenido').innerHTML=verOrden?vistaOrdenCompra(data):detalle(data,verProveedor?'proveedor':'pedido');
        if(verOrden){vistaPdf.href=`/api/compras-masivas/ordenes/${verOrden.dataset.verOrden}/pdf?vista=1`;vistaPdf.hidden=false;vistaPdf.textContent='Abrir o descargar PDF de esta orden';}
      }catch(error){if(root.isConnected&&consulta===consultaVista){el('pedidoVistaContenido').innerHTML=`<p role="alert">${esc(error.message)}</p>`;showToast(error.message,'error');}}
      finally{if(consulta===consultaVista)controles(false);}
  }
  // «Ver» de una orden interna dentro del modal compartido: abre la vista previa existente.
  cuerpoModal.addEventListener('click',event=>{
    const verOrden=event.target.closest('[data-ver-orden]');
    if(!verOrden||ocupado)return;
    modal.close();void abrirVistaPrevia({verOrden});
  });
  results.addEventListener('change',event=>{if(event.target.matches('[data-orden]')){seleccionPendientes.set(Number(event.target.dataset.orden),event.target.checked);actualizarSeleccion();}});
  results.addEventListener('click',async event=>{
    const preparar=event.target.closest('[data-preparar]');
    const accion=event.target.closest('[data-ver-envio],[data-registrar-cotizacion],[data-enviar-aprobacion-solicitud],[data-aprobar-solicitud],[data-detalle-solicitud]');
    if(ocupado)return;
    if(accion){
      const {verEnvio,registrarCotizacion,enviarAprobacionSolicitud,aprobarSolicitud,detalleSolicitud}=accion.dataset;
      const row=filaSolicitud(verEnvio??registrarCotizacion??enviarAprobacionSolicitud??aprobarSolicitud??detalleSolicitud);
      if(!row)return;
      if(verEnvio!==undefined)void abrirEnvio(row);
      else if(registrarCotizacion!==undefined)abrirCotizacion(row);
      else if(aprobarSolicitud!==undefined)abrirAprobacion(row);
      else if(detalleSolicitud!==undefined)void abrirDetalle(row);
      else{
        // Acuerdo registrado con el flujo anterior: se envían a aprobación sus órdenes en borrador.
        const borradores=(row.ordenes||[]).filter(x=>x.estado==='Borrador');
        await ejecutarAccion('Enviando la orden a aprobación…',async()=>{for(const x of borradores)await http(`/api/compras-masivas/ordenes/${x.id_orden}/enviar-aprobacion`,'POST',{});},'Orden enviada a aprobación.');
      }
      return;
    }
    const verPedido=event.target.closest('[data-ver-pedido]');
    const verProveedor=event.target.closest('[data-ver-proveedor]');
    if(verPedido||verProveedor){await abrirVistaPrevia({verPedido,verProveedor});return;}
    if(preparar){
      clearTimeout(temporizadorBusqueda);
      const card=preparar.closest('[data-grupo]');
      const ids=[...card.querySelectorAll('[data-orden]:checked')].map(n=>Number(n.dataset.orden));
      controles(true);estado.textContent='Revisando órdenes seleccionadas…';
      try{
        const proveedor=Number(preparar.dataset.preparar);
        const {data}=await http('/api/compras-masivas/solicitudes/revisar','POST',{ordenes:ids,id_proveedor:proveedor});
        if(!root.isConnected)return;
        revision={ordenes:ids,id_proveedor:proveedor,huella:data.huella,clave_operacion:crypto.randomUUID()};
        el('solicitudRevisionContenido').innerHTML=detalle(data, true);
        el('pedidosPanel').inert=true;el('solicitudRevision').hidden=false;
        el('solicitudRevisionEstado').textContent='';
        openOverlay('solicitudRevision');estado.textContent='';
      }catch(error){if(root.isConnected){estado.textContent=error.message;showToast(error.message,'error');}}
      finally{controles(false);}
    }
  });
  el('solicitudVolver').addEventListener('click',()=>{
    if(ocupado)return;
    revision=null;el('pedidosPanel').inert=false;controles(false);closeOverlay('solicitudRevision');el('solicitudRevision').hidden=true;estado.textContent='Puedes cambiar las órdenes seleccionadas.';
    if(claveConsulta()!==filtroMostrado)void cargar();
  });
  el('solicitudRevision').addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(!ocupado)el('solicitudVolver').click();}
    if(event.key==='Tab'){
      const controles=[...el('solicitudRevision').querySelectorAll('button:not(:disabled), summary')];
      const primero=controles[0],ultimo=controles.at(-1);
      if(event.shiftKey&&document.activeElement===primero){event.preventDefault();ultimo?.focus();}
      else if(!event.shiftKey&&document.activeElement===ultimo){event.preventDefault();primero?.focus();}
    }
  });
  el('solicitudRevision').addEventListener('click',event=>{if(event.target===el('solicitudRevision')&&!ocupado)el('solicitudVolver').click();});
  el('solicitudConfirmar').addEventListener('click',async()=>{
    if(ocupado||!revision)return;
    controles(true);el('solicitudConfirmar').disabled=true;el('solicitudVolver').disabled=true;
    estado.textContent='Generando orden de compra…';
    el('solicitudRevisionEstado').textContent='Generando orden de compra…';
    try{
      await http('/api/compras-masivas/solicitudes/confirmar','POST',revision);
      if(!root.isConnected)return;
      revision=null;closeOverlay('solicitudRevision');el('solicitudRevision').hidden=true;el('pedidosPanel').inert=false;
      // La orden recién generada debe verse: se quitan búsqueda y estado.
      filtro='';el('ordenesFiltro').value='';estadoFiltro='todas';el('ordenesEstadoFiltro').value='todas';
      activarTab('realizadas');
      controles(false);showToast('Orden de compra generada','success');await cargar(1);
    }catch(error){if(root.isConnected){estado.textContent=`${error.message} Puedes reintentar esta misma confirmación sin duplicar la solicitud.`;el('solicitudRevisionEstado').textContent=estado.textContent;showToast(error.message,'error');}}
    finally{controles(false);el('solicitudConfirmar').disabled=false;el('solicitudVolver').disabled=false;}
  });
  function buscarAutomatico(inmediato=false){
    filtro=el('ordenesFiltro').value.trim();estadoFiltro=el('ordenesEstadoFiltro').value;versionBusqueda++;
    paginacion.setBusy(true);
    actualizarLimpiar();
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda=setTimeout(()=>{if(!root.isConnected||revision||vistaAbierta)return;if(ocupado)busquedaEnCola=true;else void cargar();},inmediato?0:300);
  }
  el('ordenesFiltro').addEventListener('input',()=>buscarAutomatico());
  el('ordenesBuscador').addEventListener('submit',event=>{event.preventDefault();buscarAutomatico(true);});
  el('pedidoVistaCerrar').addEventListener('click',()=>{
    consultaVista++;vistaAbierta=false;el('pedidosPanel').inert=false;controles(false);closeOverlay('pedidoVista');el('pedidoVista').hidden=true;
    if(claveConsulta()!==filtroMostrado)void cargar();
  });
  el('pedidoVista').addEventListener('click',event=>{if(event.target===el('pedidoVista'))el('pedidoVistaCerrar').click();});
  el('pedidoVista').addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();el('pedidoVistaCerrar').click();}
    if(event.key==='Tab'){
      const elementos=[...el('pedidoVista').querySelectorAll('summary,select:not(:disabled),button:not(:disabled),a[href]:not([hidden])')];
      const primero=elementos[0],ultimo=elementos.at(-1);
      if(event.shiftKey&&document.activeElement===primero){event.preventDefault();ultimo?.focus();}
      else if(!event.shiftKey&&document.activeElement===ultimo){event.preventDefault();primero?.focus();}
    }
  });
  // Cambiar el estado vuelve a la página 1: la página actual puede no existir en el nuevo resultado.
  el('ordenesEstadoFiltro').addEventListener('change',()=>{if(tab==='realizadas')buscarAutomatico(true);});
  el('ordenesLimpiarFiltros').addEventListener('click',()=>{
    el('ordenesFiltro').value='';el('ordenesEstadoFiltro').value='todas';buscarAutomatico(true);el('ordenesFiltro').focus();
  });
  // Registro único de la cotización: archivo, importe acordado y fecha límite de entrega.
  // No se envía fecha límite de pago: el backend conserva la que ya exista y no la deduce de la entrega.
  el('registrarCotizacionForm').addEventListener('submit',async event=>{
    event.preventDefault();if(ocupado||!solicitudActiva||!claveCotizacion)return;
    if(!mostrarErrores(CAMPOS_COTIZACION,erroresCotizacion(valoresCotizacion()))){showToast('Revisa los campos marcados.','warning');return;}
    const file=el('cotizacionArchivo').files[0]||null;
    const payload={clave_operacion:claveCotizacion,importe_acordado:importeNormalizado(el('cotizacionImporte').value),
      fecha_entrega:isoAFechaManual(el('cotizacionFechaEntrega').value)}; // el backend recibe DD/MM/AAAA, como antes
    const raw=file?await file.arrayBuffer():new Uint8Array();
    const controlesForm=[...el('registrarCotizacionForm').querySelectorAll('input'),el('cotizacionGuardar'),el('registrarCotizacionModal').querySelector('[data-cerrar-cotizacion]')];
    controlesForm.forEach(n=>{n.disabled=true;});
    el('registrarCotizacionEstado').textContent='Guardando cotización…';
    try{
      const response=await fetch(`/api/compras-masivas/solicitudes/${solicitudActiva}/cotizacion`,{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/octet-stream','X-Cotizacion-Datos':encodeURIComponent(JSON.stringify(payload)),'X-Cotizacion-Nombre':encodeURIComponent(file?.name||''),'X-Cotizacion-Mime':file?.type||''},body:raw,signal:AbortSignal.timeout(30000)});
      const result=await response.json().catch(()=>({}));if(!response.ok)throw Error(result.message||result.error||'No se pudo guardar la cotización.');
      claveCotizacion=null;cerrarModal('registrarCotizacionModal');
      showToast('Cotización registrada. La orden quedó pendiente de aprobación.','success');await refrescar();
    }catch(error){el('registrarCotizacionEstado').textContent=error.message;showToast(error.message,'error');}
    finally{controlesForm.forEach(n=>{n.disabled=false;});}
  });
  // Al corregir un campo marcado se actualiza o se quita su mensaje.
  for(const tipo of ['input','change'])el('registrarCotizacionForm').addEventListener(tipo,()=>revisarMarcados(CAMPOS_COTIZACION,erroresCotizacion(valoresCotizacion())));
  const cerrarCotizacion=()=>{if(!el('cotizacionGuardar').disabled)cerrarModal('registrarCotizacionModal');};
  el('registrarCotizacionModal').querySelector('[data-cerrar-cotizacion]').addEventListener('click',cerrarCotizacion);
  el('registrarCotizacionModal').addEventListener('click',event=>{if(event.target===el('registrarCotizacionModal'))cerrarCotizacion();});
  el('registrarCotizacionModal').addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();cerrarCotizacion();}});
  if(new URLSearchParams(location.hash.split('?')[1]||'').get('vista')==='generadas')activarTab('realizadas');
  const destino=new URLSearchParams(location.hash.split('?')[1]||'');
  if(destino.get('codigo')&&/^\d+$/.test(destino.get('localizar')||'')){
    filtro=destino.get('codigo');el('ordenesFiltro').value=filtro;
  }
  actualizarLimpiar();
  void cargar();
}
