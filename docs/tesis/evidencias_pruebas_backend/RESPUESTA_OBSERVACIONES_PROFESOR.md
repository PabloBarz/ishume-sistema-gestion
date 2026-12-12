# Respuesta a las observaciones del profesor

Fecha: 11/12/2026. Evidencia detallada y estados por caso en `MATRIZ_RESULTADOS.md`.

| N.º | Solicitud | Comprobación/evidencia | Estado | Pendiente |
|---:|---|---|---|---|
| 25 | Transacciones, rollback, concurrencia y duplicados | El test MySQL de compras revierte y compara conteos; existe prueba de concurrencia con mocks. | PARCIALMENTE RESUELTA | Ejecutar concurrencia real aislada en pagos, recepciones, distribución, preparación, embalaje y despacho. |
| 26 | Integridad ante fallos y operaciones simultáneas | Rollback comprobado para compra; diseño transaccional inspeccionado en servicios. | PARCIALMENTE RESUELTA | Fallos forzados y concurrencia por cada flujo crítico. |
| 27 | Conciliación de compra y recepción | OC-LIB-0001 (8: REC 7 + REP 1) + OC-LIB-0002 (39: REC 39) = 47; REC-0001 recibió 47, 46 conformes y 1 con problema. | RESUELTA | Ninguno para esta conciliación del respaldo. |
| 28 | Cantidades relacionadas entre recepción y pedidos originales | Orden masiva enlaza exactamente las dos órdenes y la distribución conserva 8/39. | RESUELTA | Ninguno para los datos restaurados comprobados. |
| 29 | Reposición y ausencia de doble ingreso | REP-0001 enlazada a incidencia; una unidad conforme y una entrada de Kardex. | RESUELTA | Ninguno para los registros comprobados; no se generó una reposición nueva. |
| 30 | Límites de preparación y embalaje | El código declara validaciones; no se ejecutó intento de exceso en DB de prueba. | PENDIENTE | Caso MySQL aislado con estado antes/después y QR/caja. |
| 31 | Doble despacho | Reintento DES-000005 en clon devuelve `repetida:true`; payload distinto 409; sin DML ni cambio de cinco salidas. | PARCIALMENTE RESUELTA | Carrera simultánea de dos confirmaciones y primera confirmación nueva con rollback. |
| 32 | Compras duplicadas y adicionales válidas | Suite MySQL permite adicional/cantidad nueva y evita reintento de mismo token; rollback comprobado. | PARCIALMENTE RESUELTA | Repetición concurrente del mismo token en MySQL (la concurrencia vista en test es simulada). |
| 33 | Sobrepago | Servicio con mock rechazó S/ 4,000 frente a S/ 3,000 y no insertó en el mock. | PARCIALMENTE RESUELTA | Probar el rechazo/rollback en el endpoint y clon, verificando saldo y conteo de pagos. |
| 34 | Límites de recepción/distribución | Reglas puras/mock rechazaron 12/11 y 8/7; no se comprobó persistencia/rollback en clon. | PARCIALMENTE RESUELTA | Casos MySQL aislados que demuestren ausencia de cambios en recepción, asignaciones y Kardex. |
| 35 | Dependencias faltantes | Se confirmó que falta `integration-tests/authTestSupport.js`; seis archivos no cargan. | PARCIALMENTE RESUELTA | Recuperar helper legítimo del repositorio/versionado, sin inventar uno. |
| 36 | Pruebas de integración MySQL | Ocho pruebas de `compra-masiva.test.js` pasaron en el clon; módulos críticos restantes no tienen ejecución equivalente. | PARCIALMENTE RESUELTA | Preparar pruebas aisladas de pagos, recepción, distribución, preparación y despacho concurrente. |
| 37 | Informe reproducible | Informe, matriz y logs guardados en la carpeta de evidencia. | RESUELTA | Añadir PNG manuales si la institución los exige. |
| 38 | Resultados generales de tests | Suite completa: 23 pass, 12 fallos, 4 skip; quedan documentados y no ocultados. | PARCIALMENTE RESUELTA | Arreglar dependencia y actualizar aserciones obsoletas en una tarea posterior. |
| 39 | Permisos y seguridad de backend | Middleware de permiso produjo 403 en prueba aislada; ruta Pagos exige `pagos.registrar_abono`. | PARCIALMENTE RESUELTA | Petición HTTP autenticada con usuario Consulta en DB de prueba. |
| 40 | Auditoría | Existen 28 eventos en snapshot y mecanismos de auditoría transaccional/denegación en código. | PARCIALMENTE RESUELTA | Generar operación y rechazo en clon y verificar actor, hora, acción, entidad y resultado. |
| 41 | Privacidad de QR | Rutas `GET /cajas/:codigo` y `/qr.svg` exigen autenticación y `compras.consultar`; inspección de código. | PARCIALMENTE RESUELTA | HTTP con sesión autorizada y no autorizada, incluyendo contrato ajeno y código inválido. |
| 43 | Restauración del respaldo | Dump restaurado a schema nuevo: 40 tablas, 462 filas, 36 no vacías, comparado contra dump. | RESUELTA | Ninguno para este respaldo. |
| 44 | Carga, tiempos y recuperación | No se realizó carga ni medición de latencia. | PENDIENTE | Definir carga representativa y medir respuesta/recuperación en entorno aislado. |

Los estados “resuelta” están limitados a la evidencia citada; no implican pruebas de escenarios que la tabla identifica como pendientes.

