import { fechaManualAIso } from "../../public/js/shared/fechaManual.js";

const payableOrderStates = new Set([
  "Aprobada",
  "Parcialmente recibida",
  "Recibida",
]);
const receiptOrderStates = new Set(["Aprobada", "Parcialmente recibida"]);

export const paymentEligible = (quoteState, orderStates) =>
  quoteState === "Cerrada" &&
  Array.isArray(orderStates) &&
  orderStates.length > 0 &&
  orderStates.every((state) => payableOrderStates.has(state));

export const receiptEligible = (orderState) =>
  receiptOrderStates.has(orderState);

// Filtros de estado de «Órdenes generadas». Cada regla exige un estado de la solicitud
// y/o que alguna de sus órdenes internas esté en un estado. La misma tabla produce el
// predicado en memoria y la condición SQL, para que ambas versiones no diverjan.
export const SOLICITATION_FILTERS = Object.freeze({
  todas: {},
  cotizacion: { solicitud: ["Generada", "Enviada", "Respondida"] },
  configurada: { solicitud: ["Cerrada"], orden: "Borrador" },
  aprobacion: { orden: "Pendiente de aprobación" },
  aprobada: { orden: "Aprobada" },
  parcial: { orden: "Parcialmente recibida" },
  completa: { orden: "Recibida" },
  cancelada: { orden: "Cancelada" },
});

const solicitationRule = (filter) =>
  typeof filter === "string" && Object.hasOwn(SOLICITATION_FILTERS, filter)
    ? SOLICITATION_FILTERS[filter]
    : null;

export function filterSolicitations(rows, filter = "todas") {
  if (!Array.isArray(rows)) return [];
  const rule = solicitationRule(filter);
  if (!rule) return [];
  return rows.filter(
    (row) =>
      (!rule.solicitud || rule.solicitud.includes(row.estado)) &&
      (!rule.orden || (row.ordenes || []).some((order) => order.estado === rule.orden)),
  );
}

// Condición SQL equivalente, sobre el alias `s` de solicitudes_cotizacion.
// Devuelve null si el filtro no existe.
export function solicitationFilterSql(filter = "todas") {
  const rule = solicitationRule(filter);
  if (!rule) return null;
  const parts = [];
  const params = [];
  if (rule.solicitud) {
    parts.push(`s.estado IN (${rule.solicitud.map(() => "?").join(",")})`);
    params.push(...rule.solicitud);
  }
  if (rule.orden) {
    parts.push(
      "EXISTS (SELECT 1 FROM solicitud_ordenes fso JOIN ordenes_compra fo ON fo.id_orden=fso.id_orden WHERE fso.id_solicitud=s.id_solicitud AND fo.estado=?)",
    );
    params.push(rule.orden);
  }
  return { sql: parts.length ? parts.join(" AND ") : "1=1", params };
}

const decimalCents = (value, name, { optional = false } = {}) => {
  if ((value == null || value === "") && optional) return 0;
  const raw = String(value ?? "").trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw))
    throw Object.assign(new Error(`${name} debe ser un importe válido.`), {
      status: 400,
    });
  const [whole, fraction = ""] = raw.split(".");
  const cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  if (!Number.isSafeInteger(cents))
    throw Object.assign(new Error(`${name} debe ser un importe válido.`), {
      status: 400,
    });
  return cents;
};

function validDate(value, label, optional = false) {
  if ((value == null || value === "") && optional) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw Object.assign(new Error(`${label} no es válida.`), { status: 400 });
  const [year, month, day] = value.split("-").map(Number),
    date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    throw Object.assign(new Error(`${label} no es válida.`), { status: 400 });
  return value;
}

function todayLima() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (name) => parts.find((part) => part.type === name)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function normalizeSupplierResponseDate(value, dispatchDate) {
  const response = validDate(value, "La fecha de respuesta del proveedor");
  const sent = dispatchDate
    ? validDate(dispatchDate, "La fecha de envío")
    : null;
  if (response > todayLima())
    throw Object.assign(
      new Error("La fecha de respuesta del proveedor no puede ser futura."),
      { status: 400 },
    );
  if (sent && response < sent)
    throw Object.assign(
      new Error(
        "La fecha de respuesta no puede ser anterior al envío de la solicitud.",
      ),
      { status: 400 },
    );
  return response;
}

// Registro único de la cotización (Compras simplificado). En ISHUME el importe que envía el
// proveedor ya es el acordado: se guarda una sola vez como importe cotizado y acordado.
// Las fechas llegan escritas como DD/MM/AAAA y se guardan como AAAA-MM-DD. La fecha general
// ofrecida por el proveedor es opcional; las llegadas físicas se registran desde Recepciones.
export function normalizeQuoteRegistration(input = {}) {
  const error = (message) => Object.assign(new Error(message), { status: 400 });
  const fecha = (valor, etiqueta, opcional = false) => {
    if (valor == null || String(valor).trim() === "") {
      if (opcional) return null;
      throw error(`Indica la ${etiqueta}.`);
    }
    const iso = fechaManualAIso(valor);
    if (!iso) throw error(`La ${etiqueta} debe escribirse como DD/MM/AAAA y ser una fecha válida.`);
    if (iso < todayLima()) throw error(`La ${etiqueta} no puede ser anterior a hoy.`);
    return iso;
  };
  // La fecha límite de pago es opcional y nunca se deriva de la entrega: si no llega queda null
  // y registrarCotizacion conserva el valor que ya tuviera la solicitud (o la deja sin definir).
  const fecha_limite_pago = fecha(input.fecha_limite_pago, "fecha límite de pago", true);
  const fecha_entrega = Object.hasOwn(input, "fecha_entrega")
    ? fecha(input.fecha_entrega, "fecha estimada de entrega", true)
    : undefined;
  const total = decimalCents(input.importe_acordado, "El importe acordado");
  if (total <= 0) throw error("El importe acordado debe ser mayor que cero.");
  const documento = typeof input.numero_documento === "string" ? input.numero_documento.trim() : "";
  if (input.numero_documento != null && typeof input.numero_documento !== "string") throw error("El número de documento no es válido.");
  if (documento.length > 100 || /[\x00-\x1f]/.test(documento)) throw error("El número de documento admite hasta 100 caracteres.");
  if (input.observaciones != null && typeof input.observaciones !== "string") throw error("Las observaciones no son válidas.");
  return {
    importe_acordado: (total / 100).toFixed(2),
    adelanto_acordado: "0.00",
    saldo_pendiente: (total / 100).toFixed(2),
    fecha_limite_pago,
    fecha_entrega,
    numero_documento: documento || null,
    observaciones_compra: typeof input.observaciones === "string" ? input.observaciones.trim() || null : null,
  };
}

export function normalizePurchaseConfiguration(input = {}, totalUnits) {
  const total = decimalCents(input.importe_acordado, "El importe acordado");
  if (total <= 0)
    throw Object.assign(
      new Error("El importe acordado debe ser mayor que cero."),
      { status: 400 },
    );
  const advance = decimalCents(
    input.adelanto_acordado,
    "El adelanto acordado",
    { optional: true },
  );
  if (advance > total)
    throw Object.assign(
      new Error("El adelanto no puede superar el importe acordado."),
      { status: 400 },
    );
  const quantity = Number(input.cantidad_primer_lote);
  if (!Number.isSafeInteger(quantity) || quantity <= 0)
    throw Object.assign(
      new Error("La cantidad del primer lote debe ser mayor que cero."),
      { status: 400 },
    );
  if (
    !Number.isSafeInteger(totalUnits) ||
    totalUnits <= 0 ||
    quantity > totalUnits
  )
    throw Object.assign(
      new Error(
        "La cantidad del primer lote no puede superar las unidades de la orden.",
      ),
      { status: 400 },
    );
  // Campo opcional heredado: el formulario ya no lo solicita, pero la API lo acepta.
  const nextTerms =
    typeof input.condiciones_entregas_siguientes === "string"
      ? input.condiciones_entregas_siguientes.trim()
      : "";
  const observations =
    typeof input.observaciones_compra === "string"
      ? input.observaciones_compra.trim()
      : "";
  const fecha_primer_lote = validDate(
    input.fecha_primer_lote,
    "La fecha del primer lote",
  );
  const fecha_limite_pago = validDate(
    input.fecha_limite_pago,
    "La fecha límite de pago",
    true,
  );
  if (fecha_primer_lote < todayLima())
    throw Object.assign(
      new Error(
        "La fecha estimada del primer lote no puede ser anterior al día actual.",
      ),
      { status: 400 },
    );
  if (fecha_limite_pago && fecha_limite_pago < todayLima())
    throw Object.assign(
      new Error(
        "La fecha límite de pago no puede ser anterior a la aceptación de la cotización.",
      ),
      { status: 400 },
    );
  if (nextTerms.length > 2000 || observations.length > 2000)
    throw Object.assign(
      new Error("Las observaciones admiten hasta 2000 caracteres."),
      { status: 400 },
    );
  return {
    importe_acordado: (total / 100).toFixed(2),
    adelanto_acordado: (advance / 100).toFixed(2),
    saldo_pendiente: ((total - advance) / 100).toFixed(2),
    cantidad_primer_lote: quantity,
    fecha_primer_lote,
    fecha_limite_pago,
    condiciones_entregas_siguientes: nextTerms || null,
    observaciones_compra: observations || null,
  };
}
