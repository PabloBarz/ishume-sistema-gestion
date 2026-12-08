// Fechas DD/MM/AAAA. El backend las valida y guarda en formato de MySQL (AAAA-MM-DD); el formulario
// de cotización usa calendarios nativos (AAAA-MM-DD) y las convierte a DD/MM/AAAA al enviarlas.

// Devuelve 'AAAA-MM-DD' si el texto es una fecha real en DD/MM/AAAA; si no, null.
export function fechaManualAIso(texto) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(texto ?? '').trim());
  if (!m) return null;
  const [dia, mes, anio] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (anio < 2000) return null;
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia
    ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

// 'AAAA-MM-DD' (o un DATETIME) a 'DD/MM/AAAA' para mostrar; vacío si no hay fecha.
export function isoAFechaManual(valor) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valor ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

// Hoy en Lima como 'AAAA-MM-DD', para comparar con las fechas ingresadas.
export function hoyLimaIso() {
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date());
  const parte = tipo => partes.find(p => p.type === tipo)?.value;
  return `${parte('year')}-${parte('month')}-${parte('day')}`;
}
