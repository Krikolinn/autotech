# Auditoría AutoTech — 2026-11-02

Baseline antes de tocar nada: `node --test tests/` → **241 passed / 0 failed** (Node 24.21). Después: **248 passed / 0 failed**.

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
| A7 | **Checkout calcula totales en el cliente** e inserta `pedidos`/`partidas` directamente; no descuenta stock; la RPC `crear_pedido_multidestino` de Fase 4 no existe en la base. Un usuario puede crear pedidos con precios arbitrarios. | **Pendiente** (siguiente acción). |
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

No verificado: login real, ERP con rol empleado bajo las nuevas políticas, checkout real, ERP, agente IA (requiere sesión y Edge Function desplegada).

## Plan priorizado

1. ~~Aplicar `20261102_endurecimiento_rls.sql`~~ hecho; advisors de seguridad: de 6 hallazgos (2 ERROR) a 2 WARN (`pg_trgm` en public, leaked password protection).
2. Checkout en servidor: RPC `SECURITY DEFINER` que relee precios/stock, calcula envío y descuenta stock en una transacción; el cliente solo envía ids, cantidades y destino.
3. Desplegar `asesor-ia` y rotar la clave de Gemini.
4. Registrar migraciones con `supabase migration` para tener historial.
5. Partir `logistics-ecosystem.js` (mapa / origen / directorio / cotizaciones) y reemplazar `onclick` en línea por delegación de eventos.
6. Compilar Tailwind en build y añadir CSP.
7. E2E con Playwright para los flujos A–D.
