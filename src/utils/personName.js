/**
 * Normaliza nombres personales para su almacenamiento, respetando tildes, ñ,
 * espacios y separadores habituales de nombres compuestos.
 */
export function normalizePersonName(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('es-PE')
    .replace(/(^|[\s'-])(\p{L})/gu, (_match, separator, letter) => (
      `${separator}${letter.toLocaleUpperCase('es-PE')}`
    ));
}
