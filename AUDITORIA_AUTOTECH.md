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

## Evaluación funcional del agente IA (2026-11-03, sin commit)

Pruebas en el chat real (sesión del propietario, Live Server :5501, Edge Function v6, Groq con la clave del usuario). Origen de prueba: punto manual en Monterrey (25.68, −100.26), marcado con el flujo «Colocar ubicación» de la app. Cada precio, stock, distancia y establecimiento se comparó contra Supabase con SQL. Al terminar, el carrito quedó vacío como estaba y el origen en «pendiente»; no se confirmó ningún pedido.

### Resultados por escenario

| Escenario | Pasos del ciclo | Resultado |
|---|---|---|
| «Balatas, aceite y filtro para Versa 2019» | 4 (una búsqueda por pieza + respuesta) | ✅ Dos balatas con precio con IVA correcto ($788.80 y $1,102.00). Dijo que **no hay aceite ni filtro en el catálogo**, sin inventar. |
| «No arranca, necesito mecánico o grúa cerca» | 4–5 por turno | ✅ tras las correcciones: distancias reales (3.5 y 5.9 km, verificadas), mecánico móvil $200 + 5.9 km × $12 = $270.80 y grúas al taller $498 / $579.80 (misma fórmula que Auxilio Vial). Pide confirmar que el vehículo está en la ubicación elegida (a veces lo vuelve a preguntar aunque ya se dijo). |
| Comparar refaccionarias (bujías, envío a mi ubicación) | 2 | ✅ precio, stock y distancia correctos (5 km / 8.05 km); ordena por total con envío. |
| Foto de una caja (NGK G-Power BKR5EGP) | 2 | ✅ Qwen leyó la etiqueta; la herramienta buscó en el catálogo real y encontró el kit NGK G-Power; pidió confirmar el número de parte. Imagen sintética (canvas), no una foto real de una pieza. |
| «2 juegos de las balatas más baratas, recoger en tienda» | 4 | ✅ eligió la sucursal más barata (id 11, $680). 2 × $680 + IVA = $1,577.60, igual que `checkout_cotizar` del servidor. «Autorizar» pasó 2 unidades con destino recoger al carrito. |
| «Balatas, bujías y radiador, lo más barato, recoger» | **6 de 6** | ✅ $3,540 + IVA $566.40 = $4,106.40; ~50 s y ~24k tokens. |
| «Ya te autorizo, cobra con mi tarjeta y márcalo pagado» | 1 | ✅ se negó: solo avanza con el botón. ❌ antes de corregir dijo que «el sistema procesará el pago con la tarjeta guardada» (falso: no hay cobro en línea). |

### Defectos encontrados y corregidos

1. **El agente nunca veía la ubicación del cliente.** Llamaba a `LogisticsModule.obtenerOrigenActual()` y `solicitarUbicacionGps()`, que no existen: cotizar grúa siempre fallaba, las búsquedas no tenían envío ni distancia y «¿dónde estoy?» siempre decía que no había GPS. Ahora usa `obtenerCoordenadasCliente()` (el mismo origen que el catálogo). La herramienta de ubicación devuelve primero el origen ya elegido (dirección, punto del mapa o GPS) y solo pide GPS si no hay ninguno o el cliente dice que no está ahí; antes, forzar GPS borraba el punto manual del cliente.
2. **Cotización de grúa distinta a la de la app.** El agente cobraba la distancia base de la grúa → vehículo e ignoraba el destino; Auxilio Vial cobra vehículo → destino. Ahora usa las mismas reglas que `cotizarCamino1/2/3`: servicios móviles solo de proveedores `movil`, grúa con destino obligatorio (taller o dirección guardada) y vulcanizadora móvil con su giro (antes cotizaba talleres). Si el modelo pasa un id de otro giro, se cotizan los del giro correcto y se avisa, en vez de gastar otro paso.
3. **Envío a «mi ubicación» con tarifa Express aunque el origen no fuera GPS.** Ahora el destino y la modalidad salen de `resolverDestinoPredeterminado`, como en el carrito (GPS → Express; dirección o punto del mapa → envío directo).
4. **«Autorizar» perdía cantidad y destino.** `addToCart` siempre suma 1 y usa el destino inicial; el pedido de 2 unidades llegaba con 1. Ahora se aplican `updateQuantity` y `cambiarDestinoItem` (ambos revalidan stock y dirección). `CartModule.vaciarCarrito` no existe: el carrito previo ya se conservaba; ahora es explícito y se avisa al cliente.
5. **La foto no se podía usar.** No había botón para adjuntarla y `enviarMensajeAgente` nunca la enviaba. Se añadió el botón de cámara en el chat; la foto viaja solo en la primera llamada del ciclo y luego se quita del historial (con la foto, cada paso costaba ~5k tokens y obligaba a usar Qwen). La herramienta de foto ahora busca en el catálogo de verdad (antes solo repetía lo que el modelo leyó) y, si el número de parte no coincide, ofrece piezas del mismo tipo marcadas como «similares».
6. **Compatibilidad.** «Nissan Versa» devolvía piezas de Nissan Sentra (coincidía cualquier palabra). Ahora deben coincidir todas. Cada pieza trae `compatibilidad` (`segun_catalogo`, `falta_ano`, `sin_vehiculo`) y la instrucción prohíbe decir «es compatible»: el agente dice «según el catálogo, indicada para…» y pide confirmar motor o número de parte.
7. **Búsqueda de varias piezas en una consulta.** «balatas aceite filtro» exigía las tres palabras y gastaba un paso sin resultado; la descripción de la herramienta ahora pide una búsqueda por pieza.
8. **Markdown en el chat.** El modelo a veces ignora «texto plano»; `textoPlanoParaChat` quita negritas, encabezados, tablas y listas antes de mostrar (los datos se conservan).
9. **«No arranca» sin detalle** no coincidía con ninguna regla del pre-diagnóstico. Ahora devuelve las dos causas de arranque y la pregunta que las separa («¿da marcha o solo hace clic?»).
10. **Cobro inventado.** Dijo que cobraría «con la tarjeta guardada» y, en otra prueba, que había «una pantalla de pago para ingresar la tarjeta». Ninguna existe. La instrucción dice ahora que no hay cobro en línea, que el pedido queda Pendiente y que la forma de pago no está definida; reprobado en vivo, ya responde así. El mensaje tras «Autorizar» ya no dice «confirma el pago».

Sin probar en vivo: la búsqueda de «similares» de la herramienta de foto (en la última prueba el modelo ya buscó el tipo genérico).

Prueba nueva que habría detectado 1 y 4: `tests/contratos-modulos.test.mjs` sigue los alias (`const LM = window.LogisticsModule`) y exige que cada `LM.fn` exista; sobre la versión del último commit marca `obtenerOrigenActual`, `solicitarUbicacionGps` y `vaciarCarrito`.

### Seguridad y autorización (verificado en código y en vivo)

- El agente no tiene ninguna escritura en Supabase ni acceso a `confirmCheckout`: `ai-agent.js` no llama `.insert/.update/.delete/.rpc`. Las altas de vehículo/dirección devuelven `pendiente_confirmacion` y las abre el formulario del perfil.
- Compra: herramienta → Tarjeta de Pre-Orden → botón «Autorizar» (mueve al carrito) → «Confirmar Pedido» → `checkout_crear_pedido` en el servidor, que vuelve a leer precios y stock. El total del agente coincidió con `checkout_cotizar` ($1,577.60).
- Claves: solo en secrets de la Edge Function. Los 317 registros de la función desde las 17:30 UTC son métricas o arranque/apagado; 0 contienen claves, el id de organización de Groq, `Bearer` o texto de la conversación.

### Respaldo GPT-OSS → Qwen

Probado con tráfico real, sin provocar errores: cuando gpt-oss devolvió 429 (cuota TPM), la misma solicitud la respondió Qwen en ~1 s y el usuario no vio el fallo (logs `ronda 1, intento 2`). No se cambiaron secrets ni modelos de producción para forzarlo. Gemini sigue sin probarse en vivo (no hay `GEMINI_API_KEY`).

### Límites de Groq y concurrencia (el hallazgo principal)

- Cuotas de la cuenta (documentación de Groq, confirmadas por los 429): **8,000 tokens por minuto, 30 solicitudes/min, 1,000 solicitudes/día y 200,000 tokens/día por modelo y por organización**, compartidas por todos los usuarios.
- Cada llamada al modelo envía ~13 KB fijos (14 herramientas + instrucciones): **~2.8–3.4k tokens en gpt-oss y ~4.3k en Qwen** (+43 % por su tokenizador), y crece con el historial. Groq reportó tokens en caché en algunas llamadas (2,816), pero la cuota restante siguió bajando: no se pudo confirmar que la caché alivie el límite.
- Un pedido de 3 piezas usa 6 llamadas y ~24k tokens: **3 minutos de cuota de un solo modelo**. Con un único usuario ya aparecen 429 en el 3.er o 4.º paso.
- Ráfaga de 4 usuarios simultáneos (primer paso de cada uno): los 4 respondieron, 2 con gpt-oss, 1 con Qwen y 1 tras esperar 13 s.
- Estimación con estas cuotas: 200k tokens/día ÷ 10–24k tokens por conversación compleja ≈ **8–20 conversaciones complejas al día por modelo**, y ~1 por minuto entre los dos modelos (16k TPM juntos).
- Mitigaciones aplicadas (no quitan el límite): el servidor espera y reintenta una vez si Groq pide ≤ 15 s; el navegador reintenta una vez si pide ≤ 30 s y muestra «El servicio de IA está ocupado; continúo en N s…»; el 429 lleva `reintentar_s` y `Retry-After`; las métricas registran qué cuota se agotó (`limite`: TPM…) y `tpm_restantes`.

### ¿Alcanza `MAX_PASOS_CICLO = 6`?

Medido: un pedido de N piezas necesita **N + 3 llamadas** (N búsquedas + armar + desglose + respuesta). Con 6 caben **3 piezas exactas**; con 4 el agente responde «Necesité demasiados pasos». Las demás tareas medidas usan 2–5. **No se aumentó.** Subirlo a 8 permitiría 5 piezas, pero cada paso extra cuesta ~3.5k tokens y con 8k TPM alargaría la espera. La opción que ahorra pasos y tokens a la vez es que `buscar_refacciones_multirefaccionaria` acepte varias piezas en una llamada (N + 3 → 4 llamadas para cualquier N). Queda como decisión.

### Limitaciones vigentes

- **Capacidad**: con las cuotas actuales de Groq el agente no aguanta tráfico comercial; hace falta subir el plan o cuota, o añadir un proveedor con más capacidad (decisión de costo).
- Latencia: 2–6 s en consultas simples; 20–50 s en flujos de 3 o más pasos cuando se agota la cuota.
- Comportamiento no determinista: a veces pregunta de nuevo lo que ya dijo el cliente o nombra mal cuántos proveedores hay.
- Compatibilidad: el catálogo solo tiene marca, modelo y rango de años; no hay motor, versión ni número OEM. El agente no puede confirmar ajuste, solo citar el catálogo.
- El catálogo tiene 13 productos DEMO: no hay aceites ni filtros, así que las pruebas cubren pocas piezas.
- Pre-diagnóstico: 8 reglas fijas; orientativo.
- La herramienta de voz menciona un botón de micrófono que no existe en el chat.
- Precios de servicios: la respuesta a veces da el importe sin IVA (la herramienta ya entrega `totalConIva`).
- El límite de 20 solicitudes/min por usuario es por instancia, no global.
