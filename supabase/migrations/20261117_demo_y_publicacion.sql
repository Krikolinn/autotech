-- AUTO-1: DEMO y preparación privada. Local; no modifica migraciones históricas.
BEGIN;
ALTER TABLE public.solicitudes_alta_comercial ADD COLUMN es_demo boolean NOT NULL DEFAULT false;
GRANT SELECT(es_demo) ON public.solicitudes_alta_comercial TO authenticated;
ALTER TABLE public.refaccionarias ADD COLUMN publicado_en timestamptz;
ALTER TABLE public.establecimientos_servicio ADD COLUMN publicado_en timestamptz;
-- Solo las filas presentes al instalar: futuras altas nacen privadas (sin DEFAULT).
UPDATE public.refaccionarias SET publicado_en=now();
UPDATE public.establecimientos_servicio SET publicado_en=now();

-- Criterio público único, sin excepción por personal o superadmin. También para RPC definer.
CREATE FUNCTION privado.negocio_publico(p_id bigint,p_tipo text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE p_tipo
    WHEN 'refaccionaria' THEN EXISTS (SELECT 1 FROM public.refaccionarias r
      WHERE r.id=p_id AND r.activa AND r.publicado_en IS NOT NULL
        AND (NOT r.es_demo OR public.modo_demo_activo()))
    WHEN 'establecimiento' THEN EXISTS (SELECT 1 FROM public.establecimientos_servicio e
      WHERE e.id=p_id AND e.activo AND e.publicado_en IS NOT NULL
        AND (NOT e.es_demo OR public.modo_demo_activo())
        AND (e.verificado OR (e.es_demo AND public.modo_demo_activo())))
    ELSE false END;
$$;
REVOKE ALL ON FUNCTION privado.negocio_publico(bigint,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION privado.negocio_publico(bigint,text) TO anon,authenticated;
ALTER POLICY "Lectura pública de refaccionarias" ON public.refaccionarias
  USING (privado.negocio_publico(id,'refaccionaria'));
CREATE POLICY publicacion_refaccionaria_personal ON public.refaccionarias FOR SELECT TO authenticated
  USING (privado.gestiona_refaccionaria(id));
ALTER POLICY "Lectura pública de productos activos" ON public.productos
  USING (activo AND (NOT es_demo OR public.modo_demo_activo())
    AND privado.negocio_publico(refaccionaria_id,'refaccionaria'));
ALTER POLICY fase4_establecimientos_lectura ON public.establecimientos_servicio
  USING (privado.negocio_publico(id,'establecimiento'));
CREATE POLICY publicacion_establecimiento_personal ON public.establecimientos_servicio FOR SELECT TO authenticated
  USING (propietario_id=(SELECT auth.uid()) OR privado.gestiona_establecimiento(id));
ALTER POLICY capacidades_proveedor_lectura ON public.capacidades_proveedor
  USING (activa AND privado.negocio_publico(establecimiento_id,'establecimiento'));
ALTER POLICY cobertura_proveedor_lectura ON public.cobertura_proveedor
  USING (privado.negocio_publico(establecimiento_id,'establecimiento'));
CREATE POLICY publicacion_capacidades_personal ON public.capacidades_proveedor FOR SELECT TO authenticated
  USING (privado.gestiona_establecimiento(establecimiento_id));
CREATE POLICY publicacion_cobertura_personal ON public.cobertura_proveedor FOR SELECT TO authenticated
  USING (privado.gestiona_establecimiento(establecimiento_id));
-- Las reseñas tampoco exponen destinos retirados o en preparación privada.
ALTER POLICY fase4_resenas_lectura_publica ON public.resenas_ecosistema
  USING ((NOT es_demo OR public.modo_demo_activo())
    AND (refaccionaria_id IS NULL OR privado.negocio_publico(refaccionaria_id,'refaccionaria'))
    AND (establecimiento_id IS NULL OR privado.negocio_publico(establecimiento_id,'establecimiento')));
-- Vistas invoker: las de inventario respetan RLS. El marketplace además excluye
-- preparación privada incluso para personal que puede leer su inventario directo.
ALTER VIEW public.vista_productos_marketplace SET (security_invoker=true);
-- Conserva definición exacta y opciones/ACL existentes; no cambia las columnas de la vista.
CREATE TABLE privado.auto1_vista_anterior AS
  SELECT pg_get_viewdef('public.vista_productos_marketplace'::regclass,true) AS definicion;
REVOKE ALL ON privado.auto1_vista_anterior FROM PUBLIC,anon,authenticated;
DO $$
DECLARE v text;
BEGIN
  SELECT pg_get_viewdef('public.vista_productos_marketplace'::regclass,true) INTO v;
  EXECUTE 'CREATE OR REPLACE VIEW public.vista_productos_marketplace WITH (security_invoker=true) AS '
    || 'SELECT m.* FROM (' || rtrim(v, E';\n ') || ') m WHERE EXISTS '
    || '(SELECT 1 FROM public.productos p WHERE p.id=m.id AND p.activo '
    || 'AND (NOT p.es_demo OR public.modo_demo_activo()) '
    || 'AND privado.negocio_publico(p.refaccionaria_id,''refaccionaria''))';
END;
$$;

-- Una escritura REST no puede publicar ni falsificar la antigüedad del negocio.
-- Los triggers anteriores siguen protegiendo es_demo/reputación/verificado intactos.
CREATE FUNCTION privado.proteger_publicacion()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon','authenticated') AND
    ((TG_OP='INSERT' AND NEW.publicado_en IS NOT NULL) OR
     (TG_OP='UPDATE' AND (NEW.publicado_en IS DISTINCT FROM OLD.publicado_en
       OR NEW.created_at IS DISTINCT FROM OLD.created_at))) THEN
    RAISE EXCEPTION 'Publicación reservada a la RPC' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION privado.proteger_publicacion() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trg_proteger_publicacion BEFORE INSERT OR UPDATE ON public.refaccionarias
  FOR EACH ROW EXECUTE FUNCTION privado.proteger_publicacion();
CREATE TRIGGER trg_proteger_publicacion BEFORE INSERT OR UPDATE ON public.establecimientos_servicio
  FOR EACH ROW EXECUTE FUNCTION privado.proteger_publicacion();

CREATE FUNCTION public.admin_marcar_alta_demo(p_id bigint,p_es_demo boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial;
BEGIN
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

-- Copias de los cuerpos vigentes; solo cambia herencia DEMO o filtro público.
CREATE OR REPLACE FUNCTION public.admin_resolver_alta(p_id bigint,p_decision text,p_actividades_aprobadas text[],p_motivo text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v public.solicitudes_alta_comercial; v_ref bigint; v_est bigint; v_tipo text; v_especialidades text;
  v_servicio boolean; v_regulada boolean; v_requisitos text[]; v_rol text;
BEGIN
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
           privado.negocio_publico(r.id,'refaccionaria') AS sucursal_activa,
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
       AND privado.negocio_publico(e.id,'establecimiento')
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
     WHERE e.id = v_id AND privado.negocio_publico(e.id,'establecimiento') AND e.recibe_piezas_autotech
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

CREATE OR REPLACE FUNCTION privado.proveedor_elegible_punto(
  p_est bigint, p_categoria text, p_lat double precision, p_lng double precision,
  p_es_demo boolean, p_exigir_disponible boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.establecimientos_servicio e
    JOIN public.capacidades_proveedor c ON c.establecimiento_id = e.id AND c.activa AND c.categoria = p_categoria
    JOIN public.cobertura_proveedor co ON co.establecimiento_id = e.id
    WHERE e.id = p_est AND privado.negocio_publico(e.id,'establecimiento')
      AND ((e.es_demo AND p_es_demo AND (SELECT public.modo_demo_activo()))
        OR (NOT e.es_demo AND e.verificado))
      AND privado.distancia_km(co.centro_lat, co.centro_lng, p_lat, p_lng) <= co.radio_km
      AND (NOT p_exigir_disponible OR privado.disponibilidad_vigente(e.id) = 'disponible'));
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
  WHERE privado.negocio_publico(e.id,'establecimiento') AND (NOT e.es_demo OR v_demo) AND (e.verificado OR (e.es_demo AND v_demo))
    AND km.distancia <= co.radio_km;
  RETURN jsonb_build_object('fuera_de_zona', false, 'proveedores', v_proveedores);
END;
$$;

CREATE OR REPLACE FUNCTION public.negocio_ver_horario(p_refaccionaria_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Solo configuración pública; también admite a quienes gestionan el negocio.
  IF NOT EXISTS (SELECT 1 FROM public.refaccionarias r WHERE r.id = p_refaccionaria_id
    AND (privado.gestiona_refaccionaria(r.id) OR
      privado.negocio_publico(r.id,'refaccionaria'))) THEN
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

-- Checklist para el personal: solo estados resumidos, sin notas ni UUID de revisores.
CREATE FUNCTION public.negocio_estado_preparacion(p_tipo text,p_id bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_neg jsonb; v_sol public.solicitudes_alta_comercial; v_horario boolean;
  v_productos boolean; v_capacidades boolean; v_cobertura boolean; v_admin boolean;
  v_vigente boolean; v_faltantes text[] := '{}'; v_verificaciones jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_tipo IS NULL OR p_tipo NOT IN ('refaccionaria','establecimiento') THEN
    RAISE EXCEPTION 'Negocio o sesión inválidos' USING ERRCODE='42501';
  END IF;
  IF p_tipo='refaccionaria' THEN
    IF NOT privado.gestiona_refaccionaria(p_id) THEN
      RAISE EXCEPTION 'No gestionas el negocio' USING ERRCODE='42501'; END IF;
    SELECT to_jsonb(r) INTO v_neg FROM public.refaccionarias r WHERE id=p_id;
    v_admin := privado.administra_refaccionaria(p_id);
    v_horario := NOT privado.sin_horario_negocio(p_id,now());
    SELECT EXISTS (SELECT 1 FROM public.productos WHERE refaccionaria_id=p_id AND activo
      AND coalesce(stock_actual,stock,0)>0) INTO v_productos;
  ELSE
    IF NOT privado.gestiona_establecimiento(p_id) THEN
      RAISE EXCEPTION 'No gestionas el negocio' USING ERRCODE='42501'; END IF;
    SELECT to_jsonb(e) INTO v_neg FROM public.establecimientos_servicio e WHERE id=p_id;
    v_admin := privado.administra_establecimiento(p_id);
    SELECT EXISTS (SELECT 1 FROM public.capacidades_proveedor c JOIN public.categorias_servicio cat
      ON cat.clave=c.categoria AND cat.activa WHERE c.establecimiento_id=p_id AND c.activa) INTO v_capacidades;
    SELECT EXISTS (SELECT 1 FROM public.cobertura_proveedor WHERE establecimiento_id=p_id) INTO v_cobertura;
  END IF;
  IF v_neg IS NULL THEN RAISE EXCEPTION 'Negocio inexistente' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_sol FROM public.solicitudes_alta_comercial s WHERE
    (p_tipo='refaccionaria' AND s.refaccionaria_id=p_id) OR
    (p_tipo='establecimiento' AND s.establecimiento_id=p_id) ORDER BY s.id DESC LIMIT 1;
  -- Un vínculo de alta siempre prevalece sobre la antigüedad del registro.
  v_vigente := CASE WHEN v_sol.id IS NOT NULL THEN v_sol.estado='aprobada'
    ELSE (v_neg->>'created_at')::timestamptz < timestamptz '2026-11-15 00:00:00+00' END;
  v_vigente := coalesce(v_vigente,false);
  IF NOT v_vigente THEN v_faltantes:=array_append(v_faltantes,'solicitud_aprobada_vigente'); END IF;
  IF NOT coalesce((v_neg->>CASE WHEN p_tipo='refaccionaria' THEN 'activa' ELSE 'activo' END)::boolean,false) THEN
    v_faltantes:=array_append(v_faltantes,'negocio_activo'); END IF;
  IF p_tipo='refaccionaria' THEN
    IF NOT v_horario THEN v_faltantes:=array_append(v_faltantes,'horario'); END IF;
    IF NOT v_productos THEN v_faltantes:=array_append(v_faltantes,'productos'); END IF;
  ELSE
    IF NOT v_capacidades THEN v_faltantes:=array_append(v_faltantes,'capacidades'); END IF;
    IF NOT v_cobertura THEN v_faltantes:=array_append(v_faltantes,'cobertura'); END IF;
  END IF;
  SELECT coalesce(jsonb_object_agg(aspecto,estado),'{}') INTO v_verificaciones
    FROM public.verificaciones_alta_comercial WHERE solicitud_id=v_sol.id;
  RETURN jsonb_build_object('tipo',p_tipo,'id',p_id,'horario',v_horario,'productos',v_productos,
    'capacidades',v_capacidades,'cobertura',v_cobertura,'publicado',v_neg->>'publicado_en' IS NOT NULL,
    'publicado_en',v_neg->'publicado_en','es_demo',(v_neg->>'es_demo')::boolean,
    'estado_solicitud',coalesce(v_sol.estado,'negocio_previo'),'solicitud_vigente',v_vigente,
    'verificaciones',v_verificaciones,'puede_administrar',v_admin,
    'faltantes',to_jsonb(v_faltantes),'listo',cardinality(v_faltantes)=0);
END;
$$;

-- Orden de bloqueos compartido con alta_cambiar_vigencia: solicitud y después negocio.
CREATE FUNCTION privado.negocio_cambiar_publicacion(p_tipo text,p_id bigint,p_publicar boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_estado jsonb; v_sol bigint; v_antes timestamptz;
BEGIN
  IF auth.uid() IS NULL OR p_tipo IS NULL OR p_tipo NOT IN ('refaccionaria','establecimiento') OR NOT
    (CASE p_tipo WHEN 'refaccionaria' THEN privado.administra_refaccionaria(p_id)
      WHEN 'establecimiento' THEN privado.administra_establecimiento(p_id) ELSE false END) THEN
    RAISE EXCEPTION 'Solo el administrador del negocio' USING ERRCODE='42501';
  END IF;
  SELECT id INTO v_sol FROM public.solicitudes_alta_comercial s WHERE
    (p_tipo='refaccionaria' AND s.refaccionaria_id=p_id) OR
    (p_tipo='establecimiento' AND s.establecimiento_id=p_id) ORDER BY id DESC LIMIT 1 FOR UPDATE;
  IF p_tipo='refaccionaria' THEN
    SELECT publicado_en INTO v_antes FROM public.refaccionarias WHERE id=p_id FOR UPDATE;
  ELSE
    SELECT publicado_en INTO v_antes FROM public.establecimientos_servicio WHERE id=p_id FOR UPDATE;
  END IF;
  v_estado := public.negocio_estado_preparacion(p_tipo,p_id);
  IF p_publicar AND NOT (v_estado->>'listo')::boolean THEN
    RETURN jsonb_build_object('ok',false,'faltantes',v_estado->'faltantes','preparacion',v_estado);
  END IF;
  -- Retirar sigue permitido aunque falten requisitos o la solicitud esté suspendida.
  IF p_tipo='refaccionaria' THEN
    UPDATE public.refaccionarias SET publicado_en=CASE WHEN p_publicar THEN coalesce(publicado_en,clock_timestamp()) END WHERE id=p_id;
  ELSE
    UPDATE public.establecimientos_servicio SET publicado_en=CASE WHEN p_publicar THEN coalesce(publicado_en,clock_timestamp()) END WHERE id=p_id;
  END IF;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,refaccionaria_id,establecimiento_id,detalle)
    VALUES(auth.uid(),CASE WHEN p_publicar THEN 'publicar_negocio' ELSE 'despublicar_negocio' END,
      CASE WHEN p_tipo='refaccionaria' THEN p_id END,CASE WHEN p_tipo='establecimiento' THEN p_id END,
      jsonb_build_object('tipo',p_tipo,'publicado_en_anterior',v_antes));
  RETURN jsonb_build_object('ok',true,'faltantes','[]'::jsonb,
    'preparacion',public.negocio_estado_preparacion(p_tipo,p_id));
END;
$$;
CREATE FUNCTION public.negocio_publicar(p_tipo text,p_id bigint)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT privado.negocio_cambiar_publicacion(p_tipo,p_id,true);
$$;
CREATE FUNCTION public.negocio_despublicar(p_tipo text,p_id bigint)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT privado.negocio_cambiar_publicacion(p_tipo,p_id,false);
$$;
REVOKE ALL ON FUNCTION privado.negocio_cambiar_publicacion(text,bigint,boolean) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.admin_marcar_alta_demo(bigint,boolean),
  public.negocio_estado_preparacion(text,bigint),public.negocio_publicar(text,bigint),
  public.negocio_despublicar(text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_marcar_alta_demo(bigint,boolean),
  public.negocio_estado_preparacion(text,bigint),public.negocio_publicar(text,bigint),
  public.negocio_despublicar(text,bigint) TO authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
