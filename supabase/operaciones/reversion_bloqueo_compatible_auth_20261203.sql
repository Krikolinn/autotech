-- Reversión de 20261203: devuelve el texto exacto previo de las funciones (vuelve el baneo 'infinity', con el defecto
-- de Auth descrito en la migración). No deshace la reparación de cuentas: un baneo finito de 100 años sigue bloqueando.
-- Revertir antes que 20261202.
BEGIN;
DO $$
DECLARE f regprocedure;
BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='privado' AND p.proname IN ('bloquear_acceso','anonimizar_cuenta','anonimizar_cuenta_base')
     AND p.prosrc LIKE '%banned_until=now()+interval ''100 years''%' LOOP
  EXECUTE replace(pg_get_functiondef(f),'banned_until=now()+interval ''100 years''','banned_until=''infinity''');
 END LOOP;
END $$;
COMMIT;
