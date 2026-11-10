-- Primer paso de la transacción de restauración en staging (scripts/preparar-staging.sh).
-- pg_dump escribe los permisos de cada objeto respecto a los de fábrica de PostgreSQL y deja los privilegios por
-- defecto para el final del volcado. Un proyecto de Supabase ya trae privilegios por defecto de postgres en public que
-- dan todo a anon, authenticated y service_role: sin este paso, cada tabla y función restaurada los heredaría y
-- quedaría abierta a anon aunque en producción no lo esté. Se retiran aquí; el propio volcado los vuelve a fijar al
-- final, idénticos a producción, y restauracion_verificacion.sql lo comprueba antes de confirmar.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT n.nspname, d.defaclobjtype::text AS tipo, a.grantee
    FROM pg_default_acl d
    JOIN pg_namespace n ON n.oid = d.defaclnamespace
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = 'postgres'::regrole AND n.nspname IN ('public', 'privado') AND a.grantee <> d.defaclrole
  LOOP
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA %I REVOKE ALL ON %s FROM %s', r.nspname,
      CASE r.tipo WHEN 'r' THEN 'TABLES' WHEN 'S' THEN 'SEQUENCES' WHEN 'f' THEN 'FUNCTIONS' WHEN 'T' THEN 'TYPES' END,
      CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(r.grantee)) END);
  END LOOP;
END $$;
