# Auditoría AutoTech — 2026-11-02 (actualizada 2026-11-03)

Baseline antes de tocar nada: `node --test tests/` → **241 passed / 0 failed** (Node 24.21). Tras la auditoría: 248 / 0. Tras el checkout en servidor: **267 passed / 0 failed / 0 skipped** (incluye 17 pruebas contra PostgreSQL 18 real).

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

No verificado todavía: el ERP con rol empleado bajo las nuevas políticas (escrituras) y el agente IA (Edge Function sin desplegar).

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
