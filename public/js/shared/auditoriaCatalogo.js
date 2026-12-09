// Catálogo de la auditoría: módulos, acciones y resultados con sus nombres visibles.
// Lo comparten el backend (validación de filtros y declaración de rutas auditadas) y la vista
// de Auditoría. Agregar una acción aquí no audita nada por sí solo: cada ruta la declara con
// auditar() y su servicio registra el evento dentro de la transacción.

export const MODULOS_AUDITORIA = Object.freeze({
  autenticacion: 'Autenticación',
  autorizacion: 'Autorización',
  usuarios: 'Usuarios',
  categorias: 'Categorías',
  disenios: 'Diseños',
  modelos: 'Modelos',
  compras: 'Compras',
  pagos: 'Pagos',
  recepciones: 'Recepciones',
  distribucion: 'Distribución',
  preparacion: 'Preparación',
  embalaje: 'Embalaje',
  despacho: 'Despacho',
  seguimiento: 'Seguimiento',
  cajas: 'Cajas',
});

export const ACCIONES_AUDITORIA = Object.freeze({
  iniciar_sesion: 'Iniciar sesión',
  cerrar_sesion: 'Cerrar sesión',
  acceso_denegado: 'Acceso denegado',
  crear: 'Crear',
  editar: 'Editar',
  cambiar_estado: 'Cambiar estado',
  cambiar_permisos: 'Cambiar permisos',
  cambiar_contrasena: 'Cambiar contraseña',
  confirmar_compra: 'Confirmar compra',
  confirmar_solicitud: 'Confirmar solicitud de cotización',
  marcar_enviada: 'Marcar solicitud enviada',
  registrar_respuesta: 'Registrar respuesta del proveedor',
  aceptar_cotizacion: 'Aceptar cotización',
  registrar_cotizacion: 'Registrar cotización',
  aprobar_solicitud: 'Aprobar solicitud',
  enviar_aprobacion: 'Enviar orden a aprobación',
  aprobar_orden: 'Aprobar orden',
  registrar_abono: 'Registrar abono',
  corregir_abono: 'Corregir abono',
  registrar_recepcion: 'Registrar recepción',
  confirmar_recepcion: 'Confirmar recepción',
  cancelar_recepcion: 'Cancelar recepción',
  registrar_asignaciones: 'Registrar distribución',
  registrar_avance: 'Registrar avance de preparación',
  crear_cajas: 'Crear cajas',
  editar_caja: 'Editar caja',
  anular_caja: 'Anular caja',
  confirmar_despacho: 'Confirmar despacho',
  registrar_evento: 'Registrar acontecimiento',
  descargar_pdf: 'Descargar PDF',
  descargar_documento: 'Descargar documento',
  descargar_evidencia: 'Descargar evidencia',
  consultar_caja: 'Consultar caja (QR)',
});

export const RESULTADOS_AUDITORIA = Object.freeze(['Exitoso', 'Rechazado', 'Error']);

export const nombreModuloAuditoria = codigo => MODULOS_AUDITORIA[codigo] || String(codigo ?? '').replaceAll('_', ' ');
export const nombreAccionAuditoria = codigo => ACCIONES_AUDITORIA[codigo] || String(codigo ?? '').replaceAll('_', ' ');

// Tipo de registro afectado (columna entidad), tal como lo guardan los servicios y las rutas auditadas.
export const ENTIDADES_AUDITORIA = Object.freeze({
  abono: 'Abono',
  caja: 'Caja',
  caja_despacho: 'Caja de despacho',
  categoria: 'Categoría',
  contrato: 'Contrato',
  despacho: 'Despacho',
  diseno: 'Diseño',
  evidencia: 'Evidencia',
  modelo: 'Modelo',
  orden_compra: 'Orden de compra',
  permiso: 'Permiso',
  recepcion: 'Recepción',
  rol: 'Rol',
  seguimiento: 'Seguimiento',
  sesion: 'Sesión',
  solicitud_cotizacion: 'Solicitud de cotización',
  usuario: 'Usuario',
});
export const nombreEntidadAuditoria = (codigo) => {
  if (Object.hasOwn(ENTIDADES_AUDITORIA, codigo)) return ENTIDADES_AUDITORIA[codigo];
  const texto = String(codigo ?? '').replaceAll('_', ' ').trim();
  return texto.charAt(0).toUpperCase() + texto.slice(1);
};

// ── Campos de los datos anteriores y nuevos ────────────────────────────────────────────────────────
// Nombres visibles de las claves que los servicios guardan en datos_anteriores / datos_nuevos
// (ver cada llamada a registrarAuditoria). Solo afectan a la presentación: lo guardado no cambia.
// CAMPOS_AUDITORIA vale para todos los módulos; CAMPOS_POR_MODULO_AUDITORIA lo precisa cuando un mismo
// campo significa otra cosa en un módulo. Una clave 'lista.campo' nombra un campo dentro de los
// elementos de una lista (p. ej. evidencias.tipo). Lo que no figure aquí se muestra legible a partir
// de su clave (nuevo_campo → «Nuevo campo»), nunca como ruta técnica.
export const CAMPOS_AUDITORIA = Object.freeze({
  // Identificadores internos (el valor es el número de registro).
  id_orden: 'Orden de compra',
  id_orden_detalle: 'Detalle de orden',
  id_recepcion: 'Recepción',
  id_recepcion_detalle: 'Detalle de recepción',
  id_incidencia: 'Incidencia',
  id_modelo: 'N.º de modelo',
  id_contrato: 'Contrato',
  id_detalle_contrato: 'Línea del contrato',
  id_distribucion: 'Distribución',
  id_avance: 'Avance',
  id_proveedor: 'N.º de proveedor',
  id_categoria: 'N.º de categoría',
  id_diseno: 'N.º de diseño',
  // Generales
  estado: 'Estado',
  tipo: 'Tipo',
  codigo: 'Código',
  nombre: 'Nombre',
  modelo: 'Modelo',
  proveedor: 'Proveedor',
  categoria: 'Categoría',
  cantidad: 'Cantidad',
  observacion: 'Observación',
  observaciones: 'Observaciones',
  documento: 'Documento del proveedor',
  tipo_documento: 'Tipo de documento',
  numero_documento: 'Número de documento',
  // Recepciones y reposiciones
  cajas: 'Cantidad de cajas',
  recibida: 'Unidades recibidas',
  conforme: 'Unidades conformes',
  danada: 'Unidades dañadas',
  incorrecta: 'Unidades de modelo incorrecto',
  cantidad_repuesta: 'Unidades repuestas',
  estado_orden: 'Estado de la orden de compra',
  entradas_kardex: 'Unidades ingresadas al Kardex',
  // Compras y cotizaciones (importes en soles)
  contratos: 'Contratos',
  ordenes: 'Órdenes de compra',
  importe_cotizado: 'Importe cotizado (S/)',
  importe_acordado: 'Importe acordado (S/)',
  adelanto_acordado: 'Adelanto acordado (S/)',
  saldo_pendiente: 'Saldo pendiente (S/)',
  cantidad_primer_lote: 'Unidades del primer lote',
  fecha_primer_lote: 'Fecha del primer lote',
  fecha_limite_pago: 'Fecha límite de pago',
  fecha_entrega: 'Fecha estimada de entrega',
  fecha_entrega_ofrecida: 'Fecha de entrega ofrecida',
  plazo_entrega_dias: 'Plazo de entrega (días)',
  fecha_respuesta: 'Fecha de respuesta',
  condiciones_entregas_siguientes: 'Condiciones de las entregas siguientes',
  observaciones_compra: 'Observaciones de la compra',
  // Pagos
  monto: 'Monto (S/)',
  metodo_pago: 'Método de pago',
  numero_operacion: 'Número de operación',
  fecha_pago: 'Fecha de pago',
  abonado: 'Total abonado (S/)',
  saldo: 'Saldo (S/)',
  // Catálogo
  nombre_categoria: 'Nombre de la categoría',
  nombre_diseno: 'Nombre del diseño',
  nombre_modelo: 'Nombre del modelo',
  nivel_educativo: 'Nivel educativo',
  precio: 'Precio (S/)',
  presentacion: 'Presentación',
  con_imagen: 'Tiene imagen',
  // Preparación, embalaje, despacho y seguimiento
  preparadas_por_linea: 'Unidades ya preparadas',
  numero_caja: 'Número de caja',
  motivo_anulacion: 'Motivo de anulación',
  fecha_evento: 'Fecha del acontecimiento',
  responsable: 'Responsable',
  receptor_nombre: 'Nombre de quien recibe',
  receptor_cargo: 'Cargo de quien recibe',
  conformidad: 'Conformidad',
  // Usuarios
  username: 'Usuario',
  nombres: 'Nombres',
  apellidos: 'Apellidos',
  telefono: 'Teléfono',
  correo: 'Correo',
  rol: 'Rol',
  permisos_individuales: 'Permisos individuales',
  agregados: 'Permisos habilitados',
  retirados: 'Permisos retirados',
  sesiones_revocadas: 'Sesiones cerradas',
  // Aviso que guarda el registro cuando los datos eran demasiado extensos.
  omitido: 'Datos omitidos',
  motivo: 'Motivo',
  longitud: 'Tamaño de los datos (caracteres)',
});

export const CAMPOS_POR_MODULO_AUDITORIA = Object.freeze({
  recepciones: Object.freeze({ tipo: 'Tipo de registro', estado: 'Estado de la recepción' }),
  compras: Object.freeze({ 'ordenes.estado': 'Estado de la orden', 'productos.cantidad': 'Unidades' }),
  distribucion: Object.freeze({ cantidad: 'Unidades asignadas' }),
  preparacion: Object.freeze({ cantidad: 'Unidades preparadas' }),
  embalaje: Object.freeze({ estado: 'Estado de la caja', cantidad: 'Unidades' }),
  despacho: Object.freeze({ codigo: 'Código del despacho', estado: 'Estado del despacho', cantidad: 'Unidades despachadas' }),
  seguimiento: Object.freeze({
    tipo: 'Acontecimiento', estado: 'Estado del seguimiento',
    'evidencias.nombre': 'Nombre del archivo', 'evidencias.tipo': 'Tipo de archivo', 'evidencias.bytes': 'Tamaño del archivo (bytes)',
  }),
  usuarios: Object.freeze({ estado: 'Estado de la cuenta' }),
});

// Cada elemento de una lista se presenta como «Lote 1», «Modelo 2», «Caja 1»… para dar contexto al campo.
export const ELEMENTOS_AUDITORIA = Object.freeze({
  lotes: 'Lote',
  lineas: 'Modelo',
  contenidos: 'Modelo',
  cajas: 'Caja',
  ordenes: 'Orden',
  productos: 'Producto',
  asignaciones: 'Asignación',
  incidencias: 'Incidencia',
  evidencias: 'Evidencia',
  preparadas_por_linea: 'Línea del contrato',
});

// Valores guardados como código que se muestran con su nombre. Clave: 'módulo:campo'.
export const VALORES_AUDITORIA = Object.freeze({
  'recepciones:tipo': Object.freeze({ REC: 'Recepción', REP: 'Reposición' }),
  // Acontecimientos del módulo Seguimiento (retirado): sus eventos históricos se siguen mostrando con nombre.
  'seguimiento:tipo': Object.freeze({ Salida: 'Salida del almacén', Llegada: 'Llegada al colegio', Recepcion: 'Recepción por el colegio' }),
});

// ── Modelos referenciados en los datos de un evento ──────────────────────────────────────────────────────
// Claves que identifican un modelo, directamente o a través de la línea en la que se guardó, y el tipo de
// registro con el que la consulta de Auditoría obtiene el nombre del catálogo (modelos.nombre_modelo):
//   id_modelo → modelos · id_detalle_contrato → contrato_detalles · id_orden_detalle → orden_detalles
//   id_recepcion_detalle → recepcion_detalles · id_incidencia → incidencias (de una línea de recepción).
// Solo cambia lo que se muestra: los datos guardados conservan sus números.
export const REFERENCIAS_MODELO_AUDITORIA = Object.freeze({
  id_modelo: 'modelo',
  id_detalle_contrato: 'detalle_contrato',
  id_orden_detalle: 'orden_detalle',
  id_recepcion_detalle: 'recepcion_detalle',
  id_incidencia: 'incidencia',
});
// Objetos indexados por número de registro: preparadas_por_linea { 15: 4 } es la línea 15 del contrato.
export const INDICES_MODELO_AUDITORIA = Object.freeze({ preparadas_por_linea: 'detalle_contrato' });
// Listas cuyos elementos son modelos: cada elemento se nombra con su modelo («Cuadro A4») en vez de «Modelo 1».
// En otras listas con modelo (asignaciones, incidencias) el nombre acompaña al elemento: «Asignación 1 · Cuadro A4».
export const LISTAS_DE_MODELOS_AUDITORIA = Object.freeze(['lineas', 'contenidos', 'productos']);
