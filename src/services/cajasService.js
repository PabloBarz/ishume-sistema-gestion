import QRCode from 'qrcode';
import { construirUrlCaja, getAppPublicUrl } from '../config/appPublicUrl.js';
import { ETIQUETAS_TIPO_CAJA, analizarCodigoCaja } from '../../public/js/shared/cajasCalculos.js';
import { consultarCajaRecepcion } from './cajaRecepcionConsulta.js';
import { consultarCajaDespacho } from './cajaDespachoConsulta.js';

// Cajas con QR: base común para las cajas de recepción (CR-) y de despacho (CD-).
// - El QR solo contiene la URL pública /cajas/:codigo; los datos se consultan siempre en la base.
// - La consulta es de solo lectura: este servicio no escribe en ninguna tabla.
// - Cada tipo de caja aporta su consultor (Recepciones en la Fase 2, Embalaje en la Fase 3), que
//   devuelve la ficha de la caja a partir de los servicios existentes o null si no existe.

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const NO_ENCONTRADA = 'Caja no encontrada.';
export const TONOS_ESTADO_CAJA = Object.freeze(['neutral', 'info', 'success', 'warning', 'danger']);
const MAX_TEXTO = 500;

// Los códigos se reservan en cajaCodigoService (dentro de la transacción que registra la caja).
export { siguienteCodigoCaja } from './cajaCodigoService.js';

// SVG del QR con la URL pública de la caja. Nivel M: tolera etiquetas algo dañadas sin crecer demasiado.
export function generarQrSvg(url) {
  return QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
}

const texto = (valor) => {
  if (valor == null) return '';
  return String(valor).slice(0, MAX_TEXTO);
};
const celda = valor => (typeof valor === 'number' && Number.isFinite(valor) ? valor : texto(valor));
const lista = valor => (Array.isArray(valor) ? valor : []);

// Ficha común que dibuja la página de consulta, sea cual sea el tipo de caja.
// Solo se conservan campos conocidos y valores simples: la vista nunca recibe estructuras arbitrarias.
export function normalizarFicha(ficha, { tipo, codigo, url }) {
  if (!ficha || typeof ficha !== 'object') return null;
  const tono = TONOS_ESTADO_CAJA.includes(ficha.estado?.tono) ? ficha.estado.tono : 'neutral';
  return {
    tipo, tipo_etiqueta: ETIQUETAS_TIPO_CAJA[tipo], codigo, url,
    estado: { texto: texto(ficha.estado?.texto) || 'Sin estado', tono },
    // Aviso destacado antes de la ficha (por ejemplo, «caja anulada: retira su etiqueta»).
    aviso: texto(ficha.aviso),
    titulo: texto(ficha.titulo),
    subtitulo: texto(ficha.subtitulo),
    resumen: lista(ficha.resumen).map(item => ({ etiqueta: texto(item?.etiqueta), valor: texto(item?.valor) })),
    secciones: lista(ficha.secciones).map(seccion => ({
      titulo: texto(seccion?.titulo), nota: texto(seccion?.nota),
      columnas: lista(seccion?.columnas).map(col => ({ texto: texto(col?.texto), numerica: Boolean(col?.numerica) })),
      filas: lista(seccion?.filas).map(fila => lista(fila).map(celda)),
    })),
    historial: lista(ficha.historial).map(evento => ({
      fecha: texto(evento?.fecha), evento: texto(evento?.evento), detalle: texto(evento?.detalle),
    })),
  };
}

export function createCajasService({ consultores = {}, origenPublico = getAppPublicUrl, generarSvg = generarQrSvg } = {}) {
  // Un código con formato inválido responde igual que uno inexistente: no revela qué códigos existen.
  async function buscar(codigoTexto) {
    const codigo = analizarCodigoCaja(codigoTexto);
    const consultor = codigo ? consultores[codigo.tipo] : null;
    const ficha = consultor ? await consultor(codigo.codigo) : null;
    if (!ficha) throw fail(NO_ENCONTRADA, 404);
    return { codigo, ficha };
  }

  return {
    // La consulta no depende de APP_PUBLIC_URL: si está mal configurada, la ficha se muestra igual sin URL.
    async consultar(codigoTexto) {
      const { codigo, ficha } = await buscar(codigoTexto);
      let url = null;
      try { url = construirUrlCaja(codigo.codigo, origenPublico()); } catch { url = null; }
      return { ...normalizarFicha(ficha, { tipo: codigo.tipo, codigo: codigo.codigo, url }), consultado_en: new Date().toISOString() };
    },

    // Solo genera el QR de una caja existente: el QR nunca se fabrica para códigos arbitrarios.
    // Si el consultor ofrece existe(codigo), se usa esa verificación liviana (una hoja de etiquetas pide un QR por caja).
    async qr(codigoTexto) {
      let codigo = analizarCodigoCaja(codigoTexto);
      const consultor = codigo ? consultores[codigo.tipo] : null;
      if (typeof consultor?.existe === 'function') {
        if (!await consultor.existe(codigo.codigo)) throw fail(NO_ENCONTRADA, 404);
      } else {
        ({ codigo } = await buscar(codigoTexto));
      }
      const url = construirUrlCaja(codigo.codigo, origenPublico());
      return { codigo: codigo.codigo, url, svg: await generarSvg(url) };
    },
  };
}

// Consultores por tipo de caja: recepcion (CR-) desde la Fase 2 y despacho (CD-, Embalaje) desde la Fase 3.
// Un tipo sin consultor respondería 404 a toda consulta.
const CONSULTORES = Object.freeze({ recepcion: consultarCajaRecepcion, despacho: consultarCajaDespacho });

export const cajasService = createCajasService({ consultores: CONSULTORES });
