-- Último paso de la transacción de restauración en staging (scripts/preparar-staging.sh). El script antepone el cálculo
-- de autotech.permisos_staging (huella_permisos.sql) y autotech.funciones_staging, y pasa con -v las huellas leídas en
-- producción. Si algo difiere, la excepción revierte toda la restauración.
SELECT set_config('autotech.permisos_produccion', :'permisos_produccion', true);
SELECT set_config('autotech.funciones_produccion', :'funciones_produccion', true);
DO $$
BEGIN
  IF current_setting('autotech.permisos_staging') IS DISTINCT FROM current_setting('autotech.permisos_produccion') THEN
    RAISE EXCEPTION 'Los permisos, RLS o políticas restaurados no coinciden con producción.'
      USING DETAIL = format('producción: %s | staging: %s',
        current_setting('autotech.permisos_produccion'), current_setting('autotech.permisos_staging'));
  END IF;
  IF current_setting('autotech.funciones_staging') IS DISTINCT FROM current_setting('autotech.funciones_produccion') THEN
    RAISE EXCEPTION 'Las funciones restauradas no coinciden con producción.'
      USING DETAIL = format('producción: %s | staging: %s',
        current_setting('autotech.funciones_produccion'), current_setting('autotech.funciones_staging'));
  END IF;
END $$;
