# Resultados de pruebas de validación del backend

> Este informe actualizado reemplaza el resultado preliminar que solo usaba mocks. Para resultados, aislamiento, limitaciones, suite completa y evidencias, consulta [el informe técnico final](evidencias_pruebas_backend/INFORME_VALIDACION_FINAL.md) y [la matriz de los 12 casos](evidencias_pruebas_backend/MATRIZ_RESULTADOS.md).

Versión revisada: `main` / `e14292e`. Fecha: 11/12/2026, America/Lima.

Resumen de los 12 casos de validación final: 5 aprobados, 0 fallidos completos, 7 no ejecutados completamente. El reporte separa aprobaciones de reglas simuladas de los casos ejecutados con MySQL aislado. La suite completa default informó 23 aprobados, 12 fallidos y 4 omitidos; la prueba MySQL aislada de compra informó 8 aprobados. Ver los registros en `evidencias_pruebas_backend/`.

No se alteró `bd_ishume`, PHP Contratos ni `administracion`. Se creó/restauró una base de prueba aislada y las pruebas MySQL de compra revirtieron sus transacciones.
