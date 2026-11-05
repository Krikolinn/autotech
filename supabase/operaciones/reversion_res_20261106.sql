-- ============================================
-- AUTOTECH — Reversión de RES-1/2/3/5 + COM-1 (solo si su activación en producción falla)
-- ============================================
-- 1. Devuelve al disponible todo lo reservado y cierra las reservas activas (auditable).
-- 2. Restaura checkout_crear_pedido tal como está en 20261103_modo_demo.sql (descuenta stock y
--    registra salida_venta al crear el pedido).
-- 3. Retira el job de pg_cron, los triggers de plazo de 20261107 y el acceso a las RPC de
--    estados, entrega, horarios y comisiones. NO borra datos: reservas,
--    historial, códigos y ledger se conservan para auditoría y reintento.
-- Ejecutar completa desde el SQL Editor (sin sesión). Probada en tests/reversion-res.test.mjs.
-- ============================================

BEGIN;

UPDATE public.productos p
   SET stock_actual = p.stock_actual + r.cantidad, stock_reservado = p.stock_reservado - r.cantidad
  FROM (SELECT producto_id, sum(cantidad)::int AS cantidad FROM public.reservas_stock
         WHERE estado = 'activa' GROUP BY producto_id) r
 WHERE p.id = r.producto_id;
UPDATE public.reservas_stock SET estado = 'liberada', motivo_cierre = 'Reversión RES', cerrada_en = now()
 WHERE estado = 'activa';

DO $$
DECLARE v_job bigint;
BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    FOR v_job IN SELECT jobid FROM cron.job WHERE jobname = 'autotech_liberar_reservas' LOOP
      PERFORM cron.unschedule(v_job);
    END LOOP;
  END IF;
END $$;
DROP TRIGGER IF EXISTS res5_respuesta_suborden ON public.sub_ordenes_envio;
DROP TRIGGER IF EXISTS res5_vencimiento_reserva ON public.reservas_stock;
DO $$
BEGIN
  IF to_regprocedure('public.negocio_guardar_horario(bigint,jsonb)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.negocio_guardar_horario(bigint, jsonb) FROM authenticated;
  END IF;
  IF to_regprocedure('public.negocio_cambiar_estado_suborden(bigint,text,text,timestamptz)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.negocio_cambiar_estado_suborden(bigint, text, text, timestamptz) FROM authenticated;
  END IF;
END $$;

REVOKE EXECUTE ON FUNCTION public.negocio_cambiar_estado_suborden(bigint, text, text),
  public.negocio_confirmar_entrega(bigint, text, boolean), public.cliente_cancelar_suborden(bigint, text),
  public.cliente_codigo_entrega(bigint, boolean), public.liberar_reservas_vencidas() FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_crear_regla_comision(text, text, numeric, integer, bigint, bigint, timestamptz, timestamptz, text),
  public.admin_desactivar_regla_comision(bigint), public.admin_ajustar_comision(bigint, numeric, text),
  public.admin_cambiar_estado_comision(bigint, text), public.admin_recalcular_comision(bigint) FROM authenticated;

-- checkout_crear_pedido de 20261103_modo_demo.sql, sin cambios:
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

  -- Descuento de stock (filas ya bloqueadas). El CHECK stock_actual >= 0 es la última barrera.
  FOR v_mov IN
    SELECT (l ->> 'producto_id')::bigint AS producto_id, sum((l ->> 'cantidad')::int) AS cantidad,
           min((l ->> 'precio_unitario')::numeric) AS precio
      FROM jsonb_array_elements(v_calc -> 'partidas') l GROUP BY 1 ORDER BY 1
  LOOP
    UPDATE public.productos
       SET stock_actual = coalesce(stock_actual, stock, 0) - v_mov.cantidad
     WHERE id = v_mov.producto_id AND coalesce(stock_actual, stock, 0) >= v_mov.cantidad;
    IF NOT FOUND THEN
      PERFORM privado.checkout_error('stock_insuficiente', jsonb_build_object('productos',
        jsonb_build_array(jsonb_build_object('producto_id', v_mov.producto_id, 'solicitado', v_mov.cantidad))));
    END IF;
    INSERT INTO public.movimientos_inventario (producto_id, tipo_movimiento, cantidad, precio_unitario, pedido_id, usuario_id, notas)
    VALUES (v_mov.producto_id, 'salida_venta', v_mov.cantidad, v_mov.precio, v_pedido_id, v_usuario,
            'Checkout pedido #' || v_pedido_id);
  END LOOP;

  RETURN jsonb_build_object('pedido_id', v_pedido_id, 'repetido', false, 'resumen', v_resumen);
END;
$$;

COMMIT;
