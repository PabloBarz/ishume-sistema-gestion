import {http,formatNumber,openOverlay,closeOverlay} from '../utils.js';
import {esc} from './ordenesCompraUi.js';
import {createPagination} from '../components/dataTable.js';

export async function init(){
  const root=document.getElementById('consultarColegios'),el=id=>root.querySelector('#'+id);
  const input=el('colegiosConsultaBusqueda'),resultados=el('colegiosConsultaResultados'),estado=el('colegiosConsultaEstado');
  let consulta=0,seleccion=0,timer,pagina=1,filtro='todos',totalResultados=0;
  // El detalle se muestra en un modal centrado (patrón .modal-overlay + openOverlay/closeOverlay de utils.js).
  const modal=el('colegiosConsultaModal'),detalle=el('colegiosConsultaDetalle'),estadoDetalle=el('colegiosConsultaDetalleEstado');
  const tituloModal=el('colegiosConsultaModalTitulo'),contratoModal=el('colegiosConsultaModalContrato');
  const consultasDetalle=new Map();
  let botonActivo=null;
  function limpiarDetalle(){
    ++seleccion;
    botonActivo?.setAttribute('aria-expanded','false');botonActivo=null;
    detalle.hidden=true;detalle.replaceChildren();delete detalle.dataset.contrato;estadoDetalle.textContent='';
  }
  function cerrarDetalle(){
    if(modal.classList.contains('open'))closeOverlay('colegiosConsultaModal');else limpiarDetalle();
  }
  // Cualquier cierre (Cerrar, X, clic fuera o Escape del router) deja el estado limpio.
  new MutationObserver(()=>{if(!modal.classList.contains('open')&&botonActivo)limpiarDetalle();})
    .observe(modal,{attributes:true,attributeFilter:['class']});
  el('colegiosConsultaModalCerrar').addEventListener('click',cerrarDetalle);
  el('colegiosConsultaModalCerrarIcono').addEventListener('click',cerrarDetalle);
  modal.addEventListener('click',event=>{if(event.target===modal)cerrarDetalle();});
  // El foco permanece dentro del modal mientras está abierto.
  modal.addEventListener('keydown',event=>{
    if(event.key!=='Tab')return;
    const foco=[...modal.querySelectorAll('button:not(:disabled),a[href]')],primero=foco[0],ultimo=foco.at(-1);
    if(event.shiftKey&&document.activeElement===primero){event.preventDefault();ultimo?.focus();}
    else if(!event.shiftKey&&document.activeElement===ultimo){event.preventDefault();primero?.focus();}
  });
  // Foto del catálogo local (imagen_url del backend); si falta o no carga, un marcador neutro.
  const fotoVacia='<span class="colegio-modelo-foto sin-foto"><i class="bi bi-image" aria-hidden="true"></i></span>';
  const fotoModelo=p=>p.imagen_url?`<span class="colegio-modelo-foto"><img src="${esc(p.imagen_url)}" alt="" decoding="async" data-foto-modelo></span>`:fotoVacia;
  detalle.addEventListener('error',event=>{if(event.target.matches?.('img[data-foto-modelo]'))event.target.closest('.colegio-modelo-foto').outerHTML=fotoVacia;},true);
  const claseSituacion=t=>t==='Generada'||t==='Orden generada'?'es-generada':t==='Pedido pendiente'?'es-pendiente':'';
  const dato=(icono,etiqueta,valor,clase='')=>`<div class="colegio-resumen-dato ${clase}"><span class="colegio-resumen-icono" aria-hidden="true"><i class="bi ${icono}"></i></span><dl><dt>${etiqueta}</dt><dd>${valor}</dd></dl></div>`;
  const claveListado='ishume.colegios.listado';
  let anterior={};
  try{anterior=JSON.parse(sessionStorage.getItem(claveListado)||'{}')||{};}catch{}
  input.value=typeof anterior.q==='string'?anterior.q.slice(0,200):'';
  filtro=['todos','sin_pedido','pendiente','generada'].includes(anterior.filtro)?anterior.filtro:'todos';
  pagina=Number.isSafeInteger(anterior.pagina)&&anterior.pagina>0?anterior.pagina:1;
  el('colegiosConsultaFiltros').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filtro===filtro)));
  function guardarListado(){
    try{sessionStorage.setItem(claveListado,JSON.stringify({q:input.value,filtro,pagina,scroll:window.scrollY}));}catch{}
  }
  const vigente=turno=>root.isConnected&&turno===consulta;
  // Tamaño fijo de 20 en el servidor: sin selector de registros por página.
  const paginacion=createPagination(el('colegiosConsultaPaginacion'),{pageSizes:null,unit:['contrato','contratos'],label:'Páginas de contratos',
    ids:{info:'colegiosConsultaPagina',previous:'colegiosConsultaAnterior',next:'colegiosConsultaSiguiente'},onChange:({page})=>{pagina=page;void buscar();}});
  async function buscar(){
    if(!root.isConnected)return;
    cerrarDetalle();
    const turno=++consulta;
    estado.textContent='Consultando colegios…';resultados.setAttribute('aria-busy','true');paginacion.setBusy(true);
    try{
      const params=new URLSearchParams({listado:'1',q:input.value.trim(),filtro,pagina:String(pagina)});
      const {data}=await http('/api/colegios-compras?'+params);
      if(!vigente(turno))return;
      if(!Array.isArray(data.colegios))throw Error('No se pudo leer el listado de colegios.');
      pagina=data.pagina??1;
      resultados.innerHTML=data.colegios.map(c=>`<tr><td><strong>${esc(c.colegio)}</strong><span class="colegio-lista-contrato">Contrato ${esc(c.id_contrato_api??c.id_contrato)}</span></td><td>${formatNumber(c.modelos??0)}</td><td><span class="colegio-modelo-estado" title="${esc((c.situaciones||[]).join(' / '))}">${esc(c.situaciones?.length>1?'Situación mixta':c.situaciones?.[0]||'Sin pedido')}</span></td><td><button type="button" class="colegio-lista-seleccion" data-colegio-consulta="${esc(c.id_contrato_api)}" aria-haspopup="dialog" aria-expanded="false" aria-controls="colegiosConsultaModal" aria-label="Ver detalle de ${esc(c.colegio)}, contrato ${esc(c.id_contrato_api)}">Ver detalle</button></td></tr>`).join('');
      totalResultados=data.total;estado.textContent=formatNumber(totalResultados)+' resultados';
      paginacion.setBusy(false);paginacion.update({page:pagina,pages:data.paginas??1,total:Number(totalResultados)||0});
    }catch(e){if(vigente(turno)){resultados.replaceChildren();estado.textContent=e.message;paginacion.setBusy(false);paginacion.setUnavailable('');}}
    finally{if(vigente(turno))resultados.removeAttribute('aria-busy');}
  }
  function reiniciarBusqueda(){++consulta;++seleccion;clearTimeout(timer);pagina=1;cerrarDetalle();resultados.replaceChildren();}
  input.addEventListener('input',()=>{reiniciarBusqueda();timer=setTimeout(buscar,250);});
  el('colegiosConsultaForm').addEventListener('submit',event=>{event.preventDefault();reiniciarBusqueda();void buscar();});
  el('colegiosConsultaFiltros').addEventListener('click',event=>{
    const boton=event.target.closest('[data-filtro]');if(!boton)return;
    filtro=boton.dataset.filtro;
    el('colegiosConsultaFiltros').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===boton)));
    reiniciarBusqueda();void buscar();
  });
  async function consultar(id,boton){
    if(modal.classList.contains('open'))return;
    limpiarDetalle();guardarListado();
    const turno=++seleccion;
    botonActivo=boton;boton.setAttribute('aria-expanded','true');
    // Mientras llega el detalle, el encabezado usa los datos ya visibles en la fila del listado.
    const fila=boton.closest('tr');
    const situacionGeneral=fila?.querySelector('.colegio-modelo-estado')?.textContent.trim()||'';
    tituloModal.textContent=fila?.querySelector('strong')?.textContent||'Detalle del colegio';
    contratoModal.textContent=fila?.querySelector('.colegio-lista-contrato')?.textContent||'';
    estadoDetalle.textContent='Consultando pedidos…';
    // Al cerrar, closeOverlay devuelve el foco a «Ver detalle» (también al abrir con ?contrato=).
    boton.focus({preventScroll:true});
    openOverlay('colegiosConsultaModal');
    try{
      if(!consultasDetalle.has(id))consultasDetalle.set(id,http('/api/colegios-compras/'+encodeURIComponent(id)).catch(error=>{consultasDetalle.delete(id);throw error;}));
      const {data}=await consultasDetalle.get(id);
      if(!root.isConnected||turno!==seleccion)return;
      detalle.dataset.contrato=String(data.id_contrato_api);estadoDetalle.textContent='';
      tituloModal.textContent=data.colegio;contratoModal.textContent='Contrato '+data.id_contrato_api;
      const contratadas=data.productos.reduce((s,p)=>s+(p.cantidad_contratada??0),0);
      const desconocidas=data.productos.some(p=>p.cantidad_contratada==null);
      const pendientes=data.productos.some(p=>p.cantidad_por_solicitar==null)?null:data.productos.reduce((s,p)=>s+p.cantidad_por_solicitar,0);
      const resumen=`<div class="colegio-consulta-cabecera colegio-detalle-resumen">`
        +dato('bi-grid',data.modelos===1?'Modelo':'Modelos',formatNumber(data.modelos))
        +dato('bi-file-earmark-text','Unidades contratadas',desconocidas?'No disponible':formatNumber(contratadas))
        +(pendientes==null?'':dato('bi-hourglass-split','Pendientes',formatNumber(pendientes),pendientes>0?'con-pendiente':''))
        +(situacionGeneral?dato('bi-flag','Situación',`<span class="colegio-modelo-estado ${claseSituacion(situacionGeneral)}">${esc(situacionGeneral)}</span>`):'')
        +'</div>';
      const tarjeta=p=>{
        const refs=[...new Map((p.referencias||[]).map(r=>[(r.id_solicitud!=null?'s'+r.id_solicitud:'o'+r.id_orden),r])).values()];
        const proveedores=(p.proveedores||[]).map(pr=>pr.nombre);
        const nombres=proveedores.length?proveedores.join(' / '):p.cantidad>0?p.proveedor:'';
        const enlaces=refs.map(r=>`<a class="colegio-orden-link" href="#/ordenes/guardadas?vista=${r.id_solicitud!=null?'generadas':'pendientes'}&localizar=${r.id_solicitud??r.id_orden}&codigo=${encodeURIComponent(r.codigo)}">${esc(r.codigo)}</a>`);
        const referencias=enlaces.length?`<div class="colegio-modelo-referencias">${nombres?`<span class="colegio-modelo-dato"><i class="bi bi-shop" aria-hidden="true"></i>${esc(nombres)}</span>`:''}<span class="colegio-modelo-dato"><i class="bi bi-box-seam" aria-hidden="true"></i>${formatNumber(p.cantidad)} solicitadas</span><span class="colegio-modelo-dato"><i class="bi bi-receipt" aria-hidden="true"></i><span class="colegio-modelo-codigos">${enlaces.join(', ')}</span></span></div>`:'';
        const extra=p.cantidad_contratada==null?0:Math.max(0,p.cantidad-p.cantidad_contratada);
        const situaciones=refs.length?[...new Set(refs.map(r=>r.id_solicitud!=null?'Generada':'Pedido pendiente'))]:[p.situacion];
        const badges=situaciones.map(t=>`<span class="colegio-modelo-estado ${claseSituacion(t)}">${esc(t)}</span>`).join('');
        const pendiente=p.cantidad_por_solicitar;
        return `<li class="colegio-modelo-fila">${fotoModelo(p)}<div class="colegio-modelo-info"><h4>${esc(p.modelo)}</h4>${referencias}${extra>0?`<span class="colegio-modelo-extra">+${formatNumber(extra)} extra</span>`:''}</div>`
          +`<dl class="colegio-modelo-cifras"><div><dt>Contrato</dt><dd>${p.cantidad_contratada==null?'—':formatNumber(p.cantidad_contratada)}</dd></div><div class="${pendiente>0?'con-pendiente':''}"><dt>Pendiente</dt><dd data-pendiente>${pendiente==null?'—':formatNumber(pendiente)}</dd></div></dl>`
          +`<div class="colegio-modelo-estados">${badges}</div></li>`;
      };
      detalle.innerHTML=resumen+(data.productos.length
        ?`<h3 class="colegio-modelos-titulo">Modelos del contrato</h3><ul class="colegio-modelos-lista">${data.productos.map(tarjeta).join('')}</ul>`
        :'<p class="colegio-consulta-vacio">El contrato no tiene modelos registrados.</p>');
      detalle.hidden=false;
    }catch(e){if(root.isConnected&&turno===seleccion)estadoDetalle.textContent=e.message;}
  }
  resultados.addEventListener('click',event=>{
    const boton=event.target.closest('[data-colegio-consulta]');
    if(boton)void consultar('api-'+boton.dataset.colegioConsulta,boton);
  });
  await buscar();
  const destino=new URLSearchParams(location.hash.split('?')[1]||'').get('contrato');
  if(destino!==null){
    if(!/^[1-9]\d*$/.test(destino))estado.textContent='Contrato no válido.';
    else{
      const boton=[...resultados.querySelectorAll('[data-colegio-consulta]')].find(b=>b.dataset.colegioConsulta===destino);
      if(boton)await consultar('api-'+destino,boton);
    }
  }else if(root.isConnected){
    await new Promise(resolve=>requestAnimationFrame(resolve));
    if(root.isConnected)window.scrollTo({top:Number.isFinite(anterior.scroll)?Math.max(0,anterior.scroll):0,behavior:'instant'});
  }
}
