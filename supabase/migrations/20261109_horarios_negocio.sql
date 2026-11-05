-- HOR-1. Solo estructura y funciones: no siembra horarios, tampoco para DEMO.
BEGIN;
CREATE OR REPLACE FUNCTION privado.zona_horaria_valida(p_zona text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p_zona IS NULL OR EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = p_zona);
$$;
ALTER TABLE public.refaccionarias ADD COLUMN zona_horaria text
  CHECK (privado.zona_horaria_valida(zona_horaria));
-- El CHECK anónimo de 20261107 recibe este nombre de PostgreSQL.
ALTER TABLE public.horarios_refaccionaria DROP CONSTRAINT horarios_refaccionaria_check;
ALTER TABLE public.horarios_refaccionaria ADD CHECK (abre <> cierra);
CREATE TABLE public.horarios_especiales_refaccionaria (
  id bigserial PRIMARY KEY,
  refaccionaria_id bigint NOT NULL REFERENCES public.refaccionarias(id) ON DELETE CASCADE,
  fecha date NOT NULL,
  cerrado boolean NOT NULL DEFAULT false,
  abre time, cierra time, motivo text,
  CHECK ((cerrado AND abre IS NULL AND cierra IS NULL) OR
    (NOT cerrado AND abre IS NOT NULL AND cierra IS NOT NULL AND abre <> cierra))
);
CREATE INDEX horarios_especiales_refaccionaria_fecha_idx
  ON public.horarios_especiales_refaccionaria(refaccionaria_id, fecha);
ALTER TABLE public.horarios_especiales_refaccionaria ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.horarios_especiales_refaccionaria FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.horarios_especiales_refaccionaria_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.horarios_especiales_refaccionaria TO anon, authenticated;
CREATE POLICY horarios_especiales_lectura ON public.horarios_especiales_refaccionaria
  FOR SELECT TO anon, authenticated USING (EXISTS (
    SELECT 1 FROM public.refaccionarias r WHERE r.id = horarios_especiales_refaccionaria.refaccionaria_id));

CREATE OR REPLACE FUNCTION privado.zona_negocio(p_refaccionaria_id bigint)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT zona_horaria FROM public.refaccionarias WHERE id = p_refaccionaria_id),
    privado.config_texto('zona_horaria', 'America/Monterrey'));
$$;
CREATE OR REPLACE FUNCTION privado.sin_horario_negocio(p_refaccionaria_id bigint, p_desde timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT coalesce((SELECT abierto_24h FROM public.refaccionarias WHERE id = p_refaccionaria_id), false)
    AND NOT EXISTS (SELECT 1 FROM public.horarios_refaccionaria WHERE refaccionaria_id = p_refaccionaria_id)
    AND NOT EXISTS (SELECT 1 FROM public.horarios_especiales_refaccionaria
      WHERE refaccionaria_id = p_refaccionaria_id
        AND fecha >= (p_desde AT TIME ZONE privado.zona_negocio(p_refaccionaria_id))::date);
$$;

CREATE OR REPLACE FUNCTION privado.tramos_abiertos(
  p_refaccionaria_id bigint, p_desde timestamptz, p_hasta timestamptz)
RETURNS TABLE (inicio timestamptz, fin timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH zona AS (SELECT privado.zona_negocio(p_refaccionaria_id) AS z),
  fechas AS (
    SELECT ((p_desde AT TIME ZONE z)::date + n)::date AS dia, z
    FROM zona CROSS JOIN LATERAL generate_series(-1,
      (p_hasta AT TIME ZONE z)::date - (p_desde AT TIME ZONE z)::date) n
    WHERE p_hasta > p_desde AND isfinite(p_desde) AND isfinite(p_hasta)
  ), efectivos AS (
    SELECT f.dia, f.z, h.abre, h.cierra FROM fechas f
    JOIN public.horarios_refaccionaria h ON h.refaccionaria_id = p_refaccionaria_id
      AND h.dia_semana = extract(dow FROM f.dia)
    WHERE NOT EXISTS (SELECT 1 FROM public.horarios_especiales_refaccionaria e
      WHERE e.refaccionaria_id = p_refaccionaria_id AND e.fecha = f.dia)
    UNION ALL
    SELECT f.dia, f.z, e.abre, e.cierra FROM fechas f
    JOIN public.horarios_especiales_refaccionaria e ON e.refaccionaria_id = p_refaccionaria_id
      AND e.fecha = f.dia AND NOT e.cerrado
    WHERE NOT EXISTS (SELECT 1 FROM public.horarios_especiales_refaccionaria cerrado
      WHERE cerrado.refaccionaria_id = p_refaccionaria_id AND cerrado.fecha = f.dia AND cerrado.cerrado)
  ), instantes AS (
    SELECT (dia + abre) AT TIME ZONE z AS a,
      -- Una excepción reemplaza toda su fecha, también la cola del nocturno anterior.
      CASE WHEN cierra < abre AND EXISTS (
        SELECT 1 FROM public.horarios_especiales_refaccionaria e
          WHERE e.refaccionaria_id = p_refaccionaria_id AND e.fecha = dia + 1)
      THEN (dia + 1)::timestamp AT TIME ZONE z
      ELSE ((dia + CASE WHEN cierra < abre THEN 1 ELSE 0 END) + cierra) AT TIME ZONE z END AS b
    FROM efectivos
    UNION ALL
    SELECT p_desde, p_hasta FROM public.refaccionarias
      WHERE id = p_refaccionaria_id AND abierto_24h AND p_hasta > p_desde
  ), recortados AS (
    SELECT greatest(a, p_desde) AS a, least(b, p_hasta) AS b FROM instantes
      WHERE b > p_desde AND a < p_hasta AND b > a
  ), anteriores AS (
    SELECT a, b, max(b) OVER (ORDER BY a, b ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS anterior
    FROM recortados
  ), grupos AS (
    SELECT a, b, sum(CASE WHEN anterior IS NULL OR a > anterior THEN 1 ELSE 0 END)
      OVER (ORDER BY a,b) AS grupo FROM anteriores
  )
  SELECT min(a), max(b) FROM grupos GROUP BY grupo ORDER BY min(a);
$$;
CREATE OR REPLACE FUNCTION privado.vencimiento_respuesta(p_refaccionaria_id bigint, p_desde timestamptz)
RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_total interval := privado.config_entero('respuesta_minutos', 30) * interval '1 minute';
  v_restante interval := v_total; v_tramo record;
BEGIN
  IF p_desde IS NULL THEN RETURN NULL; END IF;
  IF coalesce((SELECT abierto_24h FROM public.refaccionarias WHERE id = p_refaccionaria_id), false)
      OR privado.sin_horario_negocio(p_refaccionaria_id, p_desde) THEN RETURN p_desde + v_total; END IF;
  FOR v_tramo IN SELECT * FROM privado.tramos_abiertos(p_refaccionaria_id, p_desde, p_desde + interval '14 days') LOOP
    IF v_tramo.fin - v_tramo.inicio >= v_restante THEN RETURN v_tramo.inicio + v_restante; END IF;
    v_restante := v_restante - (v_tramo.fin - v_tramo.inicio);
  END LOOP;
  RETURN p_desde + v_total;
END;
$$;
CREATE OR REPLACE FUNCTION privado.ajustar_cierre_recogida(p_refaccionaria_id bigint, p_hasta timestamptz)
RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_tramo record;
BEGIN
  IF p_hasta IS NULL OR coalesce((SELECT abierto_24h FROM public.refaccionarias WHERE id = p_refaccionaria_id), false)
    OR privado.sin_horario_negocio(p_refaccionaria_id, p_hasta) THEN RETURN p_hasta; END IF;
  FOR v_tramo IN SELECT * FROM privado.tramos_abiertos(p_refaccionaria_id, p_hasta,
    p_hasta + greatest(14, ceil(privado.config_entero('recogida_horas_max',72) / 24.0)::integer + 1) * interval '1 day') LOOP
    IF v_tramo.inicio = p_hasta THEN RETURN p_hasta; END IF;
    RETURN v_tramo.fin;
  END LOOP;
  -- Configurado pero sin apertura dentro del máximo: la confirmación debe fallar,
  -- nunca crear un vencimiento por defecto en un cierre sin oportunidad de recogida.
  RETURN 'infinity'::timestamptz;
END;
$$;

DROP FUNCTION IF EXISTS public.negocio_guardar_horario(bigint, jsonb);
CREATE FUNCTION public.negocio_guardar_horario(p_refaccionaria_id bigint, p_config jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_fila jsonb; v_zona text; v_hoy date; v_especial boolean; v_fecha date;
  v_abre time; v_cierra time; v_cerrado boolean;
BEGIN
  IF NOT coalesce(privado.administra_refaccionaria(p_refaccionaria_id), false) THEN
    RAISE EXCEPTION 'Solo el administrador del negocio puede guardar su horario' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_config) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_config -> 'semana') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_config -> 'especiales') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_config -> 'abierto_24h') IS DISTINCT FROM 'boolean'
    OR (p_config -> 'zona_horaria' IS NOT NULL AND jsonb_typeof(p_config -> 'zona_horaria') NOT IN ('null','string')) THEN
    RAISE EXCEPTION 'Configura zona_horaria, abierto_24h, semana y especiales con tipos válidos' USING ERRCODE = '22023';
  END IF;
  v_zona := p_config ->> 'zona_horaria';
  IF NOT privado.zona_horaria_valida(v_zona) THEN
    RAISE EXCEPTION 'Zona horaria inválida' USING ERRCODE = '22023';
  END IF;
  v_hoy := (now() AT TIME ZONE coalesce(v_zona, privado.config_texto('zona_horaria', 'America/Monterrey')))::date;
  IF jsonb_array_length(p_config -> 'especiales') > 60 THEN
    RAISE EXCEPTION 'Máximo 60 filas de días especiales' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.refaccionarias WHERE id = p_refaccionaria_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Refaccionaria inexistente' USING ERRCODE = '22023'; END IF;
  DELETE FROM public.horarios_refaccionaria WHERE refaccionaria_id = p_refaccionaria_id;
  DELETE FROM public.horarios_especiales_refaccionaria WHERE refaccionaria_id = p_refaccionaria_id;
  FOREACH v_especial IN ARRAY ARRAY[false,true] LOOP
    FOR v_fila IN SELECT value FROM jsonb_array_elements(p_config -> CASE WHEN v_especial THEN 'especiales' ELSE 'semana' END) LOOP
      v_cerrado := false; v_fecha := NULL; v_abre := NULL; v_cierra := NULL;
      IF jsonb_typeof(v_fila) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Cada tramo debe ser un objeto' USING ERRCODE = '22023';
      END IF;
      IF v_especial THEN
        IF jsonb_typeof(v_fila -> 'cerrado') IS DISTINCT FROM 'boolean'
          OR coalesce(v_fila ->> 'fecha','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          OR (v_fila -> 'motivo' IS NOT NULL AND jsonb_typeof(v_fila -> 'motivo') NOT IN ('null','string')) THEN
          RAISE EXCEPTION 'Especial inválido: fecha AAAA-MM-DD, cerrado booleano y motivo texto' USING ERRCODE = '22023';
        END IF;
        BEGIN v_fecha := (v_fila ->> 'fecha')::date;
        EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
          RAISE EXCEPTION 'Fecha especial inválida' USING ERRCODE = '22023'; END;
        IF v_fecha < v_hoy THEN RAISE EXCEPTION 'La fecha especial no puede ser anterior a hoy en la zona del negocio' USING ERRCODE = '22023'; END IF;
        v_cerrado := (v_fila ->> 'cerrado')::boolean;
      ELSIF coalesce(v_fila ->> 'dia_semana','') !~ '^[0-6]$' THEN
        RAISE EXCEPTION 'Día de semana inválido: usa 0..6' USING ERRCODE = '22023';
      END IF;
      IF v_cerrado THEN
        IF v_fila ->> 'abre' IS NOT NULL OR v_fila ->> 'cierra' IS NOT NULL THEN
          RAISE EXCEPTION 'Un día cerrado no lleva horas' USING ERRCODE = '22023'; END IF;
      ELSE
        IF coalesce(v_fila ->> 'abre','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          OR coalesce(v_fila ->> 'cierra','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
          RAISE EXCEPTION 'Horas inválidas: usa HH:MM' USING ERRCODE = '22023'; END IF;
        v_abre := (v_fila ->> 'abre')::time; v_cierra := (v_fila ->> 'cierra')::time;
        IF v_abre = v_cierra THEN RAISE EXCEPTION 'Apertura y cierre deben ser distintos' USING ERRCODE = '22023'; END IF;
      END IF;
      IF v_especial THEN
        INSERT INTO public.horarios_especiales_refaccionaria(refaccionaria_id,fecha,cerrado,abre,cierra,motivo)
          VALUES (p_refaccionaria_id,v_fecha,v_cerrado,v_abre,v_cierra,v_fila ->> 'motivo');
      ELSE
        INSERT INTO public.horarios_refaccionaria(refaccionaria_id,dia_semana,abre,cierra)
          VALUES (p_refaccionaria_id,(v_fila ->> 'dia_semana')::smallint,v_abre,v_cierra);
      END IF;
    END LOOP;
  END LOOP;
  -- Intervalos en minutos desde la apertura del día: nocturnos terminan después de 1440.
  -- Se comparan tramos que comienzan en la misma fecha/día semanal.
  IF EXISTS (
    WITH filas AS (
      SELECT id, 's' AS tipo, dia_semana::text AS dia, false AS cerrado, abre,cierra
      FROM public.horarios_refaccionaria WHERE refaccionaria_id = p_refaccionaria_id
      UNION ALL SELECT id,'e',fecha::text,cerrado,abre,cierra
      FROM public.horarios_especiales_refaccionaria WHERE refaccionaria_id = p_refaccionaria_id
    ), minutos AS (
      SELECT *, extract(epoch FROM abre)/60 AS a,
        extract(epoch FROM cierra)/60 + CASE WHEN cierra < abre THEN 1440 ELSE 0 END AS b FROM filas
    )
    SELECT 1 FROM minutos x JOIN minutos y ON x.tipo = y.tipo AND x.dia = y.dia AND x.id < y.id
    WHERE x.cerrado OR y.cerrado OR (x.a < y.b AND y.a < x.b)
  ) THEN RAISE EXCEPTION 'Hay tramos solapados o un día cerrado combinado con otros tramos' USING ERRCODE = '22023'; END IF;
  UPDATE public.refaccionarias SET zona_horaria = v_zona,
    abierto_24h = (p_config ->> 'abierto_24h')::boolean WHERE id = p_refaccionaria_id;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,usuario_objetivo,refaccionaria_id,detalle)
    VALUES (auth.uid(),'negocio_guardar_horario',auth.uid(),p_refaccionaria_id,p_config);
END;
$$;

CREATE OR REPLACE FUNCTION public.negocio_ver_horario(p_refaccionaria_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Solo configuración pública; también admite a quienes gestionan el negocio.
  IF NOT EXISTS (SELECT 1 FROM public.refaccionarias r WHERE r.id = p_refaccionaria_id
    AND (privado.gestiona_refaccionaria(r.id) OR
      r.activa)) THEN
    RAISE EXCEPTION 'No tienes acceso a esta refaccionaria' USING ERRCODE = '42501'; END IF;
  -- Lectura: no se audita (solo los cambios administrativos se registran).
  RETURN jsonb_build_object(
    'zona_horaria', (SELECT zona_horaria FROM public.refaccionarias WHERE id = p_refaccionaria_id),
    'zona_efectiva', privado.zona_negocio(p_refaccionaria_id),
    'abierto_24h', (SELECT abierto_24h FROM public.refaccionarias WHERE id = p_refaccionaria_id),
    'configurado', NOT privado.sin_horario_negocio(p_refaccionaria_id, now()),
    'semana', (SELECT coalesce(jsonb_agg(jsonb_build_object('dia_semana',dia_semana,'abre',to_char(date '2000-01-01' + abre,'HH24:MI'),
      'cierra',to_char(date '2000-01-01' + cierra,'HH24:MI')) ORDER BY dia_semana,abre),'[]'::jsonb)
      FROM public.horarios_refaccionaria WHERE refaccionaria_id = p_refaccionaria_id),
    'especiales', (SELECT coalesce(jsonb_agg(jsonb_build_object('fecha',fecha,'cerrado',cerrado,
      'abre',to_char(date '2000-01-01' + abre,'HH24:MI'),'cierra',to_char(date '2000-01-01' + cierra,'HH24:MI'),'motivo',motivo) ORDER BY fecha,abre),'[]'::jsonb)
      FROM public.horarios_especiales_refaccionaria WHERE refaccionaria_id = p_refaccionaria_id));
END;
$$;

-- Solo el predeterminado se mueve al siguiente cierre. Si rebasa el máximo,
-- la validación original rechaza la confirmación sin crear un vencimiento en pleno cierre.
CREATE OR REPLACE FUNCTION public.negocio_cambiar_estado_suborden(
  p_sub_orden_id bigint, p_estado text, p_motivo text, p_recoger_antes timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sub public.sub_ordenes_envio; v_plazo timestamptz;
  v_max integer := privado.config_entero('recogida_horas_max', 72);
BEGIN
  SELECT * INTO v_sub FROM public.sub_ordenes_envio WHERE id = p_sub_orden_id;
  IF NOT FOUND OR NOT privado.gestiona_refaccionaria(v_sub.refaccionaria_id) THEN
    RAISE EXCEPTION 'No tienes acceso a esta sub-orden' USING ERRCODE = '42501';
  END IF;
  IF p_estado IS NULL OR p_estado NOT IN ('Confirmada','Rechazada','Lista para recoger','En ruta') THEN
    RAISE EXCEPTION 'Estado no permitido para el negocio' USING ERRCODE = '22023';
  END IF;
  IF p_estado = 'Rechazada' AND nullif(btrim(p_motivo), '') IS NULL THEN
    RAISE EXCEPTION 'El rechazo requiere un motivo' USING ERRCODE = '22023';
  END IF;
  v_sub := privado.bloquear_suborden(p_sub_orden_id);
  IF v_sub.estado IN ('Pendiente','Confirmada','Lista para recoger') AND v_sub.expira_en < now() THEN
    PERFORM privado.cambiar_estado_suborden(p_sub_orden_id, 'Expirada',
      CASE WHEN v_sub.estado = 'Pendiente' THEN 'Sin respuesta del negocio' ELSE 'No se recogió a tiempo' END);
    RETURN jsonb_build_object('ok', false, 'estado', 'Expirada');
  END IF;
  IF p_estado = 'Confirmada' THEN
    -- Si el máximo configurado baja del predeterminado, se acota el predeterminado.
    v_plazo := coalesce(p_recoger_antes,
      privado.ajustar_cierre_recogida(v_sub.refaccionaria_id,
        now() + least(privado.config_entero('recogida_horas_default', 24), v_max) * interval '1 hour'));
    -- Si el ajuste al horario rebasa el máximo, el predeterminado es el fin del último tramo abierto
    -- dentro del máximo (nunca un cierre); solo falla si el negocio no abre en todo ese periodo.
    IF p_recoger_antes IS NULL AND (NOT isfinite(v_plazo) OR v_plazo > now() + v_max * interval '1 hour') THEN
      SELECT max(least(t.fin, now() + v_max * interval '1 hour')) INTO v_plazo
        FROM privado.tramos_abiertos(v_sub.refaccionaria_id, now(), now() + v_max * interval '1 hour') t;
      v_plazo := coalesce(v_plazo, 'infinity'::timestamptz);
    END IF;
    IF NOT isfinite(v_plazo) OR v_plazo <= now() OR v_plazo > now() + v_max * interval '1 hour' THEN
      RAISE EXCEPTION 'Plazo de recogida fuera de los límites permitidos' USING ERRCODE = '22023';
    END IF;
  END IF;
  PERFORM privado.cambiar_estado_suborden(p_sub_orden_id, p_estado, p_motivo);
  IF p_estado IN ('Confirmada','En ruta') THEN
    UPDATE public.sub_ordenes_envio SET expira_en = v_plazo WHERE id = p_sub_orden_id;
    UPDATE public.reservas_stock SET expira_en = v_plazo WHERE sub_orden_id = p_sub_orden_id AND estado = 'activa';
  END IF;
  IF p_estado = 'Confirmada' THEN
    INSERT INTO public.codigos_entrega (sub_orden_id, codigo)
      VALUES (p_sub_orden_id, privado.nuevo_codigo_entrega());
  END IF;
  RETURN jsonb_build_object('ok', true, 'estado', p_estado);
END;
$$;

CREATE OR REPLACE FUNCTION public.negocio_simular_vencimientos(
  p_refaccionaria_id bigint, p_desde timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_hasta timestamptz; v_max integer := privado.config_entero('recogida_horas_max',72);
BEGIN
  IF NOT coalesce(privado.gestiona_refaccionaria(p_refaccionaria_id),false) THEN
    RAISE EXCEPTION 'No tienes acceso a esta refaccionaria' USING ERRCODE = '42501'; END IF;
  IF p_desde IS NULL OR NOT isfinite(p_desde) THEN
    RAISE EXCEPTION 'La fecha de simulación debe ser finita' USING ERRCODE = '22023'; END IF;
  v_hasta := privado.ajustar_cierre_recogida(p_refaccionaria_id,
    p_desde + least(privado.config_entero('recogida_horas_default',24),v_max) * interval '1 hour');
  -- Misma regla que la confirmación: rebasado el máximo, fin del último tramo abierto dentro de él.
  -- Vista previa de solo lectura: no se audita (evita llenar la auditoría al abrir la pestaña).
  IF v_hasta > p_desde + v_max * interval '1 hour' THEN
    SELECT max(least(t.fin, p_desde + v_max * interval '1 hour')) INTO v_hasta
      FROM privado.tramos_abiertos(p_refaccionaria_id, p_desde, p_desde + v_max * interval '1 hour') t;
  END IF;
  RETURN jsonb_build_object(
    'abierto_ahora', EXISTS (SELECT 1 FROM privado.tramos_abiertos(p_refaccionaria_id,p_desde,p_desde + interval '1 second')
      WHERE inicio = p_desde),
    'respuesta_hasta', privado.vencimiento_respuesta(p_refaccionaria_id,p_desde),
    'recogida_default_hasta',v_hasta,
    'sin_horario',privado.sin_horario_negocio(p_refaccionaria_id,p_desde));
END;
$$;
CREATE OR REPLACE FUNCTION public.negocio_bandeja_pedidos(
  p_refaccionaria_id bigint DEFAULT NULL, p_limite integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_refaccionaria_id IS NULL THEN
    IF NOT privado.es_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin' USING ERRCODE = '42501'; END IF;
  ELSIF NOT privado.gestiona_refaccionaria(p_refaccionaria_id) THEN
    RAISE EXCEPTION 'No tienes acceso a esta refaccionaria' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(b.entrada ORDER BY b.created_at DESC, b.id DESC), '[]'::jsonb)
    FROM (
      SELECT s.id, s.created_at, jsonb_build_object(
        'sub_orden_id', s.id, 'pedido_id', s.pedido_id,
        'refaccionaria_id', s.refaccionaria_id, 'refaccionaria', r.nombre_comercial,
        'creado_en', s.created_at, 'estado_sub_orden', s.estado, 'estado_pedido', p.estado,
        'sin_horario', privado.sin_horario_negocio(s.refaccionaria_id, now()),
        'es_demo', p.es_demo, 'modalidad_entrega', s.modalidad_entrega,
        'expira_en', s.expira_en, 'entregada_en', s.entregada_en, 'cobro_reportado', s.cobro_reportado,
        'vence_por', CASE WHEN s.expira_en IS NULL THEN NULL
          WHEN s.estado = 'Pendiente' THEN 'respuesta'
          WHEN s.estado IN ('Confirmada','Lista para recoger') THEN 'recogida' ELSE NULL END,
        'transiciones_permitidas', CASE
          WHEN s.estado IN ('Pendiente','Confirmada','Lista para recoger') AND s.expira_en < now() THEN ARRAY[]::text[]
          WHEN s.estado = 'Pendiente' THEN ARRAY['Confirmada','Rechazada']
          WHEN s.estado = 'Confirmada' AND s.modalidad_entrega = 'recoger_tienda' THEN ARRAY['Lista para recoger']
          WHEN s.estado = 'Confirmada' THEN ARRAY['En ruta']
          WHEN s.estado IN ('Lista para recoger','En ruta') THEN ARRAY['Entregada']
          ELSE ARRAY[]::text[] END,
        'destino_tipo', s.destino_tipo, 'destino_texto', s.destino_texto,
        'destino_lat', CASE WHEN s.modalidad_entrega <> 'recoger_tienda' THEN s.destino_gps_lat END,
        'destino_lng', CASE WHEN s.modalidad_entrega <> 'recoger_tienda' THEN s.destino_gps_lng END,
        'distancia_km', s.distancia_km, 'costo_envio', s.costo_envio, 'notas_cliente', p.notas_cliente,
        'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'producto_id', i.producto_id, 'nombre_producto', i.nombre_producto, 'sku', i.sku,
          'cantidad', i.cantidad, 'precio_unitario', i.precio_unitario, 'subtotal', i.subtotal)
          ORDER BY i.id), '[]'::jsonb) FROM public.pedido_items i WHERE i.sub_orden_id = s.id)
      ) AS entrada
      FROM public.sub_ordenes_envio s
      JOIN public.pedidos p ON p.id = s.pedido_id
      LEFT JOIN public.refaccionarias r ON r.id = s.refaccionaria_id
      WHERE s.tipo_suborden = 'refacciones'
        AND (p_refaccionaria_id IS NULL OR s.refaccionaria_id = p_refaccionaria_id)
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT greatest(1, least(coalesce(p_limite, 50), 200))
    ) b
  );
END;
$$;

REVOKE ALL ON FUNCTION public.negocio_guardar_horario(bigint,jsonb),
  public.negocio_ver_horario(bigint), public.negocio_simular_vencimientos(bigint,timestamptz)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.negocio_guardar_horario(bigint,jsonb),
  public.negocio_ver_horario(bigint), public.negocio_simular_vencimientos(bigint,timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION privado.zona_negocio(bigint), privado.sin_horario_negocio(bigint,timestamptz),
  privado.tramos_abiertos(bigint,timestamptz,timestamptz), privado.ajustar_cierre_recogida(bigint,timestamptz)
  FROM PUBLIC, anon, authenticated;
-- Negocios reales sin horario operativo (ni 24 h) no reciben reservas: no se prometen plazos de
-- confirmación que no se pueden calcular. Los DEMO se permiten (avisados como «sin horario»).
CREATE OR REPLACE FUNCTION privado.fijar_respuesta_suborden()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.tipo_suborden = 'refacciones' AND NEW.estado = 'Pendiente' THEN
    IF NOT coalesce((SELECT r.es_demo FROM public.refaccionarias r WHERE r.id = NEW.refaccionaria_id), false)
       AND privado.sin_horario_negocio(NEW.refaccionaria_id, now()) THEN
      PERFORM privado.checkout_error('negocio_sin_horario', jsonb_build_object('refaccionaria_id', NEW.refaccionaria_id));
    END IF;
    NEW.expira_en := privado.vencimiento_respuesta(NEW.refaccionaria_id, now());
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION privado.fijar_respuesta_suborden() FROM PUBLIC, anon, authenticated;

COMMIT;
