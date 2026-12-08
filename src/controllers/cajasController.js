import { cajasService as servicioPredeterminado } from '../services/cajasService.js';
import { analizarCodigoCaja, rutaConsultaCaja } from '../../public/js/shared/cajasCalculos.js';

// Consulta de cajas por QR: solo lectura. La autenticación y el permiso se validan en el router.
export function createCajasController(cajasService = servicioPredeterminado) {
  async function responder(res, accion) {
    try { res.set('Cache-Control', 'no-store').json({ success: true, data: await accion() }); }
    catch (error) {
      if (!error.status) console.error('Cajas:', error);
      res.status(error.status || 500).set('Cache-Control', 'no-store').json({ success: false,
        message: error.status ? error.message : 'No se pudo consultar la caja.' });
    }
  }

  return {
    consultar: (req, res) => responder(res, () => cajasService.consultar(req.params.codigo)),

    async qr(req, res) {
      try {
        const { svg } = await cajasService.qr(req.params.codigo);
        // SVG generado por el servidor; se impide interpretarlo con otro tipo o ejecutar contenido incrustado.
        res.set({
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        }).send(svg);
      } catch (error) {
        if (!error.status) console.error('Cajas (QR):', error);
        res.status(error.status || 500).set('Cache-Control', 'no-store').json({ success: false,
          message: error.status ? error.message : 'No se pudo generar el QR de la caja.' });
      }
    },

    // Destino del QR (/cajas/:codigo). No consulta ni expone datos: solo lleva a la vista de la SPA,
    // que exige sesión y permiso. Un texto que no es código de caja sigue al 404 general.
    redirigir(req, res, next) {
      const codigo = analizarCodigoCaja(req.params.codigo);
      if (!codigo) return next();
      res.set('Cache-Control', 'no-store').redirect(302, `/${rutaConsultaCaja(codigo.codigo)}`);
    },
  };
}

export const cajasController = createCajasController();
