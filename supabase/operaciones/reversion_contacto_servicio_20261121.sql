-- Se acepta perder avisos efímeros servicio_mensaje al revertir.
BEGIN;
DROP TRIGGER contacto_cerrar ON public.solicitudes_servicio;
DROP FUNCTION public.cliente_contacto_servicio(bigint),public.cliente_compartir_telefono(bigint,text,boolean),public.cliente_retirar_telefono(bigint),public.proveedor_contacto_servicio(bigint),public.servicio_enviar_mensaje(bigint,text,integer,uuid);
DROP FUNCTION privado.contacto_cerrar(),privado.contacto_autorizar(bigint,text),privado.contacto_mensajes(bigint),privado.contacto_privado_permitido(public.solicitudes_servicio);
DROP TABLE public.contacto_servicio_accesos,public.mensajes_servicio,public.contacto_servicio;
DELETE FROM public.notificaciones WHERE evento='servicio_mensaje';
ALTER TABLE public.notificaciones DROP CONSTRAINT notificaciones_evento_check;
ALTER TABLE public.notificaciones ADD CONSTRAINT notificaciones_evento_check CHECK (evento IN ('pedido_nuevo','pedido_confirmado','pedido_rechazado','pedido_listo',
    'pedido_vencido','pedido_entregado','pedido_cancelado_cliente','reserva_por_vencer','auxilio_solicitud_nueva',
    'oferta_recibida','oferta_aceptada','oferta_no_elegida','servicio_en_camino','servicio_iniciado',
    'servicio_completado','servicio_cancelado','servicio_vencido','invitacion_personal','alta_comercial_cambio'));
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
COMMIT;
NOTIFY pgrst, 'reload schema';
