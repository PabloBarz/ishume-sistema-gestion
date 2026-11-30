import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const porDefecto=fileURLToPath(new URL('../../storage/ordenes/',import.meta.url));
const directorio=()=>resolve(process.env.ORDENES_PDF_STORAGE_DIR||porDefecto);
const ruta=id=>{
  if(!Number.isSafeInteger(Number(id))||Number(id)<1)throw new Error('ID de solicitud inválido para el archivo PDF.');
  return join(directorio(),`${Number(id)}.pdf`);
};

export async function leerPdfSolicitud(id){
  try{return await readFile(ruta(id));}catch(error){if(error.code==='ENOENT')return null;throw error;}
}

// Conserva una copia inmutable del PDF emitido; los documentos del proveedor
// siguen almacenándose por separado en PAGOS_STORAGE_DIR.
export async function archivarPdfSolicitud(id,buffer){
  const destino=ruta(id);
  await mkdir(directorio(),{recursive:true,mode:0o700});
  try{await writeFile(destino,buffer,{flag:'wx',mode:0o600});}
  catch(error){if(error.code!=='EEXIST')throw error;}
  return await readFile(destino);
}
