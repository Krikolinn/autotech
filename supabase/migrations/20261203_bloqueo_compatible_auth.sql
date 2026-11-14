-- 20261203: el bloqueo de acceso debe usar un baneo FINITO.
-- Supabase Auth no puede leer banned_until='infinity' (error «Scan error … banned_until … into type *time.Time»):
-- cualquier operación de Auth sobre esa cuenta (cerrar sesión, administración, inicio de sesión) responde HTTP 500.
-- Lo detectó la E2E de Delivery en staging tras admin_suspender_cuenta (privado.bloquear_acceso, 20261122).
-- 1. Sustituye el literal en privado.bloquear_acceso y en la anonimización (anonimizar_cuenta antes de 20261201,
--    anonimizar_cuenta_base después), editando solo ese texto: aplica igual con o sin 20261128–20261202.
-- 2. Repara las cuentas ya bloqueadas con 'infinity'. 100 años equivale al ban_duration 876000h de Auth.
BEGIN;
DO $$
DECLARE f regprocedure;
BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='privado' AND p.proname IN ('bloquear_acceso','anonimizar_cuenta','anonimizar_cuenta_base')
     AND p.prosrc LIKE '%banned_until=''infinity''%' LOOP
  -- CREATE OR REPLACE conserva dueño, privilegios, SECURITY DEFINER y search_path.
  EXECUTE replace(pg_get_functiondef(f),'banned_until=''infinity''','banned_until=now()+interval ''100 years''');
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname IN ('public','privado') AND p.prosrc LIKE '%banned_until=''infinity''%') THEN
  RAISE EXCEPTION 'Quedan funciones con baneo infinito';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='privado' AND p.proname='bloquear_acceso' AND p.prosrc LIKE '%banned_until=now()+interval ''100 years''%') THEN
  RAISE EXCEPTION 'privado.bloquear_acceso no quedó corregida';
 END IF;
END $$;
UPDATE auth.users SET banned_until=now()+interval '100 years' WHERE banned_until='infinity';
COMMIT;
