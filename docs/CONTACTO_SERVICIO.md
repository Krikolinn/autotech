# Contacto cliente–prestador en un servicio aceptado (diseño, sin implementar)

Objetivo: que cliente y prestador puedan coordinar un auxilio vial ya aceptado (llegada, ubicación exacta, imprevistos)
sin chat, sin exponer datos fuera de ese servicio y sin depender de servicios de pago.

## Principios
- Solo existe para una solicitud en `aceptada`, `en_camino` o `en_servicio`, y solo entre su cliente y el personal
  activo del establecimiento asignado. Antes de aceptar una oferta no hay contacto.
- Consentimiento explícito del cliente, por servicio, revocable; nunca se reutiliza en otro servicio.
- Mínimo dato: el cliente comparte un teléfono solo si quiere; el prestador expone el teléfono comercial que ya es
  público en su ficha, no el personal de sus empleados.
- Caduca sola: al completar, cancelar o vencer, el teléfono compartido se borra (como `ubicacion_minimizada_en`) y
  queda solo la constancia auditada (quién, cuándo, sin el número).

## Mecanismo (tres piezas)
1. **Teléfono del prestador** — al aceptar, la vista del cliente muestra el teléfono comercial del establecimiento
   asignado y un botón «Llamar» (`tel:`). Ya es dato público; no requiere migración más que incluirlo en la RPC de la
   solicitud del cliente cuando hay asignación.
2. **Teléfono del cliente (opcional, con consentimiento)** — casilla al aceptar la oferta: «Compartir mi teléfono con
   este prestador solo durante este servicio». Tabla `contacto_servicio(solicitud_id PK, telefono, compartido_en,
   retirado_en)` sin privilegios directos; RPC `cliente_compartir_telefono(p_solicitud_id, p_telefono)` y
   `cliente_retirar_telefono`, `proveedor_ver_contacto(p_solicitud_id)` (solo personal activo del establecimiento
   asignado y estado vigente; cada lectura se audita sin el número). Validación de 10 dígitos. Borrado del número en
   la misma transición que minimiza la ubicación.
3. **Avisos rápidos predefinidos** (no chat) — lista cerrada: «Voy en camino», «Llego en ~10 min», «Ya estoy en el
   lugar», «No te encuentro, llámame», «Estoy en un lugar seguro». Sin texto libre. Se registran en
   `historial_solicitud_servicio` o una tabla `avisos_servicio` y viajan por el outbox 20261120 como evento
   `servicio_aviso` (canal app), con límite por servicio (p. ej. 10) para evitar abuso.

## Seguridad y privacidad
- Ni el número ni los avisos aparecen en `notificaciones.datos`, logs, correos ni en la supervisión del superadmin
  (solo conteos). El superadmin no lee el número; ante disputas se usa la auditoría sin datos.
- Un empleado revocado pierde el acceso al instante (misma comprobación `notificacion_personal`).
- Texto legal: aviso de privacidad debe mencionar este uso (finalidad, temporalidad, retiro). Pendiente de redacción
  por el dueño; no se inventa contenido legal.
- Fuera de alcance: chat, llamadas enmascaradas o SMS (requerirían proveedor de pago), compartir ubicación en vivo.

## Plan de implementación (cuando se autorice)
Migración local 20261121 (tabla, 4 RPC, evento `servicio_aviso`, borrado al cerrar), pruebas PostgreSQL (acceso solo
de las dos partes, consentimiento, retiro, caducidad, empleado revocado, límite de avisos, sin datos en outbox),
UI en `servicios-solicitud.js` (casilla, botón llamar, botones de aviso) y prueba con sesiones DEMO. Sin despliegue
ni migración en producción sin autorización.
