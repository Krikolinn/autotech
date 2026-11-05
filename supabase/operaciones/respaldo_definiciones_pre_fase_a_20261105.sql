-- ============================================
-- AUTOTECH — Respaldo de definiciones en producción ANTES de la Fase A (2026-11-05)
-- ============================================
-- Extraído en solo lectura de pg_policies / pg_proc / pg_attrdef del proyecto uiizllxjrsstefjesmny.
-- Contiene las políticas, funciones y defaults que la Fase A reemplaza. No contiene datos.
-- Datos que la Fase A modifica: solo profiles.rol de la cuenta del propietario (antes: 'empleado').
-- Estado de datos al respaldar: 0 superadmin, 2 perfiles 'empleado', 3 refaccionarias DEMO sin
-- propietario, 0 pedidos, 0 productos sin refaccionaria. Sin tabla personal_refaccionaria.
-- vista_dashboard_refaccionaria: reloptions security_invoker=true; SELECT para authenticated.
-- Restaurar = ejecutar este archivo completo desde el SQL Editor (más la reversión de la Fase A
-- para retirar las RPC nuevas). Se prefiere supabase/operaciones/reversion_neg_20261105.sql.
-- ============================================

BEGIN;

DROP POLICY IF EXISTS costos_personal ON public.productos_costos;
CREATE POLICY costos_personal ON public.productos_costos AS PERMISSIVE FOR ALL TO authenticated USING (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado)) WITH CHECK (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado));
DROP POLICY IF EXISTS lotes_personal ON public.lotes_importacion_excel;
CREATE POLICY lotes_personal ON public.lotes_importacion_excel AS PERMISSIVE FOR ALL TO authenticated USING (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado)) WITH CHECK (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado));
DROP POLICY IF EXISTS movimientos_personal ON public.movimientos_inventario;
CREATE POLICY movimientos_personal ON public.movimientos_inventario AS PERMISSIVE FOR ALL TO authenticated USING (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado)) WITH CHECK (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado));
DROP POLICY IF EXISTS productos_delete_personal ON public.productos;
CREATE POLICY productos_delete_personal ON public.productos AS PERMISSIVE FOR DELETE TO authenticated USING (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado));
DROP POLICY IF EXISTS productos_insert_personal ON public.productos;
CREATE POLICY productos_insert_personal ON public.productos AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado));
DROP POLICY IF EXISTS productos_select_personal ON public.productos;
CREATE POLICY productos_select_personal ON public.productos AS PERMISSIVE FOR SELECT TO authenticated USING (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado));
DROP POLICY IF EXISTS productos_update_personal ON public.productos;
CREATE POLICY productos_update_personal ON public.productos AS PERMISSIVE FOR UPDATE TO authenticated USING (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado)) WITH CHECK (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado));
DROP POLICY IF EXISTS refaccionarias_insert_personal ON public.refaccionarias;
CREATE POLICY refaccionarias_insert_personal ON public.refaccionarias AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (( SELECT privado.es_personal_autorizado() AS es_personal_autorizado));
DROP POLICY IF EXISTS refaccionarias_update_propietario ON public.refaccionarias;
CREATE POLICY refaccionarias_update_propietario ON public.refaccionarias AS PERMISSIVE FOR UPDATE TO authenticated USING ((propietario_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((propietario_id = ( SELECT auth.uid() AS uid)));
-- Sin cambios en la Fase A (se listan para referencia): "Lectura pública de productos activos",
-- "Lectura pública de refaccionarias", perfil_insert_propio, perfil_select_propio, perfil_update_propio.

CREATE OR REPLACE FUNCTION privado.proteger_rol_perfil()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN NEW.rol := 'cliente';
  ELSIF NEW.rol IS DISTINCT FROM OLD.rol THEN NEW.rol := OLD.rol;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_productos_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Sincronizar sku y numero_parte (INSERT y UPDATE, igual que antes)
  IF NEW.sku IS NULL AND NEW.numero_parte IS NOT NULL THEN
    NEW.sku := NEW.numero_parte;
  ELSIF NEW.numero_parte IS NULL AND NEW.sku IS NOT NULL THEN
    NEW.numero_parte := NEW.sku;
  ELSIF NEW.sku IS NULL AND NEW.numero_parte IS NULL THEN
    NEW.sku := 'SKU-' || floor(random() * 1000000)::text;
    NEW.numero_parte := NEW.sku;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Sincronizar precio y precio_venta_publico
    IF (NEW.precio IS NULL OR NEW.precio = 0) AND NEW.precio_venta_publico > 0 THEN
      NEW.precio := NEW.precio_venta_publico;
    ELSIF (NEW.precio_venta_publico IS NULL OR NEW.precio_venta_publico = 0) AND NEW.precio > 0 THEN
      NEW.precio_venta_publico := NEW.precio;
    END IF;

    -- Sincronizar stock y stock_actual
    IF (NEW.stock IS NULL OR NEW.stock = 0) AND NEW.stock_actual > 0 THEN
      NEW.stock := NEW.stock_actual;
    ELSIF (NEW.stock_actual IS NULL OR NEW.stock_actual = 0) AND NEW.stock > 0 THEN
      NEW.stock_actual := NEW.stock;
    END IF;

    -- Sincronizar modelo_ano y anos_compatible
    IF NEW.modelo_ano IS NULL AND NEW.anos_compatible IS NOT NULL THEN
      NEW.modelo_ano := NEW.anos_compatible;
    ELSIF NEW.anos_compatible IS NULL AND NEW.modelo_ano IS NOT NULL THEN
      NEW.anos_compatible := NEW.modelo_ano;
    END IF;

  ELSIF TG_OP = 'UPDATE' THEN
    -- stock / stock_actual: la columna modificada se copia a su pareja
    IF NEW.stock IS DISTINCT FROM OLD.stock AND NEW.stock_actual IS NOT DISTINCT FROM OLD.stock_actual THEN
      NEW.stock_actual := NEW.stock;
    ELSIF NEW.stock_actual IS DISTINCT FROM OLD.stock_actual AND NEW.stock IS NOT DISTINCT FROM OLD.stock THEN
      NEW.stock := NEW.stock_actual;
    END IF;

    -- precio / precio_venta_publico
    IF NEW.precio IS DISTINCT FROM OLD.precio AND NEW.precio_venta_publico IS NOT DISTINCT FROM OLD.precio_venta_publico THEN
      NEW.precio_venta_publico := NEW.precio;
    ELSIF NEW.precio_venta_publico IS DISTINCT FROM OLD.precio_venta_publico AND NEW.precio IS NOT DISTINCT FROM OLD.precio THEN
      NEW.precio := NEW.precio_venta_publico;
    END IF;

    -- modelo_ano / anos_compatible
    IF NEW.modelo_ano IS DISTINCT FROM OLD.modelo_ano AND NEW.anos_compatible IS NOT DISTINCT FROM OLD.anos_compatible THEN
      NEW.anos_compatible := NEW.modelo_ano;
    ELSIF NEW.anos_compatible IS DISTINCT FROM OLD.anos_compatible AND NEW.modelo_ano IS NOT DISTINCT FROM OLD.modelo_ano THEN
      NEW.modelo_ano := NEW.anos_compatible;
    END IF;
  END IF;

  IF NEW.refaccionaria_id IS NULL THEN
    NEW.refaccionaria_id := 1;
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$function$;

ALTER TABLE public.productos ALTER COLUMN refaccionaria_id DROP NOT NULL;
ALTER TABLE public.productos ALTER COLUMN refaccionaria_id SET DEFAULT 1;
GRANT SELECT ON public.vista_dashboard_refaccionaria TO authenticated;

COMMIT;
