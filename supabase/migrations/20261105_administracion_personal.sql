-- NEG-5: administración centralizada de personal con auditoría.
-- Sin semillas. Aplicar completa en una transacción.
BEGIN;

CREATE TABLE IF NOT EXISTS public.auditoria_administrativa (
  id bigserial PRIMARY KEY,
  ocurrido_en timestamptz NOT NULL DEFAULT now(),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  accion text NOT NULL,
  usuario_objetivo uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  refaccionaria_id bigint REFERENCES public.refaccionarias(id) ON DELETE SET NULL,
  detalle jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS auditoria_administrativa_ocurrido_en_idx
  ON public.auditoria_administrativa (ocurrido_en DESC);
ALTER TABLE public.auditoria_administrativa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auditoria_administrativa FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.auditoria_administrativa_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.auditoria_administrativa TO authenticated;
DROP POLICY IF EXISTS auditoria_select_superadmin ON public.auditoria_administrativa;
CREATE POLICY auditoria_select_superadmin ON public.auditoria_administrativa
  FOR SELECT TO authenticated USING ((SELECT privado.es_superadmin()));

-- Conserva el trigger existente. INVOKER permite observar el rol de la RPC.
CREATE OR REPLACE FUNCTION privado.proteger_rol_perfil()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.rol := 'cliente';
  ELSIF NEW.rol IS DISTINCT FROM OLD.rol THEN
    IF current_user IN ('anon', 'authenticated')
       OR NEW.id = auth.uid()
       OR OLD.rol IS NULL OR NEW.rol IS NULL
       OR OLD.rol NOT IN ('cliente', 'empleado', 'admin_refaccionaria')
       OR NEW.rol NOT IN ('cliente', 'empleado', 'admin_refaccionaria') THEN
      NEW.rol := OLD.rol;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_buscar_usuario(p_email text)
RETURNS TABLE(usuario_id uuid, email text, nombre text, rol text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT p.id, p.email, p.full_name, p.rol FROM public.profiles p
    WHERE lower(p.email) = lower(p_email) ORDER BY p.id LIMIT 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_listar_personal(p_refaccionaria_id bigint DEFAULT NULL)
RETURNS TABLE(usuario_id uuid, email text, nombre text, rol_plataforma text,
  refaccionaria_id bigint, refaccionaria text, rol_negocio text, activo boolean, creado_en timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT m.usuario_id, p.email, p.full_name, p.rol,
    m.refaccionaria_id, r.nombre_comercial, m.rol_negocio, m.activo, m.creado_en
    FROM public.personal_refaccionaria m
    JOIN public.profiles p ON p.id = m.usuario_id
    JOIN public.refaccionarias r ON r.id = m.refaccionaria_id
    WHERE p_refaccionaria_id IS NULL OR m.refaccionaria_id = p_refaccionaria_id
    ORDER BY m.refaccionaria_id, m.usuario_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_asignar_personal(
  p_usuario_id uuid, p_refaccionaria_id bigint, p_rol_negocio text DEFAULT 'empleado')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_anterior text;
  v_nuevo text;
  v_reactivada boolean;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  SELECT p.rol INTO v_anterior FROM public.profiles p WHERE p.id = p_usuario_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El usuario no existe en profiles' USING ERRCODE = '22023'; END IF;
  IF p_usuario_id = auth.uid() THEN RAISE EXCEPTION 'No puedes asignarte personal a ti mismo' USING ERRCODE = '22023'; END IF;
  IF v_anterior = 'superadmin' THEN RAISE EXCEPTION 'No se puede modificar a un superadmin' USING ERRCODE = '22023'; END IF;
  IF p_rol_negocio IS NULL OR p_rol_negocio NOT IN ('admin', 'empleado') THEN
    RAISE EXCEPTION 'Rol de negocio inválido: usa admin o empleado' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.refaccionarias r WHERE r.id = p_refaccionaria_id) THEN
    RAISE EXCEPTION 'La refaccionaria no existe' USING ERRCODE = '22023';
  END IF;
  SELECT NOT m.activo INTO v_reactivada FROM public.personal_refaccionaria m
    WHERE m.usuario_id = p_usuario_id AND m.refaccionaria_id = p_refaccionaria_id;
  UPDATE public.profiles SET rol = 'empleado' WHERE id = p_usuario_id AND rol = 'cliente';
  SELECT p.rol INTO v_nuevo FROM public.profiles p WHERE p.id = p_usuario_id;
  INSERT INTO public.personal_refaccionaria (usuario_id, refaccionaria_id, rol_negocio, activo, creado_por)
    VALUES (p_usuario_id, p_refaccionaria_id, p_rol_negocio, true, auth.uid())
    ON CONFLICT (usuario_id, refaccionaria_id) DO UPDATE
      SET rol_negocio = EXCLUDED.rol_negocio, activo = true, creado_por = EXCLUDED.creado_por;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, usuario_objetivo, refaccionaria_id, detalle)
    VALUES (auth.uid(), 'asignar_personal', p_usuario_id, p_refaccionaria_id,
      jsonb_build_object('rol_negocio', p_rol_negocio, 'rol_plataforma_anterior', v_anterior,
        'rol_plataforma_nuevo', v_nuevo, 'reactivada', coalesce(v_reactivada, false)));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_revocar_personal(p_usuario_id uuid, p_refaccionaria_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_rol text;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  SELECT p.rol INTO v_rol FROM public.profiles p WHERE p.id = p_usuario_id FOR UPDATE;
  IF p_usuario_id = auth.uid() OR v_rol = 'superadmin' THEN
    RAISE EXCEPTION 'No se puede revocar personal a un superadmin' USING ERRCODE = '22023';
  END IF;
  UPDATE public.personal_refaccionaria SET activo = false
    WHERE usuario_id = p_usuario_id AND refaccionaria_id = p_refaccionaria_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'La membresía no existe' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, usuario_objetivo, refaccionaria_id, detalle)
    VALUES (auth.uid(), 'revocar_personal', p_usuario_id, p_refaccionaria_id,
      jsonb_build_object('activo', false));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_buscar_usuario(text), public.admin_listar_personal(bigint),
  public.admin_asignar_personal(uuid, bigint, text), public.admin_revocar_personal(uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_buscar_usuario(text), public.admin_listar_personal(bigint),
  public.admin_asignar_personal(uuid, bigint, text), public.admin_revocar_personal(uuid, bigint) TO authenticated;
COMMIT;
