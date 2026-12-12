# ISHUME — Sistema web de gestión

Sistema web interno para apoyar la gestión de compras, recepción de materiales, inventario y despacho de la productora audiovisual ISHUME. La implementación del repositorio utiliza una aplicación Node.js/Express, una interfaz SPA en JavaScript y una base MySQL. Consulta la [documentación técnica de tesis](docs/tesis/README.md) para conocer el alcance y las evidencias de código.

## Problema y alcance

El sistema centraliza el armado y seguimiento de pedidos/órdenes a proveedores, la recepción por lotes, incidencias y reposiciones, la clasificación física por colegio, la preparación, el embalaje en cajas, los pagos a proveedores y el despacho. Además ofrece catálogo, consulta de movimientos de inventario, autenticación, administración de permisos y auditoría.

El repositorio contiene el cliente Node de integración con el sistema PHP de Contratos, pero no contiene el código PHP. No se afirma aquí cómo persiste o calcula datos el sistema externo.

## Tecnologías

- Node.js (el proyecto no fija una versión mínima en `package.json`; usar una versión compatible con dependencias actuales).
- Express 5, JavaScript ES modules.
- MySQL 8.0.16+ según comentarios del esquema (CHECK y JSON).
- `mysql2/promise`, `bcrypt`, `jsonwebtoken`, `cookie-parser`, `multer`, `qrcode`, `jspdf` y `jspdf-autotable`.
- Frontend sin framework declarado: HTML, CSS y JavaScript modular; navegación SPA por hash.

## Arquitectura resumida

`public/` entrega la SPA. `src/server.js` monta recursos estáticos, middleware Express y routers `/api/*`. Los routers aplican autenticación, permisos, protección de origen/CSRF y auditoría según operación. Los controladores traducen HTTP a llamadas de servicios; `src/services/` contiene consultas y reglas de negocio. `src/config/db.js` crea el pool MySQL. `src/services/contratoService.js` consulta la API PHP configurada en `CONTRATOS_API_URL`.

```mermaid
flowchart LR
  U[Usuario navegador] --> SPA[SPA HTML CSS JS<br/>public/]
  SPA -->|HTTP JSON /api| E[Express<br/>src/server.js]
  E --> R[Routers y middleware]
  R --> C[Controladores]
  C --> S[Servicios]
  S --> DB[(MySQL bd_ishume)]
  S -->|GET JSON| PHP[API PHP de Contratos<br/>repositorio externo]
```

## Estructura principal

- `src/server.js`: servidor HTTP, middleware y montaje de rutas.
- `src/routes/`, `src/controllers/`, `src/services/`, `src/middleware/`, `src/config/`: backend.
- `public/index.html`, `public/views/`, `public/js/`, `public/css/`: aplicación de navegador.
- `database/`: esquema unificado y scripts de datos iniciales.
- `scripts/create-admin.js`: bootstrap del primer administrador.
- `tests/`: pruebas Node; algunas pruebas de integración requieren archivos/entorno de prueba aislado.
- `docs/`: documentos técnicos existentes y documentación de tesis.

## Requisitos y ejecución local

Requisitos comprobables: Node.js, npm y un servidor MySQL compatible. El repositorio no incluye versión de Node obligatoria, Dockerfile ni script de migración. En PowerShell, desde la raíz:

```powershell
npm install
Copy-Item .env.example .env
# Completar .env con valores locales y secretos propios
npm start
```

El comando de inicio real es `node src/server.js` (`npm start`). La aplicación escucha en el puerto `PORT` (por defecto 3000) y en `0.0.0.0`.

### Base de datos

El esquema declara que se instala desde cero en una base nueva, en este orden: `database/ishume_bd_unificada.sql`, `database/ishume_inserts_seguridad.sql`, `database/ishume_insert_proveedores.sql`, `database/ishume_inserts_catalogo.sql`; luego se crea el primer administrador con `node scripts/create-admin.js`. El SQL advierte que no migra datos existentes y no debe ejecutarse sobre una base con datos. Para una base ya instalada, revisar el estado con respaldo y el procedimiento del equipo; este README no prescribe una migración inexistente.

### Variables de entorno

`DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_PORT`, `PORT`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `AUTH_COOKIE_NAME`, `AUTH_COOKIE_SAME_SITE`, `AUTH_COOKIE_SECURE`, `CONTRATOS_API_URL`, `PUBLIC_BASE_URL`, `APP_PUBLIC_URL` y, cuando corresponda, `APP_PUBLIC_URL_ALLOW_HTTP`. `.env.example` solo enumera la configuración; nunca publiques `.env`. No copiar credenciales reales a documentación.

## Módulos comprobados en el código

Compras y órdenes, cotizaciones y aprobación, Recepciones y cajas CR, incidencias/reposiciones, Distribución, Preparación, Embalaje y cajas CD, Despacho y seguimiento/evidencias, Pagos, catálogo, Kardex de consulta, Dashboard, autenticación, usuarios/permisos y auditoría. La presencia de una ruta no garantiza que un despliegue tenga el esquema y configuración necesarios; ver [requisitos y pruebas](docs/tesis/05_requisitos_y_pruebas.md) y [pendientes](docs/tesis/08_evidencias_pendientes.md).

## Seguridad y límites conocidos

La aplicación implementa JWT en cookie `HttpOnly`, sesiones revocables en MySQL, contraseñas con bcrypt, permisos por catálogo, comprobación de origen para operaciones de escritura y consultas con parámetros en servicios inspeccionados. Pagos restringe el acceso a conexión local. El nivel de seguridad del despliegue no puede certificarse solo por lectura estática: faltan pruebas de configuración productiva, infraestructura, TLS, copias de seguridad y revisión de dependencias. No guardar secretos en el repositorio.

## Documentación adicional

- [Índice de documentación técnica para tesis](docs/tesis/README.md)
- [API e integración PHP–Node](docs/tesis/03_api_integracion.md)
- [Base de datos](docs/tesis/02_base_datos.md)
- [Seguridad y permisos](docs/tesis/06_seguridad_y_permisos.md)
- Documentos existentes: `docs/CONTRATOS.md`, `docs/DISTRIBUCION.md`, `docs/PREPARACION.md`, `docs/DESPACHO.md`, `docs/PERMISOS.md`, `docs/API-INTEGRACION-CATALOGO.md`.
