// Presentation-only predicates. Server-side services independently enforce the same transitions.
export const paymentEligible = (quoteState, orderStates) => quoteState === 'Cerrada'
  && Array.isArray(orderStates) && orderStates.length > 0
  && orderStates.every(state => ['Aprobada','Parcialmente recibida','Recibida'].includes(state));

export const receiptEligible = orderState => ['Aprobada','Parcialmente recibida'].includes(orderState);

export function filterSolicitations(rows, filter='todas') {
  if (!Array.isArray(rows)) return [];
  if (filter === 'todas') return rows;
  return rows.filter(row => {
    const states=(row.ordenes||[]).map(order=>order.estado);
    switch(filter){
      case 'cotizacion': return ['Generada','Enviada','Respondida'].includes(row.estado);
      case 'configurada': return row.estado==='Cerrada'&&states.includes('Borrador');
      case 'aprobacion': return states.includes('Pendiente de aprobación');
      case 'aprobada': return states.includes('Aprobada');
      case 'parcial': return states.includes('Parcialmente recibida');
      case 'completa': return states.includes('Recibida');
      case 'cancelada': return row.estado==='Cancelada'||states.includes('Cancelada');
      default: return false;
    }
  });
}
