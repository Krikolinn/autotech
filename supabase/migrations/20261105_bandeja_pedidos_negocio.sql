-- NEG-4: bandeja curada; conserva las políticas de las tablas del comprador.
BEGIN;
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
