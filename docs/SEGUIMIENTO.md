# Seguimiento

Registra lo que ocurre con cada **despacho confirmado** después de salir del sistema: la salida del almacén, la llegada al colegio y la recepción por el colegio, con sus evidencias. Va después de Despacho. **No modifica el despacho ni genera movimientos de Kardex**: la salida de inventario ya se registró al confirmar el despacho.

## Decisiones aprobadas

| Decisión | Implementación |
|---|---|
| Esquema | Tablas nuevas `despacho_seguimientos` (23.1) y `despacho_evidencias` (23.2) en `database/ishume_bd_unificada.sql`. El esquema pasa de 32 a 34 tablas. No se ejecutó en ninguna base existente ni hay migración. |
| Orden y unicidad | Salida → Llegada → Recepción. Cada acontecimiento se registra una sola vez (`uq_ds_despacho_tipo`); el orden lo valida el backend con el despacho bloqueado. |
| Historial inmutable | Solo `INSERT`. No hay `UPDATE` ni `DELETE`, ni rutas PUT, PATCH o DELETE. |
| Evidencias | Obligatorias en la recepción (al menos una); opcionales en la salida y la llegada. Máximo 5 por acontecimiento, de hasta 10 MB cada una. Se valida el contenido real del archivo. |
| Recepción | Nombre de quien recibe obligatorio; cargo y documento opcionales. Conformidad «Conforme» o «Con observaciones»; esta última exige una observación. No genera Kardex, devoluciones ni incidencias. |
| Permisos | Consultar y descargar evidencias: `compras.consultar`. Registrar: `seguimiento.registrar` (permiso propio del módulo), con protección CSRF por origen. Ver `docs/PERMISOS.md`. |
| Evidencias posteriores | No se permiten: todas se adjuntan al registrar el acontecimiento. |
| Dirección del colegio | Se consulta a la API de Contratos solo para mostrarla (`contratoService.consultarDireccion`, 4 s de espera máxima). No se guarda y, si falta o la API falla, el seguimiento continúa normalmente. |

## Reglas

| Regla | Cómo se cumple |
|---|---|
| Solo despachos confirmados | El despacho del contrato se bloquea con `FOR UPDATE`. Si no existe responde 404; si no está `Confirmado`, 409. |
| Estado calculado, nunca guardado | `estadoSeguimiento` en `public/js/shared/seguimientoCalculos.js`: Pendiente de salida → En tránsito → En el colegio → Entregado. No hay columna de estado. |
| Cuándo ocurrió y cuándo se registró | `fecha_evento` la indica el usuario (hora de Lima, puede ser anterior a hoy). `fecha_registro` la asigna el servidor (`CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')`). |
| Fechas coherentes | `fecha_evento` no puede ser anterior al despacho ni al acontecimiento previo (se compara por minuto) ni estar en el futuro (5 minutos de tolerancia). |
| Quién lo registró | `id_usuario` sale de la sesión (`req.auth`); el cuerpo nunca define el usuario. `responsable` es quien ejecutó la operación (por ejemplo, el chofer); si se deja vacío, se usa el usuario de la sesión. |
| Idempotencia | Cada registro lleva una `clave_operacion` (UUID). Un reintento idéntico (mismos datos y mismas huellas SHA-256 de los archivos) responde `repetida: true` sin duplicar nada; la misma clave con otro contenido responde 409. |
| Concurrencia | Bloqueo en orden fijo: despacho → acontecimientos del despacho. Dos registros simultáneos del mismo acontecimiento terminan en uno solo; el otro recibe 409. `uq_ds_despacho_tipo` lo garantiza también en MySQL. |
| Sin archivos huérfanos | Los archivos se escriben antes de la transacción y se eliminan si no se confirma (error, rechazo, rollback o reintento repetido). |

## Evidencias seguras

- **Validación del contenido:** se reutiliza `validarContenidoArchivo` (Pagos). Solo JPG, PNG o PDF reales; la extensión, el tipo MIME y el contenido deben coincidir. Se rechazan archivos vacíos, de más de 10 MB, nombres con rutas o caracteres de control, y el mismo archivo repetido en un acontecimiento.
- **Almacenamiento:** fuera de `public/`, en `storage/despachos/` (configurable con `DESPACHOS_STORAGE_DIR`, ignorado por git). Nombre UUID generado por el servidor, escritura exclusiva (`wx`), permisos `0600` en carpeta `0700`. Se reutiliza el almacén de Pagos, ahora parametrizado con `crearAlmacenArchivos` (Pagos conserva su carpeta y su comportamiento).
- **Subida:** `multer` en memoria (`src/middleware/evidenciasUpload.js`) con límites de 5 archivos y 10 MB (413), nombres en UTF-8. En la ruta va después de `csrfProtection`, `requireAuthentication` y `requirePermission`: sin sesión no se procesa ningún archivo.
- **Descarga:** `GET /api/seguimientos/evidencias/:id` con sesión y `compras.consultar`. Cabeceras `nosniff`, CSP `default-src 'none'`, `Cross-Origin-Resource-Policy: same-origin`, `Cache-Control: no-store` y `Content-Disposition` con el nombre original codificado (`?descargar=1` fuerza la descarga). La clave del archivo se valida con una expresión estricta; nunca se resuelve una ruta fuera del almacén.
- **Límites conocidos:** no se eliminan los metadatos EXIF de las fotos (pueden incluir la ubicación GPS). Los archivos deben respaldarse junto con la base de datos.

## API (`/api/seguimientos`)

| Método | Ruta | Permiso | Respuesta |
|---|---|---|---|
| GET | `/contratos` (opcional `?estado=`) | `compras.consultar` | Despachos confirmados con estado, siguiente acontecimiento y último acontecimiento. |
| GET | `/contratos/:contratoId` | `compras.consultar` | Despacho, líneas despachadas, tres pasos con su acontecimiento y evidencias, dirección (si existe). |
| POST | `/contratos/:contratoId/eventos` | `seguimiento.registrar` + CSRF | Multipart: `datos` (JSON) y hasta 5 archivos en `evidencias`. |
| GET | `/evidencias/:evidenciaId` | `compras.consultar` | El archivo, con las cabeceras de seguridad. |

`datos`: `tipo` (`Salida`, `Llegada`, `Recepcion`), `clave_operacion`, `fecha_evento` (`AAAA-MM-DDTHH:MM`, hora de Lima), `responsable`, `observaciones` y, solo en la recepción, `receptor_nombre`, `receptor_cargo`, `receptor_documento` y `conformidad`.

Errores: 400 (datos, fechas o archivos inválidos), 401/403 (sesión o permiso), 404 (contrato o despacho inexistente), 409 (despacho no confirmado, acontecimiento repetido o fuera de orden, clave reutilizada, bloqueo), 413 (archivo de más de 10 MB).

## Interfaz

- **Menú:** «Seguimiento», debajo de Despacho (`#/seguimiento`). Detalle: `#/seguimiento?contrato=ID`.
- **Lista:** colegio y contrato, código y fecha del despacho, unidades, último acontecimiento, estado; búsqueda, filtro por estado, estados vacío y de error con «Reintentar».
- **Detalle:** resumen, línea de tiempo vertical con los tres pasos (fecha, responsable, quién y cuándo lo registró, receptor y conformidad, observaciones, miniaturas de fotos y enlace a PDF), datos del despacho (incluida la dirección si Contratos la entrega) y modelos despachados.
- **Registro:** botón del siguiente paso (`data-requires-permission="seguimiento.registrar"`), formulario en el modal compartido con validación previa, lista de archivos elegidos con «Quitar» y revisión con `modal.confirm()` («Volver al formulario» conserva lo escrito). Tras un error de red se conserva la clave: reenviar el mismo contenido no duplica el acontecimiento.
- **Enlaces:** desde el despacho registrado, «Ver seguimiento»; desde Seguimiento, «Ver despacho». Sin enlace a Kardex.

## Archivos

- Backend: `src/services/seguimientoService.js`, `src/controllers/seguimientoController.js`, `src/routes/seguimientoRouter.js`, `src/middleware/evidenciasUpload.js`; cambios menores en `src/server.js`, `src/services/archivoPagoService.js` (`crearAlmacenArchivos`), `src/services/contratoService.js` (`consultarDireccion`) y `src/services/despachoService.js` (exporta `cargarLineasRegistradas`).
- Frontend: `public/js/shared/seguimientoCalculos.js`, `public/js/module_compras/seguimiento.js`, `public/views/seguimiento.html`, `public/css/seguimiento.css`; enlaces en `public/js/router.js`, `public/index.html`, `public/css/style.css`, `public/views/despacho.html` y `public/js/module_compras/despacho.js`.
- Pruebas: `tests/seguimiento.test.js` (pool simulado y carpeta temporal; sin MySQL).

## Pendiente de verificar manualmente

- Crear las dos tablas en una base **nueva** con el script unificado (MySQL 8.0.16+ o MariaDB con `CHECK`) y probar el flujo con datos reales.
- Probar la subida desde un teléfono (fotos de cámara, nombres con tildes) y la descarga en el navegador con sesión real.
- La API de Contratos actual no envía `direccion`: la pantalla muestra «No disponible en Contratos» hasta que PHP la incluya (no se modificó PHP).
