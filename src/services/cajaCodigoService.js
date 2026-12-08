import { PREFIJOS_CAJA, formatearCodigoCaja } from '../../public/js/shared/cajasCalculos.js';

// Códigos CR-/CD- de cajas. Deben reservarse DENTRO de la transacción que registra las cajas:
// el bloqueo de la fila del tipo serializa las solicitudes simultáneas y, si la transacción se revierte,
// el contador también se revierte, de modo que dos cajas nunca comparten código. Mismo patrón que REC-/REP-.
// Orden de bloqueo: quien registre un lote bloquea antes secuencias_codigo_recepcion y luego esta tabla.

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// Reserva `cantidad` códigos consecutivos con un solo bloqueo y una sola actualización.
export async function reservarCodigosCaja(conn, prefijo, cantidad = 1) {
  if (!Object.hasOwn(PREFIJOS_CAJA, prefijo)) throw fail('Tipo de caja inválido.', 500);
  if (!Number.isSafeInteger(cantidad) || cantidad < 1) throw fail('Cantidad de códigos de caja inválida.', 500);
  const [[fila]] = await conn.query(
    '/* cajas:bloquear_secuencia */ SELECT ultimo_numero FROM secuencias_codigo_caja WHERE tipo=? FOR UPDATE', [prefijo]);
  if (!fila) throw fail('No está configurada la secuencia de códigos de caja.', 500);
  const ultimo = Number(fila.ultimo_numero);
  const codigos = Array.from({ length: cantidad }, (_, i) => formatearCodigoCaja(prefijo, ultimo + i + 1));
  await conn.query('/* cajas:avanzar_secuencia */ UPDATE secuencias_codigo_caja SET ultimo_numero=? WHERE tipo=?', [ultimo + cantidad, prefijo]);
  return codigos;
}

export async function siguienteCodigoCaja(conn, prefijo) {
  const [codigo] = await reservarCodigosCaja(conn, prefijo, 1);
  return codigo;
}
