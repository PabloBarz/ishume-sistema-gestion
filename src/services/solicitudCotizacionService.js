import { catalogoModelosSql } from './catalogoCompraService.js';
import { withModelImageUrl } from './modelImageService.js';
import { createHash } from 'node:crypto';
import { pool } from '../config/db.js';
import { siguienteCodigoMasivo } from './serieOrdenMasivaService.js';
import { normalizePurchaseConfiguration, normalizeQuoteRegistration, normalizeSupplierResponseDate, solicitationFilterSql } from './purchaseWorkflowRules.js';
import { hoyLimaIso } from '../../public/js/shared/fechaManual.js';
import { validarContenidoArchivo, almacenarArchivo, borrarArchivo, comprobarArchivo } from './archivoPagoService.js';
import { registrarAuditoria } from './auditoriaService.js';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const entero = n => Number.isInteger(n) && n > 0 && n <= 2147483647;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const patron = value => `%${value.replace(/[=%_]/g, c => `=${c}`)}%`;
function filtro(q, pagina) {
  if (typeof q !== 'string' || q.length > 200 || !Number.isInteger(pagina) || pagina < 1 || pagina > 1000000) throw fail('Búsqueda inválida.');
  return patron(q.trim().toLowerCase());
}
function seleccion(ids, proveedor) {
  if (!entero(proveedor) || !Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => !entero(id)) || new Set(ids).size !== ids.length) throw fail('Selecciona entre 1 y 500 órdenes completas sin repetir, de un mismo proveedor.');
  return [...ids].sort((a,b) => a-b);
}

// Reconstruye el documento desde las relaciones normalizadas. cliente_nombre se excluye
// deliberadamente: es una referencia para Despachos y nunca debe llegar al PDF de proveedor.
async function construirSolicitud(conn, idSolicitud, bloquear = false) {
  const [[cabecera]] = await conn.query(`SELECT s.id_solicitud,s.id_proveedor,s.codigo,s.estado,s.importe_cotizado,
      s.condiciones_comerciales_cotizadas,DATE_FORMAT(s.fecha_entrega_ofrecida,'%Y-%m-%d') AS fecha_entrega_ofrecida,s.plazo_entrega_dias,s.observaciones_cotizacion,
      s.importe_acordado,DATE_FORMAT(s.fecha_limite_pago,'%Y-%m-%d') AS fecha_limite_pago,DATE_FORMAT(s.fecha_primer_lote,'%Y-%m-%d') AS fecha_primer_lote,s.cantidad_primer_lote,
      s.condiciones_entregas_siguientes,s.adelanto_acordado,s.observaciones_compra,
      DATE_FORMAT(COALESCE(s.fecha_envio,s.fecha_emision),'%Y-%m-%d') AS fecha_envio,
      DATE_FORMAT(s.fecha_respuesta,'%Y-%m-%d') AS fecha_respuesta,
      s.archivo_clave,s.archivo_nombre,s.archivo_mime,s.documento_revision,
      DATE_FORMAT(s.fecha_emision,'%d/%m/%Y') AS fecha,p.razon_social AS proveedor
    FROM solicitudes_cotizacion s JOIN proveedores p ON p.id_proveedor=s.id_proveedor
    WHERE s.id_solicitud=? ${bloquear ? 'FOR UPDATE' : ''}`, [idSolicitud]);
  if (!cabecera) throw fail('Solicitud no encontrada.',404);
  const [ordenes] = await conn.query(`SELECT o.id_orden,o.codigo,o.estado,DATE_FORMAT(o.fecha_emision,'%d/%m/%Y') AS fecha
    FROM solicitud_ordenes so JOIN ordenes_compra o ON o.id_orden=so.id_orden
    WHERE so.id_solicitud=? ORDER BY o.id_orden`, [idSolicitud]);
  const ids = ordenes.map(o => o.id_orden);
  let productos=[],distribuciones=[];
  if (ids.length) {
    const [lineas] = await conn.query(`SELECT m.id_modelo,m.imagen_path,m.nombre AS modelo,m.presentacion,
        m.tipo,m.categoria,m.nivel_educativo AS nivel,SUM(od.cantidad_pedida) AS cantidad
      FROM orden_detalles od JOIN ${catalogoModelosSql} m ON m.id_modelo=od.id_modelo
      WHERE od.id_orden IN (?)
      GROUP BY m.id_modelo,m.imagen_path,m.nombre,m.presentacion,m.tipo,m.categoria,m.nivel_educativo
      ORDER BY m.id_modelo`, [ids]);
    productos=lineas.map(p=>({...p,cantidad:Number(p.cantidad)}));
    const [repartos] = await conn.query(`SELECT cr.id_contrato,cr.id_contrato_api,cr.cliente_colegio AS colegio,
        m.id_modelo,m.imagen_path,m.nombre AS modelo,m.presentacion,m.tipo,m.categoria,
        m.nivel_educativo AS nivel,SUM(d.cantidad_asignada) AS cantidad
      FROM orden_distribuciones d JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle
      JOIN ${catalogoModelosSql} m ON m.id_modelo=od.id_modelo
      JOIN contrato_detalles cd ON cd.id_detalle_contrato=d.id_detalle_contrato
      JOIN contratos_referencia cr ON cr.id_contrato=cd.id_contrato
      WHERE od.id_orden IN (?)
      GROUP BY cr.id_contrato,cr.id_contrato_api,cr.cliente_colegio,m.id_modelo,m.imagen_path,
        m.nombre,m.presentacion,m.tipo,m.categoria,m.nivel_educativo
      ORDER BY cr.id_contrato,m.id_modelo`, [ids]);
    distribuciones=repartos.map(d=>({...d,cantidad:Number(d.cantidad)}));
  }
  const total=productos.reduce((s,p)=>s+p.cantidad,0);
  if(ids.length && (!Number.isSafeInteger(total)||total<=0))throw fail('El total de la solicitud no es válido.',409);
  const { archivo_clave: archivoClave, archivo_nombre: archivoNombre, archivo_mime: archivoMime, ...cabeceraPublica } = cabecera;
  return {...cabeceraPublica,version_documento:4,ordenes,productos:productos.map(withModelImageUrl),
    distribuciones:distribuciones.map(withModelImageUrl),total,modelos:productos.length,
    cantidad_ordenes:ordenes.length,colegios:new Set(distribuciones.map(d=>d.id_contrato)).size,
    archivo_cotizacion_nombre:archivoNombre??null,archivo_cotizacion_mime:archivoMime??null,
    archivo_cotizacion_url:archivoClave?`/api/compras-masivas/solicitudes/${idSolicitud}/documento-cotizacion`:null};
}

export const solicitudCotizacionService = {
  async vistaPendientes({id_orden,id_proveedor}={}) {
    if ((id_orden == null) === (id_proveedor == null) || !entero(id_orden ?? id_proveedor)) throw fail('Pedido o proveedor inválido.');
    const conn=await pool.getConnection();
    try {
      await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const [ordenes]=await conn.query(`SELECT o.id_orden,o.codigo,o.id_proveedor,p.razon_social,DATE_FORMAT(o.fecha_emision,'%d/%m/%Y') AS fecha
        FROM ordenes_compra o JOIN proveedores p ON p.id_proveedor=o.id_proveedor
        WHERE ${id_orden != null ? 'o.id_orden' : 'o.id_proveedor'}=? AND o.estado='Borrador'
        AND NOT EXISTS (SELECT 1 FROM solicitud_ordenes s WHERE s.id_orden=o.id_orden) ORDER BY o.id_orden`,[id_orden ?? id_proveedor]);
      if (!ordenes.length) throw fail('No hay pedidos pendientes disponibles para esta consulta.',404);
      const ids=ordenes.map(o=>o.id_orden), proveedor=ordenes[0].id_proveedor;
      if(ordenes.some(o=>o.id_proveedor!==proveedor))throw fail('No se pueden mezclar proveedores.',409);
      const [lineas] = await conn.query(`SELECT od.id_orden,od.id_orden_detalle,od.cantidad_pedida,
        COALESCE(SUM(d.cantidad_asignada),0) AS asignada FROM orden_detalles od
        LEFT JOIN orden_distribuciones d ON d.id_orden_detalle=od.id_orden_detalle
        WHERE od.id_orden IN (?) GROUP BY od.id_orden,od.id_orden_detalle,od.cantidad_pedida`,[ids]);
      if(new Set(lineas.map(l=>l.id_orden)).size!==ids.length||lineas.some(l=>!entero(l.cantidad_pedida)||l.cantidad_pedida!==Number(l.asignada)))throw fail('Revisa las cantidades y distribuciones de las órdenes seleccionadas.',409);
      const [resumenLineas]=await conn.query(`SELECT m.id_modelo,m.imagen_path,m.nombre AS modelo,m.presentacion,m.tipo,
          m.categoria,m.nivel_educativo AS nivel,SUM(od.cantidad_pedida) AS cantidad
        FROM orden_detalles od JOIN ${catalogoModelosSql} m ON m.id_modelo=od.id_modelo
        WHERE od.id_orden IN (?) GROUP BY m.id_modelo,m.imagen_path,m.nombre,m.presentacion,m.tipo,m.categoria,m.nivel_educativo
        ORDER BY m.id_modelo`,[ids]);
      const [distribuciones]=await conn.query(`SELECT cr.id_contrato,cr.id_contrato_api,cr.cliente_colegio AS colegio,
          m.id_modelo,m.imagen_path,m.nombre AS modelo,m.presentacion,m.tipo,m.categoria,m.nivel_educativo AS nivel,
          SUM(d.cantidad_asignada) AS cantidad FROM orden_distribuciones d
        JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle
        JOIN ${catalogoModelosSql} m ON m.id_modelo=od.id_modelo
        JOIN contrato_detalles cd ON cd.id_detalle_contrato=d.id_detalle_contrato
        JOIN contratos_referencia cr ON cr.id_contrato=cd.id_contrato WHERE od.id_orden IN (?)
        GROUP BY cr.id_contrato,cr.id_contrato_api,cr.cliente_colegio,m.id_modelo,m.imagen_path,m.nombre,m.presentacion,m.tipo,m.categoria,m.nivel_educativo
        ORDER BY cr.id_contrato,m.id_modelo`,[ids]);
      const total=resumenLineas.reduce((s,p)=>s+Number(p.cantidad),0);
      const data={id_proveedor:proveedor,proveedor:ordenes[0].razon_social,
        ordenes:ordenes.map(o=>({id_orden:o.id_orden,codigo:o.codigo,fecha:o.fecha})),
        productos:resumenLineas.map(p=>withModelImageUrl({...p,cantidad:Number(p.cantidad)})),
        distribuciones:distribuciones.map(d=>withModelImageUrl({...d,cantidad:Number(d.cantidad)})),total};
      await conn.commit();
      return data;
    } catch(error){await conn.rollback();throw error;}finally{conn.release();}
  },
  async pendientes(q='',pagina=1) {
    const like=filtro(q,pagina);
    const where=`o.estado='Borrador' AND NOT EXISTS (SELECT 1 FROM solicitud_ordenes s WHERE s.id_orden=o.id_orden)
      AND (CONVERT(o.codigo USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '=' OR CONVERT(p.razon_social USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '=')`;
    const [proveedores]=await pool.query(`SELECT DISTINCT p.id_proveedor,p.razon_social FROM ordenes_compra o
      JOIN proveedores p ON p.id_proveedor=o.id_proveedor WHERE ${where} ORDER BY p.razon_social,p.id_proveedor LIMIT 11 OFFSET ?`,[like,like,(pagina-1)*10]);
    const visibles=proveedores.slice(0,10);
    if (!visibles.length) return {proveedores:[],pagina,hayMas:false};
    const [ordenes]=await pool.query(`SELECT o.id_orden,o.codigo,o.id_proveedor,DATE_FORMAT(o.fecha_emision,'%d/%m/%Y') AS fecha,
      (SELECT COALESCE(SUM(od.cantidad_pedida),0) FROM orden_detalles od WHERE od.id_orden=o.id_orden) AS total
      FROM ordenes_compra o JOIN proveedores p ON p.id_proveedor=o.id_proveedor
      WHERE ${where} AND p.id_proveedor IN (?) ORDER BY o.id_orden`,[like,like,visibles.map(p=>p.id_proveedor)]);
    if(!ordenes.length)return {proveedores:[],pagina,hayMas:proveedores.length>10};
    const [colegios]=await pool.query(`SELECT DISTINCT od.id_orden,cd.id_contrato FROM orden_detalles od
      JOIN orden_distribuciones d ON d.id_orden_detalle=od.id_orden_detalle
      JOIN contrato_detalles cd ON cd.id_detalle_contrato=d.id_detalle_contrato WHERE od.id_orden IN (?)`,[ordenes.map(o=>o.id_orden)]);
    return {proveedores:visibles.map(p=>{
      const pedidos=ordenes.filter(o=>o.id_proveedor===p.id_proveedor).map(o=>({...o,total:Number(o.total),colegios:colegios.filter(c=>c.id_orden===o.id_orden).map(c=>c.id_contrato)}));
      return {...p,ordenes:pedidos,total:pedidos.reduce((s,o)=>s+o.total,0),colegios:new Set(pedidos.flatMap(o=>o.colegios)).size};
    }).filter(p=>p.ordenes.length),pagina,hayMas:proveedores.length>10};
  },
  async revisar(ids,proveedor) {
    ids=seleccion(ids,proveedor);
    const conn=await pool.getConnection();
    try {
      await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const [ordenes]=await conn.query(`SELECT o.id_orden,o.id_proveedor,o.estado,p.razon_social,p.estado AS estado_proveedor
        FROM ordenes_compra o JOIN proveedores p ON p.id_proveedor=o.id_proveedor WHERE o.id_orden IN (?) ORDER BY o.id_orden`,[ids]);
      if(ordenes.length!==ids.length)throw fail('Una de las órdenes seleccionadas no existe.',404);
      if(ordenes.some(o=>o.id_proveedor!==proveedor))throw fail('No se pueden mezclar proveedores.');
      if(ordenes.some(o=>o.estado!=='Borrador'||o.estado_proveedor!=='Activo'))throw fail('Las órdenes deben estar en borrador y su proveedor activo.',409);
      const [vinculos]=await conn.query('SELECT id_orden FROM solicitud_ordenes WHERE id_orden IN (?)',[ids]);
      if(vinculos.length)throw fail('Una de las órdenes ya fue incluida en una solicitud. Actualiza los pendientes.',409);
      const data=await this.vistaPendientesInterna(conn,ids,proveedor,ordenes[0].razon_social);
      await conn.commit();
      return {...data,huella:hash(data)};
    }catch(error){await conn.rollback();throw error;}finally{conn.release();}
  },
  async vistaPendientesInterna(conn,ids,proveedor,nombreProveedor) {
    const [lineas]=await conn.query(`SELECT od.id_orden,od.id_orden_detalle,od.cantidad_pedida,
      COALESCE(SUM(d.cantidad_asignada),0) AS asignada FROM orden_detalles od
      LEFT JOIN orden_distribuciones d ON d.id_orden_detalle=od.id_orden_detalle WHERE od.id_orden IN (?)
      GROUP BY od.id_orden,od.id_orden_detalle,od.cantidad_pedida`,[ids]);
    if(new Set(lineas.map(l=>l.id_orden)).size!==ids.length||lineas.some(l=>!entero(l.cantidad_pedida)||l.cantidad_pedida!==Number(l.asignada)))throw fail('Revisa las cantidades y distribuciones de las órdenes seleccionadas.',409);
    const [productos]=await conn.query(`SELECT m.id_modelo,m.imagen_path,m.nombre AS modelo,m.presentacion,m.tipo,m.categoria,
      m.nivel_educativo AS nivel,SUM(od.cantidad_pedida) AS cantidad FROM orden_detalles od
      JOIN ${catalogoModelosSql} m ON m.id_modelo=od.id_modelo WHERE od.id_orden IN (?)
      GROUP BY m.id_modelo,m.imagen_path,m.nombre,m.presentacion,m.tipo,m.categoria,m.nivel_educativo ORDER BY m.id_modelo`,[ids]);
    const [distribuciones]=await conn.query(`SELECT cr.id_contrato,cr.id_contrato_api,cr.cliente_colegio AS colegio,
      m.id_modelo,m.imagen_path,m.nombre AS modelo,m.presentacion,m.tipo,m.categoria,m.nivel_educativo AS nivel,
      SUM(d.cantidad_asignada) AS cantidad FROM orden_distribuciones d
      JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle JOIN ${catalogoModelosSql} m ON m.id_modelo=od.id_modelo
      JOIN contrato_detalles cd ON cd.id_detalle_contrato=d.id_detalle_contrato JOIN contratos_referencia cr ON cr.id_contrato=cd.id_contrato
      WHERE od.id_orden IN (?) GROUP BY cr.id_contrato,cr.id_contrato_api,cr.cliente_colegio,m.id_modelo,m.imagen_path,m.nombre,m.presentacion,m.tipo,m.categoria,m.nivel_educativo
      ORDER BY cr.id_contrato,m.id_modelo`,[ids]);
    const total=productos.reduce((s,p)=>s+Number(p.cantidad),0);
    if(!Number.isSafeInteger(total)||total<=0)throw fail('El total de la solicitud no es válido.');
    const [refs]=await conn.query(`SELECT o.id_orden,o.codigo,DATE_FORMAT(o.fecha_emision,'%d/%m/%Y') AS fecha FROM ordenes_compra o WHERE o.id_orden IN (?) ORDER BY o.id_orden`,[ids]);
    return {id_proveedor:proveedor,proveedor:nombreProveedor,ordenes:refs,
      productos:productos.map(p=>withModelImageUrl({...p,cantidad:Number(p.cantidad)})),
      distribuciones:distribuciones.map(d=>withModelImageUrl({...d,cantidad:Number(d.cantidad)})),total};
  },
  async confirmar({ordenes:entrada,id_proveedor,clave_operacion,huella}={}) {
    const ids=seleccion(entrada,id_proveedor);
    if(typeof clave_operacion!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(clave_operacion)||typeof huella!=='string'||!/^[a-f0-9]{64}$/.test(huella))throw fail('Prepara la solicitud antes de confirmar.');
    const conn=await pool.getConnection();let locked=false,codigoLocked=false;
    try {
      const [[lock]]=await conn.query('SELECT GET_LOCK(?,15) AS adquirido',[`ishume_solicitud_${clave_operacion}`]);
      if(lock.adquirido!==1)throw fail('La solicitud está procesándose. Reintenta con la misma revisión.',409);locked=true;
      const [[existente]]=await conn.query('SELECT id_solicitud,id_proveedor,codigo,estado,huella FROM solicitudes_cotizacion WHERE clave_operacion=?',[clave_operacion]);
      if(existente){
        const [asociadas]=await conn.query('SELECT id_orden FROM solicitud_ordenes WHERE id_solicitud=? ORDER BY id_orden',[existente.id_solicitud]);
        const idsGuardados=asociadas.map(o=>o.id_orden);
        if(existente.huella!==huella||existente.id_proveedor!==id_proveedor||JSON.stringify(idsGuardados)!==JSON.stringify(ids))throw fail('Esta operación ya corresponde a otra selección.',409);
        return {...await construirSolicitud(conn,existente.id_solicitud),repetida:true};
      }
      const [[codigoLock]]=await conn.query("SELECT GET_LOCK('ishume_codigo_orden_masiva',15) AS adquirido");
      if(codigoLock.adquirido!==1)throw fail('Hay otra orden masiva en proceso. Reintenta con esta revisión.',409);
      codigoLocked=true;
      await conn.beginTransaction();
      const data=await this.vistaPendientesInterna(conn,ids,id_proveedor,(await conn.query('SELECT razon_social FROM proveedores WHERE id_proveedor=? FOR UPDATE',[id_proveedor]))[0][0]?.razon_social);
      if(hash(data)!==huella)throw fail('Las órdenes cambiaron. Revisa la selección nuevamente.',409);
      const [[fecha]]=await conn.query("SELECT DATE_FORMAT(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'),'%d/%m/%Y') AS fecha");
      const codigo=await siguienteCodigoMasivo(conn,id_proveedor,data.proveedor);
      const [insert]=await conn.query(`INSERT INTO solicitudes_cotizacion (codigo,id_proveedor,fecha_emision,clave_operacion,huella)
        VALUES (?,?,DATE(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')),?,?)`,[codigo,id_proveedor,clave_operacion,huella]);
      for(const id of ids)await conn.query('INSERT INTO solicitud_ordenes (id_solicitud,id_orden) VALUES (?,?)',[insert.insertId,id]);
      await registrarAuditoria(conn,{id_entidad:insert.insertId,descripcion:`Solicitud ${codigo} confirmada para ${data.proveedor}.`,
        despues:{codigo,estado:'Generada',id_proveedor,proveedor:data.proveedor,ordenes:data.ordenes?.map(o=>o.codigo)??ids}});
      await conn.commit();
      const documento={...data,id_solicitud:insert.insertId,codigo,fecha:fecha.fecha,estado:'Generada',version_documento:4};
      return {...resumen(documento),repetida:false};
    }catch(error){await conn.rollback();if(error.code==='ER_BAD_FIELD_ERROR'&&/ultimo_orden_masiva|prefijo_orden_masiva/.test(error.message))throw fail('Faltan las columnas de numeración en proveedores (prefijo_orden_masiva y ultimo_orden_masiva).',503);if(error.code==='ER_DUP_ENTRY'&&error.message.includes('uq_proveedor_prefijo_masivo'))throw fail('El prefijo de este proveedor ya pertenece a otro proveedor. Revisa su configuración.',409);if(error.code==='ER_DUP_ENTRY')throw fail('Una orden ya pertenece a otra solicitud. Actualiza los pendientes.',409);throw error;}
    finally{try{try{if(codigoLocked)await conn.query("SELECT RELEASE_LOCK('ishume_codigo_orden_masiva')");}finally{if(locked)await conn.query('SELECT RELEASE_LOCK(?)',[`ishume_solicitud_${clave_operacion}`]);}}finally{conn.release();}}
  },
  // Búsqueda y estado se aplican en SQL antes de paginar; el total y las páginas
  // corresponden al resultado filtrado y una página fuera de rango se ajusta a la última.
  async realizadas(q='',pagina=1,estado='todas') {
    const like=filtro(q,pagina);
    const condicion=solicitationFilterSql(estado);
    if(!condicion)throw fail('Filtro de estado no válido.');
    const desde=`FROM solicitudes_cotizacion s JOIN proveedores p ON p.id_proveedor=s.id_proveedor
      WHERE (CONVERT(s.codigo USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '='
        OR CONVERT(p.razon_social USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '=')
        AND ${condicion.sql}`;
    const params=[like,like,...condicion.params];
    const [[conteo]]=await pool.query(`SELECT COUNT(*) AS total ${desde}`,params);
    const total=Number(conteo?.total||0),porPagina=20;
    const paginas=Math.max(1,Math.ceil(total/porPagina)),actual=Math.min(pagina,paginas);
    const [rows]=total?await pool.query(`SELECT s.id_solicitud ${desde} ORDER BY s.id_solicitud DESC LIMIT ? OFFSET ?`,
      [...params,porPagina,(actual-1)*porPagina]):[[]];
    const solicitudes=[];
    for(const row of rows)solicitudes.push(resumen(await construirSolicitud(pool,row.id_solicitud)));
    return {solicitudes,pagina:actual,paginas,total,porPagina,hayMas:actual<paginas};
  },
  async marcarEnviada(id) {
    if(!entero(Number(id)))throw fail('ID de solicitud invÃ¡lido.');
    const conn=await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[solicitud]]=await conn.query('SELECT id_solicitud,estado FROM solicitudes_cotizacion WHERE id_solicitud=? FOR UPDATE',[Number(id)]);
      if(!solicitud)throw fail('Orden de compra no encontrada.',404);
      const [ordenes]=await conn.query(`SELECT o.id_orden,o.estado FROM solicitud_ordenes so
        JOIN ordenes_compra o ON o.id_orden=so.id_orden WHERE so.id_solicitud=? ORDER BY o.id_orden FOR UPDATE`,[Number(id)]);
      if(!ordenes.length)throw fail('La orden consolidada no tiene pedidos internos.',409);

      const yaEnviada=solicitud.estado==='Enviada'&&ordenes.every(o=>o.estado==='Borrador');
      if(!yaEnviada){
        if(solicitud.estado!=='Generada'||ordenes.some(o=>o.estado!=='Borrador'))
          throw fail('Solo se pueden marcar como enviadas órdenes generadas que sigan en borrador.',409);
        await conn.query("UPDATE solicitudes_cotizacion SET estado='Enviada',fecha_envio=COALESCE(fecha_envio,DATE(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'))) WHERE id_solicitud=?",[Number(id)]);
        await registrarAuditoria(conn,{id_entidad:Number(id),descripcion:'Solicitud marcada como enviada al proveedor.',
          antes:{estado:solicitud.estado},despues:{estado:'Enviada'}});
      }
      await conn.commit();
      return {id_solicitud:Number(id),estado:'Enviada',repetida:yaEnviada};
    }catch(error){await conn.rollback();throw error;}finally{conn.release();}
  },
  async registrarRespuesta(id, { importe_cotizado, condiciones_comerciales_cotizadas, fecha_entrega_ofrecida, plazo_entrega_dias, fecha_respuesta, observaciones_cotizacion, clave_operacion } = {}, buffer, mime, nombre) {
    if (!entero(Number(id))) throw fail('ID de solicitud inválido.');
    const importe = Number(importe_cotizado);
    if (!Number.isFinite(importe) || importe <= 0 || !/^\d+(?:\.\d{1,2})?$/.test(String(importe_cotizado))) throw fail('El importe cotizado debe ser mayor que cero y tener hasta dos decimales.');
    const fechaEntrega = fecha_entrega_ofrecida || null;
    if (fechaEntrega && !/^\d{4}-\d{2}-\d{2}$/.test(fechaEntrega)) throw fail('La fecha de entrega ofrecida no es válida.');
    if(fechaEntrega){const [y,m,d]=fechaEntrega.split('-').map(Number),date=new Date(Date.UTC(y,m-1,d));if(date.getUTCFullYear()!==y||date.getUTCMonth()!==m-1||date.getUTCDate()!==d)throw fail('La fecha de entrega ofrecida no es válida.');}
    // El formulario ya no envía el plazo en días; la API lo sigue aceptando y, si se omite, se conserva el valor guardado.
    const plazoEnviado = plazo_entrega_dias !== undefined;
    const plazoRecibido = plazo_entrega_dias == null || plazo_entrega_dias === '' ? null : Number(plazo_entrega_dias);
    if (plazoRecibido !== null && (!Number.isSafeInteger(plazoRecibido) || plazoRecibido <= 0)) throw fail('El plazo ofrecido debe ser un número de días mayor que cero.');
    const condiciones = typeof condiciones_comerciales_cotizadas === 'string' ? condiciones_comerciales_cotizadas.trim() : '';
    const observaciones = typeof observaciones_cotizacion === 'string' ? observaciones_cotizacion.trim() : '';
    if (condiciones.length > 2000 || observaciones.length > 2000) throw fail('Las condiciones y observaciones admiten hasta 2000 caracteres.');
    if (typeof clave_operacion !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(clave_operacion)) throw fail('Genera una clave de operación válida para registrar la respuesta.');
    const hasFile=Buffer.isBuffer(buffer)&&buffer.length>0;
    const meta=hasFile?validarContenidoArchivo(buffer,nombre,mime):null;
    const conn = await pool.getConnection(); let uploaded=null, oldFile=null, saved=false;
    try {
      await conn.beginTransaction();
      const [[sol]] = await conn.query("SELECT estado,DATE_FORMAT(COALESCE(fecha_envio,fecha_emision),'%Y-%m-%d') AS fecha_envio,plazo_entrega_dias,archivo_clave,documento_operacion,documento_huella,documento_revision FROM solicitudes_cotizacion WHERE id_solicitud=? FOR UPDATE", [Number(id)]);
      if (!sol) throw fail('Solicitud no encontrada.', 404);
      if (!['Enviada','Respondida'].includes(sol.estado)) throw fail('Solo se puede responder una solicitud enviada o corregir una respuesta abierta.', 409);
      const plazo = plazoEnviado ? plazoRecibido : (sol.plazo_entrega_dias ?? null);
      if (!fechaEntrega && plazo === null) throw fail('Indica la fecha estimada de entrega ofrecida.');
      const fechaRespuesta=normalizeSupplierResponseDate(fecha_respuesta,sol.fecha_envio);
      const huella=createHash('sha256').update(JSON.stringify({id:Number(id),importe,condiciones,fechaEntrega,plazo,fechaRespuesta,observaciones,sha:meta?.sha??null})).digest('hex');
      if(sol.documento_operacion===clave_operacion){
        if(sol.documento_huella!==huella)throw fail('La clave de operación ya corresponde a otra respuesta.',409);
        await conn.commit(); return {id_solicitud:Number(id),estado:sol.estado,repetida:true};
      }
      const [ordenes] = await conn.query('SELECT o.id_orden,o.estado FROM solicitud_ordenes so JOIN ordenes_compra o ON o.id_orden=so.id_orden WHERE so.id_solicitud=? ORDER BY o.id_orden', [Number(id)]);
      if (!ordenes.length || ordenes.some(o => o.estado !== 'Borrador')) throw fail('Las órdenes asociadas ya no están disponibles para aprobación.', 409);
      if(meta)uploaded=await almacenarArchivo(buffer,meta);
      oldFile=hasFile?sol.archivo_clave:null;
      await conn.query(`UPDATE solicitudes_cotizacion SET estado=IF(estado='Enviada','Respondida',estado),importe_cotizado=?,
        condiciones_comerciales_cotizadas=?,fecha_entrega_ofrecida=?,plazo_entrega_dias=?,observaciones_cotizacion=?,
        archivo_clave=COALESCE(?,archivo_clave),archivo_nombre=COALESCE(?,archivo_nombre),archivo_mime=COALESCE(?,archivo_mime),
        documento_revision=documento_revision+IF(? IS NULL,0,1),documento_operacion=?,documento_huella=?,
        fecha_registro_documento=CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'),fecha_respuesta=? WHERE id_solicitud=?`,
        [importe, condiciones || null, fechaEntrega, plazo, observaciones || null,uploaded,meta?.nombre??null,meta?.tipo??null,uploaded,clave_operacion,huella,fechaRespuesta,Number(id)]);
      await registrarAuditoria(conn,{id_entidad:Number(id),descripcion:'Respuesta del proveedor registrada.',
        antes:{estado:sol.estado},
        despues:{estado:sol.estado==='Enviada'?'Respondida':sol.estado,importe_cotizado:importe,fecha_entrega_ofrecida:fechaEntrega,
          plazo_entrega_dias:plazo,fecha_respuesta:fechaRespuesta,documento:meta?.nombre??null}});
      await conn.commit();
      saved=true;
      if(oldFile&&oldFile!==uploaded)await borrarArchivo(oldFile).catch(()=>{});
      return { id_solicitud: Number(id), estado: 'Respondida', ordenes: ordenes.map(o => Number(o.id_orden)), siguiente_estado_orden: 'Borrador',archivo_nombre:meta?.nombre??null };
    } catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); if(uploaded&&!saved)await borrarArchivo(uploaded).catch(()=>{}); }
  },
  async aceptarCotizacion(id, configuracion = {}) {
    if (!entero(Number(id))) throw fail('ID de solicitud inválido.');
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[sol]] = await conn.query(`SELECT estado,importe_cotizado,importe_acordado,DATE_FORMAT(fecha_limite_pago,'%Y-%m-%d') AS fecha_limite_pago,
        DATE_FORMAT(fecha_primer_lote,'%Y-%m-%d') AS fecha_primer_lote,cantidad_primer_lote,condiciones_entregas_siguientes,adelanto_acordado,observaciones_compra
        FROM solicitudes_cotizacion WHERE id_solicitud=? FOR UPDATE`, [Number(id)]);
      if (!sol) throw fail('Solicitud no encontrada.', 404);
      const [ordenes] = await conn.query(`SELECT o.id_orden,o.estado FROM solicitud_ordenes so
        JOIN ordenes_compra o ON o.id_orden=so.id_orden WHERE so.id_solicitud=? ORDER BY o.id_orden FOR UPDATE`, [Number(id)]);
      if (!ordenes.length) throw fail('La solicitud no tiene órdenes asociadas.',409);
      const ids=ordenes.map(o=>o.id_orden);
      const [[totales]]=await conn.query('SELECT COALESCE(SUM(cantidad_pedida),0) AS unidades FROM orden_detalles WHERE id_orden IN (?)',[ids]);
      if(!['Respondida','Cerrada'].includes(sol.estado))throw fail('Solo se puede aceptar una cotización respondida.',409);
      if(sol.estado==='Cerrada'){
        if(sol.importe_acordado==null)throw fail('La solicitud fue cerrada sin aceptar la cotización.',409);
        const config = normalizePurchaseConfiguration(configuracion, Number(totales.unidades));
        const same=Number(sol.importe_acordado)===Number(config.importe_acordado)&&sol.fecha_primer_lote===config.fecha_primer_lote&&
          Number(sol.cantidad_primer_lote)===config.cantidad_primer_lote&&Number(sol.adelanto_acordado||0)===Number(config.adelanto_acordado)&&
          (sol.fecha_limite_pago||null)===config.fecha_limite_pago&&(configuracion.condiciones_entregas_siguientes===undefined||(sol.condiciones_entregas_siguientes||null)===config.condiciones_entregas_siguientes)&&
          (sol.observaciones_compra||null)===config.observaciones_compra;
        if(same){await conn.commit();return {id_solicitud:Number(id),estado:'Cerrada',cotizacion_aceptada:true,repetida:true,...config};}
        throw fail('La cotización ya fue aceptada; no se puede cambiar su configuración.',409);
      }
      if(Number(sol.importe_cotizado)<=0)throw fail('La respuesta del proveedor no contiene un importe cotizado válido.',409);
      if (ordenes.some(o => o.estado !== 'Borrador')) throw fail('Las órdenes deben seguir en borrador para aceptar la cotización.', 409);
      const config = normalizePurchaseConfiguration(configuracion, Number(totales.unidades));
      await conn.query(`UPDATE solicitudes_cotizacion SET estado='Cerrada',importe_acordado=?,fecha_limite_pago=?,
        fecha_primer_lote=?,cantidad_primer_lote=?,condiciones_entregas_siguientes=?,adelanto_acordado=?,observaciones_compra=?
        WHERE id_solicitud=?`, [config.importe_acordado,config.fecha_limite_pago,config.fecha_primer_lote,
        config.cantidad_primer_lote,config.condiciones_entregas_siguientes,config.adelanto_acordado,config.observaciones_compra,Number(id)]);
      await registrarAuditoria(conn,{id_entidad:Number(id),descripcion:'Cotización aceptada.',
        antes:{estado:sol.estado,importe_cotizado:Number(sol.importe_cotizado)},despues:{estado:'Cerrada',...config}});
      await conn.commit();
      return { id_solicitud: Number(id), estado: 'Cerrada', cotizacion_aceptada: true, ...config };
    } catch (error) { await conn.rollback(); throw error; }
    finally { conn.release(); }
  },
  // Flujo simplificado de Compras: en una sola transacción registra la cotización recibida
  // (archivo e importe), el acuerdo de compra (importe acordado, fecha límite de pago, primer
  // lote) y envía las órdenes internas a aprobación. Equivale a registrarRespuesta +
  // aceptarCotizacion + enviarOrdenAprobacion, que se conservan. No registra pagos ni aprueba.
  async registrarCotizacion(id, datos = {}, buffer, mime, nombre) {
    if (!entero(Number(id))) throw fail('ID de solicitud inválido.');
    const clave = datos.clave_operacion;
    if (typeof clave !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(clave)) throw fail('Genera una clave de operación válida para registrar la cotización.');
    const hasFile = Buffer.isBuffer(buffer) && buffer.length > 0;
    const meta = hasFile ? validarContenidoArchivo(buffer, nombre, mime) : null;
    const conn = await pool.getConnection(); let uploaded = null, saved = false;
    try {
      await conn.beginTransaction();
      const [[sol]] = await conn.query(`SELECT estado,DATE_FORMAT(COALESCE(fecha_envio,fecha_emision),'%Y-%m-%d') AS fecha_envio,
        DATE_FORMAT(fecha_entrega_ofrecida,'%Y-%m-%d') AS fecha_entrega_ofrecida,
        archivo_clave,documento_operacion,documento_huella FROM solicitudes_cotizacion WHERE id_solicitud=? FOR UPDATE`, [Number(id)]);
      if (!sol) throw fail('Orden de compra no encontrada.', 404);
      const [ordenes] = await conn.query(`SELECT o.id_orden,o.estado FROM solicitud_ordenes so
        JOIN ordenes_compra o ON o.id_orden=so.id_orden WHERE so.id_solicitud=? ORDER BY o.id_orden FOR UPDATE`, [Number(id)]);
      if (!ordenes.length) throw fail('La orden consolidada no tiene pedidos internos.', 409);
      const ids = ordenes.map(o => o.id_orden);
      const config = normalizeQuoteRegistration({
        ...datos,
        fecha_entrega: Object.hasOwn(datos, 'fecha_entrega') ? datos.fecha_entrega : sol.fecha_entrega_ofrecida,
      });
      const huella = createHash('sha256').update(JSON.stringify({ id: Number(id), ...config, sha: meta?.sha ?? null })).digest('hex');
      if (sol.documento_operacion === clave) {
        if (sol.documento_huella !== huella) throw fail('La clave de operación ya corresponde a otra cotización.', 409);
        await conn.commit();
        return { id_solicitud: Number(id), estado: sol.estado, repetida: true };
      }
      if (sol.estado === 'Cerrada') throw fail('La cotización de esta orden ya fue registrada. Actualiza la lista.', 409);
      if (!['Enviada', 'Respondida'].includes(sol.estado)) throw fail('Primero marca la orden como enviada al proveedor.', 409);
      if (ordenes.some(o => o.estado !== 'Borrador')) throw fail('Las órdenes internas ya no están en borrador. Actualiza la lista.', 409);
      if (!meta && !sol.archivo_clave) throw fail('Adjunta la cotización del proveedor (JPG, PNG o PDF).');
      const fechaRespuesta = normalizeSupplierResponseDate(hoyLimaIso(), sol.fecha_envio);
      if (meta) uploaded = await almacenarArchivo(buffer, meta);
      const oldFile = meta ? sol.archivo_clave : null;
      // La fecha límite de pago y las notas solo se escriben si llegan: COALESCE conserva lo previo
      // y nunca se copia la fecha de entrega como vencimiento.
      const documento = config.numero_documento ? `N.° de documento del proveedor: ${config.numero_documento}` : null;
      await conn.query(`UPDATE solicitudes_cotizacion SET estado='Cerrada',importe_cotizado=?,importe_acordado=?,
        fecha_entrega_ofrecida=?,observaciones_cotizacion=COALESCE(?,observaciones_cotizacion),fecha_respuesta=?,
        fecha_limite_pago=COALESCE(?,fecha_limite_pago),adelanto_acordado=?,observaciones_compra=COALESCE(?,observaciones_compra),
        archivo_clave=COALESCE(?,archivo_clave),archivo_nombre=COALESCE(?,archivo_nombre),archivo_mime=COALESCE(?,archivo_mime),
        documento_revision=documento_revision+IF(? IS NULL,0,1),documento_operacion=?,documento_huella=?,
        fecha_registro_documento=CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')
        WHERE id_solicitud=? AND estado IN ('Enviada','Respondida')`,
        [config.importe_acordado, config.importe_acordado, config.fecha_entrega, documento, fechaRespuesta, config.fecha_limite_pago,
          config.adelanto_acordado, config.observaciones_compra,
          uploaded, meta?.nombre ?? null, meta?.tipo ?? null, uploaded, clave, huella, Number(id)]);
      // Mismo cambio que enviarOrdenAprobacion: Borrador → Pendiente de aprobación, nunca Aprobada.
      const [cambio] = await conn.query("UPDATE ordenes_compra SET estado='Pendiente de aprobación' WHERE id_orden IN (?) AND estado='Borrador'", [ids]);
      if (Number(cambio.affectedRows) !== ids.length) throw fail('Las órdenes internas cambiaron. Actualiza la lista.', 409);
      await registrarAuditoria(conn, { id_entidad: Number(id), descripcion: 'Cotización registrada y órdenes enviadas a aprobación.',
        antes: { estado: sol.estado, ordenes: ordenes.map(o => ({ id_orden: o.id_orden, estado: o.estado })) },
        despues: { estado: 'Cerrada', ...config, documento: meta?.nombre ?? null,
          ordenes: ids.map(id_orden => ({ id_orden, estado: 'Pendiente de aprobación' })) } });
      await conn.commit();
      saved = true;
      if (oldFile && oldFile !== uploaded) await borrarArchivo(oldFile).catch(() => {});
      return { id_solicitud: Number(id), estado: 'Cerrada', repetida: false,
        ordenes: ids.map(id_orden => ({ id_orden, estado: 'Pendiente de aprobación' })),
        importe_acordado: config.importe_acordado };
    } catch (error) {
      await conn.rollback();
      if (error.code === 'ER_DUP_ENTRY' && error.message.includes('uq_sc_documento_operacion')) throw fail('La clave de operación ya se usó en otra cotización. Vuelve a intentarlo.', 409);
      throw error;
    } finally { conn.release(); if (uploaded && !saved) await borrarArchivo(uploaded).catch(() => {}); }
  },
  async obtener(id) {
    if(!entero(id))throw fail('ID de solicitud inválido.');
    const conn=await pool.getConnection();
    try {await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');const data=await construirSolicitud(conn,id);await conn.commit();return data;}
    catch(error){await conn.rollback();throw error;}finally{conn.release();}
  },
  async archivoCotizacion(id) {
    if(!entero(Number(id)))throw fail('ID de solicitud inválido.');
    const [[row]]=await pool.query('SELECT archivo_clave,archivo_nombre,archivo_mime FROM solicitudes_cotizacion WHERE id_solicitud=? AND archivo_clave IS NOT NULL',[Number(id)]);
    if(!row)throw fail('Documento de cotización no encontrado.',404);
    return {...row,ruta:await comprobarArchivo(row.archivo_clave)};
  },
};

function resumen(row) {
  return {id_solicitud:row.id_solicitud,id_proveedor:row.id_proveedor,codigo:row.codigo,
    proveedor:row.proveedor,fecha:row.fecha,estado:row.estado,total:row.total,
    ordenes:row.ordenes??[],importe_cotizado:row.importe_cotizado??null,
    condiciones_comerciales_cotizadas:row.condiciones_comerciales_cotizadas??null,
    fecha_entrega_ofrecida:row.fecha_entrega_ofrecida??null,plazo_entrega_dias:row.plazo_entrega_dias??null,
    observaciones_cotizacion:row.observaciones_cotizacion??null,importe_acordado:row.importe_acordado??null,
    fecha_limite_pago:row.fecha_limite_pago??null,fecha_primer_lote:row.fecha_primer_lote??null,
    fecha_envio:row.fecha_envio??null,fecha_respuesta:row.fecha_respuesta??null,
    cantidad_primer_lote:row.cantidad_primer_lote??null,condiciones_entregas_siguientes:row.condiciones_entregas_siguientes??null,
    adelanto_acordado:row.adelanto_acordado??null,observaciones_compra:row.observaciones_compra??null,
    archivo_cotizacion_nombre:row.archivo_cotizacion_nombre??row.archivo_nombre??null,
    archivo_cotizacion_mime:row.archivo_cotizacion_mime??row.archivo_mime??null,
    archivo_cotizacion_url:row.archivo_cotizacion_url??(row.archivo_clave?`/api/compras-masivas/solicitudes/${row.id_solicitud}/documento-cotizacion`:null),
    modelos:row.modelos??row.productos?.length??0,cantidad_ordenes:row.cantidad_ordenes??row.ordenes?.length??0,
    colegios:row.colegios??new Set((row.distribuciones??[]).map(d=>d.id_contrato)).size};
}
