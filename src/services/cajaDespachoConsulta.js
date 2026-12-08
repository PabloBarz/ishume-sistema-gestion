import { pool as poolPredeterminado } from '../config/db.js';
import { embalajeService } from './embalajeService.js';
import { createSeguimientoService } from './seguimientoService.js';
import { estadoSeguimiento } from '../../public/js/shared/seguimientoCalculos.js';

// Consultor de cajas de despacho (CD-) para la consulta por QR. Solo lectura y siempre con datos actuales:
// arma la ficha común (normalizarFicha en cajasService) con la vista de Embalaje y, si el despacho está
// confirmado, con el Seguimiento. No escribe en ninguna tabla.
// - «Caja anulada» tiene precedencia sobre cualquier otro estado y nunca se confunde con una activa.
// - El historial muestra solo lo que existe en la base: registro, última modificación (una fecha, sin versiones
//   anteriores), anulación, confirmación del despacho y acontecimientos reales del seguimiento.

const TABLA_FALTANTE = 'ER_NO_SUCH_TABLE';
const FORMATO_FECHA = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima' });
const FORMATO_DIA = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeZone: 'UTC' });

const aFecha = (valor) => {
  if (valor == null || valor === '') return null;
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor;
  const texto = String(valor);
  const fecha = new Date(texto.replace(' ', 'T') + (/[zZ]|[+-]\d{2}:\d{2}$/.test(texto) ? '' : '-05:00'));
  return Number.isNaN(fecha.getTime()) ? null : fecha;
};
const fechaTexto = valor => { const fecha = aFecha(valor); return fecha ? FORMATO_FECHA.format(fecha) : ''; };
const fechaIso = valor => aFecha(valor)?.toISOString() || '';
const diaTexto = (valor) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valor ?? ''));
  return m ? FORMATO_DIA.format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))) : '';
};
const unidades = cantidad => `${cantidad} ${cantidad === 1 ? 'unidad' : 'unidades'}`;

export function estadoCajaDespacho(caja, embalaje, seguimiento = null) {
  if (caja.estado === 'Anulada') return { texto: 'Caja anulada', tono: 'danger' };
  if (embalaje.despacho?.estado === 'Confirmado') {
    const estado = seguimiento ? estadoSeguimiento(seguimiento.eventos) : null;
    return { texto: estado ? `Despachada · ${estado}` : 'Despachada', tono: estado === 'Entregado' ? 'success' : 'info' };
  }
  if (embalaje.cerrado) return { texto: `Activa · Despacho ${String(embalaje.despacho.estado).toLowerCase()}`, tono: 'info' };
  return embalaje.estado === 'Embalaje completo'
    ? { texto: 'Activa · Embalaje completo', tono: 'success' }
    : { texto: 'Activa · En embalaje', tono: 'warning' };
}

function textoDespacho(embalaje) {
  const d = embalaje.despacho;
  if (!d) return `${embalaje.codigo_despacho} · pendiente de confirmación`;
  if (d.estado === 'Confirmado') return `${d.codigo} · confirmado${d.fecha_despacho ? ` el ${fechaTexto(d.fecha_despacho)}` : ''}`;
  return `${d.codigo} · ${String(d.estado).toLowerCase()}`;
}

export function construirFichaCajaDespacho({ embalaje, caja, seguimiento = null }) {
  const anulada = caja.estado === 'Anulada';
  const despachado = embalaje.despacho?.estado === 'Confirmado';
  const resumen = [
    { etiqueta: 'Caja', valor: `Caja ${caja.numero_caja} · ${embalaje.cajas_activas} ${embalaje.cajas_activas === 1 ? 'caja activa' : 'cajas activas'} en el contrato` },
    { etiqueta: anulada ? 'Unidades al anular' : 'Unidades en la caja', valor: String(caja.cantidad_total) },
    { etiqueta: 'Colegio', valor: embalaje.colegio || '' },
    { etiqueta: 'Contrato', valor: embalaje.id_contrato_api ? `Contrato ${embalaje.id_contrato_api}` : 'Contrato manual' },
    { etiqueta: 'Fecha de entrega', valor: diaTexto(embalaje.fecha_entrega) },
    { etiqueta: 'Despacho', valor: textoDespacho(embalaje) },
    { etiqueta: 'Estado del embalaje', valor: embalaje.estado },
    { etiqueta: 'Registrada por', valor: caja.responsable || '' },
    { etiqueta: 'Fecha de registro', valor: fechaTexto(caja.fecha_registro) },
    { etiqueta: 'Última modificación', valor: caja.fecha_actualizacion ? fechaTexto(caja.fecha_actualizacion) : 'Sin modificaciones' },
    { etiqueta: 'Observaciones de la caja', valor: caja.observaciones || '' },
  ];
  if (anulada) {
    resumen.push({ etiqueta: 'Anulada por', valor: caja.responsable_anulacion || '' },
      { etiqueta: 'Fecha de anulación', valor: fechaTexto(caja.fecha_anulacion) },
      { etiqueta: 'Motivo de anulación', valor: caja.motivo_anulacion || '' });
  }

  const secciones = [{
    titulo: anulada ? 'Contenido al momento de anular (no cuenta como embalado)' : 'Contenido de la caja',
    columnas: [{ texto: 'Modelo' }, { texto: 'Presentación' }, { texto: 'Unidades', numerica: true }],
    filas: caja.contenidos.map(c => [c.modelo, c.presentacion || '—', c.cantidad]),
  }, {
    titulo: 'Embalaje del contrato',
    nota: `Información del contrato completo, no de esta caja. Solo cuentan las cajas activas.${despachado ? ' Se compara con lo despachado.' : ''}`,
    columnas: [{ texto: 'Modelo' }, { texto: despachado ? 'Despachado' : 'A despachar', numerica: true }, { texto: 'Embalado', numerica: true }, { texto: 'Pendiente', numerica: true }],
    filas: embalaje.modelos.filter(m => m.cantidad_a_despachar || m.cantidad_embalada)
      .map(m => [m.modelo, m.cantidad_a_despachar, m.cantidad_embalada, m.cantidad_pendiente]),
  }];
  if (despachado) {
    secciones.push({
      titulo: 'Seguimiento del despacho',
      nota: seguimiento ? '' : 'No se pudo cargar el seguimiento del despacho.',
      columnas: [{ texto: 'Paso' }, { texto: 'Estado' }, { texto: 'Fecha' }],
      filas: (seguimiento?.pasos || []).map(p => [p.etiqueta, p.evento ? 'Registrado' : 'Pendiente', p.evento ? fechaTexto(p.evento.fecha_evento) : '—']),
    });
  }

  const historial = [{ fecha: fechaIso(caja.fecha_registro), evento: 'Caja registrada',
    detalle: `Caja ${caja.numero_caja} · ${unidades(caja.contenidos.reduce((s, c) => s + c.cantidad, 0))}${caja.responsable ? ` · ${caja.responsable}` : ''}` }];
  if (caja.fecha_actualizacion) {
    historial.push({ fecha: fechaIso(caja.fecha_actualizacion), evento: 'Última modificación',
      detalle: 'Solo se conserva la fecha de la última modificación; el contenido mostrado es el actual.' });
  }
  if (anulada) {
    historial.push({ fecha: fechaIso(caja.fecha_anulacion), evento: 'Caja anulada',
      detalle: [caja.responsable_anulacion, caja.motivo_anulacion].filter(Boolean).join(' · ') });
  }
  if (despachado) {
    historial.push({ fecha: fechaIso(embalaje.despacho.fecha_despacho), evento: 'Despacho confirmado',
      detalle: `${embalaje.despacho.codigo}${embalaje.despacho.responsable ? ` · ${embalaje.despacho.responsable}` : ''}` });
    for (const e of seguimiento?.eventos || []) {
      historial.push({ fecha: fechaIso(e.fecha_evento), evento: e.etiqueta || e.tipo,
        detalle: [e.responsable, e.receptor_nombre ? `Recibió: ${e.receptor_nombre}` : '', e.conformidad].filter(Boolean).join(' · ') });
    }
  }
  historial.sort((a, b) => (a.fecha && b.fecha ? a.fecha.localeCompare(b.fecha) : a.fecha ? -1 : b.fecha ? 1 : 0));

  return {
    estado: estadoCajaDespacho(caja, embalaje, seguimiento),
    aviso: anulada ? 'Esta caja fue anulada y no forma parte del embalaje: retira su etiqueta.' : '',
    titulo: `Caja ${caja.numero_caja} · ${embalaje.colegio || 'Colegio sin nombre'}`,
    subtitulo: embalaje.codigo_despacho,
    resumen,
    secciones,
    historial,
  };
}

// El seguimiento se lee con el servicio existente, sin consultar la dirección en la API de Contratos.
const seguimientoSinDireccion = createSeguimientoService({ consultarDireccion: async () => null });

export function createConsultorCajaDespacho({ pool = poolPredeterminado, embalaje = embalajeService, seguimiento = seguimientoSinDireccion } = {}) {
  async function ubicar(codigo) {
    try {
      const [[fila]] = await pool.query('/* cajas:ubicar_caja_despacho */ SELECT id_contrato FROM despacho_cajas WHERE codigo=?', [codigo]);
      return fila ? Number(fila.id_contrato) : null;
    } catch (error) {
      if (error?.code === TABLA_FALTANTE) return null;
      throw error;
    }
  }

  async function consultarCajaDespacho(codigo) {
    const idContrato = await ubicar(codigo);
    if (!idContrato) return null;
    const vista = await embalaje.obtenerContrato(idContrato);
    const caja = vista.cajas.find(c => c.codigo === codigo);
    if (!caja) return null;
    let datosSeguimiento = null;
    if (vista.despacho?.estado === 'Confirmado') {
      try { datosSeguimiento = await seguimiento.obtenerContrato(idContrato); } catch { datosSeguimiento = null; }
    }
    return construirFichaCajaDespacho({ embalaje: vista, caja, seguimiento: datosSeguimiento });
  }
  // Verificación liviana para generar el QR: una sola consulta.
  consultarCajaDespacho.existe = async codigo => Boolean(await ubicar(codigo));
  return consultarCajaDespacho;
}

export const consultarCajaDespacho = createConsultorCajaDespacho();
