# Implementation Plan

- [x] 1. Infraestructura: Edge Function y módulo base
  - Crear `ai-agent.js` con la clase/módulo `window.AIAgentModule` y su estructura de chat (Req. 2.1–2.4).
  - Implementar la llamada a la Edge Function `asesor-ia` con la sesión de Supabase Auth adjunta (Req. 1.1–1.3).
  - Añadir el indicador de carga y el botón de cancelar (Req. 2.3).
  - Añadir `<script type="module" src="ai-agent.js">` en `index.html` sin modificar el botón flotante existente.
  - Verificar con `node --check ai-agent.js` y confirmar que el chat abre/cierra correctamente.
  - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3, 2.4_

- [x] 2. Herramientas de catálogo y filtros (Function Calling, grupo 1)
  - Implementar `buscar_refacciones_multirefaccionaria` usando `window.LogisticsModule.construirCatalogoOfertas` (Req. 3.1).
  - Implementar `evaluar_condiciones_precio` (Req. 3.2).
  - Implementar `diagnosticar_falla_y_recomendar_kit` con tabla de síntomas codificada (Req. 3.3).
  - Implementar `controlar_interfaz_catalogo` manipulando los inputs del DOM y scroll a `#catalogo` (Req. 3.11).
  - Implementar `abrir_modal_interfaz` (Req. 3.12).
  - Escribir pruebas unitarias para las 5 herramientas en `tests/agente-ia.test.mjs` (Req. 7.1, 7.4).
  - _Requirements: 3.1, 3.2, 3.3, 3.11, 3.12, 7.1, 7.4_

- [x] 3. Herramientas de ubicación y perfil (Function Calling, grupo 2)
  - Implementar `obtener_ubicacion_actual_gps` (Req. 3.4).
  - Implementar `gestionar_perfil_y_garage_ia` (Req. 3.5).
  - Implementar `buscar_servicios_ecosistema` (Req. 3.6).
  - Implementar `cotizar_servicio_grua_o_mecanico` (Req. 3.7).
  - Escribir pruebas unitarias; toda coordenada con etiqueta `[coordenadas simuladas]` (Req. 7.1, 7.3, 7.4).
  - _Requirements: 3.4, 3.5, 3.6, 3.7, 7.1, 7.3, 7.4_

- [x] 4. Herramientas de carrito y checkout (Function Calling, grupo 3)
  - Implementar `armar_pedido_multidestino` (Req. 3.8).
  - Implementar `calcular_cotizacion_y_desglose` con la tarifa del 5% (Req. 3.9).
  - Implementar `ejecutar_cobro_y_despacho` con bloqueo hasta autorización explícita (Req. 3.10).
  - Implementar la Tarjeta de Pre-Orden en el chat (Req. 4.1–4.3).
  - Escribir pruebas de integración que verifiquen que `confirmCheckout` no se llama sin autorización (Req. 7.2, 7.4).
  - _Requirements: 3.8, 3.9, 3.10, 4.1, 4.2, 4.3, 7.2, 7.4_

- [x] 5. Auxilio vial: los 3 caminos desde el agente
  - Conectar las herramientas de los grupos 2 y 3 con la lógica de los Caminos 1, 2 y 3 del Panel de Auxilio Vial (Req. 5.1–5.3).
  - Verificar que el agente pide GPS explícito cuando el servicio lo requiere (Req. 5.2).
  - Implementar el Camino 3 con `abrirCheckoutSoloServicios` o con el fallback al modal del carrito (Req. 5.3).
  - Escribir pruebas unitarias con stubs de GPS y de establecimientos simulados (Req. 7.1, 7.3).
  - _Requirements: 5.1, 5.2, 5.3, 7.1, 7.3_

- [x] 6. Voz y visión
  - Implementar `entrada_por_voz_manos_sucias` con `webkitSpeechRecognition`, ocultando el botón en contexto inseguro (Req. 3.13, 6.1, 6.2).
  - Implementar `reconocimiento_visual_pieza_o_vin` con carga de imagen en el chat y base64 a Gemini (Req. 3.14).
  - Escribir pruebas unitarias simulando contexto seguro/inseguro y API de reconocimiento disponible/no disponible (Req. 7.1, 7.4).
  - _Requirements: 3.13, 3.14, 6.1, 6.2, 7.1, 7.4_

- [x] 7. Checkpoint final
  - Ejecutar `node --test tests/agente-ia.test.mjs` y `node --test tests/*.test.mjs`; todas deben pasar.
  - Ejecutar `node --check ai-agent.js` y todos los módulos existentes.
  - Revisar que la clave de Gemini no aparece en ningún archivo del repositorio.
  - Actualizar `PLAN_MAESTRO_AUTOTECH.md` con el estado de la Fase 5.
  - _Requirements: 1.1, 7.1, 7.2, 7.3, 7.4_
