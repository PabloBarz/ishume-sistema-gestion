-- ISHUME | Datos iniciales de seguridad: roles, catalogo de permisos y herencia por rol.
-- Paso 2 de la instalacion: despues de ishume_bd_unificada.sql y antes de
-- ishume_insert_proveedores.sql, ishume_inserts_catalogo.sql y scripts/create-admin.js
-- (create-admin.js necesita el rol 'administrador').
-- Son datos del sistema, no de prueba: los codigos de permiso (modulo.accion) son exactamente los
-- del catalogo central public/js/shared/permisosCatalogo.js, que es el que usa el backend en cada
-- ruta (tests/permisos-roles.test.js verifica que coincidan). Inventario completo: docs/PERMISOS.md.
-- Idempotente: puede repetirse sin duplicar filas. No crea usuarios ni contrasenas.
--
-- Politica de roles:
--   Administrador          todo el catalogo; administra usuarios, roles y permisos.
--   Consulta               rol predeterminado de toda cuenta nueva: solo lectura, sin escrituras.
--   Operador de confianza  la misma lectura que Consulta; NINGUNA escritura por rol: el
--                          Administrador habilita escrituras concretas usuario por usuario
--                          (usuario_permisos.permitido = 1).
-- Los permisos de usuarios.* y auditoria.consultar son solo del Administrador y no se habilitan
-- por usuario.
USE bd_ishume;

INSERT INTO roles (codigo, nombre, descripcion) VALUES
  ('administrador', 'Administrador',
   'Acceso completo y administracion del sistema.'),
  ('consulta', 'Consulta', 'Rol predeterminado de toda cuenta nueva: solo lectura.'),
  ('operador_confianza', 'Operador de confianza',
   'Lectura por rol; escrituras habilitadas individualmente por el Administrador.')
ON DUPLICATE KEY UPDATE
  nombre = VALUES(nombre),
  descripcion = VALUES(descripcion);

-- Escrituras de las operaciones: cada modulo tiene su propio permiso (recepciones.registrar,
-- distribucion.registrar, preparacion.registrar, embalaje.gestionar, despacho.confirmar).
-- compras.confirmar autoriza solo las ordenes de compra. La lectura de
-- todas las operaciones sigue siendo compras.consultar.
INSERT INTO permisos (codigo, modulo, accion, descripcion) VALUES
  ('dashboard.consultar', 'dashboard', 'consultar',
   'Consultar los indicadores y alertas del Dashboard.'),

  ('inventario.consultar', 'inventario', 'consultar',
   'Abrir la pantalla Catálogo (categorías, diseños y modelos).'),

  ('categorias.consultar', 'categorias', 'consultar',
   'Consultar categorías del catálogo.'),
  ('categorias.registrar', 'categorias', 'registrar',
   'Registrar categorías nuevas.'),
  ('categorias.editar', 'categorias', 'editar',
   'Editar el nombre de las categorías.'),
  ('categorias.cambiar_estado', 'categorias', 'cambiar_estado',
   'Activar o desactivar categorías.'),

  ('disenios.consultar', 'disenios', 'consultar',
   'Consultar diseños del catálogo.'),
  ('disenios.registrar', 'disenios', 'registrar',
   'Registrar diseños nuevos.'),
  ('disenios.editar', 'disenios', 'editar',
   'Editar diseños y su proveedor.'),
  ('disenios.cambiar_estado', 'disenios', 'cambiar_estado',
   'Activar o desactivar diseños.'),

  ('modelos.consultar', 'modelos', 'consultar',
   'Consultar modelos, precios e imágenes.'),
  ('modelos.registrar', 'modelos', 'registrar',
   'Registrar modelos nuevos con su imagen.'),
  ('modelos.editar', 'modelos', 'editar',
   'Editar modelos, precio e imagen.'),
  ('modelos.cambiar_estado', 'modelos', 'cambiar_estado',
   'Activar o desactivar modelos.'),

  ('proveedores.consultar', 'proveedores', 'consultar',
   'Consultar la lista de proveedores.'),

  ('colegios.consultar', 'colegios', 'consultar',
   'Consultar colegios y sus contratos.'),

  ('contratos.consultar', 'contratos', 'consultar',
   'Consultar el detalle de los contratos.'),

  ('compras.consultar', 'compras', 'consultar',
   'Consultar pedidos, órdenes de compra, recepciones, distribución, preparación, embalaje, despacho y cajas, y descargar sus documentos.'),
  ('compras.revisar', 'compras', 'revisar',
   'Armar pedidos y órdenes de compra, revisarlos y registrar la respuesta o la cotización del proveedor.'),
  ('compras.confirmar', 'compras', 'confirmar',
   'Guardar pedidos y órdenes de compra, marcarlas como enviadas al proveedor y enviarlas a aprobación.'),
  ('compras.aprobar', 'compras', 'aprobar',
   'Aprobar órdenes de compra pendientes de aprobación.'),

  ('recepciones.registrar', 'recepciones', 'registrar',
   'Registrar llegadas y reposiciones, y confirmar o cancelar lotes de recepción en borrador.'),

  ('distribucion.registrar', 'distribucion', 'registrar',
   'Distribuir las unidades recibidas de un lote entre los colegios.'),

  ('preparacion.registrar', 'preparacion', 'registrar',
   'Registrar los avances de preparación de un contrato.'),

  ('embalaje.gestionar', 'embalaje', 'gestionar',
   'Crear, editar y anular cajas de despacho (CD-) de un contrato.'),

  ('despacho.confirmar', 'despacho', 'confirmar',
   'Confirmar el despacho único y completo de un contrato.'),

  ('pagos.consultar', 'pagos', 'consultar',
   'Consultar pagos, documentos e historial de abonos.'),
  ('pagos.registrar_abono', 'pagos', 'registrar_abono',
   'Registrar abonos a las órdenes de compra.'),
  ('pagos.corregir_abono', 'pagos', 'corregir_abono',
   'Corregir abonos registrados.'),

  ('kardex.consultar', 'kardex', 'consultar',
   'Consultar los movimientos de inventario (solo lectura).'),

  ('usuarios.consultar', 'usuarios', 'consultar',
   'Consultar usuarios, roles y permisos.'),
  ('usuarios.registrar', 'usuarios', 'registrar',
   'Crear usuarios.'),
  ('usuarios.editar', 'usuarios', 'editar',
   'Editar datos, rol y contraseña de usuarios.'),
  ('usuarios.desactivar', 'usuarios', 'desactivar',
   'Activar o desactivar usuarios.'),
  ('usuarios.gestionar_permisos', 'usuarios', 'gestionar_permisos',
   'Habilitar o retirar permisos individuales.'),

  ('auditoria.consultar', 'auditoria', 'consultar',
   'Consultar el registro de auditoría del sistema (solo lectura).')
ON DUPLICATE KEY UPDATE
  modulo = VALUES(modulo),
  accion = VALUES(accion),
  descripcion = VALUES(descripcion);

-- Administrador queda asociado a todo el catalogo.
INSERT IGNORE INTO rol_permisos (id_rol, id_permiso)
SELECT r.id_rol, p.id_permiso
FROM roles AS r
CROSS JOIN permisos AS p
WHERE r.codigo = 'administrador';

-- Consulta y Operador heredan solo la lectura operativa. Ninguna escritura se hereda: las de un
-- Operador de confianza se habilitan por usuario en usuario_permisos.
-- auditoria.consultar y usuarios.consultar NO se heredan: solo Administrador.
INSERT IGNORE INTO rol_permisos (id_rol, id_permiso)
SELECT r.id_rol, p.id_permiso
FROM roles AS r
JOIN permisos AS p
  ON p.codigo IN (
   'dashboard.consultar', 'inventario.consultar', 'categorias.consultar',
   'disenios.consultar', 'modelos.consultar', 'proveedores.consultar',
   'colegios.consultar', 'contratos.consultar', 'compras.consultar',
   'pagos.consultar', 'kardex.consultar'
 )
WHERE r.codigo IN ('consulta', 'operador_confianza');

-- ---------------------------------------------------------------------------------------------
-- Actualizacion controlada de una base instalada con la version anterior de este archivo.
-- Volver a ejecutar este archivo agrega los permisos nuevos y los asocia al Administrador.
-- Lo siguiente NO se ejecuta automaticamente: revisar y ejecutar a mano, con respaldo previo.
--
-- 1) Permisos retirados (ya no los exige ninguna ruta y el backend los ignora aunque existan):
--    roles.consultar, roles.gestionar, permisos.consultar, permisos.gestionar,
--    pagos.registrar_documento, seguimiento.registrar (el seguimiento logistico se retiro; sus
--    acontecimientos y evidencias siguen en despacho_seguimientos y despacho_evidencias y no se
--    borran). Para retirarlos (las FK son RESTRICT: primero las relaciones):
--
-- DELETE up FROM usuario_permisos AS up JOIN permisos AS p ON p.id_permiso = up.id_permiso
--  WHERE p.codigo IN ('roles.consultar', 'roles.gestionar', 'permisos.consultar',
--                     'permisos.gestionar', 'pagos.registrar_documento',
--                     'seguimiento.registrar');
-- DELETE rp FROM rol_permisos AS rp JOIN permisos AS p ON p.id_permiso = rp.id_permiso
--  WHERE p.codigo IN ('roles.consultar', 'roles.gestionar', 'permisos.consultar',
--                     'permisos.gestionar', 'pagos.registrar_documento',
--                     'seguimiento.registrar');
-- DELETE FROM permisos
--  WHERE codigo IN ('roles.consultar', 'roles.gestionar', 'permisos.consultar',
--                   'permisos.gestionar', 'pagos.registrar_documento',
--                   'seguimiento.registrar');
--
-- 2) compras.confirmar ya no autoriza Recepciones, Distribucion, Preparacion, Embalaje, Despacho
--    ni Seguimiento. Los usuarios que la tenian como excepcion deben recibir, desde la pantalla
--    Usuarios, solo los permisos de modulo que realmente necesitan. Para listarlos:
--
-- SELECT u.username, r.codigo AS rol
--   FROM usuario_permisos AS up
--   JOIN permisos AS p ON p.id_permiso = up.id_permiso
--   JOIN usuarios AS u ON u.id_usuario = up.id_usuario
--   JOIN roles AS r ON r.id_rol = u.id_rol
--  WHERE p.codigo = 'compras.confirmar' AND up.permitido = 1;
--
-- 3) Excepciones que la nueva politica ignora (escrituras de usuarios Consulta, permisos de
--    administracion concedidos a otros roles): siguen guardadas pero no tienen efecto. Se limpian
--    al guardar los permisos del usuario desde la pantalla Usuarios.
-- ---------------------------------------------------------------------------------------------
