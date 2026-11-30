// LEGACY ONLY: requiere una base existente que aun tenga solicitudes_cotizacion.contenido_json.
// Ejecutar solo como parte de un procedimiento de actualizacion revisado para esa base; no corresponde a instalaciones nuevas.
import {pool} from '../src/config/db.js';
import {generarOrdenCompraPdf} from '../src/services/ordenCompraPdfService.js';
import {archivarPdfSolicitud,leerPdfSolicitud} from '../src/services/ordenPdfArchiveService.js';

try {
  const [rows]=await pool.query('SELECT id_solicitud,contenido_json FROM solicitudes_cotizacion ORDER BY id_solicitud');
  let archivadas=0,existentes=0;
  for(const row of rows){
    if(await leerPdfSolicitud(row.id_solicitud)){existentes++;continue;}
    const orden=typeof row.contenido_json==='string'?JSON.parse(row.contenido_json):row.contenido_json;
    if(!orden||typeof orden!=='object'||!Array.isArray(orden.productos)||!orden.proveedor||!orden.codigo||!Number.isFinite(Number(orden.total))){
      throw new Error(`La solicitud ${row.id_solicitud} no contiene una instantánea válida; no se archivó ningún PDF posterior a ese registro.`);
    }
    await archivarPdfSolicitud(row.id_solicitud,generarOrdenCompraPdf({...orden,id_solicitud:row.id_solicitud}));
    archivadas++;
  }
  console.log(`PDF históricos archivados: ${archivadas}; ya existentes: ${existentes}; solicitudes revisadas: ${rows.length}.`);
} finally {
  await pool.end();
}
