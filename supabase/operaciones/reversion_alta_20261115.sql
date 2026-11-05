-- ALTA-1: ejecutar completo como propietario SQL, fuera del tráfico de altas.
-- Respaldar solicitudes, verificaciones e historial antes de retirarlos:
-- pg_dump "$DATABASE_URL" --data-only --table=public.actividades_comerciales \
--   --table=public.solicitudes_alta_comercial --table=public.verificaciones_alta_comercial \
--   --table=public.historial_alta_comercial > respaldos/alta_20261115.sql
-- Para altas aprobadas/suspendidas: SET autotech.reversion_alta_confirmada = 'si';
-- Conserva negocios, personal, capacidades, cobertura, roles y auditoría administrativa.
-- Reaplicar 20261114 y 20261115 crea el circuito de solicitudes vacío.
BEGIN;
DO $guardas$
BEGIN
  IF to_regclass('public.solicitudes_alta_comercial') IS NOT NULL THEN
    LOCK TABLE public.solicitudes_alta_comercial IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial WHERE estado IN ('aprobada','suspendida'))
      AND current_setting('autotech.reversion_alta_confirmada',true) IS DISTINCT FROM 'si' THEN
      RAISE EXCEPTION 'Reversión ALTA abortada: hay solicitudes aprobadas/suspendidas; respalda y confirma con SET autotech.reversion_alta_confirmada = ''si''';
    END IF;
  END IF;
END;
$guardas$;
DROP FUNCTION IF EXISTS public.alta_guardar_borrador(bigint,jsonb);
DROP FUNCTION IF EXISTS public.alta_enviar(bigint);
DROP FUNCTION IF EXISTS public.alta_retirar(bigint);
DROP FUNCTION IF EXISTS public.admin_altas_comerciales(text,int);
DROP FUNCTION IF EXISTS public.admin_tomar_alta(bigint);
DROP FUNCTION IF EXISTS public.admin_registrar_verificacion(bigint,text,text,text);
DROP FUNCTION IF EXISTS public.admin_resolver_alta(bigint,text,text[],text);
DROP FUNCTION IF EXISTS public.admin_suspender_alta(bigint,text);
DROP FUNCTION IF EXISTS public.admin_reactivar_alta(bigint,text);
DROP FUNCTION IF EXISTS public.admin_revocar_alta(bigint,text);
DROP FUNCTION IF EXISTS public.admin_guardar_actividad_comercial(text,text,text,text,text[],boolean,text,boolean,int);
DROP FUNCTION IF EXISTS privado.alta_cambiar_vigencia(bigint,text,text);
DROP FUNCTION IF EXISTS privado.alta_historiar(bigint,text,text,text);
DROP FUNCTION IF EXISTS privado.alta_bloquear(bigint,boolean);
DROP POLICY IF EXISTS alta_refaccionaria_habilitada ON public.refaccionarias;
DROP POLICY IF EXISTS alta_establecimiento_habilitado ON public.establecimientos_servicio;
DROP FUNCTION IF EXISTS privado.alta_negocio_habilitado(bigint,text);
DROP TABLE IF EXISTS public.historial_alta_comercial;
DROP FUNCTION IF EXISTS privado.es_solicitante_alta(bigint);
DROP TABLE IF EXISTS public.verificaciones_alta_comercial;
DROP TABLE IF EXISTS public.solicitudes_alta_comercial;
DROP TABLE IF EXISTS public.actividades_comerciales;
DROP TRIGGER IF EXISTS trg_proteger_columnas_establecimiento ON public.establecimientos_servicio;
DROP FUNCTION IF EXISTS privado.proteger_columnas_establecimiento();
-- Definición exacta tras 20261103_rls_rendimiento; restaura el acceso previo.
DROP POLICY IF EXISTS fase4_establecimientos_insert_propietario ON public.establecimientos_servicio;
CREATE POLICY fase4_establecimientos_insert_propietario ON public.establecimientos_servicio
  FOR INSERT TO authenticated WITH CHECK (propietario_id = (SELECT auth.uid()) AND verificado = false
    AND coalesce(total_resenas,0)=0 AND coalesce(calificacion_promedio,0::numeric)=0::numeric
    AND resenas_base_total=0 AND resenas_base_suma=0::numeric);
GRANT INSERT ON public.establecimientos_servicio TO anon,authenticated;
REVOKE SELECT (id,sub_orden_id,estado_anterior,estado_nuevo,motivo,ocurrido_en)
  ON public.historial_estados_suborden FROM authenticated;
GRANT SELECT ON public.historial_estados_suborden TO authenticated;
COMMIT;
