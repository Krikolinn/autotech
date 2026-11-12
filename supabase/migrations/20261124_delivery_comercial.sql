-- Preparación comercial. No modifica el interruptor operativo ni ejecuta pagos.
BEGIN;
CREATE TABLE privado.delivery_comercial_respaldo (clave text PRIMARY KEY, definicion text NOT NULL);
ALTER TABLE privado.delivery_comercial_respaldo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.delivery_comercial_respaldo FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.delivery_comercial_respaldo SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.notificaciones'::regclass AND conname IN ('notificaciones_evento_check','notificaciones_entidad_check');
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='delivery_avisar';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='negocio_solicitar_repartidor';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='repartidor_aceptar_oferta';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='repartidor_confirmar_recogida';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='repartidor_confirmar_entrega';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='negocio_cancelar_entrega';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='interno_revisar_documento_repartidor';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='interno_revisar_repartidor';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='repartidor_mi_panel';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='notificacion_destinatario_vigente';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='delivery_sincronizar_suborden';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='repartidor_registrar_documento';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='notificar';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='notificacion_entidad_vigente';
INSERT INTO privado.delivery_comercial_respaldo SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='delivery_apto';
-- Sigue el registro de definiciones de Delivery v1 sin sobrescribir sus respaldos.
INSERT INTO privado.delivery_definiciones_previas(firma,definicion) VALUES('public.negocio_solicitar_repartidor(bigint)',pg_get_functiondef('public.negocio_solicitar_repartidor(bigint)'::regprocedure));
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('repartidor-documentos','repartidor-documentos',false,5242880,ARRAY['image/jpeg','image/png','application/pdf']);
CREATE FUNCTION public.delivery_puede_leer_documentos() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM privado.delivery_usuario();
 RETURN privado.es_superadmin() OR privado.tiene_permiso_interno('revisar_repartidores');
END; $$;
REVOKE ALL ON FUNCTION public.delivery_puede_leer_documentos() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.delivery_puede_leer_documentos() TO authenticated;
CREATE POLICY delivery_documentos_leer ON storage.objects FOR SELECT TO authenticated
 USING(bucket_id='repartidor-documentos' AND (split_part(name,'/',1)=auth.uid()::text OR public.delivery_puede_leer_documentos()));
CREATE POLICY delivery_documentos_subir ON storage.objects FOR INSERT TO authenticated
 WITH CHECK(bucket_id='repartidor-documentos' AND split_part(name,'/',1)=auth.uid()::text
 AND name ~ ('^'||auth.uid()::text||'/(identificacion|licencia|tarjeta_circulacion|seguro)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|pdf)$')
 AND EXISTS(SELECT 1 FROM public.repartidores WHERE usuario_id=auth.uid()));
CREATE POLICY delivery_documentos_borrar ON storage.objects FOR DELETE TO authenticated
 USING(bucket_id='repartidor-documentos' AND split_part(name,'/',1)=auth.uid()::text);
CREATE POLICY delivery_documentos_limite_leer ON storage.objects AS RESTRICTIVE FOR SELECT TO anon,authenticated USING(bucket_id<>'repartidor-documentos' OR (split_part(name,'/',1)=auth.uid()::text OR public.delivery_puede_leer_documentos()));
CREATE POLICY delivery_documentos_limite_borrar ON storage.objects AS RESTRICTIVE FOR DELETE TO anon,authenticated USING(bucket_id<>'repartidor-documentos' OR (split_part(name,'/',1)=auth.uid()::text));
CREATE POLICY delivery_documentos_limite_subir ON storage.objects AS RESTRICTIVE FOR INSERT TO anon,authenticated WITH CHECK(bucket_id<>'repartidor-documentos' OR (split_part(name,'/',1)=auth.uid()::text AND name ~ ('^'||auth.uid()::text||'/(identificacion|licencia|tarjeta_circulacion|seguro)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|pdf)$') AND EXISTS(SELECT 1 FROM public.repartidores WHERE usuario_id=auth.uid())));
CREATE POLICY delivery_documentos_limite_actualizar ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon,authenticated USING(bucket_id<>'repartidor-documentos' OR (false));
ALTER TABLE public.repartidor_documentos ADD COLUMN archivo_ruta text,
 ADD CONSTRAINT documento_ruta_valida CHECK(archivo_ruta IS NULL OR archivo_ruta ~ ('^'||repartidor::text||'/'||tipo||'-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|pdf)$'));
CREATE FUNCTION public.repartidor_adjuntar_documento(p_tipo text,p_ruta text,p_vence_en date DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM privado.delivery_usuario();
 IF p_ruta IS NULL OR p_tipo IS NULL OR p_tipo NOT IN ('identificacion','licencia','tarjeta_circulacion','seguro')
 OR p_ruta !~ ('^'||auth.uid()::text||'/'||p_tipo||'-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|pdf)$')
 OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='repartidor-documentos' AND name=p_ruta)
 THEN RAISE EXCEPTION 'Archivo inválido o inexistente' USING ERRCODE='22023'; END IF;
 PERFORM public.repartidor_registrar_documento(p_tipo,p_vence_en,NULL);
 UPDATE public.repartidor_documentos SET archivo_ruta=p_ruta WHERE repartidor=auth.uid() AND tipo=p_tipo;
END; $$;
CREATE TABLE public.delivery_tarifas (
 id bigserial PRIMARY KEY, refaccionaria_id bigint REFERENCES public.refaccionarias(id), vigente_desde timestamptz NOT NULL DEFAULT now(),
 modalidad text NOT NULL CHECK(modalidad IN ('envio_directo','auxilio_vial_express')),
 base numeric NOT NULL CHECK(base>=0 AND base<1000000), por_km numeric NOT NULL CHECK(por_km>=0 AND por_km<1000000),
 minimo numeric NOT NULL CHECK(minimo>=0 AND minimo<1000000), porcentaje_repartidor numeric NOT NULL CHECK(porcentaje_repartidor BETWEEN 0 AND 100), activa boolean NOT NULL DEFAULT true
);
CREATE INDEX delivery_tarifas_vigencia ON public.delivery_tarifas(refaccionaria_id,modalidad,vigente_desde DESC,id DESC) WHERE activa;
CREATE TABLE public.delivery_liquidaciones (
 id bigserial PRIMARY KEY, repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id), periodo_inicio date NOT NULL, periodo_fin date NOT NULL CHECK(periodo_fin>=periodo_inicio),
 total numeric NOT NULL CHECK(total>=0), estado text NOT NULL DEFAULT 'borrador' CHECK(estado IN ('borrador','aprobada','pagada','anulada')),
 referencia_pago text CHECK(length(referencia_pago) BETWEEN 1 AND 200), creada_por uuid NOT NULL REFERENCES auth.users(id), aprobada_por uuid REFERENCES auth.users(id), pagada_en timestamptz,
 CHECK(aprobada_por IS NULL OR aprobada_por<>creada_por)
);
CREATE TABLE public.delivery_liquidacion_partidas (
 liquidacion_id bigint NOT NULL REFERENCES public.delivery_liquidaciones(id), entrega_id bigint NOT NULL UNIQUE REFERENCES public.entregas(id), importe numeric NOT NULL CHECK(importe>=0), PRIMARY KEY(liquidacion_id,entrega_id)
);
ALTER TABLE public.ofertas_entrega ADD COLUMN tarifa_id bigint REFERENCES public.delivery_tarifas(id);
ALTER TABLE public.entregas ADD COLUMN tarifa_id bigint REFERENCES public.delivery_tarifas(id);
CREATE FUNCTION privado.delivery_supervisor() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM privado.delivery_usuario();
 IF NOT (privado.es_superadmin() OR privado.tiene_permiso_interno('supervisor_operaciones')) THEN RAISE EXCEPTION 'Sin permiso de operaciones' USING ERRCODE='42501'; END IF;
END; $$;
CREATE FUNCTION privado.delivery_guardar_tarifa(p_negocio bigint,p_modalidad text,p_base numeric,p_por_km numeric,p_minimo numeric,p_porcentaje numeric,p_desde timestamptz,p_activa boolean,p_id bigint) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id bigint;
BEGIN
 IF p_modalidad IS NULL OR p_modalidad NOT IN ('envio_directo','auxilio_vial_express') OR p_base IS NULL OR NOT(p_base>=0 AND p_base<1000000) OR p_por_km IS NULL OR NOT(p_por_km>=0 AND p_por_km<1000000) OR p_minimo IS NULL OR NOT(p_minimo>=0 AND p_minimo<1000000) OR p_porcentaje IS NULL OR NOT(p_porcentaje BETWEEN 0 AND 100) OR p_desde IS NULL OR NOT isfinite(p_desde) OR p_activa IS NULL THEN RAISE EXCEPTION 'Tarifa inválida' USING ERRCODE='22023'; END IF;
 IF p_id IS NULL THEN
 INSERT INTO public.delivery_tarifas(refaccionaria_id,modalidad,base,por_km,minimo,porcentaje_repartidor,vigente_desde,activa) VALUES(p_negocio,p_modalidad,p_base,p_por_km,p_minimo,p_porcentaje,p_desde,p_activa) RETURNING id INTO v_id;
 ELSE
 UPDATE public.delivery_tarifas SET modalidad=p_modalidad,base=p_base,por_km=p_por_km,minimo=p_minimo,porcentaje_repartidor=p_porcentaje,vigente_desde=p_desde,activa=p_activa WHERE id=p_id AND refaccionaria_id IS NOT DISTINCT FROM p_negocio RETURNING id INTO v_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Tarifa ajena o inexistente' USING ERRCODE='42501'; END IF;
 END IF;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'delivery_guardar_tarifa',jsonb_build_object('tarifa',v_id,'negocio',p_negocio));
 RETURN v_id;
END; $$;
CREATE FUNCTION public.negocio_guardar_tarifa_delivery(p_refaccionaria_id bigint,p_modalidad text,p_base numeric,p_por_km numeric,p_minimo numeric,p_porcentaje numeric,p_desde timestamptz DEFAULT now(),p_activa boolean DEFAULT true,p_id bigint DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.delivery_usuario(); IF p_refaccionaria_id IS NULL THEN RAISE EXCEPTION 'Negocio requerido' USING ERRCODE='22023'; END IF; IF NOT privado.administra_refaccionaria(p_refaccionaria_id) THEN RAISE EXCEPTION 'Solo administradores del negocio' USING ERRCODE='42501'; END IF; RETURN privado.delivery_guardar_tarifa(p_refaccionaria_id,p_modalidad,p_base,p_por_km,p_minimo,p_porcentaje,p_desde,p_activa,p_id); END; $$;
CREATE FUNCTION public.admin_guardar_tarifa_delivery(p_modalidad text,p_base numeric,p_por_km numeric,p_minimo numeric,p_porcentaje numeric,p_desde timestamptz DEFAULT now(),p_activa boolean DEFAULT true,p_id bigint DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.delivery_usuario(); IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF; RETURN privado.delivery_guardar_tarifa(NULL,p_modalidad,p_base,p_por_km,p_minimo,p_porcentaje,p_desde,p_activa,p_id); END; $$;
CREATE FUNCTION public.interno_generar_liquidaciones(p_inicio date,p_fin date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; v_id bigint; v_ids bigint[]; resultado jsonb:='[]';
BEGIN
 PERFORM privado.delivery_supervisor();
 IF p_inicio IS NULL OR p_fin IS NULL OR NOT isfinite(p_inicio) OR NOT isfinite(p_fin) OR p_fin<p_inicio THEN RAISE EXCEPTION 'Periodo inválido' USING ERRCODE='22023'; END IF;
 -- Serializa generación y anulación para que una entrega nunca aparezca dos veces.
 PERFORM pg_advisory_xact_lock(20261124,1);
 FOR r IN SELECT DISTINCT e.repartidor FROM public.entregas e WHERE e.estado='entregada' AND e.ganancia_registrada_en IS NOT NULL AND e.entregada_en>=p_inicio::timestamp AT TIME ZONE 'America/Mexico_City' AND e.entregada_en<(p_fin+1)::timestamp AT TIME ZONE 'America/Mexico_City' AND NOT EXISTS(SELECT 1 FROM public.delivery_liquidacion_partidas p WHERE p.entrega_id=e.id) ORDER BY e.repartidor LOOP
 SELECT array_agg(e.id) INTO v_ids FROM public.entregas e WHERE e.repartidor=r.repartidor AND e.estado='entregada' AND e.ganancia_registrada_en IS NOT NULL AND e.entregada_en>=p_inicio::timestamp AT TIME ZONE 'America/Mexico_City' AND e.entregada_en<(p_fin+1)::timestamp AT TIME ZONE 'America/Mexico_City' AND NOT EXISTS(SELECT 1 FROM public.delivery_liquidacion_partidas p WHERE p.entrega_id=e.id);
 INSERT INTO public.delivery_liquidaciones(repartidor,periodo_inicio,periodo_fin,total,creada_por) SELECT r.repartidor,p_inicio,p_fin,sum(pago_repartidor),auth.uid() FROM public.entregas WHERE id=ANY(v_ids) RETURNING id INTO v_id;
 INSERT INTO public.delivery_liquidacion_partidas SELECT v_id,id,pago_repartidor FROM public.entregas WHERE id=ANY(v_ids);
 PERFORM privado.notificar('delivery_liquidacion','delivery:liquidacion:'||v_id||':borrador',r.repartidor,NULL,NULL,'delivery_liquidacion',v_id::text,jsonb_build_object('estado','borrador'),ARRAY['app']);
 INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'delivery_generar_liquidacion',jsonb_build_object('id',v_id));
 resultado:=resultado||jsonb_build_array(v_id);
 END LOOP;
 RETURN resultado;
END; $$;
CREATE FUNCTION privado.delivery_cambiar_liquidacion(p_id bigint,p_estado text,p_referencia text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l public.delivery_liquidaciones;
BEGIN
 PERFORM privado.delivery_supervisor();
 PERFORM pg_advisory_xact_lock(20261124,1);
 SELECT * INTO l FROM public.delivery_liquidaciones WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Liquidación inexistente' USING ERRCODE='22023'; END IF;
 IF p_estado='aprobada' THEN
 IF l.estado<>'borrador' THEN RAISE EXCEPTION 'Solo borradores' USING ERRCODE='22023'; END IF;
 IF l.creada_por=auth.uid() THEN RAISE EXCEPTION 'Doble control: debe aprobar otra persona' USING ERRCODE='42501'; END IF;
 UPDATE public.delivery_liquidaciones SET estado='aprobada',aprobada_por=auth.uid() WHERE id=p_id;
 ELSIF p_estado='pagada' THEN
 IF l.estado<>'aprobada' OR length(btrim(coalesce(p_referencia,''))) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Requiere aprobación y referencia externa' USING ERRCODE='22023'; END IF;
 UPDATE public.delivery_liquidaciones SET estado='pagada',referencia_pago=btrim(p_referencia),pagada_en=now() WHERE id=p_id;
 ELSIF p_estado='anulada' THEN
 IF l.estado NOT IN ('borrador','aprobada') THEN RAISE EXCEPTION 'No se puede anular' USING ERRCODE='22023'; END IF;
 DELETE FROM public.delivery_liquidacion_partidas WHERE liquidacion_id=p_id;
 UPDATE public.delivery_liquidaciones SET estado='anulada' WHERE id=p_id;
 ELSE RAISE EXCEPTION 'Estado inválido' USING ERRCODE='22023'; END IF;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'delivery_liquidacion_'||p_estado,jsonb_build_object('id',p_id));
 PERFORM privado.notificar('delivery_liquidacion','delivery:liquidacion:'||p_id||':'||p_estado,l.repartidor,NULL,NULL,'delivery_liquidacion',p_id::text,jsonb_build_object('estado',p_estado),ARRAY['app']);
END; $$;
CREATE FUNCTION public.interno_aprobar_liquidacion(p_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.delivery_cambiar_liquidacion(p_id,'aprobada'); END; $$;
CREATE FUNCTION public.interno_marcar_liquidacion_pagada(p_id bigint,p_referencia text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.delivery_cambiar_liquidacion(p_id,'pagada',p_referencia); END; $$;
CREATE FUNCTION public.interno_anular_liquidacion(p_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.delivery_cambiar_liquidacion(p_id,'anulada'); END; $$;
CREATE FUNCTION public.interno_listar_liquidaciones() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.delivery_supervisor(); RETURN (SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY id DESC),'[]') FROM public.delivery_liquidaciones l); END; $$;
CREATE OR REPLACE FUNCTION privado.delivery_avisar(p_sub bigint,p_evento text,p_repartidor uuid,p_motivo text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.sub_ordenes_envio; clave text;
BEGIN

 SELECT * INTO s FROM public.sub_ordenes_envio WHERE id=p_sub;
 clave:='delivery:'||p_sub||':'||p_evento||':'||coalesce(p_motivo,'');
 PERFORM privado.notificar(p_evento,clave,p_repartidor,NULL,NULL,'sub_orden',p_sub::text,jsonb_build_object('parte',p_sub,'motivo',p_motivo,'tipo','repartidor'),ARRAY['app']);
 IF p_evento='delivery_oferta' THEN RETURN; END IF;
 PERFORM privado.notificar_negocio(p_evento,clave,'refaccionaria',s.refaccionaria_id,'sub_orden',p_sub::text,jsonb_build_object('parte',p_sub,'motivo',p_motivo),ARRAY['app']);
 PERFORM privado.notificar(p_evento,clave,(SELECT user_id FROM public.pedidos WHERE id=s.pedido_id),NULL,NULL,'sub_orden',p_sub::text,jsonb_build_object('parte',p_sub,'motivo',p_motivo),ARRAY['app']);

END; $$;
CREATE OR REPLACE FUNCTION public.negocio_solicitar_repartidor(p_sub_orden_id bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.sub_ordenes_envio; a privado.ajustes_delivery; r record; modalidad text; cantidad int:=0; oferta bigint; t public.delivery_tarifas; pago numeric;
BEGIN
PERFORM privado.delivery_operativa();
 SELECT * INTO s FROM public.sub_ordenes_envio WHERE id=p_sub_orden_id;
 PERFORM privado.delivery_negocio(s.refaccionaria_id);
 s:=privado.bloquear_suborden(p_sub_orden_id);
 IF s.tipo_suborden<>'refacciones' OR s.estado<>'Confirmada' OR s.modalidad_entrega NOT IN ('envio_directo','auxilio_vial_express') OR s.expira_en<now() THEN RAISE EXCEPTION 'Solo refacciones confirmadas a domicilio con reserva vigente' USING ERRCODE='22023'; END IF;
 IF s.repartidor_id IS NOT NULL OR EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=s.id AND estado<>'cancelada') THEN RAISE EXCEPTION 'La sub-orden ya tiene entrega' USING ERRCODE='22023'; END IF;
 PERFORM privado.delivery_vencer();
 IF EXISTS(SELECT 1 FROM public.ofertas_entrega WHERE sub_orden_id=s.id AND estado='ofrecida') THEN RETURN jsonb_build_object('ok',true); END IF;
 SELECT * INTO a FROM privado.ajustes_delivery;
 SELECT dt.* INTO t FROM public.delivery_tarifas dt WHERE dt.activa AND dt.vigente_desde<=now() AND dt.modalidad=s.modalidad_entrega AND (dt.refaccionaria_id=s.refaccionaria_id OR dt.refaccionaria_id IS NULL) ORDER BY (dt.refaccionaria_id IS NOT NULL) DESC,dt.vigente_desde DESC,dt.id DESC LIMIT 1;
 pago:=CASE WHEN t.id IS NULL THEN round(s.costo_envio*a.porcentaje_repartidor/100,2) ELSE round(greatest(t.minimo,t.base+t.por_km*coalesce(s.distancia_km,0))*t.porcentaje_repartidor/100,2) END;
 FOR r IN SELECT u.* FROM public.repartidores u JOIN public.repartidor_negocios v ON v.repartidor=u.usuario_id
 WHERE v.refaccionaria_id=s.refaccionaria_id AND v.estado='activa' AND u.estado='aprobado' AND u.disponible
 AND privado.delivery_apto(u.usuario_id) AND NOT EXISTS(SELECT 1 FROM public.entregas e WHERE e.repartidor=u.usuario_id AND e.estado IN ('asignada','recogida'))
 AND NOT EXISTS(SELECT 1 FROM public.cuentas_estado c WHERE c.usuario_id=u.usuario_id AND c.estado IN ('desactivada','anonimizada'))
 ORDER BY (u.modalidad='asociado') DESC,u.usuario_id LOOP
 IF modalidad IS NOT NULL AND modalidad<>r.modalidad THEN EXIT; END IF;
 modalidad:=r.modalidad;
 INSERT INTO public.ofertas_entrega(sub_orden_id,repartidor,expira_en,pago_repartidor,tarifa_id) VALUES(s.id,r.usuario_id,clock_timestamp()+make_interval(secs=>a.oferta_segundos),pago,t.id) RETURNING id INTO oferta;
 PERFORM privado.delivery_avisar(s.id,'delivery_oferta',r.usuario_id,'Oferta de entrega #'||oferta); cantidad:=cantidad+1;
 END LOOP;
 IF cantidad=0 THEN RAISE EXCEPTION 'No hay repartidores vinculados, aprobados y disponibles' USING ERRCODE='P0001'; END IF;
 RETURN jsonb_build_object('ofertas',cantidad);

END; $$;
CREATE OR REPLACE FUNCTION public.repartidor_aceptar_oferta(p_oferta bigint) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.ofertas_entrega; r public.repartidores; s public.sub_ordenes_envio; e bigint;
BEGIN
PERFORM privado.delivery_operativa();
 SELECT * INTO o FROM public.ofertas_entrega WHERE id=p_oferta AND repartidor=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'Oferta ajena o inexistente' USING ERRCODE='42501'; END IF;
 s:=privado.bloquear_suborden(o.sub_orden_id);
 SELECT * INTO r FROM public.repartidores WHERE usuario_id=auth.uid() FOR UPDATE;
 SELECT * INTO o FROM public.ofertas_entrega WHERE id=p_oferta FOR UPDATE;
 IF o.estado<>'ofrecida' OR o.expira_en<=clock_timestamp() THEN RAISE EXCEPTION 'Oferta vencida o retirada' USING ERRCODE='22023'; END IF;
 IF s.estado<>'Confirmada' OR s.repartidor_id IS NOT NULL OR s.expira_en<now() OR r.estado<>'aprobado' OR NOT r.disponible OR NOT privado.delivery_apto(auth.uid()) OR NOT EXISTS(SELECT 1 FROM public.repartidor_negocios WHERE repartidor=auth.uid() AND refaccionaria_id=s.refaccionaria_id AND estado='activa') THEN RAISE EXCEPTION 'Oferta no disponible' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.entregas WHERE repartidor=auth.uid() AND estado IN ('asignada','recogida')) OR EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=s.id AND estado<>'cancelada') THEN RAISE EXCEPTION 'Ya existe una entrega activa' USING ERRCODE='22023'; END IF;
 INSERT INTO public.entregas(sub_orden_id,repartidor,pago_repartidor,tarifa_id) VALUES(s.id,auth.uid(),o.pago_repartidor,o.tarifa_id)
 ON CONFLICT(sub_orden_id) DO UPDATE SET repartidor=excluded.repartidor,estado='asignada',asignada_en=now(),pago_repartidor=excluded.pago_repartidor,tarifa_id=excluded.tarifa_id,cancelada_motivo=NULL WHERE entregas.estado='cancelada' RETURNING id INTO e;
 UPDATE public.ofertas_entrega SET estado=CASE WHEN id=p_oferta THEN 'aceptada' ELSE 'retirada' END WHERE sub_orden_id=s.id AND estado='ofrecida';
 UPDATE public.sub_ordenes_envio SET repartidor_id=auth.uid() WHERE id=s.id;
 PERFORM privado.delivery_avisar(s.id,'delivery_asignada',auth.uid(),'Repartidor asignado'); RETURN e;

END; $$;
CREATE OR REPLACE FUNCTION public.repartidor_confirmar_recogida(p_entrega bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.entregas;
BEGIN

 e:=privado.delivery_entrega(p_entrega);
 IF e.estado<>'asignada' THEN RAISE EXCEPTION 'La entrega no está asignada' USING ERRCODE='22023'; END IF;
 PERFORM privado.cambiar_estado_suborden(e.sub_orden_id,'En ruta',NULL);
 UPDATE public.entregas SET estado='recogida',recogida_en=now() WHERE id=e.id;
 PERFORM privado.delivery_avisar(e.sub_orden_id,'delivery_en_camino',auth.uid(),'Repartidor en camino');

END; $$;
CREATE OR REPLACE FUNCTION public.repartidor_confirmar_entrega(p_entrega bigint,p_codigo text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.entregas; c public.codigos_entrega; v_sub public.sub_ordenes_envio; v_res record;
BEGIN

 e:=privado.delivery_entrega(p_entrega);
 IF e.estado<>'recogida' OR (SELECT estado FROM public.sub_ordenes_envio WHERE id=e.sub_orden_id)<>'En ruta' THEN RAISE EXCEPTION 'La entrega no está en camino' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_sub FROM public.sub_ordenes_envio WHERE id=e.sub_orden_id;
 SELECT * INTO c FROM public.codigos_entrega WHERE sub_orden_id=e.sub_orden_id FOR UPDATE;
 IF NOT FOUND OR c.usado_en IS NOT NULL THEN RAISE EXCEPTION 'Código no disponible' USING ERRCODE='22023'; END IF;
 IF c.intentos>=5 THEN RETURN jsonb_build_object('ok',false,'intentos_restantes',0); END IF;
 IF p_codigo IS DISTINCT FROM c.codigo THEN
 UPDATE public.codigos_entrega SET intentos=intentos+1 WHERE sub_orden_id=e.sub_orden_id;
 IF c.intentos=4 THEN PERFORM privado.delivery_avisar(e.sub_orden_id,'delivery_en_camino',auth.uid(),'Código bloqueado: el cliente debe regenerarlo'); END IF;
 RETURN jsonb_build_object('ok',false,'intentos_restantes',4-c.intentos); END IF;
 UPDATE public.codigos_entrega SET usado_en=now() WHERE sub_orden_id=e.sub_orden_id;
  FOR v_res IN SELECT r.*, i.precio_unitario FROM public.reservas_stock r
      JOIN public.pedido_items i ON i.id = r.pedido_item_id
      WHERE r.sub_orden_id = e.sub_orden_id AND r.estado = 'activa' ORDER BY r.producto_id, r.id FOR UPDATE OF r LOOP
    UPDATE public.productos SET stock_reservado = stock_reservado - v_res.cantidad WHERE id = v_res.producto_id;
    UPDATE public.reservas_stock SET estado = 'consumida', motivo_cierre = 'Entregada', cerrada_en = now() WHERE id = v_res.id;
    INSERT INTO public.movimientos_inventario (producto_id, tipo_movimiento, cantidad, precio_unitario, pedido_id, usuario_id, notas)
      VALUES (v_res.producto_id, 'salida_venta', v_res.cantidad, v_res.precio_unitario, v_sub.pedido_id,
        auth.uid(), 'Entrega sub-orden #' || e.sub_orden_id || ', item #' || v_res.pedido_item_id);
  END LOOP;
  UPDATE public.sub_ordenes_envio SET entregada_en = now() WHERE id = e.sub_orden_id;
  PERFORM privado.cambiar_estado_suborden(e.sub_orden_id, 'Entregada', NULL);
  PERFORM privado.devengar_comision_suborden(e.sub_orden_id);

 UPDATE public.entregas SET estado='entregada',entregada_en=now(),ganancia_registrada_en=now(),ultima_lat=NULL,ultima_lng=NULL,ultima_en=NULL,precision_m=NULL WHERE id=e.id;
 PERFORM privado.delivery_avisar(e.sub_orden_id,'delivery_entregada',auth.uid(),'Entrega confirmada');
 RETURN jsonb_build_object('ok',true);

END; $$;
CREATE OR REPLACE FUNCTION public.negocio_cancelar_entrega(p_entrega bigint,p_motivo text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.entregas; negocio bigint;
BEGIN
PERFORM privado.delivery_usuario();
 SELECT * INTO e FROM public.entregas WHERE id=p_entrega;
 SELECT refaccionaria_id INTO negocio FROM public.sub_ordenes_envio WHERE id=e.sub_orden_id;
 PERFORM privado.delivery_negocio(negocio); PERFORM privado.bloquear_suborden(e.sub_orden_id);
 SELECT * INTO e FROM public.entregas WHERE id=p_entrega FOR UPDATE;
 IF e.estado<>'asignada' OR length(coalesce(p_motivo,''))>500 THEN RAISE EXCEPTION 'Solo se cancela antes de recoger' USING ERRCODE='22023'; END IF;
 UPDATE public.entregas SET estado='cancelada',cancelada_motivo=p_motivo WHERE id=e.id;
 UPDATE public.sub_ordenes_envio SET repartidor_id=NULL WHERE id=e.sub_orden_id;
 UPDATE public.ofertas_entrega SET estado='retirada' WHERE sub_orden_id=e.sub_orden_id AND estado IN ('aceptada','ofrecida');
 PERFORM privado.delivery_avisar(e.sub_orden_id,'delivery_cancelada',e.repartidor,'Asignación cancelada');

END; $$;
CREATE OR REPLACE FUNCTION public.interno_revisar_documento_repartidor(p_documento bigint,p_decision text,p_notas text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid;
BEGIN
PERFORM privado.delivery_revisor();
 IF p_decision IS NULL OR p_decision NOT IN ('aprobado','rechazado') OR length(coalesce(p_notas,''))>500 THEN RAISE EXCEPTION 'Decisión inválida' USING ERRCODE='22023'; END IF;
 SELECT repartidor INTO u FROM public.repartidor_documentos WHERE id=p_documento;
 PERFORM 1 FROM public.repartidores WHERE usuario_id=u FOR UPDATE;
 IF p_decision='aprobado' AND NOT EXISTS(SELECT 1 FROM public.repartidor_documentos d JOIN storage.objects o ON o.bucket_id='repartidor-documentos' AND o.name=d.archivo_ruta WHERE d.id=p_documento) THEN RAISE EXCEPTION 'Adjunta un archivo antes de aprobar' USING ERRCODE='22023'; END IF;
 UPDATE public.repartidor_documentos SET estado=p_decision,notas=p_notas WHERE id=p_documento;
 IF NOT FOUND THEN RAISE EXCEPTION 'Documento inexistente' USING ERRCODE='22023'; END IF;
 IF p_decision='rechazado' THEN UPDATE public.repartidores SET estado='pendiente',disponible=false WHERE usuario_id=u AND estado='aprobado'; END IF;

 PERFORM privado.notificar('delivery_documento_revisado','delivery:documento:'||p_documento||':'||gen_random_uuid(),u,NULL,NULL,'delivery_documento',p_documento::text,jsonb_build_object('estado',p_decision),ARRAY['app']);
END; $$;
CREATE OR REPLACE FUNCTION public.interno_revisar_repartidor(p_usuario uuid,p_decision text,p_motivo text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_revisor();
 PERFORM 1 FROM public.repartidores WHERE usuario_id=p_usuario FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Repartidor inexistente' USING ERRCODE='22023'; END IF;
 IF p_decision IS NULL OR p_decision NOT IN ('aprobado','suspendido','rechazado') OR length(coalesce(p_motivo,''))>500 THEN RAISE EXCEPTION 'Decisión inválida' USING ERRCODE='22023'; END IF;
 IF p_decision='aprobado' AND NOT privado.delivery_apto(p_usuario) THEN RAISE EXCEPTION 'Faltan vehículo activo o documentos aprobados vigentes' USING ERRCODE='22023'; END IF;
 UPDATE public.repartidores SET estado=p_decision,disponible=false,revisado_por=auth.uid(),revisado_en=now(),motivo=p_motivo WHERE usuario_id=p_usuario;

 PERFORM privado.notificar('delivery_documento_revisado','delivery:revision:'||gen_random_uuid(),p_usuario,NULL,NULL,'delivery_repartidor',p_usuario::text,jsonb_build_object('estado',p_decision),ARRAY['app']);
END; $$;
CREATE OR REPLACE FUNCTION public.repartidor_mi_panel() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario();
 PERFORM privado.delivery_vencer();
 RETURN jsonb_build_object('liquidaciones',(SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY id DESC),'[]') FROM public.delivery_liquidaciones l WHERE repartidor=auth.uid()),'habilitado',(SELECT habilitado FROM privado.ajustes_delivery),'intervalo_ubicacion_segundos',(SELECT intervalo_ubicacion_segundos FROM privado.ajustes_delivery),
 'servidor_en',clock_timestamp(),'perfil',(SELECT to_jsonb(r) FROM public.repartidores r WHERE usuario_id=auth.uid()),
 'vehiculos',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY id),'[]') FROM public.repartidor_vehiculos v WHERE repartidor=auth.uid()),
 'documentos',(SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY id),'[]') FROM public.repartidor_documentos d WHERE repartidor=auth.uid()),
 'vinculos',(SELECT coalesce(jsonb_agg(to_jsonb(v)||jsonb_build_object('nombre',r.nombre_comercial)),'[]') FROM public.repartidor_negocios v JOIN public.refaccionarias r ON r.id=v.refaccionaria_id WHERE repartidor=auth.uid()),
 'oferta',(SELECT to_jsonb(o)||jsonb_build_object('refaccionaria',r.nombre_comercial) FROM public.ofertas_entrega o JOIN public.sub_ordenes_envio s ON s.id=o.sub_orden_id JOIN public.refaccionarias r ON r.id=s.refaccionaria_id WHERE o.repartidor=auth.uid() AND o.estado='ofrecida' ORDER BY o.expira_en,o.id LIMIT 1),
 'entrega',(SELECT to_jsonb(e)||jsonb_build_object('destino_lat',s.destino_gps_lat,'destino_lng',s.destino_gps_lng,'destino_texto',s.destino_texto,'origen_lat',s.origen_lat,'origen_lng',s.origen_lng,'refaccionaria',(SELECT nombre_comercial FROM public.refaccionarias WHERE id=s.refaccionaria_id)) FROM public.entregas e JOIN public.sub_ordenes_envio s ON s.id=e.sub_orden_id WHERE e.repartidor=auth.uid() AND e.estado IN ('asignada','recogida')),
 'historial',(SELECT coalesce(jsonb_agg(to_jsonb(h)),'[]') FROM (SELECT id,sub_orden_id,estado,entregada_en,pago_repartidor,ganancia_registrada_en FROM public.entregas WHERE repartidor=auth.uid() AND estado IN ('entregada','cancelada') ORDER BY asignada_en DESC LIMIT 50) h),
 'ganancias',(SELECT coalesce(sum(pago_repartidor),0) FROM public.entregas WHERE repartidor=auth.uid() AND estado='entregada' AND ganancia_registrada_en IS NOT NULL));

END; $$;
CREATE OR REPLACE FUNCTION privado.notificacion_destinatario_vigente(n public.notificaciones)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF n.entidad='delivery_documento' THEN RETURN EXISTS(SELECT 1 FROM public.repartidor_documentos WHERE id=n.entidad_id::bigint AND repartidor=n.destinatario_id); END IF;
 IF n.entidad='delivery_repartidor' THEN RETURN n.entidad_id=n.destinatario_id::text; END IF;
 IF n.entidad='delivery_liquidacion' THEN RETURN EXISTS(SELECT 1 FROM public.delivery_liquidaciones WHERE id=n.entidad_id::bigint AND repartidor=n.destinatario_id); END IF;
  IF n.clave_idempotencia LIKE 'delivery:%' AND n.entidad='sub_orden' AND n.tipo_negocio IS NULL
    AND (EXISTS(SELECT 1 FROM public.ofertas_entrega WHERE sub_orden_id=n.entidad_id::bigint AND repartidor=n.destinatario_id)
      OR EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=n.entidad_id::bigint AND repartidor=n.destinatario_id)) THEN RETURN true; END IF;
  IF n.evento='invitacion_personal' THEN
    RETURN EXISTS (SELECT 1 FROM public.invitaciones_negocio i JOIN auth.users u ON u.id=n.destinatario_id
      WHERE i.id=n.entidad_id::uuid AND lower(btrim(u.email))=i.correo);
  END IF;
  IF n.tipo_negocio IS NOT NULL THEN
    RETURN privado.notificacion_personal(n.destinatario_id,n.tipo_negocio,n.negocio_id);
  END IF;
  RETURN CASE n.entidad
    WHEN 'sub_orden' THEN EXISTS (SELECT 1 FROM public.sub_ordenes_envio s JOIN public.pedidos p ON p.id=s.pedido_id
      WHERE s.id=n.entidad_id::bigint AND p.user_id=n.destinatario_id)
    WHEN 'solicitud_servicio' THEN EXISTS (SELECT 1 FROM public.solicitudes_servicio WHERE id=n.entidad_id::bigint AND cliente_id=n.destinatario_id)
    WHEN 'oferta_servicio' THEN EXISTS (SELECT 1 FROM public.ofertas_servicio o JOIN public.solicitudes_servicio s ON s.id=o.solicitud_id
      WHERE o.id=n.entidad_id::bigint AND s.cliente_id=n.destinatario_id)
    WHEN 'alta_comercial' THEN EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial WHERE id=n.entidad_id::bigint AND solicitante_id=n.destinatario_id)
    ELSE false END;
END;
$$;
CREATE OR REPLACE FUNCTION privado.delivery_sincronizar_suborden() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.estado IN ('Cancelada','Expirada','Rechazada') THEN
  UPDATE public.ofertas_entrega SET estado='retirada' WHERE sub_orden_id=NEW.id AND estado='ofrecida';
  IF EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=NEW.id AND estado IN ('asignada','recogida')) THEN
   UPDATE public.entregas SET estado='cancelada',cancelada_motivo=NEW.estado,ultima_lat=NULL,ultima_lng=NULL,ultima_en=NULL,precision_m=NULL WHERE sub_orden_id=NEW.id AND estado IN ('asignada','recogida');
   PERFORM privado.delivery_avisar(NEW.id,'delivery_cancelada',OLD.repartidor_id,NEW.estado);
   NEW.repartidor_id:=NULL;
  END IF;
 ELSIF NEW.estado IN ('En ruta','Entregada') AND EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=NEW.id AND estado IN ('asignada','recogida') AND repartidor<>auth.uid()) THEN
  RAISE EXCEPTION 'La entrega asignada debe confirmarla el repartidor' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION public.repartidor_registrar_documento(p_tipo text,p_vence_en date DEFAULT NULL,p_notas text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
PERFORM privado.delivery_usuario();
 PERFORM 1 FROM public.repartidores WHERE usuario_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Regístrate como repartidor' USING ERRCODE='42501'; END IF;
 IF p_tipo IS NULL OR p_tipo NOT IN ('identificacion','licencia','tarjeta_circulacion','seguro') OR length(coalesce(p_notas,''))>500 OR p_vence_en<current_date THEN RAISE EXCEPTION 'Documento inválido' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.entregas WHERE repartidor=auth.uid() AND estado IN ('asignada','recogida')) THEN RAISE EXCEPTION 'Termina tu entrega antes de editar documentos' USING ERRCODE='22023'; END IF;
 INSERT INTO public.repartidor_documentos(repartidor,tipo,vence_en,notas) VALUES(auth.uid(),p_tipo,p_vence_en,p_notas)
 ON CONFLICT(repartidor,tipo) DO UPDATE SET estado='pendiente',archivo_ruta=NULL,vence_en=excluded.vence_en,notas=excluded.notas;
 UPDATE public.repartidores SET estado='pendiente',disponible=false WHERE usuario_id=auth.uid() AND estado='aprobado';

END; $$;
CREATE OR REPLACE FUNCTION privado.notificar(p_evento text,p_clave text,p_destinatario uuid,p_tipo_negocio text,
  p_negocio_id bigint,p_entidad text,p_entidad_id text,p_datos jsonb,p_canales text[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c record; v_motivo text; v_datos jsonb; v_claves text[]; v_total integer := 0; v_insertadas integer;
BEGIN
  IF p_destinatario IS NULL THEN RETURN 0; END IF;
  -- Lista por evento: jamás se copia una fila de negocio completa ni un JSON del navegador.
  v_claves := CASE
    WHEN p_evento LIKE 'delivery_%' THEN ARRAY['parte','estado','motivo','tipo']
    WHEN p_evento LIKE 'pedido_%' THEN ARRAY['pedido','parte','total_con_iva','responder_antes','modalidad','motivo']
    WHEN p_evento='reserva_por_vencer' THEN ARRAY['pedido','parte','tipo','expira_en']
    WHEN p_evento='auxilio_solicitud_nueva' THEN ARRAY['categoria','distancia_aprox_km','vence_en']
    WHEN p_evento LIKE 'oferta_%' THEN ARRAY['solicitud','oferta']
    WHEN p_evento='servicio_mensaje' THEN ARRAY['solicitud','codigo','minutos']
    WHEN p_evento LIKE 'servicio_%' THEN ARRAY['solicitud','estado']
    WHEN p_evento='invitacion_personal' THEN ARRAY['negocio','rol','expira_en']
    WHEN p_evento='alta_comercial_cambio' THEN ARRAY['nombre_comercial','estado','motivo']
    ELSE ARRAY[]::text[] END;
  SELECT coalesce(jsonb_object_agg(key,CASE WHEN key IN
      ('motivo','negocio','nombre_comercial','modalidad','categoria','estado','rol','tipo')
      THEN to_jsonb(privado.notificacion_texto(value #>> '{}',CASE WHEN key='motivo' THEN 140 ELSE 120 END))
      ELSE value END),'{}') INTO v_datos FROM jsonb_each(p_datos) WHERE key=ANY(v_claves);
  FOR c IN SELECT * FROM public.notificaciones_canales WHERE canal=ANY(p_canales) ORDER BY canal LOOP
    -- Solo estos eventos ameritan correo, incluso si un productor se equivoca de canales.
    IF c.canal='correo' AND p_evento NOT IN ('pedido_nuevo','pedido_rechazado','pedido_listo','reserva_por_vencer',
      'auxilio_solicitud_nueva','oferta_recibida','oferta_aceptada','servicio_cancelado','invitacion_personal',
      'alta_comercial_cambio') THEN CONTINUE; END IF;
    v_motivo := NULL;
    IF NOT c.activo THEN v_motivo := 'canal_inactivo';
    ELSIF c.canal='correo' AND NOT EXISTS (SELECT 1 FROM auth.users
      WHERE id=p_destinatario AND email_confirmed_at IS NOT NULL AND nullif(btrim(email),'') IS NOT NULL)
      THEN v_motivo := 'sin_correo_verificado'; END IF;
    INSERT INTO public.notificaciones(evento,clave_idempotencia,destinatario_id,canal,tipo_negocio,negocio_id,
      entidad,entidad_id,datos,estado,motivo_descarte,proveedor,entregada_en)
    VALUES(p_evento,p_clave,p_destinatario,c.canal,p_tipo_negocio,p_negocio_id,p_entidad,p_entidad_id,v_datos,
      CASE WHEN v_motivo IS NOT NULL THEN 'descartada' WHEN c.canal='app' THEN 'entregada' ELSE 'pendiente' END,
      v_motivo,c.proveedor,CASE WHEN c.canal='app' AND v_motivo IS NULL THEN clock_timestamp() END)
    ON CONFLICT(clave_idempotencia,destinatario_id,canal) DO NOTHING;
    GET DIAGNOSTICS v_insertadas=ROW_COUNT;
    v_total := v_total+v_insertadas;
  END LOOP;
  RETURN v_total;
END;
$$;
CREATE OR REPLACE FUNCTION privado.notificacion_entidad_vigente(n public.notificaciones)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.sub_ordenes_envio; v public.solicitudes_servicio; o public.ofertas_servicio;
BEGIN
  IF NOT privado.notificacion_destinatario_vigente(n) THEN RETURN false; END IF;
  IF n.evento LIKE 'delivery_%' THEN
    IF n.evento='delivery_oferta' THEN RETURN EXISTS(SELECT 1 FROM public.ofertas_entrega WHERE sub_orden_id=n.entidad_id::bigint AND repartidor=n.destinatario_id AND estado='ofrecida' AND expira_en>clock_timestamp()); END IF;
    RETURN true;
  END IF;
  IF n.entidad='sub_orden' THEN
    SELECT * INTO s FROM public.sub_ordenes_envio WHERE id=n.entidad_id::bigint;
    IF NOT FOUND THEN RETURN false; END IF;
    RETURN CASE n.evento
      WHEN 'pedido_nuevo' THEN s.estado='Pendiente' AND s.expira_en>clock_timestamp()
      WHEN 'pedido_confirmado' THEN s.estado IN ('Confirmada','Lista para recoger','En ruta')
      WHEN 'pedido_listo' THEN s.estado IN ('Lista para recoger','En ruta')
      WHEN 'pedido_rechazado' THEN s.estado='Rechazada'
      WHEN 'pedido_vencido' THEN s.estado='Expirada'
      WHEN 'pedido_entregado' THEN s.estado='Entregada'
      WHEN 'pedido_cancelado_cliente' THEN s.estado='Cancelada'
      WHEN 'reserva_por_vencer' THEN s.expira_en>clock_timestamp()
        AND s.expira_en=(n.datos->>'expira_en')::timestamptz AND
        ((n.datos->>'tipo'='respuesta_negocio' AND s.estado='Pendiente') OR
         (n.datos->>'tipo'='retiro_cliente' AND s.estado IN ('Confirmada','Lista para recoger','En ruta')))
      ELSE false END;
  ELSIF n.entidad IN ('solicitud_servicio','oferta_servicio') THEN
    IF n.entidad='oferta_servicio' THEN
      SELECT * INTO o FROM public.ofertas_servicio WHERE id=n.entidad_id::bigint;
      IF NOT FOUND THEN RETURN false; END IF;
      SELECT * INTO v FROM public.solicitudes_servicio WHERE id=o.solicitud_id;
    ELSE SELECT * INTO v FROM public.solicitudes_servicio WHERE id=n.entidad_id::bigint; END IF;
    IF NOT FOUND THEN RETURN false; END IF;
    RETURN CASE n.evento
      WHEN 'auxilio_solicitud_nueva' THEN v.estado IN ('abierta','con_ofertas') AND v.expira_en>clock_timestamp()
        AND privado.proveedor_elegible_punto(n.negocio_id,v.categoria,v.latitud,v.longitud,v.es_demo,false)
      WHEN 'oferta_recibida' THEN o.estado='enviada' AND o.expira_en>clock_timestamp()
        AND v.estado IN ('abierta','con_ofertas') AND v.expira_en>clock_timestamp()
      WHEN 'oferta_aceptada' THEN o.estado='aceptada' AND v.estado IN ('aceptada','en_camino','en_servicio')
      WHEN 'oferta_no_elegida' THEN o.estado IN ('rechazada','descartada') AND v.estado NOT IN ('cancelada_cliente','cancelada_proveedor','vencida')
      WHEN 'servicio_mensaje' THEN v.estado IN ('aceptada','en_camino','en_servicio')
      WHEN 'servicio_en_camino' THEN v.estado='en_camino'
      WHEN 'servicio_iniciado' THEN v.estado='en_servicio'
      WHEN 'servicio_completado' THEN v.estado='completada'
      WHEN 'servicio_cancelado' THEN v.estado IN ('cancelada_cliente','cancelada_proveedor')
      WHEN 'servicio_vencido' THEN v.estado='vencida' ELSE false END;
  ELSIF n.entidad='invitacion' THEN
    RETURN EXISTS (SELECT 1 FROM public.invitaciones_negocio i WHERE i.id=n.entidad_id::uuid
      AND i.aceptada_en IS NULL AND i.revocada_en IS NULL AND i.expira_en>clock_timestamp())
      AND NOT EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial a WHERE a.estado IN ('suspendida','revocada')
        AND ((n.tipo_negocio='refaccionaria' AND a.refaccionaria_id=n.negocio_id)
          OR (n.tipo_negocio='establecimiento' AND a.establecimiento_id=n.negocio_id)));
  ELSIF n.entidad='alta_comercial' THEN
    RETURN EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial WHERE id=n.entidad_id::bigint);
  END IF;
  RETURN false;
END;
$$;
CREATE OR REPLACE FUNCTION privado.delivery_apto(p_usuario uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$

BEGIN
RETURN EXISTS(SELECT 1 FROM public.repartidor_vehiculos v WHERE v.repartidor=p_usuario AND v.activo
 AND EXISTS(SELECT 1 FROM public.repartidor_documentos d WHERE d.repartidor=p_usuario AND d.tipo='identificacion' AND d.estado='aprobado' AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='repartidor-documentos' AND o.name=d.archivo_ruta) AND (d.vence_en IS NULL OR d.vence_en>=current_date))
 AND (v.tipo='bicicleta' OR EXISTS(SELECT 1 FROM public.repartidor_documentos d WHERE d.repartidor=p_usuario AND d.tipo='licencia' AND d.estado='aprobado' AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='repartidor-documentos' AND o.name=d.archivo_ruta) AND (d.vence_en IS NULL OR d.vence_en>=current_date))));
END; $$;
-- Amplía los CHECK conservando todos los eventos introducidos por migraciones previas.
DO $$ DECLARE c text; BEGIN
 SELECT definicion INTO c FROM privado.delivery_comercial_respaldo WHERE clave='notificaciones_evento_check';
 ALTER TABLE public.notificaciones DROP CONSTRAINT notificaciones_evento_check;
 EXECUTE 'ALTER TABLE public.notificaciones ADD CONSTRAINT notificaciones_evento_check '||left(c,length(c)-1)||' OR evento IN (''delivery_oferta'',''delivery_asignada'',''delivery_en_camino'',''delivery_entregada'',''delivery_cancelada'',''delivery_documento_revisado'',''delivery_liquidacion''))';
 SELECT definicion INTO c FROM privado.delivery_comercial_respaldo WHERE clave='notificaciones_entidad_check';
 ALTER TABLE public.notificaciones DROP CONSTRAINT notificaciones_entidad_check;
 EXECUTE 'ALTER TABLE public.notificaciones ADD CONSTRAINT notificaciones_entidad_check '||left(c,length(c)-1)||' OR entidad IN (''delivery_documento'',''delivery_repartidor'',''delivery_liquidacion''))';
END; $$;
ALTER TABLE public.delivery_tarifas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_tarifas FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.delivery_tarifas TO authenticated;
ALTER TABLE public.delivery_liquidaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_liquidaciones FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.delivery_liquidaciones TO authenticated;
ALTER TABLE public.delivery_liquidacion_partidas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_liquidacion_partidas FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.delivery_liquidacion_partidas TO authenticated;
GRANT SELECT ON public.delivery_tarifas TO anon;
CREATE POLICY delivery_tarifas_publicas ON public.delivery_tarifas FOR SELECT TO anon,authenticated USING(refaccionaria_id IS NULL AND activa AND vigente_desde<=now());
CREATE POLICY delivery_tarifas_negocio ON public.delivery_tarifas FOR SELECT TO authenticated USING(privado.gestiona_refaccionaria(refaccionaria_id) OR privado.es_superadmin() OR EXISTS(SELECT 1 FROM public.personal_refaccionaria WHERE refaccionaria_id=delivery_tarifas.refaccionaria_id AND usuario_id=auth.uid() AND activo AND rol_negocio='admin'));
CREATE POLICY delivery_liquidaciones_propias ON public.delivery_liquidaciones FOR SELECT TO authenticated USING(repartidor=auth.uid());
CREATE POLICY delivery_partidas_propias ON public.delivery_liquidacion_partidas FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.delivery_liquidaciones l WHERE l.id=liquidacion_id AND l.repartidor=auth.uid()));
REVOKE ALL ON SEQUENCE public.delivery_tarifas_id_seq,public.delivery_liquidaciones_id_seq FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.delivery_puede_leer_documentos() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.delivery_puede_leer_documentos() TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_adjuntar_documento(text,text,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_adjuntar_documento(text,text,date) TO authenticated;
REVOKE ALL ON FUNCTION privado.delivery_supervisor() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.delivery_guardar_tarifa(bigint,text,numeric,numeric,numeric,numeric,timestamptz,boolean,bigint) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.negocio_guardar_tarifa_delivery(bigint,text,numeric,numeric,numeric,numeric,timestamptz,boolean,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.negocio_guardar_tarifa_delivery(bigint,text,numeric,numeric,numeric,numeric,timestamptz,boolean,bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_guardar_tarifa_delivery(text,numeric,numeric,numeric,numeric,timestamptz,boolean,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_guardar_tarifa_delivery(text,numeric,numeric,numeric,numeric,timestamptz,boolean,bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.interno_generar_liquidaciones(date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_generar_liquidaciones(date,date) TO authenticated;
REVOKE ALL ON FUNCTION privado.delivery_cambiar_liquidacion(bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.interno_aprobar_liquidacion(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_aprobar_liquidacion(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.interno_marcar_liquidacion_pagada(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_marcar_liquidacion_pagada(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.interno_anular_liquidacion(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_anular_liquidacion(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.interno_listar_liquidaciones() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_listar_liquidaciones() TO authenticated;
CREATE FUNCTION public.interno_listar_repartidores() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM privado.delivery_revisor();
 RETURN (SELECT coalesce(jsonb_agg((to_jsonb(r)-'ultima_lat'-'ultima_lng'-'ultima_en')||jsonb_build_object('documentos',(SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY id),'[]') FROM public.repartidor_documentos d WHERE d.repartidor=r.usuario_id),'vehiculos',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY id),'[]') FROM public.repartidor_vehiculos v WHERE v.repartidor=r.usuario_id)) ORDER BY r.usuario_id),'[]') FROM public.repartidores r);
END; $$;
REVOKE ALL ON FUNCTION public.interno_listar_repartidores() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_listar_repartidores() TO authenticated;
REVOKE ALL ON FUNCTION privado.delivery_avisar(bigint,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.negocio_solicitar_repartidor(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.negocio_solicitar_repartidor(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_aceptar_oferta(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_aceptar_oferta(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_confirmar_recogida(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_confirmar_recogida(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_confirmar_entrega(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_confirmar_entrega(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.negocio_cancelar_entrega(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.negocio_cancelar_entrega(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.interno_revisar_documento_repartidor(bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_revisar_documento_repartidor(bigint,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.interno_revisar_repartidor(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_revisar_repartidor(uuid,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.repartidor_mi_panel() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_mi_panel() TO authenticated;
REVOKE ALL ON FUNCTION privado.notificacion_destinatario_vigente(public.notificaciones) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.delivery_sincronizar_suborden() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.repartidor_registrar_documento(text,date,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_registrar_documento(text,date,text) TO authenticated;
REVOKE ALL ON FUNCTION privado.notificar(text,text,uuid,text,bigint,text,text,jsonb,text[]) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.notificacion_entidad_vigente(public.notificaciones) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.delivery_apto(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
