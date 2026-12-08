# Distribución física

Distribución clasifica las unidades **conformes** de los lotes confirmados (REC y REP) hacia los
contratos planificados en cada orden de compra. Se ubica entre Recepciones y la futura Preparación.

**Flujo:** la distribución física se inicia desde un lote confirmado. En Recepciones, cada lote
confirmado ofrece la acción «Distribuir unidades», tanto en su tarjeta del historial como en su
detalle. Los borradores y los lotes cancelados no la ofrecen. La acción abre `#/distribucion/lote?recepcion=ID`.

## Fuentes de datos

| Concepto | Tabla | Regla |
|---|---|---|
| Plan | `orden_distribuciones` | Solo lectura. `cantidad_asignada` ya incluye `cantidad_extra`. |
| Conforme | `recepcion_detalles.cantidad_conforme` | Solo recepciones `estado='Confirmada'`, REC y REP. |
| Distribuido | `recepcion_asignaciones.cantidad_clasificada` | Única tabla que escribe el módulo. |
| Kardex | `movimientos_inventario` | **No se lee ni se escribe.** La salida la registrará el despacho confirmado. |

No hay cambios de esquema.

## Cálculos (`public/js/shared/distribucionCalculos.js`, compartido backend/frontend)

- Disponible del lote = conforme − Σ clasificado desde el lote.
- Pendiente del contrato = asignada − Σ clasificado hacia la distribución.
- Requerido = asignada − extra. Las extras se cuentan como las últimas unidades distribuidas.
- Máximo por operación = mín(disponible del lote, pendiente del contrato).
- Estado: `Sin asignación`, `Completa`, `Parcial`, `Por distribuir` o `Esperando recepción`.
- Porcentaje de avance = distribuido ÷ asignado (extras incluidas), truncado: solo muestra 100 %
  cuando el contrato está completo.
- Excedente del lote = disponible − Σ pendiente de los contratos del modelo. Se informa y nunca se
  asigna automáticamente.
- Avance por contrato: «conforme recibido» = distribuido + lo que aún puede clasificarse para ese
  contrato (sin exceder lo asignado). El conforme de una línea de compra se comparte entre los
  contratos de esa línea.

## API (`/api/distribuciones`)

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/ordenes?estado=` | `compras.consultar` |
| GET | `/ordenes/:ordenId` | `compras.consultar` |
| GET | `/recepciones/:recepcionId` (vista del lote; 409 si no está confirmado) | `compras.consultar` |
| POST | `/ordenes/:ordenId/asignaciones` | CSRF + `distribucion.registrar` |
| GET | `/contratos` | `compras.consultar` |
| GET | `/contratos/:contratoId` | `compras.consultar` |

Registrar la distribución exige `distribucion.registrar`, permiso propio del módulo: `compras.confirmar` (Compras) y `recepciones.registrar` no lo autorizan. Ver `docs/PERMISOS.md`.

Cuerpo del POST:

```json
{ "asignaciones": [
  { "id_recepcion_detalle": 51, "id_distribucion": 31,
    "cantidad_actual": 0, "cantidad_objetivo": 50, "observaciones": "opcional" }
] }
```

`cantidad_actual` es el total ya clasificado para ese par lote/contrato que vio el usuario y
`cantidad_objetivo` el total deseado. Se inserta la diferencia. Si todos los pares ya están en su
objetivo, la operación se considera un reintento y no se duplica. Si algún par cambió, responde 409.

## Validaciones del registro (todas en una transacción)

1. Orden existente en Aprobada, Parcialmente recibida o Recibida.
2. Lote confirmado que pertenece a la orden (`recepciones.id_orden` y `orden_detalles.id_orden`).
3. Distribución de la misma orden, la misma línea de compra y el mismo modelo que el lote, y el
   modelo de la línea coincide con el del detalle de contrato.
4. Σ clasificado del lote ≤ conformes y Σ clasificado de la distribución ≤ `cantidad_asignada`,
   sumando todas las líneas de la operación.
5. Enteros positivos, como máximo 100 líneas, sin pares repetidos y observación de hasta 255 caracteres.

## Concurrencia

Los bloqueos siguen siempre el mismo orden: `ordenes_compra` (FOR UPDATE) → `recepcion_detalles` →
`orden_distribuciones` → `recepcion_asignaciones`. Coincide con el orden de Recepciones, que también
bloquea primero la orden. El bloqueo de la orden serializa toda distribución sobre sus líneas, y las
sumas se recalculan con lecturas bloqueantes dentro de la transacción. Un deadlock o un tiempo de
espera agotado se devuelve como 409.

## Pantallas

La interfaz reutiliza el modal compartido `#inventoryModal` (`open`, `createButton`, `confirm`,
`close`), las validaciones de `utils.js` (`setError`, `clearErrors`, `showToast`) y las clases
comunes (`card-panel`, `table-custom`, `stat-card-inline`, `badge-*`, `chart-bar-*`, `btn-*`).

- **Por orden de compra:** encabezado con orden, estado, proveedor y unidades distribuidas; tres
  indicadores (disponibles en lotes, distribuidas, pendientes). La sección principal son los lotes
  confirmados (código, fecha, modelo, conformes, distribuidas, disponibles, estado) con
  «Distribuir unidades» o el estado «Distribución completada». El plan por contrato queda en una
  sección plegable y el historial en un modal («Ver historial»).
- **Distribuir unidades (modal):** se abre desde la tabla de lotes o desde Recepciones
  (`#/distribucion/lote?recepcion=ID`, que muestra la orden del lote y abre el modal). Muestra la
  ficha del lote y, por modelo, solo los contratos con pendiente (colegio, requerido, extra,
  asignado, distribuido, pendiente y cantidad). Los errores aparecen bajo cada campo y se limpian
  al corregir; el resumen se actualiza mientras se escribe y «Revisar distribución» queda
  deshabilitado si hay errores. La revisión usa `modal.confirm()`; «Volver a editar» conserva los
  valores y «Confirmar distribución» registra y recarga los saldos.
- **Avance por contrato (solo consulta, sin formularios ni escrituras):** asignado, distribuido,
  pendiente, barra de avance y estado; «Lista para Preparación» cuando todo lo asignado, extras
  incluidas, está distribuido (`distribucion_completa`). «Ver detalle» abre un modal por modelo con
  requerido, extra, asignado, conforme recibido, distribuido, pendiente y porcentaje.
- En pantallas angostas (≤ 760 px) las tablas se apilan en tarjetas con las reglas compartidas de
  Recepciones y los botones ocupan todo el ancho.

## Despliegue

`npm start` ejecuta `node src/server.js` sin recarga automática. Después de actualizar este módulo
hay que reiniciar el proceso: un servidor iniciado antes del cambio no conoce las rutas nuevas y
responde «Ruta de API no encontrada» (404).

## Fuera de alcance

Preparación, Despacho y Seguimiento. Reglas futuras:

- La preparación es progresiva y termina cuando todo lo distribuido, extras incluidas, está preparado.
- El despacho es único por contrato, posterior a la preparación completa, y su confirmación registra
  la Salida en el Kardex.

## Limitaciones

- Solo admite incrementos. Reducir o anular una clasificación requiere definir la regla de negocio.
- `recepcion_asignaciones` no guarda el usuario responsable ni una clave de operación. Dos
  operaciones idénticas enviadas a la vez desde la misma vista se tratan como una sola.
- El avance muestra la versión vigente de cada contrato y modelo, y las versiones anteriores que
  tienen compras.
