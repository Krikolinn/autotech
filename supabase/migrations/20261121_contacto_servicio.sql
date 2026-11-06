-- SRV-20261121: contacto consentido, local; sin texto libre.
BEGIN;
CREATE TABLE public.contacto_servicio (
 solicitud_id bigint PRIMARY KEY REFERENCES public.solicitudes_servicio(id),
 telefono text CHECK (telefono ~ '^[0-9]{10}$'), consentimiento_version text NOT NULL,
 compartido_en timestamptz, retirado_en timestamptz,
 motivo_retiro text CHECK (motivo_retiro IN ('cliente','servicio_cerrado'))
);
CREATE TABLE public.contacto_servicio_accesos (
 id bigserial PRIMARY KEY, solicitud_id bigint NOT NULL REFERENCES public.solicitudes_servicio(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id), establecimiento_id bigint NOT NULL REFERENCES public.establecimientos_servicio(id),
 ocurrido_en timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.mensajes_servicio (
 id bigserial PRIMARY KEY, solicitud_id bigint NOT NULL REFERENCES public.solicitudes_servicio(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id), lado text NOT NULL CHECK (lado IN ('cliente','prestador')),
 codigo text NOT NULL CHECK (codigo IN ('en_camino','llegada_estimada','en_el_lugar','confirmar_punto','inconveniente','solicita_contacto','en_lugar_seguro')),
 minutos integer CHECK (minutos BETWEEN 5 AND 180), clave_idempotencia uuid NOT NULL,
 creado_en timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(solicitud_id,actor_id,clave_idempotencia),
 CHECK ((codigo='llegada_estimada' AND minutos IS NOT NULL) OR (codigo<>'llegada_estimada' AND minutos IS NULL))
);
ALTER TABLE public.contacto_servicio ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contacto_servicio_accesos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mensajes_servicio ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contacto_servicio,public.contacto_servicio_accesos,public.mensajes_servicio FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.contacto_servicio_accesos_id_seq,public.mensajes_servicio_id_seq FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.notificaciones DROP CONSTRAINT notificaciones_evento_check;
ALTER TABLE public.notificaciones ADD CONSTRAINT notificaciones_evento_check CHECK (evento IN ('pedido_nuevo','pedido_confirmado','pedido_rechazado','pedido_listo',
    'pedido_vencido','pedido_entregado','pedido_cancelado_cliente','reserva_por_vencer','auxilio_solicitud_nueva',
    'oferta_recibida','oferta_aceptada','oferta_no_elegida','servicio_en_camino','servicio_iniciado',
    'servicio_completado','servicio_cancelado','servicio_vencido','invitacion_personal','alta_comercial_cambio','servicio_mensaje'));
CREATE OR REPLACE FUNCTION privado.notificar(p_evento text,p_clave text,p_destinatario uuid,p_tipo_negocio text,
  p_negocio_id bigint,p_entidad text,p_entidad_id text,p_datos jsonb,p_canales text[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c record; v_motivo text; v_datos jsonb; v_claves text[]; v_total integer := 0; v_insertadas integer;
BEGIN
  IF p_destinatario IS NULL THEN RETURN 0; END IF;
  -- Lista por evento: jamás se copia una fila de negocio completa ni un JSON del navegador.
  v_claves := CASE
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
-- Todas las operaciones toman primero la solicitud: cierre, consentimiento y envío se serializan.
CREATE FUNCTION privado.contacto_autorizar(p_id bigint,p_lado text)
RETURNS public.solicitudes_servicio LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.solicitudes_servicio;
BEGIN
 SELECT * INTO s FROM public.solicitudes_servicio WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR s.estado NOT IN ('aceptada','en_camino','en_servicio') OR auth.uid() IS NULL OR
 NOT coalesce(CASE p_lado WHEN 'cliente' THEN s.cliente_id=auth.uid()
 WHEN 'prestador' THEN privado.notificacion_personal(auth.uid(),'establecimiento',s.establecimiento_id)
 ELSE s.cliente_id=auth.uid() OR privado.notificacion_personal(auth.uid(),'establecimiento',s.establecimiento_id) END,false) THEN
 RAISE EXCEPTION 'Servicio no disponible' USING ERRCODE='42501'; END IF;
 RETURN s;
END;
$$;
CREATE FUNCTION privado.contacto_mensajes(p_id bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(m)-'actor_id'-'clave_idempotencia' ORDER BY m.id DESC),'[]')
 FROM (SELECT * FROM public.mensajes_servicio WHERE solicitud_id=p_id ORDER BY id DESC LIMIT 20) m;
$$;
-- Teléfono privado solo en DEMO controlado (solicitud y establecimiento DEMO) hasta contar con aviso de
-- privacidad revisado; habilitarlo en operaciones reales requiere una migración nueva.
CREATE FUNCTION privado.contacto_privado_permitido(s public.solicitudes_servicio)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT s.es_demo AND coalesce((SELECT e.es_demo FROM public.establecimientos_servicio e WHERE e.id=s.establecimiento_id),false);
$$;
CREATE FUNCTION public.cliente_contacto_servicio(p_solicitud_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.solicitudes_servicio; r jsonb;
BEGIN
 s:=privado.contacto_autorizar(p_solicitud_id,'cliente');
 SELECT jsonb_build_object('nombre_comercial',e.nombre,'telefono',CASE WHEN e.telefono ~ '^[0-9]{10}$' THEN e.telefono END,
 'telefono_verificado',e.verificado,'puede_compartir',privado.contacto_privado_permitido(s),'compartido',c.telefono IS NOT NULL,'ultimos_dos',right(c.telefono,2),
 'mensajes',privado.contacto_mensajes(s.id)) INTO r FROM public.establecimientos_servicio e
 LEFT JOIN public.contacto_servicio c ON c.solicitud_id=s.id WHERE e.id=s.establecimiento_id;
 RETURN r;
END;
$$;
CREATE FUNCTION public.cliente_compartir_telefono(p_solicitud_id bigint,p_telefono text,p_consentimiento boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.solicitudes_servicio; t text;
BEGIN
 s:=privado.contacto_autorizar(p_solicitud_id,'cliente');
 IF NOT privado.contacto_privado_permitido(s) THEN RAISE EXCEPTION 'contacto_privado_no_disponible' USING ERRCODE='22023'; END IF;
 IF p_consentimiento IS DISTINCT FROM true THEN RAISE EXCEPTION 'consentimiento_requerido' USING ERRCODE='22023'; END IF;
 t:=regexp_replace(p_telefono,'[[:space:]-]','','g');
 IF t IS NULL OR t !~ '^[0-9]{10}$' THEN RAISE EXCEPTION 'telefono_invalido' USING ERRCODE='22023'; END IF;
 INSERT INTO public.contacto_servicio(solicitud_id,telefono,consentimiento_version,compartido_en)
 VALUES(s.id,t,'2026-11-v1',clock_timestamp()) ON CONFLICT(solicitud_id) DO UPDATE SET
 telefono=EXCLUDED.telefono,consentimiento_version=EXCLUDED.consentimiento_version,compartido_en=EXCLUDED.compartido_en,retirado_en=NULL,motivo_retiro=NULL;
 RETURN public.cliente_contacto_servicio(s.id);
END;
$$;
CREATE FUNCTION public.cliente_retirar_telefono(p_solicitud_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.solicitudes_servicio;
BEGIN
 s:=privado.contacto_autorizar(p_solicitud_id,'cliente');
 UPDATE public.contacto_servicio SET telefono=NULL,retirado_en=coalesce(retirado_en,clock_timestamp()),motivo_retiro='cliente' WHERE solicitud_id=s.id;
 RETURN public.cliente_contacto_servicio(s.id);
END;
$$;
CREATE FUNCTION public.proveedor_contacto_servicio(p_solicitud_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.solicitudes_servicio; t text;
BEGIN
 s:=privado.contacto_autorizar(p_solicitud_id,'prestador');
 SELECT telefono INTO t FROM public.contacto_servicio WHERE solicitud_id=s.id AND privado.contacto_privado_permitido(s);
 IF t IS NOT NULL THEN INSERT INTO public.contacto_servicio_accesos(solicitud_id,actor_id,establecimiento_id) VALUES(s.id,auth.uid(),s.establecimiento_id); END IF;
 RETURN jsonb_build_object('telefono',t,'compartido',t IS NOT NULL,'mensajes',privado.contacto_mensajes(s.id));
END;
$$;
CREATE FUNCTION public.servicio_enviar_mensaje(p_solicitud_id bigint,p_codigo text,p_minutos integer,p_clave uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.solicitudes_servicio; m public.mensajes_servicio; l text; d jsonb;
BEGIN
 s:=privado.contacto_autorizar(p_solicitud_id,NULL);
 l:=CASE WHEN s.cliente_id=auth.uid() THEN 'cliente' ELSE 'prestador' END;
 SELECT * INTO m FROM public.mensajes_servicio WHERE solicitud_id=s.id AND actor_id=auth.uid() AND clave_idempotencia=p_clave;
 IF FOUND THEN RETURN to_jsonb(m)-'actor_id'-'clave_idempotencia'; END IF;
 IF p_clave IS NULL OR p_codigo IS NULL OR NOT (p_codigo=ANY(CASE l WHEN 'cliente' THEN
 ARRAY['solicita_contacto','confirmar_punto','inconveniente','en_lugar_seguro'] ELSE
 ARRAY['en_camino','llegada_estimada','en_el_lugar','confirmar_punto','inconveniente'] END)) OR
 (p_codigo='llegada_estimada' AND (p_minutos IS NULL OR p_minutos NOT BETWEEN 5 AND 180)) OR
 (p_codigo<>'llegada_estimada' AND p_minutos IS NOT NULL) THEN RAISE EXCEPTION 'mensaje_invalido' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.mensajes_servicio WHERE solicitud_id=s.id AND
 ((actor_id=auth.uid() AND creado_en>clock_timestamp()-interval '20 seconds') OR
 (lado=l AND codigo=p_codigo AND creado_en>clock_timestamp()-interval '2 minutes'))) OR
 (SELECT count(*) FROM public.mensajes_servicio WHERE solicitud_id=s.id)>=30 THEN
 RAISE EXCEPTION 'limite_mensajes' USING ERRCODE='22023'; END IF;
 INSERT INTO public.mensajes_servicio(solicitud_id,actor_id,lado,codigo,minutos,clave_idempotencia)
 VALUES(s.id,auth.uid(),l,p_codigo,p_minutos,p_clave) ON CONFLICT DO NOTHING RETURNING * INTO m;
 IF NOT FOUND THEN SELECT * INTO m FROM public.mensajes_servicio WHERE solicitud_id=s.id AND actor_id=auth.uid() AND clave_idempotencia=p_clave;
 RETURN to_jsonb(m)-'actor_id'-'clave_idempotencia'; END IF;
 d:=jsonb_build_object('solicitud',s.id,'codigo',m.codigo,'minutos',m.minutos);
 IF l='prestador' THEN PERFORM privado.notificar('servicio_mensaje','msg:'||m.id,s.cliente_id,NULL,NULL,'solicitud_servicio',s.id::text,d,ARRAY['app']);
 ELSE PERFORM privado.notificar_negocio('servicio_mensaje','msg:'||m.id,'establecimiento',s.establecimiento_id,'solicitud_servicio',s.id::text,d,ARRAY['app']); END IF;
 RETURN to_jsonb(m)-'actor_id'-'clave_idempotencia';
END;
$$;
CREATE FUNCTION privado.contacto_cerrar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.estado IN ('aceptada','en_camino','en_servicio') AND NEW.estado NOT IN ('aceptada','en_camino','en_servicio') THEN
 UPDATE public.contacto_servicio SET telefono=NULL,retirado_en=now(),motivo_retiro='servicio_cerrado' WHERE solicitud_id=NEW.id;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER contacto_cerrar AFTER UPDATE OF estado ON public.solicitudes_servicio FOR EACH ROW EXECUTE FUNCTION privado.contacto_cerrar();
REVOKE ALL ON FUNCTION privado.contacto_privado_permitido(public.solicitudes_servicio),privado.contacto_autorizar(bigint,text),privado.contacto_mensajes(bigint),privado.contacto_cerrar() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.cliente_contacto_servicio(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cliente_contacto_servicio(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.cliente_compartir_telefono(bigint,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cliente_compartir_telefono(bigint,text,boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.cliente_retirar_telefono(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.cliente_retirar_telefono(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.proveedor_contacto_servicio(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.proveedor_contacto_servicio(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.servicio_enviar_mensaje(bigint,text,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.servicio_enviar_mensaje(bigint,text,integer,uuid) TO authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
