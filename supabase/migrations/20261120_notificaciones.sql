-- NOTIF-2: outbox transaccional. No instala extensiones ni modifica planificadores.
BEGIN;

CREATE TABLE public.notificaciones_canales (
  canal text PRIMARY KEY CHECK (canal IN ('app','correo','push')),
  activo boolean NOT NULL, proveedor text CHECK (length(proveedor) <= 60),
  -- Un aviso más antiguo ya no se envía al activar el canal; el tope diario protege la cuota del proveedor.
  antiguedad_max_minutos integer NOT NULL DEFAULT 360 CHECK (antiguedad_max_minutos BETWEEN 1 AND 10080),
  limite_diario integer NOT NULL DEFAULT 90 CHECK (limite_diario BETWEEN 1 AND 100000)
);
INSERT INTO public.notificaciones_canales(canal,activo,proveedor) VALUES ('app',true,NULL),('correo',false,NULL),('push',false,NULL);
CREATE TABLE public.notificaciones (
  id bigserial PRIMARY KEY,
  evento text NOT NULL CHECK (evento IN ('pedido_nuevo','pedido_confirmado','pedido_rechazado','pedido_listo',
    'pedido_vencido','pedido_entregado','pedido_cancelado_cliente','reserva_por_vencer','auxilio_solicitud_nueva',
    'oferta_recibida','oferta_aceptada','oferta_no_elegida','servicio_en_camino','servicio_iniciado',
    'servicio_completado','servicio_cancelado','servicio_vencido','invitacion_personal','alta_comercial_cambio')),
  clave_idempotencia text NOT NULL,
  destinatario_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  canal text NOT NULL CHECK (canal IN ('app','correo','push')) REFERENCES public.notificaciones_canales(canal),
  tipo_negocio text CHECK (tipo_negocio IN ('refaccionaria','establecimiento')), negocio_id bigint,
  entidad text NOT NULL CHECK (entidad IN ('sub_orden','solicitud_servicio','oferta_servicio','invitacion','alta_comercial')),
  -- Texto admite tanto bigint de pedidos/SRV como UUID de invitaciones, sin copiar tokens.
  entidad_id text NOT NULL, datos jsonb NOT NULL CHECK (jsonb_typeof(datos)='object'),
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN
    ('pendiente','enviando','aceptada_proveedor','entregada','fallida','descartada','leida')),
  intentos integer NOT NULL DEFAULT 0 CHECK (intentos >= 0),
  max_intentos integer NOT NULL DEFAULT 5 CHECK (max_intentos BETWEEN 1 AND 20),
  proximo_intento_en timestamptz NOT NULL DEFAULT clock_timestamp(), bloqueada_hasta timestamptz,
  -- Identifica cada lease; el despachador debe devolverlo para rechazar resultados de un worker antiguo.
  reclamo_id uuid,
  proveedor text, id_mensaje_proveedor text UNIQUE, motivo_descarte text,
  creada_en timestamptz NOT NULL DEFAULT clock_timestamp(), enviada_en timestamptz,
  entregada_en timestamptz, leida_en timestamptz,
  CHECK ((tipo_negocio IS NULL) = (negocio_id IS NULL)),
  UNIQUE (clave_idempotencia,destinatario_id,canal)
);
CREATE INDEX notificaciones_reclamo_idx ON public.notificaciones(canal,estado,proximo_intento_en,id);
CREATE INDEX notificaciones_lease_idx ON public.notificaciones(canal,bloqueada_hasta,id) WHERE estado='enviando';
CREATE INDEX notificaciones_usuario_idx ON public.notificaciones(destinatario_id,creada_en DESC,id DESC) WHERE canal='app';
CREATE TABLE public.notificaciones_intentos (
  id bigserial PRIMARY KEY, notificacion_id bigint NOT NULL REFERENCES public.notificaciones(id) ON DELETE CASCADE,
  intento integer NOT NULL CHECK (intento > 0),
  resultado text NOT NULL CHECK (resultado IN ('aceptada','temporal','permanente')),
  codigo_error text CHECK (length(codigo_error)<=60), detalle text CHECK (length(detalle)<=200),
  id_mensaje_proveedor text, ocurrido_en timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(notificacion_id,intento)
);
CREATE TABLE public.notificaciones_eventos_proveedor (
  id_evento_proveedor text PRIMARY KEY CHECK (length(id_evento_proveedor) BETWEEN 1 AND 200),
  tipo text NOT NULL CHECK (tipo IN ('delivered','bounced','complained','delivery_delayed')),
  notificacion_id bigint NOT NULL REFERENCES public.notificaciones(id) ON DELETE CASCADE,
  recibido_en timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.notificaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificaciones_intentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificaciones_eventos_proveedor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificaciones_canales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notificaciones,public.notificaciones_intentos,public.notificaciones_eventos_proveedor,
  public.notificaciones_canales FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.notificaciones_id_seq,public.notificaciones_intentos_id_seq
  FROM PUBLIC,anon,authenticated,service_role;

-- Saneamiento conservador antes de truncar: los textos de negocio también son entrada libre.
CREATE FUNCTION privado.notificacion_texto(p_texto text,p_limite integer)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE v text := p_texto;
BEGIN
  v := regexp_replace(v,'\S+@\S+','[omitido]','g');
  v := regexp_replace(v,'(token|hash|rfc|clabe|tel[eé]fono|latitud|longitud|coordenadas)[[:space:]:=]+[^,;[:space:]]+',
    '[omitido]','gi');
  v := regexp_replace(v,'[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-f0-9]{16,}|[a-z0-9_+/=-]{24,}',
    '[omitido]','gi');
  v := regexp_replace(v,'[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}','[omitido]','gi');
  v := regexp_replace(v,'[+-]?[0-9]{1,3}\.[0-9]+|[+]?[0-9]([[:space:]().-]*[0-9]){6,}',
    '[omitido]','g');
  RETURN left(regexp_replace(v,'[[:cntrl:]]',' ','g'),p_limite);
END;
$$;

CREATE FUNCTION privado.notificacion_personal(p_usuario uuid,p_tipo text,p_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE p_tipo
    WHEN 'refaccionaria' THEN EXISTS (SELECT 1 FROM public.personal_refaccionaria m JOIN public.profiles p ON p.id=m.usuario_id
      WHERE m.usuario_id=p_usuario AND m.refaccionaria_id=p_id AND m.activo AND p.rol IN ('empleado','admin_refaccionaria','superadmin'))
    WHEN 'establecimiento' THEN EXISTS (SELECT 1 FROM public.personal_establecimiento m JOIN public.profiles p ON p.id=m.usuario_id
      WHERE m.usuario_id=p_usuario AND m.establecimiento_id=p_id AND m.activo AND p.rol IN ('empleado','admin_refaccionaria','superadmin'))
    ELSE false END;
$$;

CREATE FUNCTION privado.notificar(p_evento text,p_clave text,p_destinatario uuid,p_tipo_negocio text,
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
CREATE FUNCTION privado.notificar_negocio(p_evento text,p_clave text,p_tipo text,p_id bigint,
  p_entidad text,p_entidad_id text,p_datos jsonb,p_canales text[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid; v_total integer := 0;
BEGIN
  FOR u IN SELECT usuario_id FROM public.personal_refaccionaria
      WHERE p_tipo='refaccionaria' AND refaccionaria_id=p_id AND activo
    UNION SELECT usuario_id FROM public.personal_establecimiento
      WHERE p_tipo='establecimiento' AND establecimiento_id=p_id AND activo
    ORDER BY usuario_id
  LOOP
    IF NOT privado.notificacion_personal(u,p_tipo,p_id) THEN CONTINUE; END IF;
    v_total := v_total+privado.notificar(p_evento,p_clave,u,p_tipo,p_id,p_entidad,p_entidad_id,p_datos,p_canales);
  END LOOP;
  RETURN v_total;
END;
$$;

CREATE FUNCTION privado.notificaciones_suborden()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.sub_ordenes_envio; v_evento text; v_datos jsonb; v_motivo text; v_cliente uuid;
BEGIN
  -- Aislado: si el aviso falla se omite (con advertencia sin datos) y la operación comercial continúa.
  BEGIN
    IF NEW.tipo_suborden<>'refacciones' THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' AND NEW.estado IS NOT DISTINCT FROM OLD.estado THEN RETURN NEW; END IF;
    v_evento := CASE WHEN TG_OP='INSERT' AND NEW.estado='Pendiente' THEN 'pedido_nuevo'
      WHEN TG_OP='UPDATE' THEN CASE NEW.estado WHEN 'Confirmada' THEN 'pedido_confirmado'
        WHEN 'Rechazada' THEN 'pedido_rechazado' WHEN 'Lista para recoger' THEN 'pedido_listo'
        WHEN 'En ruta' THEN 'pedido_listo' WHEN 'Expirada' THEN 'pedido_vencido'
        WHEN 'Entregada' THEN 'pedido_entregado' WHEN 'Cancelada' THEN 'pedido_cancelado_cliente' END END;
    IF v_evento IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO s FROM public.sub_ordenes_envio WHERE id=NEW.id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    SELECT user_id INTO v_cliente FROM public.pedidos WHERE id=s.pedido_id;
    SELECT motivo INTO v_motivo FROM public.historial_estados_suborden
      WHERE sub_orden_id=s.id AND estado_nuevo=NEW.estado ORDER BY id DESC LIMIT 1;
    v_datos := jsonb_build_object('pedido',s.pedido_id,'parte',s.id,
      -- El checkout vigente grava productos + envío al 16%; no usar la tarifa configurable
      -- del ledger (puede cambiar después de la compra).
      'total_con_iva',(SELECT round((coalesce(sum(i.subtotal),0)+s.costo_envio)*1.16,2)
        FROM public.pedido_items i WHERE i.sub_orden_id=s.id),
      'responder_antes',s.expira_en,'modalidad',CASE
        WHEN s.modalidad_entrega='recoger_tienda' THEN 'Recoger en tienda'
        WHEN s.modalidad_entrega='auxilio_vial_express' THEN 'Auxilio vial exprés'
        WHEN s.destino_tipo='taller' THEN 'Entrega en taller' ELSE 'Entrega a domicilio' END);
    IF v_evento='pedido_rechazado' THEN
      v_datos := v_datos || jsonb_build_object('motivo',coalesce(v_motivo,NEW.motivo_cierre)); END IF;
    IF v_evento IN ('pedido_nuevo','pedido_cancelado_cliente') THEN
      PERFORM privado.notificar_negocio(v_evento,'sub:'||s.id||':'||v_evento,'refaccionaria',s.refaccionaria_id,
        'sub_orden',s.id::text,v_datos,CASE WHEN v_evento='pedido_nuevo' THEN ARRAY['app','correo'] ELSE ARRAY['app'] END);
    ELSE
      PERFORM privado.notificar(v_evento,'sub:'||s.id||':'||v_evento,v_cliente,NULL,NULL,'sub_orden',s.id::text,
        v_datos,CASE WHEN v_evento IN ('pedido_rechazado','pedido_listo') THEN ARRAY['app','correo'] ELSE ARRAY['app'] END);
    END IF;
    RETURN NEW;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notificacion_omitida: % (%)', TG_TABLE_NAME, SQLSTATE;
  END;
  RETURN NEW;
END;
$$;
-- El checkout escribe partidas y expira_en DESPUÉS del INSERT de suborden.
CREATE CONSTRAINT TRIGGER notificaciones_suborden AFTER INSERT OR UPDATE ON public.sub_ordenes_envio
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION privado.notificaciones_suborden();

CREATE FUNCTION privado.notificaciones_solicitud()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e record; v_evento text; v_datos jsonb; v_canales text[]; v_actor_prestador boolean;
BEGIN
  -- Aislado: si el aviso falla se omite (con advertencia sin datos) y la operación comercial continúa.
  BEGIN
    IF TG_OP='INSERT' THEN
      IF NEW.estado NOT IN ('abierta','con_ofertas') THEN RETURN NEW; END IF;
      FOR e IN SELECT co.establecimiento_id,co.centro_lat,co.centro_lng FROM public.cobertura_proveedor co
        WHERE privado.proveedor_elegible_punto(co.establecimiento_id,NEW.categoria,NEW.latitud,NEW.longitud,NEW.es_demo,false)
      LOOP
        v_datos := jsonb_build_object('categoria',(SELECT nombre FROM public.categorias_servicio WHERE clave=NEW.categoria),
          'distancia_aprox_km',round(privado.distancia_km(e.centro_lat,e.centro_lng,NEW.latitud,NEW.longitud)::numeric),
          'vence_en',NEW.expira_en);
        PERFORM privado.notificar_negocio('auxilio_solicitud_nueva','sol:'||NEW.id||':nueva','establecimiento',
          e.establecimiento_id,'solicitud_servicio',NEW.id::text,v_datos,ARRAY['app','correo']);
      END LOOP;
      RETURN NEW;
    END IF;
    IF NEW.estado IS NOT DISTINCT FROM OLD.estado THEN RETURN NEW; END IF;
    v_evento := CASE NEW.estado WHEN 'en_camino' THEN 'servicio_en_camino' WHEN 'en_servicio' THEN 'servicio_iniciado'
      WHEN 'completada' THEN 'servicio_completado' WHEN 'cancelada_cliente' THEN 'servicio_cancelado'
      WHEN 'cancelada_proveedor' THEN 'servicio_cancelado' WHEN 'vencida' THEN 'servicio_vencido' END;
    IF v_evento IS NULL THEN RETURN NEW; END IF;
    v_datos := jsonb_build_object('solicitud',NEW.id,'estado',CASE NEW.estado
      WHEN 'en_camino' THEN 'En camino' WHEN 'en_servicio' THEN 'Servicio iniciado' WHEN 'completada' THEN 'Completado'
      WHEN 'vencida' THEN 'Vencido' ELSE 'Cancelado' END);
    v_canales := CASE WHEN v_evento='servicio_cancelado' THEN ARRAY['app','correo'] ELSE ARRAY['app'] END;
    v_actor_prestador := privado.notificacion_personal(auth.uid(),'establecimiento',NEW.establecimiento_id);
    IF auth.uid() IS DISTINCT FROM NEW.cliente_id THEN
      PERFORM privado.notificar(v_evento,'sol:'||NEW.id||':'||NEW.estado,NEW.cliente_id,NULL,NULL,
        'solicitud_servicio',NEW.id::text,v_datos,v_canales);
    END IF;
    IF NOT v_actor_prestador THEN
      -- Antes de la asignación, los prestadores participantes también reciben cancelación/vencimiento.
      FOR e IN SELECT NEW.establecimiento_id AS id WHERE NEW.establecimiento_id IS NOT NULL
        UNION SELECT establecimiento_id FROM public.ofertas_servicio
          WHERE solicitud_id=NEW.id AND NEW.establecimiento_id IS NULL
      LOOP
        PERFORM privado.notificar_negocio(v_evento,'sol:'||NEW.id||':'||NEW.estado,'establecimiento',e.id,
          'solicitud_servicio',NEW.id::text,v_datos,v_canales);
      END LOOP;
    END IF;
    RETURN NEW;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notificacion_omitida: % (%)', TG_TABLE_NAME, SQLSTATE;
  END;
  RETURN NEW;
END;
$$;
CREATE TRIGGER notificaciones_solicitud AFTER INSERT OR UPDATE ON public.solicitudes_servicio
  FOR EACH ROW EXECUTE FUNCTION privado.notificaciones_solicitud();

CREATE FUNCTION privado.notificaciones_oferta()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_evento text; v_cliente uuid; v_datos jsonb;
BEGIN
  -- Aislado: si el aviso falla se omite (con advertencia sin datos) y la operación comercial continúa.
  BEGIN
    IF TG_OP='UPDATE' AND NEW.estado IS NOT DISTINCT FROM OLD.estado THEN RETURN NEW; END IF;
    v_evento := CASE WHEN TG_OP='INSERT' AND NEW.estado='enviada' THEN 'oferta_recibida'
      WHEN TG_OP='UPDATE' THEN CASE NEW.estado WHEN 'aceptada' THEN 'oferta_aceptada'
        WHEN 'rechazada' THEN 'oferta_no_elegida' WHEN 'descartada' THEN 'oferta_no_elegida' END END;
    IF v_evento IS NULL THEN RETURN NEW; END IF;
    v_datos := jsonb_build_object('solicitud',NEW.solicitud_id,'oferta',NEW.id);
    IF v_evento='oferta_recibida' THEN
      SELECT cliente_id INTO v_cliente FROM public.solicitudes_servicio WHERE id=NEW.solicitud_id;
      PERFORM privado.notificar(v_evento,'oferta:'||NEW.id||':'||v_evento,v_cliente,NULL,NULL,
        'oferta_servicio',NEW.id::text,v_datos,ARRAY['app','correo']);
    ELSE
      PERFORM privado.notificar_negocio(v_evento,'oferta:'||NEW.id||':'||v_evento,'establecimiento',NEW.establecimiento_id,
        'oferta_servicio',NEW.id::text,v_datos,CASE WHEN v_evento='oferta_aceptada' THEN ARRAY['app','correo'] ELSE ARRAY['app'] END);
    END IF;
    RETURN NEW;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notificacion_omitida: % (%)', TG_TABLE_NAME, SQLSTATE;
  END;
  RETURN NEW;
END;
$$;
CREATE TRIGGER notificaciones_oferta AFTER INSERT OR UPDATE ON public.ofertas_servicio
  FOR EACH ROW EXECUTE FUNCTION privado.notificaciones_oferta();

CREATE FUNCTION privado.notificaciones_invitacion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u record; v_nombre text; v_datos jsonb;
BEGIN
  -- Aislado: si el aviso falla se omite (con advertencia sin datos) y la operación comercial continúa.
  BEGIN
    IF NEW.tipo='refaccionaria' THEN SELECT nombre_comercial INTO v_nombre FROM public.refaccionarias WHERE id=NEW.negocio_id;
    ELSE SELECT nombre INTO v_nombre FROM public.establecimientos_servicio WHERE id=NEW.negocio_id; END IF;
    v_datos := jsonb_build_object('negocio',v_nombre,'rol',NEW.rol_negocio,'expira_en',NEW.expira_en);
    -- Sin usuario no se almacena un destinatario anónimo ni una copia del correo.
    FOR u IN SELECT id,email_confirmed_at FROM auth.users WHERE lower(btrim(email))=NEW.correo LOOP
      PERFORM privado.notificar('invitacion_personal','inv:'||NEW.id,u.id,NEW.tipo,NEW.negocio_id,'invitacion',
        NEW.id::text,v_datos,CASE WHEN u.email_confirmed_at IS NOT NULL THEN ARRAY['app','correo'] ELSE ARRAY['correo'] END);
    END LOOP;
    RETURN NEW;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notificacion_omitida: % (%)', TG_TABLE_NAME, SQLSTATE;
  END;
  RETURN NEW;
END;
$$;
CREATE TRIGGER notificaciones_invitacion AFTER INSERT ON public.invitaciones_negocio
  FOR EACH ROW EXECUTE FUNCTION privado.notificaciones_invitacion();

CREATE FUNCTION privado.notificaciones_alta()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  -- Aislado: si el aviso falla se omite (con advertencia sin datos) y la operación comercial continúa.
  BEGIN
    IF NEW.estado IS DISTINCT FROM OLD.estado THEN
      -- actualizada_en distingue ciclos de suspensión/reactivación de una misma alta.
      PERFORM privado.notificar('alta_comercial_cambio','alta:'||NEW.id||':'||NEW.estado||':'||extract(epoch FROM NEW.actualizada_en),
        NEW.solicitante_id,NULL,NULL,'alta_comercial',NEW.id::text,
        jsonb_build_object('nombre_comercial',NEW.nombre_comercial,'estado',CASE NEW.estado
          WHEN 'borrador' THEN 'Borrador' WHEN 'enviada' THEN 'Enviada' WHEN 'en_revision' THEN 'En revisión'
          WHEN 'aprobada' THEN 'Aprobada' WHEN 'rechazada' THEN 'Rechazada' WHEN 'suspendida' THEN 'Suspendida'
          WHEN 'revocada' THEN 'Revocada' END,'motivo',NEW.motivo_resolucion),ARRAY['app','correo']);
    END IF;
    RETURN NEW;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notificacion_omitida: % (%)', TG_TABLE_NAME, SQLSTATE;
  END;
  RETURN NEW;
END;
$$;
CREATE TRIGGER notificaciones_alta AFTER UPDATE ON public.solicitudes_alta_comercial
  FOR EACH ROW EXECUTE FUNCTION privado.notificaciones_alta();

CREATE FUNCTION public.notificaciones_generar_recordatorios()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s record; v_clave text; v_datos jsonb; v_total integer := 0;
BEGIN
  FOR s IN SELECT so.*,p.user_id FROM public.sub_ordenes_envio so JOIN public.pedidos p ON p.id=so.pedido_id
    WHERE so.tipo_suborden='refacciones' AND so.expira_en>clock_timestamp() AND
      ((so.estado='Pendiente' AND so.expira_en<=clock_timestamp()+interval '15 minutes')
       OR (so.estado IN ('Confirmada','Lista para recoger','En ruta') AND so.expira_en<=clock_timestamp()+interval '60 minutes'))
  LOOP
    v_clave := 'reserva:'||s.id||':'||CASE WHEN s.estado='Pendiente' THEN 'negocio' ELSE 'cliente' END||':'||extract(epoch FROM s.expira_en);
    v_datos := jsonb_build_object('pedido',s.pedido_id,'parte',s.id,'tipo',
      CASE WHEN s.estado='Pendiente' THEN 'respuesta_negocio' ELSE 'retiro_cliente' END,'expira_en',s.expira_en);
    IF s.estado='Pendiente' THEN
      v_total := v_total+privado.notificar_negocio('reserva_por_vencer',v_clave,'refaccionaria',s.refaccionaria_id,
        'sub_orden',s.id::text,v_datos,ARRAY['app','correo']);
    ELSE
      v_total := v_total+privado.notificar('reserva_por_vencer',v_clave,s.user_id,NULL,NULL,'sub_orden',s.id::text,v_datos,ARRAY['app']);
    END IF;
  END LOOP;
  RETURN v_total;
END;
$$;

-- Permisos de destinatario, separados de vigencia para conservar la historia visible de la app.
CREATE FUNCTION privado.notificacion_destinatario_vigente(n public.notificaciones)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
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
CREATE FUNCTION privado.notificacion_entidad_vigente(n public.notificaciones)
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

CREATE FUNCTION public.admin_configurar_canal_notificacion(p_canal text,p_activo boolean,p_proveedor text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_anterior jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
  IF p_canal IS NULL OR p_canal NOT IN ('app','correo','push') OR p_activo IS NULL
    OR length(p_proveedor)>60 OR p_proveedor IS DISTINCT FROM privado.notificacion_texto(p_proveedor,60) THEN
    RAISE EXCEPTION 'Configuración inválida' USING ERRCODE='22023'; END IF;
  SELECT to_jsonb(c) INTO v_anterior FROM public.notificaciones_canales c WHERE canal=p_canal FOR UPDATE;
  UPDATE public.notificaciones_canales SET activo=p_activo,proveedor=p_proveedor WHERE canal=p_canal;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle)
    VALUES(auth.uid(),'configurar_canal_notificacion',jsonb_build_object('anterior',v_anterior,
      'canal',p_canal,'activo',p_activo,'proveedor',p_proveedor));
END;
$$;

CREATE FUNCTION public.admin_configurar_limites_notificacion(p_canal text,p_antiguedad_max_minutos integer,p_limite_diario integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_anterior jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
  IF p_canal IS NULL OR p_canal NOT IN ('correo','push') OR p_antiguedad_max_minutos IS NULL OR p_limite_diario IS NULL
    OR p_antiguedad_max_minutos NOT BETWEEN 1 AND 10080 OR p_limite_diario NOT BETWEEN 1 AND 100000 THEN
    RAISE EXCEPTION 'Límites inválidos' USING ERRCODE='22023'; END IF;
  SELECT to_jsonb(c) INTO v_anterior FROM public.notificaciones_canales c WHERE canal=p_canal FOR UPDATE;
  UPDATE public.notificaciones_canales SET antiguedad_max_minutos=p_antiguedad_max_minutos,limite_diario=p_limite_diario WHERE canal=p_canal;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle)
    VALUES(auth.uid(),'configurar_limites_notificacion',jsonb_build_object('anterior',v_anterior,'canal',p_canal,
      'antiguedad_max_minutos',p_antiguedad_max_minutos,'limite_diario',p_limite_diario));
END;
$$;

-- Supervisión: solo conteos agregados, nunca contenido ni destinatarios.
CREATE FUNCTION public.admin_resumen_notificaciones()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object(
    'canales',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.canal),'[]') FROM public.notificaciones_canales c),
    'por_estado',(SELECT coalesce(jsonb_agg(jsonb_build_object('canal',canal,'evento',evento,'estado',estado,
      'motivo',motivo_descarte,'total',total) ORDER BY canal,evento,estado),'[]')
      FROM (SELECT canal,evento,estado,motivo_descarte,count(*) total FROM public.notificaciones
        GROUP BY canal,evento,estado,motivo_descarte) x),
    'intentos_24h',(SELECT count(*) FROM public.notificaciones_intentos WHERE ocurrido_en>clock_timestamp()-interval '24 hours'));
END;
$$;

CREATE FUNCTION public.notificaciones_reclamar(p_canal text,p_limite integer,p_lease_segundos integer)
RETURNS TABLE(id bigint,evento text,datos jsonb,clave_idempotencia text,correo text,reclamo_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n public.notificaciones; c public.notificaciones_canales; v_motivo text; v_correo text; v_confirmado timestamptz; v_restante bigint;
BEGIN
  IF p_canal IS NULL OR p_canal NOT IN ('correo','push') OR p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 500
    OR p_lease_segundos IS NULL OR p_lease_segundos NOT BETWEEN 1 AND 3600 THEN
    RAISE EXCEPTION 'Reclamo inválido' USING ERRCODE='22023'; END IF;
  SELECT * INTO c FROM public.notificaciones_canales WHERE canal=p_canal FOR UPDATE;
  -- Avisos que superaron la antigüedad máxima: se descartan (quedan auditados), nunca se envían tarde.
  UPDATE public.notificaciones t SET estado='descartada',motivo_descarte='antigua',bloqueada_hasta=NULL,reclamo_id=NULL
    WHERE t.canal=p_canal AND t.estado IN ('pendiente','enviando')
      AND (t.estado='pendiente' OR t.bloqueada_hasta<=clock_timestamp())
      AND t.creada_en<clock_timestamp()-make_interval(mins=>c.antiguedad_max_minutos);
  -- Tope diario: cuenta los envíos aceptados del canal en las últimas 24 h.
  v_restante := c.limite_diario-(SELECT count(*) FROM public.notificaciones_intentos i JOIN public.notificaciones t2 ON t2.id=i.notificacion_id
    WHERE t2.canal=p_canal AND i.resultado='aceptada' AND i.ocurrido_en>clock_timestamp()-interval '24 hours');
  IF NOT c.activo OR v_restante<=0 THEN RETURN; END IF;
  p_limite := least(p_limite,v_restante);
  FOR n IN SELECT t.* FROM public.notificaciones t WHERE t.canal=p_canal AND
      ((t.estado='pendiente' AND t.proximo_intento_en<=clock_timestamp()) OR
       (t.estado='enviando' AND t.bloqueada_hasta<=clock_timestamp()))
    ORDER BY t.proximo_intento_en,t.id LIMIT p_limite FOR UPDATE OF t SKIP LOCKED
  LOOP
    v_motivo := NULL;
    SELECT u.email,u.email_confirmed_at INTO v_correo,v_confirmado FROM auth.users u WHERE u.id=n.destinatario_id;
    IF NOT privado.notificacion_entidad_vigente(n) THEN v_motivo := 'entidad_no_vigente';
    ELSIF NOT c.activo THEN v_motivo := 'canal_inactivo';
    ELSIF p_canal='correo' AND (v_confirmado IS NULL OR nullif(btrim(v_correo),'') IS NULL)
      THEN v_motivo := 'sin_correo_verificado'; END IF;
    IF v_motivo IS NOT NULL THEN
      UPDATE public.notificaciones t SET estado='descartada',motivo_descarte=v_motivo,bloqueada_hasta=NULL,reclamo_id=NULL WHERE t.id=n.id;
    ELSE
      UPDATE public.notificaciones t SET estado='enviando',bloqueada_hasta=clock_timestamp()+make_interval(secs=>p_lease_segundos),
        reclamo_id=gen_random_uuid(),proveedor=c.proveedor WHERE t.id=n.id RETURNING t.* INTO n;
      RETURN QUERY SELECT n.id,n.evento,n.datos,n.clave_idempotencia,CASE WHEN p_canal='correo' THEN v_correo END,n.reclamo_id;
    END IF;
  END LOOP;
END;
$$;

-- La variante de cinco argumentos conserva el contrato básico; los workers que pueden sobrevivir
-- a su lease deben enviar el sexto (reclamo_id). Sin identificador no es posible distinguir
-- matemáticamente una respuesta antigua de un resultado del nuevo reclamo.
CREATE FUNCTION public.notificaciones_registrar_intento(p_id bigint,p_resultado text,p_id_mensaje text,
  p_codigo_error text,p_detalle text,p_reclamo_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n public.notificaciones; v_intento integer; v_espera integer;
BEGIN
  IF p_resultado IS NULL OR p_resultado NOT IN ('aceptada','temporal','permanente')
    OR (p_resultado='aceptada' AND nullif(btrim(p_id_mensaje),'') IS NULL) THEN
    RAISE EXCEPTION 'Resultado inválido' USING ERRCODE='22023'; END IF;
  SELECT * INTO n FROM public.notificaciones WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Notificación inexistente' USING ERRCODE='22023'; END IF;
  IF n.estado<>'enviando' OR n.bloqueada_hasta<=clock_timestamp()
    OR (p_reclamo_id IS NOT NULL AND p_reclamo_id IS DISTINCT FROM n.reclamo_id) THEN RETURN; END IF;
  v_intento := n.intentos+1;
  INSERT INTO public.notificaciones_intentos(notificacion_id,intento,resultado,codigo_error,detalle,id_mensaje_proveedor)
    VALUES(p_id,v_intento,p_resultado,privado.notificacion_texto(p_codigo_error,60),
      privado.notificacion_texto(p_detalle,200),p_id_mensaje) ON CONFLICT(notificacion_id,intento) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  v_espera := (ARRAY[1,5,15,60,240])[least(v_intento,5)];
  UPDATE public.notificaciones SET intentos=v_intento,bloqueada_hasta=NULL,
    estado=CASE WHEN p_resultado='aceptada' THEN 'aceptada_proveedor'
      WHEN p_resultado='permanente' OR v_intento>=max_intentos THEN 'fallida' ELSE 'pendiente' END,
    proximo_intento_en=CASE WHEN p_resultado='temporal' THEN clock_timestamp()+make_interval(mins=>v_espera) ELSE proximo_intento_en END,
    id_mensaje_proveedor=CASE WHEN p_resultado='aceptada' THEN p_id_mensaje ELSE id_mensaje_proveedor END,
    enviada_en=CASE WHEN p_resultado='aceptada' THEN clock_timestamp() ELSE enviada_en END
    WHERE id=p_id;
END;
$$;
CREATE FUNCTION public.notificaciones_registrar_intento(p_id bigint,p_resultado text,p_id_mensaje text,
  p_codigo_error text,p_detalle text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT public.notificaciones_registrar_intento(p_id,p_resultado,p_id_mensaje,p_codigo_error,p_detalle,NULL::uuid);
$$;
CREATE FUNCTION public.notificaciones_evento_proveedor(p_id_evento text,p_tipo text,p_id_mensaje text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n public.notificaciones;
BEGIN
  IF p_id_evento IS NULL OR length(p_id_evento) NOT BETWEEN 1 AND 200 OR p_tipo IS NULL
    OR p_tipo NOT IN ('delivered','bounced','complained','delivery_delayed') THEN
    RAISE EXCEPTION 'Evento inválido' USING ERRCODE='22023'; END IF;
  SELECT * INTO n FROM public.notificaciones WHERE id_mensaje_proveedor=p_id_mensaje FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mensaje desconocido; reintentar webhook' USING ERRCODE='22023'; END IF;
  INSERT INTO public.notificaciones_eventos_proveedor(id_evento_proveedor,tipo,notificacion_id)
    VALUES(p_id_evento,p_tipo,n.id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_tipo='delivered' AND n.estado='aceptada_proveedor' THEN
    UPDATE public.notificaciones SET estado='entregada',entregada_en=clock_timestamp() WHERE id=n.id;
  ELSIF p_tipo IN ('bounced','complained') THEN
    UPDATE public.notificaciones SET estado='fallida',motivo_descarte=p_tipo WHERE id=n.id;
  END IF;
END;
$$;

CREATE FUNCTION public.mis_notificaciones(p_limite integer DEFAULT 50,p_solo_no_leidas boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE='42501'; END IF;
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 200 OR p_solo_no_leidas IS NULL THEN
    RAISE EXCEPTION 'Filtro inválido' USING ERRCODE='22023'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.creada_en DESC,t.id DESC),'[]') FROM
    (SELECT n.id,n.evento,n.datos,n.tipo_negocio,n.negocio_id,n.entidad,n.entidad_id,n.estado,n.creada_en,n.entregada_en,n.leida_en
      FROM public.notificaciones n WHERE n.destinatario_id=auth.uid() AND n.canal='app' AND n.estado IN ('entregada','leida')
        AND (NOT p_solo_no_leidas OR n.leida_en IS NULL) AND privado.notificacion_destinatario_vigente(n)
      ORDER BY n.creada_en DESC,n.id DESC LIMIT p_limite) t);
END;
$$;
CREATE FUNCTION public.marcar_notificaciones_leidas(p_ids bigint[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE='42501'; END IF;
  IF p_ids IS NULL OR cardinality(p_ids)>500 THEN RAISE EXCEPTION 'Límite inválido' USING ERRCODE='22023'; END IF;
  UPDATE public.notificaciones n SET estado='leida',leida_en=clock_timestamp()
    WHERE n.id=ANY(p_ids) AND n.destinatario_id=auth.uid() AND n.canal='app' AND n.estado='entregada'
      AND privado.notificacion_destinatario_vigente(n);
  GET DIAGNOSTICS v=ROW_COUNT; RETURN v;
END;
$$;
CREATE FUNCTION public.negocio_resumen_pendientes(p_tipo text,p_id bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_pedidos bigint := 0; v_solicitudes bigint := 0; v_pedido_plazo timestamptz; v_solicitud_plazo timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT privado.notificacion_personal(auth.uid(),p_tipo,p_id) THEN
    RAISE EXCEPTION 'Solo personal activo del negocio' USING ERRCODE='42501'; END IF;
  IF p_tipo='refaccionaria' THEN
    SELECT count(*),min(expira_en) INTO v_pedidos,v_pedido_plazo FROM public.sub_ordenes_envio
      WHERE refaccionaria_id=p_id AND tipo_suborden='refacciones' AND estado='Pendiente' AND expira_en>clock_timestamp();
  ELSE
    SELECT count(*),min(expira_en) INTO v_solicitudes,v_solicitud_plazo FROM public.solicitudes_servicio s
      WHERE s.estado IN ('abierta','con_ofertas') AND s.expira_en>clock_timestamp()
        AND privado.proveedor_elegible_punto(p_id,s.categoria,s.latitud,s.longitud,s.es_demo,false)
        AND NOT EXISTS (SELECT 1 FROM public.ofertas_servicio o WHERE o.solicitud_id=s.id AND o.establecimiento_id=p_id
          AND o.estado='enviada' AND o.expira_en>clock_timestamp());
  END IF;
  RETURN jsonb_build_object('pedidos_pendientes',v_pedidos,'solicitudes_pendientes',v_solicitudes,
    'responder_antes',least(v_pedido_plazo,v_solicitud_plazo));
END;
$$;

-- Sin acceso directo, incluida service_role: usa exclusivamente las RPC de despacho.
REVOKE ALL ON FUNCTION privado.notificacion_texto(text,integer),privado.notificacion_personal(uuid,text,bigint),
  privado.notificar(text,text,uuid,text,bigint,text,text,jsonb,text[]),
  privado.notificar_negocio(text,text,text,bigint,text,text,jsonb,text[]),privado.notificaciones_suborden(),
  privado.notificaciones_solicitud(),privado.notificaciones_oferta(),privado.notificaciones_invitacion(),
  privado.notificaciones_alta(),privado.notificacion_destinatario_vigente(public.notificaciones),
  privado.notificacion_entidad_vigente(public.notificaciones) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.notificaciones_reclamar(text,integer,integer),
  public.notificaciones_registrar_intento(bigint,text,text,text,text),public.notificaciones_registrar_intento(bigint,text,text,text,text,uuid),
  public.notificaciones_evento_proveedor(text,text,text),
  public.notificaciones_generar_recordatorios() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.notificaciones_reclamar(text,integer,integer),
  public.notificaciones_registrar_intento(bigint,text,text,text,text),public.notificaciones_registrar_intento(bigint,text,text,text,text,uuid),
  public.notificaciones_evento_proveedor(text,text,text),
  public.notificaciones_generar_recordatorios() TO service_role;
REVOKE ALL ON FUNCTION public.admin_configurar_limites_notificacion(text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.admin_resumen_notificaciones() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_resumen_notificaciones() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_configurar_limites_notificacion(text,integer,integer) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_configurar_canal_notificacion(text,boolean,text),public.mis_notificaciones(integer,boolean),
  public.marcar_notificaciones_leidas(bigint[]),public.negocio_resumen_pendientes(text,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_configurar_canal_notificacion(text,boolean,text),public.mis_notificaciones(integer,boolean),
  public.marcar_notificaciones_leidas(bigint[]),public.negocio_resumen_pendientes(text,bigint) TO authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
