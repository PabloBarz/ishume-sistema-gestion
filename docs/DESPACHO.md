# Despacho

Registra el **despacho único y completo** de cada contrato preparado. Va después de Preparación y embalaje. Al confirmarlo, cada línea genera su salida en el Kardex.

**El despacho termina al confirmarse.** ISHUME despacha directamente al colegio, así que el seguimiento logístico (salida del almacén, llegada, recepción por el colegio y evidencias) se retiró de la aplicación (ver `docs/SEGUIMIENTO.md`). La confirmación nunca dependió de esos acontecimientos.

## Decisiones aprobadas

| Decisión | Implementación |
|---|---|
| Flujo en un solo paso | El despacho se inserta directamente como `Confirmado`. No se crean despachos `Pendiente` ni `Cancelado`, y no existe ninguna ruta para cancelarlo. |
| Permisos | Consultar: `compras.consultar`. Confirmar: `despacho.confirmar` (permiso propio del módulo), con protección CSRF por origen. Ver `docs/PERMISOS.md`. |
| Protección en Distribución | `registrarAsignaciones` rechaza con 409 las asignaciones hacia contratos con un despacho `Pendiente` o `Confirmado`. |
| Protección en Compras | La compra masiva rechaza con 409 los contratos ya despachados, tanto al revisar como dentro de la transacción de confirmación. |
| Código | `DES-` + `id_contrato` con seis dígitos, por ejemplo `DES-000045` (`codigoDespacho`). Es único porque `despachos.id_contrato` es `UNIQUE`. |
| Kardex | La pantalla no tiene enlace directo a Kardex. Las salidas sí aparecen en el Kardex, con el código del despacho como documento de origen. |
| Confirmación por modal | «Confirmar despacho» abre un modal con los datos que se registrarán. Solo la observación es editable; los datos del contrato, el código, la fecha y las cantidades son de solo lectura. |

## Reglas

| Regla | Cómo se cumple |
|---|---|
| Un único despacho completo por contrato | `uq_despacho_contrato`, más la verificación con `FOR UPDATE` antes de insertar. Un segundo intento con otro contenido responde 409. |
| No despachar si falta distribuir, comprar, recibir o preparar algo | La disponibilidad se calcula con `construirPreparacion` (Preparación) sobre `cargarAvance` (Distribución), sin duplicar reglas. Solo se despacha si `disponible_para_despacho` es verdadero. Lo no recibido no puede distribuirse, así que también queda cubierto. |
| Incluye las extras | Cada línea despacha exactamente lo preparado. Con el contrato listo, eso es igual a lo distribuido, extras incluidas. |
| Una sola transacción | `despachos`, `despacho_detalles` y `movimientos_inventario` (Salida) se insertan juntos. Ante cualquier error se hace `ROLLBACK` total. |
| Bloqueo del contrato | `contratos_referencia … FOR UPDATE` es el primer paso. Serializa el despacho con Preparación, Distribución y Compras. |
| Sin movimientos duplicados | `uq_mi_despacho_detalle` (una salida por detalle) y `UNIQUE (id_despacho, id_detalle_contrato)`. Un reintento idéntico responde `repetida: true` sin insertar nada. |
| Sin stock negativo | Se bloquean los modelos (`FOR UPDATE`, en orden ascendente) antes de leer el saldo. Si el saldo de algún modelo no cubre lo que sale, responde 409. El saldo usa la misma definición del Kardex (`saldosPorModelo`: entradas menos salidas). |
| Historial inmutable | Solo `INSERT`. No hay `UPDATE` ni `DELETE` sobre despachos, detalles ni movimientos, y no existen rutas PUT, PATCH ni DELETE. |

### Estados (calculados en `public/js/shared/despachoCalculos.js`)

- **No disponible**: Preparación todavía no lo considera listo, el Kardex no tiene saldo suficiente, o existe un despacho heredado `Pendiente` o `Cancelado`. Por `UNIQUE (id_contrato)`, un despacho heredado impide registrar otro.
- **Lista para despacho**: cumple todos los requisitos y no tiene despacho.
- **Despachado**: tiene un despacho `Confirmado`.

## API (`/api/despachos`)

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/contratos` (opcional `?estado=`) | `compras.consultar` |
| GET | `/contratos/:contratoId` | `compras.consultar` |
| POST | `/contratos/:contratoId/confirmar` | `despacho.confirmar` + protección CSRF por origen |

Las respuestas siguen el formato `{ success, data }` o `{ success:false, message }`, con `Cache-Control: no-store`.

### Cuerpo del POST

```json
{
  "lineas": [{ "id_detalle_contrato": 21, "cantidad": 7 }, { "id_detalle_contrato": 23, "cantidad": 4 }],
  "observaciones": "opcional, máx. 255"
}
```

- Las líneas deben coincidir **exactamente** con lo que el servidor calcula en ese momento (mismas líneas, mismas cantidades). Si algo cambió, responde 409 y la pantalla se recarga.
- El responsable se toma del usuario autenticado (`req.auth.username`), nunca del cuerpo.
- **Reintento**: si ya existe un despacho confirmado con las mismas líneas, cantidades y observación, responde `repetida: true` sin insertar nada. Con otro contenido responde 409.

### Respuesta del detalle

Incluye `codigo`, `estado`, `disponible_para_despacho`, `motivos`, `alertas`, el encargado del contrato (`cliente_nombre`, ver abajo), los totales (`cantidad_total`, `cantidad_extra`, `cantidad_pendiente_preparar`, …) y los requisitos (`distribucion_completa`, `requerimiento_cubierto`, `stock_suficiente`, `faltantes_stock`).

Las `lineas` a despachar incluyen `saldo_kardex`. Si el contrato ya está despachado, `despacho` trae su código, fecha, responsable, observación y las líneas registradas con el `id_movimiento` de su salida.

Datos del contrato, todos de `contratos_referencia` (registrados con la compra; el usuario no los vuelve a escribir):

| Dato del modal | Columna |
|---|---|
| Número del contrato | `id_contrato_api` (o «Manual · registro `id_contrato`» si es manual) |
| Colegio | `cliente_colegio` (vía `cargarAvance`) |
| Encargado | `cliente_nombre`: una consulta de solo lectura `/* despacho:contrato_referencia */` en `obtenerContrato`. Vacío o nulo → «No registrado en el contrato». |
| Fecha de entrega | `fecha_entrega` |

### Transacción y bloqueos (en este orden)

1. `contratos_referencia … FOR UPDATE`.
2. `preparaciones … FOR UPDATE`.
3. `despachos WHERE id_contrato … FOR UPDATE`. Si existe:
   - en un estado distinto de `Confirmado`: 409;
   - confirmado con el mismo contenido (se lee `despacho_detalles … FOR UPDATE`): `repetida`;
   - confirmado con otro contenido: 409.
4. `preparacion_detalles … FOR UPDATE`.
5. `contrato_detalles … LOCK IN SHARE MODE`, y después `modelos … ORDER BY id_modelo FOR UPDATE`.
6. Recálculo: `cargarAvance` + `construirPreparacion`. Todos los bloqueos se toman **antes** de la primera lectura consistente, así que la instantánea incluye lo confirmado por las demás transacciones.
7. Comparación con las líneas recibidas, y validación de stock con `saldosPorModelo`.
8. `INSERT despachos` (`Confirmado`). `fecha_creacion` y `fecha_despacho` usan la hora de Lima.
9. Por línea: `INSERT despacho_detalles`, y luego `INSERT movimientos_inventario` (`Salida`). La fecha del movimiento se copia de `despachos.fecha_despacho` y la descripción es «Salida por despacho DES-…».
10. `COMMIT`.

Ante `ER_LOCK_DEADLOCK` o `ER_LOCK_WAIT_TIMEOUT`, responde 409 («Otra operación está usando este contrato…»); ante `ER_DUP_ENTRY`, 409. En todos los casos se hace rollback.

### Validaciones

**400:**
- Contrato inválido.
- Entre 1 y 500 líneas.
- Identificadores y cantidades enteros positivos, sin líneas repetidas.
- Observación de texto, de 255 caracteres o menos.
- Estado de filtro desconocido.

**404:** el contrato no existe.

**409:**
- No está listo (con los motivos de Preparación).
- Líneas o cantidades cambiaron.
- Stock insuficiente.
- Ya despachado con otro contenido.
- Despacho heredado `Pendiente` o `Cancelado`.
- Concurrencia o duplicado.

## Protecciones en otros módulos

- **Distribución** (`distribucionService.registrarAsignaciones`): después de bloquear la orden, toma un bloqueo compartido (`LOCK IN SHARE MODE`) de los contratos involucrados. Luego consulta, también con bloqueo, sus despachos `Pendiente` o `Confirmado`; si alguno tiene, responde 409 sin insertar nada. El bloqueo compartido espera a un despacho en curso, que tiene el contrato en exclusiva.
- **Compras** (`compraMasivaService`):
  - `preparar()`, usado al revisar y otra vez al confirmar, rechaza los contratos despachados (`contratoPedidoService.despachados`).
  - Dentro de la transacción, justo después del upsert de `contratos_referencia` (que bloquea la fila del contrato), se repite la consulta con `LOCK IN SHARE MODE`. Así se detecta un despacho confirmado entre la revisión y la confirmación, y se revierte toda la compra. No se crean versiones de líneas, órdenes ni distribuciones.
  - La compra masiva es el único punto que inserta `contrato_detalles`, `orden_detalles` y `orden_distribuciones`.
- **Preparación** ya bloqueaba los avances de contratos con despacho `Pendiente` o `Confirmado`. Ahora comparte la constante `ESTADOS_DESPACHO_BLOQUEANTE`.

## Frontend

- **Menú**: sección «Despacho», debajo de Preparación (icono `bi-truck`). Ruta `#/despacho`; el detalle está en `#/despacho?contrato=ID`.
- **Lista**:
  - Columnas: contrato, unidades, estado de preparación, estado de despacho, detalle (código y fecha, o el primer motivo) y la acción «Abrir».
  - Búsqueda por colegio, contrato o código; filtro por estado; estados vacío y de error, y botón «Reintentar».
- **Detalle**:
  - Resumen y nota.
  - «Requisitos para despachar»: distribución, compras, preparación, sin despacho y stock, cada uno como «Cumplido» o «Pendiente». El panel tiene un enlace «Ver en Preparación».
  - Tabla de modelos: requerido, extra, a despachar y saldo en el Kardex.
  - Panel «Embalaje» (informativo, con acceso a las cajas en «Preparación y embalaje»).
  - Panel «Confirmar despacho» con el botón; lleva `data-requires-permission="despacho.confirmar"` y no se muestra sin ese permiso. El botón se habilita solo cuando `disponible_para_despacho`.
- **Modal de confirmación** (modal compartido `#inventoryModal`, `abrirConfirmacion` en `despacho.js`; contenido calculado por `resumenConfirmacionDespacho`):
  - Datos del contrato (solo lectura): número, colegio, encargado y fecha de entrega.
  - Datos del despacho (solo lectura): código `DES-` y fecha y hora de registro como referencia, marcada «(automática)». La fecha definitiva la fija el backend al confirmar (`AHORA_LIMA`); el navegador no la envía.
  - Modelos a despachar: requerido, extra y cantidad por línea, con el total de unidades. Las cantidades salen de Preparación y Distribución y no se pueden modificar.
  - Observaciones (opcional, máx. 255): el único campo editable. Su valor se conserva si se cierra el modal y se vuelve a abrir.
  - Botones «Volver» y «Confirmar despacho». Mientras se envía, ambos quedan deshabilitados.
  - El cuerpo enviado es el mismo de antes: `construirPayloadDespacho` → `{ observaciones, lineas }`.
  - Éxito o rechazo del servidor: se cierra el modal, se informa con `showToast` y la vista se recarga (409 incluido).
  - Error de red: el modal sigue abierto con la misma observación y se conserva el mismo cuerpo; reenviarlo no duplica el despacho (el backend responde `repetida`).
- **Despachado** (solo lectura): unidades, salidas y modelos; las líneas con su salida registrada, y la ficha del despacho (código, estado, fecha, responsable y observación). Sin enlaces a seguimiento: el despacho terminó.
- **«Visualizar detalles»** (panel «Despacho registrado»): abre el modal compartido en modo solo lectura (`abrirDetalles`; contenido calculado por `resumenDetalleDespacho`). Usa la vista ya cargada de `GET /api/despachos/contratos/:id` (sin rutas ni peticiones nuevas; requiere `compras.consultar`):
  - Datos del contrato y cliente (`contratos_referencia`): número, colegio, cliente o encargado, fecha de entrega, origen (`origen`: API → «Sistema de contratos», MANUAL → «Registro manual»), fecha de registro en ISHUME (`fecha_registro`) y observaciones del contrato si existen.
  - Datos del despacho (`despachos`): código, estado, fecha y hora (`fecha_despacho`), responsable, salidas de Kardex registradas y observaciones («Sin observaciones» si no hay).
  - Productos despachados (`despacho_detalles`): modelo, requerido (`contrato_detalles.cantidad_requerida`), extra (la de Distribución de esa línea, congelada desde el despacho), cantidad despachada (`cantidad_final`) y la fecha de su salida de Kardex, con totales.
  - Un solo botón, «Cerrar». No se puede editar, eliminar ni anular nada.
  - Consultas ampliadas (sin cambios de esquema): `despacho:contrato_referencia` agrega `origen`, `fecha_registro` y `observaciones`; `despacho:lineas_registradas` agrega `cd.cantidad_requerida` (tabla ya unida).
- **Desde Preparación**: el detalle muestra «Ir a Despacho» si el contrato está listo, o «Ver despacho» si ya tiene uno.
- **Estilos**: reutiliza la disposición de Distribución. El modal usa las clases `.despacho-confirmacion*` de `preparacion.css` (sección Despacho); en pantallas angostas la tabla se compacta para mostrar las cantidades sin desplazar.
- **Enlaces anteriores**: `#/seguimiento` y `#/seguimiento?contrato=ID` redirigen a `#/despacho` (o al despacho de ese contrato) con `redirigirSeguimiento` (`despachoCalculos.js`).

## Archivos

- **Nuevos**:
  - `src/services/despachoService.js`, `src/controllers/despachoController.js`, `src/routes/despachoRouter.js`;
  - `public/js/shared/despachoCalculos.js`, `public/js/module_compras/despacho.js`, `public/views/despacho.html`;
  - `tests/despacho.test.js`, `docs/DESPACHO.md`.
- **Modificados**:
  - `src/server.js`: monta `/api/despachos`.
  - `src/services/kardexService.js`: agrega `saldosPorModelo`.
  - `src/services/preparacionService.js`: exporta `cargarPreparadas` y comparte `ESTADOS_DESPACHO_BLOQUEANTE`.
  - `src/services/distribucionService.js`: agrega la protección de Distribución.
  - `src/services/contratoPedidoService.js`: agrega `despachados`.
  - `src/services/compraMasivaService.js`: agrega la protección de Compras.
  - `public/js/router.js`, `public/index.html`, `public/css/preparacion.css`.
  - `public/views/preparacion.html` y `public/js/module_compras/preparacion.js`: enlace a Despacho.
  - `tests/distribucion.test.js` y `tests/compra-masiva.test.js`: pool y mocks actualizados.
- **Esquema SQL**: sin cambios.

## Riesgos conocidos y límites

- **Deadlock poco probable con la compra masiva**:
  - La compra bloquea el contrato (upsert) y después los modelos (`validarAbastecimiento`), contrato por contrato.
  - El despacho bloquea su contrato y después sus modelos.
  - Si se cruzan, MySQL aborta una de las dos transacciones. El despacho responde 409 y basta con reintentar.
- **Sin cancelación**: no hay forma de anular un despacho confirmado. Corregir un error requiere una decisión de negocio y, posiblemente, cambios de esquema (por ejemplo, un movimiento de reversión).
- **Despachos heredados**: un despacho `Pendiente` o `Cancelado` creado fuera de este flujo bloquea el contrato para siempre por `UNIQUE (id_contrato)`. La pantalla lo explica.
- **Stock compartido entre contratos**: el saldo del Kardex es por modelo. Dos contratos listos pueden competir por el mismo stock; el primero que confirma consume las unidades, y el otro pasa a «No disponible» con el motivo.
