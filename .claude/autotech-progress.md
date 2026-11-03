# AutoTech — progreso (continuidad para Claude)

Objetivo: auditar, endurecer y terminar AutoTech (ver AUDITORIA_AUTOTECH.md, ARQUITECTURA_AUTOTECH.md).

## Hecho (2026-11-02) — commit 2e91b48 en rama auditoria-endurecimiento
- Baseline 241/241 → 248/248.
- Gemini fuera del navegador; ai-agent.js → Edge Function asesor-ia (fetch + JWT + AbortSignal).
- Rol desde profiles.rol; quitados selector de rol en registro y botón "Cambiar Rol".
- CONFIG_NEGOCIO vuelto a null (sin datos inventados); MOCK_PRODUCTS eliminado.
- Fix Number(null)→(0,0) en ai-agent-core.listarCandidatosPorPieza (+test).
- supabase-js fijado 2.45.4. Hero sin promesa "25 min".
- Migración 20261102_endurecimiento_rls.sql APLICADA 2026-11-03.

## Hecho (2026-11-03) — checkout en servidor (commit de checkpoint tras E2E)
- Checkout en servidor: supabase/migrations/20261103_checkout_servidor.sql APLICADA y verificada en vivo
  (transacción revertida como el usuario: cotizar = crear, stock descontado, rollback limpio).
  RPC public.checkout_cotizar / public.checkout_crear_pedido; helpers en esquema privado.
  pedidos/sub_ordenes_envio/pedido_items: solo SELECT propio; sin INSERT/UPDATE/DELETE para anon/authenticated.
  Columna pedidos.clave_idempotencia (uuid, única por usuario). metodo_pago sin default (pedido 'Pendiente').
- cart.js: renderCheckoutSummary usa checkout_cotizar; confirmCheckout usa checkout_crear_pedido con
  total_esperado + clave_idempotencia; corrige carrito ante stock_insuficiente/producto_no_disponible.
- logistics-core.js: + construirSolicitudCheckout, interpretarErrorCheckout, CANTIDAD_MAXIMA_CHECKOUT;
  − construirPayloadPedido, aPayloadBase, aPayloadConservador, recalcularPreciosDesdeBD, COLUMNAS_MIGRACION.
- tests/checkout-servidor.test.mjs (17) sobre Postgres efímero: tests/helpers/postgres-local.mjs,
  tests/sql/{supabase-shim,esquema-base,datos-checkout}.sql.
- tests/index.js: un archivo que no importa ahora es prueba fallida "[carga]" (antes se ocultaba).
- Resultado: node --test tests/ → 267 passed / 0 failed / 0 skipped.
- Bug encontrado y corregido: checkout de servicios siempre fallaba (tipo_item 'servicio' vs CHECK).

- E2E real con sesión del propietario: OK (ver AUDITORIA_AUTOTECH.md «Prueba E2E con sesión real»).
  Bug encontrado: doble clic enviaba 2 solicitudes (idempotencia del servidor lo absorbía) → cerrojo
  síncrono en confirmCheckout + prueba. Datos de prueba (#2, #3) limpiados; base = línea base.
- El usuario inicia sesión en el panel del navegador de la app (no en su Chrome) para pruebas con sesión.

## Pendiente (orden)
1. Probar ERP con rol empleado (escrituras bajo las nuevas políticas).
2. Cobro: hoy el pedido nace 'Pendiente' sin método de pago (no hay pasarela).
3. Desplegar asesor-ia + secret GEMINI_API_KEY; el usuario debe rotar la clave expuesta.
4. Activar leaked password protection (panel de Auth).
5. Partir logistics-ecosystem.js; delegación de eventos; Tailwind build; E2E Playwright.

## Datos útiles
- Live Server del usuario ocupa 127.0.0.1:5501 (sirve el árbol de trabajo).
- Postgres 18 local: binarios en /usr/lib/postgresql/18/bin (cluster del sistema apagado; las pruebas usan uno propio en /tmp).
- Socket Unix del scratchpad excede 107 bytes: usar TCP 127.0.0.1.
- Base en vivo: 2 perfiles (ambos empleado, legítimos), 13 productos, 3 refaccionarias, 7 establecimientos verificados, 0 pedidos.
- Tarifas duplicadas JS/SQL a propósito; checkout-servidor.test.mjs las compara.
