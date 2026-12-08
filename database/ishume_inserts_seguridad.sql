-- ISHUME | Datos iniciales de seguridad: roles, catalogo de permisos y herencia por rol.
-- Paso 2 de la instalacion: despues de ishume_bd_unificada.sql y antes de
-- ishume_insert_proveedores.sql, ishume_inserts_catalogo.sql y scripts/create-admin.js
-- (create-admin.js necesita el rol 'administrador').
-- Son datos del sistema, no de prueba: los codigos de permiso (modulo.accion) son los que
-- exige el backend en cada ruta. Idempotente: puede repetirse sin duplicar filas.
-- No crea usuarios ni contrasenas.
USE bd_ishume;

INSERT INTO roles (codigo, nombre, descripcion) VALUES
  ('administrador', 'Administrador',
   'Acceso completo y administracion del sistema.'),
  ('consulta', 'Consulta', 'Perfil base de solo lectura.'),
  ('operador_confianza', 'Operador de confianza',
   'Perfil base de lectura; escrituras asignadas por usuario.')
ON DUPLICATE KEY UPDATE
  nombre = VALUES(nombre),
  descripcion = VALUES(descripcion);

INSERT INTO permisos (codigo, modulo, accion, descripcion) VALUES
  ('usuarios.consultar', 'usuarios', 'consultar', 'Consultar usuarios.'),
  ('usuarios.registrar', 'usuarios', 'registrar', 'Crear usuarios.'),
  ('usuarios.editar', 'usuarios', 'editar', 'Editar datos y rol de usuarios.'),
  ('usuarios.desactivar', 'usuarios', 'desactivar', 'Desactivar usuarios.'),
  ('usuarios.gestionar_permisos', 'usuarios', 'gestionar_permisos',
   'Gestionar excepciones individuales.'),
  ('roles.consultar', 'roles', 'consultar', 'Consultar roles.'),
  ('roles.gestionar', 'roles', 'gestionar', 'Gestionar roles.'),
  ('permisos.consultar', 'permisos', 'consultar', 'Consultar permisos.'),
  ('permisos.gestionar', 'permisos', 'gestionar', 'Gestionar permisos.'),

  ('dashboard.consultar', 'dashboard', 'consultar', 'Consultar dashboard.'),
  ('inventario.consultar', 'inventario', 'consultar', 'Consultar catalogo.'),

  ('categorias.consultar', 'categorias', 'consultar', 'Consultar categorias.'),
  ('categorias.registrar', 'categorias', 'registrar', 'Registrar categorias.'),
  ('categorias.editar', 'categorias', 'editar', 'Editar categorias.'),
  ('categorias.cambiar_estado', 'categorias', 'cambiar_estado',
   'Activar o desactivar categorias.'),

  ('disenios.consultar', 'disenios', 'consultar', 'Consultar disenios.'),
  ('disenios.registrar', 'disenios', 'registrar', 'Registrar disenios.'),
  ('disenios.editar', 'disenios', 'editar', 'Editar disenios.'),
  ('disenios.cambiar_estado', 'disenios', 'cambiar_estado',
   'Activar o desactivar disenios.'),

  ('modelos.consultar', 'modelos', 'consultar', 'Consultar modelos.'),
  ('modelos.registrar', 'modelos', 'registrar', 'Registrar modelos.'),
  ('modelos.editar', 'modelos', 'editar', 'Editar modelos.'),
  ('modelos.cambiar_estado', 'modelos', 'cambiar_estado',
   'Activar o desactivar modelos.'),

  ('proveedores.consultar', 'proveedores', 'consultar', 'Consultar proveedores.'),

  ('compras.consultar', 'compras', 'consultar', 'Consultar compras y solicitudes.'),
  ('compras.revisar', 'compras', 'revisar', 'Revisar compras.'),
  ('compras.confirmar', 'compras', 'confirmar', 'Confirmar compras.'),
  ('compras.aprobar', 'compras', 'aprobar', 'Aprobar órdenes de compra.'),

  ('colegios.consultar', 'colegios', 'consultar', 'Consultar colegios.'),
  ('contratos.consultar', 'contratos', 'consultar', 'Consultar contratos.'),

  ('pagos.consultar', 'pagos', 'consultar', 'Consultar pagos, documentos y abonos.'),
  ('pagos.registrar_documento', 'pagos', 'registrar_documento',
   'Registrar documentos de pago.'),
  ('pagos.registrar_abono', 'pagos', 'registrar_abono', 'Registrar abonos.'),
  ('pagos.corregir_abono', 'pagos', 'corregir_abono', 'Corregir abonos.'),
  ('kardex.consultar', 'kardex', 'consultar', 'Consultar movimientos de inventario.'),

  ('auditoria.consultar', 'auditoria', 'consultar',
   'Consultar el registro de auditoria del sistema (solo lectura).')
ON DUPLICATE KEY UPDATE
  modulo = VALUES(modulo),
  accion = VALUES(accion),
  descripcion = VALUES(descripcion);

-- Administrador queda asociado a todo el catalogo inicial.
INSERT IGNORE INTO rol_permisos (id_rol, id_permiso)
SELECT r.id_rol, p.id_permiso
FROM roles AS r
CROSS JOIN permisos AS p
WHERE r.codigo = 'administrador';

-- Consulta y Operador heredan lectura operativa; sus escrituras se asignan
-- como excepciones en usuario_permisos.
-- auditoria.consultar NO se hereda: solo Administrador; a otro usuario se concede como excepcion.
INSERT IGNORE INTO rol_permisos (id_rol, id_permiso)
SELECT r.id_rol, p.id_permiso
FROM roles AS r
JOIN permisos AS p
  ON p.accion = 'consultar'
 AND p.modulo IN (
   'dashboard', 'inventario', 'categorias', 'disenios', 'modelos',
   'proveedores', 'compras', 'colegios', 'contratos', 'pagos', 'kardex'
 )
WHERE r.codigo IN ('consulta', 'operador_confianza');
