# Base de datos: Compras y catalogo

El script database/ishume_bd_unificada.sql instala 29 tablas: 22 operativas (10 de Compras, 3 de catalogo y 9 para procesos posteriores) y 7 de autenticacion/autorizacion.

El catalogo local es la fuente unica de modelos. La API externa consume modelos.id_modelo y devuelve ese mismo identificador en sus contratos. Contratos y ordenes referencian directamente modelos: no existe la tabla productos ni una equivalencia id_modelo_api.

Un proveedor puede abastecer varios diseños, pero cada diseño tiene un solo `id_proveedor` en `disenios`. Todos los modelos del diseño usan esa relación. La compra valida que modelo, diseño, categoría y proveedor estén activos y que el proveedor seleccionado sea el asignado al diseño al revisar y al confirmar.

La presentacion pertenece a modelos, no a disenios. modelos.precio es referencial (DECIMAL(10,2), no negativo), distinto del precio cotizado por proveedor.

No existen tablas de existencias ni Kardex en la instalacion nueva. Las cantidades de recepcion y despacho se vinculan a los pedidos. Las tablas futuras requieren sus validaciones de backend.

Para una instalacion nueva, usar una base vacia y configurar DB_NAME=bd_ishume. Ejecutar en este orden: database/ishume_bd_unificada.sql, database/ishume_insert_proveedores.sql y database/ishume_inserts_catalogo.sql. El ultimo conserva los IDs de modelos compartidos con PHP; requiere que categorias, disenios y modelos esten vacias. Copiar tambien los archivos de storage/uploads/modelos/.

Para actualizar una base que ya contiene datos, no ejecutar estos scripts de instalacion desde cero: se requiere un procedimiento de actualizacion separado, con respaldo y revision de compatibilidad.
