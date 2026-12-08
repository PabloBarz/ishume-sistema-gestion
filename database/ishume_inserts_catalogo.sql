-- ISHUME | Catalogo oficial para instalacion nueva.
-- Paso 4 de la instalacion: despues de ishume_bd_unificada.sql, ishume_inserts_seguridad.sql
-- e ishume_insert_proveedores.sql; luego crear el primer Administrador con scripts/create-admin.js.
-- Usar unicamente con categorias, disenios y modelos vacios.
-- Conserva los IDs locales id_modelo usados por la integracion PHP.
-- Los IDs 19 y 21 son huecos deliberados: modelos duplicados sin contratos ni ordenes asociados.
-- Las rutas de imagen requieren los archivos en storage/uploads/modelos/.
-- Los precios se copian del catalogo local; NULL significa pendiente.
USE bd_ishume;
SET NAMES utf8mb4;

START TRANSACTION;
-- 1. Categorías
INSERT INTO categorias (id_categoria, nombre_categoria, estado) VALUES
  (1, _utf8mb4'CUADROS', 1),
  (2, _utf8mb4'ANUARIOS', 1);

-- 2. Diseños, conservando su ID y resolviendo proveedor por nombre.
INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 1, c.id_categoria, p.id_proveedor, _utf8mb4'BIO GLOSS', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 2, c.id_categoria, p.id_proveedor, _utf8mb4'BIO ACANALADOS', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 3, c.id_categoria, p.id_proveedor, _utf8mb4'ENCAJONADO D LUJO', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 4, c.id_categoria, p.id_proveedor, _utf8mb4'SUPER BIO MADERA', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 5, c.id_categoria, p.id_proveedor, _utf8mb4'ACANALADOS', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 6, c.id_categoria, p.id_proveedor, _utf8mb4'ENCAJONADO REFLEX', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 7, c.id_categoria, p.id_proveedor, _utf8mb4'BIO MADERA', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 8, c.id_categoria, p.id_proveedor, _utf8mb4'ELEGANCIA', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 9, c.id_categoria, p.id_proveedor, _utf8mb4'BRILLANTE', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 10, c.id_categoria, p.id_proveedor, _utf8mb4'SUPER BIO MADERA 3D', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 11, c.id_categoria, p.id_proveedor, _utf8mb4'BIOMADERA 33 X 45', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 12, c.id_categoria, p.id_proveedor, _utf8mb4'REFLEX', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
WHERE c.id_categoria = 1;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 13, c.id_categoria, p.id_proveedor, _utf8mb4'SECRET', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
WHERE c.id_categoria = 2;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 14, c.id_categoria, p.id_proveedor, _utf8mb4'PREMIUM', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
WHERE c.id_categoria = 2;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 15, c.id_categoria, p.id_proveedor, _utf8mb4'HOLOGRAFIADO', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
WHERE c.id_categoria = 2;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 18, c.id_categoria, p.id_proveedor, _utf8mb4'BOOK', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
WHERE c.id_categoria = 2;

INSERT INTO disenios (id_diseno, id_categoria, id_proveedor, nombre_diseno, estado)
SELECT 20, c.id_categoria, p.id_proveedor, _utf8mb4'RESINADO', 1
FROM categorias c JOIN proveedores p ON LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'BIANCA'))
WHERE c.id_categoria = 1;

-- 3. Modelos. Se conserva cada id_modelo del catálogo vigente; 19 y 21 quedan como huecos deliberados.

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 1, d.id_diseno, _utf8mb4'AVENGERS', NULL, _utf8mb4'PRONOEI - Inicial', 57, _utf8mb4'/uploads/modelos/627a76d9-bf06-4f6f-be53-09a8b873a89f.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 1 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 1);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 2, d.id_diseno, _utf8mb4'AVENGERS', NULL, _utf8mb4'PRONOEI - Inicial', 64, _utf8mb4'/uploads/modelos/93107c48-87a6-4da7-8178-8cdd483187b8.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 3 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 2);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 3, d.id_diseno, _utf8mb4'UNICORNIO', NULL, _utf8mb4'PRONOEI - Inicial', 71, _utf8mb4'/uploads/modelos/7f65d735-1390-4f0a-a131-6eccc3934d2c.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 1 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 3);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 4, d.id_diseno, _utf8mb4'UNICORNIO HORIZONTAL', NULL, _utf8mb4'PRONOEI - Inicial', 78, _utf8mb4'/uploads/modelos/2b1871fd-5e72-4d4b-8d25-1cb5aa8c4e52.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 4);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 5, d.id_diseno, _utf8mb4'UNICORNIO VERTICAL', NULL, _utf8mb4'PRONOEI - Inicial', 80, _utf8mb4'/uploads/modelos/083c80ad-db29-4e9a-939d-4f0ab37f6531.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 5);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 6, d.id_diseno, _utf8mb4'ROBLOX HEROES', NULL, _utf8mb4'PRONOEI - Inicial', 85, _utf8mb4'/uploads/modelos/76263161-d451-4e8a-821d-9cd04345f5b3.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 2 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 6);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 7, d.id_diseno, _utf8mb4'ROBLOX HEROES', NULL, _utf8mb4'PRONOEI - Inicial', 51, _utf8mb4'/uploads/modelos/e5170b35-eb54-4e8c-ad4d-9915786aa6b5.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 7);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 8, d.id_diseno, _utf8mb4'GUERRERAS K – POP', NULL, _utf8mb4'PRONOEI - Inicial', 58, _utf8mb4'/uploads/modelos/e87438e8-21c0-467f-9a77-166949e39506.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 2 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 8);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 9, d.id_diseno, _utf8mb4'GUERRERAS K – POP', NULL, _utf8mb4'PRONOEI - Inicial', 65, _utf8mb4'/uploads/modelos/27ee74a0-5d18-4b98-9407-3f976afa80d6.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 3 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 9);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 10, d.id_diseno, _utf8mb4'GUERRERAS K – POP', NULL, _utf8mb4'PRONOEI - Inicial', 72, _utf8mb4'/uploads/modelos/3d570ce1-c250-4156-8b5c-fff29d2839e8.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 10);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 11, d.id_diseno, _utf8mb4'MÁRMOL CELESTE', NULL, _utf8mb4'PRONOEI - Inicial', 79, _utf8mb4'/uploads/modelos/f0ef3a38-0704-4e2b-8ff7-d967a39839ae.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 3 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 11);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 12, d.id_diseno, _utf8mb4'MÁRMOL ROSADO', NULL, _utf8mb4'PRONOEI - Inicial', 86, _utf8mb4'/uploads/modelos/30eb3767-493f-4fce-b780-0046e724ff3f.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 3 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 12);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 13, d.id_diseno, _utf8mb4'PRINCESAS DISNEY', NULL, _utf8mb4'PRONOEI - Inicial', 52, _utf8mb4'/uploads/modelos/cfddcae5-7bc0-4b2e-9e7e-3950beba7c23.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 3 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 13);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 14, d.id_diseno, _utf8mb4'ROBLOX CABALLEROS', NULL, _utf8mb4'PRONOEI - Inicial', 59, _utf8mb4'/uploads/modelos/170c529f-bf34-4a22-b3ee-800403a5dacf.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 3 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 14);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 15, d.id_diseno, _utf8mb4'PRINCIPES HORIZONTAL', NULL, _utf8mb4'PRONOEI - Inicial', 66, _utf8mb4'/uploads/modelos/9cb31142-fc23-4055-9ecb-1be1939685d4.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 15);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 16, d.id_diseno, _utf8mb4'SPIDERMAN HEROES', NULL, _utf8mb4'PRONOEI - Inicial', 73, _utf8mb4'/uploads/modelos/429699d9-28b5-41e9-a45b-8bac8eadd912.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 16);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 17, d.id_diseno, _utf8mb4'BARBY UNICORNIO', NULL, _utf8mb4'PRONOEI - Inicial', 80, _utf8mb4'/uploads/modelos/b3f8983c-28fb-425c-9542-86231b6097b4.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 17);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 18, d.id_diseno, _utf8mb4'PRINCIPES VERTICAL', NULL, _utf8mb4'PRONOEI - Inicial', 87, _utf8mb4'/uploads/modelos/412a2a86-f61b-4525-a061-9954ded785eb.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 18);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 20, d.id_diseno, _utf8mb4'MI PROMO', NULL, _utf8mb4'Primaria - Superior', 60, _utf8mb4'/uploads/modelos/3eb0b8df-008d-4fe5-afba-0e26abbb36b5.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 20);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 22, d.id_diseno, _utf8mb4'MÁRMOL WHITE', NULL, _utf8mb4'Primaria - Superior', 74, _utf8mb4'/uploads/modelos/98a42511-b782-4832-a563-a7d70a301952.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 3 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 22);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 23, d.id_diseno, _utf8mb4'MÁRMOL BLACK', NULL, _utf8mb4'Primaria - Superior', 81, _utf8mb4'/uploads/modelos/77c767b1-0274-4e0a-bb1e-10b143750fe4.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 3 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 23);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 24, d.id_diseno, _utf8mb4'RÉFLEX BLUE', NULL, _utf8mb4'Primaria - Superior', 88, _utf8mb4'/uploads/modelos/934c803c-c73d-44fb-bb42-be266606b35a.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 6 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 24);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 25, d.id_diseno, _utf8mb4'RÉFLEX WHITE', NULL, _utf8mb4'Primaria - Superior', 54, _utf8mb4'/uploads/modelos/0fe9ab24-ff20-4933-805d-eab175f22f27.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 6 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 25);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 26, d.id_diseno, _utf8mb4'BIO MÁRMOL WHITE', NULL, _utf8mb4'Primaria - Superior', 61, _utf8mb4'/uploads/modelos/be2dc938-86f5-4bb2-b0f8-09f1c07efd32.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 26);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 27, d.id_diseno, _utf8mb4'BIO MÁRMOL BLACK', NULL, _utf8mb4'Primaria - Superior', 68, _utf8mb4'/uploads/modelos/10c44110-9104-4c14-952f-b6be60993fbd.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 27);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 28, d.id_diseno, _utf8mb4'ACADÉMICO', NULL, _utf8mb4'Primaria - Superior', 75, _utf8mb4'/uploads/modelos/495dad24-0867-40bc-8de7-d3ae2028a4cc.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 28);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 29, d.id_diseno, _utf8mb4'MI GRADUACION', NULL, _utf8mb4'Primaria - Superior', 82, _utf8mb4'/uploads/modelos/ba55b733-705d-43b0-a833-77793280be9b.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 4 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 29);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 30, d.id_diseno, _utf8mb4'WHITE', NULL, _utf8mb4'Primaria - Superior', 89, _utf8mb4'/uploads/modelos/764a0a58-7def-431f-b641-60be10cdc7b9.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 7 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 30);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 31, d.id_diseno, _utf8mb4'BLACK', NULL, _utf8mb4'Primaria - Superior', 55, _utf8mb4'/uploads/modelos/7bbb617b-dd04-41cd-b2e1-dd20c9189edd.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 7 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 31);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 32, d.id_diseno, _utf8mb4'PIEDRA SINTERIZADA ROSADA', NULL, _utf8mb4'PRONOEI - Inicial', 62, _utf8mb4'/uploads/modelos/1f68e1a0-49dc-4cf5-9f9f-255bca51e3d7.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 8 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 32);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 33, d.id_diseno, _utf8mb4'PIEDRA SINTERIZADA AZUL', NULL, _utf8mb4'PRONOEI - Inicial', 69, _utf8mb4'/uploads/modelos/57141c91-28eb-47e3-a5b2-5192b93f797a.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 8 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 33);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 34, d.id_diseno, _utf8mb4'MI PRINCESA KPOP', NULL, _utf8mb4'PRONOEI - Inicial', 76, _utf8mb4'/uploads/modelos/5b58ebc4-6e9d-40ff-a583-98bb1a14cc6d.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 34);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 35, d.id_diseno, _utf8mb4'MI PRINCESA KPOP', NULL, _utf8mb4'PRONOEI - Inicial', 83, _utf8mb4'/uploads/modelos/b042cdcf-1106-43af-8600-a482fd234c9c.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 10 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 35);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 36, d.id_diseno, _utf8mb4'MI PRINCESA KPOP', NULL, _utf8mb4'PRONOEI - Inicial', 90, _utf8mb4'/uploads/modelos/53b362d2-79ad-4c37-bf41-d61a561d30e6.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 11 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 36);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 37, d.id_diseno, _utf8mb4'MI PRÍNCIPE ROBLOX', NULL, _utf8mb4'PRONOEI - Inicial', 56, _utf8mb4'/uploads/modelos/2a9f2c56-a37a-456c-a4a6-bdb72b100200.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 37);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 38, d.id_diseno, _utf8mb4'MI PRÍNCIPE ROBLOX', NULL, _utf8mb4'PRONOEI - Inicial', 63, _utf8mb4'/uploads/modelos/5865a6a8-0629-4b39-9f6a-c2a78b14bee6.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 10 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 38);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 39, d.id_diseno, _utf8mb4'MI PRÍNCIPE ROBLOX', NULL, _utf8mb4'PRONOEI - Inicial', 70, _utf8mb4'/uploads/modelos/af1023ad-6217-4310-92bd-5b32c8f52f64.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 11 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 39);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 40, d.id_diseno, _utf8mb4'BELLA PRINCESA', NULL, _utf8mb4'PRONOEI - Inicial', 77, _utf8mb4'/uploads/modelos/6684435e-81ec-47fb-b983-91b986411057.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 40);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 41, d.id_diseno, _utf8mb4'HÉROE GALAXY', NULL, _utf8mb4'PRONOEI - Inicial', 84, _utf8mb4'/uploads/modelos/398369c3-72cb-4bb5-823c-5b384a1a746e.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 41);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 42, d.id_diseno, _utf8mb4'HÉROE GALAXY', NULL, _utf8mb4'PRONOEI - Inicial', 50, _utf8mb4'/uploads/modelos/6fb4063f-a2e3-4685-b6d3-94420e97aeed.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 10 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 42);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 43, d.id_diseno, _utf8mb4'LILA PRINCESA', NULL, _utf8mb4'PRONOEI - Inicial', 57, _utf8mb4'/uploads/modelos/dcc6f8b2-c5fe-4d2e-a705-8c8dfdfd56ac.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 43);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 44, d.id_diseno, _utf8mb4'AZUL PRÍNCIPE', NULL, _utf8mb4'PRONOEI - Inicial', 64, _utf8mb4'/uploads/modelos/ff347d76-9e85-4275-a11f-ce6590b02ae7.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 44);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 45, d.id_diseno, _utf8mb4'ROSADO PERLADO', NULL, _utf8mb4'PRONOEI - Inicial', 71, _utf8mb4'/uploads/modelos/ec718eef-dd6f-40ea-8d51-62fedea09fb8.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 45);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 46, d.id_diseno, _utf8mb4'AZUL ACERO', NULL, _utf8mb4'PRONOEI - Inicial', 78, _utf8mb4'/uploads/modelos/63758fc7-b4a4-424e-98dc-cf3fe045710f.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 46);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 47, d.id_diseno, _utf8mb4'MI DULCE PRINCESA', NULL, _utf8mb4'PRONOEI - Inicial', 85, _utf8mb4'/uploads/modelos/8d9b70db-9e62-4a1f-a658-220a15ab038b.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 10 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 47);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 48, d.id_diseno, _utf8mb4'PIEDRA SINTERIZADA BLANCA', NULL, _utf8mb4'Primaria - Superior', 51, _utf8mb4'/uploads/modelos/14213035-3376-454e-a7c2-2b69831a6946.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 8 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 48);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 49, d.id_diseno, _utf8mb4'PIEDRA SINTERIZADA NEGRO', NULL, _utf8mb4'Primaria - Superior', 58, _utf8mb4'/uploads/modelos/ef5a795d-0ad8-4e6f-8437-a20c34cc5949.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 8 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 49);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 50, d.id_diseno, _utf8mb4'SINTERIZADO BLANCO', NULL, _utf8mb4'Primaria - Superior', 65, _utf8mb4'/uploads/modelos/f01d00f3-3d0b-44b2-af30-0689776b1985.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 50);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 51, d.id_diseno, _utf8mb4'SINTERIZADO BLANCO', NULL, _utf8mb4'Primaria - Superior', 72, _utf8mb4'/uploads/modelos/29f9edf1-d91d-4c9c-917a-c3aea0e86ed4.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 10 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 51);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 52, d.id_diseno, _utf8mb4'SINTERIZADO NEGRO', NULL, _utf8mb4'Primaria - Superior', 79, _utf8mb4'/uploads/modelos/92dced36-7061-49d6-989b-f172cc2d64b3.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 52);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 53, d.id_diseno, _utf8mb4'SINTERIZADO NEGRO', NULL, _utf8mb4'Primaria - Superior', 86, _utf8mb4'/uploads/modelos/3b1ba66d-5dec-4a93-87d0-53977fffc5a9.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 10 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 53);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 54, d.id_diseno, _utf8mb4'SINTERIZADO NEGRO', NULL, _utf8mb4'Primaria - Superior', 52, _utf8mb4'/uploads/modelos/729a85a9-19d8-4335-9b83-915fe9ba4f91.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 11 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 54);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 55, d.id_diseno, _utf8mb4'MADERA GOLD', NULL, _utf8mb4'Primaria - Superior', 59, _utf8mb4'/uploads/modelos/e53bfe27-f586-4263-b014-44860573d191.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 55);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 56, d.id_diseno, _utf8mb4'TEXTURA CUERO BEIGE', NULL, _utf8mb4'Primaria - Superior', 66, _utf8mb4'/uploads/modelos/04591905-0df0-4275-9ae9-7f80f1f05908.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 56);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 57, d.id_diseno, _utf8mb4'TEXTURA CUERO AZUL', NULL, _utf8mb4'Primaria - Superior', 73, _utf8mb4'/uploads/modelos/912a10b9-4cec-43f5-9f77-48cdf8bd47a6.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 57);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 58, d.id_diseno, _utf8mb4'DORADO', NULL, _utf8mb4'Primaria - Superior', 80, _utf8mb4'/uploads/modelos/9d82fb1f-46a3-4d9e-9b31-ad046f7e2794.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 9 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 58);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 59, d.id_diseno, _utf8mb4'CUADRO DIAGON PINK', NULL, _utf8mb4'PRONOEI - Inicial', 87, _utf8mb4'/uploads/modelos/311cb08b-1eab-480a-bc18-0e96735374e8.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 12 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 59);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 60, d.id_diseno, _utf8mb4'CUADRO DIAGON BLUE', NULL, _utf8mb4'PRONOEI - Inicial', 53, _utf8mb4'/uploads/modelos/8651d06c-d440-4195-b97f-e0bb14510da9.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 12 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 60);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 61, d.id_diseno, _utf8mb4'CUADRO BOOK PINK', NULL, _utf8mb4'PRONOEI - Inicial', 60, _utf8mb4'/uploads/modelos/23817c2e-1f5c-4b38-9f12-3793347e77ae.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 13 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 61);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 62, d.id_diseno, _utf8mb4'CUADRO BOOK BLUE', NULL, _utf8mb4'PRONOEI - Inicial', 67, _utf8mb4'/uploads/modelos/40de5692-db3a-48ee-837d-62a99be02020.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 13 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 62);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 63, d.id_diseno, _utf8mb4'BOOK DIAGON PINK', NULL, _utf8mb4'PRONOEI - Inicial', 74, _utf8mb4'/uploads/modelos/16b17898-38b4-4ad0-8256-011bade0ba0c.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 14 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 63);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 64, d.id_diseno, _utf8mb4'BOOK DIAGON BLUE', NULL, _utf8mb4'PRONOEI - Inicial', 81, _utf8mb4'/uploads/modelos/7c1412a0-9431-4d62-a684-791f6da271bc.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 14 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 64);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 65, d.id_diseno, _utf8mb4'BOOK WHITE PINK', NULL, _utf8mb4'PRONOEI - Inicial', 88, _utf8mb4'/uploads/modelos/de75dd15-c4e8-4f7c-96f3-08fa07b6d6b8.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 15 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 65);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 66, d.id_diseno, _utf8mb4'BOOK WHITE BLUE', NULL, _utf8mb4'PRONOEI - Inicial', 54, _utf8mb4'/uploads/modelos/4eeee1eb-06e4-4cc0-b05a-d6890b6fa44a.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 15 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 66);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 67, d.id_diseno, _utf8mb4'BOOK PREMIUM PINK', NULL, _utf8mb4'PRONOEI - Inicial', 61, _utf8mb4'/uploads/modelos/1d57324c-1607-4d15-81ec-4d4848e85b14.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 15 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 67);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 68, d.id_diseno, _utf8mb4'BOOK PREMIUM BLUE', NULL, _utf8mb4'PRONOEI - Inicial', 68, _utf8mb4'/uploads/modelos/43084b66-d546-4b8c-8f4f-a9ec26ead6fb.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 15 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 68);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 69, d.id_diseno, _utf8mb4'CUADRO DIAGON BLACK', NULL, _utf8mb4'Primaria - Superior', 75, _utf8mb4'/uploads/modelos/bc839df7-3af2-4c76-848f-d6e71e7208f8.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 12 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 69);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 70, d.id_diseno, _utf8mb4'CUADRO BOOK BROWN', NULL, _utf8mb4'Primaria - Superior', 82, _utf8mb4'/uploads/modelos/a724866c-8050-49f6-9763-f7e715bfd7e1.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 13 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 70);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 71, d.id_diseno, _utf8mb4'BOOK DIAGON BLACK', NULL, _utf8mb4'Primaria - Superior', 89, _utf8mb4'/uploads/modelos/5e49f0e7-6c01-44cb-89dc-9d28b591c8a4.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 14 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 71);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 72, d.id_diseno, _utf8mb4'BOOK BLACK', NULL, _utf8mb4'Primaria - Superior', 55, _utf8mb4'/uploads/modelos/33150b2c-b215-4fe1-b376-9a8fec00ca27.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 15 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 72);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 73, d.id_diseno, _utf8mb4'BOOK WHITE', NULL, _utf8mb4'Primaria - Superior', 62, _utf8mb4'/uploads/modelos/8d285015-953b-451f-80bc-c069b8bb81bf.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 15 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 73);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 74, d.id_diseno, _utf8mb4'BOOK PREMIUM', NULL, _utf8mb4'Primaria - Superior', 65, _utf8mb4'/uploads/modelos/622e89c7-4b2e-42c7-afc5-32b421ad14c8.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 15 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 74);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 75, d.id_diseno, _utf8mb4'Maravillas Académico', _utf8mb4'Piezas 3D y fondo brillantes', _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/3d2594ed-eb47-421f-b94f-2e0cc84e05af.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 5 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 75);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 76, d.id_diseno, _utf8mb4'Maravillas Académico', _utf8mb4'Canal con espejo réflex', _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/5434b496-50df-44ad-90fa-7532e5a6829c.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 5 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 76);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 77, d.id_diseno, _utf8mb4'Mi Promo', _utf8mb4'Superficie acrílica cristalina', _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/a61f1ca0-3088-4d5d-9420-c08d99ddee64.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 1 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 77);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 78, d.id_diseno, _utf8mb4'Mi Promo', _utf8mb4'Esquinas espejo réflex', _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/5cfc2028-6f70-4d4f-b76f-2fa56b812b8c.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 1 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 78);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 79, d.id_diseno, _utf8mb4'Book Giratorio Negro', NULL, _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/30da1e93-06a3-4d1c-9eb5-3398e2f0f4a6.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 18 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 79);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 80, d.id_diseno, _utf8mb4'Book Giratorio Rosado', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/9a785bad-634e-4aed-866c-58e7b959d00d.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 18 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 80);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 81, d.id_diseno, _utf8mb4'Book Giratorio Azul', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/45b7b50b-1e23-4a9c-9d4e-9d3deb0b5e79.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 18 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 81);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 82, d.id_diseno, _utf8mb4'Cuadro Book Secret Giratorio Lila', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/b930c050-de97-486d-89cf-eeb3a5dc8f99.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 18 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 82);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 83, d.id_diseno, _utf8mb4'Cuadro Book Secret Giratorio Azul', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/e3ef39f0-832d-46f2-8b66-439e9b1d70d1.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 18 AND c.id_categoria = 2
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 83);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 84, d.id_diseno, _utf8mb4'Guerreras del futuro', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/521f2be8-67f6-4fe1-8428-c9c6eb15752b.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(d.nombre_diseno)) = LOWER(TRIM(_utf8mb4'RESINADO'))
  AND LOWER(TRIM(c.nombre_categoria)) = LOWER(TRIM(_utf8mb4'CUADROS'))
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'BIANCA'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 84);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 85, d.id_diseno, _utf8mb4'Mi dulce princesa', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/2a01c075-e768-4984-afce-83f51663641d.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(d.nombre_diseno)) = LOWER(TRIM(_utf8mb4'SUPER BIO MADERA 3D'))
  AND LOWER(TRIM(c.nombre_categoria)) = LOWER(TRIM(_utf8mb4'CUADROS'))
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LALO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 85);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 86, d.id_diseno, _utf8mb4'Héroes kids', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/af69b338-ad02-4bea-939e-1e53ecd7b593.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(d.nombre_diseno)) = LOWER(TRIM(_utf8mb4'BIO GLOSS'))
  AND LOWER(TRIM(c.nombre_categoria)) = LOWER(TRIM(_utf8mb4'CUADROS'))
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'JOSELITO'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 86);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 87, d.id_diseno, _utf8mb4'Pequeños Guerreros', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/b7c9fcd1-dbd0-4af5-a877-58976236b5e5.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(d.nombre_diseno)) = LOWER(TRIM(_utf8mb4'RESINADO'))
  AND LOWER(TRIM(c.nombre_categoria)) = LOWER(TRIM(_utf8mb4'CUADROS'))
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'BIANCA'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 87);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 88, d.id_diseno, _utf8mb4'Cuadro Book Secret Negro', NULL, _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/9abdf22c-16f9-4c22-947e-b0ebfdae2f3c.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(d.nombre_diseno)) = LOWER(TRIM(_utf8mb4'SECRET'))
  AND LOWER(TRIM(c.nombre_categoria)) = LOWER(TRIM(_utf8mb4'ANUARIOS'))
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 88);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 89, d.id_diseno, _utf8mb4'Cuadro mi firma', NULL, _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/2e2e4292-9508-4bb6-a6ea-f798c2842f7f.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(d.nombre_diseno)) = LOWER(TRIM(_utf8mb4'RESINADO'))
  AND LOWER(TRIM(c.nombre_categoria)) = LOWER(TRIM(_utf8mb4'CUADROS'))
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'BIANCA'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 89);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 90, d.id_diseno, _utf8mb4'Cuadro Box Reflex White', NULL, _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/814df249-d00b-4c87-9f90-22cd9bc784dd.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 12 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 90);

INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 91, d.id_diseno, _utf8mb4'Cuadro Duo Marmol Blue', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/8dabc20e-0033-4c96-98d7-8bea87270c0e.png', 1
FROM disenios d JOIN categorias c ON c.id_categoria = d.id_categoria JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE d.id_diseno = 12 AND c.id_categoria = 1
  AND LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND NOT EXISTS (SELECT 1 FROM modelos existente WHERE existente.id_modelo = 91);

COMMIT;

-- Resultado esperado: 89 modelos (IDs 1-91, excepto 19 y 21).

-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.
START TRANSACTION;
INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)
SELECT c.id_categoria, p.id_proveedor, _utf8mb4'Holografiado', 1
FROM categorias c
JOIN proveedores p ON p.estado = 'Activo'
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND c.estado = 1
  AND NOT EXISTS (
    SELECT 1 FROM disenios existente
    WHERE existente.id_categoria = c.id_categoria
      AND existente.id_proveedor = p.id_proveedor
      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  );
INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 94, d.id_diseno, _utf8mb4'Cuadro Box Reflex Pink', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/6ffae70f-a49b-40e2-b369-1a67440c7f58.png', 1
FROM disenios d
JOIN categorias c ON c.id_categoria = d.id_categoria
JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  AND NOT EXISTS (
    SELECT 1 FROM modelos existente
    WHERE existente.id_diseno = d.id_diseno
      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(_utf8mb4'Cuadro Box Reflex Pink'))
      AND existente.presentacion <=> NULL
      AND existente.nivel_educativo <=> _utf8mb4'PRONOEI - Inicial'
  );
COMMIT;

-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.
START TRANSACTION;
INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)
SELECT c.id_categoria, p.id_proveedor, _utf8mb4'Holografiado', 1
FROM categorias c
JOIN proveedores p ON p.estado = 'Activo'
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND c.estado = 1
  AND NOT EXISTS (
    SELECT 1 FROM disenios existente
    WHERE existente.id_categoria = c.id_categoria
      AND existente.id_proveedor = p.id_proveedor
      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  );
INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 95, d.id_diseno, _utf8mb4'Cuadro Box Reflex Blue', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/6ea48020-5d97-42d5-8073-d15444a8d555.png', 1
FROM disenios d
JOIN categorias c ON c.id_categoria = d.id_categoria
JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  AND NOT EXISTS (
    SELECT 1 FROM modelos existente
    WHERE existente.id_diseno = d.id_diseno
      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(_utf8mb4'Cuadro Box Reflex Blue'))
      AND existente.presentacion <=> NULL
      AND existente.nivel_educativo <=> _utf8mb4'PRONOEI - Inicial'
  );
COMMIT;

-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.
START TRANSACTION;
INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)
SELECT c.id_categoria, p.id_proveedor, _utf8mb4'Holografiado', 1
FROM categorias c
JOIN proveedores p ON p.estado = 'Activo'
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND c.estado = 1
  AND NOT EXISTS (
    SELECT 1 FROM disenios existente
    WHERE existente.id_categoria = c.id_categoria
      AND existente.id_proveedor = p.id_proveedor
      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  );
INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 96, d.id_diseno, _utf8mb4'Duo Mármol Reflex', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/b0b5fb0f-21a6-4782-8af5-e1d17f3c660e.png', 1
FROM disenios d
JOIN categorias c ON c.id_categoria = d.id_categoria
JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  AND NOT EXISTS (
    SELECT 1 FROM modelos existente
    WHERE existente.id_diseno = d.id_diseno
      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(_utf8mb4'Duo Mármol Reflex'))
      AND existente.presentacion <=> NULL
      AND existente.nivel_educativo <=> _utf8mb4'PRONOEI - Inicial'
  );
COMMIT;

-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.
START TRANSACTION;
INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)
SELECT c.id_categoria, p.id_proveedor, _utf8mb4'Holografiado', 1
FROM categorias c
JOIN proveedores p ON p.estado = 'Activo'
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND c.estado = 1
  AND NOT EXISTS (
    SELECT 1 FROM disenios existente
    WHERE existente.id_categoria = c.id_categoria
      AND existente.id_proveedor = p.id_proveedor
      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  );
INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 97, d.id_diseno, _utf8mb4'Cuadro Box Reflex Blanco', NULL, _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/abc9dbcd-a459-4ec2-bb25-35141eb8d48f.png', 1
FROM disenios d
JOIN categorias c ON c.id_categoria = d.id_categoria
JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  AND NOT EXISTS (
    SELECT 1 FROM modelos existente
    WHERE existente.id_diseno = d.id_diseno
      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(_utf8mb4'Cuadro Box Reflex Blanco'))
      AND existente.presentacion <=> NULL
      AND existente.nivel_educativo <=> _utf8mb4'Primaria - Superior'
  );
COMMIT;

-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.
START TRANSACTION;
INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)
SELECT c.id_categoria, p.id_proveedor, _utf8mb4'Holografiado', 1
FROM categorias c
JOIN proveedores p ON p.estado = 'Activo'
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND c.estado = 1
  AND NOT EXISTS (
    SELECT 1 FROM disenios existente
    WHERE existente.id_categoria = c.id_categoria
      AND existente.id_proveedor = p.id_proveedor
      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  );
INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 98, d.id_diseno, _utf8mb4'Cuadro Box Reflex Black', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/0682853a-49e3-4235-88a7-da398c07600f.png', 1
FROM disenios d
JOIN categorias c ON c.id_categoria = d.id_categoria
JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  AND NOT EXISTS (
    SELECT 1 FROM modelos existente
    WHERE existente.id_diseno = d.id_diseno
      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(_utf8mb4'Cuadro Box Reflex Black'))
      AND existente.presentacion <=> NULL
      AND existente.nivel_educativo <=> _utf8mb4'PRONOEI - Inicial'
  );
COMMIT;

-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.
START TRANSACTION;
INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)
SELECT c.id_categoria, p.id_proveedor, _utf8mb4'Holografiado', 1
FROM categorias c
JOIN proveedores p ON p.estado = 'Activo'
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND c.estado = 1
  AND NOT EXISTS (
    SELECT 1 FROM disenios existente
    WHERE existente.id_categoria = c.id_categoria
      AND existente.id_proveedor = p.id_proveedor
      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  );
INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 99, d.id_diseno, _utf8mb4'Duo Marmol Reflex Blanco', NULL, _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/4f43ac57-5a53-461b-86d0-b0a2da9aee37.png', 1
FROM disenios d
JOIN categorias c ON c.id_categoria = d.id_categoria
JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  AND NOT EXISTS (
    SELECT 1 FROM modelos existente
    WHERE existente.id_diseno = d.id_diseno
      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(_utf8mb4'Duo Marmol Reflex Blanco'))
      AND existente.presentacion <=> NULL
      AND existente.nivel_educativo <=> _utf8mb4'Primaria - Superior'
  );
COMMIT;

-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.
START TRANSACTION;
INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)
SELECT c.id_categoria, p.id_proveedor, _utf8mb4'Holografiado', 1
FROM categorias c
JOIN proveedores p ON p.estado = 'Activo'
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND c.estado = 1
  AND NOT EXISTS (
    SELECT 1 FROM disenios existente
    WHERE existente.id_categoria = c.id_categoria
      AND existente.id_proveedor = p.id_proveedor
      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  );
INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 100, d.id_diseno, _utf8mb4'Cuadro Box Reflex Black', NULL, _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/4b4fd8f5-f665-4ac7-a633-7205bed1d622.png', 1
FROM disenios d
JOIN categorias c ON c.id_categoria = d.id_categoria
JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(_utf8mb4'Holografiado'))
  AND NOT EXISTS (
    SELECT 1 FROM modelos existente
    WHERE existente.id_diseno = d.id_diseno
      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(_utf8mb4'Cuadro Box Reflex Black'))
      AND existente.presentacion <=> NULL
      AND existente.nivel_educativo <=> _utf8mb4'Primaria - Superior'
  );
COMMIT;

-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.
START TRANSACTION;
INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)
SELECT c.id_categoria, p.id_proveedor, _utf8mb4'SECRET', 1
FROM categorias c
JOIN proveedores p ON p.estado = 'Activo'
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'ANUARIOS'))
  AND c.estado = 1
  AND NOT EXISTS (
    SELECT 1 FROM disenios existente
    WHERE existente.id_categoria = c.id_categoria
      AND existente.id_proveedor = p.id_proveedor
      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(_utf8mb4'SECRET'))
  );
INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 101, d.id_diseno, _utf8mb4'CUADRO BOOK SECRET BLACK', NULL, _utf8mb4'Primaria - Superior', NULL, _utf8mb4'/uploads/modelos/5a1a8655-2eb5-4f30-aab8-2bebf00d3f8e.jpg', 1
FROM disenios d
JOIN categorias c ON c.id_categoria = d.id_categoria
JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'LIDERBOOK'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'ANUARIOS'))
  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(_utf8mb4'SECRET'))
  AND NOT EXISTS (
    SELECT 1 FROM modelos existente
    WHERE existente.id_diseno = d.id_diseno
      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(_utf8mb4'CUADRO BOOK SECRET BLACK'))
      AND existente.presentacion <=> NULL
      AND existente.nivel_educativo <=> _utf8mb4'Primaria - Superior'
  );
COMMIT;

-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.
START TRANSACTION;
INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)
SELECT c.id_categoria, p.id_proveedor, _utf8mb4'RESINADO', 1
FROM categorias c
JOIN proveedores p ON p.estado = 'Activo'
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'BIANCA'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND c.estado = 1
  AND NOT EXISTS (
    SELECT 1 FROM disenios existente
    WHERE existente.id_categoria = c.id_categoria
      AND existente.id_proveedor = p.id_proveedor
      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(_utf8mb4'RESINADO'))
  );
INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 102, d.id_diseno, _utf8mb4'Mundo Arácnido', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/a7924aa4-0564-4cd5-beec-f0ff1ff648ba.png', 1
FROM disenios d
JOIN categorias c ON c.id_categoria = d.id_categoria
JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'BIANCA'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(_utf8mb4'RESINADO'))
  AND NOT EXISTS (
    SELECT 1 FROM modelos existente
    WHERE existente.id_diseno = d.id_diseno
      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(_utf8mb4'Mundo Arácnido'))
      AND existente.presentacion <=> NULL
      AND existente.nivel_educativo <=> _utf8mb4'PRONOEI - Inicial'
  );
COMMIT;

-- Modelo agregado desde el formulario de Catálogo; generado automáticamente.
START TRANSACTION;
INSERT INTO disenios (id_categoria, id_proveedor, nombre_diseno, estado)
SELECT c.id_categoria, p.id_proveedor, _utf8mb4'RESINADO', 1
FROM categorias c
JOIN proveedores p ON p.estado = 'Activo'
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'BIANCA'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND c.estado = 1
  AND NOT EXISTS (
    SELECT 1 FROM disenios existente
    WHERE existente.id_categoria = c.id_categoria
      AND existente.id_proveedor = p.id_proveedor
      AND UPPER(TRIM(existente.nombre_diseno)) = UPPER(TRIM(_utf8mb4'RESINADO'))
  );
INSERT INTO modelos (id_modelo, id_diseno, nombre_modelo, presentacion, nivel_educativo, precio, imagen_path, estado)
SELECT 103, d.id_diseno, _utf8mb4'Mundo Sonic', NULL, _utf8mb4'PRONOEI - Inicial', NULL, _utf8mb4'/uploads/modelos/0a646295-8289-4d9f-b570-4947bf39c670.png', 1
FROM disenios d
JOIN categorias c ON c.id_categoria = d.id_categoria
JOIN proveedores p ON p.id_proveedor = d.id_proveedor
WHERE LOWER(TRIM(p.razon_social)) = LOWER(TRIM(_utf8mb4'BIANCA'))
  AND UPPER(TRIM(c.nombre_categoria)) = UPPER(TRIM(_utf8mb4'CUADROS'))
  AND UPPER(TRIM(d.nombre_diseno)) = UPPER(TRIM(_utf8mb4'RESINADO'))
  AND NOT EXISTS (
    SELECT 1 FROM modelos existente
    WHERE existente.id_diseno = d.id_diseno
      AND LOWER(TRIM(existente.nombre_modelo)) = LOWER(TRIM(_utf8mb4'Mundo Sonic'))
      AND existente.presentacion <=> NULL
      AND existente.nivel_educativo <=> _utf8mb4'PRONOEI - Inicial'
  );
COMMIT;
