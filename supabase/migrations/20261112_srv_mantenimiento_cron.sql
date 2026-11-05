BEGIN;

CREATE OR REPLACE FUNCTION public.mantenimiento_servicios()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_vencidas integer; v_minimizadas integer;
BEGIN
  IF auth.uid() IS NOT NULL AND privado.es_superadmin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Solo el superadmin o un job sin sesión puede mantener servicios'
      USING ERRCODE = '42501';
  END IF;
  v_vencidas := privado.vencer_solicitudes_servicio(NULL);
  v_minimizadas := privado.minimizar_ubicaciones_servicio();
  RETURN jsonb_build_object('vencidas', v_vencidas, 'minimizadas', v_minimizadas);
END;
$$;
REVOKE ALL ON FUNCTION public.mantenimiento_servicios() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mantenimiento_servicios() TO authenticated;

-- No instala extensiones ni modifica el trabajo de reservas.
DO $cron$
DECLARE v_job bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'cron') THEN
    FOR v_job IN SELECT jobid FROM cron.job WHERE jobname = 'autotech_mantenimiento_servicios' LOOP
      PERFORM cron.unschedule(v_job);
    END LOOP;
    PERFORM cron.schedule('autotech_mantenimiento_servicios', '*/5 * * * *', 'SELECT public.mantenimiento_servicios();');
  ELSE
    RAISE NOTICE 'pg_cron no instalado: no se programó autotech_mantenimiento_servicios';
  END IF;
END;
$cron$;

COMMIT;
