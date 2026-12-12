# Validación técnica final de ISHUME

**Fecha/hora:** 11/12/2026, 15:23 America/Lima  
**Rama/versión:** `main`, commit `e14292e`  
**Entorno:** Node.js v24.21.0; MariaDB 10.4.32 mediante MySQL de XAMPP; Windows PowerShell.  
**Aislamiento:** las pruebas que escriben se ejecutaron exclusivamente en `bd_ishume_prueba_validacion_20261211`, una copia nueva creada después de verificar en `information_schema` que el nombre no existía. El pool de pruebas se configuró explícitamente con `TEST_DB_*`. El `.env` de aplicación apunta a `bd_ishume`; las pruebas no utilizaron ese destino. No se operó sobre `administracion` ni PHP Contratos.

## Resumen ejecutivo

| Indicador | Resultado |
|---|---:|
| Casos de validación final completados (12 requeridos) | 5 aprobados |
| Casos completos fallidos | 0 |
| Casos completos no ejecutados | 7 |
| Suite completa `node --test` (ejecución normal) | 39 reportados: 23 aprobados, 12 fallidos, 4 omitidos |
| Compra masiva con MySQL aislado | 8 aprobados, 0 fallidos, 0 omitidos |
| Grupo pagos/recepciones/compras con MySQL desactivado | 18 reportados: 16 aprobados, 0 fallidos, 2 omitidos |

Los recuentos de las distintas invocaciones se solapan; **no deben sumarse como una única suite**. Al habilitar MySQL en `tests/compra-masiva.test.js`, las dos pruebas que se omitieron en la suite por defecto pasaron en el clon. La ejecución completa normal sigue mostrando 12 fallos: seis archivos de prueba no cargan por la dependencia ausente `integration-tests/authTestSupport.js`; los otros seis son aserciones incompatibles con el esquema/código actuales. No se ajustó el código para hacerlas pasar.

Las pruebas y conciliaciones por caso están en [MATRIZ_RESULTADOS.md](MATRIZ_RESULTADOS.md). Los registros de ejecución `.txt` son salidas guardadas de terminal/consultas; no contienen contraseñas, tokens ni filas personales.

## Alcance por caso

Consultar [MATRIZ_RESULTADOS.md](MATRIZ_RESULTADOS.md) para los 12 casos, con función, datos, resultado y estado. Resumen:

- **Aprobado:** compra repetida y adicional en escenarios cubiertos por prueba MySQL reversible; conciliación de las 47 unidades de LíderBook; reintento secuencial de despacho sin DML duplicado; restauración y conteo del respaldo; reposición e ingreso único en Kardex, a partir de datos restaurados.
- **No ejecutado completamente:** límites de recepción y distribución con persistencia MySQL; sobrepago con persistencia; permiso Consulta mediante HTTP autenticado; auditoría de evento nuevo; extremo PHP; sobrepreparación/sobreembalaje y privacidad QR por HTTP.
- Los mocks previos sí comprobaron el rechazo de sobrepago, recepción excedida, distribución excedida y middleware Consulta. Esos resultados no demuestran escritura/rollback MySQL ni una API autenticada. La suite MySQL solo ejercitó el flujo de compra.

## Conciliación de LíderBook

En la copia restaurada, la solicitud `ORDEN-MAS-LIB-001` relaciona exactamente dos órdenes: `OC-LIB-0001` (8) y `OC-LIB-0002` (39), total 47. No se mezcló la compra de LALO. `REC-0001` conserva 47 recibidas: 46 conformes y 1 con problema. `REP-0001` está enlazada a una incidencia y suma una unidad conforme. El Kardex muestra 46 entradas atribuibles a la recepción inicial y una a la reposición; no aparece duplicada la misma referencia de detalle. El desglose por lote aclara que REC-0001 distribuyó 7 a OC-LIB-0001 y 39 a OC-LIB-0002; REP-0001 aportó la unidad restante a OC-LIB-0001. El total asignado por contrato queda 8 y 39 (=47), igual a las unidades conformes originales más la reposición. Evidencia: `verificacion_conciliacion_liderbook.txt`, `verificacion_distribucion_por_lote.txt`, `verificacion_mysql_aislada_conciliacion.txt` y conteos en `verificacion_mysql_aislada_conteos_finales.txt`.

## Reintento de despacho

Se reprodujo en el clon el reintento de servicio sobre el DES-000005 ya confirmado. El mismo contenido respondió `repetida: true`; un contenido diferente respondió HTTP-equivalente 409. No se observaron INSERT/UPDATE/DELETE, ni variación del despacho o de las cinco salidas (24 unidades). La restricción única `uq_despacho_contrato` y `uq_mi_despacho_detalle` existe en el esquema. **No se probó una carrera de solicitudes simultáneas ni una primera confirmación nueva**, por lo que no se afirma concurrencia aprobada. Ver `ejecucion_despacho_reintento_aislado.txt`.

## Restauración del respaldo

Se encontró `bd_ishume_respaldo_20261211.sql` (107,759 bytes; SHA-256 `2443848f94c2aef28958f3010884cb227483c09127b0a6c5a9746e34bd8a36be`). El dump contiene 40 definiciones y 36 sentencias INSERT; no incluye directivas `USE` ni `CREATE DATABASE`. Se restauró en un esquema nuevo y aislado. La comparación resultó en 40 tablas, 462 filas totales y 36 tablas con registros. `bd_ishume_prueba_restauracion`, que ya existía, no fue sobrescrita. El archivo de respaldo no se copia al paquete por contener datos potencialmente privados.

## Dependencia y suite

`tests/colegios-compras.test.js`, `tests/contratos.test.js`, `tests/correcciones-abonos.test.js`, `tests/orden-compra-pdf.test.js`, `tests/pagos-backend.test.js` y `tests/solicitudes-cotizacion.test.js` no cargan porque importan el archivo inexistente `integration-tests/authTestSupport.js`. No se inventó ni añadió dicho helper. Seis aserciones de `tests/integracion-esquemas.test.js` fallan al esperar estructura/estados anteriores (entre otros, `descripcion` dentro de `modelos`, códigos HTTP previos y mocks de rollback). Se reportan como fallidas de la suite, no como fallos de las doce reglas de negocio solicitadas. Ver `ejecucion_suite_completa.txt`.

## Observaciones al diseño transaccional (inspección de código)

La inspección encuentra transacciones y rollback en servicios de compra, pago, recepción, distribución, reposición, preparación, embalaje y despacho. Recepción/distribución/preparación/embalaje/despacho aplican bloqueos `FOR UPDATE` en varias rutas; el esquema agrega claves únicas y foráneas. Eso informa el diseño, pero no sustituye casos de concurrencia por cada operación. La corrida MySQL ejercitó rollback en compra y la de despacho verificó solo el replay secuencial. No se ejecutaron cargas ni pruebas de latencia.

## Capturas

No se generaron capturas PNG: esta sesión no tuvo una ventana de VS Code/MySQL Workbench o un navegador de ISHUME abierto bajo una herramienta de captura. No se fabricaron imágenes. Para obtenerlas manualmente, las salidas reproducibles están en `ejecucion_suite_completa.txt`, `ejecucion_compra_mysql_aislada.txt`, `ejecucion_despacho_reintento_aislado.txt` y los archivos `verificacion_mysql_*.txt`; ábrelos en VS Code, muestra el nombre del archivo y el bloque de resultado, y usa `Win+Shift+S`. En Workbench, ejecuta las consultas de `consultas_verificacion_aislada.sql` únicamente después de seleccionar el schema de prueba.

## Integridad y cambios

No se modificó ningún registro de `bd_ishume`, `administracion`, PHP Contratos ni sistema externo. Las escrituras hechas fueron la creación/restauración de la base de prueba nueva y las pruebas de compra con rollback dentro de esa base; las pruebas de reintento de despacho fueron de solo lectura efectiva. No se modificó lógica funcional, archivos SQL principales ni configuración real, no hubo migraciones, commits ni cambios de rama. Se generaron documentos y evidencias solamente bajo `docs/tesis/`.



