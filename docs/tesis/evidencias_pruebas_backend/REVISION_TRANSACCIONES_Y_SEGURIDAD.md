# Revisión de transacciones, concurrencia y seguridad

Inspección estática de los servicios y rutas en `main` (`e14292e`). La existencia de transacciones no se presenta como prueba ejecutada de concurrencia.

| Operación | Servicio/función y endpoint | Control encontrado | Qué se ejecutó |
|---|---|---|---|
| Compra masiva | `src/services/compraMasivaService.js`, `confirmar`; `POST /api/compras-masivas/confirmar` | `GET_LOCK('ishume_compra_masiva')` antes de verificar el marcador idempotente, transacción InnoDB, bloqueo de proveedor/referencias, commit/rollback; reintento con el token devuelve órdenes existentes. | Prueba MySQL aislada de idempotencia/adicional/rollback; concurrencia con mocks, no con conexiones MySQL paralelas. |
| Pagos | `src/services/pagosService.js`, `abonar`; `POST /api/pagos/ordenes/:id/abonos` | Transacción, cabecera bloqueada, saldo recalculado dentro de la transacción, clave de operación única, rollback ante error. Router exige autenticación, CSRF y `pagos.registrar_abono`. | Rechazo de sobrepago y 403 solo en mock/middleware; no HTTP ni persistencia MySQL. |
| Recepción/reposición | `src/services/recepcionesService.js`, `registrar`, `registrarOrden`, `confirmarBorrador*`; `POST /api/recepciones/solicitudes/:solicitudId` y `/ordenes/:ordenId` | Transacción, bloqueo de orden/solicitud, líneas y saldos pendientes con `FOR UPDATE`; clave única de operación; commit/rollback. | Regla pura simulada y conciliación histórica; no escenario de escritura excedida en clon. |
| Distribución | `src/services/distribucionService.js`, `registrarAsignaciones`; `POST /api/distribuciones/solicitudes/:solicitudId/asignaciones` y `/ordenes/:ordenId/asignaciones` | Transacción; bloqueo de órdenes, lotes, distribuciones y asignaciones; planificación contra conformes y saldo ya asignado; rollback. | Planificador con mock rechaza 8/7; no persistencia/concurrencia MySQL para el límite. |
| Preparación | `src/services/preparacionService.js`, `registrarAvance`; `POST /api/preparacion/contratos/:contratoId/avances` | Transacción; bloqueo contrato, preparación y detalles; clave idempotente; topes por cantidad distribuida; rollback. No toca Kardex. | Inspección de código, sin intento excedido MySQL. |
| Embalaje | `src/services/embalajeService.js`, `crearCajas`, `editarCaja`, `anularCaja`; `POST /api/embalaje/contratos/:contratoId/cajas` y PUT/PATCH por código | Transacción; bloqueo de contrato/cajas/despacho; idempotencia por clave y contenido; suma no supera preparado; rollback. | Inspección de código; no exceso/concurrencia MySQL. |
| Despacho | `src/services/despachoService.js`, `confirmar`; `POST /api/despachos/contratos/:contratoId/confirmar` | Bloquea contrato, preparación, despacho y modelos; transacción; un despacho por contrato y salida única por detalle; reintento idéntico idempotente; conflicto 409 si difiere; rollback. | Replay secuencial ejecutado en clon: misma petición repetida, distinta 409; cero DML y mismas 5 salidas. No carrera simultánea. |

## Restricciones de esquema relevantes

En `database/ishume_bd_unificada.sql`: `uq_despacho_contrato`, `uq_dd_linea`, `uq_mi_despacho_detalle`, `uq_mi_recepcion_detalle`, claves únicas de claves de operación y claves foráneas de origen. Las restricciones no sustituyen la validación de saldo en el backend; MariaDB 10.4 además tiene diferencias de aplicación de CHECK según versión/configuración, por lo que la lógica de servicio sigue siendo determinante.

## Autorización, auditoría y QR

`src/routes/pagosRouter.js` envuelve el registro de abono con autenticación, protección CSRF y `pagos.registrar_abono`. `src/routes/cajasRouter.js` protege `GET /api/cajas/:codigo` y `/qr.svg` con autenticación y `compras.consultar`. El cuerpo de error de caja inválida es uniforme (404) según `cajasService`. `src/middleware/auditoria.js` distingue registros transaccionales y registro de respuesta; los rechazos de autorización usan la función de auditoría de acceso denegado. Estas observaciones son de código; no se verificó privacidad mediante HTTP.

## Integración PHP

`src/services/contratoService.js` consulta el URL de `CONTRATOS_API_URL` con `fetch`; listado usa `estado_trabajo` o `listado`, detalle usa `id`, dirección usa `id`; el timeout por defecto es 10 segundos y la dirección 4. Comprueba tipo HTTP, JSON, ID devuelto, estado, producto/modelo/cantidad/proveedor y consistencia del proveedor local. Traduce timeout a 504 y respuestas inválidas/no disponibles a 502. No se inspeccionó el código PHP ni la ACL y no se hizo petición externa en esta validación.
