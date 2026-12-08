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
