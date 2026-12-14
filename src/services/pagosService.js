import {permisosPagos,limitesAbonos} from '../config/pagosConfig.js';
﻿import { pool } from '../config/db.js';
import {createHash} from 'node:crypto';
import {fallo,esOrdenMasiva,importeCentimos,decimal,validarAbono,claveValida,validarCorreccionAbono} from './pagoValidaciones.js';
import {paymentEligible} from './purchaseWorkflowRules.js';
import {registrarAuditoria} from './auditoriaService.js';

const hash=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
const solesEtiqueta=centimos=>decimal(centimos).replace(/\B(?=(\d{3})+(?!\d))/g,',');
// Filtro por estado de pago: misma regla que estado_economico en listar() (sin abonos: Pendiente;
// abonado igual al total acordado: Pagado; en otro caso: Parcial). `a` es el agregado de abonos.
const FILTROS_ESTADO_PAGO=Object.freeze({todos:null,Pendiente:'Pendiente',Parcial:'Parcial',Pagado:'Pagado'});
const ESTADO_PAGO_SQL="CASE WHEN COALESCE(a.pagado,0)=0 THEN 'Pendiente' WHEN COALESCE(a.pagado,0)=s.importe_acordado THEN 'Pagado' ELSE 'Parcial' END";
// Vencida: la fecha límite ya pasó (fecha de Lima) y todavía queda saldo; una orden pagada nunca está vencida.
const VENCIDA_SQL="s.fecha_limite_pago IS NOT NULL AND s.fecha_limite_pago<DATE(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')) AND COALESCE(a.pagado,0)<s.importe_acordado";
const idValido=id=>{if(!Number.isInteger(id)||id<1||id>2147483647)throw fallo('Orden inválida.');};
async function fechaLimiteDisponible(conn=pool) {
  const [[r]]=await conn.query("SELECT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='solicitudes_cotizacion' AND COLUMN_NAME='fecha_limite_pago') AS disponible");
  return Number(r?.disponible)===1;
}
async function capacidad(conn=pool,registro=false) {
  const [[r]]=await conn.query("SELECT COUNT(*) AS n, EXISTS (SELECT 1 FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pagos_proveedor' AND COLUMN_NAME='id_solicitud' AND REFERENCED_TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME='solicitudes_cotizacion' AND REFERENCED_COLUMN_NAME='id_solicitud') AS relacion, EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pagos_proveedor' AND COLUMN_NAME='fecha_registro') AS registro FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='solicitudes_cotizacion' AND COLUMN_NAME IN ('archivo_clave','documento_revision','documento_operacion','documento_huella','importe_acordado','fecha_registro_documento','archivo_nombre','archivo_mime')) OR (TABLE_NAME='pagos_proveedor' AND COLUMN_NAME IN ('id_solicitud','clave_operacion','huella')))");
  return Number(r?.n)===11&&Number(r?.relacion)===1&&(!registro||Number(r?.registro)===1);
}
async function capacidadNumeroCuenta(conn=pool) {
  const [[r]]=await conn.query("SELECT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pagos_proveedor' AND COLUMN_NAME='numero_cuenta') AS disponible");
  return Number(r?.disponible)===1;
}
const fechaLimaSql="DATE(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'))";
async function resumenLimitesDiarios(conn=pool) {
  const [[hoy]]=await conn.query(`SELECT DATE_FORMAT(${fechaLimaSql},'%Y-%m-%d') AS fecha`);
  const [totales]=await conn.query(`SELECT metodo_pago,COALESCE(SUM(monto),0) AS total FROM pagos_proveedor
    WHERE fecha_pago=${fechaLimaSql} AND metodo_pago IN ('Yape','Transferencia') GROUP BY metodo_pago`);
  const limites=limitesAbonos(),uso=new Map(totales.map(r=>[r.metodo_pago,importeCentimos(String(r.total),true)]));
  return {fecha:String(hoy.fecha),metodos:Object.fromEntries(Object.entries(limites).map(([metodo,l])=>{
    const usado=uso.get(metodo)||0;
    return [metodo,{maximo_operacion:decimal(l.operacion),maximo_diario:decimal(l.diario),usado:decimal(usado),disponible:decimal(Math.max(0,l.diario-usado)),agotado:usado>=l.diario}];
  }))};
}
async function fechaOperativaLima(conn) {
  const [[r]]=await conn.query(`SELECT DATE_FORMAT(${fechaLimaSql},'%Y-%m-%d') AS fecha`);
  return String(r.fecha);
}
async function validarLimiteDiario(conn,a,fecha,idExcluir=null) {
  const limites=limitesAbonos()[a.metodo];
  if(a.monto>limites.operacion)throw fallo(`El máximo permitido por operación de ${a.metodo==='Yape'?'Yape':'Transferencia BCP'} es S/ ${solesEtiqueta(limites.operacion)}.`,409);
  const [rows]=await conn.query(`SELECT COALESCE(SUM(monto),0) AS total FROM pagos_proveedor WHERE metodo_pago=? AND fecha_pago=?${idExcluir===null?'':' AND id_pago<>?'}`,
    idExcluir===null?[a.metodo,fecha]:[a.metodo,fecha,idExcluir]);
  const usado=importeCentimos(String(rows[0]?.total??'0.00'),true),disponible=Math.max(0,limites.diario-usado);
  if(a.monto>disponible){
    if(disponible===0)throw fallo(`Se ha alcanzado el límite diario de S/ ${solesEtiqueta(limites.diario)} en ${a.metodo==='Yape'?'Yape':'Transferencia BCP'}. No puedes registrar más abonos por este método hoy.`,409);
    throw fallo(`Supera el límite diario de ${a.metodo==='Yape'?'Yape':'Transferencia BCP'}. Disponible: S/ ${solesEtiqueta(disponible)}.`,409);
  }
}
async function adquirirBloqueoDiario(conn) {
  const [[r]]=await conn.query("SELECT GET_LOCK('ishume_pagos_limites_diarios',15) AS adquirido");
  if(Number(r?.adquirido)!==1)throw fallo('Hay otro registro o corrección de pago en proceso. Intenta nuevamente.',409);
  return true;
}
async function liberarBloqueoDiario(conn,adquirido) {
  if(adquirido)try{await conn.query("SELECT RELEASE_LOCK('ishume_pagos_limites_diarios')");}catch{}
}
async function exigirEsquema(registro=false){if(!await capacidad(pool,registro))throw fallo(registro?'El esquema de desarrollo esta desactualizado. Recrea la base con database/ishume_bd_unificada.sql. No se guardo ningun pago.':'El esquema de desarrollo esta desactualizado. Recrea la base con database/ishume_bd_unificada.sql. No se guardo ningun dato.',503);}
async function capacidadCorrecciones(conn=pool){
  const [[r]]=await conn.query(`SELECT COUNT(*) AS columnas,
    EXISTS(SELECT 1 FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='correcciones_pago_proveedor' AND COLUMN_NAME='id_pago' AND REFERENCED_TABLE_NAME='pagos_proveedor' AND REFERENCED_COLUMN_NAME='id_pago') AS relacion,
    EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='correcciones_pago_proveedor' AND COLUMN_NAME='clave_operacion' AND NON_UNIQUE=0) AS unica,
    EXISTS(SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='correcciones_pago_proveedor' AND CONSTRAINT_NAME='ck_correccion_cambio_completo' AND CONSTRAINT_TYPE='CHECK') AS cambio
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='correcciones_pago_proveedor'
    AND COLUMN_NAME IN ('id_correccion','id_pago','monto_anterior','monto_nuevo','metodo_anterior','metodo_nuevo','motivo','fecha_correccion','responsable_identificador','clave_operacion','huella','fecha_pago_anterior','fecha_pago_nueva')`);
  return Number(r?.columnas)===13&&Number(r?.relacion)===1&&Number(r?.unica)===1&&Number(r?.cambio)===1;
}
async function cabecera(conn,id,bloquear=false) {
  idValido(id);
  const fechaLimite=await fechaLimiteDisponible(conn)?"DATE_FORMAT(s.fecha_limite_pago,'%Y-%m-%d')":'NULL';
  const [[o]]=await conn.query("SELECT s.id_solicitud,s.id_proveedor,s.codigo,s.estado AS estado_solicitud,s.importe_acordado,p.razon_social AS proveedor,DATE_FORMAT(s.fecha_emision,'%d/%m/%Y') AS fecha,"+fechaLimite+" AS fecha_limite_pago,(SELECT COALESCE(SUM(od.cantidad_pedida),0) FROM solicitud_ordenes so JOIN orden_detalles od ON od.id_orden=so.id_orden WHERE so.id_solicitud=s.id_solicitud) AS unidades FROM solicitudes_cotizacion s JOIN proveedores p ON p.id_proveedor=s.id_proveedor WHERE s.id_solicitud=?"+(bloquear?' FOR UPDATE':''),[id]);
  if(!o||!esOrdenMasiva(o.codigo))throw fallo('Orden masiva no encontrada.',404);
  const [ordenes]=await conn.query(`SELECT oc.estado FROM solicitud_ordenes so JOIN ordenes_compra oc ON oc.id_orden=so.id_orden
    WHERE so.id_solicitud=? ORDER BY oc.id_orden ${bloquear?'FOR UPDATE':''}`,[id]);
  if(!paymentEligible(o.estado_solicitud,ordenes.map(x=>x.estado)))throw fallo('Los pagos se habilitan cuando la cotización está aceptada y todas las órdenes están aprobadas.',409);
  if(o.importe_acordado==null)throw fallo('La compra no tiene un importe acordado para pagos.',409);
  return {...o,unidades:Number(o.unidades)};
}
async function economia(conn,o) {
  const fechaLimite=await fechaLimiteDisponible(conn)?",DATE_FORMAT(s.fecha_limite_pago,'%Y-%m-%d') AS fecha_limite_pago":",NULL AS fecha_limite_pago";
  const [[v]]=await conn.query("SELECT s.importe_acordado,s.adelanto_acordado,s.fecha_primer_lote,s.cantidad_primer_lote,s.condiciones_entregas_siguientes,s.observaciones_compra"+fechaLimite+" FROM solicitudes_cotizacion s WHERE id_solicitud=? AND importe_acordado IS NOT NULL",[o.id_solicitud]);
  const fechaRegistro=await capacidad(conn,true)?"DATE_FORMAT(a.fecha_registro,'%Y-%m-%d %H:%i:%s')":'NULL';
  const tieneCuenta=await capacidadNumeroCuenta(conn);
  const [pagos]=await conn.query("SELECT a.id_pago AS id_abono,a.monto,DATE_FORMAT(a.fecha_pago,'%Y-%m-%d') AS fecha_pago,a.metodo_pago,a.numero_operacion,"+(tieneCuenta?'a.numero_cuenta':'NULL')+" AS numero_cuenta,"+fechaRegistro+" AS fecha_registro FROM pagos_proveedor a WHERE a.id_solicitud=? ORDER BY a.fecha_pago,a.id_pago",[o.id_solicitud]);
  const correccionesDisponibles=await capacidadCorrecciones(conn);
  const [correcciones]=correccionesDisponibles?await conn.query(`SELECT c.id_correccion,c.id_pago,c.monto_anterior,c.monto_nuevo,c.metodo_anterior,c.metodo_nuevo,
    DATE_FORMAT(c.fecha_pago_anterior,'%Y-%m-%d') AS fecha_pago_anterior,DATE_FORMAT(c.fecha_pago_nueva,'%Y-%m-%d') AS fecha_pago_nueva,
    c.motivo,DATE_FORMAT(c.fecha_correccion,'%Y-%m-%d %H:%i:%s') AS fecha_correccion,c.responsable_identificador
    FROM correcciones_pago_proveedor c JOIN pagos_proveedor p ON p.id_pago=c.id_pago WHERE p.id_solicitud=? ORDER BY c.fecha_correccion,c.id_correccion`,[o.id_solicitud]):[[]];
  const total=v?importeCentimos(String(v.importe_acordado)):null;
  const pagado=pagos.reduce((s,a)=>s+importeCentimos(String(a.monto)),0);
  if(total!==null&&pagado>total)throw fallo('El historial tiene pagos superiores al importe. Requiere revisión.',409);
  const limites_diarios=await resumenLimitesDiarios(conn);
  return {...o,habilitado:true,documento:v?{fecha_primer_lote:v.fecha_primer_lote,cantidad_primer_lote:v.cantidad_primer_lote,condiciones_entregas_siguientes:v.condiciones_entregas_siguientes}:null,
    numero_cuenta_disponible:tieneCuenta,limites_diarios,
    fecha_limite_pago:v?.fecha_limite_pago?String(v.fecha_limite_pago).slice(0,10):null,importe:total===null?null:decimal(total),abonado:total===null?null:decimal(pagado),saldo:total===null?null:decimal(total-pagado),
    estado_economico:total===null?'Sin documento':pagado===0?'Pendiente':pagado===total?'Pagado':'Parcial',
    porcentaje:total===null?null:Math.round(pagado*10000/total)/100,
    correcciones_disponibles:correccionesDisponibles,corregir_abonos:permisosPagos().corregir_abonos&&correccionesDisponibles,correcciones,
    historial:pagos.map(a=>({...a,version_correccion:Math.max(0,...correcciones.filter(c=>c.id_pago===a.id_abono).map(c=>c.id_correccion))}))};
}
function mismoRegistro(r,id,huella){if(r.id_solicitud!==id||r.huella!==huella)throw fallo('La clave de operación corresponde a otros datos.',409);}
async function insertarAbono(conn,id,a,clave,huella) {
  const registro=await capacidad(conn,true);
  const cuentaDisponible=await capacidadNumeroCuenta(conn);
  if(a.cuenta&&!cuentaDisponible)throw fallo('La base actual aún no tiene el campo para guardar la cuenta destinataria. Actualízala después de respaldarla.',503);
  const instante="CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')";
  const columnas='id_solicitud,monto,fecha_pago,'+(registro?'fecha_registro,':'')+'metodo_pago,numero_operacion,'+(cuentaDisponible?'numero_cuenta,':'')+'clave_operacion,huella';
  const valores='?,?,DATE('+instante+'),'+(registro?instante+',':'')+'?,?, '+(cuentaDisponible?'?,':'')+'?,?';
  const parametros=[id,decimal(a.monto),a.metodo,a.operacion,...(cuentaDisponible?[a.cuenta]:[]),clave,huella];
  await conn.query(`INSERT INTO pagos_proveedor (${columnas}) VALUES (${valores})`,parametros);
}
export const pagosService = {
  async listar({q='',pagina=1,estado='todos',vencidas=false}={}) {
    if(typeof q!=='string'||q.length>200||!Number.isInteger(pagina)||pagina<1||pagina>1000000)throw fallo('Búsqueda de pagos inválida.');
    if(typeof estado!=='string'||!Object.hasOwn(FILTROS_ESTADO_PAGO,estado))throw fallo('Filtro de estado de pago no válido.');
    if(![true,false,'1','0'].includes(vencidas))throw fallo('Filtro de vencidas no válido.');
    const soloVencidas=vencidas===true||vencidas==='1';
    const patron='%'+q.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[=%_]/g,c=>'='+c)+'%';
    const habilitado=await capacidad();
    const columnas=habilitado?',s.importe_acordado AS importe,COALESCE(a.pagado,0) AS abonado':'';
    const joins=habilitado?' LEFT JOIN (SELECT id_solicitud,SUM(monto) AS pagado FROM pagos_proveedor GROUP BY id_solicitud) a ON a.id_solicitud=s.id_solicitud ':'';
    const fechaLimite=await fechaLimiteDisponible()?"DATE_FORMAT(s.fecha_limite_pago,'%Y-%m-%d')":'NULL';
    const elegibles="s.estado='Cerrada' AND s.importe_acordado IS NOT NULL AND EXISTS (SELECT 1 FROM solicitud_ordenes so WHERE so.id_solicitud=s.id_solicitud) AND NOT EXISTS (SELECT 1 FROM solicitud_ordenes so JOIN ordenes_compra oc ON oc.id_orden=so.id_orden WHERE so.id_solicitud=s.id_solicitud AND oc.estado NOT IN ('Aprobada','Parcialmente recibida','Recibida'))";
    // Estado y vencimiento se filtran en SQL antes de paginar; requieren los importes de Pagos.
    let filtrosPago='';const paramsPago=[];
    if(FILTROS_ESTADO_PAGO[estado]||soloVencidas){
      if(!habilitado)throw fallo('Los filtros de pago no están disponibles: falta preparar el esquema de Pagos.',409);
      if(FILTROS_ESTADO_PAGO[estado]){filtrosPago+=' AND ('+ESTADO_PAGO_SQL+')=?';paramsPago.push(FILTROS_ESTADO_PAGO[estado]);}
      if(soloVencidas){
        if(fechaLimite==='NULL')throw fallo('El filtro de vencidas no está disponible: falta la fecha límite de pago en el esquema.',409);
        filtrosPago+=' AND '+VENCIDA_SQL;
      }
    }
    const desde=" FROM solicitudes_cotizacion s JOIN proveedores p ON p.id_proveedor=s.id_proveedor "+joins+" WHERE "+elegibles+" AND s.codigo REGEXP '^(OC-MAS-[0-9]+|ORDEN-MAS-[A-Z0-9]+-[0-9]+)$' AND (CONVERT(p.razon_social USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '=' OR CONVERT(s.codigo USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '=')"+filtrosPago;
    const params=[patron,patron,...paramsPago];
    const [[conteo]]=await pool.query("SELECT COUNT(*) AS total"+desde,params);
    const total=Number(conteo?.total||0),paginas=Math.max(1,Math.ceil(total/20)),actual=Math.min(pagina,paginas);
    const [rows]=total?await pool.query("SELECT s.id_solicitud,s.id_proveedor,s.codigo,p.razon_social AS proveedor,DATE_FORMAT(s.fecha_emision,'%d/%m/%Y') AS fecha,"+fechaLimite+" AS fecha_limite_pago,(SELECT COALESCE(SUM(od.cantidad_pedida),0) FROM solicitud_ordenes so JOIN orden_detalles od ON od.id_orden=so.id_orden WHERE so.id_solicitud=s.id_solicitud) AS unidades"+columnas+desde+" ORDER BY s.id_solicitud DESC LIMIT 21 OFFSET ?",[...params,(actual-1)*20]):[[]];
    const ids=[...new Set(rows.slice(0,20).map(o=>o.id_proveedor))];
    let proveedores=[];
    if(ids.length){
      const importes=habilitado?",COUNT(s.importe_acordado) AS cotizadas,SUM(s.importe_acordado) AS total,SUM(CASE WHEN s.importe_acordado IS NOT NULL THEN COALESCE(a.pagado,0) END) AS abonado,SUM(CASE WHEN s.importe_acordado IS NOT NULL THEN s.importe_acordado-COALESCE(a.pagado,0) END) AS saldo":",0 AS cotizadas,NULL AS total,NULL AS abonado,NULL AS saldo";
      const [resumenes]=await pool.query("SELECT s.id_proveedor,COUNT(*) AS cantidad"+importes+" FROM solicitudes_cotizacion s "+joins+" WHERE "+elegibles+" AND s.codigo REGEXP '^(OC-MAS-[0-9]+|ORDEN-MAS-[A-Z0-9]+-[0-9]+)$' AND s.id_proveedor IN ("+ids.map(()=>'?').join(',')+") GROUP BY s.id_proveedor",ids);
      proveedores=resumenes.map(r=>({...r,cantidad:Number(r.cantidad),cotizadas:Number(r.cotizadas)}));
    }
    return {pagina:actual,paginas,total,hayMas:rows.length>20,economia_disponible:habilitado,permisos:permisosPagos(),proveedores,ordenes:rows.slice(0,20).map(o=>{
      const importe=o.importe==null?null:importeCentimos(String(o.importe));
      const abonado=importe===null?null:importeCentimos(String(o.abonado),true);
      return {...o,fecha_limite_pago:o.fecha_limite_pago?String(o.fecha_limite_pago).slice(0,10):null,unidades:Number(o.unidades),importe:importe===null?null:decimal(importe),abonado:abonado===null?null:decimal(abonado),saldo:importe===null?null:decimal(importe-abonado),estado_economico:importe===null?(habilitado?'Sin documento':null):abonado===0?'Pendiente':abonado===importe?'Pagado':'Parcial'};
    })};
  },
  async obtener(id) {
    const o=await cabecera(pool,id);
    if(!await capacidad())return {...o,habilitado:false,documento:null,importe:null,abonado:null,saldo:null,historial:null,porcentaje:null};
    const conn=await pool.getConnection();
    try{await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');const data=await economia(conn,await cabecera(conn,id));await conn.commit();return data;}catch(e){await conn.rollback();throw e;}finally{conn.release();}
  },
  async guardarDocumento(){ throw fallo("Las cotizaciones y condiciones comerciales se registran desde Compras; Pagos solo registra abonos.",409); },
  async abonar(id,p) {
    if(!p||typeof p!=='object'||Array.isArray(p))throw fallo('Datos del abono inválidos.');
    idValido(id);await exigirEsquema();const clave=claveValida(p.clave_operacion);
    const a=validarAbono(p,999999999999),huella=hash({id,...a});
    const conn=await pool.getConnection();
    let lock=false;
    try{
      lock=await adquirirBloqueoDiario(conn);
      await conn.beginTransaction();const o=await cabecera(conn,id,true);
      const [[previo]]=await conn.query('SELECT id_solicitud,huella FROM pagos_proveedor WHERE clave_operacion=?',[clave]);
      if(previo){mismoRegistro(previo,id,huella);const data=await economia(conn,o);await conn.commit();return {...data,repetida:true};}
      const actual=await economia(conn,o);
      if(!actual.documento)throw fallo('Primero registra el documento y el importe acordado.',409);
      if(a.monto>importeCentimos(actual.saldo,true))throw fallo('El abono no puede superar el saldo pendiente.',409);
      await validarLimiteDiario(conn,a,await fechaOperativaLima(conn));
      await insertarAbono(conn,id,a,clave,huella);
      const data=await economia(conn,o);
      await registrarAuditoria(conn,{id_entidad:id,descripcion:`Abono de S/ ${decimal(a.monto)} registrado.`,
        antes:{abonado:actual.abonado,saldo:actual.saldo},
        despues:{monto:decimal(a.monto),metodo_pago:a.metodo,abonado:data.abonado,saldo:data.saldo}});
      await conn.commit();return data;
    }catch(e){await conn.rollback();throw e;}finally{await liberarBloqueoDiario(conn,lock);conn.release();}
  },
  async corregirAbono(id,idPago,p){
    if(!permisosPagos().corregir_abonos)throw fallo('La corrección de abonos no está permitida.',403);
    idValido(id);idValido(idPago);const a=validarCorreccionAbono(p),clave=claveValida(p.clave_operacion);
    await exigirEsquema();
    if(!await capacidadCorrecciones())throw fallo('La corrección de abonos no está disponible: el esquema de la base está desactualizado. Recrea la base con database/ishume_bd_unificada.sql. No se modificó ningún pago.',503);
    const huella=hash({id,idPago,...a}),conn=await pool.getConnection();let lock=false;
    try{
      lock=await adquirirBloqueoDiario(conn);
      await conn.beginTransaction();const o=await cabecera(conn,id,true);
      const cuentaDisponible=await capacidadNumeroCuenta(conn);
      const [[pago]]=await conn.query("SELECT id_pago,id_solicitud,monto,DATE_FORMAT(fecha_pago,'%Y-%m-%d') AS fecha_pago,metodo_pago,numero_operacion,"+(cuentaDisponible?'numero_cuenta':'NULL')+" AS numero_cuenta FROM pagos_proveedor WHERE id_pago=? AND id_solicitud=? FOR UPDATE",[idPago,id]);
      if(!pago)throw fallo('El abono no existe o no pertenece a esta orden.',404);
      const [[previo]]=await conn.query('SELECT id_pago,huella FROM correcciones_pago_proveedor WHERE clave_operacion=?',[clave]);
      if(previo){if(previo.id_pago!==idPago||previo.huella!==huella)throw fallo('La clave de operación corresponde a otra corrección.',409);const data=await economia(conn,o);await conn.commit();return {...data,repetida:true};}
      const actual=await economia(conn,o),vigente=actual.historial.find(v=>v.id_abono===idPago);
      if(vigente.version_correccion!==a.version)throw fallo('El abono cambió. Cierra y vuelve a abrir el historial antes de corregirlo.',409);
      if(!actual.documento||actual.importe===null)throw fallo('La orden no tiene un importe acordado.',409);
      const abonado=importeCentimos(actual.abonado,true)-importeCentimos(String(pago.monto))+a.monto;
      if(abonado>importeCentimos(actual.importe))throw fallo('La corrección supera el importe acordado de la orden.',409);
      if(a.cuenta&&!cuentaDisponible)throw fallo('La base actual aún no tiene el campo para guardar la cuenta destinataria. Actualízala después de respaldarla.',503);
      const nuevaOperacion=a.actualizarOperacion?a.operacion:pago.numero_operacion;
      const nuevaCuenta=a.actualizarCuenta?a.cuenta:pago.numero_cuenta;
      const cambiaAuditable=a.monto!==importeCentimos(String(pago.monto))||a.fecha!==pago.fecha_pago||a.metodo!==pago.metodo_pago;
      if(!cambiaAuditable&&nuevaOperacion===(pago.numero_operacion??null)&&nuevaCuenta===(pago.numero_cuenta??null))throw fallo('No hay cambios para guardar.');
      if(!cambiaAuditable)throw fallo('La referencia o cuenta solo se puede corregir junto con un cambio de importe, fecha o método.',409);
      await validarLimiteDiario(conn,a,a.fecha,idPago);
      await conn.query('UPDATE pagos_proveedor SET monto=?,fecha_pago=?,metodo_pago=?'+(a.actualizarOperacion?',numero_operacion=?':'')+(cuentaDisponible&&a.actualizarCuenta?',numero_cuenta=?':'')+' WHERE id_pago=? AND id_solicitud=?',
        [decimal(a.monto),a.fecha,a.metodo,...(a.actualizarOperacion?[a.operacion]:[]),...(cuentaDisponible&&a.actualizarCuenta?[a.cuenta]:[]),idPago,id]);
      await conn.query(`INSERT INTO correcciones_pago_proveedor
        (id_pago,monto_anterior,monto_nuevo,metodo_anterior,metodo_nuevo,fecha_pago_anterior,fecha_pago_nueva,motivo,fecha_correccion,responsable_identificador,clave_operacion,huella)
        VALUES (?,?,?,?,?,?,?,?,CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'),NULL,?,?)`,
        [idPago,pago.monto,decimal(a.monto),pago.metodo_pago,a.metodo,pago.fecha_pago,a.fecha,a.motivo,clave,huella]);
      const data=await economia(conn,o);
      // La fuente financiera de la corrección sigue siendo correcciones_pago_proveedor; aquí solo queda quién la hizo.
      await registrarAuditoria(conn,{entidad:'abono',id_entidad:idPago,descripcion:`Abono ${idPago} de la orden ${id} corregido. Motivo: ${a.motivo}`,
        antes:{monto:String(pago.monto),fecha_pago:pago.fecha_pago,metodo_pago:pago.metodo_pago},
        despues:{monto:decimal(a.monto),fecha_pago:a.fecha,metodo_pago:a.metodo}});
      await conn.commit();return data;
    }catch(e){await conn.rollback();if(e.code==='ER_DUP_ENTRY')throw fallo('La corrección ya fue procesada o su clave pertenece a otra operación. Consulta el historial.',409);throw e;}finally{await liberarBloqueoDiario(conn,lock);conn.release();}
  },

};

