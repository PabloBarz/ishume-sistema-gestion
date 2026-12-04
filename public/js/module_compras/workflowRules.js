// Presentation-only predicates. Server-side services independently enforce the same transitions.
export const paymentEligible = (quoteState, orderStates) => quoteState === 'Cerrada'
  && Array.isArray(orderStates) && orderStates.length > 0
  && orderStates.every(state => ['Aprobada','Parcialmente recibida','Recibida'].includes(state));

export const receiptEligible = orderState => ['Aprobada','Parcialmente recibida'].includes(orderState);

// «Órdenes generadas»: etapa visible y única acción principal de una orden consolidada.
// Combina el estado de la solicitud (cotización) con el de sus órdenes internas sin mezclarlos:
// la solicitud manda hasta que la cotización queda registrada (Cerrada); desde ahí, las órdenes.
// accion: 'ver-envio' | 'registrar-cotizacion' | 'enviar-aprobacion' | 'aprobar' | 'recepcion' | null
export function etapaCompra(solicitud = {}) {
  const estados = (solicitud.ordenes || []).map(orden => orden.estado);
  const vigentes = estados.filter(estado => estado !== 'Cancelada');
  if (estados.length && !vigentes.length) return { etapa: 'Cancelada', accion: null };
  if (solicitud.estado === 'Generada') return { etapa: 'Por enviar al proveedor', accion: 'ver-envio' };
  if (solicitud.estado === 'Enviada') return { etapa: 'Esperando cotización', accion: 'registrar-cotizacion' };
  // Respuesta guardada con el flujo anterior y aún sin acuerdo: se completa con el mismo formulario.
  if (solicitud.estado === 'Respondida') return { etapa: 'Cotización por completar', accion: 'registrar-cotizacion' };
  if (solicitud.estado !== 'Cerrada') return { etapa: solicitud.estado || 'Sin estado', accion: null };
  if (vigentes.includes('Pendiente de aprobación')) return { etapa: 'Pendiente de aprobación', accion: 'aprobar' };
  // Acuerdo registrado con el flujo anterior, sin enviar todavía a aprobación.
  if (vigentes.includes('Borrador')) return { etapa: 'Por enviar a aprobación', accion: 'enviar-aprobacion' };
  if (vigentes.includes('Parcialmente recibida')) return { etapa: 'Parcialmente recibida', accion: 'recepcion' };
  if (vigentes.some(receiptEligible)) return { etapa: 'Aprobada', accion: 'recepcion' };
  if (vigentes.length && vigentes.every(estado => estado === 'Recibida')) return { etapa: 'Recibida', accion: null };
  return { etapa: vigentes[0] || 'Sin estado', accion: null };
}
