# Seguimiento (retirado)

ISHUME despacha directamente a cada colegio: no gestiona el seguimiento logístico de transportistas. Por eso el módulo Seguimiento (salida del almacén → llegada al colegio → recepción por el colegio, con evidencias) **se retiró de la aplicación**. El despacho termina cuando se confirma (ver `docs/DESPACHO.md`). La confirmación nunca dependió de los acontecimientos de seguimiento, así que las reglas de Despacho no cambiaron.

La última versión con el módulo completo está en el historial de Git (commit `978f860`).

## 1. Retirado de la interfaz

| Elemento | Estado |
|---|---|
| Acceso «Seguimiento» del menú Operaciones (`public/index.html`) | Eliminado. Operaciones muestra «Preparación y embalaje» y «Despacho». |
| Ruta `#/seguimiento` (`public/js/router.js`) | Eliminada. Los enlaces y marcadores anteriores redirigen: `#/seguimiento` → `#/despacho`, `#/seguimiento?contrato=ID` → `#/despacho?contrato=ID` (`redirigirSeguimiento`, `despachoCalculos.js`). |
| Pantalla, formularios, botones, historial y evidencias | Eliminados: `public/views/seguimiento.html`, `public/js/module_compras/seguimiento.js`, `public/css/seguimiento.css`. |
| Enlace «Ver seguimiento» del despacho registrado | Eliminado de `despacho.html` / `despacho.js`. |
| Consulta QR de cajas CD- | Ya no lee el seguimiento: una caja de un despacho confirmado aparece como «Despachada» y su historial termina en «Despacho confirmado». La línea de tiempo usa ahora clases propias (`.caja-historial*` en `cajas.css`). |

## 2. Retirado del backend (deja de usarse)

| Elemento | Estado |
|---|---|
| `app.use('/api/seguimientos', …)` (`src/server.js`) | Desmontado: las 4 rutas responden 404 como cualquier ruta de API inexistente. |
| `src/routes/seguimientoRouter.js`, `src/controllers/seguimientoController.js`, `src/services/seguimientoService.js` | Eliminados (sin otros usuarios). |
| `src/middleware/evidenciasUpload.js` | Eliminado (solo lo usaba Seguimiento). |
| `public/js/shared/seguimientoCalculos.js` | Eliminado. Las etiquetas de los acontecimientos que necesita Auditoría se movieron a `VALORES_AUDITORIA['seguimiento:tipo']` (`auditoriaCatalogo.js`). |
| Permiso `seguimiento.registrar` | Retirado del catálogo (`PERMISOS_RETIRADOS`) y de `ishume_inserts_seguridad.sql`. Nadie lo recibe, ni el Administrador. No se amplió ningún otro permiso y los roles no cambiaron. |
| `contratoService.consultarDireccion` | Sin usos: solo lo llamaba Seguimiento. Se dejó en su lugar porque pertenece a Contratos; puede eliminarse aparte. |

## 3. Se conserva (histórico)

| Elemento | Motivo |
|---|---|
| Tablas `despacho_seguimientos` y `despacho_evidencias` y sus datos | Historial de despachos anteriores. No se borra nada y el esquema no cambia. Ningún código las lee ni las escribe. |
| Archivos de evidencias en `storage/despachos` | Respaldan las filas de `despacho_evidencias`. No se borran. |
| Fila `seguimiento.registrar` en `permisos` y sus asignaciones (bases ya instaladas) | El backend ignora los permisos retirados. Pueden limpiarse con el bloque comentado al final de `ishume_inserts_seguridad.sql`, a mano y con respaldo. |
| Eventos de auditoría del módulo `seguimiento` (`registrar_evento`, `descargar_evidencia`) | Siguen consultándose en Auditoría con sus etiquetas: el catálogo de Auditoría conserva el módulo, las acciones, los campos y los nombres de los acontecimientos. |

## 4. Cambios estructurales posibles (no ejecutados)

No hacen falta para que la aplicación funcione. Si en el futuro se decide eliminar el historial, debe hacerse con una decisión de negocio, respaldo previo y un script revisado; **no se ejecutó SQL ni se creó ninguna migración**:

- Exportar `despacho_seguimientos`, `despacho_evidencias` y `storage/despachos` antes de cualquier limpieza.
- `DROP TABLE despacho_evidencias` y después `despacho_seguimientos` (la FK de evidencias es `RESTRICT`).
- Retirar la fila del permiso con el bloque comentado de `ishume_inserts_seguridad.sql`.

## 5. Pruebas

`tests/despacho-confirmacion.test.js` comprueba que no quedan menú, ruta, vista, API, enlaces ni archivos del módulo, que los enlaces anteriores redirigen a Despacho, que el esquema conserva las tablas y que el permiso quedó retirado sin ampliar otros. `tests/auditoria.test.js` sigue mostrando eventos históricos de seguimiento con sus etiquetas.
