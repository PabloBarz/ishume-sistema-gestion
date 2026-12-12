# Resumen de evidencias

| Archivo | Qué demuestra | Uso sugerido en tesis |
|---|---|---|
| `INFORME_VALIDACION_FINAL.md` | Alcance, entorno, resultados, límites y protección de datos reales. | Resumen del resultado técnico. |
| `MATRIZ_RESULTADOS.md` | Estado trazable de cada uno de los 12 casos. | Tabla 24 y sección 4.6.5. |
| `ejecucion_suite_completa.txt` | Salida de `node --test`: 23 pass, 12 fail, 4 skip. | Reproducibilidad y dependencias pendientes. |
| `ejecucion_pruebas_node_mock.txt` | Grupo focal: 18 reportados, 16 pass, 2 skip; reglas/mocks, MySQL desactivado. | Evidencia limitada de las reglas backend. |
| `ejecucion_compra_mysql_aislada.txt` | Ocho casos aprobados con MySQL aislado; incluye rollback. | Persistencia de compras y compra adicional legítima. |
| `ejecucion_compra_mysql_bloqueada_sin_consultas.txt` | Intento bloqueado antes de consultar MySQL por falta de TEST_DB_*. | Evidencia del guard de aislamiento. |
| `ejecucion_despacho_reintento_aislado.txt` | Reintento idéntico idempotente, payload distinto 409, cero DML y salidas iguales antes/después. | Prevención de doble despacho secuencial. |
| `verificacion_mysql_aislada_conteos_finales.txt` | Conteos de tablas clave y conciliación agregada del clon. | Estado de los registros restaurados. |
| `verificacion_conciliacion_liderbook.txt` | Dos órdenes: 8 y 39; recepción, incidencia y reposición. | Conciliación compras/recepciones. |
| `verificacion_distribucion_por_lote.txt` | REC: 7+39; REP: 1 adicional; totales por pedido 8 y 39. | Conciliación por lote y colegio/pedido. |
| `comparacion_respaldo_vs_restauracion.txt` | Compara tuplas INSERT con los conteos restaurados: 462/462, cero diferencias. | Demuestra registros restaurados, no solo estructura. |
| `verificacion_restauracion_conteos_por_tabla.txt` | Conteo exacto de las 40 tablas; 462 filas y 36 tablas no vacías. | Verificación detallada de la restauración. |
| `verificacion_respaldo_metadata.txt` | Tamaño, SHA-256 y metadatos del dump, sin incluir su contenido. | Trazabilidad del respaldo. |
| `restauracion_verificacion_aislada.txt` | Resumen del destino nuevo y el procedimiento de restauración. | Explicar aislamiento y recuperación. |
| `consultas_verificacion_aislada.sql` | Consultas solo lectura dirigidas a la base aislada. | Reproducir verificaciones en Workbench. |
| `REVISION_TRANSACCIONES_Y_SEGURIDAD.md` | Servicios, endpoints, transacciones, restricciones y alcance probado por flujo. | Observaciones técnicas. |
| `RESPUESTA_OBSERVACIONES_PROFESOR.md` | Estado sustentado de observaciones 25–44. | Responder reevaluación. |
| `GUIA_CAPTURAS_MANUALES.md` | Pasos para capturar resultados reales de VS Code y Workbench. | Completar anexos PNG. |

No se generaron PNG en esta sesión. No se incluyen el respaldo SQL, `.env`, contraseñas, tokens ni filas personales.
