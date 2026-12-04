// Presentation-only predicates. Server-side services independently enforce the same transitions.
export const paymentEligible = (quoteState, orderStates) => quoteState === 'Cerrada'
  && Array.isArray(orderStates) && orderStates.length > 0
  && orderStates.every(state => ['Aprobada','Parcialmente recibida','Recibida'].includes(state));

export const receiptEligible = orderState => ['Aprobada','Parcialmente recibida'].includes(orderState);
