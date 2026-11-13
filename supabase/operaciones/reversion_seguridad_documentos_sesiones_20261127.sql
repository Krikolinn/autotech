-- Reversión de 20261127. Restaura verificar_cuenta_activa y las políticas de lectura previas (revisores leen Storage
-- con su JWT otra vez). La bitácora de accesos se elimina: respaldarla antes en respaldos/. Revertir antes que 20261126.
BEGIN;
DROP FUNCTION public.admin_reactivar_cuenta(uuid,text);
DROP FUNCTION public.admin_suspender_cuenta(uuid,text);
DROP FUNCTION public.interno_autorizar_documento(bigint,text);
DROP TABLE public.delivery_documentos_accesos;
DROP FUNCTION privado.delivery_accesos_inmutables();
DROP POLICY delivery_documentos_cupo ON storage.objects;
DROP FUNCTION public.delivery_documentos_cupo_disponible();
DROP POLICY delivery_documentos_sesion ON storage.objects;
DROP POLICY delivery_documentos_leer ON storage.objects;
DROP POLICY delivery_documentos_limite_leer ON storage.objects;
DO $$ DECLARE q text; BEGIN
 SELECT definicion INTO q FROM privado.seguridad_respaldo WHERE clave='politica:delivery_documentos_leer';
 EXECUTE 'CREATE POLICY delivery_documentos_leer ON storage.objects FOR SELECT TO authenticated USING('||q||')';
 SELECT definicion INTO q FROM privado.seguridad_respaldo WHERE clave='politica:delivery_documentos_limite_leer';
 EXECUTE 'CREATE POLICY delivery_documentos_limite_leer ON storage.objects AS RESTRICTIVE FOR SELECT TO anon,authenticated USING('||q||')';
 SELECT definicion INTO q FROM privado.seguridad_respaldo WHERE clave='public.verificar_cuenta_activa()';
 EXECUTE q;
END $$;
REVOKE ALL ON FUNCTION public.verificar_cuenta_activa() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.verificar_cuenta_activa() TO anon,authenticated,service_role;
DROP FUNCTION public.sesion_vigente();
DROP TABLE privado.seguridad_respaldo;
COMMIT;
