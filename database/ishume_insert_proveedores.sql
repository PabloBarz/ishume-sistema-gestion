-- Proveedores minimos para desarrollo. Paso 3 de la instalacion: despues de ishume_bd_unificada.sql
-- e ishume_inserts_seguridad.sql, y antes de ishume_inserts_catalogo.sql (que resuelve proveedores por nombre).
-- Solo se cargan razon social y estado; los demas datos quedan vacios o por defecto.
USE bd_ishume;

INSERT INTO proveedores (razon_social, estado)
SELECT 'LALO', 'Activo'
WHERE NOT EXISTS (
  SELECT 1 FROM proveedores WHERE LOWER(TRIM(razon_social)) = 'lalo'
);

INSERT INTO proveedores (razon_social, estado)
SELECT 'JOSELITO', 'Activo'
WHERE NOT EXISTS (
  SELECT 1 FROM proveedores WHERE LOWER(TRIM(razon_social)) = 'joselito'
);

INSERT INTO proveedores (razon_social, estado)
SELECT 'LIDERBOOK', 'Activo'
WHERE NOT EXISTS (
  SELECT 1 FROM proveedores WHERE LOWER(TRIM(razon_social)) = 'liderbook'
);

-- BIA identifica las órdenes masivas de Bianca; no depende de un ID fijo.
INSERT INTO proveedores (razon_social, estado, prefijo_orden_masiva)
SELECT 'BIANCA', 'Activo', 'BIA'
WHERE NOT EXISTS (
  SELECT 1 FROM proveedores WHERE LOWER(TRIM(razon_social)) = 'bianca'
)
AND NOT EXISTS (
  SELECT 1 FROM proveedores WHERE prefijo_orden_masiva = 'BIA'
);
