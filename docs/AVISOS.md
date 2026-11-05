# Avisos de AutoTech

## Lo que existe hoy (commit eb9d1ca)
Avisos **dentro de la pestaña abierta**: consultas periódicas (30 s negocio y prestador, 45 s cliente) sobre las
mismas RPC y lecturas ya protegidas por RLS, solo con la pestaña visible, sin consultas paralelas y con retroceso ante
errores. Toast, insignias, prefijo «(N)» en el título y región `aria-live`. Con la pestaña cerrada **no** hay avisos y
la interfaz lo dice. Los vencimientos de reservas no cambian.

Por qué no Supabase Realtime todavía: exige publicar tablas en `supabase_realtime` (migración), evaluar la RLS por
cada cambio y suscriptor, y revisar qué columnas viajan en cada evento (las tablas usan privilegios por columna para
ocultar identificadores). El sondeo actual no amplía lo que cada cuenta puede leer y cuesta poco con el tráfico del
piloto. Realtime puede sustituirlo después sin cambiar la presentación (`avisos-core.js`).

## Canal externo (para la pestaña cerrada): evaluación
| Canal | Cómo | Costo | Consentimiento | Funciona realmente |
|---|---|---|---|---|
| Correo transaccional | Edge Function o trigger → proveedor SMTP/API propio (no el SMTP de pruebas de Supabase, limitado) | Proveedores con capa gratuita limitada; requiere dominio verificado (SPF/DKIM) | Aviso de privacidad; opción de baja | Fiable para «pedido nuevo» y «vence pronto», con minutos de retraso posibles |
| Web Push | Service worker + claves VAPID + `Notification.requestPermission()` por acción del usuario | Sin costo por mensaje | Permiso explícito del navegador | Android/escritorio sí; iOS solo como app instalada (PWA) y con permiso |
| WhatsApp/SMS | API de proveedor | Costo por mensaje y plantillas aprobadas | Opt-in explícito | Muy efectivo para negocios, pero no para empezar sin presupuesto |

Recomendación para el piloto: **correo para negocios** en dos eventos (pedido nuevo pendiente y aviso 10 minutos antes de
vencer), con dominio propio, registro de envíos y baja; Web Push como segunda fase cuando exista PWA. Requiere:
dominio, proveedor de correo elegido por el dueño, aviso de privacidad y una migración para cola de avisos
(idempotente por evento). Nada de esto se ha activado.
