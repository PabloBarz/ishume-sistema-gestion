import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { consolidarOrden } from '../../public/js/shared/consolidacionProductos.js';
import { MAX_MODEL_IMAGE_BYTES, MODEL_IMAGE_PUBLIC_PATH, MODEL_IMAGE_STORAGE_DIRECTORY } from './modelImageService.js';

// PDF de la orden de compra para el proveedor (A4 vertical, en puntos: 595 × 842).
// Solo presentación: los datos llegan de compraMasivaService.obtenerOrden y no se modifican.

// Naranja corporativo sobrio: algo más oscuro que el del logo (≈ #F08200) para fondos con texto blanco.
const NARANJA = [212, 104, 16];
const NEGRO = [20, 16, 12];
const TINTA = [33, 33, 33];
const GRIS = [112, 112, 112];
const LINEA = [210, 210, 210];
const FONDO_ALTERNO = [252, 249, 246]; // tono alterno muy suave
const FONDO_TOTAL = [244, 241, 237]; // fila TOTAL GENERAL: fondo muy claro, texto oscuro
const MM = 72 / 25.4;
const numero = n => new Intl.NumberFormat('es-PE').format(n);

const publico = resolve(dirname(fileURLToPath(import.meta.url)), '../../public');
// El logo oficial (public/img/logo_en_3d.png) tiene prioridad; el anterior solo se usa si el oficial no existe o no es válido.
export const RUTAS_LOGO = Object.freeze([resolve(publico, 'img/logo_en_3d.png'), resolve(publico, 'img/ishume_logo.png')]);

const ARCHIVO_MODELO = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|png|webp)$/i;
const FIRMAS = [
  ['PNG', b => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))],
  ['JPEG', b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['WEBP', b => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'],
];

// Ruta en disco de la fotografía oficial del catálogo (imagen_path = /uploads/modelos/<uuid>.<ext>).
// Mismo criterio que la pantalla: solo nombres generados por el sistema, nunca rutas arbitrarias.
export function rutaImagenModelo(imagenPath, directorio = MODEL_IMAGE_STORAGE_DIRECTORY) {
  if (typeof imagenPath !== 'string' || !imagenPath.startsWith(MODEL_IMAGE_PUBLIC_PATH)) return null;
  const archivo = imagenPath.slice(MODEL_IMAGE_PUBLIC_PATH.length);
  if (!ARCHIVO_MODELO.test(archivo)) return null;
  const base = resolve(directorio);
  const ruta = resolve(base, archivo);
  return dirname(ruta) === base ? ruta : null;
}

// Lee una imagen y la valida con jsPDF. Si falta o no es válida devuelve null («Sin imagen»).
async function cargarImagen(doc, ruta, leer, maximo = MAX_MODEL_IMAGE_BYTES) {
  if (!ruta) return null;
  try {
    const buffer = await leer(ruta);
    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > maximo) return null;
    const formato = FIRMAS.find(([, coincide]) => coincide(buffer))?.[0];
    if (!formato) return null;
    const datos = new Uint8Array(buffer);
    const { width, height } = doc.getImageProperties(datos);
    if (!(width > 0 && height > 0)) return null;
    return { datos, formato, ancho: width, alto: height };
  } catch { return null; }
}

// Reduce un PNG RGBA/RGB de 8 bits (sin entrelazado) para que su lado mayor no pase de `maxLado` px.
// Promedia por área con alfa premultiplicado (sin halos oscuros en los bordes transparentes).
// Solo usa zlib de Node; si el PNG tiene otro formato devuelve el original sin tocarlo.
export function reducirPng(buffer, maxLado = 480) {
  try {
    const ancho = buffer.readUInt32BE(16), alto = buffer.readUInt32BE(20);
    const [profundidad, tipo, , , entrelazado] = buffer.subarray(24, 29);
    const canales = tipo === 6 ? 4 : tipo === 2 ? 3 : 0;
    if (profundidad !== 8 || !canales || entrelazado || Math.max(ancho, alto) <= maxLado) return buffer;
    const idat = [];
    for (let i = 8; i < buffer.length;) {
      const largo = buffer.readUInt32BE(i), nombre = buffer.toString('ascii', i + 4, i + 8);
      if (nombre === 'IDAT') idat.push(buffer.subarray(i + 8, i + 8 + largo));
      i += largo + 12;
    }
    const crudo = inflateSync(Buffer.concat(idat));
    const fila = ancho * canales;
    const px = Buffer.alloc(fila * alto);
    for (let y = 0; y < alto; y++) {
      const filtro = crudo[y * (fila + 1)], origen = y * (fila + 1) + 1, destino = y * fila;
      for (let x = 0; x < fila; x++) {
        const a = x >= canales ? px[destino + x - canales] : 0;
        const b = y ? px[destino - fila + x] : 0;
        const c = y && x >= canales ? px[destino - fila + x - canales] : 0;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const prediccion = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filtro];
        px[destino + x] = (crudo[origen + x] + prediccion) & 0xff;
      }
    }
    // Recorta el margen totalmente transparente para que el logo visible ocupe su espacio.
    let [ix, iy, fx, fy] = [0, 0, ancho, alto];
    if (canales === 4) {
      [ix, iy, fx, fy] = [ancho, alto, 0, 0];
      for (let y = 0; y < alto; y++) for (let x = 0; x < ancho; x++) if (px[y * fila + x * 4 + 3] > 8) {
        if (x < ix) ix = x; if (x >= fx) fx = x + 1; if (y < iy) iy = y; if (y >= fy) fy = y + 1;
      }
      if (fx <= ix || fy <= iy) return buffer;
    }
    const [anchoUtil, altoUtil] = [fx - ix, fy - iy];
    const escala = Math.min(1, maxLado / Math.max(anchoUtil, altoUtil));
    const nAncho = Math.max(1, Math.round(anchoUtil * escala)), nAlto = Math.max(1, Math.round(altoUtil * escala));
    const salida = Buffer.alloc((nAncho * 4 + 1) * nAlto);
    for (let ny = 0; ny < nAlto; ny++) {
      const y0 = iy + Math.floor(ny * altoUtil / nAlto), y1 = Math.max(y0 + 1, iy + Math.floor((ny + 1) * altoUtil / nAlto));
      for (let nx = 0; nx < nAncho; nx++) {
        const x0 = ix + Math.floor(nx * anchoUtil / nAncho), x1 = Math.max(x0 + 1, ix + Math.floor((nx + 1) * anchoUtil / nAncho));
        let r = 0, g = 0, b = 0, al = 0, n = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
          const i = y * fila + x * canales, alfa = canales === 4 ? px[i + 3] : 255;
          r += px[i] * alfa; g += px[i + 1] * alfa; b += px[i + 2] * alfa; al += alfa; n++;
        }
        const o = ny * (nAncho * 4 + 1) + 1 + nx * 4;
        if (al) salida.set([Math.round(r / al), Math.round(g / al), Math.round(b / al), Math.round(al / n)], o);
      }
    }
    const bloque = (nombre, datos) => {
      const cuerpo = Buffer.concat([Buffer.from(nombre, 'ascii'), datos]);
      const largo = Buffer.alloc(4); largo.writeUInt32BE(datos.length);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(cuerpo));
      return Buffer.concat([largo, cuerpo, crc]);
    };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(nAncho, 0); ihdr.writeUInt32BE(nAlto, 4); ihdr.set([8, 6, 0, 0, 0], 8);
    return Buffer.concat([buffer.subarray(0, 8), bloque('IHDR', ihdr), bloque('IDAT', deflateSync(salida)), bloque('IEND', Buffer.alloc(0))]);
  } catch { return buffer; }
}

// El logo reducido se guarda en memoria: se calcula una vez por archivo (si el archivo cambia, se recalcula).
const logosReducidos = new Map();
const leerLogoReducido = leer => async ruta => {
  const original = await leer(ruta);
  if (!Buffer.isBuffer(original)) return original;
  const clave = `${ruta}:${original.length}:${crc32(original)}`;
  if (!logosReducidos.has(clave)) logosReducidos.set(clave, reducirPng(original));
  return logosReducidos.get(clave);
};

async function cargarLogo(doc, rutas, leer) {
  for (const ruta of rutas) {
    const logo = await cargarImagen(doc, ruta, leerLogoReducido(leer), 10 * 1024 * 1024);
    if (logo?.formato === 'PNG') return logo;
  }
  return null;
}

// Ajuste proporcional dentro de una caja: nunca deforma ni recorta.
export function ajustar(ancho, alto, maxAncho, maxAlto) {
  const escala = Math.min(maxAncho / ancho, maxAlto / alto);
  return { ancho: ancho * escala, alto: alto * escala };
}

export async function generarOrdenCompraPdf(orden, { leerArchivo = readFile, rutasLogo = RUTAS_LOGO, directorioImagenes = MODEL_IMAGE_STORAGE_DIRECTORY } = {}) {
  // Un modelo por identificador oficial, con cantidades sumadas sin duplicar; valida proveedor y total.
  const { productos, total } = consolidarOrden(orden);
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait', compress: true });
  doc.setProperties({ title: `Orden de compra ${orden.codigo}`, author: 'ISHUME', subject: `Orden de compra para ${orden.proveedor}` });
  const anchoPagina = doc.internal.pageSize.getWidth();
  const altoPagina = doc.internal.pageSize.getHeight();
  const margen = 36;
  const ancho = anchoPagina - margen * 2;

  const rutas = [...new Set(productos.map(p => rutaImagenModelo(p.imagen_path, directorioImagenes)).filter(Boolean))];
  const [logo, ...imagenes] = await Promise.all([cargarLogo(doc, rutasLogo, leerArchivo),
    ...rutas.map(ruta => cargarImagen(doc, ruta, leerArchivo))]);
  const imagenPorRuta = new Map(rutas.map((ruta, i) => [ruta, imagenes[i] ? { ...imagenes[i], alias: `modelo-${i}` } : null]));
  const imagenDe = p => imagenPorRuta.get(rutaImagenModelo(p.imagen_path, directorioImagenes)) || null;

  // ── Cabecera (≈26 mm): bloque negro con el logo y bloque naranja con el título y el código ──
  let y = margen;
  const altoCabecera = 26 * MM;
  const anchoLogo = Math.round(ancho * 0.36);
  doc.setFillColor(...NEGRO).rect(margen, y, anchoLogo, altoCabecera, 'F');
  doc.setFillColor(...NARANJA).rect(margen + anchoLogo, y, ancho - anchoLogo, altoCabecera, 'F');
  if (logo) {
    const caja = ajustar(logo.ancho, logo.alto, anchoLogo - 24, altoCabecera - 12);
    doc.addImage(logo.datos, 'PNG', margen + (anchoLogo - caja.ancho) / 2, y + (altoCabecera - caja.alto) / 2, caja.ancho, caja.alto, 'logo-ishume', 'MEDIUM');
  } else {
    doc.setFont('helvetica', 'bold').setFontSize(16).setTextColor(255, 255, 255)
      .text('ISHUME', margen + anchoLogo / 2, y + altoCabecera / 2 + 5.5, { align: 'center' });
  }
  const xTitulo = margen + anchoLogo + 20;
  doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(255, 255, 255).text('ORDEN DE COMPRA', xTitulo, y + altoCabecera / 2 - 1);
  doc.setFont('helvetica', 'normal').setFontSize(9.5).text(String(orden.codigo), xTitulo, y + altoCabecera / 2 + 13);
  y += altoCabecera + 10;

  // ── Proveedor y fecha de emisión en una franja horizontal con divisores finos ──
  const columna = ancho / 2;
  const interlinea = 9.5 * doc.getLineHeightFactor();
  const dato = (etiqueta, valor, x, anchoColumna) => {
    doc.setFont('helvetica', 'bold').setFontSize(8.5);
    const anchoEtiqueta = doc.getTextWidth(etiqueta) + 5;
    doc.setFontSize(9.5);
    return { etiqueta, x, anchoEtiqueta, lineas: doc.splitTextToSize(String(valor ?? ''), anchoColumna - anchoEtiqueta) };
  };
  const datos = [dato('PROVEEDOR:', orden.proveedor, margen, columna - 14), dato('FECHA DE EMISIÓN:', orden.fecha, margen + columna + 12, columna - 12)];
  const altoDatos = 12 + Math.max(...datos.map(d => d.lineas.length)) * interlinea;
  for (const d of datos) {
    doc.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor(...GRIS).text(d.etiqueta, d.x, y + 14.5);
    doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(...TINTA).text(d.lineas, d.x + d.anchoEtiqueta, y + 14.5);
  }
  doc.setDrawColor(...LINEA).setLineWidth(0.4)
    .line(margen, y, margen + ancho, y)
    .line(margen + columna, y + 4, margen + columna, y + altoDatos - 4)
    .line(margen, y + altoDatos, margen + ancho, y + altoDatos);
  y += altoDatos + 16;

  // ── Título de sección con su barra naranja ──
  doc.setFillColor(...NARANJA).rect(margen, y, 3, 12, 'F');
  doc.setFont('helvetica', 'bold').setFontSize(10.5).setTextColor(...TINTA).text('DETALLE DE MODELOS SOLICITADOS', margen + 9, y + 9.5);
  y += 12 + 7;

  // ── Tabla: AutoTable calcula la altura de cada fila (texto en varias líneas o la fotografía, lo que sea mayor)
  // y, con rowPageBreak «avoid», pasa la fila completa a la página siguiente si no cabe. ──
  const altoImagen = 18 * MM;
  const anchoImagen = 24 * MM;
  const referencia = `Orden de compra ${orden.codigo}`;
  const proveedorBreve = doc.setFont('helvetica', 'normal').setFontSize(8).splitTextToSize(`Proveedor: ${orden.proveedor}`, ancho * 0.6)[0];
  autoTable(doc, {
    startY: y,
    // En las páginas siguientes el margen superior deja sitio para la referencia breve de la orden.
    margin: { top: margen + 22, left: margen, right: margen, bottom: 50 },
    head: [['IMAGEN', 'MODELO', 'CANTIDAD']],
    body: productos.map(p => ['', p.modelo, numero(p.cantidad)]),
    foot: [[{ content: 'TOTAL GENERAL', colSpan: 2 }, `${numero(total)} UNIDADES`]],
    theme: 'grid', showHead: 'everyPage', showFoot: 'lastPage', rowPageBreak: 'avoid',
    styles: { font: 'helvetica', fontSize: 9.5, textColor: TINTA, lineColor: LINEA, lineWidth: 0.4, valign: 'middle',
      cellPadding: { top: 5, bottom: 5, left: 8, right: 8 }, overflow: 'linebreak' },
    headStyles: { fillColor: NARANJA, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5, halign: 'center', lineColor: NARANJA,
      cellPadding: { top: 4, bottom: 4, left: 8, right: 8 } },
    bodyStyles: { minCellHeight: altoImagen + 8, fillColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: FONDO_ALTERNO },
    footStyles: { fillColor: FONDO_TOTAL, textColor: TINTA, fontStyle: 'bold', fontSize: 10, lineColor: LINEA,
      cellPadding: { top: 6, bottom: 6, left: 8, right: 8 } },
    columnStyles: { 0: { cellWidth: 30 * MM, halign: 'center' }, 1: { halign: 'left' }, 2: { cellWidth: 34 * MM, halign: 'center', fontSize: 10, fontStyle: 'bold' } },
    willDrawPage: (datosPagina) => {
      if (datosPagina.pageNumber < 2) return;
      doc.setFont('helvetica', 'bold').setFontSize(8).setTextColor(...TINTA).text(referencia, margen, margen + 8);
      doc.setFont('helvetica', 'normal').setTextColor(...GRIS).text(proveedorBreve, margen + ancho, margen + 8, { align: 'right' });
      doc.setDrawColor(...NARANJA).setLineWidth(0.6).line(margen, margen + 13, margen + ancho, margen + 13);
    },
    didParseCell: (celda) => {
      if (celda.section === 'head' && celda.column.index === 1) celda.cell.styles.halign = 'left';
      if (celda.section === 'foot') celda.cell.styles.halign = celda.column.index === 0 ? 'right' : 'center';
    },
    didDrawCell: (celda) => {
      if (celda.section !== 'body' || celda.column.index !== 0) return;
      const producto = productos[celda.row.index];
      const imagen = imagenDe(producto);
      const { x, y: yCelda, width, height } = celda.cell;
      if (!imagen) {
        doc.setFont('helvetica', 'italic').setFontSize(7.5).setTextColor(...GRIS).text('Sin imagen', x + width / 2, yCelda + height / 2 + 2.5, { align: 'center' });
        return;
      }
      // Misma caja para todas las filas (≈18 × 24 mm), proporcional y centrada: horizontales y verticales sin deformar.
      const caja = ajustar(imagen.ancho, imagen.alto, Math.min(width - 10, anchoImagen), Math.min(height - 8, altoImagen));
      doc.addImage(imagen.datos, imagen.formato, x + (width - caja.ancho) / 2, yCelda + (height - caja.alto) / 2, caja.ancho, caja.alto, imagen.alias, 'MEDIUM');
    },
  });

  // ── Pie de página en todas las hojas ──
  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    const yPie = altoPagina - 26;
    doc.setDrawColor(...LINEA).setLineWidth(0.4).line(margen, yPie - 12, margen + ancho, yPie - 12);
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...GRIS)
      .text(`ISHUME · Orden de compra ${orden.codigo}`, margen, yPie)
      .text(`Página ${i} de ${paginas}`, margen + ancho, yPie, { align: 'right' });
  }
  return Buffer.from(doc.output('arraybuffer'));
}
