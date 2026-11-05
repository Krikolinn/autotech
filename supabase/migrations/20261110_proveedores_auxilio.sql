-- SRV-1a: catálogo y declaraciones de prestadores independientes de auxilio vial.
-- Solo estructura y catálogo de plataforma: no crea proveedores ni disponibilidad.
-- No modifica establecimientos_servicio, su RLS, personal_refaccionaria ni checkout.
BEGIN;

CREATE TABLE public.categorias_servicio (
  clave text PRIMARY KEY,
  nombre text NOT NULL,
  apto_en_via boolean NOT NULL,
  requiere_remolque boolean NOT NULL DEFAULT false,
  activa boolean NOT NULL DEFAULT true,
  orden integer
);
INSERT INTO public.categorias_servicio (clave, nombre, apto_en_via, requiere_remolque, orden) VALUES
  ('cambio_llanta', 'Cambio de llanta', true, false, 1),
  ('bateria', 'Batería', true, false, 2),
  ('mecanica_movil_menor', 'Mecánica móvil menor', true, false, 3),
  ('diagnostico_presencial', 'Diagnóstico presencial', false, false, 4),
  ('grua', 'Grúa', false, true, 5),
  ('traslado_taller', 'Traslado a taller', false, true, 6),
  ('otro', 'Otro', false, false, 7);

CREATE TABLE public.personal_establecimiento (
  usuario_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  establecimiento_id bigint NOT NULL REFERENCES public.establecimientos_servicio(id) ON DELETE CASCADE,
  rol_negocio text NOT NULL DEFAULT 'empleado' CHECK (rol_negocio IN ('admin', 'empleado')),
  activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now(),
  creado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (usuario_id, establecimiento_id)
);
CREATE INDEX personal_establecimiento_establecimiento_idx
  ON public.personal_establecimiento (establecimiento_id);

CREATE TABLE public.capacidades_proveedor (
  establecimiento_id bigint NOT NULL REFERENCES public.establecimientos_servicio(id) ON DELETE CASCADE,
  categoria text NOT NULL REFERENCES public.categorias_servicio(clave),
  equipo_declarado text,
  notas text,
  activa boolean NOT NULL DEFAULT true,
  declarada_en timestamptz NOT NULL DEFAULT now(),
  declarada_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  verificada_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  verificada_en timestamptz,
  PRIMARY KEY (establecimiento_id, categoria)
);
CREATE TABLE public.cobertura_proveedor (
  establecimiento_id bigint PRIMARY KEY REFERENCES public.establecimientos_servicio(id) ON DELETE CASCADE,
  centro_lat double precision NOT NULL CHECK (centro_lat BETWEEN -90 AND 90),
  centro_lng double precision NOT NULL CHECK (centro_lng BETWEEN -180 AND 180),
  radio_km numeric NOT NULL CHECK (radio_km > 0 AND radio_km <= 100),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE TABLE public.disponibilidad_proveedor (
  id bigserial PRIMARY KEY,
  establecimiento_id bigint NOT NULL REFERENCES public.establecimientos_servicio(id) ON DELETE CASCADE,
  estado text NOT NULL CHECK (estado IN ('disponible', 'no_disponible')),
  declarada_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  declarada_en timestamptz NOT NULL DEFAULT now(),
  vigente_hasta timestamptz NOT NULL,
  CHECK (vigente_hasta > declarada_en)
);
CREATE INDEX disponibilidad_proveedor_reciente_idx
  ON public.disponibilidad_proveedor (establecimiento_id, declarada_en DESC, id DESC);

-- Se reutiliza el registro administrativo y su RLS de solo lectura superadmin.
-- IF NOT EXISTS: la reversión SRV conserva esta columna (auditoría histórica) y la migración debe poder reaplicarse.
ALTER TABLE public.auditoria_administrativa ADD COLUMN IF NOT EXISTS establecimiento_id bigint
  REFERENCES public.establecimientos_servicio(id) ON DELETE SET NULL;
INSERT INTO public.configuracion_publica (clave, valor) VALUES
  ('disponibilidad_horas_max', '4'), ('piloto_servicios', '{"activo": false}')
  ON CONFLICT (clave) DO NOTHING;

CREATE OR REPLACE FUNCTION privado.gestiona_establecimiento(p_establecimiento_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (SELECT privado.es_superadmin()) OR EXISTS (
    SELECT 1 FROM public.personal_establecimiento m JOIN public.profiles p ON p.id = m.usuario_id
    WHERE m.usuario_id = (SELECT auth.uid()) AND m.establecimiento_id = p_establecimiento_id
      AND m.activo AND p.rol IN ('empleado', 'admin_refaccionaria')
  );
$$;
CREATE OR REPLACE FUNCTION privado.administra_establecimiento(p_establecimiento_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (SELECT privado.es_superadmin()) OR EXISTS (
    SELECT 1 FROM public.personal_establecimiento m JOIN public.profiles p ON p.id = m.usuario_id
    WHERE m.usuario_id = (SELECT auth.uid()) AND m.establecimiento_id = p_establecimiento_id
      AND m.activo AND m.rol_negocio = 'admin' AND p.rol IN ('empleado', 'admin_refaccionaria')
  );
$$;

ALTER TABLE public.categorias_servicio ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_establecimiento ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.capacidades_proveedor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cobertura_proveedor ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disponibilidad_proveedor ENABLE ROW LEVEL SECURITY;
-- ALL incluye TRUNCATE y REFERENCES; no depender de los privilegios por defecto.
REVOKE ALL ON public.categorias_servicio, public.personal_establecimiento,
  public.capacidades_proveedor, public.cobertura_proveedor, public.disponibilidad_proveedor
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.disponibilidad_proveedor_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.categorias_servicio, public.capacidades_proveedor, public.cobertura_proveedor
  TO anon, authenticated;
GRANT SELECT ON public.personal_establecimiento, public.disponibilidad_proveedor TO authenticated;
CREATE POLICY categorias_servicio_lectura ON public.categorias_servicio
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY personal_establecimiento_lectura ON public.personal_establecimiento
  FOR SELECT TO authenticated
  USING (usuario_id = (SELECT auth.uid()) OR privado.administra_establecimiento(establecimiento_id));
-- Mismo criterio público de verificación del directorio, con exclusión explícita
-- de DEMO fuera de modo demo aun si la fila tiene verificado = true.
CREATE POLICY capacidades_proveedor_lectura ON public.capacidades_proveedor
  FOR SELECT TO anon, authenticated USING (activa AND EXISTS (
    SELECT 1 FROM public.establecimientos_servicio e WHERE e.id = establecimiento_id AND e.activo
      AND (NOT e.es_demo OR (SELECT public.modo_demo_activo()))
      AND (e.verificado OR (e.es_demo AND (SELECT public.modo_demo_activo())))
  ));
CREATE POLICY cobertura_proveedor_lectura ON public.cobertura_proveedor
  FOR SELECT TO anon, authenticated USING (EXISTS (
    SELECT 1 FROM public.establecimientos_servicio e WHERE e.id = establecimiento_id AND e.activo
      AND (NOT e.es_demo OR (SELECT public.modo_demo_activo()))
      AND (e.verificado OR (e.es_demo AND (SELECT public.modo_demo_activo())))
  ));
CREATE POLICY disponibilidad_proveedor_lectura ON public.disponibilidad_proveedor
  FOR SELECT TO authenticated USING (privado.gestiona_establecimiento(establecimiento_id));

CREATE OR REPLACE FUNCTION public.admin_guardar_categoria_servicio(
  p_clave text, p_nombre text, p_apto_en_via boolean,
  p_requiere_remolque boolean DEFAULT false, p_activa boolean DEFAULT true, p_orden integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_anterior jsonb;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  IF p_clave IS NULL OR btrim(p_clave) = '' OR p_nombre IS NULL OR btrim(p_nombre) = ''
     OR p_apto_en_via IS NULL OR p_requiere_remolque IS NULL OR p_activa IS NULL THEN
    RAISE EXCEPTION 'Categoría inválida' USING ERRCODE = '22023';
  END IF;
  SELECT to_jsonb(c) INTO v_anterior FROM public.categorias_servicio c WHERE clave = p_clave FOR UPDATE;
  INSERT INTO public.categorias_servicio (clave, nombre, apto_en_via, requiere_remolque, activa, orden)
    VALUES (p_clave, p_nombre, p_apto_en_via, p_requiere_remolque, p_activa, p_orden)
    ON CONFLICT (clave) DO UPDATE SET nombre = EXCLUDED.nombre, apto_en_via = EXCLUDED.apto_en_via,
      requiere_remolque = EXCLUDED.requiere_remolque, activa = EXCLUDED.activa, orden = EXCLUDED.orden;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, detalle)
    VALUES (auth.uid(), 'guardar_categoria_servicio', jsonb_build_object('anterior', v_anterior,
      'nueva', (SELECT to_jsonb(c) FROM public.categorias_servicio c WHERE clave = p_clave)));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_asignar_personal_establecimiento(
  p_usuario_id uuid, p_establecimiento_id bigint, p_rol_negocio text DEFAULT 'empleado')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_anterior text; v_nuevo text; v_reactivada boolean;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  SELECT p.rol INTO v_anterior FROM public.profiles p WHERE p.id = p_usuario_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El usuario no existe en profiles' USING ERRCODE = '22023'; END IF;
  IF p_usuario_id = auth.uid() THEN RAISE EXCEPTION 'No puedes asignarte personal a ti mismo' USING ERRCODE = '22023'; END IF;
  IF v_anterior = 'superadmin' THEN RAISE EXCEPTION 'No se puede modificar a un superadmin' USING ERRCODE = '22023'; END IF;
  IF p_rol_negocio IS NULL OR p_rol_negocio NOT IN ('admin', 'empleado') THEN
    RAISE EXCEPTION 'Rol de negocio inválido: usa admin o empleado' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.establecimientos_servicio WHERE id = p_establecimiento_id) THEN
    RAISE EXCEPTION 'El establecimiento no existe' USING ERRCODE = '22023';
  END IF;
  SELECT NOT m.activo INTO v_reactivada FROM public.personal_establecimiento m
    WHERE m.usuario_id = p_usuario_id AND m.establecimiento_id = p_establecimiento_id;
  UPDATE public.profiles SET rol = 'empleado' WHERE id = p_usuario_id AND rol = 'cliente';
  SELECT p.rol INTO v_nuevo FROM public.profiles p WHERE p.id = p_usuario_id;
  INSERT INTO public.personal_establecimiento (usuario_id, establecimiento_id, rol_negocio, activo, creado_por)
    VALUES (p_usuario_id, p_establecimiento_id, p_rol_negocio, true, auth.uid())
    ON CONFLICT (usuario_id, establecimiento_id) DO UPDATE
      SET rol_negocio = EXCLUDED.rol_negocio, activo = true, creado_por = EXCLUDED.creado_por;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, usuario_objetivo, establecimiento_id, detalle)
    VALUES (auth.uid(), 'asignar_personal_establecimiento', p_usuario_id, p_establecimiento_id,
      jsonb_build_object('rol_negocio', p_rol_negocio, 'rol_plataforma_anterior', v_anterior,
        'rol_plataforma_nuevo', v_nuevo, 'reactivada', coalesce(v_reactivada, false)));
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_revocar_personal_establecimiento(p_usuario_id uuid, p_establecimiento_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_rol text;
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  SELECT p.rol INTO v_rol FROM public.profiles p WHERE p.id = p_usuario_id FOR UPDATE;
  IF p_usuario_id = auth.uid() OR v_rol = 'superadmin' THEN
    RAISE EXCEPTION 'No se puede revocar personal a un superadmin' USING ERRCODE = '22023';
  END IF;
  UPDATE public.personal_establecimiento SET activo = false
    WHERE usuario_id = p_usuario_id AND establecimiento_id = p_establecimiento_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'La membresía no existe' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, usuario_objetivo, establecimiento_id, detalle)
    VALUES (auth.uid(), 'revocar_personal_establecimiento', p_usuario_id, p_establecimiento_id,
      jsonb_build_object('activo', false));
END;
$$;

-- Contrato JSON: [{categoria, equipo_declarado?, notas?, activa?}]. [] retira todas.
-- Rechaza campos de verificación; ninguna declaración se convierte en verificación.
CREATE OR REPLACE FUNCTION public.proveedor_guardar_capacidades(p_establecimiento_id bigint, p_capacidades jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_cap jsonb; v_clave text; v_categorias text[] := '{}'; v_anteriores jsonb;
BEGIN
  IF NOT privado.administra_establecimiento(p_establecimiento_id) THEN
    RAISE EXCEPTION 'No administras el establecimiento' USING ERRCODE = '42501';
  END IF;
  -- Serializa reemplazos y verificaciones sobre el mismo proveedor.
  PERFORM 1 FROM public.establecimientos_servicio WHERE id = p_establecimiento_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El establecimiento no existe' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(p_capacidades) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Capacidades debe ser un arreglo' USING ERRCODE = '22023';
  END IF;
  FOR v_cap IN SELECT value FROM jsonb_array_elements(p_capacidades) LOOP
    IF jsonb_typeof(v_cap) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Capacidad inválida' USING ERRCODE = '22023';
    END IF;
    FOR v_clave IN SELECT jsonb_object_keys(v_cap) LOOP
      IF v_clave NOT IN ('categoria', 'equipo_declarado', 'notas', 'activa') THEN
        RAISE EXCEPTION 'Campo de capacidad no permitido: %', v_clave USING ERRCODE = '22023';
      END IF;
    END LOOP;
    IF jsonb_typeof(v_cap -> 'categoria') IS DISTINCT FROM 'string'
       OR NOT EXISTS (SELECT 1 FROM public.categorias_servicio WHERE clave = v_cap ->> 'categoria')
       OR (v_cap ->> 'categoria') = ANY (v_categorias)
       OR (v_cap ? 'equipo_declarado' AND jsonb_typeof(v_cap -> 'equipo_declarado') NOT IN ('string', 'null'))
       OR (v_cap ? 'notas' AND jsonb_typeof(v_cap -> 'notas') NOT IN ('string', 'null'))
       OR (v_cap ? 'activa' AND jsonb_typeof(v_cap -> 'activa') IS DISTINCT FROM 'boolean') THEN
      RAISE EXCEPTION 'Categoría repetida, inexistente o datos inválidos' USING ERRCODE = '22023';
    END IF;
    v_categorias := array_append(v_categorias, v_cap ->> 'categoria');
  END LOOP;
  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY categoria), '[]') INTO v_anteriores
    FROM public.capacidades_proveedor c WHERE establecimiento_id = p_establecimiento_id;
  DELETE FROM public.capacidades_proveedor
    WHERE establecimiento_id = p_establecimiento_id AND NOT (categoria = ANY (v_categorias));
  INSERT INTO public.capacidades_proveedor AS c
    (establecimiento_id, categoria, equipo_declarado, notas, activa, declarada_en, declarada_por)
    SELECT p_establecimiento_id, x ->> 'categoria', x ->> 'equipo_declarado', x ->> 'notas',
      coalesce((x ->> 'activa')::boolean, true), clock_timestamp(), auth.uid()
    FROM jsonb_array_elements(p_capacidades) x WHERE true
    ON CONFLICT (establecimiento_id, categoria) DO UPDATE SET
      equipo_declarado = EXCLUDED.equipo_declarado, notas = EXCLUDED.notas, activa = EXCLUDED.activa,
      declarada_en = EXCLUDED.declarada_en, declarada_por = EXCLUDED.declarada_por,
      verificada_por = CASE WHEN c.equipo_declarado IS NOT DISTINCT FROM EXCLUDED.equipo_declarado THEN c.verificada_por END,
      verificada_en = CASE WHEN c.equipo_declarado IS NOT DISTINCT FROM EXCLUDED.equipo_declarado THEN c.verificada_en END;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, establecimiento_id, detalle)
    VALUES (auth.uid(), 'guardar_capacidades_proveedor', p_establecimiento_id,
      jsonb_build_object('anteriores', v_anteriores, 'declaradas', p_capacidades));
END;
$$;
CREATE OR REPLACE FUNCTION public.admin_verificar_capacidad(
  p_establecimiento_id bigint, p_categoria text, p_verificada boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  IF p_verificada IS NULL THEN RAISE EXCEPTION 'Verificación inválida' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.establecimientos_servicio WHERE id = p_establecimiento_id FOR UPDATE;
  UPDATE public.capacidades_proveedor
    SET verificada_por = CASE WHEN p_verificada THEN auth.uid() END,
        verificada_en = CASE WHEN p_verificada THEN clock_timestamp() END
    WHERE establecimiento_id = p_establecimiento_id AND categoria = p_categoria;
  IF NOT FOUND THEN RAISE EXCEPTION 'La capacidad no existe' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, establecimiento_id, detalle)
    VALUES (auth.uid(), 'verificar_capacidad', p_establecimiento_id,
      jsonb_build_object('categoria', p_categoria, 'verificada', p_verificada));
END;
$$;

-- El radio es obligatorio. Solo el par de coordenadas omitido usa la base del negocio.
CREATE OR REPLACE FUNCTION public.proveedor_guardar_cobertura(
  p_establecimiento_id bigint, p_radio_km numeric,
  p_centro_lat double precision DEFAULT NULL, p_centro_lng double precision DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_lat double precision; v_lng double precision;
BEGIN
  IF NOT privado.administra_establecimiento(p_establecimiento_id) THEN
    RAISE EXCEPTION 'No administras el establecimiento' USING ERRCODE = '42501';
  END IF;
  SELECT latitud, longitud INTO v_lat, v_lng FROM public.establecimientos_servicio
    WHERE id = p_establecimiento_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El establecimiento no existe' USING ERRCODE = '22023'; END IF;
  IF p_centro_lat IS NOT NULL OR p_centro_lng IS NOT NULL THEN
    v_lat := p_centro_lat; v_lng := p_centro_lng;
  END IF;
  IF NOT privado.coordenada_valida(v_lat, v_lng) OR p_radio_km IS NULL
     OR NOT (p_radio_km > 0 AND p_radio_km <= 100) THEN
    RAISE EXCEPTION 'Centro o radio de cobertura inválido' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.cobertura_proveedor (establecimiento_id, centro_lat, centro_lng, radio_km, actualizado_en, actualizado_por)
    VALUES (p_establecimiento_id, v_lat, v_lng, p_radio_km, clock_timestamp(), auth.uid())
    ON CONFLICT (establecimiento_id) DO UPDATE SET centro_lat = EXCLUDED.centro_lat, centro_lng = EXCLUDED.centro_lng,
      radio_km = EXCLUDED.radio_km, actualizado_en = EXCLUDED.actualizado_en, actualizado_por = EXCLUDED.actualizado_por;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, establecimiento_id, detalle)
    VALUES (auth.uid(), 'guardar_cobertura_proveedor', p_establecimiento_id,
      jsonb_build_object('centro_lat', v_lat, 'centro_lng', v_lng, 'radio_km', p_radio_km));
END;
$$;

CREATE OR REPLACE FUNCTION public.proveedor_declarar_disponibilidad(
  p_establecimiento_id bigint, p_estado text, p_horas numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_max numeric; v_ahora timestamptz;
BEGIN
  IF NOT privado.gestiona_establecimiento(p_establecimiento_id) THEN
    RAISE EXCEPTION 'No gestionas el establecimiento' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.establecimientos_servicio WHERE id = p_establecimiento_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El establecimiento no existe' USING ERRCODE = '22023'; END IF;
  SELECT privado.json_numero(jsonb_build_object('maximo', valor), 'maximo') INTO v_max
    FROM public.configuracion_publica WHERE clave = 'disponibilidad_horas_max';
  IF v_max IS NULL OR v_max::text IN ('NaN', 'Infinity', '-Infinity') OR v_max < 0.25 THEN
    RAISE EXCEPTION 'Configuración de disponibilidad inválida' USING ERRCODE = '22023';
  END IF;
  IF p_estado IS NULL OR p_estado NOT IN ('disponible', 'no_disponible') OR p_horas IS NULL
     OR p_horas::text IN ('NaN', 'Infinity', '-Infinity') OR NOT (p_horas BETWEEN 0.25 AND v_max) THEN
    RAISE EXCEPTION 'Estado u horas de disponibilidad inválidos' USING ERRCODE = '22023';
  END IF;
  -- Después de tomar el bloqueo, para que el orden refleje declaraciones efectivas.
  v_ahora := clock_timestamp();
  INSERT INTO public.disponibilidad_proveedor (establecimiento_id, estado, declarada_por, declarada_en, vigente_hasta)
    VALUES (p_establecimiento_id, p_estado, auth.uid(), v_ahora, v_ahora + p_horas::double precision * interval '1 hour');
  INSERT INTO public.auditoria_administrativa (actor_id, accion, establecimiento_id, detalle)
    VALUES (auth.uid(), 'declarar_disponibilidad_proveedor', p_establecimiento_id,
      jsonb_build_object('estado', p_estado, 'horas', p_horas));
END;
$$;

-- Nunca resucita una declaración anterior: se evalúa solo la última, aun si venció.
-- NULL significa que no existe declaración vigente (incluye las vencidas).
CREATE OR REPLACE FUNCTION privado.disponibilidad_vigente(p_establecimiento_id bigint)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN d.declarada_en <= now() AND d.vigente_hasta > now() THEN d.estado END
    FROM public.disponibilidad_proveedor d WHERE d.establecimiento_id = p_establecimiento_id
    ORDER BY d.declarada_en DESC, d.id DESC LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION privado.en_zona_piloto(p_lat double precision, p_lng double precision)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_cfg jsonb; v_lat double precision; v_lng double precision; v_radio numeric;
BEGIN
  SELECT valor INTO v_cfg FROM public.configuracion_publica WHERE clave = 'piloto_servicios';
  IF v_cfg -> 'activo' IS DISTINCT FROM 'true'::jsonb THEN RETURN true; END IF;
  -- Piloto activo sin zona válida: cerrado, no se inventa una ubicación de respaldo.
  v_lat := privado.json_numero(v_cfg, 'centro_lat');
  v_lng := privado.json_numero(v_cfg, 'centro_lng');
  v_radio := privado.json_numero(v_cfg, 'radio_km');
  IF NOT privado.coordenada_valida(p_lat, p_lng) OR NOT privado.coordenada_valida(v_lat, v_lng)
     OR v_radio IS NULL OR v_radio::text IN ('NaN', 'Infinity', '-Infinity') OR v_radio <= 0 THEN
    RETURN false;
  END IF;
  RETURN privado.distancia_km(v_lat, v_lng, p_lat, p_lng) <= v_radio;
END;
$$;

CREATE OR REPLACE FUNCTION public.proveedores_en_cobertura(
  p_categoria text, p_lat double precision, p_lng double precision)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_proveedores jsonb; v_demo boolean := (SELECT public.modo_demo_activo());
BEGIN
  IF NOT privado.coordenada_valida(p_lat, p_lng)
     OR NOT EXISTS (SELECT 1 FROM public.categorias_servicio WHERE clave = p_categoria AND activa) THEN
    RAISE EXCEPTION 'Categoría o coordenadas inválidas' USING ERRCODE = '22023';
  END IF;
  IF NOT privado.en_zona_piloto(p_lat, p_lng) THEN
    RETURN jsonb_build_object('fuera_de_zona', true, 'proveedores', '[]'::jsonb);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    -- Un proveedor DEMO nunca se presenta como verificado, aunque la fila lo indique.
    'id', e.id, 'nombre', e.nombre, 'tipo', e.tipo, 'es_demo', e.es_demo,
    'verificado', coalesce(e.verificado, false) AND NOT coalesce(e.es_demo, false),
    'capacidad_verificada', c.verificada_por IS NOT NULL AND c.verificada_en IS NOT NULL AND NOT coalesce(e.es_demo, false),
    'distancia_km', km.distancia, 'tipo_distancia', 'recta',
    'disponibilidad', coalesce(d.estado_vigente, CASE WHEN d.id IS NULL THEN 'sin_declarar' ELSE 'no_disponible' END),
    'disponible_hasta', CASE WHEN d.estado_vigente = 'disponible' THEN d.vigente_hasta END
  ) ORDER BY coalesce(d.estado_vigente = 'disponible', false) DESC, km.distancia, e.id), '[]') INTO v_proveedores
  FROM public.establecimientos_servicio e
  JOIN public.capacidades_proveedor c ON c.establecimiento_id = e.id AND c.categoria = p_categoria AND c.activa
  JOIN public.cobertura_proveedor co ON co.establecimiento_id = e.id
  -- La distancia es desde el centro declarado de cobertura al punto consultado.
  CROSS JOIN LATERAL (SELECT privado.distancia_km(co.centro_lat, co.centro_lng, p_lat, p_lng) AS distancia) km
  LEFT JOIN LATERAL (
    SELECT dp.id, dp.vigente_hasta, privado.disponibilidad_vigente(e.id) AS estado_vigente
    FROM public.disponibilidad_proveedor dp WHERE dp.establecimiento_id = e.id
    ORDER BY dp.declarada_en DESC, dp.id DESC LIMIT 1
  ) d ON true
  WHERE e.activo AND (NOT e.es_demo OR v_demo) AND (e.verificado OR (e.es_demo AND v_demo))
    AND km.distancia <= co.radio_km;
  RETURN jsonb_build_object('fuera_de_zona', false, 'proveedores', v_proveedores);
END;
$$;

REVOKE ALL ON FUNCTION privado.gestiona_establecimiento(bigint), privado.administra_establecimiento(bigint),
  privado.disponibilidad_vigente(bigint), privado.en_zona_piloto(double precision, double precision)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION privado.gestiona_establecimiento(bigint), privado.administra_establecimiento(bigint)
  TO authenticated;
-- Los otros helpers privados solo se usan dentro de SECURITY DEFINER.
REVOKE ALL ON FUNCTION public.admin_guardar_categoria_servicio(text, text, boolean, boolean, boolean, integer),
  public.admin_asignar_personal_establecimiento(uuid, bigint, text), public.admin_revocar_personal_establecimiento(uuid, bigint),
  public.proveedor_guardar_capacidades(bigint, jsonb), public.admin_verificar_capacidad(bigint, text, boolean),
  public.proveedor_guardar_cobertura(bigint, numeric, double precision, double precision),
  public.proveedor_declarar_disponibilidad(bigint, text, numeric),
  public.proveedores_en_cobertura(text, double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_guardar_categoria_servicio(text, text, boolean, boolean, boolean, integer),
  public.admin_asignar_personal_establecimiento(uuid, bigint, text), public.admin_revocar_personal_establecimiento(uuid, bigint),
  public.proveedor_guardar_capacidades(bigint, jsonb), public.admin_verificar_capacidad(bigint, text, boolean),
  public.proveedor_guardar_cobertura(bigint, numeric, double precision, double precision),
  public.proveedor_declarar_disponibilidad(bigint, text, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.proveedores_en_cobertura(text, double precision, double precision) TO anon, authenticated;
COMMIT;
