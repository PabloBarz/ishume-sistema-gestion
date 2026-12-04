import {consolidarOrden} from '../shared/consolidacionProductos.js';
import { http, formatNumber, openOverlay, closeOverlay, showToast } from '../utils.js';
import { esc, conectarTarjetas } from './ordenesCompraUi.js';
import { filterSolicitations, paymentEligible, receiptEligible } from './workflowRules.js';

export async function init() {
  const root = document.getElementById('ordenesGuardadas');
  const el = id => root.querySelector(`#${id}`);
  const results = el('ordenConsultada');
  const estado = el('solicitudEstado');
  const tabs = [el('tabPendientes'), el('tabRealizados')];
  let tab = 'pendientes';
  let pagina = 1;
  let filtro = '';
  let filtroMostrado = '';
  let ocupado = false;
  let hayMas = false;
  let revision = null;
  let grupos = [];
  let solicitudesGeneradas = [];
  let solicitudActiva = null;
  let rechazoSolicitudActiva = null;
  let vistaAbierta = false;
  let consultaVista = 0;
  let versionBusqueda = 0;
  let temporizadorBusqueda;
  let busquedaEnCola = false;
  const seleccionPendientes = new Map();
  conectarTarjetas(results, estado);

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
    if(!multiple&&data.importe_cotizado!=null){informacion+='<section class="orden-consulta-cotizacion"><h4>Respuesta del proveedor</h4><p>Importe cotizado: S/ '+esc(data.importe_cotizado)+'</p><p>Condiciones: '+esc(data.condiciones_comerciales_cotizadas||'No indicadas')+'</p><p>Entrega ofrecida: '+esc(data.fecha_entrega_ofrecida||`${data.plazo_entrega_dias??'—'} días`)+'</p><p>Observaciones: '+esc(data.observaciones_cotizacion||'—')+'</p>'+(data.archivo_cotizacion_url?'<a class="btn-link" target="_blank" rel="noopener" href="'+esc(data.archivo_cotizacion_url)+'">Ver documento de cotización</a>':'<p>Sin documento adjunto</p>')+'</section>';}
    if(!multiple&&data.importe_acordado!=null){informacion+='<section class="orden-consulta-cotizacion"><h4>Compra configurada</h4><p>Total acordado: S/ '+esc(data.importe_acordado)+'</p><p>Adelanto acordado: S/ '+esc(data.adelanto_acordado||'0.00')+' · saldo: S/ '+(Number(data.importe_acordado)-Number(data.adelanto_acordado||0)).toFixed(2)+'</p><p>Primer lote: '+esc(data.fecha_primer_lote||'—')+' · '+esc(data.cantidad_primer_lote||'—')+' unidades</p><p>Fecha límite de pago: '+esc(data.fecha_limite_pago||'No indicada')+'</p><p>Siguientes lotes: '+esc(data.condiciones_entregas_siguientes||'No indicadas')+'</p><p>Observaciones: '+esc(data.observaciones_compra||'—')+'</p></section>';}
    return informacion+tabla(consolidado.productos)+'<p class="orden-consulta-total">Total de unidades: <strong>'+formatNumber(consolidado.total)+' unidades</strong></p>';
  }
  function controles(value, permitirBusqueda = false) {
    ocupado = value;
    el('ordenesBuscador').querySelectorAll('input, button').forEach(n=>{n.disabled=value&&!permitirBusqueda;});
    tabs.forEach(n=>{n.disabled=value||!!revision||vistaAbierta;});
    results.querySelectorAll('input, button').forEach(n=>{n.disabled=value;});
    el('ordenesAnterior').disabled=value||pagina<=1;
    el('ordenesSiguiente').disabled=value||!hayMas;
    if(!value&&tab==='pendientes')actualizarSeleccion();
  }
  function abrirModal(id){const modal=el(id);modal.hidden=false;openOverlay(id);}
  function cerrarModal(id){closeOverlay(id);el(id).hidden=true;}
  function fechaHoyLima(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Lima',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const get=name=>parts.find(p=>p.type===name)?.value;return `${get('year')}-${get('month')}-${get('day')}`;}
  function abrirRespuesta(id){solicitudActiva=Number(id);const row=solicitudesGeneradas.find(x=>Number(x.id_solicitud)===solicitudActiva);el('respuestaCotizacionForm').reset();el('respuestaCotizacionEstado').textContent='';const today=fechaHoyLima();el('respuestaFecha').min=row?.fecha_envio||today;el('respuestaFecha').max=today;el('respuestaFecha').value=row?.fecha_respuesta||today;el('respuestaFechaEntrega').min=today;abrirModal('respuestaCotizacionModal');}
  function actualizarCondicionesSiguientes(){const cantidad=Number(el('compraCantidadPrimerLote').value),total=Number(el('compraCantidadPrimerLote').max),requerido=Number.isFinite(cantidad)&&cantidad<total;el('compraCondicionesSiguientes').required=requerido;el('compraCondicionesAyuda').textContent=requerido?'Quedan unidades para otros lotes. Indica cómo o cuándo las entregará el proveedor.':'Si quedan unidades después del primer lote, explica cómo o cuándo llegarán.';}
  function abrirAceptacion(id,row){solicitudActiva=Number(id);el('aceptarCotizacionForm').reset();el('aceptarCotizacionEstado').textContent='';const today=fechaHoyLima();el('compraFechaPrimerLote').min=today;el('compraFechaLimite').min=today;el('compraAdelanto').value='0.00';el('compraImporteAcordado').value=row.importe_cotizado??'';el('compraCantidadPrimerLote').max=String(row.total||1);el('compraCantidadPrimerLote').value=String(row.total||'');actualizarSaldoConfiguracion();actualizarCondicionesSiguientes();abrirModal('aceptarCotizacionModal');}
  function actualizarSaldoConfiguracion(){const total=Number(el('compraImporteAcordado').value),advance=Number(el('compraAdelanto').value);el('compraSaldoConfiguracion').textContent=Number.isFinite(total)&&Number.isFinite(advance)&&total>=advance?'S/ '+(total-advance).toFixed(2):'—';}
  function renderPendientes() {
    return `<div class="ordenes-tarjetas">${grupos.map(g=>`<article class="orden-tarjeta" data-grupo="${g.id_proveedor}">
      <div class="compra-totals"><h3 class="panel-title">${esc(g.razon_social)}</h3><div class="pendientes-proveedor-total"><strong>${formatNumber(g.total)} unidades pendientes</strong><button class="btn-icon-outline pedido-ver-todos" type="button" data-ver-proveedor="${g.id_proveedor}" aria-label="Ver todos los pedidos de ${esc(g.razon_social)}"><i class="bi bi-eye" aria-hidden="true"></i></button></div></div>
      <div class="solicitud-pedidos">${g.ordenes.map(o=>`<div class="solicitud-pedido"><label class="pedido-eleccion"><input type="checkbox" data-orden="${o.id_orden}" ${seleccionPendientes.get(o.id_orden) === false ? '' : 'checked'}><span><strong class="cell-code">${esc(o.codigo)}</strong></span></label><strong>${formatNumber(o.total)} unidades</strong><button class="btn-icon-outline pedido-ver" type="button" data-ver-pedido="${o.id_orden}" aria-label="Ver detalle del pedido ${esc(o.codigo)}"><i class="bi bi-eye" aria-hidden="true"></i></button></div>`).join('')}</div>
      <div class="solicitud-seleccion"><p data-seleccion></p><button class="btn-primary-action" type="button" data-requires-permission="compras.revisar" data-preparar="${g.id_proveedor}">Preparar orden de compra</button></div>
    </article>`).join('')}</div>`;
  }
  function renderGeneradas(ordenes) {
    solicitudesGeneradas=ordenes;
    ordenes=filterSolicitations(ordenes,el('ordenesEstadoFiltro').value);
    const proveedores=new Map();
    for(const orden of ordenes){
      const clave=orden.id_proveedor ?? orden.proveedor;
      if(!proveedores.has(clave))proveedores.set(clave,{nombre:orden.proveedor,ordenes:[],total:0});
      const grupo=proveedores.get(clave);grupo.ordenes.push(orden);grupo.total+=orden.total;
    }
    if(!proveedores.size)return '<p class="panel-note">No hay compras en este estado para esta búsqueda.</p>';
    return `<div class="ordenes-generadas-grupos">${[...proveedores.values()].map((g,index)=>`<section class="ordenes-generadas-proveedor" aria-labelledby="ordenes-proveedor-${index}">
      <header class="ordenes-generadas-encabezado"><h3 id="ordenes-proveedor-${index}">${esc(g.nombre)}</h3><p>${g.ordenes.length} ${g.ordenes.length===1?'orden':'órdenes'}${hayMas||pagina>1?' en esta página':''} · <strong>${formatNumber(g.total)} unidades</strong></p></header>
      <ul class="ordenes-generadas-lista">${g.ordenes.map(o=>`<li class="orden-generada-fila" data-orden-generada="${o.id_solicitud}">
        <div class="orden-generada-identidad"><strong class="cell-code">${esc(o.codigo)}</strong><span>${esc(o.fecha)}</span><span class="badge badge-info">Solicitud: ${esc(o.estado)}</span><span class="badge badge-info">Órdenes: ${esc([...new Set((o.ordenes||[]).map(x=>x.estado))].join(', ')||'Sin estado')}</span></div>
        <strong class="orden-generada-unidades">${formatNumber(o.total)} unidades</strong>
        <div class="orden-generada-acciones"><button class="btn-icon-outline" type="button" data-ver-orden="${o.id_solicitud}" title="Ver detalle" aria-label="Ver detalle de ${esc(o.codigo)}"><i class="bi bi-eye" aria-hidden="true"></i></button>${o.estado==='Generada'?`<button class="btn-primary-action" type="button" data-marcar-enviada="${o.id_solicitud}" data-requires-permission="compras.confirmar">Enviar solicitud a cotizar</button>`:''}${['Enviada','Respondida'].includes(o.estado)?`<button class="btn-primary-action" type="button" data-registrar-respuesta="${o.id_solicitud}" data-requires-permission="compras.revisar">${o.estado==='Enviada'?'Registrar respuesta':'Actualizar respuesta'}</button>`:''}${o.estado==='Respondida'?`<button class="btn-primary-action" type="button" data-aceptar-cotizacion="${o.id_solicitud}" data-requires-permission="compras.revisar">Aceptar cotización</button><button class="btn-danger-action" type="button" data-rechazar-cotizacion="${o.id_solicitud}" data-requires-permission="compras.revisar">Rechazar oferta</button>`:''}${(o.ordenes||[]).filter(x=>x.estado==='Borrador'&&o.estado==='Cerrada'&&o.importe_acordado!=null).map(x=>`<button class="btn-primary-action" type="button" data-enviar-aprobacion="${x.id_orden}" data-requires-permission="compras.confirmar">Enviar ${esc(x.codigo)} a aprobación</button>`).join('')}${(o.ordenes||[]).filter(x=>x.estado==='Pendiente de aprobación').map(x=>`<button class="btn-primary-action" type="button" data-aprobar-orden="${x.id_orden}" data-requires-permission="compras.aprobar">Aprobar ${esc(x.codigo)}</button>`).join('')}${(o.ordenes||[]).some(x=>receiptEligible(x.estado))?`<a class="btn-cancel" href="#/recepciones?solicitud=${o.id_solicitud}" aria-label="Ver recepciones de ${esc(o.codigo)}">Recepciones</a>`:''}${paymentEligible(o.estado,(o.ordenes||[]).map(x=>x.estado))?`<a class="btn-cancel" href="#/pagos?localizar=${o.id_solicitud}" aria-label="Pagos de ${esc(o.codigo)}">Pagos</a>`:''}${(o.ordenes||[]).map(x=>`<a class="btn-secondary-action" href="/api/compras-masivas/ordenes/${x.id_orden}/pdf" download aria-label="Descargar PDF de la orden ${esc(x.codigo)}">PDF de ${esc(x.codigo)}</a>`).join('')}<a class="btn-primary-action" href="/api/compras-masivas/solicitudes/${o.id_solicitud}/pdf" download aria-label="Descargar PDF de la solicitud ${esc(o.codigo)}"><i class="bi bi-download" aria-hidden="true"></i> PDF de solicitud</a></div>${o.motivo_rechazo?`<p class="orden-cotizacion-respuesta"><strong>Oferta rechazada:</strong> ${esc(o.motivo_rechazo)}. El contrato y las necesidades del colegio se conservan.</p><button type="button" class="btn-primary-action" data-preparar-nueva-compra="${o.id_solicitud}" data-requires-permission="compras.revisar">Preparar nueva compra</button>`:''}${o.importe_cotizado!=null?`<p class="orden-cotizacion-respuesta">Cotizado: S/ ${esc(o.importe_cotizado)} · Entrega: ${esc(o.fecha_entrega_ofrecida||`${o.plazo_entrega_dias??'—'} días`)}</p>`:''}${o.importe_acordado!=null?`<p class="orden-cotizacion-respuesta">Aceptado: S/ ${esc(o.importe_acordado)} · Adelanto acordado: S/ ${esc(o.adelanto_acordado||'0.00')} · Primer lote ${esc(o.fecha_primer_lote||'—')} (${esc(o.cantidad_primer_lote||'—')} unidades)</p>`:''}
      </li>`).join('')}</ul>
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
      const {data}=await http(`/api/compras-masivas/${endpoint}?q=${encodeURIComponent(filtro)}&pagina=${next}`);
      if(!root.isConnected||version!==versionBusqueda)return;
      filtroMostrado=filtro;
      pagina=data.pagina;hayMas=data.hayMas;
      if(tab==='pendientes'){
        grupos=data.proveedores;
        results.innerHTML=renderPendientes();
        el('ordenesEstado').textContent=grupos.length?'':'No hay pedidos pendientes para esta búsqueda.';
      }else{
        grupos=[];
        results.innerHTML=renderGeneradas(data.solicitudes);
        el('ordenesEstado').textContent=data.solicitudes.length?'':'No hay órdenes generadas para esta búsqueda.';
      }
      const destino=new URLSearchParams(location.hash.split('?')[1]||'');
      const id=destino.get('localizar');
      if(/^\d+$/.test(id||'')){
        const fila=tab==='pendientes'?results.querySelector('[data-orden="'+id+'"]')?.closest('.solicitud-pedido'):results.querySelector('[data-orden-generada="'+id+'"]');
        if(fila){fila.classList.add('colegio-orden-localizada');fila.scrollIntoView({block:'nearest'});}
      }
      el('ordenesPaginacion').hidden=pagina===1&&!hayMas;
      el('ordenesPagina').textContent=`Página ${pagina}`;
    }catch(error){if(root.isConnected&&version===versionBusqueda){el('ordenesEstado').textContent=error.message;results.replaceChildren();showToast(error.message,'error');}}
    finally{
      controles(false);el('ordenesBuscador').setAttribute('aria-busy','false');
      if(busquedaEnCola&&root.isConnected){busquedaEnCola=false;void cargar();}
    }
  }
  function activarTab(nombre) {
    tab=nombre;
    tabs.forEach((button,index)=>{const active=(index===0)===(nombre==='pendientes');button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;});
    el('pedidosPanel').setAttribute('aria-labelledby',nombre==='pendientes'?'tabPendientes':'tabRealizados');
    el('ordenesFiltroEstadoWrap').hidden=nombre!=='realizadas';
  }
  tabs.forEach((button,index)=>{
    button.addEventListener('click',()=>{if(ocupado||revision||vistaAbierta)return;clearTimeout(temporizadorBusqueda);versionBusqueda++;activarTab(index===0?'pendientes':'realizadas');filtro='';el('ordenesFiltro').value='';el('ordenesLimpiar').hidden=true;void cargar();});
    button.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const target=tabs[event.key==='Home'?0:event.key==='End'?1:1-index];target.focus();target.click();}});
  });
  results.addEventListener('change',event=>{if(event.target.matches('[data-orden]')){seleccionPendientes.set(Number(event.target.dataset.orden),event.target.checked);actualizarSeleccion();}});
  results.addEventListener('click',async event=>{
    const preparar=event.target.closest('[data-preparar]');
    const marcarEnviada=event.target.closest('[data-marcar-enviada]');
    const registrarRespuesta=event.target.closest('[data-registrar-respuesta]');
    const aceptarCotizacion=event.target.closest('[data-aceptar-cotizacion]');
    const rechazarCotizacion=event.target.closest('[data-rechazar-cotizacion]');
    const prepararNuevaCompra=event.target.closest('[data-preparar-nueva-compra]');
    const aprobarOrden=event.target.closest('[data-aprobar-orden]');
    const enviarAprobacion=event.target.closest('[data-enviar-aprobacion]');
    if(ocupado)return;
    if(registrarRespuesta){abrirRespuesta(registrarRespuesta.dataset.registrarRespuesta);return;}
    if(aceptarCotizacion){const row=solicitudesGeneradas.find(x=>Number(x.id_solicitud)===Number(aceptarCotizacion.dataset.aceptarCotizacion));if(row)abrirAceptacion(aceptarCotizacion.dataset.aceptarCotizacion,row);return;}
    if(rechazarCotizacion){rechazoSolicitudActiva=Number(rechazarCotizacion.dataset.rechazarCotizacion);el('rechazarCotizacionForm').reset();el('rechazarCotizacionEstado').textContent='';abrirModal('rechazarCotizacionModal');return;}
    if(prepararNuevaCompra){
      const source=solicitudesGeneradas.find(x=>Number(x.id_solicitud)===Number(prepararNuevaCompra.dataset.prepararNuevaCompra));
      if(!source||source.estado!=='Cerrada'||!source.motivo_rechazo)return;
      const contracts=(source.contratos||[]).filter(id=>Number.isSafeInteger(Number(id))&&Number(id)>0);
      if(!contracts.length){showToast('No se pudo recuperar el contrato de origen. Consulta la solicitud antes de preparar otra compra.','error');return;}
      if(!window.confirm('La oferta fue rechazada. El contrato original y sus necesidades se conservan. Se abrirá su preparación para que revises modelos y cantidades antes de generar una nueva solicitud.'))return;
      window.location.hash=`#/ordenes/nueva?contratos=${encodeURIComponent(contracts.join(','))}`;
      return;
    }
    if(aprobarOrden){if(!window.confirm('¿Aprobar esta orden para que pueda recibirse?'))return;controles(true);try{await http(`/api/compras-masivas/ordenes/${aprobarOrden.dataset.aprobarOrden}/aprobar`,'POST',{});showToast('Orden aprobada.','success');await cargar(pagina);}catch(error){showToast(error.message,'error');}finally{controles(false);}return;}
    if(enviarAprobacion){controles(true);try{await http(`/api/compras-masivas/ordenes/${enviarAprobacion.dataset.enviarAprobacion}/enviar-aprobacion`,'POST',{});showToast('Orden enviada a aprobación.','success');await cargar(pagina);}catch(error){showToast(error.message,'error');}finally{controles(false);}return;}
    if(marcarEnviada){
      const id=Number(marcarEnviada.dataset.marcarEnviada);
      if(!Number.isSafeInteger(id)||id<=0)return;
      if(!window.confirm('Confirma que enviaste la solicitud de cotización al proveedor. La orden seguirá en borrador hasta que se envíe a aprobación.'))return;
      controles(true);estado.textContent='Marcando la solicitud de cotización como enviada…';
      try{
        await http(`/api/compras-masivas/solicitudes/${id}/enviada`,'PATCH',{});
        if(!root.isConnected)return;
        showToast('Solicitud de cotización marcada como enviada.','success');
        await cargar(pagina);
      }catch(error){if(root.isConnected){estado.textContent=error.message;showToast(error.message,'error');}}
      finally{controles(false);}
      return;
    }
    const verPedido=event.target.closest('[data-ver-pedido]');
    const verProveedor=event.target.closest('[data-ver-proveedor]');
    const verOrden=event.target.closest('[data-ver-orden]');
    if(verPedido||verProveedor||verOrden){
      clearTimeout(temporizadorBusqueda);
      const consulta=++consultaVista;vistaAbierta=true;controles(true);el('pedidosPanel').inert=true;
      el('pedidoVista').classList.toggle('orden-consulta',!!verOrden);
      const vistaPdf=el('pedidoVistaPdf');vistaPdf.hidden=true;vistaPdf.removeAttribute('href');
      el('pedido-vista-title').textContent=verOrden?'Detalle de orden de compra':verPedido?'Detalle del pedido':'Todos los pedidos pendientes del proveedor';
      el('pedidoVistaContenido').textContent=verOrden?'Cargando orden…':'Cargando pedidos…';el('pedidoVista').hidden=false;openOverlay('pedidoVista');
      try{
        const url=verOrden?`/api/compras-masivas/solicitudes/${verOrden.dataset.verOrden}`:verPedido?`/api/compras-masivas/pendientes/${verPedido.dataset.verPedido}/detalle`:`/api/compras-masivas/pendientes/proveedor/${verProveedor.dataset.verProveedor}/detalle`;
        const {data}=await http(url);
        if(!root.isConnected||consulta!==consultaVista)return;
        el('pedidoVistaContenido').innerHTML=detalle(data,verOrden?'orden':verProveedor?'proveedor':'pedido');
        if(verOrden){vistaPdf.href=`/api/compras-masivas/solicitudes/${verOrden.dataset.verOrden}/pdf?vista=1`;vistaPdf.hidden=false;}
      }catch(error){if(root.isConnected&&consulta===consultaVista){el('pedidoVistaContenido').innerHTML=`<p role="alert">${esc(error.message)}</p>`;showToast(error.message,'error');}}
      finally{if(consulta===consultaVista)controles(false);}
      return;
    }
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
    if(filtro!==filtroMostrado)void cargar();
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
      activarTab('realizadas');filtro='';el('ordenesFiltro').value='';el('ordenesLimpiar').hidden=true;
      controles(false);showToast('Orden de compra generada','success');await cargar(1);
    }catch(error){if(root.isConnected){estado.textContent=`${error.message} Puedes reintentar esta misma confirmación sin duplicar la solicitud.`;el('solicitudRevisionEstado').textContent=estado.textContent;showToast(error.message,'error');}}
    finally{controles(false);el('solicitudConfirmar').disabled=false;el('solicitudVolver').disabled=false;}
  });
  function buscarAutomatico(inmediato=false){
    filtro=el('ordenesFiltro').value.trim();versionBusqueda++;
    el('ordenesAnterior').disabled=true;el('ordenesSiguiente').disabled=true;
    el('ordenesLimpiar').hidden=!el('ordenesFiltro').value;
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda=setTimeout(()=>{if(!root.isConnected||revision||vistaAbierta)return;if(ocupado)busquedaEnCola=true;else void cargar();},inmediato?0:300);
  }
  el('ordenesFiltro').addEventListener('input',()=>buscarAutomatico());
  el('ordenesLimpiar').addEventListener('click',()=>{el('ordenesFiltro').value='';buscarAutomatico(true);el('ordenesFiltro').focus();});
  el('ordenesBuscador').addEventListener('submit',event=>{event.preventDefault();buscarAutomatico(true);});
  el('pedidoVistaCerrar').addEventListener('click',()=>{
    consultaVista++;vistaAbierta=false;el('pedidosPanel').inert=false;controles(false);closeOverlay('pedidoVista');el('pedidoVista').hidden=true;
    if(filtro!==filtroMostrado)void cargar();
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
  el('ordenesEstadoFiltro').addEventListener('change',()=>{if(tab==='realizadas'){results.innerHTML=renderGeneradas(solicitudesGeneradas);}});
  el('respuestaCotizacionForm').addEventListener('submit',async event=>{
    event.preventDefault();if(ocupado||!solicitudActiva)return;
    const file=el('respuestaDocumento').files[0]||null;
    const payload={clave_operacion:crypto.randomUUID(),importe_cotizado:el('respuestaImporte').value.trim(),fecha_respuesta:el('respuestaFecha').value,
      condiciones_comerciales_cotizadas:el('respuestaCondiciones').value.trim(),fecha_entrega_ofrecida:el('respuestaFechaEntrega').value||null,
      plazo_entrega_dias:el('respuestaPlazo').value||null,observaciones_cotizacion:el('respuestaObservaciones').value.trim()};
    const raw=file?await file.arrayBuffer():new Uint8Array();
    const form=el('respuestaCotizacionForm');form.querySelectorAll('input,textarea,button').forEach(n=>n.disabled=true);
    el('respuestaCotizacionEstado').textContent='Guardando respuesta del proveedor…';
    try{
      const response=await fetch(`/api/compras-masivas/solicitudes/${solicitudActiva}/respondida`,{method:'PATCH',headers:{'Content-Type':'application/octet-stream','X-Cotizacion-Datos':encodeURIComponent(JSON.stringify(payload)),'X-Cotizacion-Nombre':encodeURIComponent(file?.name||''),'X-Cotizacion-Mime':file?.type||''},body:raw,signal:AbortSignal.timeout(30000)});
      const result=await response.json();if(!response.ok)throw Error(result.message||'No se pudo guardar la respuesta.');
      cerrarModal('respuestaCotizacionModal');showToast('Respuesta registrada. La oferta aún requiere aceptación y aprobación gerencial.','success');await cargar(pagina);
    }catch(error){el('respuestaCotizacionEstado').textContent=error.message;showToast(error.message,'error');}
    finally{form.querySelectorAll('input,textarea,button').forEach(n=>n.disabled=false);}
  });
  el('aceptarCotizacionForm').addEventListener('input',()=>{actualizarSaldoConfiguracion();actualizarCondicionesSiguientes();});
  el('aceptarCotizacionForm').addEventListener('submit',async event=>{
    event.preventDefault();if(ocupado||!solicitudActiva)return;
    const payload={importe_acordado:el('compraImporteAcordado').value.trim(),fecha_primer_lote:el('compraFechaPrimerLote').value,
      cantidad_primer_lote:el('compraCantidadPrimerLote').value,condiciones_entregas_siguientes:el('compraCondicionesSiguientes').value.trim(),
      adelanto_acordado:el('compraAdelanto').value.trim(),fecha_limite_pago:el('compraFechaLimite').value||null,observaciones_compra:el('compraObservaciones').value.trim()};
    const form=el('aceptarCotizacionForm');form.querySelectorAll('input,textarea,button').forEach(n=>n.disabled=true);el('aceptarCotizacionEstado').textContent='Guardando configuración…';
    try{await http(`/api/compras-masivas/solicitudes/${solicitudActiva}/aceptar`,'PATCH',payload);cerrarModal('aceptarCotizacionModal');showToast('Cotización aceptada y compra configurada. Aún falta la aprobación gerencial.','success');await cargar(pagina);}
    catch(error){el('aceptarCotizacionEstado').textContent=error.message;showToast(error.message,'error');}
    finally{form.querySelectorAll('input,textarea,button').forEach(n=>n.disabled=false);}
  });
  el('rechazarCotizacionForm').addEventListener('submit',async event=>{
    event.preventDefault();if(ocupado||!rechazoSolicitudActiva)return;
    const motivo_rechazo=el('motivoRechazo').value.trim();if(!motivo_rechazo){el('motivoRechazo').setCustomValidity('Escribe el motivo del rechazo.');el('motivoRechazo').reportValidity();return;}
    const form=el('rechazarCotizacionForm');controles(true);form.querySelectorAll('input,textarea,button').forEach(node=>node.disabled=true);el('rechazarCotizacionEstado').textContent='Guardando el rechazo…';
    try{await http(`/api/compras-masivas/solicitudes/${rechazoSolicitudActiva}/rechazar`,'PATCH',{motivo_rechazo});cerrarModal('rechazarCotizacionModal');showToast('Oferta rechazada. El contrato y las necesidades siguen disponibles para preparar otra compra.','success');await cargar(pagina);}
    catch(error){el('rechazarCotizacionEstado').textContent=error.message;showToast(error.message,'error');}
    finally{form.querySelectorAll('input,textarea,button').forEach(node=>node.disabled=false);controles(false);}
  });
  el('motivoRechazo').addEventListener('input',event=>event.target.setCustomValidity(''));
  for(const [modalId,closeSelector] of [['respuestaCotizacionModal','[data-cerrar-respuesta]'],['aceptarCotizacionModal','[data-cerrar-aceptacion]'],['rechazarCotizacionModal','[data-cerrar-rechazo]']]){
    el(modalId).querySelector(closeSelector).addEventListener('click',()=>cerrarModal(modalId));
    el(modalId).addEventListener('click',event=>{if(event.target===el(modalId))cerrarModal(modalId);});
    el(modalId).addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();cerrarModal(modalId);}});
  }
  el('ordenesAnterior').addEventListener('click',()=>void cargar(pagina-1));
  el('ordenesSiguiente').addEventListener('click',()=>void cargar(pagina+1));
  if(new URLSearchParams(location.hash.split('?')[1]||'').get('vista')==='generadas')activarTab('realizadas');
  const destino=new URLSearchParams(location.hash.split('?')[1]||'');
  if(destino.get('codigo')&&/^\d+$/.test(destino.get('localizar')||'')){
    filtro=destino.get('codigo');el('ordenesFiltro').value=filtro;el('ordenesLimpiar').hidden=false;
  }
  void cargar();
}
