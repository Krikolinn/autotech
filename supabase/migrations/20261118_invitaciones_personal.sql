-- AUTO-2. Solo objetos nuevos; reutiliza membresías, permisos y auditoría históricos.
BEGIN;

CREATE TABLE public.invitaciones_negocio (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo text NOT NULL CHECK (tipo IN ('refaccionaria','establecimiento')),
  negocio_id bigint NOT NULL,
  correo text NOT NULL CHECK (correo = lower(btrim(correo)) AND length(correo) <= 254
    AND correo ~ '^[^[:space:]@]+@[^[:space:]@.]+(\.[^[:space:]@.]+)+$'),
  rol_negocio text NOT NULL CHECK (rol_negocio IN ('empleado','admin')),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  creada_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  creada_en timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_en timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '7 days'),
  aceptada_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  aceptada_en timestamptz,
  revocada_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revocada_en timestamptz,
  CHECK (expira_en >= creada_en + interval '1 day' AND expira_en <= creada_en + interval '14 days'),
  CHECK (aceptada_en IS NULL OR revocada_en IS NULL)
);
CREATE INDEX invitaciones_negocio_historial_idx ON public.invitaciones_negocio(tipo,negocio_id,creada_en);
-- Las vencidas también se retiran al reemplazar: no hace falta un índice dependiente de now().
CREATE UNIQUE INDEX invitaciones_negocio_pendiente_idx ON public.invitaciones_negocio(tipo,negocio_id,correo)
  WHERE aceptada_en IS NULL AND revocada_en IS NULL;
ALTER TABLE public.invitaciones_negocio ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invitaciones_negocio FROM PUBLIC,anon,authenticated;
-- Sin políticas ni GRANT SELECT: ni siquiera el superadmin del navegador lee hashes.

CREATE FUNCTION privado.equipo_autorizar(p_tipo text,p_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR p_tipo IS NULL OR p_id IS NULL OR NOT
    (CASE p_tipo WHEN 'refaccionaria' THEN privado.administra_refaccionaria(p_id)
      WHEN 'establecimiento' THEN privado.administra_establecimiento(p_id) ELSE false END) THEN
    RAISE EXCEPTION 'Solo el administrador de ese negocio' USING ERRCODE='42501';
  END IF;
END;
$$;

-- Orden compartido con suspensión/publicación: solicitud, negocio, invitación, perfil.
-- El negocio serializa los cupos, reemplazos y la protección del último admin.
CREATE FUNCTION privado.equipo_bloquear(p_tipo text,p_id bigint,p_exigir_vigente boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_nombre text; v_activo boolean;
BEGIN
  IF p_tipo IS NULL OR p_tipo NOT IN ('refaccionaria','establecimiento') OR p_id IS NULL THEN
    RAISE EXCEPTION 'Tipo de negocio inválido' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.solicitudes_alta_comercial s WHERE
    (p_tipo='refaccionaria' AND s.refaccionaria_id=p_id) OR
    (p_tipo='establecimiento' AND s.establecimiento_id=p_id) ORDER BY s.id FOR UPDATE;
  IF p_tipo='refaccionaria' THEN
    SELECT nombre_comercial,activa INTO v_nombre,v_activo FROM public.refaccionarias WHERE id=p_id FOR UPDATE;
  ELSE
    SELECT nombre,activo INTO v_nombre,v_activo FROM public.establecimientos_servicio WHERE id=p_id FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Negocio inexistente' USING ERRCODE='22023'; END IF;
  IF p_exigir_vigente AND (NOT coalesce(v_activo,false) OR EXISTS (
    SELECT 1 FROM public.solicitudes_alta_comercial s WHERE s.estado IN ('suspendida','revocada') AND
      ((p_tipo='refaccionaria' AND s.refaccionaria_id=p_id) OR
       (p_tipo='establecimiento' AND s.establecimiento_id=p_id)))) THEN
    RAISE EXCEPTION 'Negocio suspendido o revocado' USING ERRCODE='22023'; END IF;
  RETURN v_nombre;
END;
$$;

CREATE FUNCTION privado.equipo_auditar(p_tipo text,p_id bigint,p_accion text,p_usuario uuid,p_detalle jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,refaccionaria_id,establecimiento_id,detalle)
    VALUES(auth.uid(),p_accion,p_usuario,CASE WHEN p_tipo='refaccionaria' THEN p_id END,
      CASE WHEN p_tipo='establecimiento' THEN p_id END,p_detalle);
$$;

CREATE FUNCTION public.negocio_invitar(p_tipo text,p_negocio_id bigint,p_correo text,
  p_rol text DEFAULT 'empleado',p_dias integer DEFAULT 7)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_token text; v_id uuid; v_expira timestamptz; v_ahora timestamptz; v_anterior uuid;
BEGIN
  PERFORM privado.equipo_autorizar(p_tipo,p_negocio_id);
  PERFORM privado.equipo_bloquear(p_tipo,p_negocio_id,true);
  -- Revalidar después de esperar: el actor pudo perder su membresía.
  PERFORM privado.equipo_autorizar(p_tipo,p_negocio_id);
  p_correo := lower(btrim(p_correo));
  IF p_correo IS NULL OR length(p_correo)>254 OR p_correo !~ '^[^[:space:]@]+@[^[:space:]@.]+(\.[^[:space:]@.]+)+$'
    OR p_rol IS NULL OR p_rol NOT IN ('empleado','admin') OR p_dias IS NULL OR p_dias NOT BETWEEN 1 AND 14 THEN
    RAISE EXCEPTION 'Correo, rol o días inválidos (1 a 14)' USING ERRCODE='22023'; END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email)=p_correo AND
    (CASE p_tipo WHEN 'refaccionaria' THEN EXISTS (SELECT 1 FROM public.personal_refaccionaria m
      WHERE m.usuario_id=u.id AND m.refaccionaria_id=p_negocio_id AND m.activo)
    ELSE EXISTS (SELECT 1 FROM public.personal_establecimiento m
      WHERE m.usuario_id=u.id AND m.establecimiento_id=p_negocio_id AND m.activo) END)) THEN
    RAISE EXCEPTION 'Ese correo ya es personal activo del negocio' USING ERRCODE='22023'; END IF;
  v_ahora := clock_timestamp();
  -- Día UTC explícito, independiente de la zona de la sesión y de cambios de horario.
  IF (SELECT count(*) FROM public.invitaciones_negocio WHERE tipo=p_tipo AND negocio_id=p_negocio_id
    AND creada_en >= (date_trunc('day',v_ahora AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')) >= 50 THEN
    RAISE EXCEPTION 'Límite de 50 invitaciones creadas por día' USING ERRCODE='22023'; END IF;
  UPDATE public.invitaciones_negocio SET revocada_por=auth.uid(),revocada_en=v_ahora
    WHERE tipo=p_tipo AND negocio_id=p_negocio_id AND correo=p_correo
      AND aceptada_en IS NULL AND revocada_en IS NULL RETURNING id INTO v_anterior;
  IF v_anterior IS NOT NULL THEN
    PERFORM privado.equipo_auditar(p_tipo,p_negocio_id,'revocar_invitacion',NULL,
      jsonb_build_object('invitacion_id',v_anterior,'motivo','reemplazo'));
  END IF;
  IF (SELECT count(*) FROM public.invitaciones_negocio WHERE tipo=p_tipo AND negocio_id=p_negocio_id
    AND aceptada_en IS NULL AND revocada_en IS NULL AND expira_en>v_ahora) >= 20 THEN
    RAISE EXCEPTION 'Límite de 20 invitaciones vigentes' USING ERRCODE='22023'; END IF;
  v_token := gen_random_uuid()::text || gen_random_uuid()::text;
  v_expira := v_ahora + make_interval(days=>p_dias);
  INSERT INTO public.invitaciones_negocio(tipo,negocio_id,correo,rol_negocio,token_hash,creada_por,creada_en,expira_en)
    VALUES(p_tipo,p_negocio_id,p_correo,p_rol,sha256(convert_to(v_token,'UTF8')),auth.uid(),v_ahora,v_expira)
    RETURNING id INTO v_id;
  PERFORM privado.equipo_auditar(p_tipo,p_negocio_id,'invitar_personal',NULL,
    jsonb_build_object('invitacion_id',v_id,'rol_negocio',p_rol,'expira_en',v_expira));
  RETURN jsonb_build_object('invitacion_id',v_id,'token',v_token,'expira_en',v_expira);
END;
$$;

CREATE FUNCTION privado.invitacion_validar(p_token text,p_bloquear boolean)
RETURNS public.invitaciones_negocio LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.invitaciones_negocio; v_correo text; v_confirmado timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión para aceptar la invitación' USING ERRCODE='42501'; END IF;
  IF p_token IS NULL OR length(p_token)<>72 THEN
    RAISE EXCEPTION 'Invitación inválida' USING ERRCODE='22023'; END IF;
  SELECT * INTO v FROM public.invitaciones_negocio WHERE token_hash=sha256(convert_to(p_token,'UTF8'));
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitación inválida' USING ERRCODE='22023'; END IF;
  IF p_bloquear THEN
    PERFORM privado.equipo_bloquear(v.tipo,v.negocio_id,true);
    SELECT * INTO v FROM public.invitaciones_negocio WHERE id=v.id FOR UPDATE;
  END IF;
  IF v.aceptada_en IS NOT NULL THEN RAISE EXCEPTION 'Invitación ya usada' USING ERRCODE='22023'; END IF;
  IF v.revocada_en IS NOT NULL THEN RAISE EXCEPTION 'Invitación revocada' USING ERRCODE='22023'; END IF;
  IF v.expira_en<=clock_timestamp() THEN RAISE EXCEPTION 'Invitación vencida' USING ERRCODE='22023'; END IF;
  SELECT email,email_confirmed_at INTO v_correo,v_confirmado FROM auth.users WHERE id=auth.uid();
  IF lower(v_correo) IS DISTINCT FROM v.correo THEN
    RAISE EXCEPTION 'El correo de tu cuenta es distinto al de la invitación' USING ERRCODE='22023'; END IF;
  IF v_confirmado IS NULL THEN RAISE EXCEPTION 'Confirma tu correo antes de aceptar' USING ERRCODE='22023'; END IF;
  RETURN v;
END;
$$;

-- Consulta mínima para consentimiento ANTES de aceptar; nunca devuelve hash/correo/actor.
CREATE FUNCTION public.invitacion_consultar(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.invitaciones_negocio; v_nombre text;
BEGIN
  v := privado.invitacion_validar(p_token,true);
  v_nombre := privado.equipo_bloquear(v.tipo,v.negocio_id,true);
  RETURN jsonb_build_object('tipo',v.tipo,'negocio_id',v.negocio_id,'negocio',v_nombre,
    'rol_negocio',v.rol_negocio,'expira_en',v.expira_en);
END;
$$;

-- El protector histórico restaura el rol cuando quien acepta es el propio perfil.
-- Este trigger posterior admite ÚNICAMENTE cliente -> empleado, desde un definer,
-- ligado a una aceptación confirmada y una membresía activa de esa misma invitación.
-- El marcador no es una autorización: falsificarlo desde REST no supera estos controles.
CREATE FUNCTION privado.perfil_aceptacion_invitacion()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon','authenticated') THEN RETURN NEW; END IF;
  IF OLD.rol='cliente' AND NEW.rol='cliente'
    AND NEW.id=auth.uid() AND EXISTS (
      SELECT 1 FROM public.invitaciones_negocio i JOIN auth.users u ON u.id=NEW.id
      WHERE i.id::text=current_setting('autotech.invitacion_aceptada',true)
        AND i.aceptada_por=NEW.id AND i.aceptada_en IS NOT NULL AND i.revocada_en IS NULL
        AND lower(u.email)=i.correo AND u.email_confirmed_at IS NOT NULL
        AND CASE i.tipo WHEN 'refaccionaria' THEN EXISTS (SELECT 1 FROM public.personal_refaccionaria m
          WHERE m.usuario_id=NEW.id AND m.refaccionaria_id=i.negocio_id AND m.activo)
        ELSE EXISTS (SELECT 1 FROM public.personal_establecimiento m
          WHERE m.usuario_id=NEW.id AND m.establecimiento_id=i.negocio_id AND m.activo) END) THEN
    NEW.rol := 'empleado';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER zz_perfil_aceptacion_invitacion BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION privado.perfil_aceptacion_invitacion();

CREATE FUNCTION public.invitacion_aceptar(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.invitaciones_negocio; v_rol text; v_nombre text; v_marcador text; v_reactivada boolean;
BEGIN
  v := privado.invitacion_validar(p_token,true);
  SELECT rol INTO v_rol FROM public.profiles WHERE id=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Perfil inexistente' USING ERRCODE='22023'; END IF;
  IF v_rol='superadmin' THEN RAISE EXCEPTION 'No se puede modificar a un superadmin' USING ERRCODE='22023'; END IF;
  -- Una invitación pendiente nunca degrada una membresía que se activó por otra vía.
  IF (CASE v.tipo WHEN 'refaccionaria' THEN EXISTS (SELECT 1 FROM public.personal_refaccionaria
    WHERE usuario_id=auth.uid() AND refaccionaria_id=v.negocio_id AND activo)
    ELSE EXISTS (SELECT 1 FROM public.personal_establecimiento
    WHERE usuario_id=auth.uid() AND establecimiento_id=v.negocio_id AND activo) END) THEN
    RAISE EXCEPTION 'Ya eres personal activo de ese negocio' USING ERRCODE='22023'; END IF;
  IF v.tipo='refaccionaria' THEN
    SELECT NOT activo INTO v_reactivada FROM public.personal_refaccionaria
      WHERE usuario_id=auth.uid() AND refaccionaria_id=v.negocio_id;
    INSERT INTO public.personal_refaccionaria(usuario_id,refaccionaria_id,rol_negocio,activo,creado_por)
      VALUES(auth.uid(),v.negocio_id,v.rol_negocio,true,v.creada_por)
      ON CONFLICT(usuario_id,refaccionaria_id) DO UPDATE
        SET rol_negocio=EXCLUDED.rol_negocio,activo=true,creado_por=EXCLUDED.creado_por;
    SELECT nombre_comercial INTO v_nombre FROM public.refaccionarias WHERE id=v.negocio_id;
  ELSE
    SELECT NOT activo INTO v_reactivada FROM public.personal_establecimiento
      WHERE usuario_id=auth.uid() AND establecimiento_id=v.negocio_id;
    INSERT INTO public.personal_establecimiento(usuario_id,establecimiento_id,rol_negocio,activo,creado_por)
      VALUES(auth.uid(),v.negocio_id,v.rol_negocio,true,v.creada_por)
      ON CONFLICT(usuario_id,establecimiento_id) DO UPDATE
        SET rol_negocio=EXCLUDED.rol_negocio,activo=true,creado_por=EXCLUDED.creado_por;
    SELECT nombre INTO v_nombre FROM public.establecimientos_servicio WHERE id=v.negocio_id;
  END IF;
  UPDATE public.invitaciones_negocio SET aceptada_por=auth.uid(),aceptada_en=clock_timestamp() WHERE id=v.id;
  v_marcador := current_setting('autotech.invitacion_aceptada',true);
  PERFORM set_config('autotech.invitacion_aceptada',v.id::text,true);
  UPDATE public.profiles SET rol='empleado' WHERE id=auth.uid() AND rol='cliente';
  PERFORM set_config('autotech.invitacion_aceptada',coalesce(v_marcador,''),true);
  PERFORM privado.equipo_auditar(v.tipo,v.negocio_id,'aceptar_invitacion',auth.uid(),
    jsonb_build_object('invitacion_id',v.id,'rol_negocio',v.rol_negocio,'reactivada',coalesce(v_reactivada,false)));
  RETURN jsonb_build_object('tipo',v.tipo,'negocio_id',v.negocio_id,'negocio',v_nombre,'rol_negocio',v.rol_negocio);
END;
$$;

CREATE FUNCTION public.negocio_revocar_invitacion(p_invitacion_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.invitaciones_negocio;
BEGIN
  SELECT * INTO v FROM public.invitaciones_negocio WHERE id=p_invitacion_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitación inexistente' USING ERRCODE='22023'; END IF;
  PERFORM privado.equipo_autorizar(v.tipo,v.negocio_id);
  PERFORM privado.equipo_bloquear(v.tipo,v.negocio_id,false);
  PERFORM privado.equipo_autorizar(v.tipo,v.negocio_id);
  SELECT * INTO v FROM public.invitaciones_negocio WHERE id=p_invitacion_id FOR UPDATE;
  IF v.aceptada_en IS NOT NULL OR v.revocada_en IS NOT NULL THEN
    RAISE EXCEPTION 'Invitación ya usada o revocada' USING ERRCODE='22023'; END IF;
  UPDATE public.invitaciones_negocio SET revocada_por=auth.uid(),revocada_en=clock_timestamp() WHERE id=v.id;
  PERFORM privado.equipo_auditar(v.tipo,v.negocio_id,'revocar_invitacion',NULL,jsonb_build_object('invitacion_id',v.id));
END;
$$;

CREATE FUNCTION public.negocio_personal(p_tipo text,p_negocio_id bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_miembros jsonb; v_invitaciones jsonb;
BEGIN
  PERFORM privado.equipo_autorizar(p_tipo,p_negocio_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('usuario_id',m.usuario_id,'correo',u.email,'nombre',p.full_name,
    'rol_negocio',m.rol_negocio,'activo',m.activo,'desde',m.creado_en,'protegido',p.rol='superadmin')
    ORDER BY m.creado_en,m.usuario_id),'[]') INTO v_miembros
    FROM (SELECT usuario_id,rol_negocio,activo,creado_en FROM public.personal_refaccionaria
      WHERE p_tipo='refaccionaria' AND refaccionaria_id=p_negocio_id
      UNION ALL SELECT usuario_id,rol_negocio,activo,creado_en FROM public.personal_establecimiento
      WHERE p_tipo='establecimiento' AND establecimiento_id=p_negocio_id) m
    JOIN auth.users u ON u.id=m.usuario_id JOIN public.profiles p ON p.id=m.usuario_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('invitacion_id',id,'correo',correo,'rol_negocio',rol_negocio,
    'estado',CASE WHEN aceptada_en IS NOT NULL THEN 'aceptada' WHEN revocada_en IS NOT NULL THEN 'revocada'
      WHEN expira_en<=statement_timestamp() THEN 'vencida' ELSE 'vigente' END,'expira_en',expira_en)
    ORDER BY creada_en DESC,id),'[]') INTO v_invitaciones
    FROM public.invitaciones_negocio WHERE tipo=p_tipo AND negocio_id=p_negocio_id;
  RETURN jsonb_build_object('miembros',v_miembros,'invitaciones',v_invitaciones);
END;
$$;

CREATE FUNCTION privado.equipo_modificar(p_tipo text,p_id bigint,p_usuario uuid,p_rol text,p_revocar boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_miembro record; v_admins bigint; v_global text;
BEGIN
  PERFORM privado.equipo_autorizar(p_tipo,p_id);
  PERFORM privado.equipo_bloquear(p_tipo,p_id,false);
  PERFORM privado.equipo_autorizar(p_tipo,p_id);
  IF NOT p_revocar AND (p_rol IS NULL OR p_rol NOT IN ('empleado','admin')) THEN
    RAISE EXCEPTION 'Rol de negocio inválido' USING ERRCODE='22023'; END IF;
  -- Resolver pertenencia antes de consultar/bloquear cualquier perfil ajeno.
  IF NOT (CASE p_tipo WHEN 'refaccionaria' THEN EXISTS (SELECT 1 FROM public.personal_refaccionaria
      WHERE usuario_id=p_usuario AND refaccionaria_id=p_id)
    ELSE EXISTS (SELECT 1 FROM public.personal_establecimiento
      WHERE usuario_id=p_usuario AND establecimiento_id=p_id) END) THEN
    RAISE EXCEPTION 'La membresía no existe en ese negocio' USING ERRCODE='22023'; END IF;
  SELECT rol INTO v_global FROM public.profiles WHERE id=p_usuario FOR UPDATE;
  IF v_global='superadmin' THEN RAISE EXCEPTION 'No se puede modificar a un superadmin' USING ERRCODE='22023'; END IF;
  IF p_tipo='refaccionaria' THEN
    SELECT rol_negocio,activo INTO v_miembro FROM public.personal_refaccionaria
      WHERE usuario_id=p_usuario AND refaccionaria_id=p_id FOR UPDATE;
    SELECT count(*) INTO v_admins FROM public.personal_refaccionaria WHERE refaccionaria_id=p_id AND activo AND rol_negocio='admin';
  ELSE
    SELECT rol_negocio,activo INTO v_miembro FROM public.personal_establecimiento
      WHERE usuario_id=p_usuario AND establecimiento_id=p_id FOR UPDATE;
    SELECT count(*) INTO v_admins FROM public.personal_establecimiento WHERE establecimiento_id=p_id AND activo AND rol_negocio='admin';
  END IF;
  IF v_miembro.rol_negocio IS NULL THEN RAISE EXCEPTION 'La membresía no existe en ese negocio' USING ERRCODE='22023'; END IF;
  IF v_miembro.activo AND v_miembro.rol_negocio='admin' AND (p_revocar OR p_rol<>'admin') AND v_admins<=1 THEN
    RAISE EXCEPTION 'El negocio debe conservar al menos un admin activo' USING ERRCODE='22023'; END IF;
  IF p_tipo='refaccionaria' THEN
    UPDATE public.personal_refaccionaria SET activo=CASE WHEN p_revocar THEN false ELSE activo END,
      rol_negocio=CASE WHEN p_revocar THEN rol_negocio ELSE p_rol END WHERE usuario_id=p_usuario AND refaccionaria_id=p_id;
  ELSE
    UPDATE public.personal_establecimiento SET activo=CASE WHEN p_revocar THEN false ELSE activo END,
      rol_negocio=CASE WHEN p_revocar THEN rol_negocio ELSE p_rol END WHERE usuario_id=p_usuario AND establecimiento_id=p_id;
  END IF;
  PERFORM privado.equipo_auditar(p_tipo,p_id,CASE WHEN p_revocar THEN 'revocar_personal_negocio' ELSE 'cambiar_rol_personal_negocio' END,
    p_usuario,jsonb_build_object('rol_anterior',v_miembro.rol_negocio,'rol_negocio',CASE WHEN p_revocar THEN v_miembro.rol_negocio ELSE p_rol END,
      'activo',CASE WHEN p_revocar THEN false ELSE v_miembro.activo END));
END;
$$;
CREATE FUNCTION public.negocio_cambiar_rol_personal(p_tipo text,p_negocio_id bigint,p_usuario_id uuid,p_rol text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT privado.equipo_modificar(p_tipo,p_negocio_id,p_usuario_id,p_rol,false);
$$;
CREATE FUNCTION public.negocio_revocar_personal(p_tipo text,p_negocio_id bigint,p_usuario_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT privado.equipo_modificar(p_tipo,p_negocio_id,p_usuario_id,NULL,true);
$$;

CREATE FUNCTION public.negocio_auditoria(p_tipo text,p_negocio_id bigint,p_limite integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_resultado jsonb;
BEGIN
  PERFORM privado.equipo_autorizar(p_tipo,p_negocio_id);
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Límite de auditoría inválido (1 a 100)' USING ERRCODE='22023'; END IF;
  -- Proyección deliberada: nunca detalle libre, tokens, hashes, notas, correos ni datos fiscales.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'ocurrido_en',a.ocurrido_en,'accion',a.accion,
    'rol_negocio',a.detalle->>'rol_negocio') ORDER BY a.ocurrido_en DESC,a.id DESC),'[]') INTO v_resultado
    FROM (SELECT * FROM public.auditoria_administrativa WHERE
      ((p_tipo='refaccionaria' AND refaccionaria_id=p_negocio_id) OR
       (p_tipo='establecimiento' AND establecimiento_id=p_negocio_id))
      AND accion IN ('invitar_personal','aceptar_invitacion','revocar_invitacion','cambiar_rol_personal_negocio',
        'revocar_personal_negocio','asignar_personal','revocar_personal','asignar_personal_establecimiento',
        'revocar_personal_establecimiento','publicar_negocio','despublicar_negocio','importar_inventario')
      ORDER BY ocurrido_en DESC,id DESC LIMIT p_limite) a;
  RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION privado.equipo_autorizar(text,bigint),privado.equipo_bloquear(text,bigint,boolean),
  privado.equipo_auditar(text,bigint,text,uuid,jsonb),privado.invitacion_validar(text,boolean),
  privado.perfil_aceptacion_invitacion(),privado.equipo_modificar(text,bigint,uuid,text,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.negocio_invitar(text,bigint,text,text,integer),public.invitacion_consultar(text),
  public.invitacion_aceptar(text),public.negocio_revocar_invitacion(uuid),public.negocio_personal(text,bigint),
  public.negocio_cambiar_rol_personal(text,bigint,uuid,text),public.negocio_revocar_personal(text,bigint,uuid),
  public.negocio_auditoria(text,bigint,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.negocio_invitar(text,bigint,text,text,integer),public.invitacion_consultar(text),
  public.invitacion_aceptar(text),public.negocio_revocar_invitacion(uuid),public.negocio_personal(text,bigint),
  public.negocio_cambiar_rol_personal(text,bigint,uuid,text),public.negocio_revocar_personal(text,bigint,uuid),
  public.negocio_auditoria(text,bigint,integer) TO authenticated;
COMMIT;
