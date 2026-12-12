# 08. Evidencias pendientes para sustentar la tesis

Las capturas deben salir de una instalación identificable, ocultando nombres personales, documentos, correos, teléfonos, credenciales y cualquier dato de proveedor/colegio que no pueda divulgarse. Las pruebas con escritura deben hacerse en ambiente de prueba, no sobre operaciones reales.

| Módulo | Pantalla / operación | Qué debe aparecer | Qué observación apoya |
|---|---|---|---|
| Inicio | Login y sesión con rol | Acceso permitido, usuario de prueba anonimizado y menú autorizado | Seguridad y separación de permisos |
| Compras | Crear una compra consolidada para varios colegios | Proveedor, modelos consolidados, totales y cantidades asignadas por colegio | Trazabilidad del pedido consolidado |
| Compras | Intentar duplicar una cantidad ya comprometida | Mensaje/resultado del rechazo y saldo original sin cambio | Control de sobrecompra |
| Recepciones | Recepción parcial de varias líneas | Código REC, fecha, modelos con cantidades recibidas y pendientes conservados | Lotes y entregas parciales |
| Recepciones | Llegada con una unidad defectuosa | Cantidad recibida/conforme/dañada, incidencia asociada y estado | Control de calidad e incidencia |
| Reposición | Registrar reposición de una incidencia | Código REP, cantidad repuesta, incidencia origen y saldo por reponer | Continuidad de la reposición |
| Cajas CR | Registrar caja física mixta y abrir su QR | Código CR legible, contenido por modelo y página protegida de consulta | Trazabilidad física/QR |
| Kardex | Consultar entrada de recepción | Lote/modelo/cantidad y referencia fuente | Entrada conforme sin duplicación |
| Distribución | Distribuir lote entre dos colegios | Cantidades por colegio, total y pendientes después de asignar | Atribución correcta a contratos |
| Preparación | Registrar avances parciales | Línea, cantidad acumulada y saldo aún por preparar | Progreso de preparación |
| Embalaje | Crear caja CD y consultar etiqueta/QR | Código CD, contenido y límites de unidades preparadas | Control de embalaje |
| Despacho | Confirmación completa | Contrato, cantidades finales, fecha/responsable y confirmación única | Salida controlada |
| Seguimiento | Registrar salida, llegada y recepción | Acontecimientos en orden, receptor/conformidad y evidencia | Trazabilidad del despacho |
| Kardex | Consultar salida de despacho | Movimiento relacionado con el detalle despachado | Inventario después de despacho |
| Pagos | Registrar abono parcial y luego consultar saldo | Importe acordado, abonos, fechas, método y saldo | Seguimiento financiero |
| Pagos | Corregir abono | Motivo y datos anteriores/nuevos sin credenciales | Control de correcciones |
| Restricciones | Sobrepasar saldo de recepción, disponibilidad de distribución, stock o saldo de pago | Validación visible y registro sin modificación | Controles de integridad |
| Auditoría | Consultar acción exitosa y rechazo | Módulo, acción, resultado, usuario de prueba y entidad sin secretos | Rendición de cuentas |

## Evidencias técnicas adicionales

1. Exportar estructura efectiva de la base de pruebas y compararla con `ishume_bd_unificada.sql` (sin adjuntar registros personales).
2. Guardar requests/responses anonimizadas de la API mediante colección de Postman o herramienta equivalente, incluyendo errores 400/401/403/404/409/5xx relevantes.
3. Adjuntar salida de las pruebas ejecutadas con la fecha, commit y nombre de base aislada.
4. Adjuntar captura de configuración PHP con URL y autenticación enmascaradas, más respuestas de ejemplo anonimizadas.
5. Para trabajo en equipo, exportar el historial remoto actual o enlaces a commits/PR, no solo la lista local de ramas.

## Repositorio PHP necesario

Solicitar al equipo: endpoint del archivo PHP definido por `CONTRATOS_API_URL`, includes/controladores/modelos llamados, esquema de las tablas que consulta, documentación de estados de contrato, autenticación y CORS, ejemplos JSON de listado/detalle con datos anonimizados y evidencia de sincronización de IDs `id_modelo_compras`. No enviar `.env` ni credenciales; basta una configuración redactada con nombres de variables y valores ficticios.
