# 16 — Conservación y eliminación de datos de Delivery (BORRADOR)

> Plazos **[PENDIENTES]** de definir con el abogado (LFPDPPP 2025: bloqueo por el plazo de prescripción, art. 24) y el
> contador (conservación de comprobantes fiscales [CONFIRMAR plazo del CFF]). Ninguna purga está programada todavía:
> implementarla requiere estos plazos.

| Dato | Dónde | Finalidad | Conservación propuesta | Eliminación o bloqueo |
|---|---|---|---|---|
| Documentos de identidad y licencia | Storage `repartidor-documentos` y `repartidor_documentos` | Verificar la elegibilidad | Mientras la persona opere + [PLAZO] | Borrado del archivo; la fila queda sin ruta y bloqueada |
| Documentos rechazados | Ídem | Ninguna, una vez rechazados | [PLAZO CORTO] | Borrado del archivo |
| Ubicación durante la entrega | `entregas.ultima_lat/lng`, `repartidores.ultima_*` | Seguimiento del cliente, incidentes | [PLAZO DE RECLAMACIÓN] | Poner las coordenadas en NULL; conservar los horarios |
| Teléfono y nombre público | `repartidores` | Contacto operativo | Mientras opere | Anonimización (flujo ARCO existente) |
| Condiciones económicas, liquidaciones y partidas | `entregas`, `delivery_liquidaciones*` | Fiscal y laboral | [PLAZO FISCAL] | Bloqueo, nunca edición |
| Bitácora de accesos a documentos | `delivery_documentos_accesos` | Rendición de cuentas | [PLAZO] | Inmutable hasta vencer el plazo |
| Auditoría administrativa | `auditoria_administrativa` | Rendición de cuentas | [PLAZO] | Inmutable |
| Sesiones y tokens | `auth.sessions`, `auth.refresh_tokens` | Autenticación | Lo que dure la sesión | Revocación al suspender (20261127) |

Derechos ARCO: ver `18_PROCEDIMIENTO_ARCO.md`. Cancelar los datos implica bloquearlos durante el plazo de
prescripción antes de suprimirlos.
