import { dashboardService, PERIODOS, PERIODO_PREDETERMINADO } from '../services/dashboardService.js';
import { getAuthRuntime } from '../services/authRuntime.js';

// Las secciones del Dashboard respetan los permisos de los módulos que resumen.
export const PERMISO_COMPRAS = 'compras.consultar';
export const PERMISO_INVENTARIO = 'kardex.consultar';

async function permisoRuntime(idUsuario, codigo) {
  const runtime = getAuthRuntime();
  if (!runtime) throw Object.assign(new Error('Autenticación no configurada.'), { status: 503 });
  return runtime.service.hasPermission(idUsuario, codigo);
}

export function crearDashboardController({ servicio = dashboardService, tienePermiso = permisoRuntime } = {}) {
  return {
    async resumen(req, res) {
      const periodo = req.query?.periodo ?? PERIODO_PREDETERMINADO;
      if (typeof periodo !== 'string' || !Object.hasOwn(PERIODOS, periodo)) {
        return res.status(400).json({ success: false, message: 'El periodo debe ser hoy, 7d o 30d.' });
      }
      res.set('Cache-Control', 'no-store');
      try {
        const idUsuario = req.auth?.id_usuario;
        const [compras, inventario] = await Promise.all([
          tienePermiso(idUsuario, PERMISO_COMPRAS),
          tienePermiso(idUsuario, PERMISO_INVENTARIO),
        ]);
        const data = await servicio.obtenerResumen({ periodo, compras: compras === true, inventario: inventario === true });
        return res.json({ success: true, data });
      } catch (error) {
        console.error('Resumen del Dashboard:', error);
        const status = error.status === 503 ? 503 : 500;
        return res.status(status).json({ success: false, message: 'No se pudo consultar el resumen del Dashboard.' });
      }
    },
  };
}

export const dashboardController = crearDashboardController();
