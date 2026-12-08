import { appendFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esEntornoDePrueba, pool } from '../config/db.js';

const SEED_CATALOGO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../database/ishume_inserts_catalogo.sql',
);

function literalSql(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return String(value);
  const escaped = String(value).replace(/\\/g, '\\\\').replace(/'/g, "''");
  return `_utf8mb4'${escaped}'`;
}

function generarInsert(modelo) {
  const nombre = literalSql(modelo.nombre_modelo);
  const idModelo = Number(modelo.id_modelo);
  const presentacion = literalSql(modelo.presentacion);
  const nivel = literalSql(modelo.nivel_educativo);
  const precio = literalSql(modelo.precio == null ? null : Number(modelo.precio));
  const imagen = literalSql(modelo.imagen_path);
  const diseno = literalSql(modelo.nombre_diseno);
  const categoria = literalSql(modelo.nombre_categoria);
  const proveedor = literalSql(modelo.nombre_proveedor);

  return [
    '',
    '-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.',
    'START TRANSACTION;',
    'INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)',
    `SELECT c.id_categoria, p.id_proveedor, ${diseno}, 1`,
    'FROM categorias c',
    'JOIN proveedores p ON p.estado = \'Activo\'',
    `WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(${proveedor}))`,
    `  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(${categoria}))`,
    '  AND c.estado = 1',
    '  AND NOT EXISTS (',
    '    SELECT 1 FROM disenios existente',
    '    WHERE existente.id_categoria = c.id_categoria',
    '      AND existente.id_proveedor = p.id_proveedor',
    `      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(${diseno}))`,
    '  );',
    'INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)',
    `SELECT ${idModelo}, d.id_diseno, ${nombre}, ${presentacion}, ${nivel}, ${precio}, ${imagen}, ${Number(modelo.estado) === 1 ? 1 : 0}`,
    'FROM disenios d',
    'JOIN categorias c ON c.id_categoria = d.id_categoria',
    'JOIN proveedores p ON p.id_proveedor = d.id_proveedor',
    `WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(${proveedor}))`,
    `  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(${categoria}))`,
    `  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(${diseno}))`,
    '  AND NOT EXISTS (',
    '    SELECT 1 FROM modelos existente',
    '    WHERE existente.id_diseno = d.id_diseno',
    `      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(${nombre}))`,
    `      AND existente.presentacion <=> ${presentacion}`,
    `      AND existente.nivel_educativo <=> ${nivel}`,
    '  );',
    'COMMIT;',
    '',
  ].join('\r\n');
}

// Anexa al SQL de catálogo del repositorio el INSERT del modelo recién creado.
// En pruebas no se toca el archivo del repositorio ni se consulta la base: la operación falla de
// forma segura antes de enviar SQL, salvo que la prueba inyecte su propio pool y archivo.
export function createCatalogoSeedService({ db = pool, seedPath = SEED_CATALOGO, entornoPrueba = esEntornoDePrueba() } = {}) {
  let colaEscritura = Promise.resolve();

  async function anexarInsert(idModelo) {
    if (entornoPrueba && seedPath === SEED_CATALOGO) {
      throw Object.assign(new Error('En pruebas no se actualiza el SQL de catálogo del repositorio ni se consulta la base.'),
        { code: 'ERR_SEED_EN_PRUEBAS' });
    }
    const [rows] = await db.query(
      `SELECT m.id_modelo, m.nombre_modelo, m.presentacion, m.nivel_educativo, m.precio,
              m.imagen_path, m.estado, d.nombre_diseno, c.nombre_categoria,
              p.razon_social AS nombre_proveedor
       FROM modelos m
       JOIN disenios d ON d.id_diseno = m.id_diseno
       JOIN categorias c ON c.id_categoria = d.id_categoria
       JOIN proveedores p ON p.id_proveedor = d.id_proveedor
       WHERE m.id_modelo = ?`,
      [idModelo],
    );

    if (!rows.length) throw new Error('No se encontró el modelo para actualizar el SQL de catálogo.');
    await appendFile(seedPath, generarInsert(rows[0]), { encoding: 'utf8' });
  }

  return {
    registrarModeloEnSeed(idModelo) {
      const operacion = colaEscritura.then(() => anexarInsert(idModelo));
      colaEscritura = operacion.catch(() => {});
      return operacion;
    },
  };
}

const catalogoSeed = createCatalogoSeedService();
export const registrarModeloEnSeed = idModelo => catalogoSeed.registrarModeloEnSeed(idModelo);
