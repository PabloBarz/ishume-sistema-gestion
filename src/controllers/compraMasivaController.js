import { compraMasivaService } from '../services/compraMasivaService.js';
import { generarOrdenCompraPdf } from '../services/ordenCompraPdfService.js';
import { solicitudCotizacionService } from '../services/solicitudCotizacionService.js';
import { anotarAuditoria } from '../services/auditoriaService.js';

async function responder(res, action) {
  try {
    res.set('Cache-Control', 'no-store').json({ success: true, data: await action() });
  } catch (error) {
    if (!error.status) console.error('Compra masiva:', error);
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'No se pudo completar la operación. Reintenta con la misma revisión para evitar duplicados.' });
  }
}

// El archivo viaja como cuerpo binario; los datos del formulario y el nombre, en cabeceras.
function datosCotizacion(req) {
  let datos;
  try{const header=req.get('X-Cotizacion-Datos');if(!header||header.length>8000)throw Error();datos=JSON.parse(decodeURIComponent(header));if(!datos||Array.isArray(datos)||typeof datos!=='object')throw Error();}
  catch{throw Object.assign(new Error('Los datos de respuesta de cotización son inválidos.'),{status:400});}
  let nombre='';try{nombre=req.get('X-Cotizacion-Nombre')?decodeURIComponent(req.get('X-Cotizacion-Nombre')):'';}catch{throw Object.assign(new Error('El nombre del archivo de cotización no es válido.'),{status:400});}
  return {datos,nombre};
}

export const compraMasivaController = {
  async descargarPdf(req, res) {
    try {
      const id = req.params.id;
      if (!/^\d+$/.test(id)) return res.status(400).json({ success: false, message: 'Ingresa un ID válido.' });
      const orden = await compraMasivaService.obtenerOrden(Number(id));
      const pdf = await generarOrdenCompraPdf(orden);
      const codigo = orden.codigo.replace(/[^a-zA-Z0-9_-]/g, '_');
      const proveedor = orden.proveedor.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,80) || 'Proveedor';
      const nombre = orden.version_documento >= 3 ? `${codigo}_${proveedor}`
        : `${orden.version_documento === 2 ? 'Orden-compra' : 'Solicitud-cotizacion'}-${codigo}`;
      anotarAuditoria({ descripcion: `PDF de la orden ${orden.codigo}${req.query.vista === '1' ? ' (vista previa)' : ''}.` });
      res.set('Cache-Control', 'no-store').attachment(`${nombre}.pdf`).type('application/pdf');
      if (req.query.vista === '1') res.set('Content-Disposition', `inline; filename="${nombre}.pdf"`);
      res.send(pdf);
    } catch (error) {
      if (!error.status) console.error('PDF de orden de compra:', error);
      res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'No se pudo generar el PDF de la orden de compra.' });
    }
  },
  pendientes: (req,res) => responder(res,()=>solicitudCotizacionService.pendientes(req.query.q??'',Number(req.query.pagina??1))),
  vistaPedido: (req,res) => responder(res,()=>solicitudCotizacionService.vistaPendientes({id_orden:Number(req.params.id)})),
  vistaProveedor: (req,res) => responder(res,()=>solicitudCotizacionService.vistaPendientes({id_proveedor:Number(req.params.id)})),
  realizadas: (req,res) => responder(res,()=>solicitudCotizacionService.realizadas(req.query.q??'',Number(req.query.pagina??1),req.query.estado??'todas')),
  revisarSolicitud: (req,res) => responder(res,()=>solicitudCotizacionService.revisar(req.body?.ordenes,req.body?.id_proveedor)),
  confirmarSolicitud: (req,res) => responder(res,()=>solicitudCotizacionService.confirmar(req.body)),
  marcarSolicitudEnviada: (req,res) => responder(res,()=>solicitudCotizacionService.marcarEnviada(Number(req.params.solicitudId))),
  responderSolicitud: (req,res) => responder(res,()=>{
    const {datos,nombre}=datosCotizacion(req);
    return solicitudCotizacionService.registrarRespuesta(Number(req.params.solicitudId),datos,req.body,req.get('X-Cotizacion-Mime'),nombre);
  }),
  registrarCotizacion: (req,res) => responder(res,()=>{
    const {datos,nombre}=datosCotizacion(req);
    return solicitudCotizacionService.registrarCotizacion(Number(req.params.solicitudId),datos,req.body,req.get('X-Cotizacion-Mime'),nombre);
  }),
  aprobarSolicitud: (req,res) => responder(res,()=>compraMasivaService.aprobarSolicitud(Number(req.params.solicitudId))),
  aceptarCotizacion: (req,res) => responder(res,()=>solicitudCotizacionService.aceptarCotizacion(Number(req.params.solicitudId), req.body)),
  async archivoCotizacion(req,res) {
    try{const r=await solicitudCotizacionService.archivoCotizacion(Number(req.params.solicitudId));anotarAuditoria({descripcion:`Documento de cotización ${r.archivo_nombre}.`});res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'self'",'Cross-Origin-Resource-Policy':'same-origin','Content-Disposition':"inline; filename*=UTF-8''"+encodeURIComponent(r.archivo_nombre)}).type(r.archivo_mime).sendFile(r.ruta,e=>{if(e&&!res.headersSent)res.status(404).json({message:'Archivo no disponible.'});});}
    catch(e){res.status(e.status||500).json({success:false,message:e.status?e.message:'No se pudo abrir el documento de cotización.'});}
  },
  obtenerSolicitud: (req,res) => responder(res,()=>solicitudCotizacionService.obtener(Number(req.params.solicitudId))),
  buscarOrdenes: (req, res) => responder(res, () => compraMasivaService.buscarOrdenes(req.query.q ?? '', Number(req.query.pagina ?? 1))),
  obtenerOrden: (req, res) => responder(res, () => {
    if (!/^\d+$/.test(req.params.id)) throw Object.assign(new Error('Ingresa un ID de orden válido.'), { status: 400 });
    return compraMasivaService.obtenerOrden(Number(req.params.id));
  }),
  revisar: (req, res) => responder(res, () => compraMasivaService.revisar(req.body?.contratos)),
  confirmar: (req, res) => responder(res, () => compraMasivaService.confirmar(req.body?.token)),
  aprobarOrden: (req, res) => responder(res, () => compraMasivaService.aprobarOrden(Number(req.params.id))),
  enviarOrdenAprobacion: (req, res) => responder(res, () => compraMasivaService.enviarOrdenAprobacion(Number(req.params.id))),
};
