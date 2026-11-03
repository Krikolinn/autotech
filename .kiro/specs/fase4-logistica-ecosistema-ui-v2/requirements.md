# Requirements Document

## Introduction

La Fase 4 de AutoTech Pro, "Logística, Ecosistema y UI 2.0", se organiza en cuatro misiones que se ejecutan en este orden:

1. **Cierre de la Fase 3 y documentación**: corregir los defectos confirmados del ERP y completar el Plan Maestro (apartado 1.3 y secciones 2 a 7).
2. **Rediseño UI/UX 2.0**: estilo Linear / Vercel / Cyberpunk Automotive Premium en `styles.css`, `index.html` y `app.js`, sin romper IDs ni eventos existentes.
3. **Motor logístico estilo Uber/Rappi (Pieza + Envío)**: distancias Haversine, tarifas por modalidad, enrutamiento en cascada entre sucursales y selector de optimización del catálogo, expuesto en `window.LogisticsModule`.
4. **Ecosistema y carrito multi-destino**: mapa Leaflet de refaccionarias, talleres, vulcanizadoras y grúas con reseñas y registro de negocios; los 3 caminos del conductor varado; carrito con sub-órdenes, servicios, IVA y Modo Mecánico.

Restricciones del entorno: aplicación estática (vanilla JS con ES modules, Tailwind Play CDN, Supabase JS v2, Font Awesome 6.4) sin bundler ni `package.json`. Durante la ejecución de este plan la base de datos en vivo solo se consulta con GET. Todo objeto de BD nuevo se entrega en `supabase_fase4_migration.sql` para revisión y aplicación manual, y el código opera en modo degradado mientras esa migración no esté aplicada.

Hallazgos del descubrimiento de esquema (GET de solo lectura al REST de Supabase con la anon key de `app.js`) que condicionan estos requisitos:

- `establecimientos_servicio` (7 filas) y `resenas_ecosistema` (3 filas) existen y la anon key puede leerlas. Sus columnas reales se documentan en design.md.
- `refaccionarias` (3 sucursales) tiene en vivo cuatro columnas ausentes en `supabase_schema.sql`: `horario_atencion`, `abierto_24h`, `calificacion_promedio` y `total_resenas`.
- Una misma pieza en varias sucursales comparte `numero_parte`, pero su `sku` lleva sufijo por sucursal (por ejemplo `BAL-001-CER` y `BAL-001-CER-N`). Por eso la cascada agrupa por `numero_parte`.
- `calificacion_promedio` y `total_resenas` traen valores sembrados (por ejemplo 4.95 con 42 reseñas) que no provienen de las 3 reseñas reales; el recálculo debe conservar esa base.
- `window.cargarProductos` no existe, así que el ERP nunca recarga el catálogo. La sobrescritura de `window.CartModule.addToCart` en `index.html` lanza `TypeError` porque los namespaces de módulo son de solo lectura, y el botón "Añadir" de las tarjetas genera un atributo `onclick` mal entrecomillado.
- El ERP actualiza solo `stock` y `precio`. El trigger `sync_productos_columns` no sincroniza los pares en UPDATE y revierte `stock` cuando se intenta dejarlo en 0.
- En Node 24, `node --test tests/` no expande directorios; hace falta un agregador `tests/index.js`.

Convención EARS en español: CUANDO (WHEN), MIENTRAS (WHILE), SI … ENTONCES (IF … THEN), DONDE (WHERE), DEBERÁ (SHALL).

## Glossary

- **AutoTech_App**: la aplicación web completa (`index.html`, `styles.css` y los módulos JS de la raíz).
- **Navbar**: barra de navegación superior fija (`nav.nav-blur`).
- **Hero**: encabezado principal con título, buscador, insignias y contadores.
- **Catalogo**: lógica y vista del catálogo público en `app.js` (`cargarProductos`, `ejecutarFiltros`, `renderCatalogo` y la clase `Refaccion`).
- **Modulo_ERP**: `inventory-excel.js`, expuesto como `window.ERPModule`.
- **Plan_Maestro**: el archivo `PLAN_MAESTRO_AUTOTECH.md`.
- **Agente_Ejecutor**: el sub-agente que ejecuta una tarea de `tasks.md`.
- **Nucleo_Logistico**: `logistics-core.js`, módulo puro sin DOM, sin Supabase y sin imports.
- **Modulo_Logistico**: `logistics-ecosystem.js`, expuesto como `window.LogisticsModule`; reexporta todo el Nucleo_Logistico.
- **Motor_Movimiento**: `ui-motion.js`; transiciones de modales, gestión de foco, cierre con Escape y contadores animados.
- **Carrito**: `cart.js`, expuesto como `window.CartModule`; incluye el panel lateral (`#cart-overlay` y `#cart-panel`) y el checkout (`#checkout-modal`).
- **Mapa_Ecosistema**: el modal `#ecosystem-map-modal` y su mapa Leaflet `#ecosystem-map`.
- **Directorio**: la lista `#ecosystem-directory` del Mapa_Ecosistema, alternativa accesible al mapa.
- **Panel_Auxilio**: la sección `#auxilio-vial` con los 3 caminos del conductor varado.
- **Modo_Mecanico**: el bloque "🔧 Presupuesto para mi Cliente" del Carrito.
- **Migracion_Fase4**: el archivo `supabase_fase4_migration.sql`, que el usuario revisa y aplica a mano.
- **Suite_Pruebas**: las pruebas `node:test` de `tests/`, ejecutables con `node --test tests/`.
- **Sucursal**: una fila activa de `refaccionarias`.
- **Establecimiento**: una fila de `establecimientos_servicio` (taller mecánico, eléctrico automotriz, vulcanizadora o grúa).
- **Establecimiento_Visible**: Establecimiento con `activo = true` y `verificado` distinto de `false` (o sin esa columna).
- **Ubicacion_Ecosistema**: una Sucursal o un Establecimiento_Visible.
- **Giro**: categoría visual de una Ubicacion_Ecosistema: `refaccionaria`, `taller` (`taller_mecanico` o `electrico_automotriz`), `vulcanizadora` o `grua`.
- **Clave_Parte**: `numero_parte` sin espacios en los extremos y en mayúsculas; si `numero_parte` está vacío, el `sku` normalizado de la misma forma.
- **Stock_Efectivo**: `stock_actual` si es un número finito; si no, `stock`; si ninguno lo es, 0.
- **Precio_Efectivo**: `precio_venta_publico` si es un número finito mayor que 0; si no, `precio`; si ninguno lo es, 0.
- **Oferta**: la fila (Clave_Parte, Sucursal) que el Catalogo muestra para una pieza, con distancia, envío estimado y total.
- **Estrategia**: criterio de optimización del catálogo: `barato`, `rapida` o `recoger`.
- **Modalidad**: modalidad de entrega con tarifa propia: `auxilio_vial_express`, `envio_directo` o `recoger_tienda`.
- **Km_Facturable**: la distancia en km redondeada a 1 decimal; es la que se cobra y se muestra.
- **Origen_Cliente**: coordenadas desde las que se calculan distancias, con su fuente (`gps`, `direccion` o `referencia`).
- **Coordenadas_Referencia**: latitud 25.6714, longitud −100.3090 (Monterrey Centro).
- **Direccion_Activa**: la dirección guardada (`direcciones_clientes`) con coordenadas válidas que el usuario eligió como origen; si no eligió ninguna, la más reciente con coordenadas válidas.
- **Taller_Seleccionado**: el Establecimiento de Giro `taller` que el usuario eligió como destino de refacciones.
- **Destino_Item**: destino de un producto del carrito: `gps`, `direccion_guardada`, `taller` o `recoger_tienda`.
- **Sub_Orden**: grupo de productos del carrito con el mismo Destino_Item y la misma Sucursal de origen; equivale a una fila de `sub_ordenes_envio`.
- **Servicio_Adicional**: grúa, diagnóstico móvil o desponchado móvil agregado a la orden con su cotización.
- **Resumen_Pedido**: subtotal de refacciones, subtotal de envíos, subtotal de servicios, IVA 16% y Gran_Total.
- **Gran_Total**: suma de refacciones, envíos, servicios e IVA.
- **Cotizacion_Cliente**: texto formal de presupuesto que genera el Modo_Mecanico.
- **Usuario_Autenticado**: sesión de Supabase activa (`currentUser` distinto de `null` en `auth.js`).
- **escapeHTML**: función del Nucleo_Logistico que convierte `& < > " '` en entidades HTML.
- **argumentoInline**: función del Nucleo_Logistico que serializa un valor como argumento seguro para un handler `on*` en línea.
- **Modal_Animado**: cualquiera de `#auth-modal`, `#nuevo-modal`, `#account-modal`, `#checkout-modal`, `#erp-modal`, `#modal-editar-producto`, `#chat-modal`, `#ecosystem-map-modal`, `#resenas-modal` y `#registro-negocio-modal`.
- **Dialogo_Nuevo**: `#ecosystem-map-modal`, `#resenas-modal` o `#registro-negocio-modal`.

## Requirements

### Requisito 1: Cierre de defectos de la Fase 3

**Historia de Usuario:** Como empleado que administra el inventario, quiero que el ERP cierre sus modales, restaure sus botones y recargue el catálogo tras guardar, para trabajar sin recargar la página.

#### Criterios de Aceptación

1. CUANDO `guardarNuevaRefaccionERP()` inserta una refacción con éxito, EL Modulo_ERP DEBERÁ ocultar `#nuevo-modal`.
2. EL AutoTech_App DEBERÁ contener exactamente un elemento con `id="nuevo-ano"` dentro de `#form-nueva-refaccion`, conservando los demás campos del formulario y su envío.
3. CUANDO `guardarEdicionProducto()` termina, con éxito o con error, EL Modulo_ERP DEBERÁ dejar `#btn-guardar-edicion` habilitado y con su contenido original (icono de guardar y texto "Guardar Cambios").
4. CUANDO `editarProducto()` abre `#modal-editar-producto`, EL Modulo_ERP DEBERÁ habilitar `#btn-guardar-edicion` con su contenido original.
5. CUANDO `guardarEdicionProducto()` guarda con éxito y `window.cargarProductos` es una función, EL Modulo_ERP DEBERÁ ejecutarla y registrar el mensaje de recarga completa dentro de esa misma rama.
6. SI `window.cargarProductos` no es una función al terminar `guardarEdicionProducto()`, ENTONCES EL Modulo_ERP DEBERÁ registrar en consola una advertencia de que el catálogo público no se recargó.
7. EL Catalogo DEBERÁ exponer su función de carga como `window.cargarProductos`.
8. CUANDO el Modulo_ERP actualiza stock o precio de un producto existente, por edición o por importación Excel, EL Modulo_ERP DEBERÁ escribir el mismo valor en `stock` y `stock_actual`, y en `precio` y `precio_venta_publico`.
9. CUANDO `index.html` ejecuta su script de módulo en línea, EL AutoTech_App DEBERÁ exponer todos los módulos en `window` sin lanzar errores en consola.

### Requisito 2: Documentación del Plan Maestro

**Historia de Usuario:** Como dueño del producto, quiero el Plan Maestro completo y al día, para tener una sola fuente de verdad de negocio y arquitectura.

#### Criterios de Aceptación

1. CUANDO el Agente_Ejecutor documenta la Fase 3 y el Agente IA, EL Agente_Ejecutor DEBERÁ anexar al final del Plan_Maestro, con `cat >>`, el apartado 1.3 (Fase 3 al 100%, 48/48) y la Sección 2 (Agente IA 2.0 con sus 14 herramientas) con el texto exacto que entregue el usuario, sin resumirlo ni reescribirlo.
2. SI el usuario aún no entregó el texto exacto de 1.3 o de la Sección 2, ENTONCES EL Agente_Ejecutor DEBERÁ solicitarlo antes de anexar esos apartados.
3. EL Plan_Maestro DEBERÁ incluir la Sección 3 (motor logístico Pieza + Envío), la Sección 4 (mapa del ecosistema con reseñas 1–5 ⭐ y registro de negocios) y la Sección 5 (los 3 caminos del conductor varado), con las fórmulas y reglas de design.md.
4. EL Plan_Maestro DEBERÁ incluir la Sección 6 con las 20 tablas, sus columnas clave, políticas RLS, triggers y funciones, distinguiendo lo existente en vivo de lo que agrega la Migracion_Fase4.
5. EL Plan_Maestro DEBERÁ incluir la Sección 7 de monetización basada solo en palancas que ya figuran en el plan (tarifa de plataforma del 5% del Agente IA, tarifas de envío y de auxilio vial, servicios de grúa y de diagnóstico), con toda palanca adicional marcada como "propuesta por validar" y sin cifras nuevas.
6. CUANDO el Agente_Ejecutor anexa contenido al Plan_Maestro, EL Agente_Ejecutor DEBERÁ conservar sin cambios el contenido previo (encabezado, 1.1 y 1.2).
7. CUANDO la verificación final termina sin fallos, EL Agente_Ejecutor DEBERÁ anexar al Plan_Maestro el estado de la Fase 4: tareas completadas, resultado de `node --check` y de `node --test tests/`, y estado pendiente de la Migracion_Fase4.

### Requisito 3: Fondo, Navbar e indicadores en vivo

**Historia de Usuario:** Como visitante, quiero una interfaz premium y fluida, para confiar en la plataforma desde el primer vistazo.

#### Criterios de Aceptación

1. EL AutoTech_App DEBERÁ mostrar detrás del contenido una cuadrícula tecnológica (`.cyber-grid`) con perspectiva y desplazamiento continuo suave.
2. EL AutoTech_App DEBERÁ mostrar tres orbes de luz en #f97316, #f59e0b y #06b6d4 animados con `@keyframes floatGlow`, con `filter: blur(120px)` y `pointer-events: none`.
3. EL AutoTech_App DEBERÁ marcar la cuadrícula, los orbes y el ruido de fondo con `aria-hidden="true"`.
4. EL Navbar DEBERÁ aplicar `backdrop-filter: blur(20px) saturate(180%)` y mostrar un borde inferior luminoso animado.
5. EL Navbar DEBERÁ mostrar indicadores de estado en vivo con pulso `animate-ping`.
6. EL AutoTech_App DEBERÁ aplicar a todos los botones transiciones de hover, focus y active de 150 a 300 ms con curva de desaceleración.

### Requisito 4: Hero con datos reales

**Historia de Usuario:** Como visitante, quiero que el Hero muestre cifras reales de la plataforma, para entender su alcance sin cifras infladas.

#### Criterios de Aceptación

1. EL Hero DEBERÁ mostrar su título con texto en gradiente animado (`background-size: 200% auto`, `@keyframes textShine`).
2. EL Hero DEBERÁ mostrar tres insignias flotantes animadas: "⚡ Entrega Auxilio Vial en 25 min", "🏭 +N Refaccionarias y Talleres en Vivo" y "🤖 Agente IA Autónomo".
3. CUANDO el Modulo_Logistico obtiene el ecosistema, EL Hero DEBERÁ sustituir N por la cantidad de Sucursales más Establecimientos_Visibles.
4. SI el ecosistema no puede obtenerse, ENTONCES EL Hero DEBERÁ mostrar la insignia sin número: "🏭 Refaccionarias y Talleres en Vivo".
5. CUANDO el Catalogo termina de cargar, EL Hero DEBERÁ animar desde 0, en 1200 ms ± 200 ms, tres contadores: refacciones (Clave_Parte distintas), marcas (marcas de vehículo distintas, tomando la primera palabra de `marca_vehiculo` sin distinguir mayúsculas) y puntos en vivo (el valor N del criterio 3).
6. EL Hero DEBERÁ exponer el valor final de cada contador a tecnologías de asistencia desde que inicia la animación.
7. EL Hero DEBERÁ reemplazar las cifras fijas actuales ("500+", "5" y "24h") por los contadores del criterio 5.

### Requisito 5: Tarjetas de producto 2.0

**Historia de Usuario:** Como comprador, quiero tarjetas claras y vivas con stock, origen y envío, para decidir rápido qué pieza comprar.

#### Criterios de Aceptación

1. CUANDO el Catalogo renderiza tarjetas, EL Catalogo DEBERÁ animar la entrada de cada tarjeta con `@keyframes cardFadeUp` y un retardo de 60 ms por posición, con un tope de 12 posiciones.
2. CUANDO el puntero está sobre una tarjeta, EL Catalogo DEBERÁ elevarla con `translateY(-6px) scale(1.01)`, mostrar un borde degradado naranja/cian con sombra profunda y ampliar su imagen.
3. EL Catalogo DEBERÁ mostrar en cada tarjeta un badge flotante con la categoría.
4. EL Catalogo DEBERÁ mostrar en cada tarjeta una barra de stock animada según Stock_Efectivo: verde para más de 8 piezas, ámbar para 4 a 8 y rojo pulsante para 1 a 3 (últimas piezas).
5. MIENTRAS el Stock_Efectivo de la Oferta sea 0, EL Catalogo DEBERÁ mostrar "Agotado" y mantener deshabilitado el botón "Añadir".
6. DONDE la Oferta tiene Sucursal, EL Catalogo DEBERÁ mostrar en la tarjeta el nombre de la refaccionaria de origen, la distancia en Km_Facturable y el envío estimado de la Estrategia vigente.
7. MIENTRAS el Catalogo carga productos desde Supabase, EL Catalogo DEBERÁ mostrar tarjetas esqueleto con efecto shimmer.
8. CUANDO el usuario activa "Añadir" en una tarjeta, EL Catalogo DEBERÁ entregar al Carrito la fila de la Oferta mostrada: id, nombre, precio, imagen, Sucursal y Clave_Parte.
9. EL Catalogo DEBERÁ mostrar los importes en formato MXN con separador de miles y dos decimales (por ejemplo `$1,234.50`).

### Requisito 6: Transiciones de modales y Asesor IA

**Historia de Usuario:** Como usuario, quiero que modales y paneles se abran y cierren con suavidad, para que la navegación se sienta fluida.

#### Criterios de Aceptación

1. CUANDO un Modal_Animado se muestra, EL Motor_Movimiento DEBERÁ animar su panel con `@keyframes modalSpringIn` y `cubic-bezier(0.16, 1, 0.3, 1)`.
2. CUANDO cualquier función existente oculta un Modal_Animado, EL Motor_Movimiento DEBERÁ reproducir una animación de salida de 200 ms ± 50 ms antes de dejarlo oculto.
3. SI una función cambia la visibilidad de un Modal_Animado durante su animación de salida, ENTONCES EL Motor_Movimiento DEBERÁ cancelar la animación y respetar la visibilidad resultante.
4. CUANDO el panel lateral del Carrito se abre o se cierra, EL Carrito DEBERÁ animarlo con `cubic-bezier(0.16, 1, 0.3, 1)` y desvanecer su fondo.
5. EL AutoTech_App DEBERÁ mostrar el botón flotante "Asesor IA" con un halo de energía pulsante y levitación continua.
6. EL AutoTech_App DEBERÁ conservar la firma y el efecto de mostrar u ocultar de `toggleAuthModal`, `toggleAccountModal`, `toggleNuevoModal`, `toggleChat`, `toggleCart`, `openCheckout`, `closeCheckout`, `cerrarModal` y `cerrarModalEdicion`.

### Requisito 7: Distancias y tarifas

**Historia de Usuario:** Como comprador, quiero que el costo de envío dependa de la distancia real, para pagar lo justo por la entrega.

#### Criterios de Aceptación

1. EL Nucleo_Logistico DEBERÁ exponer `calcularDistanciaKm(lat1, lng1, lat2, lng2)`, que devuelve la distancia en km por la fórmula de Haversine con radio terrestre de 6371 km.
2. SI una coordenada no es un número finito, o la latitud sale de [−90, 90] o la longitud de [−180, 180], ENTONCES `calcularDistanciaKm` DEBERÁ lanzar `RangeError`.
3. EL Nucleo_Logistico DEBERÁ cobrar y mostrar distancias en Km_Facturable y redondear todo importe a centavos.
4. CUANDO se cotiza la Modalidad `auxilio_vial_express`, EL Nucleo_Logistico DEBERÁ devolver un costo de max(200, 150 + 15 × Km_Facturable) MXN y un ETA de 20 a 35 minutos.
5. CUANDO se cotiza la Modalidad `envio_directo`, EL Nucleo_Logistico DEBERÁ devolver un costo de 80 + 8 × max(0, Km_Facturable − 5) MXN.
6. CUANDO se cotiza la Modalidad `recoger_tienda`, EL Nucleo_Logistico DEBERÁ devolver un costo de 0 MXN.
7. SI la Modalidad es desconocida o la distancia es negativa o no finita, ENTONCES EL Nucleo_Logistico DEBERÁ lanzar `RangeError`.
8. CUANDO se cotiza un Servicio_Adicional de un Establecimiento, EL Nucleo_Logistico DEBERÁ devolver el total `tarifa_base_servicio + Km_Facturable × costo_por_km` con su desglose: banderazo, Km_Facturable, tarifa por km, costo por distancia y total.

### Requisito 8: Origen del cliente

**Historia de Usuario:** Como comprador, quiero que las distancias se calculen desde donde estoy, o desde mi dirección guardada si no comparto el GPS, para ver envíos realistas.

#### Criterios de Aceptación

1. EL Modulo_Logistico DEBERÁ exponer `obtenerCoordenadasCliente()`, que resuelve el Origen_Cliente con esta prioridad: GPS del navegador, Direccion_Activa y Coordenadas_Referencia.
2. MIENTRAS el permiso de geolocalización no esté concedido, EL Modulo_Logistico DEBERÁ pedir el GPS solo tras una acción explícita del usuario: el botón "📍 Usar mi GPS", la Estrategia `rapida`, una acción del Panel_Auxilio o un Destino_Item `gps`.
3. SI el usuario niega el permiso de ubicación, ENTONCES EL Modulo_Logistico DEBERÁ mostrar un aviso que indique que el permiso fue denegado, qué ubicación de respaldo se usa y cómo reactivarlo.
4. SI el GPS no está disponible o no responde en 10 segundos, ENTONCES EL Modulo_Logistico DEBERÁ continuar con la siguiente fuente e informar el motivo.
5. EL Catalogo DEBERÁ mostrar la fuente del Origen_Cliente vigente: "📍 GPS", el alias de la dirección o "Monterrey Centro (referencia)".
6. DONDE el usuario elige una dirección guardada como origen en `#selector-origen`, EL Modulo_Logistico DEBERÁ usarla como Direccion_Activa y recordarla entre recargas.
7. MIENTRAS exista una posición GPS de menos de 5 minutos de antigüedad, EL Modulo_Logistico DEBERÁ reutilizarla sin pedir una nueva.

### Requisito 9: Enrutamiento en cascada

**Historia de Usuario:** Como comprador, quiero que si la sucursal más cercana no tiene la pieza se surta de la siguiente, para no quedarme sin refacción.

#### Criterios de Aceptación

1. EL Nucleo_Logistico DEBERÁ agrupar las filas de `productos` por Clave_Parte, cruzarlas con su Sucursal por `refaccionaria_id` y usar Stock_Efectivo y Precio_Efectivo.
2. CUANDO el Nucleo_Logistico resuelve la Oferta de una Clave_Parte, EL Nucleo_Logistico DEBERÁ descartar como candidata toda fila con Stock_Efectivo ≤ 0, de modo que, si la sucursal más cercana no tiene stock, la elección pase a la siguiente sucursal con stock de esa Clave_Parte.
3. EL Catalogo DEBERÁ mostrar exactamente una Oferta por Clave_Parte.
4. SI ninguna sucursal tiene stock de una Clave_Parte, ENTONCES EL Catalogo DEBERÁ mostrar la Oferta de la sucursal más cercana marcada como "Agotado" y ubicarla después de todas las Ofertas con stock.
5. CUANDO la Oferta proviene de otra sucursal porque la más cercana no tiene stock, EL Catalogo DEBERÁ indicar en la tarjeta qué sucursal no tiene stock y desde cuál se surte.
6. SI una fila tiene un `refaccionaria_id` ausente de la lista de Sucursales activas, ENTONCES EL Nucleo_Logistico DEBERÁ excluirla de las candidatas.
7. SI la lista de Sucursales está vacía o no pudo cargarse, ENTONCES EL Catalogo DEBERÁ mostrar por Clave_Parte la fila de menor Precio_Efectivo con stock, sin distancia y con el texto "Envío se calcula en el carrito".
8. DONDE el usuario filtra por una Sucursal ("Ver sus piezas"), EL Catalogo DEBERÁ limitar las Ofertas a esa Sucursal y mostrar un chip removible con su nombre.

### Requisito 10: Selector de optimización del catálogo

**Historia de Usuario:** Como comprador, quiero elegir si priorizo precio total, rapidez o recoger en tienda, para que el catálogo se ordene según lo que me importa.

#### Criterios de Aceptación

1. EL Catalogo DEBERÁ ofrecer en la barra de filtros el selector `#filtro-optimizacion` con tres opciones: "💰 Más Barato Total (Pieza + Envío)", "⚡ Llegada Más Rápida (Refaccionaria más cercana)" y "🏪 Recoger en Mostrador ($0 Envío)".
2. MIENTRAS la Estrategia sea `barato`, EL Catalogo DEBERÁ elegir por Clave_Parte la Sucursal con stock de menor Precio_Efectivo más costo `envio_directo` desde esa Sucursal al Origen_Cliente, y ordenar por ese total ascendente.
3. MIENTRAS la Estrategia sea `rapida`, EL Catalogo DEBERÁ elegir la Sucursal con stock más cercana al Origen_Cliente, ordenar por Km_Facturable ascendente y mostrar el costo `auxilio_vial_express` con su ETA.
4. MIENTRAS la Estrategia sea `recoger`, EL Catalogo DEBERÁ elegir la Sucursal con stock de menor Precio_Efectivo, ordenar por precio ascendente y mostrar envío $0 junto con la distancia a la tienda.
5. CUANDO cambian la Estrategia, el Origen_Cliente o cualquier filtro existente, EL Catalogo DEBERÁ recalcular las Ofertas dentro de `ejecutarFiltros()` sin nuevas consultas a Supabase y conservando los filtros de categoría, vehículo, precio y texto.
6. EL Catalogo DEBERÁ desempatar las Ofertas con criterios secundarios fijos por Estrategia y, al final, por id de producto, para que el orden sea determinista.

### Requisito 11: Mapa en vivo del ecosistema

**Historia de Usuario:** Como conductor, quiero ver en un mapa oscuro las refaccionarias, talleres, vulcanizadoras y grúas cercanas, para ubicar ayuda rápido.

#### Criterios de Aceptación

1. EL AutoTech_App DEBERÁ cargar Leaflet 1.9.4 desde unpkg con los hashes SRI oficiales (`sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=` para el CSS y `sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=` para el JS) y `crossorigin`.
2. EL Mapa_Ecosistema DEBERÁ usar las teselas CartoDB Dark Matter `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png` con la atribución "© OpenStreetMap contributors © CARTO".
3. EL AutoTech_App DEBERÁ abrir `#ecosystem-map-modal`, titulado "🗺️ Mapa en Vivo: Refaccionarias, Talleres, Vulcanizadoras y Grúas", desde el Navbar y desde el Panel_Auxilio.
4. CUANDO `#ecosystem-map-modal` se abre por primera vez, EL Mapa_Ecosistema DEBERÁ crear la instancia de Leaflet y llamar a `invalidateSize()` después de que el modal sea visible.
5. CUANDO `#ecosystem-map-modal` se abre de nuevo, EL Mapa_Ecosistema DEBERÁ reutilizar la instancia existente y volver a llamar a `invalidateSize()`.
6. EL Mapa_Ecosistema DEBERÁ mostrar un marcador personalizado por Giro (🟠 refaccionaria, 🔵 taller, 🟢 vulcanizadora, 🟣 grúa) y un marcador del Origen_Cliente.
7. SI Leaflet no está disponible, ENTONCES EL Mapa_Ecosistema DEBERÁ mostrar un aviso en el área del mapa y mantener operativo el Directorio.

### Requisito 12: Directorio y filtros del ecosistema

**Historia de Usuario:** Como conductor, quiero tarjetas con lo esencial de cada negocio y filtros rápidos, para elegir quién me ayuda.

#### Criterios de Aceptación

1. EL Directorio DEBERÁ listar como `role="list"` las mismas Ubicaciones_Ecosistema del mapa, cada una con su distancia en Km_Facturable desde el Origen_Cliente y su calificación ⭐ promedio con el total de reseñas.
2. EL Directorio DEBERÁ mostrar en cada Sucursal su horario cuando exista y los botones "Ver sus piezas" (filtra el Catalogo por esa Sucursal) y "Recoger aquí $0" (aplica la Estrategia `recoger`, el filtro de esa Sucursal y el destino predeterminado de recoger).
3. EL Directorio DEBERÁ mostrar en cada taller mecánico o eléctrico sus especialidades, horario, el badge "🔥 Abierto 24 Horas" cuando aplique, la insignia "🚐 Servicio Móvil: Va hasta donde se te quedó el carro" o "🏭 Llevar al Taller", y su tarifa base de diagnóstico.
4. DONDE un taller tiene `recibe_piezas_autotech = true`, EL Directorio DEBERÁ mostrar el botón "📦 Enviar mis refacciones a este Taller", que lo fija como Taller_Seleccionado y lo asigna como destino de todos los productos del Carrito.
5. EL Directorio DEBERÁ mostrar en cada vulcanizadora "🚐 Desponchado Móvil a tu GPS" o "🏭 En Local", su atención 24/7 cuando aplique, la distancia y un botón de solicitud (servicio móvil al Carrito si es móvil; llamada telefónica si es en local).
6. EL Directorio DEBERÁ mostrar en cada grúa su tipo (plataforma o arrastre), su atención 24/7, "Banderazo base $" con "$/km" y un botón que traza en el mapa una polilínea en línea recta con el aviso de que la ruta real por calles puede ser mayor.
7. EL Mapa_Ecosistema DEBERÁ ofrecer filtros por Giro y las píldoras "🔥 Solo Abiertos 24 Horas" y "🚐 Solo Servicio Móvil (Van a donde estás)", combinables y con `aria-pressed`.
8. CUANDO cambian los filtros, EL Mapa_Ecosistema DEBERÁ mostrar en Directorio y marcadores exactamente las Ubicaciones_Ecosistema que cumplen todos los filtros activos, con transición animada, y anunciar el número de resultados en una región `aria-live`.
9. EL Directorio DEBERÁ incluir solo Sucursales activas y Establecimientos_Visibles.

### Requisito 13: Reseñas del ecosistema

**Historia de Usuario:** Como conductor, quiero leer y publicar reseñas de 1 a 5 estrellas, para elegir con la experiencia de otros y aportar la mía.

#### Criterios de Aceptación

1. CUANDO el usuario abre las reseñas de una Ubicacion_Ecosistema, EL Modulo_Logistico DEBERÁ mostrar en `#resenas-modal` hasta 20 reseñas de esa ubicación, de la más reciente a la más antigua, con autor, estrellas, comentario, servicio utilizado y fecha.
2. MIENTRAS no haya Usuario_Autenticado, EL Modulo_Logistico DEBERÁ sustituir el formulario de reseña por un aviso con acceso a iniciar sesión.
3. EL Modulo_Logistico DEBERÁ presentar la calificación como un grupo de 5 radios (1 a 5 estrellas) operable con teclado.
4. SI la calificación no es un entero de 1 a 5, ENTONCES EL Modulo_Logistico DEBERÁ rechazar el envío y mostrar el error junto al grupo de estrellas.
5. SI el comentario supera 500 caracteres o el servicio utilizado supera 120, ENTONCES EL Modulo_Logistico DEBERÁ rechazar el envío e indicar el límite.
6. CUANDO una reseña se inserta con éxito, EL Modulo_Logistico DEBERÁ actualizar en pantalla, sin recargar, el promedio a (promedio × total + estrellas) / (total + 1) redondeado a 2 decimales y el total a total + 1, en el modal, el Directorio y el marcador.
7. EL Modulo_Logistico DEBERÁ limitar la escritura de reseñas a un INSERT en `resenas_ecosistema`, sin enviar UPDATE de `calificacion_promedio` ni de `total_resenas`.
8. CUANDO pasan 1.5 segundos desde una publicación exitosa, EL Modulo_Logistico DEBERÁ releer el promedio y el total persistidos y adoptarlos si difieren de los mostrados.
9. SI la base rechaza la inserción por permisos (código 42501 o HTTP 401/403), ENTONCES EL Modulo_Logistico DEBERÁ indicar que las reseñas se habilitan al aplicar la Migracion_Fase4.

### Requisito 14: Registro de negocios

**Historia de Usuario:** Como mecánico, electricista, vulcanizador o dueño de grúa, quiero registrar mi negocio, para aparecer en el mapa y recibir clientes.

#### Criterios de Aceptación

1. EL AutoTech_App DEBERÁ ofrecer `#registro-negocio-modal` para registrar en `establecimientos_servicio` talleres mecánicos, eléctricos automotrices, vulcanizadoras y grúas.
2. MIENTRAS no haya Usuario_Autenticado, EL Modulo_Logistico DEBERÁ mostrar en `#registro-negocio-modal` un aviso con acceso a iniciar sesión y mantener deshabilitado el envío.
3. EL Modulo_Logistico DEBERÁ permitir fijar la ubicación del negocio con el GPS del navegador o eligiendo un punto en el Mapa_Ecosistema.
4. SI falta el nombre, el tipo, la dirección, un teléfono de 10 dígitos o una ubicación válida, o si una tarifa es negativa o no numérica, ENTONCES EL Modulo_Logistico DEBERÁ bloquear el envío e indicar el error en cada campo afectado.
5. CUANDO el Modulo_Logistico inserta un negocio, EL Modulo_Logistico DEBERÁ registrarlo pendiente de verificación (`verificado = false`; si esa columna no existe, `activo = false`), con el `propietario_id` del Usuario_Autenticado, calificación 0 y 0 reseñas.
6. CUANDO el registro se inserta con éxito, EL Modulo_Logistico DEBERÁ informar que el negocio aparecerá en el mapa cuando el equipo de AutoTech lo verifique.
7. SI la base rechaza la inserción por permisos, ENTONCES EL Modulo_Logistico DEBERÁ indicar que el registro se habilita al aplicar la Migracion_Fase4.

### Requisito 15: Los 3 caminos del conductor varado

**Historia de Usuario:** Como conductor varado, quiero tres caminos claros según mi situación y presupuesto, para resolver la falla sin perder tiempo.

#### Criterios de Aceptación

1. EL Panel_Auxilio DEBERÁ estar en la sección `#auxilio-vial` y ser accesible desde el Navbar, el Mapa_Ecosistema y el Carrito.
2. CUANDO el usuario elige el Camino 1, "🩺 No sé qué falla tiene mi carro - Diagnóstico Mecánico Móvil", EL Panel_Auxilio DEBERÁ obtener el GPS, listar los talleres mecánicos y eléctricos con servicio móvil cotizados con `tarifa_base_servicio + Km_Facturable × costo_por_km` (distancia del Establecimiento al GPS) y permitir agregar el elegido como Servicio_Adicional de diagnóstico con escáner.
3. CUANDO el usuario elige el Camino 2, "🛻 Paquete Completo: Grúa al Taller + Refacción al Taller", EL Panel_Auxilio DEBERÁ permitir elegir un taller del mapa o de la lista, asignarlo como destino de todos los productos del Carrito y agregar a la misma orden la grúa del GPS a ese taller.
4. CUANDO el usuario elige el Camino 3, "🏠 Presupuesto Limitado: Solo Grúa a mi Casa", EL Panel_Auxilio DEBERÁ usar el GPS como origen y "Casa" como destino predeterminado (o cualquier dirección guardada o punto del mapa), calcular la distancia con Haversine, mostrar por grúa el desglose "Banderazo + Km × Tarifa" y abrir un checkout solo con la grúa, sin piezas.
5. SI el GPS no está disponible en un camino, ENTONCES EL Panel_Auxilio DEBERÁ ofrecer como ubicación del vehículo una dirección guardada o un punto del mapa, indicarlo en la cotización y bloquear la contratación con Coordenadas_Referencia.
6. EL Panel_Auxilio DEBERÁ ordenar los proveedores de cada camino por total ascendente y, en empate, por distancia.
7. CUANDO el usuario pide la ruta de un camino con grúa, EL Mapa_Ecosistema DEBERÁ trazar una polilínea recta del origen al destino con el aviso de que es una aproximación.

### Requisito 16: Carrito multi-destino

**Historia de Usuario:** Como comprador o mecánico, quiero enviar cada refacción a un destino distinto y ver el costo agrupado, para coordinar entregas a casa, taller o mostrador en una sola orden.

#### Criterios de Aceptación

1. EL Carrito DEBERÁ mostrar por producto un selector compacto de Destino_Item con etiqueta accesible y estas opciones: "📍 Mi GPS (Auxilio Vial Express)", cada ubicación guardada (🏠, o 🔧 si su alias contiene "taller" o "mecánico"), "🏭 {Taller_Seleccionado}" cuando exista y "🏪 Recoger en Mostrador $0".
2. SI una ubicación guardada no tiene coordenadas válidas, ENTONCES EL Carrito DEBERÁ mostrarla deshabilitada con el motivo.
3. CUANDO se agrega un producto, EL Carrito DEBERÁ asignarle el Destino_Item predeterminado: `recoger_tienda` si la Estrategia es `recoger` o el usuario eligió "Recoger aquí"; `gps` si la Estrategia es `rapida`; la Direccion_Activa en los demás casos; y `gps` si no hay Direccion_Activa.
4. EL Carrito DEBERÁ agrupar los productos en Sub_Ordenes, una por par (Destino_Item, Sucursal de origen), con la Modalidad del destino (`gps` → `auxilio_vial_express`; `direccion_guardada` o `taller` → `envio_directo`; `recoger_tienda` → `recoger_tienda`) y el costo del Requisito 7 calculado con la distancia de la Sucursal al destino.
5. EL Carrito DEBERÁ mostrar el Resumen_Pedido: cada Sub_Orden (origen → destino, Km_Facturable, Modalidad y costo), cada Servicio_Adicional con su desglose, subtotal de refacciones, subtotal de envíos, subtotal de servicios, IVA 16% sobre la suma de esos tres subtotales y Gran_Total.
6. SI una Sub_Orden con destino `gps` no cuenta con una posición GPS real, ENTONCES EL Carrito DEBERÁ marcarla y bloquear el pago hasta obtener el GPS o cambiar el destino.
7. EL Carrito DEBERÁ guardar destinos y Servicios_Adicionales en `localStorage` con la caducidad existente de 7 días, y asignar el destino predeterminado a los productos de carritos guardados antes de esta fase.
8. EL Carrito DEBERÁ exponer en `window.CartModule` las funciones `asignarDestinoATodos`, `cambiarDestinoItem`, `agregarServicio` y `quitarServicio`.

### Requisito 17: Checkout multi-destino

**Historia de Usuario:** Como comprador, quiero que el pedido se guarde con todas sus sub-órdenes y servicios a precios vigentes, para que cada entrega se ejecute correctamente.

#### Criterios de Aceptación

1. CUANDO el usuario confirma el pedido, EL Carrito DEBERÁ revalidar el stock con el comportamiento existente y releer de Supabase los precios de los productos y las tarifas de los proveedores de cada Servicio_Adicional.
2. SI algún precio o tarifa releído difiere del mostrado, ENTONCES EL Carrito DEBERÁ actualizar el carrito con los valores vigentes, mostrar los cambios y detener el pago hasta una nueva confirmación.
3. CUANDO precios y stock están vigentes, EL Carrito DEBERÁ insertar una fila en `pedidos` con subtotales, impuestos, total y una instantánea JSON del pedido en `items`; una fila en `sub_ordenes_envio` por Sub_Orden y por Servicio_Adicional; y una fila en `pedido_items` por producto y por servicio, cada una ligada a su sub-orden.
4. EL Carrito DEBERÁ admitir pedidos solo de Servicios_Adicionales, sin productos.
5. SI una columna de la Migracion_Fase4 no existe (PGRST204 o 42703) o una restricción CHECK rechaza un valor nuevo (23514), ENTONCES EL Carrito DEBERÁ reintentar la inserción con el payload compatible con el esquema actual.
6. SI falla una inserción posterior a la del pedido, ENTONCES EL Carrito DEBERÁ eliminar el pedido creado (borrado en cascada) e informar el error.
7. CUANDO el pedido se confirma, EL Carrito DEBERÁ retirar del carrito lo pagado, conservar los productos no incluidos en un pago solo de servicios y mostrar el número de pedido.
8. EL Carrito DEBERÁ conservar `selectDeliveryMethod('tienda')` con el significado "Recoger todo en mostrador" (todos los destinos a `recoger_tienda`) y `selectDeliveryMethod('domicilio')` con el significado "Entregar según el destino de cada producto".
9. EL AutoTech_App DEBERÁ mostrar en el historial de pedidos etiquetas para los métodos de entrega `multi_destino`, `tienda` y `solo_servicios`.

### Requisito 18: Modo Mecánico

**Historia de Usuario:** Como mecánico, quiero armar un presupuesto formal con refacciones, envíos y mi mano de obra, para enviarlo a mi cliente por WhatsApp o imprimirlo.

#### Criterios de Aceptación

1. EL Modo_Mecanico DEBERÁ ofrecer en el Carrito el bloque plegable "🔧 Presupuesto para mi Cliente" con el campo "Mano de Obra ($ MXN)" y la opción de aplicar IVA a la mano de obra.
2. CUANDO el usuario activa "📋 Generar / Copiar Cotización para Cliente", EL Modo_Mecanico DEBERÁ generar la Cotizacion_Cliente con refacciones, envíos, servicios, mano de obra, subtotal, una línea de IVA 16% que nombre los conceptos gravados y el total en MXN.
3. CUANDO la Cotizacion_Cliente está generada, EL Modo_Mecanico DEBERÁ copiarla al portapapeles con la Clipboard API.
4. SI la Clipboard API no está disponible o falla, ENTONCES EL Modo_Mecanico DEBERÁ copiar el texto con un `textarea` temporal y `document.execCommand('copy')`.
5. SI ambos métodos de copia fallan, ENTONCES EL Modo_Mecanico DEBERÁ mostrar el texto seleccionado en `#cotizacion-preview` para copia manual.
6. CUANDO el usuario activa "🖨️ Imprimir", EL Modo_Mecanico DEBERÁ imprimir solo la Cotizacion_Cliente.
7. SI la mano de obra no es un número finito mayor o igual a 0, ENTONCES EL Modo_Mecanico DEBERÁ indicar el error y omitir la generación.
8. EL Modo_Mecanico DEBERÁ limitar la mano de obra a la Cotizacion_Cliente, sin agregarla al pedido persistido.

### Requisito 19: Migración de base de datos de la Fase 4

**Historia de Usuario:** Como administrador de la base de datos, quiero todos los cambios de BD en un solo script revisable e idempotente, para aplicarlos a mano con control.

#### Criterios de Aceptación

1. EL Agente_Ejecutor DEBERÁ entregar los objetos nuevos de BD en el archivo nuevo `supabase_fase4_migration.sql`, idempotente (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`, `CREATE OR REPLACE`) y envuelto en una transacción.
2. MIENTRAS ejecuta este plan, EL Agente_Ejecutor DEBERÁ limitar el acceso a la base en vivo a lecturas GET, sin POST, PATCH, DELETE ni DDL.
3. LA Migracion_Fase4 DEBERÁ documentar, comentado, el DDL descubierto de `establecimientos_servicio` y `resenas_ecosistema` y las columnas en vivo de `refaccionarias`, para que el repositorio refleje las 20 tablas.
4. LA Migracion_Fase4 DEBERÁ agregar a `resenas_ecosistema` un CHECK de `estrellas` entre 1 y 5 y un CHECK de destino único (exactamente uno de `refaccionaria_id` y `establecimiento_id`).
5. LA Migracion_Fase4 DEBERÁ crear políticas RLS de lectura pública de reseñas, de inserción de reseñas solo para `authenticated` con `user_id = auth.uid()`, y de inserción de negocios solo para `authenticated` con `propietario_id = auth.uid()`, pendientes de verificación y sin calificación previa.
6. LA Migracion_Fase4 DEBERÁ agregar `establecimientos_servicio.verificado`, con `true` para las filas existentes y `false` como valor por defecto de las nuevas.
7. LA Migracion_Fase4 DEBERÁ crear un trigger que recalcule `calificacion_promedio` y `total_resenas` de la ubicación afectada tras cada INSERT, UPDATE o DELETE en `resenas_ecosistema`, conservando como base histórica los valores sembrados.
8. LA Migracion_Fase4 DEBERÁ agregar las columnas que ligan servicios y sub-órdenes: `pedidos.subtotal_servicios`; `sub_ordenes_envio.tipo_suborden`, `refaccionaria_id`, `establecimiento_id`, `origen_lat` y `origen_lng`; y `pedido_items.tipo_item` y `establecimiento_id`.
9. LA Migracion_Fase4 DEBERÁ sincronizar en UPDATE los pares `stock`/`stock_actual`, `precio`/`precio_venta_publico` y `modelo_ano`/`anos_compatible` copiando la columna modificada a su pareja, y alinear una vez los valores existentes.
10. LA Migracion_Fase4 DEBERÁ incluir, comentadas y marcadas como "propuesta por validar", las mejoras no solicitadas detectadas: política UPDATE de `refaccionarias`, acceso anónimo total a `mensajes_chat`, rol `taller_afiliado` ausente del CHECK de `profiles`, default inválido de `carrito_items.destino_tipo` y RPC transaccional de pedido.

### Requisito 20: Seguridad

**Historia de Usuario:** Como responsable de la plataforma, quiero que ningún texto de usuarios o de la base pueda inyectar código, para proteger a clientes y negocios.

#### Criterios de Aceptación

1. EL AutoTech_App DEBERÁ pasar por escapeHTML todo texto de la base o del usuario que se inserte con `innerHTML`, incluidos reseñas, nombres de negocio, direcciones, alias, nombres de producto, mensajes del chat y textos de toasts.
2. EL Nucleo_Logistico DEBERÁ implementar escapeHTML de modo que reemplace `&`, `<`, `>`, `"` y `'` por entidades HTML y convierta `null` o `undefined` en cadena vacía.
3. EL AutoTech_App DEBERÁ construir con argumentoInline todo argumento de texto de un handler `on*` en línea, y con `Number()` validado todo argumento numérico.
4. EL Modulo_Logistico DEBERÁ permitir publicar reseñas y registrar negocios solo a un Usuario_Autenticado.
5. EL AutoTech_App DEBERÁ reutilizar el `supabaseClient` de `app.js` en los módulos nuevos, sin copiar la anon key ni otras credenciales a archivos nuevos.
6. EL Directorio DEBERÁ construir los enlaces `tel:` solo con los dígitos del teléfono.

### Requisito 21: Accesibilidad

**Historia de Usuario:** Como usuario de teclado, de lector de pantalla o con sensibilidad al movimiento, quiero usar todas las funciones nuevas, para no quedar excluido.

#### Criterios de Aceptación

1. MIENTRAS el sistema indique `prefers-reduced-motion: reduce`, EL AutoTech_App DEBERÁ desactivar animaciones y transiciones decorativas, cerrar los modales sin animación de salida y mostrar los contadores directamente en su valor final.
2. EL AutoTech_App DEBERÁ marcar cada Dialogo_Nuevo con `role="dialog"`, `aria-modal="true"` y `aria-labelledby` apuntando a su título.
3. CUANDO un Dialogo_Nuevo se abre, EL Motor_Movimiento DEBERÁ mover el foco a su primer control, mantener el ciclo de Tab dentro del diálogo y cerrarlo con Escape.
4. CUANDO un Dialogo_Nuevo se cierra, EL Motor_Movimiento DEBERÁ devolver el foco al elemento que lo abrió.
5. CUANDO el usuario presiona Escape con un Modal_Animado existente abierto, EL Motor_Movimiento DEBERÁ cerrarlo con su función de cierre original.
6. EL Mapa_Ecosistema DEBERÁ exponer el estado de cada píldora de filtro con `aria-pressed`.
7. EL AutoTech_App DEBERÁ dar etiqueta accesible a los selectores de Estrategia, de origen y de Destino_Item.
8. EL AutoTech_App DEBERÁ anunciar en regiones `aria-live="polite"` los resultados de filtros del Directorio, el estado de reseñas y registros, la información de rutas y los avisos de destinos del Carrito.

### Requisito 22: Rendimiento

**Historia de Usuario:** Como usuario en un teléfono de gama media, quiero que las animaciones y el mapa no traben la página, para navegar con fluidez.

#### Criterios de Aceptación

1. EL AutoTech_App DEBERÁ limitar las animaciones y transiciones nuevas a `transform` y `opacity`, con una única excepción: `textShine`, que anima `background-position` del título del Hero.
2. EL AutoTech_App DEBERÁ cargar el script de Leaflet con `defer`.
3. EL Mapa_Ecosistema DEBERÁ crear la instancia de Leaflet solo al abrir `#ecosystem-map-modal` por primera vez.
4. EL Modulo_Logistico DEBERÁ conservar en caché Sucursales y Establecimientos durante 5 minutos y compartir una sola petición en curso entre llamadas simultáneas.
5. EL Catalogo DEBERÁ cargar las imágenes de las tarjetas con `loading="lazy"`.

### Requisito 23: Pruebas y verificación

**Historia de Usuario:** Como desarrollador, quiero pruebas automáticas sin dependencias, para detectar regresiones de lógica, de IDs y de contratos entre módulos.

#### Criterios de Aceptación

1. EL Nucleo_Logistico DEBERÁ contener toda la lógica pura de la fase (Haversine, tarifas, cascada, ordenamientos, agrupación en Sub_Ordenes, IVA, cotizaciones de grúa y mecánico, texto de la Cotizacion_Cliente, escapeHTML y validaciones) sin acceso al DOM, sin Supabase y sin imports.
2. LA Suite_Pruebas DEBERÁ usar solo `node:test` y `node:assert`, sin dependencias npm, y `node --test tests/` DEBERÁ ejecutar todas sus pruebas en Node 24 mediante el agregador `tests/index.js`.
3. LA Suite_Pruebas DEBERÁ verificar cada propiedad de corrección del Nucleo_Logistico con al menos 100 casos de un generador pseudoaleatorio con semilla fija, y reportar la semilla y el caso cuando una propiedad falle.
4. LA Suite_Pruebas DEBERÁ incluir `tests/dom-ids.test.mjs`, que verifica que cada `getElementById('literal')` de los JS de la raíz exista en `index.html` o en una allowlist de IDs creados dinámicamente, que cada ID de la allowlist se cree en algún JS y que los IDs de `index.html` sean únicos.
5. LA Suite_Pruebas DEBERÁ incluir `tests/contratos-modulos.test.mjs`, que verifica que cada `window.<Modulo>.<funcion>` usada en `index.html` o en los JS esté exportada por su módulo, que cada import con nombre entre módulos locales exista como export y que cada función global usada en handlers en línea esté asignada en `window`.
6. CUANDO el Agente_Ejecutor termina una tarea, EL Agente_Ejecutor DEBERÁ ejecutar `node --check` sobre cada archivo JS que tocó y las pruebas que indique la tarea.
7. CUANDO el Agente_Ejecutor ejecuta la verificación final, EL Agente_Ejecutor DEBERÁ ejecutar sin fallos `node --check` en `app.js`, `auth.js`, `cart.js`, `customer-profile.js`, `inventory-excel.js`, `logistics-ecosystem.js`, `logistics-core.js`, `ui-motion.js` y los JS de `tests/`, además de `node --test tests/`.

### Requisito 24: Compatibilidad con lo existente

**Historia de Usuario:** Como equipo, quiero que la Fase 4 no rompa nada de las fases anteriores, para entregar sin regresiones.

#### Criterios de Aceptación

1. EL AutoTech_App DEBERÁ conservar todos los IDs existentes de `index.html` sin renombrarlos; la única eliminación permitida es el `id="nuevo-ano"` duplicado.
2. EL AutoTech_App DEBERÁ conservar los handlers en línea existentes y las APIs `window.AuthModule`, `window.CartModule`, `window.ProfileModule`, `window.ERPModule` y las funciones globales de `app.js` (`seleccionarCategoria`, `ejecutarFiltros`, `toggleNuevoModal`, `guardarNuevaRefaccion`, `toggleChat`, `enviarMensaje` y `_addToCartFromHTML`).
3. EL Modulo_Logistico DEBERÁ exponer en `window.LogisticsModule` todas las funciones del Nucleo_Logistico y las propias.
4. EL AutoTech_App DEBERÁ exportar desde su módulo toda función que se invoque desde un handler en línea a través de `window.<Modulo>`.
5. EL AutoTech_App DEBERÁ entregarse sin placeholders ni comentarios TODO en el código nuevo o modificado.
