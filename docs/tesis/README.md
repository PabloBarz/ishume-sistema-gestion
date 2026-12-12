# Documentación técnica ISHUME para tesis

**Proyecto:** «Implementación de un sistema web para mejorar la gestión de compras, materiales y despachos en la productora audiovisual ISHUME».

Esta documentación describe el estado visible en el repositorio al **10/12/2026**. La fuente de esquema es `database/ishume_bd_unificada.sql`; la fuente de comportamiento son rutas, controladores, servicios, frontend y pruebas existentes. No sustituye la revisión del sistema PHP, del entorno productivo ni una ejecución funcional.

## Documentos

1. [Arquitectura](01_arquitectura.md)
2. [Base de datos](02_base_datos.md)
3. [API e integración](03_api_integracion.md)
4. [Reglas de negocio](04_reglas_negocio.md)
5. [Requisitos y pruebas](05_requisitos_y_pruebas.md)
6. [Seguridad y permisos](06_seguridad_y_permisos.md)
7. [Historial de desarrollo](07_historial_desarrollo.md)
8. [Evidencias pendientes](08_evidencias_pendientes.md)

## Convención de evidencia

- **Implementada y verificable:** hay ruta/función/código que implementa la conducta; no implica que se haya probado en producción.
- **Parcial:** existe una parte del flujo, pero falta evidencia o una dependencia externa.
- **No encontrada:** no se identificó implementación en este repositorio.
- El historial Git acredita commits y autores registrados, no autoría personal fuera de esos metadatos.
- Las pruebas propuestas se marcan como no ejecutadas. Los documentos no afirman resultados que no se hayan obtenido.

## Fuera del alcance de esta inspección

No se inspeccionó el repositorio PHP, el servidor remoto, el contenido privado de `.env`, ni datos reales de MySQL. No se ejecutaron operaciones de negocio, SQL, migraciones o pruebas que escriban en una base. Para cerrar esos puntos se requieren los archivos y evidencias enumerados en [08_evidencias_pendientes.md](08_evidencias_pendientes.md).
