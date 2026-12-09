// Comparación de los datos anteriores y nuevos de un evento de auditoría.
// Aplana objetos y listas en rutas (cajas[1].contenidos[1].cantidad) que identifican cada fila de la
// tabla Campo | Antes | Después y, para mostrarlas, las traduce con el catálogo de auditoría:
// «Unidades» con el contexto «Caja 1 · CD-000004 → Cuadro A4». Son funciones puras: la vista solo
// dibuja el resultado y los datos guardados no cambian.
//
// Nombres de modelos: el evento guarda números (id_modelo, id_detalle_contrato, id_orden_detalle…).
// referenciasModeloAuditoria() los reúne para que la consulta de Auditoría obtenga los nombres del
// catálogo en una sola lectura; con esos nombres ({ modelo: { 79: 'Cuadro A4' }, detalle_contrato: {…} })
// la comparación nombra cada elemento por su modelo. Si no se pasan (opción modelos ausente), se muestra
// como antes; si se pasan y un modelo no aparece, se indica «no identificado», nunca otro nombre.
import {
  CAMPOS_AUDITORIA, CAMPOS_POR_MODULO_AUDITORIA, ELEMENTOS_AUDITORIA, VALORES_AUDITORIA,
  REFERENCIAS_MODELO_AUDITORIA, INDICES_MODELO_AUDITORIA, LISTAS_DE_MODELOS_AUDITORIA,
} from './auditoriaCatalogo.js';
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

// ── Modelos ───────────────────────────────────────────────────────────────────────────────────────────
const LIMITE_REFERENCIAS = 500;
const idRegistro = (valor) => {
  const numero = typeof valor === 'number' ? valor : (typeof valor === 'string' && /^\d{1,15}$/.test(valor) ? Number(valor) : NaN);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
};

// Números de registro que identifican modelos en los datos de un evento, por tipo:
// { modelo: [79], detalle_contrato: [8, 9] }. Solo tipos presentes; vacío si el evento no tiene modelos.
export function referenciasModeloAuditoria(...datos) {
  const ids = new Map();
  const agregar = (tipo, valor) => {
    const id = idRegistro(valor);
    if (id === null) return;
    if (!ids.has(tipo)) ids.set(tipo, new Set());
    if (ids.get(tipo).size < LIMITE_REFERENCIAS) ids.get(tipo).add(id);
  };
  const visitar = (valor, profundidad) => {
    if (profundidad > 32 || valor === null || typeof valor !== 'object') return;
    if (Array.isArray(valor)) { valor.forEach(v => visitar(v, profundidad + 1)); return; }
    for (const [clave, v] of Object.entries(valor)) {
      if (Object.hasOwn(REFERENCIAS_MODELO_AUDITORIA, clave) && v !== null && typeof v !== 'object') agregar(REFERENCIAS_MODELO_AUDITORIA[clave], v);
      else if (Object.hasOwn(INDICES_MODELO_AUDITORIA, clave) && esObjetoPlano(v)) Object.keys(v).forEach(k => agregar(INDICES_MODELO_AUDITORIA[clave], k));
      else visitar(v, profundidad + 1);
    }
  };
  datos.forEach(d => visitar(d, 0));
  return Object.fromEntries([...ids].map(([tipo, conjunto]) => [tipo, [...conjunto]]));
}

const nombreDe = (modelos, tipo, id) => {
  const porTipo = propio(modelos, tipo);
  const nombre = esObjetoPlano(porTipo) ? propio(porTipo, String(id)) : undefined;
  return typeof nombre === 'string' && nombre.trim() ? nombre : undefined;
};
const tieneReferencia = nodo => esObjetoPlano(nodo)
  && Object.keys(REFERENCIAS_MODELO_AUDITORIA).some(clave => nodo[clave] !== undefined && nodo[clave] !== null);

// Nombre del modelo de un elemento: el del catálogo (por id_modelo o por su línea) y, para eventos
// que ya guardaban el nombre (contenidos de cajas), ese nombre si el catálogo no lo resolvió.
function nombreModeloDeNodo(nodo, modelos) {
  if (!esObjetoPlano(nodo)) return undefined;
  for (const [clave, tipo] of Object.entries(REFERENCIAS_MODELO_AUDITORIA)) {
    if (nodo[clave] === undefined || nodo[clave] === null) continue;
    const nombre = nombreDe(modelos, tipo, nodo[clave]);
    if (nombre) return nombre;
  }
  return typeof nodo.modelo === 'string' && nodo.modelo.trim() ? nodo.modelo : undefined;
}

// «Cuadro A4», o «Cuadro A4 (2 de 3)» si el mismo modelo aparece varias veces en la misma lista
// (p. ej. dos líneas de versiones del contrato), para que dos filas nunca parezcan la misma.
function conRepeticion(nombre, nombres, posicion) {
  const total = nombres.filter(n => n === nombre).length;
  if (total < 2) return nombre;
  return `${nombre} (${nombres.slice(0, posicion + 1).filter(n => n === nombre).length} de ${total})`;
}

// Texto del modelo de un elemento de lista visto antes y después: igual en ambos, el de un solo lado, o
// «A (antes) / B (después)» si en esa posición había otro modelo. undefined si no se pudo identificar.
function textoModelo(nombres, repetidos) {
  const [antes, despues] = nombres;
  if (antes && despues && antes !== despues) return `${antes} (antes) / ${despues} (después)`;
  const lado = antes ? 0 : despues ? 1 : -1;
  return lado < 0 ? undefined : repetidos[lado];
}

function contextoElemento({ clave, lista, modulo, indice, listas, nodos, modelos }) {
  const nombre = propio(ELEMENTOS_AUDITORIA, clave) || nombreCampo(clave, lista, modulo);
  if (modelos !== undefined && nodos.some(nodo => tieneReferencia(nodo) || (esObjetoPlano(nodo) && typeof nodo.modelo === 'string'))) {
    const nombres = nodos.map(nodo => nombreModeloDeNodo(nodo, modelos));
    const repetidos = listas.map((arreglo, lado) => (Array.isArray(arreglo) && nombres[lado]
      ? conRepeticion(nombres[lado], arreglo.map(nodo => nombreModeloDeNodo(nodo, modelos)), indice - 1) : nombres[lado]));
    const texto = textoModelo(nombres, repetidos);
    if (LISTAS_DE_MODELOS_AUDITORIA.includes(clave)) return texto ?? `${nombre} ${indice} (no identificado)`;
    return `${nombre} ${indice}${texto ? ` · ${texto}` : ''}`;
  }
  const id = identificador(nodos);
  return `${nombre} ${indice}${id ? ` · ${id}` : ''}`;
}

// Dato que identifica un elemento de una lista (código de caja u orden, nombre del modelo), si el
// propio evento lo trae. Si antes y después no coinciden, no se muestra para no confundir.
function identificador(nodos) {
  const valores = nodos.map(nodo => (esObjetoPlano(nodo) ? [nodo.codigo, nodo.modelo, nodo.nombre].find(v => typeof v === 'string' && v) : undefined))
    .filter(Boolean);
  return valores.length && valores.every(v => v === valores[0]) ? valores[0] : '';
}

const SEPARADOR_CONTEXTO = ' → ';

// Nombre visible de una ruta: { etiqueta: 'Unidades dañadas', contexto: 'Lote 1 → Cuadro A4', claveValor }.
// claveValor ('módulo:campo' o 'módulo:lista:campo') elige cómo traducir el valor.
// modelos: nombres resueltos por la consulta de Auditoría (ver referenciasModeloAuditoria).
export function describirCampoAuditoria(campo, { modulo = '', antes, despues, modelos } = {}) {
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
    const padres = nodos;
    nodos = nodos.map(nodo => (esObjetoPlano(nodo) ? nodo[clave] : undefined));
    if (ultima && !indices.length) {
      // Objeto indexado por número de registro (p. ej. preparadas_por_linea: { 15: 4 }).
      if (/^\d+$/.test(clave) && lista) {
        contexto.pop();
        contexto.push(contextoIndexado(lista, clave, padres, modelos));
        etiqueta = nombreCampo(lista, '', modulo);
      } else etiqueta = nombreCampo(clave, lista, modulo);
      return;
    }
    if (!indices.length) { contexto.push(nombreCampo(clave, lista, modulo)); lista = clave; return; }
    for (const indice of indices) {
      const listas = nodos;
      nodos = nodos.map(nodo => (Array.isArray(nodo) ? nodo[indice - 1] : undefined));
      contexto.push(contextoElemento({ clave, lista, modulo, indice, listas, nodos, modelos }));
    }
    lista = clave;
    if (ultima) etiqueta = contexto.pop();
  });
  const hoja = partes.at(-1).clave;
  const claveValor = /^\d+$/.test(hoja) ? '' : [modulo, partes.length > 1 ? lista : '', hoja].filter(Boolean).join(':');
  return { etiqueta, contexto: contexto.join(SEPARADOR_CONTEXTO), claveValor };
}

// «Línea del contrato 15» → «Cuadro A4» cuando la clave del objeto es una línea con modelo conocido.
function contextoIndexado(lista, clave, padres, modelos) {
  const respaldo = `${propio(ELEMENTOS_AUDITORIA, lista) || 'N.º'} ${clave}`;
  const tipo = propio(INDICES_MODELO_AUDITORIA, lista);
  if (!tipo || modelos === undefined) return respaldo;
  const nombre = nombreDe(modelos, tipo, clave);
  if (!nombre) return `${respaldo} (modelo no identificado)`;
  const objeto = padres.find(nodo => esObjetoPlano(nodo) && Object.hasOwn(nodo, clave));
  const claves = objeto ? Object.keys(objeto) : [clave];
  return conRepeticion(nombre, claves.map(k => nombreDe(modelos, tipo, k)), claves.indexOf(clave));
}

// Valor de id_modelo: el nombre del modelo; el número solo si el catálogo no lo identifica.
const nombreModeloPorId = modelos => valor => nombreDe(modelos, 'modelo', valor) ?? `Modelo no identificado (N.º ${valor})`;
const hojaDe = campo => /(?:^|\.)([^.[\]]+)(?:\[\d+\])*$/.exec(String(campo))?.[1] ?? '';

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
// Con { modulo } cada fila trae además etiqueta, contexto y los textos visibles de sus valores; con
// { modelos } los modelos se nombran por su nombre. El cambio se decide siempre con los valores guardados.
export function compararDatosAuditoria(antes, despues, { modulo = '', modelos } = {}) {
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
    const { etiqueta, contexto, claveValor } = describirCampoAuditoria(campo, { modulo, antes, despues, modelos });
    const traducir = modelos !== undefined && hojaDe(campo) === 'id_modelo' ? nombreModeloPorId(modelos) : traductor(claveValor);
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
