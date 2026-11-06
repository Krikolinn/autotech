# Contacto cliente–prestador en un servicio asignado

Objetivo: coordinar un auxilio aceptado mediante teléfono consentido y avisos predeterminados, sin chat libre,
llamadas dentro de la app, WhatsApp ni servicios adicionales. Implementación local SRV-20261121; sin despliegue.

## Implementación

La migración `supabase/migrations/20261121_contacto_servicio.sql` se aplica después de la cadena completa hasta
20261120. No cambia las migraciones históricas, cron ni dependencias. Tiene BEGIN/COMMIT y recarga PostgREST.

El contacto solo existe en `aceptada`, `en_camino` y `en_servicio`. La asignación procede exclusivamente de
`solicitudes_servicio.establecimiento_id`; una oferta enviada, rechazada o descartada no autoriza a consultar.
El cliente debe ser el dueño. El prestador debe cumplir `privado.notificacion_personal` para el asignado, lo que
exige membresía activa y rol vigente. No hay excepción administrativa para leer teléfonos.

Las tres tablas tienen RLS y todos los privilegios directos revocados para PUBLIC, anon, authenticated y
service_role, incluidas las secuencias. Las cinco RPC públicas son SECURITY DEFINER, con `search_path=''` y
EXECUTE únicamente para authenticated:

- `cliente_contacto_servicio`: nombre y teléfono comercial válido de diez dígitos, valor real de `verificado`,
  estado del consentimiento propio y últimos dos dígitos, nunca el teléfono completo del cliente; últimos 20 mensajes.
- `cliente_compartir_telefono`: consentimiento booleano explícitamente true, normaliza espacios/guiones y valida
  diez dígitos. Guarda la versión `2026-11-v1`. Compartir de nuevo elimina la marca de retiro previa.
- `cliente_retirar_telefono`: borra el número y marca retiro por cliente; repetir el retiro es idempotente.
- `proveedor_contacto_servicio`: devuelve el número compartido o null. Audita cada lectura que devuelve un número,
  con solicitud, actor, establecimiento y fecha, sin el valor. Sin número no se genera acceso auditado.
- `servicio_enviar_mensaje`: determina el lado, valida su lista cerrada y solo admite minutos (5–180) para
  `llegada_estimada`, donde son obligatorios. Sin texto libre ni cambios del estado comercial por enviar un mensaje.

Todas las RPC autorizan y bloquean primero la solicitud con FOR UPDATE. Inexistente, ajena o no activa devuelve
exactamente `Servicio no disponible`, SQLSTATE 42501. Compartir sin consentimiento devuelve
`consentimiento_requerido`, 22023. Los límites devuelven `limite_mensajes`, 22023: 20 segundos por actor/solicitud,
2 minutos por código/lado y 30 mensajes totales por servicio. Una misma clave UUID por actor/solicitud devuelve el
mensaje original antes de evaluar límites y no produce otro aviso. El candado hace que las sesiones concurrentes
vean las inserciones confirmadas antes de comprobar los límites.

El outbox añade `servicio_mensaje` a `notificaciones_evento_check`; la prueba inspecciona el nombre que genera
PostgreSQL antes de aplicar la migración. `privado.notificar` conserva el cuerpo de 20261120 y solo incorpora la
lista `solicitud`, `codigo`, `minutos` para este evento, antes del caso genérico servicio. No incorpora el evento
a la lista de correo. Los productores usan únicamente ARRAY['app'], clave `msg:<id>` y destinatarios de la
contraparte. `notificacion_entidad_vigente` conserva el CASE completo y exige estado activo para el nuevo evento.
La plantilla sin teléfono se comparte entre `notificaciones.js` y `avisos-core.js` mediante
`notificaciones-core.js` y `supabase/functions/_shared/notificaciones-core.js`.

El trigger AFTER UPDATE OF estado borra el teléfono al salir del conjunto activo y registra
`motivo_retiro='servicio_cerrado'`. Es SECURITY DEFINER y **no captura excepciones**: si falla, falla toda la
transacción de cierre. Las RPC comprueban nuevamente el estado en cada lectura. No se copia el número al
historial, auditoría administrativa, accesos ni notificaciones. Los vencimientos históricos por cron solo afectan
solicitudes abiertas/con ofertas; la prueba de transición activa a vencida usa SQL propietario para comprobar la
barrera de privacidad sin cambiar esa política comercial.

### Interfaz

`contacto-servicio-core.js` concentra consentimiento literal, listas cerradas, renderizado seguro, validación de
minutos y errores en español. `servicios-core.js` crea tarjetas solo para solicitudes activas, en la vista propia
del cliente y la bandeja asignada del prestador. `servicios-solicitud.js` conecta las RPC con la sesión vigente.

El cliente ve nombre comercial y enlace `tel:` solo con diez dígitos válidos. Si `telefono_verificado` es false,
se muestra «Teléfono registrado por el negocio». La casilla siempre nace desmarcada y el campo vacío, con
`type="tel"`, `inputmode="tel"` y `autocomplete="tel"`. El consentimiento explica finalidad, retiro y la posibilidad
de que quien consultó haya anotado el número. Se muestran solo los últimos dos dígitos del consentimiento propio.

«Ver contacto» del prestador consulta bajo demanda; **el sondeo nunca llama a proveedor_contacto_servicio**.
La lista inicial de mensajes del prestador se obtiene con esa consulta. Los botones rápidos respetan el lado.
La llegada estimada exige seleccionar 5, 10, 15, 20, 30, 45, 60 o 90 minutos; no hay selección predeterminada,
cálculo de ETA ni estimación automática. Cada envío nuevo genera un UUID; un reintento tras error de red conserva
el UUID y payload. El éxito libera la clave; un rechazo de validación permite corregir y enviar una nueva.

Los errores PGRST202/42883 ocultan la tarjeta; un rechazo 42501 también elimina lo que pudiera estar mostrándose.
Las respuestas de otra sesión o nodos sustituidos no pintan teléfonos. No se escriben teléfonos en console,
almacenamiento local, avisos ni toasts. CSS permite envolver controles y limita anchos; botones y enlaces tienen
44 px mínimos. La validación visual real a 360 px y la apertura de `tel:` requieren navegador/dispositivo.

### Retención y reversión

Al retirar/cerrar, `contacto_servicio.telefono` queda NULL. Se conserva únicamente la constancia de consentimiento
y retiro. Los mensajes y accesos se conservan: contienen códigos, minutos, identificadores y fechas, sin teléfonos,
coordenadas ni texto libre. Los identificadores siguen sujetos a los controles de acceso descritos.

`supabase/operaciones/reversion_contacto_servicio_20261121.sql` elimina trigger, RPC, auxiliares y tablas; borra
primero del outbox los eventos `servicio_mensaje` (sus intentos/eventos dependientes se eliminan por CASCADE),
restaura las dos funciones y el CHECK de 20261120. Se acepta la pérdida de estos avisos efímeros al revertir;
las demás notificaciones permanecen. La reversión también elimina los consentimientos, mensajes y accesos locales.

### Validación

`tests/contacto-servicio.test.mjs` prepara PostgreSQL efímero con la cadena completa hasta 20261121, usando el
patrón de notificaciones. Incluye autorización y error indistinguible, oferta no elegida, consentimiento false/null,
retiro/reshare, cierres, fallo atómico del borrado, empleado revocado, códigos/minutos, idempotencia/outbox,
frecuencias/tope, sesiones concurrentes, permisos directos, ausencia de datos sensibles en trazas, retención,
regresión SRV/pedidos, reversión y reaplicación. **Claude ejecuta PostgreSQL; no se ejecutó en esta tarea.**

`tests/contacto-servicio-ui.test.mjs` prueba el núcleo y el adaptador real con DOM simulado: consentimiento,
`tel:`, minutos explícitos, demanda del prestador, degradación, errores, reintentos, sesión obsoleta y ausencia de
logs sensibles. Los contratos de módulos, DOM, sintaxis, UI de servicios y avisos se verifican con Node.
La cadena de reversión conjunta incorpora 20261121 antes de revertir 20261120.

### Validación de Claude (2026-11-05)

- PostgreSQL local: `tests/contacto-servicio.test.mjs` 12/12 (se corrigió una consulta de la propia prueba que leía
  dos columnas como un JSON). UI: 8/8, incluida una prueba nueva del repintado.
- Corrección: el sondeo repinta las tarjetas cada ciclo y borraba el teléfono, la casilla o los minutos que la
  persona estaba capturando; ahora se conservan en memoria (nunca en almacenamiento) durante el repintado.
- Corrección: el campo de teléfono y el selector de minutos salían con texto blanco sobre fondo blanco; usan la clase
  `search-input` de la app.
- Móvil (panel a 360 px, tarjeta renderizada con datos de ejemplo y el CSS real): sin desborde horizontal, controles
  ≥ 44 px, texto legible. Falta abrir `tel:` en un teléfono real; producción aún no tiene 20261121.

### Pendientes

Aplicar 20261121 en producción requiere autorización. Probar `tel:` en dispositivo. Revisión legal del borrador
`docs/PRIVACIDAD_CONTACTO_SERVICIO.md` antes de habilitar la función a clientes reales.
