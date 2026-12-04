import { test } from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import { compraMasivaService } from '../src/services/compraMasivaService.js';
import { contratoService } from '../src/services/contratoService.js';
import { proveedorService } from '../src/services/proveedorService.js';
import { disenioService } from '../src/services/disenioService.js';
import { pool } from '../src/config/db.js';
import { contratoPedidoService } from '../src/services/contratoPedidoService.js';

test('replacement purchase keeps the imported source contract snapshot unchanged',async()=>{
  const source=await readFile(new URL('../src/services/compraMasivaService.js',import.meta.url),'utf8');
  assert.match(source,/VALUES \(\?, 'API', \?, \?, \?\) ON DUPLICATE KEY UPDATE\s+id_contrato=LAST_INSERT_ID\(id_contrato\)/);
  assert.doesNotMatch(source,/ON DUPLICATE KEY UPDATE\s+id_contrato=LAST_INSERT_ID\(id_contrato\),\s+cliente_colegio=VALUES/);
});

test('revisión: agrupa por modelo y proveedor, valida cantidades y conserva colegios', async () => {
  const getContrato = contratoService.obtenerPorId;
  const getProveedores = proveedorService.listarActivos;
  const getResumen = contratoPedidoService.agregarResumenCantidades;
  const getDespachados = contratoPedidoService.despachados;
  contratoPedidoService.agregarResumenCantidades=async contrato=>contrato;
  contratoPedidoService.despachados=async()=>new Set();
  contratoService.obtenerPorId = async (id) => ({
    id_contrato: Number(id), colegio: `Colegio ${id}`, cliente: `Responsable ${id}`, fecha_entrega: null,
    productos: [{ id_modelo: 100, id_proveedor: 1, modelo: 'Cuadro A', categoria: 'Cuadro', estado:1, estado_diseno:1, estado_categoria:1, cantidad: 30 }],
  });
  proveedorService.listarActivos = async () => [{ id_proveedor: 1, razon_social: 'Proveedor activo' }];
  const entrada = [8, 25].map((id) => ({ id_contrato: id, productos: [{ id_modelo: 100, cantidad: 30, id_proveedor: 1 }] }));
  try {
    const { ordenes } = await compraMasivaService.revisar(entrada);
    assert.equal(ordenes.length, 1);
    assert.equal(ordenes[0].productos.length, 1);
    assert.equal(ordenes[0].productos[0].cantidad, 60);
    assert.equal(ordenes[0].productos[0].distribuciones[0].colegio,'Colegio 8');
    assert.deepEqual(ordenes[0].productos[0].distribuciones.map((d) => [d.id_contrato, d.original, d.cantidad]), [[8, 30, 30], [25, 30, 30]]);
    for (const cantidad of [-1, 30.5, null, 2147483648]) {
      const bad = structuredClone(entrada); bad[0].productos[0].cantidad = cantidad;
      await assert.rejects(compraMasivaService.revisar(bad), /entero/);
    }
    const extra = structuredClone(entrada); extra[0].productos[0].cantidad = 35;
    const adicional = await compraMasivaService.revisar(extra);
    assert.equal(adicional.ordenes[0].productos[0].cantidad, 65, 'Acepta cantidades por encima del contrato y conserva su cantidad original');
    const bad = structuredClone(entrada); bad[0].productos[0].id_proveedor = 99;
    await assert.rejects(compraMasivaService.revisar(bad), /proveedor/);
    const parcial = structuredClone(entrada); parcial[0].productos[0].cantidad = 0;
    const { ordenes: soloPendiente } = await compraMasivaService.revisar(parcial);
    assert.equal(soloPendiente[0].productos[0].cantidad, 30, 'Una línea en cero se omite y las demás se agrupan');
    await assert.rejects(compraMasivaService.revisar([entrada[0], entrada[0]]), /duplicados/);
    await assert.rejects(compraMasivaService.revisar([]), /contratos/);
    const distinto = structuredClone(entrada); distinto[0].productos[0].id_modelo = 101;
    await assert.rejects(compraMasivaService.revisar(distinto), /no coincide/);
    await assert.rejects(compraMasivaService.confirmar('invalid'), /inválida/);
  } finally {
    contratoService.obtenerPorId = getContrato;
    proveedorService.listarActivos = getProveedores;
    contratoPedidoService.agregarResumenCantidades=getResumen;
    contratoPedidoService.despachados=getDespachados;
  }
});

test('combos: productos expandidos se agrupan por modelo y proveedor sin volver a sumar combos', async () => {
  const originales={contrato:contratoService.obtenerPorId,proveedores:proveedorService.listarActivos,resumen:contratoPedidoService.agregarResumenCantidades,despachados:contratoPedidoService.despachados};
  contratoPedidoService.agregarResumenCantidades=async contrato=>contrato;
  contratoPedidoService.despachados=async()=>new Set();
  contratoService.obtenerPorId=async()=>({id_contrato:300,colegio:'Colegio con combo',cliente:'Prueba',fecha_entrega:null,
    productos:[
      {id_modelo:110,id_proveedor:1,modelo:'Cuadro A',categoria:'Cuadros',cantidad:10,estado:1,estado_diseno:1,estado_categoria:1},
      {id_modelo:220,id_proveedor:2,modelo:'Book B',categoria:'Anuarios',cantidad:5,estado:1,estado_diseno:1,estado_categoria:1},
    ],
    combos:[{nombre:'Combo A+B',cantidad:5,componentes:[{id_modelo:110,cantidad:1},{id_modelo:220,cantidad:1}]}],
  });
  proveedorService.listarActivos=async()=>[{id_proveedor:1,razon_social:'Proveedor 1'},{id_proveedor:2,razon_social:'Proveedor 2'}];
  try{
    const {ordenes}=await compraMasivaService.revisar([{id_contrato:300,productos:[
      {id_modelo:110,id_proveedor:1,cantidad:10},{id_modelo:220,id_proveedor:2,cantidad:5},
    ]}]);
    assert.equal(ordenes.length,2,'Cada proveedor recibe su orden');
    assert.deepEqual(ordenes.map(o=>[o.id_proveedor,o.productos[0].id_modelo,o.productos[0].cantidad]),[[1,110,10],[2,220,5]]);
    assert.equal(ordenes.reduce((total,o)=>total+o.productos[0].cantidad,0),15,'El detalle combo no vuelve a sumarse');
  }finally{contratoService.obtenerPorId=originales.contrato;proveedorService.listarActivos=originales.proveedores;contratoPedidoService.agregarResumenCantidades=originales.resumen;contratoPedidoService.despachados=originales.despachados;}
});

test('MySQL: inserciones, distribuciones, idempotencia y rollback sin compras permanentes', { skip: process.env.TEST_MYSQL !== '1' }, async () => {
  const getContrato = contratoService.obtenerPorId;
  const getConnection = pool.getConnection.bind(pool);
  const conn = await getConnection();
  const tablas = ['contratos_referencia', 'modelos', 'contrato_detalles', 'ordenes_compra', 'orden_detalles', 'orden_distribuciones'];
  async function conteos() {
    const resultado = [];
    for (const tabla of tablas) resultado.push((await conn.query('SELECT COUNT(*) AS n FROM ??', [tabla]))[0][0].n);
    return resultado;
  }
  const antes = await conteos();
  let forzarError = false;
  const query = conn.query.bind(conn);
  // Mantiene INSERT/UPDATE y relaciones reales en una transacción que se revierte al terminar.
  pool.getConnection = async () => ({
    query: async (sql, args) => {
      if (forzarError && sql.startsWith('INSERT INTO orden_distribuciones')) throw new Error('Fallo de distribución simulado');
      return query(sql, args);
    },
    beginTransaction: () => conn.beginTransaction(),
    commit: async () => {},
    rollback: () => conn.rollback(),
    release: () => {},
  });
  const proveedores = await proveedorService.listarActivos();
  assert.ok(proveedores.length >= 2, 'Se necesitan dos proveedores activos para esta prueba');
  const modelosPrueba = [];
  for (const proveedor of proveedores.slice(0,2)) {
    const [[modelo]] = await conn.query(`SELECT m.id_modelo FROM modelos m
      JOIN disenios d ON d.id_diseno=m.id_diseno JOIN categorias c ON c.id_categoria=d.id_categoria
      WHERE d.id_proveedor=? AND m.estado=1 AND d.estado=1 AND c.estado=1 LIMIT 1`, [proveedor.id_proveedor]);
    assert.ok(modelo, 'Asociar un diseno con modelos activos al proveedor antes de esta prueba');
    modelosPrueba.push({...modelo,id_proveedor:proveedor.id_proveedor});
  }
  assert.notEqual(modelosPrueba[0].id_modelo,modelosPrueba[1].id_modelo,'Esta prueba requiere dos modelos distintos');
  contratoService.obtenerPorId = async (id) => ({id_contrato:Number(id),colegio:`Colegio real ${id}`,cliente:'Responsable',fecha_entrega:null,
    productos:modelosPrueba.map((m,i)=>({...m,modelo:'Modelo local '+m.id_modelo,categoria:'Cuadro',cantidad:i?2:30,
      estado:1,estado_diseno:1,estado_categoria:1,id_proveedor:m.id_proveedor}))});
  const entrada = [2000000101,2000000102].map(id=>({id_contrato:id,productos:modelosPrueba.map((m,i)=>({id_modelo:m.id_modelo,cantidad:i?2:30,id_proveedor:m.id_proveedor}))}));
  try {
    const revision = await compraMasivaService.revisar(entrada);
    const result = await compraMasivaService.confirmar(revision.token);
    assert.equal(result.ordenes.length, 2);
    for (const o of result.ordenes) {
      const proveedor = proveedores.find(p=>p.id_proveedor===o.id_proveedor);
      const prefijo = proveedor.razon_social==='Joselito'?'JOS':proveedor.razon_social==='LALO'?'LAL':null;
      if(prefijo)assert.match(o.codigo,new RegExp(`^OC-${prefijo}-\\d{4,}$`));
      assert.equal(o.estado,'Borrador');
      assert.equal(o.modelos,1);
      assert.ok(o.total>0);
    }
    const repetida = await compraMasivaService.confirmar(revision.token);
    assert.equal(repetida.repetida, true);
    assert.deepEqual(repetida.ordenes,result.ordenes,'El reintento mantiene códigos y métricas');
    assert.deepEqual(repetida.ordenes.map((o) => o.id_orden), result.ordenes.map((o) => o.id_orden));
    const [lineas] = await conn.query(`SELECT od.cantidad_pedida, SUM(d.cantidad_asignada) AS asignada
      FROM orden_detalles od JOIN orden_distribuciones d ON d.id_orden_detalle=od.id_orden_detalle
      WHERE od.id_orden IN (?) GROUP BY od.id_orden_detalle`, [result.ordenes.map((o) => o.id_orden)]);
    assert.equal(lineas.length, 2);
    lineas.forEach((l) => assert.equal(Number(l.asignada), l.cantidad_pedida));
    const [originales] = await conn.query(`SELECT cd.cantidad_requerida FROM contrato_detalles cd
      JOIN contratos_referencia cr ON cr.id_contrato=cd.id_contrato WHERE cr.id_contrato_api IN (?)`, [entrada.map((c) => c.id_contrato)]);
    assert.deepEqual(originales.map((r) => r.cantidad_requerida).sort((a, b) => a - b), [2, 2, 30, 30]);
    await conn.rollback();
    assert.deepEqual(await conteos(), antes);
    const segunda = await compraMasivaService.revisar(entrada);
    forzarError = true;
    await assert.rejects(compraMasivaService.confirmar(segunda.token), /simulado/);
    assert.deepEqual(await conteos(), antes);
    const tercera = await compraMasivaService.revisar(entrada);
    const originalMock = contratoService.obtenerPorId;
    contratoService.obtenerPorId = async (id) => ({ ...await originalMock(id), cliente: 'Cambió el colegio' });
    await assert.rejects(compraMasivaService.confirmar(tercera.token), /cambiaron/);
  } finally {
    await conn.rollback();
    pool.getConnection = getConnection;
    contratoService.obtenerPorId = getContrato;
    conn.release();
  }
});

test('códigos por proveedor: independientes, concurrentes, reintentables y sin escrituras reales', async () => {
  const originales = { conexion: pool.getConnection, contrato: contratoService.obtenerPorId, proveedores: proveedorService.listarActivos, resumen: contratoPedidoService.agregarResumenCantidades, despachados: contratoPedidoService.despachados };
  contratoPedidoService.agregarResumenCantidades=async contrato=>contrato;
  contratoPedidoService.despachados=async()=>new Set();
  const catalogo = [{id_proveedor:42,razon_social:'LALO'},{id_proveedor:73,razon_social:'Joselito'},{id_proveedor:84,razon_social:'LíderBook'}];
  let registros = [
    {id_orden:101,id_proveedor:42,codigo:'OC-LAL-0008'},
    {id_orden:102,id_proveedor:73,codigo:'OC-JOS-0007'},
    {id_orden:103,id_proveedor:84,codigo:'OC-LIB-0006'},
    {id_orden:104,id_proveedor:73,codigo:'OC-MAS-999999'},
  ];
  const historicos=structuredClone(registros);
  let siguienteId=9000, cola=Promise.resolve(), fallar=false;
  const modeloPorProveedor = new Map([[42,100],[73,101],[84,102]]);
  const proveedorPorContrato = new Map();
  proveedorService.listarActivos=async()=>catalogo;
  contratoService.obtenerPorId=async id=>({id_contrato:Number(id),colegio:'Colegio de prueba',cliente:'Cliente',fecha_entrega:null,
    productos:[{id_modelo:modeloPorProveedor.get(proveedorPorContrato.get(Number(id))),id_proveedor:proveedorPorContrato.get(Number(id)),modelo:'Modelo',categoria:'Cuadro',estado:1,estado_diseno:1,estado_categoria:1,cantidad:1}]});
  // Simula transacciones y el bloqueo compartido de MySQL, incluso entre conexiones.
  pool.getConnection=async()=>{
    let liberar, transaccion=null, bloqueado=false, contratoActual=null;
    const filas=()=>transaccion??registros;
    return {
      async query(sql,args=[]) {
        if(sql.includes("GET_LOCK('ishume_compra_masiva'")) {
          const anterior=cola;cola=new Promise(r=>{liberar=r;});await anterior;bloqueado=true;
          return [[{adquirido:1}]];
        }
        if(sql.includes('RELEASE_LOCK')){bloqueado=false;liberar();return [[{}]];}
        if(sql.includes('WHERE observaciones = ?')) return [filas().filter(o=>o.observaciones===args[0])];
        if(sql.includes('AS modelos')) return [filas().filter(o=>args[0].includes(o.id_orden)).map(o=>({...o,proveedor:catalogo.find(p=>p.id_proveedor===o.id_proveedor).razon_social,total:1,modelos:1}))];
      if(sql.includes('AS cantidad_comprada')){
        assert.ok(bloqueado&&transaccion,'Recalcular unidades dentro del bloqueo y transacción');
        const ids=(Array.isArray(args[1])?args[1]:[args[1]]).map(Number);
        const cantidades=new Map();
        for(const orden of filas()) if(orden.id_contrato_api===Number(args[0])&&orden.estado!=='Cancelada'&&ids.includes(orden.id_modelo))
          cantidades.set(orden.id_modelo,(cantidades.get(orden.id_modelo)||0)+orden.cantidad_asignada);
        return [[...cantidades].map(([id_modelo,cantidad_comprada])=>({id_modelo,cantidad_comprada}))];
      }
      if(sql.includes('AS cantidad')&&sql.includes('FROM contratos_referencia cr')&&sql.includes('SUM(d.cantidad_asignada)')){
        assert.ok(bloqueado&&transaccion,'Calcular extras dentro del bloqueo y la transacción');
        const cantidad=filas().filter(o=>o.id_contrato_api===Number(args[0])&&o.id_modelo===Number(args[1])&&o.estado!=='Cancelada').reduce((s,o)=>s+o.cantidad_asignada,0);
        return [[{cantidad}]];
      }
      if(sql.startsWith('SELECT DISTINCT cr.id_contrato_api')){assert.ok(bloqueado&&transaccion,'Comprobar contrato dentro del bloqueo y transaccion');contratoActual=args[0][0];return [filas().filter(o=>args[0].includes(o.id_contrato_api)).map(o=>({id_contrato_api:o.id_contrato_api}))];}
        if(sql.startsWith('SELECT m.id_modelo FROM modelos')) {assert.ok(bloqueado&&transaccion);return [[{id_modelo:args[0]}]];}
        if(sql.includes('FOR UPDATE')) {assert.ok(bloqueado&&transaccion);return [catalogo.filter(p=>args[0].includes(p.id_proveedor))];}
        if(sql.includes('SUBSTRING_INDEX')) {
          assert.ok(bloqueado&&transaccion,'El máximo se lee dentro de la transacción y el bloqueo');
          assert.match(sql,/id_proveedor=\?/);assert.match(sql,/NOT LIKE 'OC-MAS-%'/);
          return [[{numero:Math.max(0,...filas().filter(o=>o.id_proveedor===args[0]&&/^OC-[A-Z0-9]+-[0-9]+$/.test(o.codigo)&&!o.codigo.startsWith('OC-MAS-')).map(o=>Number(o.codigo.split('-').at(-1))))}]];
        }
        if(sql.startsWith('SELECT id_orden FROM ordenes_compra WHERE codigo=')) return [filas().filter(o=>o.codigo===args[0])];
        if(sql.startsWith('INSERT INTO ordenes_compra')) {
          assert.ok(!filas().some(o=>o.codigo===args[0]),'Código único');
          const id_orden=++siguienteId;transaccion.push({id_orden,codigo:args[0],id_proveedor:args[1],observaciones:args[2],estado:'Borrador',id_contrato_api:contratoActual,id_modelo:modeloPorProveedor.get(args[1]),cantidad_asignada:0,cantidad_extra:0});
          return [{insertId:id_orden}];
        }
        if(sql.startsWith('INSERT INTO orden_distribuciones')&&fallar){fallar=false;throw Error('Fallo simulado antes del commit');}
        if(sql.startsWith('INSERT INTO orden_distribuciones')){
          const orden=filas().at(-1);orden.cantidad_asignada=Number(args[2]);orden.cantidad_extra=Number(args[3]);return [{insertId:1}];
        }
        if(sql.startsWith('SELECT id_contrato FROM')){contratoActual=Number(args[0]);return [[{id_contrato:1}]];}
        if(sql.startsWith('SELECT id_modelo FROM'))return [[{id_modelo:1}]];
        if(sql.startsWith('SELECT id_detalle_contrato FROM'))return [[{id_detalle_contrato:1}]];
        if(sql.startsWith('INSERT INTO'))return [{insertId:1}];
        throw Error('Consulta no prevista: '+sql);
      },
      async beginTransaction(){transaccion=structuredClone(registros);},
      async commit(){registros=transaccion;transaccion=null;},
      async rollback(){transaccion=null;},
      release(){assert.equal(bloqueado,false,'Siempre libera el bloqueo');},
    };
  };
  let siguienteContrato=10000;
  const revisar=(id,contrato=++siguienteContrato)=>{
    proveedorPorContrato.set(contrato,id);
    return compraMasivaService.revisar([{id_contrato:contrato,productos:[{id_modelo:modeloPorProveedor.get(id),cantidad:1,id_proveedor:id}]}]);
  };
  const guardar=async id=>compraMasivaService.confirmar((await revisar(id)).token);
  try {
    assert.equal((await guardar(73)).ordenes[0].codigo,'OC-JOS-0008');
    for(const numero of ['0009','0010','0011']) assert.equal((await guardar(42)).ordenes[0].codigo,'OC-LAL-'+numero);
    assert.equal((await guardar(73)).ordenes[0].codigo,'OC-JOS-0009');
    assert.equal((await guardar(84)).ordenes[0].codigo,'OC-LIB-0007');
    const a=await revisar(73),b=await revisar(73);
    const simultaneas=await Promise.all([compraMasivaService.confirmar(a.token),compraMasivaService.confirmar(b.token)]);
    assert.deepEqual(simultaneas.map(r=>r.ordenes[0].codigo).sort(),['OC-JOS-0010','OC-JOS-0011']);
    const revision=await revisar(42),antes=registros.length;
    const doble=await Promise.all([compraMasivaService.confirmar(revision.token),compraMasivaService.confirmar(revision.token)]);
    assert.equal(registros.length,antes+1);assert.deepEqual(doble[0].ordenes,doble[1].ordenes);assert.equal(doble[1].repetida,true);
    const fallida=await revisar(84),previos=structuredClone(registros);fallar=true;
    await assert.rejects(compraMasivaService.confirmar(fallida.token),/Fallo simulado/);
    assert.deepEqual(registros,previos,'Rollback sin pedidos parciales');
    assert.equal((await compraMasivaService.confirmar(fallida.token)).ordenes[0].codigo,'OC-LIB-0008','Reintento tras fallo no consume correlativo visible');
    assert.deepEqual(registros.slice(0,historicos.length),historicos,'No renumera registros previos ni OC-MAS');
    assert.equal(new Set(registros.map(o=>o.codigo)).size,registros.length);
    const uno=await revisar(73,99999),dos=await revisar(73,99999),conteo=registros.length;
    const concurrentes=await Promise.allSettled([compraMasivaService.confirmar(uno.token),compraMasivaService.confirmar(dos.token)]);
    assert.equal(concurrentes.filter(r=>r.status==='fulfilled').length,2,'Permite pedidos adicionales explícitos con revisiones distintas');
    assert.equal(registros.length,conteo+2,'Cada confirmación independiente conserva su propia orden');
    registros.filter(o=>o.id_contrato_api===99999).forEach(o=>{o.estado='Cancelada';});
    const cancelada=await revisar(73,99999);const reabastecida=await compraMasivaService.confirmar(cancelada.token);
    assert.equal(reabastecida.ordenes.length,1,'Una orden cancelada no cuenta como cantidad comprometida');

  } finally {
    pool.getConnection=originales.conexion;contratoService.obtenerPorId=originales.contrato;proveedorService.listarActivos=originales.proveedores;
    contratoPedidoService.agregarResumenCantidades=originales.resumen;
    contratoPedidoService.despachados=originales.despachados;
  }
});

test('MySQL: distribuye extras históricamente, respeta compras previas y cancelaciones con rollback', { skip: process.env.TEST_MYSQL !== '1' }, async () => {
  const originales={query:pool.query,getConnection:pool.getConnection,contrato:contratoService.obtenerPorId};
  const conn=await pool.getConnection();
  const query=conn.query.bind(conn);
  let transaccionAbierta=false;
  const idContrato=2000000201;
  try {
    pool.query=query;
    pool.getConnection=async()=>( {
      query,
      beginTransaction:async()=>{if(!transaccionAbierta){await conn.beginTransaction();transaccionAbierta=true;}},
      commit:async()=>{},
      rollback:async()=>{if(transaccionAbierta){await conn.rollback();transaccionAbierta=false;}},
      release:()=>{},
    });
    const proveedores=await proveedorService.listarActivos();
    let modelo;
    for(const proveedor of proveedores){
      const [[row]]=await query(`SELECT m.id_modelo,d.id_proveedor FROM modelos m
        JOIN disenios d ON d.id_diseno=m.id_diseno JOIN categorias c ON c.id_categoria=d.id_categoria
        WHERE d.id_proveedor=? AND m.estado=1 AND d.estado=1 AND c.estado=1 LIMIT 1`,[proveedor.id_proveedor]);
      if(row){modelo=row;break;}
    }
    assert.ok(modelo,'Se requiere un modelo activo del catálogo para la prueba reversible');
  let cantidadContrato=11;
  contratoService.obtenerPorId=async()=>({id_contrato:idContrato,colegio:'Contrato simulado adicional',cliente:'Prueba',fecha_entrega:null,
      productos:[{id_modelo:modelo.id_modelo,id_proveedor:modelo.id_proveedor,modelo:'Modelo simulado',categoria:'Prueba',cantidad:cantidadContrato,
        estado:1,estado_diseno:1,estado_categoria:1}]});
    const resumen=async()=>contratoPedidoService.agregarResumenCantidades(await contratoService.obtenerPorId(String(idContrato)));
    const seleccion=(cantidad)=>[{id_contrato:idContrato,productos:[{id_modelo:modelo.id_modelo,id_proveedor:modelo.id_proveedor,cantidad}]}];
    assert.equal((await resumen()).productos[0].cantidad_pendiente,11,'El contrato PHP de 11 inicia con 11 por comprar');
    const inicial=await compraMasivaService.revisar(seleccion(10));
    const guardadaInicial=await compraMasivaService.confirmar(inicial.token);
    const idOrdenInicial=guardadaInicial.ordenes[0].id_orden;
    assert.equal((await resumen()).productos[0].cantidad_pendiente,1,'La primera orden deja una unidad original pendiente');
    const adicional=await compraMasivaService.revisar(seleccion(3));
    const guardadaAdicional=await compraMasivaService.confirmar(adicional.token);
    const idOrdenAdicional=guardadaAdicional.ordenes[0].id_orden;
    assert.notEqual(idOrdenAdicional,idOrdenInicial,'La compra adicional crea una orden distinta aunque PHP no cambie');
    const [registros]=await query(`SELECT o.id_orden,SUM(d.cantidad_asignada) AS cantidad,SUM(d.cantidad_extra) AS extras
      FROM contratos_referencia cr JOIN contrato_detalles cd ON cd.id_contrato=cr.id_contrato
      JOIN orden_distribuciones d ON d.id_detalle_contrato=cd.id_detalle_contrato
      JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle AND od.id_modelo=cd.id_modelo
      JOIN ordenes_compra o ON o.id_orden=od.id_orden
      WHERE cr.id_contrato_api=? AND cd.id_modelo=? GROUP BY o.id_orden ORDER BY o.id_orden`,[idContrato,modelo.id_modelo]);
    assert.deepEqual(registros.map(r=>Number(r.cantidad)),[10,3],'Se conservan las cantidades totales de ambas órdenes');
    assert.deepEqual(registros.map(r=>Number(r.extras)),[0,2],'La segunda orden cubre una unidad original y guarda dos extras');
    cantidadContrato=13;
    const cantidades=(await resumen()).productos[0];
    assert.equal(cantidades.cantidad_comprada,13);
    assert.equal(cantidades.cantidad_pendiente,0,'El cambio posterior de PHP no pierde las compras registradas');
    const [[extraHistorico]]=await query('SELECT cantidad_extra FROM orden_distribuciones WHERE id_orden_detalle IN (SELECT id_orden_detalle FROM orden_detalles WHERE id_orden=?)',[idOrdenAdicional]);
    assert.equal(Number(extraHistorico.cantidad_extra),2,'El extra histórico no cambia al actualizar PHP');
    await query("UPDATE ordenes_compra SET estado='Cancelada' WHERE id_orden=?",[idOrdenInicial]);
    const luegoDeCancelar=(await resumen()).productos[0];
    assert.equal(luegoDeCancelar.cantidad_comprada,3,'La orden cancelada deja de contar como compra activa');
    assert.equal(luegoDeCancelar.cantidad_pendiente,10,'Solo la orden no cancelada mantiene unidades comprometidas');
    const siguiente=await compraMasivaService.revisar(seleccion(3));
    const nueva=await compraMasivaService.confirmar(siguiente.token);
    const [[nuevoExtra]]=await query(`SELECT d.cantidad_asignada,d.cantidad_extra FROM orden_distribuciones d
      JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle WHERE od.id_orden=?`,[nueva.ordenes[0].id_orden]);
    assert.equal(Number(nuevoExtra.cantidad_asignada),3);
    assert.equal(Number(nuevoExtra.cantidad_extra),0,'La compra cancelada libera su parte original y la nueva cubre el pendiente');
    cantidadContrato=6;
    const nuevaAdicional=await compraMasivaService.revisar(seleccion(5));
    const guardadaNuevaAdicional=await compraMasivaService.confirmar(nuevaAdicional.token);
    const idOrdenExtra=guardadaNuevaAdicional.ordenes[0].id_orden;
    assert.notEqual(idOrdenExtra,idOrdenInicial,'La orden adicional obtiene un identificador independiente');
    const [[extraCinco]]=await query(`SELECT d.cantidad_asignada,d.cantidad_extra FROM orden_distribuciones d
      JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle WHERE od.id_orden=?`,[idOrdenExtra]);
    assert.equal(Number(extraCinco.cantidad_asignada),5,'La nueva orden contiene solo las cinco unidades solicitadas');
    assert.equal(Number(extraCinco.cantidad_extra),5,'Las cinco unidades quedan identificadas históricamente como extras');
    const [[previaIntacta]]=await query(`SELECT SUM(d.cantidad_asignada) AS cantidad FROM orden_distribuciones d
      JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle WHERE od.id_orden=?`,[idOrdenAdicional]);
    assert.equal(Number(previaIntacta.cantidad),3,'La compra adicional no modifica la orden anterior');
  } finally {
    if(transaccionAbierta)await conn.rollback();
    pool.query=originales.query;pool.getConnection=originales.getConnection;contratoService.obtenerPorId=originales.contrato;
    conn.release();
  }
});

function instalarConexionDisenio({ proveedorEstado = 'Activo', proveedorId = 7 } = {}) {
  const original = pool.getConnection;
  const design = { id_diseno: 12, id_categoria: 3, estado_categoria: 1, id_proveedor: 7,
    nombre_proveedor: 'Proveedor 7', estado_proveedor: 'Inactivo', nombre_diseno: 'Diseño',
    estado: 1, total_modelos: 2 };
  const ejecutadas = [];
  let rollback = false;
  const connection = {
    async query(sql, params = []) {
      ejecutadas.push({ sql, params });
      if (sql.includes('FROM categorias')) return [[{ id_categoria: 3, estado: 1 }]];
      if (sql.includes('FROM proveedores')) {
        return [proveedorId === Number(params[0]) ? [{ id_proveedor: proveedorId, estado: proveedorEstado }] : []];
      }
      if (sql.includes('SELECT id_categoria, id_proveedor, estado')) {
        return [[{ id_categoria: 3, id_proveedor: 7, estado: 1 }]];
      }
      if (sql.includes('FROM disenios AS d')) return [[{ ...design }]];
      if (sql.startsWith('INSERT INTO disenios')) return [{ insertId: 12, affectedRows: 1 }];
      if (sql.startsWith('UPDATE disenios')) {
        design.id_proveedor = params[1];
        design.nombre_proveedor = `Proveedor ${params[1]}`;
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Consulta no prevista: ${sql}`);
    },
    async beginTransaction() {}, async commit() {}, async rollback() { rollback = true; }, release() {},
  };
  pool.getConnection = async () => connection;
  return { restore: () => { pool.getConnection = original; }, ejecutadas, get rollback() { return rollback; } };
}

test('diseños: crea con proveedor único y rechaza proveedores inactivos o inexistentes', async () => {
  const active = instalarConexionDisenio();
  try {
    await disenioService.crear({ idCategoria: 3, idProveedor: 7, nombre: 'Diseño' });
    const insert = active.ejecutadas.find(({ sql }) => sql.startsWith('INSERT INTO disenios'));
    assert.match(insert.sql, /id_categoria, id_proveedor, nombre_diseno/);
    assert.deepEqual(insert.params, [3, 7, 'Diseño']);
  } finally { active.restore(); }

  for (const { proveedorEstado, proveedorId, status } of [
    { proveedorEstado: 'Inactivo', proveedorId: 7, status: 409 },
    { proveedorEstado: 'Activo', proveedorId: 8, status: 404 },
  ]) {
    const mock = instalarConexionDisenio({ proveedorEstado, proveedorId });
    try {
      await assert.rejects(disenioService.crear({ idCategoria: 3, idProveedor: 7, nombre: 'Diseño' }),
        (error) => error.status === status);
      assert.equal(mock.ejecutadas.some(({ sql }) => sql.startsWith('INSERT INTO disenios')), false);
      assert.equal(mock.rollback, true);
    } finally { mock.restore(); }
  }
});

test('diseños: conserva proveedor histórico inactivo, pero no permite reasignar otro inactivo', async () => {
  const retained = instalarConexionDisenio({ proveedorEstado: 'Inactivo', proveedorId: 7 });
  try {
    const updated = await disenioService.actualizar(12, { idCategoria: 3, idProveedor: 7, nombre: 'Renombrado' });
    assert.equal(updated.id_proveedor, 7);
    assert.ok(retained.ejecutadas.some(({ sql }) => sql.startsWith('UPDATE disenios')));
  } finally { retained.restore(); }

  const changed = instalarConexionDisenio({ proveedorEstado: 'Inactivo', proveedorId: 8 });
  try {
    await assert.rejects(disenioService.actualizar(12, { idCategoria: 3, idProveedor: 8, nombre: 'Renombrado' }),
      (error) => error.status === 409);
    assert.equal(changed.ejecutadas.some(({ sql }) => sql.startsWith('UPDATE disenios')), false);
    assert.equal(changed.rollback, true);
  } finally { changed.restore(); }
});

test.after(async () => { await pool.end(); });
