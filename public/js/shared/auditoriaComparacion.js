// Comparación de los datos anteriores y nuevos de un evento de auditoría.
// Aplana objetos y listas en rutas (cajas[1].contenidos[1].cantidad) que identifican cada fila de la
// tabla Campo | Antes | Después y, para mostrarlas, las traduce con el catálogo de auditoría:
// «Unidades» con el contexto «Caja 1 · CD-000004 → Modelo 1». Son funciones puras: la vista solo
// dibuja el resultado y los datos guardados no cambian.
import { CAMPOS_AUDITORIA, CAMPOS_POR_MODULO_AUDITORIA, ELEMENTOS_AUDITORIA, VALORES_AUDITORIA } from './auditoriaCatalogo.js';
import { permisoDelCatalogo } from './permisosCatalogo.js';
import { ETIQUETAS_SEGUIMIENTO } from './seguimientoCalculos.js';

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

const propio = (mapa, clave) => (mapa && Object.hasOwn(mapa, clave) ? mapa[clave] : undefined);
// Clave sin nombre en el catálogo: legible, sin guiones bajos (id_cosa → «N.º de cosa»).
const legible = (clave) => {
  const texto = String(clave ?? '').replace(/^id_(.+)$/, 'N.º de $1').replaceAll('_', ' ').trim();
  return texto ? texto[0].toUpperCase() + texto.slice(1) : 'Valor';
};

function nombreCampo(clave, lista, modulo) {
  const delModulo = CAMPOS_POR_MODULO_AUDITORIA[modulo];
  return (lista && propio(delModulo, `${lista}.${clave}`)) || propio(delModulo, clave)
    || (lista && propio(CAMPOS_AUDITORIA, `${lista}.${clave}`)) || propio(CAMPOS_AUDITORIA, clave) || legible(clave);
}

// Dato que identifica un elemento de una lista (código de caja u orden, nombre del modelo), si el
// propio evento lo trae. Si antes y después no coinciden, no se muestra para no confundir.
function identificador(nodos) {
  const valores = nodos.map(nodo => (esObjetoPlano(nodo) ? [nodo.codigo, nodo.modelo, nodo.nombre].find(v => typeof v === 'string' && v) : undefined))
    .filter(Boolean);
  return valores.length && valores.every(v => v === valores[0]) ? valores[0] : '';
}

const SEPARADOR_CONTEXTO = ' → ';

// Nombre visible de una ruta: { etiqueta: 'Unidades dañadas', contexto: 'Lote 1 → Modelo 1', claveValor }.
// claveValor ('módulo:campo' o 'módulo:lista:campo') elige cómo traducir el valor.
export function describirCampoAuditoria(campo, { modulo = '', antes, despues } = {}) {
  if (campo === '(valor)') return { etiqueta: 'Valor', contexto: '', claveValor: '' };
  const partes = String(campo).split('.').map((parte) => {
    const [, clave, indices] = /^(.*?)((?:\[\d+\])*)$/.exec(parte);
    return { clave, indices: [...indices.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])) };
  });
  const contexto = [];
  let nodos = [antes, despues];
  let lista = '';
  let etiqueta = '';
  partes.forEach(({ clave, indices }, i) => {
    const ultima = i === partes.length - 1;
    nodos = nodos.map(nodo => (esObjetoPlano(nodo) ? nodo[clave] : undefined));
    if (ultima && !indices.length) {
      // Objeto indexado por número de registro (p. ej. preparadas_por_linea: { 15: 4 }).
      if (/^\d+$/.test(clave) && lista) {
        contexto.pop();
        contexto.push(`${propio(ELEMENTOS_AUDITORIA, lista) || 'N.º'} ${clave}`);
        etiqueta = nombreCampo(lista, '', modulo);
      } else etiqueta = nombreCampo(clave, lista, modulo);
      return;
    }
    if (!indices.length) { contexto.push(nombreCampo(clave, lista, modulo)); lista = clave; return; }
    for (const indice of indices) {
      nodos = nodos.map(nodo => (Array.isArray(nodo) ? nodo[indice - 1] : undefined));
      const id = identificador(nodos);
      contexto.push(`${propio(ELEMENTOS_AUDITORIA, clave) || nombreCampo(clave, lista, modulo)} ${indice}${id ? ` · ${id}` : ''}`);
    }
    lista = clave;
    if (ultima) etiqueta = contexto.pop();
  });
  const hoja = partes.at(-1).clave;
  const claveValor = /^\d+$/.test(hoja) ? '' : [modulo, partes.length > 1 ? lista : '', hoja].filter(Boolean).join(':');
  return { etiqueta, contexto: contexto.join(SEPARADOR_CONTEXTO), claveValor };
}

// Códigos guardados que se muestran con su nombre (el valor registrado no cambia).
const nombrePermiso = codigo => permisoDelCatalogo(codigo)?.etiqueta ?? codigo;
const activo = valor => (valor === 1 ? 'Activo' : valor === 0 ? 'Inactivo' : valor);
const TRADUCCIONES = {
  'seguimiento:tipo': valor => propio(ETIQUETAS_SEGUIMIENTO, valor) ?? valor,
  'usuarios:permisos_individuales': nombrePermiso,
  'usuarios:agregados': nombrePermiso,
  'usuarios:retirados': nombrePermiso,
  'usuarios:estado': activo,
  'categorias:estado': activo,
  'disenios:estado': activo,
  'modelos:estado': activo,
};
function traductor(claveValor) {
  const nombres = propio(VALORES_AUDITORIA, claveValor);
  if (nombres) return valor => propio(nombres, valor) ?? valor;
  return propio(TRADUCCIONES, claveValor) || null;
}

// Filas en el orden de aparición (primero las de «antes»). cambio: agregado | eliminado | modificado | igual.
// Con { modulo } cada fila trae además etiqueta, contexto y los textos visibles de sus valores.
export function compararDatosAuditoria(antes, despues, { modulo = '' } = {}) {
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
    const { etiqueta, contexto, claveValor } = describirCampoAuditoria(campo, { modulo, antes, despues });
    const traducir = traductor(claveValor);
    return { campo, antes: valorAntes, despues: valorDespues, tieneAntes, tieneDespues, cambio, etiqueta, contexto,
      textoAntes: textoValorAuditoria(valorAntes, tieneAntes, traducir), textoDespues: textoValorAuditoria(valorDespues, tieneDespues, traducir) };
  });
}

// Texto visible de un valor ya aplanado. traducir: nombre visible de un código (ver TRADUCCIONES).
export function textoValorAuditoria(valor, presente = true, traducir = null) {
  if (!presente || valor === undefined) return '—';
  if (traducir) valor = Array.isArray(valor) ? valor.map(v => (v === null ? v : traducir(v))) : (valor === null ? valor : traducir(valor));
  if (valor === null || valor === '') return 'Sin valor';
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
  if (Array.isArray(valor)) return valor.length ? valor.map(v => (v === null ? 'Sin valor' : String(v))).join(', ') : 'Lista vacía';
  if (typeof valor === 'object') return JSON.stringify(valor);
  return String(valor);
}
