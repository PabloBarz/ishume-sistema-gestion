# Preparación y embalaje (pantalla unificada)

Desde el 2026-12-09, Preparación y Embalaje se trabajan en **una sola pantalla**: `#/preparacion-embalaje` (menú «Operaciones → Preparación y embalaje»). El personal registra lo preparado de un contrato y, sin cambiar de módulo, lo guarda en cajas físicas CD- con su QR.

La unificación es **solo de interfaz y navegación**. El backend no cambió: mismas tablas, servicios, API, transacciones, bloqueos, idempotencia y auditoría. No hay una capa de coordinación en el servidor. Las reglas de cada módulo siguen documentadas en [PREPARACION.md](PREPARACION.md), en el encabezado de `src/services/embalajeService.js` y en `public/js/shared/embalajeCalculos.js`; Despacho, en [DESPACHO.md](DESPACHO.md).

## Regla fundamental: preparado y embalado son cantidades distintas

| Cantidad | Fuente | Regla |
|---|---|---|
| Asignada | Preparación (`cantidad_asignada`, desde Distribución) | Lo comprometido para el contrato, extras incluidas. |
| Distribuida | Preparación | Máximo que se puede preparar. |
| Preparada | Preparación (`preparacion_detalles`) | Nunca supera lo distribuido. Registrar un avance **no** embala nada. |
| Por preparar | Preparación (`cantidad_pendiente`) | Distribuida − preparada. Lo aún no distribuido se muestra aparte («sin distribuir»). |
| Embalada | Embalaje (cajas CD- **activas**) | Nunca supera lo preparado de cada modelo (lo valida `embalajeService`). |
| Preparada por embalar | Embalaje (`cantidad_pendiente`) | Preparada − embalada, por modelo. Una caja anulada deja de contar y libera sus unidades. |

Ejemplo: 14 asignadas, 8 preparadas y 6 embaladas → 6 por preparar y 2 preparadas por embalar.

Un modelo con varias líneas contractuales (versiones) se muestra en **una sola fila por `id_modelo`**, como en Embalaje. Se suman las cantidades de las líneas; lo embalado se toma tal cual de Embalaje (ya agrupado), sin duplicarlo. Lo requerido es el de la versión vigente. El registro de avances sigue siendo por línea contractual (`id_detalle_contrato`), como exige la API.

## Pantalla

- **Lista de contratos**: colegio, número de contrato, entrega y código de despacho; estado de preparación y de embalaje; avance de ambos (las dos barras sobre lo distribuido); cajas activas y anuladas. Búsqueda por colegio, contrato o código, y filtros por estado de preparación y de embalaje. Lee `GET /api/preparaciones/contratos` y `GET /api/embalajes/contratos` en paralelo y los une por `id_contrato`. Si Embalaje no responde, la lista muestra solo Preparación y un aviso.
- **Detalle `#/preparacion-embalaje?contrato=ID[&seccion=productos|cajas|historial]`**:
  - **Resumen** en dos grupos: Preparación (asignadas, preparadas, por preparar, estado y avance) y Embalaje (embaladas, preparadas por embalar, cajas activas, estado y avance).
  - **Productos del contrato**: una fila por modelo con asignado, preparado, por preparar, avance, embalado y por embalar. El botón «Registrar avance de preparación» abre el mismo modal y la misma revisión de siempre (`abrirRegistroAvance`).
  - **Cajas del contrato**: cajas nuevas (editor compartido, «Una caja por modelo pendiente», «Guardar cajas»); tarjetas de cajas activas con **QR** (modal con la imagen `/api/cajas/:codigo/qr.svg`, la consulta y la etiqueta), **Etiqueta**, **Editar**, **Duplicar** y **Anular**; «Imprimir todas las etiquetas»; y las cajas anuladas plegadas, con código, contenido y motivo.
  - **Duplicar** copia el contenido de una caja activa como **borrador** de caja nueva, sin guardar y limitado a lo que falta embalar. Se guarda como cualquier caja nueva: con un código CD- nuevo y validado por el servidor.
  - **Historial de avances de preparación**, plegado.
- Después de cada operación se recargan ambas consultas.

## Permisos (sin cambios)

- Consultar: `compras.consultar`, el mismo de antes para ambos módulos.
- Registrar avances: `preparacion.registrar`.
- Crear, editar, duplicar o anular cajas: `embalaje.gestionar`.
- Sin permiso de escritura, los controles se ocultan (`data-requires-permission` y `hasPermission`) y el backend sigue rechazando con 403. No se otorgan ni se amplían permisos.

## Compatibilidad

- `#/preparacion[?contrato=ID]` → `#/preparacion-embalaje[?contrato=ID]`.
- `#/embalaje?contrato=ID` → `#/preparacion-embalaje?contrato=ID&seccion=cajas`.
- Así siguen funcionando, sin cambios, los enlaces de Despacho («Ver en Preparación», «Abrir embalaje»), de Distribución («Ver en Preparación»), el «Volver» de la hoja de etiquetas y los marcadores guardados. `rutaPreparacionContrato` y `rutaEmbalajeContrato` no cambiaron.
- QR, consulta `#/cajas?codigo=`, etiquetas `#/cajas/etiquetas?contrato=…[&caja=…]` y Despacho no cambiaron. El embalaje incompleto sigue siendo informativo y no bloquea la confirmación del despacho.

## Archivos

- `public/views/preparacion-embalaje.html`, `public/js/module_compras/preparacionEmbalaje.js`, `public/css/preparacion-embalaje.css`.
- `public/js/shared/preparacionEmbalajeCalculos.js`: combinación pura de los datos de ambos servicios, sin reglas nuevas, y redirección de rutas anteriores.
- `public/js/module_compras/preparacion.js` y `embalaje.js`: conservan sus reglas de interfaz y exportan sus operaciones (`abrirRegistroAvance`, `createRegistroCajas`, `abrirEdicionCaja`, `abrirAnulacionCaja`, `abrirQrCaja`).
- `public/js/router.js` y `public/index.html`: una sola ruta y un solo acceso en el menú.
- Se eliminaron `public/views/preparacion.html` y `public/views/embalaje.html`.
- Pruebas: `tests/preparacion-embalaje.test.js` (base simulada, sin MySQL).
