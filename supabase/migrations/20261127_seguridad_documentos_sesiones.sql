-- Fase 3: sesiones revocables en el servidor y documentos de repartidores sin acceso directo de revisores.
-- 1. public.sesion_vigente(): cuenta activa, no baneada ni eliminada y sesión del JWT existente y no vencida.
--    verificar_cuenta_activa (pre-request de PostgREST y RPC de Delivery) y las políticas de Storage la exigen:
--    un access token emitido antes de una suspensión o de revocar la sesión deja de servir en REST, RPC y Storage.
-- 2. Revisores ya no leen Storage con su JWT (ni pueden firmar URL reutilizables): piden acceso por RPC auditada y
--    la Edge Function documento-repartidor entrega el archivo con no-store. El repartidor conserva su carpeta propia.
-- 3. Bitácora de accesos (sin contenido), cupo de archivos por repartidor y suspensión/reactivación administrativas.
-- No toca el interruptor de Delivery ni otros buckets.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.economia_parametros') IS NULL THEN RAISE EXCEPTION 'Requiere 20261126_economia_delivery'; END IF;
END $$;
CREATE TABLE privado.seguridad_respaldo (clave text PRIMARY KEY, definicion text NOT NULL);
ALTER TABLE privado.seguridad_respaldo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.seguridad_respaldo FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.seguridad_respaldo VALUES('public.verificar_cuenta_activa()',pg_get_functiondef('public.verificar_cuenta_activa()'::regprocedure));
INSERT INTO privado.seguridad_respaldo SELECT 'politica:'||polname,pg_get_expr(polqual,polrelid) FROM pg_policy
 WHERE polrelid='storage.objects'::regclass AND polname IN ('delivery_documentos_leer','delivery_documentos_limite_leer');

CREATE FUNCTION public.sesion_vigente() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); s text:=nullif(auth.jwt()->>'session_id','');
BEGIN
 -- Sin usuario (anon o servicio) la autorización la deciden los privilegios y políticas de cada objeto.
 IF u IS NULL THEN RETURN true; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=u AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=now())) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.cuentas_estado WHERE usuario_id=u AND estado IN ('desactivada','anonimizada')) THEN RETURN false; END IF;
 IF s IS NULL THEN RETURN true; END IF;
 IF s !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM auth.sessions WHERE id=s::uuid AND user_id=u AND (not_after IS NULL OR not_after>now()));
END; $$;
REVOKE ALL ON FUNCTION public.sesion_vigente() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.sesion_vigente() TO anon,authenticated,service_role;

-- Conserva el mensaje y código previos para cuentas desactivadas; agrega la sesión revocada.
CREATE OR REPLACE FUNCTION public.verificar_cuenta_activa() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.cuentas_estado
   WHERE usuario_id=auth.uid() AND estado IN ('desactivada','anonimizada')) THEN
  RAISE EXCEPTION 'cuenta_desactivada' USING ERRCODE='42501', HINT='La cuenta está desactivada.';
 END IF;
 IF NOT public.sesion_vigente() THEN
  RAISE EXCEPTION 'sesion_revocada' USING ERRCODE='42501', HINT='Inicia sesión de nuevo.';
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.verificar_cuenta_activa() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.verificar_cuenta_activa() TO anon,authenticated,service_role;

-- Storage: el repartidor solo su carpeta y solo con sesión vigente; nadie más lee con su JWT.
DROP POLICY delivery_documentos_leer ON storage.objects;
CREATE POLICY delivery_documentos_leer ON storage.objects FOR SELECT TO authenticated
 USING(bucket_id='repartidor-documentos' AND split_part(name,'/',1)=auth.uid()::text);
DROP POLICY delivery_documentos_limite_leer ON storage.objects;
CREATE POLICY delivery_documentos_limite_leer ON storage.objects AS RESTRICTIVE FOR SELECT TO anon,authenticated
 USING(bucket_id<>'repartidor-documentos' OR split_part(name,'/',1)=auth.uid()::text);
CREATE POLICY delivery_documentos_sesion ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING(bucket_id<>'repartidor-documentos' OR public.sesion_vigente())
 WITH CHECK(bucket_id<>'repartidor-documentos' OR public.sesion_vigente());
-- Cupo de archivos por repartidor (abuso de almacenamiento); la cuenta corre como definer para no recursar en RLS.
CREATE FUNCTION public.delivery_documentos_cupo_disponible() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN RETURN (SELECT count(*) FROM storage.objects WHERE bucket_id='repartidor-documentos' AND split_part(name,'/',1)=auth.uid()::text)<20; END; $$;
REVOKE ALL ON FUNCTION public.delivery_documentos_cupo_disponible() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.delivery_documentos_cupo_disponible() TO authenticated;
CREATE POLICY delivery_documentos_cupo ON storage.objects AS RESTRICTIVE FOR INSERT TO anon,authenticated
 WITH CHECK(bucket_id<>'repartidor-documentos' OR public.delivery_documentos_cupo_disponible());

-- Bitácora de accesos administrativos a documentos: quién, cuál, con qué base y motivo, cuándo. Sin contenido.
CREATE TABLE public.delivery_documentos_accesos (
 id bigserial PRIMARY KEY, actor uuid NOT NULL REFERENCES auth.users(id), documento_id bigint NOT NULL REFERENCES public.repartidor_documentos(id),
 repartidor uuid NOT NULL, motivo text NOT NULL CHECK(motivo IN ('revision_documental','verificacion_incidente','auditoria_cumplimiento')),
 base_autorizacion text NOT NULL CHECK(base_autorizacion IN ('superadmin','revisar_repartidores')), en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX delivery_documentos_accesos_actor ON public.delivery_documentos_accesos(actor,en DESC);
CREATE FUNCTION privado.delivery_accesos_inmutables() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Bitácora inmutable' USING ERRCODE='42501'; END; $$;
CREATE TRIGGER delivery_documentos_accesos_inmutables BEFORE UPDATE OR DELETE ON public.delivery_documentos_accesos FOR EACH ROW EXECUTE FUNCTION privado.delivery_accesos_inmutables();
ALTER TABLE public.delivery_documentos_accesos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_documentos_accesos FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.delivery_documentos_accesos TO authenticated;
REVOKE ALL ON SEQUENCE public.delivery_documentos_accesos_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY delivery_documentos_accesos_leer ON public.delivery_documentos_accesos FOR SELECT TO authenticated USING(public.economia_puede_supervisar());

-- Autorización por solicitud: revisor vigente, documento con archivo, motivo cerrado y tope de 60 accesos por hora.
CREATE FUNCTION public.interno_autorizar_documento(p_documento bigint,p_motivo text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.repartidor_documentos;
BEGIN
 PERFORM privado.delivery_revisor();
 IF NOT public.sesion_vigente() THEN RAISE EXCEPTION 'sesion_revocada' USING ERRCODE='42501'; END IF;
 IF p_motivo IS NULL OR p_motivo NOT IN ('revision_documental','verificacion_incidente','auditoria_cumplimiento') THEN RAISE EXCEPTION 'Motivo inválido' USING ERRCODE='22023'; END IF;
 SELECT * INTO d FROM public.repartidor_documentos WHERE id=p_documento;
 IF NOT FOUND OR d.archivo_ruta IS NULL THEN RAISE EXCEPTION 'Documento sin archivo' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM public.delivery_documentos_accesos WHERE actor=auth.uid() AND en>now()-interval '1 hour')>=60 THEN
  RAISE EXCEPTION 'limite_accesos' USING ERRCODE='P0001', HINT='Demasiados accesos a documentos en una hora.';
 END IF;
 INSERT INTO public.delivery_documentos_accesos(actor,documento_id,repartidor,motivo,base_autorizacion)
  VALUES(auth.uid(),d.id,d.repartidor,p_motivo,CASE WHEN privado.es_superadmin() THEN 'superadmin' ELSE 'revisar_repartidores' END);
 RETURN jsonb_build_object('ruta',d.archivo_ruta,'tipo',d.tipo);
END; $$;
REVOKE ALL ON FUNCTION public.interno_autorizar_documento(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_autorizar_documento(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION privado.delivery_accesos_inmutables() FROM PUBLIC,anon,authenticated,service_role;

-- Suspensión administrativa: estado de cuenta + baneo + revocación de refresh tokens y sesiones (privado.bloquear_acceso).
CREATE FUNCTION public.admin_suspender_cuenta(p_usuario uuid,p_motivo text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM privado.delivery_usuario();
 IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
 IF p_usuario IS NULL OR p_usuario=auth.uid() THEN RAISE EXCEPTION 'Cuenta inválida' USING ERRCODE='22023'; END IF;
 IF length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 5 AND 300 THEN RAISE EXCEPTION 'Motivo requerido' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_usuario) THEN RAISE EXCEPTION 'Cuenta inexistente' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.cuentas_estado WHERE usuario_id=p_usuario AND estado='anonimizada') THEN RAISE EXCEPTION 'Cuenta anonimizada' USING ERRCODE='22023'; END IF;
 INSERT INTO public.cuentas_estado(usuario_id,estado) VALUES(p_usuario,'desactivada') ON CONFLICT(usuario_id) DO UPDATE SET estado='desactivada',actualizada_en=now();
 PERFORM privado.bloquear_acceso(p_usuario);
 UPDATE public.repartidores SET disponible=false WHERE usuario_id=p_usuario AND disponible;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle) VALUES(auth.uid(),'cuenta_suspendida',p_usuario,jsonb_build_object('motivo',btrim(p_motivo)));
END; $$;
CREATE FUNCTION public.admin_reactivar_cuenta(p_usuario uuid,p_motivo text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM privado.delivery_usuario();
 IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
 IF p_usuario IS NULL OR p_usuario=auth.uid() THEN RAISE EXCEPTION 'Cuenta inválida' USING ERRCODE='22023'; END IF;
 IF length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 5 AND 300 THEN RAISE EXCEPTION 'Motivo requerido' USING ERRCODE='22023'; END IF;
 -- Solo revierte una suspensión administrativa; una cancelación o anonimización del titular no se revierte aquí.
 -- La suspensión debe ser el último cambio de estado: si después el titular desactivó su cuenta, prevalece su decisión.
 IF NOT EXISTS(SELECT 1 FROM public.cuentas_estado c JOIN public.auditoria_administrativa a ON a.accion='cuenta_suspendida'
   AND a.usuario_objetivo=c.usuario_id AND a.ocurrido_en>=c.actualizada_en WHERE c.usuario_id=p_usuario AND c.estado='desactivada') THEN
  RAISE EXCEPTION 'La cuenta no tiene una suspensión administrativa vigente' USING ERRCODE='22023';
 END IF;
 UPDATE public.cuentas_estado SET estado='activa',actualizada_en=now() WHERE usuario_id=p_usuario;
 UPDATE auth.users SET banned_until=NULL WHERE id=p_usuario;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle) VALUES(auth.uid(),'cuenta_reactivada',p_usuario,jsonb_build_object('motivo',btrim(p_motivo)));
END; $$;
REVOKE ALL ON FUNCTION public.admin_suspender_cuenta(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_suspender_cuenta(uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_reactivar_cuenta(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_reactivar_cuenta(uuid,text) TO authenticated;
COMMIT;
