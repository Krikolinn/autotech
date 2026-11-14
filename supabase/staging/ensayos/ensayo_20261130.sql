BEGIN;
SET LOCAL search_path='';
CREATE TEMP TABLE pg_temp._tablas_previas ON COMMIT DROP AS SELECT format('%I.%I',n.nspname,c.relname) t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind='r';
CREATE TEMP TABLE _ensayo_antes ON COMMIT DROP AS SELECT (SELECT md5(string_agg(x,E'\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'con '||conrelid::regclass::text||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE contype<>'n' AND connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'rel '||c.oid::regclass::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','v')
 UNION ALL SELECT 'trg '||tgrelid::regclass::text||'.'||tgname||' '||tgenabled::text||' '||md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado','storage'))
 UNION ALL SELECT 'pol '||polrelid::regclass::text||'.'||polname||' '||polcmd::text||' '||polpermissive::text||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') FROM pg_policy
 UNION ALL SELECT 'bucket '||id||' '||public::text||' '||coalesce(file_size_limit::text,'') FROM storage.buckets
 UNION ALL SELECT 'esquema '||nspname||' '||coalesce(array_to_string(nspacl,','),'') FROM pg_namespace WHERE nspname IN ('public','privado','storage')) s) AS huella, (SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas) AS datos;
CREATE TEMP TABLE _sim(j jsonb) ON COMMIT DROP;
-- ===== migración (archivo versionado, sin BEGIN/COMMIT) =====
DO $$ BEGIN IF to_regclass('public.repartidor_impugnaciones') IS NULL THEN RAISE EXCEPTION 'Requiere 20261129_operaciones_repartidores' USING ERRCODE='P0001'; END IF; END $$;
CREATE TABLE privado.incidentes_conducta_respaldo(clave text PRIMARY KEY,definicion text NOT NULL);
ALTER TABLE privado.incidentes_conducta_respaldo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.incidentes_conducta_respaldo FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.incidentes_conducta_respaldo SELECT x,pg_get_functiondef(x::regprocedure) FROM unnest(ARRAY['public.admin_reactivar_cuenta(uuid,text)','public.negocio_solicitar_repartidor(bigint)']) x;
INSERT INTO privado.incidentes_conducta_respaldo SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint WHERE conname IN ('operadores_internos_permiso_check','notificaciones_evento_check') AND conrelid IN ('public.operadores_internos'::regclass,'public.notificaciones'::regclass);
DO $$ DECLARE r record; t text; extra text; BEGIN FOR r IN SELECT * FROM privado.incidentes_conducta_respaldo WHERE clave NOT LIKE 'public.%' LOOP
 t:=CASE r.clave WHEN 'operadores_internos_permiso_check' THEN 'operadores_internos' ELSE 'notificaciones' END;
 extra:=CASE t WHEN 'operadores_internos' THEN 'permiso=''atender_conducta''' ELSE 'evento=''delivery_incidente''' END;
 EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',t,r.clave);
 EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I ',t,r.clave)||left(r.definicion,length(r.definicion)-1)||' OR '||extra||')';
END LOOP; END $$;
CREATE TABLE public.incidentes_plazos(tipo text PRIMARY KEY,horas_atencion numeric NOT NULL CHECK(horas_atencion>0 AND horas_atencion<'Infinity'::numeric));
-- Plazos técnicos operativos iniciales, configurables por administración de base de datos; no son plazos legales.
INSERT INTO public.incidentes_plazos VALUES ('no_entregado',24),('repartidor_ausente',24),('cliente_ausente',72),('producto_incorrecto',24),('producto_danado',24),('accidente',1),('emergencia',1),('falla_vehiculo',4),('error_direccion',72),('cancelacion_devolucion',24),('disputa_pago',4),('fraude_abuso',4);
CREATE TABLE public.incidentes(
 id bigserial PRIMARY KEY,tipo text NOT NULL REFERENCES public.incidentes_plazos(tipo) CHECK(tipo IN ('no_entregado','repartidor_ausente','cliente_ausente','producto_incorrecto','producto_danado','accidente','emergencia','falla_vehiculo','error_direccion','cancelacion_devolucion','disputa_pago','fraude_abuso')),
 severidad text NOT NULL CHECK(severidad IN ('baja','media','alta','critica')),estado text NOT NULL DEFAULT 'abierto' CHECK(estado IN ('abierto','en_atencion','escalado','resuelto','descartado','apelado','cerrado')),
 sub_orden_id bigint REFERENCES public.sub_ordenes_envio(id),entrega_id bigint REFERENCES public.entregas(id),reportado_por uuid NOT NULL REFERENCES auth.users(id),rol_reportante text NOT NULL CHECK(rol_reportante IN ('cliente','negocio','repartidor','plataforma')),afectado uuid REFERENCES auth.users(id),descripcion text NOT NULL CHECK(length(btrim(descripcion)) BETWEEN 10 AND 2000),responsable_rol text NOT NULL CHECK(responsable_rol IN ('negocio','plataforma')),asignado_a uuid REFERENCES auth.users(id),vence_atencion_en timestamptz NOT NULL,resolucion text,bloqueo_critico boolean NOT NULL DEFAULT false,creado_en timestamptz NOT NULL DEFAULT clock_timestamp(),actualizado_en timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(tipo NOT IN ('accidente','emergencia') OR (severidad='critica' AND responsable_rol='plataforma')),CHECK(NOT bloqueo_critico OR tipo='fraude_abuso'));
CREATE TABLE public.incidentes_eventos(id bigserial PRIMARY KEY,incidente_id bigint NOT NULL REFERENCES public.incidentes(id),actor uuid,de text,a text NOT NULL,texto text,en timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.incidentes_evidencias(incidente_id bigint NOT NULL REFERENCES public.incidentes(id),ruta text PRIMARY KEY,subido_por uuid NOT NULL REFERENCES auth.users(id),en timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX incidentes_pendientes ON public.incidentes(vence_atencion_en) WHERE estado IN ('abierto','en_atencion');
CREATE INDEX incidentes_cuenta ON public.incidentes(afectado) WHERE bloqueo_critico AND estado<>'cerrado';
CREATE FUNCTION public.incidente_puede_ver(p_id bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.sesion_vigente() AND auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.incidentes i WHERE i.id=p_id AND (i.reportado_por=auth.uid() OR i.afectado=auth.uid() OR public.economia_puede_supervisar() OR EXISTS(SELECT 1 FROM public.sub_ordenes_envio s JOIN public.personal_refaccionaria n ON n.refaccionaria_id=s.refaccionaria_id WHERE s.id=i.sub_orden_id AND n.usuario_id=auth.uid() AND n.activo AND n.rol_negocio='admin')))
$$;
CREATE FUNCTION privado.incidente_puede_atender(p_id bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.incidentes i WHERE i.id=p_id AND (public.economia_puede_supervisar() OR (i.responsable_rol='negocio' AND i.severidad<>'critica' AND NOT i.bloqueo_critico AND EXISTS(SELECT 1 FROM public.sub_ordenes_envio s JOIN public.personal_refaccionaria n ON n.refaccionaria_id=s.refaccionaria_id WHERE s.id=i.sub_orden_id AND n.usuario_id=auth.uid() AND n.activo AND n.rol_negocio='admin'))))
$$;
CREATE FUNCTION public.incidente_reportar(p_tipo text,p_descripcion text,p_sub_orden_id bigint DEFAULT NULL,p_entrega_id bigint DEFAULT NULL,p_afectado uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=privado.delivery_usuario(); s public.sub_ordenes_envio; e public.entregas; rol text; sev text; horas numeric; i bigint;
BEGIN
 SELECT horas_atencion INTO horas FROM public.incidentes_plazos WHERE tipo=p_tipo;
 IF horas IS NULL OR length(btrim(coalesce(p_descripcion,''))) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Incidente invalido' USING ERRCODE='22023'; END IF;
 IF p_afectado IS NOT NULL AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_afectado) THEN RAISE EXCEPTION 'Afectado inexistente' USING ERRCODE='22023'; END IF;
 IF p_entrega_id IS NOT NULL THEN SELECT * INTO e FROM public.entregas WHERE id=p_entrega_id; IF NOT FOUND OR (p_sub_orden_id IS NOT NULL AND p_sub_orden_id<>e.sub_orden_id) THEN RAISE EXCEPTION 'Entrega inconsistente' USING ERRCODE='22023'; END IF; END IF;
 SELECT * INTO s FROM public.sub_ordenes_envio WHERE id=coalesce(p_sub_orden_id,e.sub_orden_id);
 IF (p_sub_orden_id IS NOT NULL OR p_entrega_id IS NOT NULL) AND s.id IS NULL THEN RAISE EXCEPTION 'Suborden inexistente' USING ERRCODE='22023'; END IF;
 IF public.economia_puede_supervisar() THEN rol:='plataforma';
 ELSIF EXISTS(SELECT 1 FROM public.pedidos WHERE id=s.pedido_id AND user_id=u) THEN rol:='cliente';
 ELSIF EXISTS(SELECT 1 FROM public.personal_refaccionaria WHERE refaccionaria_id=s.refaccionaria_id AND usuario_id=u AND activo AND rol_negocio='admin') THEN rol:='negocio';
 ELSIF s.repartidor_id=u OR EXISTS(SELECT 1 FROM public.entregas WHERE sub_orden_id=s.id AND repartidor=u AND estado<>'cancelada') THEN rol:='repartidor';
 ELSE RAISE EXCEPTION 'Sin acceso al pedido' USING ERRCODE='42501'; END IF;
 sev:=CASE WHEN p_tipo IN ('accidente','emergencia') THEN 'critica' WHEN p_tipo IN ('falla_vehiculo','disputa_pago','fraude_abuso') THEN 'alta' WHEN p_tipo IN ('cliente_ausente','error_direccion') THEN 'baja' ELSE 'media' END;
 INSERT INTO public.incidentes(tipo,severidad,sub_orden_id,entrega_id,reportado_por,rol_reportante,afectado,descripcion,responsable_rol,vence_atencion_en) VALUES(p_tipo,sev,s.id,p_entrega_id,u,rol,p_afectado,btrim(p_descripcion),CASE WHEN sev IN ('critica','alta') THEN 'plataforma' ELSE 'negocio' END,clock_timestamp()+make_interval(secs=>(horas*3600)::double precision)) RETURNING id INTO i;
 INSERT INTO public.incidentes_eventos(incidente_id,actor,a,texto) VALUES(i,u,'abierto',btrim(p_descripcion));
 RETURN jsonb_build_object('id',i)||CASE WHEN sev='critica' THEN jsonb_build_object('asistencia','Si hay riesgo para la vida llama al 911. Una persona de AutoTech te contactará.') ELSE '{}'::jsonb END;
END $$;
CREATE FUNCTION privado.incidente_transicion(p_id bigint,p_estado text,p_texto text DEFAULT NULL,p_sistema boolean DEFAULT false) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.incidentes; decisor uuid; fecha timestamptz; u uuid:=auth.uid(); permitido boolean;
BEGIN
 IF NOT p_sistema THEN u:=privado.delivery_usuario(); END IF;
 SELECT * INTO i FROM public.incidentes WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Incidente inexistente' USING ERRCODE='22023'; END IF;
 permitido:=CASE i.estado WHEN 'abierto' THEN p_estado IN ('en_atencion','descartado') WHEN 'en_atencion' THEN p_estado IN ('escalado','resuelto','descartado') WHEN 'escalado' THEN p_estado IN ('en_atencion','resuelto') WHEN 'resuelto' THEN p_estado IN ('apelado','cerrado') WHEN 'descartado' THEN p_estado IN ('apelado','cerrado') WHEN 'apelado' THEN p_estado='en_atencion' ELSE false END;
 -- El cron solo enruta vencidos; no toma decisiones sobre el fondo.
 IF p_sistema AND i.estado='abierto' AND p_estado='escalado' THEN permitido:=true; END IF;
 IF NOT coalesce(permitido,false) THEN RAISE EXCEPTION 'Transicion invalida' USING ERRCODE='22023'; END IF;
 SELECT actor,en INTO decisor,fecha FROM public.incidentes_eventos WHERE incidente_id=p_id AND a IN ('resuelto','descartado') ORDER BY id DESC LIMIT 1;
 IF p_sistema THEN
  IF NOT ((p_estado='escalado' AND i.estado IN ('abierto','en_atencion') AND i.vence_atencion_en<=clock_timestamp()) OR (p_estado='cerrado' AND fecha+make_interval(secs=>(privado.parametro_operativo('plazo_impugnacion_dias')*86400)::double precision)<=clock_timestamp())) THEN RAISE EXCEPTION 'Accion de sistema invalida' USING ERRCODE='42501'; END IF;
 ELSIF p_estado='apelado' THEN
  IF u IS DISTINCT FROM i.reportado_por AND u IS DISTINCT FROM i.afectado THEN RAISE EXCEPTION 'Solo reportante o afectado' USING ERRCODE='42501'; END IF;
  IF fecha IS NULL OR clock_timestamp()>fecha+make_interval(secs=>(privado.parametro_operativo('plazo_impugnacion_dias')*86400)::double precision) THEN RAISE EXCEPTION 'Plazo vencido' USING ERRCODE='22023'; END IF;
 ELSE
  IF NOT privado.incidente_puede_atender(p_id) OR (p_estado='cerrado' AND NOT public.economia_puede_supervisar()) THEN RAISE EXCEPTION 'Sin permiso para atender' USING ERRCODE='42501'; END IF;
  IF i.estado='apelado' AND u IS NOT DISTINCT FROM decisor THEN RAISE EXCEPTION 'Revisor distinto requerido' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_estado IN ('resuelto','descartado') AND length(btrim(coalesce(p_texto,''))) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Resolucion requerida' USING ERRCODE='22023'; END IF;
 UPDATE public.incidentes SET estado=p_estado,actualizado_en=clock_timestamp(),asignado_a=CASE WHEN p_estado='en_atencion' THEN u ELSE asignado_a END,resolucion=CASE WHEN p_estado IN ('resuelto','descartado') THEN btrim(p_texto) ELSE resolucion END WHERE id=p_id;
 INSERT INTO public.incidentes_eventos(incidente_id,actor,de,a,texto) VALUES(p_id,CASE WHEN p_sistema THEN NULL ELSE u END,i.estado,p_estado,p_texto);
 PERFORM privado.notificar('delivery_incidente','incidente:'||p_id||':'||(SELECT max(id) FROM public.incidentes_eventos WHERE incidente_id=p_id),i.reportado_por,NULL,NULL,'delivery_repartidor',i.reportado_por::text,jsonb_build_object('estado',p_estado),ARRAY['app']);
END $$;
CREATE FUNCTION public.incidente_cambiar_estado(p_id bigint,p_estado text,p_texto text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.delivery_usuario(); PERFORM privado.incidente_transicion(p_id,p_estado,p_texto); END $$;
CREATE FUNCTION public.interno_incidente_bloqueo(p_id bigint,p_bloqueo boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.delivery_usuario(); PERFORM privado.delivery_supervisor();
 PERFORM 1 FROM public.incidentes WHERE id=p_id AND tipo='fraude_abuso' AND estado<>'cerrado' FOR UPDATE;
 IF NOT FOUND OR p_bloqueo IS NULL THEN RAISE EXCEPTION 'Bloqueo invalido' USING ERRCODE='22023'; END IF;
 UPDATE public.incidentes SET bloqueo_critico=p_bloqueo,actualizado_en=clock_timestamp() WHERE id=p_id;
 INSERT INTO public.incidentes_eventos(incidente_id,actor,de,a,texto) SELECT id,auth.uid(),estado,estado,'Bloqueo critico: '||p_bloqueo FROM public.incidentes WHERE id=p_id;
END $$;
CREATE FUNCTION privado.incidentes_escalar_vencidos() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE r record; n int:=0; BEGIN
 FOR r IN SELECT id FROM public.incidentes WHERE estado IN ('abierto','en_atencion') AND vence_atencion_en<=clock_timestamp() ORDER BY id FOR UPDATE SKIP LOCKED LOOP PERFORM privado.incidente_transicion(r.id,'escalado','Enrutado para atencion humana',true); n:=n+1; END LOOP; RETURN n; END $$;
CREATE FUNCTION privado.incidentes_cerrar_vencidos() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE r record; n int:=0; BEGIN
 FOR r IN SELECT i.id FROM public.incidentes i WHERE estado IN ('resuelto','descartado') AND (SELECT max(en) FROM public.incidentes_eventos WHERE incidente_id=i.id AND a IN ('resuelto','descartado'))+make_interval(secs=>(privado.parametro_operativo('plazo_impugnacion_dias')*86400)::double precision)<=clock_timestamp() ORDER BY i.id FOR UPDATE SKIP LOCKED LOOP PERFORM privado.incidente_transicion(r.id,'cerrado',NULL,true); n:=n+1; END LOOP; RETURN n; END $$;
CREATE OR REPLACE FUNCTION public.admin_reactivar_cuenta(p_usuario uuid,p_motivo text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
 IF EXISTS(SELECT 1 FROM public.incidentes WHERE afectado=p_usuario AND bloqueo_critico AND estado<>'cerrado') THEN RAISE EXCEPTION 'Incidente con bloqueo critico pendiente' USING ERRCODE='42501'; END IF;
 UPDATE public.cuentas_estado SET estado='activa',actualizada_en=now() WHERE usuario_id=p_usuario;
 UPDATE auth.users SET banned_until=NULL WHERE id=p_usuario;
 INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle) VALUES(auth.uid(),'cuenta_reactivada',p_usuario,jsonb_build_object('motivo',btrim(p_motivo)));
END; $$;

CREATE TABLE public.reportes_conducta(id bigserial PRIMARY KEY,folio text NOT NULL UNIQUE DEFAULT gen_random_uuid()::text,denunciante uuid NOT NULL REFERENCES auth.users(id),denunciado uuid REFERENCES auth.users(id),contexto_sub_orden bigint REFERENCES public.sub_ordenes_envio(id),tipo text NOT NULL CHECK(tipo IN ('acoso','hostigamiento','discriminacion','violencia','otro')),descripcion text NOT NULL CHECK(length(btrim(descripcion)) BETWEEN 10 AND 4000),anonimo_frente_a_denunciado boolean NOT NULL DEFAULT true,estado text NOT NULL DEFAULT 'recibido' CHECK(estado IN ('recibido','en_atencion','medidas_aplicadas','concluido')),asignado_a uuid REFERENCES auth.users(id),creado_en timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.reportes_conducta_historial(id bigserial PRIMARY KEY,reporte_id bigint NOT NULL REFERENCES public.reportes_conducta(id),actor uuid NOT NULL,accion text NOT NULL,texto text,en timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.restricciones_asignacion(id bigserial PRIMARY KEY,repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id),contraparte_tipo text NOT NULL CHECK(contraparte_tipo IN ('cliente','negocio')),contraparte_id text NOT NULL,reporte_id bigint NOT NULL REFERENCES public.reportes_conducta(id),creada_por uuid NOT NULL REFERENCES auth.users(id),vigente boolean NOT NULL DEFAULT true);
CREATE INDEX restricciones_activas ON public.restricciones_asignacion(repartidor,contraparte_tipo,contraparte_id) WHERE vigente;
CREATE FUNCTION privado.conducta_operador() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE u uuid:=privado.delivery_usuario(); BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.operadores_internos WHERE usuario_id=u AND permiso='atender_conducta' AND revocado_en IS NULL) THEN RAISE EXCEPTION 'Requiere atender_conducta' USING ERRCODE='42501'; END IF; RETURN u; END $$;
-- Política VOLATILE: toda fila leída por un operador deja rastro, incluso mediante SELECT directo.
CREATE FUNCTION public.conducta_puede_leer(p_id bigint) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$ DECLARE denunciante_real uuid; BEGIN
 IF NOT public.sesion_vigente() OR auth.uid() IS NULL THEN RETURN false; END IF;
 SELECT denunciante INTO denunciante_real FROM public.reportes_conducta WHERE id=p_id;
 IF NOT FOUND THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.operadores_internos WHERE usuario_id=auth.uid() AND permiso='atender_conducta' AND revocado_en IS NULL) THEN
 INSERT INTO public.reportes_conducta_historial(reporte_id,actor,accion) VALUES(p_id,auth.uid(),'lectura'); RETURN true; END IF;
 RETURN denunciante_real=auth.uid(); END $$;
CREATE FUNCTION public.conducta_reportar(p_tipo text,p_descripcion text,p_denunciado uuid DEFAULT NULL,p_contexto_sub_orden bigint DEFAULT NULL,p_anonimo boolean DEFAULT true) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE u uuid:=privado.delivery_usuario(); r public.reportes_conducta; BEGIN
 IF p_tipo IS NULL OR p_tipo NOT IN ('acoso','hostigamiento','discriminacion','violencia','otro') OR length(btrim(coalesce(p_descripcion,''))) NOT BETWEEN 10 AND 4000 OR p_anonimo IS NULL THEN RAISE EXCEPTION 'Reporte invalido' USING ERRCODE='22023'; END IF;
 IF (p_denunciado IS NOT NULL AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_denunciado)) OR (p_contexto_sub_orden IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sub_ordenes_envio WHERE id=p_contexto_sub_orden)) THEN RAISE EXCEPTION 'Contexto invalido' USING ERRCODE='22023'; END IF;
 INSERT INTO public.reportes_conducta(denunciante,denunciado,contexto_sub_orden,tipo,descripcion,anonimo_frente_a_denunciado) VALUES(u,p_denunciado,p_contexto_sub_orden,p_tipo,btrim(p_descripcion),p_anonimo) RETURNING * INTO r;
 INSERT INTO public.reportes_conducta_historial(reporte_id,actor,accion) VALUES(r.id,u,'recibido'); RETURN jsonb_build_object('folio',r.folio,'estado',r.estado); END $$;
CREATE FUNCTION public.conducta_mis_reportes() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE u uuid:=privado.delivery_usuario(); r record; datos jsonb:='[]'; BEGIN
 FOR r IN SELECT id,folio,estado FROM public.reportes_conducta WHERE denunciante=u ORDER BY id LOOP
 IF EXISTS(SELECT 1 FROM public.operadores_internos WHERE usuario_id=u AND permiso='atender_conducta' AND revocado_en IS NULL) THEN INSERT INTO public.reportes_conducta_historial(reporte_id,actor,accion) VALUES(r.id,u,'lectura'); END IF;
 datos:=datos||jsonb_build_array(jsonb_build_object('folio',r.folio,'estado',r.estado)); END LOOP; RETURN datos; END $$;
CREATE FUNCTION public.interno_conducta_tomar(p_id bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE u uuid:=privado.delivery_usuario(); r public.reportes_conducta; BEGIN
 PERFORM privado.conducta_operador(); SELECT * INTO r FROM public.reportes_conducta WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reporte inexistente' USING ERRCODE='22023'; END IF;
 UPDATE public.reportes_conducta SET asignado_a=u,estado=CASE WHEN estado='recibido' THEN 'en_atencion' ELSE estado END WHERE id=p_id RETURNING * INTO r;
 INSERT INTO public.reportes_conducta_historial(reporte_id,actor,accion) VALUES(p_id,u,'lectura'),(p_id,u,'tomado');
 -- No se entrega identidad al denunciado, aunque tenga permiso de operador.
 RETURN to_jsonb(r)-'denunciante'; END $$;
CREATE FUNCTION public.interno_conducta_registrar(p_id bigint,p_nota text,p_estado text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE u uuid:=privado.delivery_usuario(); BEGIN PERFORM privado.conducta_operador();
 IF length(btrim(coalesce(p_nota,''))) NOT BETWEEN 10 AND 4000 OR (p_estado IS NOT NULL AND p_estado NOT IN ('recibido','en_atencion','medidas_aplicadas','concluido')) THEN RAISE EXCEPTION 'Registro invalido' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.reportes_conducta WHERE id=p_id FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION 'Reporte inexistente' USING ERRCODE='22023'; END IF;
 UPDATE public.reportes_conducta SET estado=coalesce(p_estado,estado) WHERE id=p_id;
 INSERT INTO public.reportes_conducta_historial(reporte_id,actor,accion,texto) VALUES(p_id,u,'lectura',NULL),(p_id,u,coalesce(p_estado,'nota'),btrim(p_nota)); END $$;
CREATE FUNCTION public.interno_conducta_aplicar_restriccion(p_reporte bigint,p_repartidor uuid,p_tipo text,p_contraparte text) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE u uuid:=privado.delivery_usuario(); v bigint; BEGIN PERFORM privado.conducta_operador();
 PERFORM 1 FROM public.reportes_conducta WHERE id=p_reporte FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION 'Reporte inexistente' USING ERRCODE='22023'; END IF;
 IF p_tipo IS NULL OR p_tipo NOT IN ('cliente','negocio') OR p_contraparte IS NULL OR NOT EXISTS(SELECT 1 FROM public.repartidores WHERE usuario_id=p_repartidor) THEN RAISE EXCEPTION 'Restriccion invalida' USING ERRCODE='22023'; END IF;
 IF (p_tipo='cliente' AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id::text=p_contraparte)) OR (p_tipo='negocio' AND NOT EXISTS(SELECT 1 FROM public.refaccionarias WHERE id::text=p_contraparte)) THEN RAISE EXCEPTION 'Contraparte invalida' USING ERRCODE='22023'; END IF;
 INSERT INTO public.restricciones_asignacion(repartidor,contraparte_tipo,contraparte_id,reporte_id,creada_por) VALUES(p_repartidor,p_tipo,p_contraparte,p_reporte,u) RETURNING id INTO v;
 INSERT INTO public.reportes_conducta_historial(reporte_id,actor,accion,texto) VALUES(p_reporte,u,'lectura',NULL),(p_reporte,u,'restriccion_aplicada',v::text); RETURN v; END $$;
CREATE FUNCTION public.interno_conducta_levantar_restriccion(p_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE u uuid:=privado.delivery_usuario(); r public.restricciones_asignacion; BEGIN PERFORM privado.conducta_operador(); SELECT * INTO r FROM public.restricciones_asignacion WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Restriccion inexistente' USING ERRCODE='22023'; END IF;
 UPDATE public.restricciones_asignacion SET vigente=false WHERE id=p_id;
 INSERT INTO public.reportes_conducta_historial(reporte_id,actor,accion,texto) VALUES(r.reporte_id,u,'lectura',NULL),(r.reporte_id,u,'restriccion_levantada',p_id::text); END $$;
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
 AND NOT EXISTS(SELECT 1 FROM public.restricciones_asignacion ra WHERE ra.repartidor=u.usuario_id AND ra.vigente AND ((ra.contraparte_tipo='negocio' AND ra.contraparte_id=s.refaccionaria_id::text) OR (ra.contraparte_tipo='cliente' AND ra.contraparte_id=(SELECT user_id::text FROM public.pedidos WHERE id=s.pedido_id))))
 ORDER BY (u.modalidad='asociado') DESC,u.usuario_id LOOP
 IF modalidad IS NOT NULL AND modalidad<>r.modalidad THEN EXIT; END IF;
 modalidad:=r.modalidad;
 INSERT INTO public.ofertas_entrega(sub_orden_id,repartidor,expira_en,pago_repartidor,tarifa_id) VALUES(s.id,r.usuario_id,clock_timestamp()+make_interval(secs=>a.oferta_segundos),pago,t.id) RETURNING id INTO oferta;
 PERFORM privado.delivery_avisar(s.id,'delivery_oferta',r.usuario_id,'Oferta de entrega #'||oferta); cantidad:=cantidad+1;
 END LOOP;
 IF cantidad=0 THEN RAISE EXCEPTION 'No hay repartidores vinculados, aprobados y disponibles' USING ERRCODE='P0001'; END IF;
 RETURN jsonb_build_object('ofertas',cantidad);

END; $$;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types) VALUES('incidentes-evidencia','incidentes-evidencia',false,5242880,ARRAY['image/jpeg','image/png','application/pdf']);
CREATE FUNCTION public.incidente_ruta_valida(p_ruta text) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF auth.uid() IS NULL OR NOT public.sesion_vigente() OR p_ruta IS NULL OR p_ruta !~ '^[0-9a-f-]{36}/[1-9][0-9]{0,17}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpeg|jpg|png|pdf)$' OR split_part(p_ruta,'/',1)<>auth.uid()::text THEN RETURN false; END IF;
 RETURN public.incidente_puede_ver(split_part(p_ruta,'/',2)::bigint); END $$;
CREATE POLICY incidentes_archivos_subir ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='incidentes-evidencia' AND public.incidente_ruta_valida(name));
-- Restrictivas: ninguna política permisiva de otros módulos puede abrir este bucket.
CREATE POLICY incidentes_archivos_limite_subir ON storage.objects AS RESTRICTIVE FOR INSERT TO anon,authenticated WITH CHECK(bucket_id<>'incidentes-evidencia' OR public.incidente_ruta_valida(name));
CREATE POLICY incidentes_archivos_leer ON storage.objects FOR SELECT TO authenticated USING(bucket_id='incidentes-evidencia' AND split_part(name,'/',1)=auth.uid()::text AND public.sesion_vigente());
CREATE POLICY incidentes_archivos_limite_leer ON storage.objects AS RESTRICTIVE FOR SELECT TO anon,authenticated USING(bucket_id<>'incidentes-evidencia' OR (split_part(name,'/',1)=auth.uid()::text AND public.sesion_vigente()));
CREATE POLICY incidentes_archivos_no_actualizar ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon,authenticated USING(bucket_id<>'incidentes-evidencia') WITH CHECK(bucket_id<>'incidentes-evidencia');
CREATE POLICY incidentes_archivos_no_borrar ON storage.objects AS RESTRICTIVE FOR DELETE TO anon,authenticated USING(bucket_id<>'incidentes-evidencia');
CREATE FUNCTION public.incidente_adjuntar_evidencia(p_id bigint,p_ruta text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE u uuid:=privado.delivery_usuario(); BEGIN
 IF NOT public.incidente_ruta_valida(p_ruta) OR split_part(p_ruta,'/',2)<>p_id::text OR p_id IS NULL THEN RAISE EXCEPTION 'Evidencia no autorizada' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='incidentes-evidencia' AND name=p_ruta) THEN RAISE EXCEPTION 'Archivo inexistente' USING ERRCODE='22023'; END IF;
 INSERT INTO public.incidentes_evidencias(incidente_id,ruta,subido_por) VALUES(p_id,p_ruta,u) ON CONFLICT(ruta) DO NOTHING; END $$;

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['incidentes_plazos','incidentes','incidentes_eventos','incidentes_evidencias','reportes_conducta','reportes_conducta_historial','restricciones_asignacion'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
 IF t<>'reportes_conducta' THEN EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t); END IF;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['incidentes_eventos','incidentes_evidencias','reportes_conducta_historial'] LOOP
 EXECUTE format('CREATE TRIGGER historia_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION privado.operaciones_inmutable()',t);
 EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER historia_inmutable',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['incidentes','incidentes_eventos','reportes_conducta','reportes_conducta_historial','restricciones_asignacion'] LOOP
 EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM PUBLIC,anon,authenticated,service_role',t||'_id_seq');
 END LOOP;
END $$;
CREATE POLICY incidentes_leer ON public.incidentes FOR SELECT TO authenticated USING(public.incidente_puede_ver(id));
CREATE POLICY incidentes_eventos_leer ON public.incidentes_eventos FOR SELECT TO authenticated USING(public.incidente_puede_ver(incidente_id));
CREATE POLICY incidentes_evidencias_leer ON public.incidentes_evidencias FOR SELECT TO authenticated USING(subido_por=auth.uid() AND public.incidente_puede_ver(incidente_id));
CREATE POLICY incidentes_plazos_leer ON public.incidentes_plazos FOR SELECT TO authenticated USING(public.sesion_vigente());
-- Privilegios de columna: el denunciante solo obtiene folio y estado. El operador usa las RPC auditadas para el contenido.
GRANT SELECT(folio,estado) ON public.reportes_conducta TO authenticated;
CREATE POLICY conducta_leer ON public.reportes_conducta FOR SELECT TO authenticated USING(public.conducta_puede_leer(id));
CREATE FUNCTION public.conducta_es_operador() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT auth.uid() IS NOT NULL AND public.sesion_vigente() AND EXISTS(SELECT 1 FROM public.operadores_internos WHERE usuario_id=auth.uid() AND permiso='atender_conducta' AND revocado_en IS NULL) $$;
CREATE POLICY conducta_historial_leer ON public.reportes_conducta_historial FOR SELECT TO authenticated USING(public.conducta_es_operador());
CREATE POLICY conducta_restricciones_leer ON public.restricciones_asignacion FOR SELECT TO authenticated USING(public.conducta_es_operador());
SET LOCAL search_path='';
-- Inventario explícito para revertir únicamente funciones nuevas de esta fase.
CREATE TABLE privado.incidentes_conducta_funciones(firma text PRIMARY KEY);
ALTER TABLE privado.incidentes_conducta_funciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.incidentes_conducta_funciones FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='incidente_puede_ver';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='incidente_puede_atender';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='incidente_reportar';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='incidente_transicion';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='incidente_cambiar_estado';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='interno_incidente_bloqueo';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='incidentes_escalar_vencidos';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='incidentes_cerrar_vencidos';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname='conducta_operador';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='conducta_puede_leer';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='conducta_reportar';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='conducta_mis_reportes';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='interno_conducta_tomar';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='interno_conducta_registrar';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='interno_conducta_aplicar_restriccion';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='interno_conducta_levantar_restriccion';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='incidente_ruta_valida';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='incidente_adjuntar_evidencia';
INSERT INTO privado.incidentes_conducta_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='conducta_es_operador';
DO $$ DECLARE r record; BEGIN FOR r IN SELECT firma FROM privado.incidentes_conducta_funciones LOOP
 EXECUTE 'REVOKE ALL ON FUNCTION '||r.firma||' FROM PUBLIC,anon,authenticated,service_role';
 IF r.firma LIKE 'public.%' THEN EXECUTE 'GRANT EXECUTE ON FUNCTION '||r.firma||' TO authenticated'; END IF;
END LOOP; END $$;
REVOKE ALL ON FUNCTION public.admin_reactivar_cuenta(uuid,text),public.negocio_solicitar_repartidor(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_reactivar_cuenta(uuid,text),public.negocio_solicitar_repartidor(bigint) TO authenticated;
-- ===== aserciones =====
CREATE TEMP TABLE _ensayo_chk ON COMMIT DROP AS SELECT jsonb_build_object('datos_previos_intactos',(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)=(SELECT datos FROM _ensayo_antes),
 'rls_tablas_nuevas',(SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid = ANY(ARRAY['public.incidentes_plazos','public.incidentes','public.incidentes_eventos','public.incidentes_evidencias','public.reportes_conducta','public.reportes_conducta_historial','public.restricciones_asignacion','privado.incidentes_conducta_respaldo','privado.incidentes_conducta_funciones']::regclass[])),
 'sin_acceso_anon_service',(SELECT NOT bool_or(has_table_privilege(r,t,p)) FROM unnest(ARRAY['anon','service_role']) r, unnest(ARRAY['public.incidentes','public.incidentes_eventos','public.incidentes_evidencias','public.incidentes_plazos','public.reportes_conducta','public.reportes_conducta_historial','public.restricciones_asignacion','privado.incidentes_conducta_respaldo']) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p),
 'authenticated_sin_escritura',(SELECT NOT bool_or(has_table_privilege('authenticated',t,p)) FROM unnest(ARRAY['public.incidentes','public.incidentes_eventos','public.incidentes_evidencias','public.incidentes_plazos','public.reportes_conducta','public.reportes_conducta_historial','public.restricciones_asignacion']) t, unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) p),
 'conducta_solo_folio_estado',(SELECT NOT has_table_privilege('authenticated','public.reportes_conducta','SELECT') AND has_column_privilege('authenticated','public.reportes_conducta','folio','SELECT') AND has_column_privilege('authenticated','public.reportes_conducta','estado','SELECT') AND NOT has_column_privilege('authenticated','public.reportes_conducta','descripcion','SELECT') AND NOT has_column_privilege('authenticated','public.reportes_conducta','denunciante','SELECT')),
 'rpc_publicas_solo_authenticated',(SELECT bool_and(has_function_privilege('authenticated',f,'EXECUTE') AND NOT has_function_privilege('anon',f,'EXECUTE') AND NOT has_function_privilege('service_role',f,'EXECUTE')) FROM unnest(ARRAY['public.incidente_reportar(text,text,bigint,bigint,uuid)','public.incidente_cambiar_estado(bigint,text,text)','public.incidente_adjuntar_evidencia(bigint,text)','public.conducta_reportar(text,text,uuid,bigint,boolean)','public.conducta_mis_reportes()','public.interno_incidente_bloqueo(bigint,boolean)','public.interno_conducta_tomar(bigint)','public.interno_conducta_registrar(bigint,text,text)','public.interno_conducta_aplicar_restriccion(bigint,uuid,text,text)','public.interno_conducta_levantar_restriccion(bigint)','public.admin_reactivar_cuenta(uuid,text)','public.negocio_solicitar_repartidor(bigint)']::regprocedure[]) f),
 'privado_sin_ejecucion',(SELECT NOT bool_or(has_function_privilege(r,f,'EXECUTE')) FROM unnest(ARRAY['anon','authenticated','service_role']) r, unnest(ARRAY['privado.incidente_transicion(bigint,text,text,boolean)','privado.incidentes_escalar_vencidos()','privado.incidentes_cerrar_vencidos()','privado.incidente_puede_atender(bigint)','privado.conducta_operador()']::regprocedure[]) f),
 'definer_search_path',(SELECT bool_and(prosecdef AND proconfig @> ARRAY['search_path=""']) FROM pg_proc WHERE oid = ANY(SELECT firma::regprocedure FROM privado.incidentes_conducta_funciones) OR oid = ANY(ARRAY['public.admin_reactivar_cuenta(uuid,text)','public.negocio_solicitar_repartidor(bigint)']::regprocedure[])),
 'funciones_inventario',(SELECT count(*) FROM privado.incidentes_conducta_funciones),
 'reemplazo_solicitar_repartidor',(SELECT pg_get_functiondef('public.negocio_solicitar_repartidor(bigint)'::regprocedure) LIKE '%restricciones_asignacion%'),
 'reemplazo_reactivar_cuenta',(SELECT pg_get_functiondef('public.admin_reactivar_cuenta(uuid,text)'::regprocedure) LIKE '%bloqueo_critico%'),
 'reactivar_sin_infinito',(SELECT pg_get_functiondef('public.admin_reactivar_cuenta(uuid,text)'::regprocedure) NOT LIKE '%infinity%'),
 'respaldo_filas',(SELECT count(*) FROM privado.incidentes_conducta_respaldo),
 'check_permiso_conducta',(SELECT pg_get_constraintdef(oid) LIKE '%atender_conducta%' FROM pg_constraint WHERE conname='operadores_internos_permiso_check'),
 'check_eventos',(SELECT pg_get_constraintdef(oid) LIKE '%delivery_incidente%' AND pg_get_constraintdef(oid) LIKE '%delivery_impugnacion%' FROM pg_constraint WHERE conname='notificaciones_evento_check'),
 'bucket_privado_5mb',(SELECT count(*)=1 FROM storage.buckets WHERE id='incidentes-evidencia' AND NOT public AND file_size_limit=5242880),
 'politicas_storage',(SELECT count(*) FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname LIKE 'incidentes_archivos_%'),
 'plazos_sembrados',(SELECT count(*) FROM public.incidentes_plazos),
 'inmutabilidad',(SELECT count(*) FROM pg_trigger WHERE tgname='historia_inmutable' AND tgenabled IN ('A','O') AND tgrelid = ANY(ARRAY['public.incidentes_eventos','public.incidentes_evidencias','public.reportes_conducta_historial']::regclass[])),
 'sin_filas_nuevas_de_negocio',(SELECT (SELECT count(*) FROM public.incidentes)+(SELECT count(*) FROM public.reportes_conducta)+(SELECT count(*) FROM public.restricciones_asignacion))) AS j;

-- ===== reversión versionada (sin BEGIN/COMMIT) =====
LOCK TABLE public.incidentes,public.reportes_conducta IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.incidentes) OR EXISTS(SELECT 1 FROM public.reportes_conducta) THEN RAISE EXCEPTION 'Con incidentes o reportes no se revierte' USING ERRCODE='P0001'; END IF; END $$;
-- Se niega también ante archivos huérfanos para no destruir evidencias.
LOCK TABLE storage.objects IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='incidentes-evidencia') THEN RAISE EXCEPTION 'Con evidencias no se revierte' USING ERRCODE='P0001'; END IF; END $$;
DO $$ DECLARE r record; t text; BEGIN
 FOR r IN SELECT * FROM privado.incidentes_conducta_respaldo LOOP
 IF r.clave LIKE 'public.%' THEN EXECUTE r.definicion;
 ELSE
 t:=CASE r.clave WHEN 'operadores_internos_permiso_check' THEN 'operadores_internos' ELSE 'notificaciones' END;
 IF t='notificaciones' THEN DELETE FROM public.notificaciones WHERE evento='delivery_incidente'; END IF;
 -- No borrar permisos concedidos silenciosamente: retirar atender_conducta antes de revertir.
 IF t='operadores_internos' AND EXISTS(SELECT 1 FROM public.operadores_internos WHERE permiso='atender_conducta') THEN RAISE EXCEPTION 'Retira atender_conducta antes de revertir' USING ERRCODE='P0001'; END IF;
 EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',t,r.clave);
 EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I ',t,r.clave)||r.definicion;
 END IF; END LOOP;
END $$;
DROP POLICY incidentes_archivos_subir ON storage.objects;
DROP POLICY incidentes_archivos_limite_subir ON storage.objects;
DROP POLICY incidentes_archivos_leer ON storage.objects;
DROP POLICY incidentes_archivos_limite_leer ON storage.objects;
DROP POLICY incidentes_archivos_no_actualizar ON storage.objects;
DROP POLICY incidentes_archivos_no_borrar ON storage.objects;
-- Supabase bloquea borrar filas de Storage por SQL (storage.protect_delete); se permite solo en esta transacción y
-- únicamente porque arriba se comprobó que el bucket está vacío (sin objetos huérfanos).
SELECT set_config('storage.allow_delete_query','true',true);
DELETE FROM storage.buckets WHERE id='incidentes-evidencia';
DROP TABLE public.incidentes_evidencias,public.incidentes_eventos,public.restricciones_asignacion,public.reportes_conducta_historial;
DROP TABLE public.incidentes,public.reportes_conducta;
DROP TABLE public.incidentes_plazos;
DO $$ DECLARE r record; BEGIN FOR r IN SELECT firma FROM privado.incidentes_conducta_funciones LOOP EXECUTE 'DROP FUNCTION '||r.firma; END LOOP; END $$;
DROP TABLE privado.incidentes_conducta_funciones,privado.incidentes_conducta_respaldo;
DO $$ BEGIN RAISE EXCEPTION 'ENSAYO_OK %', (SELECT j FROM _ensayo_chk)||jsonb_build_object('simulacion',(SELECT j FROM _sim),'datos_tras_reversion',(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)=(SELECT datos FROM _ensayo_antes),'reversion_exacta',(SELECT md5(string_agg(x,E'\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'con '||conrelid::regclass::text||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE contype<>'n' AND connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'rel '||c.oid::regclass::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','v')
 UNION ALL SELECT 'trg '||tgrelid::regclass::text||'.'||tgname||' '||tgenabled::text||' '||md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado','storage'))
 UNION ALL SELECT 'pol '||polrelid::regclass::text||'.'||polname||' '||polcmd::text||' '||polpermissive::text||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') FROM pg_policy
 UNION ALL SELECT 'bucket '||id||' '||public::text||' '||coalesce(file_size_limit::text,'') FROM storage.buckets
 UNION ALL SELECT 'esquema '||nspname||' '||coalesce(array_to_string(nspacl,','),'') FROM pg_namespace WHERE nspname IN ('public','privado','storage')) s)=(SELECT huella FROM _ensayo_antes)); END $$;
