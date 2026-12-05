import { formatNumber } from '../utils.js';

// Paginación compartida de las tablas (diseño y comportamiento de Kardex).
// - Servidor: el módulo consulta la página y llama a update() con la respuesta de la API.
// - Cliente: paginate(filas, clave) recorta el arreglo ya filtrado por el módulo; si la clave
//   (búsqueda y filtros) cambia, vuelve a la página 1. Los filtros siguen siendo de cada módulo.

export const PAGE_SIZES = Object.freeze([20, 50, 100]);

const plural = (total, [uno, varios]) => `${formatNumber(total) || '0'} ${total === 1 ? uno : varios}`;

/**
 * Monta el pie de paginación dentro de `container`.
 * @param {HTMLElement} container elemento donde se dibuja (conserva su id).
 * @param {object} opciones
 * @param {number[]|null} [opciones.pageSizes] tamaños elegibles; null cuando el servidor usa un tamaño fijo.
 * @param {number} [opciones.pageSize] tamaño inicial.
 * @param {[string, string]} [opciones.unit] nombre singular y plural de los registros.
 * @param {string} [opciones.label] etiqueta accesible del pie.
 * @param {{ size?: string, info?: string, previous?: string, next?: string }} [opciones.ids] ids que otros códigos ya usan.
 * @param {(estado: { page: number, pageSize: number }) => void} [opciones.onChange] se llama al cambiar de página o tamaño.
 */
export function createPagination(container, {
  pageSizes = PAGE_SIZES,
  pageSize = pageSizes?.[0] ?? PAGE_SIZES[0],
  unit = ['registro', 'registros'],
  label = 'Paginación',
  ids = {},
  onChange = () => {},
} = {}) {
  let page = 1;
  let size = pageSize;
  let pages = 0;
  let hasMore = false;
  let busy = false;
  let unavailable = false;
  let lastKey;

  container.classList.add('data-pagination');
  container.setAttribute('aria-label', label);
  container.hidden = false;

  const info = document.createElement('span');
  info.className = 'data-page-info';
  info.setAttribute('aria-live', 'polite');
  const actions = document.createElement('div');
  actions.className = 'data-page-actions';
  const previous = Object.assign(document.createElement('button'), { className: 'btn-cancel', type: 'button', textContent: 'Anterior', disabled: true });
  const next = Object.assign(document.createElement('button'), { className: 'btn-cancel', type: 'button', textContent: 'Siguiente', disabled: true });
  actions.append(previous, next);

  let select = null;
  const children = [];
  if (pageSizes?.length) {
    const sizeLabel = document.createElement('label');
    sizeLabel.className = 'data-page-size';
    const text = document.createElement('span');
    text.textContent = 'Registros por página';
    select = document.createElement('select');
    select.className = 'filter-select';
    select.setAttribute('aria-label', 'Registros por página');
    select.append(...pageSizes.map((value) => new Option(String(value), String(value), value === size, value === size)));
    sizeLabel.append(text, select);
    children.push(sizeLabel);
  }
  children.push(info, actions);
  container.replaceChildren(...children);
  if (ids.size && select) select.id = ids.size;
  if (ids.info) info.id = ids.info;
  if (ids.previous) previous.id = ids.previous;
  if (ids.next) next.id = ids.next;

  function syncButtons() {
    const blocked = busy || unavailable;
    previous.disabled = blocked || page <= 1;
    next.disabled = blocked || !(hasMore || (pages > 0 && page < pages));
  }

  // Estado recibido del servidor o calculado en el cliente. `pages` y `total` pueden faltar
  // cuando la API solo informa si hay más páginas.
  function update({ page: actual = page, pages: totalPages = null, total = null, hasMore: more = null } = {}) {
    unavailable = false;
    page = Math.max(1, Number(actual) || 1);
    pages = Number.isInteger(totalPages) ? totalPages : 0;
    hasMore = more ?? (pages > 0 && page < pages);
    if (Number.isInteger(totalPages) && Number.isInteger(total)) {
      info.textContent = totalPages
        ? `Página ${page} de ${totalPages} · ${plural(total, unit)}`
        : `0 páginas · ${plural(total, unit)}`;
    } else {
      info.textContent = `Página ${page}`;
    }
    syncButtons();
  }

  function change(nuevaPagina) {
    page = nuevaPagina;
    syncButtons();
    onChange({ page, pageSize: size });
  }

  previous.addEventListener('click', () => { if (!previous.disabled) change(page - 1); });
  next.addEventListener('click', () => { if (!next.disabled) change(page + 1); });
  select?.addEventListener('change', () => {
    size = Number(select.value);
    change(1);
  });

  return {
    element: container,
    get page() { return page; },
    get pageSize() { return size; },
    /** Fija la página sin avisar (p. ej., al restaurar una consulta guardada). */
    setPage(value) { page = Math.max(1, Number(value) || 1); syncButtons(); },
    /** Vuelve a la página 1 sin avisar; útil cuando cambian los filtros de una consulta al servidor. */
    reset() { page = 1; syncButtons(); },
    update,
    /** Desactiva la navegación mientras se consulta. */
    setBusy(value) { busy = Boolean(value); syncButtons(); },
    /** Sin datos que paginar (error o validación): muestra el motivo y desactiva la navegación. */
    setUnavailable(text = 'No disponible') { unavailable = true; info.textContent = text; syncButtons(); },
    /** Paginación en el cliente: devuelve las filas de la página actual. */
    paginate(rows, key = '') {
      if (key !== lastKey) { page = 1; lastKey = key; }
      const total = rows.length;
      const totalPages = Math.ceil(total / size);
      page = Math.min(page, Math.max(1, totalPages));
      update({ page, pages: totalPages, total });
      return rows.slice((page - 1) * size, page * size);
    },
  };
}
