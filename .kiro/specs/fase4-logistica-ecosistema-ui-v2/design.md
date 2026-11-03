# Design Document: Fase 4 — Logística, Ecosistema y UI 2.0

## Overview

Este diseño implementa los 24 requisitos de `requirements.md` sobre la app estática actual (vanilla JS con ES modules, Tailwind Play CDN, Supabase JS v2) sin bundler ni `package.json`. Toda la lógica de cálculo vive en un módulo puro probado con `node:test`; los módulos con DOM solo orquestan datos, UI y Supabase.

### Decisiones clave

| # | Decisión | Motivo |
|---|----------|--------|
| D1 | La cascada agrupa por **Clave_Parte** (`numero_parte` normalizado), no por `sku`. | En vivo, la misma pieza usa `sku` con sufijo por sucursal (`BAL-001-CER-N`, `BUJ-NGK-7092-O`) y comparte `numero_parte`. |
| D2 | `logistics-core.js` no importa nada; `app.js`, `cart.js` y `logistics-ecosystem.js` lo importan directo. | Evita ciclos de módulos y permite probarlo en Node. |
| D3 | `app.js` usa `window.LogisticsModule` solo en tiempo de ejecución (dentro de funciones). | `logistics-ecosystem.js` importa `app.js`; importar en sentido inverso crearía un ciclo. |
| D4 | Nuevo módulo `ui-motion.js` para transiciones, foco, Escape y contadores. | Centraliza el cierre animado de todos los modales sin tocar sus funciones toggle (Req. 6.6). |
| D5 | El cierre animado usa un `MutationObserver` por modal que intercepta la adición de `hidden`. | Las funciones existentes siguen haciendo `classList.add/toggle('hidden')`; el observador difiere la ocultación 200 ms. |
| D6 | El GPS solo se pide tras un gesto del usuario, salvo que el permiso ya esté concedido. | Evita el aviso de permiso al cargar la página y respeta la prioridad GPS → dirección → referencia. |
| D7 | El promedio de reseñas lo recalcula un trigger con **base histórica** (`resenas_base_total`, `resenas_base_suma`). | Los promedios sembrados (p. ej. 4.95 con 42 reseñas) no salen de las 3 reseñas reales; un recálculo puro los colapsaría. |
| D8 | Inserciones de reseñas y negocios sin `.select()`. | `RETURNING` exige pasar la política SELECT; un negocio pendiente no la pasa. |
| D9 | El checkout inserta en secuencia (pedido → sub-orden → ítems) con payload extendido, base y conservador, y compensa borrando el pedido si algo falla. | Funciona con o sin la Migracion_Fase4; la RPC transaccional queda como propuesta. |
| D10 | Servicios (grúa, diagnóstico, desponchado) se guardan como una `sub_ordenes_envio` propia con `costo_envio = 0` más un `pedido_items` con el precio del servicio. | Cada servicio es un tramo logístico con origen y destino; su precio queda en las partidas. |
| D11 | IVA 16% se agrega sobre refacciones + envíos + servicios; los precios de BD se tratan como precios antes de IVA. | El pedido de la Misión 4 exige "IVA 16% y Gran Total" sobre el resumen. |
| D12 | Km_Facturable (1 decimal) se usa tanto para cobrar como para mostrar. | El desglose "Banderazo + Km × Tarifa" se puede verificar a mano. |
| D13 | Vertical por tarea en la Misión 4 (marcado + estilos + JS de una función en la misma tarea). | Mantiene verdes las pruebas de IDs y de contratos al cierre de cada tarea. |
| D14 | `tests/index.js` descubre y carga los `*.test.mjs`. | En Node 24, `node --test tests/` intenta ejecutar el directorio como módulo y falla. |
| D15 | Se elimina la sobrescritura de `window.CartModule.addToCart` del script en línea. | Un namespace de módulo no es extensible: la asignación lanza `TypeError` (verificado con Node 24) y aborta el resto del script. |
| D16 | El botón "Añadir" llama a `window.agregarAlCarritoPorId(id)`. | El `onclick` actual inserta JSON con comillas dobles dentro de un atributo con comillas dobles y queda roto. |

### Supuestos

- S1. "Dirección activa del perfil" no existe en el esquema: es la dirección elegida en `#selector-origen` (persistida en `localStorage`) o, si no hay elección, la de mayor `id` con coordenadas válidas.
- S2. El ETA solo se define para `auxilio_vial_express` (20–35 min). `envio_directo` no muestra tiempo para no inventar cifras.
- S3. `#cart-sidebar` del pedido corresponde al carrito existente `#cart-overlay` / `#cart-panel`; no se crea un ID nuevo.
- S4. Estrategia `recoger`: se elige la sucursal con menor precio base; en empate, la más cercana.
- S5. Destino predeterminado con Estrategia `barato` y sin dirección guardada: `gps` (Auxilio Vial Express). El usuario puede cambiarlo por producto.
- S6. El checkout conserva el comportamiento actual de no descontar inventario (solo revalida). `reducir_stock_producto` sigue sin usarse.
- S7. La mano de obra del Modo_Mecanico es informativa para el cliente del mecánico: no entra al pedido de AutoTech.
- S8. La base histórica de calificaciones asume que los totales sembrados ya incluyen las reseñas reales sembradas (diferencia máxima de una reseña por ubicación).
- S9. El ERP sigue sin distinguir sucursal al importar Excel o crear piezas (inserta en `refaccionaria_id = 1`); queda fuera de alcance.
- S10. Los encabezados de sección de este documento y de `requirements.md` / `tasks.md` están en inglés porque el validador de formato de specs los exige; el contenido está en español.

### Ejemplo de referencia (datos en vivo, origen Monterrey Centro)

Distancias Haversine desde Coordenadas_Referencia: Sucursal 1 "AutoTech Central Monterrey" 0.0 km; Sucursal 2 "Refaccionaria Express del Norte" 8.6 km; Sucursal 3 "Mayorista de Autopartes Oriente" 12.6 km.

| Clave_Parte | Filas (sucursal: precio / stock) | `barato` (precio + directo) | `rapida` | `recoger` |
|---|---|---|---|---|
| BAL-001-CER | S1: $720 / 25 · S2: $680 / 15 | S2: $680 + $108.80 = **$788.80** (S1: $800.00) | S1, 0.0 km, express $200.00 | S2, $680, 8.6 km |
| BAT-LTH-500 | S1: $2,350 / 18 · S3: $2,190 / 10 | S3: $2,190 + $140.80 = **$2,330.80** (S1: $2,430.00) | S1, 0.0 km | S3, $2,190, 12.6 km |
| BUJ-NGK-7092 | S1: $450 / 40 · S3: $410 / 30 | S1: $450 + $80.00 = **$530.00** (S3: $550.80) | S1, 0.0 km | S3, $410, 12.6 km |

Cascada: si S1 queda sin stock de BAL-001-CER, `rapida` elige S2 (8.6 km, express $279.00) y la tarjeta indica "Sin stock en AutoTech Central Monterrey; surtimos desde Refaccionaria Express del Norte".

Cotizaciones de servicio desde el mismo origen: Grúas Económicas del Norte $380 + 4.2 km × $20 = $464.00; Titán 24/7 $450 + 10.5 km × $22 = $681.00; diagnóstico "El Maestro" $200 + 10.0 km × $12 = $320.00.

## Architecture

### Mapa de módulos

```mermaid
graph TD
  HTML["index.html (script type=module en línea)"] --> AUTH[auth.js]
  HTML --> CART[cart.js]
  HTML --> PROF[customer-profile.js]
  HTML --> ERP[inventory-excel.js]
  HTML --> ECO[logistics-ecosystem.js]
  HTML --> MOT[ui-motion.js]
  AUTH --> APP[app.js]
  CART --> APP
  CART --> AUTH
  CART --> CORE[logistics-core.js]
  CART --> ECO
  PROF --> APP
  PROF --> AUTH
  ERP --> APP
  ERP --> AUTH
  ERP --> CORE
  ECO --> APP
  ECO --> AUTH
  ECO --> CORE
  ECO --> MOT
  APP --> CORE
  APP --> MOT
  APP -. "window.LogisticsModule / window.CartModule (runtime)" .-> ECO
  ECO -. "window.CartModule / window.ProfileModule / window.filtrarCatalogoPorSucursal (runtime)" .-> CART
```

Reglas del grafo:

- `logistics-core.js` y `ui-motion.js` no importan nada. No hay ciclos de import.
- Las flechas punteadas son llamadas en tiempo de ejecución vía `window`, siempre dentro de funciones (nunca al evaluar el módulo).
- `logistics-ecosystem.js` hace `export * from './logistics-core.js'`, así que `window.LogisticsModule` expone el núcleo completo más sus funciones. Ningún export propio repite un nombre del núcleo.
- Los namespaces de módulo son de solo lectura: toda función que un handler en línea invoque como `window.<Modulo>.fn` debe ser un `export` de ese módulo.

### Orden de carga

1. `<head>`: Tailwind CDN, Supabase SDK, Font Awesome, SheetJS, Leaflet CSS (SRI) y Leaflet JS con `defer` (SRI), `styles.css`.
2. Script de módulo en línea: importa `auth.js`, `cart.js`, `customer-profile.js`, `inventory-excel.js`, `logistics-ecosystem.js` y `ui-motion.js` (al evaluarse sus dependencias se evalúa `app.js`), asigna `window.AuthModule`, `window.CartModule`, `window.ProfileModule`, `window.ERPModule`, `window.LogisticsModule` y llama `inicializarTransicionesModales()`.
3. `<script type="module" src="app.js">`: ya evaluado; no se reevalúa.
4. `DOMContentLoaded` → `init()` de `app.js`: valida conexión, `cargarProductos()`, `verificarSesionInicial()`, `poblarSelectorOrigen()`.

Los scripts `defer` y los módulos se ejecutan en orden de documento antes de `DOMContentLoaded`, así que `window.L` y `window.LogisticsModule` existen cuando corre `init()`.

### Flujo del catálogo

```mermaid
sequenceDiagram
  participant U as Usuario
  participant APP as app.js (Catalogo)
  participant ECO as LogisticsModule
  participant CORE as logistics-core.js
  participant SB as Supabase
  APP->>SB: productos.select('*')
  APP->>ECO: obtenerSucursales()
  ECO->>SB: refaccionarias / establecimientos_servicio (caché 5 min)
  APP->>ECO: obtenerCoordenadasCliente() (sin pedir permiso)
  APP->>CORE: construirCatalogoOfertas(filas, sucursales, origen, estrategia, filtros)
  CORE-->>APP: una Oferta por Clave_Parte, ordenada
  APP->>U: tarjetas + contadores
  U->>APP: cambia #filtro-optimizacion / #selector-origen / filtros
  APP->>CORE: recalcula en memoria (sin consultas)
```

### Flujo del checkout multi-destino

```mermaid
sequenceDiagram
  participant U as Usuario
  participant CART as cart.js
  participant CORE as logistics-core.js
  participant SB as Supabase
  U->>CART: confirmCheckout()
  CART->>SB: revalidar stock (getProductById por ítem)
  CART->>SB: productos.in(ids) y establecimientos_servicio.in(ids)
  CART->>CORE: recalcularPreciosDesdeBD / cotizarServicio
  alt hubo cambios
    CART->>U: actualiza carrito y detiene el pago
  else precios vigentes
    CART->>CORE: agruparEnSubOrdenes + calcularResumenPedido + construirPayloadPedido
    CART->>SB: insert pedidos (extendido → base) .select('id')
    loop por sub-orden (refacciones y servicios)
      CART->>SB: insert sub_ordenes_envio (extendido → base → conservador) .select('id')
      CART->>SB: insert pedido_items (extendido → base)
    end
    alt falla una inserción posterior al pedido
      CART->>SB: delete pedidos where id (cascada)
      CART->>U: error
    else éxito
      CART->>U: pedido #id confirmado, limpia lo pagado
    end
  end
```

### Plan de archivos

| Archivo | Estado | Tareas |
|---|---|---|
| `inventory-excel.js` | modificado | 1.1, 3.5 |
| `index.html` | modificado | 1.1, 2.2, 2.3, 3.3, 3.4, 4.3, 4.5, 4.6, 4.7 |
| `app.js` | modificado | 1.1, 2.3, 3.4 |
| `PLAN_MAESTRO_AUTOTECH.md` | modificado (solo `cat >>`) | 1.2, 5.1 |
| `logistics-core.js` | nuevo | 2.1, 3.1, 4.1, 4.2 |
| `tests/index.js`, `tests/helpers/generadores.mjs`, `tests/dom-ids.test.mjs`, `tests/contratos-modulos.test.mjs`, `tests/core-base.test.mjs` | nuevos | 2.1 |
| `tests/core-motor.test.mjs` / `core-ecosistema.test.mjs` / `core-pedidos.test.mjs` | nuevos | 3.1 / 4.1 / 4.2 |
| `ui-motion.js` | nuevo | 2.2 |
| `styles.css` | modificado | 2.2, 2.3, 3.4, 4.3, 4.5, 4.6, 4.7 |
| `supabase_fase4_migration.sql` | nuevo | 3.2 |
| `logistics-ecosystem.js` | nuevo | 3.3, 4.5, 4.6, 4.7 |
| `auth.js` | modificado | 3.3, 3.5 |
| `customer-profile.js` | modificado | 3.5 |
| `cart.js` | modificado | 4.3, 4.4 |

## Components and Interfaces

### 1. Correcciones de la Fase 3 (tarea 1.1)

| Defecto | Archivo | Corrección |
|---|---|---|
| `guardarNuevaRefaccionERP()` cierra `#modal-nueva-pieza`, que no existe. | `inventory-excel.js` | `document.getElementById('nuevo-modal')?.classList.add('hidden')`. No usar `toggleNuevoModal()` (alterna y podría reabrir). |
| `id="nuevo-ano"` duplicado (líneas ~448 y ~485). | `index.html` | Eliminar el bloque `<div class="flex items-end">…</div>` de la segunda fila (junto a "Stock Inicial"). "Stock Inicial" queda solo en su fila `grid-cols-2`; ningún otro ID cambia. |
| `#btn-guardar-edicion` queda en "Guardando...". | `inventory-excel.js` | Constante `HTML_BTN_GUARDAR_EDICION = '<i class="fa-solid fa-save"></i> Guardar Cambios'`; restaurar `disabled = false` e `innerHTML` en un `finally` de `guardarEdicionProducto()` y al abrir `editarProducto()`. El `catch` deja de restaurar por su cuenta. |
| Log de recarga fuera del `if` y sin `else`. | `inventory-excel.js` | `if (typeof window.cargarProductos === 'function') { await window.cargarProductos(); console.log('[ERP] ✅ All views reloaded after product edit'); } else { console.warn('[ERP] ⚠️  window.cargarProductos no está disponible: el catálogo público no se recargó'); }` |
| Pares de columnas desincronizados. | `inventory-excel.js` | `guardarEdicionProducto()` agrega `stock_actual: stock` y `precio_venta_publico: precio` a `datosActualizados`; la rama UPDATE de `confirmarImportacion()` agrega `stock_actual: item.stock_nuevo` y `precio_venta_publico: item.precio_venta`. `sku` no se toca (rompería los sufijos por sucursal). |
| `window.cargarProductos` no existe. | `app.js` | `window.cargarProductos = cargarProductos;` junto a las demás asignaciones globales. |
| La sobrescritura de `addToCart` lanza `TypeError`. | `index.html` | Eliminar las líneas ~1117–1125 (`const _origAdd …` y la asignación). `window._addToCartFromHTML(jsonStr)` sigue disponible para cadenas JSON. |

### 2. Motor de movimiento: `ui-motion.js` (tarea 2.2)

```javascript
export const DURACION_CIERRE_MS = 200;
export const MODALES_ANIMADOS = ['auth-modal', 'nuevo-modal', 'account-modal', 'checkout-modal',
  'erp-modal', 'modal-editar-producto', 'chat-modal', 'ecosystem-map-modal', 'resenas-modal',
  'registro-negocio-modal'];

/** true si el usuario pidió movimiento reducido. */
export function prefiereMovimientoReducido() {}
/** Observa cada id existente de la lista y anima su cierre; registra Escape global. Idempotente. */
export function inicializarTransicionesModales(ids = MODALES_ANIMADOS) {}
/** Registra la función de cierre que Escape debe usar para un modal. */
export function registrarCierreConEscape(id, fnCerrar) {}
/** Muestra un Dialogo_Nuevo, guarda el disparador, enfoca el primer control y atrapa Tab. */
export function abrirDialogo(id, { disparador = document.activeElement } = {}) {}
/** Oculta un Dialogo_Nuevo (el observador anima) y devuelve el foco al disparador. */
export function cerrarDialogo(id) {}
/** Anima un número de 0 a valorFinal (easeOutCubic); escribe el valor final en `#${el.id}-sr` al iniciar. */
export function animarContador(el, valorFinal, { duracionMs = 1200, formato = (n) => n.toLocaleString('es-MX') } = {}) {}
```

Algoritmo del cierre animado (por modal, `MutationObserver` con `attributeFilter: ['class']` y `attributeOldValue: true`):

1. Si una mutación agrega `hidden` (antes no estaba), no hay cierre en curso y no hay movimiento reducido: quitar `hidden`, agregar `is-closing`, llamar `observer.takeRecords()` para descartar las mutaciones propias y programar el fin en `DURACION_CIERRE_MS`.
2. Al terminar: quitar `is-closing`, agregar `hidden`, `observer.takeRecords()`, limpiar el estado.
3. Si durante el cierre llega una mutación ajena: cancelar el temporizador, quitar `is-closing` y respetar el estado resultante (`hidden` presente → queda oculto; ausente → queda abierto). Cubre `toggle('hidden')` y `remove('hidden')` durante la animación.
4. La apertura es solo CSS: al pasar de `display: none` a visible, `.modal-panel` y `.chat-popover` reproducen `modalSpringIn`.

Escape: un único listener `keydown` en `document` cierra el modal visible más reciente (pila de apertura que mantiene el observador). Cierres predeterminados registrados por `inicializarTransicionesModales`:

| Modal | Cierre |
|---|---|
| `auth-modal` | `window.AuthModule.toggleAuthModal()` |
| `account-modal` | `window.AuthModule.toggleAccountModal()` |
| `nuevo-modal` | `window.toggleNuevoModal()` |
| `checkout-modal` | `window.CartModule.closeCheckout()` |
| `erp-modal` | `window.ERPModule.cerrarModal()` |
| `modal-editar-producto` | `window.ERPModule.cerrarModalEdicion()` |
| `chat-modal` | `window.toggleChat()` |
| `cart-overlay` | `window.CartModule.toggleCart()` (fuera del observador: ya anima su panel) |
| Diálogos nuevos | los registra `logistics-ecosystem.js` con `registrarCierreConEscape` |

Foco en Dialogo_Nuevo: `abrirDialogo` enfoca `[data-autofocus]` o el primer elemento enfocable dentro de `requestAnimationFrame`, y atrapa Tab/Shift+Tab entre el primer y el último enfocable. `cerrarDialogo` devuelve el foco al disparador si sigue en el documento, al terminar la animación.

Contadores: el número visible lleva `aria-hidden="true"`; el hermano `#{id}-sr` (clase `sr-only`) recibe el valor final antes de animar. Con movimiento reducido se escribe el valor final sin animación.

### 3. Estilos UI 2.0 (`styles.css`)

Variables: `--ease-spring: cubic-bezier(0.16, 1, 0.3, 1)`, `--ease-out: cubic-bezier(0.22, 1, 0.36, 1)`.

| Pieza | Clases y keyframes | Técnica (solo `transform` / `opacity`) |
|---|---|---|
| Cuadrícula | `.cyber-grid`, `.cyber-grid__plano`, `@keyframes cyberGridMove` | Plano sobredimensionado con líneas `linear-gradient` estáticas, `rotateX(60deg)` y `translate3d(0, 48px, 0)` en bucle de 14 s; máscara radial estática. |
| Orbes | `.glow-orb` (`filter: blur(120px)`), `.orb-orange`, `.orb-amber`, `.orb-cyan`, `@keyframes floatGlow` | `translate3d` + `scale`, 18 s alternado, desfases −6 s y −12 s. |
| Navbar | `.nav-blur` (`blur(20px) saturate(180%)`), `.nav-blur::after`, `@keyframes navBorderSweep` | Borde de 1 px con gradiente naranja → cian; anima `scaleX` y `opacity`. |
| Botones | `.btn-primary`, `.btn-secondary`, `.btn-green`, `.nav-link`, `.cat-pill` | `transition: transform 200ms var(--ease-out), opacity 200ms`; el brillo de hover vive en `::after` y cambia solo su `opacity`. |
| Hero | `.text-shine` + `@keyframes textShine`; `.hero-badge` + `@keyframes badgeFloat` | `textShine` anima `background-position` (excepción documentada, Req. 22.1). |
| Tarjetas | `.product-card` + `@keyframes cardFadeUp`, `::before` (borde degradado con máscara), `::after` (sombra), `.product-card__media`, `.badge-flotante` | Entrada con `animation-fill-mode: backwards` y `animation-delay: var(--card-delay)`, para que el `transform` de hover funcione al terminar. El contenedor externo no lleva `overflow: hidden`; lo lleva `.product-card__media`. |
| Stock | `.stock-bar`, `.stock-bar__nivel`, `.stock-alto`, `.stock-medio`, `.stock-bajo`, `@keyframes stockFill`, `@keyframes stockPulse` | `transform: scaleX(var(--nivel))` con `transform-origin: left`; el pulso rojo anima `opacity`. |
| Esqueleto | `.skeleton-card`, `.skeleton-bloque`, `@keyframes shimmer` | Pseudo-elemento con gradiente que se traslada en X. |
| Modales | `.modal-panel` y `.chat-popover` con `@keyframes modalSpringIn` (420 ms, `--ease-spring`); `.is-closing` con `modalSpringOut` y `backdropFadeOut` (200 ms) | Reemplaza `modal-scale-in`. |
| Carrito | `.slide-in-right` / `.slide-out-right` con `--ease-spring`; `.offcanvas-overlay:has(> .slide-out-right)` → `backdropFadeOut` | Sin cambios en `cart.js`. |
| Asesor IA | `.ai-fab`, `.ai-fab__halo`, `@keyframes energyHalo`, `@keyframes levitate` | Halo con `scale` + `opacity`; levitación `translateY`, pausada en hover. |
| Movimiento reducido | `@media (prefers-reduced-motion: reduce)` | `animation-duration: 0.01ms`, `animation-iteration-count: 1`, `transition-duration: 0.01ms` para todo; cuadrícula y orbes `animation: none`. |

Las tareas 3.4 y 4.3 a 4.7 agregan sus estilos (selector de origen, chip de sucursal, etiqueta de origen, mapa, marcadores, directorio, píldoras, estrellas, formularios, panel de auxilio, carrito multi-destino, Modo Mecánico y `@media print`) bajo encabezados de comentario propios.

### 4. Marcado nuevo en `index.html`

| Tarea | Ubicación | Elementos e IDs nuevos |
|---|---|---|
| 2.2 | Fondo | `<div class="cyber-grid" aria-hidden="true"><div class="cyber-grid__plano"></div></div>`; los 3 orbes existentes pasan a `glow-orb orb-orange/orb-amber/orb-cyan` con `aria-hidden="true"`; `.noise-overlay` recibe `aria-hidden="true"`. |
| 2.2 | Navbar | Punto en vivo del logo con un `<span class="animate-ping …">` superpuesto. |
| 2.2 | Hero | Título con `text-shine`; `<ul class="hero-badges">` con 3 `<li class="hero-badge">` (emoji en `<span aria-hidden="true">`); la segunda insignia es `#hero-badge-red`. |
| 2.2 | Asesor IA | El botón flotante recibe `id="btn-asesor-ia"`, clase `ai-fab`, `aria-controls="chat-modal"`, `aria-expanded="false"` y un `<span class="ai-fab__halo" aria-hidden="true">`; `#chat-modal` recibe la clase `chat-popover`. |
| 2.2 | Script en línea | `import { inicializarTransicionesModales } from './ui-motion.js';` y su llamada. |
| 2.3 | Hero | Contadores `#stat-productos`, `#stat-marcas`, `#stat-red` (`aria-hidden="true"`, valor inicial 0) con hermanos `#stat-productos-sr`, `#stat-marcas-sr`, `#stat-red-sr` (`sr-only`); etiquetas "Refacciones", "Marcas", "Puntos en Vivo". |
| 2.3 | `#loader` | Contenido inicial: 6 `.skeleton-card` (`aria-hidden="true"`) y `<p class="sr-only" role="status">Sincronizando inventario...</p>`. |
| 3.3 | Script en línea | `import * as LogisticsModule from './logistics-ecosystem.js'; window.LogisticsModule = LogisticsModule;` |
| 3.4 | Barra de filtros | `<label for="filtro-optimizacion">` + `<select id="filtro-optimizacion" onchange="window.cambiarEstrategiaCatalogo(this.value)">` (valores `barato`, `rapida`, `recoger`); `<label for="selector-origen">` + `<select id="selector-origen" onchange="window.cambiarOrigenCatalogo(this.value)">` (valores `gps`, `ref`, `dir:{id}`); `#btn-usar-gps` (`onclick="window.usarMiGPS()"`); `#ubicacion-origen-texto` (`aria-live="polite"`); `#chip-filtro-sucursal` (oculto) con `#chip-filtro-sucursal-nombre` y `#btn-limpiar-filtro-sucursal` (`onclick="window.limpiarFiltroSucursal()"`). |
| 4.3 | Carrito | `#cart-servicios-list`; en `#cart-footer`: `#cart-suborders-summary`, `#cart-subtotal-productos`, `#cart-subtotal-envios`, `#cart-subtotal-servicios`, `#cart-iva`, `#cart-aviso-destinos` (`aria-live="polite"`); `#cart-total` pasa a mostrar el Gran_Total con la etiqueta "Gran Total (IVA incluido)". Modo_Mecanico: `#btn-modo-mecanico` (con clase `hidden`, `aria-expanded="false"`, `aria-controls="modo-mecanico-panel"`), `#modo-mecanico-panel` (oculto) con `#mano-obra-input` (`type="number" min="0" step="50"`), `#mano-obra-iva` (checkbox, marcado), `#btn-copiar-cotizacion`, `#btn-imprimir-cotizacion`, `#cotizacion-preview` (`textarea readonly`, oculto) y `#cotizacion-estado` (`aria-live`). Estos controles no llevan handlers en línea: los cablea `cart.js` en la tarea 4.4. |
| 4.3 | Checkout | `#checkout-suborders`, `#checkout-desglose`, `#checkout-modo-servicios` (aviso oculto); textos de `#opt-tienda` → "Recoger todo en mostrador" y de `#opt-domicilio` → "Según destino de cada producto"; `#address-form` → "Referencias para la entrega (opcional)". |
| 4.3 | Impresión | `<section id="cotizacion-print" aria-hidden="true">` al final de `<body>`. |
| 4.5 | `<head>` | Leaflet CSS y JS (`defer`) con SRI y `crossorigin=""`. |
| 4.5 | Navbar | `#btn-nav-mapa` "🗺️ Mapa en Vivo" (`onclick="window.LogisticsModule.abrirMapaEcosistema()"`, `aria-haspopup="dialog"`, `aria-controls="ecosystem-map-modal"`), fuera de `#auth-controls` (que `auth.js` reescribe). |
| 4.5 | Modal | `#ecosystem-map-modal` (`modal-backdrop hidden`, `role="dialog"`, `aria-modal="true"`, `aria-labelledby="ecosystem-map-title"`): `#ecosystem-map-title`, `#btn-cerrar-mapa`, `#ecosystem-filtros` (botones `data-filtro="giro:todos|refaccionaria|taller|vulcanizadora|grua"` con `aria-pressed`), `#pill-24h`, `#pill-movil`, `#map-seleccion-banner` (oculto) con `#btn-usar-centro-mapa` y `#btn-cancelar-seleccion`, `#ecosystem-map` (`role="region"`, `aria-label`), `#map-ruta-info` (`aria-live`), `#ecosystem-contador` (`aria-live`), `#ecosystem-directory` (`role="list"`). |
| 4.6 | Modales | `#resenas-modal` (`aria-labelledby="resenas-titulo"`): `#resenas-titulo`, `#resenas-promedio` (`aria-live`), `#resenas-lista`, `#form-resena` (`onsubmit="window.LogisticsModule.publicarResena(event)"`), `<fieldset id="resena-estrellas-grupo">` con `<legend>` y radios `#resena-estrella-1`…`#resena-estrella-5` (`name="resena-estrellas"`), `#resena-comentario` (`maxlength="500"`), `#resena-servicio` (`maxlength="120"`), `#resena-auth-aviso`, `#btn-publicar-resena`, `#resena-estado` (`aria-live`). `#registro-negocio-modal` (`aria-labelledby="registro-negocio-titulo"`): `#form-registro-negocio` (`onsubmit="window.LogisticsModule.registrarNegocio(event)"`), `#negocio-nombre`, `#negocio-tipo`, `#negocio-especialidades`, `#negocio-direccion`, `#negocio-telefono`, `#negocio-horario`, `#negocio-24h`, `#negocio-movil`, `#negocio-recibe-piezas`, `#negocio-tarifa-base`, `#negocio-costo-km`, `#negocio-lat`, `#negocio-lng`, `#negocio-ubicacion-texto`, `#btn-negocio-gps`, `#btn-negocio-mapa`, `#registro-negocio-auth-aviso`, `#btn-registrar-negocio`, `#registro-negocio-estado`; en el pie del mapa, `#btn-abrir-registro-negocio`. |
| 4.7 | Auxilio Vial | Sección `#auxilio-vial` entre el Hero y `#admin-panel` con `#auxilio-vial-titulo` (`tabindex="-1"`), `#btn-camino-1`, `#btn-camino-2`, `#btn-camino-3` (`aria-expanded`, `aria-controls="auxilio-camino-detalle"`), `#btn-auxilio-mapa`, `#auxilio-camino-detalle` (`aria-live="polite"`); `#nav-link-auxilio` en el Navbar; `#btn-mapa-auxilio` en el pie del mapa; `#btn-cart-auxilio` en el pie del carrito. |

### 5. Catálogo (`app.js`)

Tarea 2.3 (UI 2.0):

- `import { escapeHTML, argumentoInline, precioEfectivo, stockEfectivo, claveParte, nivelStock, formatearMXN, calcularEstadisticasCatalogo } from './logistics-core.js';` e `import { animarContador } from './ui-motion.js';`.
- `Refaccion`: `precio = precioEfectivo(data)`, `stock = stockEfectivo(data)`, nuevos `refaccionariaId`, `sku`, `claveParte` y `oferta` (`null` hasta la tarea 3.4). `getPrecioFormateado()` usa `formatearMXN`. `toCartProduct()` devuelve `{ id, nombre, precio, imagenUrl, refaccionariaId, sucursalNombre, claveParte, sku }`.
- `generarHTML(indice)`: `<article class="product-card" style="--card-delay:${Math.min(indice, 12) * 60}ms">`; todo texto de BD pasa por `escapeHTML`; imagen con `loading="lazy"`, `decoding="async"` y `onerror="this.onerror=null;this.src='…'"`; badge flotante de categoría; barra de stock con `role="img"` y `aria-label="Stock: N piezas"`; ranura `renderEtiquetaOrigen()` (cadena vacía sin oferta); botón `onclick="window.agregarAlCarritoPorId(${Number(this.id)})"` con `aria-label` y `disabled` si el stock es 0.
- `renderCatalogo(lista)` pasa el índice a `generarHTML`.
- `showToast()` inserta el mensaje con `textContent` (los mensajes incluyen nombres de producto).
- `cargarMensajes()` escapa `remitente`, `mensaje` y `err.message`; el mensaje de error de `cargarProductos()` también se escapa.
- `toggleChat()` actualiza `aria-expanded` de `#btn-asesor-ia`.
- Tras cargar productos: `calcularEstadisticasCatalogo(filas)` → `animarContador` sobre `#stat-productos` y `#stat-marcas`.
- `window.agregarAlCarritoPorId(id)`: busca la instancia en `refaccionesInstanciadas`; si no existe o su stock es 0 muestra un toast; si existe llama `window.CartModule.addToCart(ref.toCartProduct())`.

Tarea 3.4 (motor logístico):

```javascript
// Estado del catálogo
let filasProductos = [];     // filas crudas de Supabase (o MOCK)
let sucursales = [];         // [] => modo degradado (Req. 9.7)
let origenCliente = null;    // { lat, lng, fuente, etiqueta, motivo }
let filtroSucursalId = null;

async function prepararOfertas({ solicitarPermiso = false } = {}) {} // carga sucursales y origen vía window.LogisticsModule
window.ejecutarFiltros = function () {};          // construirCatalogoOfertas(...) + filtros existentes + render
window.cambiarEstrategiaCatalogo = async function (valor) {};  // rapida => pide GPS; recoger se limpia al salir
window.cambiarOrigenCatalogo = async function (valor) {};      // 'gps' | 'ref' | 'dir:{id}'
window.usarMiGPS = async function () {};
window.filtrarCatalogoPorSucursal = function (refaccionariaId) {};
window.limpiarFiltroSucursal = function () {};
window.poblarSelectorOrigen = async function () {};  // GPS, referencia y direcciones con coordenadas
```

- `cargarProductos()` guarda `filasProductos`, llama `prepararOfertas()` y termina con `ejecutarFiltros()`. Con datos MOCK usa `sucursales = []`.
- `ejecutarFiltros()` lee `#filtro-optimizacion` (por defecto `barato`), aplica `construirCatalogoOfertas(filasProductos, sucursales, origenCliente, estrategia, { refaccionariaId: filtroSucursalId })`, crea las instancias con su `oferta` y después aplica los filtros existentes de categoría, vehículo, precio (sobre `oferta.precio`) y texto, sin alterar el orden de la Estrategia.
- `cambiarEstrategiaCatalogo` llama `LogisticsModule.establecerEstrategiaActiva(valor)`; si el valor no es `recoger`, también `establecerPreferenciaRecoger(null)`.
- `renderEtiquetaOrigen()` por Estrategia: `barato` → "🏪 {sucursal} · {km} km · Envío est. {$}"; `rapida` → "⚡ {km} km · Llega en 20–35 min · {$}"; `recoger` → "🏪 Recoger en {sucursal} · {km} km · $0 envío"; si `oferta.cascada`: "Sin stock en {más cercana}; surtimos desde {sucursal}"; modo degradado: "Envío se calcula en el carrito".
- Hero: `LogisticsModule.contarRedEnVivo()` → `animarContador(#stat-red)` y texto de `#hero-badge-red` "🏭 +N Refaccionarias y Talleres en Vivo"; si falla, "🏭 Refaccionarias y Talleres en Vivo".
- Escucha `autotech:sesion` (lo emite `auth.js`) para repoblar `#selector-origen` y recalcular.

### 6. Núcleo logístico (`logistics-core.js`)

Módulo puro: sin `import`, sin `window`, sin `document`, sin Supabase. Todas las funciones son deterministas (la fecha se recibe por parámetro). Los importes se calculan en centavos enteros y se devuelven en pesos con 2 decimales.

Tarea 2.1 (base):

```javascript
export function escapeHTML(valor) {}            // null/undefined → ''; & < > " ' → &amp; &lt; &gt; &quot; &#39;
export function argumentoInline(valor) {}       // escapeHTML(JSON.stringify(valor)); para on*="fn(${...})"
export function formatearMXN(valor) {}          // Intl es-MX, 2 decimales: 1234.5 → '$1,234.50'
export function redondearMoneda(valor) {}       // Math.round((valor + Number.EPSILON) * 100) / 100
export function claveParte(fila) {}             // normaliza numero_parte (o sku): trim + toUpperCase; '' si ambos vacíos
export function stockEfectivo(fila) {}          // Stock_Efectivo
export function precioEfectivo(fila) {}         // Precio_Efectivo
export const STOCK_REFERENCIA_BARRA = 20;
export function nivelStock(stock) {}            // { nivel: 'agotado'|'bajo'|'medio'|'alto', fraccion }
export function calcularEstadisticasCatalogo(filas) {} // { totalProductos, totalMarcas }
```

- `nivelStock`: `≤ 0` agotado (fracción 0); 1–3 bajo; 4–8 medio; `> 8` alto; `fraccion = min(1, max(0.08, stock / 20))` si stock > 0.
- `calcularEstadisticasCatalogo`: `totalProductos` = Clave_Parte distintas no vacías; `totalMarcas` = primeras palabras distintas de `marca_vehiculo` en minúsculas, sin vacíos.

Tarea 3.1 (motor):

```javascript
export const RADIO_TIERRA_KM = 6371;
export const COORDENADAS_REFERENCIA = Object.freeze({ lat: 25.6714, lng: -100.3090, etiqueta: 'Monterrey Centro (referencia)' });
export const MODALIDADES = Object.freeze({ AUXILIO: 'auxilio_vial_express', DIRECTO: 'envio_directo', RECOGER: 'recoger_tienda' });
export const TARIFAS = Object.freeze({
  auxilio_vial_express: Object.freeze({ base: 150, porKm: 15, minimo: 200, kmIncluidos: 0, etaMin: 20, etaMax: 35 }),
  envio_directo:        Object.freeze({ base: 80,  porKm: 8,  minimo: 0,   kmIncluidos: 5, etaMin: null, etaMax: null }),
  recoger_tienda:       Object.freeze({ base: 0,   porKm: 0,  minimo: 0,   kmIncluidos: 0, etaMin: null, etaMax: null }),
});
export const ESTRATEGIAS = Object.freeze({ BARATO: 'barato', RAPIDA: 'rapida', RECOGER: 'recoger' });
export const MODALIDAD_POR_ESTRATEGIA = Object.freeze({ barato: 'envio_directo', rapida: 'auxilio_vial_express', recoger: 'recoger_tienda' });
export const MAX_EDAD_GPS_MS = 5 * 60 * 1000;

export function coordenadaValida(lat, lng) {}                 // finitos y en rango
export function calcularDistanciaKm(lat1, lng1, lat2, lng2) {} // Haversine; RangeError si inválidas
export function kmFacturable(km) {}                           // RangeError si km < 0 o no finito; Math.round(km * 10) / 10
export function calcularTarifaEnvio(modalidad, distanciaKm) {} // { modalidad, kmFacturable, costo, etaMin, etaMax, desglose: { base, porKm, kmCobrados, minimoAplicado } }
export function resolverOrigen({ modo, gps, direccionSeleccionada, direccionActiva, ahora }) {} // Origen_Cliente
export function cruzarProductosConSucursales(filas, sucursales) {} // filas con { sucursal | null, clave, stock, precio }
export function resolverOfertaEnCascada(filasDeUnaParte, origen, estrategia) {} // Oferta
export function construirCatalogoOfertas(filas, sucursales, origen, estrategia, { refaccionariaId = null } = {}) {} // Oferta[] ordenadas
export function ordenarOfertas(ofertas, estrategia) {}        // copia ordenada; no muta la entrada
```

Reglas del motor:

- `calcularTarifaEnvio`: `costo = redondearMoneda(max(minimo, base + porKm × max(0, kmFacturable − kmIncluidos)))`. Modalidad desconocida o km inválido → `RangeError`.
- `resolverOrigen` (pura): `modo = 'ref'` → referencia; `modo = 'dir'` → `direccionSeleccionada` si tiene coordenadas válidas, si no referencia con `motivo: 'direccion_sin_coordenadas'`; `modo = 'gps'` → `gps` si es válido y `ahora - gps.timestamp ≤ MAX_EDAD_GPS_MS`, si no `direccionActiva` válida (`motivo: gps.motivo ?? 'gps_no_disponible'`), si no referencia. Devuelve `{ lat, lng, fuente, etiqueta, motivo }`.
- `cruzarProductosConSucursales`: descarta filas con `activo === false`; si `refaccionaria_id` no está en `sucursales` y la lista no está vacía, la descarta (Req. 9.6).
- `resolverOfertaEnCascada`: calcula para cada fila la distancia Sucursal → origen (`Infinity` si faltan coordenadas), la tarifa de `MODALIDAD_POR_ESTRATEGIA[estrategia]` y `totalEstimado = precio + costoEnvio`. Candidatas: filas con stock > 0. Claves de orden por Estrategia:
  - `rapida`: (km, total, productoId)
  - `barato`: (total, km, productoId)
  - `recoger`: (precio, km, productoId)
  Elige la primera candidata. Sin candidatas: la fila más cercana con `agotada: true`. `cascada = true` cuando la fila más cercana tiene stock ≤ 0 y la Oferta viene de otra Sucursal; `sucursalesSinStock` lista las Sucursales más cercanas que la elegida sin stock.
- `construirCatalogoOfertas`: con `sucursales.length === 0` entra en modo degradado (por Clave_Parte, la fila con stock de menor precio; `distanciaKm: null`, `costoEnvio: null`, `degradado: true`). Con `refaccionariaId` filtra antes de resolver. Devuelve `ordenarOfertas(...)`: no agotadas primero, por la clave de la Estrategia; agotadas al final por km y productoId.

Tarea 4.1 (ecosistema):

```javascript
export const TIPOS_ESTABLECIMIENTO = Object.freeze(['taller_mecanico', 'electrico_automotriz', 'vulcanizadora', 'grua']);
export function normalizarSucursal(fila) {}          // { entidad: 'refaccionaria', giro: 'refaccionaria', id, nombre, lat, lng, horario, abierto24h, movil: false, calificacion, totalResenas, telefono, direccion }
export function normalizarEstablecimiento(fila) {}   // { entidad: 'establecimiento', giro, tipo, id, nombre, especialidades, lat, lng, horario, abierto24h, movil, recibePiezas, tarifaBase, costoPorKm, calificacion, totalResenas, telefono, direccion, visible }
export function clasificarGiro(tipo) {}              // taller_mecanico|electrico_automotriz → 'taller'; vulcanizadora; grua; otro → 'otro'
export function filtrarDirectorio(ubicaciones, { giro = 'todos', solo24h = false, soloMovil = false } = {}) {}
export function normalizarEstrellas(valor) {}        // entero 1..5 (número o cadena numérica entera) o null
export function calcularPromedioOptimista(promedio, total, estrellas) {} // { promedio, total }
export function cotizarServicio(establecimiento, distanciaKm) {} // { banderazo, kmFacturable, costoPorKm, costoKm, total }
export function calcularRutaRecta(origen, destino) {}            // { puntos: [[lat, lng], [lat, lng]], km, kmFacturable }
export function validarRegistroNegocio(datos) {}                 // { valido, errores: { campo: mensaje }, payload }
export function telefonoParaEnlace(telefono) {}                  // solo dígitos
```

- `normalizarEstablecimiento.visible = activo !== false && verificado !== false`. `normalizarSucursal` y `normalizarEstablecimiento` toleran columnas ausentes (horario `null`, banderas `false`, números 0).
- `filtrarDirectorio`: `giro` exacto salvo `'todos'`; `solo24h` exige `abierto24h`; `soloMovil` exige `movil` (las Sucursales nunca son móviles); excluye `visible === false`.
- `calcularPromedioOptimista`: `total' = total + 1`; `promedio' = redondear2((promedio × total + estrellas) / total')`; con `total = 0` devuelve `estrellas`.
- `validarRegistroNegocio`: nombre 1–120, tipo en `TIPOS_ESTABLECIMIENTO`, dirección 1–250, teléfono de 10 dígitos tras quitar espacios, guiones y paréntesis, coordenadas válidas, tarifas finitas ≥ 0, especialidades ≤ 300, horario ≤ 120. `payload` usa los nombres de columna de la tabla.

Tarea 4.2 (pedidos):

```javascript
export const TASA_IVA = 0.16;
export const MODALIDAD_POR_DESTINO = Object.freeze({ gps: 'auxilio_vial_express', direccion_guardada: 'envio_directo', taller: 'envio_directo', recoger_tienda: 'recoger_tienda' });
export const COLUMNAS_MIGRACION = Object.freeze({
  pedidos: ['subtotal_servicios'],
  sub_ordenes_envio: ['tipo_suborden', 'refaccionaria_id', 'establecimiento_id', 'origen_lat', 'origen_lng'],
  pedido_items: ['tipo_item', 'establecimiento_id'],
});
export function resolverDestinoPredeterminado({ estrategia, preferenciaRecoger, direccionActiva }) {} // Destino
export function claveDestino(destino) {}           // 'gps' | 'dir:{id}' | 'taller:{id}' | 'recoger'
export function agruparEnSubOrdenes(items, { sucursales, coordenadasGps }) {} // SubOrden[]
export function calcularResumenPedido(subOrdenes, servicios, { tasaIva = TASA_IVA } = {}) {} // Resumen
export function recalcularPreciosDesdeBD(items, filasBD) {}   // { items, cambios: [{ id, antes, despues }], noDisponibles: [id] }
export function construirPayloadPedido({ userId, subOrdenes, servicios, resumen, referencias = '' }) {} // { pedido, grupos: [{ subOrden, items }] }
export function aPayloadBase(tabla, fila) {}       // quita COLUMNAS_MIGRACION; en pedidos suma subtotal_servicios a subtotal_envios
export function aPayloadConservador(tabla, fila) {} // base + valores heredados para CHECKs antiguos
export function calcularResumenCotizacion({ items, subOrdenes, servicios, manoObra, ivaSobreManoObra, tasaIva = TASA_IVA }) {}
export function generarTextoCotizacion({ fecha, items, subOrdenes, servicios, manoObra = 0, ivaSobreManoObra = true, tasaIva = TASA_IVA }) {} // string
```

- `resolverDestinoPredeterminado`: `recoger` o `preferenciaRecoger` → `{ tipo: 'recoger_tienda' }`; `rapida` → `{ tipo: 'gps' }`; otro caso → `{ tipo: 'direccion_guardada', direccionId, lat, lng, etiqueta }` de `direccionActiva` si es válida; si no `{ tipo: 'gps' }`.
- `agruparEnSubOrdenes`: clave `${claveDestino(destino)}|${refaccionariaId}`; destino `recoger_tienda` usa las coordenadas de su Sucursal y costo 0; destino `gps` usa `coordenadasGps` (si faltan: `requiereGps: true`, `costoEnvio: null`); destino sin coordenadas o Sucursal sin coordenadas → `costoEnvio: null` y `motivoBloqueo`. Salida ordenada por (`refaccionariaId`, clave de destino). Cada Sub_Orden: `{ clave, destino, refaccionariaId, sucursalNombre, origen: { lat, lng }, modalidad, distanciaKm, kmFacturable, costoEnvio, etaMin, etaMax, items, subtotalProductos, requiereGps, motivoBloqueo }`.
- `calcularResumenPedido`: sumas en centavos; `iva = round(base × tasaIva)` sobre `productos + envíos + servicios`; `granTotal = base + iva`; `listoParaPagar = false` con `motivos` si alguna Sub_Orden tiene `costoEnvio: null` o no hay ni productos ni servicios.
- `recalcularPreciosDesdeBD`: fija `precio = precioEfectivo(filaBD)`; marca `noDisponibles` si falta la fila, `activo === false` o stock ≤ 0.
- `construirPayloadPedido`: produce las filas extendidas (sección 8 del modelo de datos). `metodo_entrega` = `solo_servicios` sin productos; `tienda` si todos los productos son `recoger_tienda` y no hay servicios; `multi_destino` en otro caso.
- `aPayloadConservador`: `destino_tipo` `taller`/`punto_mapa` → `direccion_guardada`/`gps`; `modalidad_entrega` `servicio_*` → `envio_directo`; antepone el valor real en `destino_texto` (`"[taller] Taller El Maestro"`).
- `generarTextoCotizacion`: texto plano listo para WhatsApp (negritas con `*`), secciones REFACCIONES, ENVÍOS, SERVICIOS y MANO DE OBRA (esta solo si es > 0), subtotal, línea "IVA (16%) aplicado a: refacciones, envíos, servicios y mano de obra" o "… (mano de obra sin IVA)", total "MXN", fecha `dd/mm/aaaa` y la nota "Precios sujetos a disponibilidad de inventario".

### 7. Módulo logístico (`logistics-ecosystem.js`, `window.LogisticsModule`)

Importa `supabaseClient` y `showToast` de `app.js`, `currentUser` de `auth.js`, el núcleo y `ui-motion.js`. Primera línea de exports: `export * from './logistics-core.js';`.

Tarea 3.3 (base, sin DOM de mapa):

```javascript
export async function cargarDatosEcosistema({ forzar = false } = {}) {} // { sucursales, establecimientos, cargadoEn, error }
export async function obtenerSucursales() {}
export async function contarRedEnVivo() {}          // sucursales + establecimientos visibles; lanza si no hay datos
export async function obtenerCoordenadasCliente({ solicitarPermiso = false, silencioso = false } = {}) {} // Origen_Cliente
export function establecerModoOrigen(valor) {}      // 'gps' | 'ref' | 'dir:{id}'; persiste
export function obtenerModoOrigen() {}
export async function obtenerDireccionActiva() {}   // { id, alias, lat, lng, etiqueta } | null
export function establecerEstrategiaActiva(estrategia) {}
export function obtenerEstrategiaActiva() {}
export function establecerPreferenciaRecoger(refaccionariaId) {} // null limpia
export function obtenerPreferenciaRecoger() {}
export function establecerTallerSeleccionado(taller) {}          // { id, nombre, lat, lng } | null; persiste
export function obtenerTallerSeleccionado() {}
```

- `cargarDatosEcosistema`: `refaccionarias.select('*').eq('activa', true)` y `establecimientos_servicio.select('*').eq('activo', true)` en paralelo; normaliza con el núcleo; caché en memoria de 5 minutos; una promesa en curso compartida. Si falla, devuelve la caché anterior o listas vacías con `error`, y muestra un único toast por sesión.
- `obtenerCoordenadasCliente`: con modo `gps` reutiliza un fix de ≤ 5 min; si no hay fix, consulta `navigator.permissions.query({ name: 'geolocation' })` y solo llama `getCurrentPosition({ enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 })` si el estado es `granted` o `solicitarPermiso` es `true`. Código 1 → toast de permiso denegado con la ubicación de respaldo y "actívalo en la configuración del sitio de tu navegador"; no vuelve a pedirlo en la sesión salvo `solicitarPermiso`. Códigos 2 y 3 → toast con el motivo. Sin `navigator.geolocation` → toast de navegador sin soporte. Las direcciones salen de `window.ProfileModule.obtenerDireccionesUsuario()` (caché por sesión). La decisión final la toma `resolverOrigen`.
- Escucha `autotech:sesion` para invalidar la caché de direcciones; al cerrar sesión, un modo `dir:{id}` vuelve a `gps`.
- `auth.js` emite `window.dispatchEvent(new CustomEvent('autotech:sesion', { detail: { autenticado } }))` al final de `resolveUserRole()` y de `logout()`.

Tarea 4.5 (mapa y directorio):

```javascript
export async function abrirMapaEcosistema({ giro = null, enfocar = null } = {}) {}
export function cerrarMapaEcosistema() {}
export function alternarFiltroDirectorio(clave) {}   // 'giro:<valor>' | 'solo24h' | 'soloMovil'
export function enfocarEnMapa(entidad, id) {}        // entidad: 'refaccionaria' | 'establecimiento'
export function verPiezasDeSucursal(refaccionariaId) {}
export function recogerEnSucursal(refaccionariaId) {}
export function enviarRefaccionesATaller(establecimientoId) {}
export async function solicitarServicioMovil(establecimientoId) {}
export async function trazarRutaGrua(establecimientoId) {}      // base de la grúa → Origen_Cliente
export function trazarRuta(origen, destino, etiqueta) {}        // polilínea recta + aviso
export function seleccionarPuntoEnMapa({ titulo }) {}           // Promise<{ lat, lng } | null>
```

- Primera apertura: `abrirDialogo('ecosystem-map-modal')`, carga de datos, render del Directorio (funciona sin Leaflet) y luego, si `window.L` existe, `L.map('ecosystem-map')` con `L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', { subdomains: 'abcd', maxZoom: 20, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>' })`. Después de mostrar: `requestAnimationFrame(() => mapa.invalidateSize())` y otra llamada al terminar la animación de apertura (450 ms). Aperturas siguientes reutilizan la instancia e invalidan tamaño.
- Marcadores `L.marker(..., { icon: L.divIcon({ className: 'marcador-giro marcador-' + giro, html: '<span aria-hidden="true">' + emoji + '</span>', iconSize: [34, 34], iconAnchor: [17, 34] }), title, keyboard: true })` dentro de un `L.layerGroup` por filtro; popups con HTML escapado. `#ecosystem-map` lleva `position: relative; z-index: 0` para aislar los z-index de Leaflet.
- Sin `window.L`: `#ecosystem-map` muestra "No se pudo cargar el mapa. Usa el directorio de abajo." y el Directorio sigue completo.
- Tarjetas por Giro según Req. 12 (contenido escapado; IDs numéricos con `Number()`; `tel:` con `telefonoParaEnlace`). Esta tarea no agrega botones hacia funciones de tareas posteriores (reseñas y caminos), para que la prueba de contratos quede en verde.
- `recogerEnSucursal`: cierra el mapa, fija `#filtro-optimizacion = 'recoger'`, llama `window.cambiarEstrategiaCatalogo('recoger')`, `establecerPreferenciaRecoger(id)` y `window.filtrarCatalogoPorSucursal(id)`.
- `enviarRefaccionesATaller`: `establecerTallerSeleccionado(...)`, `window.CartModule.asignarDestinoATodos({ tipo: 'taller', establecimientoId })` y toast.
- `solicitarServicioMovil`: `obtenerCoordenadasCliente({ solicitarPermiso: true })`; si la fuente no es `gps`, pide confirmación para usar la Direccion_Activa y bloquea la referencia; cotiza con `cotizarServicio` y llama `window.CartModule.agregarServicio(servicio)`.
- `seleccionarPuntoEnMapa`: muestra `#map-seleccion-banner`, resuelve con el clic en el mapa, con "Usar el centro del mapa" (alternativa de teclado) o con `null` al cancelar o cerrar.

Tarea 4.6 (reseñas y registro):

```javascript
export async function abrirResenas(entidad, id) {}   // entidad: 'refaccionaria' | 'establecimiento'
export function cerrarResenas() {}
export async function publicarResena(event) {}
export function abrirRegistroNegocio() {}
export function cerrarRegistroNegocio() {}
export async function usarGPSRegistroNegocio() {}
export async function elegirUbicacionNegocioEnMapa() {}
export async function registrarNegocio(event) {}
```

- Lectura: `resenas_ecosistema.select('id, autor_nombre, estrellas, comentario, servicio_utilizado, created_at').eq(columna, id).order('created_at', { ascending: false }).limit(20)`, con `columna` = `refaccionaria_id` o `establecimiento_id`.
- Publicación: valida sesión (`currentUser`), `normalizarEstrellas`, longitudes; payload `{ user_id, autor_nombre, destino_tipo, refaccionaria_id | establecimiento_id, estrellas, comentario, servicio_utilizado }` con `autor_nombre` = `user_metadata.full_name` o la parte local del correo (máx. 60); `destino_tipo` = `'refaccionaria'` o el `tipo` del Establecimiento; `insert([payload])` sin `.select()`. Éxito → `calcularPromedioOptimista`, actualiza la caché, `#resenas-promedio`, la tarjeta del Directorio y el popup; antepone la reseña a la lista; a los 1500 ms relee `calificacion_promedio, total_resenas` de la ubicación y adopta los valores si cambiaron (si no cambiaron, mantiene los optimistas y registra en consola que falta aplicar la Migracion_Fase4).
- El grupo de estrellas usa radios nativos dentro de un `fieldset` (flechas para cambiar); un listener `change` copia el valor a `data-valor` del grupo para el resaltado visual.
- Registro: `validarRegistroNegocio`; payload `{ ...payload, propietario_id: currentUser.id, activo: true, verificado: false, calificacion_promedio: 0, total_resenas: 0 }` con `insert` sin `.select()`. Si el error es PGRST204 o 42703 y menciona `verificado`, reintenta sin `verificado` y con `activo: false`. `42501` / 401 / 403 → mensaje de migración pendiente. Para elegir en el mapa: `cerrarDialogo('registro-negocio-modal')` (conserva los valores), `abrirMapaEcosistema()`, `seleccionarPuntoEnMapa()`, `cerrarMapaEcosistema()` y `abrirDialogo('registro-negocio-modal')` con las coordenadas.
- Ambos diálogos se registran con `registrarCierreConEscape`.
- Agrega a cada tarjeta del Directorio y a cada popup el botón "💬 Reseñas" (`abrirResenas(entidad, id)`), y al pie del mapa `#btn-abrir-registro-negocio`.

Tarea 4.7 (los 3 caminos):

```javascript
export function irAAuxilioVial(camino = null) {}      // cierra mapa o carrito, desplaza y enfoca #auxilio-vial-titulo
export async function seleccionarCamino(numero, { tallerId = null, gruaId = null } = {}) {}
export async function cotizarCamino1(ubicacionVehiculo) {}   // [{ establecimiento, cotizacion }] ordenado
export async function cotizarCamino2(ubicacionVehiculo, tallerId) {}
export async function cotizarCamino3(ubicacionVehiculo, destino) {}
export async function contratarServicio(uidCotizacion, { pagarSolo = false } = {}) {}
```

- Ubicación del vehículo: `obtenerCoordenadasCliente({ solicitarPermiso: true })`; si la fuente no es `gps`, el panel ofrece "Usar mi dirección guardada" o "Elegir en el mapa" (`seleccionarPuntoEnMapa`) y deshabilita contratar con la referencia.
- Camino 1: Establecimientos de Giro `taller` con `movil`; km del Establecimiento al vehículo; servicio `diagnostico_movil` con destino el vehículo.
- Camino 2: talleres con `recibePiezas` (por km); al elegir: `establecerTallerSeleccionado`, `window.CartModule.asignarDestinoATodos({ tipo: 'taller', establecimientoId })` si hay productos; grúas cotizadas con km vehículo → taller; servicio `grua` con destino `taller`.
- Camino 3: destino por defecto la dirección cuyo alias contenga "casa" (sin distinguir mayúsculas), o cualquier dirección con coordenadas, o un punto del mapa (`punto_mapa`); grúas con km vehículo → destino y desglose "Banderazo $X + Y km × $Z = $T"; `contratarServicio(uid, { pagarSolo: true })` agrega la grúa y llama `window.CartModule.abrirCheckoutSoloServicios()`.
- Botones "🗺️ Ver ruta" llaman `trazarRuta(origen, destino, etiqueta)` tras abrir el mapa.
- Agrega a las tarjetas del Directorio: grúas "🏠 Llevar a casa" (`seleccionarCamino(3, { gruaId })`) y "🔧 Llevar al taller" (`seleccionarCamino(2, { gruaId })`); talleres con `recibePiezas` "🛻 Grúa + refacciones a este taller" (`seleccionarCamino(2, { tallerId })`).

### 8. Carrito y checkout (`cart.js`, `window.CartModule`)

Nuevos imports: funciones de pedidos del núcleo y, de `logistics-ecosystem.js`, `obtenerCoordenadasCliente`, `cargarDatosEcosistema`, `obtenerDireccionActiva`, `obtenerEstrategiaActiva`, `obtenerPreferenciaRecoger` y `obtenerTallerSeleccionado`.

Tarea 4.3 (modelo, destinos, agrupación y resumen):

```javascript
export async function addToCart(product) {}                  // acepta objeto o cadena JSON; asigna destino predeterminado
export function asignarDestinoATodos(destino) {}             // { tipo, direccionId?, establecimientoId? }
export function cambiarDestinoItem(productId, valor) {}      // 'gps' | 'dir:{id}' | 'taller:{id}' | 'recoger'
export function agregarServicio(servicio) {}                 // valida forma, asigna uid, persiste, renderiza
export function quitarServicio(uid) {}
export async function obtenerResumenCarrito() {}             // { subOrdenes, servicios, resumen, avisos }
```

- `addToCart` conserva la validación de stock existente y guarda `refaccionariaId`, `sucursalNombre`, `claveParte`, `sku` y `destino = resolverDestinoPredeterminado({ estrategia: obtenerEstrategiaActiva(), preferenciaRecoger: obtenerPreferenciaRecoger(), direccionActiva: await obtenerDireccionActiva() })`.
- `loadCartFromStorage` asigna el destino predeterminado a ítems sin `destino` y carga los servicios de `autotech_cart_servicios_v1` con la misma caducidad.
- `renderCartItems()` dibuja cada ítem con su `<select id="destino-item-{id}">` (con `<label class="sr-only">`) y llama `actualizarResumenLogistico()`, asíncrona y protegida por un contador de render para descartar resultados viejos. Esa función resuelve contexto (Sucursales, direcciones con coordenadas, Taller_Seleccionado, GPS solo si algún destino es `gps`), llama `agruparEnSubOrdenes` y `calcularResumenPedido`, y pinta `#cart-suborders-summary`, `#cart-servicios-list`, subtotales, `#cart-iva`, `#cart-total` y `#cart-aviso-destinos`.
- `#cart-footer` se muestra si hay productos o servicios.
- `renderCheckoutSummary()` reutiliza el mismo resumen en `#checkout-items-list`, `#checkout-suborders`, `#checkout-desglose` y `#checkout-total`.
- `selectDeliveryMethod('tienda')` guarda el destino previo de cada ítem en `destinoPrevio` y fija `recoger_tienda`; `selectDeliveryMethod('domicilio')` restaura `destinoPrevio` (o el predeterminado) en los ítems que estén en `recoger_tienda`. Ambos conservan el cambio de clases y `dataset.method`.
- Escucha `autotech:sesion` para refrescar las opciones de dirección.

Tarea 4.4 (persistencia del pedido y Modo_Mecanico):

```javascript
export function openCheckout() {}                 // permite carrito solo con servicios; cierra el panel solo si está abierto
export function abrirCheckoutSoloServicios() {}   // dataset.modo = 'servicios'; muestra #checkout-modo-servicios
export async function confirmCheckout() {}
export function alternarModoMecanico() {}
export async function generarCotizacionCliente() {}
export function imprimirCotizacion() {}
```

`confirmCheckout()`:

1. Sesión desde `window.AuthModule.currentUser`; modo `servicios` si `dataset.modo === 'servicios'`.
2. Con productos: revalidación de stock existente (ajuste automático incluido).
3. `productos.select('id, nombre, sku, numero_parte, precio, precio_venta_publico, stock, stock_actual, activo, refaccionaria_id').in('id', ids)` → `recalcularPreciosDesdeBD`; servicios: `establecimientos_servicio.select('*').in('id', ids)` → `cotizarServicio` con el mismo km. Si hay cambios o no disponibles: actualizar, persistir, re-render, toast y detener.
4. `obtenerResumenCarrito()`; si `!resumen.listoParaPagar` → mostrar motivos y detener.
5. `construirPayloadPedido(...)`; `insertarConFallback('pedidos', fila, { seleccionarId: true })`.
6. Por grupo: `insertarConFallback('sub_ordenes_envio', subOrden, { seleccionarId: true })` y luego `insertarConFallback('pedido_items', items.map(i => ({ ...i, pedido_id, sub_orden_id })))`.
7. Error tras crear el pedido → `pedidos.delete().eq('id', pedidoId)`; si el borrado falla, toast con el número de pedido incompleto.
8. Éxito: modo normal vacía productos y servicios; modo `servicios` solo vacía servicios; `dataset.modo` se limpia; toast "¡Pedido #{id} confirmado!".

`insertarConFallback(tabla, filas, { seleccionarId })` (interna): intenta extendido; con PGRST204 o 42703 reintenta `aPayloadBase`; con 23514 reintenta `aPayloadConservador`; cualquier otro error se propaga. Con `seleccionarId` usa `.select('id').single()`.

Modo_Mecanico: `initCart()` (al cargar el DOM) cablea con `addEventListener` `#btn-modo-mecanico`, `#btn-copiar-cotizacion` y `#btn-imprimir-cotizacion`, y quita `hidden` a `#btn-modo-mecanico`. La copia usa `navigator.clipboard.writeText`; si falla, `textarea` temporal + `document.execCommand('copy')`; si también falla, muestra `#cotizacion-preview` con el texto seleccionado. `imprimirCotizacion()` llena `#cotizacion-print` con `textContent` y llama `window.print()`.

### 9. Endurecimiento de renders existentes (tarea 3.5)

| Archivo | Punto | Cambio |
|---|---|---|
| `customer-profile.js` | `renderGarage()` | Escapar `apodo`, `marca`, `modelo`, `ano` y `placas`; el handler pasa a `buscarRefaccionesCompatibles(${argumentoInline(marca)}, ${argumentoInline(modelo)}, ${Number(ano)})`. |
| `customer-profile.js` | `renderUbicaciones()` | Escapar `alias`, `direccion_completa`, `codigo_postal` y `notas`; coordenadas del botón de mapa con `Number()`. |
| `customer-profile.js` | mensajes de error | Escapar `err.message`. |
| `auth.js` | `updateNavUI()` | Escapar la parte local del correo. |
| `auth.js` | `loadOrderHistory()` | Escapar `estado`, `direccion` y `err.message`; `etiquetaMetodoEntrega(valor)`: `domicilio` → "Envío a Domicilio", `tienda` → "Recoger en Tienda", `multi_destino` → "Entrega Multi-destino", `solo_servicios` → "Servicios de Auxilio Vial"; icono por método. |
| `inventory-excel.js` | `verStockBajo()`, `showValidationErrorsModal()`, `renderPreview()`, `renderInventoryTable()` | Escapar nombres, SKU, números de parte, marcas, URLs de imagen (en atributo) y mensajes; `eliminarProducto(${Number(p.id)}, ${argumentoInline(p.nombre || '')})` reemplaza el `replace(/'/g, …)` actual. |

`inventory-excel.js` importa `escapeHTML` y `argumentoInline` de `./logistics-core.js`.

### 10. Contenido del Plan Maestro (tarea 1.2)

Se anexa al final con un heredoc de delimitador entre comillas para que `$` no se expanda: `cat >> PLAN_MAESTRO_AUTOTECH.md <<'EOF' … EOF`.

| Bloque | Fuente | Contenido mínimo |
|---|---|---|
| 1.3 | Texto exacto del usuario | Fase 3 al 100% (48/48). |
| Sección 2 | Texto exacto del usuario | Agente IA 2.0 y sus 14 herramientas. |
| Sección 3 | Este diseño | Modalidades y fórmulas (Req. 7), Km_Facturable, cascada por Clave_Parte, Estrategias con el ejemplo de referencia, origen GPS → dirección → referencia. |
| Sección 4 | Este diseño | Mapa Leaflet + CartoDB, Giros y tarjetas, píldoras, reseñas 1–5 ⭐ con recálculo por trigger y base histórica, registro de negocios pendiente de verificación. |
| Sección 5 | Este diseño | Los 3 caminos con sus fórmulas y flujos, y el bloqueo con la ubicación de referencia. |
| Sección 6 | Modelo de datos de este diseño | Las 20 tablas (tabla resumen), RLS, triggers, funciones y vistas; marca "pendiente de aplicar" en lo que agrega la Migracion_Fase4. |
| Sección 7 | Solo palancas existentes | Tarifa de plataforma 5% del Agente IA (según la Sección 2), tarifas de envío (`envio_directo`) y de auxilio vial (`auxilio_vial_express`) con sus fórmulas, servicios de grúa (banderazo + km) y de diagnóstico móvil. Otras palancas (p. ej. comisión a talleres afiliados, destacados en el mapa, suscripción del Modo Mecánico) solo como "propuesta por validar" y sin cifras. |

### 11. Migración SQL (`supabase_fase4_migration.sql`, tarea 3.2)

Estructura del archivo, en este orden:

1. Encabezado: propósito, "revisar y aplicar a mano en el SQL Editor de Supabase", idempotencia, y consultas de diagnóstico comentadas para correr antes (`pg_policies`, `pg_constraint` e `information_schema.columns` de las tablas tocadas).
2. DDL descubierto, comentado: `CREATE TABLE establecimientos_servicio (...)` y `CREATE TABLE resenas_ecosistema (...)` con los tipos inferidos de la sección "Esquema descubierto", y `ALTER TABLE refaccionarias ADD COLUMN ...` de sus 4 columnas en vivo. Nota: "descomentar solo si se reconstruye la BD desde cero".
3. `BEGIN;`
4. Sincronización de `productos`: `CREATE OR REPLACE FUNCTION sync_productos_columns()` que en INSERT conserva la lógica actual y en UPDATE copia la columna modificada a su pareja; después, alineación única.
5. Reseñas: CHECKs, índices, RLS y base histórica + trigger de recálculo.
6. Establecimientos: `verificado` y RLS.
7. Pedidos multi-destino: columnas nuevas y CHECKs.
8. `COMMIT;`
9. Propuestas por validar, comentadas.

Núcleo de la sincronización en UPDATE (mismo patrón para `precio`/`precio_venta_publico` y `modelo_ano`/`anos_compatible`):

```sql
IF TG_OP = 'UPDATE' THEN
  IF NEW.stock IS DISTINCT FROM OLD.stock AND NEW.stock_actual IS NOT DISTINCT FROM OLD.stock_actual THEN
    NEW.stock_actual := NEW.stock;
  ELSIF NEW.stock_actual IS DISTINCT FROM OLD.stock_actual AND NEW.stock IS NOT DISTINCT FROM OLD.stock THEN
    NEW.stock := NEW.stock_actual;
  END IF;
END IF;
-- alineación única (no-op si ya coinciden)
UPDATE productos SET stock_actual = stock WHERE stock_actual IS DISTINCT FROM stock;
UPDATE productos SET precio_venta_publico = precio WHERE precio > 0 AND precio_venta_publico IS DISTINCT FROM precio;
```

Reseñas y calificaciones:

```sql
ALTER TABLE refaccionarias            ADD COLUMN IF NOT EXISTS resenas_base_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE refaccionarias            ADD COLUMN IF NOT EXISTS resenas_base_suma  NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE establecimientos_servicio ADD COLUMN IF NOT EXISTS resenas_base_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE establecimientos_servicio ADD COLUMN IF NOT EXISTS resenas_base_suma  NUMERIC(12,2) NOT NULL DEFAULT 0;
-- Base histórica (solo filas con base en 0): total sembrado menos reseñas reales, sin negativos.
UPDATE establecimientos_servicio e SET
  resenas_base_total = GREATEST(COALESCE(e.total_resenas, 0) - r.n, 0),
  resenas_base_suma  = CASE WHEN GREATEST(COALESCE(e.total_resenas, 0) - r.n, 0) = 0 THEN 0
                            ELSE GREATEST(COALESCE(e.calificacion_promedio, 0) * COALESCE(e.total_resenas, 0) - r.suma, 0) END
FROM (SELECT es.id, COUNT(re.id) AS n, COALESCE(SUM(re.estrellas), 0) AS suma
        FROM establecimientos_servicio es LEFT JOIN resenas_ecosistema re ON re.establecimiento_id = es.id
       GROUP BY es.id) r
WHERE e.id = r.id AND e.resenas_base_total = 0 AND e.resenas_base_suma = 0;
-- (misma sentencia para refaccionarias con re.refaccionaria_id)

CREATE OR REPLACE FUNCTION public.actualizar_calificacion_destino(p_establecimiento_id BIGINT, p_refaccionaria_id BIGINT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_n INTEGER; v_suma NUMERIC;
BEGIN
  IF p_establecimiento_id IS NOT NULL THEN
    SELECT COUNT(*), COALESCE(SUM(estrellas), 0) INTO v_n, v_suma FROM resenas_ecosistema WHERE establecimiento_id = p_establecimiento_id;
    UPDATE establecimientos_servicio SET
      total_resenas = resenas_base_total + v_n,
      calificacion_promedio = CASE WHEN resenas_base_total + v_n = 0 THEN 0
                                   ELSE ROUND((resenas_base_suma + v_suma) / (resenas_base_total + v_n), 2) END
    WHERE id = p_establecimiento_id;
  END IF;
  -- (mismo bloque para p_refaccionaria_id sobre refaccionarias)
END $$;
REVOKE EXECUTE ON FUNCTION public.actualizar_calificacion_destino(BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_resenas_recalcular() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN PERFORM public.actualizar_calificacion_destino(NEW.establecimiento_id, NEW.refaccionaria_id); END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN PERFORM public.actualizar_calificacion_destino(OLD.establecimiento_id, OLD.refaccionaria_id); END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_resenas_recalcular ON resenas_ecosistema;
CREATE TRIGGER trg_resenas_recalcular AFTER INSERT OR UPDATE OR DELETE ON resenas_ecosistema
  FOR EACH ROW EXECUTE FUNCTION public.trg_resenas_recalcular();
```

Restricciones, verificación y RLS (los CHECK se crean dentro de `DO $$ … IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '…') … $$`, primero `NOT VALID` y luego `VALIDATE CONSTRAINT`):

```sql
-- resenas_ecosistema
--   resenas_estrellas_rango_chk:  CHECK (estrellas BETWEEN 1 AND 5)
--   resenas_destino_unico_chk:    CHECK (num_nonnulls(refaccionaria_id, establecimiento_id) = 1)
CREATE INDEX IF NOT EXISTS idx_resenas_establecimiento ON resenas_ecosistema (establecimiento_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resenas_refaccionaria  ON resenas_ecosistema (refaccionaria_id, created_at DESC);
ALTER TABLE resenas_ecosistema ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "fase4_resenas_lectura_publica" ON resenas_ecosistema;
CREATE POLICY "fase4_resenas_lectura_publica" ON resenas_ecosistema FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "fase4_resenas_insert_autenticado" ON resenas_ecosistema;
CREATE POLICY "fase4_resenas_insert_autenticado" ON resenas_ecosistema FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND estrellas BETWEEN 1 AND 5);

-- establecimientos_servicio
ALTER TABLE establecimientos_servicio ADD COLUMN IF NOT EXISTS verificado BOOLEAN NOT NULL DEFAULT TRUE; -- existentes = true
ALTER TABLE establecimientos_servicio ALTER COLUMN verificado SET DEFAULT FALSE;                        -- nuevos = false
ALTER TABLE establecimientos_servicio ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "fase4_establecimientos_lectura" ON establecimientos_servicio;
CREATE POLICY "fase4_establecimientos_lectura" ON establecimientos_servicio FOR SELECT TO anon, authenticated
  USING ((activo = TRUE AND verificado = TRUE) OR propietario_id = auth.uid());
DROP POLICY IF EXISTS "fase4_establecimientos_insert_propietario" ON establecimientos_servicio;
CREATE POLICY "fase4_establecimientos_insert_propietario" ON establecimientos_servicio FOR INSERT TO authenticated
  WITH CHECK (propietario_id = auth.uid() AND verificado = FALSE
              AND COALESCE(total_resenas, 0) = 0 AND COALESCE(calificacion_promedio, 0) = 0);

-- pedidos multi-destino
ALTER TABLE pedidos           ADD COLUMN IF NOT EXISTS subtotal_servicios NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE sub_ordenes_envio ADD COLUMN IF NOT EXISTS tipo_suborden TEXT NOT NULL DEFAULT 'refacciones';
ALTER TABLE sub_ordenes_envio ADD COLUMN IF NOT EXISTS refaccionaria_id BIGINT REFERENCES refaccionarias(id) ON DELETE SET NULL;
ALTER TABLE sub_ordenes_envio ADD COLUMN IF NOT EXISTS establecimiento_id BIGINT REFERENCES establecimientos_servicio(id) ON DELETE SET NULL;
ALTER TABLE sub_ordenes_envio ADD COLUMN IF NOT EXISTS origen_lat DOUBLE PRECISION;
ALTER TABLE sub_ordenes_envio ADD COLUMN IF NOT EXISTS origen_lng DOUBLE PRECISION;
ALTER TABLE pedido_items      ADD COLUMN IF NOT EXISTS tipo_item TEXT NOT NULL DEFAULT 'refaccion';
ALTER TABLE pedido_items      ADD COLUMN IF NOT EXISTS establecimiento_id BIGINT REFERENCES establecimientos_servicio(id) ON DELETE SET NULL;
--   sub_ordenes_tipo_chk:  CHECK (tipo_suborden IN ('refacciones', 'servicio'))
--   pedido_items_tipo_chk: CHECK (tipo_item IN ('refaccion', 'servicio_grua', 'servicio_diagnostico_movil', 'servicio_vulcanizadora_movil'))
```

Notas para quien aplique la migración:

- Si las consultas de diagnóstico muestran políticas previas permisivas (por ejemplo `FOR ALL USING (true)`) en `resenas_ecosistema` o `establecimientos_servicio`, siguen vigentes porque las políticas se combinan con OR. El bloque de propuestas incluye su `DROP POLICY` comentado.
- Las FK a `establecimientos_servicio(id)` asumen que `id` es su llave primaria (inferido del REST).

Propuestas por validar (comentadas al final): política UPDATE de `refaccionarias` que hoy permite editar filas con `propietario_id IS NULL` a cualquier usuario autenticado; política de `mensajes_chat` con acceso total para `anon`; agregar `taller_afiliado` al CHECK de `profiles.rol`; default `'envio_directo'` de `carrito_items.destino_tipo`, que viola su propio CHECK; RPC transaccional `crear_pedido_multidestino(jsonb)`; índice único de una reseña por usuario y destino.

### 12. Pruebas (`tests/`)

```javascript
// tests/index.js — agregador para `node --test tests/` (Node 24 no expande directorios)
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const dir = dirname(fileURLToPath(import.meta.url));
for (const nombre of readdirSync(dir).filter((n) => n.endsWith('.test.mjs')).sort()) {
  await import(pathToFileURL(join(dir, nombre)).href);
}
```

Verificado en Node v24.19.0: con el agregador, `node --test tests/` ejecuta los `*.test.mjs`, sale con código 1 si alguno falla, y `node --test` sin argumentos no duplica pruebas (`tests/index.js` no coincide con los patrones por defecto).

`tests/helpers/generadores.mjs`:

```javascript
export function crearPRNG(semilla) {}                    // mulberry32 → () => [0, 1)
export function paraTodo(nombre, generar, verificar, { casos = 200, semilla = 0x5eed } = {}) {}
// Ejecuta `casos` iteraciones; si `verificar` lanza o devuelve false, lanza un Error con nombre, semilla, índice e input en JSON.
export const gen = {
  entero(prng, min, max) {}, decimal(prng, min, max) {}, elegir(prng, lista) {},
  texto(prng, { max = 40, especiales = true } = {}) {},   // incluye & < > " ' \ emoji, tildes y espacios
  coordenada(prng) {}, coordenadaInvalida(prng) {},        // NaN, ±Infinity, lat > 90, lng < -180…
  coordenadaMonterrey(prng) {},                            // ±0.3° alrededor de la referencia
  km(prng) {}, sucursales(prng) {}, filasProducto(prng, sucursales) {},
  establecimiento(prng) {}, itemsCarrito(prng, sucursales) {}, servicio(prng) {},
};
```

`tests/dom-ids.test.mjs`: extrae `getElementById('…')` / `getElementById("…")` de los `*.js` de la raíz y de `index.html`; cada ID debe estar en `index.html` (`id="…"`) o en `ALLOWLIST_IDS_DINAMICOS = ['cart-badge', 'modal-stock-bajo', 'modal-format-error', 'modal-validation-errors']`; cada ID de la allowlist debe aparecer como `id="…"` en algún JS; ningún `id` se repite en `index.html`.

`tests/contratos-modulos.test.mjs`:

- `MODULOS = { AuthModule: 'auth.js', CartModule: 'cart.js', ProfileModule: 'customer-profile.js', ERPModule: 'inventory-excel.js', LogisticsModule: 'logistics-ecosystem.js' }`.
- Exports por regex (`export (async )?function`, `export const|let|var`, `export { … }`) más `export * from './x.js'` resuelto recursivamente.
- Toda referencia `window.<Modulo>?.<fn>` en `index.html` y los JS de la raíz existe como export; si el archivo del módulo no existe, falla.
- Cada módulo referenciado se asigna en el script en línea (`window.<Modulo> = <Modulo>`).
- Cada `import { a, b as c } from './x.js'` entre archivos de la raíz nombra exports existentes de `x.js`.
- Cada identificador invocado al inicio de una expresión en atributos `on*="…"` (en `index.html` y en plantillas de los JS), y cada `window.fn(` que no sea de módulo, tiene una asignación `window.fn =` en algún JS; se ignoran palabras clave y globales del navegador (`if`, `return`, `event`, `this`, `document`, `location`, `confirm`, `alert`, `setTimeout`, `Number`, `String`, `JSON`, `Math`, `parseInt`, `parseFloat`).

## Data Models

### Esquema descubierto en vivo

Obtenido con GET de solo lectura (`select=*`); los tipos se infieren de los valores JSON y del patrón de `supabase_schema.sql` (el endpoint OpenAPI exige `service_role`, así que no se consultó). La anon key puede leer las tres tablas.

`establecimientos_servicio` (7 filas: 2 `taller_mecanico`, 1 `electrico_automotriz`, 2 `vulcanizadora`, 2 `grua`):

| Columna | Tipo inferido | Ejemplo |
|---|---|---|
| id | BIGINT, PK (probable BIGSERIAL) | 1 |
| propietario_id | UUID NULL (probable FK `auth.users`) | null |
| tipo | TEXT | `taller_mecanico`, `electrico_automotriz`, `vulcanizadora`, `grua` |
| nombre | TEXT | Taller y Auxilio Mecánico "El Maestro" |
| especialidades | TEXT | Diagnóstico con Escáner a Domicilio, Motor, … |
| direccion | TEXT | Av. Eloy Cavazos 1820, Guadalupe / Juárez, NL |
| latitud, longitud | DOUBLE PRECISION | 25.6495, −100.212 |
| telefono | TEXT | 8115550101 |
| horario_atencion | TEXT | Abierto 24 Horas |
| abierto_24h | BOOLEAN | true |
| servicio_a_domicilio_auxilio | BOOLEAN | true (servicio móvil) |
| recibe_piezas_autotech | BOOLEAN | true |
| tarifa_base_servicio | NUMERIC(10,2) | 200.00 (banderazo / diagnóstico) |
| costo_por_km | NUMERIC(10,2) | 12.00 |
| calificacion_promedio | NUMERIC(3,2) | 4.95 |
| total_resenas | INTEGER | 42 |
| activo | BOOLEAN | true |
| created_at | TIMESTAMPTZ | 2026-10-26T03:21:14Z |

`resenas_ecosistema` (3 filas, todas de 5 estrellas y ligadas a Establecimientos 1, 4 y 6):

| Columna | Tipo inferido | Ejemplo |
|---|---|---|
| id | BIGINT, PK | 1 |
| user_id | UUID NULL | null (reseñas sembradas) |
| autor_nombre | TEXT | Carlos M. (Nissan Versa) |
| destino_tipo | TEXT | `taller_mecanico`, `grua`, `vulcanizadora` (y `refaccionaria` para Sucursales) |
| refaccionaria_id | BIGINT NULL (FK probable) | null |
| establecimiento_id | BIGINT NULL (FK probable) | 1 |
| estrellas | INTEGER | 5 |
| comentario | TEXT | … |
| servicio_utilizado | TEXT | Diagnóstico Móvil + Reparación |
| created_at | TIMESTAMPTZ | … |

`refaccionarias`, columnas en vivo ausentes de `supabase_schema.sql`: `horario_atencion TEXT`, `abierto_24h BOOLEAN`, `calificacion_promedio NUMERIC(3,2)`, `total_resenas INTEGER`. Sucursales: 1 AutoTech Central Monterrey (25.6714, −100.309; Lun-Sáb 8–20; 4.80/12), 2 Refaccionaria Express del Norte (25.7485, −100.3015; 24 h; 4.90/38), 3 Mayorista de Autopartes Oriente (25.654, −100.185; Lun-Dom 7–22; 4.65/24).

`productos` en vivo: 13 filas; tres piezas existen en dos sucursales con el mismo `numero_parte` y `sku` con sufijo (`BAL-001-CER` / `BAL-001-CER-N`, `BAT-LTH-500` / `BAT-LTH-500-O`, `BUJ-NGK-7092` / `BUJ-NGK-7092-O`). Hoy `stock = stock_actual` y `precio = precio_venta_publico` en todas.

Columnas que la Migracion_Fase4 agrega y que todavía no existen (confirmado con error 42703): `establecimientos_servicio.verificado`, `sub_ordenes_envio.refaccionaria_id`, `pedido_items.tipo_item`, `pedido_items.establecimiento_id`.

### Las 20 tablas (resumen para la Sección 6 del Plan Maestro)

| # | Tabla | Columnas clave | RLS (resumen) | Fase 4 |
|---|---|---|---|---|
| 1 | categorias | id, nombre, icono | lectura pública | — |
| 2 | profiles | id→auth.users, email, full_name, rol (CHECK cliente/empleado/admin_refaccionaria/superadmin) | propio perfil | propuesta: `taller_afiliado` |
| 3 | refaccionarias | nombre_comercial, rfc, direccion_base, latitud, longitud, activa, horario_atencion*, abierto_24h*, calificacion_promedio*, total_resenas* | lectura pública de activas; insert autenticado; update propietario o sin propietario | base histórica de reseñas |
| 4 | productos | refaccionaria_id, sku, numero_parte, nombre, categoria_id, marca_vehiculo, precio/precio_venta_publico, stock/stock_actual, stock_minimo, activo; UNIQUE(sku, refaccionaria_id) | lectura pública de activos; CRUD autenticado | sync en UPDATE |
| 5 | productos_costos | producto_id, precio_compra_mayorista, proveedor | autenticado | — |
| 6 | lotes_importacion_excel | nombre_archivo, usuario_id, piezas_nuevas, piezas_actualizadas, inversion_total | autenticado | — |
| 7 | movimientos_inventario | producto_id, tipo_movimiento (CHECK), cantidad, lote_id, pedido_id | autenticado | — |
| 8 | direcciones_clientes | user_id, alias, direccion_completa, latitud, longitud, codigo_postal | propias | — |
| 9 | garage_vehiculos | user_id, apodo, marca, modelo, ano, placas | propias | — |
| 10 | historial_busquedas | user_id, termino_busqueda, filtros_aplicados JSONB | propias | — |
| 11 | productos_vistos | user_id, producto_id; UNIQUE(user_id, producto_id) | propias | — |
| 12 | carritos | user_id UNIQUE | propio | — |
| 13 | carrito_items | carrito_id, producto_id, destino_tipo (CHECK), modalidad_entrega (CHECK) | vía carrito propio (no usada: el carrito vive en localStorage) | propuesta: corregir default |
| 14 | pedidos | user_id, subtotal_productos, subtotal_envios, impuestos, total, items JSONB, metodo_entrega, direccion, notas_cliente | propios (FOR ALL) | `subtotal_servicios` |
| 15 | sub_ordenes_envio | pedido_id, destino_tipo, destino_direccion_id, destino_gps_lat/lng, destino_texto, modalidad_entrega, costo_envio, distancia_km, estado | vía pedido propio | `tipo_suborden`, `refaccionaria_id`, `establecimiento_id`, `origen_lat/lng` |
| 16 | pedido_items | pedido_id, sub_orden_id, producto_id, nombre_producto, sku, cantidad, precio_unitario, subtotal | vía pedido propio | `tipo_item`, `establecimiento_id` |
| 17 | conversaciones_agente_ia | user_id, comando_usuario, respuesta_agente, cotizacion_generada JSONB, estado_autorizacion, pedido_id | propias | — |
| 18 | mensajes_chat | user_id, remitente, mensaje | acceso total anon/authenticated | propuesta: restringir |
| 19 | establecimientos_servicio | tipo, nombre, latitud, longitud, servicio_a_domicilio_auxilio, recibe_piezas_autotech, tarifa_base_servicio, costo_por_km, calificacion_promedio, total_resenas, activo | lectura anónima confirmada; resto desconocido | `verificado`, base histórica, RLS SELECT/INSERT |
| 20 | resenas_ecosistema | user_id, autor_nombre, destino_tipo, refaccionaria_id, establecimiento_id, estrellas, comentario, servicio_utilizado | lectura anónima confirmada; resto desconocido | CHECKs, índices, RLS, trigger |

\* Columnas en vivo que no figuran en `supabase_schema.sql`.

Funciones y triggers: `sync_productos_columns()` (trigger `trg_sync_productos`, reemplazada en Fase 4), `reducir_stock_producto(p_producto_id, p_cantidad)` (sin uso en el JS), y en Fase 4 `actualizar_calificacion_destino(bigint, bigint)` (SECURITY DEFINER, sin EXECUTE público) y `trg_resenas_recalcular()`. Vistas: `vista_productos_marketplace` y `vista_dashboard_refaccionaria`.

### Modelos de datos JS

```javascript
/** Oferta (salida de construirCatalogoOfertas) */
{ productoId, claveParte, refaccionariaId, sucursalNombre, precio, stock, distanciaKm /* number | Infinity | null */,
  kmFacturable, modalidad, costoEnvio /* number | null */, totalEstimado, etaMin, etaMax,
  agotada, cascada, sucursalesSinStock /* [{ id, nombre }] */, degradado, fila }

/** Destino de un ítem o de un servicio */
{ tipo: 'gps' | 'direccion_guardada' | 'taller' | 'recoger_tienda' | 'punto_mapa',
  direccionId?, establecimientoId?, lat?, lng?, etiqueta }

/** Ítem del carrito (localStorage 'autotech_cart_v1'; los campos nuevos son opcionales para carritos previos) */
{ id, nombre, precio, imagenUrl, cantidad, refaccionariaId?, sucursalNombre?, claveParte?, sku?, destino?, destinoPrevio? }

/** Servicio_Adicional (localStorage 'autotech_cart_servicios_v1') */
{ uid, tipo: 'grua' | 'diagnostico_movil' | 'vulcanizadora_movil', establecimientoId, nombreProveedor,
  origen: { lat, lng, etiqueta }, destino /* Destino */, kmFacturable, tarifaBase, costoPorKm, costoKm, total, creadoEn }

/** Sub_Orden (salida de agruparEnSubOrdenes) */
{ clave, destino, refaccionariaId, sucursalNombre, origen: { lat, lng }, modalidad, distanciaKm, kmFacturable,
  costoEnvio /* number | null */, etaMin, etaMax, items, subtotalProductos, requiereGps, motivoBloqueo }

/** Resumen_Pedido (salida de calcularResumenPedido) */
{ subtotalProductos, subtotalEnvios, subtotalServicios, baseGravable, iva, granTotal, listoParaPagar, motivos: [] }
```

Filas extendidas que produce `construirPayloadPedido` (las columnas de la Migracion_Fase4 se quitan con `aPayloadBase`):

| Tabla | Refacciones | Servicio |
|---|---|---|
| `pedidos` | `user_id`, `estado: 'Confirmado'`, `metodo_entrega` (`multi_destino` / `tienda` / `solo_servicios`), `direccion` (resumen de destinos, ≤ 500), `notas_cliente` (referencias), `subtotal_productos`, `subtotal_envios`, `subtotal_servicios`*, `impuestos`, `total`, `items` (objeto `{ version: 'fase4-v1', productos, servicios, subOrdenes, resumen }`, sin `JSON.stringify`) | — |
| `sub_ordenes_envio` | `pedido_id`, `destino_tipo`, `destino_direccion_id`, `destino_gps_lat/lng`, `destino_texto`, `modalidad_entrega`, `costo_envio`, `distancia_km`, `estado: 'Pendiente'`, `tipo_suborden: 'refacciones'`*, `refaccionaria_id`*, `establecimiento_id`* (taller destino), `origen_lat/lng`* (Sucursal) | igual, con `modalidad_entrega` `servicio_grua` / `servicio_diagnostico_movil` / `servicio_vulcanizadora_movil`, `costo_envio: 0`, `tipo_suborden: 'servicio'`*, `establecimiento_id`* = proveedor, `origen_lat/lng`* = vehículo (grúa) o base del proveedor (servicio móvil) |
| `pedido_items` | `pedido_id`, `sub_orden_id`, `producto_id`, `nombre_producto`, `sku`, `cantidad`, `precio_unitario`, `subtotal`, `tipo_item: 'refaccion'`* | `producto_id: null`, `nombre_producto` "Servicio de grúa — {proveedor} ({km} km)", `sku` `SRV-{TIPO}-{id}`, `cantidad: 1`, `precio_unitario = subtotal = total`, `tipo_item`*, `establecimiento_id`* |

\* Columna de la Migracion_Fase4. En `aPayloadBase('pedidos', …)`, `subtotal_envios` absorbe `subtotal_servicios` para que `subtotal_productos + subtotal_envios + impuestos = total` siga cumpliéndose.

### Claves de `localStorage`

| Clave | Contenido | Dueño |
|---|---|---|
| `autotech_cart_v1`, `autotech_cart_timestamp` | ítems del carrito (existentes) | cart.js |
| `autotech_cart_servicios_v1` | Servicios_Adicionales | cart.js |
| `autotech_origen_v1` | `{ modo, direccionId }` | logistics-ecosystem.js |
| `autotech_taller_destino_v1` | `{ id, nombre, lat, lng }` | logistics-ecosystem.js |

## Correctness Properties

*Una propiedad es una característica o comportamiento que debe cumplirse en todas las ejecuciones válidas de un sistema: una afirmación formal sobre lo que el sistema debe hacer. Las propiedades son el puente entre la especificación legible y las garantías de corrección verificables por máquina.*

Todas se prueban contra `logistics-core.js`. `decodificar` es el inverso de las 5 entidades de escapeHTML, implementado en el helper de pruebas.

### Property 1: Normalización de filas

Para toda fila de producto, `claveParte` es `numero_parte` (o `sku` si está vacío) sin espacios en los extremos y en mayúsculas, y aplicarla a una fila cuyo `numero_parte` ya es esa clave devuelve la misma clave; `stockEfectivo` devuelve `stock_actual` si es finito, si no `stock`, si no 0; `precioEfectivo` devuelve `precio_venta_publico` si es finito y > 0, si no `precio`, si no 0.

**Validates: Requirements 9.1**

### Property 2: escapeHTML neutraliza y es reversible

Para toda cadena `s` (incluidas `& < > " '`, emoji y tildes), `escapeHTML(s)` no contiene `<`, `>`, `"` ni `'`, cada `&` inicia una de las 5 entidades, y `decodificar(escapeHTML(s)) === s`; para `null` y `undefined` devuelve `''`.

**Validates: Requirements 20.1, 20.2**

### Property 3: argumentoInline es reversible

Para todo valor `v` que sea cadena arbitraria o número finito, `JSON.parse(decodificar(argumentoInline(v)))` es igual a `v`, y el resultado no contiene `"`, `'`, `<` ni `>` sin escapar.

**Validates: Requirements 20.3**

### Property 4: Formato MXN reversible

Para todo importe `x` entre 0 y 10,000,000, `formatearMXN(x)` empieza con `$`, tiene exactamente 2 decimales, y al quitar `$` y las comas el número resultante es igual a `redondearMoneda(x)`.

**Validates: Requirements 5.9**

### Property 5: Estadísticas del catálogo

Para todo conjunto de filas, `totalProductos` es el número de Clave_Parte distintas no vacías y `totalMarcas` el número de primeras palabras distintas (en minúsculas, no vacías) de `marca_vehiculo`; ambos valores no cambian al permutar o duplicar filas.

**Validates: Requirements 4.5**

### Property 6: Nivel de stock

Para todo entero `stock`, `nivelStock(stock).nivel` es `agotado` si `stock ≤ 0`, `bajo` si está en 1–3, `medio` en 4–8 y `alto` si es mayor que 8; `fraccion` está en [0, 1], es 0 solo cuando `stock ≤ 0` y no decrece cuando `stock` crece.

**Validates: Requirements 5.4, 5.5**

### Property 7: Haversine es una métrica acotada

Para todos los puntos válidos `a`, `b`, `c`: `d(a, a) = 0`; `|d(a, b) − d(b, a)| < 1e-9`; `0 ≤ d(a, b) ≤ π × 6371`; y `d(a, c) ≤ d(a, b) + d(b, c) + 1e-6`.

**Validates: Requirements 7.1**

### Property 8: Entradas inválidas se rechazan

Para toda coordenada con un componente no finito o fuera de rango, `calcularDistanciaKm` lanza `RangeError`; para toda Modalidad desconocida o distancia negativa o no finita, `calcularTarifaEnvio` y `kmFacturable` lanzan `RangeError`.

**Validates: Requirements 7.2, 7.7**

### Property 9: Tarifas por modalidad

Para toda distancia `km ≥ 0`, con `kf = Math.round(km × 10) / 10`: `auxilio_vial_express` cuesta `max(200, 150 + 15 × kf)` con ETA 20–35; `envio_directo` cuesta `80 + 8 × max(0, kf − 5)`; `recoger_tienda` cuesta 0; todo costo tiene a lo sumo 2 decimales; y para `km1 ≤ km2` el costo de cada Modalidad no decrece.

**Validates: Requirements 7.3, 7.4, 7.5, 7.6**

### Property 10: Prioridad del origen

Para toda combinación de modo, GPS (válido o inválido, reciente o vencido), dirección seleccionada y Direccion_Activa, `resolverOrigen` devuelve en modo `gps` el GPS si es válido y tiene ≤ 5 min, si no la Direccion_Activa válida, si no Coordenadas_Referencia; en modo `dir` la dirección seleccionada válida o la referencia; en modo `ref` la referencia; y `fuente` coincide siempre con las coordenadas devueltas.

**Validates: Requirements 8.1, 8.4, 8.6, 8.7**

### Property 11: Una oferta por pieza

Para todo conjunto de filas y toda lista no vacía de Sucursales, `construirCatalogoOfertas` devuelve exactamente una Oferta por Clave_Parte presente en filas activas de Sucursales de la lista, y el `productoId` de cada Oferta pertenece a una fila de esa Clave_Parte y de una Sucursal de la lista.

**Validates: Requirements 9.1, 9.3, 9.6**

### Property 12: La cascada respeta el stock

Para todo catálogo, cada Oferta no agotada tiene stock > 0; una Oferta está agotada si y solo si ninguna fila de su Clave_Parte tiene stock > 0; y `cascada` es verdadero si y solo si la fila más cercana de esa Clave_Parte tiene stock ≤ 0 y la Oferta proviene de otra Sucursal.

**Validates: Requirements 9.2, 9.4, 9.5**

### Property 13: Optimalidad según la estrategia

Para todo catálogo, origen y Estrategia, ninguna fila con stock de la misma Clave_Parte supera a la Oferta elegida en la clave principal de la Estrategia: menor distancia en `rapida`, menor `precio + envio_directo` en `barato` y menor precio en `recoger`.

**Validates: Requirements 10.2, 10.3, 10.4**

### Property 14: Orden determinista del catálogo

Para todo catálogo y Estrategia, las Ofertas no agotadas aparecen ordenadas de forma no decreciente por la tupla de orden de la Estrategia y antes que todas las agotadas; y barajar las filas de entrada produce la misma secuencia de `productoId`.

**Validates: Requirements 9.4, 10.6**

### Property 15: Filtro por sucursal

Para todo `refaccionariaId`, todas las Ofertas devueltas tienen ese `refaccionariaId` y sus Clave_Parte son exactamente las presentes en filas activas de esa Sucursal.

**Validates: Requirements 9.8**

### Property 16: Modo degradado sin sucursales

Para todo conjunto de filas con lista de Sucursales vacía, hay una Oferta por Clave_Parte con el menor precio entre sus filas con stock (o marcada agotada si no hay stock), con `distanciaKm` y `costoEnvio` en `null` y `degradado` verdadero.

**Validates: Requirements 9.7**

### Property 17: Normalización de estrellas

Para toda entrada, `normalizarEstrellas` devuelve `null` o un entero de 1 a 5; los enteros 1–5, como número o como cadena de dígitos, se devuelven tal cual; los decimales, valores fuera de rango, `NaN`, `null` y textos no numéricos devuelven `null`.

**Validates: Requirements 13.3, 13.4**

### Property 18: Promedio optimista acotado

Para todo promedio `p` en [0, 5], total entero `t ≥ 0` y estrellas `e` en 1–5, `calcularPromedioOptimista(p, t, e)` devuelve `total = t + 1` y `promedio = redondear2((p × t + e) / (t + 1))`, el promedio queda entre `min(p, e) − 0.005` y `max(p, e) + 0.005`, y con `t = 0` el promedio es `e`.

**Validates: Requirements 13.6**

### Property 19: Filtros del directorio exactos

Para todo conjunto de Ubicaciones_Ecosistema normalizadas y toda combinación de filtros, `filtrarDirectorio` devuelve exactamente las ubicaciones visibles que cumplen Giro, `solo24h` y `soloMovil`, en el orden de entrada; aplicarlo dos veces equivale a aplicarlo una vez; con los filtros por defecto devuelve todas las visibles; y `clasificarGiro` asigna `taller` a `taller_mecanico` y `electrico_automotriz`.

**Validates: Requirements 4.3, 11.6, 12.7, 12.8, 12.9**

### Property 20: Cotización de servicios y ruta recta

Para todo Establecimiento con tarifas ≥ 0 y toda distancia ≥ 0, `cotizarServicio` devuelve `total = redondear2(tarifa_base_servicio + kmFacturable × costo_por_km)` y `banderazo + costoKm = total`; `calcularRutaRecta(o, d)` devuelve `puntos = [o, d]` y `km = calcularDistanciaKm(o, d)`; y una lista de cotizaciones ordenada por (total, km) es no decreciente en total.

**Validates: Requirements 7.8, 15.2, 15.4, 15.6, 15.7**

### Property 21: Validación del registro de negocio

Para todo conjunto de datos de registro, `validarRegistroNegocio` marca `valido` si y solo si se cumplen todas las reglas (nombre, tipo, dirección, teléfono de 10 dígitos, coordenadas válidas, tarifas finitas ≥ 0, longitudes); las llaves de `errores` son exactamente los campos que fallan; y cuando es válido, el `payload` tiene coordenadas y tarifas numéricas y el teléfono solo con dígitos. `telefonoParaEnlace` devuelve solo dígitos para cualquier entrada.

**Validates: Requirements 14.4, 14.5, 20.6**

### Property 22: Destino predeterminado

Para toda combinación de Estrategia, preferencia de recoger y Direccion_Activa, `resolverDestinoPredeterminado` devuelve `recoger_tienda` si la Estrategia es `recoger` o hay preferencia de recoger; `gps` si la Estrategia es `rapida`; la Direccion_Activa si es válida; y `gps` en el resto.

**Validates: Requirements 16.3**

### Property 23: Partición en sub-órdenes

Para todo carrito con destinos asignados, cada ítem aparece en exactamente una Sub_Orden; el número de Sub_Ordenes es el número de pares distintos (`claveDestino`, `refaccionariaId`); la suma de `subtotalProductos` es igual a la suma de `precio × cantidad`; y la Modalidad de cada Sub_Orden es la de `MODALIDAD_POR_DESTINO[destino.tipo]`.

**Validates: Requirements 16.4**

### Property 24: Envío por sub-orden y envío compartido

Para toda Sub_Orden con coordenadas de origen y destino, `costoEnvio` es igual a `calcularTarifaEnvio(modalidad, distancia(origen, destino)).costo`, y es 0 para `recoger_tienda`; agregar un ítem a un par (destino, Sucursal) existente no cambia el subtotal de envíos; y una Sub_Orden `gps` sin coordenadas GPS tiene `requiereGps` verdadero y `costoEnvio` nulo.

**Validates: Requirements 16.4, 16.6**

### Property 25: Resumen, IVA y Gran Total exactos

Para toda lista de Sub_Ordenes y Servicios_Adicionales, los subtotales de refacciones, envíos y servicios son sumas exactas al centavo; `iva = redondear2(base × 0.16)`; `granTotal = base + iva` al centavo; todos los importes son ≥ 0; y `listoParaPagar` es falso si y solo si alguna Sub_Orden tiene `costoEnvio` nulo o no hay productos ni servicios.

**Validates: Requirements 16.5, 16.6**

### Property 26: Recálculo de precios desde la base

Para todo carrito y todo conjunto de filas de BD, `recalcularPreciosDesdeBD` deja cada precio igual a `precioEfectivo` de su fila, `cambios` contiene exactamente los ítems cuyo precio difería, y `noDisponibles` contiene exactamente los ítems sin fila, inactivos o sin stock.

**Validates: Requirements 17.1, 17.2**

### Property 27: Payload de pedido consistente

Para todo pedido válido, `construirPayloadPedido` produce `total = granTotal` y subtotales iguales al Resumen_Pedido; un grupo por Sub_Orden más uno por Servicio_Adicional; `subtotal = cantidad × precio_unitario` en cada partida; sin partidas de producto y con `metodo_entrega = 'solo_servicios'` cuando no hay productos; ningún campo con la mano de obra; y `aPayloadBase` elimina todas las columnas de `COLUMNAS_MIGRACION` conservando `subtotal_productos + subtotal_envios + impuestos = total`.

**Validates: Requirements 17.3, 17.4, 17.5, 18.8**

### Property 28: Texto de cotización completo

Para todos los datos de cotización con mano de obra finita ≥ 0, `generarTextoCotizacion` incluye el nombre de cada refacción y de cada proveedor de servicio, la línea de IVA que nombra los conceptos gravados (con o sin mano de obra según la bandera), la sección de mano de obra si y solo si es mayor que 0, y un total igual a `formatearMXN` del total calculado; con mano de obra negativa o no finita lanza `RangeError`.

**Validates: Requirements 18.2, 18.7**

## Error Handling

| Situación | Detección | Comportamiento |
|---|---|---|
| Geolocalización denegada | `GeolocationPositionError.code === 1` | Toast de advertencia con la fuente de respaldo y cómo reactivar el permiso; no se vuelve a pedir en la sesión salvo gesto explícito; `#ubicacion-origen-texto` muestra la fuente usada. |
| GPS no disponible / sin respuesta | códigos 2 y 3 (timeout 10 s) | Siguiente fuente de `resolverOrigen` y toast con el motivo. |
| Navegador sin geolocalización | `!navigator.geolocation` | Toast informativo; se usa Direccion_Activa o referencia. |
| Destino `gps` sin GPS real | `requiereGps` | Aviso en `#cart-aviso-destinos`; pago bloqueado hasta obtener GPS o cambiar destino. |
| Servicio sin ubicación real | fuente distinta de `gps` | El Panel_Auxilio ofrece dirección guardada o punto del mapa; contratar con la referencia queda deshabilitado. |
| Ecosistema no carga | error de Supabase o red | Caché previa o listas vacías; catálogo en modo degradado; insignia sin número; un toast por sesión. |
| Leaflet no carga | `typeof window.L === 'undefined'` | Aviso en `#ecosystem-map`; el Directorio sigue completo. |
| Columna de migración ausente | PGRST204 o 42703 | Reintento con `aPayloadBase`; en registro de negocios, reintento sin `verificado` y con `activo: false`. |
| CHECK heredado rechaza un valor nuevo | 23514 en `sub_ordenes_envio` / `pedido_items` | Reintento con `aPayloadConservador`. |
| RLS rechaza reseña o registro | 42501, HTTP 401 / 403 | Mensaje: "Se habilita cuando el administrador aplique la migración de Fase 4". |
| Estrellas o textos inválidos | `normalizarEstrellas` / longitudes | Error en `#resena-estado` junto al grupo; foco en el primer radio. |
| Campos de negocio inválidos | `validarRegistroNegocio` | Errores por campo (`aria-invalid="true"` + texto) y foco en el primero. |
| Precio o tarifa cambió | `recalcularPreciosDesdeBD` / `cotizarServicio` | Actualiza el carrito, lista los cambios, detiene el pago. |
| Producto no disponible | fila ausente, inactiva o sin stock | Se retira del carrito con toast. |
| Falla tras crear el pedido | error en sub-orden o partidas | `delete` del pedido (cascada) y toast de error; si el borrado falla, toast con el número de pedido incompleto y `console.error`. |
| Promedio persistido sin cambio | relectura a 1.5 s | Mantiene el valor optimista en la sesión y `console.warn` de migración pendiente. |
| Copia al portapapeles falla | rechazo de `navigator.clipboard.writeText` y `execCommand` en `false` | Muestra `#cotizacion-preview` seleccionado para copia manual. |
| Mano de obra inválida | no finita o < 0 | Mensaje en `#cotizacion-estado`; no se genera la cotización. |
| Entradas inválidas al núcleo | coordenadas, km o Modalidad | `RangeError`; los módulos con DOM validan antes de llamar y tratan la Sucursal sin coordenadas como distancia `Infinity`. |

Los errores de Supabase se registran con prefijos `[Catalogo]`, `[Ecosistema]`, `[Carrito]` y `[ERP]`, siguiendo el estilo actual. Ningún mensaje de error de la BD se inserta sin `escapeHTML`.

## Testing Strategy

Enfoque dual, sin dependencias npm:

- **Pruebas de propiedades** (`node:test` + generadores propios con semilla fija, 200 casos por propiedad): las 28 propiedades sobre `logistics-core.js`. Cada prueba se nombra `Feature: fase4-logistica-ecosistema-ui-v2, Property N: <título>` y, al fallar, el mensaje incluye semilla, índice del caso y entrada en JSON.
- **Pruebas de ejemplo** junto a las propiedades: el ejemplo de referencia de este documento (BAL-001-CER, BAT-LTH-500 y BUJ-NGK-7092 por Estrategia), la cascada con S1 sin stock, CDMX Zócalo ↔ Monterrey ≈ 704.1 km (±0.5), antípodas = π × 6371, cotización Titán 24/7 $681.00, y una cotización completa con mano de obra.
- **Pruebas estáticas**: `tests/dom-ids.test.mjs` y `tests/contratos-modulos.test.mjs` (sección 12 de componentes), más una prueba en `tests/core-base.test.mjs` que verifica que `logistics-core.js` no contiene `import`, `window.`, `document.` ni `supabase`.

| Archivo | Tarea | Propiedades |
|---|---|---|
| `tests/core-base.test.mjs` | 2.1 | 1–6 y pureza del núcleo |
| `tests/core-motor.test.mjs` | 3.1 | 7–16 |
| `tests/core-ecosistema.test.mjs` | 4.1 | 17–21 |
| `tests/core-pedidos.test.mjs` | 4.2 | 22–28 |
| `tests/dom-ids.test.mjs`, `tests/contratos-modulos.test.mjs` | 2.1 | estáticas |

Generadores relevantes: coordenadas válidas en todo el globo y en ±0.3° de Monterrey (para distancias realistas), coordenadas inválidas (NaN, ±Infinity, fuera de rango), catálogos de 1–4 Sucursales y 1–25 filas con Clave_Parte repetidas entre Sucursales, stock 0 forzado en ~30% de filas, Sucursales sin coordenadas, carritos de 0–8 ítems con destinos de los 4 tipos, servicios de 0–3, textos con `& < > " ' \`, emoji y tildes.

Comandos:

- Por tarea: `node --check <archivo>` para cada JS tocado; tareas del núcleo: `node --test tests/<archivo>.test.mjs`; tareas de marcado o integración: `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`.
- Verificación final: `node --check` en `app.js`, `auth.js`, `cart.js`, `customer-profile.js`, `inventory-excel.js`, `logistics-ecosystem.js`, `logistics-core.js`, `ui-motion.js`, `tests/index.js`, `tests/helpers/generadores.mjs` y cada `tests/*.test.mjs`; después `node --test tests/`.

No se automatiza en este plan (no hay navegador ni dependencias): animaciones, foco y Escape, Leaflet, geolocalización, portapapeles, impresión y llamadas reales a Supabase. Quedan como verificación manual del usuario en el navegador, con esta lista mínima: abrir y cerrar cada Modal_Animado (también con Escape), cambiar las 3 Estrategias, negar y conceder el GPS, abrir el mapa dos veces, filtrar con las píldoras, publicar una reseña con sesión, registrar un negocio, recorrer los 3 caminos, pagar un carrito con dos destinos y un servicio, y copiar e imprimir una cotización.
