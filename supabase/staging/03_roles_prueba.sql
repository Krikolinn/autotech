-- Asigna roles de PRUEBA en AutoTech Staging a cuentas ya creadas en Supabase Auth del proyecto de staging
-- (Authentication → Users → Add user → Create new user, con «Auto Confirm User»). Nunca correos de clientes o
-- negocios reales. Mínimo privilegio:
--   cliente   → rol cliente, sin negocio.
--   tienda    → rol empleado + administrador SOLO de la refaccionaria DEMO 1 de staging.
--   prestador → rol empleado + administrador SOLO del establecimiento DEMO 1 de staging.
--   tienda2   → OPCIONAL: empleado + administrador SOLO de la refaccionaria DEMO 2.
--   admin     → OPCIONAL: superadmin (panel interno completo). Omítelo si no vas a probar ese panel.
-- Ningún rol recibe permisos internos (operadores_internos).
-- Uso (psql, no el editor SQL del panel):
--   psql "$STAGING_DB_URL" -X -v cliente=... -v tienda=... -v prestador=... [-v tienda2=...] [-v admin=...] -f 03_roles_prueba.sql
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('autotech.cliente', lower(trim(:'cliente')), true),
       set_config('autotech.tienda', lower(trim(:'tienda')), true),
       set_config('autotech.prestador', lower(trim(:'prestador')), true);
\if :{?admin}
SELECT set_config('autotech.admin', lower(trim(:'admin')), true);
\else
SELECT set_config('autotech.admin', '', true);
\endif

\if :{?tienda2}
SELECT set_config('autotech.tienda2', lower(trim(:'tienda2')), true);
\else
SELECT set_config('autotech.tienda2', '', true);
\endif

DO $$
DECLARE
  cliente text := current_setting('autotech.cliente');
  tienda text := current_setting('autotech.tienda');
  prestador text := current_setting('autotech.prestador');
  tienda2 text := current_setting('autotech.tienda2');
  admin text := current_setting('autotech.admin');
  correos text[] := ARRAY[cliente, tienda, prestador];
  c text;
BEGIN
  -- Candado: solo en staging, cuyos negocios ficticios son DEMO y llevan «Staging» en el nombre.
  IF NOT EXISTS (SELECT 1 FROM public.refaccionarias WHERE id = 1 AND es_demo AND nombre_comercial LIKE 'DEMO · % Staging')
     OR NOT EXISTS (SELECT 1 FROM public.establecimientos_servicio WHERE id = 1 AND es_demo AND nombre LIKE 'DEMO · % Staging') THEN
    RAISE EXCEPTION 'Esta base no es AutoTech Staging: no se asignó ningún rol.';
  END IF;
  IF tienda2 <> '' THEN
    IF NOT EXISTS (SELECT 1 FROM public.refaccionarias WHERE id = 2 AND es_demo AND nombre_comercial LIKE 'DEMO · % Staging') THEN
      RAISE EXCEPTION 'Esta base no es AutoTech Staging: no se asignó ningún rol.';
    END IF;
    correos := correos || tienda2;
  END IF;
  IF admin <> '' THEN correos := correos || admin; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(correos) x) <> cardinality(correos) THEN
    RAISE EXCEPTION 'Usa un correo distinto para cada rol de prueba.';
  END IF;
  FOREACH c IN ARRAY correos LOOP
    IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email) = c AND u.email_confirmed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'No hay una cuenta confirmada con el correo % en staging.', c;
    END IF;
  END LOOP;

  -- Perfil base (rol cliente) para las cuentas que todavía no han entrado a la app.
  INSERT INTO public.profiles (id, email, full_name)
  SELECT u.id, u.email, split_part(u.email, '@', 1) FROM auth.users u WHERE lower(u.email) = ANY (correos)
  ON CONFLICT (id) DO NOTHING;

  UPDATE public.profiles p SET rol = 'cliente' FROM auth.users u WHERE u.id = p.id AND lower(u.email) = cliente;
  UPDATE public.profiles p SET rol = 'empleado' FROM auth.users u WHERE u.id = p.id AND lower(u.email) IN (tienda, prestador, tienda2);
  IF admin <> '' THEN
    UPDATE public.profiles p SET rol = 'superadmin' FROM auth.users u WHERE u.id = p.id AND lower(u.email) = admin;
  END IF;

  INSERT INTO public.personal_refaccionaria (usuario_id, refaccionaria_id, rol_negocio, activo)
  SELECT u.id, 1, 'admin', true FROM auth.users u WHERE lower(u.email) = tienda
  ON CONFLICT (usuario_id, refaccionaria_id) DO UPDATE SET rol_negocio = 'admin', activo = true;
  IF tienda2 <> '' THEN
    -- Revoca membresías previas para garantizar SOLO el negocio DEMO 2.
    UPDATE public.personal_refaccionaria SET activo = false
      WHERE usuario_id IN (SELECT id FROM auth.users WHERE lower(email) = tienda2) AND refaccionaria_id <> 2;
    UPDATE public.personal_establecimiento SET activo = false
      WHERE usuario_id IN (SELECT id FROM auth.users WHERE lower(email) = tienda2);
    INSERT INTO public.personal_refaccionaria (usuario_id, refaccionaria_id, rol_negocio, activo)
    SELECT u.id, 2, 'admin', true FROM auth.users u WHERE lower(u.email) = tienda2
    ON CONFLICT (usuario_id, refaccionaria_id) DO UPDATE SET rol_negocio = 'admin', activo = true;
  END IF;
  INSERT INTO public.personal_establecimiento (usuario_id, establecimiento_id, rol_negocio, activo)
  SELECT u.id, 1, 'admin', true FROM auth.users u WHERE lower(u.email) = prestador
  ON CONFLICT (usuario_id, establecimiento_id) DO UPDATE SET rol_negocio = 'admin', activo = true;
END $$;

SELECT u.email, p.rol,
  coalesce((SELECT string_agg('refaccionaria ' || refaccionaria_id || ' (' || rol_negocio || ')', ', ')
    FROM public.personal_refaccionaria WHERE usuario_id = u.id AND activo), '') AS refaccionarias,
  coalesce((SELECT string_agg('establecimiento ' || establecimiento_id || ' (' || rol_negocio || ')', ', ')
    FROM public.personal_establecimiento WHERE usuario_id = u.id AND activo), '') AS establecimientos
FROM auth.users u JOIN public.profiles p ON p.id = u.id
WHERE lower(u.email) IN (current_setting('autotech.cliente'), current_setting('autotech.tienda'),
  current_setting('autotech.prestador'), current_setting('autotech.admin'), current_setting('autotech.tienda2'))
ORDER BY p.rol, u.email;
COMMIT;
