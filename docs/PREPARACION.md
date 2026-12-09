# Preparación

Módulo que registra el **armado progresivo** de las unidades que Distribución ya clasificó hacia cada contrato.
Va después de Distribución y antes de Despacho (ver `docs/DESPACHO.md`). El despacho termina al confirmarse: el seguimiento logístico se retiró (ver `docs/SEGUIMIENTO.md`).

## Reglas

| Regla | Cómo se cumple |
|---|---|
| La unidad de trabajo es la línea contractual (`id_detalle_contrato`) | No se fusionan líneas del mismo modelo. Si un contrato tiene una versión anterior con compras y otra vigente, cada una se prepara por separado. |
| Lo preparado de cada línea es ≤ lo distribuido a esa línea (extras incluidas) | Se valida en el backend con la línea bloqueada. El frontend limita cada campo a lo pendiente. |
| Las extras también se preparan | Lo distribuido ya incluye las extras. Mientras falte alguna, el contrato no queda listo. |
| Se puede preparar con distribución parcial | Se prepara lo que ya se distribuyó. Cuando Distribución entrega más unidades, vuelven a quedar unidades pendientes de preparar. |
| Avances progresivos | Una operación puede incluir varios modelos del mismo contrato (hasta 100 líneas). |
| Historial inmutable, sin correcciones | Solo `INSERT`. No hay rutas ni consultas `UPDATE` o `DELETE` sobre las tablas de preparación. **Limitación vigente:** un avance registrado no se puede editar ni eliminar, y no existe un mecanismo de corrección. La pantalla lo avisa en la confirmación y en el historial. |
| Sin Kardex | No escribe en `movimientos_inventario` ni cambia el stock. La salida del Kardex le corresponde a Despacho. |
| Los estados se calculan | Nunca se leen de `preparaciones.estado`. Ese campo es solo informativo: se guarda «En proceso» al crear la cabecera. |

### Estados (calculados en `public/js/shared/preparacionCalculos.js`)

- **Esperando distribución**: el contrato todavía no tiene unidades distribuidas.
- **Sin preparar**: hay unidades distribuidas y ninguna preparada.
- **En preparación**: hay unidades distribuidas pendientes de preparar, **o** ya se preparó todo lo distribuido pero al contrato todavía le falta distribuir o comprar algo. Con distribución incompleta, la preparación nunca figura como completa. Lo mismo vale por línea: una línea solo figura «Preparada» si no le falta distribuir ni comprar.
- **Preparada**: todo el contrato está distribuido, cubierto por compras y preparado, pero ya existe un despacho `Pendiente` o `Confirmado` registrado.
- **Lista para despacho**: deben cumplirse las tres condiciones:
  1. **Distribución completa del contrato**: `distribucion_completa`, calculado por Distribución, y además **cada línea vigente cubierta por compras**.
  2. **Todo lo distribuido está preparado**, extras incluidas.
  3. **No hay un despacho bloqueante**: ninguno en estado `Pendiente` ni `Confirmado`. Uno `Cancelado` no bloquea.

**Cobertura de compras.** Distribución no detecta las líneas sin compra, porque una línea con asignación 0 no deja nada pendiente. Por eso Preparación verifica, por modelo, que lo asignado en todas las versiones de la línea cubra la cantidad requerida de la versión vigente. Las extras no se cuentan. Una línea sin compra o con compra insuficiente impide que el contrato quede listo, y el detalle la muestra en `lineas_sin_compra`.

El detalle también devuelve `motivos`: la lista de razones por las que el contrato todavía no está listo.

## Esquema (`database/ishume_bd_unificada.sql`)

Se cambió el `CREATE TABLE` directamente; no hay migraciones `ALTER`. Ahora son 32 tablas.

- **`preparacion_avances`** (nueva): cada fila es una operación.
  - Campos: `id_preparacion`, `clave_operacion CHAR(36)`, `fecha_registro`, `observaciones VARCHAR(255) NULL`.
  - `clave_operacion` es única en toda la tabla (`uq_pa_clave_operacion`).
- **`preparacion_detalles`**: agrega `id_avance NOT NULL`, con su FK y `UNIQUE (id_avance, id_detalle_contrato)`.
  - `fecha_registro` copia la fecha de su avance.
  - `codigo_caja` sigue siendo opcional: no hay sistema de cajas.
  - `observaciones` a nivel de detalle queda sin uso; la observación pertenece a la operación.
- **Sin cambios**: `preparaciones`, `despachos`, `despacho_detalles` y `movimientos_inventario`.

> Una base ya creada con el esquema anterior **no** tiene estas columnas. Hay que instalar el esquema unificado en una base nueva; no se incluyó ningún script de migración.

## API (`/api/preparaciones`)

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/contratos` (opcional `?estado=`) | `compras.consultar` |
| GET | `/contratos/:contratoId` | `compras.consultar` |
| POST | `/contratos/:contratoId/avances` | `preparacion.registrar` + protección CSRF por origen |

No se crearon permisos nuevos. Las respuestas siguen el formato `{ success, data }` o `{ success:false, message }`, con `Cache-Control: no-store`.

### Cuerpo del POST

```json
{
  "clave_operacion": "uuid-v4",
  "lineas": [{ "id_detalle_contrato": 21, "cantidad_actual": 3, "cantidad_objetivo": 5 }],
  "observaciones": "opcional, máx. 255"
}
```

`cantidad_actual` es lo preparado que vio el usuario; si no coincide con el valor real, responde **409**. La cantidad registrada es `cantidad_objetivo − cantidad_actual`, que debe ser mayor que 0.

### Transacción y bloqueos (en este orden)

1. `contratos_referencia … FOR UPDATE`. Serializa todos los avances del contrato.
2. `preparaciones … FOR UPDATE`. Si no existe, se crea; no hay carrera posible porque el contrato ya está bloqueado.
3. Verificación de la clave:
   - **Misma clave y mismo contenido** (mismo contrato, mismas cantidades por línea, misma observación): responde `repetida: true` sin insertar nada.
   - **Misma clave con otro contenido**: responde **409**.
4. `preparacion_detalles … FOR UPDATE` de la preparación.
5. Recálculo y validación. Lo distribuido se lee **sin bloqueo** con la misma función de Distribución (`cargarAvance`), así que no se duplican cálculos. Como lo distribuido solo puede crecer, una lectura previa es conservadora y no compite con los bloqueos de Distribución.
6. Inserción del avance y de sus detalles.
7. `COMMIT`.

Ante `ER_LOCK_DEADLOCK`, `ER_LOCK_WAIT_TIMEOUT` o `ER_DUP_ENTRY` en la clave, se hace rollback y se responde 409. Cualquier otro error también hace rollback.

### Validaciones

**400:**
- Contrato inválido.
- Clave que no es un UUID.
- Entre 1 y 100 líneas, sin líneas repetidas.
- Cantidades enteras, con `objetivo` > `actual`.
- Observación de 255 caracteres o menos.
- Línea ajena al contrato.
- Superar lo distribuido.

**404:** el contrato no existe.

**409:**
- El contrato no tiene unidades distribuidas.
- La línea no tiene unidades distribuidas.
- La línea ya está completa.
- `cantidad_actual` desactualizada.
- Hay un despacho `Pendiente` o `Confirmado`.
- La clave se reutilizó con otro contenido.
- Concurrencia (deadlock o tiempo de espera de bloqueo).

> **Despacho** bloquea la misma fila de `contratos_referencia` antes de crear el despacho, así que se serializa con los avances de preparación. Un despacho confirmado bloquea nuevos avances.

## Frontend

> **Desde el 2026-12-09** la preparación se trabaja en la pantalla unificada **«Preparación y embalaje»** (`#/preparacion-embalaje`), descrita en [PREPARACION-EMBALAJE.md](PREPARACION-EMBALAJE.md). `#/preparacion` y `#/preparacion?contrato=ID` redirigen allí. El backend, el modal de registro y sus reglas no cambiaron; lo que sigue describe el comportamiento del registro, que se conserva.

- **Menú** (anterior a la unificación): sección «Preparación», debajo de Distribución. Ruta `#/preparacion`; el detalle está en `#/preparacion?contrato=ID`.
- **Lista**:
  - Columnas: colegio y contrato, distribuido, preparado, pendiente, barra de avance, estado y la acción «Abrir».
  - Búsqueda, filtro por estado, estados vacío y de error, y botón «Reintentar».
- **Detalle**:
  - Resumen: distribuido, preparado, pendiente y estado.
  - Nota con los motivos por los que aún no está listo.
  - Tabla de modelos.
  - Sección «Registrar avance».
  - «Historial de avances», agrupado por operación.
- **Registro**:
  - Usa el modal compartido `#inventoryModal`. Cada campo está limitado a lo pendiente.
  - Los errores aparecen bajo cada campo con `setError`/`clearErrors`. La observación es opcional.
  - La revisión usa `modal.confirm()` y el resultado se informa con `showToast`.
  - Al guardar, el modal se cierra y se recargan el detalle y el historial sin salir del módulo.
- **Idempotencia en el cliente**: la clave se genera al revisar y se conserva si hay un error de red, así que reenviar no duplica el avance. Si el usuario modifica algún valor, se genera una clave nueva. Fuera de un contexto seguro (HTTP en la red local) se usa `crypto.getRandomValues`.
- **Permisos**: el panel «Registrar avance» y el botón de revisión usan `data-requires-permission="preparacion.registrar"`; sin ese permiso el panel no se muestra.
- **Enlace desde Distribución**: en «Avance por contrato», los contratos con unidades distribuidas muestran «Ver en Preparación».
- **Enlace hacia Despacho**: el detalle muestra «Ir a Despacho» cuando el contrato está listo, o «Ver despacho» si ya tiene uno.
- **Estilos**: se reutiliza la disposición de Distribución. `public/css/preparacion.css` solo contiene la regla del mensaje de confirmación.

## Archivos

- **Backend**: `src/services/preparacionService.js`, `src/controllers/preparacionController.js`, `src/routes/preparacionRouter.js`, `src/server.js`.
- **Cálculos compartidos**: `public/js/shared/preparacionCalculos.js`.
- **Frontend**: `public/js/module_compras/preparacion.js` (reglas de la interfaz y modal `abrirRegistroAvance`), usado por la pantalla unificada (`public/views/preparacion-embalaje.html`, `public/js/module_compras/preparacionEmbalaje.js`). `public/views/preparacion.html` se eliminó al unificar.
- **Distribución**:
  - `distribucionService.js`: exporta `cargarAvance`.
  - `distribucion.js`: exporta utilidades de presentación y agrega el enlace «Ver en Preparación».
- **Pruebas**: `tests/preparacion.test.js` (pool simulado, sin MySQL). `tests/pagos-backend.test.js` ahora espera 32 tablas.

## Pendiente o fuera de alcance

- Seguimiento logístico: retirado (ver `docs/SEGUIMIENTO.md`).
- Sistema de cajas.
- Bases existentes: el proyecto no usa migraciones; en desarrollo se recrean desde `database/ishume_bd_unificada.sql`.
- Si una compra se cancela después de distribuir y preparar, lo preparado puede superar lo distribuido. El detalle lo muestra como alerta y no se corrige automáticamente.
