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
 UNION ALL SELECT 'esquema '||nspname||' '||coalesce(array_to_string(nspacl,','),'') FROM pg_namespace WHERE nspname IN ('public','privado','storage')) s) AS huella, (SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas) AS datos, (SELECT jsonb_object_agg(t,(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text::bigint) FROM _tablas_previas) AS conteos;
CREATE TEMP TABLE _sim(j jsonb) ON COMMIT DROP;
-- ===== migración (archivo versionado, sin BEGIN/COMMIT) =====
DO $$ BEGIN IF to_regclass('public.incidentes') IS NULL THEN RAISE EXCEPTION 'Requiere 20261130: public.incidentes'; END IF; END $$;
CREATE TABLE privado.reembolsos_respaldo(clave text PRIMARY KEY,definicion text NOT NULL);
INSERT INTO privado.reembolsos_respaldo VALUES('parametro',pg_get_functiondef('public.admin_guardar_parametro_operativo(text,numeric)'::regprocedure));
ALTER TABLE public.parametros_operativos DROP CONSTRAINT parametros_operativos_clave_check;
ALTER TABLE public.parametros_operativos ADD CONSTRAINT parametros_operativos_clave_check CHECK(clave IN ('latido_gracia_segundos','plazo_impugnacion_dias','umbral_doble_aprobacion'));
-- Umbral operativo técnico inicial, pendiente de calibración; no es un plazo ni criterio jurídico.
INSERT INTO public.parametros_operativos(clave,valor) VALUES('umbral_doble_aprobacion',1000);
DO $$ DECLARE d text; BEGIN SELECT definicion INTO d FROM privado.reembolsos_respaldo WHERE clave='parametro'; d:=replace(d,'''plazo_impugnacion_dias'')','''plazo_impugnacion_dias'',''umbral_doble_aprobacion'')');
 -- Un reemplazo que no encuentra el texto sería un cambio silencioso nulo: se exige que haya surtido efecto.
 IF d NOT LIKE '%''umbral_doble_aprobacion''%' THEN RAISE EXCEPTION 'admin_guardar_parametro_operativo no admite umbral_doble_aprobacion'; END IF; EXECUTE d; END $$;
CREATE TABLE public.ledger_asientos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),concepto text NOT NULL,referencia_tipo text NOT NULL,referencia_id text NOT NULL,idempotencia text NOT NULL UNIQUE CHECK(length(btrim(idempotencia)) BETWEEN 1 AND 200),creado_por uuid,creado_en timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.ledger_movimientos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),asiento uuid NOT NULL REFERENCES public.ledger_asientos(id),cuenta text NOT NULL CHECK(cuenta IN ('reembolsos_por_pagar','reembolsos_en_transito','banco_proveedor','ajustes_comerciales')),debe numeric NOT NULL CHECK(debe>=0 AND debe<'Infinity'::numeric),haber numeric NOT NULL CHECK(haber>=0 AND haber<'Infinity'::numeric),CHECK(debe=0 OR haber=0),CHECK(debe+haber>0));
CREATE INDEX ON public.ledger_movimientos(asiento);
CREATE FUNCTION privado.ledger_balance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE a uuid; BEGIN
 IF TG_TABLE_NAME='ledger_asientos' THEN a:=NEW.id; ELSE a:=NEW.asiento; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ledger_movimientos WHERE asiento=a) OR (SELECT sum(debe)-sum(haber) FROM public.ledger_movimientos WHERE asiento=a)<>0 THEN RAISE EXCEPTION 'Asiento desbalanceado' USING ERRCODE='23514'; END IF; RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER ledger_balance AFTER INSERT ON public.ledger_movimientos DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION privado.ledger_balance();
CREATE CONSTRAINT TRIGGER ledger_balance AFTER INSERT ON public.ledger_asientos DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION privado.ledger_balance();
-- Un asiento visible con xmin aún en curso pertenece a esta transacción, incluso en subtransacciones.
CREATE FUNCTION privado.ledger_nuevo() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.ledger_asientos WHERE id=NEW.asiento AND pg_xact_status(xmin::text::xid8)='in progress') THEN RAISE EXCEPTION 'Asiento sellado: solo insercion inicial' USING ERRCODE='42501'; END IF; RETURN NEW; END $$;
CREATE TRIGGER ledger_nuevo BEFORE INSERT ON public.ledger_movimientos FOR EACH ROW EXECUTE FUNCTION privado.ledger_nuevo();
ALTER TABLE public.ledger_asientos ENABLE ALWAYS TRIGGER ledger_balance;
ALTER TABLE public.ledger_movimientos ENABLE ALWAYS TRIGGER ledger_balance;
ALTER TABLE public.ledger_movimientos ENABLE ALWAYS TRIGGER ledger_nuevo;
CREATE FUNCTION privado.ledger_registrar(p_concepto text,p_ref_tipo text,p_ref_id text,p_idempotencia text,p_movimientos jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE a public.ledger_asientos; solicitado jsonb; existente jsonb; BEGIN
 IF p_idempotencia IS NULL OR btrim(p_idempotencia)='' OR jsonb_typeof(p_movimientos) IS DISTINCT FROM 'array' OR jsonb_array_length(p_movimientos)<2 THEN RAISE EXCEPTION 'Asiento invalido' USING ERRCODE='22023'; END IF;
 SELECT jsonb_agg(jsonb_build_object('cuenta',cuenta,'debe',debe,'haber',haber) ORDER BY cuenta,debe,haber) INTO solicitado FROM jsonb_to_recordset(p_movimientos) AS m(cuenta text,debe numeric,haber numeric);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_idempotencia,0));
 SELECT * INTO a FROM public.ledger_asientos WHERE idempotencia=p_idempotencia;
 IF FOUND THEN
 SELECT jsonb_agg(jsonb_build_object('cuenta',cuenta,'debe',debe,'haber',haber) ORDER BY cuenta,debe,haber) INTO existente FROM public.ledger_movimientos WHERE asiento=a.id;
 IF solicitado IS DISTINCT FROM existente OR (a.concepto,a.referencia_tipo,a.referencia_id) IS DISTINCT FROM (p_concepto,p_ref_tipo,p_ref_id) THEN RAISE EXCEPTION 'Idempotencia incompatible' USING ERRCODE='22023'; END IF; RETURN a.id; END IF;
 INSERT INTO public.ledger_asientos(concepto,referencia_tipo,referencia_id,idempotencia,creado_por) VALUES(p_concepto,p_ref_tipo,p_ref_id,p_idempotencia,auth.uid()) RETURNING * INTO a;
 INSERT INTO public.ledger_movimientos(asiento,cuenta,debe,haber) SELECT a.id,cuenta,debe,haber FROM jsonb_to_recordset(solicitado) AS m(cuenta text,debe numeric,haber numeric); RETURN a.id; END $$;
CREATE FUNCTION privado.ledger_saldos() RETURNS TABLE(cuenta text,debe numeric,haber numeric,saldo numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT c.cuenta,coalesce(sum(m.debe),0),coalesce(sum(m.haber),0),coalesce(sum(m.debe-m.haber),0) FROM unnest(ARRAY['reembolsos_por_pagar','reembolsos_en_transito','banco_proveedor','ajustes_comerciales']) c(cuenta) LEFT JOIN public.ledger_movimientos m USING(cuenta) GROUP BY c.cuenta $$;
-- Fuente exclusiva de cobros externos verificados. Ni cobro_reportado ni una entrega prueban un pago.
CREATE TABLE privado.reembolsos_cobros_confirmados(sub_orden_id bigint PRIMARY KEY REFERENCES public.sub_ordenes_envio(id),importe numeric NOT NULL CHECK(importe>0 AND importe<'Infinity'::numeric),referencia_externa text NOT NULL CHECK(length(btrim(referencia_externa))>0),confirmado_en timestamptz NOT NULL);
CREATE TABLE public.reembolsos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),sub_orden_id bigint NOT NULL REFERENCES public.sub_ordenes_envio(id),solicitado_por uuid NOT NULL,motivo text NOT NULL CHECK(length(btrim(motivo)) BETWEEN 10 AND 1000),importe numeric NOT NULL CHECK(importe>0 AND importe<'Infinity'::numeric AND importe=round(importe,2)),estado text NOT NULL DEFAULT 'solicitado' CHECK(estado IN ('solicitado','en_evaluacion','aprobado','rechazado','instruido','confirmado','fallido','conciliado','cerrado')),evaluado_por uuid,aprobado_por uuid,segundo_aprobador uuid,instruido_en timestamptz,id_externo text,confirmado_en timestamptz,conciliado_por uuid,referencia_bancaria text,idempotencia text NOT NULL UNIQUE,creado_en timestamptz NOT NULL DEFAULT clock_timestamp(),intentos int NOT NULL DEFAULT 0 CHECK(intentos BETWEEN 0 AND 3));
CREATE TABLE public.reembolsos_historial(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),reembolso uuid NOT NULL REFERENCES public.reembolsos(id),estado text NOT NULL,actor uuid,id_externo text,idempotencia text UNIQUE,creado_en timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE FUNCTION privado.reembolso_historia() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN INSERT INTO public.reembolsos_historial(reembolso,estado,actor) VALUES(NEW.id,NEW.estado,auth.uid()); RETURN NEW; END $$;
CREATE TRIGGER reembolso_historia AFTER INSERT OR UPDATE ON public.reembolsos FOR EACH ROW EXECUTE FUNCTION privado.reembolso_historia();
CREATE FUNCTION public.reembolso_solicitar(p_sub_orden bigint,p_motivo text,p_importe numeric,p_idempotencia text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE u uuid:=privado.delivery_usuario(); s public.sub_ordenes_envio; r public.reembolsos; cobrado numeric; BEGIN
 SELECT * INTO s FROM public.sub_ordenes_envio WHERE id=p_sub_orden FOR UPDATE;
 IF s.id IS NULL OR NOT(EXISTS(SELECT 1 FROM public.pedidos WHERE id=s.pedido_id AND user_id=u) OR EXISTS(SELECT 1 FROM public.personal_refaccionaria WHERE refaccionaria_id=s.refaccionaria_id AND usuario_id=u AND activo AND rol_negocio='admin')) THEN RAISE EXCEPTION 'Sin acceso' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.reembolsos WHERE idempotencia=p_idempotencia;
 IF FOUND THEN IF (r.sub_orden_id,r.solicitado_por,r.motivo,r.importe) IS DISTINCT FROM (p_sub_orden,u,p_motivo,p_importe) THEN RAISE EXCEPTION 'Idempotencia incompatible' USING ERRCODE='22023'; END IF; RETURN r.id; END IF;
 SELECT importe INTO cobrado FROM privado.reembolsos_cobros_confirmados WHERE sub_orden_id=s.id;
 IF p_importe IS NULL OR cobrado IS NULL OR p_importe>cobrado-coalesce((SELECT sum(importe) FROM public.reembolsos WHERE sub_orden_id=s.id AND estado<>'rechazado'),0) OR nullif(btrim(p_idempotencia),'') IS NULL THEN RAISE EXCEPTION 'Importe supera total cobrado confirmado o clave invalida' USING ERRCODE='22023'; END IF;
 INSERT INTO public.reembolsos(sub_orden_id,solicitado_por,motivo,importe,idempotencia) VALUES(s.id,u,p_motivo,p_importe,p_idempotencia) RETURNING id INTO u; RETURN u; END $$;
CREATE FUNCTION privado.reembolso_asiento(r public.reembolsos,p_etapa text,p_debe text,p_haber text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 PERFORM privado.ledger_registrar(p_etapa,'reembolso',r.id::text,r.id||':'||p_etapa||CASE WHEN p_etapa='aprobado' THEN '' ELSE ':'||r.intentos END,jsonb_build_array(jsonb_build_object('cuenta',p_debe,'debe',r.importe,'haber',0),jsonb_build_object('cuenta',p_haber,'debe',0,'haber',r.importe))); END $$;
CREATE FUNCTION public.interno_evaluar_reembolso(p_id uuid,p_estado text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE r public.reembolsos; BEGIN
 PERFORM privado.delivery_supervisor(); SELECT * INTO r FROM public.reembolsos WHERE id=p_id FOR UPDATE;
 IF r.estado='solicitado' AND p_estado='en_evaluacion' THEN UPDATE public.reembolsos SET estado=p_estado,evaluado_por=auth.uid() WHERE id=p_id;
 ELSIF r.estado='en_evaluacion' AND p_estado='rechazado' THEN UPDATE public.reembolsos SET estado=p_estado WHERE id=p_id;
 ELSE RAISE EXCEPTION 'Transicion invalida' USING ERRCODE='22023'; END IF; END $$;
-- Primera firma conserva en_evaluacion si se requiere segunda firma.
CREATE FUNCTION public.interno_aprobar_reembolso(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE r public.reembolsos; doble boolean; BEGIN
 PERFORM privado.delivery_supervisor(); SELECT * INTO r FROM public.reembolsos WHERE id=p_id FOR UPDATE;
 IF r.id IS NULL OR r.estado<>'en_evaluacion' THEN RAISE EXCEPTION 'Transicion invalida' USING ERRCODE='22023'; END IF;
 doble:=r.importe>=privado.parametro_operativo('umbral_doble_aprobacion');
 IF doble AND r.aprobado_por IS NULL THEN UPDATE public.reembolsos SET aprobado_por=auth.uid() WHERE id=p_id; RETURN; END IF;
 IF doble AND (auth.uid()=r.aprobado_por OR auth.uid()=r.evaluado_por) THEN RAISE EXCEPTION 'Segundo aprobador distinto requerido' USING ERRCODE='42501'; END IF;
 UPDATE public.reembolsos SET estado='aprobado',aprobado_por=coalesce(aprobado_por,auth.uid()),segundo_aprobador=CASE WHEN doble THEN auth.uid() END WHERE id=p_id RETURNING * INTO r;
 PERFORM privado.reembolso_asiento(r,'aprobado','ajustes_comerciales','reembolsos_por_pagar'); END $$;
CREATE FUNCTION public.interno_instruir_reembolso(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE r public.reembolsos; BEGIN
 PERFORM privado.delivery_supervisor(); SELECT * INTO r FROM public.reembolsos WHERE id=p_id FOR UPDATE;
 IF r.id IS NULL OR r.estado<>'aprobado' OR r.intentos>=3 THEN RAISE EXCEPTION 'Transicion invalida o tope de intentos' USING ERRCODE='22023'; END IF;
 UPDATE public.reembolsos SET estado='instruido',instruido_en=clock_timestamp(),intentos=intentos+1,id_externo=NULL WHERE id=p_id RETURNING * INTO r;
 PERFORM privado.reembolso_asiento(r,'instruido','reembolsos_por_pagar','reembolsos_en_transito'); END $$;
CREATE FUNCTION privado.reembolso_registrar_resultado(p_id uuid,p_id_externo text,p_estado text,p_idempotencia text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE r public.reembolsos; h public.reembolsos_historial; BEGIN
 IF p_estado IS NULL OR p_estado NOT IN ('confirmado','fallido') OR nullif(btrim(p_id_externo),'') IS NULL OR nullif(btrim(p_idempotencia),'') IS NULL THEN RAISE EXCEPTION 'Resultado invalido' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_idempotencia,1));
 SELECT * INTO r FROM public.reembolsos WHERE id=p_id FOR UPDATE;
 SELECT * INTO h FROM public.reembolsos_historial WHERE idempotencia=p_idempotencia;
 IF FOUND THEN IF (h.reembolso,h.estado,h.id_externo) IS DISTINCT FROM (p_id,p_estado,p_id_externo) THEN RAISE EXCEPTION 'Idempotencia incompatible' USING ERRCODE='22023'; END IF; RETURN; END IF;
 IF r.id IS NULL OR r.estado<>'instruido' OR EXISTS(SELECT 1 FROM public.reembolsos_historial WHERE id_externo=p_id_externo) THEN RAISE EXCEPTION 'Transicion o referencia externa invalida' USING ERRCODE='22023'; END IF;
 INSERT INTO public.reembolsos_historial(reembolso,estado,id_externo,idempotencia) VALUES(p_id,p_estado,p_id_externo,p_idempotencia);
 IF p_estado='confirmado' THEN
 UPDATE public.reembolsos SET estado='confirmado',id_externo=p_id_externo,confirmado_en=clock_timestamp() WHERE id=p_id;
 PERFORM privado.reembolso_asiento(r,'confirmado','reembolsos_en_transito','banco_proveedor');
 ELSE
 UPDATE public.reembolsos SET estado='fallido',id_externo=p_id_externo WHERE id=p_id;
 PERFORM privado.reembolso_asiento(r,'fallido','reembolsos_en_transito','reembolsos_por_pagar');
 UPDATE public.reembolsos SET estado='aprobado' WHERE id=p_id;
 END IF; END $$;
CREATE FUNCTION public.interno_conciliar_reembolso(p_id uuid,p_referencia_bancaria text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE r public.reembolsos; BEGIN
 PERFORM privado.delivery_supervisor(); SELECT * INTO r FROM public.reembolsos WHERE id=p_id FOR UPDATE;
 IF r.id IS NULL OR r.estado<>'confirmado' OR nullif(btrim(p_referencia_bancaria),'') IS NULL THEN RAISE EXCEPTION 'Transicion invalida' USING ERRCODE='22023'; END IF;
 IF auth.uid()=r.aprobado_por OR auth.uid()=r.segundo_aprobador THEN RAISE EXCEPTION 'Conciliador distinto requerido' USING ERRCODE='42501'; END IF;
 UPDATE public.reembolsos SET estado='conciliado',conciliado_por=auth.uid(),referencia_bancaria=p_referencia_bancaria WHERE id=p_id; END $$;
CREATE FUNCTION public.interno_cerrar_reembolso(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN PERFORM privado.delivery_supervisor(); UPDATE public.reembolsos SET estado='cerrado' WHERE id=p_id AND estado='conciliado'; IF NOT FOUND THEN RAISE EXCEPTION 'Transicion invalida' USING ERRCODE='22023'; END IF; END $$;
CREATE TABLE public.conservacion_parametros(dato text PRIMARY KEY CHECK(dato IN ('ubicacion_entregas','documentos_rechazados','documentos_inactivos','evidencias_incidentes')),dias int CHECK(dias>=0));
INSERT INTO public.conservacion_parametros(dato) VALUES('ubicacion_entregas'),('documentos_rechazados'),('documentos_inactivos'),('evidencias_incidentes');
CREATE TABLE public.storage_purga(bucket text NOT NULL,ruta text NOT NULL,motivo text NOT NULL,encolado_en timestamptz NOT NULL DEFAULT clock_timestamp(),ejecutado_en timestamptz,PRIMARY KEY(bucket,ruta));
ALTER TABLE public.entregas ADD COLUMN finalizada_en timestamptz;
UPDATE public.entregas SET finalizada_en=coalesce(entregada_en,clock_timestamp()) WHERE estado IN ('entregada','cancelada');
CREATE FUNCTION privado.entrega_fecha_final() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN IF NEW.estado IN ('entregada','cancelada') AND (TG_OP='INSERT' OR OLD.estado IS DISTINCT FROM NEW.estado) THEN NEW.finalizada_en:=clock_timestamp(); END IF; RETURN NEW; END $$;
CREATE TRIGGER entrega_fecha_final BEFORE INSERT OR UPDATE ON public.entregas FOR EACH ROW EXECUTE FUNCTION privado.entrega_fecha_final();
-- Para archivos preexistentes se empieza a contar conservadoramente desde esta migración.
ALTER TABLE public.repartidor_documentos ADD COLUMN archivo_registrado_en timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE FUNCTION privado.documento_fecha_archivo() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN IF NEW.archivo_ruta IS DISTINCT FROM OLD.archivo_ruta THEN NEW.archivo_registrado_en:=clock_timestamp(); END IF; RETURN NEW; END $$;
CREATE TRIGGER documento_fecha_archivo BEFORE UPDATE ON public.repartidor_documentos FOR EACH ROW EXECUTE FUNCTION privado.documento_fecha_archivo();
-- Se conserva el hecho de la evidencia al retirar su localizador.
ALTER TABLE public.incidentes_evidencias DROP CONSTRAINT incidentes_evidencias_pkey;
ALTER TABLE public.incidentes_evidencias ALTER COLUMN ruta DROP NOT NULL;
ALTER TABLE public.incidentes_evidencias ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY;
ALTER TABLE public.incidentes_evidencias ADD CONSTRAINT incidentes_evidencias_ruta_key UNIQUE(ruta);
DROP TRIGGER historia_inmutable ON public.incidentes_evidencias;
CREATE FUNCTION privado.evidencia_minimizar() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF TG_OP='UPDATE' THEN
 IF NEW.ruta IS NULL AND OLD.ruta IS NOT NULL AND (to_jsonb(NEW)-'ruta')=(to_jsonb(OLD)-'ruta') AND EXISTS(SELECT 1 FROM public.storage_purga WHERE bucket='incidentes-evidencia' AND ruta=OLD.ruta) THEN RETURN NEW; END IF;
 END IF; RAISE EXCEPTION 'Historia inmutable' USING ERRCODE='42501'; END $$;
CREATE TRIGGER historia_inmutable BEFORE UPDATE OR DELETE ON public.incidentes_evidencias FOR EACH ROW EXECUTE FUNCTION privado.evidencia_minimizar();
CREATE TRIGGER historia_no_truncar BEFORE TRUNCATE ON public.incidentes_evidencias EXECUTE FUNCTION privado.operaciones_inmutable();
ALTER TABLE public.incidentes_evidencias ENABLE ALWAYS TRIGGER historia_inmutable;
ALTER TABLE public.incidentes_evidencias ENABLE ALWAYS TRIGGER historia_no_truncar;
CREATE FUNCTION privado.delivery_retirar_documentos(p_usuario uuid,p_dias int DEFAULT NULL,p_estado text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE d record; BEGIN
 FOR d IN SELECT * FROM public.repartidor_documentos WHERE archivo_ruta IS NOT NULL AND (p_usuario IS NULL OR repartidor=p_usuario) AND (p_estado IS NULL OR estado=p_estado) AND (p_dias IS NULL OR archivo_registrado_en<clock_timestamp()-make_interval(days=>p_dias)) ORDER BY id FOR UPDATE LOOP
 INSERT INTO public.storage_purga(bucket,ruta,motivo) VALUES('repartidor-documentos',d.archivo_ruta,'minimizacion_delivery') ON CONFLICT DO NOTHING;
 UPDATE public.repartidor_documentos SET archivo_ruta=NULL WHERE id=d.id; END LOOP; END $$;
CREATE FUNCTION privado.purgar_datos_vencidos() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE dias int; e record; BEGIN
 SELECT c.dias INTO dias FROM public.conservacion_parametros c WHERE dato='ubicacion_entregas';
 IF dias IS NOT NULL THEN UPDATE public.entregas SET ultima_lat=NULL,ultima_lng=NULL,precision_m=NULL,ultima_en=NULL WHERE estado IN ('entregada','cancelada') AND coalesce(entregada_en,finalizada_en)<clock_timestamp()-make_interval(days=>dias); END IF;
 SELECT c.dias INTO dias FROM public.conservacion_parametros c WHERE dato='documentos_rechazados';
 IF dias IS NOT NULL THEN PERFORM privado.delivery_retirar_documentos(NULL,dias,'rechazado'); END IF;
 SELECT c.dias INTO dias FROM public.conservacion_parametros c WHERE dato='documentos_inactivos';
 IF dias IS NOT NULL THEN
 FOR e IN SELECT usuario_id FROM public.repartidores WHERE estado IN ('rechazado','suspendido') AND revisado_en<clock_timestamp()-make_interval(days=>dias) LOOP PERFORM privado.delivery_retirar_documentos(e.usuario_id,dias); END LOOP; END IF;
 SELECT c.dias INTO dias FROM public.conservacion_parametros c WHERE dato='evidencias_incidentes';
 IF dias IS NOT NULL THEN
 FOR e IN SELECT ev.* FROM public.incidentes_evidencias ev JOIN public.incidentes i ON i.id=ev.incidente_id WHERE ev.ruta IS NOT NULL AND i.estado='cerrado' AND i.actualizado_en<clock_timestamp()-make_interval(days=>dias) ORDER BY ev.id FOR UPDATE OF ev LOOP
 INSERT INTO public.storage_purga(bucket,ruta,motivo) VALUES('incidentes-evidencia',e.ruta,'conservacion_vencida') ON CONFLICT DO NOTHING;
 UPDATE public.incidentes_evidencias SET ruta=NULL WHERE id=e.id; END LOOP; END IF; END $$;
ALTER FUNCTION privado.anonimizar_cuenta(uuid) RENAME TO anonimizar_cuenta_base;
CREATE FUNCTION privado.anonimizar_cuenta(uid uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 PERFORM privado.anonimizar_cuenta_base(uid);
 UPDATE public.repartidores SET nombre_publico='Repartidor anonimizado',telefono='0000000',ultima_lat=NULL,ultima_lng=NULL,ultima_en=NULL,disponible=false,estado='suspendido' WHERE usuario_id=uid;
 UPDATE public.entregas SET ultima_lat=NULL,ultima_lng=NULL,ultima_en=NULL,precision_m=NULL WHERE repartidor=uid OR sub_orden_id IN (SELECT s.id FROM public.sub_ordenes_envio s JOIN public.pedidos p ON p.id=s.pedido_id WHERE p.user_id=uid);
 UPDATE public.sub_ordenes_envio SET destino_gps_lat=NULL,destino_gps_lng=NULL WHERE pedido_id IN (SELECT id FROM public.pedidos WHERE user_id=uid);
 UPDATE public.repartidor_vehiculos SET placas=NULL,descripcion=NULL WHERE repartidor=uid;
 PERFORM privado.delivery_retirar_documentos(uid); END $$;
-- Inventario de funciones para privilegios y reversión sin CASCADE.
CREATE TABLE privado.reembolsos_funciones(firma text PRIMARY KEY);
INSERT INTO privado.reembolsos_funciones SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE (n.nspname='privado' AND p.proname IN ('entrega_fecha_final','ledger_balance','ledger_nuevo','ledger_registrar','ledger_saldos','reembolso_historia','reembolso_asiento','reembolso_registrar_resultado','documento_fecha_archivo','evidencia_minimizar','delivery_retirar_documentos','purgar_datos_vencidos','anonimizar_cuenta')) OR (n.nspname='public' AND p.proname IN ('reembolso_solicitar','interno_evaluar_reembolso','interno_aprobar_reembolso','interno_instruir_reembolso','interno_conciliar_reembolso','interno_cerrar_reembolso'));
DO $$ DECLARE r record; t text; BEGIN
 FOR r IN SELECT firma FROM privado.reembolsos_funciones LOOP EXECUTE 'REVOKE ALL ON FUNCTION '||r.firma||' FROM PUBLIC,anon,authenticated,service_role'; IF r.firma LIKE 'reembolso_solicitar(%' OR r.firma LIKE 'interno_%' OR r.firma LIKE 'public.%' THEN EXECUTE 'GRANT EXECUTE ON FUNCTION '||r.firma||' TO authenticated'; END IF; END LOOP;
 FOR t IN SELECT unnest(ARRAY['ledger_asientos','ledger_movimientos','reembolsos_historial']) LOOP
 EXECUTE format('CREATE TRIGGER solo_insercion BEFORE UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION privado.operaciones_inmutable()',t);
 EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER solo_insercion',t); END LOOP;
 FOR t IN SELECT unnest(ARRAY['ledger_asientos','ledger_movimientos','reembolsos','reembolsos_historial','conservacion_parametros','storage_purga']) LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
 EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
 EXECUTE format('CREATE POLICY supervisor_leer ON public.%I FOR SELECT TO authenticated USING(public.sesion_vigente() AND public.economia_puede_supervisar())',t); END LOOP;
 FOR t IN SELECT unnest(ARRAY['reembolsos_respaldo','reembolsos_funciones','reembolsos_cobros_confirmados']) LOOP
 EXECUTE format('ALTER TABLE privado.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON privado.%I FROM PUBLIC,anon,authenticated,service_role',t); END LOOP;
END $$;
CREATE POLICY solicitante_leer ON public.reembolsos FOR SELECT TO authenticated USING(solicitado_por=auth.uid() AND public.sesion_vigente());
GRANT USAGE ON SCHEMA privado TO service_role;
GRANT EXECUTE ON FUNCTION privado.reembolso_registrar_resultado(uuid,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION privado.anonimizar_cuenta_base(uuid) FROM PUBLIC,anon,authenticated,service_role;
-- ===== aserciones =====
CREATE TEMP TABLE _ensayo_chk ON COMMIT DROP AS SELECT jsonb_build_object('datos_previos_intactos',(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)=(SELECT datos FROM _ensayo_antes),
 'conteos_previos_salvo_parametros',(SELECT bool_and((xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',k),false,true,'')))[1]::text::bigint = CASE WHEN k='public.parametros_operativos' THEN v::bigint+1 ELSE v::bigint END) FROM _ensayo_antes, jsonb_each_text(conteos) AS e(k,v)),
 'umbral_1000',(SELECT valor=1000 FROM public.parametros_operativos WHERE clave='umbral_doble_aprobacion'),
 'tablas_nuevas_vacias',(SELECT NOT EXISTS(SELECT 1 FROM public.reembolsos) AND NOT EXISTS(SELECT 1 FROM public.ledger_asientos) AND NOT EXISTS(SELECT 1 FROM public.ledger_movimientos) AND NOT EXISTS(SELECT 1 FROM public.storage_purga) AND NOT EXISTS(SELECT 1 FROM privado.reembolsos_cobros_confirmados)),
 'finalizada_en_completa',(SELECT NOT EXISTS(SELECT 1 FROM public.entregas WHERE estado IN ('entregada','cancelada') AND finalizada_en IS NULL)),
 'purga_desactivada',(SELECT NOT EXISTS(SELECT 1 FROM public.conservacion_parametros WHERE dias IS NOT NULL)),
 'base_conserva_baneo_finito',(SELECT prosrc LIKE '%banned_until=now()+interval ''100 years''%' FROM pg_proc WHERE oid='privado.anonimizar_cuenta_base(uuid)'::regprocedure),
 'sin_infinity',(SELECT NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('public','privado') AND p.prosrc LIKE '%banned_until=''infinity''%')),
 'envoltura_delega',(SELECT prosrc LIKE '%anonimizar_cuenta_base%' FROM pg_proc WHERE oid='privado.anonimizar_cuenta(uuid)'::regprocedure),
 'parametro_acepta_umbral',(SELECT pg_get_functiondef('public.admin_guardar_parametro_operativo(text,numeric)'::regprocedure) LIKE '%umbral_doble_aprobacion%'),
 'bloquear_acceso_corregida',(SELECT prosrc LIKE '%banned_until=now()+interval ''100 years''%' FROM pg_proc WHERE oid='privado.bloquear_acceso(uuid)'::regprocedure),
 'privilegios_funciones',(SELECT NOT has_function_privilege('authenticated','privado.anonimizar_cuenta_base(uuid)','EXECUTE') AND NOT has_function_privilege('service_role','privado.anonimizar_cuenta_base(uuid)','EXECUTE') AND NOT has_function_privilege('authenticated','privado.anonimizar_cuenta(uuid)','EXECUTE') AND NOT has_function_privilege('anon','privado.anonimizar_cuenta(uuid)','EXECUTE') AND NOT has_function_privilege('authenticated','privado.ledger_registrar(text,text,text,text,jsonb)','EXECUTE') AND has_function_privilege('service_role','privado.reembolso_registrar_resultado(uuid,text,text,text)','EXECUTE') AND NOT has_function_privilege('authenticated','privado.reembolso_registrar_resultado(uuid,text,text,text)','EXECUTE') AND has_function_privilege('authenticated','public.reembolso_solicitar(bigint,text,numeric,text)','EXECUTE') AND NOT has_function_privilege('anon','public.reembolso_solicitar(bigint,text,numeric,text)','EXECUTE')),
 'service_role_solo_un_ejecutable_privado',(SELECT count(*) FROM pg_proc p WHERE p.pronamespace='privado'::regnamespace AND has_function_privilege('service_role',p.oid,'EXECUTE')),
 'service_role_sin_tablas_privado',(SELECT NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace='privado'::regnamespace AND c.relkind='r' AND has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE'))),
 'sin_escritura_directa',(SELECT NOT EXISTS(SELECT 1 FROM unnest(ARRAY['ledger_asientos','ledger_movimientos','reembolsos','reembolsos_historial','conservacion_parametros','storage_purga']) t CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) r CROSS JOIN unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege(r,'public.'||t,p))),
 'rls_9_tablas',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relrowsecurity AND ((n.nspname='public' AND c.relname IN('ledger_asientos','ledger_movimientos','reembolsos','reembolsos_historial','conservacion_parametros','storage_purga')) OR (n.nspname='privado' AND c.relname IN('reembolsos_respaldo','reembolsos_funciones','reembolsos_cobros_confirmados')))),
 'politicas',(SELECT (SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid WHERE p.polname='supervisor_leer' AND c.relname IN('ledger_asientos','ledger_movimientos','reembolsos','reembolsos_historial','conservacion_parametros','storage_purga'))=6 AND EXISTS(SELECT 1 FROM pg_policy WHERE polname='solicitante_leer' AND polrelid='public.reembolsos'::regclass)),
 'triggers_always',(SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled='A' AND tgname IN('solo_insercion','historia_inmutable','historia_no_truncar','ledger_balance','ledger_nuevo')),
 'definer_search_path',(SELECT NOT EXISTS(SELECT 1 FROM privado.reembolsos_funciones f JOIN pg_proc p ON p.oid=f.firma::regprocedure WHERE NOT p.prosecdef OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']))) AS j;

-- ===== reversión versionada (sin BEGIN/COMMIT) =====
LOCK TABLE public.reembolsos,public.ledger_asientos,public.ledger_movimientos,public.storage_purga IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.reembolsos) OR EXISTS(SELECT 1 FROM public.ledger_movimientos) OR EXISTS(SELECT 1 FROM public.ledger_asientos) OR EXISTS(SELECT 1 FROM public.storage_purga) THEN RAISE EXCEPTION 'Hay registros: no se revierte'; END IF; END $$;
DROP TRIGGER entrega_fecha_final ON public.entregas;
ALTER TABLE public.entregas DROP COLUMN finalizada_en;
DROP TRIGGER documento_fecha_archivo ON public.repartidor_documentos;
DROP TRIGGER historia_inmutable ON public.incidentes_evidencias;
DROP TRIGGER historia_no_truncar ON public.incidentes_evidencias;
DROP TRIGGER reembolso_historia ON public.reembolsos;
DROP TRIGGER ledger_balance ON public.ledger_asientos;
DROP TRIGGER ledger_balance ON public.ledger_movimientos;
DROP TRIGGER ledger_nuevo ON public.ledger_movimientos;
DO $$ DECLARE r record; BEGIN FOR r IN SELECT firma FROM privado.reembolsos_funciones WHERE firma NOT LIKE '%reembolso_asiento(%' LOOP EXECUTE 'DROP FUNCTION '||r.firma; END LOOP; END $$;
DROP FUNCTION privado.reembolso_asiento(public.reembolsos,text,text,text);
ALTER FUNCTION privado.anonimizar_cuenta_base(uuid) RENAME TO anonimizar_cuenta;
ALTER TABLE public.incidentes_evidencias DROP CONSTRAINT incidentes_evidencias_pkey;
ALTER TABLE public.incidentes_evidencias DROP CONSTRAINT incidentes_evidencias_ruta_key;
ALTER TABLE public.incidentes_evidencias DROP COLUMN id;
ALTER TABLE public.incidentes_evidencias ADD PRIMARY KEY(ruta);
CREATE TRIGGER historia_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.incidentes_evidencias FOR EACH STATEMENT EXECUTE FUNCTION privado.operaciones_inmutable();
ALTER TABLE public.incidentes_evidencias ENABLE ALWAYS TRIGGER historia_inmutable;
ALTER TABLE public.repartidor_documentos DROP COLUMN archivo_registrado_en;
DO $$ DECLARE d text; BEGIN SELECT definicion INTO d FROM privado.reembolsos_respaldo WHERE clave='parametro'; EXECUTE d; END $$;
DELETE FROM public.parametros_operativos WHERE clave='umbral_doble_aprobacion';
ALTER TABLE public.parametros_operativos DROP CONSTRAINT parametros_operativos_clave_check;
ALTER TABLE public.parametros_operativos ADD CONSTRAINT parametros_operativos_clave_check CHECK(clave IN ('latido_gracia_segundos','plazo_impugnacion_dias'));
DROP TABLE public.reembolsos_historial,public.reembolsos,public.ledger_movimientos,public.ledger_asientos,public.conservacion_parametros,public.storage_purga,privado.reembolsos_cobros_confirmados,privado.reembolsos_funciones,privado.reembolsos_respaldo;
-- 20261201 concedió USAGE en privado a service_role (webhook de pagos); antes no lo tenía.
REVOKE USAGE ON SCHEMA privado FROM service_role;
DO $$ BEGIN RAISE EXCEPTION 'ENSAYO_OK %', (SELECT j FROM _ensayo_chk)||jsonb_build_object('simulacion',(SELECT j FROM _sim),'datos_tras_reversion',(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)=(SELECT datos FROM _ensayo_antes),'reversion_exacta',(SELECT md5(string_agg(x,E'\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'con '||conrelid::regclass::text||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE contype<>'n' AND connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'rel '||c.oid::regclass::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','v')
 UNION ALL SELECT 'trg '||tgrelid::regclass::text||'.'||tgname||' '||tgenabled::text||' '||md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado','storage'))
 UNION ALL SELECT 'pol '||polrelid::regclass::text||'.'||polname||' '||polcmd::text||' '||polpermissive::text||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') FROM pg_policy
 UNION ALL SELECT 'bucket '||id||' '||public::text||' '||coalesce(file_size_limit::text,'') FROM storage.buckets
 UNION ALL SELECT 'esquema '||nspname||' '||coalesce(array_to_string(nspacl,','),'') FROM pg_namespace WHERE nspname IN ('public','privado','storage')) s)=(SELECT huella FROM _ensayo_antes)); END $$;
