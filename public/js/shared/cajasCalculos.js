// Cajas con QR: criterio único de códigos para backend y frontend.
// CR- identifica una caja física recibida del proveedor; CD- una caja preparada para el colegio.
// El código es solo un identificador: no autoriza nada ni guarda datos de la caja.

export const PREFIJOS_CAJA = Object.freeze({ CR: 'recepcion', CD: 'despacho' });
export const ETIQUETAS_TIPO_CAJA = Object.freeze({ recepcion: 'Caja de recepción', despacho: 'Caja de despacho' });
// Seis dígitos como mínimo (CR-000001); crece sin cortar si se superan. 12 dígitos es el máximo aceptado.
export const DIGITOS_CODIGO_CAJA = 6;
const MAX_DIGITOS = 12;
const PATRON_CODIGO = /^(CR|CD)-(\d{6,12})$/;

export function formatearCodigoCaja(prefijo, numero) {
  if (!Object.hasOwn(PREFIJOS_CAJA, prefijo)) throw new Error('Prefijo de caja inválido.');
  const valor = Number(numero);
  if (!Number.isSafeInteger(valor) || valor < 1 || String(valor).length > MAX_DIGITOS) {
    throw new Error('Número de caja inválido.');
  }
  return `${prefijo}-${String(valor).padStart(DIGITOS_CODIGO_CAJA, '0')}`;
}

// Devuelve { codigo, prefijo, tipo, numero } o null si el texto no es un código de caja válido.
// Acepta minúsculas y espacios alrededor (código digitado a mano) y devuelve la forma canónica.
export function analizarCodigoCaja(texto) {
  if (typeof texto !== 'string' || texto.length > 40) return null;
  const coincidencia = PATRON_CODIGO.exec(texto.trim().toUpperCase());
  if (!coincidencia) return null;
  const [, prefijo, digitos] = coincidencia;
  const numero = Number(digitos);
  if (!Number.isSafeInteger(numero) || numero < 1) return null;
  const codigo = formatearCodigoCaja(prefijo, numero);
  // Un mismo número con ceros extra (CR-0000001) no es otra caja: solo se acepta la forma canónica.
  if (codigo !== `${prefijo}-${digitos}`) return null;
  return { codigo, prefijo, tipo: PREFIJOS_CAJA[prefijo], numero };
}

// Ruta interna de la SPA que consulta una caja (destino de /cajas/:codigo).
export function rutaConsultaCaja(codigo) {
  return `#/cajas?codigo=${encodeURIComponent(codigo)}`;
}

// ── Cajas de recepción (CR-): validación común del editor y del backend ──────────────────────────
// Una caja agrupa unidades de uno o varios modelos del mismo lote. Para cada modelo se indica cuántas
// unidades llegaron en la caja y cuántas de ellas están dañadas o son de un modelo incorrecto; las
// conformes son el resto. En reposiciones todas las unidades son conformes y solo se indica la cantidad.
//   recepción:  { observaciones?, contenidos: [{ id_orden_detalle, cantidad_recibida, cantidad_danada, cantidad_incorrecta }] }
//   reposición: { observaciones?, contenidos: [{ id_modelo, cantidad }] }
//   despacho (CD-, módulo Embalaje): misma forma que reposición; cantidad = unidades embaladas.
// El resultado normalizado usa `clave` (id_orden_detalle o id_modelo) y las cuatro cantidades.

export const LIMITES_CAJAS = Object.freeze({ cajas: 200, contenidos: 100, cantidad: 1000000, observaciones: 255 });
export const MODOS_CAJA = Object.freeze({ recepcion: 'id_orden_detalle', reposicion: 'id_modelo', despacho: 'id_modelo' });

const errorCajas = message => Object.assign(new Error(message), { status: 400 });
const entero = valor => (valor === '' || valor == null || typeof valor === 'boolean' ? NaN : Number(valor));
const cantidadCaja = valor => Number.isSafeInteger(valor) && valor >= 0 && valor <= LIMITES_CAJAS.cantidad;

function observacionCaja(valor, numero) {
  if (valor == null || valor === '') return null;
  if (typeof valor !== 'string' || valor.trim().length > LIMITES_CAJAS.observaciones) {
    throw errorCajas(`La observación de la caja ${numero} admite hasta ${LIMITES_CAJAS.observaciones} caracteres.`);
  }
  return valor.trim() || null;
}

// Devuelve las cajas normalizadas en el orden recibido (numero 1..n) o lanza un error con status 400.
export function normalizarCajas(cajas, modo, campoRecepcion = MODOS_CAJA[modo]) {
  const campo = modo === 'recepcion' ? campoRecepcion : MODOS_CAJA[modo];
  if (!campo) throw errorCajas('Tipo de registro de cajas inválido.');
  if (!Array.isArray(cajas) || !cajas.length) throw errorCajas('Registra al menos una caja.');
  if (cajas.length > LIMITES_CAJAS.cajas) throw errorCajas(`Se admiten hasta ${LIMITES_CAJAS.cajas} cajas por registro.`);
  return cajas.map((caja, indice) => {
    const numero = indice + 1;
    if (!caja || typeof caja !== 'object' || Array.isArray(caja)) throw errorCajas(`La caja ${numero} no es válida.`);
    const contenidos = caja.contenidos;
    if (!Array.isArray(contenidos) || !contenidos.length) throw errorCajas(`La caja ${numero} no tiene modelos.`);
    if (contenidos.length > LIMITES_CAJAS.contenidos) throw errorCajas(`La caja ${numero} tiene demasiados modelos.`);
    const vistos = new Set();
    return {
      numero,
      observaciones: observacionCaja(caja.observaciones, numero),
      contenidos: contenidos.map((contenido) => {
        const clave = entero(contenido?.[campo]);
        if (!Number.isSafeInteger(clave) || clave < 1) throw errorCajas(`La caja ${numero} tiene un modelo inválido.`);
        if (vistos.has(clave)) throw errorCajas(`La caja ${numero} repite un modelo: suma sus cantidades en una sola fila.`);
        vistos.add(clave);
        if (modo === 'reposicion' || modo === 'despacho') {
          const cantidad = entero(contenido.cantidad);
          if (!cantidadCaja(cantidad) || cantidad < 1) throw errorCajas(`Revisa las cantidades de la caja ${numero}.`);
          return { clave, cantidad_recibida: cantidad, cantidad_conforme: cantidad, cantidad_danada: 0, cantidad_incorrecta: 0 };
        }
        const recibida = entero(contenido.cantidad_recibida);
        const danada = contenido.cantidad_danada == null ? 0 : entero(contenido.cantidad_danada);
        const incorrecta = contenido.cantidad_incorrecta == null ? 0 : entero(contenido.cantidad_incorrecta);
        if (![recibida, danada, incorrecta].every(cantidadCaja) || recibida < 1) throw errorCajas(`Revisa las cantidades de la caja ${numero}.`);
        if (danada + incorrecta > recibida) {
          throw errorCajas(`En la caja ${numero}, las unidades dañadas e incorrectas no pueden superar las que llegaron.`);
        }
        const conforme = recibida - danada - incorrecta;
        if (contenido.cantidad_conforme != null && entero(contenido.cantidad_conforme) !== conforme) {
          throw errorCajas(`En la caja ${numero}, las conformes deben ser las que llegaron menos las dañadas e incorrectas.`);
        }
        return { clave, cantidad_recibida: recibida, cantidad_conforme: conforme, cantidad_danada: danada, cantidad_incorrecta: incorrecta };
      }),
    };
  });
}

// Totales por clave (id_orden_detalle o id_modelo) de un conjunto de cajas normalizadas.
export function totalizarCajas(cajas) {
  const totales = new Map();
  for (const caja of cajas) {
    for (const c of caja.contenidos) {
      const t = totales.get(c.clave) || { cantidad_recibida: 0, cantidad_conforme: 0, cantidad_danada: 0, cantidad_incorrecta: 0 };
      t.cantidad_recibida += c.cantidad_recibida;
      t.cantidad_conforme += c.cantidad_conforme;
      t.cantidad_danada += c.cantidad_danada;
      t.cantidad_incorrecta += c.cantidad_incorrecta;
      totales.set(c.clave, t);
    }
  }
  return totales;
}

const CAMPOS_TOTAL = Object.freeze([
  ['cantidad_recibida', 'llegaron'], ['cantidad_conforme', 'conformes'],
  ['cantidad_danada', 'dañadas'], ['cantidad_incorrecta', 'de modelo incorrecto'],
]);

// La suma de las cajas debe coincidir EXACTAMENTE con cada línea del lote, campo por campo,
// y las cajas no pueden contener modelos que no están en el lote.
// lineas: [{ clave, cantidad_recibida, cantidad_conforme, cantidad_danada, cantidad_incorrecta, nombre? }]
export function verificarCajasContraLineas(cajas, lineas) {
  const totales = totalizarCajas(cajas);
  const claves = new Set(lineas.map(linea => linea.clave));
  for (const clave of totales.keys()) {
    if (!claves.has(clave)) throw errorCajas('Una caja contiene un modelo que no forma parte de este registro.');
  }
  for (const linea of lineas) {
    const total = totales.get(linea.clave);
    const nombre = linea.nombre ? ` de «${linea.nombre}»` : '';
    if (!total) throw errorCajas(`Las unidades${nombre} no están asignadas a ninguna caja.`);
    for (const [campo, texto] of CAMPOS_TOTAL) {
      if (total[campo] !== Number(linea[campo] || 0)) {
        throw errorCajas(`Las cajas suman ${total[campo]} unidades ${texto}${nombre}, pero el registro indica ${Number(linea[campo] || 0)}.`);
      }
    }
  }
  return totales;
}

// Ruta interna de la vista de etiquetas de un lote; con `codigo`, solo la etiqueta de esa caja.
export function rutaEtiquetasCajas(idOrden, idRecepcion, codigo = null, idSolicitud = null) {
  const params = new URLSearchParams({ recepcion: String(idRecepcion) });
  if (idSolicitud != null) params.set('solicitud', String(idSolicitud));
  else params.set('orden', String(idOrden));
  if (codigo) params.set('caja', codigo);
  return `#/cajas/etiquetas?${params}`;
}

// Ruta de las etiquetas de las cajas CD- activas de un contrato; con `codigo`, solo la de esa caja.
export function rutaEtiquetasContrato(idContrato, codigo = null) {
  const params = new URLSearchParams({ contrato: String(idContrato) });
  if (codigo) params.set('caja', codigo);
  return `#/cajas/etiquetas?${params}`;
}
