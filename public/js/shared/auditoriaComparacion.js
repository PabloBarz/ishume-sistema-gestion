// Comparación de los datos anteriores y nuevos de un evento de auditoría.
// Aplana objetos y listas en rutas legibles (cajas[1].contenidos[0].cantidad) para mostrarlos en
// una tabla Campo | Antes | Después. Es una función pura: la vista solo dibuja el resultado.

const LIMITE_FILAS = 400;

const esObjetoPlano = valor => valor !== null && typeof valor === 'object' && !Array.isArray(valor);

function aplanar(valor, ruta, salida) {
  if (salida.size >= LIMITE_FILAS) return salida;
  if (Array.isArray(valor)) {
    if (!valor.length) { salida.set(ruta || '(valor)', []); return salida; }
    // Listas de valores simples se muestran juntas; listas de objetos, elemento por elemento.
    if (valor.every(v => v === null || typeof v !== 'object')) { salida.set(ruta || '(valor)', valor); return salida; }
    valor.forEach((v, i) => aplanar(v, `${ruta}[${i + 1}]`, salida));
    return salida;
  }
  if (esObjetoPlano(valor)) {
    const claves = Object.keys(valor);
    if (!claves.length) { salida.set(ruta || '(valor)', {}); return salida; }
    for (const clave of claves) aplanar(valor[clave], ruta ? `${ruta}.${clave}` : clave, salida);
    return salida;
  }
  salida.set(ruta || '(valor)', valor);
  return salida;
}

export function aplanarDatos(valor) {
  if (valor === null || valor === undefined) return new Map();
  return aplanar(valor, '', new Map());
}

const igual = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Filas en el orden de aparición (primero las de «antes»). cambio: agregado | eliminado | modificado | igual.
export function compararDatosAuditoria(antes, despues) {
  const previos = aplanarDatos(antes);
  const nuevos = aplanarDatos(despues);
  const campos = [...new Set([...previos.keys(), ...nuevos.keys()])];
  return campos.map(campo => {
    const tieneAntes = previos.has(campo);
    const tieneDespues = nuevos.has(campo);
    const valorAntes = tieneAntes ? previos.get(campo) : undefined;
    const valorDespues = tieneDespues ? nuevos.get(campo) : undefined;
    let cambio;
    if (tieneAntes && tieneDespues) cambio = igual(valorAntes, valorDespues) ? 'igual' : 'modificado';
    else cambio = tieneDespues ? 'agregado' : 'eliminado';
    return { campo, antes: valorAntes, despues: valorDespues, tieneAntes, tieneDespues, cambio };
  });
}

// Texto visible de un valor ya aplanado.
export function textoValorAuditoria(valor, presente = true) {
  if (!presente || valor === undefined) return '—';
  if (valor === null || valor === '') return 'Sin valor';
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
  if (Array.isArray(valor)) return valor.length ? valor.map(v => (v === null ? 'Sin valor' : String(v))).join(', ') : 'Lista vacía';
  if (typeof valor === 'object') return JSON.stringify(valor);
  return String(valor);
}
