> Documento de auditoria historico. Sus recomendaciones sobre contenido_json reflejan el estado previo y ya no son la decision vigente: el esquema oficial de instalacion nueva omite ese campo y usa las tablas relacionadas; ver database/ishume_bd_unificada.sql.

# Auditoría y propuesta de rediseño de ISHUME — Fase 2

**Estado:** propuesta de revisión. No se aplicó a la base activa ni se cambió el backend.
**Criterio:** solución proporcional a una empresa pequeña en crecimiento. No se agregan servicios, capas o tablas de auditoría por moda.
**Alcance observado:** esquema `database/ishume_bd_unificada.sql` y código Node.js del repositorio. No se pudo confirmar aquí la versión exacta del servidor MariaDB ni consultar datos de producción.

## Conclusión ejecutiva

La estructura principal de Compras está razonablemente normalizada. Las tres tablas `ordenes_compra`, `orden_detalles` y `orden_distribuciones` representan cosas diferentes y deben conservarse. También conviene conservar `solicitudes_cotizacion` y `solicitud_ordenes`: el sistema crea primero pedidos internos y después permite agruparlos para documentar la solicitud al proveedor.

No recomiendo eliminar `contenido_json` todavía. En este sistema es la instantánea con la que se consulta y se vuelve a generar el PDF de una solicitud confirmada. Las tablas normalizadas son la fuente operativa, pero recuperar el PDF histórico desde el catálogo y contrato actuales podría cambiar nombres o datos visibles. Para una empresa pequeña, conservar esa instantánea es más simple que agregar almacenamiento/versionado independiente de PDFs. Sí se debe documentar el campo como “instantánea del documento generado”, no como otra fuente maestra.

La propuesta elimina columnas que no tienen uso en el código actual, separa el token técnico de compra de `observaciones`, y persiste el cliente del contrato porque la API lo proporciona. Mantiene los controles para no duplicar compras, abonos y correcciones.

## Evidencia del flujo actual

- Catálogo maestro y proveedor por diseño: [`catalogoCompraService.js`](../src/services/catalogoCompraService.js:4).
- Lectura de contratos, validación de modelos e IDs oficiales: [`contratoService.js`](../src/services/contratoService.js:30).
- Confirmación de compra, persistencia de contrato/detalles, orden, línea y distribución: [`compraMasivaService.js`](../src/services/compraMasivaService.js:140).
- Selección de órdenes internas y guardado de su agrupación: [`solicitudCotizacionService.js`](../src/services/solicitudCotizacionService.js:27) y [`confirmar()`](../src/services/solicitudCotizacionService.js:124).
- Lectura de la instantánea para lista/detalle y PDF: [`solicitudCotizacionService.js`](../src/services/solicitudCotizacionService.js:20), [`compraMasivaController.js`](../src/controllers/compraMasivaController.js:15), [`ordenCompraPdfService.js`](../src/services/ordenCompraPdfService.js:15).
- Cotización adjunta, importe, abonos y saldo: [`pagosService.js`](../src/services/pagosService.js:23) y [`archivoPagoService.js`](../src/services/archivoPagoService.js:36).
- Auditoría de correcciones: `pagosService.corregirAbono()` inserta valores anteriores/nuevos y motivo en `correcciones_pago_proveedor`.
- El esquema incluye Recepción, Incidencias, Clasificación, Preparación y Despachos, pero no se encontraron rutas/servicios Node.js operativos para estas tablas. Son estructuras futuras, no funcionalidades verificadas.

## A. Auditoría columna por columna

Claves primarias y foráneas se conservan cuando no se indica lo contrario. El impacto señalado se refiere a cambiar el esquema sin adaptar primero el código.

### Catálogo

| Tabla / columnas | Uso real, evaluación y decisión |
|---|---|
| `proveedores`: `id_proveedor` | PK referenciada por diseños, órdenes y solicitudes. **Indispensable.** |
| `razon_social`, `estado` | Nombre mostrado y usado para determinar si el proveedor puede recibir pedidos. **Indispensables.** |
| `ruc`, `telefono`, `correo`, `direccion` | No encontré uso funcional actual en Compras; datos maestros de contacto útiles para operaciones reales. **Mantener opcionales** si personal los completa; no intervienen en cálculo ni proveedor automático. |
| `especialidad` | No encontré lectura ni escritura en el código y se solapa con categoría/diseño del catálogo. **Retirar de una base nueva.** No afecta flujo actual. |
| `prefijo_orden_masiva`, `ultimo_orden_masiva` | Usados por `serieOrdenMasivaService.siguienteCodigoMasivo()` para numerar solicitudes por proveedor. **Mantener** mientras se use esa numeración; quitar exige reemplazar el generador. |
| `categorias`: `id_categoria`, `nombre_categoria`, `estado` | PK, agrupación visual/funcional y filtro de registros activos del catálogo. **Mantener.** |
| `disenios`: `id_diseno`, `id_categoria`, `id_proveedor`, `nombre_diseno`, `estado` | El diseño determina categoría y proveedor; `catalogoCompraService.validarAbastecimiento()` verifica su estado al confirmar. **Mantener todos.** Evita guardar proveedor repetido en cada modelo. |
| `modelos`: `id_modelo`, `id_diseno` | ID oficial compartido con PHP y relación al diseño. **Indispensables; nunca regenerar IDs al integrar.** |
| `imagen_path`, `nombre_modelo`, `presentacion`, `nivel_educativo`, `estado` | El catálogo y la API los muestran; Compras usa nombre y atributos al preparar/documentar pedidos; estado impide pedir modelos inactivos. **Mantener.** |
| `precio` | Precio referencial editable del catálogo; no se usa como costo de compra. **Mantener opcional** y rotular “referencial”; el costo real sigue en la cotización. |

### Contratos y Compras

| Tabla / columnas | Uso real, evaluación y decisión |
|---|---|
| `contratos_referencia`: `id_contrato` | PK local referenciada por detalles y distribuciones. **Mantener.** |
| `id_contrato_api` | ID estable para reconocer contratos PHP; restricción única evita duplicar el mismo contrato externo. **Indispensable.** |
| `origen` | El servicio actual inserta `API`; no encontré formulario de contrato manual. **Opcional**: conservar solo si realmente seguirán registrándose excepciones manuales. La propuesta lo mantiene por compatibilidad del diseño descrito. |
| `cliente_colegio`, `fecha_entrega` | Colegio y fecha se guardan al confirmar Compras; se usan para mostrar la asignación. **Mantener.** |
| `fecha_registro` | Fecha automática de creación; no se muestra, pero ayuda a saber cuándo se incorporó la referencia. **Útil**, bajo costo. |
| `observaciones` | No encontré escritura/lectura en flujo actual ni el endpoint consumido aporta un campo equivalente. **Retirar** de la propuesta. Si luego se necesita una nota real, se puede agregar con un uso definido. |
| `cliente` (propuesta) | `contratoService.obtenerPorId()` valida y recibe el cliente, pero `compraMasivaService` hoy no lo persiste. **Agregar opcional** para conservar el dato que PHP sí proporciona, sin crear tabla de clientes. |
| `contrato_detalles`: `id_detalle_contrato`, `id_contrato`, `id_modelo`, `cantidad_requerida` | Relaciona contrato con el ID oficial del catálogo y cantidad. **Mantener.** La cantidad es contratada, no calculable de otra tabla local. |
| `contrato_detalles` duplicados por contrato/modelo | No se impone unicidad por modelo porque el servicio crea una nueva línea cuando cambia la cantidad remota, preservando detalles ya distribuidos a pedidos históricos. **No agregar unicidad simple**: podría impedir esa conservación. El servicio debe tratar explícitamente la versión vigente. |
| `ordenes_compra`: `id_orden`, `codigo`, `id_proveedor`, `fecha_emision`, `estado`, `fecha_creacion` | Cabecera del pedido interno por proveedor. Se usan para buscar, listar, generar PDF y controlar cancelaciones. **Mantener.** En la propuesta el estado queda `Borrador/Enviada/Cancelada`; `Cotizada/Confirmada` describen la etapa de la solicitud posterior y no deben duplicarse en la orden interna. |
| `cotizacion_archivo`, `fecha_cotizacion`, `tipo_comprobante`, `numero_comprobante` | No encontré referencias en backend/frontend actuales. Cotización, importe y documento se manejan en `solicitudes_cotizacion`/Pagos. **Retirar de `ordenes_compra` en una base nueva.** Si un comprobante comercial se vuelve requisito, definir su dueño antes de reintroducirlo. |
| `ordenes_compra.observaciones` | El servicio la usa hoy para guardar `Compra masiva <token>` y reconocer un reintento (`compraMasivaService.js`, líneas 140 y 187). No está funcionando como nota libre. **Mantener para notas y dejar de usar como token.** |
| `clave_operacion_compra` (propuesta) | Campo técnico específico que reemplaza el uso de `observaciones`. Índice único `(clave_operacion_compra,id_proveedor)` admite varias órdenes de proveedores con el mismo intento, pero impide duplicar la orden del mismo proveedor. **Agregar** y adaptar la confirmación. |
| `orden_detalles`: `id_orden_detalle`, `id_orden`, `id_modelo`, `cantidad_pedida` | Modelos y cantidades compradas por pedido. Son la fuente de cantidades para resúmenes. **Mantener.** |
| `precio_unitario` | No encontré uso en servicios/UI; el proveedor entrega un importe total en la cotización y Pagos registra ese total. **Retirar de la propuesta actual.** Si luego requieren costear por modelo, será una decisión comercial y funcional, no un campo preventivo. |
| `orden_distribuciones`: `id_distribucion`, `id_orden_detalle`, `id_detalle_contrato`, `cantidad_asignada` | Relaciona cantidades compradas con el colegio/contrato que las necesita. Se usa en detalles, estado pendiente e historial. **Indispensable.** No equivale a clasificación física. |
| Restricción de distribución | Las FKs actuales no comprueban que el modelo de `orden_detalles` sea igual al de `contrato_detalles`, ni que la suma distribuida sea igual a lo pedido. El servicio crea las asociaciones correctas, pero una escritura directa podría ser inconsistente. **Reforzar validación transaccional en backend**; una FK adicional requeriría más columnas duplicadas. |

### Agrupación al proveedor, documentos y pagos

| Tabla / columnas | Uso real, evaluación y decisión |
|---|---|
| `solicitudes_cotizacion`: `id_solicitud`, `codigo`, `id_proveedor`, `fecha_emision`, `estado` | Identifica la solicitud consolidada del proveedor, se muestra en Órdenes guardadas/Pagos y relaciona documentos y abonos. **Mantener.** |
| `clave_operacion`, `huella` | La clave única evita duplicar una confirmación reintentada; la huella comprueba que lo revisado coincide con los pedidos vigentes. Usos en `solicitudCotizacionService.confirmar()`. **Mantener ambos por ahora**: quitar huella exige comparar solicitud existente con su lista relacional y revisar el plan actual antes de confirmar. |
| `contenido_json` | Instantánea de proveedor, fecha, pedidos, modelos, distribución y total; `obtener()` la entrega a la pantalla/PDF. **Mantener en esta propuesta** como copia documental histórica. Las tablas relacionales siguen siendo fuente de verdad para pedidos; JSON permite reconstruir el documento en el estado en que se confirmó. Eliminarlo requiere guardar el PDF final como archivo o aceptar que PDF histórico pueda variar con nombres actuales. |
| `importe_acordado` | Base de saldo y validación de abonos. **Indispensable**, no se puede calcular desde líneas si solo se registra importe global del proveedor. |
| `archivo_clave`, `archivo_nombre`, `archivo_mime` | Clave aleatoria de almacenamiento, nombre original mostrado y tipo validado. **Mantener**; el archivo físico no está dentro de MySQL. |
| `fecha_registro_documento` | Momento de registro/edición del documento. **Mantener**, útil para mostrar cuándo llegó la cotización. |
| `documento_revision` | Control de concurrencia: evita editar usando una versión antigua. **Mantener** si se conserva la edición de documentos. No constituye historial de versiones del archivo. |
| `documento_operacion`, `documento_huella` | Reintento y comprobación de que la misma clave corresponda al mismo envío. **Mantener por ahora**; antes de retirar uno, implementar la equivalencia descrita en el plan. El código actual solo guarda la operación más reciente, no un historial de todas las versiones. |
| `solicitud_ordenes`: `id_solicitud`, `id_orden` | Relación que agrupa pedidos internos sin copiar sus líneas. Un pedido solo puede pertenecer a una solicitud (`uq_so_orden`). **Mantener mientras exista la agrupación posterior.** |
| `pagos_proveedor`: `id_pago`, `id_solicitud` | Identificador y orden/s solicitada a la que pertenece el abono. **Indispensables.** |
| `fecha_pago`, `fecha_registro` | Fecha efectiva y marca de registro del sistema. **Mantener**; no significan lo mismo. |
| `monto`, `metodo_pago`, `numero_operacion` | Datos del abono. Número de operación puede ser opcional. **Mantener.** |
| `clave_operacion`, `huella` en pagos | Evitan duplicar un abono por reintento y detectar una clave reutilizada con otros datos. **Mantener ambos**, con `clave_operacion` única. |
| `correcciones_pago_proveedor`: `id_correccion`, `id_pago` | Cada corrección audita un pago sin borrar su relación. **Mantener.** |
| `monto_anterior/nuevo`, `metodo_anterior/nuevo`, `fecha_pago_anterior/nueva` | Conservan el antes/después. **Mantener** porque el servicio actual actualiza el abono y registra el cambio. |
| `motivo`, `fecha_correccion`, `responsable_identificador` | Explican la corrección, momento y responsable. **Mantener motivo/fecha**; responsable es nullable porque hoy no se obtiene identidad en ese flujo. Puede mantenerse opcional hasta contar con identidad confiable. |
| `clave_operacion`, `huella` en correcciones | Impiden repetir o reutilizar una corrección. **Mantener.** |
| `observacion_anterior`, `observacion_nueva` | El frontend y el servicio de correcciones actuales no las usan; no pertenecen al formulario de corrección. **Retirar en la propuesta** junto con su parte del CHECK. No se eliminan observaciones de otros módulos. |

### Tablas futuras de operación física

Estas columnas existen en el esquema, pero no tienen implementación Node.js encontrada. Se mantienen como borrador de relaciones; **no afirmar que Recepción/Despacho funcionen** hasta construir y probar servicios.

| Tabla | Columnas y evaluación |
|---|---|
| `recepciones` | `id_recepcion`, `id_orden`, `codigo_lote`, `fecha_recepcion`, `responsable`, `estado`, `observaciones`. Relaciona recepción con orden. Riesgo: una entrega física puede incluir varias órdenes agrupadas, pero la cabecera solo admite una `id_orden`; confirmar proceso antes del backend. `codigo_lote` único solo es apropiado si la empresa asigna identificador único por lote. |
| `recepcion_detalles` | `id_recepcion_detalle`, `id_recepcion`, `id_orden_detalle`, cantidades recibida/conforme/dañada/incorrecta, `observaciones`. Diferencia cantidades físicas; CHECK `conforme+dañada+incorrecta <= recibida` permite inspección parcial. Al cerrar debe verificarse igualdad mediante backend. Las FKs no garantizan que el detalle pertenezca a la orden de la recepción. |
| `recepcion_asignaciones` | `id_asignacion`, `id_recepcion_detalle`, `id_distribucion`, `cantidad_clasificada`, fecha y nota. Registra clasificación física distinta de la asignación documental. Se requiere validar mismo modelo y que lo clasificado no exceda lo conforme. |
| `incidencias` | `id_incidencia`, detalle de recepción, tipo, cantidad, descripción, estado, resolución y fechas. Es válida cuando haya inspección. No hay catálogo de tipos ni backend; `tipo` libre puede generar variantes de escritura. Para una empresa pequeña se puede empezar con ENUM/control de aplicación, sin crear una tabla catálogo aparte. |
| `incidencia_reposiciones` | ID, incidencia, detalle de recepción opcional, cantidad y fecha. Útil para reposiciones parciales múltiples; validar que el detalle nuevo corresponda a mismo modelo/proveedor. No hay backend. |
| `preparaciones` | ID, contrato, fecha de inicio, estado y observaciones; única por contrato. Simple y suficiente si hay un proceso de armado activo a la vez. |
| `preparacion_detalles` | ID, preparación, línea de contrato, cantidad preparada, fecha, código de caja y nota. Validar mismo contrato y límites contra cantidades clasificadas; actualmente no existe esa validación de aplicación. |
| `despachos` | ID, código, contrato, fechas, estado, responsable, observaciones; `UNIQUE(id_contrato)` limita a un despacho por contrato. Solo sirve si la entrega es completa en una sola salida; para despachos parciales se debe quitar esa unicidad. Confirmar con el proceso real antes de construirlo. |
| `despacho_detalles` | ID, despacho, detalle contractual, cantidad final. Mantener si se registran cantidades por modelo; comprobar mismo contrato, preparación y que cantidades no excedan lo disponible. |

## B. Eliminaciones y cambios propuestos

**Retirar en la base nueva:**

- `proveedores.especialidad`: no utilizada y oferta ya se determina por diseño.
- `contratos_referencia.observaciones`: sin fuente/uso demostrado.
- `ordenes_compra.cotizacion_archivo`, `fecha_cotizacion`, `tipo_comprobante`, `numero_comprobante`: no utilizados; documentos e importe están en la solicitud consolidada.
- `orden_detalles.precio_unitario`: no utilizado; el sistema registra importe acordado global.
- `correcciones_pago_proveedor.observacion_anterior`, `observacion_nueva`: no utilizadas por el flujo actual.

**Agregar:**

- `contratos_referencia.cliente` opcional: conservar el cliente que sí llega de la API PHP sin crear una entidad/tabla nueva.
- `ordenes_compra.clave_operacion_compra` opcional con índice único compuesto con proveedor: reemplaza el token guardado indebidamente en `observaciones`.

**No retirar:** `contenido_json`, importe, archivo, revisiones, claves de operación ni huellas en esta fase. Primero se necesitaría otra estrategia probada de documento histórico/idempotencia. No se propone eliminar tablas de Compras.

## C. Decisión sobre compras internas y solicitudes agrupadas

Se conservan las dos cabeceras: `ordenes_compra` se genera por proveedor al confirmar contratos; luego `solicitudCotizacionService.pendientes()` muestra pedidos todavía no agrupados y `confirmar()` asocia uno o más mediante `solicitud_ordenes`. Son dos momentos reales en el programa. Fusionar ahora haría que Pagos, PDF, selección de pendientes y seguimiento de colegio deban reescribirse a la vez. Para el tamaño de ISHUME, la separación actual es entendible si la interfaz explica “pedido interno” versus “solicitud/cotización al proveedor”.

## D. Flujos externos y datos faltantes

La API consumida por `contratoService` aporta/valida `id_contrato`, colegio, cliente, fecha de entrega, estado, promoción y productos con IDs de modelo, cantidades y proveedor. El código no persiste el cliente en `contratos_referencia`; la propuesta agrega una sola columna `cliente`. No se confirmó desde este repositorio que PHP entregue grado y sección con nombres/campos estables; no se agregan hasta verificar payload real. Node.js debe conservar ID de modelo oficial y validar proveedor por relación local, nunca por texto ni nombre aproximado.

El detalle contractual se conserva cuando cambia una cantidad: `compraMasivaService.confirmar()` inserta otra fila si no encuentra la misma combinación de contrato/modelo/cantidad. No debe sobrescribirse esa línea si ya tiene órdenes distribuidas. Un cambio del contrato PHP debe actualizar una “versión vigente” controlada, no reescribir líneas históricas con compras.

## E. Diagrama propuesto

```mermaid
erDiagram
  PROVEEDORES ||--o{ DISENIOS : ofrece
  CATEGORIAS ||--o{ DISENIOS : agrupa
  DISENIOS ||--o{ MODELOS : clasifica
  CONTRATOS_REFERENCIA ||--o{ CONTRATO_DETALLES : contiene
  MODELOS ||--o{ CONTRATO_DETALLES : contratado
  PROVEEDORES ||--o{ ORDENES_COMPRA : recibe
  ORDENES_COMPRA ||--|{ ORDEN_DETALLES : incluye
  MODELOS ||--o{ ORDEN_DETALLES : comprado
  ORDEN_DETALLES ||--o{ ORDEN_DISTRIBUCIONES : reparte
  CONTRATO_DETALLES ||--o{ ORDEN_DISTRIBUCIONES : asignacion_documental
  PROVEEDORES ||--o{ SOLICITUDES_COTIZACION : cotiza
  SOLICITUDES_COTIZACION ||--|{ SOLICITUD_ORDENES : agrupa
  ORDENES_COMPRA ||--o| SOLICITUD_ORDENES : se_incluye
  SOLICITUDES_COTIZACION ||--o{ PAGOS_PROVEEDOR : recibe_abonos
  PAGOS_PROVEEDOR ||--o{ CORRECCIONES_PAGO_PROVEEDOR : audita
  ORDENES_COMPRA ||--o{ RECEPCIONES : recibe_fisicamente
  RECEPCIONES ||--o{ RECEPCION_DETALLES : inspecciona
  RECEPCION_DETALLES ||--o{ RECEPCION_ASIGNACIONES : clasifica
  ORDEN_DISTRIBUCIONES ||--o{ RECEPCION_ASIGNACIONES : destino
  CONTRATOS_REFERENCIA ||--o| PREPARACIONES : prepara
  PREPARACIONES ||--o{ PREPARACION_DETALLES : avanza
  CONTRATOS_REFERENCIA ||--o| DESPACHOS : entrega
  DESPACHOS ||--o{ DESPACHO_DETALLES : contiene
```

No se agrega un Kardex independiente en esta propuesta: no existe implementación actual y se puede obtener un primer reporte de entradas/salidas desde recepciones y despachos confirmados. Solo crear movimientos persistentes si se requiere historial contable de movimientos o ajustes que no correspondan a esos eventos.

## F. Conteo y alcance

- Esquema actual: 29 tablas (22 operativas y 7 de autenticación/autorización, según encabezado del SQL).
- Propuesta: conserva las 29 tablas; no reduce el conteo artificialmente. Retira 9 columnas sin uso demostrado, agrega 2 y conserva las etapas físicas como estructura futura.
- Se renombra ninguna columna en esta versión para reducir cambios simultáneos.
- La corrección importante de proceso es dejar de usar `observaciones` como token y actualizar Compra para escribir/consultar `clave_operacion_compra`.
- Cambios requeridos en Node.js: `compraMasivaService.js` (idempotencia y persistencia de `cliente`), `solicitudCotizacionService.js`/`pagosService.js` solo si se decide luego cambiar JSON o claves; `catalogoCompraService.js` no requiere cambios por este diseño. Las consultas y contratos públicos deben seguir devolviendo los mismos nombres a la UI.

## G. Riesgos y plan de transición

1. Crear primero la base con el SQL de propuesta bajo el nombre `bd_ishume_propuesta`; no apunta a `bd_ishume`.
2. Confirmar versión exacta MariaDB y ejecutar el esquema solo en base vacía de pruebas. Este SQL **no se ejecutó**; sus CHECK/JSON deben verificarse en la versión instalada.
3. Antes de migrar datos, comparar `SHOW CREATE TABLE`, conteos y referencias de la base activa; no copiar IDs de catálogo a ciegas.
4. Adaptar `compraMasivaService` para guardar `cliente` y usar `clave_operacion_compra`; probar reintento con el mismo token, proveedores múltiples, reintento tras timeout y operación de otro contenido.
5. Actualizar `solicitudCotizacionService`/Pagos y generar/verificar PDFs antes de cualquier decisión futura sobre `contenido_json`.
6. Verificar que el estado de contrato cambiante no modifique una orden ya confirmada; revisar el proceso de versiones de `contrato_detalles`.
7. Probar compra agrupada, órdenes guardadas, documentos, abonos, saldo y correcciones dentro de una base de prueba aislada.
8. Implementar Recepción, Clasificación, Preparación y Despacho como fases separadas, cada una con transacciones y límites de cantidades. No declarar lista la logística solo porque las tablas existan.

No se realizó migración, prueba de ejecución del SQL, cambio a PHP ni operación Git.
