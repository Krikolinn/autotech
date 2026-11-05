# NOTIF-3 — resultado local

Implementación de correo y bandeja sobre el contrato de `supabase/migrations/20261120_notificaciones.sql`, leído sin modificarlo. No se desplegaron funciones, no se configuraron secretos reales, no se contactó Supabase remoto, no se añadieron dependencias npm y no se creó ningún commit.

## Archivos

- `notificaciones-core.js`: catálogo de los 19 eventos, plantillas en español, texto y HTML escapado, rutas de app sin credenciales ni parámetros de consulta, saneamiento, clasificación de respuestas, comparación constante, verificación Svix y adaptadores.
- `supabase/functions/enviar-notificaciones/index.ts`: handler `Deno.serve`, POST autenticado por secreto de cron, compuerta de correo, reclamo por RPC, envío y registro con `reclamo_id`, límite de lote y presupuesto temporal.
- `supabase/functions/webhook-correo/index.ts`: firma sobre el cuerpo original, traducción de eventos y RPC con deduplicación persistente.
- `notificaciones.js`: bandeja, contador, lectura individual/en bloque, navegación y resumen ERP. Reutiliza los diálogos de `ui-motion.js` para Escape, ciclo de Tab y restauración del foco.
- `avisos.js`, `avisos-core.js`: nueva fuente `notificaciones` en el mismo controlador; claves compartidas con los avisos existentes, sin otro temporizador independiente.
- `auth.js`, `index.html`, `inventory-excel.js`: campana junto a Mi cuenta, diálogo, texto honesto, tarjeta y puntos de actualización del resumen ERP.
- `tests/notificaciones-core.test.mjs`, `tests/notificaciones-funciones.test.mjs`, `tests/notificaciones-ui.test.mjs`: pruebas nuevas sin red.
- `tests/avisos-integracion.test.mjs`, `tests/dom-ids.test.mjs`, `tests/contratos-modulos.test.mjs`: cinco fuentes en el controlador, IDs dinámicos nuevos y namespace de la bandeja. El verificador de sintaxis ya descubre todos los módulos de la raíz.

## Arquitectura y decisiones

La base produce filas transaccionales y controla permisos, vigencia del destinatario y de la entidad, leases, reintentos y estados. El navegador solo utiliza RPC autenticadas; nunca recibe service role. El cliente con `SUPABASE_SERVICE_ROLE_KEY` existe únicamente dentro de los handlers Edge.

El despachador utiliza `notificaciones_reclamar` con `p_canal='correo'`, `p_limite=25`, `p_lease_segundos=120`. Procesa un solo lote, reserva 12 segundos antes de iniciar cada envío y detiene su transporte a los 50 segundos. Resend dispone de 10 segundos por petición. Las filas sin procesar conservan el lease y pueden recuperarse al vencerlo. Cada resultado vuelve por la sobrecarga de seis argumentos de `notificaciones_registrar_intento`, incluido `p_reclamo_id`. Un fallo de persistencia devuelve 503 y conserva la posibilidad de reintento con la misma idempotencia. Los conteos separan resultados del proveedor de intentos registrados.

`NOTIF_PROVEEDOR` selecciona `desactivado` (predeterminado), `registro` o `resend`; un valor desconocido también desactiva. `registro` nunca realiza red ni escribe contenido en consola: genera un ID sintético estable con SHA-256. Su aceptación solo sirve para ensayo; no prueba entrega. No debe usarse contra una cola real; además exige `NOTIF_PERMITIR_REGISTRO=true`, sin la cual queda desactivado. Cambiar proveedor significa implementar otro adaptador con `enviar({para, asunto, texto, html, claveIdempotencia})`; no exige cambiar SQL.

La clave SQL agrupa un evento para varios destinatarios: su unicidad incluye destinatario y canal. Por ello, la clave individual enviada a Resend es `notificacion:<id de fila>:<clave SQL>`; si excede 256 caracteres se sustituye la parte larga por SHA-256. El adaptador transmite esa clave sin alterarla en `Idempotency-Key`. Esto evita conflictos 409 al notificar al personal de un mismo negocio y no incorpora correos a la clave. Un 409 por payload diferente es permanente; un conflicto concurrente identificado como tal es temporal.

Las plantillas omiten motivos y JSON libres, coordenadas, importes arbitrarios, correos de terceros, RFC y CLABE. Solo incorporan referencias numéricas cortas y, en invitaciones, un nombre de equipo saneado y escapado. La invitación explica que el administrador comparte el enlace; nunca incluye el token. El pie es: «Este aviso es informativo; la información vigente está en AutoTech.» La URL base elimina consulta y fragmento previo; debe configurarse con la ruta pública de la app, sin secretos en la ruta.

Los logs del despachador contienen exclusivamente `id`, `evento` y `resultado`. El webhook no registra contenido. Los errores del proveedor no se copian: se guardan códigos técnicos y detalles fijos saneados, de hasta 200 caracteres.

El webhook verifica HMAC-SHA256 con Web Crypto, secreto `whsec_` decodificado de base64, mensaje `<svix-id>.<svix-timestamp>.<cuerpo original>`, tolerancia de 300 segundos hacia pasado o futuro y varias firmas `v1,`. Compara firmas con acumulación XOR. Usa `svix-id` como identificador de evento para deduplicación SQL y `data.email_id` para localizar el mensaje. Espera la persistencia antes de responder 200; errores de RPC, mensaje todavía desconocido o timeout devuelven 503 para permitir reintentos. El transporte de esa RPC tiene un tope de 5 segundos.

## Estados y canales

| Estado | Significado |
| --- | --- |
| `pendiente` | Espera su próximo intento. |
| `enviando` | Tiene lease y `reclamo_id`. |
| `aceptada_proveedor` | El proveedor aceptó la petición; todavía no acredita entrega. |
| `entregada` | Entrega confirmada por webhook, o aviso disponible en la app. |
| `fallida` | Error permanente, intentos agotados, rebote o queja. |
| `descartada` | Canal inactivo, destinatario sin correo verificado o entidad no vigente. |
| `leida` | El usuario marcó el aviso de la app como leído. |

Los intentos son `aceptada`, `temporal` o `permanente`. 429, 5xx, red y timeout son temporales. Los otros 4xx son permanentes, salvo el conflicto concurrente explícito de Resend. SQL conserva sus cinco esperas (1, 5, 15, 60 y 240 minutos) y su máximo de intentos; el código no los reemplaza.

Canales: `app` está activo inicialmente; `correo` y `push` están inactivos. Esta tarea implementa correo y app. No implementa ni promete push. Los avisos descartados por canal inactivo no se reactivan automáticamente al habilitarlo.

## Eventos

El catálogo cubre `pedido_nuevo`, `pedido_confirmado`, `pedido_rechazado`, `pedido_listo`, `pedido_vencido`, `pedido_entregado`, `pedido_cancelado_cliente`, `reserva_por_vencer`, `auxilio_solicitud_nueva`, `oferta_recibida`, `oferta_aceptada`, `oferta_no_elegida`, `servicio_en_camino`, `servicio_iniciado`, `servicio_completado`, `servicio_cancelado`, `servicio_vencido`, `invitacion_personal` y `alta_comercial_cambio`.

SQL permite correo solo para `pedido_nuevo`, `pedido_rechazado`, `pedido_listo`, `reserva_por_vencer`, `auxilio_solicitud_nueva`, `oferta_recibida`, `oferta_aceptada`, `servicio_cancelado`, `invitacion_personal` y `alta_comercial_cambio`. Las plantillas cubren también los eventos exclusivos de la app.

| Webhook Resend | Acción |
| --- | --- |
| `email.sent` | 200, sin cambio: la aceptación ya se registró al enviar. |
| `email.delivered` | RPC con `delivered`; SQL cambia aceptación por entrega. |
| `email.bounced` | RPC con `bounced`; SQL marca fallida. |
| `email.complained` | RPC con `complained`; SQL marca fallida. |
| `email.delivery_delayed` | RPC con `delivery_delayed`; queda registrado sin inventar una entrega ni reenvío. |
| Otros | 200 sin mutación, después de verificar firma. |

## Bandeja y ERP

`mis_notificaciones(p_limite=200, p_solo_no_leidas=false)` alimenta la lista y el contador de no leídas dentro de esa ventana. La interfaz dice cuántos avisos recientes muestra; con 200 filas, la etiqueta accesible aclara el alcance del contador. El contrato no devuelve un total global, por lo que no se inventa. La primera lectura no lanza toasts históricos; cada aviso nuevo se anuncia una vez. Las claves se conservan en el almacenamiento de sesión existente, con respaldo en memoria si falla, y se limpian al cambiar de cuenta.

La fuente nueva respeta pestaña visible, sesión, lecturas en vuelo y retroceso hasta cinco minutos. Sigue sondeando aunque la bandeja esté vacía para detectar eventos posteriores. Los toasts de pedidos y solicitudes comparten claves con el sondeo anterior, incluidas variantes «lista/en ruta» y cancelaciones. El contador se calcula desde los avisos de la app, no desde los toasts.

`marcar_notificaciones_leidas` permite lectura individual o de todos los avisos cargados. Los fallos conservan el estado sin leer. Una lectura en vuelo anterior no revierte una marca local exitosa; las respuestas de una sesión anterior se ignoran.

Los enlaces abren Pedidos, ERP, panel del prestador, Mi negocio o las solicitudes del cliente en Auxilio. Los correos de cancelación/vencimiento cuyo reclamo no permite distinguir negocio y cliente abren la bandeja, desde donde la fila completa resuelve la vista correcta. Los enlaces no llevan tokens ni datos de negocio. La tarjeta ERP llama `negocio_resumen_pendientes(p_tipo='refaccionaria', p_id=<negocio activo>)`, muestra cantidad y plazo más próximo y descarta respuestas antiguas al cambiar de negocio o sesión.

Si faltan RPC (`PGRST202`/`42883`), la bandeja y el resumen explican que aún no están disponibles, sin inundar de toasts ni bloquear las vistas anteriores. El texto de alcance es: «Por ahora los avisos se ven dentro de AutoTech. Los avisos por correo se activarán cuando AutoTech configure su proveedor.»

## Limitación del contrato de canales y dudas pendientes

El SQL vigente revoca todo acceso directo a `notificaciones_canales`, incluso para `service_role`, y no ofrece una RPC de consulta del canal. No es posible leer el `activo` real antes de reclamar usando únicamente este contrato. No se añadió un SELECT que fallaría por permisos ni se modificó SQL.

Se añadió la compuerta local `NOTIF_CORREO_ACTIVO=true`, obligatoria además de un adaptador activo; falta, `false`, proveedor desactivado o configuración Resend incompleta terminan sin reclamar y sin crear cliente Supabase. **Esta compuerta no consulta el estado SQL**. Debe mantenerse sincronizada por el dueño. La RPC de reclamo sigue comprobando el canal SQL, pero si existe desincronización puede descartar filas como `canal_inactivo` al reclamar. Para garantizar estrictamente «no llamar a reclamar cuando el canal SQL esté inactivo» hace falta una futura RPC autorizada de lectura de canales; queda pendiente fuera de esta tarea por la prohibición de modificar SQL.

Antes de activar producción, el dueño debe decidir cómo resolver esa lectura o aceptar expresamente la sincronización operativa. También debe aprobar dominio/remitente, URL pública, periodicidad del cron y tratamiento de rebotes/quejas. Esta implementación registra rebotes y quejas según el contrato existente; no añade una lista global de supresión ni altera permisos.

## Instrucciones futuras para el dueño — no ejecutadas

1. Resolver la limitación de consulta de canal descrita arriba. Mantener la compuerta Edge apagada durante la preparación. Confirmar que NOTIF-2 ya está instalada por el proceso habitual; esta tarea no aplica migraciones.
2. Crear el proveedor elegido y verificar un dominio de envío propio. Publicar exactamente los registros DNS que indique Resend para SPF y DKIM y esperar su verificación. Definir una dirección de remitente de ese dominio. Referencia: [dominios en Resend](https://resend.com/docs/dashboard/domains/introduction).
3. Configurar secretos en Supabase Edge, fuera del navegador y del repositorio: `NOTIF_CRON_SECRET` aleatorio, `NOTIF_PROVEEDOR=resend`, `NOTIF_REMITENTE`, `RESEND_API_KEY`, `NOTIF_APP_URL` y, al registrar el webhook, `RESEND_WEBHOOK_SECRET`. Mantener `NOTIF_CORREO_ACTIVO=false`. El runtime Edge debe disponer de `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`; nunca copiar service role a `app.js`, HTML ni configuración pública.
4. Revisar y desplegar ambas funciones con el CLI/proyecto apropiados. La verificación JWT de la pasarela debe estar deshabilitada para estos dos endpoints: el despacho usa su propio Bearer de cron y el webhook usa Svix, no un JWT de usuario. Los handlers mantienen su autenticación propia. No se cambió configuración de despliegue en esta tarea.
5. En Resend, registrar el webhook HTTPS `/functions/v1/webhook-correo`, seleccionar los cinco eventos documentados y guardar su secreto `whsec_` en el entorno Edge. Hacer una prueba supervisada de firma y entrega. Un 503 indica que debe reintentarse; no reconocer manualmente eventos no persistidos. Referencia: [verificación de webhooks](https://resend.com/changelog/managing-webhooks-via-api).
6. Preparar el cron de despacho para POST a `/functions/v1/enviar-notificaciones`, con `Authorization: Bearer <NOTIF_CRON_SECRET>` obtenido de un almacén seguro, nunca embebido en SQL versionado. Una frecuencia inicial posible es cada minuto; evaluar backlog, duración y cuota del proveedor. Cada ejecución procesa como máximo 25 filas. El generador de recordatorios `notificaciones_generar_recordatorios` debe tener su programación independiente si no existe aún; no se instaló ningún planificador ni extensión aquí.
7. Con cron todavía detenido, habilitar el canal correo y su proveedor mediante `admin_configurar_canal_notificacion` como superadmin autorizado. Activar la compuerta Edge solo después de confirmar ese estado; luego habilitar el cron y observar conteos de aceptación, registro y entrega. No confundir HTTP 200 del envío con entrega. No usar el adaptador `registro` en producción.
8. Para pausar: detener cron y apagar primero la compuerta Edge; esperar ejecuciones en vuelo y después desactivar el canal SQL. Nunca alternar proveedor/remitente/URL mientras haya intentos ambiguos pendientes: cambiar el payload con la misma clave produce conflicto de idempotencia. Revisar las ventanas de retención de claves del proveedor al planificar recuperación prolongada. Referencia: [idempotencia Resend](https://resend.com/changelog/idempotency-keys).

## Validación local

Las pruebas simulan `Deno.serve`, entorno, fetch, cliente Supabase, tiempo y DOM. Ejecutan el cuerpo real de ambos handlers, retirando únicamente imports y las dos anotaciones TypeScript sencillas, sin transpiler ni dependencias nuevas. Las pruebas UI ejecutan el motor real de diálogos además del controlador real de sondeo.

Resultados finales:

- **516 pruebas aprobadas, 0 fallidas**, en los 36 archivos que no necesitan PostgreSQL local. Incluyen las **23 pruebas nuevas** de núcleo, funciones y UI, y las regresiones de avisos, ERP, IDs, contratos y sintaxis. Ejecución equivalente: `node --test --test-isolation=none $(rg --files-without-match 'postgres-local.mjs' tests -g '*.test.mjs')`.
- La ejecución dirigida de las tres suites nuevas más avisos, ERP y verificadores pasó **91/91**.
- TypeScript instalado localmente: `tsc --noEmit --strict --allowJs --target es2022 --module esnext --moduleResolution bundler --lib es2022,dom` sobre ambos handlers, con declaraciones temporales mínimas de Deno y del cliente Supabase en `/tmp`: aprobado. Es una comprobación estática local; **no sustituye `deno check` con los tipos reales de Supabase**. Deno no está instalado en este entorno.
- `git diff --check`: aprobado. No hay modificaciones en SQL existente.
- La suite completa con PostgreSQL se intentó y quedó bloqueada por el sandbox: `listen EPERM: operation not permitted 127.0.0.1` al reservar el puerto efímero. No se atribuyen esos resultados a la implementación ni se consideran aprobadas las pruebas SQL. No se alteró el helper para ocultar el bloqueo y no se contactó una base remota.
- No se probaron envío real, DNS, despliegue, pasarela Supabase ni cron real. Son tareas futuras del dueño, no acciones realizadas aquí.

La retención de idempotencia documentada por Resend es de 24 horas; la clave estable no garantiza deduplicación indefinida si una aceptación queda sin persistir durante más tiempo. El proceso de recuperación debe considerar ese límite. [Documentación de idempotencia](https://resend.com/docs/dashboard/emails/idempotency-keys). La implementación manual de la firma sigue el esquema publicado por [Svix](https://docs.svix.com/receiving/verifying-payloads/how-manual).
