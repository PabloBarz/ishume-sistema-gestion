// Cumplimiento de una orden de compra: criterio único para backend y frontend.
// cumplidas = conformes originales + conformes de reposición, limitado por lo solicitado
// en cada línea, para que una reposición de un modelo no complete otro modelo.

const cantidad = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
};

export function cumplimientoLinea(linea = {}) {
  const solicitadas = cantidad(linea.cantidad_pedida);
  const conformesOriginales = cantidad(linea.cantidad_conforme_original);
  const conformesReposicion = cantidad(linea.cantidad_conforme_reposicion);
  const cumplidas = Math.min(conformesOriginales + conformesReposicion, solicitadas);
  return {
    cantidad_pedida: solicitadas,
    cantidad_conforme_original: conformesOriginales,
    cantidad_conforme_reposicion: conformesReposicion,
    cantidad_cumplida: cumplidas,
    cantidad_por_completar: solicitadas - cumplidas,
  };
}

export function resumirCumplimiento(lineas = []) {
  const resumen = { cantidad_pedida: 0, cantidad_conforme_original: 0, cantidad_conforme_reposicion: 0,
    cantidad_cumplida: 0, cantidad_por_completar: 0 };
  for (const linea of Array.isArray(lineas) ? lineas : []) {
    const item = cumplimientoLinea(linea);
    for (const key of Object.keys(resumen)) resumen[key] += item[key];
  }
  return { ...resumen, porcentaje: porcentajeCumplimiento(resumen.cantidad_cumplida, resumen.cantidad_pedida) };
}

export function porcentajeCumplimiento(cumplidas, solicitadas) {
  const total = cantidad(solicitadas);
  return total ? Math.min(100, Math.round((Math.min(cantidad(cumplidas), total) / total) * 100)) : 0;
}
