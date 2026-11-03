# Requirements: Fase 5 — Agente IA Transaccional Autónomo 2.0

## Introducción

La Fase 5 convierte el botón flotante "Asesor IA" existente en un **Agente Ejecutor** completo: `ai-agent.js` (`window.AIAgentModule`). El agente usa Gemini con Function Calling para controlar el DOM, leer el catálogo, armar pedidos multi-destino, cotizar servicios de auxilio vial y ejecutar el checkout dentro de AutoTech Pro, siempre con aprobación explícita del usuario antes de cobrar.

La clave de Gemini vive en la Edge Function `asesor-ia` (Supabase Functions), nunca en el navegador. La Fase 4 ya provee `logistics-core.js`, `logistics-ecosystem.js`, `window.CartModule` y `window.LogisticsModule` como base; la Fase 5 los consume sin modificarlos.

---

## Requirements

### 1. Infraestructura y seguridad de la clave de API

**Requirement 1.1**
El agente invoca Gemini únicamente a través de la Edge Function `asesor-ia` desplegada en Supabase Functions. Nunca escribe la clave de Gemini en código del navegador.

**Requirement 1.2**
Si la Edge Function no está desplegada o devuelve un error de autenticación, el chat muestra un aviso claro y no interrumpe el resto de la página.

**Requirement 1.3**
La sesión de usuario de Supabase Auth se adjunta a cada llamada a la Edge Function para que la función pueda distinguir usuarios y aplicar límites de uso.

### 2. Interfaz del chat

**Requirement 2.1**
El chat abre y cierra con el botón flotante "Asesor IA" existente (`#ai-chat-toggle`), sin reemplazarlo ni duplicarlo.

**Requirement 2.2**
Los mensajes del usuario y del agente se renderizan con escape de HTML. El historial de la conversación se mantiene durante la sesión; al cerrar la página se descarta.

**Requirement 2.3**
Mientras el agente está procesando se muestra un indicador visible (puntos de carga o spinner). El usuario puede cancelar una llamada en curso.

**Requirement 2.4**
El chat es accesible: `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, ciclo de Tab, cierre con Escape y devolución del foco al botón que lo abrió.

### 3. Herramientas autónomas (Function Calling)

El agente dispone de exactamente 14 herramientas. Todas son llamadas en el navegador excepto la comunicación con Gemini, que va a la Edge Function.

**Requirement 3.1 — buscar_refacciones_multirefaccionaria**
Consulta `window.LogisticsModule.construirCatalogoOfertas` con los filtros recibidos. Devuelve las ofertas ordenadas según el parámetro `ordenar_por` (`menor_costo_total_con_envio`, `mas_cercana_rapida` o `menor_precio_pieza`).

**Requirement 3.2 — evaluar_condiciones_precio**
Aplica reglas del usuario (ej. `precio_maximo`) a una lista de ítems y devuelve ítems aprobados y descartados con sus motivos.

**Requirement 3.3 — diagnosticar_falla_y_recomendar_kit**
Recibe síntomas en texto libre y el vehículo del garage, y devuelve una lista de piezas sugeridas con sus categorías para que el agente las busque con la herramienta 3.1.

**Requirement 3.4 — obtener_ubicacion_actual_gps**
Llama a `window.LogisticsModule.resolverOrigen` con el modo `gps` y la posición actual del navegador. Solo se ejecuta si el usuario lo pide explícitamente; nunca en el inicio del chat.

**Requirement 3.5 — gestionar_perfil_y_garage_ia**
Lee y escribe en `window.ProfileModule` (garage y direcciones). Las escrituras requieren sesión activa; sin sesión devuelve un error descriptivo.

**Requirement 3.6 — buscar_servicios_ecosistema**
Filtra `window.LogisticsModule.filtrarDirectorio` por tipo, `solo24h` y `soloMovil`, y ordena los resultados por distancia al origen del cliente.

**Requirement 3.7 — cotizar_servicio_grua_o_mecanico**
Usa `window.LogisticsModule.calcularTarifaEnvio` y los datos del establecimiento para calcular el total. No crea ningún pedido.

**Requirement 3.8 — armar_pedido_multidestino**
Invoca `window.CartModule.agregarAlCarrito`, `asignarDestinoATodos`, `cambiarDestinoItem` y `agregarServicio` para construir el carrito sin hacer checkout.

**Requirement 3.9 — calcular_cotizacion_y_desglose**
Usa `window.LogisticsModule.calcularResumenPedido` con el carrito actual. Aplica la tarifa de plataforma del 5% como línea separada del desglose. Devuelve subtotales, IVA y gran total.

**Requirement 3.10 — ejecutar_cobro_y_despacho**
Solo se ejecuta después de que el usuario ve la Tarjeta de Pre-Orden y confirma. Llama a `window.CartModule.confirmCheckout`. No descuenta inventario (ya lo hace el checkout).

**Requirement 3.11 — controlar_interfaz_catalogo**
Manipula los filtros del DOM (`#search-input`, `#filtro-marca-pieza`, `#filtro-precio-max`, etc.) y hace scroll a `#catalogo`.

**Requirement 3.12 — abrir_modal_interfaz**
Abre `'carrito'`, `'mi_cuenta'` (con tab opcional), `'mapa_ecosistema'` o `'erp_admin'` llamando a las funciones de `window.CartModule`, `window.AuthModule`, `window.LogisticsModule` y `window.ERPModule`.

**Requirement 3.13 — entrada_por_voz_manos_sucias**
Activa `webkitSpeechRecognition` en español. Si la API no está disponible, muestra un aviso y no bloquea el chat de texto.

**Requirement 3.14 — reconocimiento_visual_pieza_o_vin**
Acepta una imagen adjunta en el chat (PNG/JPEG, máx 4 MB), la convierte a base64 y la incluye en la llamada a Gemini como `inline_data`. El agente describe la pieza o el VIN y lanza automáticamente la herramienta 3.1.

### 4. Tarjeta de Pre-Orden (Human-in-the-Loop)

**Requirement 4.1**
Antes de ejecutar el cobro, el agente renderiza una Tarjeta de Pre-Orden dentro del chat con: lista de refacciones aprobadas (refaccionaria elegida y motivo), lista de descartadas con botón para aceptar alternativa, desglose por sub-orden (origen → destino, km, modalidad, costo), desglose financiero (subtotal piezas, subtotal envíos, subtotal servicios, tarifa 5%, IVA 16%, gran total) y dos botones: "✅ Autorizar Compra y Envíos" y "✏️ Modificar Pedido".

**Requirement 4.2**
El botón "Autorizar" solo activa la herramienta `ejecutar_cobro_y_despacho` (Req. 3.10). Hasta que el usuario pulsa ese botón, ninguna operación de cobro ocurre.

**Requirement 4.3**
Si el usuario pulsa "Modificar Pedido", el chat muestra opciones para cambiar destinos, quitar ítems o ajustar cantidades, recalcula con la herramienta 3.9 y presenta una nueva Tarjeta de Pre-Orden.

### 5. Integración con auxilio vial (Los 3 Caminos)

**Requirement 5.1**
El agente reconoce los 3 escenarios de conductor varado de la Sección 5 del PLAN_MAESTRO y usa las herramientas 3.6, 3.7 y 3.8 para armar cada camino.

**Requirement 5.2**
Si el usuario no tiene GPS confirmado y el servicio lo requiere, el agente pide explícitamente que active el GPS (herramienta 3.4) antes de cotizar; no usa Monterrey Centro como sustituto.

**Requirement 5.3**
Para el Camino 3 (solo grúa a casa), el agente usa `window.CartModule.abrirCheckoutSoloServicios` si existe; si no, arma el carrito con solo el servicio y abre el modal del carrito.

### 6. Reconocimiento de voz (Req. 3.13)

**Requirement 6.1**
El botón de voz solo está visible en contexto seguro (`isSecureContext === true`). En contexto inseguro se oculta sin lanzar errores.

**Requirement 6.2**
Al reconocer texto, el contenido se coloca en el campo de entrada del chat sin enviarlo automáticamente; el usuario revisa y decide enviar.

### 7. Pruebas

**Requirement 7.1**
Cada herramienta tiene al menos una prueba unitaria en `tests/agente-ia.test.mjs` con entradas simuladas. Las llamadas a Gemini y a Supabase se reemplazan por stubs deterministas.

**Requirement 7.2**
Las pruebas de integración verifican la Tarjeta de Pre-Orden: que no se llama a `confirmCheckout` sin autorización explícita del usuario.

**Requirement 7.3**
Toda coordenada en las pruebas lleva la etiqueta `[coordenadas simuladas]`.

**Requirement 7.4**
`node --test tests/agente-ia.test.mjs` pasa en verde antes de marcar cualquier tarea como completa.
