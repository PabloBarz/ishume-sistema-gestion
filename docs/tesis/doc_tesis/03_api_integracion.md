# 03. API e integración PHP–Node.js

## Convenciones observadas

Base local: `http://localhost:3000/api` en desarrollo. `src/server.js` monta routers en `/api/auth`, `/api/usuarios`, `/api/compras-masivas`, `/api/recepciones`, `/api/distribuciones`, `/api/preparaciones`, `/api/embalajes`, `/api/despachos`, `/api/pagos`, `/api/kardex`, `/api/cajas`, `/api/contratos`, `/api/colegios-compras`, `/api/integracion/catalogo`, `/api/categorias`, `/api/disenios`, `/api/modelos`, `/api/proveedores`, `/api/dashboard` y `/api/auditoria`.

Las rutas privadas reciben una cookie de sesión JWT; las escrituras usan `csrfProtection`/validación de origen y permisos. Los servicios controlan el contrato exacto del cuerpo y muchos devuelven `data`; otros controladores conservan `success`, `message` o `error`. Los ejemplos siguientes son esquemáticos/anónimos; no sustituyen los validadores del código.

## Inventario de endpoints Node

En la tabla, `A` = autenticación de sesión; `P(código)` = permiso; `CSRF` = protección de escritura/origen. Archivo: router indicado y controlador homónimo en `src/controllers/` salvo que se anote.

| Método y ruta | Parámetros / solicitud y respuesta (resumen) | Validaciones y acceso |
|---|---|---|
| `POST /auth/login` | JSON de credenciales; responde usuario seguro y establece cookie | CSRF/origen; auditoría del intento; `authController`/`authService`; fallo genérico |
| `GET /auth/me` | Sin cuerpo; datos de sesión activa | A |
| `POST /auth/logout` | Sin cuerpo; revoca sesión | CSRF; autenticación opcional para permitir cierre sin sesión vigente |
| `GET /contratos/colegios` | Lista de colegios en proceso con indicadores de pedido registrado | A, `colegios.consultar`; consulta integración PHP |
| `GET /contratos?id={id}` | ID entero positivo; detalle de contrato/modelos | A, `contratos.consultar`; valida respuesta PHP y catálogo/proveedor locales |
| `GET /colegios-compras` / `GET /colegios-compras/:id` | Búsqueda o detalle local de colegios/pedidos | A, `colegios.consultar` |
| `GET /compras-masivas/pendientes` | Filtros de pendientes; lista de solicitudes elegibles | A, `compras.consultar` |
| `GET /compras-masivas/pendientes/proveedor/:id/detalle` | ID proveedor; vista de modelos y contratos | A, `compras.consultar` |
| `GET /compras-masivas/pendientes/:id/detalle` | ID de pedido; detalle | A, `compras.consultar` |
| `GET /compras-masivas/solicitudes` | Solicitudes/órdenes registradas | A, `compras.consultar` |
| `POST /compras-masivas/revisar` | Datos para previsualizar compra masiva; retorna resumen/errores | CSRF, A, `compras.revisar`; no confirma ni escribe por sí solo |
| `POST /compras-masivas/confirmar` | Solicitud confirmada por usuario; retorna resultado/códigos | CSRF, A, `compras.confirmar`; auditoría |
| `POST /compras-masivas/solicitudes/revisar` | Solicitud/cotización para vista previa | CSRF, A, `compras.revisar` |
| `POST /compras-masivas/solicitudes/confirmar` | Datos de solicitud y compra consolidada | CSRF, A, `compras.confirmar`; auditoría |
| `PATCH /compras-masivas/solicitudes/:solicitudId/enviada` | ID; marca envío al proveedor | CSRF, A, `compras.confirmar` |
| `PATCH /compras-masivas/solicitudes/:solicitudId/respondida` | ID y cuerpo binario hasta 10 MB | CSRF, A, `compras.revisar`; registra respuesta del proveedor |
| `PATCH /compras-masivas/solicitudes/:solicitudId/aceptar` | ID y configuración de aceptación | CSRF, A, `compras.revisar`; reglas en `purchaseWorkflowRules.js` |
| `PATCH /compras-masivas/solicitudes/:solicitudId/cotizacion` | ID y cuerpo binario hasta 10 MB (metadatos cotización acompañan el flujo implementado) | CSRF, A, `compras.revisar` y `compras.confirmar` |
| `POST /compras-masivas/solicitudes/:solicitudId/aprobar` | ID | CSRF, A, `compras.aprobar` |
| `GET /compras-masivas/solicitudes/:solicitudId/documento-cotizacion` | Descarga documento existente | A, `compras.consultar`; auditoría de respuesta |
| `GET /compras-masivas/solicitudes/:solicitudId` | Detalle de solicitud | A, `compras.consultar` |
| `GET /compras-masivas/ordenes` / `GET /compras-masivas/ordenes/:id` | Listado/detalle de órdenes | A, `compras.consultar` |
| `GET /compras-masivas/ordenes/:id/pdf` | ID; descarga PDF de orden | A, `compras.consultar`; auditoría de descarga |
| `POST /compras-masivas/ordenes/:id/aprobar` | ID de orden | CSRF, A, `compras.aprobar` |
| `POST /compras-masivas/ordenes/:id/enviar-aprobacion` | ID de orden | CSRF, A, `compras.confirmar` |
| `GET /recepciones/ordenes`, `GET /recepciones/ordenes/:ordenId` | Pendientes/orden con recepciones | A, `compras.consultar` |
| `GET /recepciones/ordenes/:ordenId/recepciones/:recepcionId` | Detalle histórico por orden/lote | A, `compras.consultar` |
| `POST /recepciones/ordenes/:ordenId` | Líneas recibidas, cajas/observación y clave de operación según servicio | CSRF, A, `recepciones.registrar`; auditoría, controles de saldo e idempotencia |
| `POST /recepciones/ordenes/:ordenId/recepciones/:recepcionId/confirmar` | Confirma borrador de recepción | CSRF, A, `recepciones.registrar` |
| `POST /recepciones/ordenes/:ordenId/recepciones/:recepcionId/cancelar` | Cancela borrador | CSRF, A, `recepciones.registrar` |
| `GET /recepciones/solicitudes/:solicitudId` | Vista de recepción consolidada/solicitud | A, `compras.consultar` |
| `GET /recepciones/solicitudes/:solicitudId/recepciones/:recepcionId` | Detalle histórico consolidado | A, `compras.consultar` |
| `POST /recepciones/solicitudes/:solicitudId` | Una recepción consolidada por lote; cuerpo normalizado por `recepcionesService` | CSRF, A, `recepciones.registrar`; auditoría e idempotencia |
| `POST /recepciones/solicitudes/:solicitudId/recepciones/:recepcionId/confirmar` / `.../cancelar` | Confirmar/cancelar borrador consolidado | CSRF, A, `recepciones.registrar` |
| `GET /distribuciones/ordenes`, `GET /distribuciones/ordenes/:ordenId` | Resumen/detalle distribuible | A, `compras.consultar` |
| `GET /distribuciones/recepciones/:recepcionId` | Lote y cantidades disponibles | A, `compras.consultar` |
| `POST /distribuciones/ordenes/:ordenId/asignaciones` | `{ asignaciones: [{ id_recepcion_detalle, id_distribucion, cantidad_actual, cantidad_objetivo, observaciones }] }` | CSRF, A, `distribucion.registrar`; valida relación y límites transaccionalmente |
| `POST /distribuciones/solicitudes/:solicitudId/asignaciones` | Mismo formato para compra consolidada | CSRF, A, `distribucion.registrar` |
| `GET /distribuciones/contratos`, `GET /distribuciones/contratos/:contratoId` | Avance por contrato | A, `compras.consultar` |
| `GET /preparaciones/contratos`, `GET /preparaciones/contratos/:contratoId` | Estado de preparación | A, `compras.consultar` |
| `POST /preparaciones/contratos/:contratoId/avances` | Avance de preparación (líneas, clave de operación y observación conforme a normalizador) | CSRF, A, `preparacion.registrar`; auditoría/idempotencia |
| `GET /embalajes/contratos`, `GET /embalajes/contratos/:contratoId` | Estado y cajas por contrato | A, `compras.consultar` |
| `POST /embalajes/contratos/:contratoId/cajas` | Contenido de nuevas cajas CD y clave de operación | CSRF, A, `embalaje.gestionar` |
| `PUT /embalajes/contratos/:contratoId/cajas/:codigo` | Edita contenido/observación de caja activa | CSRF, A, `embalaje.gestionar` |
| `PATCH /embalajes/contratos/:contratoId/cajas/:codigo/anulacion` | Motivo de anulación | CSRF, A, `embalaje.gestionar` |
| `GET /despachos/contratos`, `GET /despachos/contratos/:contratoId` | Estado y disponibilidad de despacho | A, `compras.consultar` |
| `POST /despachos/contratos/:contratoId/confirmar` | Cantidades/datos de confirmación definidos en `despachoService` | CSRF, A, `despacho.confirmar`; valida stock/preparación y registra salida Kardex |
| `GET /pagos/ordenes`, `GET /pagos/ordenes/:id` | Compras elegibles, resumen de saldo e historial | Conexión local, A, `pagos.consultar` |
| `POST /pagos/ordenes/:id/abonos` | Monto, fecha, método, clave de operación y metadatos de comprobante según servicio | Conexión local, CSRF, A, `pagos.registrar_abono`; límite de saldo/idempotencia |
| `PATCH /pagos/ordenes/:id/abonos/:pagoId` | Datos corregidos y motivo | Conexión local, CSRF, A, `pagos.corregir_abono`; registra corrección |
| `GET /kardex/modelos`, `GET /kardex` | Filtros de modelo, tipo, fecha y referencia | A, `kardex.consultar`; solo consulta |
| `GET /cajas/:codigo`, `GET /cajas/:codigo/qr.svg` | Código CR/CD; ficha protegida o SVG | A, `compras.consultar`; lectura |
| `GET /dashboard/resumen` | Sin cuerpo; indicadores | A, `dashboard.consultar` |
| `GET /auditoria/catalogos`, `GET /auditoria/eventos`, `GET /auditoria/eventos/:eventoId` | Filtros/paginación e ID | A, `auditoria.consultar`; solo lectura |
| `/categorias`, `/disenios`, `/modelos` | GET lista/detalle; POST alta; PUT edición; PATCH `/:id/estado` | A y permisos por operación; escrituras con CSRF; modelo puede cargar imagen |
| `GET /proveedores` | Lista | A, `proveedores.consultar` |
| `/usuarios` | GET catálogos/lista/detalle; POST; PUT `/:id`; PUT `/:id/permisos`; PATCH `/:id/estado`; PATCH `/:id/contrasena` | A + rol administrador + permisos `usuarios.*`; escritura CSRF |
| `GET /integracion/catalogo` | Lista del catálogo local publicado al sistema externo | CORS limitado por configuración; sin autenticación de navegador en router observado |
| `GET /cajas/:codigo` (raíz) | Redirige al destino público configurado de consulta de QR | Controlador `cajasController.redirigir` |

Las rutas de recursos `/categorias`, `/disenios`, etc. se expanden con prefijos del montaje `src/server.js`. El inventario exacto de cada recurso está en los respectivos archivos `src/routes/*Router.js`.

## Integración con PHP Contratos

`src/services/contratoService.js` usa `fetch` contra `process.env.CONTRATOS_API_URL`; borra parámetros previos `id`, `estado_trabajo` y `listado` de la URL base antes de componer cada consulta, exige HTTP(S), envía `Accept: application/json` y aplica timeout (10 s por defecto; 4 s para la consulta opcional de dirección). Para listar contratos escolares consulta los estados `pendiente`, `en_proceso` y `entregado`; para Compras existe también `listado=escolares_en_proceso`. Para obtener un contrato consulta `id`. Valida la forma de los productos, usa `id_modelo_compras` como ID local y verifica que el proveedor externo coincida con el catálogo de Compras.

Se reconocen errores 404 (contrato inexistente o endpoint PHP no encontrado), respuestas no exitosas, timeout 504 y JSON inválido 502. La dirección del colegio es opcional y un fallo produce `null`.

### Diagrama de secuencia comprobable

```mermaid
sequenceDiagram
  actor Usuario
  participant SPA as Navegador (public/js)
  participant API as Express /api/contratos
  participant C as contratoController
  participant S as contratoService
  participant PHP as API PHP externa
  participant DB as MySQL local
  Usuario->>SPA: Consulta colegio o contrato
  SPA->>API: GET /colegios o GET /contratos?id=N
  API->>C: autentica y autoriza
  C->>S: listar/obtener
  S->>PHP: GET CONTRATOS_API_URL?listado=... o ?id=N
  PHP-->>S: JSON
  S->>S: valida contrato/productos y completa catálogo local
  S->>DB: consulta referencias/órdenes locales
  DB-->>S: datos locales
  S-->>C: objeto validado
  C-->>SPA: respuesta JSON
```

El diagrama no describe implementación interna de PHP. Para completar endpoints, autenticación, cuerpo/respuesta exactos y persistencia del otro lado hay que revisar su código.

## Formato y ejemplo anonimizado

Ejemplo de consulta del backend (no requiere datos privados): `GET /api/contratos?id=123`. El router exige sesión y `contratos.consultar`; la respuesta del controlador tiene `success: true` y `data` con contrato y productos ya completados desde el catálogo local. El esquema concreto se define en `contratoService.js` y `catalogoCompraService.js`.

Ejemplo de payload de asignación aceptado por el frontend/backend:

```json
{
  "asignaciones": [
    {
      "id_recepcion_detalle": 10,
      "id_distribucion": 20,
      "cantidad_actual": 0,
      "cantidad_objetivo": 4,
      "observaciones": null
    }
  ]
}
```

IDs y cantidades son ilustrativos; el servidor vuelve a comprobar que las líneas pertenezcan a la orden/lote y que no excedan disponibilidad ni pendientes.

## Archivos PHP necesarios para completar

Se requiere el archivo configurado como `CONTRATOS_API_URL` (`contrato.php`), includes/controladores/modelos que invoca, esquema/consultas relevantes y documentación de autenticación/cabeceras, ejemplos de respuestas reales anonimizadas para lista/detalle y versión/URL del despliegue. No incluir secretos ni datos personales.
