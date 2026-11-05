-- RES-5. Valores de configuración: provisional, decisión comercial.
-- Checkout: copia literal de 20261106_reservas_y_estados.sql con SOLO estos cambios:
-- 1) advisory lock por usuario tras autenticar, antes del bloque idempotente existente;
-- 2) tres límites tras devolver reintentos idempotentes, antes de checkout_calcular;
-- 3) elimina el UPDATE final expira_en = now() + privado.ventana_reserva().
-- Los dos triggers BEFORE INSERT calculan/copian el plazo por negocio. No se modifica
-- ventana_reserva ni se introduce un NULL transitorio. Precios, DEMO, stock e idempotencia se conservan.
BEGIN;
INSERT INTO public.configuracion_publica (clave, valor) VALUES
  ('respuesta_minutos', '30'), ('recogida_horas_default', '24'), ('recogida_horas_max', '72'),
  ('max_pedidos_abiertos_usuario', '3'), ('max_pedidos_por_hora_usuario', '5'),
  ('max_unidades_por_producto', '10'), ('zona_horaria', '"America/Monterrey"')
ON CONFLICT (clave) DO NOTHING;

CREATE OR REPLACE FUNCTION privado.config_entero(clave text, respaldo integer)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_valor text; v_numero integer;
BEGIN
  SELECT c.valor #>> '{}' INTO v_valor FROM public.configuracion_publica c WHERE c.clave = $1;
  IF v_valor IS NULL OR v_valor !~ '^[0-9]+$' THEN RETURN respaldo; END IF;
  v_numero := v_valor::integer;
  RETURN CASE WHEN v_numero > 0 THEN v_numero ELSE respaldo END;
EXCEPTION WHEN numeric_value_out_of_range OR invalid_text_representation THEN RETURN respaldo;
END;
$$;
CREATE OR REPLACE FUNCTION privado.config_texto(clave text, respaldo text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_valor text;
BEGIN
  SELECT btrim(c.valor #>> '{}') INTO v_valor FROM public.configuracion_publica c
    WHERE c.clave = $1 AND jsonb_typeof(c.valor) = 'string';
  IF nullif(v_valor, '') IS NULL THEN RETURN respaldo; END IF;
  IF clave = 'zona_horaria' AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = v_valor) THEN
    RETURN respaldo;
  END IF;
  RETURN v_valor;
END;
$$;

CREATE TABLE IF NOT EXISTS public.horarios_refaccionaria (
  id bigserial PRIMARY KEY,
  refaccionaria_id bigint NOT NULL REFERENCES public.refaccionarias(id) ON DELETE CASCADE,
  dia_semana smallint NOT NULL CHECK (dia_semana BETWEEN 0 AND 6), -- domingo = EXTRACT(dow) = 0
  abre time NOT NULL, cierra time NOT NULL, CHECK (cierra > abre)
);
CREATE INDEX IF NOT EXISTS horarios_refaccionaria_dia_idx ON public.horarios_refaccionaria(refaccionaria_id, dia_semana);
ALTER TABLE public.horarios_refaccionaria ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.horarios_refaccionaria FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.horarios_refaccionaria_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.horarios_refaccionaria TO anon, authenticated;
DROP POLICY IF EXISTS horarios_lectura ON public.horarios_refaccionaria;
-- La subconsulta respeta el RLS público de refaccionarias: solo negocios visibles para el lector.
CREATE POLICY horarios_lectura ON public.horarios_refaccionaria FOR SELECT TO anon, authenticated
  USING (EXISTS (SELECT 1 FROM public.refaccionarias r WHERE r.id = horarios_refaccionaria.refaccionaria_id));

CREATE OR REPLACE FUNCTION public.negocio_guardar_horario(p_refaccionaria_id bigint, p_tramos jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_tramo jsonb; v_dia smallint; v_abre time; v_cierra time;
BEGIN
  IF NOT coalesce(privado.administra_refaccionaria(p_refaccionaria_id), false) THEN
    RAISE EXCEPTION 'Solo el administrador del negocio puede guardar su horario' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_tramos) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Los tramos deben ser un arreglo' USING ERRCODE = '22023';
  END IF;
  -- Serializa reemplazos del mismo negocio; los errores revierten también el DELETE.
  PERFORM 1 FROM public.refaccionarias WHERE id = p_refaccionaria_id FOR UPDATE;
  DELETE FROM public.horarios_refaccionaria WHERE refaccionaria_id = p_refaccionaria_id;
  FOR v_tramo IN SELECT value FROM jsonb_array_elements(p_tramos) LOOP
    IF jsonb_typeof(v_tramo) IS DISTINCT FROM 'object'
        OR coalesce(v_tramo ->> 'dia_semana', '') !~ '^[0-6]$'
        OR coalesce(v_tramo ->> 'abre', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
        OR coalesce(v_tramo ->> 'cierra', '') !~ '^(([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?|24:00(:00)?)$' THEN
      RAISE EXCEPTION 'Tramo inválido: dia_semana 0..6 y horas HH:MM[:SS]' USING ERRCODE = '22023';
    END IF;
    v_dia := (v_tramo ->> 'dia_semana')::smallint;
    v_abre := (v_tramo ->> 'abre')::time; v_cierra := (v_tramo ->> 'cierra')::time;
    IF v_cierra <= v_abre THEN
      RAISE EXCEPTION 'El cierre debe ser posterior a la apertura; dividir turnos nocturnos por día' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.horarios_refaccionaria(refaccionaria_id, dia_semana, abre, cierra)
      VALUES (p_refaccionaria_id, v_dia, v_abre, v_cierra);
  END LOOP;
  INSERT INTO public.auditoria_administrativa (actor_id, accion, usuario_objetivo, refaccionaria_id, detalle)
    VALUES (auth.uid(), 'negocio_guardar_horario', auth.uid(), p_refaccionaria_id,
      jsonb_build_object('tramos', p_tramos));
END;
$$;
REVOKE ALL ON FUNCTION public.negocio_guardar_horario(bigint,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.negocio_guardar_horario(bigint,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION privado.vencimiento_respuesta(p_refaccionaria_id bigint, p_desde timestamptz)
RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_restante interval := privado.config_entero('respuesta_minutos', 30) * interval '1 minute';
  v_zona text := privado.config_texto('zona_horaria', 'America/Monterrey');
  v_fecha date := (p_desde AT TIME ZONE v_zona)::date;
  v_cursor timestamptz := p_desde; v_inicio timestamptz; v_fin timestamptz; v_tramo record; v_dia integer;
BEGIN
  IF p_desde IS NULL THEN RETURN NULL; END IF;
  -- Sin estructura se usa tiempo corrido; horario_atencion es texto libre y no se interpreta.
  IF coalesce((SELECT abierto_24h FROM public.refaccionarias WHERE id = p_refaccionaria_id), false)
      OR NOT EXISTS (SELECT 1 FROM public.horarios_refaccionaria WHERE refaccionaria_id = p_refaccionaria_id) THEN
    RETURN p_desde + v_restante;
  END IF;
  FOR v_dia IN 0..13 LOOP
    FOR v_tramo IN SELECT abre, cierra FROM public.horarios_refaccionaria
        WHERE refaccionaria_id = p_refaccionaria_id AND dia_semana = extract(dow FROM v_fecha + v_dia)
        ORDER BY abre, cierra LOOP
      v_inicio := greatest(v_cursor, ((v_fecha + v_dia) + v_tramo.abre) AT TIME ZONE v_zona);
      v_fin := ((v_fecha + v_dia) + v_tramo.cierra) AT TIME ZONE v_zona;
      IF v_fin > v_inicio THEN
        IF v_fin - v_inicio >= v_restante THEN RETURN v_inicio + v_restante; END IF;
        v_restante := v_restante - (v_fin - v_inicio);
        v_cursor := v_fin; -- evita contar dos veces tramos solapados
      END IF;
    END LOOP;
  END LOOP;
  -- Búsqueda acotada a 14 días: sin apertura/capacidad suficiente, respaldo corrido.
  RETURN p_desde + privado.config_entero('respuesta_minutos', 30) * interval '1 minute';
END;
$$;

-- En ruta no hay mercancía retenida para recogida: ambas fechas admiten NULL.
ALTER TABLE public.reservas_stock ALTER COLUMN expira_en DROP NOT NULL;
CREATE INDEX IF NOT EXISTS subordenes_res5_expira_idx ON public.sub_ordenes_envio(expira_en)
  WHERE tipo_suborden = 'refacciones' AND estado IN ('Pendiente','Confirmada','Lista para recoger');
CREATE OR REPLACE FUNCTION privado.fijar_respuesta_suborden()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.tipo_suborden = 'refacciones' AND NEW.estado = 'Pendiente' THEN
    NEW.expira_en := privado.vencimiento_respuesta(NEW.refaccionaria_id, now());
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION privado.copiar_vencimiento_reserva()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  SELECT expira_en INTO NEW.expira_en FROM public.sub_ordenes_envio WHERE id = NEW.sub_orden_id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS res5_respuesta_suborden ON public.sub_ordenes_envio;
CREATE TRIGGER res5_respuesta_suborden BEFORE INSERT ON public.sub_ordenes_envio
  FOR EACH ROW EXECUTE FUNCTION privado.fijar_respuesta_suborden();
DROP TRIGGER IF EXISTS res5_vencimiento_reserva ON public.reservas_stock;
CREATE TRIGGER res5_vencimiento_reserva BEFORE INSERT ON public.reservas_stock
  FOR EACH ROW EXECUTE FUNCTION privado.copiar_vencimiento_reserva();

CREATE OR REPLACE FUNCTION public.checkout_crear_pedido(p_solicitud jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_usuario uuid := (SELECT auth.uid());
  v_clave_idem uuid;
  v_existente record;
  v_calc jsonb;
  v_resumen jsonb;
  v_esperado numeric;
  v_pedido_id bigint;
  v_sub jsonb;
  v_sub_id bigint;
  v_srv jsonb;
  v_destino jsonb;
  v_tipo_item text;
  v_hay_productos boolean;
  v_todas_recoger boolean;
  v_metodo text;
  v_direccion text;
  v_mov record;
BEGIN
  IF v_usuario IS NULL THEN
    PERFORM privado.checkout_error('no_autenticado');
  END IF;

  -- Serializa todos los checkouts del usuario, incluso con distintas claves.
  PERFORM pg_advisory_xact_lock(hashtext(v_usuario::text));

  IF p_solicitud ? 'clave_idempotencia' THEN
    BEGIN
      v_clave_idem := (p_solicitud ->> 'clave_idempotencia')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'clave_idempotencia_invalida'));
    END;
    -- Doble clic o reintento de red: se devuelve el pedido ya creado sin tocar el stock otra vez.
    -- El advisory lock serializa dos envíos simultáneos con la misma clave.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_usuario::text || v_clave_idem::text, 0));
    SELECT id, subtotal_productos, subtotal_envios, subtotal_servicios, impuestos, total INTO v_existente
      FROM public.pedidos WHERE user_id = v_usuario AND clave_idempotencia = v_clave_idem;
    IF FOUND THEN
      RETURN jsonb_build_object('pedido_id', v_existente.id, 'repetido', true, 'resumen', jsonb_build_object(
        'subtotal_productos', v_existente.subtotal_productos, 'subtotal_envios', v_existente.subtotal_envios,
        'subtotal_servicios', v_existente.subtotal_servicios, 'iva', v_existente.impuestos, 'total', v_existente.total));
    END IF;
  END IF;

  -- La devolución idempotente anterior no consume ningún límite.
  IF (SELECT count(*) FROM public.pedidos p WHERE p.user_id = v_usuario AND EXISTS (
        SELECT 1 FROM public.sub_ordenes_envio s WHERE s.pedido_id = p.id AND s.tipo_suborden = 'refacciones'
          AND s.estado IN ('Pendiente','Confirmada','Lista para recoger','En ruta')))
      >= privado.config_entero('max_pedidos_abiertos_usuario', 3) THEN
    PERFORM privado.checkout_error('limite_pedidos', jsonb_build_object('motivo', 'pedidos_abiertos'));
  END IF;
  IF (SELECT count(*) FROM public.pedidos WHERE user_id = v_usuario AND created_at >= now() - interval '1 hour')
      >= privado.config_entero('max_pedidos_por_hora_usuario', 5) THEN
    PERFORM privado.checkout_error('limite_pedidos', jsonb_build_object('motivo', 'pedidos_por_hora'));
  END IF;
  -- Se suman destinos/filas duplicadas del mismo producto antes del cálculo y sus bloqueos de stock.
  -- json_numero conserva la validación de entradas del checkout vigente.
  IF jsonb_typeof(p_solicitud -> 'partidas') = 'array' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_solicitud -> 'partidas') l
      GROUP BY privado.json_numero(l, 'producto_id')
      HAVING sum(privado.json_numero(l, 'cantidad')) > privado.config_entero('max_unidades_por_producto', 10)
  ) THEN
    PERFORM privado.checkout_error('limite_pedidos', jsonb_build_object('motivo', 'unidades_por_producto'));
  END IF;

  v_calc := privado.checkout_calcular(p_solicitud, v_usuario, true);
  v_resumen := v_calc -> 'resumen';

  IF p_solicitud ? 'total_esperado' THEN
    v_esperado := privado.json_numero(p_solicitud, 'total_esperado');
    IF v_esperado IS NULL OR privado.centavos(v_esperado) <> privado.centavos((v_resumen ->> 'total')::numeric) THEN
      PERFORM privado.checkout_error('precio_cambiado', jsonb_build_object(
        'total_esperado', p_solicitud -> 'total_esperado', 'resumen', v_resumen,
        'partidas', (SELECT coalesce(jsonb_agg(l - 'grupo'), '[]'::jsonb) FROM jsonb_array_elements(v_calc -> 'partidas') l)));
    END IF;
  END IF;

  v_hay_productos := jsonb_array_length(v_calc -> 'partidas') > 0;
  SELECT coalesce(bool_and(s ->> 'modalidad' = 'recoger_tienda'), true) INTO v_todas_recoger
    FROM jsonb_array_elements(v_calc -> 'sub_ordenes') s;
  v_metodo := CASE
    WHEN NOT v_hay_productos THEN 'solo_servicios'
    WHEN v_todas_recoger AND jsonb_array_length(v_calc -> 'servicios') = 0 THEN 'tienda'
    ELSE 'multi_destino' END;
  SELECT left(string_agg(t, ' · '), 500) INTO v_direccion FROM (
    SELECT CASE s -> 'destino' ->> 'tipo'
             WHEN 'recoger_tienda' THEN '[recoger] ' || coalesce(s ->> 'sucursal_nombre', 'Mostrador')
             ELSE '[' || (s -> 'destino' ->> 'tipo') || '] ' || coalesce(s -> 'destino' ->> 'etiqueta', '') END AS t
      FROM jsonb_array_elements(v_calc -> 'sub_ordenes') s
    UNION ALL
    SELECT '[servicio] ' || (s ->> 'tipo') || ' — ' || (s ->> 'nombre_proveedor')
      FROM jsonb_array_elements(v_calc -> 'servicios') s) x;

  INSERT INTO public.pedidos (user_id, estado, metodo_pago, metodo_entrega, direccion, notas_cliente,
                              subtotal_productos, subtotal_envios, subtotal_servicios, impuestos, total,
                              items, clave_idempotencia, es_demo)
  VALUES (v_usuario, 'Pendiente', NULL, v_metodo, v_direccion, nullif(p_solicitud ->> 'referencias', ''),
          (v_resumen ->> 'subtotal_productos')::numeric, (v_resumen ->> 'subtotal_envios')::numeric,
          (v_resumen ->> 'subtotal_servicios')::numeric, (v_resumen ->> 'iva')::numeric, (v_resumen ->> 'total')::numeric,
          jsonb_build_object('version', 'servidor-v1', 'sub_ordenes', v_calc -> 'sub_ordenes',
                             'servicios', v_calc -> 'servicios', 'resumen', v_resumen),
          v_clave_idem, (SELECT public.modo_demo_activo()))
  RETURNING id INTO v_pedido_id;

  FOR v_sub IN SELECT value FROM jsonb_array_elements(v_calc -> 'sub_ordenes') LOOP
    v_destino := v_sub -> 'destino';
    INSERT INTO public.sub_ordenes_envio (pedido_id, tipo_suborden, destino_tipo, destino_direccion_id,
                                          destino_gps_lat, destino_gps_lng, destino_texto, modalidad_entrega,
                                          costo_envio, distancia_km, refaccionaria_id, establecimiento_id,
                                          origen_lat, origen_lng)
    VALUES (v_pedido_id, 'refacciones', v_destino ->> 'tipo', (v_destino ->> 'direccion_id')::bigint,
            (v_destino ->> 'lat')::double precision, (v_destino ->> 'lng')::double precision,
            CASE v_destino ->> 'tipo' WHEN 'recoger_tienda' THEN '[recoger] ' || coalesce(v_sub ->> 'sucursal_nombre', 'Mostrador')
                 ELSE '[' || (v_destino ->> 'tipo') || '] ' || coalesce(v_destino ->> 'etiqueta', '') END,
            v_sub ->> 'modalidad', (v_sub ->> 'costo_envio')::numeric, (v_sub ->> 'km_facturable')::numeric,
            (v_sub ->> 'refaccionaria_id')::bigint, (v_destino ->> 'establecimiento_id')::bigint,
            (v_sub ->> 'origen_lat')::double precision, (v_sub ->> 'origen_lng')::double precision)
    RETURNING id INTO v_sub_id;

    INSERT INTO public.pedido_items (pedido_id, sub_orden_id, producto_id, nombre_producto, sku, cantidad,
                                     precio_unitario, subtotal, tipo_item)
    SELECT v_pedido_id, v_sub_id, (l ->> 'producto_id')::bigint, l ->> 'nombre', l ->> 'sku', (l ->> 'cantidad')::int,
           (l ->> 'precio_unitario')::numeric, (l ->> 'subtotal')::numeric, 'refaccion'
      FROM jsonb_array_elements(v_calc -> 'partidas') l
     WHERE l ->> 'grupo' = v_sub ->> 'clave'
     ORDER BY (l ->> 'indice')::int;
  END LOOP;

  FOR v_srv IN SELECT value FROM jsonb_array_elements(v_calc -> 'servicios') LOOP
    v_destino := v_srv -> 'destino';
    v_tipo_item := 'servicio_' || (v_srv ->> 'tipo');
    INSERT INTO public.sub_ordenes_envio (pedido_id, tipo_suborden, destino_tipo, destino_direccion_id,
                                          destino_gps_lat, destino_gps_lng, destino_texto, modalidad_entrega,
                                          costo_envio, distancia_km, establecimiento_id, origen_lat, origen_lng)
    VALUES (v_pedido_id, 'servicio', v_destino ->> 'tipo', (v_destino ->> 'direccion_id')::bigint,
            (v_destino ->> 'lat')::double precision, (v_destino ->> 'lng')::double precision,
            '[servicio] ' || (v_srv ->> 'tipo') || ' — ' || (v_srv ->> 'nombre_proveedor'),
            v_tipo_item, 0, (v_srv ->> 'km_facturable')::numeric, (v_srv ->> 'establecimiento_id')::bigint,
            (v_srv ->> 'origen_lat')::double precision, (v_srv ->> 'origen_lng')::double precision)
    RETURNING id INTO v_sub_id;

    INSERT INTO public.pedido_items (pedido_id, sub_orden_id, producto_id, nombre_producto, sku, cantidad,
                                     precio_unitario, subtotal, tipo_item, establecimiento_id)
    VALUES (v_pedido_id, v_sub_id, NULL,
            (v_srv ->> 'nombre_proveedor') || ' (' || (v_srv ->> 'km_facturable') || ' km)',
            'SRV-' || upper(v_srv ->> 'tipo') || '-' || (v_srv ->> 'establecimiento_id'), 1,
            (v_srv ->> 'total')::numeric, (v_srv ->> 'total')::numeric, v_tipo_item,
            (v_srv ->> 'establecimiento_id')::bigint);
  END LOOP;

  -- Reserva de disponible (filas ya bloqueadas); aún no es una venta.
  FOR v_mov IN
    SELECT (l ->> 'producto_id')::bigint AS producto_id, sum((l ->> 'cantidad')::int) AS cantidad,
           min((l ->> 'precio_unitario')::numeric) AS precio
      FROM jsonb_array_elements(v_calc -> 'partidas') l GROUP BY 1 ORDER BY 1
  LOOP
    UPDATE public.productos
       SET stock_actual = coalesce(stock_actual, stock, 0) - v_mov.cantidad,
           stock_reservado = stock_reservado + v_mov.cantidad
     WHERE id = v_mov.producto_id AND coalesce(stock_actual, stock, 0) >= v_mov.cantidad;
    IF NOT FOUND THEN
      PERFORM privado.checkout_error('stock_insuficiente', jsonb_build_object('productos',
        jsonb_build_array(jsonb_build_object('producto_id', v_mov.producto_id, 'solicitado', v_mov.cantidad))));
    END IF;
  END LOOP;

  INSERT INTO public.reservas_stock
    (pedido_id, sub_orden_id, pedido_item_id, producto_id, refaccionaria_id, cantidad, estado, expira_en)
    SELECT i.pedido_id, i.sub_orden_id, i.id, i.producto_id, s.refaccionaria_id, i.cantidad, 'activa', s.expira_en
    FROM public.pedido_items i JOIN public.sub_ordenes_envio s ON s.id = i.sub_orden_id
    WHERE i.pedido_id = v_pedido_id AND i.tipo_item = 'refaccion';
  INSERT INTO public.historial_estados_suborden (sub_orden_id, estado_anterior, estado_nuevo, actor_id)
    SELECT id, NULL, 'Pendiente', v_usuario FROM public.sub_ordenes_envio
    WHERE pedido_id = v_pedido_id AND tipo_suborden = 'refacciones';

  RETURN jsonb_build_object('pedido_id', v_pedido_id, 'repetido', false, 'resumen', v_resumen);
END;
$$;

CREATE OR REPLACE FUNCTION privado.cambiar_estado_suborden(p_id bigint, p_nuevo text, p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sub public.sub_ordenes_envio; v_res record;
BEGIN
  v_sub := privado.bloquear_suborden(p_id);
  IF p_nuevo IS NULL OR NOT (
    (v_sub.estado = 'Pendiente' AND p_nuevo IN ('Confirmada','Rechazada','Cancelada','Expirada'))
    OR (v_sub.estado = 'Confirmada' AND (p_nuevo IN ('Cancelada','Expirada')
      OR (p_nuevo = 'Lista para recoger' AND v_sub.modalidad_entrega = 'recoger_tienda')
      OR (p_nuevo = 'En ruta' AND v_sub.modalidad_entrega <> 'recoger_tienda')))
    OR (v_sub.estado = 'Lista para recoger' AND p_nuevo = 'Expirada')
    OR (v_sub.estado IN ('Lista para recoger','En ruta') AND p_nuevo = 'Entregada')) THEN
    RAISE EXCEPTION 'Transición de sub-orden inválida' USING ERRCODE = '22023';
  END IF;
  IF p_nuevo = 'Expirada' AND (v_sub.expira_en IS NULL OR v_sub.expira_en >= now()) THEN
    RAISE EXCEPTION 'Solo se puede expirar por vencimiento' USING ERRCODE = '22023';
  END IF;
  IF p_nuevo IN ('Confirmada','Lista para recoger','En ruta','Entregada')
      AND v_sub.estado IN ('Pendiente','Confirmada','Lista para recoger') AND v_sub.expira_en < now() THEN
    RAISE EXCEPTION 'La reserva ha vencido' USING ERRCODE = '22023';
  END IF;
  IF p_nuevo IN ('Rechazada','Cancelada','Expirada') THEN
    FOR v_res IN SELECT * FROM public.reservas_stock WHERE sub_orden_id = p_id AND estado = 'activa'
        ORDER BY producto_id, id FOR UPDATE LOOP
      UPDATE public.productos SET stock_actual = stock_actual + v_res.cantidad,
        stock_reservado = stock_reservado - v_res.cantidad WHERE id = v_res.producto_id;
      UPDATE public.reservas_stock SET estado = 'liberada', motivo_cierre = coalesce(p_motivo, p_nuevo),
        cerrada_en = now() WHERE id = v_res.id;
    END LOOP;
  END IF;
  UPDATE public.sub_ordenes_envio SET estado = p_nuevo, updated_at = now(),
    motivo_cierre = CASE WHEN p_nuevo IN ('Rechazada','Cancelada','Expirada') THEN coalesce(p_motivo, p_nuevo) ELSE motivo_cierre END
    WHERE id = p_id;
  INSERT INTO public.historial_estados_suborden (sub_orden_id, estado_anterior, estado_nuevo, actor_id, motivo)
    VALUES (p_id, v_sub.estado, p_nuevo, auth.uid(), p_motivo);
  UPDATE public.pedidos SET estado = (
    SELECT CASE
      WHEN bool_and(s.estado IN ('Rechazada','Cancelada','Expirada','Entregada')) THEN
        CASE WHEN bool_or(s.estado = 'Entregada') THEN 'Completado' ELSE 'Cancelado' END
      WHEN bool_or(s.estado IN ('Confirmada','Lista para recoger','En ruta','Entregada')) THEN 'En proceso'
      ELSE 'Pendiente' END
    FROM public.sub_ordenes_envio s WHERE s.pedido_id = v_sub.pedido_id AND s.tipo_suborden = 'refacciones'
  ), updated_at = now() WHERE id = v_sub.pedido_id;
END;
$$;
-- Sin DEFAULT en la sobrecarga de cuatro argumentos para evitar ambigüedad en PostgREST.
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
      now() + least(privado.config_entero('recogida_horas_default', 24), v_max) * interval '1 hour');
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
CREATE OR REPLACE FUNCTION public.negocio_cambiar_estado_suborden(
  p_sub_orden_id bigint, p_estado text, p_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.negocio_cambiar_estado_suborden(p_sub_orden_id, p_estado, p_motivo, NULL::timestamptz);
$$;
REVOKE ALL ON FUNCTION public.negocio_cambiar_estado_suborden(bigint,text,text,timestamptz),
  public.negocio_cambiar_estado_suborden(bigint,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.negocio_cambiar_estado_suborden(bigint,text,text,timestamptz),
  public.negocio_cambiar_estado_suborden(bigint,text,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.liberar_reservas_vencidas()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id bigint; v_sub public.sub_ordenes_envio; v_total integer := 0;
BEGIN
  -- Sin sesión solo para invocación interna; authenticated sin claim y anon no son trabajos internos.
  IF NOT privado.es_superadmin() AND (auth.uid() IS NOT NULL
      OR coalesce(current_setting('role', true), '') IN ('anon','authenticated')) THEN
    RAISE EXCEPTION 'Solo el superadmin o una ejecución sin sesión' USING ERRCODE = '42501';
  END IF;
  FOR v_id IN SELECT id FROM public.sub_ordenes_envio WHERE tipo_suborden = 'refacciones'
      AND estado IN ('Pendiente','Confirmada','Lista para recoger') AND expira_en < now() ORDER BY pedido_id, id LOOP
    v_sub := privado.bloquear_suborden(v_id);
    IF v_sub.estado IN ('Pendiente','Confirmada','Lista para recoger') AND v_sub.expira_en < now() THEN
      PERFORM privado.cambiar_estado_suborden(v_id, 'Expirada',
        CASE WHEN v_sub.estado = 'Pendiente' THEN 'Sin respuesta del negocio' ELSE 'No se recogió a tiempo' END);
      v_total := v_total + 1;
    END IF;
  END LOOP;
  RETURN v_total;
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
REVOKE EXECUTE ON FUNCTION public.negocio_bandeja_pedidos(bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.negocio_bandeja_pedidos(bigint, integer) TO authenticated;
REVOKE ALL ON FUNCTION privado.config_entero(text,integer), privado.config_texto(text,text),
  privado.vencimiento_respuesta(bigint,timestamptz), privado.fijar_respuesta_suborden(),
  privado.copiar_vencimiento_reserva(), privado.cambiar_estado_suborden(bigint,text,text) FROM PUBLIC, anon, authenticated;

-- No instala extensiones. La activación de pg_cron es un paso separado.
DO $cron$
DECLARE v_job bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'cron') THEN
    FOR v_job IN SELECT jobid FROM cron.job WHERE jobname = 'autotech_liberar_reservas' LOOP
      PERFORM cron.unschedule(v_job);
    END LOOP;
    PERFORM cron.schedule('autotech_liberar_reservas', '*/5 * * * *', 'SELECT public.liberar_reservas_vencidas();');
  ELSE
    RAISE NOTICE 'pg_cron no instalado: no se programó autotech_liberar_reservas';
  END IF;
END;
$cron$;
COMMIT;
