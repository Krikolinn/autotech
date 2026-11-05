-- ALTA-1: cierre del alta directa y protección de reputación/identificadores.
BEGIN;
CREATE OR REPLACE FUNCTION privado.proteger_columnas_establecimiento()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  -- Los triggers de reseñas y las RPC definer conservan el acceso del propietario SQL.
  IF current_user IN ('anon', 'authenticated') AND NOT privado.es_superadmin() THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.es_demo IS DISTINCT FROM false OR NEW.verificado IS DISTINCT FROM false
         OR NEW.calificacion_promedio IS DISTINCT FROM 0::numeric
         OR NEW.total_resenas IS DISTINCT FROM 0
         OR NEW.resenas_base_total IS DISTINCT FROM 0
         OR NEW.resenas_base_suma IS DISTINCT FROM 0::numeric THEN
        RAISE EXCEPTION 'Columna protegida de establecimientos' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.propietario_id IS DISTINCT FROM OLD.propietario_id
       OR NEW.es_demo IS DISTINCT FROM OLD.es_demo OR NEW.verificado IS DISTINCT FROM OLD.verificado
       OR NEW.calificacion_promedio IS DISTINCT FROM OLD.calificacion_promedio
       OR NEW.total_resenas IS DISTINCT FROM OLD.total_resenas
       OR NEW.resenas_base_total IS DISTINCT FROM OLD.resenas_base_total
       OR NEW.resenas_base_suma IS DISTINCT FROM OLD.resenas_base_suma THEN
      RAISE EXCEPTION 'Columna protegida de establecimientos' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION privado.proteger_columnas_establecimiento() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_proteger_columnas_establecimiento ON public.establecimientos_servicio;
CREATE TRIGGER trg_proteger_columnas_establecimiento BEFORE INSERT OR UPDATE ON public.establecimientos_servicio
  FOR EACH ROW EXECUTE FUNCTION privado.proteger_columnas_establecimiento();
DROP POLICY IF EXISTS fase4_establecimientos_insert_propietario ON public.establecimientos_servicio;
REVOKE INSERT ON public.establecimientos_servicio FROM PUBLIC, anon, authenticated;

-- historial_lectura ya llama a privado.puede_leer_historial_suborden(sub_orden_id),
-- sin consultar actor_id. Las RPC existentes son definer y no pierden privilegios.
REVOKE SELECT ON public.historial_estados_suborden FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, sub_orden_id, estado_anterior, estado_nuevo, motivo, ocurrido_en)
  ON public.historial_estados_suborden TO authenticated;
COMMIT;
