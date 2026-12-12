# 01. Arquitectura del sistema

## Alcance y componentes

ISHUME está implementado como aplicación web cliente-servidor. El servidor es Node.js con Express; el frontend servido desde `public/` es una SPA modular que resuelve pantallas mediante rutas hash; MySQL guarda operaciones locales. El backend consulta además una API del sistema externo PHP de Contratos.

```mermaid
flowchart TB
  subgraph Navegador
    V[HTML views]
    JS[JavaScript modules]
    CSS[CSS]
    V --> JS
    CSS --> V
  end
  subgraph Aplicación_Node
    SRV[src/server.js / Express]
    MW[Autenticación · permiso · CSRF/origen · auditoría]
    RT[Routers]
    CT[Controladores]
    SV[Servicios de dominio]
    CFG[Configuración y pool mysql2]
    SRV --> MW --> RT --> CT --> SV
    CFG --> SV
  end
  MYSQL[(MySQL bd_ishume)]
  PHP[API PHP de Contratos<br/>fuera de este repositorio]
  JS -->|fetch HTTP JSON| SRV
  SV -->|consultas parametrizadas/transacciones| MYSQL
  SV -->|GET y JSON| PHP
```

## Responsabilidades

| Capa | Ubicación | Responsabilidad comprobada |
|---|---|---|
| Servidor | `src/server.js` | Carga `.env`, configura middleware, sirve `public/`, monta routers API, página de QR y manejadores 404/error. |
| Navegación | `public/js/router.js`, `public/js/app.js`, `public/js/auth.js` | Resuelve rutas hash, carga vistas/módulos y aplica restricciones de navegación según permisos. |
| Vista y presentación | `public/views/`, `public/js/`, `public/css/` | Formularios, tablas, modales, controles, llamadas HTTP y presentación de resultados. |
| Rutas | `src/routes/*Router.js` | Define URL/método y middleware previo al controlador. |
| Controladores | `src/controllers/` | Lee parámetros HTTP, llama al servicio y adapta respuesta/errores. |
| Servicios | `src/services/` | Reglas de negocio, SQL, transacciones, concurrencia e idempotencia según el dominio. |
| Middleware | `src/middleware/` | Autenticación, CSRF/origen, carga de imágenes y auditoría. |
| Persistencia | `src/config/db.js`, `database/` | Pool `mysql2/promise`, zona horaria -05:00 y esquema MySQL. |
| Integración | `src/services/contratoService.js` | Llama a `CONTRATOS_API_URL`, espera JSON y normaliza errores de transporte/HTTP. |

## Flujo de datos típico

1. `public/js/router.js` obtiene la ruta hash, solicita una vista HTML e importa su módulo.
2. El módulo de vista usa utilidades frontend para llamar `/api/...` con `fetch` y credenciales de sesión.
3. Express recibe JSON, cookies y archivos cuando el router así lo configura.
4. Router aplica autenticación, permiso y controles de origen/CSRF; si corresponde, establece contexto de auditoría.
5. Controlador valida parámetros de transporte y delega al servicio.
6. Servicio aplica reglas y consulta MySQL usando el pool. Las operaciones críticas usan transacciones y bloqueos según la función.
7. Para datos de contratos/colegios, `contratoService` realiza una llamada HTTP a la API PHP configurada.
8. El controlador retorna JSON (frecuentemente `{ success, data }` o un campo `error`/`message`); la UI actualiza la pantalla.

## Módulos presentes

Compras (`compraMasiva`, contratos/pedidos y órdenes), Recepciones, incidencias/reposiciones, cajas CR y consulta QR, Distribución, Preparación, Embalaje/cajas CD, Despacho y seguimientos/evidencias, Pagos, Catálogo, Kardex, Dashboard, Autenticación, Administración de usuarios/permisos y Auditoría. Sus pantallas hash están registradas en `public/js/router.js`; los endpoints y limitaciones se describen por separado.

## Despliegue observado

`src/server.js` escucha `PORT || 3000` en `0.0.0.0`; sirve `public/` y archivos de modelos bajo `/uploads/modelos` mediante middleware propio. La configuración de la URL pública de QR se valida con `verificarAppPublicUrl()`. No se encontró en este repositorio definición de proxy inverso, contenedor, pipeline de despliegue ni topología de producción.

## Dependencia externa PHP

El código Node solo configura una URL `CONTRATOS_API_URL`, cuyo valor de ejemplo termina en `/api/contrato.php`. La llamada enviada incluye consulta por ID (`?id=...`) o petición para listar contratos según el servicio y espera JSON. El PHP no forma parte del repositorio; por tanto, no se puede confirmar aquí su autenticación, validación interna, tablas, formato completo ni reglas propias.
