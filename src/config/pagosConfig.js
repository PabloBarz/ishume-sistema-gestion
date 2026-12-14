// Desactivado por defecto. No controla registros iniciales ni nuevos abonos.
export const permisosPagos = () => ({
  editar_cotizacion: process.env.PAGOS_EDITAR_COTIZACIONES === 'true',
  corregir_abonos: process.env.PAGOS_CORREGIR_ABONOS !== 'false',
});

const montoConfig = (valor, defecto) => {
  const texto = valor || defecto;
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(texto)) throw new Error('Configuración de límites de Pagos inválida.');
  const [soles, centavos = ''] = texto.split('.');
  return Number(soles) * 100 + Number(centavos.padEnd(2, '0'));
};

// Configurables por entorno, sin agregar controles de configuración al formulario.
export const limitesAbonos = () => ({
  Yape: {
    operacion: montoConfig(process.env.PAGOS_YAPE_MAXIMO_OPERACION, '500.00'),
    diario: montoConfig(process.env.PAGOS_YAPE_MAXIMO_DIARIO, '2000.00'),
  },
  Transferencia: {
    operacion: montoConfig(process.env.PAGOS_BCP_MAXIMO_OPERACION, '38000.00'),
    diario: montoConfig(process.env.PAGOS_BCP_MAXIMO_DIARIO, '76000.00'),
  },
});
