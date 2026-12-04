import {test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {once} from 'node:events';
import {centimos,validarArchivo} from '../public/js/module_compras/pagos.js';
import {validarContenidoArchivo} from '../src/services/archivoPagoService.js';

test('pagos: céntimos exactos, adelanto cero y límites de archivo',()=>{
  assert.equal(centimos('0.10'),10);assert.equal(centimos('1,50'),150);assert.equal(centimos('1500.00'),150000);
  for(const valor of ['',0,-1,'1.001','abc','1e3','Infinity','9007199254740992'])assert.equal(centimos(valor),null);
  assert.equal(centimos('0',true),0);assert.equal(centimos('-1',true),null);
  assert.equal(centimos('9999999999.99'),999999999999);
  assert.equal(centimos('10000000000'),null);
  assert.equal(validarArchivo({name:'cotizacion.pdf',type:'application/pdf',size:10485760}),'');
  assert.ok(validarArchivo({name:'cotizacion.pdf',type:'application/pdf',size:10485761}));
  assert.ok(validarArchivo({name:'cotizacion.exe',type:'application/pdf',size:100}));
});

test('navegador: pagos rediseñados, órdenes reales y guardado pendiente sin escrituras',{skip:!process.env.TEST_CHROME,timeout:45000},async()=>{
  const proveedores=[{id_proveedor:1,razon_social:'LALO'},{id_proveedor:2,razon_social:'Joselito'},{id_proveedor:3,razon_social:'LíderBook'}];
  const ordenes=[
    {id_solicitud:72,id_orden:72,id_proveedor:2,proveedor:'Joselito',codigo:'OC-MAS-000072',colegios:3,total:48,estado:'Generada',ordenes:[{id_orden:72,codigo:'OC-MAS-000072',estado:'Aprobada'}]},
    {id_solicitud:73,id_orden:73,id_proveedor:2,proveedor:'Joselito',codigo:'SC-000073',colegios:1,total:20,estado:'Generada',ordenes:[{id_orden:73,codigo:'SC-000073',estado:'Aprobada'}]},
    {id_solicitud:74,id_orden:74,id_proveedor:1,proveedor:'LALO',codigo:'OC-MAS-000074',colegios:2,total:30,estado:'Generada',ordenes:[{id_orden:74,codigo:'OC-MAS-000074',estado:'Aprobada'}]},
    {id_solicitud:75,id_orden:75,id_proveedor:2,proveedor:'Joselito',codigo:'OC-JOS-0075',colegios:1,total:5,estado:'Generada',ordenes:[{id_orden:75,codigo:'OC-JOS-0075',estado:'Aprobada'}]},
  ];
  const antes=JSON.stringify(ordenes),peticiones=[];
  let edicionHabilitada=false,agruparPrueba=false;
  let habilitado=false,documentosEnviados=0,abonosEnviados=0,archivoSubido=null;
  const economias=new Map();
  const economia=id=>({corregir_abonos:true,correcciones_disponibles:true,correcciones:[],...ordenes.find(o=>o.id_solicitud===id),...(economias.get(id)||{id_solicitud:id,habilitado,documento:null,historial:[],importe:null,abonado:null,saldo:null})});
  const app=express();
  // La integración conserva los catálogos de main y las rutas de Compras.
  const categoria={id_categoria:1,nombre_categoria:'Categoria prueba',estado:1,total_disenios:1,total_modelos:1};
  const diseno={id_diseno:1,id_categoria:1,nombre_diseno:'Diseno prueba',nombre_categoria:categoria.nombre_categoria,estado:1,estado_categoria:1,total_modelos:1};
  const modelo={id_modelo:1,id_diseno:1,id_categoria:1,nombre_modelo:'Modelo catalogo',precio:'25.00',nivel_educativo:'INICIAL',estado:1,estado_diseno:1,estado_categoria:1};
  for(const [endpoint,data] of Object.entries({categorias:[categoria],disenios:[diseno],modelos:[modelo]})){
    app.get('/api/'+endpoint,(req,res)=>res.json({success:true,data}));
  }
  app.use('/api',(req,res,next)=>{peticiones.push({metodo:req.method,url:req.url});if(req.method!=='GET'&&!habilitado)return res.status(405).json({message:'No se permiten escrituras'});next();});
  app.get('/api/colegios-compras',(req,res)=>{
    const q=String(req.query.q||'').normalize('NFD').split('').filter(c=>c.charCodeAt(0)<768||c.charCodeAt(0)>879).join('').toLowerCase();
    if(q==='rapido')return res.json({data:{colegios:[500,88,501].map(id=>({id_contrato:id,id_contrato_api:id,colegio:'Colegio '+id,modelos:2,situaciones:['Sin pedido']})),total:3,pagina:1,paginas:1}});
    if(q==='fallo')return res.status(502).json({message:'No se pudo consultar la API de contratos.'});
    if(q==='paginacion'){
      const pagina=Number(req.query.pagina||1),filtro=req.query.filtro||'todos';
      const lista=Array.from({length:45},(_,i)=>({id_contrato:i+100,id_contrato_api:i+100,colegio:'Colegio '+i,modelos:2,
        situaciones:i%2?['Sin pedido']:['Pedido pendiente','Orden generada']})).filter((c,i)=>filtro==='todos'||(filtro==='sin_pedido'?i%2:!(i%2)));
      return res.json({data:{colegios:lista.slice((pagina-1)*20,pagina*20),total:lista.length,pagina,paginas:Math.ceil(lista.length/20)}});
    }
    const colegios='melchorita'.includes(q)?[{modelos:3,situaciones:['Pedido pendiente','Orden generada'],id_contrato:8,id_contrato_api:88,colegio:'Melchórita'}]:q==='vacio'?[{id_contrato:9,id_contrato_api:89,colegio:'Colegio sin compras'}]:q==='sinpedidos'?[{id_contrato:11,id_contrato_api:91,colegio:'Colegio con modelos sin compras'}]:[ ];res.json({data:{colegios,total:colegios.length,pagina:1,paginas:1,hayMas:false}});
  });
  app.get('/api/colegios-compras/api-88',(req,res)=>res.redirect('/api/colegios-compras/8'));
  app.get('/api/colegios-compras/api-89',(req,res)=>res.redirect('/api/colegios-compras/9'));
  app.get('/api/colegios-compras/api-91',(req,res)=>res.redirect('/api/colegios-compras/11'));
  app.get('/api/colegios-compras/api-:id',async(req,res)=>{
    if(req.params.id==='501')return res.status(502).json({message:'No se pudo consultar el contrato.'});
    if(req.params.id==='500')await new Promise(resolve=>setTimeout(resolve,500));
    res.json({data:{id_contrato_api:Number(req.params.id),colegio:'Colegio '+req.params.id,modelos:1,productos:[{modelo:'Modelo de prueba',cantidad_contratada:10,cantidad_por_solicitar:10,cantidad:0,referencias:[],situacion:'Por solicitar'}]}});
  });
  app.get('/api/colegios-compras/11',(req,res)=>res.json({data:{id_contrato_api:91,colegio:'Colegio con modelos sin compras',modelos:3,proveedores:0,total:0,productos:[1,2,3].map(id=>({modelo:'Modelo con nombre completo largo que debe conservarse sin desbordar la pantalla '+id,categoria:'Book',cantidad_contratada:8,cantidad:0,cantidad_por_solicitar:8,proveedor:'Sin asignar',referencias:[],proveedores:[],situacion:'Por solicitar'}))}}));
  app.get('/api/colegios-compras/:id',(req,res)=>res.json({data:{id_contrato:Number(req.params.id),id_contrato_api:req.params.id==='8'?88:89,colegio:req.params.id==='8'?'Melchórita':'Colegio sin compras',modelos:req.params.id==='8'?3:0,proveedores:req.params.id==='8'?3:0,total:req.params.id==='8'?38:0,productos:req.params.id==='8'?[{id_modelo:1,modelo:'Modelo LALO',proveedor:'LALO',cantidad:10,categoria:'Cuadro',cantidad_contratada:14,cantidad_por_solicitar:4,id_solicitud:72,pedidos:[{id_orden:1,codigo:'OC-LAL-0001'}],codigo:'ORDEN-MAS-LAL-001',referencias:[{id_solicitud:72,codigo:'ORDEN-MAS-LAL-001'}],situacion:'Generada'},{id_modelo:2,modelo:'Modelo Joselito',proveedor:'Joselito',cantidad:22,categoria:'Cuadro',cantidad_contratada:20,cantidad_por_solicitar:0,id_solicitud:73,pedidos:[{id_orden:2,codigo:'OC-JOS-0001'}],codigo:'ORDEN-MAS-JOS-001',referencias:[{id_solicitud:73,codigo:'ORDEN-MAS-JOS-001'}],situacion:'Generada'},{id_modelo:3,modelo:'Anuario',proveedor:'LíderBook',cantidad:6,categoria:'Book',cantidad_contratada:6,cantidad_por_solicitar:0,id_solicitud:null,pedidos:[{id_orden:3,codigo:'OC-LIB-0001'}],codigo:'OC-LIB-0001',referencias:[{id_orden:3,codigo:'OC-LIB-0001'}],situacion:'Pendiente'}]:[]}}));
  app.get('/api/contratos',(req,res)=>res.json({data:{id_contrato:Number(req.query.id),estado_trabajo:'en_proceso',modelos_disponibles:true,pedido_registrado:req.query.id==='88'}}));
  app.get('/api/proveedores',(req,res)=>res.json({data:proveedores}));
  let detallePagoFalla=true;
  app.get('/api/pagos/ordenes/:id',(req,res)=>{if(detallePagoFalla){detallePagoFalla=false;return res.status(503).json({message:'No se pudo consultar el detalle. Reintenta.'});}res.json({data:economia(Number(req.params.id))});});
  app.get('/api/documento-prueba',(req,res)=>res.type('image/jpeg').send(archivoSubido));
  app.post('/api/pagos/ordenes/:id/documento',express.raw({type:'application/octet-stream'}),(req,res)=>{
    documentosEnviados++;const id=Number(req.params.id),p=JSON.parse(decodeURIComponent(req.get('X-Pagos-Datos')));
    const anterior=economias.get(id);
    if(req.body?.length){validarContenidoArchivo(req.body,decodeURIComponent(req.get('X-Pagos-Nombre')),req.get('X-Pagos-Mime'));archivoSubido=req.body;}
    else assert.ok(anterior?.documento,'Correccion conserva el archivo registrado');
    const total=Number(p.importe),pagado=anterior?Number(anterior.abonado):Number(p.adelanto);
    assert.equal(Object.hasOwn(p,'fecha_pago'),false,'El pago usa fecha del servidor');
    assert.equal(Object.hasOwn(p,'fecha_documento'),false,'La fecha del documento no viene del navegador');
    const data={id_solicitud:id,habilitado:true,documento:{version:(anterior?.documento.version||0)+1,nombre:'foto.jpg',mime:'image/jpeg',url:'/api/documento-prueba',fecha_registro:'2026-10-30 12:00:00'},importe:total.toFixed(2),abonado:pagado.toFixed(2),saldo:(total-pagado).toFixed(2),porcentaje:pagado/total*100,estado_economico:'Parcial',historial:anterior?.historial||(pagado>0?[{fecha_pago:'2026-10-30',fecha_registro:'2026-10-30 12:00:00',metodo_pago:p.metodo_pago,monto:pagado.toFixed(2),numero_operacion:null,motivo_anulacion:null}]:[])};economias.set(id,data);res.json({data});
  });
  app.post('/api/pagos/ordenes/:id/abonos',express.json(),(req,res)=>{
    abonosEnviados++;const data=economia(Number(req.params.id)),p=req.body;
    assert.equal(Object.hasOwn(p,'fecha_pago'),false);data.historial.push({...p,id_abono:data.historial.length+1,version_correccion:0,observaciones:data.historial.length===2?'Observacion original':null,fecha_pago:'2026-10-30',fecha_registro:'2026-10-30 12:30:00',monto:p.monto,motivo_anulacion:null});data.abonado=(Number(data.abonado)+Number(p.monto)).toFixed(2);data.saldo=(Number(data.importe)-Number(data.abonado)).toFixed(2);data.porcentaje=Number(data.abonado)/Number(data.importe)*100;data.estado_economico=data.saldo==='0.00'?'Pagado':'Parcial';economias.set(Number(req.params.id),data);res.json({data});
  });
  let correccionesEnviadas=0,fallarCorreccion=true;
  app.patch('/api/pagos/ordenes/:id/abonos/:pagoId',express.json(),(req,res)=>{
    correccionesEnviadas++;
    if(fallarCorreccion){fallarCorreccion=false;return res.status(503).json({message:'Fallo temporal al corregir'});}
    const data=economia(Number(req.params.id)),p=req.body,pago=data.historial.find(a=>a.id_abono===Number(req.params.pagoId));
    assert.ok(pago);assert.equal(p.version_esperada,pago.version_correccion);
    const anterior={...pago},total=Number(data.abonado)-Number(pago.monto)+Number(p.monto);assert.ok(total<=Number(data.importe));
    pago.monto=p.monto;pago.fecha_pago=p.fecha_pago;pago.metodo_pago=p.metodo_pago;assert.equal(Object.hasOwn(p,'observaciones'),false);pago.version_correccion++;
    data.correcciones.push({id_correccion:1,id_pago:pago.id_abono,monto_anterior:anterior.monto,monto_nuevo:pago.monto,fecha_pago_anterior:anterior.fecha_pago,fecha_pago_nueva:pago.fecha_pago,metodo_anterior:anterior.metodo_pago,metodo_nuevo:pago.metodo_pago,motivo:p.motivo,fecha_correccion:'2026-11-07 12:30:00',responsable_identificador:null});
    data.abonado=total.toFixed(2);data.saldo=(Number(data.importe)-total).toFixed(2);economias.set(Number(req.params.id),data);res.json({data});
  });
  app.get('/api/pagos/ordenes',(req,res)=>{
    const normalizar=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const filtro=normalizar(String(req.query.q||'')),pagina=Number(req.query.pagina||1);
    const filas=ordenes.filter(o=>/^(?:OC-MAS-[0-9]+|ORDEN-MAS-[A-Z0-9]+-[0-9]+)$/.test(o.codigo)&&normalizar(o.proveedor+' '+o.codigo).includes(filtro));
    const resumenes=[...new Set(filas.map(o=>o.id_proveedor))].map(id=>{
      const todas=ordenes.filter(o=>o.id_proveedor===id&&/^(?:OC-MAS-[0-9]+|ORDEN-MAS-[A-Z0-9]+-[0-9]+)$/.test(o.codigo));
      const conocidas=todas.map(o=>economias.get(o.id_solicitud)).filter(e=>e?.importe!=null);
      const sumar=k=>conocidas.length?conocidas.reduce((n,e)=>n+Number(e[k]),0).toFixed(2):null;
      return {id_proveedor:id,cantidad:todas.length,cotizadas:conocidas.length,total:sumar('importe'),abonado:sumar('abonado'),saldo:sumar('saldo')};
    });
    res.json({data:{proveedores:resumenes,ordenes:(agruparPrueba?filas:filas.slice(pagina-1,pagina)).map(o=>({...o,...(economias.has(o.id_solicitud)?economia(o.id_solicitud):{})})),pagina,hayMas:!agruparPrueba&&pagina<filas.length,economia_disponible:habilitado,permisos:{editar_cotizacion:edicionHabilitada}}});
  });
  let detalleFalla=false;
  app.get('/api/compras-masivas/ordenes/:id',(req,res)=>{
    if(detalleFalla){detalleFalla=false;return res.status(503).json({message:'No se pudo consultar el detalle. Reintenta.'});}
    const orden=ordenes.find(o=>o.id_orden===Number(req.params.id));
    if(!orden)return res.status(404).json({message:'Orden de compra no encontrada.'});
    res.json({data:{...orden,distribuciones:[{id_contrato:1,id_modelo:1,colegio:'Colegio completo de prueba',modelo:'Modelo real de la orden',cantidad:orden.total}]}});
  });
  app.get('/api/compras-masivas/solicitudes',(req,res)=>{
    const filtro=String(req.query.q||'').toLowerCase(),pagina=Number(req.query.pagina||1);
    const coincidencias=ordenes.filter(o=>o.proveedor.toLowerCase().includes(filtro));
    // Una orden por página obliga a comprobar que se cargue todo el proveedor.
    res.json({data:{pagina,hayMas:pagina<coincidencias.length,solicitudes:coincidencias.slice(pagina-1,pagina)}});
  });
  const index=(await readFile(resolve('public/index.html'),'utf8')).replace(/<link[^>]*https:[^>]*>/g,'');
  app.get('/',(req,res)=>res.type('html').send(index));app.use(express.static(resolve('public')));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const profile=await mkdtemp(join(tmpdir(),'ishume-pagos-ui-'));
  const browser=spawn(process.env.TEST_CHROME,['--headless','--disable-gpu','--no-first-run','--disable-background-timer-throttling','--disable-renderer-backgrounding','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{windowsHide:true,stdio:'ignore'});
  let socket;
  try{
    let port;
    for(let i=0;i<100;i++){try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];break;}catch{await new Promise(r=>setTimeout(r,100));}}
    assert.ok(port);
    const target=await(await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT'})).json();
    socket=new WebSocket(target.webSocketDebuggerUrl);await once(socket,'open');
    let secuencia=0;const pendientes=new Map();
    socket.addEventListener('message',event=>{const mensaje=JSON.parse(event.data);pendientes.get(mensaje.id)?.(mensaje);pendientes.delete(mensaje.id);});
    const call=(method,params={})=>new Promise((done,reject)=>{const id=++secuencia;const limite=setTimeout(()=>reject(Error('CDP sin respuesta: '+method)),15000);pendientes.set(id,res=>{clearTimeout(limite);done(res);});socket.send(JSON.stringify({id,method,params}));});
    await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/#/pagos`});await call('Runtime.enable');
    const resultado=await call('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{
      const el=id=>document.getElementById(id),check=(valor,mensaje)=>{if(!valor)throw Error(mensaje);};
      const wait=async fn=>{for(let i=0;i<150;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Espera agotada');};
      const archivo=(nombre,tipo,contenido)=>{const dt=new DataTransfer();dt.items.add(new File([contenido],nombre,{type:tipo}));el('pagosArchivo').files=dt.files;el('pagosArchivo').dispatchEvent(new Event('change',{bubbles:true}));};
      const importe=(id,valor)=>{el(id).value=valor;el(id).dispatchEvent(new Event('input'));};
      const abrir=async id=>{location.hash='#/pagos?orden='+id;await wait(()=>el('pagosProductos')?.classList.contains('open')&&!el('pagosDetalle').hidden);};
      await wait(()=>el('pagosResultados')?.querySelector('[data-pago-accion="detalle"]'));
      check(el('pagosResultados').querySelectorAll('table').length===1&&[...el('pagosResultados').querySelectorAll('thead th')].map(n=>n.textContent).join(',')==='Orden / Proveedor,Total,Abonado,Saldo,Acciones','Tabla general unica con cinco columnas');
      check(!el('pagosFiltro')&&!el('pagosFiltrosAyuda')&&!el('pagos').querySelector('.page-subtitle')&&!el('topbarTitle').textContent&&el('pagosBusqueda').placeholder==='Buscar proveedor o código...','Encabezado y buscador sin textos ni filtros redundantes');
      check(!el('pagosResultados').querySelector('.pagos-grupo'),'Sin tarjetas por proveedor');
      const acciones=[...el('pagosResultados').querySelectorAll('[data-pago-accion]')];
      check(acciones.length===3&&acciones.every(b=>!b.textContent.trim()&&b.title===b.getAttribute('aria-label')),'Tres iconos con tooltip y etiqueta accesible');
      check(!acciones[0].disabled&&acciones[0].title==='Registrar cotizaci\u00f3n'&&!el('pagosResultados').querySelector('[data-pago-accion="editar"]'),'Sin cotizacion el + registra y el lapiz no edita');
      const menu=el('ordenesMenu');
      check(menu.querySelector('summary .bi-cart')&&[...document.querySelectorAll('.sidebar-nav .nav-item')].filter(n=>n.textContent.trim()==='Compras').length===1,'Un solo menu Compras con carrito');
      check(document.querySelector('[data-page="inventario"]').getAttribute('href')==='#/inventario','Inventario real conserva su acceso independiente');
      check(!el('pagosResultados').querySelector('.bi-truck')&&el('pagosResultados').querySelectorAll('tbody tr button').length===3,'Pagos conserva solo tres acciones sin camion');
      check(document.querySelector('[data-page="pagos"]').classList.contains('active')&&el('ordenesMenu').open,'Sidebar activo');
      el('pagosSiguiente').click();await wait(()=>el('pagosResultados').textContent.includes('OC-MAS-000074'));
      el('pagosBusqueda').value='  JÓS  ';el('pagosBusqueda').dispatchEvent(new Event('input'));
      await wait(()=>el('pagosResultados').textContent.includes('OC-MAS-000072')&&el('pagosPaginacion').hidden);
      check(!el('pagosResultados').textContent.includes('OC-MAS-000074'),'Busqueda parcial sin tildes ni espacios');
      el('pagosBusqueda').value='inexistente';el('pagosBusqueda').dispatchEvent(new Event('input'));
      await wait(()=>el('pagosEstado').textContent==='No se encontraron órdenes');
      el('pagosBusqueda').value='';el('pagosBusqueda').dispatchEvent(new Event('input'));
      await wait(()=>el('pagosResultados').querySelector('[data-pago-accion="detalle"]'));
      el('pagosResultados').querySelector('[data-pago-accion="detalle"]').click();
      await wait(()=>el('pagosEstado')?.textContent.includes('Reintenta.'));
      check(el('pagosResultados').querySelectorAll('[data-pago-accion]').length===3,'Un fallo conserva las acciones y la tabla');
      el('pagosResultados').querySelector('[data-pago-accion="detalle"]').click();await wait(()=>el('pagosProductos')?.classList.contains('open')&&!el('pagosDetalle').hidden);
      check(el('pagosCotizacionForm').hidden&&!el('pagosSeguimiento').hidden,'Ojo sin formulario de edicion');
      el('pagosModalCerrar').click();await wait(()=>!el('pagosGeneral').hidden);
      el('pagosResultados').querySelector('[data-pago-accion="historial"]').click();await wait(()=>!el('pagosProductos').hidden&&!el('pagosHistorialSolo').hidden);
      check(el('pagosHistorialSolo').textContent==='Sin abonos registrados'&&el('pagosSeguimiento').hidden,'Historial vacio sin documento ni resumen');
      el('pagosModalCerrar').click();
      el('pagosModalCerrar').click();
      el('pagosResultados').querySelector('[data-pago-accion="abono"]').click();await wait(()=>el('pagosEstado').textContent.includes('Falta preparar'));
      check(el('pagosProductos').hidden,'Error claro si el esquema no permite persistencia');
      location.hash='#/ordenes/guardadas';await wait(()=>el('tabRealizados')&&!el('tabRealizados').disabled&&el('ordenesBuscador').getAttribute('aria-busy')==='false');
      el('tabRealizados').click();await wait(()=>document.querySelector('a[href="#/pagos?localizar=72"]'));
      let accionesOrden=document.querySelector('[data-ver-orden="72"]').parentElement;
      check(accionesOrden.children.length===3&&!accionesOrden.querySelector('a[target="_blank"]')&&!document.querySelector('.orden-generada-estado'),'Solo ojo, Pagos y descarga sin estado repetido');
      check(accionesOrden.querySelector('a[href="#/pagos?localizar=72"]').textContent==='Pagos'&&accionesOrden.querySelector('a[download]').getAttribute('href')==='/api/compras-masivas/ordenes/72/pdf','Acciones conservan rutas de la orden');
      accionesOrden=document.querySelector('[data-ver-orden="72"]').parentElement;
      accionesOrden.querySelector('[data-ver-orden]').click();await wait(()=>!el('pedidoVista').hidden&&el('pedidoVistaContenido').textContent.includes('Modelo real de la orden'));
      check(!el('pedidoVistaPdf').hidden&&el('pedidoVistaPdf').getAttribute('href')==='/api/compras-masivas/ordenes/72/pdf?vista=1'&&el('pedidoVistaPdf').target==='_blank','PDF individual disponible desde la previsualización');
      el('pedidoVistaCerrar').click();
      document.querySelector('a[href="#/pagos?localizar=72"]').click();
      await wait(()=>document.querySelector('[data-pago-orden="72"].pago-localizado'));
      check(el('pagosProductos').hidden&&!el('pagosGeneral').hidden,'Gestionar localiza fila sin abrir modal');
      location.hash='#/pagos?localizar=74';await wait(()=>document.querySelector('[data-pago-orden="74"].pago-localizado'));
      check(el('pagosProductos').hidden&&el('pagosPagina').textContent.includes('2'),'Localiza fila de otra pagina');
      location.hash='#/pagos?localizar=999';await wait(()=>el('pagosEstado')?.textContent.includes('no encontrada'));
      check(!el('pagosGeneral').hidden&&el('pagosResultados').querySelector('table'),'Orden inexistente conserva tabla');
      location.hash='#/pagos?orden=999';await wait(()=>el('pagosEstado')?.textContent.includes('no encontrada'));
      check(el('pagosProductos').hidden,'No abre un documento inexistente');
      location.hash='#/pagos?orden=0';await wait(()=>el('pagosEstado')?.textContent.includes('no es válido'));
      location.hash='#/pagos?orden=73';await wait(()=>el('pagosEstado')?.textContent.includes('no corresponde'));
      await abrir('72');
      return true;

    })()`});
    assert.equal(resultado.result?.exceptionDetails,undefined,JSON.stringify(resultado.result?.exceptionDetails));
    assert.equal(resultado.result?.result?.value,true);
    assert.ok(peticiones.length>0&&peticiones.every(p=>p.metodo==='GET'),'El prototipo solo consulta');
    assert.ok(peticiones.some(p=>p.url.includes('pagina=2')),'Respeta paginación del endpoint existente');
    assert.equal(JSON.stringify(ordenes),antes,'No modifica los datos de órdenes reales');
    await call('Page.reload');await new Promise(r=>setTimeout(r,300));
    const recarga=await call('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{for(let i=0;i<150;i++){if(document.getElementById('pagosOrden')?.value==='72'&&!document.getElementById('pagosDetalle').hidden)return true;await new Promise(r=>setTimeout(r,25));}return false;})()`});
    assert.equal(recarga.result?.result?.value,true,'Recargar conserva la orden contextual');
    await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    const movil=await call('Runtime.evaluate',{returnByValue:true,expression:'document.documentElement.scrollWidth<=window.innerWidth'});
    assert.equal(movil.result?.result?.value,true,'Sin desbordamiento horizontal en móvil');
    const generalMovil=await call('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{document.getElementById('pagosModalCerrar').click();for(let i=0;i<150;i++){if(document.getElementById('pagosResultados')?.querySelector('[data-pago-accion="detalle"]'))return !document.getElementById('pagosGeneral').hidden&&document.documentElement.scrollWidth<=innerWidth;await new Promise(r=>setTimeout(r,25));}return false;})()`});
    assert.equal(generalMovil.result?.result?.value,true,'Volver a vista general responsive');
    // Backend HTTP simulado para comprobar el frontend habilitado; las transacciones
    // y archivos privados se verifican por separado en pagos-backend.test.js.
    habilitado=true;edicionHabilitada=true;ordenes[0].codigo='ORDEN-MAS-JOS-001';
    await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/#/pagos`});
    await call('Page.reload');
    const financiero=await call('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{
      const el=id=>document.getElementById(id),wait=async f=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,30));}throw Error('Espera financiera agotada');},check=(x,m)=>{if(!x)throw Error(m);};
      await wait(()=>el('pagosResultados')?.querySelector('[data-pago-accion="editar"]'));
      el('pagosResultados').querySelector('[data-pago-accion="abono"]').click();
      await wait(()=>el('pagosGuardar')&&!el('pagosGuardar').disabled&&!el('pagosDetalle').hidden);
      check(el('pagosProductosTitulo').textContent==='Registrar cotizaci\u00f3n'&&el('pagosProveedorNombre').textContent.includes('ORDEN-MAS-JOS-001'),'Titulo y orden seleccionada');
      check(!el('pagosCotizacionResumen').hidden&&el('pagosCotizacionTotal').textContent==='—'&&el('pagosCotizacionSaldo').textContent==='—','Cotizacion vacia sin saldo ficticio');
      check(!el('pagosCotizacionResumen').querySelector('input'),'Resumen de solo lectura');
      const canvas=document.createElement('canvas');canvas.width=720;canvas.height=1600;canvas.getContext('2d').fillRect(0,0,2,2);
      const jpg=await(await fetch(canvas.toDataURL('image/jpeg'))).blob();const dt=new DataTransfer();dt.items.add(new File([jpg],'foto.jpg',{type:'image/jpeg'}));el('pagosArchivo').files=dt.files;el('pagosArchivo').dispatchEvent(new Event('change',{bubbles:true}));
      check(el('pagosAdelanto').value===''&&el('pagosAdelanto').placeholder==='0.00','Adelanto realmente vacio');
      const enlaceAmpliar=el('pagosArchivoVista').querySelector('[data-ampliar-imagen].btn-link'),estiloAmpliar=getComputedStyle(enlaceAmpliar);
      check(estiloAmpliar.borderTopWidth==='0px'&&estiloAmpliar.backgroundColor==='rgba(0, 0, 0, 0)','Ampliar sin apariencia de boton');
      enlaceAmpliar.click();await wait(()=>document.querySelector('.image-lightbox'));document.querySelector('.image-lightbox button').click();
      check(!el('pagosAdelantoCampo').hidden&&!el('pagosAdelanto').readOnly&&el('pagosDatosAdelanto').hidden,'Adelanto opcional disponible');
      el('pagosImporte').value='2000';el('pagosImporte').dispatchEvent(new Event('input'));
      el('pagosAdelanto').value='500';el('pagosAdelanto').dispatchEvent(new Event('input'));el('pagosMetodoAdelanto').value='Yape';
      check(el('pagosCotizacionAbonado').textContent.includes('500.00')&&el('pagosCotizacionSaldo').textContent.includes('1,500.00')&&!el('pagosDatosAdelanto').hidden,'Resumen con adelanto parcial');
      el('pagosArchivoVista').querySelector('[data-quitar-documento]').click();
      check(!el('pagosArchivoVista').children.length&&el('pagosArchivo').value===''&&el('pagosImporte').value==='2000'&&el('pagosAdelanto').value==='500'&&el('pagosMetodoAdelanto').value==='Yape'&&!document.querySelector('.image-lightbox'),'Quitar temporal conserva importes y no amplia');
      el('pagosGuardar').click();check(el('err-pagosArchivo').textContent&&!el('pagosProductos').hidden,'Documento obligatorio despues de quitar');
      const adjuntar=file=>{const t=new DataTransfer();t.items.add(file);el('pagosArchivo').files=t.files;el('pagosArchivo').dispatchEvent(new Event('change'));};
      const mismoArchivo=new File([jpg],'foto.jpg',{type:'image/jpeg'});
      adjuntar(mismoArchivo);check(el('pagosArchivoVista').querySelector('img'),'Reseleccionar mismo archivo');
      el('pagosArchivoVista').querySelector('[data-quitar-documento]').click();
      adjuntar(new File(['%PDF-1.4 ejemplo'],'nota.pdf',{type:'application/pdf'}));check(el('pagosArchivoVista').querySelector('a'),'Vista previa PDF temporal');
      el('pagosArchivoVista').querySelector('[data-quitar-documento]').click();check(!el('pagosArchivoVista').children.length&&el('pagosArchivo').value==='','Quitar PDF');
      adjuntar(mismoArchivo);
      for(const valor of ['-1','2001']){el('pagosAdelanto').value=valor;el('pagosAdelanto').dispatchEvent(new Event('input'));check(el('err-pagosAdelanto').textContent&&el('pagosCotizacionSaldo').textContent==='—','Adelanto invalido neutraliza saldo');}
      el('pagosAdelanto').value='2000';el('pagosAdelanto').dispatchEvent(new Event('input'));check(el('pagosCotizacionSaldo').textContent.includes('0.00'),'Adelanto total muestra saldo cero');
      el('pagosAdelanto').value='500';el('pagosAdelanto').dispatchEvent(new Event('input'));el('pagosMetodoAdelanto').value='';el('pagosGuardar').click();check(el('pagosModalEstado').textContent.includes('método'),'Adelanto exige metodo');
      el('pagosAdelanto').value='';el('pagosAdelanto').dispatchEvent(new Event('input'));check(el('pagosDatosAdelanto').hidden&&!el('pagosMetodoAdelanto').required,'Adelanto vacio equivale a cero');
      for(const valor of ['', '0', '-1']){el('pagosImporte').value=valor;el('pagosImporte').dispatchEvent(new Event('input'));el('pagosGuardar').click();check(!el('pagosProductos').hidden&&el('pagosCotizacionSaldo').textContent==='\u2014','Importe invalido conserva formulario y saldo neutro');}
      el('pagosImporte').value='1500';el('pagosImporte').dispatchEvent(new Event('input'));
      check(el('pagosCotizacionTotal').textContent.includes('1,500.00')&&el('pagosCotizacionSaldo').textContent.includes('1,500.00')&&el('pagosCotizacionAbonado').textContent.includes('0.00'),'Resumen inicial sin crear abonos');
      el('pagosImporte').value='2000';el('pagosImporte').dispatchEvent(new Event('input'));
      check(el('pagosCotizacionTotal').textContent.includes('2,000.00')&&el('pagosCotizacionSaldo').textContent.includes('2,000.00'),'Recalculo inmediato');
      el('pagosImporte').value='1500';el('pagosImporte').dispatchEvent(new Event('input'));
      el('pagosGuardar').click();el('pagosGuardar').click();
      await wait(()=>el('pagosProductos').hidden&&el('pagosResultados').textContent.includes('1,500.00'));
      check([...document.querySelectorAll('.toast-success')].some(t=>t.textContent.includes('Cotizaci\u00f3n registrada')),'Toast de cotizacion');
      check(el('pagosResultados').querySelector('[data-pago-accion="abono"]').title==='Agregar abono','Cotizacion habilita abonos sin pago inicial');
      el('pagosResultados').querySelector('[data-pago-accion="detalle"]').click();await wait(()=>el('pagosSeguimiento')&&!el('pagosSeguimiento').hidden&&!el('pagosProductos').hidden);
      check(el('pagosArchivoGuardado').querySelector('[data-ampliar-imagen]'),'Recupera documento del servidor');
      check(el('pagosHistorial').hidden&&el('pagosUltimoAbono').textContent==='A\u00fan no se registraron abonos','Ojo sin pagos ni historial repetido');
      const historialAntes=el('pagosHistorial').innerHTML,saldoAntes=el('pagosSaldoReal').textContent;
      const detalleAntes=el('pagosProductos'),srcOriginal=el('pagosArchivoGuardado').querySelector('img').src;
      el('pagosArchivoGuardado').querySelector('img').click();await wait(()=>document.querySelector('.image-lightbox-photo')?.style.width);
      const lightbox=document.querySelector('.image-lightbox');
      check(lightbox.querySelector('img').src===srcOriginal&&srcOriginal.endsWith('/api/documento-prueba'),'Usa el archivo original autorizado');
      const rect=lightbox.querySelector('img').getBoundingClientRect();
      lightbox.querySelector('img').dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2}));
      check(document.documentElement.scrollWidth<=innerWidth,'Lightbox no desborda movil');
      lightbox.click();
      check(!document.querySelector('.image-lightbox')&&!document.body.classList.contains('image-lightbox-open'),'Fondo cierra y elimina ampliacion');
      check(el('pagosProductos')===detalleAntes&&!el('pagosSeguimiento').hidden&&el('pagosHistorial').innerHTML===historialAntes&&el('pagosSaldoReal').textContent===saldoAntes,'Conserva consulta, importes e historial al cerrar');
      check(!el('pagosProductos').closest('[inert]'),'Restaura interaccion con el detalle');
      check(!el('pagosProgreso')&&!el('pagosEstadoReal'),'Sin barra ni estado');
      window.prompt=()=>{throw Error('No utilizar prompt');};
      check(el('pagosCotizacionForm').hidden&&!el('pagosCorregir'),'Consulta sin acciones de edicion mezcladas');
      el('pagosModalCerrar').click();
      el('pagosResultados').querySelector('[data-pago-accion="editar"]').click();await wait(()=>!el('pagosProductos').hidden&&!el('pagosCotizacionForm').hidden);check(!el('pagosCotizacionForm').hidden&&!el('pagosMotivoCampo').hidden,'Editar dentro del mismo modal');
      el('pagosArchivoVista').querySelector('[data-quitar-documento]').click();
      el('pagosModalCerrar').click();
      el('pagosResultados').querySelector('[data-pago-accion="editar"]').click();await wait(()=>!el('pagosProductos').hidden&&!el('pagosCotizacionForm').hidden);
      check(el('pagosArchivoVista').querySelector('img')&&el('pagosImporte').value==='1500.00','Cancelar retirada conserva documento e importe originales');
      el('pagosImporte').value='1500';el('pagosMotivo').value='Corregir documento';
      el('pagosImporte').value='1500';el('pagosGuardar').click();el('pagosGuardar').click();
      await wait(()=>el('pagosProductos').hidden&&!el('pagosModalCerrar').disabled);
      check([...document.querySelectorAll('.toast-success')].some(t=>t.textContent.includes('Cambios actualizados'))&&!el('pagosModalEstado').textContent,'Edicion utiliza mensaje global breve');
      el('pagosModalCerrar').click();await wait(()=>el('pagosGeneral')&&!el('pagosGeneral').hidden&&el('pagosResultados')?.querySelector('[data-pago-accion="abono"]'));
      const pagar=async monto=>{
        el('pagosResultados').querySelector('[data-pago-accion="abono"]').click();await wait(()=>!el('pagosProductos').hidden&&!el('pagosAbonoForm').hidden);
        check(el('pagosSeguimiento').hidden&&el('pagosHistorial').hidden,'Abono sin historial mezclado');
        check(!el('pagosAbonoFecha'),'Abono sin fecha manual');
        check(el('pagosAbonoMonto').value===''&&el('pagosAbonoMonto').placeholder==='0.00','Abono vacio para escribir directamente');
        check(el('pagosAbonoGuardar').textContent==='Guardar abono','Accion principal especifica');
        const pie=el('pagosAbonoGuardar').parentElement;
        check(getComputedStyle(pie).justifyContent==='flex-end'&&getComputedStyle(el('pagosModalCerrar')).order==='0'&&getComputedStyle(el('pagosAbonoGuardar')).order==='1','Cancelar y Guardar juntos a la derecha');
        check(getComputedStyle(el('pagosAbonoForm')).rowGap==='10px'&&getComputedStyle(el('pagosAbonoResumen')).borderTopWidth==='0px','Espaciado compacto sin divisor superior');
        check(el('pagosAbonoEstimado').textContent==='—','Abono vacio sin estimacion enganosa');
        const filasAntes=el('pagosResultados').textContent;
        const saldoVisible=Number(el('pagosAbonoResumen').lastElementChild.querySelector('dd').textContent.replace(/[^0-9.]/g,''));
        for(const invalido of ['-1','0','texto','9999999999']) {el('pagosAbonoMonto').value=invalido;el('pagosAbonoMonto').dispatchEvent(new Event('input'));check(el('pagosAbonoEstimado').textContent==='—','Estimacion neutra si abono invalido o excesivo');}
        el('pagosAbonoMonto').value='0.10';el('pagosAbonoMonto').dispatchEvent(new Event('input'));
        check(el('pagosAbonoEstimado').textContent.includes((saldoVisible-0.10).toFixed(2).slice(-3)),'Vista previa precisa en centimos');
        check(el('pagosResultados').textContent===filasAntes,'La estimacion no modifica tabla ni datos persistidos');
        check([...el('pagosAbonoMetodo').options].map(o=>o.value).join(',')===',Yape,Transferencia','Nuevo abono restringe metodos');
        el('pagosAbonoMonto').value='9999999999999';el('pagosAbonoForm').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
        check(el('err-pagosAbonoMonto').textContent&&el('pagosAbonoMonto').getAttribute('aria-invalid')==='true','Error junto al campo sin perder formulario');
        el('pagosAbonoMonto').value=monto;el('pagosAbonoMonto').dispatchEvent(new Event('input'));el('pagosAbonoMetodo').value=monto==='200'?'Transferencia':'Yape';
        check(Number(el('pagosAbonoEstimado').textContent.replace(/[^0-9.]/g,''))===saldoVisible-Number(monto),'Nuevo saldo estimado segun monto real');
        el('pagosAbonoForm').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));el('pagosAbonoForm').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
        await wait(()=>el('pagosProductos').hidden&&el('pagosResultados').getAttribute('aria-busy')!=='true'&&[...document.querySelectorAll('.toast-success')].some(t=>t.textContent.includes('Abono registrado')));
      };
      await pagar('200');
      await pagar('300');check(el('pagosResultados').textContent.includes('1,000.00'),'Dos abonos actualizan tabla sin otra ventana');
      el('pagosResultados').querySelector('[data-pago-accion="detalle"]').click();await wait(()=>el('pagosSeguimiento')&&!el('pagosSeguimiento').hidden&&!el('pagosProductos').hidden);
      check(el('pagosHistorial').hidden,'Sin historial completo en ojo');
      check(el('pagosUltimoAbono').textContent.includes('300.00')&&el('pagosUltimoAbono').textContent.includes('Yape')&&el('pagosUltimoAbono').textContent.includes((await import('/js/utils.js')).formatDate('2026-10-30')),'Ultimo pago con monto metodo y fecha');
      const modalOriginal=el('pagosProductos');el('pagosVerHistorial').click();
      check(el('pagosProductos')===modalOriginal&&!el('pagosHistorialSolo').hidden&&el('pagosSeguimiento').hidden&&el('pagosHistorialSolo').querySelectorAll('.pagos-abono-fila').length===2,'Enlace reutiliza mismo modal e historial de la orden');

      el('pagosModalCerrar').click();el('pagosResultados').querySelector('[data-pago-accion="historial"]').click();await wait(()=>!el('pagosProductos').hidden&&!el('pagosHistorialSolo').hidden);
      check(el('pagosHistorialSolo').querySelectorAll('.pagos-abono-fila').length===2&&el('pagosSeguimiento').hidden&&el('pagosCotizacionForm').hidden,'Historial directo sin resumen ni edicion');
      check([...el('pagosHistorialSolo').querySelectorAll('thead th')].map(n=>n.textContent).join(',')==='Fecha,Importe,Método,Acciones','Columnas de consulta alineadas con sus datos');
      check(Boolean(el('pagosHistorialSolo').querySelector('[data-editar-abono]'))&&!el('pagosHistorialSolo').querySelector('input,select,textarea'),'Historial exclusivamente de consulta sin edicion de abonos');
      el('pagosModalCerrar').click();await wait(()=>el('pagosResultados')?.querySelector('[data-pago-accion="abono"]'));
      el('pagosResultados').querySelector('[data-pago-accion="editar"]').click();await wait(()=>!el('pagosProductos').hidden&&!el('pagosCotizacionForm').hidden);
      check(!el('pagosCotizacionResumen').hidden&&el('pagosCotizacionAbonado').textContent.includes('500.00'),'Edicion recupera abonado real');
      el('pagosImporte').value='1400';el('pagosImporte').dispatchEvent(new Event('input'));
      check(el('pagosCotizacionSaldo').textContent.includes('900.00')&&el('pagosCotizacionTotal').textContent.includes('1,400.00'),'Saldo estimado al editar');
      el('pagosImporte').value='499';el('pagosImporte').dispatchEvent(new Event('input'));el('pagosMotivo').value='Revisar importe';el('pagosGuardar').click();
      check(el('err-pagosImporte').textContent&&el('pagosCotizacionSaldo').textContent==='—'&&!el('pagosProductos').hidden,'No guarda importe menor al abonado');
      el('pagosModalCerrar').click();
      await pagar('1000');check(el('pagosResultados').querySelector('[data-pago-accion="abono"]').disabled,'Saldo cero bloquea nuevos abonos');
      el('pagosResultados').querySelector('[data-pago-accion="historial"]').click();await wait(()=>!el('pagosHistorialSolo').hidden&&!el('pagosProductos').hidden);
      const editarUltimo=()=>el('pagosHistorialSolo').querySelectorAll('[data-editar-abono]')[2];
      editarUltimo().click();check(!el('pagosCorreccionForm').hidden&&el('pagosCorreccionMonto').value==='1000.00','Editar recupera abono en mismo modal');
      el('pagosCorreccionMonto').value='900';el('pagosModalCerrar').click();
      el('pagosResultados').querySelector('[data-pago-accion="historial"]').click();await wait(()=>!el('pagosProductos').hidden&&!el('pagosHistorialSolo').hidden);
      editarUltimo().click();check(el('pagosCorreccionMonto').value==='1000.00','Cancelar no guarda cambios');
      el('pagosCorreccionMotivo').value='Corregir importe y comprobante';
      el('pagosCorreccionMonto').value='1001';el('pagosCorreccionForm').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
      check(el('pagosModalEstado').textContent.includes('no superar'),'Impide superar el total al reemplazar abono');
      el('pagosCorreccionMonto').value='900';el('pagosCorreccionMonto').dispatchEvent(new Event('input',{bubbles:true}));
      el('pagosCorreccionFecha').value='2026-11-06';el('pagosCorreccionMetodo').value='Transferencia';check(!el('pagosCorreccionObservacion'),'Formulario sin campo Observacion');
      check(el('pagosCorreccionSaldo').textContent.includes('100.00'),'Saldo estimado reemplaza monto anterior');
      el('pagosCorreccionGuardar').click();el('pagosCorreccionGuardar').click();await wait(()=>el('pagosModalEstado').textContent.includes('Fallo temporal'));
      check(!el('pagosCorreccionForm').hidden&&el('pagosCorreccionMonto').value==='900'&&el('pagosCorreccionMotivo').value==='Corregir importe y comprobante','Error conserva datos ingresados');
      el('pagosCorreccionGuardar').click();await wait(()=>!el('pagosHistorialSolo').hidden&&el('pagosHistorialSolo').textContent.includes('900.00'));
      check(el('pagosHistorialSolo').querySelectorAll('.pagos-abono-fila').length===3&&!el('pagosHistorialSolo').textContent.includes('Observacion original'),'Edita sin crear otro abono');
      check(el('pagosHistorialSolo').querySelector('.pagos-correcciones')?.textContent.includes('Corregir importe y comprobante'),'Historial de correcciones consultable');
      const tablaHistorial=el('pagosHistorialSolo').querySelector('table'),detalleCorrecciones=tablaHistorial.querySelector('details'),filaCorrecciones=detalleCorrecciones.closest('tr');
      check(tablaHistorial.querySelectorAll('.pagos-correcciones-fila').length===1&&!detalleCorrecciones.open,'Solo abono corregido tiene fila secundaria inicialmente cerrada');
      check(filaCorrecciones.cells[0].colSpan===4&&filaCorrecciones.previousElementSibling.classList.contains('pagos-abono-fila'),'Correcciones debajo del abono con colspan cuatro');
      check(!filaCorrecciones.previousElementSibling.cells[3].querySelector('details')&&filaCorrecciones.previousElementSibling.cells[3].textContent.trim()==='Editar','Acciones contiene solo Editar');
      check(detalleCorrecciones.querySelector('summary').textContent==='Ver correcciones (1)','Enlace de una correccion');
      const posiciones=()=>[...tablaHistorial.querySelectorAll('thead th')].map(n=>{const r=n.getBoundingClientRect();return [r.x,r.width];});const antesExpandir=posiciones();
      detalleCorrecciones.querySelector('summary').click();
      check(detalleCorrecciones.open&&posiciones().every((r,i)=>Math.abs(r[0]-antesExpandir[i][0])<1&&Math.abs(r[1]-antesExpandir[i][1])<1),'Expandir no desplaza ni cambia anchos de columnas');
      detalleCorrecciones.querySelector('summary').click();

      await wait(()=>el('pagosResultados').textContent.includes('100.00'));
      el('pagosModalCerrar').click();
      el('pagosResultados').querySelector('[data-pago-accion="historial"]').click();await wait(()=>!el('pagosProductos').hidden&&!el('pagosHistorialSolo').hidden);
      check(el('pagosHistorialSolo').textContent.includes('900.00'),'Reconsulta conserva datos del backend');
      el('pagosModalCerrar').click();

      return true;
    })()`});
    assert.equal(financiero.result?.exceptionDetails,undefined,JSON.stringify(financiero.result?.exceptionDetails));
    assert.equal(financiero.result?.result?.value,true);
    const auditoriaPrueba=economias.get(72);auditoriaPrueba.correcciones.push({...auditoriaPrueba.correcciones[0],id_correccion:2,motivo:'Segunda correccion de prueba',fecha_correccion:'2026-11-07 12:35:00'});
    const variasCorrecciones=await call('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{const el=id=>document.getElementById(id);el('pagosResultados').querySelector('[data-pago-accion="historial"]').click();for(let i=0;i<150;i++){if(!el('pagosHistorialSolo').hidden&&!el('pagosProductos').hidden)break;await new Promise(r=>setTimeout(r,25));}const tabla=el('pagosHistorialSolo').querySelector('table'),d=tabla.querySelector('details');if(!d||d.open||d.querySelector('summary').textContent!=='Ver correcciones (2)'||d.querySelectorAll('li').length!==2)return false;const antes=[...tabla.querySelectorAll('thead th')].map(n=>n.getBoundingClientRect().width);d.querySelector('summary').click();return [...tabla.querySelectorAll('thead th')].every((n,i)=>Math.abs(n.getBoundingClientRect().width-antes[i])<1)&&d.closest('td').colSpan===4;})()`});
    assert.equal(variasCorrecciones.result?.result?.value,true,'Varias correcciones en fila secundaria sin alterar columnas');
    await call('Runtime.evaluate',{awaitPromise:true,expression:"document.querySelectorAll('.toast-item').forEach(n=>n.remove());new Promise(r=>setTimeout(r,300))"});
    const historialMovil=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(tmpdir(),'ishume-historial-correcciones-mobile.png'),Buffer.from(historialMovil.result.data,'base64'));
    await call('Emulation.setDeviceMetricsOverride',{width:1366,height:900,deviceScaleFactor:1,mobile:false});
    await call('Runtime.evaluate',{awaitPromise:true,expression:'new Promise(r=>setTimeout(r,150))'});
    const historialDesktop=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(tmpdir(),'ishume-historial-correcciones-desktop.png'),Buffer.from(historialDesktop.result.data,'base64'));
    await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await call('Runtime.evaluate',{expression:"document.getElementById('pagosModalCerrar').click()"});
    const formularioCorreccion=await call('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{const el=id=>document.getElementById(id);el('pagosResultados').querySelector('[data-pago-accion="historial"]').click();for(let i=0;i<150;i++){if(!el('pagosHistorialSolo').hidden&&!el('pagosProductos').hidden)break;await new Promise(r=>setTimeout(r,25));}el('pagosHistorialSolo').querySelector('[data-editar-abono]').click();return !el('pagosCorreccionForm').hidden&&el('pagosProductos').getBoundingClientRect().width<=innerWidth;})()`});
    assert.equal(formularioCorreccion.result?.result?.value,true,'Formulario de correccion responsive');
    await call('Runtime.evaluate',{expression:"document.querySelectorAll('.toast-item').forEach(n=>n.remove())"});
    await call('Runtime.evaluate',{awaitPromise:true,expression:'new Promise(r=>setTimeout(r,300))'});
    const correccionMovil=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(tmpdir(),'ishume-correccion-abono-mobile.png'),Buffer.from(correccionMovil.result.data,'base64'));
    await call('Emulation.setDeviceMetricsOverride',{width:1366,height:900,deviceScaleFactor:1,mobile:false});
    await call('Runtime.evaluate',{awaitPromise:true,expression:'new Promise(r=>setTimeout(r,150))'});
    const correccionDesktop=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(tmpdir(),'ishume-correccion-abono-desktop.png'),Buffer.from(correccionDesktop.result.data,'base64'));
    await call('Runtime.evaluate',{expression:"document.getElementById('pagosModalCerrar').click()"});
    await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    agruparPrueba=true;edicionHabilitada=false;
    ordenes.push({...ordenes[0],id_solicitud:76,codigo:'ORDEN-MAS-JOS-002'});
    await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/#/pagos`});await call('Page.reload');
    const listado=await call('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{
      const el=id=>document.getElementById(id),wait=async f=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('Espera listado');},check=(v,m)=>{if(!v)throw Error(m);};
      await wait(()=>document.querySelectorAll('[data-pago-orden]').length===3);
      check(el('pagosResultados').querySelectorAll('table').length===1&&!el('pagosResultados').querySelector('details'),'Una tabla plana sin proveedores desplegables');
      const pendiente=document.querySelector('[data-pago-orden="76"]');
      check(pendiente.textContent.includes('Joselito')&&pendiente.textContent.includes('Sin cotización')&&pendiente.querySelectorAll('[data-pago-accion]').length===3,'Proveedor y estado sin importe con tres acciones');
      check([...pendiente.querySelectorAll('td')].slice(1,4).every(n=>n.textContent==='—'),'No inventa importes sin cotizacion');
      check(!el('pagosResultados').querySelector('[data-pago-accion="editar"]'),'Ediciones siguen ocultas');
      el('pagosBusqueda').value='ORDEN-MAS-JOS-001';el('pagosBusqueda').dispatchEvent(new Event('input'));
      await wait(()=>document.querySelectorAll('[data-pago-orden]').length===1);
      check(document.querySelector('[data-pago-orden="72"]'),'Busqueda por codigo');
      el('pagosBusqueda').value='';el('pagosBusqueda').dispatchEvent(new Event('input'));await wait(()=>document.querySelectorAll('[data-pago-orden]').length===3);
      el('pagosBusqueda').value='JÓS';el('pagosBusqueda').dispatchEvent(new Event('input'));await wait(()=>document.querySelectorAll('[data-pago-orden]').length===2);
      check(!el('pagosResultados').textContent.includes('LALO'),'Busqueda por proveedor ignora tildes');return true;
    })()`});
    assert.equal(listado.result?.exceptionDetails,undefined,JSON.stringify(listado.result?.exceptionDetails));
    const escriturasAntesColegio=peticiones.filter(p=>p.metodo!=='GET').length;
    const colegiosUi=await call('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{
      const el=id=>document.getElementById(id),wait=async f=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('Espera colegios');},check=(v,m)=>{if(!v)throw Error(m);};
      document.querySelector('[data-page="compras/colegios"]').click();await wait(()=>el('colegiosConsultaBusqueda')&&el('pageContainer').getAttribute('aria-busy')==='false');
      check(el('ordenesMenu').open&&document.querySelector('[data-page="compras/colegios"]').classList.contains('active'),'Nueva opcion SPA activa y Compras expandido');
      const volver=async()=>{if(el('colegiosConsultaModal').classList.contains('open'))el('colegiosConsultaModalCerrar').click();await wait(()=>!el('colegiosConsultaModal').classList.contains('open'));};
      const abrirDetalle=async()=>{const boton=el('colegiosConsultaResultados').querySelector('[data-colegio-consulta]'),id=boton.dataset.colegioConsulta;boton.click();await wait(()=>el('colegiosConsultaDetalle')?.dataset.contrato===id&&!el('colegiosConsultaDetalle').hidden);check(!el('colegiosConsultaVistaListado').hidden,'Listado visible en detalle');check(el('colegiosConsultaModal').classList.contains('open')&&!document.querySelector('.colegio-detalle-expandido'),'Detalle en modal, sin expansion inline');};
      const buscar=async texto=>{await volver();el('colegiosConsultaBusqueda').value=texto;el('colegiosConsultaBusqueda').dispatchEvent(new Event('input',{bubbles:true}));await wait(()=>el('colegiosConsultaResultados').querySelector('[data-colegio-consulta]'));};
      await buscar('MELCHÓ');await abrirDetalle();await wait(()=>!el('colegiosConsultaDetalle').hidden);
      check(el('colegiosConsultaDetalle').querySelectorAll('.colegio-modelos-lista').length===1&&el('colegiosConsultaDetalle').querySelectorAll('.colegio-modelo-fila').length===3,'Lista unica con todos los modelos');
      check(!el('colegiosConsultaDetalle').querySelector('.colegio-categoria-separador'),'Sin separadores de categorias');
      check([...el('colegiosConsultaDetalle').querySelectorAll('.colegio-modelo-fila')].every(f=>[...f.querySelectorAll('.colegio-modelo-cifras dt')].map(n=>n.textContent).join(',')==='Contrato,Pendiente'&&f.querySelector('.colegio-modelo-foto')),'Cada modelo con foto, contrato y pendiente');
      check(el('colegiosConsultaDetalle').textContent.includes('22 solicitadas')&&el('colegiosConsultaDetalle').textContent.includes('LALO')&&el('colegiosConsultaDetalle').textContent.includes('Joselito')&&el('colegiosConsultaDetalle').textContent.includes('LíderBook')&&el('colegiosConsultaDetalle').textContent.includes('Pedido pendiente')&&el('colegiosConsultaDetalle').textContent.includes('Generada'),'Resumen y situaciones reales');
      check(!el('colegiosConsultaDetalle').querySelector('input,select,button'),'Consulta sin edicion');
      check(!el('colegiosConsultaDetalle').querySelector('.colegio-consulta-indicadores')&&[...el('colegiosConsultaDetalle').querySelectorAll('.colegio-resumen-dato')].some(n=>n.querySelector('dt').textContent==='Unidades contratadas'&&n.querySelector('dd').textContent==='40'),'Encabezado sin indicadores duplicados');
      check(el('colegiosConsultaDetalle').querySelectorAll('.colegio-modelo-extra').length===1&&el('colegiosConsultaDetalle').querySelector('.colegio-modelo-extra').textContent==='+2 extra','Extras reales sin etiquetas adicionales');
      check(el('colegiosConsultaDetalle').querySelector('.colegio-modelo-fila [data-pendiente]').textContent==='4'&&el('colegiosConsultaDetalle').querySelector('.colegio-modelo-fila').textContent.includes('Generada'),'Orden generada conserva unidades faltantes');
      check([...el('colegiosConsultaDetalle').querySelectorAll('.colegio-resumen-dato')].some(n=>n.querySelector('dt').textContent==='Pendientes'&&n.querySelector('dd').textContent==='4')&&!el('colegiosConsultaDetalle').textContent.includes('Faltan '),'Resumen pendiente y sin textos repetidos');
      const enlaces=[...el('colegiosConsultaDetalle').querySelectorAll('.colegio-orden-link')];
      check(enlaces.length===3,'Codigos seleccionables');
      check(enlaces[0].hash.includes('vista=generadas')&&enlaces[0].hash.includes('localizar=72'),'Destino masiva con ID real');
      check(enlaces[2].hash.includes('vista=pendientes')&&enlaces[2].hash.includes('localizar=3'),'Destino pendiente con ID real');
      await buscar('vacio');await abrirDetalle();await wait(()=>!el('colegiosConsultaDetalle').hidden&&el('colegiosConsultaDetalle').textContent.includes('El contrato no tiene modelos registrados'));
      await buscar('sinpedidos');await abrirDetalle();await wait(()=>!el('colegiosConsultaDetalle').hidden&&el('colegiosConsultaDetalle').querySelectorAll('.colegio-modelo-fila').length===3);
      check(!el('colegiosConsultaDetalle').textContent.includes('Sin asignar')&&!el('colegiosConsultaDetalle').textContent.includes('todavía no tiene pedidos'),'Sin texto redundante');
      check(!el('colegiosConsultaDetalle').querySelector('.colegio-seguimiento')&&[...el('colegiosConsultaDetalle').querySelectorAll('.colegio-resumen-dato')].some(n=>n.querySelector('dt').textContent==='Unidades contratadas'&&n.querySelector('dd').textContent==='24'),'Resumen con unidades contratadas');
      check([...el('colegiosConsultaDetalle').querySelectorAll('.colegio-modelo-fila')].every(f=>f.querySelector('[data-pendiente]').textContent==='8'&&f.textContent.includes('Por solicitar')),'Conserva todos los modelos sin pedidos');
      check(el('colegiosConsultaDetalle').querySelectorAll('.colegio-modelos-lista').length===1&&!el('colegiosConsultaDetalle').querySelector('.colegio-categoria-separador'),'Solo anuarios sin secciones vacías');
      check(document.documentElement.scrollWidth<=innerWidth,'Nombres largos sin desbordamiento movil');
      await volver();el('colegiosConsultaBusqueda').value='sincoincidencia';el('colegiosConsultaBusqueda').dispatchEvent(new Event('input'));await wait(()=>el('colegiosConsultaEstado').textContent==='0 resultados');
      await buscar('paginacion');
      check(el('colegiosConsultaResultados').children.length===20&&el('colegiosConsultaEstado').textContent==='45 resultados','Listado paginado completo');
      el('colegiosConsultaSiguiente').click();await wait(()=>el('colegiosConsultaPagina').textContent==='Página 2 de 3');
      check(el('colegiosConsultaResultados').querySelector('[data-colegio-consulta]').dataset.colegioConsulta==='120','Pagina siguiente consulta registros nuevos');
      document.querySelector('[data-filtro="generada"]').click();await wait(()=>el('colegiosConsultaEstado').textContent==='23 resultados');
      check(el('colegiosConsultaPagina').textContent==='Página 1 de 2'&&el('colegiosConsultaResultados').textContent.includes('Situación mixta'),'Filtro combinado y reinicio pagina');
      el('colegiosConsultaSiguiente').click();await wait(()=>el('colegiosConsultaPagina').textContent.includes('2 de 2'));
      window.scrollTo(0,250);const scrollListado=window.scrollY;
      await abrirDetalle();await volver();
      check(el('colegiosConsultaBusqueda').value==='paginacion'&&document.querySelector('[data-filtro="generada"]').getAttribute('aria-pressed')==='true'&&el('colegiosConsultaPagina').textContent.includes('2 de 2'),'Volver conserva filtro busqueda y pagina');
      check(Math.abs(window.scrollY-scrollListado)<2,'Volver restaura desplazamiento');
      document.querySelector('[data-filtro="sin_pedido"]').click();await wait(()=>el('colegiosConsultaEstado').textContent==='22 resultados');
      check(!el('colegiosConsultaResultados').textContent.includes('Situación mixta'),'Sin pedido muestra situaciones correctas');
      document.querySelector('[data-filtro="todos"]').click();await wait(()=>el('colegiosConsultaEstado').textContent==='45 resultados');
      el('colegiosConsultaBusqueda').value='fallo';el('colegiosConsultaBusqueda').dispatchEvent(new Event('input'));
      await wait(()=>el('colegiosConsultaEstado').textContent.includes('API de contratos'));
      check(!el('colegiosConsultaResultados').children.length&&!el('colegiosConsultaEstado').textContent.includes('0 resultados'),'Error API no se confunde con ausencia de colegios');
      await buscar('MELCHO');await abrirDetalle();await wait(()=>!el('colegiosConsultaDetalle').hidden);
      return document.documentElement.scrollWidth<=innerWidth;
    })()`});
    assert.equal(colegiosUi.result?.exceptionDetails,undefined,JSON.stringify(colegiosUi.result?.exceptionDetails));assert.equal(colegiosUi.result?.result?.value,true);
    const listaMovil=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(tmpdir(),'ishume-colegios-mobile.png'),Buffer.from(listaMovil.result.data,'base64'));
    await call('Emulation.setDeviceMetricsOverride',{width:1366,height:900,deviceScaleFactor:1,mobile:false});
    const sinOverflow=await call('Runtime.evaluate',{returnByValue:true,expression:'document.documentElement.scrollWidth<=innerWidth'});assert.equal(sinOverflow.result.result.value,true);
    const listaDesktop=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(tmpdir(),'ishume-colegios-desktop.png'),Buffer.from(listaDesktop.result.data,'base64'));
    const expansion=await call('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{const el=id=>document.getElementById(id),wait=async f=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('Espera expansion');};el('colegiosConsultaBusqueda').value='rapido';el('colegiosConsultaBusqueda').dispatchEvent(new Event('input'));await wait(()=>document.querySelector('[data-colegio-consulta="500"]'));document.querySelector('[data-colegio-consulta="500"]').click();el('colegiosConsultaModalCerrar').click();document.querySelector('[data-colegio-consulta="88"]').click();await wait(()=>el('colegiosConsultaDetalle')?.dataset.contrato==='88');await new Promise(r=>setTimeout(r,600));if(el('colegiosConsultaDetalle').dataset.contrato!=='88'||!el('colegiosConsultaModal').classList.contains('open'))return false;el('colegiosConsultaModalCerrar').click();if(el('colegiosConsultaModal').classList.contains('open')||!el('colegiosConsultaDetalle').hidden)return false;document.querySelector('[data-colegio-consulta="88"]').click();await wait(()=>el('colegiosConsultaDetalle')?.dataset.contrato==='88');el('colegiosConsultaModalCerrar').click();document.querySelector('[data-colegio-consulta="501"]').click();await wait(()=>el('colegiosConsultaDetalleEstado')?.textContent.includes('No se pudo consultar'));return el('colegiosConsultaDetalle').hidden&&el('colegiosConsultaModal').classList.contains('open')&&!document.querySelector('.colegio-detalle-expandido');})()`});
    assert.equal(expansion.result?.result?.value,true,'Cambio de fila, cierre, reapertura y errores sin respuestas obsoletas');
    assert.equal(peticiones.filter(p=>p.url==='/colegios-compras/api-88').length,1,'Reabrir colegio reutiliza consulta sin solicitudes duplicadas');
    assert.equal(peticiones.filter(p=>p.metodo!=='GET').length,escriturasAntesColegio,'Consultar colegios no realiza escrituras');
    assert.equal(documentosEnviados,2,'Registro y una edicion, sin duplicar por doble clic');assert.equal(abonosEnviados,3,'Un envio por abono');assert.equal(correccionesEnviadas,2,'Fallo y reintento de correccion, sin doble envio');
    const inventarioUi=await call('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression:`(async()=>{
      const wait=async f=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('Espera inventario');};
      const check=(ok,msg)=>{if(!ok)throw Error(msg);};
      document.querySelector('[data-page="inventario"]').click();
      await wait(()=>document.querySelector('.inventory-model-table'));
      check(document.querySelector('[data-page="inventario"]').getAttribute('aria-current')==='page','Sidebar Inventario activo');
      check(document.querySelector('[data-stat="models"]').textContent==='1'&&!document.querySelector('[data-stat="units"]'),'Catalogo sin existencias');
      check(document.querySelector('.inventory-model-table').textContent.includes('25.00'),'Precio del modelo visible');
      document.querySelector('[data-model-action="view"]').click();
      await wait(()=>document.getElementById('inventoryModal').classList.contains('open'));
      document.getElementById('inventoryModalClose').click();
      for(const [tab,selector] of [['categorias','.inventory-category-table'],['disenios','.inventory-design-table'],['modelos','.inventory-model-table']]){
        document.querySelector('[data-catalog="'+tab+'"]').click();await wait(()=>document.querySelector(selector));
        check(document.querySelector(selector+' tbody tr'),'Catalogo '+tab+' renderizado');
      }
      document.querySelector('[data-page="pagos"]').click();await wait(()=>document.getElementById('pagosResultados'));
      check(document.querySelector('[data-page="pagos"]').getAttribute('aria-current')==='page','Regreso a Compras');
      return true;
    })()`});
    assert.equal(inventarioUi.result?.exceptionDetails,undefined,JSON.stringify(inventarioUi.result?.exceptionDetails));
    assert.equal(inventarioUi.result?.result?.value,true,'Inventario y Compras conviven sin errores de importacion');
  }finally{
    socket?.close();browser.kill();server.closeAllConnections();await new Promise(r=>server.close(r));
    await new Promise(r=>setTimeout(r,500));
    assert.ok(profile.startsWith(resolve(tmpdir())+sep+'ishume-pagos-ui-'),'Perfil temporal dentro del directorio previsto');
    await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
});
