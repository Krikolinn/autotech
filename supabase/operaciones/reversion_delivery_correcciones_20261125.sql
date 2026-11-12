-- Reversión de 20261125: restaura delivery_apto. No vuelve a otorgar privilegios a service_role
-- (el SELECT sobre delivery_tarifas nunca estuvo versionado). Revertir antes que 20261124.
BEGIN;
DO $$ DECLARE d text; BEGIN
 SELECT definicion INTO d FROM privado.delivery_correcciones_respaldo WHERE clave='privado.delivery_apto(uuid)';
 IF d IS NULL THEN RAISE EXCEPTION 'Falta el respaldo de delivery_apto'; END IF;
 EXECUTE d;
END $$;
REVOKE ALL ON FUNCTION privado.delivery_apto(uuid) FROM PUBLIC,anon,authenticated,service_role;
DROP TABLE privado.delivery_correcciones_respaldo;
COMMIT;
