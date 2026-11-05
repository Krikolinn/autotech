-- SRV-1b, bloques 1 y 2: solicitudes, ofertas e historial. Solo SQL local.
BEGIN;

-- PROVISIONAL: vigencias en minutos y límite de creaciones por cliente/hora.
INSERT INTO public.configuracion_publica (clave, valor) VALUES
  ('solicitud_servicio_minutos', '60'), ('oferta_servicio_minutos', '30'),
  ('solicitudes_servicio_por_hora', '3'),
  ('retencion_ubicacion_dias', '30') ON CONFLICT (clave) DO NOTHING;

CREATE TABLE public.solicitudes_servicio (
  id bigserial PRIMARY KEY,
  cliente_id uuid NOT NULL REFERENCES auth.users(id),
  categoria text NOT NULL REFERENCES public.categorias_servicio(clave),
  descripcion text NOT NULL CHECK (char_length(btrim(descripcion)) BETWEEN 3 AND 1000),
  latitud double precision NOT NULL,
  longitud double precision NOT NULL,
  referencia_ubicacion text CHECK (char_length(referencia_ubicacion) <= 300),
  en_via_rapida boolean NOT NULL,
  hay_peligro boolean NOT NULL,
  estado text NOT NULL CHECK (estado IN ('abierta', 'con_ofertas', 'aceptada', 'en_camino',
    'en_servicio', 'completada', 'cancelada_cliente', 'cancelada_proveedor', 'sin_cobertura', 'vencida')),
  motivo_estado text,
  establecimiento_id bigint REFERENCES public.establecimientos_servicio(id),
  oferta_aceptada_id bigint,
  es_demo boolean NOT NULL,
  creada_en timestamptz NOT NULL DEFAULT now(),
  expira_en timestamptz NOT NULL,
  aceptada_en timestamptz,
  completada_en timestamptz,
  cobro_reportado boolean,
  ubicacion_minimizada_en timestamptz,
  CHECK (privado.coordenada_valida(latitud, longitud)),
  CHECK (estado NOT IN ('aceptada', 'en_camino', 'en_servicio', 'completada')
    OR (establecimiento_id IS NOT NULL AND oferta_aceptada_id IS NOT NULL))
);
CREATE INDEX solicitudes_servicio_cliente_idx ON public.solicitudes_servicio (cliente_id, creada_en DESC);
CREATE INDEX solicitudes_servicio_abiertas_idx ON public.solicitudes_servicio (estado)
  WHERE estado IN ('abierta', 'con_ofertas');
CREATE INDEX solicitudes_servicio_establecimiento_idx ON public.solicitudes_servicio (establecimiento_id);

CREATE TABLE public.ofertas_servicio (
  id bigserial PRIMARY KEY,
  solicitud_id bigint NOT NULL REFERENCES public.solicitudes_servicio(id),
  establecimiento_id bigint NOT NULL REFERENCES public.establecimientos_servicio(id),
  -- MXN: TOTAL que pagará el cliente directamente al prestador; nunca se agrega IVA encima.
  -- El régimen fiscal y la obligación de trasladar IVA los declara el prestador; AutoTech no los determina.
  precio numeric(12,2) NOT NULL CHECK (precio > 0 AND precio <= 100000),
  traslada_iva boolean NOT NULL,
  importe_neto numeric(12,2) NOT NULL CHECK (importe_neto > 0),
  iva numeric(12,2) NOT NULL CHECK (iva >= 0),
  tasa_iva numeric(6,5),
  CHECK (importe_neto + iva = precio),
  CHECK ((traslada_iva AND tasa_iva IS NOT NULL)
    OR (NOT traslada_iva AND iva = 0 AND tasa_iva IS NULL)),
  alcance text NOT NULL CHECK (char_length(btrim(alcance)) BETWEEN 3 AND 500),
  -- Estimado declarado por el prestador; NULL = no declarado.
  tiempo_estimado_min integer CHECK (tiempo_estimado_min BETWEEN 1 AND 600),
  condiciones text CHECK (char_length(condiciones) <= 500),
  estado text NOT NULL CHECK (estado IN ('enviada', 'aceptada', 'rechazada', 'retirada', 'vencida', 'descartada')),
  creada_por uuid REFERENCES auth.users(id),
  creada_en timestamptz NOT NULL DEFAULT now(),
  expira_en timestamptz NOT NULL,
  cerrada_en timestamptz
);
ALTER TABLE public.solicitudes_servicio ADD CONSTRAINT solicitudes_servicio_oferta_aceptada_fk
  FOREIGN KEY (oferta_aceptada_id) REFERENCES public.ofertas_servicio(id);
CREATE UNIQUE INDEX ofertas_servicio_enviada_unica_idx
  ON public.ofertas_servicio (solicitud_id, establecimiento_id) WHERE estado = 'enviada';
CREATE UNIQUE INDEX ofertas_servicio_aceptada_unica_idx
  ON public.ofertas_servicio (solicitud_id) WHERE estado = 'aceptada';
CREATE INDEX ofertas_servicio_solicitud_idx ON public.ofertas_servicio (solicitud_id);

-- Solo estado y cerrada_en pueden cambiar, incluso mediante SQL del propietario.
CREATE FUNCTION privado.proteger_oferta_servicio()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (to_jsonb(NEW) - 'estado' - 'cerrada_en') IS DISTINCT FROM
     (to_jsonb(OLD) - 'estado' - 'cerrada_en') THEN
    RAISE EXCEPTION 'Los términos de la oferta son inmutables'
      USING ERRCODE = '22023', HINT = 'oferta_inmutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER oferta_servicio_inmutable BEFORE UPDATE ON public.ofertas_servicio
  FOR EACH ROW EXECUTE FUNCTION privado.proteger_oferta_servicio();

CREATE FUNCTION privado.proteger_asignacion_servicio()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF ROW(NEW.cliente_id, NEW.categoria, NEW.es_demo, NEW.creada_en) IS DISTINCT FROM
     ROW(OLD.cliente_id, OLD.categoria, OLD.es_demo, OLD.creada_en)
    OR (OLD.oferta_aceptada_id IS NOT NULL AND NEW.oferta_aceptada_id IS DISTINCT FROM OLD.oferta_aceptada_id)
    OR (OLD.establecimiento_id IS NOT NULL AND NEW.establecimiento_id IS DISTINCT FROM OLD.establecimiento_id) THEN
    RAISE EXCEPTION 'La identidad y la asignación de la solicitud son inmutables'
      USING ERRCODE = '22023', HINT = 'asignacion_inmutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER asignacion_servicio_inmutable BEFORE UPDATE ON public.solicitudes_servicio
  FOR EACH ROW EXECUTE FUNCTION privado.proteger_asignacion_servicio();

CREATE TABLE public.historial_solicitud_servicio (
  id bigserial PRIMARY KEY,
  solicitud_id bigint NOT NULL REFERENCES public.solicitudes_servicio(id),
  estado_anterior text,
  estado_nuevo text NOT NULL,
  actor_id uuid REFERENCES auth.users(id),
  motivo text,
  ocurrido_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX historial_solicitud_servicio_solicitud_idx
  ON public.historial_solicitud_servicio (solicitud_id, id);

CREATE TABLE privado.transiciones_solicitud_servicio (
  estado_anterior text NOT NULL,
  estado_nuevo text NOT NULL,
  PRIMARY KEY (estado_anterior, estado_nuevo)
);
INSERT INTO privado.transiciones_solicitud_servicio VALUES
  ('abierta', 'con_ofertas'), ('abierta', 'aceptada'), ('abierta', 'cancelada_cliente'), ('abierta', 'vencida'),
  ('con_ofertas', 'abierta'), ('con_ofertas', 'aceptada'), ('con_ofertas', 'cancelada_cliente'), ('con_ofertas', 'vencida'),
  ('aceptada', 'en_camino'), ('aceptada', 'cancelada_cliente'), ('aceptada', 'cancelada_proveedor'),
  ('en_camino', 'en_servicio'), ('en_camino', 'cancelada_cliente'), ('en_camino', 'cancelada_proveedor'),
  -- Reservada al bloque 4; ninguna RPC de este bloque permite completarla.
  ('en_servicio', 'completada'), ('en_servicio', 'cancelada_proveedor');

ALTER TABLE public.solicitudes_servicio ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ofertas_servicio ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historial_solicitud_servicio ENABLE ROW LEVEL SECURITY;
ALTER TABLE privado.transiciones_solicitud_servicio ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.solicitudes_servicio, public.ofertas_servicio,
  public.historial_solicitud_servicio, privado.transiciones_solicitud_servicio FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.solicitudes_servicio_id_seq, public.ofertas_servicio_id_seq,
  public.historial_solicitud_servicio_id_seq FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION privado.configuracion_solicitud_servicio(p_clave text)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_valor numeric; v_tipo text;
BEGIN
  SELECT privado.json_numero(jsonb_build_object('valor', valor), 'valor'), jsonb_typeof(valor) INTO v_valor, v_tipo
    FROM public.configuracion_publica WHERE clave = p_clave;
  IF v_tipo IS DISTINCT FROM 'number' OR v_valor IS NULL OR v_valor::text IN ('NaN', 'Infinity', '-Infinity')
     OR v_valor <= 0 OR v_valor > 2147483647 OR v_valor <> trunc(v_valor) THEN
    RAISE EXCEPTION 'Configuración de solicitudes inválida: %', p_clave
      USING ERRCODE = '22023', HINT = 'configuracion_invalida';
  END IF;
  RETURN v_valor::integer;
END;
$$;

CREATE OR REPLACE FUNCTION privado.puede_ver_solicitud_servicio(p_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.solicitudes_servicio s WHERE s.id = p_id
    AND (s.cliente_id = (SELECT auth.uid()) OR (SELECT privado.es_superadmin())
      OR privado.gestiona_establecimiento(s.establecimiento_id)));
$$;
GRANT SELECT ON public.solicitudes_servicio, public.ofertas_servicio, public.historial_solicitud_servicio TO authenticated;
CREATE POLICY solicitudes_servicio_lectura ON public.solicitudes_servicio FOR SELECT TO authenticated
  USING (cliente_id = (SELECT auth.uid()) OR (SELECT privado.es_superadmin())
    OR (estado IN ('aceptada', 'en_camino', 'en_servicio')
      AND privado.gestiona_establecimiento(establecimiento_id)));
CREATE POLICY ofertas_servicio_lectura ON public.ofertas_servicio FOR SELECT TO authenticated
  USING ((SELECT privado.es_superadmin()) OR privado.gestiona_establecimiento(establecimiento_id)
    OR EXISTS (SELECT 1 FROM public.solicitudes_servicio s
      WHERE s.id = solicitud_id AND s.cliente_id = (SELECT auth.uid())));
CREATE POLICY historial_solicitud_servicio_lectura ON public.historial_solicitud_servicio FOR SELECT TO authenticated
  USING (privado.puede_ver_solicitud_servicio(solicitud_id));

CREATE OR REPLACE FUNCTION privado.cambiar_estado_solicitud(p_id bigint, p_estado text, p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_anterior text;
BEGIN
  SELECT estado INTO v_anterior FROM public.solicitudes_servicio WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM privado.transiciones_solicitud_servicio t
    WHERE t.estado_anterior = v_anterior AND t.estado_nuevo = p_estado) THEN
    RAISE EXCEPTION 'Transición de solicitud no permitida: % → %', v_anterior, p_estado
      USING ERRCODE = '22023', HINT = 'transicion_invalida';
  END IF;
  IF v_anterior = 'con_ofertas' AND p_estado = 'abierta' AND EXISTS (
    SELECT 1 FROM public.ofertas_servicio WHERE solicitud_id = p_id AND estado = 'enviada' AND expira_en > clock_timestamp()) THEN
    RAISE EXCEPTION 'La solicitud aún tiene ofertas vigentes' USING ERRCODE = '22023', HINT = 'ofertas_vigentes';
  END IF;
  UPDATE public.solicitudes_servicio SET estado = p_estado, motivo_estado = p_motivo WHERE id = p_id;
  INSERT INTO public.historial_solicitud_servicio (solicitud_id, estado_anterior, estado_nuevo, actor_id, motivo)
    VALUES (p_id, v_anterior, p_estado, auth.uid(), p_motivo);
END;
$$;

-- Criterio compartido para clasificar la solicitud antes de insertarla y reevaluarla después.
CREATE OR REPLACE FUNCTION privado.proveedor_elegible_punto(
  p_est bigint, p_categoria text, p_lat double precision, p_lng double precision,
  p_es_demo boolean, p_exigir_disponible boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.establecimientos_servicio e
    JOIN public.capacidades_proveedor c ON c.establecimiento_id = e.id AND c.activa AND c.categoria = p_categoria
    JOIN public.cobertura_proveedor co ON co.establecimiento_id = e.id
    WHERE e.id = p_est AND e.activo
      AND ((e.es_demo AND p_es_demo AND (SELECT public.modo_demo_activo()))
        OR (NOT e.es_demo AND e.verificado))
      AND privado.distancia_km(co.centro_lat, co.centro_lng, p_lat, p_lng) <= co.radio_km
      AND (NOT p_exigir_disponible OR privado.disponibilidad_vigente(e.id) = 'disponible'));
$$;

CREATE OR REPLACE FUNCTION privado.proveedor_elegible(p_est bigint, p_sol bigint, p_exigir_disponible boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.solicitudes_servicio s WHERE s.id = p_sol
    AND privado.proveedor_elegible_punto(p_est, s.categoria, s.latitud, s.longitud, s.es_demo, p_exigir_disponible));
$$;

CREATE OR REPLACE FUNCTION privado.evento_oferta_servicio(p_sol bigint, p_oferta bigint, p_evento text, p_motivo text DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.historial_solicitud_servicio (solicitud_id, estado_anterior, estado_nuevo, actor_id, motivo)
    SELECT id, estado, estado, auth.uid(), 'oferta #' || p_oferta || ' ' || p_evento
      || CASE WHEN p_motivo IS NULL THEN '' ELSE ': ' || p_motivo END
    FROM public.solicitudes_servicio WHERE id = p_sol;
$$;

CREATE OR REPLACE FUNCTION privado.vencer_solicitudes_servicio(p_solicitud_id bigint DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sol record; v_oferta bigint; v_total integer := 0;
BEGIN
  -- Con id concreto se espera el candado; el barrido global omite filas ocupadas.
  IF p_solicitud_id IS NOT NULL THEN
    PERFORM 1 FROM public.solicitudes_servicio WHERE id = p_solicitud_id FOR UPDATE;
  END IF;
  -- Siempre solicitud antes que ofertas: mismo orden de bloqueo que las escrituras.
  FOR v_sol IN SELECT s.id, s.estado, s.expira_en FROM public.solicitudes_servicio s
    WHERE (p_solicitud_id IS NULL OR s.id = p_solicitud_id)
      AND (s.estado IN ('abierta', 'con_ofertas') OR EXISTS (
        SELECT 1 FROM public.ofertas_servicio o WHERE o.solicitud_id = s.id
          AND o.estado = 'enviada' AND o.expira_en <= clock_timestamp()))
    ORDER BY s.id FOR UPDATE OF s SKIP LOCKED
  LOOP
    FOR v_oferta IN UPDATE public.ofertas_servicio SET estado = 'vencida', cerrada_en = clock_timestamp()
      WHERE solicitud_id = v_sol.id AND estado = 'enviada' AND expira_en <= clock_timestamp() RETURNING id
    LOOP
      PERFORM privado.evento_oferta_servicio(v_sol.id, v_oferta, 'vencida');
    END LOOP;
    IF v_sol.estado IN ('abierta', 'con_ofertas') AND v_sol.expira_en <= clock_timestamp() THEN
      PERFORM privado.cambiar_estado_solicitud(v_sol.id, 'vencida', 'vigencia_agotada');
      v_total := v_total + 1;
    ELSIF v_sol.estado = 'con_ofertas' AND NOT EXISTS (SELECT 1 FROM public.ofertas_servicio
      WHERE solicitud_id = v_sol.id AND estado = 'enviada' AND expira_en > clock_timestamp()) THEN
      PERFORM privado.cambiar_estado_solicitud(v_sol.id, 'abierta', 'sin_ofertas_vigentes');
    END IF;
  END LOOP;
  RETURN v_total;
END;
$$;

-- PROVISIONAL: retención de ubicación precisa por días desde la última transición real.
CREATE FUNCTION privado.minimizar_ubicaciones_servicio()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sol record; v_total integer := 0;
  v_dias integer := privado.configuracion_solicitud_servicio('retencion_ubicacion_dias');
BEGIN
  FOR v_sol IN SELECT s.id, s.estado FROM public.solicitudes_servicio s
    WHERE s.estado IN ('completada', 'cancelada_cliente', 'cancelada_proveedor', 'sin_cobertura', 'vencida')
      AND s.ubicacion_minimizada_en IS NULL
      AND coalesce((SELECT max(h.ocurrido_en) FROM public.historial_solicitud_servicio h
        WHERE h.solicitud_id = s.id AND h.estado_anterior IS DISTINCT FROM h.estado_nuevo), s.creada_en)
        < now() - v_dias * interval '1 day'
    ORDER BY s.id FOR UPDATE OF s SKIP LOCKED
  LOOP
    UPDATE public.solicitudes_servicio SET latitud = round(latitud::numeric, 2),
      longitud = round(longitud::numeric, 2), referencia_ubicacion = NULL, ubicacion_minimizada_en = now()
      WHERE id = v_sol.id;
    INSERT INTO public.historial_solicitud_servicio (solicitud_id, estado_anterior, estado_nuevo, actor_id, motivo)
      VALUES (v_sol.id, v_sol.estado, v_sol.estado, auth.uid(), 'ubicación minimizada');
    v_total := v_total + 1;
  END LOOP;
  RETURN v_total;
END;
$$;

CREATE OR REPLACE FUNCTION public.vencer_solicitudes_servicio()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND privado.es_superadmin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Solo el superadmin o un job sin sesión puede vencer solicitudes' USING ERRCODE = '42501';
  END IF;
  -- Devuelve el número de solicitudes vencidas; las ofertas también se cierran.
  RETURN privado.vencer_solicitudes_servicio();
END;
$$;

CREATE OR REPLACE FUNCTION privado.oferta_servicio_json(p_id bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('id', o.id, 'precio', o.precio, 'alcance', o.alcance,
    'traslada_iva', o.traslada_iva, 'importe_neto', o.importe_neto, 'iva', o.iva, 'tasa_iva', o.tasa_iva,
    'tiempo_estimado_min', o.tiempo_estimado_min, 'condiciones', o.condiciones,
    'expira_en', o.expira_en, 'estado', o.estado,
    'establecimiento', jsonb_build_object('id', e.id, 'nombre', e.nombre, 'tipo', e.tipo,
      'es_demo', e.es_demo, 'verificado', coalesce(e.verificado, false) AND NOT e.es_demo))
  FROM public.ofertas_servicio o JOIN public.establecimientos_servicio e ON e.id = o.establecimiento_id
  WHERE o.id = p_id;
$$;

CREATE OR REPLACE FUNCTION public.cliente_crear_solicitud_servicio(p_solicitud jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_uid uuid := auth.uid(); v_cat public.categorias_servicio%ROWTYPE;
  v_lat double precision; v_lng double precision; v_id bigint; v_min integer; v_lim integer;
  v_conteo integer := 0; v_motivo text; v_estado text := 'abierta'; v_clave text;
  v_demo boolean := public.modo_demo_activo();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión' USING ERRCODE = '42501'; END IF;
  -- Serializa creaciones del mismo cliente, incluso cuando aún no tiene solicitudes.
  -- Candado de transacción: no bloquea filas de auth.users (propiedad del servicio de Auth).
  PERFORM pg_advisory_xact_lock(hashtextextended('solicitud_servicio:' || v_uid::text, 0));
  IF jsonb_typeof(p_solicitud) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'La solicitud debe ser un objeto' USING ERRCODE = '22023', HINT = 'datos_invalidos';
  END IF;
  FOR v_clave IN SELECT jsonb_object_keys(p_solicitud) LOOP
    IF v_clave NOT IN ('categoria', 'descripcion', 'latitud', 'longitud', 'referencia_ubicacion',
      'en_via_rapida', 'hay_peligro', 'emergencia_atendida') THEN
      RAISE EXCEPTION 'Campo de solicitud no permitido: %', v_clave USING ERRCODE = '22023', HINT = 'datos_invalidos';
    END IF;
  END LOOP;
  IF jsonb_typeof(p_solicitud -> 'categoria') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_solicitud -> 'descripcion') IS DISTINCT FROM 'string'
    OR char_length(btrim(p_solicitud ->> 'descripcion')) NOT BETWEEN 3 AND 1000
    OR jsonb_typeof(p_solicitud -> 'latitud') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_solicitud -> 'longitud') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_solicitud -> 'en_via_rapida') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_solicitud -> 'hay_peligro') IS DISTINCT FROM 'boolean'
    OR (p_solicitud ? 'emergencia_atendida' AND jsonb_typeof(p_solicitud -> 'emergencia_atendida') IS DISTINCT FROM 'boolean')
    OR (p_solicitud ? 'referencia_ubicacion' AND jsonb_typeof(p_solicitud -> 'referencia_ubicacion') NOT IN ('string', 'null'))
    OR char_length(p_solicitud ->> 'referencia_ubicacion') > 300 THEN
    RAISE EXCEPTION 'Datos de solicitud inválidos' USING ERRCODE = '22023', HINT = 'datos_invalidos';
  END IF;
  -- Validar el rango numérico antes de convertir a double precision evita desbordamientos.
  IF privado.json_numero(p_solicitud, 'latitud') IS NULL OR privado.json_numero(p_solicitud, 'longitud') IS NULL
    OR NOT (privado.json_numero(p_solicitud, 'latitud') BETWEEN -90 AND 90)
    OR NOT (privado.json_numero(p_solicitud, 'longitud') BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'Coordenadas inválidas' USING ERRCODE = '22023', HINT = 'coordenadas_invalidas';
  END IF;
  v_lat := privado.json_numero(p_solicitud, 'latitud'); v_lng := privado.json_numero(p_solicitud, 'longitud');
  SELECT * INTO v_cat FROM public.categorias_servicio WHERE clave = p_solicitud ->> 'categoria' AND activa;
  IF NOT FOUND OR NOT privado.coordenada_valida(v_lat, v_lng) THEN
    RAISE EXCEPTION 'Categoría inactiva o coordenadas inválidas' USING ERRCODE = '22023', HINT = 'datos_invalidos';
  END IF;
  IF (p_solicitud ->> 'hay_peligro')::boolean AND (p_solicitud -> 'emergencia_atendida') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Pide ayuda al 911 y confirma que ya estás a salvo o pediste ayuda'
      USING ERRCODE = '22023', HINT = 'peligro_inmediato';
  END IF;
  -- En vía rápida no se atiende junto al vehículo: solo categorías con remolque (grúa, traslado a taller).
  IF (p_solicitud ->> 'en_via_rapida')::boolean AND NOT v_cat.requiere_remolque THEN
    RAISE EXCEPTION 'En vía rápida solicita grúa o traslado a taller'
      USING ERRCODE = '22023', HINT = 'solo_grua_o_traslado';
  END IF;
  FOR v_id IN SELECT id FROM public.solicitudes_servicio WHERE cliente_id = v_uid ORDER BY id LOOP
    PERFORM privado.vencer_solicitudes_servicio(v_id);
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.solicitudes_servicio WHERE cliente_id = v_uid
    AND estado IN ('abierta', 'con_ofertas', 'aceptada', 'en_camino', 'en_servicio')) THEN
    RAISE EXCEPTION 'Ya tienes una solicitud activa' USING ERRCODE = '22023', HINT = 'solicitud_activa_existente';
  END IF;
  v_min := privado.configuracion_solicitud_servicio('solicitud_servicio_minutos');
  v_lim := privado.configuracion_solicitud_servicio('solicitudes_servicio_por_hora');
  IF (SELECT count(*) FROM public.solicitudes_servicio WHERE cliente_id = v_uid
    AND creada_en >= now() - interval '1 hour') >= v_lim THEN
    RAISE EXCEPTION 'Alcanzaste el límite de solicitudes por hora' USING ERRCODE = '22023', HINT = 'limite_solicitudes';
  END IF;
  IF NOT privado.en_zona_piloto(v_lat, v_lng) THEN
    v_motivo := 'fuera_de_zona';
  ELSE
    SELECT count(*) INTO v_conteo FROM public.establecimientos_servicio e
      WHERE privado.proveedor_elegible_punto(e.id, v_cat.clave, v_lat, v_lng, v_demo, true);
    IF v_conteo = 0 THEN v_motivo := 'sin_proveedores_disponibles'; END IF;
  END IF;
  IF v_motivo IS NOT NULL THEN v_estado := 'sin_cobertura'; END IF;
  INSERT INTO public.solicitudes_servicio (cliente_id, categoria, descripcion, latitud, longitud,
    referencia_ubicacion, en_via_rapida, hay_peligro, estado, motivo_estado, es_demo, expira_en)
    VALUES (v_uid, v_cat.clave, btrim(p_solicitud ->> 'descripcion'), v_lat, v_lng,
      p_solicitud ->> 'referencia_ubicacion', (p_solicitud ->> 'en_via_rapida')::boolean,
      (p_solicitud ->> 'hay_peligro')::boolean, v_estado, v_motivo, v_demo, now() + v_min * interval '1 minute')
    RETURNING id INTO v_id;
  INSERT INTO public.historial_solicitud_servicio (solicitud_id, estado_nuevo, actor_id, motivo)
    VALUES (v_id, v_estado, v_uid, v_motivo);
  RETURN jsonb_build_object('solicitud_id', v_id, 'estado', v_estado, 'motivo', v_motivo, 'proveedores_disponibles', v_conteo);
END;
$$;

CREATE OR REPLACE FUNCTION public.cliente_mis_solicitudes(p_limite integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id bigint; v_resultado jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión' USING ERRCODE = '42501'; END IF;
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'El límite debe estar entre 1 y 50' USING ERRCODE = '22023', HINT = 'limite_invalido';
  END IF;
  FOR v_id IN SELECT id FROM public.solicitudes_servicio WHERE cliente_id = auth.uid() ORDER BY id LOOP
    PERFORM privado.vencer_solicitudes_servicio(v_id);
  END LOOP;
  SELECT coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object('ofertas', (
    SELECT coalesce(jsonb_agg(privado.oferta_servicio_json(o.id) ORDER BY o.creada_en, o.id), '[]')
    FROM public.ofertas_servicio o WHERE o.solicitud_id = s.id
      AND (o.estado = 'aceptada' OR (o.estado = 'enviada' AND o.expira_en > now()))
  )) ORDER BY s.creada_en DESC, s.id DESC), '[]') INTO v_resultado
  FROM (SELECT * FROM public.solicitudes_servicio WHERE cliente_id = auth.uid()
    ORDER BY creada_en DESC, id DESC LIMIT p_limite) s;
  RETURN v_resultado;
END;
$$;

CREATE OR REPLACE FUNCTION public.cliente_aceptar_oferta(p_oferta_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sol public.solicitudes_servicio%ROWTYPE; v_oferta public.ofertas_servicio%ROWTYPE; v_sol_id bigint; v_ahora timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión' USING ERRCODE = '42501'; END IF;
  SELECT solicitud_id INTO v_sol_id FROM public.ofertas_servicio WHERE id = p_oferta_id;
  SELECT * INTO v_sol FROM public.solicitudes_servicio WHERE id = v_sol_id FOR UPDATE;
  IF NOT FOUND OR v_sol.cliente_id <> auth.uid() THEN
    RAISE EXCEPTION 'No eres dueño de la solicitud' USING ERRCODE = '42501';
  END IF;
  PERFORM privado.vencer_solicitudes_servicio(v_sol.id);
  SELECT * INTO v_oferta FROM public.ofertas_servicio WHERE id = p_oferta_id;
  -- Hora real DESPUÉS del bloqueo: now() podría preceder a una espera larga.
  v_ahora := clock_timestamp();
  IF v_oferta.estado <> 'enviada' OR v_oferta.expira_en <= v_ahora THEN
    RAISE EXCEPTION 'La oferta ya no está vigente' USING ERRCODE = '22023', HINT = 'oferta_no_vigente';
  END IF;
  IF v_sol.estado NOT IN ('abierta', 'con_ofertas') OR v_sol.expira_en <= v_ahora THEN
    RAISE EXCEPTION 'La solicitud ya no admite ofertas' USING ERRCODE = '22023', HINT = 'solicitud_no_vigente';
  END IF;
  IF NOT privado.proveedor_elegible(v_oferta.establecimiento_id, v_sol.id, true) THEN
    RAISE EXCEPTION 'El prestador ya no está disponible' USING ERRCODE = '22023', HINT = 'proveedor_no_disponible';
  END IF;
  UPDATE public.ofertas_servicio SET estado = 'aceptada', cerrada_en = now() WHERE id = p_oferta_id;
  UPDATE public.ofertas_servicio SET estado = 'descartada', cerrada_en = now()
    WHERE solicitud_id = v_sol.id AND id <> p_oferta_id AND estado = 'enviada';
  UPDATE public.solicitudes_servicio SET establecimiento_id = v_oferta.establecimiento_id,
    oferta_aceptada_id = p_oferta_id, aceptada_en = v_ahora WHERE id = v_sol.id;
  PERFORM privado.cambiar_estado_solicitud(v_sol.id, 'aceptada', 'oferta #' || p_oferta_id || ' aceptada');
  -- BLOQUE 4: código de cierre
  INSERT INTO public.codigos_cierre_servicio (solicitud_id, codigo)
    VALUES (v_sol.id, privado.nuevo_codigo_entrega());
  RETURN jsonb_build_object('solicitud_id', v_sol.id, 'estado', 'aceptada', 'oferta_id', p_oferta_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.cliente_rechazar_oferta(p_oferta_id bigint, p_motivo text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sol public.solicitudes_servicio%ROWTYPE; v_sol_id bigint;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión' USING ERRCODE = '42501'; END IF;
  SELECT solicitud_id INTO v_sol_id FROM public.ofertas_servicio WHERE id = p_oferta_id;
  SELECT * INTO v_sol FROM public.solicitudes_servicio WHERE id = v_sol_id FOR UPDATE;
  IF NOT FOUND OR v_sol.cliente_id <> auth.uid() THEN
    RAISE EXCEPTION 'No eres dueño de la solicitud' USING ERRCODE = '42501';
  END IF;
  PERFORM privado.vencer_solicitudes_servicio(v_sol.id);
  UPDATE public.ofertas_servicio SET estado = 'rechazada', cerrada_en = now()
    WHERE id = p_oferta_id AND estado = 'enviada' AND expira_en > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La oferta ya no está vigente' USING ERRCODE = '22023', HINT = 'oferta_no_vigente';
  END IF;
  PERFORM privado.evento_oferta_servicio(v_sol.id, p_oferta_id, 'rechazada', p_motivo);
  PERFORM privado.vencer_solicitudes_servicio(v_sol.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.cliente_cancelar_solicitud(p_solicitud_id bigint, p_motivo text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sol public.solicitudes_servicio%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_sol FROM public.solicitudes_servicio WHERE id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND OR v_sol.cliente_id <> auth.uid() THEN
    RAISE EXCEPTION 'No eres dueño de la solicitud' USING ERRCODE = '42501';
  END IF;
  PERFORM privado.vencer_solicitudes_servicio(v_sol.id);
  -- La tabla de transiciones prohíbe cancelar en_servicio: el trabajo ya empezó.
  PERFORM privado.cambiar_estado_solicitud(v_sol.id, 'cancelada_cliente', p_motivo);
  UPDATE public.ofertas_servicio SET estado = 'descartada', cerrada_en = now()
    WHERE solicitud_id = v_sol.id AND estado = 'enviada';
END;
$$;

CREATE OR REPLACE FUNCTION public.proveedor_bandeja_solicitudes(p_establecimiento_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_abiertas jsonb; v_asignadas jsonb;
BEGIN
  IF auth.uid() IS NULL OR privado.gestiona_establecimiento(p_establecimiento_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'No gestionas el establecimiento' USING ERRCODE = '42501';
  END IF;
  PERFORM privado.vencer_solicitudes_servicio();
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'categoria', s.categoria, 'descripcion', s.descripcion,
    'en_via_rapida', s.en_via_rapida, 'hay_peligro', s.hay_peligro, 'es_demo', s.es_demo,
    'creada_en', s.creada_en, 'expira_en', s.expira_en,
    'distancia_aprox_km', round(privado.distancia_km(co.centro_lat, co.centro_lng, s.latitud, s.longitud)::numeric),
    'oferta', (SELECT privado.oferta_servicio_json(o.id) FROM public.ofertas_servicio o
      WHERE o.solicitud_id = s.id AND o.establecimiento_id = p_establecimiento_id
        AND o.estado = 'enviada' AND o.expira_en > now())
    ) ORDER BY s.creada_en DESC, s.id DESC), '[]') INTO v_abiertas
  FROM public.solicitudes_servicio s
  JOIN public.cobertura_proveedor co ON co.establecimiento_id = p_establecimiento_id
  WHERE s.estado IN ('abierta', 'con_ofertas') AND s.expira_en > now()
    AND privado.proveedor_elegible(p_establecimiento_id, s.id, false);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'categoria', s.categoria, 'descripcion', s.descripcion,
    'estado', s.estado, 'motivo_estado', s.motivo_estado, 'es_demo', s.es_demo,
    'en_via_rapida', s.en_via_rapida, 'hay_peligro', s.hay_peligro,
    'creada_en', s.creada_en, 'aceptada_en', s.aceptada_en, 'completada_en', s.completada_en,
    'cobro_reportado', s.cobro_reportado,
    'oferta', privado.oferta_servicio_json(s.oferta_aceptada_id),
    'transiciones', CASE s.estado WHEN 'aceptada' THEN '["en_camino", "cancelada_proveedor"]'::jsonb
      WHEN 'en_camino' THEN '["en_servicio", "cancelada_proveedor"]'::jsonb
      WHEN 'en_servicio' THEN '["cancelada_proveedor"]'::jsonb ELSE '[]'::jsonb END
    ) || CASE WHEN s.estado IN ('aceptada', 'en_camino', 'en_servicio') THEN
      jsonb_build_object('latitud', s.latitud, 'longitud', s.longitud, 'referencia_ubicacion', s.referencia_ubicacion)
      ELSE '{}'::jsonb END ORDER BY s.creada_en DESC, s.id DESC), '[]') INTO v_asignadas
  FROM public.solicitudes_servicio s WHERE s.establecimiento_id = p_establecimiento_id
    AND (s.estado IN ('aceptada', 'en_camino', 'en_servicio') OR
      (s.estado IN ('completada', 'cancelada_cliente', 'cancelada_proveedor') AND EXISTS (
        SELECT 1 FROM public.historial_solicitud_servicio h WHERE h.solicitud_id = s.id
          AND h.estado_nuevo = s.estado AND h.estado_anterior IS DISTINCT FROM h.estado_nuevo
          AND h.ocurrido_en >= now() - interval '24 hours')));
  RETURN jsonb_build_object('abiertas', v_abiertas, 'asignadas', v_asignadas,
    'puede_ofertar', coalesce(privado.disponibilidad_vigente(p_establecimiento_id) = 'disponible', false));
END;
$$;

CREATE OR REPLACE FUNCTION public.proveedor_enviar_oferta(p_solicitud_id bigint, p_establecimiento_id bigint, p_oferta jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sol public.solicitudes_servicio%ROWTYPE; v_precio numeric; v_tiempo numeric;
  v_traslada boolean; v_neto numeric; v_iva numeric; v_tasa numeric;
  v_id bigint; v_expira timestamptz; v_min integer; v_clave text;
BEGIN
  IF auth.uid() IS NULL OR privado.gestiona_establecimiento(p_establecimiento_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'No gestionas el establecimiento' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_sol FROM public.solicitudes_servicio WHERE id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La solicitud no existe' USING ERRCODE = '22023', HINT = 'solicitud_no_vigente';
  END IF;
  PERFORM privado.vencer_solicitudes_servicio(v_sol.id);
  IF v_sol.estado NOT IN ('abierta', 'con_ofertas') OR v_sol.expira_en <= now() THEN
    RAISE EXCEPTION 'La solicitud ya no admite ofertas' USING ERRCODE = '22023', HINT = 'solicitud_no_vigente';
  END IF;
  IF NOT privado.proveedor_elegible(p_establecimiento_id, v_sol.id, true) THEN
    RAISE EXCEPTION 'El prestador no está disponible para esta solicitud'
      USING ERRCODE = '22023', HINT = 'proveedor_no_disponible';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ofertas_servicio WHERE solicitud_id = v_sol.id
    AND establecimiento_id = p_establecimiento_id AND estado = 'enviada') THEN
    RAISE EXCEPTION 'Ya enviaste una oferta vigente' USING ERRCODE = '22023', HINT = 'oferta_existente';
  END IF;
  IF jsonb_typeof(p_oferta) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'La oferta debe ser un objeto' USING ERRCODE = '22023', HINT = 'datos_invalidos';
  END IF;
  FOR v_clave IN SELECT jsonb_object_keys(p_oferta) LOOP
    IF v_clave NOT IN ('precio', 'traslada_iva', 'alcance', 'tiempo_estimado_min', 'condiciones') THEN
      RAISE EXCEPTION 'Campo de oferta no permitido: %', v_clave USING ERRCODE = '22023', HINT = 'datos_invalidos';
    END IF;
  END LOOP;
  v_precio := privado.json_numero(p_oferta, 'precio');
  v_tiempo := privado.json_numero(p_oferta, 'tiempo_estimado_min');
  IF jsonb_typeof(p_oferta -> 'traslada_iva') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_oferta -> 'precio') IS DISTINCT FROM 'number' OR v_precio IS NULL
    OR v_precio::text IN ('NaN', 'Infinity', '-Infinity') OR v_precio <= 0 OR v_precio > 100000
    OR v_precio <> round(v_precio, 2)
    OR jsonb_typeof(p_oferta -> 'alcance') IS DISTINCT FROM 'string'
    OR char_length(btrim(p_oferta ->> 'alcance')) NOT BETWEEN 3 AND 500
    OR (p_oferta ? 'condiciones' AND jsonb_typeof(p_oferta -> 'condiciones') NOT IN ('string', 'null'))
    OR char_length(p_oferta ->> 'condiciones') > 500
    OR (p_oferta ? 'tiempo_estimado_min' AND jsonb_typeof(p_oferta -> 'tiempo_estimado_min') <> 'null'
      AND (jsonb_typeof(p_oferta -> 'tiempo_estimado_min') <> 'number' OR v_tiempo IS NULL
        OR v_tiempo::text IN ('NaN', 'Infinity', '-Infinity') OR v_tiempo NOT BETWEEN 1 AND 600 OR v_tiempo <> trunc(v_tiempo))) THEN
    RAISE EXCEPTION 'Precio, alcance, tiempo estimado o condiciones inválidos'
      USING ERRCODE = '22023', HINT = 'datos_invalidos';
  END IF;
  -- Declaración fiscal del prestador para esta oferta; el total permanece congelado.
  v_traslada := (p_oferta ->> 'traslada_iva')::boolean;
  IF v_traslada THEN
    v_tasa := privado.tasa_iva_operacion();
    v_neto := round(v_precio / (1 + v_tasa), 2);
    v_iva := v_precio - v_neto;
  ELSE
    v_neto := v_precio;
    v_iva := 0;
  END IF;
  v_min := privado.configuracion_solicitud_servicio('oferta_servicio_minutos');
  v_expira := least(now() + v_min * interval '1 minute', v_sol.expira_en);
  INSERT INTO public.ofertas_servicio (solicitud_id, establecimiento_id, precio, traslada_iva, importe_neto, iva, tasa_iva,
    alcance, tiempo_estimado_min,
    condiciones, estado, creada_por, expira_en)
    VALUES (v_sol.id, p_establecimiento_id, v_precio, v_traslada, v_neto, v_iva, v_tasa, btrim(p_oferta ->> 'alcance'), v_tiempo::integer,
      p_oferta ->> 'condiciones', 'enviada', auth.uid(), v_expira) RETURNING id INTO v_id;
  -- El helper de vencimiento puede haber devuelto con_ofertas a abierta.
  IF (SELECT estado FROM public.solicitudes_servicio WHERE id = v_sol.id) = 'abierta' THEN
    PERFORM privado.cambiar_estado_solicitud(v_sol.id, 'con_ofertas', 'primera_oferta_vigente');
  END IF;
  PERFORM privado.evento_oferta_servicio(v_sol.id, v_id, 'enviada');
  RETURN jsonb_build_object('oferta_id', v_id, 'expira_en', v_expira);
END;
$$;

CREATE OR REPLACE FUNCTION public.proveedor_retirar_oferta(p_oferta_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_oferta public.ofertas_servicio%ROWTYPE;
BEGIN
  SELECT * INTO v_oferta FROM public.ofertas_servicio WHERE id = p_oferta_id;
  IF auth.uid() IS NULL OR NOT FOUND OR privado.gestiona_establecimiento(v_oferta.establecimiento_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'No gestionas la oferta' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.solicitudes_servicio WHERE id = v_oferta.solicitud_id FOR UPDATE;
  PERFORM privado.vencer_solicitudes_servicio(v_oferta.solicitud_id);
  UPDATE public.ofertas_servicio SET estado = 'retirada', cerrada_en = now()
    WHERE id = p_oferta_id AND estado = 'enviada' AND expira_en > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La oferta ya no está vigente' USING ERRCODE = '22023', HINT = 'oferta_no_vigente';
  END IF;
  PERFORM privado.evento_oferta_servicio(v_oferta.solicitud_id, p_oferta_id, 'retirada');
  PERFORM privado.vencer_solicitudes_servicio(v_oferta.solicitud_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.proveedor_actualizar_solicitud(p_solicitud_id bigint, p_estado text, p_motivo text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sol public.solicitudes_servicio%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_sol FROM public.solicitudes_servicio WHERE id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND OR v_sol.establecimiento_id IS NULL OR privado.gestiona_establecimiento(v_sol.establecimiento_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'No gestionas el establecimiento asignado' USING ERRCODE = '42501';
  END IF;
  PERFORM privado.vencer_solicitudes_servicio(v_sol.id);
  IF p_estado IS NULL OR NOT (
    (v_sol.estado = 'aceptada' AND p_estado = 'en_camino') OR
    (v_sol.estado = 'en_camino' AND p_estado = 'en_servicio') OR
    (v_sol.estado IN ('aceptada', 'en_camino', 'en_servicio') AND p_estado = 'cancelada_proveedor')) THEN
    RAISE EXCEPTION 'Transición no permitida al prestador' USING ERRCODE = '22023', HINT = 'transicion_invalida';
  END IF;
  IF p_estado = 'cancelada_proveedor' AND nullif(btrim(p_motivo), '') IS NULL THEN
    RAISE EXCEPTION 'Indica por qué no puedes atender la solicitud'
      USING ERRCODE = '22023', HINT = 'motivo_obligatorio';
  END IF;
  PERFORM privado.cambiar_estado_solicitud(v_sol.id, p_estado, p_motivo);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_solicitudes_servicio(p_limite integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_resultado jsonb;
BEGIN
  IF auth.uid() IS NULL OR privado.es_superadmin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501';
  END IF;
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'El límite debe estar entre 1 y 50' USING ERRCODE = '22023', HINT = 'limite_invalido';
  END IF;
  PERFORM privado.vencer_solicitudes_servicio();
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'estado', s.estado, 'categoria', s.categoria,
    'establecimiento', (SELECT jsonb_build_object('id', e.id, 'nombre', e.nombre)
      FROM public.establecimientos_servicio e WHERE e.id = s.establecimiento_id),
    'conteo_ofertas', (SELECT count(*) FROM public.ofertas_servicio o WHERE o.solicitud_id = s.id),
    'es_demo', s.es_demo) ORDER BY s.creada_en DESC, s.id DESC), '[]') INTO v_resultado
  FROM (SELECT * FROM public.solicitudes_servicio ORDER BY creada_en DESC, id DESC LIMIT p_limite) s;
  RETURN v_resultado;
END;
$$;

-- BLOQUE 4: cierre con código de un solo uso y devengo contable de servicios.
CREATE TABLE public.codigos_cierre_servicio (
  solicitud_id bigint PRIMARY KEY REFERENCES public.solicitudes_servicio(id),
  codigo text NOT NULL,
  intentos integer NOT NULL DEFAULT 0 CHECK (intentos BETWEEN 0 AND 5),
  usado_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.codigos_cierre_servicio ENABLE ROW LEVEL SECURITY;
-- Sin políticas ni GRANT: el código solo se consulta y modifica dentro de las RPC.
REVOKE ALL ON public.codigos_cierre_servicio FROM PUBLIC, anon, authenticated;

ALTER TABLE public.comisiones_ledger
  ADD COLUMN solicitud_servicio_id bigint UNIQUE REFERENCES public.solicitudes_servicio(id),
  ADD CONSTRAINT comisiones_ledger_solicitud_servicio_check
    CHECK (solicitud_servicio_id IS NULL OR (linea = 'servicios' AND sub_orden_id IS NULL));
CREATE POLICY ledger_lectura_establecimiento ON public.comisiones_ledger FOR SELECT TO authenticated
  USING (establecimiento_id IS NOT NULL AND privado.administra_establecimiento(establecimiento_id));

CREATE FUNCTION privado.calcular_comision_servicio(p_solicitud_id bigint)
RETURNS TABLE(base_calculo numeric, regla_id bigint, tasa numeric, importe numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- Comisión sobre el importe sin IVA declarado por el prestador, como en refacciones.
  SELECT o.importe_neto, r.id, r.tasa, round(o.importe_neto * r.tasa, 2)
  FROM public.solicitudes_servicio s
  JOIN public.ofertas_servicio o ON o.id = s.oferta_aceptada_id
  LEFT JOIN LATERAL (
    SELECT r.* FROM public.comisiones_reglas r
    WHERE r.linea = 'servicios' AND r.activa AND r.vigente_desde <= now()
      AND (r.vigente_hasta IS NULL OR now() < r.vigente_hasta)
      AND (r.alcance = 'global' OR (r.alcance IN ('negocio', 'convenio')
        AND r.establecimiento_id = s.establecimiento_id))
    ORDER BY CASE r.alcance WHEN 'convenio' THEN 3 WHEN 'negocio' THEN 2 ELSE 1 END DESC,
      r.vigente_desde DESC, r.id DESC LIMIT 1
  ) r ON true
  WHERE s.id = p_solicitud_id;
$$;

CREATE FUNCTION privado.devengar_comision_servicio(p_solicitud_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.solicitudes_servicio
    WHERE id = p_solicitud_id AND estado = 'completada') THEN
    RAISE EXCEPTION 'La solicitud debe estar completada' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.comisiones_ledger
    (linea, solicitud_servicio_id, establecimiento_id, base_calculo, regla_id, tasa, importe, estado,
      fecha_operacion, importe_operacion_neto, iva_operacion, total_operacion, notas)
  SELECT 'servicios', s.id, s.establecimiento_id, c.base_calculo, c.regla_id, c.tasa, c.importe,
    CASE WHEN c.regla_id IS NULL THEN 'sin_tarifa' ELSE 'devengada' END,
    s.completada_en, o.importe_neto, o.iva, o.precio,
    -- El ledger registra comisión; cobro_reportado es solo la declaración de pago recibido.
    'Base = importe neto declarado por el prestador (traslada IVA: '
      || CASE WHEN o.traslada_iva THEN 'sí' ELSE 'no' END || '); AutoTech no procesó el pago.'
      || CASE WHEN s.es_demo THEN ' Solicitud DEMO.' ELSE '' END
  FROM public.solicitudes_servicio s JOIN public.ofertas_servicio o ON o.id = s.oferta_aceptada_id
  CROSS JOIN privado.calcular_comision_servicio(s.id) c
  WHERE s.id = p_solicitud_id ON CONFLICT (solicitud_servicio_id) DO NOTHING;
END;
$$;

CREATE FUNCTION public.cliente_codigo_cierre(p_solicitud_id bigint, p_regenerar boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sol public.solicitudes_servicio%ROWTYPE; v_codigo text; v_anterior text;
BEGIN
  -- Mismo orden de bloqueo que al completar: solicitud y después código.
  SELECT * INTO v_sol FROM public.solicitudes_servicio WHERE id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR v_sol.cliente_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Solo el dueño puede consultar el código' USING ERRCODE = '42501';
  END IF;
  IF v_sol.estado NOT IN ('aceptada', 'en_camino', 'en_servicio') OR p_regenerar IS NULL THEN
    RAISE EXCEPTION 'Estado o argumento inválido para consultar el código'
      USING ERRCODE = '22023', HINT = 'estado_invalido';
  END IF;
  SELECT codigo INTO v_anterior FROM public.codigos_cierre_servicio
    WHERE solicitud_id = p_solicitud_id FOR UPDATE;
  IF p_regenerar THEN
    LOOP
      v_codigo := privado.nuevo_codigo_entrega();
      EXIT WHEN v_codigo IS DISTINCT FROM v_anterior;
    END LOOP;
    INSERT INTO public.codigos_cierre_servicio (solicitud_id, codigo) VALUES (p_solicitud_id, v_codigo)
      ON CONFLICT (solicitud_id) DO UPDATE SET codigo = EXCLUDED.codigo,
        intentos = 0, usado_en = NULL, creado_en = now();
    INSERT INTO public.historial_solicitud_servicio (solicitud_id, estado_anterior, estado_nuevo, actor_id, motivo)
      VALUES (p_solicitud_id, v_sol.estado, v_sol.estado, auth.uid(), 'código regenerado');
  ELSE
    v_codigo := v_anterior;
  END IF;
  IF v_codigo IS NULL THEN
    RAISE EXCEPTION 'El código de cierre no está disponible' USING ERRCODE = '22023', HINT = 'codigo_no_disponible';
  END IF;
  RETURN v_codigo;
END;
$$;

CREATE FUNCTION public.proveedor_completar_servicio(
  p_solicitud_id bigint, p_codigo text, p_cobro_reportado boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sol public.solicitudes_servicio%ROWTYPE; v_codigo public.codigos_cierre_servicio%ROWTYPE;
BEGIN
  SELECT * INTO v_sol FROM public.solicitudes_servicio WHERE id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR privado.gestiona_establecimiento(v_sol.establecimiento_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'No gestionas el establecimiento asignado' USING ERRCODE = '42501';
  END IF;
  IF v_sol.estado <> 'en_servicio' OR p_cobro_reportado IS NULL THEN
    RAISE EXCEPTION 'Estado o reporte de cobro inválido para completar'
      USING ERRCODE = '22023', HINT = 'estado_invalido';
  END IF;
  SELECT * INTO v_codigo FROM public.codigos_cierre_servicio WHERE solicitud_id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND OR v_codigo.usado_en IS NOT NULL THEN
    RAISE EXCEPTION 'El código de cierre no está disponible' USING ERRCODE = '22023', HINT = 'codigo_no_disponible';
  END IF;
  IF v_codigo.intentos >= 5 THEN RETURN jsonb_build_object('ok', false, 'intentos_restantes', 0); END IF;
  IF p_codigo IS DISTINCT FROM v_codigo.codigo THEN
    UPDATE public.codigos_cierre_servicio SET intentos = intentos + 1 WHERE solicitud_id = p_solicitud_id;
    -- No lanzar excepción: el intento fallido debe persistir al terminar la RPC.
    RETURN jsonb_build_object('ok', false, 'intentos_restantes', 4 - v_codigo.intentos);
  END IF;
  UPDATE public.codigos_cierre_servicio SET usado_en = now() WHERE solicitud_id = p_solicitud_id;
  -- cobro_reportado: el prestador declara si recibió el pago directamente; AutoTech NO procesa dinero.
  UPDATE public.solicitudes_servicio SET completada_en = now(), cobro_reportado = p_cobro_reportado
    WHERE id = p_solicitud_id;
  PERFORM privado.cambiar_estado_solicitud(p_solicitud_id, 'completada', NULL);
  PERFORM privado.devengar_comision_servicio(p_solicitud_id);
  RETURN jsonb_build_object('ok', true, 'intentos_restantes', 5 - v_codigo.intentos);
END;
$$;

CREATE FUNCTION public.admin_recalcular_comision_servicio(p_ledger_id bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ledger public.comisiones_ledger%ROWTYPE; v_calc record;
BEGIN
  IF auth.uid() IS NULL OR privado.es_superadmin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_ledger FROM public.comisiones_ledger WHERE id = p_ledger_id FOR UPDATE;
  IF NOT FOUND OR v_ledger.estado <> 'sin_tarifa' OR v_ledger.solicitud_servicio_id IS NULL THEN
    RAISE EXCEPTION 'Solo se recalculan comisiones de servicios sin tarifa' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_calc FROM privado.calcular_comision_servicio(v_ledger.solicitud_servicio_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Solicitud de servicio inexistente' USING ERRCODE = '22023'; END IF;
  UPDATE public.comisiones_ledger SET base_calculo = v_calc.base_calculo, regla_id = v_calc.regla_id,
    tasa = v_calc.tasa, importe = v_calc.importe,
    estado = CASE WHEN v_calc.regla_id IS NULL THEN 'sin_tarifa' ELSE 'devengada' END, actualizada_en = now()
    WHERE id = p_ledger_id;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, detalle)
    VALUES (auth.uid(), 'recalcular_comision_servicio', jsonb_build_object('ledger_id', p_ledger_id,
      'anterior', to_jsonb(v_ledger), 'calculo', to_jsonb(v_calc)));
END;
$$;

REVOKE ALL ON FUNCTION privado.configuracion_solicitud_servicio(text), privado.puede_ver_solicitud_servicio(bigint),
  privado.cambiar_estado_solicitud(bigint, text, text), privado.proveedor_elegible(bigint, bigint, boolean),
  privado.proveedor_elegible_punto(bigint, text, double precision, double precision, boolean, boolean),
  privado.evento_oferta_servicio(bigint, bigint, text, text), privado.vencer_solicitudes_servicio(bigint),
  privado.oferta_servicio_json(bigint), privado.calcular_comision_servicio(bigint),
  privado.devengar_comision_servicio(bigint), privado.minimizar_ubicaciones_servicio(),
  privado.proteger_oferta_servicio(), privado.proteger_asignacion_servicio() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION privado.puede_ver_solicitud_servicio(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.cliente_crear_solicitud_servicio(jsonb), public.cliente_mis_solicitudes(integer),
  public.cliente_aceptar_oferta(bigint), public.cliente_rechazar_oferta(bigint, text),
  public.cliente_cancelar_solicitud(bigint, text), public.proveedor_bandeja_solicitudes(bigint),
  public.proveedor_enviar_oferta(bigint, bigint, jsonb), public.proveedor_retirar_oferta(bigint),
  public.proveedor_actualizar_solicitud(bigint, text, text), public.admin_solicitudes_servicio(integer),
  public.vencer_solicitudes_servicio(), public.cliente_codigo_cierre(bigint, boolean),
  public.proveedor_completar_servicio(bigint, text, boolean), public.admin_recalcular_comision_servicio(bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cliente_crear_solicitud_servicio(jsonb), public.cliente_mis_solicitudes(integer),
  public.cliente_aceptar_oferta(bigint), public.cliente_rechazar_oferta(bigint, text),
  public.cliente_cancelar_solicitud(bigint, text), public.proveedor_bandeja_solicitudes(bigint),
  public.proveedor_enviar_oferta(bigint, bigint, jsonb), public.proveedor_retirar_oferta(bigint),
  public.proveedor_actualizar_solicitud(bigint, text, text), public.admin_solicitudes_servicio(integer),
  public.vencer_solicitudes_servicio(), public.cliente_codigo_cierre(bigint, boolean),
  public.proveedor_completar_servicio(bigint, text, boolean), public.admin_recalcular_comision_servicio(bigint)
  TO authenticated;
COMMIT;
