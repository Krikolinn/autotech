# Implementation Plan: Fase 4 — Logística, Ecosistema y UI 2.0

## Overview

Plan de 18 tareas hoja: 17 en el orden de las cuatro misiones y el checkpoint final (5.1). Cada tarea indica los archivos que toca y cómo se verifica; los contratos (firmas, IDs, SQL y propiedades) están en `design.md`. El grafo de dependencias está pensado para un máximo de 2 sub-agentes concurrentes: ninguna pareja de tareas de la misma wave modifica el mismo archivo.

Reglas para todas las tareas:

- Conservar todos los IDs, handlers en línea y APIs `window.*` existentes; no dejar placeholders ni TODOs.
- Todo texto de BD o del usuario que vaya a `innerHTML` pasa por `escapeHTML`; los argumentos de texto de handlers `on*` por `argumentoInline`.
- Toda función invocada como `window.<Modulo>.fn` desde HTML debe ser un `export` (los namespaces de módulo son de solo lectura).
- Contra la BD en vivo solo se permiten GET de lectura; nunca imprimir ni copiar la anon key.
- Cerrar cada tarea con `node --check` de cada JS tocado y las pruebas indicadas.

## Tasks

- [x] 1. Misión 1: cierre de la Fase 3 y documentación
  - [x] 1.1 Corregir los defectos de la Fase 3 y de integración
    - Archivos: `inventory-excel.js`, `index.html`, `app.js`
    - `guardarNuevaRefaccionERP()`: ocultar `#nuevo-modal` en lugar de `#modal-nueva-pieza`
    - `index.html`: eliminar el segundo `id="nuevo-ano"` (bloque `flex items-end` junto a "Stock Inicial", líneas ~482–489) sin tocar otros IDs ni el envío del formulario
    - `guardarEdicionProducto()`: constante `HTML_BTN_GUARDAR_EDICION`, restauración de `#btn-guardar-edicion` en `finally`; `editarProducto()` también lo restaura al abrir
    - Rama de recarga: log de recarga dentro del `if`, `else` con `console.warn` e indentación limpia
    - Escribir `stock_actual` y `precio_venta_publico` junto a `stock` y `precio` en la edición y en la rama UPDATE de `confirmarImportacion()`
    - `app.js`: `window.cargarProductos = cargarProductos;`
    - `index.html`: eliminar la sobrescritura de `window.CartModule.addToCart` (`const _origAdd …`), que lanza `TypeError`
    - Verificación: `node --check inventory-excel.js` y `node --check app.js`; `grep -c 'id="nuevo-ano"' index.html` = 1; `grep -n "modal-nueva-pieza" inventory-excel.js` sin resultados
    - _Requisitos: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 24.1_

  - [x] 1.2 Anexar al Plan Maestro el apartado 1.3 y las secciones 2 a 7
    - Archivos: `PLAN_MAESTRO_AUTOTECH.md` (solo anexar)
    - Antes de escribir, pedir al usuario el texto exacto de 1.3 (Fase 3 al 100%, 48/48) y de la Sección 2 (Agente IA 2.0 con sus 14 herramientas); anexarlos tal cual, sin resumir ni reescribir
    - Anexar con `cat >> PLAN_MAESTRO_AUTOTECH.md <<'EOF'` (delimitador entre comillas para no expandir `$`) en el orden 1.3, 2, 3, 4, 5, 6, 7
    - Redactar las secciones 3 a 7 con design.md: "Contenido del Plan Maestro", fórmulas del motor, ejemplo de referencia, "Las 20 tablas" y migración pendiente; Sección 7 solo con palancas existentes y el resto marcado "propuesta por validar", sin cifras nuevas
    - Guardar `head -n 79 PLAN_MAESTRO_AUTOTECH.md | sha256sum` antes y comprobar que coincide después
    - Verificación: sin JS que revisar; comprobación del hash anterior
    - _Requisitos: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

- [x] 2. Misión 2: rediseño UI/UX 2.0
  - [x] 2.1 Crear la base de `logistics-core.js` y la infraestructura de pruebas
    - Archivos: `logistics-core.js` (nuevo), `tests/index.js`, `tests/helpers/generadores.mjs`, `tests/core-base.test.mjs`, `tests/dom-ids.test.mjs`, `tests/contratos-modulos.test.mjs` (nuevos)
    - Implementar las funciones base de design.md §6 (tarea 2.1): `escapeHTML`, `argumentoInline`, `formatearMXN`, `redondearMoneda`, `claveParte`, `stockEfectivo`, `precioEfectivo`, `STOCK_REFERENCIA_BARRA`, `nivelStock` y `calcularEstadisticasCatalogo`, sin imports ni DOM ni Supabase
    - Crear el agregador `tests/index.js` y los generadores con PRNG de semilla fija y `paraTodo` (design.md §12)
    - `tests/core-base.test.mjs`: Properties 1, 2, 3, 4, 5 y 6 con 200 casos cada una y nombre `Feature: fase4-logistica-ecosistema-ui-v2, Property N: …`, más la prueba de pureza del núcleo
    - `tests/dom-ids.test.mjs` con la allowlist `cart-badge`, `modal-stock-bajo`, `modal-format-error`, `modal-validation-errors`, verificación de que cada ID de la allowlist se crea en algún JS, e IDs únicos en `index.html`
    - `tests/contratos-modulos.test.mjs`: exports de `window.<Modulo>.fn` (con `export *` recursivo), asignación de cada módulo en el script en línea, imports con nombre entre módulos locales y funciones globales de handlers `on*`
    - Verificación: `node --check` de los 6 archivos; `node --test tests/` en verde
    - _Requisitos: 4.5, 5.4, 5.5, 5.9, 9.1, 20.2, 20.3, 23.1, 23.2, 23.3, 23.4, 23.5_

  - [x] 2.2 Crear `ui-motion.js` y aplicar fondo, Navbar, Hero, modales y Asesor IA
    - Archivos: `ui-motion.js` (nuevo), `styles.css`, `index.html`
    - `ui-motion.js` con la API de design.md §2: observador de cierre con `takeRecords()`, pila de modales, Escape con los cierres predeterminados, `abrirDialogo` / `cerrarDialogo` con foco inicial, Tab atrapado y retorno de foco, `animarContador` y `prefiereMovimientoReducido`
    - `styles.css` (design.md §3): variables de easing, `.cyber-grid` con `cyberGridMove`, orbes con `floatGlow` y `blur(120px)`, Navbar `blur(20px) saturate(180%)` con borde `navBorderSweep`, transiciones de botones con brillo en `::after`, `textShine`, `.hero-badge`, `modalSpringIn` / `modalSpringOut` / `.is-closing`, `.chat-popover`, carrito con `--ease-spring` y fondo que se desvanece, `.ai-fab` con halo y levitación, y el bloque `prefers-reduced-motion`
    - `index.html` (design.md §4, filas 2.2): capas de fondo con `aria-hidden`, orbes con clases nuevas, `animate-ping` en los indicadores, título con `text-shine`, insignias con `#hero-badge-red` en texto de respaldo sin número, `#btn-asesor-ia` con halo, `#chat-modal` con `chat-popover`, e import más llamada de `inicializarTransicionesModales()` en el script en línea
    - Verificación: `node --check ui-motion.js`; `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`
    - _Requisitos: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 4.1, 4.2, 4.4, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 21.1, 21.3, 21.4, 21.5, 22.1_

  - [x] 2.3 Tarjetas 2.0, esqueleto de carga y contadores reales del catálogo
    - Archivos: `app.js`, `styles.css`, `index.html`
    - `app.js` según design.md §5 (tarea 2.3): imports del núcleo y de `ui-motion.js`, `Refaccion` con Stock_Efectivo y Precio_Efectivo, `generarHTML(indice)` con `escapeHTML`, `loading="lazy"`, badge flotante, barra de stock y ranura `renderEtiquetaOrigen()`, `renderCatalogo` con índice, `showToast` con `textContent`, chat escapado, `aria-expanded` en `toggleChat()`, `window.agregarAlCarritoPorId(id)` y contadores `#stat-productos` / `#stat-marcas`
    - `styles.css`: `.product-card` con `cardFadeUp` (`backwards` y `--card-delay`), borde degradado en `::before`, sombra en `::after`, `.product-card__media` con `overflow: hidden` y zoom, `.badge-flotante`, barra de stock con `scaleX` y pulso rojo, `.skeleton-card` con `shimmer`, contadores con `tabular-nums`
    - `index.html`: contadores con hermanos `-sr`, 6 tarjetas esqueleto en `#loader` y reemplazo de "500+", "5" y "24h"
    - Verificación: `node --check app.js`; `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`
    - _Requisitos: 4.5, 4.6, 4.7, 5.1, 5.2, 5.3, 5.4, 5.5, 5.7, 5.8, 5.9, 20.1, 20.3, 22.5, 24.2_

- [x] 3. Misión 3: motor logístico Pieza + Envío
  - [x] 3.1 Implementar distancias, tarifas, origen y cascada en `logistics-core.js`
    - Archivos: `logistics-core.js`, `tests/core-motor.test.mjs` (nuevo)
    - Constantes y funciones del motor de design.md §6 (tarea 3.1) con sus reglas: `coordenadaValida`, `calcularDistanciaKm`, `kmFacturable`, `calcularTarifaEnvio`, `resolverOrigen`, `cruzarProductosConSucursales`, `resolverOfertaEnCascada`, `construirCatalogoOfertas` y `ordenarOfertas`
    - `tests/core-motor.test.mjs`: Properties 7 a 16, más ejemplos: ejemplo de referencia de design.md por Estrategia, cascada con la Sucursal 1 sin stock, CDMX Zócalo ↔ Monterrey ≈ 704.1 km y antípodas = π × 6371
    - Verificación: `node --check logistics-core.js tests/core-motor.test.mjs`; `node --test tests/core-base.test.mjs tests/core-motor.test.mjs`
    - _Requisitos: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 8.1, 8.4, 8.6, 8.7, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 10.2, 10.3, 10.4, 10.6_

  - [x] 3.2 Crear `supabase_fase4_migration.sql`
    - Archivos: `supabase_fase4_migration.sql` (nuevo)
    - Seguir el orden y el SQL de design.md §11: diagnósticos comentados; DDL descubierto comentado de `establecimientos_servicio`, `resenas_ecosistema` y columnas en vivo de `refaccionarias` (design.md, "Esquema descubierto"); `BEGIN;`; `sync_productos_columns()` completa (lógica de INSERT de `supabase_schema.sql` + sincronización en UPDATE) y alineación única; base histórica, `actualizar_calificacion_destino` con `REVOKE EXECUTE`, trigger de recálculo, CHECKs con `DO $$ … NOT VALID` + `VALIDATE`, índices y RLS de reseñas; `verificado` y RLS de establecimientos; columnas y CHECKs de pedidos; `COMMIT;`; propuestas por validar comentadas
    - No ejecutar el script ni escribir en la BD en vivo; solo GET si hace falta reconfirmar una columna
    - Revisión estática: cada `CREATE POLICY` con su `DROP POLICY IF EXISTS`, cada `ADD COLUMN` con `IF NOT EXISTS`, transacción presente y ninguna clave o secreto en el archivo
    - Verificación: sin JS que revisar; `grep -c "DROP POLICY IF EXISTS"` igual al número de `CREATE POLICY`
    - _Requisitos: 13.7, 14.5, 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.10_

  - [x] 3.3 Crear la base de `logistics-ecosystem.js` y exponer `window.LogisticsModule`
    - Archivos: `logistics-ecosystem.js` (nuevo), `index.html`, `auth.js`
    - `export * from './logistics-core.js'` y la API base de design.md §7 (tarea 3.3): caché del ecosistema con TTL de 5 min y promesa compartida, `obtenerSucursales`, `contarRedEnVivo`, `obtenerCoordenadasCliente` con Permissions API, avisos por código de error y `resolverOrigen`, y estado persistido de origen, Estrategia, preferencia de recoger y Taller_Seleccionado
    - Reutilizar `supabaseClient` y `showToast` de `app.js` y `currentUser` de `auth.js`; ninguna credencial en el archivo
    - `auth.js`: emitir `autotech:sesion` al final de `resolveUserRole()` y de `logout()`
    - `index.html`: `import * as LogisticsModule from './logistics-ecosystem.js'; window.LogisticsModule = LogisticsModule;` en el script en línea
    - Verificación: `node --check logistics-ecosystem.js auth.js`; `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`
    - _Requisitos: 8.1, 8.2, 8.3, 8.4, 8.6, 8.7, 20.5, 22.4, 24.3_

  - [x] 3.4 Integrar cascada, selector de optimización y origen en el catálogo
    - Archivos: `app.js`, `index.html`, `styles.css`
    - `app.js` según design.md §5 (tarea 3.4): estado del catálogo, `prepararOfertas()`, `cargarProductos()` → `ejecutarFiltros()` (MOCK en modo degradado), `ejecutarFiltros()` con `construirCatalogoOfertas` y los filtros existentes, `cambiarEstrategiaCatalogo`, `cambiarOrigenCatalogo`, `usarMiGPS`, `filtrarCatalogoPorSucursal`, `limpiarFiltroSucursal`, `poblarSelectorOrigen`, `renderEtiquetaOrigen()` por Estrategia con aviso de cascada, y listener de `autotech:sesion`
    - Hero: `contarRedEnVivo()` → `#stat-red` animado y texto "🏭 +N Refaccionarias y Talleres en Vivo", con respaldo sin número si falla
    - `index.html` (design.md §4, fila 3.4): `#filtro-optimizacion` con sus 3 opciones y etiqueta, `#selector-origen` con etiqueta, `#btn-usar-gps`, `#ubicacion-origen-texto` y `#chip-filtro-sucursal`
    - `styles.css`: selectores de la barra, chip removible, etiqueta de origen y aviso de cascada
    - Verificación: `node --check app.js`; `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`
    - _Requisitos: 4.3, 4.4, 4.5, 5.6, 8.2, 8.5, 8.6, 9.3, 9.5, 9.7, 9.8, 10.1, 10.5, 21.7_

  - [x] 3.5 Endurecer los renders existentes con `escapeHTML` y `argumentoInline`
    - Archivos: `customer-profile.js`, `auth.js`, `inventory-excel.js`
    - Aplicar la tabla de design.md §9: garage y ubicaciones (incluido el handler de `buscarRefaccionesCompatibles` con `argumentoInline`), correo del Navbar, historial de pedidos con `etiquetaMetodoEntrega()` para `domicilio`, `tienda`, `multi_destino` y `solo_servicios`, y tablas, vistas previas y modales del ERP (incluido `eliminarProducto(${Number(p.id)}, ${argumentoInline(p.nombre || '')})`)
    - `inventory-excel.js` importa `escapeHTML` y `argumentoInline` de `./logistics-core.js`
    - Verificación: `node --check customer-profile.js auth.js inventory-excel.js`; `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`
    - _Requisitos: 17.9, 20.1, 20.3_

- [x] 4. Misión 4: ecosistema, 3 caminos y carrito multi-destino
  - [x] 4.1 Implementar el núcleo del ecosistema en `logistics-core.js`
    - Archivos: `logistics-core.js`, `tests/core-ecosistema.test.mjs` (nuevo)
    - Funciones de design.md §6 (tarea 4.1): `TIPOS_ESTABLECIMIENTO`, `normalizarSucursal`, `normalizarEstablecimiento`, `clasificarGiro`, `filtrarDirectorio`, `normalizarEstrellas`, `calcularPromedioOptimista`, `cotizarServicio`, `calcularRutaRecta`, `validarRegistroNegocio` y `telefonoParaEnlace`
    - `tests/core-ecosistema.test.mjs`: Properties 17 a 21, más ejemplos: Titán 24/7 desde la referencia = $681.00 y normalización de las 7 filas reales del descubrimiento
    - Verificación: `node --check logistics-core.js tests/core-ecosistema.test.mjs`; `node --test tests/core-ecosistema.test.mjs`
    - _Requisitos: 4.3, 7.8, 11.6, 12.7, 12.8, 12.9, 13.3, 13.4, 13.6, 14.4, 14.5, 15.2, 15.4, 15.6, 15.7, 20.6_

  - [x] 4.2 Implementar el núcleo de pedidos en `logistics-core.js`
    - Archivos: `logistics-core.js`, `tests/core-pedidos.test.mjs` (nuevo)
    - Funciones de design.md §6 (tarea 4.2): `TASA_IVA`, `MODALIDAD_POR_DESTINO`, `COLUMNAS_MIGRACION`, `resolverDestinoPredeterminado`, `claveDestino`, `agruparEnSubOrdenes`, `calcularResumenPedido`, `recalcularPreciosDesdeBD`, `construirPayloadPedido`, `aPayloadBase`, `aPayloadConservador`, `calcularResumenCotizacion` y `generarTextoCotizacion`, con las filas del modelo de datos de design.md
    - `tests/core-pedidos.test.mjs`: Properties 22 a 28, más un ejemplo de cotización completa con mano de obra con y sin IVA
    - Verificación: `node --check logistics-core.js tests/core-pedidos.test.mjs`; `node --test tests/core-base.test.mjs tests/core-motor.test.mjs tests/core-ecosistema.test.mjs tests/core-pedidos.test.mjs`
    - _Requisitos: 16.3, 16.4, 16.5, 16.6, 17.2, 17.3, 17.4, 17.5, 18.2, 18.7, 18.8_

  - [x] 4.3 Carrito multi-destino: destinos por producto, sub-órdenes, servicios y resumen
    - Archivos: `cart.js`, `index.html`, `styles.css`
    - `cart.js` según design.md §8 (tarea 4.3): `addToCart` con destino predeterminado (acepta objeto o cadena JSON), compatibilidad con carritos previos, servicios en `autotech_cart_servicios_v1`, `<select id="destino-item-{id}">` con etiqueta por ítem (direcciones sin coordenadas deshabilitadas), `actualizarResumenLogistico()` con contador de render, resumen con IVA y Gran_Total, `renderCheckoutSummary()` con sub-órdenes, nuevo significado de `selectDeliveryMethod`, nombres escapados y exports `asignarDestinoATodos`, `cambiarDestinoItem`, `agregarServicio`, `quitarServicio` y `obtenerResumenCarrito`
    - `index.html` (design.md §4, filas 4.3): contenedores del carrito y del checkout, bloque del Modo_Mecanico oculto y sin handlers en línea, textos de `#opt-tienda`, `#opt-domicilio` y `#address-form`, y `#cotizacion-print`
    - `styles.css`: selector de destino, tarjetas de sub-orden y de servicio, avisos, desglose, Modo_Mecanico y `@media print` (solo `#cotizacion-print`)
    - Verificación: `node --check cart.js`; `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`
    - _Requisitos: 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 17.8, 18.1, 20.1, 21.7, 21.8_

  - [x] 4.4 Checkout multi-destino y Modo Mecánico
    - Archivos: `cart.js`
    - Según design.md §8 (tarea 4.4): `openCheckout` con soporte de carrito solo de servicios y cierre del panel solo si está abierto, `abrirCheckoutSoloServicios`, `confirmCheckout` (revalidación de stock, relectura de precios y tarifas, bloqueo por `listoParaPagar`, inserción secuencial con `insertarConFallback`, compensación y limpieza según modo), `items` como objeto JSON sin `JSON.stringify`
    - Modo_Mecanico: cableado con `addEventListener` en `initCart()`, mostrar `#btn-modo-mecanico`, validación de mano de obra, copia con Clipboard API, `execCommand('copy')` y `#cotizacion-preview` como respaldo, e impresión con `#cotizacion-print`
    - Verificación: `node --check cart.js`; `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`
    - _Requisitos: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8_

  - [x] 4.5 Mapa en vivo del ecosistema y directorio con filtros
    - Archivos: `logistics-ecosystem.js`, `index.html`, `styles.css`
    - `index.html` (design.md §4, filas 4.5): Leaflet 1.9.4 con SRI oficial, `crossorigin` y `defer`; `#btn-nav-mapa`; `#ecosystem-map-modal` completo con `role="dialog"`, `aria-modal` y `aria-labelledby`
    - `logistics-ecosystem.js` según design.md §7 (tarea 4.5): apertura con `abrirDialogo`, init perezoso de Leaflet con teselas CartoDB Dark Matter y atribución, `invalidateSize()` tras mostrar, marcadores `divIcon` por Giro y del Origen_Cliente, aviso sin Leaflet, Directorio con tarjetas por Giro escapadas, filtros con `aria-pressed` y conteo en `aria-live`, `verPiezasDeSucursal`, `recogerEnSucursal`, `enviarRefaccionesATaller`, `solicitarServicioMovil`, rutas en línea recta con aviso, `seleccionarPuntoEnMapa` con alternativa de teclado y registro de Escape
    - `styles.css`: modal del mapa, `#ecosystem-map` con `position: relative; z-index: 0`, marcadores por Giro, tarjetas del directorio con transición, píldoras `[aria-pressed="true"]` y ajustes oscuros de los popups
    - Verificación: `node --check logistics-ecosystem.js`; `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`
    - _Requisitos: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 15.7, 20.1, 20.6, 21.2, 21.3, 21.4, 21.6, 21.8, 22.2, 22.3_

  - [x] 4.6 Reseñas 1–5 ⭐ y registro de negocios
    - Archivos: `logistics-ecosystem.js`, `index.html`, `styles.css`
    - `index.html` (design.md §4, fila 4.6): `#resenas-modal` y `#registro-negocio-modal` con `role="dialog"`, `aria-modal` y `aria-labelledby`, `fieldset` de 5 radios de estrellas, límites `maxlength` y `#btn-abrir-registro-negocio` en el pie del mapa
    - `logistics-ecosystem.js` según design.md §7 (tarea 4.6): lectura de hasta 20 reseñas por ubicación, aviso sin sesión, `publicarResena` con `normalizarEstrellas`, límites, INSERT sin `.select()`, promedio optimista en modal, Directorio y popup, y relectura a 1.5 s; `registrarNegocio` con `validarRegistroNegocio`, pendiente de verificación y reintento sin `verificado`; ubicación por GPS o por `seleccionarPuntoEnMapa`; mensajes para 42501 / 401 / 403; botón "💬 Reseñas" en tarjetas y popups
    - `styles.css`: lista de reseñas, grupo de estrellas con `data-valor` y foco visible, formulario de registro con estados `aria-invalid`
    - Verificación: `node --check logistics-ecosystem.js`; `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`
    - _Requisitos: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 20.1, 20.4, 21.2, 21.3, 21.4, 21.8_

  - [x] 4.7 Panel de Auxilio Vial con los 3 caminos del conductor varado
    - Archivos: `logistics-ecosystem.js`, `index.html`, `styles.css`
    - `index.html` (design.md §4, fila 4.7): sección `#auxilio-vial` entre el Hero y `#admin-panel`, `#nav-link-auxilio`, `#btn-mapa-auxilio` en el pie del mapa y `#btn-cart-auxilio` en el pie del carrito
    - `logistics-ecosystem.js` según design.md §7 (tarea 4.7): `irAAuxilioVial`, `seleccionarCamino` con `aria-expanded`, cotizaciones de los Caminos 1, 2 y 3 ordenadas por total y km, ubicación del vehículo con bloqueo de la referencia, `contratarServicio` (Camino 3 con `abrirCheckoutSoloServicios`), "🗺️ Ver ruta" con `trazarRuta`, y botones de camino en tarjetas de grúas y talleres
    - `styles.css`: banda de Auxilio Vial, tarjetas de camino, listas de proveedores con desglose y estados de carga
    - Verificación: `node --check logistics-ecosystem.js`; `node --test tests/dom-ids.test.mjs tests/contratos-modulos.test.mjs`
    - _Requisitos: 11.3, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 21.8_

- [x] 5. Integración final
  - [x] 5.1 Checkpoint de integración y verificación final; estado de la Fase 4 en el Plan Maestro
    - Archivos: `PLAN_MAESTRO_AUTOTECH.md` (solo anexar); cualquier otro archivo solo si una verificación falla y requiere corrección
    - Ejecutar `node --check` en `app.js`, `auth.js`, `cart.js`, `customer-profile.js`, `inventory-excel.js`, `logistics-ecosystem.js`, `logistics-core.js`, `ui-motion.js`, `tests/index.js`, `tests/helpers/generadores.mjs` y cada `tests/*.test.mjs`; después `node --test tests/`
    - Revisiones con `grep -l` (solo nombres de archivo, sin imprimir valores): ninguna credencial en archivos nuevos, sin `TODO` ni placeholders en archivos nuevos o modificados, y todo `innerHTML` nuevo con datos externos pasa por `escapeHTML`
    - Asegurar que todas las pruebas pasen; consultar al usuario si surgen dudas
    - Con todo en verde, anexar con `cat >>` el estado de la Fase 4: tareas completadas, resultado de las verificaciones, migración pendiente de aplicar a mano y la lista de comprobación manual en navegador de design.md
    - _Requisitos: 2.7, 23.6, 23.7, 24.1, 24.2, 24.3, 24.4, 24.5_

## Notes

- No hay tareas opcionales: las pruebas de propiedades viven dentro de las tareas del núcleo (2.1, 3.1, 4.1 y 4.2) y referencian las Properties 1 a 28 de design.md.
- Concurrencia máxima de 2 sub-agentes. Las tareas que comparten una wave no comparten archivos; las de núcleo editan `logistics-core.js` agregando código sin reescribir lo existente, para que las tareas paralelas que lo importan sigan viendo sus exports.
- Las tareas de la Misión 4 son verticales (marcado + estilos + JS) para que `tests/dom-ids.test.mjs` y `tests/contratos-modulos.test.mjs` queden en verde al cerrar cada una. Ninguna tarea agrega referencias a funciones de tareas posteriores.
- En Node 24, `node --test tests/` funciona gracias al agregador `tests/index.js`; sin él, el runner intenta ejecutar el directorio como módulo y falla.
- `supabase_fase4_migration.sql` no se ejecuta en este plan: el usuario lo revisa y lo aplica a mano. Hasta entonces, reseñas, registro de negocios y columnas nuevas de pedidos operan en modo degradado según design.md.
- La verificación en navegador (animaciones, foco, Leaflet, GPS, portapapeles, impresión y escrituras reales en Supabase) queda para el usuario con la lista de design.md, "Testing Strategy".

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1", "3.2"] },
    { "id": 2, "tasks": ["2.2", "3.1"] },
    { "id": 3, "tasks": ["2.3", "4.1"] },
    { "id": 4, "tasks": ["3.3", "4.2"] },
    { "id": 5, "tasks": ["3.4", "3.5"] },
    { "id": 6, "tasks": ["4.3"] },
    { "id": 7, "tasks": ["4.4", "4.5"] },
    { "id": 8, "tasks": ["4.6"] },
    { "id": 9, "tasks": ["4.7"] },
    { "id": 10, "tasks": ["5.1"] }
  ]
}
```
