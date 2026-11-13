-- Fase 6: observabilidad operativa, registro de incidentes técnicos y límites de uso contra abuso.
-- 1. admin_salud_operativa(): conteos y alertas para supervisores (sin datos personales). Los umbrales son técnicos
--    y se documentan en docs/RUNBOOKS.md; no son SLO garantizados.
-- 2. incidentes_tecnicos: bitácora de caídas o degradaciones con historial solo de inserción.
-- 3. Límites por usuario y acción, aplicados con triggers BEFORE INSERT a las tablas de entrada de usuarios
--    (incidentes, reportes de conducta, reembolsos, evidencias y actividad del repartidor). Las inserciones del sistema
--    (sin auth.uid()) no se limitan. No reemplaza ninguna RPC existente.
BEGIN;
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
COMMIT;
