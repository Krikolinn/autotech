-- RES-1/2/3: disponible = stock = stock_actual; físico = disponible + reservado.
-- La venta ocurre al entregar. El código y cobro_reportado no acreditan pago.
BEGIN;
ALTER TABLE public.productos ADD COLUMN stock_reservado integer NOT NULL DEFAULT 0 CHECK (stock_reservado >= 0);
ALTER TABLE public.sub_ordenes_envio
  ADD COLUMN expira_en timestamptz, ADD COLUMN entregada_en timestamptz,
  ADD COLUMN cobro_reportado boolean NOT NULL DEFAULT false, ADD COLUMN motivo_cierre text;
CREATE TABLE public.reservas_stock (
  id bigserial PRIMARY KEY, pedido_id bigint NOT NULL REFERENCES public.pedidos(id),
  sub_orden_id bigint NOT NULL REFERENCES public.sub_ordenes_envio(id),
  pedido_item_id bigint NOT NULL UNIQUE REFERENCES public.pedido_items(id),
  producto_id bigint NOT NULL REFERENCES public.productos(id),
  refaccionaria_id bigint NOT NULL REFERENCES public.refaccionarias(id), cantidad integer NOT NULL CHECK (cantidad > 0),
  estado text NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa','consumida','liberada')),
  motivo_cierre text, creada_en timestamptz NOT NULL DEFAULT now(), expira_en timestamptz NOT NULL, cerrada_en timestamptz
);
CREATE INDEX reservas_stock_suborden_idx ON public.reservas_stock(sub_orden_id);
CREATE INDEX subordenes_pendientes_expira_idx ON public.sub_ordenes_envio(expira_en)
  WHERE tipo_suborden = 'refacciones' AND estado = 'Pendiente';
CREATE TABLE public.historial_estados_suborden (
  id bigserial PRIMARY KEY, sub_orden_id bigint NOT NULL REFERENCES public.sub_ordenes_envio(id),
  estado_anterior text, estado_nuevo text NOT NULL, actor_id uuid REFERENCES auth.users(id), motivo text,
  ocurrido_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX historial_suborden_idx ON public.historial_estados_suborden(sub_orden_id);
CREATE TABLE public.codigos_entrega (
  sub_orden_id bigint PRIMARY KEY REFERENCES public.sub_ordenes_envio(id), codigo text NOT NULL,
  intentos integer NOT NULL DEFAULT 0 CHECK (intentos BETWEEN 0 AND 5), usado_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.reservas_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historial_estados_suborden ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.codigos_entrega ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reservas_stock, public.historial_estados_suborden, public.codigos_entrega FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.reservas_stock_id_seq, public.historial_estados_suborden_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reservas_stock, public.historial_estados_suborden TO authenticated;
CREATE POLICY reservas_lectura ON public.reservas_stock FOR SELECT TO authenticated USING (
  privado.es_superadmin() OR privado.gestiona_refaccionaria(refaccionaria_id)
  OR EXISTS (SELECT 1 FROM public.pedidos p WHERE p.id = pedido_id AND p.user_id = auth.uid()));
-- La bandeja no concede acceso del negocio a sub_ordenes_envio; este helper evita depender de su RLS.
CREATE FUNCTION privado.puede_leer_historial_suborden(p_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.sub_ordenes_envio s JOIN public.pedidos p ON p.id = s.pedido_id
    WHERE s.id = p_id AND (privado.es_superadmin() OR privado.gestiona_refaccionaria(s.refaccionaria_id)
      OR p.user_id = auth.uid()));
$$;
REVOKE ALL ON FUNCTION privado.puede_leer_historial_suborden(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privado.puede_leer_historial_suborden(bigint) TO authenticated;
CREATE POLICY historial_lectura ON public.historial_estados_suborden FOR SELECT TO authenticated
  USING (privado.puede_leer_historial_suborden(sub_orden_id));

-- PROVISIONAL: 24 horas, pendiente de decisión comercial. No configura pg_cron.
INSERT INTO public.configuracion_publica (clave, valor) VALUES ('reserva_horas', '24') ON CONFLICT (clave) DO NOTHING;
CREATE FUNCTION privado.ventana_reserva()
RETURNS interval LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_horas numeric;
BEGIN
  BEGIN
    SELECT (valor #>> '{}')::numeric INTO v_horas FROM public.configuracion_publica WHERE clave = 'reserva_horas';
    IF v_horas IS NULL OR v_horas <= 0 OR v_horas::text IN ('NaN','Infinity','-Infinity') THEN v_horas := 24; END IF;
    RETURN v_horas * interval '1 hour';
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR interval_field_overflow THEN
    RETURN interval '24 hours';
  END;
END;
$$;
CREATE FUNCTION privado.nuevo_codigo_entrega()
RETURNS text LANGUAGE sql VOLATILE SET search_path = '' AS $$
  -- 48 bits aleatorios de UUID v4 (sin los bits fijos de versión/variante).
  SELECT lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))::bit(48)::bigint
    % 1000000)::text), 6, '0');
$$;
-- Bloquea pedido y sub-orden antes del inventario; recorre reservas por producto_id.
-- Serializa hermanos antes de recalcular el estado agregado del pedido.
CREATE FUNCTION privado.bloquear_suborden(p_id bigint)
RETURNS public.sub_ordenes_envio LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sub public.sub_ordenes_envio; v_pedido bigint;
BEGIN
  SELECT pedido_id INTO v_pedido FROM public.sub_ordenes_envio WHERE id = p_id AND tipo_suborden = 'refacciones';
  IF NOT FOUND THEN RAISE EXCEPTION 'La sub-orden de refacciones no existe' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.pedidos WHERE id = v_pedido FOR UPDATE;
  SELECT * INTO v_sub FROM public.sub_ordenes_envio WHERE id = p_id FOR UPDATE;
  RETURN v_sub;
END;
$$;
CREATE FUNCTION privado.cambiar_estado_suborden(p_id bigint, p_nuevo text, p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sub public.sub_ordenes_envio; v_res record;
BEGIN
  v_sub := privado.bloquear_suborden(p_id);
  IF p_nuevo IS NULL OR NOT (
    (v_sub.estado = 'Pendiente' AND p_nuevo IN ('Confirmada','Rechazada','Cancelada','Expirada'))
    OR (v_sub.estado = 'Confirmada' AND (p_nuevo = 'Cancelada'
      OR (p_nuevo = 'Lista para recoger' AND v_sub.modalidad_entrega = 'recoger_tienda')
      OR (p_nuevo = 'En ruta' AND v_sub.modalidad_entrega <> 'recoger_tienda')))
    OR (v_sub.estado IN ('Lista para recoger','En ruta') AND p_nuevo = 'Entregada')) THEN
    RAISE EXCEPTION 'Transición de sub-orden inválida' USING ERRCODE = '22023';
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
REVOKE ALL ON FUNCTION privado.ventana_reserva(), privado.nuevo_codigo_entrega(), privado.bloquear_suborden(bigint),
  privado.cambiar_estado_suborden(bigint,text,text) FROM PUBLIC, anon, authenticated;

-- Copia de la versión vigente de modo_demo; solo cambia el bloque final de stock.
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

  UPDATE public.sub_ordenes_envio SET expira_en = now() + privado.ventana_reserva()
    WHERE pedido_id = v_pedido_id AND tipo_suborden = 'refacciones';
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

CREATE FUNCTION public.negocio_cambiar_estado_suborden(p_sub_orden_id bigint, p_estado text, p_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sub public.sub_ordenes_envio;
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
  IF p_estado = 'Confirmada' AND v_sub.estado = 'Pendiente' AND v_sub.expira_en < now() THEN
    PERFORM privado.cambiar_estado_suborden(p_sub_orden_id, 'Expirada', 'Reserva vencida');
    RETURN jsonb_build_object('ok', false, 'estado', 'Expirada');
  END IF;
  PERFORM privado.cambiar_estado_suborden(p_sub_orden_id, p_estado, p_motivo);
  IF p_estado = 'Confirmada' THEN
    INSERT INTO public.codigos_entrega (sub_orden_id, codigo)
      VALUES (p_sub_orden_id, privado.nuevo_codigo_entrega());
  END IF;
  RETURN jsonb_build_object('ok', true, 'estado', p_estado);
END;
$$;
CREATE FUNCTION public.negocio_confirmar_entrega(p_sub_orden_id bigint, p_codigo text, p_cobro_reportado boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sub public.sub_ordenes_envio; v_codigo public.codigos_entrega; v_res record;
BEGIN
  SELECT * INTO v_sub FROM public.sub_ordenes_envio WHERE id = p_sub_orden_id;
  IF NOT FOUND OR NOT privado.gestiona_refaccionaria(v_sub.refaccionaria_id) THEN
    RAISE EXCEPTION 'No tienes acceso a esta sub-orden' USING ERRCODE = '42501';
  END IF;
  v_sub := privado.bloquear_suborden(p_sub_orden_id);
  IF v_sub.estado NOT IN ('Lista para recoger','En ruta') OR p_cobro_reportado IS NULL THEN
    RAISE EXCEPTION 'Estado o reporte de cobro inválido para entregar' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_codigo FROM public.codigos_entrega WHERE sub_orden_id = p_sub_orden_id FOR UPDATE;
  IF NOT FOUND OR v_codigo.usado_en IS NOT NULL THEN
    RAISE EXCEPTION 'El código de entrega no está disponible' USING ERRCODE = '22023';
  END IF;
  IF v_codigo.intentos >= 5 THEN RETURN jsonb_build_object('ok', false, 'intentos_restantes', 0); END IF;
  IF p_codigo IS DISTINCT FROM v_codigo.codigo THEN
    UPDATE public.codigos_entrega SET intentos = intentos + 1 WHERE sub_orden_id = p_sub_orden_id;
    RETURN jsonb_build_object('ok', false, 'intentos_restantes', 4 - v_codigo.intentos);
  END IF;
  UPDATE public.codigos_entrega SET usado_en = now() WHERE sub_orden_id = p_sub_orden_id;
  FOR v_res IN SELECT r.*, i.precio_unitario FROM public.reservas_stock r
      JOIN public.pedido_items i ON i.id = r.pedido_item_id
      WHERE r.sub_orden_id = p_sub_orden_id AND r.estado = 'activa' ORDER BY r.producto_id, r.id FOR UPDATE OF r LOOP
    UPDATE public.productos SET stock_reservado = stock_reservado - v_res.cantidad WHERE id = v_res.producto_id;
    UPDATE public.reservas_stock SET estado = 'consumida', motivo_cierre = 'Entregada', cerrada_en = now() WHERE id = v_res.id;
    INSERT INTO public.movimientos_inventario (producto_id, tipo_movimiento, cantidad, precio_unitario, pedido_id, usuario_id, notas)
      VALUES (v_res.producto_id, 'salida_venta', v_res.cantidad, v_res.precio_unitario, v_sub.pedido_id,
        auth.uid(), 'Entrega sub-orden #' || p_sub_orden_id || ', item #' || v_res.pedido_item_id);
  END LOOP;
  UPDATE public.sub_ordenes_envio SET entregada_en = now(), cobro_reportado = p_cobro_reportado WHERE id = p_sub_orden_id;
  PERFORM privado.cambiar_estado_suborden(p_sub_orden_id, 'Entregada', NULL);
  PERFORM privado.devengar_comision_suborden(p_sub_orden_id);
  RETURN jsonb_build_object('ok', true, 'intentos_restantes', 5 - v_codigo.intentos);
END;
$$;
CREATE FUNCTION public.cliente_cancelar_suborden(p_sub_orden_id bigint, p_motivo text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sub public.sub_ordenes_envio;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sub_ordenes_envio s JOIN public.pedidos p ON p.id = s.pedido_id
      WHERE s.id = p_sub_orden_id AND p.user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Solo el comprador puede cancelar esta sub-orden' USING ERRCODE = '42501';
  END IF;
  v_sub := privado.bloquear_suborden(p_sub_orden_id);
  IF v_sub.estado NOT IN ('Pendiente','Confirmada') THEN
    RAISE EXCEPTION 'La sub-orden ya no se puede cancelar' USING ERRCODE = '22023';
  END IF;
  PERFORM privado.cambiar_estado_suborden(p_sub_orden_id, 'Cancelada', p_motivo);
END;
$$;
CREATE FUNCTION public.cliente_codigo_entrega(p_sub_orden_id bigint, p_regenerar boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sub public.sub_ordenes_envio; v_codigo text; v_anterior text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sub_ordenes_envio s JOIN public.pedidos p ON p.id = s.pedido_id
      WHERE s.id = p_sub_orden_id AND p.user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Solo el comprador puede consultar el código' USING ERRCODE = '42501';
  END IF;
  v_sub := privado.bloquear_suborden(p_sub_orden_id);
  IF v_sub.estado NOT IN ('Confirmada','Lista para recoger','En ruta') OR p_regenerar IS NULL THEN
    RAISE EXCEPTION 'Estado o argumento inválido para consultar el código' USING ERRCODE = '22023';
  END IF;
  SELECT codigo INTO v_anterior FROM public.codigos_entrega WHERE sub_orden_id = p_sub_orden_id;
  IF p_regenerar THEN
    -- Garantiza cambio incluso si el sorteo coincide con el anterior.
    LOOP
      v_codigo := privado.nuevo_codigo_entrega();
      EXIT WHEN v_codigo IS DISTINCT FROM v_anterior;
    END LOOP;
    INSERT INTO public.codigos_entrega (sub_orden_id, codigo) VALUES (p_sub_orden_id, v_codigo)
      ON CONFLICT (sub_orden_id) DO UPDATE SET codigo = EXCLUDED.codigo, intentos = 0, usado_en = NULL, creado_en = now();
    INSERT INTO public.historial_estados_suborden (sub_orden_id, estado_anterior, estado_nuevo, actor_id, motivo)
      VALUES (p_sub_orden_id, v_sub.estado, v_sub.estado, auth.uid(), 'código regenerado');
  ELSE
    v_codigo := v_anterior;
  END IF;
  IF v_codigo IS NULL THEN RAISE EXCEPTION 'El código de entrega no está disponible' USING ERRCODE = '22023'; END IF;
  RETURN v_codigo;
END;
$$;
CREATE FUNCTION public.liberar_reservas_vencidas()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id bigint; v_sub public.sub_ordenes_envio; v_total integer := 0;
BEGIN
  -- Sin sesión solo para invocación interna; authenticated sin claim y anon no son trabajos internos.
  IF NOT privado.es_superadmin() AND (auth.uid() IS NOT NULL
      OR coalesce(current_setting('role', true), '') IN ('anon','authenticated')) THEN
    RAISE EXCEPTION 'Solo el superadmin o una ejecución sin sesión' USING ERRCODE = '42501';
  END IF;
  FOR v_id IN SELECT id FROM public.sub_ordenes_envio WHERE tipo_suborden = 'refacciones'
      AND estado = 'Pendiente' AND expira_en < now() ORDER BY pedido_id, id LOOP
    v_sub := privado.bloquear_suborden(v_id);
    IF v_sub.estado = 'Pendiente' AND v_sub.expira_en < now() THEN
      PERFORM privado.cambiar_estado_suborden(v_id, 'Expirada', 'Reserva vencida');
      v_total := v_total + 1;
    END IF;
  END LOOP;
  RETURN v_total;
END;
$$;
REVOKE ALL ON FUNCTION public.negocio_cambiar_estado_suborden(bigint,text,text),
  public.negocio_confirmar_entrega(bigint,text,boolean), public.cliente_cancelar_suborden(bigint,text),
  public.cliente_codigo_entrega(bigint,boolean), public.liberar_reservas_vencidas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.negocio_cambiar_estado_suborden(bigint,text,text),
  public.negocio_confirmar_entrega(bigint,text,boolean), public.cliente_cancelar_suborden(bigint,text),
  public.cliente_codigo_entrega(bigint,boolean), public.liberar_reservas_vencidas() TO authenticated;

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
        'transiciones_permitidas', CASE
          WHEN s.estado = 'Pendiente' AND s.expira_en < now() THEN ARRAY[]::text[]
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
COMMIT;
