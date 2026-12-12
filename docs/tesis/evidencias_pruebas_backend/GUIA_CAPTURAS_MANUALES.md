# Guía breve para capturas manuales

No se generaron PNG durante esta ejecución. Estas instrucciones evitan confundir evidencia simulada con persistencia real.

## Resultados automatizados

1. En VS Code abre `docs/tesis/evidencias_pruebas_backend/ejecucion_suite_completa.txt`.
2. Muestra el bloque final `tests / pass / fail / skipped` y, si la captura lo permite, el primer error del helper ausente.
3. Abre en una segunda pestaña `ejecucion_compra_mysql_aislada.txt` y muestra el resumen 8/8. La salida no contiene credenciales.
4. Usa `Win + Shift + S` y guarda capturas en esta carpeta. No recortes el nombre del archivo ni el resumen del resultado.

## Restauración verificada en MySQL Workbench

1. Conecta a la instancia local y expande `bd_ishume_prueba_validacion_20261211` (no `bd_ishume`).
2. Abre `consultas_verificacion_aislada.sql`, verifica que la primera sentencia `USE` nombre el schema de prueba y ejecuta cada consulta de solo lectura.
3. Para una captura que pruebe filas además de tablas, incluye el resultado agregado de REC-0001 o REP-0001 y el árbol de la base de prueba.
4. Como evidencia compacta alternativa, abre `verificacion_restauracion_conteos_por_tabla.txt` en VS Code, que muestra las 40 tablas, sus filas, el total 462 y 36 tablas no vacías.
5. Pulsa `Win + Shift + S`; guarda el PNG en `docs/tesis/evidencias_pruebas_backend/` y añade el nombre a `RESUMEN_EVIDENCIAS.md` antes de recrear el ZIP.

## Límites

Una captura del código o de una respuesta de mock no demuestra un rechazo HTTP real. Para ello falta una sesión/usuario de prueba y un endpoint apuntando exclusivamente a la base de validación. No captures ni compartas `.env`, datos personales, tokens o el SQL completo del respaldo.
