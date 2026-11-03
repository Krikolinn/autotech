-- ============================================================================
-- AUTOTECH PRO - MIGRACIÓN UNIFICADA FASE 4 + FASE 6
-- Archivo: supabase_fase6_migration.sql
-- Combina: supabase_fase4_migration.sql (migración) + endurecimiento RLS (Fase 6)
-- ============================================================================
--
-- QUÉ HACE (en una sola transacción):
--   FASE 4 (secciones 4-8 de la migración original):
--   - sync_productos_columns() copia en UPDATE la columna modificada a su pareja.
--   - resenas_ecosistema: base histórica, recálculo por trigger, CHECKs, índices, RLS.
--   - establecimientos_servicio: columna verificado y RLS de lectura y registro.
--   - pedidos, sub_ordenes_envio, pedido_items: columnas y CHECKs multi-destino.
--
--   FASE 6 (endurecimiento de seguridad):
--   - productos, productos_costos, lotes_importacion_excel, movimientos_inventario:
--     escritura solo para empleado / admin_refaccionaria / superadmin (no cliente).
--   - profiles: el usuario no puede cambiar su propio rol.
--   - refaccionarias: INSERT solo para empleado / admin / superadmin; UPDATE
--     solo del propietario (no de sucursales sin propietario).
--   - mensajes_chat: solo el usuario autenticado lee y escribe sus propios mensajes.
--   - vistas: security_invoker = true para que respeten RLS.
--
-- IDEMPOTENCIA: IF NOT EXISTS, DROP POLICY IF EXISTS, CREATE OR REPLACE.
-- SI FALLA: la transacción se revierte completa. Ejecuta ROLLBACK; y reintenta.
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '15s';

-- ══════════════════════════════════════════════════════════════════════════
--   FASE 4: SINCRONIZACIÓN DE PRODUCTOS
-- ══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.sync_productos_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.sku IS NULL AND NEW.numero_parte IS NOT NULL THEN
    NEW.sku := NEW.numero_parte;
  ELSIF NEW.numero_parte IS NULL AND NEW.sku IS NOT NULL THEN
    NEW.numero_parte := NEW.sku;
  ELSIF NEW.sku IS NULL AND NEW.numero_parte IS NULL THEN
    NEW.sku := 'SKU-' || floor(random() * 1000000)::text;
    NEW.numero_parte := NEW.sku;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF (NEW.precio IS NULL OR NEW.precio = 0) AND NEW.precio_venta_publico > 0 THEN
      NEW.precio := NEW.precio_venta_publico;
    ELSIF (NEW.precio_venta_publico IS NULL OR NEW.precio_venta_publico = 0) AND NEW.precio > 0 THEN
      NEW.precio_venta_publico := NEW.precio;
    END IF;
    IF (NEW.stock IS NULL OR NEW.stock = 0) AND NEW.stock_actual > 0 THEN
      NEW.stock := NEW.stock_actual;
    ELSIF (NEW.stock_actual IS NULL OR NEW.stock_actual = 0) AND NEW.stock > 0 THEN
      NEW.stock_actual := NEW.stock;
    END IF;
    IF NEW.modelo_ano IS NULL AND NEW.anos_compatible IS NOT NULL THEN
      NEW.modelo_ano := NEW.anos_compatible;
    ELSIF NEW.anos_compatible IS NULL AND NEW.modelo_ano IS NOT NULL THEN
      NEW.anos_compatible := NEW.modelo_ano;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.stock IS DISTINCT FROM OLD.stock AND NEW.stock_actual IS NOT DISTINCT FROM OLD.stock_actual THEN
      NEW.stock_actual := NEW.stock;
    ELSIF NEW.stock_actual IS DISTINCT FROM OLD.stock_actual AND NEW.stock IS NOT DISTINCT FROM OLD.stock THEN
      NEW.stock := NEW.stock_actual;
    END IF;
    IF NEW.precio IS DISTINCT FROM OLD.precio AND NEW.precio_venta_publico IS NOT DISTINCT FROM OLD.precio_venta_publico THEN
      NEW.precio_venta_publico := NEW.precio;
    ELSIF NEW.precio_venta_publico IS DISTINCT FROM OLD.precio_venta_publico AND NEW.precio IS NOT DISTINCT FROM OLD.precio THEN
      NEW.precio := NEW.precio_venta_publico;
    END IF;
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
$$;

DROP TRIGGER IF EXISTS trg_sync_productos ON public.productos;
CREATE TRIGGER trg_sync_productos
  BEFORE INSERT OR UPDATE ON public.productos
  FOR EACH ROW EXECUTE FUNCTION public.sync_productos_columns();

-- Alineación única de pares existentes
UPDATE public.productos SET stock_actual = stock WHERE stock IS NOT NULL AND stock_actual IS DISTINCT FROM stock;
UPDATE public.productos SET stock = stock_actual WHERE stock IS NULL AND stock_actual IS NOT NULL;
UPDATE public.productos SET precio_venta_publico = precio WHERE precio > 0 AND precio_venta_publico IS DISTINCT FROM precio;
UPDATE public.productos SET precio = precio_venta_publico WHERE (precio IS NULL OR precio = 0) AND precio_venta_publico > 0;
UPDATE public.productos SET modelo_ano = anos_compatible
 WHERE NULLIF(btrim(anos_compatible), '') IS NOT NULL
   AND (NULLIF(btrim(modelo_ano), '') IS NULL OR (modelo_ano = '2015-2025' AND anos_compatible <> '2015-2025'));
UPDATE public.productos SET anos_compatible = modelo_ano
 WHERE NULLIF(btrim(modelo_ano), '') IS NOT NULL
   AND (NULLIF(btrim(anos_compatible), '') IS NULL OR (anos_compatible = '2015-2025' AND modelo_ano <> '2015-2025'));

-- ══════════════════════════════════════════════════════════════════════════
--   FASE 4: RESEÑAS DEL ECOSISTEMA
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.refaccionarias            ADD COLUMN IF NOT EXISTS resenas_base_total INTEGER       NOT NULL DEFAULT 0;
ALTER TABLE public.refaccionarias            ADD COLUMN IF NOT EXISTS resenas_base_suma  NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.establecimientos_servicio ADD COLUMN IF NOT EXISTS resenas_base_total INTEGER       NOT NULL DEFAULT 0;
ALTER TABLE public.establecimientos_servicio ADD COLUMN IF NOT EXISTS resenas_base_suma  NUMERIC(12,2) NOT NULL DEFAULT 0;

UPDATE public.establecimientos_servicio e SET
  resenas_base_total = GREATEST(COALESCE(e.total_resenas, 0) - r.n, 0),
  resenas_base_suma  = CASE WHEN GREATEST(COALESCE(e.total_resenas, 0) - r.n, 0) = 0 THEN 0
                            ELSE GREATEST(COALESCE(e.calificacion_promedio, 0) * COALESCE(e.total_resenas, 0) - r.suma, 0) END
  FROM (SELECT es.id, COUNT(re.id) AS n, COALESCE(SUM(re.estrellas), 0) AS suma
          FROM public.establecimientos_servicio es
          LEFT JOIN public.resenas_ecosistema re ON re.establecimiento_id = es.id
         GROUP BY es.id) r
 WHERE e.id = r.id AND e.resenas_base_total = 0 AND e.resenas_base_suma = 0;

UPDATE public.refaccionarias f SET
  resenas_base_total = GREATEST(COALESCE(f.total_resenas, 0) - r.n, 0),
  resenas_base_suma  = CASE WHEN GREATEST(COALESCE(f.total_resenas, 0) - r.n, 0) = 0 THEN 0
                            ELSE GREATEST(COALESCE(f.calificacion_promedio, 0) * COALESCE(f.total_resenas, 0) - r.suma, 0) END
  FROM (SELECT rf.id, COUNT(re.id) AS n, COALESCE(SUM(re.estrellas), 0) AS suma
          FROM public.refaccionarias rf
          LEFT JOIN public.resenas_ecosistema re ON re.refaccionaria_id = rf.id
         GROUP BY rf.id) r
 WHERE f.id = r.id AND f.resenas_base_total = 0 AND f.resenas_base_suma = 0;

CREATE OR REPLACE FUNCTION public.actualizar_calificacion_destino(p_establecimiento_id BIGINT, p_refaccionaria_id BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_n    INTEGER;
  v_suma NUMERIC;
BEGIN
  IF p_establecimiento_id IS NOT NULL THEN
    PERFORM 1 FROM public.establecimientos_servicio WHERE id = p_establecimiento_id FOR UPDATE;
    SELECT COUNT(*), COALESCE(SUM(estrellas), 0) INTO v_n, v_suma
      FROM public.resenas_ecosistema WHERE establecimiento_id = p_establecimiento_id;
    UPDATE public.establecimientos_servicio SET
      total_resenas = resenas_base_total + v_n,
      calificacion_promedio = CASE WHEN resenas_base_total + v_n = 0 THEN 0
                                   ELSE ROUND((resenas_base_suma + v_suma) / (resenas_base_total + v_n), 2) END
     WHERE id = p_establecimiento_id;
  END IF;
  IF p_refaccionaria_id IS NOT NULL THEN
    PERFORM 1 FROM public.refaccionarias WHERE id = p_refaccionaria_id FOR UPDATE;
    SELECT COUNT(*), COALESCE(SUM(estrellas), 0) INTO v_n, v_suma
      FROM public.resenas_ecosistema WHERE refaccionaria_id = p_refaccionaria_id;
    UPDATE public.refaccionarias SET
      total_resenas = resenas_base_total + v_n,
      calificacion_promedio = CASE WHEN resenas_base_total + v_n = 0 THEN 0
                                   ELSE ROUND((resenas_base_suma + v_suma) / (resenas_base_total + v_n), 2) END
     WHERE id = p_refaccionaria_id;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.actualizar_calificacion_destino(BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_resenas_recalcular()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM public.actualizar_calificacion_destino(NEW.establecimiento_id, NEW.refaccionaria_id);
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM public.actualizar_calificacion_destino(OLD.establecimiento_id, OLD.refaccionaria_id);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_resenas_recalcular ON public.resenas_ecosistema;
CREATE TRIGGER trg_resenas_recalcular
  AFTER INSERT OR UPDATE OR DELETE ON public.resenas_ecosistema
  FOR EACH ROW EXECUTE FUNCTION public.trg_resenas_recalcular();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'resenas_estrellas_rango_chk' AND conrelid = 'public.resenas_ecosistema'::regclass) THEN
    ALTER TABLE public.resenas_ecosistema ADD CONSTRAINT resenas_estrellas_rango_chk CHECK (estrellas BETWEEN 1 AND 5) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'resenas_destino_unico_chk' AND conrelid = 'public.resenas_ecosistema'::regclass) THEN
    ALTER TABLE public.resenas_ecosistema ADD CONSTRAINT resenas_destino_unico_chk CHECK (num_nonnulls(refaccionaria_id, establecimiento_id) = 1) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE public.resenas_ecosistema VALIDATE CONSTRAINT resenas_estrellas_rango_chk;
ALTER TABLE public.resenas_ecosistema VALIDATE CONSTRAINT resenas_destino_unico_chk;

CREATE INDEX IF NOT EXISTS idx_resenas_establecimiento ON public.resenas_ecosistema (establecimiento_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resenas_refaccionaria  ON public.resenas_ecosistema (refaccionaria_id, created_at DESC);

ALTER TABLE public.resenas_ecosistema ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "fase4_resenas_lectura_publica" ON public.resenas_ecosistema;
CREATE POLICY "fase4_resenas_lectura_publica" ON public.resenas_ecosistema
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "fase4_resenas_insert_autenticado" ON public.resenas_ecosistema;
CREATE POLICY "fase4_resenas_insert_autenticado" ON public.resenas_ecosistema
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND estrellas BETWEEN 1 AND 5);

-- ══════════════════════════════════════════════════════════════════════════
--   FASE 4: ESTABLECIMIENTOS
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.establecimientos_servicio ADD COLUMN IF NOT EXISTS verificado BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.establecimientos_servicio ALTER COLUMN verificado SET DEFAULT FALSE;

ALTER TABLE public.establecimientos_servicio ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "fase4_establecimientos_lectura" ON public.establecimientos_servicio;
CREATE POLICY "fase4_establecimientos_lectura" ON public.establecimientos_servicio
  FOR SELECT TO anon, authenticated
  USING ((activo = TRUE AND verificado = TRUE) OR propietario_id = auth.uid());

DROP POLICY IF EXISTS "fase4_establecimientos_insert_propietario" ON public.establecimientos_servicio;
CREATE POLICY "fase4_establecimientos_insert_propietario" ON public.establecimientos_servicio
  FOR INSERT TO authenticated
  WITH CHECK (propietario_id = auth.uid() AND verificado = FALSE
              AND COALESCE(total_resenas, 0) = 0 AND COALESCE(calificacion_promedio, 0) = 0
              AND resenas_base_total = 0 AND resenas_base_suma = 0);

-- ══════════════════════════════════════════════════════════════════════════
--   FASE 4: PEDIDOS MULTI-DESTINO
-- ══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.pedidos           ADD COLUMN IF NOT EXISTS subtotal_servicios NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.sub_ordenes_envio ADD COLUMN IF NOT EXISTS tipo_suborden      TEXT NOT NULL DEFAULT 'refacciones';
ALTER TABLE public.sub_ordenes_envio ADD COLUMN IF NOT EXISTS refaccionaria_id   BIGINT REFERENCES public.refaccionarias(id) ON DELETE SET NULL;
ALTER TABLE public.sub_ordenes_envio ADD COLUMN IF NOT EXISTS establecimiento_id BIGINT REFERENCES public.establecimientos_servicio(id) ON DELETE SET NULL;
ALTER TABLE public.sub_ordenes_envio ADD COLUMN IF NOT EXISTS origen_lat         DOUBLE PRECISION;
ALTER TABLE public.sub_ordenes_envio ADD COLUMN IF NOT EXISTS origen_lng         DOUBLE PRECISION;
ALTER TABLE public.pedido_items      ADD COLUMN IF NOT EXISTS tipo_item          TEXT NOT NULL DEFAULT 'refaccion';
ALTER TABLE public.pedido_items      ADD COLUMN IF NOT EXISTS establecimiento_id BIGINT REFERENCES public.establecimientos_servicio(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sub_ordenes_tipo_chk' AND conrelid = 'public.sub_ordenes_envio'::regclass) THEN
    ALTER TABLE public.sub_ordenes_envio ADD CONSTRAINT sub_ordenes_tipo_chk CHECK (tipo_suborden IN ('refacciones', 'servicio')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pedido_items_tipo_chk' AND conrelid = 'public.pedido_items'::regclass) THEN
    ALTER TABLE public.pedido_items ADD CONSTRAINT pedido_items_tipo_chk CHECK (tipo_item IN ('refaccion', 'servicio_grua', 'servicio_diagnostico_movil', 'servicio_vulcanizadora_movil')) NOT VALID;
  END IF;
END;
$$;

ALTER TABLE public.sub_ordenes_envio VALIDATE CONSTRAINT sub_ordenes_tipo_chk;
ALTER TABLE public.pedido_items      VALIDATE CONSTRAINT pedido_items_tipo_chk;

-- ══════════════════════════════════════════════════════════════════════════
--   FASE 6: ENDURECIMIENTO DE SEGURIDAD RLS
-- ══════════════════════════════════════════════════════════════════════════

-- 6.1 Helper: verifica si el usuario actual tiene rol de empleado/admin.
-- Se usa en las políticas WITH CHECK de productos, costos, lotes y movimientos.
CREATE OR REPLACE FUNCTION public.es_personal_autorizado()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id = auth.uid() AND rol IN ('empleado', 'admin_refaccionaria', 'superadmin')
  );
$$;

REVOKE EXECUTE ON FUNCTION public.es_personal_autorizado() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.es_personal_autorizado() TO authenticated;

-- 6.2 PRODUCTOS: escritura solo para personal autorizado (no cliente)
-- SELECT pública se conserva (productos activos visibles para todos).
DROP POLICY IF EXISTS "Insertar productos autenticado" ON public.productos;
DROP POLICY IF EXISTS "Actualizar productos autenticado" ON public.productos;
DROP POLICY IF EXISTS "Eliminar productos autenticado" ON public.productos;
DROP POLICY IF EXISTS "fase6_productos_insert" ON public.productos;
DROP POLICY IF EXISTS "fase6_productos_update" ON public.productos;
DROP POLICY IF EXISTS "fase6_productos_delete" ON public.productos;

CREATE POLICY "fase6_productos_insert" ON public.productos
  FOR INSERT TO authenticated WITH CHECK (public.es_personal_autorizado());
CREATE POLICY "fase6_productos_update" ON public.productos
  FOR UPDATE TO authenticated USING (public.es_personal_autorizado()) WITH CHECK (public.es_personal_autorizado());
CREATE POLICY "fase6_productos_delete" ON public.productos
  FOR DELETE TO authenticated USING (public.es_personal_autorizado());

-- 6.3 PRODUCTOS_COSTOS: lectura y escritura solo para personal autorizado
DROP POLICY IF EXISTS "Ver costos autenticado" ON public.productos_costos;
DROP POLICY IF EXISTS "Gestionar costos autenticado" ON public.productos_costos;
DROP POLICY IF EXISTS "fase6_costos_select" ON public.productos_costos;
DROP POLICY IF EXISTS "fase6_costos_all" ON public.productos_costos;

CREATE POLICY "fase6_costos_select" ON public.productos_costos
  FOR SELECT TO authenticated USING (public.es_personal_autorizado());
CREATE POLICY "fase6_costos_all" ON public.productos_costos
  FOR ALL TO authenticated USING (public.es_personal_autorizado()) WITH CHECK (public.es_personal_autorizado());

-- 6.4 LOTES_IMPORTACION_EXCEL: solo personal autorizado
DROP POLICY IF EXISTS "Gestionar lotes excel" ON public.lotes_importacion_excel;
DROP POLICY IF EXISTS "fase6_lotes_excel" ON public.lotes_importacion_excel;

CREATE POLICY "fase6_lotes_excel" ON public.lotes_importacion_excel
  FOR ALL TO authenticated USING (public.es_personal_autorizado()) WITH CHECK (public.es_personal_autorizado());

-- 6.5 MOVIMIENTOS_INVENTARIO: solo personal autorizado
DROP POLICY IF EXISTS "Gestionar movimientos inventario" ON public.movimientos_inventario;
DROP POLICY IF EXISTS "fase6_movimientos" ON public.movimientos_inventario;

CREATE POLICY "fase6_movimientos" ON public.movimientos_inventario
  FOR ALL TO authenticated USING (public.es_personal_autorizado()) WITH CHECK (public.es_personal_autorizado());

-- 6.6 REFACCIONARIAS: INSERT solo para personal autorizado; UPDATE solo del propietario
DROP POLICY IF EXISTS "Admins crean refaccionarias" ON public.refaccionarias;
DROP POLICY IF EXISTS "Propietarios editan su refaccionaria" ON public.refaccionarias;
DROP POLICY IF EXISTS "fase6_refaccionarias_insert" ON public.refaccionarias;
DROP POLICY IF EXISTS "fase6_refaccionarias_update" ON public.refaccionarias;

CREATE POLICY "fase6_refaccionarias_insert" ON public.refaccionarias
  FOR INSERT TO authenticated WITH CHECK (public.es_personal_autorizado());
CREATE POLICY "fase6_refaccionarias_update" ON public.refaccionarias
  FOR UPDATE TO authenticated
  USING (propietario_id = auth.uid()) WITH CHECK (propietario_id = auth.uid());

-- 6.7 PROFILES: el usuario NO puede cambiar su propio rol
-- Sustituye la política UPDATE original por una que bloquea cambios al campo rol.
DROP POLICY IF EXISTS "Usuarios actualizan su propio perfil" ON public.profiles;
DROP POLICY IF EXISTS "fase6_profiles_update" ON public.profiles;

CREATE POLICY "fase6_profiles_update" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id AND (
    -- El rol no cambia: comparar OLD.rol con NEW.rol
    -- Si el usuario no es personal autorizado, no puede cambiar el rol.
    public.es_personal_autorizado() OR rol = (SELECT p.rol FROM public.profiles p WHERE p.id = auth.uid())
  ));

-- 6.8 MENSAJES_CHAT: solo el usuario autenticado lee y escribe sus mensajes
DROP POLICY IF EXISTS "Acceso a mensajes_chat" ON public.mensajes_chat;
DROP POLICY IF EXISTS "fase6_mensajes_chat" ON public.mensajes_chat;

CREATE POLICY "fase6_mensajes_chat" ON public.mensajes_chat
  FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- 6.9 VISTAS: security_invoker = true para que respeten RLS
-- Sin esto, las vistas usan los permisos de su dueño (postgres) y bypassan RLS.
ALTER VIEW public.vista_productos_marketplace SET (security_invoker = true);
ALTER VIEW public.vista_dashboard_refaccionaria SET (security_invoker = true);

-- ══════════════════════════════════════════════════════════════════════════
--   FIN
-- ══════════════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
COMMIT;
