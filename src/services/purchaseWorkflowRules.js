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

export function filterSolicitations(rows, filter = "todas") {
  if (!Array.isArray(rows)) return [];
  if (filter === "todas") return rows;
  return rows.filter((row) => {
    const states = (row.ordenes || []).map((order) => order.estado);
    switch (filter) {
      case "cotizacion":
        return ["Generada", "Enviada", "Respondida"].includes(row.estado);
      case "configurada":
        return row.estado === "Cerrada" && states.includes("Borrador");
      case "aprobacion":
        return states.includes("Pendiente de aprobación");
      case "aprobada":
        return states.includes("Aprobada");
      case "parcial":
        return states.includes("Parcialmente recibida");
      case "completa":
        return states.includes("Recibida");
      case "cancelada":
        return states.includes("Cancelada");
      default:
        return false;
    }
  });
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
  if (quantity < totalUnits && !nextTerms)
    throw Object.assign(
      new Error(
        "Indica cómo se entregarán las unidades de los siguientes lotes.",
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
