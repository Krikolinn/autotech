-- AUTO-3: motor local, sin proveedores externos. No existe ruta de aprobación automática.
BEGIN;
CREATE TABLE public.operadores_internos (
  usuario_id uuid NOT NULL REFERENCES auth.users(id),
  permiso text NOT NULL CHECK (permiso IN ('revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones')),
  otorgado_por uuid NOT NULL REFERENCES auth.users(id), otorgado_en timestamptz NOT NULL DEFAULT now(),
  revocado_en timestamptz, PRIMARY KEY(usuario_id,permiso), CHECK(usuario_id<>otorgado_por)
);
CREATE FUNCTION privado.tiene_permiso_interno(p_permiso text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT privado.es_superadmin() OR EXISTS (SELECT 1 FROM public.operadores_internos
    WHERE usuario_id=auth.uid() AND permiso=p_permiso AND revocado_en IS NULL);
$$;
CREATE FUNCTION public.mis_permisos_internos()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('superadmin',privado.es_superadmin(),'permisos',
    (SELECT coalesce(jsonb_agg(p),'[]') FROM unnest(ARRAY['revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones']) p
      WHERE privado.tiene_permiso_interno(p)));
END;
$$;
CREATE FUNCTION public.admin_otorgar_permiso_interno(p_usuario_id uuid,p_permiso text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT privado.es_superadmin() OR p_usuario_id=auth.uid() THEN
    RAISE EXCEPTION 'Solo superadmin, nunca a sí mismo' USING ERRCODE='42501'; END IF;
  IF p_usuario_id IS NULL OR p_permiso IS NULL OR p_permiso NOT IN
    ('revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones')
    OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id=p_usuario_id) THEN
    RAISE EXCEPTION 'Usuario o permiso inválido' USING ERRCODE='22023'; END IF;
  INSERT INTO public.operadores_internos(usuario_id,permiso,otorgado_por) VALUES(p_usuario_id,p_permiso,auth.uid())
    ON CONFLICT(usuario_id,permiso) DO UPDATE SET otorgado_por=auth.uid(),otorgado_en=clock_timestamp(),revocado_en=NULL;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle)
    VALUES(auth.uid(),'otorgar_permiso_interno',p_usuario_id,jsonb_build_object('permiso',p_permiso));
END;
$$;
CREATE FUNCTION public.admin_revocar_permiso_interno(p_usuario_id uuid,p_permiso text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT privado.es_superadmin() OR p_usuario_id=auth.uid() THEN
    RAISE EXCEPTION 'Solo superadmin, nunca a sí mismo' USING ERRCODE='42501'; END IF;
  UPDATE public.operadores_internos SET revocado_en=clock_timestamp()
    WHERE usuario_id=p_usuario_id AND permiso=p_permiso AND revocado_en IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Permiso vigente inexistente' USING ERRCODE='22023'; END IF;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle)
    VALUES(auth.uid(),'revocar_permiso_interno',p_usuario_id,jsonb_build_object('permiso',p_permiso));
END;
$$;
CREATE FUNCTION public.admin_operadores_internos()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(o)||jsonb_build_object('correo',u.email) ORDER BY u.email,o.permiso),'[]')
    FROM public.operadores_internos o JOIN auth.users u ON u.id=o.usuario_id);
END;
$$;
-- Clasificación por todas las actividades declaradas; las mixtas exigen ambos permisos.
CREATE FUNCTION privado.puede_revisar_alta(p_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial s WHERE s.id=p_id
    AND auth.uid() IS NOT NULL AND s.solicitante_id<>auth.uid() AND (privado.es_superadmin() OR (
      (NOT EXISTS (SELECT 1 FROM public.actividades_comerciales a WHERE a.clave=ANY(s.actividades) AND a.destino='establecimiento')
        OR privado.tiene_permiso_interno('revisar_prestadores'))
      AND (NOT EXISTS (SELECT 1 FROM unnest(s.actividades) k WHERE NOT EXISTS (SELECT 1 FROM public.actividades_comerciales a WHERE a.clave=k AND a.destino='establecimiento'))
        OR privado.tiene_permiso_interno('revisar_negocios'))
      AND (cardinality(s.actividades)>0 OR privado.tiene_permiso_interno('revisar_negocios')))));
$$;
CREATE FUNCTION privado.rfc_formato_valido(p_rfc text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  -- Estructura únicamente: no consulta SAT ni afirma identidad o vigencia.
  SELECT coalesce(upper(btrim(p_rfc)) ~ '^[A-ZÑ&]{3,4}[0-9]{2}(0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])[A-Z0-9]{3}$',false);
$$;
CREATE FUNCTION privado.nombre_alta_normalizado(p_nombre text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT regexp_replace(translate(lower(coalesce(p_nombre,'')),'áéíóúüñ','aeiouun'),'[^a-z0-9]','','g');
$$;
CREATE FUNCTION privado.hechos_solicitud(p_id bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.solicitudes_alta_comercial; correo boolean; zona boolean; servicio boolean; regulada boolean;
  completo boolean; duplicado boolean; prohibido boolean; suspendido boolean; revocado boolean; recientes bigint;
BEGIN
  SELECT * INTO STRICT s FROM public.solicitudes_alta_comercial WHERE id=p_id;
  SELECT u.email_confirmed_at IS NOT NULL INTO correo FROM auth.users u WHERE u.id=s.solicitante_id;
  SELECT coalesce(bool_or(destino='establecimiento'),false),coalesce(bool_or(a.regulada),false)
    INTO servicio,regulada FROM public.actividades_comerciales a WHERE clave=ANY(s.actividades);
  completo := coalesce(length(btrim(s.nombre_comercial))>0 AND cardinality(s.actividades)>0
    AND s.relacion_negocio IS NOT NULL AND s.telefono_contacto IS NOT NULL AND length(btrim(s.direccion))>0
    AND s.latitud IS NOT NULL AND s.longitud IS NOT NULL AND (NOT servicio OR s.radio_cobertura_km IS NOT NULL),false);
  IF to_regprocedure('privado.en_zona_piloto(double precision,double precision)') IS NOT NULL
    AND s.latitud IS NOT NULL AND s.longitud IS NOT NULL THEN
    -- Llamada fija, sin construir ni ejecutar SQL a partir de reglas.
    zona := privado.en_zona_piloto(s.latitud,s.longitud);
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial x WHERE x.id<>s.id
      AND x.estado IN ('borrador','enviada','en_revision') AND (
        x.telefono_contacto=s.telefono_contacto OR
        (privado.nombre_alta_normalizado(x.nombre_comercial)=privado.nombre_alta_normalizado(s.nombre_comercial)
          AND privado.nombre_alta_normalizado(s.nombre_comercial)<>''
          AND s.latitud IS NOT NULL AND s.longitud IS NOT NULL AND x.latitud IS NOT NULL AND x.longitud IS NOT NULL AND privado.distancia_km(x.latitud,x.longitud,s.latitud,s.longitud)<0.2)))
    OR EXISTS (SELECT 1 FROM public.refaccionarias r WHERE r.telefono=s.telefono_contacto OR
      (privado.nombre_alta_normalizado(r.nombre_comercial)=privado.nombre_alta_normalizado(s.nombre_comercial)
        AND privado.nombre_alta_normalizado(s.nombre_comercial)<>'' AND s.latitud IS NOT NULL AND s.longitud IS NOT NULL AND r.latitud IS NOT NULL AND r.longitud IS NOT NULL AND privado.distancia_km(r.latitud,r.longitud,s.latitud,s.longitud)<0.2))
    OR EXISTS (SELECT 1 FROM public.establecimientos_servicio e WHERE e.telefono=s.telefono_contacto OR
      (privado.nombre_alta_normalizado(e.nombre)=privado.nombre_alta_normalizado(s.nombre_comercial)
        AND privado.nombre_alta_normalizado(s.nombre_comercial)<>'' AND s.latitud IS NOT NULL AND s.longitud IS NOT NULL AND e.latitud IS NOT NULL AND e.longitud IS NOT NULL AND privado.distancia_km(e.latitud,e.longitud,s.latitud,s.longitud)<0.2)) INTO duplicado;
  SELECT EXISTS (SELECT 1 FROM public.refaccionarias r WHERE r.propietario_id=s.solicitante_id AND r.activa
    AND privado.nombre_alta_normalizado(r.nombre_comercial)=privado.nombre_alta_normalizado(s.nombre_comercial)
    AND (r.telefono=s.telefono_contacto OR (s.latitud IS NOT NULL AND s.longitud IS NOT NULL AND r.latitud IS NOT NULL AND r.longitud IS NOT NULL AND privado.distancia_km(r.latitud,r.longitud,s.latitud,s.longitud)<0.2)))
    OR EXISTS (SELECT 1 FROM public.establecimientos_servicio e WHERE e.propietario_id=s.solicitante_id AND e.activo
    AND privado.nombre_alta_normalizado(e.nombre)=privado.nombre_alta_normalizado(s.nombre_comercial)
    AND (e.telefono=s.telefono_contacto OR (s.latitud IS NOT NULL AND s.longitud IS NOT NULL AND e.latitud IS NOT NULL AND e.longitud IS NOT NULL AND privado.distancia_km(e.latitud,e.longitud,s.latitud,s.longitud)<0.2))) INTO prohibido;
  SELECT EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial x WHERE x.solicitante_id=s.solicitante_id
      AND x.id<>s.id AND (x.estado='suspendida' OR EXISTS (SELECT 1 FROM public.historial_alta_comercial h WHERE h.solicitud_id=x.id AND h.estado_nuevo='suspendida'))),
    EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial x WHERE x.solicitante_id=s.solicitante_id
      AND x.id<>s.id AND (x.estado='revocada' OR EXISTS (SELECT 1 FROM public.historial_alta_comercial h WHERE h.solicitud_id=x.id AND h.estado_nuevo='revocada'))),
    (SELECT count(*) FROM public.solicitudes_alta_comercial x WHERE x.solicitante_id=s.solicitante_id AND x.creada_en>=now()-interval '7 days')
    INTO suspendido,revocado,recientes;
  RETURN jsonb_build_object(
    'correo_confirmado',jsonb_build_object('valor',coalesce(correo,false),'nivel','verificacion_independiente'),
    'telefono_formato_valido',jsonb_build_object('valor',coalesce(s.telefono_contacto ~ '^[0-9]{10}$',false),'nivel','formato'),
    'campos_completos',jsonb_build_object('valor',completo,'nivel','formato'),
    'relacion_negocio_declarada',jsonb_build_object('valor',s.relacion_negocio,'nivel','declaracion'),
    'en_zona_piloto',jsonb_build_object('valor',zona,'nivel','formato'),
    'duplicado_probable',jsonb_build_object('valor',duplicado,'nivel','formato'),
    'duplicado_prohibido',jsonb_build_object('valor',prohibido,'nivel','formato'),
    'actividad_regulada',jsonb_build_object('valor',regulada,'nivel','declaracion'),
    'requisitos_actividad',jsonb_build_object('valor',(SELECT coalesce(jsonb_agg(jsonb_build_object('actividad',a.clave,'requisitos',a.requisitos,'requiere_verificacion_humana',a.regulada)),'[]') FROM public.actividades_comerciales a WHERE a.clave=ANY(s.actividades)),'nivel','declaracion'),
    'suspensiones_previas',jsonb_build_object('valor',suspendido,'nivel','verificacion_independiente'),
    'revocaciones_previas',jsonb_build_object('valor',revocado,'nivel','verificacion_independiente'),
    'solicitudes_recientes',jsonb_build_object('valor',recientes,'nivel','verificacion_independiente'));
END;
$$;
-- Gramática: {hecho,op: =|en|>=,valor}, {all:[...]}, {any:[...]}.
-- Las claves de hechos son una lista cerrada; errores de forma nunca se convierten en SQL.
CREATE FUNCTION privado.condicion_valida(p jsonb,p_profundidad int DEFAULT 0)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE x jsonb; grupo text;
BEGIN
  IF p_profundidad>12 OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF p ? 'all' OR p ? 'any' THEN
    IF (SELECT count(*) FROM jsonb_object_keys(p))<>1 THEN RETURN false; END IF;
    grupo := CASE WHEN p ? 'all' THEN 'all' ELSE 'any' END;
    IF jsonb_typeof(p->grupo) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(p->grupo) NOT BETWEEN 1 AND 50 THEN RETURN false; END IF;
    FOR x IN SELECT value FROM jsonb_array_elements(p->grupo) LOOP
      IF NOT privado.condicion_valida(x,p_profundidad+1) THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
  END IF;
  RETURN coalesce((SELECT count(*) FROM jsonb_object_keys(p))=3
    AND p->>'hecho' IN ('correo_confirmado','telefono_formato_valido','campos_completos','en_zona_piloto','duplicado_probable',
      'duplicado_prohibido','actividad_regulada','suspensiones_previas','revocaciones_previas','solicitudes_recientes')
    AND p ? 'valor' AND (p->>'op'='=' OR (p->>'op'='en' AND jsonb_typeof(p->'valor')='array')
      OR (p->>'op'='>=' AND jsonb_typeof(p->'valor')='number')),false);
END;
$$;
CREATE FUNCTION privado.evaluar_condicion(p jsonb,p_hechos jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE x jsonb; v jsonb;
BEGIN
  IF NOT privado.condicion_valida(p) THEN RAISE EXCEPTION 'Condición inválida' USING ERRCODE='22023'; END IF;
  IF p ? 'all' THEN
    FOR x IN SELECT value FROM jsonb_array_elements(p->'all') LOOP
      IF NOT privado.evaluar_condicion(x,p_hechos) THEN RETURN false; END IF;
    END LOOP; RETURN true;
  ELSIF p ? 'any' THEN
    FOR x IN SELECT value FROM jsonb_array_elements(p->'any') LOOP
      IF privado.evaluar_condicion(x,p_hechos) THEN RETURN true; END IF;
    END LOOP; RETURN false;
  END IF;
  v := p_hechos->(p->>'hecho')->'valor';
  IF p->>'op'='=' THEN RETURN coalesce(v=p->'valor',false);
  ELSIF p->>'op'='en' THEN RETURN EXISTS (SELECT 1 FROM jsonb_array_elements(p->'valor') AS elem(valor) WHERE elem.valor=v);
  ELSIF jsonb_typeof(v)='number' THEN RETURN (v#>>'{}')::numeric >= (p->>'valor')::numeric;
  END IF;
  RETURN false;
END;
$$;
CREATE FUNCTION privado.aplicacion_regla_valida(p jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p) k WHERE k NOT IN ('actividades','es_demo','en_zona_piloto')) THEN RETURN false; END IF;
  IF p ? 'actividades' THEN
    IF jsonb_typeof(p->'actividades') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(p->'actividades')=0 OR EXISTS (SELECT 1 FROM jsonb_array_elements(p->'actividades') x WHERE jsonb_typeof(x)<>'string') THEN RETURN false; END IF;
  END IF;
  RETURN (NOT p ? 'es_demo' OR jsonb_typeof(p->'es_demo')='boolean')
    AND (NOT p ? 'en_zona_piloto' OR jsonb_typeof(p->'en_zona_piloto')='boolean');
END;
$$;
CREATE TABLE public.reglas_verificacion (
  clave text NOT NULL CHECK(clave ~ '^[a-z][a-z0-9_]{0,79}$'), version int NOT NULL CHECK(version>0),
  descripcion text NOT NULL CHECK(length(descripcion) BETWEEN 1 AND 500),
  aplica_a jsonb NOT NULL DEFAULT '{}' CHECK(privado.aplicacion_regla_valida(aplica_a)),
  condicion jsonb NOT NULL CHECK(privado.condicion_valida(condicion)),
  resultado text NOT NULL CHECK(resultado IN ('autoaprobar','revisar','bloquear')),
  prioridad int NOT NULL DEFAULT 100, activa boolean NOT NULL DEFAULT true,
  es_riesgo boolean NOT NULL DEFAULT true,
  creada_por uuid REFERENCES auth.users(id), creada_en timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(clave,version)
);
CREATE VIEW privado.reglas_vigentes AS SELECT * FROM (
  SELECT DISTINCT ON (clave) * FROM public.reglas_verificacion ORDER BY clave,version DESC) r WHERE activa;
CREATE FUNCTION privado.motor_inmutable()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Registro inmutable: crea una nueva versión o evaluación' USING ERRCODE='55000'; END;
$$;
CREATE TRIGGER reglas_inmutables BEFORE UPDATE OR DELETE ON public.reglas_verificacion
  FOR EACH ROW EXECUTE FUNCTION privado.motor_inmutable();
CREATE FUNCTION public.admin_guardar_regla(p_clave text,p_descripcion text,p_aplica_a jsonb,p_condicion jsonb,
  p_resultado text,p_prioridad int DEFAULT 100,p_activa boolean DEFAULT true,p_es_riesgo boolean DEFAULT true)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v int;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
  IF NOT privado.condicion_valida(p_condicion) OR NOT privado.aplicacion_regla_valida(p_aplica_a) THEN
    RAISE EXCEPTION 'Regla declarativa inválida' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('regla:'||coalesce(p_clave,''),0));
  SELECT coalesce(max(version),0)+1 INTO v FROM public.reglas_verificacion WHERE clave=p_clave;
  INSERT INTO public.reglas_verificacion(clave,version,descripcion,aplica_a,condicion,resultado,prioridad,activa,creada_por,es_riesgo)
    VALUES(p_clave,v,p_descripcion,p_aplica_a,p_condicion,p_resultado,p_prioridad,p_activa,auth.uid(),p_es_riesgo);
  INSERT INTO public.auditoria_administrativa(actor_id,accion,detalle)
    VALUES(auth.uid(),'guardar_regla_verificacion',jsonb_build_object('clave',p_clave,'version',v));
  RETURN v;
END;
$$;
INSERT INTO public.reglas_verificacion(clave,version,descripcion,condicion,resultado,prioridad,es_riesgo) VALUES
  ('duplicado_prohibido',1,'Mismo solicitante con negocio activo idéntico','{"hecho":"duplicado_prohibido","op":"=","valor":true}','bloquear',1,true),
  ('solicitante_revocado',1,'Solicitante revocado anteriormente','{"hecho":"revocaciones_previas","op":"=","valor":true}','bloquear',2,true),
  ('actividad_regulada',1,'Actividad regulada: verificación humana','{"hecho":"actividad_regulada","op":"=","valor":true}','revisar',10,true),
  ('datos_incompletos',1,'Datos obligatorios incompletos','{"hecho":"campos_completos","op":"=","valor":false}','revisar',20,true),
  ('telefono_solo_formato',1,'Teléfono con formato válido (no verificado)','{"hecho":"telefono_formato_valido","op":"=","valor":true}','revisar',30,false),
  ('duplicado_probable',1,'Duplicado probable por teléfono o nombre a menos de 200 m','{"hecho":"duplicado_probable","op":"=","valor":true}','revisar',15,true),
  ('fuera_de_zona',1,'Coordenadas fuera de zona piloto','{"hecho":"en_zona_piloto","op":"=","valor":false}','revisar',25,true),
  ('suspensiones_previas',1,'Historial de suspensión','{"hecho":"suspensiones_previas","op":"=","valor":true}','revisar',12,true);
CREATE TABLE public.politica_autoaprobacion (
  id boolean PRIMARY KEY DEFAULT true CHECK(id), activa boolean NOT NULL DEFAULT false
);
INSERT INTO public.politica_autoaprobacion DEFAULT VALUES;
-- Teléfono sin verificar exige revisión; por sí solo no es una señal de riesgo alto.
-- Una evaluación agrupa decisiones de la misma ejecución y conserva también el caso sin coincidencias.
CREATE TABLE public.evaluaciones_alta (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), solicitud_id bigint NOT NULL REFERENCES public.solicitudes_alta_comercial(id),
  hechos jsonb NOT NULL, resultado text NOT NULL CHECK(resultado IN ('autoaprobar','revisar','bloquear')),
  riesgo text NOT NULL CHECK(riesgo IN ('alto','normal')),
  autoaprobacion_permitida boolean NOT NULL DEFAULT false,
  actividad_regulada boolean NOT NULL, es_demo boolean NOT NULL, independiente_requerida boolean NOT NULL,
  ejecutor text NOT NULL CHECK(ejecutor='sistema' OR ejecutor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  creada_en timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(NOT autoaprobacion_permitida OR (NOT actividad_regulada AND NOT es_demo AND independiente_requerida)),
  -- AUTO-3 registra elegibilidad, pero no permite activar la ejecución automática.
  CHECK(NOT autoaprobacion_permitida)
);
CREATE INDEX evaluaciones_alta_reciente_idx ON public.evaluaciones_alta(solicitud_id,creada_en DESC);
CREATE TABLE public.decisiones_verificacion (
  id bigserial PRIMARY KEY, solicitud_id bigint NOT NULL REFERENCES public.solicitudes_alta_comercial(id),
  evaluacion_id uuid NOT NULL REFERENCES public.evaluaciones_alta(id), regla_clave text NOT NULL, regla_version int NOT NULL,
  hechos jsonb NOT NULL, resultado text NOT NULL CHECK(resultado IN ('autoaprobar','revisar','bloquear')),
  ejecutor text NOT NULL CHECK(ejecutor='sistema' OR ejecutor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  creada_en timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(regla_clave,regla_version) REFERENCES public.reglas_verificacion(clave,version)
);
CREATE INDEX decisiones_solicitud_idx ON public.decisiones_verificacion(solicitud_id,evaluacion_id);
CREATE TRIGGER decisiones_inmutables BEFORE UPDATE OR DELETE ON public.decisiones_verificacion
  FOR EACH ROW EXECUTE FUNCTION privado.motor_inmutable();
CREATE TRIGGER evaluaciones_inmutables BEFORE UPDATE OR DELETE ON public.evaluaciones_alta
  FOR EACH ROW EXECUTE FUNCTION privado.motor_inmutable();
CREATE TABLE public.aprobaciones_alta (
  solicitud_id bigint NOT NULL REFERENCES public.solicitudes_alta_comercial(id),
  revisor_id uuid NOT NULL REFERENCES auth.users(id), actividades text[] NOT NULL,
  creada_en timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(solicitud_id,revisor_id,actividades)
);
CREATE TRIGGER aprobaciones_inmutables BEFORE UPDATE OR DELETE ON public.aprobaciones_alta
  FOR EACH ROW EXECUTE FUNCTION privado.motor_inmutable();
CREATE FUNCTION privado.alta_riesgo_alto(p_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial s JOIN public.actividades_comerciales a
    ON a.clave=ANY(s.actividades) WHERE s.id=p_id AND a.regulada)
    OR EXISTS (SELECT 1 FROM public.decisiones_verificacion d JOIN public.reglas_verificacion r
      ON r.clave=d.regla_clave AND r.version=d.regla_version WHERE d.solicitud_id=p_id AND d.resultado='revisar' AND r.es_riesgo);
$$;
CREATE FUNCTION privado.motor_evaluar(p_id bigint,p_sistema boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.solicitudes_alta_comercial; h jsonb; r record; coincidencias jsonb:='[]';
  resultado text:='revisar'; ganador text; eid uuid:=gen_random_uuid(); ejecutor text; hay boolean:=false; bloqueo boolean:=false; revision boolean:=false; v_riesgo boolean:=false;
BEGIN
  SELECT * INTO s FROM public.solicitudes_alta_comercial WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Solicitud inexistente' USING ERRCODE='22023'; END IF;
  IF NOT p_sistema AND NOT privado.puede_revisar_alta(p_id) THEN RAISE EXCEPTION 'Sin permiso de revisión' USING ERRCODE='42501'; END IF;
  IF s.estado NOT IN ('enviada','en_revision') THEN RAISE EXCEPTION 'Solo se evalúan altas pendientes' USING ERRCODE='22023'; END IF;
  h:=privado.hechos_solicitud(p_id); ejecutor:=CASE WHEN p_sistema THEN 'sistema' ELSE auth.uid()::text END;
  FOR r IN SELECT * FROM privado.reglas_vigentes ORDER BY prioridad,clave LOOP
    IF (NOT r.aplica_a ? 'actividades' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(r.aplica_a->'actividades') a WHERE a=ANY(s.actividades)))
      AND (NOT r.aplica_a ? 'es_demo' OR r.aplica_a->'es_demo'=to_jsonb(s.es_demo))
      AND (NOT r.aplica_a ? 'en_zona_piloto' OR r.aplica_a->'en_zona_piloto'=h->'en_zona_piloto'->'valor')
      AND privado.evaluar_condicion(r.condicion,h) THEN
      hay:=true;
      coincidencias:=coincidencias||jsonb_build_array(to_jsonb(r));
      IF r.resultado='bloquear' THEN bloqueo:=true; ganador:=coalesce(ganador,r.clave); END IF;
      IF r.resultado='revisar' THEN revision:=true; v_riesgo:=v_riesgo OR r.es_riesgo; END IF;
    END IF;
  END LOOP;
  resultado:=CASE WHEN bloqueo THEN 'bloquear' WHEN revision OR NOT hay THEN 'revisar' ELSE 'autoaprobar' END;
  INSERT INTO public.evaluaciones_alta(id,solicitud_id,hechos,resultado,riesgo,actividad_regulada,es_demo,independiente_requerida,ejecutor)
    VALUES(eid,p_id,h,resultado,CASE WHEN v_riesgo OR privado.alta_riesgo_alto(p_id) THEN 'alto' ELSE 'normal' END,
      (h->'actividad_regulada'->>'valor')::boolean,s.es_demo,(h->'correo_confirmado'->>'valor')::boolean,ejecutor);
  INSERT INTO public.decisiones_verificacion(solicitud_id,evaluacion_id,regla_clave,regla_version,hechos,resultado,ejecutor)
    SELECT p_id,eid,x->>'clave',(x->>'version')::int,h,x->>'resultado',ejecutor FROM jsonb_array_elements(coincidencias) x;
  IF bloqueo THEN
    UPDATE public.solicitudes_alta_comercial SET estado='rechazada',motivo_resolucion='Bloqueo automático: '||ganador,
      resuelta_en=clock_timestamp(),actualizada_en=clock_timestamp() WHERE id=p_id;
    INSERT INTO public.historial_alta_comercial(solicitud_id,estado_anterior,estado_nuevo,actor_id,motivo)
      VALUES(p_id,s.estado,'rechazada',NULL,'Bloqueo automático: '||ganador);
  END IF;
  RETURN jsonb_build_object('resultado',resultado,'evaluacion_id',eid,'hechos',h,'autoaprobacion_activa',
    (SELECT activa FROM public.politica_autoaprobacion),'autoaprobacion_permitida',false,
    'restriccion_autoaprobacion',CASE WHEN (h->'actividad_regulada'->>'valor')::boolean THEN 'Actividad regulada: aprobación humana obligatoria'
      WHEN s.es_demo THEN 'DEMO: aprobación automática prohibida'
      WHEN NOT (h->'correo_confirmado'->>'valor')::boolean THEN 'Falta verificación independiente requerida: correo confirmado'
      ELSE 'Ejecución automática inhabilitada en AUTO-3' END,
    'mensaje',CASE WHEN resultado='autoaprobar' THEN 'Elegible para autoaprobación; permanece en revisión' ELSE 'Requiere resolución humana' END);
END;
$$;
CREATE FUNCTION public.motor_evaluar_alta(p_id bigint)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT privado.motor_evaluar(p_id,false);
$$;
-- Toda lectura se enriquece por el servidor sin dar acceso directo a tablas operativas.
CREATE FUNCTION privado.resumen_motor_alta(p_id bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_build_object('motor',(SELECT to_jsonb(e)||jsonb_build_object('mensaje',CASE WHEN e.resultado='autoaprobar'
      THEN 'Elegible para autoaprobación' ELSE e.resultado END) FROM public.evaluaciones_alta e
      WHERE e.solicitud_id=p_id ORDER BY creada_en DESC,id DESC LIMIT 1),
    'hechos',privado.hechos_solicitud(p_id),'riesgo',CASE WHEN privado.alta_riesgo_alto(p_id) THEN 'alto' ELSE 'normal' END,
    'decisiones',(SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.id),'[]') FROM public.decisiones_verificacion d WHERE solicitud_id=p_id),
    'aprobaciones',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY creada_en),'[]') FROM public.aprobaciones_alta a WHERE solicitud_id=p_id),
    'autoaprobacion_activa',(SELECT activa FROM public.politica_autoaprobacion),
    'restriccion_autoaprobacion',CASE WHEN EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial s JOIN public.actividades_comerciales a ON a.clave=ANY(s.actividades) WHERE s.id=p_id AND a.regulada)
      THEN 'Actividad regulada: aprobación humana obligatoria'
      WHEN (SELECT es_demo FROM public.solicitudes_alta_comercial WHERE id=p_id) THEN 'DEMO: aprobación automática prohibida'
      WHEN NOT (privado.hechos_solicitud(p_id)->'correo_confirmado'->>'valor')::boolean THEN 'Falta verificación independiente requerida: correo confirmado'
      ELSE 'Ejecución automática inhabilitada en AUTO-3' END,
    'puede_revisar',privado.puede_revisar_alta(p_id),
    'puede_cambiar_vigencia',privado.tiene_permiso_interno('supervisor_operaciones'));
$$;
CREATE FUNCTION public.admin_reglas_verificacion()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo superadmin' USING ERRCODE='42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY prioridad,clave),'[]') FROM privado.reglas_vigentes r);
END;
$$;

-- Cuerpos históricos: permiso delegado y punto de doble aprobación; resto intacto.
CREATE OR REPLACE FUNCTION privado.alta_bloquear(p_id bigint, p_admin boolean)
RETURNS public.solicitudes_alta_comercial LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial;
BEGIN
  IF auth.uid() IS NULL OR (p_admin AND NOT (privado.puede_revisar_alta(p_id) OR privado.tiene_permiso_interno('supervisor_operaciones'))) THEN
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
  IF NOT privado.tiene_permiso_interno('supervisor_operaciones') THEN RAISE EXCEPTION 'Solo supervisor de operaciones' USING ERRCODE='42501'; END IF;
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
  IF NOT (privado.tiene_permiso_interno('revisar_negocios') OR privado.tiene_permiso_interno('revisar_prestadores') OR privado.tiene_permiso_interno('supervisor_operaciones')) THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 500 OR (p_estado IS NOT NULL AND p_estado NOT IN
    ('borrador','enviada','en_revision','aprobada','rechazada','suspendida','revocada')) THEN
    RAISE EXCEPTION 'Filtro inválido' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(s) || privado.resumen_motor_alta(s.id) || jsonb_build_object('correo_solicitante',u.email,
    'verificaciones',(SELECT coalesce(jsonb_agg(to_jsonb(va) ORDER BY va.aspecto),'[]') FROM public.verificaciones_alta_comercial va WHERE va.solicitud_id=s.id),
    'historial',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY id),'[]') FROM public.historial_alta_comercial h WHERE solicitud_id=s.id))
    ORDER BY s.creada_en,s.id),'[]') INTO v_resultado
    FROM (SELECT * FROM public.solicitudes_alta_comercial WHERE (p_estado IS NULL OR estado=p_estado) AND solicitante_id<>auth.uid()
      AND (privado.puede_revisar_alta(id) OR (privado.tiene_permiso_interno('supervisor_operaciones') AND estado IN ('aprobada','suspendida','revocada')))
      ORDER BY creada_en,id LIMIT p_limite) s JOIN auth.users u ON u.id=s.solicitante_id;
  RETURN v_resultado;
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_tomar_alta(p_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial;
BEGIN
  IF NOT privado.puede_revisar_alta(p_id) THEN RAISE EXCEPTION 'Sin permiso de revisión' USING ERRCODE='42501'; END IF;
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
  IF NOT privado.puede_revisar_alta(p_id) THEN RAISE EXCEPTION 'Sin permiso de revisión' USING ERRCODE='42501'; END IF;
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
  IF NOT privado.puede_revisar_alta(p_id) THEN RAISE EXCEPTION 'Sin permiso de revisión' USING ERRCODE='42501'; END IF;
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
    -- Conjunto canónico: el orden de selección no crea una aprobación diferente.
    SELECT array_agg(x ORDER BY x) INTO p_actividades_aprobadas FROM unnest(p_actividades_aprobadas) x;
    IF privado.alta_riesgo_alto(p_id) THEN
      INSERT INTO public.aprobaciones_alta(solicitud_id,revisor_id,actividades)
        VALUES(p_id,auth.uid(),p_actividades_aprobadas) ON CONFLICT DO NOTHING;
      INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,detalle)
        VALUES(auth.uid(),'aprobacion_parcial_alta',v.solicitante_id,
          jsonb_build_object('solicitud_id',p_id,'actividades',p_actividades_aprobadas));
      IF (SELECT count(DISTINCT a.revisor_id) FROM public.aprobaciones_alta a
        WHERE a.solicitud_id=p_id AND a.actividades=p_actividades_aprobadas AND a.revisor_id<>v.solicitante_id
          AND (a.revisor_id=auth.uid() OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=a.revisor_id AND p.rol='superadmin')
            OR ((NOT EXISTS (SELECT 1 FROM public.actividades_comerciales c WHERE c.clave=ANY(v.actividades) AND c.destino='establecimiento')
              OR EXISTS (SELECT 1 FROM public.operadores_internos o WHERE o.usuario_id=a.revisor_id AND o.permiso='revisar_prestadores' AND o.revocado_en IS NULL))
            AND (NOT EXISTS (SELECT 1 FROM unnest(v.actividades) k WHERE NOT EXISTS (SELECT 1 FROM public.actividades_comerciales c WHERE c.clave=k AND c.destino='establecimiento'))
              OR EXISTS (SELECT 1 FROM public.operadores_internos o WHERE o.usuario_id=a.revisor_id AND o.permiso='revisar_negocios' AND o.revocado_en IS NULL)))))<2 THEN
        PERFORM privado.alta_historiar(p_id,v.estado,v.estado,'Falta segunda aprobación');
        RETURN;
      END IF;
    END IF;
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
  IF NOT privado.puede_revisar_alta(p_id) THEN RAISE EXCEPTION 'Sin permiso de revisión' USING ERRCODE='42501'; END IF;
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
  PERFORM privado.motor_evaluar(p_id,true);
END;
$$;

CREATE FUNCTION public.revisor_bandeja_altas(p_limite int DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb;
BEGIN
  IF NOT (privado.tiene_permiso_interno('revisar_negocios') OR privado.tiene_permiso_interno('revisar_prestadores')) THEN
    RAISE EXCEPTION 'Sin permiso de revisión' USING ERRCODE='42501'; END IF;
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Límite inválido' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(s)||privado.resumen_motor_alta(s.id)||jsonb_build_object('correo_solicitante',u.email,
    'verificaciones',(SELECT coalesce(jsonb_agg(to_jsonb(va) ORDER BY va.aspecto),'[]') FROM public.verificaciones_alta_comercial va WHERE va.solicitud_id=s.id),
    'historial',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY id),'[]') FROM public.historial_alta_comercial h WHERE solicitud_id=s.id))
    ORDER BY privado.alta_riesgo_alto(s.id) DESC,s.enviada_en,s.id),'[]') INTO v
    FROM (SELECT * FROM public.solicitudes_alta_comercial WHERE estado IN ('enviada','en_revision') AND privado.puede_revisar_alta(id)
      ORDER BY privado.alta_riesgo_alto(id) DESC,enviada_en,id LIMIT p_limite) s JOIN auth.users u ON u.id=s.solicitante_id;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION privado.tiene_permiso_interno(text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.mis_permisos_internos() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mis_permisos_internos() TO authenticated;
REVOKE ALL ON FUNCTION public.admin_otorgar_permiso_interno(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_otorgar_permiso_interno(uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_revocar_permiso_interno(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_revocar_permiso_interno(uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_operadores_internos() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_operadores_internos() TO authenticated;
REVOKE ALL ON FUNCTION privado.puede_revisar_alta(bigint) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION privado.rfc_formato_valido(text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION privado.nombre_alta_normalizado(text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION privado.hechos_solicitud(bigint) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION privado.condicion_valida(jsonb,int) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION privado.evaluar_condicion(jsonb,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION privado.aplicacion_regla_valida(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION privado.motor_inmutable() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.admin_guardar_regla(text,text,jsonb,jsonb,text,int,boolean,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_guardar_regla(text,text,jsonb,jsonb,text,int,boolean,boolean) TO authenticated;
REVOKE ALL ON FUNCTION privado.alta_riesgo_alto(bigint) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION privado.motor_evaluar(bigint,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.motor_evaluar_alta(bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.motor_evaluar_alta(bigint) TO authenticated;
REVOKE ALL ON FUNCTION privado.resumen_motor_alta(bigint) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.admin_reglas_verificacion() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reglas_verificacion() TO authenticated;
REVOKE ALL ON FUNCTION public.revisor_bandeja_altas(int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.revisor_bandeja_altas(int) TO authenticated;
ALTER TABLE public.operadores_internos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.operadores_internos FROM PUBLIC,anon,authenticated;
ALTER TABLE public.reglas_verificacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reglas_verificacion FROM PUBLIC,anon,authenticated;
ALTER TABLE public.politica_autoaprobacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.politica_autoaprobacion FROM PUBLIC,anon,authenticated;
ALTER TABLE public.evaluaciones_alta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.evaluaciones_alta FROM PUBLIC,anon,authenticated;
ALTER TABLE public.decisiones_verificacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.decisiones_verificacion FROM PUBLIC,anon,authenticated;
ALTER TABLE public.aprobaciones_alta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aprobaciones_alta FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE public.decisiones_verificacion_id_seq FROM PUBLIC,anon,authenticated;
REVOKE ALL ON privado.reglas_vigentes FROM PUBLIC,anon,authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
