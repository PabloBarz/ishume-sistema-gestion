// Catálogo central de permisos de ISHUME: única fuente de verdad en el código.
//
// - El backend lo usa para decidir la autorización (authService) y para administrar los permisos
//   de cada usuario (userAdministrationService). requirePermission() rechaza, al definir la ruta,
//   cualquier código que no esté aquí.
// - La administración de usuarios recibe del backend las etiquetas, módulos y reglas de este archivo;
//   la interfaz no mantiene otra lista.
// - database/ishume_inserts_seguridad.sql debe registrar exactamente estos códigos (lo verifica
//   tests/permisos-roles.test.js).
//
// Tipos:
//   lectura    → la otorga el rol (Consulta y Operador de confianza la reciben al instalar).
//   escritura  → nunca la otorga un rol que no sea Administrador: se habilita usuario por usuario
//                solo a los Operadores de confianza (permiso individual).
// soloAdministrador → administración del sistema: solo el rol Administrador, nunca individual.

export const ROLES = Object.freeze({
  ADMINISTRADOR: 'administrador',
  CONSULTA: 'consulta',
  OPERADOR: 'operador_confianza',
});

// Rol que recibe toda cuenta nueva cuando no se indica otro.
export const ROL_PREDETERMINADO = ROLES.CONSULTA;
// Roles que la administración de usuarios puede asignar (Administrador está reservado).
export const ROLES_ASIGNABLES = Object.freeze([ROLES.CONSULTA, ROLES.OPERADOR]);
// Únicos roles que admiten permisos de escritura individuales.
export const ROLES_CON_PERMISOS_INDIVIDUALES = Object.freeze([ROLES.OPERADOR]);

// Orden y nombre visible de cada módulo en la administración de permisos.
export const MODULOS_PERMISOS = Object.freeze([
  { codigo: 'dashboard', nombre: 'Dashboard' },
  { codigo: 'inventario', nombre: 'Catálogo' },
  { codigo: 'categorias', nombre: 'Categorías' },
  { codigo: 'disenios', nombre: 'Diseños' },
  { codigo: 'modelos', nombre: 'Modelos' },
  { codigo: 'proveedores', nombre: 'Proveedores' },
  { codigo: 'colegios', nombre: 'Colegios' },
  { codigo: 'contratos', nombre: 'Contratos' },
  { codigo: 'compras', nombre: 'Compras y operaciones' },
  { codigo: 'recepciones', nombre: 'Recepciones' },
  { codigo: 'distribucion', nombre: 'Distribución' },
  { codigo: 'preparacion', nombre: 'Preparación' },
  { codigo: 'embalaje', nombre: 'Embalaje' },
  { codigo: 'despacho', nombre: 'Despacho' },
  { codigo: 'pagos', nombre: 'Pagos' },
  { codigo: 'kardex', nombre: 'Kardex' },
  { codigo: 'usuarios', nombre: 'Usuarios' },
  { codigo: 'auditoria', nombre: 'Auditoría' },
].map(Object.freeze));

const lectura = (codigo, etiqueta, descripcion) => ({ codigo, tipo: 'lectura', etiqueta, descripcion });
const escritura = (codigo, etiqueta, descripcion) => ({ codigo, tipo: 'escritura', etiqueta, descripcion });
const administracion = (tipo, codigo, etiqueta, descripcion) => ({ codigo, tipo, etiqueta, descripcion, soloAdministrador: true });

const DEFINICIONES = [
  lectura('dashboard.consultar', 'Ver el panel', 'Consultar los indicadores y alertas del Dashboard.'),
  lectura('inventario.consultar', 'Abrir el catálogo', 'Abrir la pantalla Catálogo (categorías, diseños y modelos).'),

  lectura('categorias.consultar', 'Consultar categorías', 'Consultar categorías del catálogo.'),
  escritura('categorias.registrar', 'Crear categorías', 'Registrar categorías nuevas.'),
  escritura('categorias.editar', 'Editar categorías', 'Editar el nombre de las categorías.'),
  escritura('categorias.cambiar_estado', 'Activar o desactivar categorías', 'Activar o desactivar categorías.'),

  lectura('disenios.consultar', 'Consultar diseños', 'Consultar diseños del catálogo.'),
  escritura('disenios.registrar', 'Crear diseños', 'Registrar diseños nuevos.'),
  escritura('disenios.editar', 'Editar diseños', 'Editar diseños y su proveedor.'),
  escritura('disenios.cambiar_estado', 'Activar o desactivar diseños', 'Activar o desactivar diseños.'),

  lectura('modelos.consultar', 'Consultar modelos', 'Consultar modelos, precios e imágenes.'),
  escritura('modelos.registrar', 'Crear modelos', 'Registrar modelos nuevos con su imagen.'),
  escritura('modelos.editar', 'Editar modelos', 'Editar modelos, precio e imagen.'),
  escritura('modelos.cambiar_estado', 'Activar o desactivar modelos', 'Activar o desactivar modelos.'),

  lectura('proveedores.consultar', 'Consultar proveedores', 'Consultar la lista de proveedores.'),
  lectura('colegios.consultar', 'Consultar colegios', 'Consultar colegios y sus contratos.'),
  lectura('contratos.consultar', 'Consultar contratos', 'Consultar el detalle de los contratos.'),

  lectura('compras.consultar', 'Consultar compras y operaciones',
    'Consultar pedidos, órdenes de compra, recepciones, distribución, preparación, embalaje, despacho y cajas, y descargar sus documentos.'),
  escritura('compras.revisar', 'Preparar órdenes de compra',
    'Armar pedidos y órdenes de compra, revisarlos y registrar la respuesta o la cotización del proveedor.'),
  escritura('compras.confirmar', 'Guardar y enviar órdenes de compra',
    'Guardar pedidos y órdenes de compra, marcarlas como enviadas al proveedor y enviarlas a aprobación.'),
  escritura('compras.aprobar', 'Aprobar órdenes de compra', 'Aprobar órdenes de compra pendientes de aprobación.'),

  escritura('recepciones.registrar', 'Registrar recepciones',
    'Registrar llegadas y reposiciones, y confirmar o cancelar lotes de recepción en borrador.'),
  escritura('distribucion.registrar', 'Distribuir unidades', 'Distribuir las unidades recibidas de un lote entre los colegios.'),
  escritura('preparacion.registrar', 'Registrar avances de preparación', 'Registrar los avances de preparación de un contrato.'),
  escritura('embalaje.gestionar', 'Gestionar cajas de despacho', 'Crear, editar y anular cajas de despacho (CD-) de un contrato.'),
  escritura('despacho.confirmar', 'Confirmar despachos', 'Confirmar el despacho único y completo de un contrato.'),

  lectura('pagos.consultar', 'Consultar pagos', 'Consultar pagos, documentos e historial de abonos.'),
  escritura('pagos.registrar_abono', 'Registrar abonos', 'Registrar abonos a las órdenes de compra.'),
  escritura('pagos.corregir_abono', 'Corregir abonos', 'Corregir abonos registrados.'),

  lectura('kardex.consultar', 'Consultar el Kardex', 'Consultar los movimientos de inventario (solo lectura).'),

  administracion('lectura', 'usuarios.consultar', 'Consultar usuarios', 'Consultar usuarios, roles y permisos.'),
  administracion('escritura', 'usuarios.registrar', 'Crear usuarios', 'Crear usuarios.'),
  administracion('escritura', 'usuarios.editar', 'Editar usuarios', 'Editar datos, rol y contraseña de usuarios.'),
  administracion('escritura', 'usuarios.desactivar', 'Activar o desactivar usuarios', 'Activar o desactivar usuarios.'),
  administracion('escritura', 'usuarios.gestionar_permisos', 'Gestionar permisos', 'Habilitar o retirar permisos individuales.'),
  administracion('lectura', 'auditoria.consultar', 'Consultar la auditoría', 'Consultar el registro de auditoría del sistema (solo lectura).'),
];

export const CATALOGO_PERMISOS = Object.freeze(DEFINICIONES.map((definicion) => {
  const [modulo, accion] = definicion.codigo.split('.');
  const soloAdministrador = definicion.soloAdministrador === true;
  return Object.freeze({
    codigo: definicion.codigo,
    modulo,
    accion,
    tipo: definicion.tipo,
    etiqueta: definicion.etiqueta,
    descripcion: definicion.descripcion,
    soloAdministrador,
    // Se habilita o retira por usuario (Operador de confianza) desde la administración de usuarios.
    asignable: definicion.tipo === 'escritura' && !soloAdministrador,
    // Roles que lo reciben en ishume_inserts_seguridad.sql (rol_permisos).
    rolesIniciales: Object.freeze(soloAdministrador || definicion.tipo === 'escritura'
      ? [ROLES.ADMINISTRADOR]
      : [ROLES.ADMINISTRADOR, ROLES.CONSULTA, ROLES.OPERADOR]),
  });
}));

// Permisos retirados del catálogo: no deben usarse en el código ni registrarse en instalaciones nuevas.
export const PERMISOS_RETIRADOS = Object.freeze([
  { codigo: 'roles.consultar', motivo: 'No existe pantalla ni ruta de roles; los roles se consultan con usuarios.consultar.' },
  { codigo: 'roles.gestionar', motivo: 'No existe la gestión de roles: los tres roles son fijos.' },
  { codigo: 'permisos.consultar', motivo: 'Los permisos se consultan desde la administración de usuarios (usuarios.consultar).' },
  { codigo: 'permisos.gestionar', motivo: 'Los permisos individuales se gestionan con usuarios.gestionar_permisos.' },
  { codigo: 'pagos.registrar_documento', motivo: 'Su ruta se retiró (commit 2c3e778): el documento del proveedor se registra con la cotización en Compras (compras.revisar + compras.confirmar).' },
  { codigo: 'seguimiento.registrar', motivo: 'Se retiró el seguimiento logístico: el despacho termina al confirmarse (despacho.confirmar). Los acontecimientos y evidencias registrados se conservan en la base.' },
].map(Object.freeze));

const POR_CODIGO = new Map(CATALOGO_PERMISOS.map((permiso) => [permiso.codigo, permiso]));

export const permisoDelCatalogo = (codigo) => POR_CODIGO.get(codigo) ?? null;
export const existePermiso = (codigo) => POR_CODIGO.has(codigo);
export const esAsignableIndividualmente = (codigo) => POR_CODIGO.get(codigo)?.asignable === true;
export const admitePermisosIndividuales = (rol) => ROLES_CON_PERMISOS_INDIVIDUALES.includes(rol);
export const nombreModulo = (modulo) => MODULOS_PERMISOS.find((m) => m.codigo === modulo)?.nombre ?? modulo;

const presente = (valor) => valor !== null && valor !== undefined;
const asignadoAlRol = (valor) => presente(valor) && valor !== false;

// Decide un permiso para un usuario. Reglas (en este orden):
//   1. Un código fuera del catálogo nunca se concede.
//   2. Administrador: todo el catálogo, sin importar configuraciones individuales.
//   3. Permisos de administración: solo el Administrador.
//   4. Lectura: la otorga el rol (rol_permisos); una denegación individual (permitido=0) la retira.
//   5. Escritura: solo con permiso individual (permitido=1) y solo para roles que lo admiten
//      (Operador de confianza). Consulta nunca escribe, aunque existan filas antiguas.
// permisoRol: el rol tiene el permiso en rol_permisos. permitido: null | 0 | 1 (usuario_permisos).
export function decidirPermiso({ rol, codigo, permisoRol = false, permitido = null }) {
  const permiso = POR_CODIGO.get(codigo);
  if (!permiso) return false;
  if (rol === ROLES.ADMINISTRADOR) return true;
  if (permiso.soloAdministrador) return false;
  const individual = presente(permitido) ? Number(permitido) : null;
  if (permiso.tipo === 'lectura') return individual === 0 ? false : Boolean(permisoRol);
  return individual === 1 && permiso.asignable && admitePermisosIndividuales(rol);
}

// Permisos efectivos (códigos ordenados) a partir de las filas de la base:
//   filas = [{ codigo, permiso_rol, permitido }] (una por permiso registrado).
export function permisosEfectivos(rol, filas = []) {
  if (rol === ROLES.ADMINISTRADOR) return CATALOGO_PERMISOS.map((p) => p.codigo).sort();
  return filas
    .filter((fila) => decidirPermiso({ rol, codigo: fila.codigo, permisoRol: asignadoAlRol(fila.permiso_rol), permitido: fila.permitido }))
    .map((fila) => fila.codigo)
    .sort();
}
