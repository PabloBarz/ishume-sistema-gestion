import bcrypt from 'bcrypt';
import { registrarAuditoria } from './auditoriaService.js';
import { normalizePersonName } from '../utils/personName.js';
import {
  CATALOGO_PERMISOS, MODULOS_PERMISOS, ROLES, ROLES_ASIGNABLES, ROL_PREDETERMINADO,
  admitePermisosIndividuales, decidirPermiso, permisoDelCatalogo, permisosEfectivos,
} from '../../public/js/shared/permisosCatalogo.js';

// Política (catálogo central permisosCatalogo.js):
// - Toda cuenta nueva es Consulta salvo que se elija Operador de confianza; nunca Administrador.
// - Al crear no se configuran permisos: un Operador empieza sin escrituras.
// - Solo un Operador de confianza recibe permisos individuales, y solo de escritura asignable
//   (nunca de administración: usuarios.* ni auditoria.consultar).
// - Cambiar el rol de una cuenta descarta sus permisos individuales.
const ASSIGNABLE_ROLE_CODES = ROLES_ASIGNABLES;

export class UserAdministrationError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'UserAdministrationError';
    this.status = status;
    this.publicMessage = message;
  }
}

const badRequest = (message) => new UserAdministrationError(400, message);
const notFound = () => new UserAdministrationError(404, 'No se encontró el usuario solicitado.');
const conflict = (message) => new UserAdministrationError(409, message);
const positiveId = (value, name = 'identificador') => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw badRequest(`El ${name} no es válido.`);
  return number;
};

function requiredText(value, label, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw badRequest(`${label} es obligatorio y admite hasta ${maxLength} caracteres.`);
  }
  return value.trim();
}

function optionalText(value, label, maxLength) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    throw badRequest(`${label} admite hasta ${maxLength} caracteres.`);
  }
  return value.trim() || null;
}

function normalizePersonAndAccount(input, { includePassword = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('Datos de usuario no válidos.');
  const username = requiredText(input.username, 'El nombre de usuario', 60).toLowerCase();
  const person = {
    nombres: normalizePersonName(requiredText(input.nombres, 'Nombres', 120)),
    apellidos: normalizePersonName(requiredText(input.apellidos, 'Apellidos', 120)),
    tipo_documento: requiredText(input.tipo_documento, 'Tipo de documento', 30),
    numero_documento: requiredText(input.numero_documento, 'Número de documento', 30),
    telefono: optionalText(input.telefono, 'Teléfono', 30),
    correo: optionalText(input.correo, 'Correo', 150),
  };
  if (person.correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.correo)) {
    throw badRequest('El correo no tiene un formato válido.');
  }
  // Al crear, el rol es opcional: sin rol, la cuenta será Consulta.
  const sinRol = input.id_rol === undefined || input.id_rol === null || input.id_rol === '';
  const normalized = { ...person, username, id_rol: includePassword && sinRol ? null : positiveId(input.id_rol, 'rol') };
  if (includePassword) normalized.password = validatePassword(input.password);
  return normalized;
}

function validatePassword(value) {
  if (typeof value !== 'string') throw badRequest('La contraseña debe tener entre 12 y 72 bytes UTF-8.');
  const length = Buffer.byteLength(value, 'utf8');
  if (length < 12 || length > 72) throw badRequest('La contraseña debe tener entre 12 y 72 bytes UTF-8.');
  return value;
}

// Lista de permisos individuales: códigos del catálogo, sin repetir.
function normalizeGrants(value) {
  if (!Array.isArray(value)) throw badRequest('Debes enviar la lista de permisos individuales.');
  if (value.length > CATALOGO_PERMISOS.length) throw badRequest('La lista de permisos no es válida.');
  const seen = new Set();
  return value.map((codigo) => {
    if (typeof codigo !== 'string' || !permisoDelCatalogo(codigo)) {
      throw badRequest('La lista contiene un permiso inexistente.');
    }
    if (seen.has(codigo)) throw badRequest('La lista contiene permisos duplicados.');
    seen.add(codigo);
    if (!permisoDelCatalogo(codigo).asignable) {
      throw badRequest(`El permiso «${permisoDelCatalogo(codigo).etiqueta}» no se puede habilitar individualmente.`);
    }
    return codigo;
  }).sort();
}

const publicPermission = (permiso) => ({
  codigo: permiso.codigo, modulo: permiso.modulo, accion: permiso.accion, tipo: permiso.tipo,
  etiqueta: permiso.etiqueta, descripcion: permiso.descripcion,
  asignable: permiso.asignable, soloAdministrador: permiso.soloAdministrador,
});

function safeUser(row) {
  return {
    id_usuario: Number(row.id_usuario),
    id_persona: Number(row.id_persona),
    nombres: row.nombres,
    apellidos: row.apellidos,
    tipo_documento: row.tipo_documento ?? null,
    numero_documento: row.numero_documento ?? null,
    telefono: row.telefono ?? null,
    correo: row.correo ?? null,
    username: row.username,
    id_rol: Number(row.id_rol),
    rol_codigo: row.rol_codigo,
    rol_nombre: row.rol_nombre,
    estado: Number(row.estado),
    creado_en: row.creado_en,
  };
}

export function createUserAdministrationService({ pool, bcryptImpl = bcrypt }) {
  if (!pool) throw new TypeError('User administration service requires a database pool.');

  async function transaction(work) {
    const connection = await pool.getConnection();
    let started = false;
    try {
      await connection.beginTransaction();
      started = true;
      const result = await work(connection);
      await connection.commit();
      started = false;
      return result;
    } catch (error) {
      if (started) await connection.rollback();
      if (error.code === 'ER_DUP_ENTRY') throw conflict('El nombre de usuario o documento ya está registrado.');
      throw error;
    } finally {
      connection.release();
    }
  }

  async function assignableRole(connection, roleId) {
    const [rows] = await connection.execute(
      `SELECT id_rol, codigo, nombre, estado
       FROM roles WHERE id_rol = ? FOR UPDATE`,
      [roleId],
    );
    const role = rows[0];
    if (!role || Number(role.estado) !== 1) throw badRequest('El rol seleccionado no está disponible.');
    if (!ASSIGNABLE_ROLE_CODES.includes(role.codigo)) {
      throw badRequest('El rol Administrador es reservado y no se puede asignar desde este módulo.');
    }
    return role;
  }

  async function defaultRole(connection) {
    const [rows] = await connection.execute(
      `SELECT id_rol, codigo, nombre, estado
       FROM roles WHERE codigo = ? FOR UPDATE`,
      [ROL_PREDETERMINADO],
    );
    const role = rows[0];
    if (!role || Number(role.estado) !== 1) throw conflict('El rol Consulta no está disponible.');
    return role;
  }

  async function ensureUniqueIdentity(connection, user, exceptPersonId = null, exceptUserId = null) {
    const [userRows] = await connection.execute(
      'SELECT id_usuario FROM usuarios WHERE username = ? AND id_usuario <> COALESCE(?, 0) LIMIT 1',
      [user.username, exceptUserId],
    );
    if (userRows.length) throw conflict('Ese nombre de usuario ya está registrado.');
    const [documentRows] = await connection.execute(
      `SELECT id_persona FROM personas
       WHERE tipo_documento = ? AND numero_documento = ?
         AND id_persona <> COALESCE(?, 0)
       LIMIT 1`,
      [user.tipo_documento, user.numero_documento, exceptPersonId],
    );
    if (documentRows.length) throw conflict('Ese documento ya está registrado.');
  }

  // Permisos individuales vigentes (habilitados) del usuario, solo los del catálogo.
  async function individualGrants(connection, userId) {
    const [rows] = await connection.execute(
      `SELECT p.codigo, up.permitido
       FROM usuario_permisos AS up JOIN permisos AS p ON p.id_permiso = up.id_permiso
       WHERE up.id_usuario = ? ORDER BY p.codigo`,
      [userId],
    );
    return rows
      .filter((row) => Number(row.permitido) === 1 && permisoDelCatalogo(row.codigo)?.asignable)
      .map((row) => row.codigo);
  }

  // Reemplaza los permisos individuales del usuario por la lista dada (puede ser vacía). Las filas
  // anteriores que la política ya no admite (denegaciones antiguas, permisos retirados) se descartan.
  async function replaceGrants(connection, userId, codes) {
    let ids = new Map();
    if (codes.length) {
      const [rows] = await connection.execute(
        `SELECT id_permiso, codigo FROM permisos WHERE codigo IN (${codes.map(() => '?').join(', ')})`,
        codes,
      );
      ids = new Map(rows.map((row) => [row.codigo, Number(row.id_permiso)]));
      if (codes.some((code) => !ids.has(code))) {
        throw conflict('Falta registrar permisos del catálogo en la base de datos (database/ishume_inserts_seguridad.sql).');
      }
    }
    await connection.execute('DELETE FROM usuario_permisos WHERE id_usuario = ?', [userId]);
    for (const code of codes) {
      await connection.execute(
        `INSERT INTO usuario_permisos (id_usuario, id_permiso, permitido)
         VALUES (?, ?, 1)`,
        [userId, ids.get(code)],
      );
    }
  }

  // Filas { codigo, permiso_rol, permitido } del catálogo para un rol y usuario.
  async function permissionRows(executor, roleId, userId = null) {
    const [rows] = await executor.execute(
      `SELECT p.codigo, rp.id_permiso AS permiso_rol, up.permitido
       FROM permisos AS p
       LEFT JOIN rol_permisos AS rp ON rp.id_permiso = p.id_permiso AND rp.id_rol = ?
       LEFT JOIN usuario_permisos AS up ON up.id_permiso = p.id_permiso AND up.id_usuario = ?
       ORDER BY p.codigo`,
      [roleId, userId ?? 0],
    );
    return rows.filter((row) => permisoDelCatalogo(row.codigo));
  }

  async function fetchUser(connectionOrPool, userId, { forUpdate = false } = {}) {
    const [rows] = await connectionOrPool.execute(
      `SELECT u.id_usuario, u.id_persona, u.username, u.id_rol, u.estado, u.creado_en,
              p.nombres, p.apellidos, p.tipo_documento, p.numero_documento, p.telefono, p.correo,
              r.codigo AS rol_codigo, r.nombre AS rol_nombre, r.estado AS rol_estado,
              p.estado AS persona_estado
       FROM usuarios AS u
       JOIN personas AS p ON p.id_persona = u.id_persona
       JOIN roles AS r ON r.id_rol = u.id_rol
       WHERE u.id_usuario = ?${forUpdate ? ' FOR UPDATE' : ''}`,
      [userId],
    );
    return rows[0] || null;
  }

  // Auditoría: datos de identidad y acceso del usuario, nunca la contraseña ni su hash.
  const auditUser = (row) => (row ? {
    username: row.username, nombres: row.nombres, apellidos: row.apellidos,
    tipo_documento: row.tipo_documento ?? null, numero_documento: row.numero_documento ?? null,
    telefono: row.telefono ?? null, correo: row.correo ?? null,
    rol: row.rol_codigo, estado: Number(row.estado),
  } : null);

  // Resumen auditable de un cambio de acceso: rol y permisos individuales, antes y después.
  const accessDiff = (before, after) => ({
    agregados: after.filter((code) => !before.includes(code)),
    retirados: before.filter((code) => !after.includes(code)),
  });

  async function listUsers(filters = {}) {
    const conditions = [];
    const params = [];
    const search = typeof filters.q === 'string' ? filters.q.trim().slice(0, 120) : '';
    if (search) {
      const pattern = `%${search}%`;
      conditions.push('(p.nombres LIKE ? OR p.apellidos LIKE ? OR u.username LIKE ? OR CONCAT(p.nombres, " ", p.apellidos) LIKE ?)');
      params.push(pattern, pattern, pattern, pattern);
    }
    if (filters.rol !== undefined && filters.rol !== '' && filters.rol !== 'todos') {
      conditions.push('u.id_rol = ?');
      params.push(positiveId(filters.rol, 'rol'));
    }
    if (filters.estado !== undefined && filters.estado !== '' && filters.estado !== 'todos') {
      if (!['0', '1', 0, 1].includes(filters.estado)) throw badRequest('El filtro de estado no es válido.');
      conditions.push('u.estado = ?');
      params.push(Number(filters.estado));
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.execute(
      `SELECT u.id_usuario, u.id_persona, u.username, u.id_rol, u.estado, u.creado_en,
              p.nombres, p.apellidos, p.tipo_documento, p.numero_documento, p.telefono, p.correo,
              r.codigo AS rol_codigo, r.nombre AS rol_nombre
       FROM usuarios AS u
       JOIN personas AS p ON p.id_persona = u.id_persona
       JOIN roles AS r ON r.id_rol = u.id_rol
       ${where}
       ORDER BY p.apellidos, p.nombres, u.username`,
      params,
    );
    return rows.map(safeUser);
  }

  // Catálogos de la pantalla Usuarios: roles asignables (con lo que concede cada uno), el rol
  // predeterminado y los permisos del catálogo central agrupables por módulo. Los permisos
  // retirados o desconocidos que aún existan en la base no se muestran.
  async function getCatalogs() {
    const [roleRows] = await pool.execute(
      `SELECT id_rol, codigo, nombre, descripcion
       FROM roles WHERE codigo IN (${ASSIGNABLE_ROLE_CODES.map(() => '?').join(', ')}) AND estado = 1 ORDER BY id_rol`,
      ASSIGNABLE_ROLE_CODES,
    );
    const [roleFilterRows] = await pool.execute(
      'SELECT id_rol, codigo, nombre FROM roles ORDER BY nombre',
    );
    const roles = [];
    for (const role of roleRows) {
      const rows = await permissionRows(pool, Number(role.id_rol));
      roles.push({
        id_rol: Number(role.id_rol), codigo: role.codigo, nombre: role.nombre, descripcion: role.descripcion,
        predeterminado: role.codigo === ROL_PREDETERMINADO,
        permisosIndividuales: admitePermisosIndividuales(role.codigo),
        permisos: permisosEfectivos(role.codigo, rows.map((row) => ({ ...row, permitido: null }))),
      });
    }
    return {
      rolesFiltro: roleFilterRows.map((role) => ({
        id_rol: Number(role.id_rol), codigo: role.codigo, nombre: role.nombre,
      })),
      roles,
      rolPredeterminado: ROL_PREDETERMINADO,
      modulos: MODULOS_PERMISOS.map((modulo) => ({ ...modulo })),
      permisos: CATALOGO_PERMISOS.map(publicPermission),
    };
  }

  // Detalle de un usuario con sus permisos efectivos (los que el backend autoriza realmente):
  // origen «rol», «individual» o «administrador» por permiso del catálogo.
  async function getUser(userId) {
    const id = positiveId(userId, 'usuario');
    const user = await fetchUser(pool, id);
    if (!user) throw notFound();
    const rows = new Map((await permissionRows(pool, user.id_rol, id)).map((row) => [row.codigo, row]));
    const administrator = user.rol_codigo === ROLES.ADMINISTRADOR;
    return {
      user: safeUser(user),
      permisosIndividuales: !administrator && admitePermisosIndividuales(user.rol_codigo),
      permisos: CATALOGO_PERMISOS.map((permiso) => {
        const row = rows.get(permiso.codigo);
        const porRol = row ? row.permiso_rol !== null && row.permiso_rol !== undefined : false;
        const individual = row && row.permitido !== null && row.permitido !== undefined ? Number(row.permitido) : null;
        const efectivo = administrator || (Boolean(row) && decidirPermiso({
          rol: user.rol_codigo, codigo: permiso.codigo, permisoRol: porRol, permitido: individual,
        }));
        return {
          ...publicPermission(permiso),
          registrado: Boolean(row),
          efectivo,
          origen: !efectivo ? null : administrator ? 'administrador' : permiso.tipo === 'lectura' ? 'rol' : 'individual',
        };
      }),
    };
  }

  async function createUser(input) {
    const user = normalizePersonAndAccount(input, { includePassword: true });
    if (input.permisos !== undefined && !(Array.isArray(input.permisos) && input.permisos.length === 0)) {
      throw badRequest('Los permisos individuales se habilitan después de crear el usuario, desde «Permisos».');
    }
    const passwordHash = await bcryptImpl.hash(user.password, 12);
    return transaction(async (connection) => {
      const role = user.id_rol === null
        ? await defaultRole(connection)
        : await assignableRole(connection, user.id_rol);
      await ensureUniqueIdentity(connection, user);
      const [personResult] = await connection.execute(
        `INSERT INTO personas
          (nombres, apellidos, tipo_documento, numero_documento, telefono, correo)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [user.nombres, user.apellidos, user.tipo_documento, user.numero_documento, user.telefono, user.correo],
      );
      const [userResult] = await connection.execute(
        `INSERT INTO usuarios (id_persona, username, password_hash, id_rol)
         VALUES (?, ?, ?, ?)`,
        [personResult.insertId, user.username, passwordHash, role.id_rol],
      );
      const newId = Number(userResult.insertId);
      // Una cuenta nueva no tiene permisos individuales: Consulta solo lee y un Operador de
      // confianza empieza sin escrituras hasta que el Administrador las habilite.
      await registrarAuditoria(connection, {
        id_entidad: newId,
        descripcion: `Usuario ${user.username} creado con el rol ${role.nombre}.`,
        despues: {
          ...auditUser({ ...user, rol_codigo: role.codigo, estado: 1 }),
          permisos_individuales: [],
        },
      });
      return { id_usuario: newId, rol: role.codigo };
    });
  }

  async function updateUser(userId, input, actorId) {
    const id = positiveId(userId, 'usuario');
    const actor = positiveId(actorId, 'administrador');
    if (id === actor) throw conflict('No puedes modificar tus propios datos de acceso desde esta sección.');
    const user = normalizePersonAndAccount(input);
    if (input.permisos !== undefined) {
      throw badRequest('Los permisos individuales se guardan desde «Permisos», no al editar los datos.');
    }
    return transaction(async (connection) => {
      const current = await fetchUser(connection, id, { forUpdate: true });
      if (!current) throw notFound();
      if (current.rol_codigo === 'administrador') {
        throw conflict('La cuenta Administrador está protegida y no se puede editar desde este módulo.');
      }
      const role = await assignableRole(connection, user.id_rol);
      await ensureUniqueIdentity(connection, user, Number(current.id_persona), id);
      const roleChanged = Number(current.id_rol) !== Number(role.id_rol);
      const previousGrants = roleChanged ? await individualGrants(connection, id) : null;
      await connection.execute(
        `UPDATE personas
         SET nombres = ?, apellidos = ?, tipo_documento = ?, numero_documento = ?, telefono = ?, correo = ?
         WHERE id_persona = ?`,
        [user.nombres, user.apellidos, user.tipo_documento, user.numero_documento,
          user.telefono, user.correo, current.id_persona],
      );
      await connection.execute(
        'UPDATE usuarios SET username = ?, id_rol = ? WHERE id_usuario = ?',
        [user.username, role.id_rol, id],
      );
      // Un cambio de rol descarta los permisos individuales: el nuevo rol empieza sin escrituras.
      if (roleChanged) await replaceGrants(connection, id, []);
      await registrarAuditoria(connection, {
        id_entidad: id,
        descripcion: roleChanged
          ? `Usuario ${user.username} editado; rol cambiado de ${current.rol_nombre} a ${role.nombre}.`
          : `Usuario ${user.username} editado.`,
        antes: { ...auditUser(current), ...(roleChanged ? { permisos_individuales: previousGrants } : {}) },
        despues: {
          ...auditUser({ ...user, rol_codigo: role.codigo, estado: current.estado }),
          ...(roleChanged ? { permisos_individuales: [], ...accessDiff(previousGrants, []) } : {}),
        },
      });
      return { id_usuario: id };
    });
  }

  // Guarda los permisos individuales de un Operador de confianza: la lista completa de escrituras
  // habilitadas (códigos del catálogo). Lo que no venga en la lista queda retirado.
  async function updatePermissions(userId, codes, actorId) {
    const id = positiveId(userId, 'usuario');
    if (id === positiveId(actorId, 'administrador')) {
      throw conflict('No puedes cambiar tus propios permisos.');
    }
    const grants = normalizeGrants(codes);
    return transaction(async (connection) => {
      const target = await fetchUser(connection, id, { forUpdate: true });
      if (!target) throw notFound();
      if (target.rol_codigo === ROLES.ADMINISTRADOR) {
        throw conflict('La cuenta Administrador tiene acceso completo y no admite permisos individuales.');
      }
      if (grants.length && !admitePermisosIndividuales(target.rol_codigo)) {
        throw badRequest(`El rol ${target.rol_nombre} es de solo lectura. Cambia su rol a Operador de confianza para habilitarle acciones.`);
      }
      const [stored] = await connection.execute(
        'SELECT COUNT(*) AS total FROM usuario_permisos WHERE id_usuario = ?', [id],
      );
      const before = await individualGrants(connection, id);
      const diff = accessDiff(before, grants);
      const storedRows = Number(stored[0]?.total ?? before.length);
      // Sin cambios (y sin filas antiguas que limpiar) no se escribe ni se audita nada.
      if (!diff.agregados.length && !diff.retirados.length && storedRows === grants.length) {
        return { id_usuario: id, permisos: grants, sin_cambios: true };
      }
      await replaceGrants(connection, id, grants);
      const resumen = [
        diff.agregados.length ? `habilitados: ${diff.agregados.join(', ')}` : '',
        diff.retirados.length ? `retirados: ${diff.retirados.join(', ')}` : '',
      ].filter(Boolean).join('; ');
      await registrarAuditoria(connection, {
        id_entidad: id,
        descripcion: `Permisos de ${target.username} actualizados${resumen ? ` (${resumen})` : ' (configuración anterior depurada)'}.`,
        antes: { rol: target.rol_codigo, permisos_individuales: before },
        despues: { rol: target.rol_codigo, permisos_individuales: grants, ...diff },
      });
      return { id_usuario: id, permisos: grants };
    });
  }

  async function setUserStatus(userId, status, actorId) {
    const id = positiveId(userId, 'usuario');
    const actor = positiveId(actorId, 'administrador');
    if (status !== 0 && status !== 1) throw badRequest('El estado debe ser activo o inactivo.');
    if (id === actor) throw conflict('No puedes desactivar tu propia cuenta Administrador.');
    return transaction(async (connection) => {
      const [adminRoles] = await connection.execute(
        `SELECT id_rol FROM roles WHERE codigo = 'administrador' FOR UPDATE`,
      );
      if (!adminRoles.length) throw conflict('No se encontró el rol Administrador reservado.');
      const target = await fetchUser(connection, id, { forUpdate: true });
      if (!target) throw notFound();
      if (Number(target.estado) === status) return { id_usuario: id, estado: status };
      if (status === 0 && target.rol_codigo === 'administrador') {
        const [rows] = await connection.execute(
          `SELECT COUNT(*) AS total
           FROM usuarios AS u
           JOIN personas AS p ON p.id_persona = u.id_persona
           JOIN roles AS r ON r.id_rol = u.id_rol
           WHERE u.id_rol = ? AND u.estado = 1 AND p.estado = 1 AND r.estado = 1`,
          [adminRoles[0].id_rol],
        );
        if (Number(rows[0]?.total || 0) <= 1) {
          throw conflict('No se puede desactivar al último Administrador activo.');
        }
      }
      await connection.execute('UPDATE usuarios SET estado = ? WHERE id_usuario = ?', [status, id]);
      if (status === 0) {
        await connection.execute(
          `UPDATE sesiones_usuario
           SET revocada_en = COALESCE(revocada_en, NOW())
           WHERE id_usuario = ? AND revocada_en IS NULL`,
          [id],
        );
      }
      await registrarAuditoria(connection, {
        id_entidad: id,
        descripcion: `Usuario ${target.username} ${status === 1 ? 'activado' : 'desactivado'}.`,
        antes: { estado: Number(target.estado) },
        despues: { estado: status, sesiones_revocadas: status === 0 },
      });
      return { id_usuario: id, estado: status };
    });
  }

  async function changePassword(userId, password, actorId) {
    const id = positiveId(userId, 'usuario');
    const actor = positiveId(actorId, 'administrador');
    const normalizedPassword = validatePassword(password);
    const passwordHash = await bcryptImpl.hash(normalizedPassword, 12);
    return transaction(async (connection) => {
      const target = await fetchUser(connection, id, { forUpdate: true });
      if (!target) throw notFound();
      await connection.execute(
        'UPDATE usuarios SET password_hash = ? WHERE id_usuario = ?', [passwordHash, id],
      );
      await connection.execute(
        `UPDATE sesiones_usuario
         SET revocada_en = COALESCE(revocada_en, NOW())
         WHERE id_usuario = ? AND revocada_en IS NULL`,
        [id],
      );
      // Solo se registra que hubo cambio; la contraseña y su hash nunca se auditan.
      await registrarAuditoria(connection, {
        id_entidad: id,
        descripcion: `Contraseña de ${target.username} cambiada; sesiones abiertas revocadas.`,
      });
      return { id_usuario: id, requiere_nuevo_login: id === actor };
    });
  }

  return Object.freeze({
    listUsers, getCatalogs, getUser, createUser, updateUser,
    updatePermissions, setUserStatus, changePassword,
  });
}
