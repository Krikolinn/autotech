-- EXCEL-1: importación atómica. No cambia checkout, reservas ni comisiones.
BEGIN;
CREATE OR REPLACE FUNCTION public.negocio_importar_inventario(
  p_refaccionaria_id bigint, p_filas jsonb, p_modo text DEFAULT 'aplicar'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_negocio public.refaccionarias;
  v_producto public.productos;
  v_fila jsonb; v_datos jsonb; v_plan jsonb := '[]'; v_cambio jsonb;
  v_errores jsonb := '[]'; v_cambios jsonb := '[]'; v_informe jsonb;
  v_fila_num bigint; v_indice bigint; v_campo text; v_limite integer;
  v_sku text; v_duplicados text[]; v_accion text; v_anos text; v_rango text;
  v_cantidad integer; v_reservado bigint; v_stock integer; v_precio numeric; v_costo numeric;
  v_costo_antes numeric; v_antes integer; v_delta integer; v_id bigint; v_lote bigint;
  v_nuevas integer := 0; v_actualizadas integer := 0; v_iguales integer := 0;
  v_inversion numeric := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT privado.gestiona_refaccionaria(p_refaccionaria_id) THEN
    RAISE EXCEPTION 'Sin permiso para importar inventario de este negocio' USING ERRCODE='42501';
  END IF;
  -- Namespace propio; el hash de bigint mantiene un bloqueo por negocio sin truncar IDs.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excel-inventario:' || p_refaccionaria_id::text, 0));
  SELECT * INTO v_negocio FROM public.refaccionarias WHERE id=p_refaccionaria_id FOR SHARE;
  IF NOT FOUND OR NOT coalesce(v_negocio.activa,false)
     OR NOT privado.alta_negocio_habilitado(p_refaccionaria_id,'refaccionaria')
     -- El helper permite superadmin; esta RPC rechaza también su importación de altas suspendidas.
     OR EXISTS (SELECT 1 FROM public.solicitudes_alta_comercial
       WHERE refaccionaria_id=p_refaccionaria_id AND estado IN ('suspendida','revocada')) THEN
    RAISE EXCEPTION 'Negocio inactivo o suspendido' USING ERRCODE='42501';
  END IF;
  IF p_modo IS NULL OR p_modo NOT IN ('validar','aplicar') THEN
    RAISE EXCEPTION 'Modo inválido' USING ERRCODE='22023';
  END IF;
  IF jsonb_typeof(p_filas) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Se requiere un arreglo de filas' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_filas) NOT BETWEEN 1 AND 2000 OR octet_length(p_filas::text)>8388608 THEN
    RAISE EXCEPTION 'Máximo 2000 filas y 8 MiB por importación' USING ERRCODE='22023';
  END IF;
  SELECT array_agg(sku) INTO v_duplicados FROM (
    SELECT upper(btrim(coalesce(nullif(btrim(f->>'sku'),''),f->>'numero_parte',''))) sku
    FROM jsonb_array_elements(p_filas) f GROUP BY 1 HAVING count(*)>1
  ) d;
  -- Mismo orden de bloqueo que checkout. También en validar: informe consistente, sin escrituras.
  PERFORM 1 FROM public.productos p WHERE p.refaccionaria_id=p_refaccionaria_id
    AND upper(btrim(coalesce(nullif(p.sku,''),p.numero_parte))) IN (
      SELECT upper(btrim(coalesce(nullif(btrim(f->>'sku'),''),f->>'numero_parte','')))
      FROM jsonb_array_elements(p_filas) f)
    ORDER BY p.id FOR UPDATE;

  FOR v_fila,v_indice IN SELECT value,ordinality FROM jsonb_array_elements(p_filas) WITH ORDINALITY LOOP
    v_fila_num := v_indice+1; v_campo := 'fila';
    BEGIN
      IF jsonb_typeof(v_fila) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Fila inválida'; END IF;
      IF v_fila ? 'fila' THEN
        IF jsonb_typeof(v_fila->'fila') <> 'number' OR (v_fila->>'fila') !~ '^[0-9]{1,7}$'
           OR (v_fila->>'fila')::bigint<2 THEN RAISE EXCEPTION 'Índice Excel inválido'; END IF;
        v_fila_num := (v_fila->>'fila')::bigint;
      END IF;
      v_sku := upper(btrim(coalesce(nullif(btrim(v_fila->>'sku'),''),v_fila->>'numero_parte','')));
      v_campo := 'sku';
      IF jsonb_typeof(coalesce(v_fila->'sku',v_fila->'numero_parte')) NOT IN ('string','number','null') THEN RAISE EXCEPTION 'SKU inválido'; END IF;
      IF v_sku='' OR length(v_sku)>100 OR v_sku ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'SKU obligatorio, máximo 100 caracteres'; END IF;
      IF v_sku=ANY(v_duplicados) THEN RAISE EXCEPTION 'SKU duplicado dentro del archivo'; END IF;
      v_datos := jsonb_build_object('sku',v_sku,'nombre',btrim(v_fila->>'nombre'),
        'marca_pieza',coalesce(nullif(btrim(v_fila->>'marca_pieza'),''),'OEM'),
        'marca_vehiculo',coalesce(nullif(btrim(v_fila->>'marca_vehiculo'),''),'Universal'),
        'modelo_vehiculo',coalesce(btrim(v_fila->>'modelo_vehiculo'),''),
        'anos_compatible',coalesce(nullif(btrim(v_fila->>'anos_compatible'),''),'2015-2025'),
        'imagen_url',nullif(btrim(v_fila->>'imagen_url'),''),'descripcion',nullif(btrim(v_fila->>'descripcion'),''));
      FOR v_campo,v_limite IN SELECT * FROM (VALUES ('nombre',200),('marca_pieza',100),('marca_vehiculo',100),
        ('modelo_vehiculo',200),('anos_compatible',200),('imagen_url',2048),('descripcion',4000)) limites LOOP
        IF (v_campo='nombre' AND coalesce(v_datos->>v_campo,'')='')
           OR length(v_datos->>v_campo)>v_limite
           OR (v_fila ? v_campo AND jsonb_typeof(v_fila->v_campo) NOT IN ('string','null')) THEN
          RAISE EXCEPTION 'Texto obligatorio o longitud/tipo inválido (máximo %)',v_limite;
        END IF;
      END LOOP;
      v_campo := 'anos_compatible'; v_anos := v_datos->>'anos_compatible';
      IF v_anos !~ '^[0-9]{4}(-[0-9]{4})?(,[ ]*[0-9]{4}(-[0-9]{4})?)*$' THEN
        RAISE EXCEPTION 'Usa años o rangos separados por comas, por ejemplo 2015-2025';
      END IF;
      FOREACH v_rango IN ARRAY string_to_array(v_anos,',') LOOP
        IF split_part(btrim(v_rango),'-',1)::int<1900
          OR split_part(btrim(v_rango),'-',1)::int>extract(year FROM current_date)::int+2
          OR (position('-' IN v_rango)>0 AND (split_part(v_rango,'-',2)::int<split_part(btrim(v_rango),'-',1)::int
            OR split_part(v_rango,'-',2)::int>extract(year FROM current_date)::int+2)) THEN RAISE EXCEPTION 'Rango de años inválido'; END IF;
      END LOOP;
      FOREACH v_campo IN ARRAY ARRAY['precio_venta','precio_compra','cantidad','categoria_id'] LOOP
        IF jsonb_typeof(v_fila->v_campo) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Se requiere un número'; END IF;
        IF v_campo IN ('cantidad','categoria_id') THEN
          IF (v_fila->>v_campo)::numeric<>trunc((v_fila->>v_campo)::numeric)
            OR (v_fila->>v_campo)::numeric NOT BETWEEN 0 AND 2147483647 THEN RAISE EXCEPTION 'Se requiere entero no negativo'; END IF;
        ELSE
          IF (v_fila->>v_campo)::numeric NOT BETWEEN 0 AND 99999999.99
            OR (v_fila->>v_campo)::numeric<>round((v_fila->>v_campo)::numeric,2)
            OR (v_campo='precio_venta' AND (v_fila->>v_campo)::numeric=0) THEN RAISE EXCEPTION 'Precio inválido; máximo dos decimales y venta mayor que cero'; END IF;
        END IF;
      END LOOP;
      v_campo := 'categoria_id';
      PERFORM 1 FROM public.categorias WHERE id=(v_fila->>'categoria_id')::numeric::int FOR KEY SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Categoría inexistente'; END IF;
      v_cantidad := (v_fila->>'cantidad')::numeric::int; v_precio := (v_fila->>'precio_venta')::numeric; v_costo := (v_fila->>'precio_compra')::numeric;
      v_campo := 'sku';
      IF (SELECT count(*) FROM public.productos WHERE refaccionaria_id=p_refaccionaria_id
        AND upper(btrim(coalesce(nullif(sku,''),numero_parte)))=v_sku)>1 THEN RAISE EXCEPTION 'SKU ambiguo en el catálogo; corrige duplicados existentes'; END IF;
      SELECT * INTO v_producto FROM public.productos WHERE refaccionaria_id=p_refaccionaria_id
        AND upper(btrim(coalesce(nullif(sku,''),numero_parte)))=v_sku;
      v_id := v_producto.id;
      v_campo := 'cantidad';
      SELECT coalesce(sum(cantidad),0) INTO v_reservado FROM public.reservas_stock WHERE producto_id=v_id AND estado='activa';
      IF v_id IS NOT NULL AND v_reservado<>v_producto.stock_reservado THEN RAISE EXCEPTION 'Reservas inconsistentes; revisa el producto antes de importar'; END IF;
      -- Cantidad = existencia FÍSICA total; stock/stock_actual = disponible.
      -- No se liberan ni consumen reservas (incluso expiradas siguen activas hasta su cierre).
      -- Bloquear el producto serializa con checkout, liberación y entrega de reservas.
      IF v_cantidad<v_reservado THEN RAISE EXCEPTION 'Existencia física menor que lo reservado (%)',v_reservado; END IF;
      v_stock := v_cantidad-v_reservado; v_antes := coalesce(v_producto.stock,0);
      SELECT precio_compra_mayorista INTO v_costo_antes FROM public.productos_costos WHERE producto_id=v_id;
      v_datos := v_datos || jsonb_build_object('categoria_id',(v_fila->>'categoria_id')::numeric::int);
      v_accion := CASE WHEN v_id IS NULL THEN 'nueva'
        WHEN (SELECT jsonb_build_object('sku',p.sku,'nombre',p.nombre,'marca_pieza',p.marca_pieza,
          'marca_vehiculo',p.marca_vehiculo,'modelo_vehiculo',p.modelo_vehiculo,'anos_compatible',p.anos_compatible,
          'imagen_url',p.imagen_url,'descripcion',p.descripcion,'categoria_id',p.categoria_id)
          FROM public.productos p WHERE p.id=v_id)=v_datos
          AND v_producto.numero_parte=v_sku AND v_producto.stock=v_stock AND v_producto.stock_actual=v_stock
          AND v_producto.precio=v_precio AND v_producto.precio_venta_publico=v_precio
          AND v_producto.modelo_ano=v_datos->>'anos_compatible' AND v_costo_antes=v_costo THEN 'sin_cambios'
        ELSE 'actualizada' END;
      v_nuevas := v_nuevas+(v_accion='nueva')::int;
      v_actualizadas := v_actualizadas+(v_accion='actualizada')::int;
      v_iguales := v_iguales+(v_accion='sin_cambios')::int;
      -- Inversión del lote: costo de las unidades físicas añadidas (deltas positivos);
      -- las reducciones y cambios de precio sin unidades nuevas no suman inversión.
      v_inversion := v_inversion+greatest(v_stock-v_antes,0)::numeric*v_costo;
      v_cambio := jsonb_build_object('fila',v_fila_num,'sku',v_sku,'accion',v_accion,
        'stock_antes',v_antes,'stock_despues',v_stock,'precio_antes',v_producto.precio,'precio_despues',v_precio);
      v_cambios := v_cambios || jsonb_build_array(v_cambio);
      v_plan := v_plan || jsonb_build_array(v_datos || jsonb_build_object('id',v_id,'accion',v_accion,
        'stock',v_stock,'delta',v_stock-v_antes,'precio',v_precio,'costo',v_costo));
    EXCEPTION WHEN raise_exception OR invalid_text_representation OR numeric_value_out_of_range THEN
      v_errores := v_errores || jsonb_build_array(jsonb_build_object('fila',v_fila_num,'campo',v_campo,'mensaje',SQLERRM));
    END;
  END LOOP;
  -- La columna histórica del lote es numeric(12,2). No se trunca ni redondea el total.
  IF v_inversion>9999999999.99 THEN
    v_errores := v_errores || jsonb_build_array(jsonb_build_object('fila',0,'campo','inversion_total','mensaje','La inversión del lote supera 9999999999.99'));
  END IF;
  v_informe := jsonb_build_object('ok',jsonb_array_length(v_errores)=0,'modo',p_modo,'lote_id',NULL,
    'semantica_stock','Cantidad = existencia física total; stock_antes/stock_despues = disponible (físico menos reservas activas).',
    'es_demo',v_negocio.es_demo,'totales',jsonb_build_object('filas',jsonb_array_length(p_filas),'nuevas',v_nuevas,
      'actualizadas',v_actualizadas,'sin_cambios',v_iguales,'errores',jsonb_array_length(v_errores)),
    'errores',v_errores,'cambios',v_cambios);
  IF p_modo='validar' OR jsonb_array_length(v_errores)>0 THEN RETURN v_informe; END IF;

  INSERT INTO public.lotes_importacion_excel(refaccionaria_id,nombre_archivo,usuario_id,piezas_nuevas,piezas_actualizadas,inversion_total)
    VALUES(p_refaccionaria_id,'Importación Excel',auth.uid(),v_nuevas,v_actualizadas,v_inversion) RETURNING id INTO v_lote;
  FOR v_datos IN SELECT value FROM jsonb_array_elements(v_plan) LOOP
    IF v_datos->>'accion'='sin_cambios' THEN CONTINUE; END IF;
    v_id := (v_datos->>'id')::bigint;
    IF v_id IS NULL THEN
      INSERT INTO public.productos(refaccionaria_id,sku,numero_parte,nombre,marca_pieza,categoria_id,marca_vehiculo,
        modelo_vehiculo,anos_compatible,modelo_ano,precio,precio_venta_publico,stock,stock_actual,imagen_url,descripcion,activo,es_demo)
      VALUES(p_refaccionaria_id,v_datos->>'sku',v_datos->>'sku',v_datos->>'nombre',v_datos->>'marca_pieza',
        (v_datos->>'categoria_id')::int,v_datos->>'marca_vehiculo',v_datos->>'modelo_vehiculo',v_datos->>'anos_compatible',
        v_datos->>'anos_compatible',(v_datos->>'precio')::numeric,(v_datos->>'precio')::numeric,
        (v_datos->>'stock')::int,(v_datos->>'stock')::int,v_datos->>'imagen_url',v_datos->>'descripcion',true,v_negocio.es_demo) RETURNING id INTO v_id;
    ELSE
      UPDATE public.productos SET sku=v_datos->>'sku',numero_parte=v_datos->>'sku',nombre=v_datos->>'nombre',
        marca_pieza=v_datos->>'marca_pieza',categoria_id=(v_datos->>'categoria_id')::int,marca_vehiculo=v_datos->>'marca_vehiculo',
        modelo_vehiculo=v_datos->>'modelo_vehiculo',anos_compatible=v_datos->>'anos_compatible',modelo_ano=v_datos->>'anos_compatible',
        precio=(v_datos->>'precio')::numeric,precio_venta_publico=(v_datos->>'precio')::numeric,
        stock=(v_datos->>'stock')::int,stock_actual=(v_datos->>'stock')::int,
        imagen_url=v_datos->>'imagen_url',descripcion=v_datos->>'descripcion'
        WHERE id=v_id AND refaccionaria_id=p_refaccionaria_id;
    END IF;
    INSERT INTO public.productos_costos(producto_id,precio_compra_mayorista) VALUES(v_id,(v_datos->>'costo')::numeric)
      ON CONFLICT(producto_id) DO UPDATE SET precio_compra_mayorista=excluded.precio_compra_mayorista;
    v_delta := (v_datos->>'delta')::int;
    IF v_delta<>0 THEN
      INSERT INTO public.movimientos_inventario(producto_id,tipo_movimiento,cantidad,precio_unitario,lote_id,usuario_id,notas)
        VALUES(v_id,CASE WHEN v_datos->>'accion'='nueva' THEN 'entrada_compra' WHEN v_delta>0 THEN 'entrada_ajuste' ELSE 'salida_ajuste' END,
          abs(v_delta),(v_datos->>'costo')::numeric,v_lote,auth.uid(),'Importación Excel lote ' || v_lote);
    END IF;
  END LOOP;
  INSERT INTO public.auditoria_administrativa(actor_id,accion,refaccionaria_id,detalle)
    VALUES(auth.uid(),'importar_inventario',p_refaccionaria_id,jsonb_build_object('lote_id',v_lote,'totales',v_informe->'totales','es_demo',v_negocio.es_demo));
  RETURN jsonb_set(v_informe,'{lote_id}',to_jsonb(v_lote));
END;
$$;
REVOKE ALL ON FUNCTION public.negocio_importar_inventario(bigint,jsonb,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.negocio_importar_inventario(bigint,jsonb,text) TO authenticated;
COMMIT;
