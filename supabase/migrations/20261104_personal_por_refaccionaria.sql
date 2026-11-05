-- ============================================
-- AUTOTECH — Personal por refaccionaria y aislamiento de inventario (NEG-1 + NEG-2)
-- ============================================
-- Cada negocio administra su inventario mediante membresías activas y un perfil
-- de personal. Superadmin conserva acceso global. Las asignaciones se harán
-- desde backend / RPC (NEG-5), nunca mediante escrituras del navegador.
-- No modifica datos ni la lectura pública, checkout, modo demo o roles.
-- Idempotente; aplicar completa en una transacción.
-- ============================================

BEGIN;

-- ── 1. Membresías por negocio ──
CREATE TABLE IF NOT EXISTS public.personal_refaccionaria (
  usuario_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  refaccionaria_id bigint NOT NULL REFERENCES public.refaccionarias(id) ON DELETE CASCADE,
  rol_negocio text NOT NULL DEFAULT 'empleado' CHECK (rol_negocio IN ('admin', 'empleado')),
  activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now(),
  creado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (usuario_id, refaccionaria_id)
);
CREATE INDEX IF NOT EXISTS personal_refaccionaria_refaccionaria_id_idx
  ON public.personal_refaccionaria (refaccionaria_id);
ALTER TABLE public.personal_refaccionaria ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.personal_refaccionaria TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.personal_refaccionaria FROM anon, authenticated;

-- ── 2. Helpers privados: sin recursión de RLS al consultar membresías ──
CREATE OR REPLACE FUNCTION privado.es_superadmin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
    WHERE id = (SELECT auth.uid()) AND rol = 'superadmin');
$$;
CREATE OR REPLACE FUNCTION privado.gestiona_refaccionaria(p_refaccionaria_id bigint)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (SELECT privado.es_superadmin()) OR EXISTS (
    SELECT 1 FROM public.personal_refaccionaria m
    JOIN public.profiles p ON p.id = m.usuario_id
    WHERE m.usuario_id = (SELECT auth.uid())
      AND m.refaccionaria_id = p_refaccionaria_id AND m.activo
      AND p.rol IN ('empleado', 'admin_refaccionaria')
  );
$$;
CREATE OR REPLACE FUNCTION privado.administra_refaccionaria(p_refaccionaria_id bigint)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (SELECT privado.es_superadmin()) OR EXISTS (
    SELECT 1 FROM public.personal_refaccionaria m
    JOIN public.profiles p ON p.id = m.usuario_id
    WHERE m.usuario_id = (SELECT auth.uid())
      AND m.refaccionaria_id = p_refaccionaria_id AND m.activo
      AND m.rol_negocio = 'admin'
      AND p.rol IN ('empleado', 'admin_refaccionaria')
  );
$$;
REVOKE EXECUTE ON FUNCTION privado.es_superadmin(), privado.gestiona_refaccionaria(bigint),
  privado.administra_refaccionaria(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privado.es_superadmin(), privado.gestiona_refaccionaria(bigint),
  privado.administra_refaccionaria(bigint) TO authenticated;

DROP POLICY IF EXISTS "personal_refaccionaria_select" ON public.personal_refaccionaria;
CREATE POLICY "personal_refaccionaria_select" ON public.personal_refaccionaria
  FOR SELECT TO authenticated
  USING (usuario_id = (SELECT auth.uid()) OR privado.administra_refaccionaria(refaccionaria_id));

-- ── 3. Catálogo e inventario del negocio ──
DROP POLICY IF EXISTS "productos_select_personal" ON public.productos;
CREATE POLICY "productos_select_personal" ON public.productos
  FOR SELECT TO authenticated USING (privado.gestiona_refaccionaria(refaccionaria_id));
DROP POLICY IF EXISTS "productos_insert_personal" ON public.productos;
CREATE POLICY "productos_insert_personal" ON public.productos
  FOR INSERT TO authenticated WITH CHECK (privado.gestiona_refaccionaria(refaccionaria_id));
DROP POLICY IF EXISTS "productos_update_personal" ON public.productos;
CREATE POLICY "productos_update_personal" ON public.productos
  FOR UPDATE TO authenticated
  USING (privado.gestiona_refaccionaria(refaccionaria_id))
  WITH CHECK (privado.gestiona_refaccionaria(refaccionaria_id));
DROP POLICY IF EXISTS "productos_delete_personal" ON public.productos;
CREATE POLICY "productos_delete_personal" ON public.productos
  FOR DELETE TO authenticated USING (privado.gestiona_refaccionaria(refaccionaria_id));

DROP POLICY IF EXISTS "costos_personal" ON public.productos_costos;
CREATE POLICY "costos_personal" ON public.productos_costos
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.productos p
    WHERE p.id = productos_costos.producto_id AND privado.gestiona_refaccionaria(p.refaccionaria_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.productos p
    WHERE p.id = productos_costos.producto_id AND privado.gestiona_refaccionaria(p.refaccionaria_id)));
DROP POLICY IF EXISTS "movimientos_personal" ON public.movimientos_inventario;
CREATE POLICY "movimientos_personal" ON public.movimientos_inventario
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.productos p
    WHERE p.id = movimientos_inventario.producto_id AND privado.gestiona_refaccionaria(p.refaccionaria_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.productos p
    WHERE p.id = movimientos_inventario.producto_id AND privado.gestiona_refaccionaria(p.refaccionaria_id)));

ALTER TABLE public.lotes_importacion_excel ADD COLUMN IF NOT EXISTS refaccionaria_id bigint
  REFERENCES public.refaccionarias(id);
DROP POLICY IF EXISTS "lotes_personal" ON public.lotes_importacion_excel;
CREATE POLICY "lotes_personal" ON public.lotes_importacion_excel
  FOR ALL TO authenticated
  USING (privado.gestiona_refaccionaria(refaccionaria_id))
  WITH CHECK (privado.gestiona_refaccionaria(refaccionaria_id));

-- ── 4. Alta centralizada y administración del negocio ──
DROP POLICY IF EXISTS "refaccionarias_insert_personal" ON public.refaccionarias;
CREATE POLICY "refaccionarias_insert_personal" ON public.refaccionarias
  FOR INSERT TO authenticated WITH CHECK ((SELECT privado.es_superadmin()));
DROP POLICY IF EXISTS "refaccionarias_update_propietario" ON public.refaccionarias;
CREATE POLICY "refaccionarias_update_propietario" ON public.refaccionarias
  FOR UPDATE TO authenticated
  USING (propietario_id = (SELECT auth.uid()) OR privado.administra_refaccionaria(id))
  WITH CHECK (propietario_id = (SELECT auth.uid()) OR privado.administra_refaccionaria(id));

-- Columnas reservadas: la administración del negocio solo edita sus datos operativos.
-- SECURITY INVOKER: el recálculo de reseñas SECURITY DEFINER conserva acceso
-- como dueño; solo las sesiones anon / authenticated quedan sujetas a esta regla.
CREATE OR REPLACE FUNCTION privado.proteger_columnas_refaccionaria()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND NOT privado.es_superadmin() THEN
    IF NEW.propietario_id IS DISTINCT FROM OLD.propietario_id
       OR NEW.es_demo IS DISTINCT FROM OLD.es_demo
       OR NEW.calificacion_promedio IS DISTINCT FROM OLD.calificacion_promedio
       OR NEW.total_resenas IS DISTINCT FROM OLD.total_resenas
       OR NEW.resenas_base_total IS DISTINCT FROM OLD.resenas_base_total
       OR NEW.resenas_base_suma IS DISTINCT FROM OLD.resenas_base_suma THEN
      RAISE EXCEPTION 'Columna protegida de refaccionarias' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_proteger_columnas_refaccionaria ON public.refaccionarias;
CREATE TRIGGER trg_proteger_columnas_refaccionaria
  BEFORE UPDATE ON public.refaccionarias
  FOR EACH ROW EXECUTE FUNCTION privado.proteger_columnas_refaccionaria();

-- ── 5. Negocio siempre explícito ──
-- Se quita el respaldo a la refaccionaria 1 para que el negocio sea siempre explícito.
-- El resto del cuerpo conserva la sincronización de columnas gemelas de vivo.
CREATE OR REPLACE FUNCTION public.sync_productos_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.sku IS NULL AND NEW.numero_parte IS NOT NULL THEN NEW.sku := NEW.numero_parte;
  ELSIF NEW.numero_parte IS NULL AND NEW.sku IS NOT NULL THEN NEW.numero_parte := NEW.sku;
  ELSIF NEW.sku IS NULL AND NEW.numero_parte IS NULL THEN NEW.sku := 'SKU-' || floor(random() * 1000000)::text; NEW.numero_parte := NEW.sku;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF (NEW.precio IS NULL OR NEW.precio = 0) AND NEW.precio_venta_publico > 0 THEN NEW.precio := NEW.precio_venta_publico;
    ELSIF (NEW.precio_venta_publico IS NULL OR NEW.precio_venta_publico = 0) AND NEW.precio > 0 THEN NEW.precio_venta_publico := NEW.precio;
    END IF;
    IF (NEW.stock IS NULL OR NEW.stock = 0) AND NEW.stock_actual > 0 THEN NEW.stock := NEW.stock_actual;
    ELSIF (NEW.stock_actual IS NULL OR NEW.stock_actual = 0) AND NEW.stock > 0 THEN NEW.stock_actual := NEW.stock;
    END IF;
    IF NEW.modelo_ano IS NULL AND NEW.anos_compatible IS NOT NULL THEN NEW.modelo_ano := NEW.anos_compatible;
    ELSIF NEW.anos_compatible IS NULL AND NEW.modelo_ano IS NOT NULL THEN NEW.anos_compatible := NEW.modelo_ano;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.stock IS DISTINCT FROM OLD.stock AND NEW.stock_actual IS NOT DISTINCT FROM OLD.stock_actual THEN NEW.stock_actual := NEW.stock;
    ELSIF NEW.stock_actual IS DISTINCT FROM OLD.stock_actual AND NEW.stock IS NOT DISTINCT FROM OLD.stock THEN NEW.stock := NEW.stock_actual;
    END IF;
    IF NEW.precio IS DISTINCT FROM OLD.precio AND NEW.precio_venta_publico IS NOT DISTINCT FROM OLD.precio_venta_publico THEN NEW.precio_venta_publico := NEW.precio;
    ELSIF NEW.precio_venta_publico IS DISTINCT FROM OLD.precio_venta_publico AND NEW.precio IS NOT DISTINCT FROM OLD.precio THEN NEW.precio := NEW.precio_venta_publico;
    END IF;
    IF NEW.modelo_ano IS DISTINCT FROM OLD.modelo_ano AND NEW.anos_compatible IS NOT DISTINCT FROM OLD.anos_compatible THEN NEW.anos_compatible := NEW.modelo_ano;
    ELSIF NEW.anos_compatible IS DISTINCT FROM OLD.anos_compatible AND NEW.modelo_ano IS NOT DISTINCT FROM OLD.modelo_ano THEN NEW.modelo_ano := NEW.anos_compatible;
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;
ALTER TABLE public.productos ALTER COLUMN refaccionaria_id DROP DEFAULT;
ALTER TABLE public.productos ALTER COLUMN refaccionaria_id SET NOT NULL;
-- ── 6. Dashboard retirado del acceso del navegador ──
-- La lectura pública de productos permitiría agregados de otros negocios.
ALTER VIEW public.vista_dashboard_refaccionaria SET (security_invoker = true);
REVOKE SELECT ON public.vista_dashboard_refaccionaria FROM authenticated;

COMMIT;
