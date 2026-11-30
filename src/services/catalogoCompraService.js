import { pool } from '../config/db.js';
import { withModelImageUrl } from './modelImageService.js';

export const catalogoModelosSql = `(SELECT m.id_modelo, m.nombre_modelo AS nombre, m.imagen_path, m.presentacion,
  d.nombre_diseno AS tipo, c.nombre_categoria AS categoria, m.nivel_educativo
  FROM modelos m JOIN disenios d ON d.id_diseno=m.id_diseno
  JOIN categorias c ON c.id_categoria=d.id_categoria)`;

// La API externa solo aporta el ID local y la cantidad; el catalogo es la fuente de nombres y proveedores.
export async function completarModelos(lineas, connection = pool) {
  if (!Array.isArray(lineas) || !lineas.length) return [];
  const ids = lineas.map(p => p?.id_modelo);
  if (ids.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
    throw Object.assign(new Error('El contrato contiene IDs de modelo invalidos o repetidos.'), { status: 502 });
  }
  const [modelos] = await connection.query(`SELECT m.id_modelo, m.id_diseno, m.imagen_path, m.nombre_modelo AS modelo,
    m.presentacion, m.presentacion AS descripcion, m.precio, m.estado, d.nombre_diseno AS tipo, d.estado AS estado_diseno,
    c.nombre_categoria AS categoria, c.estado AS estado_categoria, m.nivel_educativo AS nivel
    FROM modelos m JOIN disenios d ON d.id_diseno=m.id_diseno
    JOIN categorias c ON c.id_categoria=d.id_categoria WHERE m.id_modelo IN (?)`, [ids]);
  if (modelos.length !== ids.length) {
    const encontrados = new Set(modelos.map((modelo) => modelo.id_modelo));
    const faltantes = ids.filter((id) => !encontrados.has(id));
    throw Object.assign(new Error(`El contrato referencia los modelos ${faltantes.join(', ')}, que no existen con esos IDs en el catálogo de Compras. Actualiza las referencias del contrato al ID vigente del catálogo.`), { status: 409 });
  }
  const [proveedores] = await connection.query(`SELECT d.id_diseno, d.id_proveedor,
    p.razon_social AS nombre_proveedor, p.estado AS estado_proveedor
    FROM disenios d JOIN proveedores p ON p.id_proveedor=d.id_proveedor
    WHERE d.id_diseno IN (?)`, [modelos.map(m => m.id_diseno)]);
  return lineas.map(linea => {
    const modelo = modelos.find(m => m.id_modelo === linea.id_modelo);
    const proveedor = proveedores.find(p => p.id_diseno === modelo.id_diseno);
    return withModelImageUrl({ ...linea, ...modelo, ...proveedor });
  });
}

export async function validarAbastecimiento(connection, idModelo, idProveedor) {
  const [rows] = await connection.query(`SELECT m.id_modelo FROM modelos m
    JOIN disenios d ON d.id_diseno=m.id_diseno JOIN categorias c ON c.id_categoria=d.id_categoria
    JOIN proveedores pr ON pr.id_proveedor=d.id_proveedor
    WHERE m.id_modelo=? AND d.id_proveedor=? AND m.estado=1 AND d.estado=1 AND c.estado=1
      AND pr.estado='Activo' FOR UPDATE`, [idModelo, idProveedor]);
  if (!rows.length) throw Object.assign(new Error('El modelo no esta activo o el proveedor no abastece su diseno.'), { status: 409 });
}
