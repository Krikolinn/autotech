-- ALTA-1: solicitud y verificación comercial. No almacena documentos ni identificaciones.
BEGIN;
CREATE TABLE public.actividades_comerciales (
  clave text PRIMARY KEY, nombre text NOT NULL,
  destino text NOT NULL CHECK (destino IN ('refaccionaria','establecimiento','ninguno')),
  tipo_establecimiento text CHECK (tipo_establecimiento IN ('taller_mecanico','vulcanizadora','grua','electrico_automotriz')),
  categorias_servicio text[] NOT NULL DEFAULT '{}', regulada boolean NOT NULL DEFAULT false,
  requisitos text, activa boolean NOT NULL DEFAULT true, orden integer NOT NULL DEFAULT 100,
  CHECK ((destino = 'establecimiento') = (tipo_establecimiento IS NOT NULL)),
  CHECK (destino = 'establecimiento' OR cardinality(categorias_servicio) = 0)
);
INSERT INTO public.actividades_comerciales
  (clave,nombre,destino,tipo_establecimiento,categorias_servicio,regulada,requisitos,orden) VALUES
  ('refacciones','Refacciones','refaccionaria',NULL,'{}',false,NULL,1),
  ('taller_mecanico','Taller mecánico','establecimiento','taller_mecanico','{diagnostico_presencial}',false,NULL,2),
  ('vulcanizadora','Vulcanizadora','establecimiento','vulcanizadora','{cambio_llanta}',false,NULL,3),
  ('grua','Grúa','establecimiento','grua','{grua,traslado_taller}',true,
    'Permisos, seguros y autorizaciones aplicables al arrastre según la jurisdicción; verificar antes de aprobar.',4),
  ('mecanica_movil','Mecánica móvil','establecimiento','taller_mecanico','{mecanica_movil_menor,bateria}',false,NULL,5),
  ('autoelectrico','Autoeléctrico','establecimiento','electrico_automotriz','{bateria}',false,NULL,6),
  ('entrega_refacciones','Entrega de refacciones','ninguno',NULL,'{}',false,
    'Actividad declarativa; aún no hay módulo operativo que activar.',7),
  ('otro','Otro','ninguno',NULL,'{}',false,NULL,8);
CREATE TABLE public.solicitudes_alta_comercial (
  id bigserial PRIMARY KEY, solicitante_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  estado text NOT NULL DEFAULT 'borrador' CHECK (estado IN
    ('borrador','enviada','en_revision','aprobada','rechazada','suspendida','revocada')),
  nombre_comercial text CHECK (char_length(nombre_comercial) <= 120),
  actividades text[] NOT NULL DEFAULT '{}', descripcion text CHECK (char_length(descripcion) <= 1000),
  relacion_negocio text CHECK (relacion_negocio IN ('propietario','representante_legal','encargado_autorizado')),
  telefono_contacto text CHECK (telefono_contacto ~ '^[0-9]{10}$'),
  direccion text CHECK (char_length(direccion) <= 300),
  latitud double precision CHECK (latitud BETWEEN -90 AND 90),
  longitud double precision CHECK (longitud BETWEEN -180 AND 180),
  radio_cobertura_km numeric CHECK (radio_cobertura_km BETWEEN 1 AND 100),
  actividades_aprobadas text[], motivo_resolucion text,
  refaccionaria_id bigint REFERENCES public.refaccionarias(id),
  establecimiento_id bigint REFERENCES public.establecimientos_servicio(id),
  revisor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  creada_en timestamptz NOT NULL DEFAULT now(), actualizada_en timestamptz NOT NULL DEFAULT now(),
  enviada_en timestamptz, resuelta_en timestamptz
);
CREATE INDEX solicitudes_alta_solicitante_idx ON public.solicitudes_alta_comercial(solicitante_id, estado);
CREATE INDEX solicitudes_alta_estado_idx ON public.solicitudes_alta_comercial(estado, creada_en);
CREATE TABLE public.verificaciones_alta_comercial (
  solicitud_id bigint NOT NULL REFERENCES public.solicitudes_alta_comercial(id) ON DELETE CASCADE,
  aspecto text NOT NULL CHECK (aspecto IN ('identidad','relacion_negocio','ubicacion','actividades',
    'cobertura','documentacion','permisos_especiales')),
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','verificado','no_aplica','rechazado')),
  nota text CHECK (char_length(nota) <= 500),
  verificado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL, verificado_en timestamptz,
  PRIMARY KEY(solicitud_id, aspecto)
);
COMMENT ON COLUMN public.verificaciones_alta_comercial.nota IS
  'Comentario operativo: no anotar datos personales sensibles ni identificaciones o documentos.';
CREATE TABLE public.historial_alta_comercial (
  id bigserial PRIMARY KEY,
  solicitud_id bigint NOT NULL REFERENCES public.solicitudes_alta_comercial(id) ON DELETE CASCADE,
  estado_anterior text, estado_nuevo text NOT NULL,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL, motivo text,
  ocurrido_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX historial_alta_solicitud_idx ON public.historial_alta_comercial(solicitud_id, id);
ALTER TABLE public.actividades_comerciales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.solicitudes_alta_comercial ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verificaciones_alta_comercial ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historial_alta_comercial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.actividades_comerciales, public.solicitudes_alta_comercial,
  public.verificaciones_alta_comercial, public.historial_alta_comercial FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.solicitudes_alta_comercial_id_seq, public.historial_alta_comercial_id_seq
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.actividades_comerciales TO anon, authenticated;
GRANT SELECT (id,solicitante_id,estado,nombre_comercial,actividades,descripcion,relacion_negocio,
  telefono_contacto,direccion,latitud,longitud,radio_cobertura_km,actividades_aprobadas,motivo_resolucion,
  refaccionaria_id,establecimiento_id,creada_en,actualizada_en,enviada_en,resuelta_en)
  ON public.solicitudes_alta_comercial TO authenticated;
-- La lectura completa administrativa se realiza mediante admin_altas_comerciales.
GRANT SELECT ON public.verificaciones_alta_comercial TO authenticated;
GRANT SELECT (id,solicitud_id,estado_anterior,estado_nuevo,motivo,ocurrido_en)
  ON public.historial_alta_comercial TO authenticated;
CREATE FUNCTION privado.es_solicitante_alta(p_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial
    WHERE id = p_id AND solicitante_id = (SELECT auth.uid()));
$$;
CREATE POLICY actividades_comerciales_lectura ON public.actividades_comerciales FOR SELECT TO anon, authenticated
  USING (activa);
CREATE POLICY solicitudes_alta_lectura ON public.solicitudes_alta_comercial FOR SELECT TO authenticated
  USING (solicitante_id = (SELECT auth.uid()) OR (SELECT privado.es_superadmin()));
CREATE POLICY verificaciones_alta_lectura ON public.verificaciones_alta_comercial FOR SELECT TO authenticated
  USING ((SELECT privado.es_superadmin()));
CREATE POLICY historial_alta_lectura ON public.historial_alta_comercial FOR SELECT TO authenticated
  USING (privado.es_solicitante_alta(solicitud_id) OR (SELECT privado.es_superadmin()));

-- No permite que el propietario eluda una suspensión administrativa reactivando su negocio.
CREATE FUNCTION privado.alta_negocio_habilitado(p_id bigint, p_destino text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (SELECT privado.es_superadmin()) OR NOT EXISTS (
    SELECT 1 FROM public.solicitudes_alta_comercial s WHERE s.estado IN ('suspendida','revocada')
      AND ((p_destino = 'refaccionaria' AND s.refaccionaria_id = p_id)
        OR (p_destino = 'establecimiento' AND s.establecimiento_id = p_id)));
$$;
CREATE POLICY alta_refaccionaria_habilitada ON public.refaccionarias AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (privado.alta_negocio_habilitado(id, 'refaccionaria'))
  WITH CHECK (privado.alta_negocio_habilitado(id, 'refaccionaria'));
CREATE POLICY alta_establecimiento_habilitado ON public.establecimientos_servicio AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (privado.alta_negocio_habilitado(id, 'establecimiento'))
  WITH CHECK (privado.alta_negocio_habilitado(id, 'establecimiento'));

-- Todos los cambios de estado toman el mismo bloqueo y comprueban pertenencia.
CREATE FUNCTION privado.alta_bloquear(p_id bigint, p_admin boolean)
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
CREATE FUNCTION privado.alta_historiar(p_id bigint, p_anterior text, p_nuevo text, p_motivo text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.historial_alta_comercial(solicitud_id,estado_anterior,estado_nuevo,actor_id,motivo)
    VALUES (p_id,p_anterior,p_nuevo,auth.uid(),p_motivo);
$$;
CREATE FUNCTION public.alta_guardar_borrador(p_id bigint, p_datos jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial; v_clave text; v_actividades text[];
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_datos) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Datos inválidos' USING ERRCODE = '22023';
  END IF;
  IF p_id IS NULL THEN
    -- Un bloqueo por usuario impide que dos altas simultáneas superen el máximo.
    PERFORM 1 FROM public.profiles WHERE id = auth.uid() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Perfil inexistente' USING ERRCODE = '22023'; END IF;
    IF (SELECT count(*) FROM public.solicitudes_alta_comercial
      WHERE solicitante_id = auth.uid() AND estado IN ('borrador','enviada','en_revision')) >= 5 THEN
      RAISE EXCEPTION 'Máximo de 5 solicitudes no finales' USING ERRCODE = '22023';
    END IF;
    v.solicitante_id := auth.uid(); v.estado := 'borrador'; v.actividades := '{}';
  ELSE
    v := privado.alta_bloquear(p_id, false);
    IF v.estado <> 'borrador' THEN RAISE EXCEPTION 'Solo se edita un borrador' USING ERRCODE = '22023'; END IF;
  END IF;
  FOREACH v_clave IN ARRAY ARRAY['nombre_comercial','descripcion','relacion_negocio','telefono_contacto','direccion'] LOOP
    IF p_datos ? v_clave AND jsonb_typeof(p_datos -> v_clave) NOT IN ('string','null') THEN
      RAISE EXCEPTION 'Texto inválido: %', v_clave USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF p_datos ? 'nombre_comercial' THEN v.nombre_comercial := nullif(btrim(p_datos->>'nombre_comercial'),''); END IF;
  IF p_datos ? 'descripcion' THEN v.descripcion := nullif(btrim(p_datos->>'descripcion'),''); END IF;
  IF p_datos ? 'relacion_negocio' THEN v.relacion_negocio := nullif(btrim(p_datos->>'relacion_negocio'),''); END IF;
  IF p_datos ? 'telefono_contacto' THEN v.telefono_contacto := nullif(btrim(p_datos->>'telefono_contacto'),''); END IF;
  IF p_datos ? 'direccion' THEN v.direccion := nullif(btrim(p_datos->>'direccion'),''); END IF;
  IF p_datos ? 'actividades' THEN
    IF jsonb_typeof(p_datos->'actividades') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Actividades inválidas' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_datos->'actividades') x WHERE jsonb_typeof(x) <> 'string') THEN
      RAISE EXCEPTION 'Actividad inválida' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(array_agg(x), '{}') INTO v.actividades FROM jsonb_array_elements_text(p_datos->'actividades') x;
  END IF;
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO v_actividades FROM unnest(v.actividades) x;
  IF cardinality(v_actividades) <> cardinality(v.actividades) OR EXISTS (
    SELECT 1 FROM unnest(v.actividades) x WHERE NOT EXISTS (
      SELECT 1 FROM public.actividades_comerciales a WHERE a.clave = x AND a.activa)) THEN
    RAISE EXCEPTION 'Actividades repetidas, inexistentes o inactivas' USING ERRCODE = '22023';
  END IF;
  FOREACH v_clave IN ARRAY ARRAY['latitud','longitud','radio_cobertura_km'] LOOP
    IF p_datos ? v_clave AND jsonb_typeof(p_datos->v_clave) NOT IN ('number','null') THEN
      RAISE EXCEPTION 'Número inválido: %', v_clave USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF p_datos ? 'latitud' THEN v.latitud := (p_datos->>'latitud')::double precision; END IF;
  IF p_datos ? 'longitud' THEN v.longitud := (p_datos->>'longitud')::double precision; END IF;
  IF p_datos ? 'radio_cobertura_km' THEN v.radio_cobertura_km := (p_datos->>'radio_cobertura_km')::numeric; END IF;
  IF char_length(v.nombre_comercial) > 120 OR char_length(v.descripcion) > 1000 OR char_length(v.direccion) > 300
    OR (v.relacion_negocio IS NOT NULL AND v.relacion_negocio NOT IN ('propietario','representante_legal','encargado_autorizado'))
    OR (v.telefono_contacto IS NOT NULL AND v.telefono_contacto !~ '^[0-9]{10}$')
    OR (v.latitud IS NOT NULL AND NOT (v.latitud BETWEEN -90 AND 90))
    OR (v.longitud IS NOT NULL AND NOT (v.longitud BETWEEN -180 AND 180))
    OR (v.radio_cobertura_km IS NOT NULL AND NOT (v.radio_cobertura_km BETWEEN 1 AND 100))
    OR (v.radio_cobertura_km IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.actividades_comerciales
      WHERE clave = ANY(v.actividades) AND destino = 'establecimiento')) THEN
    RAISE EXCEPTION 'Datos comerciales inválidos' USING ERRCODE = '22023';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.solicitudes_alta_comercial(solicitante_id,nombre_comercial,actividades,descripcion,
      relacion_negocio,telefono_contacto,direccion,latitud,longitud,radio_cobertura_km)
      VALUES(v.solicitante_id,v.nombre_comercial,v.actividades,v.descripcion,v.relacion_negocio,
        v.telefono_contacto,v.direccion,v.latitud,v.longitud,v.radio_cobertura_km) RETURNING id INTO p_id;
    PERFORM privado.alta_historiar(p_id,NULL,'borrador',NULL);
  ELSE
    UPDATE public.solicitudes_alta_comercial SET nombre_comercial=v.nombre_comercial,actividades=v.actividades,
      descripcion=v.descripcion,relacion_negocio=v.relacion_negocio,telefono_contacto=v.telefono_contacto,
      direccion=v.direccion,latitud=v.latitud,longitud=v.longitud,radio_cobertura_km=v.radio_cobertura_km,
      actualizada_en=clock_timestamp() WHERE id=p_id;
  END IF;
  RETURN p_id;
EXCEPTION WHEN numeric_value_out_of_range OR invalid_text_representation THEN
  RAISE EXCEPTION 'Número comercial inválido' USING ERRCODE = '22023';
END;
$$;
CREATE FUNCTION public.alta_enviar(p_id bigint)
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
CREATE FUNCTION public.alta_retirar(p_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial;
BEGIN
  v := privado.alta_bloquear(p_id,false);
  IF v.estado <> 'enviada' THEN RAISE EXCEPTION 'Solo se retira una solicitud enviada' USING ERRCODE = '22023'; END IF;
  UPDATE public.solicitudes_alta_comercial SET estado='borrador',enviada_en=NULL,actualizada_en=clock_timestamp() WHERE id=p_id;
  PERFORM privado.alta_historiar(p_id,v.estado,'borrador',NULL);
END;
$$;
CREATE FUNCTION public.admin_altas_comerciales(p_estado text DEFAULT NULL, p_limite int DEFAULT 100)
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
CREATE FUNCTION public.admin_tomar_alta(p_id bigint)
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
CREATE FUNCTION public.admin_registrar_verificacion(p_id bigint,p_aspecto text,p_estado text,p_nota text)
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
CREATE FUNCTION public.admin_resolver_alta(p_id bigint,p_decision text,p_actividades_aprobadas text[],p_motivo text)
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
          true,false,0,0,0,0) RETURNING id INTO v_ref;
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
          v.telefono_contacto,true,true,false,p_actividades_aprobadas && ARRAY['grua','mecanica_movil'],0,0,0,0)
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
CREATE FUNCTION privado.alta_cambiar_vigencia(p_id bigint,p_nuevo text,p_motivo text)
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
CREATE FUNCTION public.admin_suspender_alta(p_id bigint,p_motivo text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT privado.alta_cambiar_vigencia(p_id,'suspendida',p_motivo);
$$;
CREATE FUNCTION public.admin_reactivar_alta(p_id bigint,p_motivo text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT privado.alta_cambiar_vigencia(p_id,'aprobada',p_motivo);
$$;
CREATE FUNCTION public.admin_revocar_alta(p_id bigint,p_motivo text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT privado.alta_cambiar_vigencia(p_id,'revocada',p_motivo);
$$;
CREATE FUNCTION public.admin_guardar_actividad_comercial(p_clave text,p_nombre text,p_destino text,
  p_tipo_establecimiento text,p_categorias text[],p_regulada boolean,p_requisitos text,p_activa boolean,p_orden int)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_anterior jsonb;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  IF p_clave IS NULL OR btrim(p_clave)='' OR p_nombre IS NULL OR btrim(p_nombre)=''
    OR p_destino IS NULL OR p_destino NOT IN ('refaccionaria','establecimiento','ninguno')
    OR p_regulada IS NULL OR p_activa IS NULL OR p_orden IS NULL OR p_categorias IS NULL
    OR array_position(p_categorias,NULL) IS NOT NULL
    OR cardinality(p_categorias) <> (SELECT count(DISTINCT x) FROM unnest(p_categorias) x)
    OR EXISTS (SELECT 1 FROM unnest(p_categorias) x WHERE NOT EXISTS (
      SELECT 1 FROM public.categorias_servicio WHERE clave=x))
    OR (p_destino='establecimiento' AND (p_tipo_establecimiento IS NULL OR p_tipo_establecimiento NOT IN
      ('taller_mecanico','vulcanizadora','grua','electrico_automotriz')))
    OR (p_destino<>'establecimiento' AND (p_tipo_establecimiento IS NOT NULL OR cardinality(p_categorias)>0)) THEN
    RAISE EXCEPTION 'Actividad comercial inválida' USING ERRCODE = '22023';
  END IF;
  SELECT to_jsonb(a) INTO v_anterior FROM public.actividades_comerciales a WHERE clave=p_clave FOR UPDATE;
  INSERT INTO public.actividades_comerciales(clave,nombre,destino,tipo_establecimiento,categorias_servicio,
    regulada,requisitos,activa,orden) VALUES(p_clave,p_nombre,p_destino,p_tipo_establecimiento,p_categorias,
      p_regulada,p_requisitos,p_activa,p_orden)
    ON CONFLICT(clave) DO UPDATE SET nombre=EXCLUDED.nombre,destino=EXCLUDED.destino,
      tipo_establecimiento=EXCLUDED.tipo_establecimiento,categorias_servicio=EXCLUDED.categorias_servicio,
      regulada=EXCLUDED.regulada,requisitos=EXCLUDED.requisitos,activa=EXCLUDED.activa,orden=EXCLUDED.orden;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle) VALUES(auth.uid(),'guardar_actividad_comercial',
    jsonb_build_object('anterior',v_anterior,'nueva',(SELECT to_jsonb(a) FROM public.actividades_comerciales a WHERE clave=p_clave)));
END;
$$;
-- ACL explícita: los helpers de transición nunca son invocables desde PostgREST.
REVOKE ALL ON FUNCTION privado.es_solicitante_alta(bigint),privado.alta_negocio_habilitado(bigint,text),
  privado.alta_bloquear(bigint,boolean),privado.alta_historiar(bigint,text,text,text),
  privado.alta_cambiar_vigencia(bigint,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION privado.es_solicitante_alta(bigint),privado.alta_negocio_habilitado(bigint,text) TO authenticated;
REVOKE ALL ON FUNCTION public.alta_guardar_borrador(bigint,jsonb),public.alta_enviar(bigint),public.alta_retirar(bigint),
  public.admin_altas_comerciales(text,int),public.admin_tomar_alta(bigint),
  public.admin_registrar_verificacion(bigint,text,text,text),public.admin_resolver_alta(bigint,text,text[],text),
  public.admin_suspender_alta(bigint,text),public.admin_reactivar_alta(bigint,text),public.admin_revocar_alta(bigint,text),
  public.admin_guardar_actividad_comercial(text,text,text,text,text[],boolean,text,boolean,int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.alta_guardar_borrador(bigint,jsonb),public.alta_enviar(bigint),public.alta_retirar(bigint),
  public.admin_altas_comerciales(text,int),public.admin_tomar_alta(bigint),
  public.admin_registrar_verificacion(bigint,text,text,text),public.admin_resolver_alta(bigint,text,text[],text),
  public.admin_suspender_alta(bigint,text),public.admin_reactivar_alta(bigint,text),public.admin_revocar_alta(bigint,text),
  public.admin_guardar_actividad_comercial(text,text,text,text,text[],boolean,text,boolean,int) TO authenticated;
COMMIT;
