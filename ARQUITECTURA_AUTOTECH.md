# Arquitectura de AutoTech

## Capas

```
index.html (marcado + loader de módulos)
   │
   ├─ Adaptadores DOM/red (efectos)          Núcleos puros (sin DOM, probados en Node)
   │   app.js            catálogo, filtros     logistics-core.js   ubicación, distancias,
   │   auth.js           sesión y rol                              tarifas, carrito multidestino,
   │   cart.js           carrito y checkout                        directorio, teselas, escapeHTML
   │   customer-profile.js garage y direcciones
   │   logistics-ecosystem.js mapa, origen,    ai-agent-core.js    herramientas del agente,
   │                     directorio, cotiz.                        validación, pre-órdenes
   │   inventory-excel.js ERP / importación
   │   ai-agent.js       chat del agente
   │   ui-motion.js      modales, foco, animaciones
   │
   └─ Supabase (Postgres + RLS, Auth, Edge Function asesor-ia)
```

Regla: la lógica de negocio va en los núcleos puros; los adaptadores leen el DOM, llaman a Supabase y delegan el cálculo. Así se prueba en Node sin navegador.

## Carga

1. `index.html` importa los módulos con `Promise.allSettled` y los publica como `window.AuthModule`, `CartModule`, `ProfileModule`, `ERPModule`, `LogisticsModule`, `AIAgentModule`. Un módulo roto no tumba a los demás.
2. Emite `autotech:modulos-listos`; `app.js` espera ese evento para iniciar.

## Fuentes de verdad del estado

| Concepto | Dueño | Forma |
|---|---|---|
| Sesión y rol | `auth.js` (`currentUser`, `currentRole`) | Rol leído de `profiles.rol`; RLS es quien autoriza |
| Ubicación del cliente | `logistics-ecosystem.js` (origen) | `{ estado, fuente, lat, lng, precisionM, timestamp, etiqueta, motivo }` — `fuente`: `gps`, `direccion`, `manual`; `estado`: `confirmada` / `pendiente` |
| Catálogo | `app.js` (`filasProductos`, `sucursalesCatalogo`) | Filas de `productos` + `refaccionarias` |
| Carrito | `cart.js` | `localStorage` (sin datos sensibles) + destino por partida |
| Garage y direcciones | `customer-profile.js` | Tablas `garage_vehiculos`, `direcciones_clientes` |

La ubicación nunca se inventa: sin GPS ni dirección elegida queda `pendiente` y no se calculan envíos ni ETA. Coordenadas se validan con `coordenadaValida` (rechaza `null`, `""`, `NaN`, fuera de rango); un valor ausente nunca se convierte en `0,0`.

Las respuestas asíncronas tardías se descartan con `crearGestorUltimaSolicitud()` (token de última solicitud) para que no sobrescriban un origen más reciente.

## Eventos (window)

| Evento | Emisor | Payload | Consumidores |
|---|---|---|---|
| `autotech:modulos-listos` | index.html | — | app.js |
| `autotech:sesion` | auth.js | `{ autenticado, rol }` | logistics-ecosystem, app, cart, perfil |
| `autotech:origen` | logistics-ecosystem.js | `detalleEventoOrigen(motivo, origen)` | app.js (recalcula catálogo), cart.js |
| `autotech:direcciones` | customer-profile.js | lista de direcciones | logistics-ecosystem, cart |

## Dominio (tablas principales)

`profiles` (rol) · `refaccionarias` (negocio que vende, con lat/lng y horario) · `productos` (pieza + stock + `refaccionaria_id`) · `productos_costos` (privado) · `establecimientos_servicio` (talleres, vulcanizadoras, grúas; tarifa base + por km) · `resenas_ecosistema` · `pedidos` → `sub_ordenes_envio` → `pedido_items` · `direcciones_clientes` · `garage_vehiculos` (vehículo como entidad: base para compatibilidad futura) · `mensajes_chat`, `conversaciones_agente_ia`.

Relación clave: `producto → refaccionaria → ubicación → distancia/envío desde el origen del cliente`.

## Autorización

- El navegador **muestra u oculta** paneles según el rol; **no** autoriza.
- RLS (`supabase/migrations/20261102_endurecimiento_rls.sql`): escritura de catálogo, costos, lotes y movimientos solo para personal (`privado.es_personal_autorizado()`); datos de usuario solo del dueño (`auth.uid()`); el trigger `trg_proteger_rol_perfil` impide autoasignarse rol.
- La clave de Gemini solo existe en la Edge Function, que exige JWT de usuario y un origen permitido.
- Sesión (`auth.js`): al iniciar, `getUser()` confirma con Auth la sesión guardada (un token inválido haría fallar hasta el catálogo público) y la descarta si Auth la rechaza. Logout y `SIGNED_OUT` pasan por `cerrarSesionLocal()`, que oculta ERP/chat y **recarga** para vaciar los datos en memoria (costos del ERP, historial del agente).
- El escaparate filtra `activo = true` explícitamente: RLS deja al personal ver inactivos (los necesita el ERP), así que la visibilidad comercial no depende de quién mira.

## Checkout (servidor autoritativo)

```
cart.js ──construirSolicitudCheckout()──▶ { partidas:[{producto_id,cantidad,destino}], servicios, total_esperado, clave_idempotencia }
   │                                         (sin precios: el servidor rechaza cualquier campo de importe)
   ├─ rpc('checkout_cotizar')       → resumen autoritativo que se muestra y habilita «Confirmar»
   └─ rpc('checkout_crear_pedido')  → bloquea productos, revalida, crea pedido y descuenta stock (1 transacción)
```

- `supabase/migrations/20261103_checkout_servidor.sql`: `public.checkout_cotizar`, `public.checkout_crear_pedido` (SECURITY DEFINER, `search_path=''`) y helpers en el esquema `privado` (no expuesto por la API).
- El resumen local de `logistics-core.js` (`agruparEnSubOrdenes`, `calcularResumenPedido`) solo explica destinos pendientes en la UI; **no** define lo que se cobra.
- Las tarifas (`TARIFAS`, `kmFacturable`, `cotizarServicio`, `TASA_IVA`) existen en JS (estimaciones del catálogo y del mapa) y en SQL (`privado.tarifa_envio_centavos`, `privado.checkout_calcular`). `tests/checkout-servidor.test.mjs` compara ambos: si cambias una, cambia la otra.
- Errores: `P0001` con `message` = código estable y `details` = JSON; `interpretarErrorCheckout()` los traduce a mensajes para la persona.
- Un pedido nace `Pendiente` y sin `metodo_pago`: el cobro en línea no existe todavía.

## Dónde agregar cosas

- Nueva regla de cálculo (tarifa, ranking, compatibilidad) → función pura en `logistics-core.js` + prueba en `tests/core-*.test.mjs`.
- Nueva herramienta del agente → `HERRAMIENTAS_AGENTE` en `ai-agent-core.js` + implementación en `ejecutarHerramienta` de `ai-agent.js`.
- Nueva tabla → migración en `supabase/migrations/` con RLS en el mismo archivo y una aserción en `tests/seguridad-regresion.test.mjs`.
- Nueva regla de cobro (tarifa, impuesto, descuento) → `privado.checkout_calcular` en una migración nueva + escenario en `tests/checkout-servidor.test.mjs` (y su equivalente en `logistics-core.js` si la UI la estima).
- Pagos → un paso posterior a `checkout_crear_pedido` que cambie `estado`/`metodo_pago` desde el servidor (Edge Function con el secreto del proveedor); el navegador nunca marca un pedido como pagado.
