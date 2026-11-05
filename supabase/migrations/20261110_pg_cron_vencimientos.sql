-- RES-5: programa la liberación automática de reservas vencidas.
-- Se aplica DESPUÉS de 20261106..20261109 (requiere public.liberar_reservas_vencidas).
-- Idempotente: elimina cualquier tarea previa con el mismo nombre antes de programarla,
-- de modo que nunca existan tareas duplicadas. La tarea corre como postgres.
-- Reversión: SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'autotech_liberar_reservas';
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

DO $cron$
DECLARE v_job bigint;
BEGIN
  FOR v_job IN SELECT jobid FROM cron.job WHERE jobname = 'autotech_liberar_reservas' LOOP
    PERFORM cron.unschedule(v_job);
  END LOOP;
  PERFORM cron.schedule('autotech_liberar_reservas', '*/5 * * * *', 'SELECT public.liberar_reservas_vencidas();');
END;
$cron$;
