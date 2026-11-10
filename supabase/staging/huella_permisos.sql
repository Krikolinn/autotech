-- Huella del control de acceso de public y privado: permisos de esquemas, tablas, columnas y funciones, RLS,
-- políticas y privilegios por defecto. preparar-staging.sh la calcula en producción (solo lectura) y exige el mismo
-- valor en staging antes de confirmar la restauración. Una línea por categoría: nombre=md5/cantidad.
-- El dueño de cada objeto se anota como DUEÑO y no se anota quién otorgó el permiso: --no-owner cambia ambos.
-- Las funciones de event triggers de la plataforma (p. ej. rls_auto_enable de proyectos nuevos) no son de la app.
-- Debe ejecutarse con search_path vacío en ambos proyectos: así tipos y expresiones salen siempre con su esquema.
SELECT string_agg(categoria || '=' || md5(elementos) || '/' || n, ' ' ORDER BY categoria)
FROM (
  SELECT categoria, string_agg(elemento, E'\n' ORDER BY elemento) AS elementos, count(*) AS n
  FROM (
    SELECT 'esquemas' AS categoria, e.nspname || ' ' || (
      SELECT coalesce(string_agg(x, ',' ORDER BY x), '') FROM (
        SELECT CASE WHEN a.grantee = e.nspowner THEN 'DUEÑO' WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
          || ':' || a.privilege_type || CASE WHEN a.is_grantable THEN '*' ELSE '' END AS x
        FROM aclexplode(coalesce(e.nspacl, acldefault('n', e.nspowner))) a) s) AS elemento
    FROM pg_namespace e WHERE e.nspname IN ('public', 'privado')
    UNION ALL
    SELECT 'relaciones', n.nspname || '.' || c.relname || ' ' || c.relkind::text || ' rls=' || c.relrowsecurity::text
      || ' forzada=' || c.relforcerowsecurity::text || ' ' || (
      SELECT coalesce(string_agg(x, ',' ORDER BY x), '') FROM (
        SELECT CASE WHEN a.grantee = c.relowner THEN 'DUEÑO' WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
          || ':' || a.privilege_type || CASE WHEN a.is_grantable THEN '*' ELSE '' END AS x
        FROM aclexplode(coalesce(c.relacl, acldefault(CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner))) a) s)
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'privado') AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
    UNION ALL
    SELECT 'columnas', n.nspname || '.' || c.relname || '.' || t.attname || ' ' || (
      SELECT coalesce(string_agg(x, ',' ORDER BY x), '') FROM (
        SELECT CASE WHEN a.grantee = c.relowner THEN 'DUEÑO' WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
          || ':' || a.privilege_type || CASE WHEN a.is_grantable THEN '*' ELSE '' END AS x
        FROM aclexplode(t.attacl) a) s)
    FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'privado') AND t.attacl IS NOT NULL AND NOT t.attisdropped
    UNION ALL
    SELECT 'funciones', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') secdef='
      || p.prosecdef::text || ' cfg=' || coalesce(array_to_string(p.proconfig, ','), '') || ' ' || (
      SELECT coalesce(string_agg(x, ',' ORDER BY x), '') FROM (
        SELECT CASE WHEN a.grantee = p.proowner THEN 'DUEÑO' WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
          || ':' || a.privilege_type || CASE WHEN a.is_grantable THEN '*' ELSE '' END AS x
        FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a) s)
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'privado') AND NOT EXISTS (SELECT 1 FROM pg_event_trigger g WHERE g.evtfoid = p.oid)
    UNION ALL
    SELECT 'politicas', schemaname || '.' || tablename || '.' || policyname || ' ' || permissive || ' '
      || array_to_string(roles, ',') || ' ' || cmd || ' using=' || coalesce(qual, '') || ' check=' || coalesce(with_check, '')
    FROM pg_policies WHERE schemaname IN ('public', 'privado')
    UNION ALL
    SELECT 'acl_defecto', pg_get_userbyid(d.defaclrole) || ' ' || n.nspname || ' ' || d.defaclobjtype::text || ' ' || (
      SELECT coalesce(string_agg(x, ',' ORDER BY x), '') FROM (
        SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END
          || ':' || a.privilege_type || CASE WHEN a.is_grantable THEN '*' ELSE '' END AS x
        FROM aclexplode(d.defaclacl) a) s)
    FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace
    WHERE n.nspname IN ('public', 'privado')
  ) elementos
  GROUP BY categoria
) categorias
