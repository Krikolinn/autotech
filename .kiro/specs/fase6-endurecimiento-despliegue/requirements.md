# Requirements: Fase 6 — Endurecimiento, Despliegue y Producción

## Introducción

Las Fases 1 a 5 están completas: el marketplace funciona con logística, ecosistema, carrito multi-destino, mapa, ERP y Agente IA. Esta Fase 6 cierra los pendientes de producción acumulados en los bloques de estado del PLAN_MAESTRO: endurecimiento de seguridad en Supabase, despliegue de la migración SQL, rotación de la clave de Gemini expuesta, configuración del negocio y pruebas end-to-end reales.

La Fase 6 **no añade nuevas funcionalidades**: aplica, valida y endurece lo que ya está implementado. Toda escritura a Supabase queda restringida por rol; la migración de la Fase 4 se aplica; las claves expuestas se rotan; y la configuración del negocio se completa con datos reales confirmados por el equipo de AutoTech.

---

## Requirements

### 1. Aplicación de la migración de la Fase 4

**Requirement 1.1**
Aplicar a mano `supabase_fase4_migration.sql` en el SQL Editor de Supabase, con un respaldo previo de las tablas afectadas (`refaccionarias`, `establecimientos_servicio`, `resenas_ecosistema`, `pedidos`, `sub_ordenes_envio`, `pedido_items`).

**Requirement 1.2**
Verificar tras la migración que: las columnas nuevas existen (`verificado`, `tipo_suborden`, `refaccionaria_id`, `establecimiento_id`, `origen_lat`, `origen_lng`, `tipo_item`, `subtotal_servicios`, `resenas_base_total`, `resenas_base_suma`); el trigger `trg_resenas_recalcular` está activo; las políticas de lectura e INSERT de reseñas y establecimientos funcionan; y el checkout inserta en las tablas con las columnas nuevas sin caer al payload base.

**Requirement 1.3**
Registrar el resultado de la migración en el PLAN_MAESTRO: fecha de aplicación, errores encontrados (si los hubo) y confirmación de que el modo degradado ya no es necesario para reseñas, registro de negocios y pedidos multi-destino.

### 2. Endurecimiento de seguridad en Supabase

**Requirement 2.1 — Roles en RLS**
Revisar y restringir las políticas RLS de `productos` (INSERT, UPDATE, DELETE), `productos_costos`, `lotes_importacion_excel`, `movimientos_inventario` y el INSERT de `refaccionarias` para que solo acepten sesiones con rol `empleado`, `admin_refaccionaria` o `superadmin` (no `cliente`). La verificación debe basarse en `profiles.rol`, no en el navegador.

**Requirement 2.2 — Perfil no editable por el usuario**
Impedir que un usuario cambie su propio `rol` en `profiles` (hoy lo permiten las políticas INSERT y UPDATE del propio perfil). Solo `superadmin` o un proceso administrativo deben poder cambiar el rol.

**Requirement 2.3 — Vistas con security_invoker**
Confirmar con un GET anónimo si `vista_productos_marketplace` y `vista_dashboard_refaccionaria` exponen inversión y margen sin sesión. Si es así, aplicar `ALTER VIEW … SET (security_invoker = true)` o retirar el SELECT a `anon`.

**Requirement 2.4 — Mensajes_chat**
Restringir `mensajes_chat` (hoy da acceso total a `anon` y `authenticated` sin restricción) para que solo el usuario autenticado pueda leer y escribir sus propios mensajes (`user_id = auth.uid()`).

### 3. Rotación y despliegue de la Edge Function `asesor-ia`

**Requirement 3.1**
Rotar la clave de Gemini que quedó expuesta en el historial de `app.js`. La nueva clave vive únicamente en los secrets de Supabase (Supabase Dashboard → Edge Functions → Secrets), nunca en el repositorio.

**Requirement 3.2**
Desplegar la Edge Function `asesor-ia` (`supabase/functions/asesor-ia/index.ts`) en Supabase con la nueva clave. Verificar que responde correctamente a una llamada de prueba desde el chat con sesión.

**Requirement 3.3**
Confirmar que `app.js` ya no contiene ninguna referencia a la clave de Gemini (verificación con `grep`), y que el comentario que advertía sobre la clave expuesta se actualiza para reflejar que la rotación está completa.

### 4. Configuración del negocio

**Requirement 4.1**
Llenar `CONFIG_NEGOCIO` en `config-publica.js` con datos confirmados por el equipo de AutoTech:
- Política de garantía (texto, plazo en días, condiciones).
- Datos de contacto (teléfono, email, horario de atención).
- URL de la política de privacidad.
- URL de los términos y condiciones.

**Requirement 4.2**
Actualizar las secciones `#garantias` y `#contacto` de `index.html` para que muestren los datos reales en lugar del aviso "pendiente".

**Requirement 4.3**
Restringir los orígenes permitidos de la clave de MapTiler en el panel de MapTiler (Supabase Dashboard o panel de MapTiler) para que solo acepte el dominio de producción. La clave es pública en el navegador, así que esa restricción es su protección principal.

### 5. Integración del Agente IA con el catálogo en vivo

**Requirement 5.1**
Exponer el catálogo en vivo al Agente IA. Opción A: exportar `filasProductos` desde `app.js` y asignarlo a `window._filasProductos`. Opción B: añadir `obtenerFilasProductos()` a `window.LogisticsModule` en `logistics-ecosystem.js`. La herramienta `buscar_refacciones_multirefaccionaria` del agente debe poder leer las filas reales cargadas desde Supabase.

**Requirement 5.2**
Verificar que `buscar_refacciones_multirefaccionaria` devuelve resultados coherentes con el catálogo visible en pantalla (mismas piezas, mismos precios, mismo stock) cuando el catálogo ya está cargado.

### 6. Pruebas end-to-end reales

**Requirement 6.1**
Ejecutar una compra real end-to-end con sesión de Supabase Auth: agregar al carrito, asignar destinos, abrir el checkout, confirmar el pago y verificar que las filas se insertan en `pedidos`, `sub_ordenes_envio` y `pedido_items` con las columnas nuevas de la migración.

**Requirement 6.2**
Ejecutar una conversación real con el Agente IA (con la Edge Function desplegada y la clave rotada): pedir una búsqueda de refacciones, que el agente arme un pedido temporal, mostrar la Tarjeta de Pre-Orden, autorizar y confirmar que el pedido llega al carrito y al checkout.

**Requirement 6.3**
Publicar una reseña real en una sucursal o establecimiento y verificar que el trigger `trg_resenas_recalcular` actualiza `calificacion_promedio` y `total_resenas` con la base histórica.

**Requirement 6.4**
Registrar un negocio real desde `#registro-negocio-modal` y verificar que queda con `verificado = false` y no aparece en el mapa hasta que un administrador lo marque como verificado.

### 7. Actualización del PLAN_MAESTRO

**Requirement 7.1**
Actualizar el PLAN_MAESTRO con el estado de la Fase 6: fecha de cierre, resultados de cada tarea, errores encontrados y confirmación de que el sistema está listo para producción.
