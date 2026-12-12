# 05. Requisitos funcionales y plan de pruebas

## Criterio de estado

`Implementado` indica que se identificó código; `propuesto / no ejecutado` indica que el caso debe ejecutarse en una base aislada. No se marcan pruebas como aprobadas en este documento. El repositorio incluye pruebas Node en `tests/`, pero la preparación de esta documentación fue estática: no se ejecutaron pruebas ni se conectó a MySQL.

| Código | Requisito / criterio de aceptación | Módulo | Evidencia de implementación | Caso propuesto | Verificación |
|---|---|---|---|---|---|
| RF-COM-01 | Agrupar órdenes masivas por proveedor/modelo y mantener la asignación de cantidades a colegios | Compras | `compraMasivaService.js`, `consolidacionProductos.js` | Compra de varios colegios con un modelo compartido; comparar suma de detalle y asignaciones | Implementado; prueba manual/BD pendiente |
| RF-COM-02 | Rechazar cantidad duplicada/por encima del saldo comprometido | Compras | `compraMasivaService.js`, `contratoPedidoService.js` | Repetir el pedido y probar simultaneidad en BD aislada | Implementado parcialmente; prueba concurrente pendiente |
| RF-REC-01 | Guardar varios modelos en un lote parcial; mantener fecha/código e historial separado | Recepciones | `recepcionesService.js`; tablas recepciones/detalles | Registrar llegada parcial REC y luego saldo en otro lote; comparar fechas y cantidades | Implementado; prueba integrada pendiente |
| RF-REC-02 | Aceptar modelo con cero unidades en una llegada sin crear detalle innecesario | Recepciones | `normalizarLineasRecepcion` y líneas preparadas del servicio | Envío con un modelo en cero y otro recibido; revisar detalles | Implementado en flujo; probar API/UI |
| RF-REC-03 | No aceptar cantidades recibidas superiores al saldo pendiente; clasificaciones no exceden recibido | Recepciones | `validarCantidadPendiente`; CHECK SQL | Enviar valor límite y luego límite+1; probar conforme+dañado+incorrecto | Implementado; prueba aislada pendiente |
| RF-INC-01 | Registrar incidencia y poder registrar reposición vinculada | Incidencias | `recepcionesService.js`, tablas incidencia/reposición | Daño de 1 unidad, registrar incidencia y reposición después | Implementado; revisar flujo UI y evidencia de estado |
| RF-CAJ-01 | Generar código único QR CR por caja física y consultar ficha | Recepciones/cajas | `recepcionCajasService.js`, `cajaCodigoService.js`, `cajasService.js` | Confirmar recepción con cajas, abrir QR y revisar modelo/cantidad | Implementado; prueba con etiquetas/lector pendiente |
| RF-KAR-01 | Crear exactamente una entrada por detalle confirmado conforme y no duplicar reintento | Kardex | `recepcionesService.js`, `kardexService.js`, `movimientos_inventario` | Reintentar misma clave y verificar un movimiento por detalle | Implementado; prueba BD aislada pendiente |
| RF-DIS-01 | Distribuir cantidad conforme entre colegios respetando disponibilidad y pendiente por colegio | Distribución | `distribucionService.js`, `planificarAsignaciones` | Asignar 4+4 si solo hay 7: debe rechazarse; asignar 4+3: debe aceptarse | Implementado; prueba integrada/UI pendiente |
| RF-PRE-01 | Acumular avances parciales sin superar unidades distribuidas | Preparación | `preparacionService.js`, `preparacion_detalles` | Dos avances dentro del saldo y un avance que supera saldo | Implementado; prueba aislada pendiente |
| RF-EMB-01 | Crear cajas CD que no excedan unidades preparadas; editar/anular solo en estados permitidos | Embalaje | `embalajeService.js` | Crear caso válido y excedido; editar/anular con despacho inexistente y existente | Implementado; prueba aislada pendiente |
| RF-DES-01 | Confirmar despacho una vez, con stock/preparación disponible, y registrar salida | Despacho | `despachoService.js`, `movimientos_inventario` | Confirmar cantidad válida, reintentar y validar una salida; probar stock insuficiente | Implementado; prueba integrada pendiente |
| RF-PAG-01 | Guardar abono positivo no mayor al saldo y calcular saldo restante | Pagos | `pagosService.js`, `pagoValidaciones.js` | Abono parcial; abono total; intento > saldo; revisar sumatoria | Implementado; prueba local aislada pendiente |
| RF-PAG-02 | Corregir abono con motivo y guardar historial anterior/nuevo | Pagos | `correcciones_pago_proveedor` y `pagosService.js` | Corregir importe/fecha/método con motivo y consultar auditoría | Implementado; prueba pendiente |
| RF-AUT-01 | Bloquear acceso sin sesión o permiso; mantener sesión revocable | Seguridad | `authService.js`, `authentication.js`, routers | Sin cookie 401; sin permiso 403; sesión revocada 401 | Implementado; prueba de despliegue pendiente |

## Pruebas sugeridas (sin datos reales)

1. Usar `TEST_DB_*` con una base desechable que incluya `test` o `prueba` en el nombre. `src/config/db.js` bloquea conexiones de test si no hay configuración aislada; nunca configurar el test para `DB_NAME` real.
2. Ejecutar pruebas unitarias puras primero; después pruebas de integración autorizadas en base descartable.
3. Capturar request/response anonimizadas, datos iniciales/finales de la base de pruebas y resultado de cada caso.
4. Probar recarga/reintento con la misma clave de operación y dos solicitudes concurrentes para controles de idempotencia/bloqueo.
5. Probar interfaz en escritorio y ancho móvil, sin sustituir la verificación del backend.

Archivos de prueba existentes deben inspeccionarse y ejecutarse por separado con el entorno adecuado. Algunas pruebas dependen de `integration-tests/authTestSupport.js`; no se declara aquí que toda la suite pase.
