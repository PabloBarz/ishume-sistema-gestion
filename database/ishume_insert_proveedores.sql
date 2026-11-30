-- Proveedores minimos para desarrollo; ejecutar despues del esquema unificado.
-- Solo se cargan razon social y estado; los demas datos quedan vacios o por defecto.
USE bd_ishume;

INSERT INTO proveedores (razon_social, estado)
SELECT 'LALO', 'Activo'
WHERE NOT EXISTS (
  SELECT 1 FROM proveedores WHERE LOWER(TRIM(razon_social)) = 'lalo'
);

INSERT INTO proveedores (razon_social, estado)
SELECT 'Joselito', 'Activo'
WHERE NOT EXISTS (
  SELECT 1 FROM proveedores WHERE LOWER(TRIM(razon_social)) = 'joselito'
);

INSERT INTO proveedores (razon_social, estado)
SELECT 'LiderBook', 'Activo'
WHERE NOT EXISTS (
  SELECT 1 FROM proveedores WHERE LOWER(TRIM(razon_social)) = 'liderbook'
);

-- BIA identifica las órdenes masivas de Bianca; no depende de un ID fijo.
INSERT INTO proveedores (razon_social, estado, prefijo_orden_masiva)
SELECT 'Bianca', 'Activo', 'BIA'
WHERE NOT EXISTS (
  SELECT 1 FROM proveedores WHERE LOWER(TRIM(razon_social)) = 'bianca'
)
AND NOT EXISTS (
  SELECT 1 FROM proveedores WHERE prefijo_orden_masiva = 'BIA'
);
