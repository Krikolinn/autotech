-- ============================================
-- AUTOTECH — Modo demostración (2026-11-03)
-- ============================================
-- Un solo interruptor, public.configuracion_publica('modo_demo'), decide si los
-- datos marcados es_demo existen para el público:
--   modo_demo = true  → se muestran (con etiqueta DEMO en la interfaz) y se pueden
--                       comprar; los pedidos quedan es_demo = true.
--   modo_demo = false → desaparecen del catálogo, del directorio y de las reseñas,
--                       y checkout_* los rechaza. Producción = false.
-- El interruptor solo se cambia desde el SQL Editor (sin políticas de escritura):
--   UPDATE public.configuracion_publica SET valor = 'false', actualizado_en = now() WHERE clave = 'modo_demo';
--
-- Esta migración solo cambia el esquema y las reglas. Qué filas son demo lo marca
-- supabase/datos/20261103_marcar_datos_demo.sql (específico de este proyecto).
-- Las funciones de checkout se redefinen idénticas a 20261103_checkout_servidor.sql
-- salvo las comprobaciones de demo.
-- ============================================

BEGIN;

-- ── 1. Interruptor público ──
CREATE TABLE IF NOT EXISTS public.configuracion_publica (
  clave text PRIMARY KEY,
  valor jsonb NOT NULL,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.configuracion_publica ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.configuracion_publica FROM anon, authenticated;
GRANT SELECT ON public.configuracion_publica TO anon, authenticated;
DROP POLICY IF EXISTS "configuracion_publica_lectura" ON public.configuracion_publica;
CREATE POLICY "configuracion_publica_lectura" ON public.configuracion_publica
  FOR SELECT TO anon, authenticated USING (true);
-- Por defecto APAGADO: un entorno nuevo nunca muestra datos ficticios por accidente.
INSERT INTO public.configuracion_publica (clave, valor) VALUES ('modo_demo', 'false') ON CONFLICT (clave) DO NOTHING;

-- SECURITY INVOKER: la usan las políticas de anon; solo lee una fila pública.
CREATE OR REPLACE FUNCTION public.modo_demo_activo()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce((SELECT (valor #>> '{}')::boolean FROM public.configuracion_publica WHERE clave = 'modo_demo'), false);
$$;
GRANT EXECUTE ON FUNCTION public.modo_demo_activo() TO anon, authenticated;

-- ── 2. Marca de datos ficticios ──
ALTER TABLE public.refaccionarias            ADD COLUMN IF NOT EXISTS es_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.establecimientos_servicio ADD COLUMN IF NOT EXISTS es_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.productos                 ADD COLUMN IF NOT EXISTS es_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.resenas_ecosistema        ADD COLUMN IF NOT EXISTS es_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.pedidos                   ADD COLUMN IF NOT EXISTS es_demo boolean NOT NULL DEFAULT false;

-- ── 3. Lectura pública: lo demo solo existe con el modo encendido ──
ALTER POLICY "Lectura pública de productos activos" ON public.productos
  USING (activo = true AND (NOT es_demo OR (SELECT public.modo_demo_activo())));
ALTER POLICY "Lectura pública de refaccionarias" ON public.refaccionarias
  USING (activa = true AND (NOT es_demo OR (SELECT public.modo_demo_activo())));
-- Un negocio demo no está verificado: se muestra solo como demo y solo con el modo encendido.
ALTER POLICY "fase4_establecimientos_lectura" ON public.establecimientos_servicio
  USING ((activo = true AND (verificado = true OR (es_demo AND (SELECT public.modo_demo_activo()))))
         OR propietario_id = (SELECT auth.uid()));
ALTER POLICY "fase4_resenas_lectura_publica" ON public.resenas_ecosistema
  USING (NOT es_demo OR (SELECT public.modo_demo_activo()));

-- ── 4. Checkout: lo demo solo se compra en modo demostración ──
CREATE OR REPLACE FUNCTION privado.checkout_resolver_destino(p_destino jsonb, p_usuario uuid, p_permitidos text[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_tipo text := p_destino ->> 'tipo';
  v_id bigint;
  v_lat double precision;
  v_lng double precision;
  v_etiqueta text;
BEGIN
  IF jsonb_typeof(p_destino) IS DISTINCT FROM 'object' OR v_tipo IS NULL OR NOT (v_tipo = ANY (p_permitidos)) THEN
    PERFORM privado.checkout_error('destino_invalido', jsonb_build_object('destino', p_destino, 'permitidos', to_jsonb(p_permitidos)));
  END IF;

  IF v_tipo = 'recoger_tienda' THEN
    RETURN jsonb_build_object('tipo', v_tipo, 'clave', 'recoger');
  ELSIF v_tipo = 'direccion_guardada' THEN
    v_id := privado.json_entero_positivo(p_destino, 'direccion_id');
    SELECT d.latitud, d.longitud, d.alias INTO v_lat, v_lng, v_etiqueta
      FROM public.direcciones_clientes d
     WHERE d.id = v_id AND d.user_id = p_usuario;
    IF NOT FOUND OR NOT privado.coordenada_valida(v_lat, v_lng) THEN
      PERFORM privado.checkout_error('destino_invalido', jsonb_build_object('destino', p_destino, 'motivo', 'direccion_no_encontrada'));
    END IF;
    RETURN jsonb_build_object('tipo', v_tipo, 'direccion_id', v_id, 'lat', v_lat, 'lng', v_lng,
                              'etiqueta', v_etiqueta, 'clave', 'dir:' || v_id);
  ELSIF v_tipo = 'taller' THEN
    v_id := privado.json_entero_positivo(p_destino, 'establecimiento_id');
    SELECT e.latitud, e.longitud, e.nombre INTO v_lat, v_lng, v_etiqueta
      FROM public.establecimientos_servicio e
     WHERE e.id = v_id AND e.activo AND e.recibe_piezas_autotech
       AND (e.verificado OR (e.es_demo AND (SELECT public.modo_demo_activo())))
       AND e.tipo IN ('taller_mecanico', 'electrico_automotriz');
    IF NOT FOUND OR NOT privado.coordenada_valida(v_lat, v_lng) THEN
      PERFORM privado.checkout_error('destino_invalido', jsonb_build_object('destino', p_destino, 'motivo', 'taller_no_disponible'));
    END IF;
    RETURN jsonb_build_object('tipo', v_tipo, 'establecimiento_id', v_id, 'lat', v_lat, 'lng', v_lng,
                              'etiqueta', v_etiqueta, 'clave', 'taller:' || v_id);
  ELSE -- gps | punto_mapa: la ubicación la aporta la persona; solo se valida el rango.
    v_lat := privado.json_numero(p_destino, 'lat');
    v_lng := privado.json_numero(p_destino, 'lng');
    IF NOT privado.coordenada_valida(v_lat, v_lng) THEN
      PERFORM privado.checkout_error('destino_invalido', jsonb_build_object('destino', p_destino, 'motivo', 'coordenadas_invalidas'));
    END IF;
    RETURN jsonb_build_object('tipo', v_tipo, 'lat', v_lat, 'lng', v_lng,
                              'etiqueta', CASE v_tipo WHEN 'gps' THEN 'Mi ubicación GPS' ELSE 'Punto en el mapa' END,
                              'clave', v_tipo || ':' || v_lat || ',' || v_lng);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION privado.checkout_calcular(p_solicitud jsonb, p_usuario uuid, p_bloquear boolean)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  c_max_partidas CONSTANT int := 50;
  c_max_servicios CONSTANT int := 5;
  c_max_cantidad CONSTANT int := 99;
  c_destinos_partida CONSTANT text[] := ARRAY['recoger_tienda', 'direccion_guardada', 'taller', 'gps', 'punto_mapa'];
  v_partidas jsonb := coalesce(p_solicitud -> 'partidas', '[]'::jsonb);
  v_servicios jsonb := coalesce(p_solicitud -> 'servicios', '[]'::jsonb);
  v_partida jsonb;
  v_servicio jsonb;
  v_clave text;
  v_ids bigint[] := '{}';
  v_producto_id bigint;
  v_cantidad bigint;
  v_destino jsonb;
  v_prod record;
  v_precio numeric;
  v_faltantes jsonb := '[]'::jsonb;
  v_no_disponibles jsonb := '[]'::jsonb;
  v_lineas jsonb := '[]'::jsonb;
  v_grupos jsonb := '{}'::jsonb;
  v_grupo jsonb;
  v_sub_ordenes jsonb := '[]'::jsonb;
  v_servs jsonb := '[]'::jsonb;
  v_modalidad text;
  v_km double precision;
  v_decimas bigint;
  v_envio_c bigint;
  v_subtotal_c bigint;
  v_productos_c bigint := 0;
  v_envios_c bigint := 0;
  v_servicios_c bigint := 0;
  v_base_c bigint;
  v_iva_c bigint;
  v_est record;
  v_tipo_srv text;
  v_origen_lat double precision;
  v_origen_lng double precision;
  v_banderazo_c bigint;
  v_por_km_c bigint;
  v_costo_km_c bigint;
  v_i int;
  v_modo_demo boolean := (SELECT public.modo_demo_activo());
BEGIN
  -- Forma de la solicitud: solo claves conocidas; un "precio" o "user_id" nunca tienen autoridad.
  IF jsonb_typeof(p_solicitud) IS DISTINCT FROM 'object' THEN
    PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'no_es_objeto'));
  END IF;
  FOR v_clave IN SELECT jsonb_object_keys(p_solicitud) LOOP
    IF v_clave NOT IN ('partidas', 'servicios', 'total_esperado', 'clave_idempotencia', 'referencias') THEN
      PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'campo_no_permitido', 'campo', v_clave));
    END IF;
  END LOOP;
  IF jsonb_typeof(v_partidas) <> 'array' OR jsonb_typeof(v_servicios) <> 'array'
     OR jsonb_array_length(v_partidas) > c_max_partidas OR jsonb_array_length(v_servicios) > c_max_servicios THEN
    PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'listas_invalidas'));
  END IF;
  IF jsonb_array_length(v_partidas) = 0 AND jsonb_array_length(v_servicios) = 0 THEN
    PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'carrito_vacio'));
  END IF;
  IF p_solicitud ? 'referencias' AND (jsonb_typeof(p_solicitud -> 'referencias') <> 'string'
      OR length(p_solicitud ->> 'referencias') > 500) THEN
    PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'referencias_invalidas'));
  END IF;

  -- Validación de partidas e ids a bloquear.
  FOR v_partida IN SELECT value FROM jsonb_array_elements(v_partidas) LOOP
    IF jsonb_typeof(v_partida) <> 'object' THEN
      PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'partida_invalida'));
    END IF;
    FOR v_clave IN SELECT jsonb_object_keys(v_partida) LOOP
      IF v_clave NOT IN ('producto_id', 'cantidad', 'destino') THEN
        PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'campo_no_permitido', 'campo', v_clave));
      END IF;
    END LOOP;
    v_producto_id := privado.json_entero_positivo(v_partida, 'producto_id');
    IF v_producto_id IS NULL THEN
      PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'producto_id_invalido', 'partida', v_partida));
    END IF;
    v_cantidad := privado.json_entero_positivo(v_partida, 'cantidad');
    IF v_cantidad IS NULL OR v_cantidad > c_max_cantidad THEN
      PERFORM privado.checkout_error('cantidad_invalida', jsonb_build_object('producto_id', v_producto_id,
        'cantidad', v_partida -> 'cantidad', 'maximo', c_max_cantidad));
    END IF;
    v_ids := array_append(v_ids, v_producto_id);
  END LOOP;

  -- Bloqueo en orden de id: dos compradores simultáneos se serializan sin interbloquearse.
  IF p_bloquear AND cardinality(v_ids) > 0 THEN
    PERFORM 1 FROM public.productos p WHERE p.id = ANY (v_ids) ORDER BY p.id FOR UPDATE;
  END IF;

  -- Disponibilidad y stock por producto (sumando partidas repetidas del mismo producto).
  FOR v_prod IN
    SELECT s.producto_id, s.solicitado, p.id AS existe, p.activo, p.nombre,
           coalesce(p.stock_actual, p.stock, 0) AS disponible,
           CASE WHEN p.precio_venta_publico > 0 THEN p.precio_venta_publico
                WHEN p.precio > 0 THEN p.precio END AS precio,
           r.activa AS sucursal_activa,
           (coalesce(p.es_demo, false) OR coalesce(r.es_demo, false)) AS es_demo
      FROM (SELECT (e ->> 'producto_id')::bigint AS producto_id, sum((e ->> 'cantidad')::bigint) AS solicitado
              FROM jsonb_array_elements(v_partidas) e GROUP BY 1) s
      LEFT JOIN public.productos p ON p.id = s.producto_id
      LEFT JOIN public.refaccionarias r ON r.id = p.refaccionaria_id
     ORDER BY s.producto_id
  LOOP
    -- Fuera del modo demostración, los datos ficticios no se pueden comprar.
    IF v_prod.existe IS NULL OR v_prod.activo IS NOT TRUE OR v_prod.precio IS NULL OR v_prod.sucursal_activa IS NOT TRUE
       OR (v_prod.es_demo AND NOT v_modo_demo) THEN
      v_no_disponibles := v_no_disponibles || jsonb_build_object('producto_id', v_prod.producto_id);
    ELSIF v_prod.disponible < v_prod.solicitado THEN
      v_faltantes := v_faltantes || jsonb_build_object('producto_id', v_prod.producto_id, 'nombre', v_prod.nombre,
                                                       'solicitado', v_prod.solicitado, 'disponible', greatest(v_prod.disponible, 0));
    END IF;
  END LOOP;
  IF jsonb_array_length(v_no_disponibles) > 0 THEN
    PERFORM privado.checkout_error('producto_no_disponible', jsonb_build_object('productos', v_no_disponibles));
  END IF;
  IF jsonb_array_length(v_faltantes) > 0 THEN
    PERFORM privado.checkout_error('stock_insuficiente', jsonb_build_object('productos', v_faltantes));
  END IF;

  -- Partidas con precio de la base y agrupación en sub-órdenes (destino × refaccionaria).
  v_i := 0;
  FOR v_partida IN SELECT value FROM jsonb_array_elements(v_partidas) LOOP
    v_producto_id := (v_partida ->> 'producto_id')::bigint;
    v_cantidad := (v_partida ->> 'cantidad')::bigint;
    SELECT p.id, p.nombre, coalesce(p.sku, p.numero_parte) AS sku, p.refaccionaria_id,
           CASE WHEN p.precio_venta_publico > 0 THEN p.precio_venta_publico ELSE p.precio END AS precio,
           r.nombre_comercial, r.latitud, r.longitud
      INTO v_prod
      FROM public.productos p JOIN public.refaccionarias r ON r.id = p.refaccionaria_id
     WHERE p.id = v_producto_id;
    v_precio := v_prod.precio;
    v_subtotal_c := privado.centavos(v_precio) * v_cantidad;
    v_productos_c := v_productos_c + v_subtotal_c;
    v_destino := privado.checkout_resolver_destino(v_partida -> 'destino', p_usuario, c_destinos_partida);
    v_clave := (v_destino ->> 'clave') || '|' || v_prod.refaccionaria_id;

    v_lineas := v_lineas || jsonb_build_object(
      'indice', v_i, 'grupo', v_clave, 'producto_id', v_prod.id, 'nombre', v_prod.nombre, 'sku', v_prod.sku,
      'cantidad', v_cantidad, 'precio_unitario', v_precio, 'subtotal', privado.pesos(v_subtotal_c),
      'refaccionaria_id', v_prod.refaccionaria_id);

    IF NOT v_grupos ? v_clave THEN
      v_grupos := v_grupos || jsonb_build_object(v_clave, jsonb_build_object(
        'clave', v_clave, 'destino', v_destino, 'refaccionaria_id', v_prod.refaccionaria_id,
        'sucursal_nombre', v_prod.nombre_comercial, 'origen_lat', v_prod.latitud, 'origen_lng', v_prod.longitud,
        'subtotal_productos_c', 0));
    END IF;
    v_grupos := jsonb_set(v_grupos, ARRAY[v_clave, 'subtotal_productos_c'],
                          to_jsonb((v_grupos -> v_clave ->> 'subtotal_productos_c')::bigint + v_subtotal_c));
    v_i := v_i + 1;
  END LOOP;

  -- Envío por sub-orden: distancia sucursal → destino; agregar piezas al mismo par no cambia el costo.
  FOR v_grupo IN SELECT value FROM jsonb_each(v_grupos) ORDER BY (value ->> 'refaccionaria_id')::bigint, key LOOP
    v_destino := v_grupo -> 'destino';
    v_modalidad := CASE v_destino ->> 'tipo'
                     WHEN 'gps' THEN 'auxilio_vial_express'
                     WHEN 'recoger_tienda' THEN 'recoger_tienda'
                     ELSE 'envio_directo' END;
    v_km := NULL;
    v_decimas := NULL;
    IF v_modalidad = 'recoger_tienda' THEN
      v_envio_c := 0;
    ELSE
      IF NOT privado.coordenada_valida((v_grupo ->> 'origen_lat')::double precision, (v_grupo ->> 'origen_lng')::double precision) THEN
        PERFORM privado.checkout_error('destino_invalido', jsonb_build_object('motivo', 'sucursal_sin_coordenadas',
          'refaccionaria_id', v_grupo -> 'refaccionaria_id'));
      END IF;
      v_km := privado.distancia_km((v_grupo ->> 'origen_lat')::double precision, (v_grupo ->> 'origen_lng')::double precision,
                                   (v_destino ->> 'lat')::double precision, (v_destino ->> 'lng')::double precision);
      v_decimas := privado.decimas_km(v_km);
      v_envio_c := privado.tarifa_envio_centavos(v_modalidad, v_decimas);
    END IF;
    v_envios_c := v_envios_c + v_envio_c;
    -- jsonb_build_array: `arreglo || objeto || objeto` agregaría DOS elementos, no uno combinado.
    v_sub_ordenes := v_sub_ordenes || jsonb_build_array((v_grupo - 'subtotal_productos_c') || jsonb_build_object(
      'modalidad', v_modalidad,
      'km_facturable', CASE WHEN v_decimas IS NULL THEN NULL ELSE round(v_decimas / 10.0, 1) END,
      'costo_envio', privado.pesos(v_envio_c),
      'subtotal_productos', privado.pesos((v_grupo ->> 'subtotal_productos_c')::bigint)));
  END LOOP;

  -- Servicios: tarifa del establecimiento en la base; km según el tipo de servicio.
  FOR v_servicio IN SELECT value FROM jsonb_array_elements(v_servicios) LOOP
    IF jsonb_typeof(v_servicio) <> 'object' THEN
      PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'servicio_invalido'));
    END IF;
    FOR v_clave IN SELECT jsonb_object_keys(v_servicio) LOOP
      IF v_clave NOT IN ('tipo', 'establecimiento_id', 'origen', 'destino') THEN
        PERFORM privado.checkout_error('solicitud_invalida', jsonb_build_object('motivo', 'campo_no_permitido', 'campo', v_clave));
      END IF;
    END LOOP;
    v_tipo_srv := v_servicio ->> 'tipo';
    SELECT e.* INTO v_est FROM public.establecimientos_servicio e
     WHERE e.id = privado.json_entero_positivo(v_servicio, 'establecimiento_id')
       AND e.activo AND (e.verificado OR (e.es_demo AND v_modo_demo))
       AND coalesce(e.tarifa_base_servicio, 0) >= 0 AND coalesce(e.costo_por_km, 0) >= 0
       AND CASE v_tipo_srv
             WHEN 'grua' THEN e.tipo = 'grua'
             WHEN 'vulcanizadora_movil' THEN e.tipo = 'vulcanizadora' AND e.servicio_a_domicilio_auxilio
             WHEN 'diagnostico_movil' THEN e.tipo IN ('taller_mecanico', 'electrico_automotriz') AND e.servicio_a_domicilio_auxilio
             ELSE false END;
    IF NOT FOUND THEN
      PERFORM privado.checkout_error('servicio_no_disponible', jsonb_build_object('servicio', v_servicio));
    END IF;

    IF v_tipo_srv = 'grua' THEN
      -- La grúa sale de donde está el vehículo (lo indica la persona) hacia el destino.
      v_origen_lat := privado.json_numero(v_servicio -> 'origen', 'lat');
      v_origen_lng := privado.json_numero(v_servicio -> 'origen', 'lng');
      IF NOT privado.coordenada_valida(v_origen_lat, v_origen_lng) THEN
        PERFORM privado.checkout_error('destino_invalido', jsonb_build_object('motivo', 'origen_vehiculo_invalido'));
      END IF;
      v_destino := privado.checkout_resolver_destino(v_servicio -> 'destino', p_usuario,
                                                     ARRAY['taller', 'direccion_guardada', 'punto_mapa', 'gps']);
    ELSE
      -- Servicio móvil: sale de la base del proveedor hacia la persona.
      v_origen_lat := v_est.latitud;
      v_origen_lng := v_est.longitud;
      v_destino := privado.checkout_resolver_destino(v_servicio -> 'destino', p_usuario,
                                                     ARRAY['gps', 'direccion_guardada', 'punto_mapa']);
    END IF;

    v_km := privado.distancia_km(v_origen_lat, v_origen_lng, (v_destino ->> 'lat')::double precision, (v_destino ->> 'lng')::double precision);
    v_decimas := privado.decimas_km(v_km);
    v_banderazo_c := privado.centavos(coalesce(v_est.tarifa_base_servicio, 0));
    v_por_km_c := privado.centavos(coalesce(v_est.costo_por_km, 0));
    v_costo_km_c := round(v_por_km_c * v_decimas / 10.0)::bigint;
    v_servicios_c := v_servicios_c + v_banderazo_c + v_costo_km_c;
    v_servs := v_servs || jsonb_build_object(
      'tipo', v_tipo_srv, 'establecimiento_id', v_est.id, 'nombre_proveedor', v_est.nombre,
      'origen_lat', v_origen_lat, 'origen_lng', v_origen_lng, 'destino', v_destino,
      'km_facturable', round(v_decimas / 10.0, 1), 'banderazo', privado.pesos(v_banderazo_c),
      'costo_por_km', privado.pesos(v_por_km_c), 'costo_km', privado.pesos(v_costo_km_c),
      'total', privado.pesos(v_banderazo_c + v_costo_km_c));
  END LOOP;

  v_base_c := v_productos_c + v_envios_c + v_servicios_c;
  v_iva_c := round(v_base_c * 0.16)::bigint;

  RETURN jsonb_build_object(
    'partidas', v_lineas,
    'sub_ordenes', v_sub_ordenes,
    'servicios', v_servs,
    'resumen', jsonb_build_object(
      'subtotal_productos', privado.pesos(v_productos_c),
      'subtotal_envios', privado.pesos(v_envios_c),
      'subtotal_servicios', privado.pesos(v_servicios_c),
      'base_gravable', privado.pesos(v_base_c),
      'iva', privado.pesos(v_iva_c),
      'total', privado.pesos(v_base_c + v_iva_c)));
END;
$$;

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

REVOKE ALL ON FUNCTION privado.checkout_resolver_destino(jsonb, uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION privado.checkout_calcular(jsonb, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.checkout_crear_pedido(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.checkout_crear_pedido(jsonb) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
