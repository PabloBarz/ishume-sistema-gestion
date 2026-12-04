import {pool} from '../config/db.js';
import {ESTADOS_DESPACHO_BLOQUEANTE} from '../../public/js/shared/despachoCalculos.js';

// Consultas de pedidos históricos y cantidades comprometidas por contrato/modelo.
export const contratoPedidoService={
  async cantidadCompradaContrato(idContrato,conn=pool){
    const [[row]]=await conn.query(`SELECT COALESCE(SUM(d.cantidad_asignada),0) AS cantidad
      FROM contratos_referencia cr
      JOIN contrato_detalles cd ON cd.id_contrato=cr.id_contrato
      JOIN orden_distribuciones d ON d.id_detalle_contrato=cd.id_detalle_contrato
      JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle AND od.id_modelo=cd.id_modelo
      JOIN ordenes_compra o ON o.id_orden=od.id_orden AND o.estado<>'Cancelada'
      WHERE cr.id_contrato_api=?`,[Number(idContrato)]);
    return Number(row.cantidad);
  },
  async registrados(ids,conn=pool){
    const unicos=[...new Set(ids.map(Number))];
    if(!unicos.length)return new Set();
    if(unicos.some(id=>!Number.isSafeInteger(id)||id<1||id>2147483647))throw Object.assign(new Error('ID de contrato inválido.'),{status:400});
    const [rows]=await conn.query(`SELECT DISTINCT cr.id_contrato_api
      FROM contratos_referencia cr
      JOIN contrato_detalles cd ON cd.id_contrato=cr.id_contrato
      JOIN orden_distribuciones d ON d.id_detalle_contrato=cd.id_detalle_contrato
      JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle
      JOIN ordenes_compra o ON o.id_orden=od.id_orden
      WHERE cr.id_contrato_api IN (?) AND o.estado<>'Cancelada'`,[unicos]);
    return new Set(rows.map(r=>Number(r.id_contrato_api)));
  },
  // Contratos (ID de la API) con despacho registrado: quedan cerrados para nuevas compras.
  // Con bloquear=true la lectura ve el último despacho confirmado aunque la transacción tenga una instantánea previa.
  async despachados(ids,conn=pool,{bloquear=false}={}){
    const unicos=[...new Set(ids.map(Number))];
    if(!unicos.length)return new Set();
    if(unicos.some(id=>!Number.isSafeInteger(id)||id<1||id>2147483647))throw Object.assign(new Error('ID de contrato inválido.'),{status:400});
    const [rows]=await conn.query(`/* compras:despachados */ SELECT DISTINCT cr.id_contrato_api
      FROM despachos d JOIN contratos_referencia cr ON cr.id_contrato=d.id_contrato
      WHERE cr.id_contrato_api IN (?) AND d.estado IN (?)${bloquear?' LOCK IN SHARE MODE':''}`,[unicos,ESTADOS_DESPACHO_BLOQUEANTE]);
    return new Set(rows.map(r=>Number(r.id_contrato_api)));
  },
  async agregarResumenCantidades(contrato,conn=pool){
    const modelos=[...new Set((contrato.productos??[]).map(p=>Number(p.id_modelo)))];
    if(!modelos.length)return {...contrato,productos:[]};
    if(modelos.some(id=>!Number.isSafeInteger(id)||id<1||id>2147483647))throw Object.assign(new Error('ID de modelo inválido.'),{status:400});
    const [rows]=await conn.query(`SELECT cd.id_modelo,COALESCE(SUM(d.cantidad_asignada),0) AS cantidad_comprada
      FROM contratos_referencia cr
      JOIN contrato_detalles cd ON cd.id_contrato=cr.id_contrato
      JOIN orden_distribuciones d ON d.id_detalle_contrato=cd.id_detalle_contrato
      JOIN orden_detalles od ON od.id_orden_detalle=d.id_orden_detalle AND od.id_modelo=cd.id_modelo
      JOIN ordenes_compra o ON o.id_orden=od.id_orden AND o.estado<>'Cancelada'
      WHERE cr.id_contrato_api=? AND cd.id_modelo IN (?)
      GROUP BY cd.id_modelo`,[Number(contrato.id_contrato),modelos]);
    const compradas=new Map(rows.map(r=>[Number(r.id_modelo),Number(r.cantidad_comprada)]));
    return {...contrato,productos:contrato.productos.map(p=>{
      const cantidadActual=Number(p.cantidad),cantidadComprada=compradas.get(Number(p.id_modelo))??0;
      const diferencia=cantidadActual-cantidadComprada;
      return {...p,cantidad_actual: cantidadActual,cantidad_comprada:cantidadComprada,
        cantidad_pendiente:Math.max(0,diferencia),sobrecomprado:Math.max(0,-diferencia)};
    })};
  },
};
