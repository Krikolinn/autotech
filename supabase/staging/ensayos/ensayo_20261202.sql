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
DO $$ BEGIN
 IF to_regclass('public.ledger_asientos') IS NULL THEN RAISE EXCEPTION 'Requiere 20261201_reembolsos_privacidad'; END IF;
END $$;

CREATE TABLE privado.limites_uso (usuario uuid NOT NULL, accion text NOT NULL, ventana_inicio timestamptz NOT NULL,
 conteo int NOT NULL, PRIMARY KEY(usuario,accion,ventana_inicio));
ALTER TABLE privado.limites_uso ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON privado.limites_uso FROM PUBLIC,anon,authenticated,service_role;
-- Ventana fija: cuenta por usuario y acción; al superar el máximo falla con P0001 «limite_uso».
CREATE FUNCTION privado.limitar(p_accion text,p_maximo int,p_ventana_segundos int) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); v timestamptz; n int;
BEGIN
 IF u IS NULL THEN RETURN; END IF;
 v:=to_timestamp(floor(extract(epoch FROM clock_timestamp())/p_ventana_segundos)*p_ventana_segundos);
 INSERT INTO privado.limites_uso VALUES(u,p_accion,v,1) ON CONFLICT(usuario,accion,ventana_inicio) DO UPDATE SET conteo=privado.limites_uso.conteo+1 RETURNING conteo INTO n;
 IF n>p_maximo THEN RAISE EXCEPTION 'limite_uso' USING ERRCODE='P0001', HINT='Demasiadas solicitudes; intenta más tarde.'; END IF;
 DELETE FROM privado.limites_uso WHERE usuario=u AND ventana_inicio<clock_timestamp()-interval '2 days';
END $$;
CREATE FUNCTION privado.limite_insercion() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 -- TG_ARGV: acción, máximo, ventana en segundos. El latido del repartidor solo cuenta si lo origina el repartidor.
 IF TG_TABLE_NAME='repartidor_eventos' AND to_jsonb(NEW)->>'origen'<>'repartidor' THEN RETURN NEW; END IF;
 PERFORM privado.limitar(TG_ARGV[0],TG_ARGV[1]::int,TG_ARGV[2]::int);
 RETURN NEW;
END $$;
CREATE TRIGGER limite_uso BEFORE INSERT ON public.incidentes FOR EACH ROW EXECUTE FUNCTION privado.limite_insercion('incidente',10,3600);
CREATE TRIGGER limite_uso BEFORE INSERT ON public.reportes_conducta FOR EACH ROW EXECUTE FUNCTION privado.limite_insercion('conducta',5,3600);
CREATE TRIGGER limite_uso BEFORE INSERT ON public.reembolsos FOR EACH ROW EXECUTE FUNCTION privado.limite_insercion('reembolso',5,3600);
CREATE TRIGGER limite_uso BEFORE INSERT ON public.incidentes_evidencias FOR EACH ROW EXECUTE FUNCTION privado.limite_insercion('evidencia',30,3600);
CREATE TRIGGER limite_uso BEFORE INSERT ON public.repartidor_eventos FOR EACH ROW EXECUTE FUNCTION privado.limite_insercion('actividad',240,3600);

CREATE TABLE public.incidentes_tecnicos (
 id bigserial PRIMARY KEY, servicio text NOT NULL CHECK(servicio IN ('api','auth','storage','edge_functions','mapas','correo','pagos','ia','base_datos','despliegue','otro')),
 severidad text NOT NULL CHECK(severidad IN ('sev1','sev2','sev3','sev4')), estado text NOT NULL DEFAULT 'abierto' CHECK(estado IN ('abierto','mitigado','resuelto')),
 resumen text NOT NULL CHECK(length(btrim(resumen)) BETWEEN 10 AND 500), inicio timestamptz NOT NULL, mitigado_en timestamptz, resuelto_en timestamptz,
 abierto_por uuid NOT NULL, postmortem text CHECK(length(postmortem)<=4000), CHECK(resuelto_en IS NULL OR resuelto_en>=inicio)
);
CREATE TABLE public.incidentes_tecnicos_historial (id bigserial PRIMARY KEY, incidente_id bigint NOT NULL REFERENCES public.incidentes_tecnicos(id),
 actor uuid NOT NULL, estado text NOT NULL, nota text CHECK(length(nota)<=2000), en timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE FUNCTION privado.salud_inmutable() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Historial inmutable' USING ERRCODE='42501'; END $$;
CREATE TRIGGER historial_inmutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.incidentes_tecnicos_historial FOR EACH STATEMENT EXECUTE FUNCTION privado.salud_inmutable();
CREATE FUNCTION public.interno_incidente_tecnico(p_id bigint,p_servicio text,p_severidad text,p_estado text,p_resumen text,p_nota text DEFAULT NULL,p_inicio timestamptz DEFAULT NULL) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.incidentes_tecnicos;
BEGIN
 PERFORM privado.delivery_supervisor();
 IF p_id IS NULL THEN
  INSERT INTO public.incidentes_tecnicos(servicio,severidad,resumen,inicio,abierto_por) VALUES(p_servicio,p_severidad,p_resumen,coalesce(p_inicio,now()),auth.uid()) RETURNING * INTO v;
 ELSE
  SELECT * INTO v FROM public.incidentes_tecnicos WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR v.estado='resuelto' OR p_estado NOT IN ('mitigado','resuelto') OR (v.estado='mitigado' AND p_estado='mitigado') THEN RAISE EXCEPTION 'Transición inválida' USING ERRCODE='22023'; END IF;
  UPDATE public.incidentes_tecnicos SET estado=p_estado,mitigado_en=coalesce(mitigado_en,now()),resuelto_en=CASE WHEN p_estado='resuelto' THEN now() END,
   postmortem=CASE WHEN p_estado='resuelto' THEN p_nota ELSE postmortem END WHERE id=p_id RETURNING * INTO v;
 END IF;
 INSERT INTO public.incidentes_tecnicos_historial(incidente_id,actor,estado,nota) VALUES(v.id,auth.uid(),v.estado,p_nota);
 RETURN v.id;
END $$;

-- Panorama para supervisores: solo conteos. «alertas» enumera los códigos que superan su umbral técnico.
CREATE FUNCTION public.admin_salud_operativa() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE r jsonb; a jsonb:='[]';
BEGIN
 PERFORM privado.delivery_supervisor();
 r:=jsonb_build_object(
  'generado_en',now(),
  'delivery_habilitado',(SELECT habilitado FROM privado.ajustes_delivery),
  'incidentes_criticos_abiertos',(SELECT count(*) FROM public.incidentes WHERE severidad='critica' AND estado NOT IN ('resuelto','descartado','cerrado')),
  'incidentes_vencidos',(SELECT count(*) FROM public.incidentes WHERE estado IN ('abierto','en_atencion') AND vence_atencion_en<now()),
  'reembolsos_instruidos_sin_confirmar_24h',(SELECT count(*) FROM public.reembolsos WHERE estado='instruido' AND instruido_en<now()-interval '24 hours'),
  'notificaciones_fallidas_24h',(SELECT count(*) FROM public.notificaciones WHERE estado='fallida' AND creada_en>now()-interval '24 hours'),
  'purgas_storage_pendientes_24h',(SELECT count(*) FROM public.storage_purga WHERE ejecutado_en IS NULL AND encolado_en<now()-interval '24 hours'),
  'ofertas_vencidas_sin_cerrar',(SELECT count(*) FROM public.ofertas_entrega WHERE estado='ofrecida' AND expira_en<now()-interval '5 minutes'),
  'accesos_documentos_1h',(SELECT count(*) FROM public.delivery_documentos_accesos WHERE en>now()-interval '1 hour'),
  'repartidores_disponibles_sin_latido',(SELECT count(*) FROM public.repartidores r WHERE r.disponible AND NOT EXISTS(SELECT 1 FROM public.repartidor_eventos e
    WHERE e.repartidor=r.usuario_id AND e.tipo IN ('conexion','latido') AND e.ocurrido_en>now()-make_interval(secs=>privado.parametro_operativo('latido_gracia_segundos')::double precision))),
  'incidentes_tecnicos_abiertos',(SELECT count(*) FROM public.incidentes_tecnicos WHERE estado<>'resuelto'));
 IF (r->>'incidentes_criticos_abiertos')::int>0 THEN a:=a||'"incidente_critico"'; END IF;
 IF (r->>'incidentes_vencidos')::int>0 THEN a:=a||'"incidentes_vencidos"'; END IF;
 IF (r->>'reembolsos_instruidos_sin_confirmar_24h')::int>0 THEN a:=a||'"reembolsos_atorados"'; END IF;
 IF (r->>'notificaciones_fallidas_24h')::int>=10 THEN a:=a||'"notificaciones_fallando"'; END IF;
 IF (r->>'purgas_storage_pendientes_24h')::int>0 THEN a:=a||'"purga_atrasada"'; END IF;
 IF (r->>'ofertas_vencidas_sin_cerrar')::int>0 THEN a:=a||'"vencimiento_de_ofertas_detenido"'; END IF;
 IF (r->>'repartidores_disponibles_sin_latido')::int>0 THEN a:=a||'"presencia_desactualizada"'; END IF;
 IF (r->>'incidentes_tecnicos_abiertos')::int>0 THEN a:=a||'"incidente_tecnico_abierto"'; END IF;
 RETURN r||jsonb_build_object('alertas',a);
END $$;

ALTER TABLE public.incidentes_tecnicos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.incidentes_tecnicos FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.incidentes_tecnicos TO authenticated;
CREATE POLICY incidentes_tecnicos_leer ON public.incidentes_tecnicos FOR SELECT TO authenticated USING(public.economia_puede_supervisar());
ALTER TABLE public.incidentes_tecnicos_historial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.incidentes_tecnicos_historial FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.incidentes_tecnicos_historial TO authenticated;
CREATE POLICY incidentes_tecnicos_historial_leer ON public.incidentes_tecnicos_historial FOR SELECT TO authenticated USING(public.economia_puede_supervisar());
REVOKE ALL ON SEQUENCE public.incidentes_tecnicos_id_seq,public.incidentes_tecnicos_historial_id_seq FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION privado.limitar(text,int,int),privado.limite_insercion(),privado.salud_inmutable() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.interno_incidente_tecnico(bigint,text,text,text,text,text,timestamptz),public.admin_salud_operativa() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.interno_incidente_tecnico(bigint,text,text,text,text,text,timestamptz),public.admin_salud_operativa() TO authenticated;
-- ===== aserciones =====
CREATE TEMP TABLE _ensayo_chk ON COMMIT DROP AS SELECT jsonb_build_object('datos_previos_intactos',(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)=(SELECT datos FROM _ensayo_antes),
 'rls_tablas_nuevas',(SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid = ANY(ARRAY['public.incidentes_tecnicos','public.incidentes_tecnicos_historial','privado.limites_uso']::regclass[])),
 'triggers_limite_uso',(SELECT count(*) FROM pg_trigger WHERE tgname='limite_uso' AND NOT tgisinternal AND tgenabled='O' AND (tgtype & 1)=1 AND (tgtype & 2)=2 AND (tgtype & 4)=4 AND tgrelid = ANY(ARRAY['public.incidentes','public.reportes_conducta','public.reembolsos','public.incidentes_evidencias','public.repartidor_eventos']::regclass[])),
 'limites_configurados',(SELECT jsonb_object_agg(c.relname, replace(encode(t.tgargs,'escape'),E'\\000',' ')) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE t.tgname='limite_uso' AND NOT t.tgisinternal),
 'historial_inmutable',(SELECT count(*)=1 FROM pg_trigger WHERE tgname='historial_inmutable' AND tgrelid='public.incidentes_tecnicos_historial'::regclass AND (tgtype & 1)=0 AND (tgtype & 8)=8 AND (tgtype & 16)=16 AND (tgtype & 32)=32),
 'grants_tablas',(SELECT NOT EXISTS(SELECT 1 FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name IN ('incidentes_tecnicos','incidentes_tecnicos_historial') AND (grantee IN ('anon','service_role','PUBLIC') OR (grantee='authenticated' AND privilege_type<>'SELECT'))) AND NOT EXISTS(SELECT 1 FROM information_schema.role_table_grants WHERE table_schema='privado' AND table_name='limites_uso' AND grantee IN ('anon','authenticated','service_role','PUBLIC'))),
 'politicas_solo_lectura',(SELECT (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename IN ('incidentes_tecnicos','incidentes_tecnicos_historial') AND cmd='SELECT' AND roles='{authenticated}')=2 AND (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename IN ('incidentes_tecnicos','incidentes_tecnicos_historial'))=2),
 'ejecucion',(SELECT has_function_privilege('authenticated','public.admin_salud_operativa()','EXECUTE') AND has_function_privilege('authenticated','public.interno_incidente_tecnico(bigint,text,text,text,text,text,timestamptz)','EXECUTE') AND NOT has_function_privilege('anon','public.admin_salud_operativa()','EXECUTE') AND NOT has_function_privilege('anon','public.interno_incidente_tecnico(bigint,text,text,text,text,text,timestamptz)','EXECUTE') AND NOT has_function_privilege('service_role','public.admin_salud_operativa()','EXECUTE') AND NOT has_function_privilege('authenticated','privado.limitar(text,int,int)','EXECUTE') AND NOT has_function_privilege('authenticated','privado.limite_insercion()','EXECUTE') AND NOT has_function_privilege('anon','privado.salud_inmutable()','EXECUTE')),
 'definer_search_path',(SELECT count(*) FROM pg_proc p WHERE p.oid = ANY(ARRAY['privado.limitar(text,int,int)','privado.limite_insercion()','privado.salud_inmutable()','public.admin_salud_operativa()','public.interno_incidente_tecnico(bigint,text,text,text,text,text,timestamptz)']::regprocedure[]) AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""']),
 'tablas_vacias',(SELECT (SELECT count(*) FROM public.incidentes_tecnicos)+(SELECT count(*) FROM public.incidentes_tecnicos_historial)+(SELECT count(*) FROM privado.limites_uso)),
 'fk_historial',(SELECT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE contype='f' AND conrelid='public.incidentes_tecnicos'::regclass) AND (SELECT count(*) FROM pg_constraint WHERE contype='f' AND conrelid='public.incidentes_tecnicos_historial'::regclass)=1)) AS j;
-- ===== simulación (subbloque que se revierte solo) =====
DO $sim$ DECLARE v jsonb; BEGIN
 BEGIN
-- Sin usuario (postgres, service_role, limpieza E2E): no se cuenta.
  PERFORM privado.limitar('ensayo_limite',2,3600);
  v:=jsonb_build_object('sin_usuario_no_cuenta',(SELECT count(*)=0 FROM privado.limites_uso));
  -- Con usuario en los claims: 2 permitidas, la 3.ª se rechaza con limite_uso.
  PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-00000000e2e0","role":"authenticated"}',true);
  PERFORM privado.limitar('ensayo_limite',2,3600); PERFORM privado.limitar('ensayo_limite',2,3600);
  BEGIN PERFORM privado.limitar('ensayo_limite',2,3600); v:=v||'{"tercera_rechazada":false}';
  EXCEPTION WHEN OTHERS THEN v:=v||jsonb_build_object('tercera_rechazada',SQLERRM='limite_uso'); END;
  RAISE EXCEPTION USING MESSAGE=v::text, ERRCODE='P0099';
 EXCEPTION WHEN SQLSTATE 'P0099' THEN INSERT INTO _sim VALUES(SQLERRM::jsonb);
 END;
END $sim$;
-- ===== reversión versionada (sin BEGIN/COMMIT) =====
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.incidentes_tecnicos) THEN RAISE EXCEPTION 'Hay incidentes técnicos registrados; no se revierte'; END IF;
END $$;
DROP FUNCTION public.admin_salud_operativa();
DROP FUNCTION public.interno_incidente_tecnico(bigint,text,text,text,text,text,timestamptz);
DROP TABLE public.incidentes_tecnicos_historial;
DROP TABLE public.incidentes_tecnicos;
DROP FUNCTION privado.salud_inmutable();
DROP TRIGGER limite_uso ON public.incidentes;
DROP TRIGGER limite_uso ON public.reportes_conducta;
DROP TRIGGER limite_uso ON public.reembolsos;
DROP TRIGGER limite_uso ON public.incidentes_evidencias;
DROP TRIGGER limite_uso ON public.repartidor_eventos;
DROP FUNCTION privado.limite_insercion();
DROP FUNCTION privado.limitar(text,int,int);
DROP TABLE privado.limites_uso;
DO $$ BEGIN RAISE EXCEPTION 'ENSAYO_OK %', (SELECT j FROM _ensayo_chk)||jsonb_build_object('simulacion',(SELECT j FROM _sim),'datos_tras_reversion',(SELECT md5(string_agg(t||'='||(xpath('/row/n/text()',query_to_xml(format('SELECT count(*) AS n FROM %s',t),false,true,'')))[1]::text,',' ORDER BY t)) FROM _tablas_previas)=(SELECT datos FROM _ensayo_antes),'reversion_exacta',(SELECT md5(string_agg(x,E'\n' ORDER BY x)) FROM (
 SELECT 'fn '||p.oid::regprocedure::text||' '||md5(pg_get_functiondef(p.oid))||' '||coalesce(array_to_string(p.proacl,','),'') x FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prokind='f'
 UNION ALL SELECT 'con '||conrelid::regclass::text||'.'||conname||' '||pg_get_constraintdef(oid) FROM pg_constraint WHERE contype<>'n' AND connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public','privado'))
 UNION ALL SELECT 'rel '||c.oid::regclass::text||' '||c.relrowsecurity::text||' '||coalesce(array_to_string(c.relacl,','),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado') AND c.relkind IN ('r','v')
 UNION ALL SELECT 'trg '||tgrelid::regclass::text||'.'||tgname||' '||tgenabled::text||' '||md5(pg_get_triggerdef(oid)) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','privado','storage'))
 UNION ALL SELECT 'pol '||polrelid::regclass::text||'.'||polname||' '||polcmd::text||' '||polpermissive::text||' '||coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') FROM pg_policy
 UNION ALL SELECT 'bucket '||id||' '||public::text||' '||coalesce(file_size_limit::text,'') FROM storage.buckets
 UNION ALL SELECT 'esquema '||nspname||' '||coalesce(array_to_string(nspacl,','),'') FROM pg_namespace WHERE nspname IN ('public','privado','storage')) s)=(SELECT huella FROM _ensayo_antes)); END $$;
