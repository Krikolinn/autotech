# Implementation Plan

- [ ] 1. Aplicar la migración de la Fase 4 a Supabase
  - Hacer un respaldo previo de las tablas afectadas (`refaccionarias`, `establecimientos_servicio`, `resenas_ecosistema`, `pedidos`, `sub_ordenes_envio`, `pedido_items`).
  - Aplicar `supabase_fase4_migration.sql` en el SQL Editor de Supabase.
  - Verificar que las columnas nuevas existen, el trigger `trg_resenas_recalcular` está activo y las políticas funcionan.
  - Confirmar que el checkout inserta con las columnas nuevas sin caer al payload base.
  - Registrar el resultado en el PLAN_MAESTRO.
  - _Requirements: 1.1, 1.2, 1.3_

- [ ] 2. Endurecer la seguridad RLS en Supabase
  - Revisar y restringir las políticas de `productos`, `productos_costos`, `lotes_importacion_excel`, `movimientos_inventario` y `refaccionarias` (INSERT) para que solo acepten roles `empleado` / `admin_refaccionaria` / `superadmin`.
  - Impedir que un usuario cambie su propio `rol` en `profiles`.
  - Confirmar con GET anónimo si las vistas exponen datos sensibles; si es así, aplicar `security_invoker = true`.
  - Restringir `mensajes_chat` a `user_id = auth.uid()`.
  - Documentar cada cambio de política en el PLAN_MAESTRO.
  - _Requirements: 2.1, 2.2, 2.3, 2.4_

- [ ] 3. Rotar y desplegar la Edge Function `asesor-ia`
  - Generar una nueva clave de Gemini en Google AI Studio.
  - Guardar la nueva clave en los secrets de Supabase (Supabase Dashboard → Edge Functions → Secrets).
  - Desplegar la Edge Function `asesor-ia` con `supabase functions deploy asesor-ia`.
  - Verificar con `grep` que `app.js` no contiene la clave de Gemini.
  - Actualizar el comentario de `app.js` sobre la rotación completa.
  - Probar una llamada real desde el chat con sesión.
  - _Requirements: 3.1, 3.2, 3.3_

- [ ] 4. Configurar los datos del negocio
  - Solicitar al equipo de AutoTech: política de garantía, contacto, URL de privacidad y URL de términos.
  - Llenar `CONFIG_NEGOCIO` en `config-publica.js`.
  - Actualizar las secciones `#garantias` y `#contacto` de `index.html`.
  - Restringir los orígenes permitidos de la clave de MapTiler al dominio de producción.
  - _Requirements: 4.1, 4.2, 4.3_

- [x] 5. Integrar el Agente IA con el catálogo en vivo
  - Exponer `window._filasProductos` en `app.js` (asignar `filasProductos` tras `cargarProductos()`) o añadir `obtenerFilasProductos()` a `window.LogisticsModule`.
  - Verificar que `buscar_refacciones_multirefaccionaria` del agente devuelve resultados coherentes con el catálogo visible.
  - Ejecutar las pruebas existentes para confirmar que no hay regresiones.
  - _Requirements: 5.1, 5.2_

- [ ] 6. Pruebas end-to-end reales
  - Compra real con sesión: carrito → destinos → checkout → inserción en Supabase con columnas nuevas.
  - Conversación real con el Agente IA: búsqueda → pre-orden → autorizar → checkout.
  - Publicar una reseña real y verificar el recálculo del trigger.
  - Registrar un negocio real y verificar que queda `verificado = false`.
  - Documentar cada prueba con capturas o registros en el PLAN_MAESTRO.
  - _Requirements: 6.1, 6.2, 6.3, 6.4_

- [ ] 7. Actualizar el PLAN_MAESTRO y cerrar la Fase 6
  - Actualizar el bloque "ESTADO DE LA FASE 6" con fecha de cierre, resultados de cada tarea y errores encontrados.
  - Confirmar que todas las pruebas automatizadas siguen en verde.
  - Marcar las 7 tareas como completadas en `tasks.md`.
  - _Requirements: 7.1_
