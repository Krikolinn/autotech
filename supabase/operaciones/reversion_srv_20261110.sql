-- AUTOTECH — Reversión de SRV-1a / SRV-1b / mantenimiento SRV.
-- Ejecutar completa con un propietario de las tablas, fuera de tráfico de SRV.
-- Conserva el ledger sin efecto contable y toda la auditoría administrativa.
-- No modifica reservas, refacciones, establecimientos ni reglas de comisión.
-- Pruebas locales: tests/reversion-srv.test.mjs.
--
-- Procedimiento (desde la raíz del repositorio, antes de ejecutar esta reversión):
-- 1. Exportar las tablas a respaldos/ y verificar que pg_dump termine correctamente:
--    mkdir -p respaldos
--    pg_dump "$DATABASE_URL" --data-only \
--      --table=public.categorias_servicio --table=public.personal_establecimiento \
--      --table=public.capacidades_proveedor --table=public.cobertura_proveedor \
--      --table=public.disponibilidad_proveedor --table=public.solicitudes_servicio \
--      --table=public.ofertas_servicio --table=public.historial_solicitud_servicio \
--      --table=public.codigos_cierre_servicio --table=privado.transiciones_solicitud_servicio \
--      --table=public.comisiones_ledger --table=public.auditoria_administrativa \
--      --table=public.configuracion_publica > respaldos/srv_20261110.sql
-- 2. Para DEMO basta ejecutar este archivo con ON_ERROR_STOP. Para solicitudes reales,
--    confirmar explícitamente en LA MISMA sesión antes de incluir este archivo:
--      SET autotech.reversion_srv_confirmada = 'si';
--    Ninguna confirmación permite retirar comisiones con efecto contable.
--
-- Reaplicación: ejecutar 20261110 → 20261111 → 20261112 tal cual (20261110 usa ADD COLUMN IF NOT EXISTS
-- para la columna de auditoría que esta reversión conserva). No restaurar automáticamente los respaldos:
-- la reaplicación crea tablas SRV vacías y conserva el histórico existente.
-- Sin cadena de conexión (plan Free), el respaldo del paso 1 puede hacerse como en la Fase B: consultas de
-- solo lectura que devuelven las filas en JSON, guardadas en respaldos/ (700/600, fuera de Git).

BEGIN;

-- Las guardas preceden a toda modificación. Bloquear escrituras hasta COMMIT evita
-- que entren solicitudes reales o comisiones contables entre la comprobación y el DROP.
DO $guardas$
BEGIN
  IF to_regclass('public.solicitudes_servicio') IS NOT NULL THEN
    LOCK TABLE public.solicitudes_servicio IN ACCESS EXCLUSIVE MODE;
  END IF;
  IF to_regclass('public.comisiones_ledger') IS NOT NULL THEN
    LOCK TABLE public.comisiones_ledger IN ACCESS EXCLUSIVE MODE;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'comisiones_ledger'
      AND column_name = 'solicitud_servicio_id') THEN
    IF EXISTS (SELECT 1 FROM public.comisiones_ledger
      WHERE solicitud_servicio_id IS NOT NULL AND estado NOT IN ('sin_tarifa', 'anulada')) THEN
      RAISE EXCEPTION 'Reversión SRV abortada: existen comisiones de servicios con efecto contable';
    END IF;
  END IF;
  IF to_regclass('public.solicitudes_servicio') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.solicitudes_servicio WHERE es_demo = false)
      AND current_setting('autotech.reversion_srv_confirmada', true) IS DISTINCT FROM 'si' THEN
      RAISE EXCEPTION 'Reversión SRV abortada: existen solicitudes reales; exporta a respaldos/ y confirma con SET autotech.reversion_srv_confirmada = ''si''';
    END IF;
  END IF;
END;
$guardas$;

DO $cron$
DECLARE v_job bigint;
BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    FOR v_job IN SELECT jobid FROM cron.job WHERE jobname = 'autotech_mantenimiento_servicios' LOOP
      PERFORM cron.unschedule(v_job);
    END LOOP;
  END IF;
END;
$cron$;

DROP POLICY IF EXISTS ledger_lectura_establecimiento ON public.comisiones_ledger;
DO $ledger$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'comisiones_ledger'
      AND column_name = 'solicitud_servicio_id') THEN
    UPDATE public.comisiones_ledger
      SET solicitud_servicio_id = NULL,
          notas = concat_ws(E'\n', nullif(notas, ''), 'solicitud de servicio retirada en reversión SRV')
      WHERE solicitud_servicio_id IS NOT NULL;
  END IF;
END;
$ledger$;
ALTER TABLE IF EXISTS public.comisiones_ledger
  DROP CONSTRAINT IF EXISTS comisiones_ledger_solicitud_servicio_check;
-- La FK y el UNIQUE propios de la columna se retiran junto con ella.
ALTER TABLE IF EXISTS public.comisiones_ledger DROP COLUMN IF EXISTS solicitud_servicio_id;

-- Lista explícita de RPC de 20261110, 20261111 y 20261112. Sin CASCADE.
DROP FUNCTION IF EXISTS public.mantenimiento_servicios();
DROP FUNCTION IF EXISTS public.admin_guardar_categoria_servicio(text, text, boolean, boolean, boolean, integer);
DROP FUNCTION IF EXISTS public.admin_asignar_personal_establecimiento(uuid, bigint, text);
DROP FUNCTION IF EXISTS public.admin_revocar_personal_establecimiento(uuid, bigint);
DROP FUNCTION IF EXISTS public.proveedor_guardar_capacidades(bigint, jsonb);
DROP FUNCTION IF EXISTS public.admin_verificar_capacidad(bigint, text, boolean);
DROP FUNCTION IF EXISTS public.proveedor_guardar_cobertura(bigint, numeric, double precision, double precision);
DROP FUNCTION IF EXISTS public.proveedor_declarar_disponibilidad(bigint, text, numeric);
DROP FUNCTION IF EXISTS public.proveedores_en_cobertura(text, double precision, double precision);
DROP FUNCTION IF EXISTS public.cliente_crear_solicitud_servicio(jsonb);
DROP FUNCTION IF EXISTS public.cliente_mis_solicitudes(integer);
DROP FUNCTION IF EXISTS public.cliente_aceptar_oferta(bigint);
DROP FUNCTION IF EXISTS public.cliente_rechazar_oferta(bigint, text);
DROP FUNCTION IF EXISTS public.cliente_cancelar_solicitud(bigint, text);
DROP FUNCTION IF EXISTS public.proveedor_bandeja_solicitudes(bigint);
DROP FUNCTION IF EXISTS public.proveedor_enviar_oferta(bigint, bigint, jsonb);
DROP FUNCTION IF EXISTS public.proveedor_retirar_oferta(bigint);
DROP FUNCTION IF EXISTS public.proveedor_actualizar_solicitud(bigint, text, text);
DROP FUNCTION IF EXISTS public.admin_solicitudes_servicio(integer);
DROP FUNCTION IF EXISTS public.vencer_solicitudes_servicio();
DROP FUNCTION IF EXISTS public.cliente_codigo_cierre(bigint, boolean);
DROP FUNCTION IF EXISTS public.proveedor_completar_servicio(bigint, text, boolean);
DROP FUNCTION IF EXISTS public.admin_recalcular_comision_servicio(bigint);

DO $tablas$
BEGIN
  -- DROP TRIGGER IF EXISTS también requiere que exista su tabla en una reejecución.
  IF to_regclass('public.ofertas_servicio') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS oferta_servicio_inmutable ON public.ofertas_servicio;
  END IF;
  IF to_regclass('public.solicitudes_servicio') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS asignacion_servicio_inmutable ON public.solicitudes_servicio;
    ALTER TABLE public.solicitudes_servicio DROP CONSTRAINT IF EXISTS solicitudes_servicio_oferta_aceptada_fk;
  END IF;
END;
$tablas$;
DROP TABLE IF EXISTS public.codigos_cierre_servicio;
DROP TABLE IF EXISTS public.historial_solicitud_servicio;
DROP TABLE IF EXISTS public.ofertas_servicio;
DROP TABLE IF EXISTS public.solicitudes_servicio;
DROP TABLE IF EXISTS privado.transiciones_solicitud_servicio;
DROP TABLE IF EXISTS public.disponibilidad_proveedor;
DROP TABLE IF EXISTS public.cobertura_proveedor;
DROP TABLE IF EXISTS public.capacidades_proveedor;
DROP TABLE IF EXISTS public.personal_establecimiento;
DROP TABLE IF EXISTS public.categorias_servicio;

-- Las políticas de las tablas retiradas ya no dependen de estos helpers privados.
DROP FUNCTION IF EXISTS privado.proteger_oferta_servicio();
DROP FUNCTION IF EXISTS privado.proteger_asignacion_servicio();
DROP FUNCTION IF EXISTS privado.devengar_comision_servicio(bigint);
DROP FUNCTION IF EXISTS privado.calcular_comision_servicio(bigint);
DROP FUNCTION IF EXISTS privado.oferta_servicio_json(bigint);
DROP FUNCTION IF EXISTS privado.vencer_solicitudes_servicio(bigint);
DROP FUNCTION IF EXISTS privado.minimizar_ubicaciones_servicio();
DROP FUNCTION IF EXISTS privado.evento_oferta_servicio(bigint, bigint, text, text);
DROP FUNCTION IF EXISTS privado.cambiar_estado_solicitud(bigint, text, text);
DROP FUNCTION IF EXISTS privado.puede_ver_solicitud_servicio(bigint);
DROP FUNCTION IF EXISTS privado.es_cliente_de_solicitud(bigint);
DROP FUNCTION IF EXISTS privado.proveedor_elegible(bigint, bigint, boolean);
DROP FUNCTION IF EXISTS privado.proveedor_elegible_punto(bigint, text, double precision, double precision, boolean, boolean);
DROP FUNCTION IF EXISTS privado.configuracion_solicitud_servicio(text);
DROP FUNCTION IF EXISTS privado.disponibilidad_vigente(bigint);
DROP FUNCTION IF EXISTS privado.en_zona_piloto(double precision, double precision);
DROP FUNCTION IF EXISTS privado.gestiona_establecimiento(bigint);
DROP FUNCTION IF EXISTS privado.administra_establecimiento(bigint);

DELETE FROM public.configuracion_publica WHERE clave IN (
  'solicitud_servicio_minutos', 'oferta_servicio_minutos', 'solicitudes_servicio_por_hora',
  'retencion_ubicacion_dias', 'disponibilidad_horas_max', 'piloto_servicios'
);

-- auditoria_administrativa.establecimiento_id y todas sus filas quedan intactas.
COMMIT;
