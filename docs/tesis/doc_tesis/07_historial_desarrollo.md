# 07. Historial de desarrollo verificable

## Estado observado

La inspección se realizó el 10/12/2026 desde la copia local. `HEAD`/`main` apuntaba a `e14292e` (`Mejora distribución y recepción de compras`, 2026-12-10, autor Git `Brayan Tasayco`). Las referencias locales visibles incluían `main`, `feature/Compras` y remotas `origin/main`, `origin/feature/Compras`, `origin/feature/inventario`, `origin/feature/kardex`, `origin/feat/ishume-auth-backend`. Una referencia remota local solo acredita que estaba descargada en este clon; no garantiza que GitHub conserve aún la rama.

## Muestra de hitos de Git

| Fecha registrada | Commit | Autor registrado | Cambio indicado por mensaje |
|---|---|---|---|
| 2026-12-10 | `e14292e` | Brayan Tasayco | Mejora distribución y recepción de compras |
| 2026-12-09 | `6906f07` | Pablo Barzola | Simplificar acciones de registro de cajas en recepciones |
| 2026-12-09 | `e0d371b` | Pablo Barzola | Simplificar operaciones y mejorar interfaces |
| 2026-12-09 | `978f860` | Pablo Barzola | Unificar preparación/embalaje y mostrar modelos en eventos |
| 2026-12-09 | `419479f` | Brayan Tasayco | Orden de funcionalidades de órdenes y recepciones |
| 2026-12-08 | `9b0b024` | Pablo Barzola | Recepción de cantidades con barra e inspección desplegable |
| 2026-12-08 | `080a229` | Pablo Barzola | Módulo de auditoría |
| 2026-12-08 | `54cb702` | Pablo Barzola | Cajas de recepción CR y QR |
| 2026-12-04 | `6360b28` | Pablo Barzola | Seguimiento de despachos y evidencias |
| 2026-12-04 | `3963acb` | Pablo Barzola | Despacho completo y salida en Kardex |
| 2026-12-04 | `0fdb1be` | Pablo Barzola | Preparación |
| 2026-12-04 | `0346217` | Steffano Mendoza | Distribución física por lote y avance por contrato |
| 2026-12-04 | `918fdcf` | No especificado en esta tabla | Integra Kardex con Compras y Recepciones |
| 2026-12-05 | `e993c31` | Pablo | Paginación compartida de tablas |

Se observan además commits anteriores con integración de Kardex, flujo de compras, recepción por lotes, catálogo y cambios visuales. La tabla es una muestra del historial local, no un registro exhaustivo de todas las iteraciones.

## Colaboración y límites de atribución

Git permite documentar commits, fechas y la cadena de ancestros registrada. Los nombres de autor son valores configurados por cada cliente Git; no prueban por sí solos identidad, horas de trabajo, autoría exclusiva ni participación fuera de esos commits. La colaboración se evidencia como commits de diferentes nombres en el mismo historial y ramas de trabajo descargadas, pero para sustentar un equipo se recomienda acompañar con revisión del repositorio remoto y actas del proyecto.

No se modificó historial ni se ejecutaron operaciones Git durante esta documentación. Se observó una modificación local previa en `database/ishume_bd_unificada.sql`; no fue realizada ni alterada en este trabajo.
