-- Solo lectura. Cambiar a la copia aislada de validación, nunca a bd_ishume.
USE bd_ishume_prueba_validacion_20261211;

-- Total de tablas y filas (la suma exacta por tabla está en verificacion_mysql_aislada_conteos_finales.txt).
SELECT COUNT(*) AS tablas
FROM information_schema.tables
WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE';

-- Conciliación de la orden consolidada de LíderBook.
SELECT s.codigo AS orden_consolidada, o.codigo AS orden_original,
       SUM(od.cantidad_pedida) AS unidades_pedidas
FROM solicitudes_cotizacion s
JOIN solicitud_ordenes so ON so.id_solicitud = s.id_solicitud
JOIN ordenes_compra o ON o.id_orden = so.id_orden
JOIN orden_detalles od ON od.id_orden = o.id_orden
WHERE s.codigo = 'ORDEN-MAS-LIB-001'
GROUP BY s.codigo, o.codigo
ORDER BY o.codigo;

-- Totales físicos, conformes y con problema de REC-0001.
SELECT r.codigo_lote, COUNT(DISTINCT r.id_recepcion) AS recepciones,
       SUM(rd.cantidad_recibida) AS recibidas,
       SUM(rd.cantidad_conforme) AS conformes,
       SUM(rd.cantidad_danada + rd.cantidad_incorrecta) AS con_problema
FROM recepciones r
JOIN recepcion_detalles rd ON rd.id_recepcion = r.id_recepcion
WHERE r.codigo_lote = 'REC-0001'
GROUP BY r.codigo_lote;

-- Reposición vinculada a incidencia y su entrada de Kardex.
SELECT r.codigo_lote, COUNT(DISTINCT ir.id_reposicion) AS relaciones_reposicion,
       SUM(ir.cantidad_repuesta) AS cantidad_repuesta,
       COUNT(DISTINCT mi.id_movimiento) AS entradas_kardex,
       COALESCE(SUM(mi.cantidad), 0) AS cantidad_kardex
FROM recepciones r
JOIN recepcion_detalles rd ON rd.id_recepcion = r.id_recepcion
JOIN incidencia_reposiciones ir ON ir.id_recepcion_detalle = rd.id_recepcion_detalle
JOIN incidencias i ON i.id_incidencia = ir.id_incidencia
LEFT JOIN movimientos_inventario mi ON mi.id_recepcion_detalle = rd.id_recepcion_detalle AND mi.tipo = 'Entrada'
WHERE r.codigo_lote = 'REP-0001'
GROUP BY r.codigo_lote;

-- DES-000005: una cabecera, 24 unidades y una salida por cada detalle.
SELECT d.codigo, COUNT(DISTINCT d.id_despacho) AS despachos,
       SUM(dd.cantidad_final) AS unidades,
       COUNT(DISTINCT mi.id_movimiento) AS salidas_kardex
FROM despachos d
JOIN despacho_detalles dd ON dd.id_despacho = d.id_despacho
LEFT JOIN movimientos_inventario mi ON mi.id_despacho_detalle = dd.id_despacho_detalle AND mi.tipo = 'Salida'
WHERE d.codigo = 'DES-000005'
GROUP BY d.codigo;
