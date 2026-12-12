# 02. Modelo de base de datos

## Fuente y alcance

Fuente inspeccionada: `database/ishume_bd_unificada.sql`. Define **40 tablas**: 32 operativas, 7 de autenticación/autorización y 1 de auditoría (según el encabezado del propio SQL). Usa InnoDB, `utf8mb4_unicode_ci`, identificadores `INT UNSIGNED` y `CHECK`/JSON con MySQL 8.0.16+. Este documento describe el archivo; no confirma que una instalación activa tenga exactamente ese esquema.

El archivo es un esquema de creación desde cero, no una migración: su comentario indica expresamente instalar sobre una base nueva y no ejecutarlo sobre una base con datos. También crea los contadores iniciales REC/REP y CR/CD.

## Catálogo de tablas, claves y relaciones

`PK` indica clave primaria; `FK →` indica tabla y clave referenciadas. Las demás restricciones se resumen debajo.

| Grupo | Tabla | PK | Relaciones FK |
|---|---|---|---|
| Identidad | `personas` | `id_persona` | — |
| Identidad | `roles` | `id_rol` | — |
| Identidad | `usuarios` | `id_usuario` | `id_persona → personas`; `id_rol → roles` |
| Catálogo | `proveedores` | `id_proveedor` | — |
| Catálogo | `categorias` | `id_categoria` | — |
| Catálogo | `disenios` | `id_diseno` | `id_categoria → categorias`; `id_proveedor → proveedores` |
| Catálogo | `modelos` | `id_modelo` | `id_diseno → disenios` |
| Contratos | `contratos_referencia` | `id_contrato` | —; `id_contrato_api` es único nullable |
| Contratos | `contrato_detalles` | `id_detalle_contrato` | `id_contrato → contratos_referencia`; `id_modelo → modelos` |
| Compras | `ordenes_compra` | `id_orden` | `id_proveedor → proveedores` |
| Compras | `orden_detalles` | `id_orden_detalle` | `id_orden → ordenes_compra`; `id_modelo → modelos` |
| Compras | `orden_distribuciones` | `id_distribucion` | `id_orden_detalle → orden_detalles`; `id_detalle_contrato → contrato_detalles` |
| Compras | `solicitudes_cotizacion` | `id_solicitud` | `id_proveedor → proveedores` |
| Compras | `solicitud_ordenes` | compuesta (`id_solicitud`,`id_orden`) | `id_solicitud → solicitudes_cotizacion`; `id_orden → ordenes_compra`; `id_orden` además es único |
| Pagos | `pagos_proveedor` | `id_pago` | `id_solicitud → solicitudes_cotizacion` |
| Pagos | `correcciones_pago_proveedor` | `id_correccion` | `id_pago → pagos_proveedor` |
| Secuencias | `secuencias_codigo_recepcion` | `tipo` | — |
| Secuencias | `secuencias_codigo_caja` | `tipo` | — |
| Recepciones | `recepciones` | `id_recepcion` | `id_orden → ordenes_compra` nullable; `id_solicitud → solicitudes_cotizacion` nullable |
| Recepciones | `recepcion_detalles` | `id_recepcion_detalle` | `id_recepcion → recepciones`; `id_orden_detalle → orden_detalles` |
| Recepciones | `recepcion_cajas` | `id_recepcion_caja` | `id_recepcion → recepciones` |
| Recepciones | `recepcion_caja_contenidos` | `id_recepcion_caja_contenido` | `id_recepcion_caja → recepcion_cajas`; `id_recepcion_detalle → recepcion_detalles` |
| Recepciones | `recepcion_asignaciones` | `id_asignacion` | `id_recepcion_detalle → recepcion_detalles`; `id_distribucion → orden_distribuciones` |
| Incidencias | `incidencias` | `id_incidencia` | `id_recepcion_detalle → recepcion_detalles` |
| Incidencias | `incidencia_reposiciones` | `id_reposicion` | `id_incidencia → incidencias`; `id_recepcion_detalle → recepcion_detalles` nullable |
| Preparación | `preparaciones` | `id_preparacion` | `id_contrato → contratos_referencia` (único: una preparación por contrato) |
| Preparación | `preparacion_avances` | `id_avance` | `id_preparacion → preparaciones` |
| Preparación | `preparacion_detalles` | `id_preparacion_detalle` | `id_preparacion → preparaciones`; `id_avance → preparacion_avances`; `id_detalle_contrato → contrato_detalles` |
| Despacho | `despachos` | `id_despacho` | `id_contrato → contratos_referencia` (único: un despacho por contrato) |
| Despacho | `despacho_detalles` | `id_despacho_detalle` | `id_despacho → despachos`; `id_detalle_contrato → contrato_detalles` |
| Despacho | `despacho_seguimientos` | `id_seguimiento` | `id_despacho → despachos`; `id_usuario → usuarios` |
| Despacho | `despacho_evidencias` | `id_evidencia` | `id_seguimiento → despacho_seguimientos`; `id_usuario → usuarios` |
| Embalaje | `despacho_cajas` | `id_despacho_caja` | `id_contrato → contratos_referencia` |
| Embalaje | `despacho_caja_contenidos` | `id_despacho_caja_contenido` | `id_despacho_caja → despacho_cajas`; `id_modelo → modelos` |
| Kardex | `movimientos_inventario` | `id_movimiento` | `id_recepcion_detalle → recepcion_detalles` nullable; `id_despacho_detalle → despacho_detalles` nullable |
| Autorización | `permisos` | `id_permiso` | — |
| Autorización | `rol_permisos` | compuesta (`id_rol`,`id_permiso`) | `id_rol → roles`; `id_permiso → permisos` |
| Autorización | `usuario_permisos` | compuesta (`id_usuario`,`id_permiso`) | `id_usuario → usuarios`; `id_permiso → permisos` |
| Autorización | `sesiones_usuario` | `id_sesion` | `id_usuario → usuarios` |
| Auditoría | `auditoria_eventos` | `id_evento` | `id_usuario → usuarios` nullable; `id_sesion → sesiones_usuario` nullable |

Las tablas operativas suman 32; las de identidad/autorización son `personas`, `roles`, `usuarios`, `permisos`, `rol_permisos`, `usuario_permisos`, `sesiones_usuario`; auditoría es `auditoria_eventos`.

## Relaciones y cardinalidades principales

- Proveedor 1:N diseños, órdenes y solicitudes de cotización. Categoría 1:N diseños; diseño 1:N modelos.
- Contrato local 1:N detalles contractuales; cada detalle identifica un modelo y la cantidad solicitada.
- Orden 1:N detalles. Cada detalle de orden puede vincularse a varias asignaciones documentales; cada asignación apunta a una línea contractual.
- Solicitud de cotización 1:N órdenes mediante `solicitud_ordenes`; la restricción `UNIQUE(id_orden)` hace que una orden pertenezca como máximo a una solicitud. Una solicitud consolida una compra/proveedor.
- Solicitud 1:N pagos; pago 1:N correcciones.
- Recepción tiene exactamente un origen: orden o solicitud, aplicado por `CHECK ck_recepcion_un_origen`. Recepción 1:N detalles y cajas; caja N:M líneas recibidas por `recepcion_caja_contenidos`.
- Detalle de recepción 1:N incidencias y, según las filas, asignaciones a líneas contractuales; incidencia 1:N reposiciones.
- Contrato 1:0..1 preparación y 1:0..1 despacho. Preparación acumula avances y detalles por línea de contrato.
- Despacho 1:N detalles, seguimientos y evidencias. Contrato 1:N cajas CD; cada caja tiene contenido por modelo.
- Cada movimiento Kardex tiene exactamente un origen: una línea de recepción (Entrada) o un detalle de despacho (Salida), aplicado por `CHECK chk_mi_origen_tipo`; las restricciones `UNIQUE` impiden más de un movimiento por detalle fuente.

## Restricciones relevantes

- Cantidades económicas positivas/no negativas y límites básicos mediante `CHECK` (por ejemplo, cantidades pedidas > 0 y pagos > 0).
- `recepciones` no admite tener a la vez `id_orden` e `id_solicitud` ni dejar ambos vacíos.
- En detalle de recepción, cantidades conforme/dañada/incorrecta no superan la recibida.
- Una línea de compra está consolidada por modelo (`UNIQUE(id_orden,id_modelo)`). Una distribución por par de línea de orden y línea contractual es única.
- Incidencia y reposición exigen cantidades positivas. La regla de suma entre lotes, asignaciones y existencias se valida además en servicios/backend, no solo por FK.
- `auditoria_eventos` tiene triggers que rechazan `UPDATE` y `DELETE`; el SQL aclara que `TRUNCATE`/`DROP` no disparan esos triggers.

## Diagramas ER parciales

### Compras y pagos

```mermaid
erDiagram
  PROVEEDORES ||--o{ DISENIOS : abastece
  CATEGORIAS ||--o{ DISENIOS : clasifica
  DISENIOS ||--o{ MODELOS : contiene
  PROVEEDORES ||--o{ ORDENES_COMPRA : recibe
  ORDENES_COMPRA ||--|{ ORDEN_DETALLES : incluye
  MODELOS ||--o{ ORDEN_DETALLES : producto
  ORDEN_DETALLES ||--o{ ORDEN_DISTRIBUCIONES : asigna
  CONTRATOS_REFERENCIA ||--o{ CONTRATO_DETALLES : contiene
  MODELOS ||--o{ CONTRATO_DETALLES : solicita
  CONTRATO_DETALLES ||--o{ ORDEN_DISTRIBUCIONES : vincula
  PROVEEDORES ||--o{ SOLICITUDES_COTIZACION : cotiza
  SOLICITUDES_COTIZACION ||--o{ SOLICITUD_ORDENES : consolida
  ORDENES_COMPRA ||--o| SOLICITUD_ORDENES : pertenece
  SOLICITUDES_COTIZACION ||--o{ PAGOS_PROVEEDOR : recibe
  PAGOS_PROVEEDOR ||--o{ CORRECCIONES_PAGO_PROVEEDOR : corrige
```

### Recepción, incidencias y distribución

```mermaid
erDiagram
  ORDENES_COMPRA ||--o{ RECEPCIONES : origina
  SOLICITUDES_COTIZACION ||--o{ RECEPCIONES : origina
  RECEPCIONES ||--o{ RECEPCION_DETALLES : registra
  ORDEN_DETALLES ||--o{ RECEPCION_DETALLES : referencia
  RECEPCIONES ||--o{ RECEPCION_CAJAS : contiene
  RECEPCION_CAJAS ||--o{ RECEPCION_CAJA_CONTENIDOS : incluye
  RECEPCION_DETALLES ||--o{ RECEPCION_CAJA_CONTENIDOS : identifica
  RECEPCION_DETALLES ||--o{ INCIDENCIAS : reporta
  INCIDENCIAS ||--o{ INCIDENCIA_REPOSICIONES : repone
  RECEPCION_DETALLES ||--o{ INCIDENCIA_REPOSICIONES : recibe
  RECEPCION_DETALLES ||--o{ RECEPCION_ASIGNACIONES : clasifica
  ORDEN_DISTRIBUCIONES ||--o{ RECEPCION_ASIGNACIONES : atribuye
```

### Inventario, preparación y despacho

```mermaid
erDiagram
  CONTRATOS_REFERENCIA ||--o| PREPARACIONES : prepara
  PREPARACIONES ||--o{ PREPARACION_AVANCES : registra
  PREPARACIONES ||--o{ PREPARACION_DETALLES : contiene
  PREPARACION_AVANCES ||--o{ PREPARACION_DETALLES : agrupa
  CONTRATO_DETALLES ||--o{ PREPARACION_DETALLES : linea
  CONTRATOS_REFERENCIA ||--o| DESPACHOS : despacha
  DESPACHOS ||--o{ DESPACHO_DETALLES : contiene
  CONTRATO_DETALLES ||--o{ DESPACHO_DETALLES : linea
  DESPACHOS ||--o{ DESPACHO_SEGUIMIENTOS : sigue
  DESPACHO_SEGUIMIENTOS ||--o{ DESPACHO_EVIDENCIAS : evidencia
  CONTRATOS_REFERENCIA ||--o{ DESPACHO_CAJAS : embala
  DESPACHO_CAJAS ||--o{ DESPACHO_CAJA_CONTENIDOS : contiene
  MODELOS ||--o{ DESPACHO_CAJA_CONTENIDOS : producto
  RECEPCION_DETALLES ||--o| MOVIMIENTOS_INVENTARIO : entrada
  DESPACHO_DETALLES ||--o| MOVIMIENTOS_INVENTARIO : salida
```

## Tablas asociadas a procesos

- Compras: proveedores, catálogo, contratos, órdenes, líneas, distribuciones documentales, solicitudes/órdenes.
- Recepción: recepciones, detalles, cajas CR y contenidos, incidencias/reposiciones y asignaciones.
- Pagos: solicitudes, pagos y correcciones.
- Distribución: recepcion_asignaciones y orden_distribuciones, enlazadas por líneas de orden y contrato.
- Preparación/embalaje: preparaciones, avances/detalles y cajas CD/contenido.
- Despacho/Kardex: despachos/detalles, seguimientos/evidencias y movimientos_inventario.
- Acceso/auditoría: personas, usuarios, roles/permisos, sesiones y auditoria_eventos.
