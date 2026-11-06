-- Asigna roles a cuentas de PRUEBA ya registradas en staging (desde la app, con correos de prueba propios).
-- Uso: psql "$STAGING_DB_URL" -v cliente=... -v tienda=... -v prestador=... -v admin=... -f 03_roles_prueba.sql
-- Nunca usar correos de clientes o negocios reales.
BEGIN;
UPDATE public.profiles SET rol='superadmin' WHERE email=:'admin';
UPDATE public.profiles SET rol='empleado' WHERE email IN (:'tienda', :'prestador');
INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo)
 SELECT id,1,'admin',true FROM public.profiles WHERE email=:'tienda' ON CONFLICT DO NOTHING;
INSERT INTO public.personal_establecimiento(usuario_id,establecimiento_id,rol_negocio,activo)
 SELECT id,1,'admin',true FROM public.profiles WHERE email=:'prestador' ON CONFLICT DO NOTHING;
SELECT email, rol FROM public.profiles WHERE email IN (:'cliente', :'tienda', :'prestador', :'admin');
COMMIT;
