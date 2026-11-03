-- ============================================
-- AUTOTECH — Endurecimiento RLS (auditoría 2026-11-02)
-- ============================================
-- Estado encontrado en la base en vivo (pg_policies): las políticas de la
-- Fase 6 nunca se aplicaron y convivían políticas permisivas (`true`) con las
-- estrictas. Como las políticas PERMISSIVE se combinan con OR, una sola
-- política `true` anulaba a todas las demás.
--
-- Este script NO borra ni modifica filas de datos: solo reemplaza políticas,
-- permisos de funciones y opciones de vistas. Es idempotente.
--
-- Autorización: el rol vive en public.profiles.rol y solo se cambia desde el
-- SQL Editor / backend (sin auth.uid()). El navegador nunca decide permisos.
-- ============================================

BEGIN;

-- ── 1. Helpers de autorización (esquema privado, no expuesto por PostgREST) ──
CREATE SCHEMA IF NOT EXISTS privado;
REVOKE ALL ON SCHEMA privado FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA privado TO authenticated;

CREATE OR REPLACE FUNCTION privado.es_personal_autorizado()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id = (SELECT auth.uid())
       AND rol IN ('empleado', 'admin_refaccionaria', 'superadmin')
  );
$$;
REVOKE EXECUTE ON FUNCTION privado.es_personal_autorizado() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privado.es_personal_autorizado() TO authenticated;

-- Versión expuesta (si una migración previa la creó en public, la retiramos del API).
DROP FUNCTION IF EXISTS public.es_personal_autorizado();

-- ── 2. PROFILES: nadie se autoasigna rol ──
-- Con usuario final en sesión, un INSERT nace como 'cliente' y un UPDATE
-- conserva el rol anterior (el upsert del cliente no falla, solo se ignora).
CREATE OR REPLACE FUNCTION privado.proteger_rol_perfil()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.rol := 'cliente';
  ELSIF NEW.rol IS DISTINCT FROM OLD.rol THEN
    NEW.rol := OLD.rol;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_proteger_rol_perfil ON public.profiles;
CREATE TRIGGER trg_proteger_rol_perfil
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION privado.proteger_rol_perfil();

DROP POLICY IF EXISTS "Usuarios insertan su propio perfil" ON public.profiles;
DROP POLICY IF EXISTS "Usuarios ven su propio perfil" ON public.profiles;
DROP POLICY IF EXISTS "Usuarios actualizan su propio perfil" ON public.profiles;
DROP POLICY IF EXISTS "fase6_profiles_update" ON public.profiles;
CREATE POLICY "perfil_insert_propio" ON public.profiles
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = id);
CREATE POLICY "perfil_select_propio" ON public.profiles
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = id);
CREATE POLICY "perfil_update_propio" ON public.profiles
  FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = id) WITH CHECK ((SELECT auth.uid()) = id);

-- ── 3. PRODUCTOS: lectura pública de activos; escritura solo personal ──
DROP POLICY IF EXISTS "Insertar productos autenticado" ON public.productos;
DROP POLICY IF EXISTS "Actualizar productos autenticado" ON public.productos;
DROP POLICY IF EXISTS "Eliminar productos autenticado" ON public.productos;
DROP POLICY IF EXISTS "fase6_productos_insert" ON public.productos;
DROP POLICY IF EXISTS "fase6_productos_update" ON public.productos;
DROP POLICY IF EXISTS "fase6_productos_delete" ON public.productos;
DROP POLICY IF EXISTS "productos_select_personal" ON public.productos;
DROP POLICY IF EXISTS "productos_insert_personal" ON public.productos;
DROP POLICY IF EXISTS "productos_update_personal" ON public.productos;
DROP POLICY IF EXISTS "productos_delete_personal" ON public.productos;
-- El ERP necesita ver también los inactivos.
CREATE POLICY "productos_select_personal" ON public.productos
  FOR SELECT TO authenticated USING ((SELECT privado.es_personal_autorizado()));
CREATE POLICY "productos_insert_personal" ON public.productos
  FOR INSERT TO authenticated WITH CHECK ((SELECT privado.es_personal_autorizado()));
CREATE POLICY "productos_update_personal" ON public.productos
  FOR UPDATE TO authenticated
  USING ((SELECT privado.es_personal_autorizado()))
  WITH CHECK ((SELECT privado.es_personal_autorizado()));
CREATE POLICY "productos_delete_personal" ON public.productos
  FOR DELETE TO authenticated USING ((SELECT privado.es_personal_autorizado()));

-- ── 4. COSTOS, LOTES EXCEL, MOVIMIENTOS: solo personal ──
DROP POLICY IF EXISTS "Ver costos autenticado" ON public.productos_costos;
DROP POLICY IF EXISTS "Gestionar costos autenticado" ON public.productos_costos;
DROP POLICY IF EXISTS "fase6_costos_select" ON public.productos_costos;
DROP POLICY IF EXISTS "fase6_costos_all" ON public.productos_costos;
DROP POLICY IF EXISTS "costos_personal" ON public.productos_costos;
CREATE POLICY "costos_personal" ON public.productos_costos
  FOR ALL TO authenticated
  USING ((SELECT privado.es_personal_autorizado()))
  WITH CHECK ((SELECT privado.es_personal_autorizado()));

DROP POLICY IF EXISTS "Gestionar lotes excel" ON public.lotes_importacion_excel;
DROP POLICY IF EXISTS "fase6_lotes_excel" ON public.lotes_importacion_excel;
DROP POLICY IF EXISTS "lotes_personal" ON public.lotes_importacion_excel;
CREATE POLICY "lotes_personal" ON public.lotes_importacion_excel
  FOR ALL TO authenticated
  USING ((SELECT privado.es_personal_autorizado()))
  WITH CHECK ((SELECT privado.es_personal_autorizado()));

DROP POLICY IF EXISTS "Gestionar movimientos inventario" ON public.movimientos_inventario;
DROP POLICY IF EXISTS "fase6_movimientos" ON public.movimientos_inventario;
DROP POLICY IF EXISTS "movimientos_personal" ON public.movimientos_inventario;
CREATE POLICY "movimientos_personal" ON public.movimientos_inventario
  FOR ALL TO authenticated
  USING ((SELECT privado.es_personal_autorizado()))
  WITH CHECK ((SELECT privado.es_personal_autorizado()));

-- ── 5. REFACCIONARIAS: alta solo personal; edición solo del propietario ──
-- Antes: la condición "sin propietario" permitía a cualquiera editar las 3 sucursales semilla.
DROP POLICY IF EXISTS "Admins crean refaccionarias" ON public.refaccionarias;
DROP POLICY IF EXISTS "Propietarios editan su refaccionaria" ON public.refaccionarias;
DROP POLICY IF EXISTS "fase6_refaccionarias_insert" ON public.refaccionarias;
DROP POLICY IF EXISTS "fase6_refaccionarias_update" ON public.refaccionarias;
DROP POLICY IF EXISTS "refaccionarias_insert_personal" ON public.refaccionarias;
DROP POLICY IF EXISTS "refaccionarias_update_propietario" ON public.refaccionarias;
CREATE POLICY "refaccionarias_insert_personal" ON public.refaccionarias
  FOR INSERT TO authenticated WITH CHECK ((SELECT privado.es_personal_autorizado()));
CREATE POLICY "refaccionarias_update_propietario" ON public.refaccionarias
  FOR UPDATE TO authenticated
  USING (propietario_id = (SELECT auth.uid()))
  WITH CHECK (propietario_id = (SELECT auth.uid()));

-- ── 6. ESTABLECIMIENTOS DE SERVICIO ──
-- Quedan: fase4_establecimientos_lectura (verificados o propios) y
-- fase4_establecimientos_insert_propietario (alta sin verificar ni reseñas).
DROP POLICY IF EXISTS "Alta de servicios autenticado" ON public.establecimientos_servicio;
DROP POLICY IF EXISTS "Edición de servicios autenticado" ON public.establecimientos_servicio;
DROP POLICY IF EXISTS "Lectura pública de servicios" ON public.establecimientos_servicio;
DROP POLICY IF EXISTS "establecimientos_update_propietario" ON public.establecimientos_servicio;
-- El propietario edita sus datos pero no puede autoverificarse.
CREATE POLICY "establecimientos_update_propietario" ON public.establecimientos_servicio
  FOR UPDATE TO authenticated
  USING (propietario_id = (SELECT auth.uid()))
  WITH CHECK (propietario_id = (SELECT auth.uid()) AND verificado = false);

-- ── 7. RESEÑAS: el autor es quien tiene la sesión ──
DROP POLICY IF EXISTS "Crear reseñas autenticado" ON public.resenas_ecosistema;
DROP POLICY IF EXISTS "Lectura pública de reseñas" ON public.resenas_ecosistema; -- duplicada de fase4_resenas_lectura_publica

-- ── 8. CHAT: cada usuario solo ve y escribe sus mensajes ──
-- Antes: anon podía leer y escribir TODOS los mensajes.
DROP POLICY IF EXISTS "Acceso a mensajes_chat" ON public.mensajes_chat;
DROP POLICY IF EXISTS "fase6_mensajes_chat" ON public.mensajes_chat;
DROP POLICY IF EXISTS "mensajes_chat_propios" ON public.mensajes_chat;
CREATE POLICY "mensajes_chat_propios" ON public.mensajes_chat
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- ── 9. PEDIDOS: las partidas y sub-órdenes solo se insertan en pedidos propios ──
-- (las políticas ALL sin WITH CHECK ya reutilizan USING; se explicita.)
ALTER POLICY "Usuarios ven sus pedido_items" ON public.pedido_items
  WITH CHECK (EXISTS (SELECT 1 FROM public.pedidos p WHERE p.id = pedido_items.pedido_id AND p.user_id = (SELECT auth.uid())));
ALTER POLICY "Usuarios ven sus sub_ordenes" ON public.sub_ordenes_envio
  WITH CHECK (EXISTS (SELECT 1 FROM public.pedidos p WHERE p.id = sub_ordenes_envio.pedido_id AND p.user_id = (SELECT auth.uid())));
ALTER POLICY "Usuarios gestionan items de su carrito" ON public.carrito_items
  WITH CHECK (EXISTS (SELECT 1 FROM public.carritos c WHERE c.id = carrito_items.carrito_id AND c.user_id = (SELECT auth.uid())));

-- ── 10. FUNCIONES expuestas por error ──
-- reducir_stock_producto: cualquier visitante anónimo podía bajar el stock de
-- cualquier producto vía /rest/v1/rpc. Ningún JS la llama.
ALTER FUNCTION public.reducir_stock_producto(BIGINT, INTEGER) SET search_path = public;
REVOKE EXECUTE ON FUNCTION public.reducir_stock_producto(BIGINT, INTEGER) FROM PUBLIC, anon, authenticated;
-- Funciones de trigger: no deben invocarse por RPC.
REVOKE EXECUTE ON FUNCTION public.trg_resenas_recalcular() FROM PUBLIC, anon, authenticated;

-- ── 11. VISTAS: respetar el RLS de quien consulta ──
ALTER VIEW public.vista_productos_marketplace   SET (security_invoker = true);
ALTER VIEW public.vista_dashboard_refaccionaria SET (security_invoker = true);
REVOKE SELECT ON public.vista_dashboard_refaccionaria FROM anon;

COMMIT;

NOTIFY pgrst, 'reload schema';
