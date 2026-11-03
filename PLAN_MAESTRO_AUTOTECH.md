# 🚀 PLAN MAESTRO DE ARQUITECTURA, IMPLEMENTACIÓN Y NEGOCIO: AUTOTECH PRO
**Plataforma Comercial B2C/B2B: Marketplace de Autopartes Multi-Refaccionaria + ERP con Carga Excel + Red Geolocalizada de Auxilio Vial (Talleres, Vulcanizadoras y Grúas) + Agente de IA Transaccional Autónomo.**

---

## SECCIÓN 1: AUDITORÍA FORENSE Y DOCUMENTACIÓN COMPLETA DE LAS FASES 1, 2 Y 3

### 1.1. FASE 1: CONEXIÓN SUPABASE, STOCK EN VIVO Y CARRITO PERSISTENTE (100% COMPLETADA)

#### A) Archivo `supabase_schema.sql`
- Esquema SQL completo en producción con Row Level Security (RLS) habilitado para lectura pública segura de productos activos y protección de tablas privadas.
- Índices de alto rendimiento (`idx_productos_categoria`, `idx_productos_marca_vehiculo`, `idx_productos_sku`, `idx_productos_nombre_trgm` con extensión `pg_trgm`).
- Trigger `trg_sync_productos` (`sync_productos_columns()`) que mantiene sincronizadas en tiempo real las columnas heredadas de `app.js` y las del nuevo ERP:
  * `sku` <-> `numero_parte` (con autogeneración si vienen nulos).
  * `precio` <-> `precio_venta_publico`.
  * `stock` <-> `stock_actual`.
  * `modelo_ano` <-> `anos_compatible` (ambas definidas como `TEXT` para soportar rangos como `'2015-2023'` sin error `22P02`).
- 10 refacciones semilla precargadas con sus costos mayoristas privados en `productos_costos`.

#### B) Archivo `app.js` (Modificaciones y Funciones Clave)
- `validarConexionSupabase()`: Prueba conectividad antes de cargar el catálogo y diagnostica códigos de error PostgreSQL/PostgREST:
  * `42P01`: Tabla no existe -> Indica ejecutar `supabase_schema.sql`.
  * `PGRST116`: Credenciales inválidas -> Verificar `SUPABASE_ANON_KEY`.
  * `42501`: Bloqueo de políticas RLS -> Verificar políticas de acceso.
  * Errores de red (`NetworkError`) con trazabilidad en consola.
- `cargarProductos()` mejorada:
  * Sistema de 3 reintentos automáticos con backoff exponencial (`1000ms`, `2000ms`, `4000ms`).
  * Fallback automático a `MOCK_PRODUCTS` (10 productos de desarrollo) si la red falla.
  * Fallback robusto de imágenes (`onerror="this.src='https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?w=600'"`) en `generarHTML()` y constructor `Refaccion`.
- `getProductById(productId)`: Función exportada para consulta de stock en tiempo real desde `cart.js` e `inventory-excel.js`.
- `init()`: Valida conexión, ejecuta `cargarProductos()` e invoca `window.AuthModule.verificarSesionInicial()`.

#### C) Archivo `cart.js` (Persistencia y Validación de Stock en Tiempo Real)
- Constantes de persistencia:
  * `CART_STORAGE_KEY = 'autotech_cart_v1'`
  * `CART_EXPIRY_DAYS = 7`
  * `CART_TIMESTAMP_KEY = 'autotech_cart_timestamp'`
- Funciones de almacenamiento local:
  * `loadCartFromStorage()`: Carga el carrito al iniciar, verifica expiración de 7 días y limpia carritos vencidos.
  * `saveCartToStorage()`: Guarda estado y timestamp tras cada operación (`addToCart`, `updateQuantity`, `removeFromCart`).
  * `clearCartStorage()`: Limpia `localStorage` tras `confirmCheckout()` exitoso.
- Validación de inventario en vivo:
  * `validateStock(productId, requestedQuantity)`: Consulta en tiempo real el stock disponible en Supabase y retorna `{ valid, reason: 'insufficient_stock' | 'product_not_found', availableStock, warning }`.
  * `addToCart(product)` y `updateQuantity(productId, delta)`: Funciones asíncronas (`async/await`) que bloquean incrementos superiores al stock real mostrando Toast de advertencia.
  * `confirmCheckout()`: Revalida todo el carrito antes de procesar la orden; si el stock cambió en la base de datos, auto-ajusta las cantidades al máximo disponible, guarda en `localStorage`, actualiza la UI y detiene el cobro para confirmación del usuario.
  * `initCart()`: Auto-inicializa el carrito al cargar el módulo.

---

### 1.2. FASE 2: PERFILES POR ROL, MI GARAGE Y UBICACIONES GPS (100% COMPLETADA)

#### A) Sincronización de Perfiles en `auth.js`
- Función `syncUserProfile(user)`:
  * Ejecuta `upsert({ id, email, full_name, rol, updated_at }, { onConflict: 'id' })` en la tabla `profiles`.
  * Roles soportados: `'cliente'`, `'empleado'`, `'admin_refaccionaria'`, `'taller_afiliado'`, `'superadmin'`.
  * Integrada automáticamente en `login()`, `register()` y `verificarSesionInicial()`.
- Función `toggleAccountModal()`: Abre `#account-modal`, inicializa la pestaña `'pedidos'` mediante `window.ProfileModule?.switchProfileTab('pedidos')` y carga el historial.

#### B) Módulo `customer-profile.js` (`window.ProfileModule`) y Modal `#account-modal` en `index.html`
Rediseño con estilo Cyberpunk/Glassmorphism dividido en 3 pestañas interactivas:
1. **Pestaña 1 - 📦 Mis Pedidos (`#tab-content-pedidos`):** Historial de compras del usuario.
2. **Pestaña 2 - 🚗 Mi Garage (`#tab-content-garage`, tabla `garage_vehiculos`):**
   - `loadGarage()`, `renderGarage()`, `agregarVehiculo(e)`, `eliminarVehiculo(vehiculoId)`.
   - Campos: `apodo` (ej. "Mi Versa"), `marca`, `modelo`, `ano` (1990-2027), `placas` (auto-uppercase).
   - `buscarRefaccionesCompatibles(marca, modelo, ano)`: Cierra el modal, aplica el filtro de marca/modelo en el catálogo principal y ejecuta scroll suave hacia los resultados.
3. **Pestaña 3 - 📍 Mis Ubicaciones (`#tab-content-ubicaciones`, tabla `direcciones_clientes`):**
   - `loadUbicaciones()`, `renderUbicaciones()`, `agregarUbicacion(e)`, `eliminarUbicacion(ubicacionId)`.
   - `obtenerUbicacionGPS()`: Captura coordenadas reales con `navigator.geolocation.getCurrentPosition()` y realiza geocodificación inversa gratuita con OpenStreetMap Nominatim (`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}` con header `User-Agent: AutoTech-Pro-App/1.0`) para autocompletar dirección completa y código postal.
   - `abrirEnMapa(lat, lng)`: Abre `https://www.google.com/maps?q=${lat},${lng}` en nueva pestaña.
4. **APIs Exportadas Globalmente para Agente IA y Carrito Multi-Destino:**
   - `await window.ProfileModule.obtenerGarageUsuario()` -> Retorna `[{ id, marca, modelo, ano, placas, apodo }]`.
   - `await window.ProfileModule.obtenerDireccionesUsuario(alias = null)` -> Retorna `[{ id, alias, direccion_completa, latitud, longitud, codigo_postal, notas }]`.

#### C) Plan de Pruebas Verificado de Fases 1 y 2
- Test de conexión Supabase, reintentos y fallback MOCK.
- Test de persistencia de carrito tras F5 y bloqueo por stock insuficiente.
- Test de sincronización en tabla `profiles` al registrar e iniciar sesión.
- Test de CRUD de vehículos en Garage y filtrado automático de catálogo.
- Test de captura GPS con permiso concedido/denegado, autocompletado Nominatim y aislamiento por usuario mediante políticas RLS (`user_id = auth.uid()`).

---

### 1.3. FASE 3: SISTEMA ERP DE INVENTARIO E IMPORTADOR MASIVO EXCEL (100% COMPLETADA: 48/48 TAREAS)

#### A) Componentes Implementados (Tareas 1 a 11):
- Integración de SheetJS CDN (`https://cdn.sheetjs.com/xlsx-0.20.1/package/dist/xlsx.full.min.js`) en `index.html`.
- Estructura completa de modales ERP (`#erp-modal`, `#modal-editar-producto`, formulario mejorado `#nuevo-precio-compra` y `#nuevo-margen-display`) y estilos `.modal-backdrop`, `.modal-panel`, `.metric-card` en `styles.css`.
- Dashboard Financiero en `inventory-excel.js` (`loadDashboard()`, `renderDashboard()`, `verStockBajo()`) calculando las 6 métricas clave:
  1. Total de Piezas Activas (`COUNT`).
  2. Unidades Totales en Stock (`SUM(stock_actual)`).
  3. Inversión Mayorista Acumulada (`SUM(precio_compra_mayorista * stock_actual)`).
  4. Valor Comercial Público (`SUM(precio_venta_publico * stock_actual)`).
  5. Margen de Utilidad Bruta Total (`Valor Comercial - Inversión`) y ROI (`(Margen / Inversión) * 100`).
  6. Alertas de Stock Bajo (`stock_actual <= stock_minimo`).
- Importador Masivo de Excel con Conciliación Inteligente UPSERT:
  * `descargarPlantillaExcel()`: Genera `lote_mayorista_autotech.xlsx` con 5 filas de prueba (2 SKUs existentes `BAL-001-CER` y `BUJ-NGK-7092` para probar actualización de stock y 3 SKUs nuevos para probar inserción).
  * `handleFileSelect()`, `processExcelData()`, `renderPreview()`, `confirmarImportacion()`, `cancelarImportacion()`: Compara cada fila contra Supabase por SKU, muestra badges verdes (`🆕 NUEVO`) y azules (`🔄 ACTUALIZACIÓN`), alerta márgenes negativos en rojo e impacta `productos` + `productos_costos` + `lotes_importacion_excel` + `movimientos_inventario`.
- Tabla de Inventario CRUD (`loadInventoryTable()`, `renderInventoryTable()`, `buscarInventario()` con debounce) y apertura de edición (`editarProducto()`, `calcularMargenEdicion()`).
- Guardado de edición `guardarEdicionProducto()` (UPDATE en `productos` + UPSERT en `productos_costos` con `onConflict: 'producto_id'`) y baja lógica `eliminarProducto()` (`activo = false`).
- Alta individual con costo mayorista: `calcularMargenNuevo()` (margen y porcentaje en tiempo real, morado si es positivo y rojo si es negativo, sin división entre cero) y `guardarNuevaRefaccionERP()` (INSERT en `productos` + `productos_costos`, aviso de SKU duplicado `23505`).
- Control de acceso por rol: `cambiarRolTemporal()` (solo para pruebas) y `updateAdminPanel()` en `auth.js`; verificación de rol `empleado` / `admin_refaccionaria` en `loadDashboard()`, `loadInventoryTable()` y `confirmarImportacion()`.
- Integración: `window.ERPModule`, botón "Gestionar Inventario (ERP)" en `#admin-panel`, `switchERPTab()` y `cerrarModal()` (limpia la vista previa y regresa al Dashboard).
- Robustez: `try/catch` con detección de fallas de red, estados de carga con `fa-spinner fa-spin`, validación de columnas y valores numéricos del Excel con modales de error y descarga de plantilla, y logging `[ERP] ✅` con estadísticas.

#### B) Cierre de Fase 3 (Tareas 5.5 a 11, despachadas en 5 lotes de sub-agentes):
- Lote 1: Tareas 5.6, 5.7 y 6.1.
- Lote 2: Tareas 6.2 y 7.1.
- Lote 3: Tareas 7.2, 7.3 y 9.1.
- Lote 4: Tareas 9.2, 9.3 y 9.4.
- Lote 5: Tareas 10.1, 10.2, 10.3 y 10.4.
- Tarea 5.5: verificada en código y marcada como completada al cierre.
- Tarea 11 (checkpoint): se cerró con revisión estática de código; la prueba manual en navegador sigue pendiente.

#### C) Hallazgos de la Auditoría de Cierre:
- Error de sintaxis: llave sin cerrar en `guardarEdicionProducto()`, detectado por el usuario, corregido y verificado con `node --check inventory-excel.js`.
- Defectos funcionales detectados en la revisión:
  * `guardarNuevaRefaccionERP()` cerraba `#modal-nueva-pieza`, que no existe (el modal real es `#nuevo-modal`).
  * `id="nuevo-ano"` duplicado en el formulario de alta.
  * `#btn-guardar-edicion` quedaba deshabilitado tras una edición exitosa.
  * `window.cargarProductos` no estaba expuesto, por lo que el ERP no recargaba el catálogo público.
  * El ERP escribía solo `stock` y `precio`; con el trigger `trg_sync_productos`, en UPDATE las columnas `stock_actual` y `precio_venta_publico` podían quedar desfasadas.
  * La sobrescritura de `window.CartModule.addToCart` en el script en línea de `index.html` lanzaba `TypeError` (los namespaces de módulo son de solo lectura).
  * El botón "Añadir" de las tarjetas tenía el `onclick` mal entrecomillado, y varios `innerHTML` insertaban datos sin escapar.
- Su corrección se registra en las tareas 1.1, 2.3 y 3.5 del spec `fase4-logistica-ecosistema-ui-v2` y en el estado de la Fase 4 al final de este documento.

---

## SECCIÓN 2: AGENTE DE IA TRANSACCIONAL AUTÓNOMO 2.0 (CONTROL DE PANTALLA + LOGÍSTICA + DIAGNÓSTICO + GRÚAS)

El botón flotante "Asesor IA" evolucionará en la Fase 5 al módulo `ai-agent.js` (`window.AIAgentModule`), operando como un Agente Ejecutor con control total sobre el DOM y el Backend mediante Function Calling.

### 2.1. Escenarios Reales que Resuelve el Agente:
1. **Control Visual de Catálogo:** *"Muéstrame todas las piezas de frenos y suspensión para un Versa que cuesten menos de $1,500"* -> El Agente mueve los filtros de la página en vivo, actualiza la cuadrícula de productos y hace scroll automático hacia `#catalogo`.
2. **Compra Condicional Multi-Destino y Arbitraje de Refaccionarias:** *"Pídeme dos bujías del modelo X y unas balatas del modelo Y solo si cuestan menos de $800 comprándolas donde me salga más barato con todo y envío a donde estoy ahorita, y manda un radiador compatible a la ubicación de mi taller; dime cuánto va a ser en total y el desglose para autorizar."*
3. **Auxilio Vial para Conductores que NO saben qué pieza ocupa su auto o no tienen presupuesto:** *"Se me quedó tirado el carro aquí donde estoy, da marcha pero no prende y no sé qué pieza ocupe. Cotízame que venga un mecánico móvil a revisarlo ahorita, o llevarlo en grúa al taller más cercano con buenas estrellas, o cuánto me cobra la grúa solo por llevar mi carro a mi Casa."*

### 2.2. Catálogo Completo de las 14 Herramientas Autónomas (Tools) del Agente IA:
1. `buscar_refacciones_multirefaccionaria(query, marca_auto, modelo_auto, ano, categoria_id, precio_maximo, ordenar_por)`:
   - Consulta `productos` cruzado con `refaccionarias` donde `stock_actual > 0` y `activo = true`.
   - Soporta ordenar por `'menor_costo_total_con_envio'` (`precio_venta_publico + costo_envio_distancia`), `'mas_cercana_rapida'` o `'menor_precio_pieza'`.
2. `evaluar_condiciones_precio(items, reglas_usuario)`:
   - Evalúa reglas lógicas del cliente (ej. `precio_maximo <= 800`). Si cumple, aprueba el ítem; si excede el tope, lo descarta y busca automáticamente una marca alternativa o una sucursal más barata explicando el motivo.
3. `diagnosticar_falla_y_recomendar_kit(sintomas_usuario, vehiculo)`:
   - Pre-diagnostica posibles fallas mecánicas cuando el conductor describe síntomas (ej. calentamiento, ruido al frenar, falla de encendido) y sugiere kits complementarios de venta cruzada (ej. agregar anticongelante y termostato al pedir radiador).
4. `obtener_ubicacion_actual_gps()`:
   - Invoca `navigator.geolocation.getCurrentPosition()` y OpenStreetMap Nominatim para obtener coordenadas exactas y dirección del cliente en ruta.
5. `gestionar_perfil_y_garage_ia(accion, datos)`:
   - Lee `window.ProfileModule.obtenerGarageUsuario()` y `obtenerDireccionesUsuario(alias)`, o inserta un vehículo nuevo en `garage_vehiculos` y una dirección nueva en `direcciones_clientes` por comando de voz/texto del usuario.
6. `buscar_servicios_ecosistema(tipo_servicio, requiere_servicio_movil, solo_abiertos_24h, lat_cliente, lng_cliente)`:
   - Consulta `establecimientos_servicio` filtrando por `'taller_mecanico'`, `'electrico_automotriz'`, `'vulcanizadora'` o `'grua'`, ordenando por distancia en km y `calificacion_promedio` (1 a 5 estrellas).
7. `cotizar_servicio_grua_o_mecanico(tipo, establecimiento_id, origen_gps, destino_tipo, destino_id)`:
   - Calcula el costo exacto de despacho de Mecánico/Vulcanizadora Móvil al GPS del cliente (`tarifa_base_servicio + distancia_km * costo_por_km`) o traslado en Grúa desde el GPS actual hacia un Taller Mecánico o hacia la dirección de "Casa" del cliente (`Banderazo tarifa_base_servicio + distancia_km * costo_por_km`).
8. `armar_pedido_multidestino(grupos_envio, servicios_adicionales)`:
   - Construye en el carrito múltiples sub-órdenes independientes dentro de una misma compra (Sub-orden 1: Auxilio Vial GPS; Sub-orden 2: Envío directo a Taller/Casa; Sub-orden 3: Servicio de Grúa o Diagnóstico Mecánico Móvil).
9. `calcular_cotizacion_y_desglose(pedido_temporal)`:
   - Calcula precios unitarios, comparativa de ahorro entre refaccionarias, costo de envío por cada sub-orden según distancia Haversine, tarifa de servicio de plataforma (5%), IVA (16%) y Gran Total.
10. `ejecutar_cobro_y_despacho(orden_id, confirmacion_usuario)`:
    - Ejecuta el checkout autorizado con tarjeta, inserta en `pedidos`, `sub_ordenes_envio` y `pedido_items`, descuenta stock atómicamente con `reducir_stock_producto()` y genera folios de rastreo.
11. `controlar_interfaz_catalogo(busqueda, vehiculo, precio_max, categoria_id, filtro_orden)`:
    - Manipula en tiempo real los inputs del DOM en `index.html`, filtra las tarjetas de productos en pantalla y hace scroll suave hacia `#catalogo`.
12. `abrir_modal_interfaz(nombre_modal, tab_opcional)`:
    - Abre automáticamente en pantalla los modales de `'carrito'`, `'mi_cuenta'` (pestañas `'pedidos'`, `'garage'`, `'ubicaciones'`), `'mapa_ecosistema'` o `'erp_admin'`.
13. `entrada_por_voz_manos_sucias()`:
    - Activa reconocimiento de voz en español (`webkitSpeechRecognition`) para que mecánicos con las manos ocupadas o conductores en emergencia hablen directamente con el Agente.
14. `reconocimiento_visual_pieza_o_vin(imagen_base64)`:
    - Permite subir al chat una foto de la pieza dañada o de la Tarjeta de Circulación (NIV/VIN) para identificar el modelo y buscar la refacción compatible.

### 2.3. Tarjeta Interactiva de Pre-Orden (Human-in-the-Loop UI):
Antes de realizar cualquier cobro, el Agente renderiza dentro del chat una tarjeta estructurada con:
- Lista de refacciones aprobadas indicando la refaccionaria seleccionada y el motivo (ej. *"Elegida en Autopartes Oriente por ser $140 más barata incluyendo envío"*).
- Lista de refacciones descartadas por superar la regla de precio del usuario, con botón para aceptar alternativa.
- Desglose de rutas: Ruta 1 (Coordenadas GPS / Auxilio Vial), Ruta 2 (Dirección de Taller / Casa), y Servicio de Grúa o Mecánico Móvil (con kilometraje y tarifa desglosada).
- Desglose financiero total: Subtotal Piezas + Subtotal Envíos/Grúa + IVA (16%) = **GRAN TOTAL**.
- Botones interactivos: `[✅ Autorizar Compra y Envíos]` y `[✏️ Modificar Pedido]`.

---

## SECCIÓN 3: MOTOR LOGÍSTICO ESTILO UBER/RAPPI (PIEZA + ENVÍO)

Diseño de la Fase 4 (spec `fase4-logistica-ecosistema-ui-v2`: motor y catálogo en la Misión 3, carrito multi-destino en la Misión 4). Toda la lógica de cálculo se concentra en `logistics-core.js`, un módulo puro (sin DOM, sin Supabase y sin imports) cubierto por pruebas `node:test`; `logistics-ecosystem.js` lo reexporta completo en `window.LogisticsModule`. El avance de implementación se registra en el estado de la Fase 4 al final de este documento.

### 3.1. Distancia Haversine y Km Facturable:
- `calcularDistanciaKm(lat1, lng1, lat2, lng2)` mide la distancia en línea recta con la fórmula de Haversine y radio terrestre de 6371 km:
  * `a = sin²(Δlat / 2) + cos(lat1) · cos(lat2) · sin²(Δlng / 2)` y `d = 2 · 6371 · atan2(√a, √(1 − a))`, con ángulos en radianes.
  * Lanza `RangeError` si una coordenada no es un número finito, si la latitud sale de [−90, 90] o si la longitud sale de [−180, 180].
- **Km facturable:** la distancia redondeada a 1 decimal (`Math.round(km * 10) / 10`). Es la que se cobra y la que se muestra, así el desglose se puede verificar a mano.
- Todo importe se calcula en centavos enteros y se presenta en MXN con 2 decimales (por ejemplo `$1,234.50`).
- La distancia es en línea recta: el mapa avisa que la ruta real por calles puede ser mayor.

### 3.2. Origen del Cliente (Prioridad GPS → Dirección → Referencia):
`obtenerCoordenadasCliente()` resuelve desde dónde se calculan las distancias, en este orden:
1. **GPS del navegador:** `navigator.geolocation.getCurrentPosition()` con alta precisión y 10 s de espera. Una posición de menos de 5 minutos se reutiliza sin pedir otra.
2. **Dirección activa:** la dirección de `direcciones_clientes` que el usuario eligió en `#selector-origen` (se recuerda entre recargas en `localStorage`, clave `autotech_origen_v1`) o, si no eligió ninguna, la más reciente con coordenadas válidas.
3. **Referencia:** latitud 25.6714, longitud −100.3090 (Monterrey Centro).

Reglas del origen:
- Mientras el permiso no esté concedido, el GPS solo se pide tras una acción explícita: el botón "📍 Usar mi GPS", la estrategia `rapida`, una acción del Panel de Auxilio Vial o un destino `gps` en el carrito.
- Si el usuario niega el permiso, un aviso indica la ubicación de respaldo y cómo reactivarlo en la configuración del sitio del navegador. Si el GPS no está disponible o no responde en 10 s, se pasa a la siguiente fuente y se informa el motivo.
- El catálogo muestra la fuente vigente: "📍 GPS", el alias de la dirección o "Monterrey Centro (referencia)".

### 3.3. Modalidades de Entrega y Tarifas:
Fórmula general: `costo = max(mínimo, base + tarifa_km × max(0, km_facturable − km_incluidos))`, redondeado a centavos.

| Modalidad | Base | Por km | Km incluidos | Mínimo | Costo (MXN) | ETA |
|---|---|---|---|---|---|---|
| `auxilio_vial_express` | $150 | $15 | 0 | $200 | `max(200, 150 + 15 × km)` | 20–35 min |
| `envio_directo` | $80 | $8 | 5 | — | `80 + 8 × max(0, km − 5)` | no se publica |
| `recoger_tienda` | $0 | — | — | — | `0` | — |

- El mínimo de $200 del Auxilio Vial Express rige hasta 3.3 km facturables; el Envío Directo incluye los primeros 5 km en sus $80.
- Solo `auxilio_vial_express` tiene ETA; `envio_directo` no muestra tiempo para no publicar cifras sin respaldo.
- Una modalidad desconocida o una distancia negativa o no finita lanza `RangeError`.
- Los servicios (grúa, diagnóstico y desponchado móvil) se cotizan aparte con `tarifa_base_servicio + km_facturable × costo_por_km` (Sección 5).

### 3.4. Enrutamiento en Cascada por `numero_parte`:
- **Clave de parte:** `numero_parte` sin espacios en los extremos y en mayúsculas; si está vacío, el `sku` normalizado igual. En vivo, la misma pieza en dos sucursales comparte `numero_parte`, pero su `sku` lleva sufijo por sucursal (`BAL-001-CER` / `BAL-001-CER-N`, `BAT-LTH-500` / `BAT-LTH-500-O`, `BUJ-NGK-7092` / `BUJ-NGK-7092-O`); por eso la cascada agrupa por `numero_parte` y no por `sku`.
- Cada fila de `productos` se cruza con su sucursal por `refaccionaria_id`. Se descartan las filas inactivas y las de sucursales que no estén en la lista de refaccionarias activas.
- **Stock efectivo:** `stock_actual` si es un número finito; si no, `stock`; si ninguno lo es, 0. **Precio efectivo:** `precio_venta_publico` si es finito y mayor que 0; si no, `precio`; si ninguno lo es, 0.
- Solo compiten las filas con stock efectivo mayor que 0. Si la sucursal más cercana no tiene la pieza, la elección pasa a la siguiente sucursal con stock y la tarjeta lo indica: "Sin stock en {sucursal más cercana}; surtimos desde {sucursal elegida}".
- El catálogo muestra exactamente una oferta por clave de parte. Si ninguna sucursal tiene stock, muestra la oferta de la sucursal más cercana como "Agotado", después de todas las ofertas con stock.
- **Modo degradado:** si la lista de sucursales está vacía o no carga, por cada clave de parte se muestra la fila con stock de menor precio, sin distancia y con el texto "Envío se calcula en el carrito".
- **Filtro por sucursal:** "Ver sus piezas" limita el catálogo a una sucursal y muestra un chip removible con su nombre.
- Al cambiar la estrategia, el origen o cualquier filtro, las ofertas se recalculan en memoria dentro de `ejecutarFiltros()`, sin nuevas consultas a Supabase y conservando los filtros de categoría, vehículo, precio y texto.

### 3.5. Selector de Optimización del Catálogo (`#filtro-optimizacion`, 3 Estrategias):
| Estrategia | Opción en pantalla | Sucursal elegida por pieza | Orden y desempate | La tarjeta muestra |
|---|---|---|---|---|
| `barato` | "💰 Más Barato Total (Pieza + Envío)" | menor precio + `envio_directo` hasta el origen | total → km → id de producto | "🏪 {sucursal} · {km} km · Envío est. {$}" |
| `rapida` | "⚡ Llegada Más Rápida (Refaccionaria más cercana)" | la más cercana con stock | km → total → id de producto | "⚡ {km} km · Llega en 20–35 min · {$}" con el costo `auxilio_vial_express` |
| `recoger` | "🏪 Recoger en Mostrador ($0 Envío)" | menor precio; en empate, la más cercana | precio → km → id de producto | "🏪 Recoger en {sucursal} · {km} km · $0 envío" |

- El desempate final por id de producto hace que el orden sea determinista.
- Elegir `rapida` cuenta como acción explícita y pide el GPS.

### 3.6. Ejemplo de Referencia (Datos en Vivo, Origen Monterrey Centro):
Distancias Haversine desde 25.6714, −100.3090: Sucursal 1 "AutoTech Central Monterrey" 0.0 km; Sucursal 2 "Refaccionaria Express del Norte" 8.6 km; Sucursal 3 "Mayorista de Autopartes Oriente" 12.6 km. A esas distancias el Envío Directo cuesta $80.00, $108.80 y $140.80, y el Auxilio Vial Express $200.00, $279.00 y $339.00.

| Clave de parte | Filas (sucursal: precio / stock) | `barato` (precio + envío directo) | `rapida` | `recoger` |
|---|---|---|---|---|
| BAL-001-CER | S1: $720 / 25 · S2: $680 / 15 | S2: $680 + $108.80 = **$788.80** (S1: $800.00) | S1, 0.0 km, express $200.00 | S2, $680, 8.6 km |
| BAT-LTH-500 | S1: $2,350 / 18 · S3: $2,190 / 10 | S3: $2,190 + $140.80 = **$2,330.80** (S1: $2,430.00) | S1, 0.0 km | S3, $2,190, 12.6 km |
| BUJ-NGK-7092 | S1: $450 / 40 · S3: $410 / 30 | S1: $450 + $80.00 = **$530.00** (S3: $550.80) | S1, 0.0 km | S3, $410, 12.6 km |

- **Cascada:** si la Sucursal 1 se queda sin stock de BAL-001-CER, `rapida` elige la Sucursal 2 (8.6 km, express $279.00) y la tarjeta indica "Sin stock en AutoTech Central Monterrey; surtimos desde Refaccionaria Express del Norte".
- **La pieza más barata no siempre gana:** en BUJ-NGK-7092 la Sucursal 3 cobra $40 menos por la pieza, pero su envío cuesta $60.80 más, así que `barato` elige la Sucursal 1.
- Los datos provienen del descubrimiento de esquema (GET de solo lectura) y cambian con el inventario.

### 3.7. Carrito Multi-Destino con Sub-Órdenes:
- **Destino por producto:** cada producto del carrito tiene un selector con etiqueta accesible: "📍 Mi GPS (Auxilio Vial Express)", cada ubicación guardada (🏠, o 🔧 si su alias contiene "taller" o "mecánico"), "🏭 {taller seleccionado}" cuando exista y "🏪 Recoger en Mostrador $0". Las ubicaciones sin coordenadas válidas aparecen deshabilitadas con el motivo.
- **Destino predeterminado al agregar:** `recoger_tienda` si la estrategia es `recoger` o el usuario eligió "Recoger aquí"; `gps` si la estrategia es `rapida`; la dirección activa en los demás casos, y `gps` si no hay dirección activa.
- **Sub-orden:** una por cada par (destino, sucursal de origen), con la modalidad del destino: `gps` → `auxilio_vial_express`; `direccion_guardada` o `taller` → `envio_directo`; `recoger_tienda` → `recoger_tienda`. El costo usa la distancia de la sucursal al destino, así que agregar otra pieza al mismo par no cambia el envío.
- **Servicios adicionales** (grúa, diagnóstico móvil y desponchado móvil): cada uno es una sub-orden propia con `costo_envio = 0` más una partida con el precio del servicio (Sección 5).
- **Resumen del pedido:** cada sub-orden (origen → destino, km facturable, modalidad y costo), cada servicio con su desglose, subtotal de refacciones, subtotal de envíos, subtotal de servicios, IVA 16% sobre la suma de los tres (los precios de la BD se tratan como precios antes de IVA) y Gran Total.
- **Bloqueo por GPS:** una sub-orden con destino `gps` sin posición GPS real se marca y bloquea el pago hasta obtener el GPS o cambiar el destino.
- **Persistencia:** destinos y servicios se guardan en `localStorage` (`autotech_cart_v1` y `autotech_cart_servicios_v1`) con la caducidad existente de 7 días; los productos de carritos guardados antes de esta fase reciben el destino predeterminado.
- **API:** `window.CartModule.asignarDestinoATodos`, `cambiarDestinoItem`, `agregarServicio` y `quitarServicio`.
- **Opciones de entrega del checkout:** `selectDeliveryMethod('tienda')` significa "Recoger todo en mostrador" (todos los destinos a `recoger_tienda`) y `selectDeliveryMethod('domicilio')`, "Según destino de cada producto".
- **Confirmación del pedido:** revalida el stock (comportamiento existente) y relee de Supabase precios y tarifas; si algo cambió, actualiza el carrito y detiene el pago hasta una nueva confirmación. Con todo vigente inserta en secuencia `pedidos` → `sub_ordenes_envio` (una por sub-orden y por servicio) → `pedido_items` (una por producto y por servicio), con `metodo_entrega` `multi_destino`, `tienda` o `solo_servicios`. Si la migración de la Fase 4 no está aplicada, reintenta con un payload compatible (PGRST204 o 42703: sin las columnas nuevas; 23514: valores heredados), y si falla una inserción posterior al pedido, borra el pedido (en cascada) e informa el error. El checkout no descuenta inventario: solo lo revalida.
- **Modo Mecánico ("🔧 Presupuesto para mi Cliente"):** arma una cotización formal (refacciones, envíos, servicios, mano de obra, una línea de IVA 16% que nombra los conceptos gravados y el total en MXN) para copiar a WhatsApp o imprimir. La mano de obra solo vive en esa cotización: no entra al pedido de AutoTech.

---

## SECCIÓN 4: MAPA EN VIVO DEL ECOSISTEMA (REFACCIONARIAS, TALLERES, VULCANIZADORAS Y GRÚAS)

Diseño de la Fase 4 (Misión 4, tareas 4.5 y 4.6 del spec). El modal `#ecosystem-map-modal`, titulado "🗺️ Mapa en Vivo: Refaccionarias, Talleres, Vulcanizadoras y Grúas", se abre desde el Navbar ("🗺️ Mapa en Vivo") y desde el Panel de Auxilio Vial (Sección 5).

### 4.1. Tecnología y Carga del Mapa:
- **Leaflet 1.9.4** desde unpkg con los hashes SRI oficiales (CSS `sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=`, JS `sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=`), `crossorigin` y el script con `defer`.
- **Teselas CartoDB Dark Matter:** `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png` (subdominios `abcd`, zoom máximo 20) con la atribución "© OpenStreetMap contributors © CARTO".
- **Carga perezosa:** la instancia de Leaflet se crea al abrir el modal por primera vez y llama a `invalidateSize()` cuando el modal ya es visible; las aperturas siguientes reutilizan la instancia y vuelven a llamar a `invalidateSize()`.
- **Sin Leaflet:** el área del mapa muestra "No se pudo cargar el mapa. Usa el directorio de abajo." y el Directorio sigue completo.
- **Datos:** `refaccionarias` activas y `establecimientos_servicio` visibles (`activo = true` y `verificado` distinto de `false`), con caché de 5 minutos y una sola petición compartida entre llamadas simultáneas.
- **Marcadores:** uno personalizado por giro (🟠 refaccionaria, 🔵 taller, 🟢 vulcanizadora, 🟣 grúa) y uno del origen del cliente; los popups llevan el texto de la BD escapado.
- **Accesibilidad:** los diálogos nuevos (`#ecosystem-map-modal`, `#resenas-modal` y `#registro-negocio-modal`) llevan `role="dialog"`, `aria-modal="true"` y `aria-labelledby`, enfocan su primer control, mantienen el ciclo de Tab dentro, cierran con Escape y devuelven el foco al botón que los abrió.

### 4.2. Licencia de las Teselas CARTO (Validar Antes de Producción):
- Según [carto.com/basemaps](https://carto.com/basemaps), las teselas de CARTO son gratuitas con API key hasta ~1 M de solicitudes al mes en uso comercial (5 M en uso no comercial); por encima de esa cuota hay planes comerciales desde ~USD 500 al mes.
- La atribución "© OpenStreetMap contributors © CARTO" debe quedar visible en el mapa.
- La API key se agrega con `?key=` a la URL de teselas; la URL de este diseño todavía no la incluye.
- Hay que validar cuota, términos y API key antes de producción. (Contenido de la fuente parafraseado por restricciones de licencia.)

### 4.3. Los 4 Giros: Insignias y Botones:
1. **🟠 Refaccionaria** (`refaccionarias` activas): horario cuando existe, distancia en km facturable y ⭐ promedio con el total de reseñas. Botones "Ver sus piezas" (filtra el catálogo por esa sucursal) y "Recoger aquí $0" (aplica la estrategia `recoger`, el filtro de la sucursal y el destino predeterminado de recoger).
2. **🔵 Taller** (`taller_mecanico` o `electrico_automotriz`): especialidades, horario, "🔥 Abierto 24 Horas" cuando aplica, "🚐 Servicio Móvil: Va hasta donde se te quedó el carro" o "🏭 Llevar al Taller" y tarifa base de diagnóstico. Si `recibe_piezas_autotech = true`, ofrece "📦 Enviar mis refacciones a este Taller" (lo fija como taller seleccionado y destino de todos los productos del carrito) y "🛻 Grúa + refacciones a este taller" (Camino 2).
3. **🟢 Vulcanizadora** (`vulcanizadora`): "🚐 Desponchado Móvil a tu GPS" o "🏭 En Local", atención 24/7 cuando aplica y distancia. El botón de solicitud agrega el servicio móvil al carrito si es móvil, o abre la llamada telefónica si es en local.
4. **🟣 Grúa** (`grua`): tipo (plataforma o arrastre), atención 24/7, "Banderazo base $" con "$/km". Botones para trazar en el mapa la ruta en línea recta (con el aviso de que la ruta real por calles puede ser mayor), "🏠 Llevar a casa" (Camino 3) y "🔧 Llevar al taller" (Camino 2).

- Todas las tarjetas y popups llevan "💬 Reseñas". Los enlaces `tel:` se arman solo con los dígitos del teléfono.
- Columnas que alimentan las insignias: `servicio_a_domicilio_auxilio` (servicio móvil), `abierto_24h`, `horario_atencion`, `recibe_piezas_autotech`, `tarifa_base_servicio` y `costo_por_km`.

### 4.4. Filtros, Píldoras y Directorio Accesible:
- Filtros por giro (todos, refaccionaria, taller, vulcanizadora y grúa) y las píldoras "🔥 Solo Abiertos 24 Horas" y "🚐 Solo Servicio Móvil (Van a donde estás)", combinables y con `aria-pressed`. Las refaccionarias nunca cuentan como servicio móvil.
- El Directorio (`#ecosystem-directory`, `role="list"`) es la alternativa accesible al mapa: lista las mismas ubicaciones con su distancia en km facturable desde el origen del cliente y su ⭐ promedio con el total de reseñas.
- Al cambiar los filtros, Directorio y marcadores muestran exactamente las ubicaciones que cumplen todos los filtros activos, con transición animada, y el número de resultados se anuncia en una región `aria-live`.
- Solo aparecen sucursales activas y establecimientos visibles.

### 4.5. Reseñas 1–5 ⭐ con Recálculo por Trigger y Base Histórica:
- `#resenas-modal` muestra hasta 20 reseñas de la ubicación, de la más reciente a la más antigua, con autor, estrellas, comentario, servicio utilizado y fecha.
- Solo un usuario con sesión publica; sin sesión, el formulario se sustituye por un aviso con acceso a iniciar sesión.
- La calificación es un grupo de 5 radios (1 a 5 estrellas) operable con teclado. El envío se rechaza si las estrellas no son un entero de 1 a 5, si el comentario supera 500 caracteres o si el servicio utilizado supera 120.
- La app solo hace un INSERT en `resenas_ecosistema` (sin `.select()` y sin UPDATE de `calificacion_promedio` ni de `total_resenas`).
- **Promedio en pantalla (optimista):** `promedio' = (promedio × total + estrellas) / (total + 1)` redondeado a 2 decimales y `total' = total + 1`, en el modal, el Directorio y el marcador. A los 1.5 s se releen los valores persistidos y se adoptan si difieren.
- **Recálculo en la BD (migración de la Fase 4):** los promedios sembrados (por ejemplo 4.95 con 42 reseñas) no salen de las 3 reseñas reales, y un recálculo puro los colapsaría. Por eso la migración agrega `resenas_base_total` y `resenas_base_suma` a `refaccionarias` y `establecimientos_servicio`, y el trigger `trg_resenas_recalcular` (tras cada INSERT, UPDATE o DELETE) llama a `actualizar_calificacion_destino()`:
  * Base, calculada una sola vez: `resenas_base_total = max(total sembrado − reseñas reales, 0)` y `resenas_base_suma = max(promedio sembrado × total sembrado − suma real de estrellas, 0)`, o 0 si la base de reseñas es 0.
  * Recálculo: `total_resenas = resenas_base_total + n` y `calificacion_promedio = ROUND((resenas_base_suma + suma de estrellas) / (resenas_base_total + n), 2)`, o 0 si no hay reseñas; `n` y la suma salen de las reseñas reales de la ubicación.
  * Ejemplo: valores sembrados de 4.95 con 42 reseñas que ya incluyen 1 reseña real de 5 ⭐ dan una base de 41 reseñas y suma 202.90; una reseña nueva de 5 ⭐ deja 43 reseñas y promedio 4.95, igual en pantalla y en el trigger.
- **Reglas de BD de la migración:** CHECK de `estrellas` entre 1 y 5, CHECK de destino único (exactamente uno de `refaccionaria_id` y `establecimiento_id`), lectura pública e INSERT solo para `authenticated` con `user_id = auth.uid()`.
- **Mientras la migración no esté aplicada:** si la BD rechaza el INSERT por permisos (42501 o HTTP 401/403), el modal indica que las reseñas se habilitan al aplicar la migración; si el promedio persistido no cambia, se conserva el optimista durante la sesión y se registra una advertencia en consola.

### 4.6. Registro de Negocios Pendiente de Verificación:
- `#registro-negocio-modal` registra en `establecimientos_servicio` talleres mecánicos, eléctricos automotrices, vulcanizadoras y grúas. Sin sesión muestra un aviso con acceso a iniciar sesión y mantiene deshabilitado el envío.
- La ubicación del negocio se fija con el GPS del navegador o con un punto del mapa (con la alternativa de teclado "Usar el centro del mapa").
- Validación por campo, con el error junto a cada campo afectado: nombre (1 a 120 caracteres), tipo, dirección (1 a 250), teléfono de 10 dígitos (sin contar espacios, guiones ni paréntesis), ubicación válida, tarifa base y costo por km numéricos y ≥ 0, especialidades (hasta 300) y horario (hasta 120).
- El alta queda pendiente de verificación: `verificado = false` (si la columna aún no existe, `activo = false`), `propietario_id` del usuario, calificación 0 y 0 reseñas. El INSERT va sin `.select()`, porque `RETURNING` exige pasar la política de lectura y un negocio pendiente puede no pasarla.
- Al guardar, el usuario ve que su negocio aparecerá en el mapa cuando el equipo de AutoTech lo verifique. Si la BD rechaza la inserción por permisos, se indica que el registro se habilita al aplicar la migración.
- **Reglas de BD de la migración:** columna `verificado` (`true` en las filas existentes y `false` por defecto en las nuevas); lectura de `(activo AND verificado) OR propietario_id = auth.uid()`; INSERT solo para `authenticated` con `propietario_id = auth.uid()`, `verificado = false` y sin calificación previa.
- El proceso con el que el equipo de AutoTech marca `verificado = true` (pantalla o procedimiento) no forma parte de la Fase 4: propuesta por validar.

---

## SECCIÓN 5: LOS 3 CAMINOS DEL CONDUCTOR VARADO (PANEL DE AUXILIO VIAL)

Diseño de la Fase 4 (Misión 4, tarea 4.7 del spec). El panel vive en la sección `#auxilio-vial`, entre el Hero y el panel de administración, y se abre desde el Navbar, desde el mapa del ecosistema y desde el carrito. Las tarjetas de grúas y talleres del Directorio también llevan directo a los Caminos 2 y 3.

### 5.1. Reglas Comunes de los 3 Caminos:
- **Ubicación del vehículo:** el panel pide el GPS. Si no hay GPS, ofrece "Usar mi dirección guardada" o "Elegir en el mapa", lo indica en la cotización y bloquea la contratación con la ubicación de referencia (Monterrey Centro), porque un servicio no se despacha a un punto que no es el del vehículo.
- **Cotización:** `total = tarifa_base_servicio + km_facturable × costo_por_km`, con desglose de banderazo, km facturable, tarifa por km, costo por distancia y total. Cada proveedor registra sus tarifas en `establecimientos_servicio`.
- **Orden:** proveedores por total ascendente y, en empate, por distancia.
- **"🗺️ Ver ruta":** abre el mapa y traza una polilínea recta del origen al destino, con el aviso de que es una aproximación.

### 5.2. Camino 1: "🩺 No sé qué falla tiene mi carro - Diagnóstico Mecánico Móvil":
- Para el conductor que no sabe qué pieza necesita.
- Lista los talleres mecánicos y eléctricos con servicio móvil (`servicio_a_domicilio_auxilio = true`), cotizados con la distancia del taller al vehículo.
- El elegido se agrega al carrito como servicio adicional de diagnóstico con escáner (`diagnostico_movil`), con destino la ubicación del vehículo.

### 5.3. Camino 2: "🛻 Paquete Completo: Grúa al Taller + Refacción al Taller":
- El usuario elige un taller del mapa o de la lista; se ofrecen, por distancia, los que reciben piezas (`recibe_piezas_autotech = true`).
- El taller queda como taller seleccionado y destino de todos los productos del carrito (`window.CartModule.asignarDestinoATodos({ tipo: 'taller', establecimientoId })`); cada sub-orden de refacciones viaja con `envio_directo` desde su sucursal hasta el taller.
- En la misma orden se agrega la grúa del vehículo a ese taller: las grúas se cotizan con la distancia vehículo → taller y el servicio `grua` lleva destino `taller`.

### 5.4. Camino 3: "🏠 Presupuesto Limitado: Solo Grúa a mi Casa":
- Origen: el GPS del vehículo. Destino predeterminado: la dirección guardada cuyo alias contiene "casa" (sin distinguir mayúsculas); también se puede elegir cualquier dirección guardada con coordenadas o un punto del mapa.
- Distancia Haversine vehículo → destino y desglose por grúa: "Banderazo $X + Y km × $Z = $T".
- Al contratar, la grúa se agrega y se abre un checkout solo con la grúa, sin piezas (`window.CartModule.abrirCheckoutSoloServicios()`).

### 5.5. Ejemplo de Cotizaciones (Datos en Vivo, Desde Monterrey Centro):
Con la distancia Haversine de cada proveedor a 25.6714, −100.3090:

| Proveedor | Servicio | Banderazo | Km facturable | Por km | Total |
|---|---|---|---|---|---|
| Grúas Económicas del Norte | Grúa | $380 | 4.2 | $20 | **$464.00** |
| Titán 24/7 | Grúa | $450 | 10.5 | $22 | **$681.00** |
| Taller y Auxilio Mecánico "El Maestro" | Diagnóstico móvil | $200 | 10.0 | $12 | **$320.00** |

- Por la regla de orden, Grúas Económicas del Norte ($464.00) aparece antes que Titán 24/7 ($681.00).
- En los Caminos 2 y 3 el km de la grúa es el del traslado (vehículo → taller o vehículo → destino), así que el total cambia con cada ruta. Como la contratación con la ubicación de referencia está bloqueada, el ejemplo solo ilustra la fórmula.

### 5.6. Flujo Hacia el Checkout:
1. El servicio elegido entra al carrito como servicio adicional (se guarda en `autotech_cart_servicios_v1`) con proveedor, origen, destino, km facturable, tarifas y total. El desponchado móvil que se pide desde el Directorio sigue el mismo flujo.
2. El resumen lo muestra como una sub-orden propia (`costo_envio = 0`) con su desglose, y el IVA 16% se calcula sobre refacciones + envíos + servicios.
3. Caminos 1 y 2: el servicio se paga junto con las refacciones del carrito. Camino 3: checkout solo de servicios (`metodo_entrega = 'solo_servicios'`), que deja en el carrito los productos no incluidos.
4. `confirmCheckout()` relee las tarifas del proveedor y recotiza con el mismo km; si cambiaron, actualiza el carrito y detiene el pago hasta una nueva confirmación.
5. Cada servicio se guarda como una fila de `sub_ordenes_envio` con `modalidad_entrega` `servicio_grua`, `servicio_diagnostico_movil` o `servicio_vulcanizadora_movil` (con la migración, además `tipo_suborden = 'servicio'` y el `establecimiento_id` del proveedor) y una fila de `pedido_items` con `producto_id = null`, un nombre como "Servicio de grúa — {proveedor} ({km} km)", `sku` `SRV-{TIPO}-{id}`, cantidad 1 y precio igual al total. Si un CHECK heredado rechaza la modalidad, se reintenta con `envio_directo` y el valor real se antepone en `destino_texto`.
6. Si una inserción posterior al pedido falla, el pedido se borra en cascada y se informa el error.

---

## SECCIÓN 6: MODELO DE DATOS: LAS 20 TABLAS, RLS, TRIGGERS Y FUNCIONES

- **Fuentes:** 18 tablas definidas en `supabase_schema.sql` y 2 que existen en vivo pero no están en el SQL del repositorio (`establecimientos_servicio` y `resenas_ecosistema`), confirmadas con GET de solo lectura usando la anon key. Los tipos de las tablas descubiertas se infieren de los valores JSON, porque el endpoint OpenAPI exige `service_role` y no se consultó.
- **Extensiones:** `uuid-ossp` y `pg_trgm`.
- **Advertencia:** `supabase_schema.sql` empieza con `DROP VIEW … CASCADE` y `DROP TABLE … CASCADE` de sus 18 tablas. Volver a ejecutarlo borra los datos en vivo, deja solo la semilla (1 sucursal y 10 productos) y recrea `refaccionarias` sin sus 4 columnas en vivo. Los cambios de la Fase 4 van en una migración incremental aparte (6.4).

### 6.1. Resumen de las 20 Tablas:
| # | Tabla | Columnas clave | RLS actual | Fase 4 |
|---|---|---|---|---|
| 1 | `categorias` | id, nombre (UNIQUE), icono; semilla de 5 categorías | SELECT público (`anon`, `authenticated`) | — |
| 2 | `profiles` | id → `auth.users`, email (UNIQUE), full_name, rol (CHECK `cliente` / `empleado` / `admin_refaccionaria` / `superadmin`), telefono | SELECT, INSERT y UPDATE del propio perfil (`auth.uid() = id`) | propuesta por validar: `taller_afiliado` en el CHECK |
| 3 | `refaccionarias` | propietario_id, nombre_comercial, razon_social, rfc (UNIQUE), direccion_base, latitud, longitud, telefono, activa; en vivo además horario_atencion, abierto_24h, calificacion_promedio, total_resenas | SELECT público de activas; INSERT de cualquier `authenticated`; UPDATE del propietario o de filas sin propietario | base histórica de reseñas; propuesta por validar: política UPDATE |
| 4 | `productos` | refaccionaria_id, sku, numero_parte, nombre, marca_pieza, categoria_id, marca_vehiculo, modelo_vehiculo, anos_compatible / modelo_ano (TEXT), precio / precio_venta_publico, stock / stock_actual (CHECK ≥ 0), stock_minimo, imagen_url, activo; UNIQUE(sku, refaccionaria_id) | SELECT público de activos; INSERT, UPDATE y DELETE de cualquier `authenticated` | sincronización de pares en UPDATE |
| 5 | `productos_costos` | producto_id (PK → productos), precio_compra_mayorista, proveedor, fecha_compra | SELECT y ALL de cualquier `authenticated` | — |
| 6 | `lotes_importacion_excel` | refaccionaria_id, nombre_archivo, usuario_id, piezas_nuevas, piezas_actualizadas, inversion_total | ALL de `authenticated` | — |
| 7 | `movimientos_inventario` | producto_id, tipo_movimiento (CHECK `entrada_compra` / `entrada_ajuste` / `salida_venta` / `salida_ajuste`), cantidad, precio_unitario, lote_id, pedido_id (sin FK), usuario_id | ALL de `authenticated` | — |
| 8 | `direcciones_clientes` | user_id, alias, direccion_completa, latitud, longitud, codigo_postal, notas | ALL sobre las propias (`user_id = auth.uid()`) | — |
| 9 | `garage_vehiculos` | user_id, apodo, marca, modelo, ano (TEXT), placas | ALL sobre los propios | — |
| 10 | `historial_busquedas` | user_id, termino_busqueda, filtros_aplicados (JSONB), resultados_encontrados | ALL sobre el propio | — |
| 11 | `productos_vistos` | user_id, producto_id, visto_en; UNIQUE(user_id, producto_id) | ALL sobre los propios | — |
| 12 | `carritos` | user_id (UNIQUE) | ALL sobre el propio | — |
| 13 | `carrito_items` | carrito_id, producto_id, cantidad (CHECK > 0), destino_tipo (CHECK `gps` / `direccion_guardada` / `recoger_tienda`), modalidad_entrega (CHECK de las 3 modalidades), destino_gps_lat/lng, regla_precio_max | ALL vía carrito propio; sin uso, porque el carrito vive en `localStorage` | propuesta por validar: corregir el default de `destino_tipo` |
| 14 | `pedidos` | user_id, subtotal_productos, subtotal_envios, impuestos, total, estado, metodo_pago, stripe_payment_intent_id (UNIQUE), items (JSONB), metodo_entrega, direccion, notas_cliente | ALL sobre los propios (incluye el DELETE que usa la compensación del checkout) | `subtotal_servicios` |
| 15 | `sub_ordenes_envio` | pedido_id (CASCADE), destino_tipo, destino_direccion_id, destino_gps_lat/lng, destino_texto, modalidad_entrega, costo_envio, distancia_km, estado, tracking_url, repartidor_id | ALL vía pedido propio | `tipo_suborden`, `refaccionaria_id`, `establecimiento_id`, `origen_lat`, `origen_lng` |
| 16 | `pedido_items` | pedido_id (CASCADE), sub_orden_id, producto_id, nombre_producto, sku, cantidad, precio_unitario, subtotal | ALL vía pedido propio | `tipo_item`, `establecimiento_id` |
| 17 | `conversaciones_agente_ia` | user_id, comando_usuario, respuesta_agente, cotizacion_generada (JSONB), pedido_temporal_id, estado_autorizacion, pedido_id | ALL sobre las propias | — |
| 18 | `mensajes_chat` | user_id, remitente, mensaje | ALL de `anon` y `authenticated` sin restricción | propuesta por validar: restringir |
| 19 | `establecimientos_servicio` (solo en vivo) | tipo, nombre, especialidades, direccion, latitud, longitud, telefono, horario_atencion, abierto_24h, servicio_a_domicilio_auxilio, recibe_piezas_autotech, tarifa_base_servicio, costo_por_km, calificacion_promedio, total_resenas, activo, propietario_id | lectura anónima confirmada; el resto se desconoce | `verificado`, base histórica, RLS de SELECT e INSERT |
| 20 | `resenas_ecosistema` (solo en vivo) | user_id, autor_nombre, destino_tipo, refaccionaria_id, establecimiento_id, estrellas, comentario, servicio_utilizado, created_at | lectura anónima confirmada; el resto se desconoce | CHECKs, índices, RLS y trigger de recálculo |

La columna "RLS actual" de las tablas 1 a 18 refleja `supabase_schema.sql`; las políticas en vivo no se pueden consultar con la anon key, y la migración trae consultas de diagnóstico para revisarlas.

### 6.2. Columnas y Datos en Vivo que No Están en el SQL del Repositorio:
- **`refaccionarias`:** `horario_atencion` (TEXT), `abierto_24h` (BOOLEAN), `calificacion_promedio` (NUMERIC(3,2)) y `total_resenas` (INTEGER), con tipos inferidos. Sucursales en vivo:
  * 1 AutoTech Central Monterrey: 25.6714, −100.309; Lun-Sáb 8–20; 4.80 ⭐ con 12 reseñas.
  * 2 Refaccionaria Express del Norte: 25.7485, −100.3015; 24 h; 4.90 ⭐ con 38 reseñas.
  * 3 Mayorista de Autopartes Oriente: 25.654, −100.185; Lun-Dom 7–22; 4.65 ⭐ con 24 reseñas.
- **`productos`:** 13 filas; 3 piezas existen en dos sucursales con el mismo `numero_parte` y `sku` con sufijo (`-N`, `-O`). Hoy `stock = stock_actual` y `precio = precio_venta_publico` en todas.
- **`establecimientos_servicio`** (7 filas: 2 `taller_mecanico`, 1 `electrico_automotriz`, 2 `vulcanizadora` y 2 `grua`): `id` BIGINT (PK probable), `propietario_id` UUID nulo (FK probable a `auth.users`), `tipo`, `nombre`, `especialidades`, `direccion`, `telefono` y `horario_atencion` (TEXT), `latitud` y `longitud` (DOUBLE PRECISION), `abierto_24h`, `servicio_a_domicilio_auxilio`, `recibe_piezas_autotech` y `activo` (BOOLEAN), `tarifa_base_servicio` y `costo_por_km` (NUMERIC(10,2)), `calificacion_promedio` (NUMERIC(3,2)), `total_resenas` (INTEGER) y `created_at` (TIMESTAMPTZ).
- **`resenas_ecosistema`** (3 filas sembradas, todas de 5 ⭐, ligadas a los establecimientos 1, 4 y 6): `id` BIGINT (PK), `user_id` UUID (nulo en las sembradas), `autor_nombre`, `destino_tipo` (`taller_mecanico`, `grua` o `vulcanizadora`, y `refaccionaria` para sucursales), `refaccionaria_id` y `establecimiento_id` (BIGINT nulos, FK probables), `estrellas` (INTEGER), `comentario`, `servicio_utilizado` y `created_at`.
- Los promedios y totales sembrados no salen de las 3 reseñas reales; de ahí la base histórica de la Sección 4.5.
- Columnas que agrega la migración y que todavía no existen (confirmado con el error 42703): `establecimientos_servicio.verificado`, `sub_ordenes_envio.refaccionaria_id`, `pedido_items.tipo_item` y `pedido_items.establecimiento_id`.

### 6.3. Triggers, Funciones, Vistas e Índices:
- **`sync_productos_columns()`** con el trigger `trg_sync_productos` (BEFORE INSERT OR UPDATE en `productos`):
  * Rellena `sku` ↔ `numero_parte` (si faltan ambos genera `SKU-<aleatorio>`), `precio` ↔ `precio_venta_publico`, `stock` ↔ `stock_actual` y `modelo_ano` ↔ `anos_compatible`; asigna `refaccionaria_id = 1` si falta y actualiza `updated_at`.
  * Limitación actual: solo rellena una columna cuando su pareja es nula o 0. En UPDATE no copia los cambios, y si se escribe `stock = 0` con `stock_actual > 0`, devuelve `stock` al valor de `stock_actual`.
  * La corrección del ERP (escribir ambas columnas de cada par) se registra en la tarea 1.1. La migración reemplaza la función para que en UPDATE copie la columna modificada a su pareja, y alinea una vez los valores existentes.
- **`reducir_stock_producto(p_producto_id, p_cantidad)`:** bloquea la fila (`FOR UPDATE`) y, si `stock_actual >= p_cantidad`, descuenta la cantidad de `stock_actual` y de `stock` y devuelve `TRUE`; si no, devuelve `FALSE`. El JS actual no la usa y el checkout de la Fase 4 solo revalida stock; la Sección 2 la prevé para `ejecutar_cobro_y_despacho` (Fase 5).
- **Vistas:** `vista_productos_marketplace` (productos activos con nombre y coordenadas de su refaccionaria) y `vista_dashboard_refaccionaria` (por refaccionaria activa: total de piezas, unidades en stock, inversión acumulada, valor comercial, margen de utilidad bruta y piezas con stock bajo).
- **Índices:** `idx_productos_categoria`, `idx_productos_marca_vehiculo`, `idx_productos_sku` e `idx_productos_nombre_trgm` (GIN con `pg_trgm`).
- **Nuevos en la migración (pendientes):** `actualizar_calificacion_destino(bigint, bigint)` (`SECURITY DEFINER`, `search_path = public`, sin EXECUTE para `PUBLIC`, `anon` ni `authenticated`), `trg_resenas_recalcular()` (AFTER INSERT OR UPDATE OR DELETE en `resenas_ecosistema`) e índices `idx_resenas_establecimiento` e `idx_resenas_refaccionaria` (destino y `created_at DESC`).

### 6.4. Migración `supabase_fase4_migration.sql` (Pendiente de Aplicar a Mano):
- **Entrega y aplicación:** el archivo es el entregable de la tarea 3.2 del spec y ninguna tarea lo ejecuta: el usuario lo revisa y lo aplica a mano en el SQL Editor de Supabase. Mientras se ejecuta el plan, la BD en vivo solo se consulta con GET.
- **Garantías:** idempotente (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`, `CREATE OR REPLACE`) y envuelto en `BEGIN; … COMMIT;`. Los CHECK se crean primero `NOT VALID` y después se validan con `VALIDATE CONSTRAINT`.
- **Orden del archivo:**
  1. Encabezado y consultas de diagnóstico comentadas (`pg_policies`, `pg_constraint` e `information_schema.columns` de las tablas tocadas).
  2. DDL descubierto, comentado: `CREATE TABLE` de `establecimientos_servicio` y `resenas_ecosistema`, y `ALTER TABLE refaccionarias ADD COLUMN` de sus 4 columnas en vivo (descomentar solo si se reconstruye la BD desde cero).
  3. `sync_productos_columns()` con sincronización en UPDATE y alineación única.
  4. Reseñas: CHECKs `resenas_estrellas_rango_chk` y `resenas_destino_unico_chk`, índices, políticas `fase4_resenas_lectura_publica` y `fase4_resenas_insert_autenticado`, base histórica, función y trigger de recálculo.
  5. Establecimientos: `verificado` y políticas `fase4_establecimientos_lectura` y `fase4_establecimientos_insert_propietario`.
  6. Pedidos multi-destino: `pedidos.subtotal_servicios`; `sub_ordenes_envio.tipo_suborden` (`refacciones` o `servicio`), `refaccionaria_id`, `establecimiento_id`, `origen_lat` y `origen_lng`; `pedido_items.tipo_item` (`refaccion`, `servicio_grua`, `servicio_diagnostico_movil` o `servicio_vulcanizadora_movil`) y `establecimiento_id`, con sus CHECKs.
  7. Propuestas por validar, comentadas: (a) la política UPDATE de `refaccionarias` deja a cualquier usuario autenticado editar las filas con `propietario_id IS NULL`; (b) `mensajes_chat` da acceso total a `anon`; (c) `taller_afiliado` falta en el CHECK de `profiles.rol`, aunque el apartado 1.2 lo lista entre los roles soportados; (d) el default `'envio_directo'` de `carrito_items.destino_tipo` viola su propio CHECK; (e) RPC transaccional `crear_pedido_multidestino(jsonb)`; (f) índice único de una reseña por usuario y destino.
- **Notas para quien la aplique:** si el diagnóstico muestra políticas previas permisivas (por ejemplo `FOR ALL USING (true)`) en `resenas_ecosistema` o `establecimientos_servicio`, siguen vigentes porque las políticas se combinan con OR; el bloque de propuestas incluye su `DROP POLICY` comentado. Las FK hacia `establecimientos_servicio(id)` asumen que `id` es su llave primaria (inferido del REST).
- **Modo degradado mientras no se aplique:** reseñas y registro de negocios muestran el aviso de migración pendiente ante 42501, 401 o 403; el registro reintenta sin `verificado` y con `activo = false`; el checkout reintenta con el payload base (PGRST204 o 42703) o el conservador (23514), y los promedios optimistas solo duran la sesión.
- **Estado:** pendiente de aplicar; el estado de la Fase 4, al final de este documento, registra su avance.

### 6.5. Observaciones de Seguridad (Propuestas por Validar, Fuera de la Migración):
- **Roles sin respaldo en RLS:** las políticas de `productos` (INSERT, UPDATE y DELETE), `productos_costos`, `lotes_importacion_excel`, `movimientos_inventario` y el INSERT de `refaccionarias` aceptan cualquier sesión `authenticated`, incluido el rol `cliente`; así, los costos mayoristas que el plan trata como privados son legibles para cualquier usuario con sesión. La verificación de rol del ERP ocurre solo en el navegador. Propuesta por validar: exigir el rol en esas políticas con base en `profiles.rol` y, antes, impedir que cada usuario cambie su propio `rol` (hoy lo permiten las políticas INSERT y UPDATE del propio perfil, que usa el upsert de `syncUserProfile()`).
- **Vistas sin `security_invoker`:** `vista_productos_marketplace` y `vista_dashboard_refaccionaria` leen las tablas con los permisos de su dueño, no con el RLS de quien consulta. Si `anon` conserva SELECT sobre ellas (privilegio predeterminado de Supabase en el esquema `public`), la inversión y el margen agregados por sucursal quedarían visibles sin sesión. Propuesta por validar: confirmarlo con un GET anónimo y, si aplica, `ALTER VIEW … SET (security_invoker = true)` o retirar el SELECT a `anon`.

---

## SECCIÓN 7: MODELO DE MONETIZACIÓN

Esta sección usa solo palancas que ya figuran en este plan. Toda palanca adicional va marcada como "propuesta por validar" y sin cifras.

### 7.1. Palancas Vigentes en el Plan:
| Palanca | Dónde figura | Cómo se cobra | Cifras del plan |
|---|---|---|---|
| Tarifa de servicio de plataforma | Sección 2, herramienta 9 (`calcular_cotizacion_y_desglose`) | línea del desglose en las cotizaciones del Agente IA (Fase 5) | 5% |
| Envío Directo (`envio_directo`) | Sección 3.3 | por sub-orden de refacciones con destino a una dirección guardada o a un taller | $80 + $8 por km después de 5 km |
| Auxilio Vial Express (`auxilio_vial_express`) | Sección 3.3 | por sub-orden de refacciones con destino al GPS del cliente | $150 + $15/km, mínimo $200, ETA 20–35 min |
| Servicio de grúa | Secciones 4 y 5 (Caminos 2 y 3) | partida del pedido: banderazo + km facturable × tarifa por km | las tarifas que registra cada grúa (`tarifa_base_servicio`, `costo_por_km`) |
| Diagnóstico mecánico móvil | Secciones 4 y 5 (Camino 1) | partida del pedido: tarifa base + km facturable × costo por km | las tarifas que registra cada taller |

- El desponchado móvil de las vulcanizadoras se cobra con la misma fórmula que la grúa y el diagnóstico.

### 7.2. Reglas del Cobro:
- **IVA 16%:** se calcula sobre refacciones + envíos + servicios (los precios de la BD se tratan como precios antes de IVA). Es un impuesto trasladado, no un ingreso de la plataforma.
- **Checkout de la Fase 4:** cobra refacciones, envíos, servicios e IVA; no incluye la tarifa del 5%, que corresponde a las cotizaciones del Agente IA. La base de cálculo del 5%, su relación con el IVA y su línea en la Tarjeta de Pre-Orden (2.3, que hoy desglosa Subtotal Piezas + Subtotal Envíos/Grúa + IVA) quedan por validar.
- **Envío por sub-orden:** se cobra un envío por cada par destino-sucursal, no uno por pieza.
- **Servicios:** cada proveedor fija sus tarifas y el monto se cobra dentro del pedido de AutoTech; el plan aún no define qué parte retiene AutoTech (7.3).
- **Reparto de envíos:** el plan no define quién entrega ni cómo se reparte el ingreso del envío (`sub_ordenes_envio` ya prevé `repartidor_id`): por validar.
- **Modo Mecánico:** la mano de obra solo aparece en la cotización del mecánico para su cliente; no entra al pedido de AutoTech ni es un ingreso de la plataforma.

### 7.3. Palancas Adicionales (Propuesta por Validar, Sin Cifras):
- Comisión a talleres afiliados (y, en su caso, a grúas y vulcanizadoras) por cada servicio contratado desde AutoTech: propuesta por validar.
- Comisión sobre las ventas de refaccionarias de terceros en el marketplace: propuesta por validar.
- Destacados en el mapa del ecosistema: propuesta por validar.
- Suscripción del Modo Mecánico: propuesta por validar.

---

## ESTADO DE LA FASE 4: LOGÍSTICA, ECOSISTEMA Y UI 2.0 (100% DE TAREAS COMPLETADAS: 18/18)

### A) Tareas Cerradas:
- Misión 1: 1.1 (defectos de la Fase 3 y de integración) y 1.2 (Secciones 1.3 a 7 del plan).
- Misión 2: 2.1 (`logistics-core.js` base + pruebas), 2.2 (`ui-motion.js`, fondo cyber-grid, Navbar, Hero, modales animados y Asesor IA) y 2.3 (tarjetas 2.0, esqueleto shimmer y contadores reales).
- Misión 3: 3.1 (Haversine, tarifas y cascada), 3.2 (`supabase_fase4_migration.sql`), 3.3 (`logistics-ecosystem.js` + `window.LogisticsModule`), 3.4 (selector de optimización y origen en el catálogo) y 3.5 (`escapeHTML` / `argumentoInline` en los renders existentes).
- Misión 4: 4.1 (núcleo del ecosistema), 4.2 (núcleo de pedidos), 4.3 y 4.4 (carrito multi-destino, checkout con sub-órdenes y Modo Mecánico), 4.5 (mapa Leaflet + directorio), 4.6 (reseñas 1–5 ⭐ y registro de negocios) y 4.7 (los 3 caminos del conductor varado).
- 5.1: checkpoint final.

### B) Resultado de las Verificaciones:
- `node --check` en verde para `app.js`, `auth.js`, `cart.js`, `customer-profile.js`, `inventory-excel.js`, `logistics-core.js`, `logistics-ecosystem.js`, `ui-motion.js` y todos los archivos de `tests/` (revisados uno por uno: en Node 24, `node --check a b` solo revisa el primero).
- `node --test tests/`: 47/47 pruebas en verde (Properties 1 a 28 con 200 casos cada una, ejemplos de referencia, pureza del núcleo, IDs del DOM y contratos entre módulos).
- Sin credenciales en los archivos nuevos.

### C) Pendientes Manuales:
- Aplicar a mano `supabase_fase4_migration.sql` en el SQL Editor de Supabase (con respaldo previo). Hasta entonces, reseñas, registro de negocios y las columnas nuevas de pedidos funcionan en modo degradado.
- Validar cuota, términos y API key de las teselas de CARTO antes de producción (Sección 4.2).
- Prueba manual en navegador: animaciones y movimiento reducido, foco y Escape en los diálogos, mapa Leaflet, permiso de GPS (concedido y denegado), portapapeles e impresión de la cotización, y escrituras reales de pedidos, reseñas y negocios en Supabase.
---
## ESTADO DEL BLOQUE DE CORRECCIONES POST-FASE 4 (NAVEGACIÓN, VENDEDOR, ORIGEN Y MAPTILER)
Este bloque sustituye lo que dicen las Secciones 4.1 y 4.2 sobre las teselas de CARTO: el mapa ahora usa MapTiler.
### A) Implementado:
- **Navegación real:** enlaces a `#catalogo`, `#marcas`, `#garantias` y `#contacto`, con `scroll-padding` para que la barra fija no tape el título. Marcas sale de `marca_pieza` (no de `marca_vehiculo`) y el filtro por marca se aplica antes de la cascada de estrategias.
- **Vendedor siempre visible:** `Refaccion.renderEtiquetaOrigen` muestra al vendedor en las 3 estrategias, sin consultas por tarjeta y sin asignar la sucursal 1 por defecto. El botón "Ver en el mapa" abre la sucursal correcta.
- **Origen efectivo unificado:** persistente; la referencia se marca como estimada; el GPS es explícito, con estados claros (pendiente, obteniendo, denegado, sin soporte, contexto no seguro, tiempo agotado); Express no se confirma sin GPS real; se recalcula al cambiar la sesión o las direcciones. Solo aplica la última solicitud de origen (`crearGestorUltimaSolicitud`).
- **MapTiler:** teselas raster XYZ de 512 px (`tileSize 512`, `zoomOffset -1`, `minZoom 1`), estilo `dataviz-dark`, logo y atribución visibles. Un solo sondeo compartido (`compartirEnCurso`, diagnóstico reutilizado 30 s) distingue sin clave, clave u origen rechazado (403), cuota (429) y red bloqueada, sin una alerta por tesela. El directorio y los marcadores siguen disponibles si fallan las teselas.
- **Configuración pública central:** `config-publica.js` (`CONFIG_MAPAS` y `CONFIG_NEGOCIO`). La clave de MapTiler vive solo ahí.
- **Direcciones guardadas:** `revalidarDestinos` se ejecuta al calcular el resumen, al renderizar el carrito y al preparar el pago. Si una dirección se borró, ya no es de la sesión o no tiene coordenadas, se descartan sus coordenadas y se pide elegir un destino válido (no se paga con el destino viejo). Un fallo de consulta no se toma como "dirección borrada", y los destinos privados se limpian al cerrar sesión.
- **Datos del negocio:** `CONFIG_NEGOCIO` está en `null`. Garantías, contacto y textos legales dicen de forma explícita que están pendientes; no se inventaron políticas, plazos, contactos ni afiliaciones.
- **Texto de la barra superior:** se quitaron "Envíos Express a Todo México", "Garantía Directa de Mostrador" y "Soporte 24/7" por no estar validados; ahora dice "Envío cotizado por distancia" y enlaza a #garantias y #auxilio-vial. Se pueden restaurar cuando el negocio los confirme.
### B) Verificado:
- `node --test tests/`: 93/93 en verde (incluye `tests/core-correcciones.test.mjs` y `tests/sintaxis-modulos.test.mjs`). Pruebas de mutación: si el sondeo no se comparte fallan 2 pruebas; si un destino inválido conserva lat/lng fallan 3.
- `node --input-type=module --check` en verde para los 9 módulos JS de la raíz.
- Navegador (Firefox 140 headless con Selenium, scripts fuera del repositorio):
  - Navegación, marcas, filtro, vendedor en las 3 estrategias y "Ver en el mapa": 30/30 (lecturas reales de Supabase).
  - Mapa MapTiler: 32/32 (teselas reales de 512 px, logo y atribución, una sola instancia de Leaflet, `invalidateSize` con el modal visible, y 3 fallos con un solo sondeo cada uno: sin clave, clave inválida y teselas bloqueadas por proxy).
  - GPS: 22/22. El GPS concedido es SIMULADO con el proveedor de geolocalización de Firefox: el carrito abierto pasó de $0.00 a $214.50 de envío al obtenerlo. El contexto no seguro es SIMULADO sobrescribiendo `isSecureContext`.
  - Direcciones guardadas: 17/17, con sesión y direcciones SIMULADAS sobre una copia del sitio (no se tocó el repositorio ni Supabase).
### C) Pendientes:
- Llenar `CONFIG_NEGOCIO` (política de garantía, contacto, URL de privacidad y de términos) con datos confirmados por el negocio.
- En el panel de MapTiler, restringir los orígenes permitidos de la clave: en la prueba la clave aceptó cualquier origen (la clave es pública en el navegador, así que esa restricción es su protección). Validar también el plan y los límites de solicitudes antes de producción.
- No verificado en esta ronda: flujo de Excel; login, registro, checkout, pedidos y reseñas reales (sin escrituras en Supabase); prueba a través de Live Server (se usó un servidor estático de Python en el puerto 5501).
- Seguir pendiente aplicar a mano `supabase_fase4_migration.sql` (no se ejecutó nada contra Supabase en este bloque).
- ~~La API key de Gemini sigue escrita en `app.js`~~ Resuelto el 2 de noviembre de 2026: el asesor llama a la Edge Function `asesor-ia` (`supabase/functions/asesor-ia`), que lee `GEMINI_API_KEY` de los secrets de Supabase. Falta rotar la clave anterior (quedó expuesta) y desplegar la función.
---
## ESTADO DEL BUGFIX "SIN RESPALDO AUTOMÁTICO DE UBICACIÓN" (spec `remove-automatic-location-fallback`) — 100% COMPLETADO
### A) Cerrado (2 de noviembre de 2026):
- Tareas 1 a 3.12 y 3.14. La tarea 3.9 agregó al núcleo `detalleEventoOrigen` y `direccionElegidaInvalida`:
  - `autotech:origen` lleva siempre `{ motivo, estado, fuente }` y nunca coordenadas ni precisión.
  - Si la dirección elegida se borra, pierde coordenadas o no pertenece a la cuenta que inicia sesión, el origen pasa a pendiente sin elegir otra. Un fallo de consulta no cuenta como dirección borrada.
  - Un callback GPS tardío ya no avisa ni reemplaza una elección posterior (pendiente, dirección o manual).
  - Se retiró `obtenerDireccionActiva` (elegía "la más reciente" como respaldo implícito; nadie la usaba).
- Pruebas nuevas: `tests/ubicacion-eventos-sesion.test.mjs` y la combinación GPS × MapTiler en `tests/ubicacion-mapa.test.mjs`. Todas son `[coordenadas simuladas]`.
- Tarea 3.2 (propagación del estado pendiente): verificada con la prueba de regresión Property 27, semilla 0x5eed caso 4. `calcularResumenPedido` y `construirPayloadPedido` protegidos; nunca convierten importes pendientes a cero.
- Tarea 3.6 (flujo borrador manual): `usarCentroDelMapa` corregido para verificar `flujoBorradorManual.estado().activo` antes de llamar a `finalizarSeleccion`; el centro del mapa coloca el punto en el borrador cuando el flujo manual está activo, sin activar la selección genérica.
- Tarea 4 (checkpoint final): `node --test tests/`: 166/166 en verde. Sintaxis en verde para todos los módulos (app.js, auth.js, cart.js, customer-profile.js, inventory-excel.js, logistics-core.js, logistics-ecosystem.js, ui-motion.js). Sin cambios SQL ni escrituras nuevas a Supabase.
### B) Pendiente:
- 3.13: prueba manual de **detección real** en Firefox sin simuladores. Chrome ya fue confirmado por Irving el 1 de noviembre.

---
## ESTADO DE LA FASE 5: AGENTE IA TRANSACCIONAL AUTÓNOMO 2.0 (100% COMPLETADO — 7/7 TAREAS)

### A) Spec creado:
- `.kiro/specs/fase5-agente-ia-transaccional/` con `requirements.md` y `tasks.md`.
- 7 requisitos de alto nivel (Req. 1–7) y 7 tareas de implementación que cubren: infraestructura + Edge Function, 14 herramientas Function Calling en 3 grupos, Tarjeta de Pre-Orden, auxilio vial, voz e imagen y checkpoint final.

### B) Tareas completadas (7/7):
- 1 ✅: `ai-agent.js` — chat base, llamada a Edge Function `asesor-ia`, 14 herramientas, Tarjeta de Pre-Orden, reconocimiento de voz e imagen. `ai-agent-core.js` ya contenía la lógica pura (ciclo agente, validación, diagnóstico, VIN, desglose, HTML de la tarjeta).
- 2 ✅: Pruebas de catálogo — validación de argumentos, `filtrarFilasAgente`, `listarCandidatosPorPieza`, `evaluarCondicionesPrecio`, `coincideConsulta`.
- 3 ✅: Pruebas de ubicación/perfil — `diagnosticarFalla` (batería, ponchadura, sobrecalentamiento, jaloneo), `decodificarVIN` (Nissan México, dígito verificador, VIN corto, O/I/Q prohibidos).
- 4 ✅: Pruebas de carrito/checkout — `construirPedidoTemporal` (producto desconocido, destino inválido, stock insuficiente), `calcularDesglosePedido` (solo recoger pagable, GPS sin coordenadas bloquea), `htmlTarjetaPreOrden` (sin mano_obra, botón Autorizar deshabilitado si no está listo, estado autorizada sin botones), bloqueo de cobro sin autorización explícita.
- 5 ✅: Pruebas de auxilio vial — Camino 1 (diagnóstico móvil con jaloneo), Camino 2 (grúa + refacciones al taller con destino taller), Camino 3 (solo grúa a casa con `subtotal_servicios`), GPS denegado no inventa coordenadas.
- 6 ✅: Pruebas de voz (`entrada_por_voz_manos_sucias` disponibilidad stub) y visión (ciclo con `reconocimiento_visual_pieza_o_vin` decodificando el VIN, VIN con espacios).
- 7 ✅: Checkpoint final — `node --test tests/`: 241/241 en verde. Sintaxis limpia (`node --check`) en `ai-agent.js`, `ai-agent-core.js` y `tests/agente-ia.test.mjs`. Sin clave de Gemini en el navegador (verificado con `grep`).

### C) Pendientes de producción:
- Rotar y desplegar la Edge Function `asesor-ia` con la clave de Gemini nueva (la original quedó expuesta en un commit anterior de `app.js`).
- Prueba manual end-to-end: chat con sesión real, Function Calling real contra Gemini y compra con `confirmCheckout`.
- Exponer `window._filasProductos` o `window.LogisticsModule.obtenerFilasProductos` en `app.js` para que `buscar_refacciones_multirefaccionaria` pueda leer el catálogo en vivo.
- La Fase 4 está 100% completa: 166/166 pruebas en verde, sintaxis limpia en todos los módulos.

---
## ESTADO DE LA FASE 6: ENDURECIMIENTO, DESPLIEGUE Y PRODUCCIÓN (EN CURSO — 1/7 TAREAS)

### A) Spec creado:
- `.kiro/specs/fase6-endurecimiento-despliegue/` con `requirements.md` (7 áreas de requisitos) y `tasks.md` (7 tareas).

### B) Tareas:
- 1. Aplicar la migración de la Fase 4 a Supabase — **PENDIENTE (manual)**: requiere acceso al SQL Editor de Supabase con respaldo previo.
- 2. Endurecer la seguridad RLS en Supabase — **PENDIENTE (manual)**: requiere acceso a Supabase Dashboard y SQL.
- 3. Rotar y desplegar la Edge Function `asesor-ia` — **PENDIENTE (manual)**: requiere Google AI Studio y Supabase CLI.
- 4. Configurar los datos del negocio — **PENDIENTE (manual)**: requiere datos confirmados por el equipo de AutoTech.
- 5. Integrar el Agente IA con el catálogo en vivo — ✅ **COMPLETADA**: `window._filasProductos` asignado en `app.js` tras `cargarProductos()` (datos reales y fallback MOCK). 241/241 pruebas en verde.
- 6. Pruebas end-to-end reales — **PENDIENTE (manual)**: requiere navegador y sesión real.
- 7. Actualizar el PLAN_MAESTRO y cerrar la Fase 6 — **PENDIENTE**: depende del cierre de las tareas 1–4 y 6.

### C) Pendientes manuales acumulados (de Fases 4 y 5):
- Aplicar a mano `supabase_fase4_migration.sql` (Tarea 1 de esta fase).
- Rotar la clave de Gemini expuesta y desplegar la Edge Function (Tarea 3).
- Llenar `CONFIG_NEGOCIO` con datos del negocio (Tarea 4).
- Restringir orígenes de la clave de MapTiler (Tarea 4).
- Endurecer RLS: roles en políticas de escritura, `security_invoker` en vistas, `mensajes_chat` restringido (Tarea 2).
- Prueba manual de detección real en Firefox (bugfix de ubicación, tarea 3.13).
