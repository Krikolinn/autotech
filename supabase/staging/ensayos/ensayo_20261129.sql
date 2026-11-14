BEGIN;
CREATE TEMP TABLE _tablas_previas ON COMMIT DROP AS SELECT c.oid::regclass::text t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind='r';
CREATE TEMP TABLE _ensayo_antes ON COMMIT DROP AS SELECT (SELECT md5(string_agg(x,E'\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'con '||conrelid::regclass::text||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'rel '||c.oid::regclass::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','v')
 UNION ALL SELECT 'trg '||tgrelid::regclass::text||'.'||tgname||' '||md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado'))
 UNION ALL SELECT 'pol '||polrelid::regclass::text||'.'||polname||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') FROM pg_policy) s) AS huella, (SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas) AS datos,
 (SELECT usuario_id FROM public.repartidores ORDER BY usuario_id LIMIT 1) AS rep,
 (SELECT c.usuario_id FROM public.cuentas_estado c WHERE NOT EXISTS(SELECT 1 FROM public.repartidores r WHERE r.usuario_id=c.usuario_id) ORDER BY 1 LIMIT 1) AS otro,
 (SELECT estado FROM public.cuentas_estado c WHERE c.usuario_id=(SELECT usuario_id FROM public.repartidores ORDER BY usuario_id LIMIT 1)) AS estado_rep;
CREATE TEMP TABLE _sim(j jsonb) ON COMMIT DROP;
-- ===== 20261129 (archivo versionado, sin BEGIN/COMMIT) =====
DO $$ BEGIN IF to_regclass('privado.legal_delivery_respaldo') IS NULL THEN RAISE EXCEPTION 'Requiere 20261128_legal_delivery' USING ERRCODE='P0001'; END IF; END $$;
CREATE TABLE privado.operaciones_repartidores_respaldo(clave text PRIMARY KEY, definicion text NOT NULL);
ALTER TABLE privado.operaciones_repartidores_respaldo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.operaciones_repartidores_respaldo FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_respaldo SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint WHERE (conrelid='public.economia_parametros'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%clave%') OR (conrelid='public.notificaciones'::regclass AND conname='notificaciones_evento_check');
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT * FROM privado.operaciones_repartidores_respaldo LOOP
 IF r.definicion LIKE '%clave%' THEN
 EXECUTE format('ALTER TABLE public.economia_parametros DROP CONSTRAINT %I',r.clave);
 EXECUTE format('ALTER TABLE public.economia_parametros ADD CONSTRAINT %I ',r.clave)||left(r.definicion,length(r.definicion)-1)||' OR clave=''salario_minimo_mensual'')';
 ELSIF r.clave='notificaciones_evento_check' THEN
 ALTER TABLE public.notificaciones DROP CONSTRAINT notificaciones_evento_check;
 EXECUTE 'ALTER TABLE public.notificaciones ADD CONSTRAINT notificaciones_evento_check '||left(r.definicion,length(r.definicion)-1)||' OR evento=''delivery_impugnacion'')';
 END IF;
 END LOOP;
END $$;
CREATE TABLE public.parametros_operativos(clave text PRIMARY KEY CHECK(clave IN ('latido_gracia_segundos','plazo_impugnacion_dias')),valor numeric NOT NULL CHECK(valor>0 AND valor<'Infinity'::numeric),actualizado_por uuid,actualizado_en timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.parametros_operativos_historial(id bigserial PRIMARY KEY,clave text NOT NULL,valor numeric NOT NULL,actualizado_por uuid,actualizado_en timestamptz NOT NULL DEFAULT clock_timestamp());
-- Valores técnicos configurables; no son umbrales legales.
INSERT INTO public.parametros_operativos(clave,valor) VALUES('latido_gracia_segundos',120),('plazo_impugnacion_dias',30);
INSERT INTO public.parametros_operativos_historial(clave,valor) SELECT clave,valor FROM public.parametros_operativos;
-- Un parámetro ausente nunca se interpreta como «sin límite»: falla de forma explícita.
CREATE FUNCTION privado.parametro_operativo(p_clave text) RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v numeric;
BEGIN SELECT valor INTO v FROM public.parametros_operativos WHERE clave=p_clave;
 IF v IS NULL THEN RAISE EXCEPTION 'Parametro operativo ausente: %',p_clave USING ERRCODE='P0001'; END IF; RETURN v; END $$;
CREATE FUNCTION public.admin_guardar_parametro_operativo(p_clave text,p_valor numeric) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN PERFORM privado.delivery_usuario(); IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
IF p_clave IS NULL OR p_clave NOT IN ('latido_gracia_segundos','plazo_impugnacion_dias') OR p_valor IS NULL OR NOT(p_valor>0 AND p_valor<'Infinity'::numeric) THEN RAISE EXCEPTION 'Parametro invalido' USING ERRCODE='22023'; END IF;
UPDATE public.parametros_operativos SET valor=p_valor,actualizado_por=auth.uid(),actualizado_en=clock_timestamp() WHERE clave=p_clave;
INSERT INTO public.parametros_operativos_historial(clave,valor,actualizado_por) VALUES(p_clave,p_valor,auth.uid());
INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'parametro_operativo',jsonb_build_object('clave',p_clave,'valor',p_valor)); END $$;
CREATE TABLE public.repartidor_eventos(id bigserial PRIMARY KEY,repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id),tipo text NOT NULL CHECK(tipo IN ('conexion','latido','desconexion','disponible','no_disponible','aceptacion','recogida','entrega','cancelacion','suspension','reactivacion')),entrega_id bigint,origen text NOT NULL CHECK(origen IN ('repartidor','sistema','operador')),clave text,ocurrido_en timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE UNIQUE INDEX repartidor_eventos_clave ON public.repartidor_eventos(repartidor,clave) WHERE clave IS NOT NULL;
CREATE INDEX repartidor_eventos_tiempo ON public.repartidor_eventos(repartidor,ocurrido_en,id);
CREATE FUNCTION privado.operaciones_inmutable() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN RAISE EXCEPTION 'Historia inmutable' USING ERRCODE='42501'; END $$;
CREATE FUNCTION public.repartidor_registrar_actividad(p_tipo text,p_clave uuid) RETURNS public.repartidor_eventos LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=privado.delivery_usuario(); e public.repartidor_eventos; ultimo text;
BEGIN
IF p_tipo IS NULL OR p_tipo NOT IN ('conexion','latido','desconexion') OR p_clave IS NULL THEN RAISE EXCEPTION 'Actividad invalida' USING ERRCODE='22023'; END IF;
PERFORM 1 FROM public.repartidores WHERE usuario_id=u FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION 'Repartidor requerido' USING ERRCODE='42501'; END IF;
SELECT * INTO e FROM public.repartidor_eventos WHERE repartidor=u AND clave=p_clave::text; IF FOUND THEN RETURN e; END IF;
SELECT tipo INTO ultimo FROM public.repartidor_eventos WHERE repartidor=u AND tipo IN ('conexion','desconexion') ORDER BY ocurrido_en DESC,id DESC LIMIT 1;
IF p_tipo='latido' AND ultimo IS DISTINCT FROM 'conexion' THEN INSERT INTO public.repartidor_eventos(repartidor,tipo,origen) VALUES(u,'conexion','sistema'); END IF;
INSERT INTO public.repartidor_eventos(repartidor,tipo,origen,clave) VALUES(u,p_tipo,'repartidor',p_clave::text) ON CONFLICT DO NOTHING RETURNING * INTO e;
IF e.id IS NULL THEN SELECT * INTO e FROM public.repartidor_eventos WHERE repartidor=u AND clave=p_clave::text; END IF; RETURN e; END $$;
CREATE FUNCTION privado.operaciones_eventos() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t text; u uuid; e bigint;
BEGIN
IF TG_TABLE_NAME='repartidores' THEN
 u:=NEW.usuario_id; IF NEW.disponible IS DISTINCT FROM OLD.disponible THEN t:=CASE WHEN NEW.disponible THEN 'disponible' ELSE 'no_disponible' END; END IF;
ELSIF TG_TABLE_NAME='cuentas_estado' THEN
 u:=NEW.usuario_id; IF NOT EXISTS(SELECT 1 FROM public.repartidores WHERE usuario_id=u) THEN RETURN NEW; END IF;
 IF NEW.estado='desactivada' AND (TG_OP='INSERT' OR OLD.estado IS DISTINCT FROM NEW.estado) THEN t:='suspension'; ELSIF TG_OP='UPDATE' AND OLD.estado='desactivada' AND NEW.estado='activa' THEN t:='reactivacion'; END IF;
ELSE
 u:=NEW.repartidor; e:=NEW.id;
 IF TG_OP='INSERT' THEN t:='aceptacion'; ELSIF NEW.repartidor IS DISTINCT FROM OLD.repartidor OR (OLD.estado='cancelada' AND NEW.estado='asignada') THEN t:='aceptacion';
 ELSIF NEW.estado IS DISTINCT FROM OLD.estado THEN t:=CASE NEW.estado WHEN 'recogida' THEN 'recogida' WHEN 'entregada' THEN 'entrega' WHEN 'cancelada' THEN 'cancelacion' END; END IF;
END IF;
IF t IS NOT NULL THEN INSERT INTO public.repartidor_eventos(repartidor,tipo,entrega_id,origen) VALUES(u,t,e,'sistema'); END IF; RETURN NEW; END $$;
CREATE TRIGGER operaciones_disponibilidad AFTER UPDATE ON public.repartidores FOR EACH ROW EXECUTE FUNCTION privado.operaciones_eventos();
CREATE TRIGGER operaciones_entrega AFTER INSERT OR UPDATE ON public.entregas FOR EACH ROW EXECUTE FUNCTION privado.operaciones_eventos();
CREATE TRIGGER operaciones_cuenta AFTER INSERT OR UPDATE ON public.cuentas_estado FOR EACH ROW EXECUTE FUNCTION privado.operaciones_eventos();
-- Tiempo efectivamente trabajado: aceptación→conclusión [VERIFICAR EN LFT]. No clasifica laboralmente.
CREATE FUNCTION privado.repartidor_tiempos(p_repartidor uuid,p_desde timestamptz,p_hasta timestamptz) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; inicio timestamptz; latido timestamptz; disponible timestamptz; fin timestamptz; limite timestamptz:=least(p_hasta,now()); conexiones tstzmultirange:='{}'; disponibilidades tstzmultirange:='{}'; c numeric; d numeric; t numeric;
BEGIN
IF p_desde IS NULL OR p_hasta IS NULL OR NOT isfinite(p_desde) OR NOT isfinite(p_hasta) OR p_desde>=p_hasta THEN RAISE EXCEPTION 'Periodo invalido' USING ERRCODE='22023'; END IF;
FOR r IN SELECT * FROM public.repartidor_eventos WHERE repartidor=p_repartidor AND ocurrido_en<limite ORDER BY ocurrido_en,id LOOP
 IF r.tipo='conexion' AND inicio IS NULL THEN inicio:=r.ocurrido_en; latido:=inicio;
 ELSIF r.tipo='latido' AND inicio IS NOT NULL THEN latido:=r.ocurrido_en;
 ELSIF r.tipo='desconexion' AND inicio IS NOT NULL THEN
 conexiones:=conexiones+tstzmultirange(tstzrange(inicio,r.ocurrido_en,'[)')); inicio:=NULL;
 ELSIF r.tipo='disponible' AND disponible IS NULL THEN disponible:=r.ocurrido_en;
 ELSIF r.tipo='no_disponible' AND disponible IS NOT NULL THEN disponibilidades:=disponibilidades+tstzmultirange(tstzrange(disponible,r.ocurrido_en,'[)')); disponible:=NULL; END IF;
END LOOP;
IF inicio IS NOT NULL THEN fin:=least(limite,latido+make_interval(secs=>privado.parametro_operativo('latido_gracia_segundos')::double precision)); conexiones:=conexiones+tstzmultirange(tstzrange(inicio,fin,'[)')); END IF;
IF disponible IS NOT NULL THEN disponibilidades:=disponibilidades+tstzmultirange(tstzrange(disponible,limite,'[)')); END IF;
IF limite<=p_desde THEN RETURN jsonb_build_object('conectado',0,'disponible',0,'trabajado',0); END IF;
conexiones:=conexiones*tstzmultirange(tstzrange(p_desde,limite,'[)')); disponibilidades:=disponibilidades*conexiones;
SELECT coalesce(sum(extract(epoch FROM upper(x)-lower(x))),0) INTO c FROM unnest(conexiones) x;
SELECT coalesce(sum(extract(epoch FROM upper(x)-lower(x))),0) INTO d FROM unnest(disponibilidades) x;
-- La asignación actual usa asignada_en; las anteriores sobreviven en los eventos.
SELECT coalesce(sum(greatest(0,extract(epoch FROM least(limite,x.fin)-greatest(p_desde,x.inicio)))),0) INTO t FROM (
 SELECT e.asignada_en AS inicio,coalesce(e.entregada_en,(SELECT min(z.ocurrido_en) FROM public.repartidor_eventos z WHERE z.entrega_id=e.id AND z.repartidor=p_repartidor AND z.tipo='cancelacion' AND z.ocurrido_en>=e.asignada_en),limite) AS fin
 FROM public.entregas e WHERE e.repartidor=p_repartidor
 UNION ALL
 SELECT a.ocurrido_en,coalesce((SELECT min(z.ocurrido_en) FROM public.repartidor_eventos z WHERE z.entrega_id=a.entrega_id AND z.repartidor=a.repartidor AND z.id>a.id AND z.tipo IN ('entrega','cancelacion')),limite)
 FROM public.repartidor_eventos a WHERE a.repartidor=p_repartidor AND a.tipo='aceptacion'
 AND NOT EXISTS(SELECT 1 FROM public.entregas e WHERE e.id=a.entrega_id AND e.repartidor=a.repartidor AND e.asignada_en<=a.ocurrido_en)
) x WHERE x.inicio<limite;
RETURN jsonb_build_object('conectado',c,'disponible',d,'trabajado',t); END $$;
CREATE TABLE public.repartidor_ajustes_ingreso(id bigserial PRIMARY KEY,repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id),importe numeric NOT NULL CHECK(importe<>0 AND abs(importe)<'Infinity'::numeric),motivo text NOT NULL CHECK(length(btrim(motivo)) BETWEEN 10 AND 300),creado_por uuid NOT NULL REFERENCES auth.users(id),creado_en timestamptz NOT NULL DEFAULT clock_timestamp(),aprobado_por uuid,aprobado_en timestamptz,estado text NOT NULL DEFAULT 'pendiente' CHECK(estado IN ('pendiente','aprobado','rechazado')),CHECK(aprobado_por IS NULL OR aprobado_por<>creado_por));
CREATE FUNCTION privado.operaciones_ajuste_protegido() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Ajuste inmutable' USING ERRCODE='42501'; END IF;
IF OLD.estado<>'pendiente' OR NEW.importe IS DISTINCT FROM OLD.importe OR NEW.motivo IS DISTINCT FROM OLD.motivo OR NEW.repartidor IS DISTINCT FROM OLD.repartidor OR NEW.creado_por IS DISTINCT FROM OLD.creado_por OR NEW.creado_en IS DISTINCT FROM OLD.creado_en THEN RAISE EXCEPTION 'Ajuste inmutable' USING ERRCODE='42501'; END IF; RETURN NEW; END $$;
CREATE TRIGGER operaciones_ajuste_protegido BEFORE UPDATE OR DELETE ON public.repartidor_ajustes_ingreso FOR EACH ROW EXECUTE FUNCTION privado.operaciones_ajuste_protegido();
CREATE FUNCTION public.interno_proponer_ajuste_ingreso(p_repartidor uuid,p_importe numeric,p_motivo text) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE v bigint; BEGIN PERFORM privado.delivery_supervisor();
IF p_importe IS NULL OR NOT(abs(p_importe)>0 AND abs(p_importe)<'Infinity'::numeric) OR length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 10 AND 300 OR NOT EXISTS(SELECT 1 FROM public.repartidores WHERE usuario_id=p_repartidor) THEN RAISE EXCEPTION 'Ajuste invalido' USING ERRCODE='22023'; END IF;
INSERT INTO public.repartidor_ajustes_ingreso(repartidor,importe,motivo,creado_por) VALUES(p_repartidor,p_importe,p_motivo,auth.uid()) RETURNING id INTO v; RETURN v; END $$;
CREATE FUNCTION public.interno_resolver_ajuste_ingreso(p_id bigint,p_decision text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE a public.repartidor_ajustes_ingreso; BEGIN PERFORM privado.delivery_supervisor(); SELECT * INTO a FROM public.repartidor_ajustes_ingreso WHERE id=p_id FOR UPDATE;
IF a.creado_por=auth.uid() THEN RAISE EXCEPTION 'Doble control requerido' USING ERRCODE='42501'; END IF;
IF a.id IS NULL OR a.estado<>'pendiente' OR p_decision IS NULL OR p_decision NOT IN ('aprobado','rechazado') THEN RAISE EXCEPTION 'Decision invalida' USING ERRCODE='22023'; END IF;
UPDATE public.repartidor_ajustes_ingreso SET estado=p_decision,aprobado_por=auth.uid(),aprobado_en=clock_timestamp() WHERE id=p_id; END $$;
CREATE FUNCTION privado.repartidor_ingresos(p_repartidor uuid,p_desde timestamptz,p_hasta timestamptz) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE b numeric; a numeric; d numeric:=0; k text; v numeric; faltantes jsonb:='[]'; BEGIN
IF p_desde IS NULL OR p_hasta IS NULL OR p_desde>=p_hasta OR NOT isfinite(p_desde) OR NOT isfinite(p_hasta) THEN RAISE EXCEPTION 'Periodo invalido' USING ERRCODE='22023'; END IF;
SELECT coalesce(sum(pago_repartidor),0) INTO b FROM public.entregas WHERE repartidor=p_repartidor AND estado='entregada' AND entregada_en>=p_desde AND entregada_en<p_hasta;
SELECT coalesce(sum(importe),0) INTO a FROM public.repartidor_ajustes_ingreso WHERE repartidor=p_repartidor AND estado='aprobado' AND aprobado_en>=p_desde AND aprobado_en<p_hasta;
FOREACH k IN ARRAY ARRAY['retencion_isr_pct','retencion_iva_pct'] LOOP
-- Cada entrega usa la tasa vigente en su conclusión.
IF NOT EXISTS(SELECT 1 FROM privado.economia_parametro(k,p_hasta-interval '1 microsecond') WHERE valor IS NOT NULL) OR EXISTS(SELECT 1 FROM public.entregas e WHERE e.repartidor=p_repartidor AND e.estado='entregada' AND e.entregada_en>=p_desde AND e.entregada_en<p_hasta AND NOT EXISTS(SELECT 1 FROM privado.economia_parametro(k,e.entregada_en) WHERE valor IS NOT NULL)) THEN faltantes:=faltantes||jsonb_build_array(k); END IF;
SELECT coalesce(sum(round(e.pago_repartidor*x.valor/100,2)),0) INTO v FROM public.entregas e CROSS JOIN LATERAL privado.economia_parametro(k,e.entregada_en) x WHERE e.repartidor=p_repartidor AND e.estado='entregada' AND e.entregada_en>=p_desde AND e.entregada_en<p_hasta;
d:=d+v; END LOOP; RETURN jsonb_build_object('bruto',b,'ajustes',a,'deducciones',d,'neto',b+a-d,'no_cuantificados',faltantes); END $$;
CREATE TABLE public.repartidor_cierres(id bigserial PRIMARY KEY,repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id),anio int NOT NULL,mes int NOT NULL CHECK(mes BETWEEN 1 AND 12),version int NOT NULL CHECK(version>0),datos jsonb NOT NULL,huella text NOT NULL CHECK(huella~'^[0-9a-f]{64}$'),umbral_parametro_id bigint REFERENCES public.economia_parametros(id),cerrado_por uuid NOT NULL,cerrado_en timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(repartidor,anio,mes,version));
CREATE FUNCTION privado.operaciones_datos_mes(p_repartidor uuid,p_anio int,p_mes int) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$ DECLARE desde timestamptz; hasta timestamptz; i jsonb; v numeric; BEGIN
desde:=make_date(p_anio,p_mes,1)::timestamp AT TIME ZONE 'America/Mexico_City'; hasta:=(make_date(p_anio,p_mes,1)+interval '1 month')::timestamp AT TIME ZONE 'America/Mexico_City'; i:=privado.repartidor_ingresos(p_repartidor,desde,hasta);
SELECT valor INTO v FROM privado.economia_parametro('salario_minimo_mensual',hasta-interval '1 microsecond');
RETURN jsonb_build_object('tiempos',privado.repartidor_tiempos(p_repartidor,desde,hasta),'ingresos',i,'indicador_umbral',CASE WHEN v IS NULL THEN 'no_determinado' WHEN (i->>'neto')::numeric>=v THEN 'igual_o_superior' ELSE 'inferior' END,'leyenda','Indicador para revisión profesional; no determina la clasificación laboral'); END $$;
CREATE FUNCTION public.interno_cerrar_mes(p_anio int,p_mes int) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE r record; d jsonb; h text; anterior public.repartidor_cierres; n int:=0; umbral bigint; desde timestamptz; hasta timestamptz; BEGIN PERFORM privado.delivery_supervisor();
IF p_anio IS NULL OR p_anio NOT BETWEEN 1 AND 9998 OR p_mes IS NULL OR p_mes NOT BETWEEN 1 AND 12 THEN RAISE EXCEPTION 'Mes invalido' USING ERRCODE='22023'; END IF;
desde:=make_date(p_anio,p_mes,1)::timestamp AT TIME ZONE 'America/Mexico_City'; hasta:=(make_date(p_anio,p_mes,1)+interval '1 month')::timestamp AT TIME ZONE 'America/Mexico_City';
IF hasta>date_trunc('month',now() AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'America/Mexico_City' THEN RAISE EXCEPTION 'Mes en curso o futuro' USING ERRCODE='22023'; END IF;
SELECT id INTO umbral FROM privado.economia_parametro('salario_minimo_mensual',hasta-interval '1 microsecond');
FOR r IN SELECT usuario_id FROM public.repartidores WHERE EXISTS(SELECT 1 FROM public.repartidor_eventos e WHERE e.repartidor=usuario_id AND e.ocurrido_en>=desde AND e.ocurrido_en<hasta) OR EXISTS(SELECT 1 FROM public.entregas e WHERE e.repartidor=usuario_id AND e.asignada_en<hasta AND coalesce(e.entregada_en,hasta)>=desde) OR EXISTS(SELECT 1 FROM public.repartidor_ajustes_ingreso a WHERE a.repartidor=usuario_id AND a.aprobado_en>=desde AND a.aprobado_en<hasta) OR (privado.repartidor_tiempos(usuario_id,desde,hasta)->>'conectado')::numeric>0 ORDER BY usuario_id FOR UPDATE LOOP
 d:=privado.operaciones_datos_mes(r.usuario_id,p_anio,p_mes); h:=encode(sha256(convert_to(d::text,'UTF8')),'hex');
 SELECT * INTO anterior FROM public.repartidor_cierres WHERE repartidor=r.usuario_id AND anio=p_anio AND mes=p_mes ORDER BY version DESC LIMIT 1;
 IF anterior.huella IS DISTINCT FROM h THEN INSERT INTO public.repartidor_cierres(repartidor,anio,mes,version,datos,huella,umbral_parametro_id,cerrado_por) VALUES(r.usuario_id,p_anio,p_mes,coalesce(anterior.version,0)+1,d,h,umbral,auth.uid()); n:=n+1; END IF;
END LOOP; RETURN n; END $$;
CREATE FUNCTION public.interno_verificar_cierre(p_id bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE c public.repartidor_cierres; BEGIN PERFORM privado.delivery_supervisor(); SELECT * INTO c FROM public.repartidor_cierres WHERE id=p_id; IF NOT FOUND THEN RAISE EXCEPTION 'Cierre inexistente' USING ERRCODE='22023'; END IF; RETURN c.huella=encode(sha256(convert_to(privado.operaciones_datos_mes(c.repartidor,c.anio,c.mes)::text,'UTF8')),'hex'); END $$;
CREATE FUNCTION public.interno_exportar_cierres(p_anio int,p_mes int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE d jsonb; BEGIN PERFORM privado.delivery_supervisor(); SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY repartidor),'[]') INTO d FROM (SELECT DISTINCT ON(repartidor) * FROM public.repartidor_cierres WHERE anio=p_anio AND mes=p_mes ORDER BY repartidor,version DESC) x;
INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'exportar_cierres_repartidores',jsonb_build_object('anio',p_anio,'mes',p_mes)); RETURN d; END $$;
CREATE FUNCTION public.repartidor_mis_cierres() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE u uuid:=privado.delivery_usuario(); BEGIN RETURN (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY anio,mes,version),'[]') FROM public.repartidor_cierres c WHERE repartidor=u); END $$;
CREATE TABLE public.repartidor_impugnaciones(id bigserial PRIMARY KEY,repartidor uuid NOT NULL REFERENCES public.repartidores(usuario_id),decision text NOT NULL CHECK(decision IN ('suspension_repartidor','suspension_cuenta','rechazo_documento','rechazo_repartidor','ajuste_ingreso','liquidacion','incidente')),referencia text NOT NULL,motivo_original text,decisor_original uuid,argumento text NOT NULL CHECK(length(btrim(argumento)) BETWEEN 20 AND 2000),canal text NOT NULL CHECK(canal IN ('app','externo')),estado text NOT NULL DEFAULT 'recibida' CHECK(estado IN ('recibida','en_revision','procedente','improcedente')),revisor uuid,resolucion text,creada_en timestamptz NOT NULL DEFAULT clock_timestamp(),resuelta_en timestamptz);
CREATE TABLE public.repartidor_impugnaciones_historial(id bigserial PRIMARY KEY,impugnacion_id bigint NOT NULL REFERENCES public.repartidor_impugnaciones(id),actor uuid NOT NULL,estado text NOT NULL,texto text,en timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE FUNCTION privado.operaciones_impugnar(p_repartidor uuid,p_decision text,p_referencia text,p_argumento text,p_canal text) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE motivo text; decisor uuid; fecha timestamptz; v bigint; BEGIN
IF p_decision IS NULL OR p_decision NOT IN ('suspension_repartidor','suspension_cuenta','rechazo_documento','rechazo_repartidor','ajuste_ingreso','liquidacion','incidente') OR length(btrim(coalesce(p_argumento,''))) NOT BETWEEN 20 AND 2000 OR length(btrim(coalesce(p_referencia,''))) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Impugnacion invalida' USING ERRCODE='22023'; END IF;
IF NOT EXISTS(SELECT 1 FROM public.repartidores WHERE usuario_id=p_repartidor) THEN RAISE EXCEPTION 'Repartidor inexistente' USING ERRCODE='22023'; END IF;
IF p_decision IN ('suspension_repartidor','rechazo_repartidor') THEN SELECT r.motivo,r.revisado_por,r.revisado_en INTO motivo,decisor,fecha FROM public.repartidores r WHERE usuario_id=p_repartidor AND estado=CASE p_decision WHEN 'suspension_repartidor' THEN 'suspendido' ELSE 'rechazado' END;
ELSIF p_decision='suspension_cuenta' THEN SELECT detalle->>'motivo',actor_id,ocurrido_en INTO motivo,decisor,fecha FROM public.auditoria_administrativa WHERE usuario_objetivo=p_repartidor AND accion='cuenta_suspendida' ORDER BY ocurrido_en DESC,id DESC LIMIT 1;
ELSIF p_decision='ajuste_ingreso' THEN SELECT a.motivo,coalesce(aprobado_por,creado_por),coalesce(aprobado_en,creado_en) INTO motivo,decisor,fecha FROM public.repartidor_ajustes_ingreso a WHERE id::text=p_referencia AND repartidor=p_repartidor;
ELSIF p_decision='liquidacion' THEN SELECT l.estado,coalesce(l.aprobada_por,l.creada_por),coalesce(l.pagada_en,(SELECT max(a.ocurrido_en) FROM public.auditoria_administrativa a WHERE a.accion LIKE 'delivery_liquidacion_%' AND a.detalle->>'id'=p_referencia)) INTO motivo,decisor,fecha FROM public.delivery_liquidaciones l WHERE l.id::text=p_referencia AND l.repartidor=p_repartidor;
ELSIF p_decision='rechazo_documento' THEN SELECT notas INTO motivo FROM public.repartidor_documentos WHERE id::text=p_referencia AND repartidor=p_repartidor AND estado='rechazado'; SELECT a.actor_id,a.ocurrido_en INTO decisor,fecha FROM public.auditoria_administrativa a WHERE a.accion='operaciones_documento_rechazado' AND a.usuario_objetivo=p_repartidor AND a.detalle->>'documento'=p_referencia ORDER BY a.ocurrido_en DESC,a.id DESC LIMIT 1;
END IF;
IF p_decision<>'incidente' AND motivo IS NULL AND decisor IS NULL THEN RAISE EXCEPTION 'Decision inexistente o ajena' USING ERRCODE='22023'; END IF;
IF fecha IS NOT NULL AND fecha<now()-make_interval(days=>privado.parametro_operativo('plazo_impugnacion_dias')::int) THEN RAISE EXCEPTION 'Plazo de impugnacion vencido' USING ERRCODE='22023'; END IF;
INSERT INTO public.repartidor_impugnaciones(repartidor,decision,referencia,motivo_original,decisor_original,argumento,canal) VALUES(p_repartidor,p_decision,p_referencia,motivo,decisor,p_argumento,p_canal) RETURNING id INTO v;
INSERT INTO public.repartidor_impugnaciones_historial(impugnacion_id,actor,estado,texto) VALUES(v,auth.uid(),'recibida',p_argumento); RETURN v; END $$;
CREATE FUNCTION public.repartidor_impugnar(p_decision text,p_referencia text,p_argumento text) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN RETURN privado.operaciones_impugnar(privado.delivery_usuario(),p_decision,p_referencia,p_argumento,'app'); END $$;
CREATE FUNCTION public.interno_registrar_impugnacion_externa(p_repartidor uuid,p_decision text,p_referencia text,p_argumento text) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.delivery_supervisor(); RETURN privado.operaciones_impugnar(p_repartidor,p_decision,p_referencia,p_argumento,'externo'); END $$;
CREATE FUNCTION privado.operaciones_revisar_impugnacion(p_id bigint,p_decision text,p_resolucion text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE i public.repartidor_impugnaciones; BEGIN
PERFORM privado.delivery_usuario(); IF NOT(privado.es_superadmin() OR privado.tiene_permiso_interno('revisar_repartidores')) THEN RAISE EXCEPTION 'Sin permiso' USING ERRCODE='42501'; END IF;
SELECT * INTO i FROM public.repartidor_impugnaciones WHERE id=p_id FOR UPDATE;
IF i.decisor_original=auth.uid() OR (i.revisor IS NOT NULL AND i.revisor<>auth.uid()) THEN RAISE EXCEPTION 'Revisor distinto requerido' USING ERRCODE='42501'; END IF;
IF i.id IS NULL OR i.estado NOT IN ('recibida','en_revision') OR p_decision IS NULL OR p_decision NOT IN ('en_revision','procedente','improcedente') OR (p_decision<>'en_revision' AND (i.estado<>'en_revision' OR length(btrim(coalesce(p_resolucion,''))) NOT BETWEEN 20 AND 2000)) THEN RAISE EXCEPTION 'Resolucion invalida' USING ERRCODE='22023'; END IF;
UPDATE public.repartidor_impugnaciones SET estado=p_decision,revisor=auth.uid(),resolucion=p_resolucion,resuelta_en=CASE WHEN p_decision<>'en_revision' THEN clock_timestamp() END WHERE id=p_id;
INSERT INTO public.repartidor_impugnaciones_historial(impugnacion_id,actor,estado,texto) VALUES(p_id,auth.uid(),p_decision,p_resolucion);
IF p_decision<>'en_revision' THEN PERFORM privado.notificar('delivery_impugnacion','delivery:impugnacion:'||p_id||':'||p_decision,i.repartidor,NULL,NULL,'delivery_repartidor',i.repartidor::text,jsonb_build_object('estado',p_decision,'impugnacion',p_id),ARRAY['app']); END IF; END $$;
CREATE FUNCTION public.interno_tomar_impugnacion(p_id bigint) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.operaciones_revisar_impugnacion(p_id,'en_revision',NULL); END $$;
CREATE FUNCTION public.interno_resolver_impugnacion(p_id bigint,p_decision text,p_resolucion text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN IF p_decision IS NULL OR p_decision NOT IN ('procedente','improcedente') THEN RAISE EXCEPTION 'Decision invalida' USING ERRCODE='22023'; END IF; PERFORM privado.operaciones_revisar_impugnacion(p_id,p_decision,p_resolucion); END $$;
INSERT INTO privado.operaciones_repartidores_respaldo VALUES('admin_guardar_parametro_economico',pg_get_functiondef('public.admin_guardar_parametro_economico(text,numeric,timestamptz,text)'::regprocedure));
DO $$ DECLARE d text; BEGIN SELECT definicion INTO d FROM privado.operaciones_repartidores_respaldo WHERE clave='admin_guardar_parametro_economico'; d:=replace(d,'''costo_laboral_repartidor_pct'')','''costo_laboral_repartidor_pct'',''salario_minimo_mensual'')'); d:=replace(d,'p_clave=''seguro_entrega'' OR','p_clave IN (''seguro_entrega'',''salario_minimo_mensual'') OR'); IF d NOT LIKE '%''salario_minimo_mensual'')%' OR d NOT LIKE '%p_clave IN (''seguro_entrega'',''salario_minimo_mensual'') OR%' THEN RAISE EXCEPTION 'No se pudo ampliar admin_guardar_parametro_economico'; END IF; EXECUTE d; END $$;
ALTER TABLE public.parametros_operativos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.parametros_operativos FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.parametros_operativos TO authenticated;
CREATE POLICY operaciones_leer ON public.parametros_operativos FOR SELECT TO authenticated USING(false OR public.economia_puede_supervisar());
ALTER TABLE public.parametros_operativos_historial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.parametros_operativos_historial FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.parametros_operativos_historial TO authenticated;
REVOKE ALL ON SEQUENCE public.parametros_operativos_historial_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY operaciones_leer ON public.parametros_operativos_historial FOR SELECT TO authenticated USING(false OR public.economia_puede_supervisar());
CREATE TRIGGER operaciones_inmutable BEFORE UPDATE OR DELETE ON public.parametros_operativos_historial FOR EACH ROW EXECUTE FUNCTION privado.operaciones_inmutable();
ALTER TABLE public.repartidor_eventos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repartidor_eventos FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.repartidor_eventos TO authenticated;
REVOKE ALL ON SEQUENCE public.repartidor_eventos_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY operaciones_leer ON public.repartidor_eventos FOR SELECT TO authenticated USING(repartidor=auth.uid() OR public.economia_puede_supervisar());
CREATE TRIGGER operaciones_inmutable BEFORE UPDATE OR DELETE ON public.repartidor_eventos FOR EACH ROW EXECUTE FUNCTION privado.operaciones_inmutable();
ALTER TABLE public.repartidor_ajustes_ingreso ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repartidor_ajustes_ingreso FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.repartidor_ajustes_ingreso TO authenticated;
REVOKE ALL ON SEQUENCE public.repartidor_ajustes_ingreso_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY operaciones_leer ON public.repartidor_ajustes_ingreso FOR SELECT TO authenticated USING(repartidor=auth.uid() OR public.economia_puede_supervisar());
ALTER TABLE public.repartidor_cierres ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repartidor_cierres FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.repartidor_cierres TO authenticated;
REVOKE ALL ON SEQUENCE public.repartidor_cierres_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY operaciones_leer ON public.repartidor_cierres FOR SELECT TO authenticated USING(repartidor=auth.uid() OR public.economia_puede_supervisar());
CREATE TRIGGER operaciones_inmutable BEFORE UPDATE OR DELETE ON public.repartidor_cierres FOR EACH ROW EXECUTE FUNCTION privado.operaciones_inmutable();
ALTER TABLE public.repartidor_impugnaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repartidor_impugnaciones FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.repartidor_impugnaciones TO authenticated;
REVOKE ALL ON SEQUENCE public.repartidor_impugnaciones_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY operaciones_leer ON public.repartidor_impugnaciones FOR SELECT TO authenticated USING(repartidor=auth.uid() OR public.economia_puede_supervisar());
ALTER TABLE public.repartidor_impugnaciones_historial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.repartidor_impugnaciones_historial FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.repartidor_impugnaciones_historial TO authenticated;
REVOKE ALL ON SEQUENCE public.repartidor_impugnaciones_historial_id_seq FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY operaciones_leer ON public.repartidor_impugnaciones_historial FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.repartidor_impugnaciones i WHERE i.id=impugnacion_id AND i.repartidor=auth.uid()) OR public.economia_puede_supervisar());
CREATE TRIGGER operaciones_inmutable BEFORE UPDATE OR DELETE ON public.repartidor_impugnaciones_historial FOR EACH ROW EXECUTE FUNCTION privado.operaciones_inmutable();
CREATE TABLE privado.operaciones_repartidores_funciones(firma text PRIMARY KEY);
ALTER TABLE privado.operaciones_repartidores_funciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.operaciones_repartidores_funciones FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('privado.parametro_operativo(text)');
REVOKE ALL ON FUNCTION privado.parametro_operativo(text) FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.admin_guardar_parametro_operativo(text,numeric)');
REVOKE ALL ON FUNCTION public.admin_guardar_parametro_operativo(text,numeric) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_guardar_parametro_operativo(text,numeric) TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('privado.operaciones_inmutable()');
REVOKE ALL ON FUNCTION privado.operaciones_inmutable() FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.repartidor_registrar_actividad(text,uuid)');
REVOKE ALL ON FUNCTION public.repartidor_registrar_actividad(text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_registrar_actividad(text,uuid) TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('privado.operaciones_eventos()');
REVOKE ALL ON FUNCTION privado.operaciones_eventos() FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('privado.repartidor_tiempos(uuid,timestamptz,timestamptz)');
REVOKE ALL ON FUNCTION privado.repartidor_tiempos(uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('privado.operaciones_ajuste_protegido()');
REVOKE ALL ON FUNCTION privado.operaciones_ajuste_protegido() FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.interno_proponer_ajuste_ingreso(uuid,numeric,text)');
REVOKE ALL ON FUNCTION public.interno_proponer_ajuste_ingreso(uuid,numeric,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_proponer_ajuste_ingreso(uuid,numeric,text) TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.interno_resolver_ajuste_ingreso(bigint,text)');
REVOKE ALL ON FUNCTION public.interno_resolver_ajuste_ingreso(bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_resolver_ajuste_ingreso(bigint,text) TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('privado.repartidor_ingresos(uuid,timestamptz,timestamptz)');
REVOKE ALL ON FUNCTION privado.repartidor_ingresos(uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('privado.operaciones_datos_mes(uuid,int,int)');
REVOKE ALL ON FUNCTION privado.operaciones_datos_mes(uuid,int,int) FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.interno_cerrar_mes(int,int)');
REVOKE ALL ON FUNCTION public.interno_cerrar_mes(int,int) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_cerrar_mes(int,int) TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.interno_verificar_cierre(bigint)');
REVOKE ALL ON FUNCTION public.interno_verificar_cierre(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_verificar_cierre(bigint) TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.interno_exportar_cierres(int,int)');
REVOKE ALL ON FUNCTION public.interno_exportar_cierres(int,int) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_exportar_cierres(int,int) TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.repartidor_mis_cierres()');
REVOKE ALL ON FUNCTION public.repartidor_mis_cierres() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_mis_cierres() TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('privado.operaciones_impugnar(uuid,text,text,text,text)');
REVOKE ALL ON FUNCTION privado.operaciones_impugnar(uuid,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.repartidor_impugnar(text,text,text)');
REVOKE ALL ON FUNCTION public.repartidor_impugnar(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.repartidor_impugnar(text,text,text) TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.interno_registrar_impugnacion_externa(uuid,text,text,text)');
REVOKE ALL ON FUNCTION public.interno_registrar_impugnacion_externa(uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_registrar_impugnacion_externa(uuid,text,text,text) TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('privado.operaciones_revisar_impugnacion(bigint,text,text)');
REVOKE ALL ON FUNCTION privado.operaciones_revisar_impugnacion(bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.interno_tomar_impugnacion(bigint)');
REVOKE ALL ON FUNCTION public.interno_tomar_impugnacion(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_tomar_impugnacion(bigint) TO authenticated;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('public.interno_resolver_impugnacion(bigint,text,text)');
REVOKE ALL ON FUNCTION public.interno_resolver_impugnacion(bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_resolver_impugnacion(bigint,text,text) TO authenticated;
CREATE FUNCTION privado.operaciones_documento_decision() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
IF NEW.estado='rechazado' AND NEW.estado IS DISTINCT FROM OLD.estado THEN
INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle) VALUES(auth.uid(),'operaciones_documento_rechazado',NEW.repartidor,jsonb_build_object('documento',NEW.id,'motivo',NEW.notas)); END IF; RETURN NEW; END $$;
CREATE TRIGGER operaciones_documento_decision AFTER UPDATE ON public.repartidor_documentos FOR EACH ROW EXECUTE FUNCTION privado.operaciones_documento_decision();
REVOKE ALL ON FUNCTION privado.operaciones_documento_decision() FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO privado.operaciones_repartidores_funciones VALUES('privado.operaciones_documento_decision()');
-- ===== comprobaciones =====
CREATE TEMP TABLE _ensayo_chk ON COMMIT DROP AS SELECT jsonb_build_object(
 'datos_previos_intactos',(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)=(SELECT datos FROM _ensayo_antes),
 'check_economia',(SELECT bool_and(pg_get_constraintdef(oid) LIKE '%salario_minimo_mensual%') FROM pg_constraint WHERE conrelid='public.economia_parametros'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%clave%'),
 'check_notificaciones',(SELECT pg_get_constraintdef(oid) LIKE '%delivery_impugnacion%' FROM pg_constraint WHERE conname='notificaciones_evento_check'),
 'parametro_economico_parcheado',(SELECT prosrc LIKE '%salario_minimo_mensual%' FROM pg_proc WHERE oid='public.admin_guardar_parametro_economico(text,numeric,timestamptz,text)'::regprocedure),
 'parametros_operativos',(SELECT jsonb_object_agg(clave,valor) FROM public.parametros_operativos),
 'historial_parametros',(SELECT count(*) FROM public.parametros_operativos_historial),
 'tablas_nuevas_rls',(SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid::regclass::text = ANY(ARRAY['public.parametros_operativos','public.parametros_operativos_historial','public.repartidor_eventos','public.repartidor_ajustes_ingreso','public.repartidor_cierres','public.repartidor_impugnaciones','public.repartidor_impugnaciones_historial','privado.operaciones_repartidores_respaldo','privado.operaciones_repartidores_funciones'])),
 'sin_acceso_anon_service',(SELECT bool_and(NOT has_table_privilege(r,t,'SELECT') AND NOT has_table_privilege(r,t,'INSERT,UPDATE,DELETE')) FROM unnest(ARRAY['public.parametros_operativos','public.parametros_operativos_historial','public.repartidor_eventos','public.repartidor_ajustes_ingreso','public.repartidor_cierres','public.repartidor_impugnaciones','public.repartidor_impugnaciones_historial','privado.operaciones_repartidores_respaldo','privado.operaciones_repartidores_funciones']) t, unnest(ARRAY['anon','service_role']) r),
 'authenticated_solo_lectura',(SELECT bool_and(NOT has_table_privilege('authenticated',t,'INSERT,UPDATE,DELETE,TRUNCATE')) FROM unnest(ARRAY['public.parametros_operativos','public.parametros_operativos_historial','public.repartidor_eventos','public.repartidor_ajustes_ingreso','public.repartidor_cierres','public.repartidor_impugnaciones','public.repartidor_impugnaciones_historial','privado.operaciones_repartidores_respaldo','privado.operaciones_repartidores_funciones']) t),
 'privado_sin_lectura',(SELECT bool_and(NOT has_table_privilege('authenticated',t,'SELECT')) FROM unnest(ARRAY['privado.operaciones_repartidores_respaldo','privado.operaciones_repartidores_funciones']) t),
 'funciones_registradas',(SELECT count(*) FROM privado.operaciones_repartidores_funciones),
 'funciones_definer_search_path',(SELECT bool_and(p.prosecdef AND p.proconfig=ARRAY['search_path=""']) FROM privado.operaciones_repartidores_funciones f JOIN pg_proc p ON p.oid=f.firma::regprocedure),
 'funciones_publicas_sin_anon',(SELECT bool_and(NOT has_function_privilege('anon',p.oid,'EXECUTE') AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')) FROM privado.operaciones_repartidores_funciones f JOIN pg_proc p ON p.oid=f.firma::regprocedure),
 'funciones_privado_sin_authenticated',(SELECT bool_and(NOT has_function_privilege('authenticated',p.oid,'EXECUTE')) FROM privado.operaciones_repartidores_funciones f JOIN pg_proc p ON p.oid=f.firma::regprocedure WHERE p.pronamespace='privado'::regnamespace),
 'triggers',(SELECT jsonb_agg(tgrelid::regclass::text||'.'||tgname ORDER BY 1) FROM pg_trigger WHERE tgname LIKE 'operaciones_%' AND NOT tgisinternal),
 'eventos_retroactivos',(SELECT count(*) FROM public.repartidor_eventos)) AS j;
DO $$ DECLARE a record; v jsonb; BEGIN
 SELECT * INTO a FROM _ensayo_antes;
 BEGIN
  UPDATE public.repartidores SET disponible=true WHERE usuario_id=a.rep;
  UPDATE public.cuentas_estado SET estado='activa' WHERE usuario_id=a.rep;
  UPDATE public.cuentas_estado SET estado='desactivada' WHERE usuario_id=a.rep;
  UPDATE public.cuentas_estado SET actualizada_en=now() WHERE usuario_id=a.otro;
  v:=jsonb_build_object('eventos_rep',(SELECT jsonb_agg(tipo||':'||origen ORDER BY id) FROM public.repartidor_eventos WHERE repartidor=a.rep),'eventos_otro',(SELECT count(*) FROM public.repartidor_eventos WHERE repartidor=a.otro),'estado_rep_previo',a.estado_rep);
  BEGIN UPDATE public.repartidor_eventos SET tipo=tipo; v:=v||'{"inmutable":false}';
  EXCEPTION WHEN OTHERS THEN v:=v||jsonb_build_object('inmutable',SQLERRM='Historia inmutable'); END;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',a.rep,'role','authenticated')::text,true); PERFORM set_config('role','authenticated',true);
  v:=v||jsonb_build_object('rls_propios',(SELECT count(*) FROM public.repartidor_eventos));
  PERFORM set_config('request.jwt.claims',json_build_object('sub',a.otro,'role','authenticated')::text,true);
  v:=v||jsonb_build_object('rls_ajenos',(SELECT count(*) FROM public.repartidor_eventos),'parametros_visibles_no_supervisor',(SELECT count(*) FROM public.parametros_operativos));
  RAISE EXCEPTION USING MESSAGE=v::text, ERRCODE='P0099';
 EXCEPTION WHEN SQLSTATE 'P0099' THEN INSERT INTO _sim VALUES(SQLERRM::jsonb);
 END;
END $$;
-- ===== reversión versionada (sin BEGIN/COMMIT) =====
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.repartidor_cierres) OR EXISTS(SELECT 1 FROM public.repartidor_impugnaciones) THEN RAISE EXCEPTION 'Con cierres o impugnaciones no se revierte' USING ERRCODE='P0001'; END IF; END $$;
DROP TRIGGER operaciones_documento_decision ON public.repartidor_documentos;
DROP TRIGGER operaciones_disponibilidad ON public.repartidores;
DROP TRIGGER operaciones_entrega ON public.entregas;
DROP TRIGGER operaciones_cuenta ON public.cuentas_estado;
DROP FUNCTION public.repartidor_registrar_actividad(text,uuid);
DELETE FROM privado.operaciones_repartidores_funciones WHERE firma='public.repartidor_registrar_actividad(text,uuid)';
DROP TABLE public.repartidor_impugnaciones_historial;
DROP TABLE public.repartidor_impugnaciones;
DROP TABLE public.repartidor_cierres;
DROP TABLE public.repartidor_ajustes_ingreso;
DROP TABLE public.repartidor_eventos;
DROP TABLE public.parametros_operativos_historial;
DROP TABLE public.parametros_operativos;
DO $$ DECLARE r record; BEGIN
FOR r IN SELECT * FROM privado.operaciones_repartidores_respaldo LOOP
IF r.clave='admin_guardar_parametro_economico' THEN EXECUTE r.definicion;
ELSE
IF r.clave='notificaciones_evento_check' THEN
DELETE FROM public.notificaciones WHERE evento='delivery_impugnacion';
EXECUTE format('ALTER TABLE public.notificaciones DROP CONSTRAINT %I',r.clave);
EXECUTE format('ALTER TABLE public.notificaciones ADD CONSTRAINT %I ',r.clave)||r.definicion;
ELSE
EXECUTE format('ALTER TABLE public.economia_parametros DROP CONSTRAINT %I',r.clave);
EXECUTE format('ALTER TABLE public.economia_parametros ADD CONSTRAINT %I ',r.clave)||r.definicion;
END IF; END IF; END LOOP;
END $$;
DO $$ DECLARE r record; BEGIN FOR r IN SELECT firma FROM privado.operaciones_repartidores_funciones ORDER BY firma LOOP EXECUTE 'DROP FUNCTION '||r.firma; END LOOP; END $$;
DROP TABLE privado.operaciones_repartidores_funciones,privado.operaciones_repartidores_respaldo;
DO $$ BEGIN RAISE EXCEPTION 'ENSAYO_OK %', (SELECT j FROM _ensayo_chk)||jsonb_build_object('simulacion',(SELECT j FROM _sim),'datos_tras_reversion',(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)=(SELECT datos FROM _ensayo_antes),'reversion_exacta',(SELECT md5(string_agg(x,E'\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'con '||conrelid::regclass::text||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'rel '||c.oid::regclass::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','v')
 UNION ALL SELECT 'trg '||tgrelid::regclass::text||'.'||tgname||' '||md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado'))
 UNION ALL SELECT 'pol '||polrelid::regclass::text||'.'||polname||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') FROM pg_policy) s)=(SELECT huella FROM _ensayo_antes)); END $$;
