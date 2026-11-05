-- AUTO-3: restaura exactamente los cuerpos y ACL históricos de 20261117/20261118.
-- Elimina registros del motor; conserva negocios, historial comercial y auditoría.
BEGIN;
CREATE OR REPLACE FUNCTION privado.alta_bloquear(p_id bigint, p_admin boolean)
RETURNS public.solicitudes_alta_comercial LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial;
BEGIN
  IF auth.uid() IS NULL OR (p_admin AND NOT privado.es_superadmin()) THEN
    RAISE EXCEPTION 'Sin permiso para administrar altas' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.solicitudes_alta_comercial WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Solicitud inexistente' USING ERRCODE = '22023'; END IF;
  IF (p_admin AND v.solicitante_id = auth.uid()) OR (NOT p_admin AND v.solicitante_id <> auth.uid()) THEN
    RAISE EXCEPTION 'No puedes operar esta solicitud' USING ERRCODE = '42501';
  END IF;
  RETURN v;
END;
$$;
CREATE OR REPLACE FUNCTION privado.alta_cambiar_vigencia(p_id bigint,p_nuevo text,p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial; v_activo boolean;
BEGIN
  v := privado.alta_bloquear(p_id,true);
  p_motivo := nullif(btrim(p_motivo),'');
  IF p_motivo IS NULL OR p_nuevo IS NULL OR NOT (
    (p_nuevo='suspendida' AND v.estado='aprobada') OR
    (p_nuevo='aprobada' AND v.estado='suspendida') OR
    (p_nuevo='revocada' AND v.estado IN ('aprobada','suspendida'))) THEN
    RAISE EXCEPTION 'Cambio de vigencia inválido o sin motivo' USING ERRCODE = '22023';
  END IF;
  v_activo := p_nuevo='aprobada';
  UPDATE public.refaccionarias SET activa=v_activo WHERE id=v.refaccionaria_id;
  UPDATE public.establecimientos_servicio SET activo=v_activo WHERE id=v.establecimiento_id;
  UPDATE public.personal_refaccionaria SET activo=v_activo
    WHERE usuario_id=v.solicitante_id AND refaccionaria_id=v.refaccionaria_id;
  UPDATE public.personal_establecimiento SET activo=v_activo
    WHERE usuario_id=v.solicitante_id AND establecimiento_id=v.establecimiento_id;
  IF p_nuevo='revocada' THEN
    UPDATE public.capacidades_proveedor SET activa=false WHERE establecimiento_id=v.establecimiento_id;
  END IF;
  UPDATE public.solicitudes_alta_comercial SET estado=p_nuevo,motivo_resolucion=p_motivo,
    revisor_id=auth.uid(),resuelta_en=clock_timestamp(),actualizada_en=clock_timestamp() WHERE id=p_id;
  PERFORM privado.alta_historiar(p_id,v.estado,p_nuevo,p_motivo);
  INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,refaccionaria_id,establecimiento_id,detalle)
    VALUES(auth.uid(),CASE p_nuevo WHEN 'suspendida' THEN 'suspender_alta_comercial'
      WHEN 'aprobada' THEN 'reactivar_alta_comercial' ELSE 'revocar_alta_comercial' END,
      v.solicitante_id,v.refaccionaria_id,v.establecimiento_id,
      jsonb_build_object('solicitud_id',p_id,'estado_anterior',v.estado,'estado_nuevo',p_nuevo,'motivo',p_motivo));
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_altas_comerciales(p_estado text DEFAULT NULL, p_limite int DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_resultado jsonb;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 500 OR (p_estado IS NOT NULL AND p_estado NOT IN
    ('borrador','enviada','en_revision','aprobada','rechazada','suspendida','revocada')) THEN
    RAISE EXCEPTION 'Filtro inválido' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('correo_solicitante',u.email,
    'verificaciones',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY aspecto),'[]') FROM public.verificaciones_alta_comercial v WHERE solicitud_id=s.id),
    'historial',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY id),'[]') FROM public.historial_alta_comercial h WHERE solicitud_id=s.id))
    ORDER BY s.creada_en,s.id),'[]') INTO v_resultado
    FROM (SELECT * FROM public.solicitudes_alta_comercial WHERE p_estado IS NULL OR estado=p_estado
      ORDER BY creada_en,id LIMIT p_limite) s JOIN auth.users u ON u.id=s.solicitante_id;
  RETURN v_resultado;
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_tomar_alta(p_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial;
BEGIN
  v := privado.alta_bloquear(p_id,true);
  IF v.estado <> 'enviada' THEN RAISE EXCEPTION 'Solo se toma una solicitud enviada' USING ERRCODE = '22023'; END IF;
  -- Fija el catálogo durante esta operación; la resolución vuelve a validar su versión vigente.
  PERFORM 1 FROM public.actividades_comerciales WHERE clave=ANY(v.actividades) FOR SHARE;
  INSERT INTO public.verificaciones_alta_comercial(solicitud_id,aspecto)
    SELECT p_id,x FROM unnest(ARRAY['identidad','relacion_negocio','ubicacion','actividades','documentacion']) x;
  IF EXISTS (SELECT 1 FROM public.actividades_comerciales WHERE clave=ANY(v.actividades) AND destino='establecimiento') THEN
    INSERT INTO public.verificaciones_alta_comercial(solicitud_id,aspecto) VALUES(p_id,'cobertura');
  END IF;
  IF EXISTS (SELECT 1 FROM public.actividades_comerciales WHERE clave=ANY(v.actividades) AND regulada) THEN
    INSERT INTO public.verificaciones_alta_comercial(solicitud_id,aspecto) VALUES(p_id,'permisos_especiales');
  END IF;
  UPDATE public.solicitudes_alta_comercial SET estado='en_revision',revisor_id=auth.uid(),actualizada_en=clock_timestamp() WHERE id=p_id;
  PERFORM privado.alta_historiar(p_id,v.estado,'en_revision',NULL);
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_registrar_verificacion(p_id bigint,p_aspecto text,p_estado text,p_nota text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial;
BEGIN
  v := privado.alta_bloquear(p_id,true);
  IF v.estado <> 'en_revision' OR p_estado IS NULL OR p_estado NOT IN ('pendiente','verificado','no_aplica','rechazado')
    OR char_length(p_nota) > 500 THEN RAISE EXCEPTION 'Verificación inválida' USING ERRCODE = '22023'; END IF;
  UPDATE public.verificaciones_alta_comercial SET estado=p_estado,nota=nullif(btrim(p_nota),''),
    verificado_por=auth.uid(),verificado_en=clock_timestamp() WHERE solicitud_id=p_id AND aspecto=p_aspecto;
  IF NOT FOUND THEN RAISE EXCEPTION 'El aspecto no aplica a esta solicitud' USING ERRCODE = '22023'; END IF;
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_resolver_alta(p_id bigint,p_decision text,p_actividades_aprobadas text[],p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial; v_ref bigint; v_est bigint; v_tipo text; v_especialidades text;
  v_servicio boolean; v_regulada boolean; v_requisitos text[]; v_rol text;
BEGIN
  v := privado.alta_bloquear(p_id,true);
  IF v.estado <> 'en_revision' OR p_decision IS NULL OR p_decision NOT IN ('aprobada','rechazada') THEN
    RAISE EXCEPTION 'Resolución inválida' USING ERRCODE = '22023';
  END IF;
  p_motivo := nullif(btrim(p_motivo),'');
  IF p_decision = 'rechazada' AND p_motivo IS NULL THEN
    RAISE EXCEPTION 'El rechazo exige motivo' USING ERRCODE = '22023';
  END IF;
  IF p_decision = 'aprobada' THEN
    IF p_actividades_aprobadas IS NULL OR cardinality(p_actividades_aprobadas) = 0
       OR array_position(p_actividades_aprobadas,NULL) IS NOT NULL
       OR cardinality(p_actividades_aprobadas) <> (SELECT count(DISTINCT x) FROM unnest(p_actividades_aprobadas) x)
       OR NOT (p_actividades_aprobadas <@ v.actividades) THEN
      RAISE EXCEPTION 'Actividades aprobadas inválidas o no declaradas' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.actividades_comerciales WHERE clave=ANY(p_actividades_aprobadas) ORDER BY clave FOR SHARE;
    IF EXISTS (SELECT 1 FROM unnest(p_actividades_aprobadas) x WHERE NOT EXISTS (
      SELECT 1 FROM public.actividades_comerciales a WHERE a.clave=x AND a.activa AND a.destino <> 'ninguno')) THEN
      RAISE EXCEPTION 'Actividad inactiva o sin módulo operativo' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(bool_or(destino='establecimiento'),false),coalesce(bool_or(regulada),false)
      INTO v_servicio,v_regulada FROM public.actividades_comerciales WHERE clave=ANY(p_actividades_aprobadas);
    v_requisitos := ARRAY['identidad','relacion_negocio','ubicacion','actividades'];
    IF v_servicio THEN v_requisitos := array_append(v_requisitos,'cobertura'); END IF;
    IF v_regulada THEN v_requisitos := array_append(v_requisitos,'permisos_especiales'); END IF;
    IF EXISTS (SELECT 1 FROM unnest(v_requisitos) x WHERE NOT EXISTS (
      SELECT 1 FROM public.verificaciones_alta_comercial WHERE solicitud_id=p_id AND aspecto=x AND estado='verificado'))
      OR NOT EXISTS (SELECT 1 FROM public.verificaciones_alta_comercial WHERE solicitud_id=p_id
        AND aspecto='documentacion' AND estado IN ('verificado','no_aplica')) THEN
      RAISE EXCEPTION 'Faltan verificaciones requeridas' USING ERRCODE = '22023';
    END IF;
    IF v_servicio AND v.radio_cobertura_km IS NULL THEN
      RAISE EXCEPTION 'Falta radio de cobertura' USING ERRCODE = '22023';
    END IF;
    SELECT rol INTO v_rol FROM public.profiles WHERE id=v.solicitante_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Perfil inexistente' USING ERRCODE = '22023'; END IF;
    IF EXISTS (SELECT 1 FROM public.actividades_comerciales
      WHERE clave=ANY(p_actividades_aprobadas) AND destino='refaccionaria') THEN
      INSERT INTO public.refaccionarias(propietario_id,nombre_comercial,direccion_base,latitud,longitud,telefono,
        activa,es_demo,calificacion_promedio,total_resenas,resenas_base_total,resenas_base_suma)
        VALUES(v.solicitante_id,v.nombre_comercial,v.direccion,v.latitud,v.longitud,v.telefono_contacto,
          true,v.es_demo,0,0,0,0) RETURNING id INTO v_ref;
      INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,creado_por)
        VALUES(v.solicitante_id,v_ref,'admin',auth.uid());
    END IF;
    IF v_servicio THEN
      SELECT tipo_establecimiento INTO v_tipo FROM public.actividades_comerciales
        WHERE clave=ANY(p_actividades_aprobadas) AND destino='establecimiento' ORDER BY orden,clave LIMIT 1;
      SELECT string_agg(nombre,', ' ORDER BY orden,clave) INTO v_especialidades FROM public.actividades_comerciales
        WHERE clave=ANY(p_actividades_aprobadas) AND destino='establecimiento';
      INSERT INTO public.establecimientos_servicio(propietario_id,tipo,nombre,especialidades,direccion,latitud,longitud,
        telefono,verificado,activo,es_demo,servicio_a_domicilio_auxilio,calificacion_promedio,total_resenas,
        resenas_base_total,resenas_base_suma)
        VALUES(v.solicitante_id,v_tipo,v.nombre_comercial,v_especialidades,v.direccion,v.latitud,v.longitud,
          v.telefono_contacto,NOT v.es_demo,true,v.es_demo,p_actividades_aprobadas && ARRAY['grua','mecanica_movil'],0,0,0,0)
        RETURNING id INTO v_est;
      INSERT INTO public.personal_establecimiento(usuario_id,establecimiento_id,rol_negocio,creado_por)
        VALUES(v.solicitante_id,v_est,'admin',auth.uid());
      INSERT INTO public.capacidades_proveedor(establecimiento_id,categoria,declarada_por,verificada_por,verificada_en)
        SELECT DISTINCT v_est,c,v.solicitante_id,auth.uid(),now() FROM public.actividades_comerciales a
          CROSS JOIN LATERAL unnest(a.categorias_servicio) c
          WHERE a.clave=ANY(p_actividades_aprobadas) AND a.destino='establecimiento';
      INSERT INTO public.cobertura_proveedor(establecimiento_id,centro_lat,centro_lng,radio_km,actualizado_por)
        VALUES(v_est,v.latitud,v.longitud,v.radio_cobertura_km,auth.uid());
    END IF;
    UPDATE public.profiles SET rol='empleado' WHERE id=v.solicitante_id AND rol='cliente';
  END IF;
  UPDATE public.solicitudes_alta_comercial SET estado=p_decision,
    actividades_aprobadas=CASE WHEN p_decision='aprobada' THEN p_actividades_aprobadas END,
    motivo_resolucion=p_motivo,refaccionaria_id=v_ref,establecimiento_id=v_est,
    revisor_id=auth.uid(),resuelta_en=clock_timestamp(),actualizada_en=clock_timestamp() WHERE id=p_id;
  PERFORM privado.alta_historiar(p_id,v.estado,p_decision,p_motivo);
  INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,refaccionaria_id,establecimiento_id,detalle)
    VALUES(auth.uid(),CASE WHEN p_decision='aprobada' THEN 'aprobar_alta_comercial' ELSE 'rechazar_alta_comercial' END,
      v.solicitante_id,v_ref,v_est,jsonb_build_object('solicitud_id',p_id,'motivo',p_motivo,
        'actividades_aprobadas',CASE WHEN p_decision='aprobada' THEN p_actividades_aprobadas END,
        'rol_anterior',v_rol,'rol_nuevo',(SELECT rol FROM public.profiles WHERE id=v.solicitante_id)));
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_marcar_alta_demo(p_id bigint,p_es_demo boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial;
BEGIN
  v := privado.alta_bloquear(p_id,true);
  IF v.estado NOT IN ('borrador','enviada','en_revision') OR p_es_demo IS NULL THEN
    RAISE EXCEPTION 'Solo se marca DEMO antes de resolver' USING ERRCODE='22023';
  END IF;
  UPDATE public.solicitudes_alta_comercial SET es_demo=p_es_demo,actualizada_en=clock_timestamp() WHERE id=p_id;
  PERFORM privado.alta_historiar(p_id,v.estado,v.estado,CASE WHEN p_es_demo THEN 'Solicitud de prueba (DEMO)' ELSE 'Solicitud real' END);
  INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle)
    VALUES(auth.uid(),'marcar_alta_demo',v.solicitante_id,
      jsonb_build_object('solicitud_id',p_id,'anterior',v.es_demo,'es_demo',p_es_demo));
END;
$$;
CREATE OR REPLACE FUNCTION public.alta_enviar(p_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial;
BEGIN
  v := privado.alta_bloquear(p_id,false);
  IF v.estado <> 'borrador' OR v.nombre_comercial IS NULL OR cardinality(v.actividades) = 0
    OR v.relacion_negocio IS NULL OR v.telefono_contacto IS NULL OR v.direccion IS NULL
    OR v.latitud IS NULL OR v.longitud IS NULL OR EXISTS (
      SELECT 1 FROM unnest(v.actividades) x WHERE NOT EXISTS (
        SELECT 1 FROM public.actividades_comerciales a WHERE a.clave=x AND a.activa))
    OR (v.radio_cobertura_km IS NULL AND EXISTS (SELECT 1 FROM public.actividades_comerciales
      WHERE clave=ANY(v.actividades) AND destino='establecimiento')) THEN
    RAISE EXCEPTION 'Borrador incompleto o no enviable' USING ERRCODE = '22023';
  END IF;
  UPDATE public.solicitudes_alta_comercial SET estado='enviada',enviada_en=clock_timestamp(),
    actualizada_en=clock_timestamp() WHERE id=p_id;
  PERFORM privado.alta_historiar(p_id,v.estado,'enviada',NULL);
END;
$$;
DROP VIEW privado.reglas_vigentes;
DROP TABLE public.decisiones_verificacion;
DROP TABLE public.aprobaciones_alta;
DROP TABLE public.evaluaciones_alta;
DROP TABLE public.reglas_verificacion;
DROP TABLE public.politica_autoaprobacion;
DROP TABLE public.operadores_internos;
DROP FUNCTION public.revisor_bandeja_altas(int);
DROP FUNCTION public.admin_reglas_verificacion();
DROP FUNCTION privado.resumen_motor_alta(bigint);
DROP FUNCTION public.motor_evaluar_alta(bigint);
DROP FUNCTION privado.motor_evaluar(bigint,boolean);
DROP FUNCTION privado.alta_riesgo_alto(bigint);
DROP FUNCTION public.admin_guardar_regla(text,text,jsonb,jsonb,text,int,boolean,boolean);
DROP FUNCTION privado.motor_inmutable();
DROP FUNCTION privado.aplicacion_regla_valida(jsonb);
DROP FUNCTION privado.evaluar_condicion(jsonb,jsonb);
DROP FUNCTION privado.condicion_valida(jsonb,int);
DROP FUNCTION privado.hechos_solicitud(bigint);
DROP FUNCTION privado.nombre_alta_normalizado(text);
DROP FUNCTION privado.rfc_formato_valido(text);
DROP FUNCTION privado.puede_revisar_alta(bigint);
DROP FUNCTION public.admin_operadores_internos();
DROP FUNCTION public.admin_revocar_permiso_interno(uuid,text);
DROP FUNCTION public.admin_otorgar_permiso_interno(uuid,text);
DROP FUNCTION public.mis_permisos_internos();
DROP FUNCTION privado.tiene_permiso_interno(text);
COMMIT;
NOTIFY pgrst, 'reload schema';
