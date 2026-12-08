# Base de datos: Compras y catalogo

El script database/ishume_bd_unificada.sql es la fuente unica de la estructura: instala 40 tablas (32 operativas, 7 de autenticacion/autorizacion y 1 de auditoria), incluidas las cajas de recepcion (CR-), las cajas de despacho (CD-) y los triggers de auditoria. No hay migraciones: en desarrollo la base se recrea desde este archivo.

El catalogo local es la fuente unica de modelos. La API externa consume modelos.id_modelo y devuelve ese mismo identificador en sus contratos. Contratos y ordenes referencian directamente modelos: no existe la tabla productos ni una equivalencia id_modelo_api.

Un proveedor puede abastecer varios diseños, pero cada diseño tiene un solo `id_proveedor` en `disenios`. Todos los modelos del diseño usan esa relación. La compra valida que modelo, diseño, categoría y proveedor estén activos y que el proveedor seleccionado sea el asignado al diseño al revisar y al confirmar.

La presentacion pertenece a modelos, no a disenios. modelos.precio es referencial (DECIMAL(10,2), no negativo), distinto del precio cotizado por proveedor.

## Kardex (movimientos_inventario)

El Kardex existe y es la unica fuente de existencias: no hay una tabla de stock ni una columna de saldo guardada. Cada fila de `movimientos_inventario` es un movimiento fisico ligado a su documento de origen:

- **Entrada**: se registra al confirmar un lote de recepcion, tanto original (`REC`) como reposicion (`REP`), en la misma transaccion que la confirmacion. Hay una entrada por linea del lote, con su `cantidad_conforme`. Las unidades dañadas o incorrectas no ingresan, y las lineas sin unidades conformes no generan movimiento. Un borrador no genera movimientos; cancelarlo tampoco.
- **Salida**: se registra al confirmar el despacho de un contrato, en la misma transaccion. Hay una salida por linea despachada (`despacho_detalles.cantidad_final`) con la fecha del despacho.

Reglas que impone el esquema:

- `chk_mi_origen_tipo`: una entrada referencia solo `id_recepcion_detalle` y una salida solo `id_despacho_detalle`.
- `uq_mi_recepcion_detalle` y `uq_mi_despacho_detalle`: cada linea de origen genera como maximo un movimiento, de modo que un reintento no lo duplica.
- `chk_mi_cantidad`: la cantidad es mayor que cero.
- Las claves foraneas son RESTRICT: no se borra el origen de un movimiento.

El saldo de un modelo se calcula como entradas menos salidas. El modelo de una entrada sale de `orden_detalles.id_modelo` y el de una salida, de `contrato_detalles.id_modelo`. El saldo es por modelo y lo comparten todos los contratos. Antes de confirmar un despacho, el backend bloquea los modelos y verifica ese saldo con la misma definicion del Kardex (`saldosPorModelo`); si no alcanza, rechaza el despacho para no dejar saldo negativo.

Distribucion, Preparacion y Embalaje no escriben en el Kardex. No existen ajustes manuales ni movimientos de reversion; un despacho confirmado no se anula. La consulta del Kardex (`/api/kardex`) es de solo lectura y requiere el permiso `kardex.consultar`.

## Instalacion

Para una instalacion nueva, usar una base vacia y configurar DB_NAME=bd_ishume. Ejecutar en este orden:

1. `database/ishume_bd_unificada.sql`: estructura completa (40 tablas y triggers de auditoria) y contadores de codigos.
2. `database/ishume_inserts_seguridad.sql`: roles, catalogo de permisos y herencia por rol.
3. `database/ishume_insert_proveedores.sql`: proveedores iniciales.
4. `database/ishume_inserts_catalogo.sql`: categorias, disenios y modelos. Conserva los IDs de modelos compartidos con PHP y requiere que categorias, disenios y modelos esten vacias.
5. `node scripts/create-admin.js`: crea el primer Administrador de forma interactiva. Necesita el rol `administrador` del paso 2.

Copiar tambien los archivos de storage/uploads/modelos/.

No ejecutar estos scripts sobre una base que ya contiene datos. El proyecto no mantiene migraciones: mientras este en desarrollo, la base se recrea desde cero; una actualizacion con datos reales requeriria un procedimiento propio, con respaldo y revision de compatibilidad.
