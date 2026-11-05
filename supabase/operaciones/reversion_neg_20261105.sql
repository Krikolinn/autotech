-- ============================================
-- AUTOTECH — Reversión de NEG-1/2/4/5 (solo si la activación en producción falla)
-- ============================================
-- Devuelve los permisos del inventario al modelo anterior (cualquier perfil de personal
-- escribe todos los negocios), retira las RPC de administración y bandeja y restaura los
-- triggers originales. NO borra datos: personal_refaccionaria y auditoria_administrativa
-- se conservan (sin acceso desde el navegador) para poder reintentar.
-- Ejecutar completa desde el SQL Editor (sin sesión de usuario). Probada en
-- tests/reversion-neg.test.mjs.
-- ============================================

BEGIN;

-- 1. RPC nuevas: sin acceso.
REVOKE EXECUTE ON FUNCTION public.negocio_bandeja_pedidos(bigint, integer) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_buscar_usuario(text), public.admin_listar_personal(bigint),
  public.admin_asignar_personal(uuid, bigint, text), public.admin_revocar_personal(uuid, bigint) FROM authenticated;

-- 2. Políticas del inventario como en 20261102_endurecimiento_rls.sql.
DROP POLICY IF EXISTS "productos_select_personal" ON public.productos;
DROP POLICY IF EXISTS "productos_insert_personal" ON public.productos;
DROP POLICY IF EXISTS "productos_update_personal" ON public.productos;
DROP POLICY IF EXISTS "productos_delete_personal" ON public.productos;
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

DROP POLICY IF EXISTS "costos_personal" ON public.productos_costos;
CREATE POLICY "costos_personal" ON public.productos_costos
  FOR ALL TO authenticated
  USING ((SELECT privado.es_personal_autorizado()))
  WITH CHECK ((SELECT privado.es_personal_autorizado()));

DROP POLICY IF EXISTS "lotes_personal" ON public.lotes_importacion_excel;
CREATE POLICY "lotes_personal" ON public.lotes_importacion_excel
  FOR ALL TO authenticated
  USING ((SELECT privado.es_personal_autorizado()))
  WITH CHECK ((SELECT privado.es_personal_autorizado()));

DROP POLICY IF EXISTS "movimientos_personal" ON public.movimientos_inventario;
CREATE POLICY "movimientos_personal" ON public.movimientos_inventario
  FOR ALL TO authenticated
  USING ((SELECT privado.es_personal_autorizado()))
  WITH CHECK ((SELECT privado.es_personal_autorizado()));

DROP POLICY IF EXISTS "refaccionarias_insert_personal" ON public.refaccionarias;
DROP POLICY IF EXISTS "refaccionarias_update_propietario" ON public.refaccionarias;
CREATE POLICY "refaccionarias_insert_personal" ON public.refaccionarias
  FOR INSERT TO authenticated WITH CHECK ((SELECT privado.es_personal_autorizado()));
CREATE POLICY "refaccionarias_update_propietario" ON public.refaccionarias
  FOR UPDATE TO authenticated
  USING (propietario_id = (SELECT auth.uid()))
  WITH CHECK (propietario_id = (SELECT auth.uid()));
DROP TRIGGER IF EXISTS trg_proteger_columnas_refaccionaria ON public.refaccionarias;

-- 3. Negocio por defecto 1 (el ERP anterior no envía refaccionaria_id).
ALTER TABLE public.productos ALTER COLUMN refaccionaria_id SET DEFAULT 1;

-- 4. Trigger de rol original: con sesión nunca cambia el rol.
CREATE OR REPLACE FUNCTION privado.proteger_rol_perfil()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN NEW.rol := 'cliente';
  ELSIF NEW.rol IS DISTINCT FROM OLD.rol THEN NEW.rol := OLD.rol;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
