# Auditoría AutoTech — 2026-11-02 (actualizada 2026-11-03)

Baseline antes de tocar nada: `node --test tests/` → **241 passed / 0 failed** (Node 24.21). Tras la auditoría: 248 / 0. Tras el checkout en servidor: 267 / 0. Tras el bloque ERP/sesión/agente: 274 / 0. Tras el bloque de preparación para lanzamiento: **296 passed / 0 failed / 0 skipped** (26 pruebas contra PostgreSQL 18 real).

## Veredicto de arquitectura

No se justifica una reconstrucción. El núcleo (`logistics-core.js`, `ai-agent-core.js`) es puro y está muy probado; la ubicación ya es un subsistema formal (fuente, precisión, timestamp, estado pendiente/confirmada, descarte de respuestas tardías). Los problemas graves estaban en **seguridad de la base en vivo** y en **regresiones recientes sin commit**, no en la estructura. Se corrige in situ.

Deuda estructural real (no bloqueante): adaptadores grandes (`logistics-ecosystem.js` 2.5k líneas, `inventory-excel.js` 2.7k), handlers `onclick` en línea que obligan a exponer funciones en `window`, Tailwind por CDN en producción.

## Hallazgos críticos

| # | Hallazgo | Estado |
|---|---|---|
| C1 | **Base en vivo sin endurecer**: políticas `true` en `productos` (INSERT/UPDATE/DELETE), `productos_costos`, `lotes_importacion_excel`, `movimientos_inventario`, `establecimientos_servicio` (UPDATE). Cualquier usuario con sesión podía borrar el catálogo o leer márgenes. Las políticas de Fase 6 nunca se aplicaron. | **Aplicado 2026-11-03** con `supabase/migrations/20261102_endurecimiento_rls.sql`. Verificado: 0 políticas `true` fuera de lecturas públicas; anon solo lee catálogo, negocios y reseñas. |
| C2 | `mensajes_chat` legible y escribible por **anónimos** (`anon`, `true`). | En C1. |
| C3 | Escalada de privilegios: el registro dejaba elegir rol `empleado` → `user_metadata` → `profiles.rol`; la UI decidía el rol con `user_metadata`; y un botón "Cambiar Rol" daba acceso al ERP a cualquier sesión. | Corregido en cliente (rol leído de `profiles`, selector y botón eliminados). Trigger `trg_proteger_rol_perfil` en C1. |
| C4 | Clave de Gemini movida al navegador (`config-publica.js`, cambio sin commit) y llamada directa a Google desde `ai-agent.js`. Nunca llegó a un commit. | Eliminada; el agente usa la Edge Function `asesor-ia` con JWT. **Rota la clave** (estuvo servida por Live Server). |
| C5 | `reducir_stock_producto` ejecutable por `anon` vía RPC: cualquiera podía vaciar el stock. | En C1 (REVOKE). |
| C6 | `refaccionarias` editable por cualquiera cuando `propietario_id IS NULL` (las 3 sucursales actuales). | En C1. |
| C7 | Vistas `SECURITY DEFINER` (`vista_dashboard_refaccionaria` expone inversión/margen sin sesión). | En C1 (`security_invoker`). |

## Hallazgos altos

| # | Hallazgo | Estado |
|---|---|---|
| A1 | Datos comerciales inventados (teléfonos 1234 5678, RFC ficticio, garantía de 30 días, enlaces a `/privacidad.html` inexistente). | Revertido a `null`; la UI muestra "pendiente". Copia de tus cambios en el scratchpad de la sesión. |
| A2 | Catálogo ficticio (`MOCK_PRODUCTS`) inyectado en filtros y agente si Supabase fallaba. | Eliminado; estado de error con reintento. |
| A3 | Agente IA cotizaba envío desde (0,0) para sucursales sin coordenadas (`Number(null) === 0`). | Corregido + prueba de regresión. |
| A4 | Errores técnicos crudos de Gemini mostrados al usuario. | Mensajes por estado HTTP; detalle a consola. |
| A5 | `supabase-js@2` sin versión fija (riesgo de cadena de suministro). | Fijado a 2.45.4. |
| A6 | Promesa "Entrega Auxilio Vial en 25 min" sin respaldo. | Reemplazada por texto verificable. |
| A7 | **Checkout calcula totales en el cliente** e inserta `pedidos`/`partidas` directamente; no descuenta stock; la RPC `crear_pedido_multidestino` de Fase 4 no existe en la base. Un usuario puede crear pedidos con precios arbitrarios. | **Resuelto 2026-11-03**: RPC `checkout_cotizar` / `checkout_crear_pedido` (`supabase/migrations/20261103_checkout_servidor.sql`), aplicada y verificada en vivo. Ver «Checkout en servidor». |
| A9 | El checkout de **servicios** (grúa, servicio móvil) fallaba siempre: el navegador insertaba `tipo_item: 'servicio'` y el CHECK de la base solo admite `servicio_grua` / `servicio_*_movil`. | Resuelto: el servidor escribe el `tipo_item` correcto. |
| A11 | Doble clic en «Confirmar» enviaba dos solicitudes y mostraba dos avisos (el servidor lo absorbía por idempotencia). | Resuelto: cerrojo síncrono en `confirmCheckout` + prueba de mutación. |
| A12 | Tras el endurecimiento RLS el personal ve productos inactivos y el escaparate no filtraba `activo`: un empleado veía piezas desactivadas en la tienda. | Resuelto: `.eq('activo', true)` explícito en el catálogo + prueba. |
| A13 | Logout dejaba visible el panel ERP con inversión/márgenes y los caches del ERP en memoria. | Resuelto: cierre local único (oculta, cierra modal, recarga para vaciar memoria). |
| A14 | Sin `onAuthStateChange`: una sesión terminada en otra pestaña o sin renovación seguía mostrando la UI de usuario. | Resuelto: `SIGNED_OUT` dispara el cierre local. |
| A15 | Una sesión guardada inválida (token revocado/corrupto) rompía TODA la app: PostgREST rechazaba incluso el catálogo público (401 en todos los reintentos). | Resuelto: al iniciar, `auth.getUser()` confirma la sesión y, si Auth la rechaza, se descarta localmente. |
| A16 | Edición en ERP exigía «Modelo» aunque el alta no lo captura: piezas dadas de alta en el ERP no podían editarse. | Resuelto: campo opcional. |
| A17 | Edge Function `asesor-ia`: CORS `*`, revelaba «falta GEMINI_API_KEY» a quien no tenía sesión, sin tope de tokens. | Resuelto y desplegado (v2): lista de orígenes, auth antes de config, `maxOutputTokens`, validación de turnos. **Falta el secret `GEMINI_API_KEY` (nueva clave).** |
| A10 | `tests/index.js` ocultaba los archivos de prueba que no cargaban (los reportaba como «actividad asíncrona»): un archivo entero podía desaparecer con el resumen casi en verde. | Resuelto: un fallo de importación es ahora una prueba fallida `[carga]`. |
| A8 | Edge Function `asesor-ia` no desplegada: el agente responde "no está desplegado". | Pendiente: `supabase secrets set GEMINI_API_KEY=… && supabase functions deploy asesor-ia`. |

## Medios / bajos

- Advisors: `pg_trgm` en `public`; "Leaked password protection" desactivado en Auth.
- Historial de migraciones no registrado en `supabase_migrations` (se aplicaron por SQL Editor): no hay forma confiable de saber qué se aplicó.
- Contraseña mínima de 6 caracteres en registro.
- Tailwind Play CDN en producción (peso y CSP).

## Verificado en navegador (Live Server :5501)

- Carga de los 6 módulos sin errores de consola; 13 productos reales desde Supabase.
- Navegación: Catálogo, Marcas, Garantías, Auxilio Vial, Contacto apuntan a secciones existentes; Garantías y Contacto muestran "pendiente" honesto.
- GPS denegado → un solo intento, mensaje claro, sin reintento automático.
- GPS concedido → origen `{fuente: gps, precisionM: 30, estado: confirmada}`; tarjeta muestra vendedor, dirección, distancia y envío.
- Añadir al carrito → toast correcto.
- Móvil 375 px: sin scroll horizontal.

Tras aplicar RLS (sin sesión): catálogo 13, establecimientos 7, reseñas 3; `mensajes_chat` 0 filas; DELETE de productos afecta 0 filas; RPC `reducir_stock_producto` y `vista_dashboard_refaccionaria` → 42501.

Checkout en servidor (2026-11-03):
- En vivo, dentro de una transacción revertida, como tu usuario: cotización = total del pedido ($2,329.74 con envío express, recogida y grúa), stock 40→38 y 30→29, servicio guardado como `servicio_grua`. Tras el ROLLBACK: stock 40/30, 0 pedidos, 0 movimientos.
- Desde el navegador sin sesión (PostgREST real): `checkout_cotizar`, `checkout_crear_pedido` e `INSERT` directo en `pedidos` → 42501.
- UI sin sesión: añadir al carrito y «Proceder al Checkout» → «Inicia sesión para continuar»; sin errores de consola propios.

## Prueba E2E con sesión real (2026-11-03, cuenta del propietario, rol `empleado`)

| Paso | Resultado |
|---|---|
| Catálogo autenticado | 13 productos; rol leído de `profiles` = `empleado`. |
| Carrito multidestino | Producto 3 ×2 → GPS (express desde sucursal 1, 1.8 km) + producto 12 ×1 → recoger en sucursal 3. |
| Precio manipulado en el navegador | Producto 3 a $1.00 en `localStorage`: el checkout mostró $900.00 (2 × $450) y no envió el precio. |
| Total mostrado | `checkout_cotizar` → $1,751.60 = (1,310 + 200) × 1.16; el DOM muestra exactamente ese total. |
| Payload del navegador | Solo `producto_id`, `cantidad`, `destino`; en la confirmación además `total_esperado` y `clave_idempotencia`. Sin precios, totales, `user_id` ni costos. |
| Pedido creado | #2: `Pendiente`, `metodo_pago` null, `multi_destino`; 2 sub-órdenes (express $200 / recoger $0), 2 partidas a precio de BD, 2 `salida_venta`. |
| Stock | 40→38 (producto 3) y 30→29 (producto 12); columna gemela `stock` sincronizada. |
| Historial y recarga | El pedido aparece en Mi Cuenta; tras recargar: misma sesión, carrito vacío, historial y stock consistentes. |
| Doble clic | Ambas solicitudes llegaron con la misma clave: una creó #2, la otra devolvió #2 `repetido: true`; stock descontado una vez. **Bug de UI**: dos solicitudes y dos avisos → corregido con un cerrojo síncrono en `confirmCheckout` (+ prueba); verificado en vivo: una sola solicitud (#3). |
| Reintento de red | Reenviar la misma solicitud y clave → #2 `repetido: true`; sin cambios en la base. |
| Precio cambiado | Producto 9 cotizado a $1,032.40, precio subido a $900 en BD → `precio_cambiado`; la UI recotizó y mostró $1,044.00 sin crear pedido. |
| Stock agotado | Stock del producto 9 a 0 → `stock_insuficiente`; la UI quitó la pieza y lo explicó. Sin pedido. |
| Consola | Solo los dos 400 esperados de las pruebas controladas y el aviso conocido de Tailwind CDN. |

Limpieza (registro): línea base tomada a las 06:56:50 UTC (0 pedidos, 0 movimientos). Se eliminaron únicamente los pedidos de prueba #2 y #3 (del propietario, creados después de la línea base), sus 3 sub-órdenes y 3 partidas (cascada) y sus 3 movimientos `salida_venta`; el stock se devolvió con las cantidades de esos movimientos en una sola transacción con verificación (3→40, 12→30, 9→20). El precio y stock del producto 9 alterados para las pruebas se restauraron a $890 / 20. Estado final idéntico a la línea base.

## ERP, sesión y agente IA (2026-11-03)

- **ERP real (rol empleado)**: alta (producto + costo), edición (precio, stock, costo) y desactivación verificadas en la base; el producto de prueba `E2E-ERP-MW0CQBWJ` (#14) y su costo se borraron después (sin pedidos ni movimientos). `tests/rls-erp.test.mjs` cubre personal vs. cliente vs. anon y la protección de rol.
- **Login**: persistencia tras recargas ✔; logout por el botón ✔ (sesión, token, rol, ERP y chat limpios; el servidor niega pedidos y checkout); sesión terminada en otra pestaña ✔; sesión guardada inválida ✔ (se descarta y el catálogo carga). Un `user_metadata.role: 'empleado'` falsificado se ignora (rol = cliente). No probé contraseña incorrecta ni usuario inexistente: requieren escribir contraseñas.
- **Agente IA**: `asesor-ia` desplegada (v2, `verify_jwt`). Probado: sin token → 401; origen ajeno → 403 y preflight sin `Allow-Origin`; sin sesión de usuario → 401; con sesión real desde la UI → «El Agente IA no está configurado en el servidor» (falta el secret). El frontend no contiene clave, endpoint ni cabecera de Gemini.
- **Advisors**: seguridad → quedan las 2 RPC de checkout (intencional) y «Leaked password protection» (interruptor del panel de Auth). `pg_trgm` movida a `extensions`. Rendimiento → 10 políticas con `auth.uid()` por fila reescritas; 12 índices de FK; queda 1 WARN intencional (dos políticas SELECT en `productos`: pública + personal).

Deuda detectada (sin corregir): el personal no está ligado a una refaccionaria (las altas caen en la sucursal 1); los ajustes de stock del ERP no registran `movimientos_inventario`; el ERP guarda «año» como un solo año y el catálogo usa rangos; `editarProducto` depende de que la tabla del ERP esté cargada.

## Checkout en servidor

- El navegador envía solo intención: `{ partidas: [{ producto_id, cantidad, destino }], servicios: [...], total_esperado, clave_idempotencia, referencias }`. Cualquier campo de importe (`precio`, `total`, `user_id`…) se rechaza con `solicitud_invalida`.
- El servidor relee precio (`precio_venta_publico` > `precio`), stock, sucursal activa y sus coordenadas, direcciones (solo del usuario), talleres verificados y tarifas de servicios; recalcula envío (Haversine + tarifas de `logistics-core.js`), servicios, IVA 16 % y total.
- `checkout_crear_pedido` bloquea las filas de productos (`FOR UPDATE` en orden de id), valida stock sumando partidas repetidas, compara `total_esperado` (si difiere → `precio_cambiado` con el nuevo resumen) y crea pedido + sub-órdenes + partidas + `movimientos_inventario` + descuento de stock en una transacción. Cualquier error revierte todo.
- `clave_idempotencia` (uuid, única por usuario) + `pg_advisory_xact_lock`: doble clic o reintento devuelve el mismo pedido sin descontar dos veces.
- Pedidos nuevos: `estado = 'Pendiente'`, `metodo_pago = NULL` (no hay cobro en línea todavía).
- Permisos: `anon` no ejecuta las RPC; `authenticated` no tiene INSERT/UPDATE/DELETE en `pedidos`, `sub_ordenes_envio`, `pedido_items`; RLS de esas tablas es solo SELECT de lo propio. Los advisors marcan las dos RPC `SECURITY DEFINER` como ejecutables por usuarios con sesión: es intencional (validan `auth.uid()`).
- Pruebas (`tests/checkout-servidor.test.mjs`, PostgreSQL efímero): pedido multidestino con totales iguales a `logistics-core.js`, solo servicios, stock insuficiente, partidas repetidas, precio cambiado, manipulación de precio, producto inexistente/inactivo/sin precio/sucursal cerrada, cantidades y destinos inválidos, sin sesión, compra para otro usuario, escritura directa prohibida, 2 y 10 compradores concurrentes, compras cruzadas sin interbloqueo, idempotencia concurrente y rollback ante fallo intermedio.

## Plan priorizado

1. ~~Aplicar `20261102_endurecimiento_rls.sql`~~ hecho; advisors de seguridad: de 6 hallazgos (2 ERROR) a 2 WARN (`pg_trgm` en public, leaked password protection).
2. ~~Checkout en servidor~~ hecho. Siguiente: probarlo con sesión en la interfaz y definir el cobro (hoy el pedido queda «Pendiente» sin método de pago).
3. Desplegar `asesor-ia` y rotar la clave de Gemini.
4. Registrar migraciones con `supabase migration` para tener historial.
5. Partir `logistics-ecosystem.js` (mapa / origen / directorio / cotizaciones) y reemplazar `onclick` en línea por delegación de eventos.
6. Compilar Tailwind en build y añadir CSP.
7. E2E con Playwright para los flujos A–D.

## Preparación para lanzamiento (2026-11-03)

Ver `CHECKLIST_LANZAMIENTO_AUTOTECH.md` (clasificación, inventario de datos, proveedores cartográficos verificados y decisiones pendientes). Implementado sin decisiones de negocio:

- **Modo DEMO** (migración + datos): datos semilla marcados «DEMO ·», sin RFC/teléfonos/domicilios reales ni «verificado», contadores de reseñas en 0, ocultos y no comprables con el modo apagado; banner permanente. Verificado en vivo y en `tests/modo-demo.test.mjs`.
- **Precio final con IVA** en todas las superficies al consumidor; desglose fiscal aparte. **Sin ETA** ni promesas de entrega. **«Sin foto»** en lugar de fotos de stock.
- **Recuperación de contraseña** (Supabase Auth): verificado en vivo hasta el envío del correo (`/recover` 200, `mail.send recovery`); el paso del enlace lo completa la persona. Lógica cubierta en `tests/recuperacion-contrasena.test.mjs` con el adaptador real.
- **Comprobante de pedido** (no factura), con vendedor por sub-orden y desglose; verificado visualmente y en `tests/comprobante.test.mjs`.
- **Aviso del agente IA** sobre el proveedor externo.
- **Auditoría cartográfica** con solicitudes reales: MapTiler (teselas + IP), Nominatim (coordenadas exactas solo al pulsar «Usar mi GPS» en Mis ubicaciones), Google Maps (solo «Ver en mapa»).
- Accesibilidad y checkout honesto del bloque anterior (43 etiquetas, 6 diálogos, contraste AA, sin «24h», sin campos muertos).

## Agente IA multiproveedor (2026-11-03)

- `supabase/functions/asesor-ia/proveedores.js` (JavaScript puro, probado en Node) + `index.ts` (HTTP, sesión, límites). Desplegada v3; mismo contrato con el navegador.
- Cadena por defecto: Groq `openai/gpt-oss-120b` → Groq `qwen/qwen3.8-27b` → Gemini (solo con `GEMINI_API_KEY`).
- Investigación (docs de Groq, 2026-11-03): ambos modelos soportan *tool calling*; **gpt-oss-120b es de producción pero no hace llamadas paralelas ni acepta imágenes**; **Qwen 3.8 27B está en preview, sí hace llamadas paralelas y acepta hasta 3 imágenes**, y cuesta ~5× más ($0.80/$4.00 vs $0.15/$0.60 por M tokens). Groq rechaza `messages[].name` y exige `reasoning_format` parsed/hidden con herramientas en Qwen.
- Recomendación: **gpt-oss-120b como principal** (estable, barato) y Qwen como respaldo y para fotos. Los flujos del agente son casi todos secuenciales (buscar → evaluar → armar → cotizar), así que el paralelismo de Qwen ahorra pocos turnos; reconsiderar cuando Qwen pase a producción. Vigilar `MAX_PASOS_CICLO = 6`: con llamadas de una en una, búsquedas de varias piezas podrían agotarlo (medir con la clave real).
- Verificado en vivo sin clave: 401 sin token y sin usuario, 403 origen ajeno, CORS solo para orígenes permitidos.
- **Verificado en vivo con `GROQ_API_KEY` (2026-11-03, sesión real):**
  - Texto simple: 200, respondió `openai/gpt-oss-120b` (227 ms en el proveedor, 98/47 tokens).
  - Herramientas, con el ciclo real del agente: «balatas para Versa» → `buscar_refacciones_multirefaccionaria` con argumentos válidos → respuesta con precio con IVA ($788.80) y aviso DEMO. Dos turnos de gpt-oss (~0.4–0.8 s cada uno, ~2.7–3.1k tokens de entrada).
  - Foto: gpt-oss se omite (`imagen_no_soportada`, 0 ms, sin llamada), y Qwen leyó el texto de la imagen en 988 ms.
  - Logs: solo eventos `asesor_ia.intento`/`asesor_ia.resultado` con proveedor, modelo, latencia, tokens y código, sin mensajes, sin claves y sin ids de usuario.
  - Sin sesión: 401. Origen ajeno: 403.
- Ajustes tras la prueba: el agente se negaba a mostrar productos DEMO → instrucción de sistema corregida (se muestran y se dice una vez que son ficticios). Además devolvía tablas Markdown que el chat muestra como texto crudo → se le pide texto plano.
- No probado en vivo: el respaldo real hacia Qwen por caída de gpt-oss, y Gemini (no hay `GEMINI_API_KEY`); cubiertos solo por pruebas unitarias.
- Pruebas: `tests/asesor-ia-proveedores.test.mjs` (16): principal, respaldo, 429/498, timeout, tool calling ida y vuelta con el ciclo real del agente, tool call inválido y `tool_use_failed`, respuesta corrupta, falta de clave, ningún proveedor, 401 por proveedor, 413, fotos, métricas sin contenido. Suite: **312 passed / 0 failed**.
