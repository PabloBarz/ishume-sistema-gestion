# Catalogo de modelos para compras bajo pedido

La estructura es Categoría -> Diseño -> Modelo. Cada modelo contiene nombre (hasta 60 caracteres), presentación opcional (hasta 255 caracteres), nivel educativo, diseño, estado y precio referencial en soles. La presentación permite distinguir orientación, formato y variantes del mismo nombre. El precio admite de 0 a 99999999.99 y hasta dos decimales; puede quedar pendiente (`NULL`) hasta contar con un precio confirmado. Los únicos niveles oficiales son `PRONOEI - Inicial` y `Primaria - Superior`.

Se retiro InventarioProducto: el catalogo no tiene CRUD de productos locales, SKU, stock, disponibilidad ni alertas de existencias. Las existencias se consultan en el Kardex (ver docs/BASE-COMUN-COMPRAS-INVENTARIO.md). El precio se muestra y edita desde Modelos. La ruta existente #/inventario se conserva para los enlaces guardados, con el nombre visible Catalogo.

Los estados de categorias, disenos y modelos siguen controlando la disponibilidad del catalogo. Un modelo puede desactivarse sin consultar productos o existencias. Su activacion requiere diseno y categoria activos.

El precio referencial de modelos no reemplaza el total acordado con el proveedor, que se guarda en solicitudes_cotizacion.importe_acordado.

Cada diseño pertenece a un único proveedor mediante `disenios.id_proveedor`; un proveedor puede abastecer varios diseños. Los modelos heredan el proveedor de su diseño. Solo se asignan proveedores activos al crear o cambiar la relación; una relación histórica a un proveedor desactivado puede conservarse al editar otros datos, pero no permite comprar mientras permanezca inactivo.

Recepciones, clasificacion por colegio, preparacion y despachos son cantidades vinculadas a pedidos. Solo dos operaciones generan movimientos en el Kardex (`movimientos_inventario`): confirmar una recepcion genera entradas por las unidades conformes, y confirmar un despacho genera salidas. La clasificacion por colegio y la preparacion no lo modifican.

## Desarrollo

El esquema para instalaciones nuevas es database/ishume_bd_unificada.sql, fuente unica de la estructura; no hay migraciones. No se debe ejecutar el esquema desde cero sobre una base con datos.

Para una instalacion nueva, configurar DB_NAME=bd_ishume y ejecutar en este orden:

1. `database/ishume_bd_unificada.sql`: estructura completa (40 tablas y triggers de auditoria) y contadores de codigos.
2. `database/ishume_inserts_seguridad.sql`: roles, catalogo de permisos y herencia por rol.
3. `database/ishume_insert_proveedores.sql`: proveedores iniciales.
4. `database/ishume_inserts_catalogo.sql`: categorias, disenios y modelos. Conserva los IDs de modelos compartidos con PHP y requiere que categorias, disenios y modelos esten vacias.
5. `node scripts/create-admin.js`: crea el primer Administrador de forma interactiva. Necesita el rol `administrador` del paso 2.

El catalogo carga 89 modelos del catalogo base conservando los IDs 1 a 91, excepto 19 y 21 retirados por duplicidad, mas los modelos agregados despues desde la aplicacion. Copiar los archivos de imagen desde storage/uploads/modelos/.

El reinicio elimina los registros anteriores. Las compras, ordenes y pagos se crean desde la aplicacion. No se ejecuta ningun reinicio automaticamente desde el proyecto.

## Imagenes de modelos

Las imagenes principales se administran desde el CRUD de Modelos y se almacenan como archivos en `storage/uploads/modelos/`, fuera de `public/`; la base solo conserva `modelos.imagen_path` (ruta relativa `/uploads/modelos/<archivo>`). El endpoint HTTP publico es `/uploads/modelos/` y el catalogo devuelve `imagen_path` e `imagen_url`; si el modelo no tiene foto, ambos valores son `null`. El usuario puede agregar o reemplazar la imagen desde la edicion del mismo modelo, sin crear otro registro. Desactivar un modelo no elimina su imagen.

Configura `PUBLIC_BASE_URL` con la IP LAN o el dominio accesible de esta instancia de Express, por ejemplo `http://192.168.1.20:3000`. No uses `localhost` cuando PHP o los usuarios estén en otra computadora. No se modifican las rutas relativas guardadas en MySQL. El puerto debe coincidir con `PORT`, y el firewall debe permitir HTTP al servidor Express.

El directorio `storage/uploads/modelos/` debe persistir entre reinicios y actualizaciones/deploys; excluye el contenido de uploads de Git y respalda este almacenamiento junto con la base de datos. No lo borres durante una actualización de la aplicación.
