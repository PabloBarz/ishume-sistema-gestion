import multer from 'multer';
import { MAX_BYTES_EVIDENCIA, MAX_EVIDENCIAS } from '../../public/js/shared/seguimientoCalculos.js';

// Evidencias del seguimiento: formulario multipart con un campo «datos» (JSON) y hasta 5 archivos «evidencias».
// Se reciben en memoria para validar su contenido real antes de escribir en disco.
// En la ruta va después de csrfProtection, requireAuthentication y requirePermission: sin sesión no se procesa la subida.
const parser = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8', // conserva tildes y ñ en los nombres de archivo
  limits: {
    fileSize: MAX_BYTES_EVIDENCIA,
    files: MAX_EVIDENCIAS,
    fields: 1,
    parts: MAX_EVIDENCIAS + 1,
    fieldNameSize: 64,
    fieldSize: 16 * 1024,
  },
}).array('evidencias', MAX_EVIDENCIAS);

const MENSAJES = {
  LIMIT_FILE_SIZE: 'Cada evidencia puede pesar como máximo 10 MB.',
  LIMIT_FILE_COUNT: `Adjunta como máximo ${MAX_EVIDENCIAS} evidencias.`,
  LIMIT_UNEXPECTED_FILE: `Adjunta como máximo ${MAX_EVIDENCIAS} evidencias en el campo «evidencias».`,
};

export function recibirEvidencias(req, res, next) {
  parser(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ success: false,
        message: MENSAJES[error.code] || 'El formulario excede los límites permitidos.' });
    }
    return res.status(400).json({ success: false, message: 'No se pudo procesar el formulario enviado.' });
  });
}
