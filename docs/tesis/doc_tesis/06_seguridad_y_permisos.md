# 06. Seguridad y permisos

## Controles observados

| Área | Implementación localizada | Alcance / límite |
|---|---|---|
| Autenticación | `src/services/authService.js`, `authRuntime.js`, `src/middleware/authentication.js` | JWT firmado HS256 en cookie `HttpOnly`; fila de sesión con hash del identificador de sesión; sesión comprobada contra usuario/persona/rol activos y no revocada. |
| Contraseñas | `bcrypt` en autenticación/administración y bootstrap | Se almacenan hashes, no contraseña en texto según implementación. No se inspeccionó base activa. |
| Configuración JWT | `src/config/authConfig.js` | Requiere `JWT_SECRET` de al menos 32 bytes; valida `AUTH_COOKIE_SAME_SITE`; cookie `Secure` por producción o ajuste y fuerza Secure con `SameSite=None`. |
| Permisos | `public/js/shared/permisosCatalogo.js`, `database/ishume_inserts_seguridad.sql`, `src/services/authRuntime.js` | Cada ruta protegida declara permiso central; runtime falla si el código no está en catálogo. Roles base: administrador, consulta y operador de confianza; este último recibe escrituras individualmente. |
| CSRF/origen | `csrfProtection` en `src/middleware/authentication.js` | Para métodos de escritura rechaza `Sec-Fetch-Site: cross-site` y compara Origin/Referer con Host. Es una defensa complementaria; no sustituye configuración correcta de cookies/origen. |
| Acceso a Pagos | `src/routes/pagosRouter.js` | El router rechaza conexiones cuyo `remoteAddress` no sea loopback y rechaza origen cross-site. Detrás de proxy debe validarse cómo se presenta el socket; el requisito podría impedir acceso remoto intencionalmente. |
| SQL | Servicios consultados usan `pool.execute/query` con parámetros | Este patrón reduce inyección en consultas parametrizadas; no se auditó exhaustivamente cada interpolación SQL del proyecto. |
| Carga/archivos | `modelImageUpload.js`, `modelImageService.js`, `archivoPagoService.js`, servicio de cotizaciones y evidencias | Hay restricciones de tipo/tamaño y rutas controladas en esos servicios; revisar archivos por política completa antes de afirmar protección integral. |
| QR | `cajasService.js`, `appPublicUrl.js` | El QR construye URL pública con código; la ficha real requiere consulta autenticada. El código no incorpora todos los datos de caja. |
| Auditoría | `middleware/auditoria.js`, `services/auditoriaService.js`, tabla/triggers `auditoria_eventos` | Registra acciones y denegaciones; protege privacidad omitiendo cuerpos y credenciales. Eventos guardados transaccionalmente cuando corresponde; el esquema bloquea UPDATE/DELETE. |
| Errores | `src/server.js` y controladores | Handler general emite mensaje genérico 500; servicios traducen errores esperados a estados/mensajes. La consola del servidor aún recibe el objeto error. |
| Entorno | `.env.example`, `src/config/*` | Variables requeridas configurables; `.env` es local y no se inspeccionó ni debe divulgarse. |

## Sesión y autorización

`authService` valida usuario, persona y rol activos; comprueba el hash del JTI almacenado en `sesiones_usuario`; calcula permisos por rol y excepciones individuales. `requireAdministrator` limita administración de usuarios. Rutas de escritura combinan permiso, CSRF y, en dominios auditados, middleware de auditoría.

El código observado crea la sesión con expiración amplia (`9999-12-31`) y el JWT se firma sin `expiresIn` visible en esa operación. Por ello, la expiración práctica depende de revocación/cierre y validación en base; no describir como expiración automática corta sin modificar o demostrar ese flujo.

## Riesgos/pendientes por comprobar

- No se ejecutó auditoría dinámica, escaneo de dependencias ni pentest.
- No se verificaron TLS, cabeceras de producción, proxy de confianza, límites globales de solicitudes, política CORS completa ni copias de seguridad del despliegue.
- La llamada a PHP usa URL/timeout y parseo JSON; el código revisado no muestra token de autenticación explícito en los headers de `fetch`. Confirmar si la API está protegida por red u otro mecanismo y documentarlo con el PHP/infraestructura.
- Verificar que el usuario MySQL de la aplicación tenga privilegios mínimos; el SQL requiere privilegio TRIGGER para instalación, pero runtime no debería necesitar privilegios DDL.
- Confirmar protección de documentos y permisos de almacenamiento fuera de `public/`; no publicar rutas internas ni archivos de pago.
- Comprobar política de rotación/almacenamiento de `JWT_SECRET` y secretos en CI/servidor. No registrar `.env`.

La evidencia permite describir controles presentes, pero no declarar el sistema «seguro» sin revisión de configuración productiva y pruebas técnicas.
