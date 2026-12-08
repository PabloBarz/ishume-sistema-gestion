import { pool } from '../config/db.js';
import { registrarAuditoria } from './auditoriaService.js';

function apiError(message, status) {
  return Object.assign(new Error(message), { status });
}

function traducirDuplicado(error) {
  if (error.code !== 'ER_DUP_ENTRY') throw error;
  throw apiError('Ya existe una categoría con ese nombre.', 409);
}

const columnasCategoria = `c.id_categoria, c.nombre_categoria, c.estado,
  COALESCE(d.total_disenios, 0) AS total_disenios,
  COALESCE(m.total_modelos, 0) AS total_modelos`;

const relacionesConteos = `
  FROM categorias AS c
  LEFT JOIN (
    SELECT id_categoria, COUNT(DISTINCT id_diseno) AS total_disenios
    FROM disenios
    GROUP BY id_categoria
  ) AS d ON d.id_categoria = c.id_categoria
  LEFT JOIN (
    SELECT d.id_categoria, COUNT(DISTINCT m.id_modelo) AS total_modelos
    FROM disenios AS d
    INNER JOIN modelos AS m ON m.id_diseno = d.id_diseno
    GROUP BY d.id_categoria
  ) AS m ON m.id_categoria = c.id_categoria`;

async function buscarPorId(id, connection = pool) {
  const [rows] = await connection.query(
    `SELECT ${columnasCategoria}
     ${relacionesConteos}
     WHERE c.id_categoria = ?`,
    [id],
  );
  if (!rows.length) throw apiError('Categoría no encontrada.', 404);
  return rows[0];
}

// Crear y renombrar son una sola sentencia; se ejecutan en una transacción para que el evento de
// auditoría se confirme o se revierta junto con el cambio.
async function enTransaccion(callback) {
  const connection = await pool.getConnection();
  let iniciada = false;
  try {
    await connection.beginTransaction();
    iniciada = true;
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (error) {
    if (iniciada) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export const categoriaService = {
  async obtenerTodas(estado = null) {
    const filtro = estado === null ? '' : 'WHERE c.estado = ?';
    const parametros = estado === null ? [] : [estado];
    const [rows] = await pool.query(
      `SELECT ${columnasCategoria}
       ${relacionesConteos}
       ${filtro}
       ORDER BY c.id_categoria DESC`,
      parametros,
    );
    return rows;
  },

  async obtenerPorId(id) {
    return buscarPorId(id);
  },

  async crear(nombreCategoria) {
    try {
      return await enTransaccion(async (connection) => {
        const [result] = await connection.query(
          `INSERT INTO categorias (nombre_categoria)
           VALUES (?)`,
          [nombreCategoria],
        );
        const creada = { id_categoria: result.insertId, nombre_categoria: nombreCategoria, estado: 1 };
        await registrarAuditoria(connection, {
          id_entidad: creada.id_categoria, descripcion: `Categoría ${nombreCategoria} creada.`,
          despues: { nombre_categoria: nombreCategoria, estado: 1 },
        });
        return creada;
      });
    } catch (error) {
      traducirDuplicado(error);
    }
  },

  async actualizarNombre(id, nombreCategoria) {
    try {
      return await enTransaccion(async (connection) => {
        const [anteriores] = await connection.query(
          `SELECT nombre_categoria, estado
           FROM categorias
           WHERE id_categoria = ?
           FOR UPDATE`,
          [id],
        );
        const [result] = await connection.query(
          `UPDATE categorias
           SET nombre_categoria = ?
           WHERE id_categoria = ?`,
          [nombreCategoria, id],
        );
        const categoria = await buscarPorId(id, connection);
        if (result.affectedRows > 0 && anteriores.length) {
          await registrarAuditoria(connection, {
            id_entidad: id, descripcion: `Categoría ${nombreCategoria} editada.`,
            antes: { nombre_categoria: anteriores[0].nombre_categoria },
            despues: { nombre_categoria: categoria.nombre_categoria },
          });
        }
        return categoria;
      });
    } catch (error) {
      traducirDuplicado(error);
    }
  },

  async cambiarEstado(id, estado) {
    const connection = await pool.getConnection();
    let transaccionIniciada = false;
    try {
      await connection.beginTransaction();
      transaccionIniciada = true;

      const [rows] = await connection.query(
        `SELECT id_categoria, nombre_categoria, estado
         FROM categorias
         WHERE id_categoria = ?
         FOR UPDATE`,
        [id],
      );
      if (!rows.length) throw apiError('Categoría no encontrada.', 404);

      if (estado === 0 && rows[0].estado !== 0) {
        const [diseniosActivos] = await connection.query(
          `SELECT 1
           FROM disenios
           WHERE id_categoria = ? AND estado = 1
           LIMIT 1`,
          [id],
        );
        if (diseniosActivos.length) {
          throw apiError('No se puede desactivar la categoría porque tiene diseños activos asociados.', 409);
        }
      }

      if (rows[0].estado !== estado) {
        await connection.query(
          `UPDATE categorias
           SET estado = ?
           WHERE id_categoria = ?`,
          [estado, id],
        );
        await registrarAuditoria(connection, {
          id_entidad: id, descripcion: `Categoría ${rows[0].nombre_categoria} ${estado === 1 ? 'activada' : 'desactivada'}.`,
          antes: { estado: Number(rows[0].estado) }, despues: { estado },
        });
      }

      await connection.commit();
      return { ...rows[0], estado };
    } catch (error) {
      if (transaccionIniciada) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
};
