-- ISHUME | FASE 2 - Cajas de recepcion con QR (CR-)
-- Actualiza una base EXISTENTE creada con ishume_bd_unificada.sql anterior a las cajas.
-- Las instalaciones nuevas no lo necesitan: el esquema unificado ya incluye estas tablas.
--
-- Idempotente: puede ejecutarse mas de una vez sin error ni perdida de datos.
--   * CREATE TABLE IF NOT EXISTS no toca tablas existentes.
--   * El alta de contadores no reinicia un contador que ya avanzo.
-- No modifica tablas existentes ni migra recepciones anteriores: los lotes
-- registrados antes de esta fase quedan sin cajas.
--
-- Requisitos: MySQL 8.0.16+ (CHECK), tablas recepciones y recepcion_detalles.
-- Antes de ejecutar: respaldar la base y seleccionarla, por ejemplo
--   USE bd_ishume;
-- Orden de bloqueo en el backend: secuencias_codigo_recepcion y luego secuencias_codigo_caja.

SET time_zone = '-05:00';

-- 14.1 Contadores de codigos de caja: CR (recepcion) y CD (despacho, fase posterior).
CREATE TABLE IF NOT EXISTS secuencias_codigo_caja (
  tipo ENUM('CR','CD') NOT NULL PRIMARY KEY,
  ultimo_numero BIGINT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT ck_secuencia_caja_no_negativa CHECK (ultimo_numero >= 0)
) ENGINE=InnoDB;

-- 16.1 Cajas fisicas de un lote (REC o REP).
CREATE TABLE IF NOT EXISTS recepcion_cajas (
  id_recepcion_caja INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  codigo VARCHAR(20) NOT NULL,
  id_recepcion INT UNSIGNED NOT NULL,
  numero_caja SMALLINT UNSIGNED NOT NULL,
  observaciones VARCHAR(255) NULL,
  CONSTRAINT uq_rc_codigo UNIQUE (codigo),
  CONSTRAINT uq_rc_recepcion_numero UNIQUE (id_recepcion,numero_caja),
  CONSTRAINT ck_rc_codigo CHECK (codigo LIKE 'CR-%' AND CHAR_LENGTH(codigo) BETWEEN 9 AND 15),
  CONSTRAINT ck_rc_numero CHECK (numero_caja > 0),
  CONSTRAINT fk_rc_recepcion FOREIGN KEY (id_recepcion)
    REFERENCES recepciones(id_recepcion) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

-- 16.2 Contenido de cada caja: una fila por linea del lote (modelo).
CREATE TABLE IF NOT EXISTS recepcion_caja_contenidos (
  id_recepcion_caja_contenido INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_recepcion_caja INT UNSIGNED NOT NULL,
  id_recepcion_detalle INT UNSIGNED NOT NULL,
  cantidad_recibida INT UNSIGNED NOT NULL,
  cantidad_conforme INT UNSIGNED NOT NULL DEFAULT 0,
  cantidad_danada INT UNSIGNED NOT NULL DEFAULT 0,
  cantidad_incorrecta INT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT uq_rcc_caja_linea UNIQUE (id_recepcion_caja,id_recepcion_detalle),
  CONSTRAINT ck_rcc_recibida CHECK (cantidad_recibida > 0),
  CONSTRAINT ck_rcc_cantidades CHECK (
    cantidad_conforme + cantidad_danada + cantidad_incorrecta = cantidad_recibida
  ),
  CONSTRAINT fk_rcc_caja FOREIGN KEY (id_recepcion_caja)
    REFERENCES recepcion_cajas(id_recepcion_caja) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_rcc_recepcion_detalle FOREIGN KEY (id_recepcion_detalle)
    REFERENCES recepcion_detalles(id_recepcion_detalle) ON UPDATE CASCADE ON DELETE RESTRICT,
  INDEX idx_rcc_recepcion_detalle (id_recepcion_detalle)
) ENGINE=InnoDB;

-- Contadores iniciales. Si la fila ya existe se conserva su ultimo_numero.
INSERT INTO secuencias_codigo_caja (tipo, ultimo_numero) VALUES
  ('CR', 0),
  ('CD', 0)
ON DUPLICATE KEY UPDATE ultimo_numero = ultimo_numero;
