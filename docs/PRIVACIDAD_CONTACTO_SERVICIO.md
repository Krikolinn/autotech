# Contacto en servicios de auxilio: texto técnico y borrador de aviso de privacidad

> **Borrador para revisión legal.** Este documento no es asesoría jurídica ni un aviso de privacidad definitivo. Lo
> preparó el equipo técnico para que un profesional en protección de datos (LFPDPPP y su Reglamento) lo revise,
> complete los datos del responsable y decida la redacción final. Ningún texto aquí debe publicarse sin esa revisión.

## 1. Descripción técnica (para la persona que revisa)
| Dato | Quién lo ve | Cuándo | Cuánto se conserva |
|---|---|---|---|
| Teléfono comercial del prestador | Cliente de la solicitud | Solo mientras el servicio está aceptado, en camino o en servicio | Es dato del negocio; no cambia |
| Teléfono del cliente (opcional) | Personal activo del establecimiento asignado | Solo si el cliente marcó la casilla de consentimiento y mientras el servicio está activo | Se borra de AutoTech al retirarlo o al cerrarse el servicio (completado, cancelado o vencido) |
| Mensajes rápidos (lista cerrada, sin texto libre) | Cliente y prestador asignado | Durante el servicio | Se conservan como historial del servicio; no contienen datos personales |
| Registro de consulta del teléfono | Uso interno para atender disputas | Cada vez que el prestador ve el número | Se guarda quién y cuándo, nunca el número |

Controles:
- Los prestadores no seleccionados y las cuentas ajenas reciben el mismo error que ante un servicio inexistente.
- El número no se copia a notificaciones, correos, bitácoras ni auditoría.
- El consentimiento se registra con su versión (`2026-11-v1`) y fecha, y puede retirarse en cualquier momento.

Estado actual (2026-11-05): activo en producción solo para solicitudes y prestadores DEMO; el servidor rechaza
compartir el teléfono privado en operaciones reales hasta que se apruebe este aviso.

Copias fuera de la tabla: los respaldos automáticos de la base pueden conservar el número hasta que expiren; no se
editan. AutoTech no lo escribe en registros, pero no se verificó si los registros internos del proveedor de
infraestructura conservan parámetros de peticiones.

Límite honesto: AutoTech deja de mostrar el número, pero no puede borrar lo que el prestador ya haya anotado o
guardado en su propio teléfono.

## 2. Borrador comprensible (sección del aviso de privacidad)
**Contacto durante un servicio de auxilio vial**

Cuando aceptas la oferta de un prestador, AutoTech te muestra el teléfono comercial de ese negocio para que puedas
llamarle mientras el servicio está en curso.

Si quieres, también puedes compartir tu número de teléfono con el prestador que elegiste. Solo lo compartimos si tú
lo autorizas expresamente para ese servicio, y lo usamos únicamente para coordinar la llegada y la atención. Ningún
otro prestador lo verá.

Puedes dejar de compartirlo en cualquier momento desde la solicitud. Cuando el servicio termina, se cancela o vence,
AutoTech deja de mostrarlo y lo elimina de nuestros sistemas. Ten en cuenta que, si el prestador ya lo consultó, pudo
haberlo anotado; en ese caso puedes ejercer tus derechos frente a ese negocio y frente a AutoTech.

Los mensajes rápidos («Voy en camino», «Estoy en el lugar», etc.) se guardan como parte del historial del servicio
y no incluyen tus datos de contacto.

**Finalidades:** coordinar un servicio de auxilio vial aceptado. Son finalidades necesarias solo si decides compartir
tu teléfono; si no lo compartes, el servicio puede continuar usando el teléfono del prestador.

**Pendientes para la revisión legal:** identidad y domicilio del responsable; si el prestador actúa como tercero
receptor o encargado y la cláusula de transferencia correspondiente; medios para ejercer derechos ARCO y revocar el
consentimiento; plazos de conservación del registro de consultas; mecanismo para comunicar cambios al aviso.
