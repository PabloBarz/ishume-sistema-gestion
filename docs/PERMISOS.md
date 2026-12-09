# Permisos y roles de ISHUME

Inventario único de permisos, política de roles y administración de permisos por usuario.

- **Fuente de verdad en el código:** `public/js/shared/permisosCatalogo.js`. Lo usan el backend (autorización y administración de usuarios), la pantalla Usuarios (vía `/api/usuarios/catalogos`) y las pruebas.
- **Datos de instalación:** `database/ishume_inserts_seguridad.sql` registra exactamente esos códigos.
- **Verificación automática:** `tests/permisos-roles.test.js` comprueba que el catálogo, el SQL y todo el código coincidan.

## 1. Regla de autorización

`decidirPermiso()` del catálogo es la regla única. La aplican `authService.hasPermission` (cada ruta protegida) y `authService.getCurrentUser` (`/api/auth/me`, lo que ve la interfaz):

1. **Código fuera del catálogo:** nunca se concede, tampoco al Administrador. Además, `requirePermission()` lo rechaza al definir la ruta, y el servidor no arranca.
2. **Administrador:** todo el catálogo, sin importar las filas de `usuario_permisos`. No puede perder acceso por una configuración individual.
3. **Administración** (`usuarios.*`, `auditoria.consultar`): solo el Administrador. No se habilita por usuario. Las rutas de usuarios exigen además `requireAdministrator`.
4. **Lectura:** la da el rol (`rol_permisos`). Una fila `usuario_permisos.permitido = 0` la retira, pero la pantalla Usuarios no crea esas filas; solo se respetan las que existían antes.
5. **Escritura:** la da solo un permiso individual (`usuario_permisos.permitido = 1`), y solo a un **Operador de confianza**. Una cuenta Consulta nunca escribe, aunque tenga filas antiguas.

La interfaz oculta lo que el usuario no puede hacer (`data-requires-permission`, `data-permission`, `hasPermission()`, permisos de ruta en `router.js`). Esa visibilidad **no reemplaza** la autorización: el backend valida cada petición. Las escrituras siguen protegidas por CSRF y cada 403 por permiso se audita una vez (`autorizacion / acceso_denegado`).

## 2. Inventario por módulo

Las rutas llevan el prefijo `/api`; las del frontend están bajo `public/`. «Roles iniciales» indica quién lo recibe en `rol_permisos` al instalar. «Asignable» indica si el Administrador puede habilitarlo individualmente a un Operador de confianza.

| Código | Módulo | Acción | Tipo | Descripción | Rutas protegidas | Frontend | Roles iniciales | Asignable |
|---|---|---|---|---|---|---|---|---|
| `dashboard.consultar` | dashboard | consultar | Lectura | Consultar los indicadores y alertas del Dashboard. | GET `/api/dashboard/resumen` | `index.html`, `js/router.js` | Admin, Consulta, Operador | No |
| `inventario.consultar` | inventario | consultar | Lectura | Abrir la pantalla Catálogo (categorías, diseños y modelos). | — (solo pantalla) | `index.html`, `js/router.js` | Admin, Consulta, Operador | No |
| `categorias.consultar` | categorias | consultar | Lectura | Consultar categorías del catálogo. | GET `/api/categorias`<br>GET `/api/categorias/:id` | `js/modules/inventario.js`, `views/inventario.html` | Admin, Consulta, Operador | No |
| `categorias.registrar` | categorias | registrar | Escritura | Registrar categorías nuevas. | POST `/api/categorias` | `js/modules/inventario/categorias.js`, `views/inventario.html` | Admin | Sí |
| `categorias.editar` | categorias | editar | Escritura | Editar el nombre de las categorías. | PUT `/api/categorias/:id` | `js/modules/inventario/categorias.js` | Admin | Sí |
| `categorias.cambiar_estado` | categorias | cambiar_estado | Escritura | Activar o desactivar categorías. | PATCH `/api/categorias/:id/estado` | `js/modules/inventario/categorias.js` | Admin | Sí |
| `disenios.consultar` | disenios | consultar | Lectura | Consultar diseños del catálogo. | GET `/api/disenios`<br>GET `/api/disenios/:id` | `js/modules/inventario.js`, `views/inventario.html` | Admin, Consulta, Operador | No |
| `disenios.registrar` | disenios | registrar | Escritura | Registrar diseños nuevos. | POST `/api/disenios` | `js/modules/inventario/disenios.js`, `views/inventario.html` | Admin | Sí |
| `disenios.editar` | disenios | editar | Escritura | Editar diseños y su proveedor. | PUT `/api/disenios/:id` | `js/modules/inventario/disenios.js` | Admin | Sí |
| `disenios.cambiar_estado` | disenios | cambiar_estado | Escritura | Activar o desactivar diseños. | PATCH `/api/disenios/:id/estado` | `js/modules/inventario/disenios.js` | Admin | Sí |
| `modelos.consultar` | modelos | consultar | Lectura | Consultar modelos, precios e imágenes. | GET `/api/modelos`<br>GET `/api/modelos/:id` | `js/modules/inventario.js`, `views/inventario.html` | Admin, Consulta, Operador | No |
| `modelos.registrar` | modelos | registrar | Escritura | Registrar modelos nuevos con su imagen. | POST `/api/modelos` | `js/modules/inventario/modelos.js`, `views/inventario.html` | Admin | Sí |
| `modelos.editar` | modelos | editar | Escritura | Editar modelos, precio e imagen. | PUT `/api/modelos/:id` | `js/modules/inventario/modelos.js` | Admin | Sí |
| `modelos.cambiar_estado` | modelos | cambiar_estado | Escritura | Activar o desactivar modelos. | PATCH `/api/modelos/:id/estado` | `js/modules/inventario/modelos.js` | Admin | Sí |
| `proveedores.consultar` | proveedores | consultar | Lectura | Consultar la lista de proveedores. | GET `/api/proveedores` | `index.html`, `js/router.js` | Admin, Consulta, Operador | No |
| `colegios.consultar` | colegios | consultar | Lectura | Consultar colegios y sus contratos. | GET `/api/contratos/colegios`<br>GET `/api/colegios-compras`<br>GET `/api/colegios-compras/:id` | `index.html`, `js/router.js` | Admin, Consulta, Operador | No |
| `contratos.consultar` | contratos | consultar | Lectura | Consultar el detalle de los contratos. | GET `/api/contratos` | `index.html`, `js/router.js` | Admin, Consulta, Operador | No |
| `compras.consultar` | compras | consultar | Lectura | Consultar pedidos, órdenes de compra, recepciones, distribución, preparación, embalaje, despacho, seguimiento y cajas, y descargar sus documentos. | Todas las consultas (GET) de compras-masivas, recepciones, distribuciones, preparaciones, embalajes, despachos, seguimientos y cajas (30 rutas) | `index.html`, `js/router.js` | Admin, Consulta, Operador | No |
| `compras.revisar` | compras | revisar | Escritura | Armar pedidos y órdenes de compra, revisarlos y registrar la respuesta o la cotización del proveedor. | POST `/api/compras-masivas/solicitudes/revisar`<br>PATCH `/api/compras-masivas/solicitudes/:solicitudId/respondida`<br>PATCH `/api/compras-masivas/solicitudes/:solicitudId/aceptar`<br>PATCH `/api/compras-masivas/solicitudes/:solicitudId/cotizacion`<br>POST `/api/compras-masivas/revisar` | `index.html`, `js/module_compras/ordenes_guardadas.js`, `js/router.js`, `views/contratos.html`, `views/ordenes_guardadas.html`, `views/pagos.html` | Admin | Sí |
| `compras.confirmar` | compras | confirmar | Escritura | Guardar pedidos y órdenes de compra, marcarlas como enviadas al proveedor y enviarlas a aprobación. | POST `/api/compras-masivas/solicitudes/confirmar`<br>PATCH `/api/compras-masivas/solicitudes/:solicitudId/enviada`<br>PATCH `/api/compras-masivas/solicitudes/:solicitudId/cotizacion`<br>POST `/api/compras-masivas/ordenes/:id/enviar-aprobacion`<br>POST `/api/compras-masivas/confirmar` | `js/module_compras/ordenes_guardadas.js`, `views/contratos.html`, `views/ordenes_guardadas.html`, `views/pagos.html` | Admin | Sí |
| `compras.aprobar` | compras | aprobar | Escritura | Aprobar órdenes de compra pendientes de aprobación. | POST `/api/compras-masivas/solicitudes/:solicitudId/aprobar`<br>POST `/api/compras-masivas/ordenes/:id/aprobar` | `js/module_compras/ordenes_guardadas.js` | Admin | Sí |
| `recepciones.registrar` | recepciones | registrar | Escritura | Registrar llegadas y reposiciones, y confirmar o cancelar lotes de recepción en borrador. | POST `/api/recepciones/ordenes/:ordenId`<br>POST `/api/recepciones/ordenes/:ordenId/recepciones/:recepcionId/confirmar`<br>POST `/api/recepciones/ordenes/:ordenId/recepciones/:recepcionId/cancelar`<br>POST `/api/recepciones/solicitudes/:solicitudId` | `index.html`, `js/module_compras/recepciones.js`, `js/router.js`, `views/recepciones.html` | Admin | Sí |
| `distribucion.registrar` | distribucion | registrar | Escritura | Distribuir las unidades recibidas de un lote entre los colegios. | POST `/api/distribuciones/ordenes/:ordenId/asignaciones` | `js/module_compras/distribucion.js`, `js/module_compras/recepciones.js` | Admin | Sí |
| `preparacion.registrar` | preparacion | registrar | Escritura | Registrar los avances de preparación de un contrato. | POST `/api/preparaciones/contratos/:contratoId/avances` | `js/module_compras/preparacion.js`, `js/module_compras/preparacionEmbalaje.js`, `views/preparacion-embalaje.html` | Admin | Sí |
| `embalaje.gestionar` | embalaje | gestionar | Escritura | Crear, editar y anular cajas de despacho (CD-) de un contrato. | POST `/api/embalajes/contratos/:contratoId/cajas`<br>PUT `/api/embalajes/contratos/:contratoId/cajas/:codigo`<br>PATCH `/api/embalajes/contratos/:contratoId/cajas/:codigo/anulacion` | `js/module_compras/embalaje.js`, `js/module_compras/preparacionEmbalaje.js`, `views/preparacion-embalaje.html` | Admin | Sí |
| `despacho.confirmar` | despacho | confirmar | Escritura | Confirmar el despacho único y completo de un contrato. | POST `/api/despachos/contratos/:contratoId/confirmar` | `js/module_compras/despacho.js`, `views/despacho.html` | Admin | Sí |
| `seguimiento.registrar` | seguimiento | registrar | Escritura | Registrar acontecimientos del despacho y sus evidencias. | POST `/api/seguimientos/contratos/:contratoId/eventos` | `js/module_compras/seguimiento.js` | Admin | Sí |
| `pagos.consultar` | pagos | consultar | Lectura | Consultar pagos, documentos e historial de abonos. | GET `/api/pagos/ordenes`<br>GET `/api/pagos/ordenes/:id` | `index.html`, `js/module_compras/ordenes_guardadas.js`, `js/module_compras/pagos.js`, `js/router.js` | Admin, Consulta, Operador | No |
| `pagos.registrar_abono` | pagos | registrar_abono | Escritura | Registrar abonos a las órdenes de compra. | POST `/api/pagos/ordenes/:id/abonos` | `js/module_compras/pagos.js`, `views/pagos.html` | Admin | Sí |
| `pagos.corregir_abono` | pagos | corregir_abono | Escritura | Corregir abonos registrados. | PATCH `/api/pagos/ordenes/:id/abonos/:pagoId` | `js/module_compras/pagos.js`, `views/pagos.html` | Admin | Sí |
| `kardex.consultar` | kardex | consultar | Lectura | Consultar los movimientos de inventario (solo lectura). | GET `/api/kardex/modelos`<br>GET `/api/kardex` | `index.html`, `js/router.js` | Admin, Consulta, Operador | No |
| `usuarios.consultar` | usuarios | consultar | Lectura | Consultar usuarios, roles y permisos. | GET `/api/usuarios/catalogos`<br>GET `/api/usuarios`<br>GET `/api/usuarios/:id` | `index.html`, `js/router.js` | Admin | No |
| `usuarios.registrar` | usuarios | registrar | Escritura | Crear usuarios. | POST `/api/usuarios` | — | Admin | No |
| `usuarios.editar` | usuarios | editar | Escritura | Editar datos, rol y contraseña de usuarios. | PUT `/api/usuarios/:id`<br>PATCH `/api/usuarios/:id/contrasena` | — | Admin | No |
| `usuarios.desactivar` | usuarios | desactivar | Escritura | Activar o desactivar usuarios. | PATCH `/api/usuarios/:id/estado` | `js/module_usuarios/usuarios.js` | Admin | No |
| `usuarios.gestionar_permisos` | usuarios | gestionar_permisos | Escritura | Habilitar o retirar permisos individuales. | PUT `/api/usuarios/:id`<br>PUT `/api/usuarios/:id/permisos` | `views/usuarios.html` | Admin | No |
| `auditoria.consultar` | auditoria | consultar | Lectura | Consultar el registro de auditoría del sistema (solo lectura). | GET `/api/auditoria/catalogos`<br>GET `/api/auditoria/eventos`<br>GET `/api/auditoria/eventos/:eventoId` | `index.html`, `js/router.js` | Admin | No |

Rutas públicas por diseño: `POST /api/auth/login`, `POST /api/auth/logout` (CSRF) y `GET /api/integracion/catalogo` (catálogo para el sistema PHP externo). `GET /api/auth/me` solo requiere sesión.

**Totales:** 37 permisos (13 de lectura y 24 de escritura) y 94 rutas montadas: 90 exigen sesión y permiso, y sus 38 escrituras pasan por CSRF (también login y logout).

## 3. Matriz de roles

| | Administrador | Consulta | Operador de confianza |
|---|---|---|---|
| Lectura operativa (11 permisos: dashboard, catálogo, categorías, diseños, modelos, proveedores, colegios, contratos, compras y operaciones, pagos, kardex) | Sí | Sí, por rol | Sí, por rol |
| Escrituras de catálogo, compras, operaciones y pagos (20 permisos asignables) | Sí | Nunca | Solo las que el Administrador habilite, una por una |
| Usuarios y auditoría (`usuarios.*`, `auditoria.consultar`) | Sí | No | No (no asignables) |
| Rol de una cuenta nueva | — | **Predeterminado** | Si se elige al crear; empieza sin escrituras |

## 4. Separación de permisos por módulo

Antes, `compras.confirmar` autorizaba también Recepciones, Distribución, Preparación, Embalaje, Despacho y Seguimiento. Ahora cada módulo tiene su propio permiso de escritura, y uno no autoriza a los demás:

| Permiso nuevo | Sustituye a `compras.confirmar` en |
|---|---|
| `recepciones.registrar` | registrar llegada o reposición, confirmar o cancelar lotes en borrador (4 rutas) |
| `distribucion.registrar` | distribuir unidades de un lote |
| `preparacion.registrar` | registrar avances de preparación |
| `embalaje.gestionar` | crear, editar y anular cajas CD- (3 rutas) |
| `despacho.confirmar` | confirmar el despacho único y completo |
| `seguimiento.registrar` | registrar acontecimientos y evidencias |

`compras.confirmar` queda solo para las órdenes de compra: guardar, marcar enviada, cotización (junto con `compras.revisar`) y enviar a aprobación.

La **lectura** de todas las operaciones sigue siendo `compras.consultar`. No se separó: Consulta y Operador ya la tienen por rol, así que separarla no cambiaría quién ve qué. Separarla sería una decisión de negocio futura; ver la sección 9.

## 5. Permisos retirados

No se insertan en instalaciones nuevas. Ninguna ruta los exige y el código los rechaza:

| Código | Motivo |
|---|---|
| `roles.consultar`, `roles.gestionar` | No existe gestión de roles (los tres roles son fijos); ninguna ruta ni pantalla los usaba. |
| `permisos.consultar`, `permisos.gestionar` | La consulta y gestión de permisos se hace en Usuarios con `usuarios.consultar` / `usuarios.gestionar_permisos`; nunca se usaron. |
| `pagos.registrar_documento` | Su ruta se retiró en el commit 2c3e778: el documento del proveedor se registra con la cotización en Compras (`compras.revisar` + `compras.confirmar`). El formulario que quedó en `pagos.html` es inalcanzable y ahora usa esos dos permisos. |

En una base ya instalada, esas filas siguen existiendo pero no tienen efecto. Para retirarlas hay un bloque comentado al final de `ishume_inserts_seguridad.sql`, que se ejecuta a mano y con respaldo.

## 6. Alta de usuarios

`POST /api/usuarios` requiere sesión, rol Administrador, `usuarios.registrar` y CSRF.

- **Campos:** nombres, apellidos, tipo y número de documento, teléfono y correo opcionales, usuario, contraseña y confirmación, y rol.
- **Rol:** el formulario preselecciona **Consulta (predeterminado)**. Si la petición no trae rol, el backend también asigna Consulta. Administrador no se puede asignar.
- **Operador de confianza:** si se elige, la cuenta empieza sin escrituras. La ayuda del formulario lo indica.
- **Permisos individuales:** no se configuran al crear. El backend responde 400 si la petición trae `permisos` no vacíos.
- **Auditoría:** el evento `usuarios / crear` guarda los datos de identidad, el rol y `permisos_individuales: []`. Nunca guarda la contraseña ni su hash.

## 7. Permisos personalizados (pantalla Usuarios → botón «Permisos»)

- Para cualquier usuario, el panel muestra sus **permisos efectivos**, agrupados por módulo y separados en «Consulta» (lectura, por rol) y «Acciones» (escritura). Incluye un resumen de lo que puede hacer.
- **Operador de confianza:** cada acción asignable tiene una casilla. «Guardar permisos» envía `PUT /api/usuarios/:id/permisos` con `{ permisos: [códigos] }`, la lista completa de acciones habilitadas; lo no marcado queda retirado. Requiere `usuarios.gestionar_permisos` y CSRF.
- **Consulta:** el panel es de solo lectura y explica que, para habilitar acciones, hay que cambiar el rol a Operador de confianza.
- **Administrador:** acceso completo; no admite configuración.
- **Lo que no se muestra:** permisos retirados, códigos desconocidos y, en cuentas que no son Administrador, los permisos de administración.
- **Validaciones del backend:**
  - solo códigos del catálogo, asignables y sin duplicados;
  - solo cuentas Operador;
  - nunca la propia cuenta ni una cuenta Administrador.
- **Cambio de rol:** editar el rol de una cuenta retira sus permisos individuales y la interfaz pide confirmación. Un Operador que pasa a Consulta pierde sus escrituras; uno que vuelve a Operador empieza sin ellas.
- **Auditoría de cambios** (en la transacción del servicio):
  - `usuarios / cambiar_permisos` y `usuarios / editar` (con cambio de rol) registran quién lo hizo (`id_usuario` y sesión), a quién (`id_entidad`) y `antes` / `despues` con `rol`, `permisos_individuales`, `agregados` y `retirados`.
  - Guardar sin cambios no escribe ni audita.
  - Un intento rechazado lo registra una sola vez la ruta, como «Rechazado».

## 8. Actualización de una base existente

1. Respaldar la base.
2. Ejecutar de nuevo `database/ishume_inserts_seguridad.sql`. Es idempotente: agrega los 6 permisos nuevos, actualiza las descripciones y asocia los permisos nuevos al Administrador.
3. Revisar la consulta comentada del archivo, que lista a quienes tenían `compras.confirmar` como permiso individual. Habilitar a cada uno, desde Usuarios, solo los permisos de módulo que necesite: desde esta versión, `compras.confirmar` ya no les permite operar Recepciones, Distribución, Preparación, Embalaje, Despacho ni Seguimiento.
4. Opcional: retirar los permisos obsoletos con el bloque comentado.

## 9. Limitaciones y decisiones pendientes

- Las lecturas operativas comparten `compras.consultar`. No se pueden ocultar Recepciones a alguien que sí ve Compras.
- Las denegaciones individuales de lectura antiguas siguen respetándose, pero la interfaz no las crea. Al guardar los permisos de un usuario se depuran.
- El formulario de documento de Pagos quedó sin ruta en el backend: es código inalcanzable que conviene retirar en una limpieza aparte.
- Lo verificado sin MySQL (pruebas automáticas con base simulada) no sustituye una prueba con la base real después de aplicar el SQL.
