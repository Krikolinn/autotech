-- ============================================
-- AUTOTECH — Rendimiento de RLS e índices de claves foráneas (advisors 0003 y 0001)
-- ============================================
-- 1. Políticas heredadas que llamaban auth.uid() por fila: se reescriben con
--    (SELECT auth.uid()), que Postgres evalúa una vez por consulta. Misma regla,
--    mismo resultado; solo cambia el plan.
-- 2. Índices para las claves foráneas que filtran RLS (user_id) y las uniones
--    del catálogo y los pedidos (refaccionaria_id, destino_direccion_id…).
-- No modifica filas. Idempotente (ALTER POLICY / CREATE INDEX IF NOT EXISTS).
-- ============================================

BEGIN;

ALTER POLICY "Usuarios gestionan su carrito" ON public.carritos
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY "Usuarios gestionan items de su carrito" ON public.carrito_items
  USING (EXISTS (SELECT 1 FROM public.carritos c WHERE c.id = carrito_items.carrito_id AND c.user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.carritos c WHERE c.id = carrito_items.carrito_id AND c.user_id = (SELECT auth.uid())));
ALTER POLICY "Usuarios gestionan conversaciones IA" ON public.conversaciones_agente_ia
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY "Usuarios gestionan sus direcciones" ON public.direcciones_clientes
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY "Usuarios gestionan su garage" ON public.garage_vehiculos
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY "Usuarios gestionan su historial" ON public.historial_busquedas
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY "Usuarios gestionan productos vistos" ON public.productos_vistos
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
ALTER POLICY "fase4_establecimientos_lectura" ON public.establecimientos_servicio
  USING ((activo = true AND verificado = true) OR propietario_id = (SELECT auth.uid()));
ALTER POLICY "fase4_establecimientos_insert_propietario" ON public.establecimientos_servicio
  WITH CHECK (propietario_id = (SELECT auth.uid()) AND verificado = false AND COALESCE(total_resenas, 0) = 0
              AND COALESCE(calificacion_promedio, 0::numeric) = 0::numeric AND resenas_base_total = 0 AND resenas_base_suma = 0::numeric);
ALTER POLICY "fase4_resenas_insert_autenticado" ON public.resenas_ecosistema
  WITH CHECK (user_id = (SELECT auth.uid()) AND estrellas >= 1 AND estrellas <= 5);

CREATE INDEX IF NOT EXISTS direcciones_clientes_user_id_idx ON public.direcciones_clientes (user_id);
CREATE INDEX IF NOT EXISTS garage_vehiculos_user_id_idx ON public.garage_vehiculos (user_id);
CREATE INDEX IF NOT EXISTS mensajes_chat_user_id_idx ON public.mensajes_chat (user_id);
CREATE INDEX IF NOT EXISTS historial_busquedas_user_id_idx ON public.historial_busquedas (user_id);
CREATE INDEX IF NOT EXISTS conversaciones_agente_ia_user_id_idx ON public.conversaciones_agente_ia (user_id);
CREATE INDEX IF NOT EXISTS resenas_ecosistema_user_id_idx ON public.resenas_ecosistema (user_id);
CREATE INDEX IF NOT EXISTS establecimientos_servicio_propietario_id_idx ON public.establecimientos_servicio (propietario_id);
CREATE INDEX IF NOT EXISTS refaccionarias_propietario_id_idx ON public.refaccionarias (propietario_id);
CREATE INDEX IF NOT EXISTS productos_refaccionaria_id_idx ON public.productos (refaccionaria_id);
CREATE INDEX IF NOT EXISTS pedido_items_producto_id_idx ON public.pedido_items (producto_id);
CREATE INDEX IF NOT EXISTS sub_ordenes_envio_refaccionaria_id_idx ON public.sub_ordenes_envio (refaccionaria_id);
CREATE INDEX IF NOT EXISTS sub_ordenes_envio_destino_direccion_id_idx ON public.sub_ordenes_envio (destino_direccion_id);

COMMIT;
