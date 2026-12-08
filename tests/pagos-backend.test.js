import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { setupAuthTest } from '../integration-tests/authTestSupport.js';
import {once} from 'node:events';
import {jsPDF} from 'jspdf';
import {pool} from '../src/config/db.js';
import {pagosService} from '../src/services/pagosService.js';
import pagosRouter from '../src/routes/pagosRouter.js';
import {importeCentimos,fechaValida,validarAbono} from '../src/services/pagoValidaciones.js';
import {validarContenidoArchivo} from '../src/services/archivoPagoService.js';

setupAuthTest(pool);

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
test('importes y contenido de documentos: valida backend sin confiar en extensión',()=>{
  assert.equal(importeCentimos('0.29'),29);assert.equal(importeCentimos('0',true),0);
  for(const v of ['-1','0','1.001','1e3','Infinity','10000000000'])assert.throws(()=>importeCentimos(v));
  assert.throws(()=>fechaValida('2026-02-30'));
  const abono={monto:'10',fecha_pago:'2026-10-30',metodo_pago:'Yape'};
  for(const metodo_pago of ['Efectivo','Plin','', 'Otro'])assert.throws(()=>validarAbono({...abono,metodo_pago},1000));
  for(const metodo_pago of ['Yape','Transferencia'])assert.equal(validarAbono({...abono,metodo_pago},1000).metodo,metodo_pago);
  assert.equal(validarAbono({...abono,fecha_pago:'fecha ignorada del navegador'},1000).metodo,'Yape');
  assert.equal(validarContenidoArchivo(png,'foto.png','image/png').tipo,'image/png');
  assert.throws(()=>validarContenidoArchivo(Buffer.from('texto'), 'foto.jpg','image/jpeg'));
  assert.throws(()=>validarContenidoArchivo(png,'foto.pdf','application/pdf'));
  assert.throws(()=>validarContenidoArchivo(png,'../foto.png','image/png'));
  assert.throws(()=>validarContenidoArchivo(Buffer.alloc(10485761),'foto.png','image/png'));
});

test('Pagos: solo registra abonos de compras aceptadas y aprobadas, con idempotencia',async()=>{
  const original={query:pool.query,getConnection:pool.getConnection};
  const cabeceras=[10,11].map(id=>({id_solicitud:id,id_proveedor:1,codigo:'OC-MAS-'+String(id).padStart(6,'0'),estado_solicitud:'Cerrada',importe_acordado:'1500.00',proveedor:'Proveedor',fecha:'01/12/2026',fecha_limite_pago:'2027-01-15',unidades:18}));
  const ordenState=new Map([[10,'Aprobada'],[11,'Pendiente de aprobación']]);
  let db={abonos:[]},ids=0,cola=Promise.resolve();
  function query(sql,args=[],state=db){
    if(sql.includes('information_schema')&&sql.includes('AS columnas'))return [[{columnas:0,relacion:0,unica:0,cambio:0}]];
    if(sql.includes('information_schema'))return [[{n:11,relacion:1,registro:1,disponible:1}]];
    if(sql.startsWith('SELECT s.id_solicitud'))return [cabeceras.filter(row=>row.id_solicitud===args[0])];
    if(sql.startsWith('SELECT oc.estado FROM solicitud_ordenes'))return [[{estado:ordenState.get(args[0])}]];
    if(sql.startsWith('SELECT s.importe_acordado'))return [[{importe_acordado:'1500.00',adelanto_acordado:'200.00',fecha_primer_lote:'2026-12-20',cantidad_primer_lote:18,condiciones_entregas_siguientes:null,observaciones_compra:null,fecha_limite_pago:'2027-01-15'}]];
    if(sql.startsWith('SELECT a.id_pago AS id_abono'))return [state.abonos.filter(row=>row.id_solicitud===args[0]).map(row=>({...row,fecha_registro:'2026-12-01 12:00:00'}))];
    if(sql.startsWith('SELECT id_solicitud,huella FROM pagos_proveedor'))return [state.abonos.filter(row=>row.clave_operacion===args[0])];
    if(sql.startsWith('INSERT INTO pagos_proveedor')){const [id_solicitud,monto,metodo_pago,numero_operacion,clave_operacion,huella]=args;state.abonos.push({id_abono:++ids,id_solicitud,monto,metodo_pago,numero_operacion,clave_operacion,huella,fecha_pago:'2026-12-01'});return [{insertId:ids}];}
    if(sql.startsWith('SELECT c.id_correccion'))return [[]];
    throw Error('Unexpected SQL: '+sql);
  }
  pool.query=async(sql,args=[])=>query(sql,args,db);
  pool.getConnection=async()=>{let tx=null,releaseLock=null;return {async query(sql,args=[]){if(sql.startsWith('START TRANSACTION')){tx=structuredClone(db);return [[]];}if(sql.includes('FOR UPDATE')&&!releaseLock){const prev=cola;cola=new Promise(resolve=>{releaseLock=resolve;});await prev;tx=structuredClone(db);}return query(sql,args,tx||db);},async beginTransaction(){},async commit(){if(tx&&releaseLock)db=tx;tx=null;releaseLock?.();releaseLock=null;},async rollback(){tx=null;releaseLock?.();releaseLock=null;},release(){}};};
  try{
    await assert.rejects(pagosService.guardarDocumento(10,{},Buffer.alloc(0),'',''),error=>error.status===409&&/Compras/.test(error.message));
    const abono={clave_operacion:randomUUID(),monto:'200.00',metodo_pago:'Transferencia',numero_operacion:'OP-001'};
    const [first,retry]=await Promise.all([pagosService.abonar(10,abono),pagosService.abonar(10,abono)]);
    assert.equal(first.abonado,'200.00');assert.equal(first.saldo,'1300.00');assert.equal(db.abonos.length,1);
    assert.equal(retry.repetida,true);
    const second=await pagosService.abonar(10,{...abono,clave_operacion:randomUUID(),monto:'300.00'});
    assert.equal(second.abonado,'500.00');assert.equal(second.saldo,'1000.00');
    await assert.rejects(pagosService.abonar(10,{...abono,clave_operacion:randomUUID(),monto:'1000.01'}),/superar/);
    await assert.rejects(pagosService.abonar(11,{...abono,clave_operacion:randomUUID()}),/cotización está aceptada/);
    const view=await pagosService.obtener(10);assert.equal(view.importe,'1500.00');assert.equal(view.abonado,'500.00');assert.equal(view.saldo,'1000.00');
    assert.equal(view.estado_economico,'Parcial');
    assert.equal(pagosRouter.stack.some(layer=>layer.route?.path==='/ordenes/:id/documento'),false,'No existe endpoint de cotización en Pagos');
  }finally{pool.query=original.query;pool.getConnection=original.getConnection;}
});
test('corregir abono no depende de observaciones ni las consulta o modifica',async()=>{
  const originales={query:pool.query,getConnection:pool.getConnection};
  const permiso=process.env.PAGOS_CORREGIR_ABONOS;process.env.PAGOS_CORREGIR_ABONOS='true';
  const observacion='  Observación original que debe conservarse  ';
  let pago,auditoria;
  const consultar=async(sql,args=[])=>{
    assert.doesNotMatch(sql,/(^|[.,\s])observaciones([,\s=]|$)/i);
    if(sql.includes('information_schema'))return [[{n:11,relacion:1,registro:1,columnas:13,unica:1,cambio:1}]];
    if(sql.startsWith('SELECT s.id_solicitud'))return [[{id_solicitud:1,id_proveedor:1,codigo:'ORDEN-MAS-PRU-001',estado_solicitud:'Cerrada',importe_acordado:'1000.00',proveedor:'Proveedor',fecha:'01/12/2026',unidades:10}]];
    if(sql.startsWith('SELECT oc.estado FROM solicitud_ordenes'))return [[{estado:'Aprobada'}]];
    if(sql.startsWith('SELECT id_pago,id_solicitud'))return [[{...pago}]];
    if(sql.startsWith('SELECT id_pago,huella'))return [[]];
    if(sql.startsWith('SELECT s.importe_acordado'))return [[{importe_acordado:'1000.00',adelanto_acordado:'0.00',fecha_primer_lote:'2026-12-20',cantidad_primer_lote:10,condiciones_entregas_siguientes:null,observaciones_compra:null,fecha_limite_pago:'2027-01-15'}]];
    if(sql.startsWith('SELECT a.id_pago')){const {observaciones,...campos}=pago;return [[{...campos,id_abono:10}]];}
    if(sql.startsWith('SELECT c.id_correccion'))return [auditoria];
    if(sql.startsWith('UPDATE pagos_proveedor')){
      assert.doesNotMatch(sql,/observaciones\s*=/);
      [pago.monto,pago.fecha_pago,pago.metodo_pago]=args;return [{affectedRows:1}];
    }
    if(sql.startsWith('INSERT INTO correcciones_pago_proveedor')){
      assert.equal(args[7],'Motivo separado');
      auditoria.push({id_correccion:1,id_pago:10,motivo:args[7]});return [{insertId:1}];
    }
    throw Error('Consulta inesperada '+sql);
  };
  pool.query=consultar;
  pool.getConnection=async()=>({query:consultar,async beginTransaction(){},async commit(){},async rollback(){},release(){}});
  try{
    for(const extra of [{},{observaciones:''},{observaciones:null},{observaciones:'Reemplazo no permitido'}]){
      pago={id_pago:10,id_solicitud:1,monto:'200.00',fecha_pago:'2026-11-01',metodo_pago:'Yape',observaciones:observacion};auditoria=[];
      const data=await pagosService.corregirAbono(1,10,{clave_operacion:randomUUID(),version_esperada:0,monto:'300.00',fecha_pago:'2026-11-02',metodo_pago:'Transferencia',motivo:'Motivo separado',...extra});
      assert.equal(pago.observaciones,observacion);assert.equal(Object.hasOwn(data.historial[0],'observaciones'),false);
      assert.equal(data.abonado,'300.00');assert.equal(data.saldo,'700.00');assert.equal(auditoria.length,1);
    }
  }finally{pool.query=originales.query;pool.getConnection=originales.getConnection;if(permiso===undefined)delete process.env.PAGOS_CORREGIR_ABONOS;else process.env.PAGOS_CORREGIR_ABONOS=permiso;}
});
test.after(async()=>{await pool.end();});



test('instalacion limpia: 40 tablas unificadas con secuencias de recepcion; pagos vinculados a solicitudes',async()=>{
  const sql=await readFile(new URL('../database/ishume_bd_unificada.sql',import.meta.url),'utf8');
  assert.equal((sql.match(/CREATE TABLE/g)||[]).length,40);
  assert.match(sql,/CREATE TABLE secuencias_codigo_recepcion/);
  assert.doesNotMatch(sql,/ALTER TABLE/);
  assert.doesNotMatch(sql,/fecha_documento DATE/);
  assert.doesNotMatch(sql,/CREATE TABLE (?:cotizaciones_masivas|abonos_masivos|series_ordenes_masivas)/);
  const pagos=sql.match(/CREATE TABLE (?:IF NOT EXISTS )?pagos_proveedor\s*\([\s\S]*?\) ENGINE=InnoDB/)[0];
  assert.match(pagos,/FOREIGN KEY \(id_solicitud\)\s+REFERENCES solicitudes_cotizacion/);
  assert.doesNotMatch(pagos,/id_orden/);
  assert.match(sql,/uq_proveedor_prefijo_masivo/);
  assert.match(sql,/uq_sc_codigo/);
});


test('MySQL real: guardar, reintentar y recuperar abono sin dejar datos ni consumir IDs',{skip:process.env.TEST_PAGOS_MYSQL_ROLLBACK!=='1'},async()=>{
  const originales={query:pool.query,getConnection:pool.getConnection};
  const lista=await pagosService.listar();
  assert.equal(lista.economia_disponible,true);
  const orden=lista.ordenes.find(o=>o.importe!==null&&importeCentimos(o.saldo,true)>=1);
  assert.ok(orden,'Se requiere una orden con documento y saldo para esta prueba reversible');
  const conn=await pool.getConnection(),idPrueba=-2147480000;
  const [[existente]]=await conn.query('SELECT COUNT(*) AS n FROM pagos_proveedor WHERE id_pago=?',[idPrueba]);assert.equal(existente.n,0);
  const [[contador]]=await conn.query("SELECT AUTO_INCREMENT AS numero FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pagos_proveedor'");
  let iniciada=false;
  try {
    await conn.beginTransaction();iniciada=true;
    const ejecutar=async(sql,args=[])=>{
      if(sql.startsWith('START TRANSACTION'))return [[]];
      if(sql.startsWith('INSERT INTO pagos_proveedor')){
        sql=sql.replace('INSERT INTO pagos_proveedor (','INSERT INTO pagos_proveedor (id_pago,').replace('VALUES (','VALUES (?,');args=[idPrueba,...args];
      }
      return conn.query(sql,args);
    };
    const conexion={query:ejecutar,async beginTransaction(){},async commit(){},async rollback(){},release(){}};
    pool.query=ejecutar;pool.getConnection=async()=>conexion;
    const datos={clave_operacion:randomUUID(),monto:'0.01',metodo_pago:'Transferencia'};
    const guardado=await pagosService.abonar(orden.id_solicitud,datos);
    const reintento=await pagosService.abonar(orden.id_solicitud,datos);assert.equal(reintento.repetida,true);
    const recuperado=await pagosService.obtener(orden.id_solicitud);
    const fila=recuperado.historial.find(p=>p.id_abono===idPrueba);assert.ok(fila);
    const [[fecha]]=await conn.query("SELECT DATE_FORMAT(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00'),'%Y-%m-%d') AS peru");
    assert.equal(fila.fecha_pago,fecha.peru);assert.equal(fila.metodo_pago,'Transferencia');assert.equal(String(fila.monto),'0.01');
    assert.equal(recuperado.historial.filter(p=>p.id_abono===idPrueba).length,1);
    assert.equal(importeCentimos(guardado.saldo,true),importeCentimos(orden.saldo,true)-1);
  }finally{
    pool.query=originales.query;pool.getConnection=originales.getConnection;
    if(iniciada)await conn.rollback();conn.release();
  }
  const [[despues]]=await pool.query('SELECT COUNT(*) AS n FROM pagos_proveedor WHERE id_pago=?',[idPrueba]);assert.equal(despues.n,0);
  const [[contadorFinal]]=await pool.query("SELECT AUTO_INCREMENT AS numero FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pagos_proveedor'");assert.equal(contadorFinal.numero,contador.numero);
});
