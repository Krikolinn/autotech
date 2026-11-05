BEGIN;

-- Evita exponer UUID internos por lectura directa (REST). Las RPC SECURITY DEFINER
-- conservan sus privilegios y respuestas; las políticas RLS no cambian.
REVOKE SELECT ON public.solicitudes_servicio FROM authenticated;
GRANT SELECT (id, categoria, descripcion, latitud, longitud, referencia_ubicacion,
  en_via_rapida, hay_peligro, estado, motivo_estado, establecimiento_id,
  oferta_aceptada_id, es_demo, creada_en, expira_en, aceptada_en, completada_en,
  cobro_reportado, ubicacion_minimizada_en)
  ON public.solicitudes_servicio TO authenticated;

REVOKE SELECT ON public.historial_solicitud_servicio FROM authenticated;
GRANT SELECT (id, solicitud_id, estado_anterior, estado_nuevo, motivo, ocurrido_en)
  ON public.historial_solicitud_servicio TO authenticated;

REVOKE SELECT ON public.ofertas_servicio FROM authenticated;
GRANT SELECT (id, solicitud_id, establecimiento_id, precio, traslada_iva, importe_neto,
  iva, tasa_iva, alcance, tiempo_estimado_min, condiciones, estado, creada_en,
  expira_en, cerrada_en)
  ON public.ofertas_servicio TO authenticated;

-- La política de ofertas consultaba solicitudes_servicio.cliente_id con los privilegios del
-- usuario; sin ese privilegio de columna, el dueño se resuelve en una función definer.
CREATE OR REPLACE FUNCTION privado.es_cliente_de_solicitud(p_solicitud_id bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.solicitudes_servicio s
    WHERE s.id = p_solicitud_id AND s.cliente_id = (SELECT auth.uid()));
$$;
REVOKE ALL ON FUNCTION privado.es_cliente_de_solicitud(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION privado.es_cliente_de_solicitud(bigint) TO authenticated;
DROP POLICY IF EXISTS ofertas_servicio_lectura ON public.ofertas_servicio;
CREATE POLICY ofertas_servicio_lectura ON public.ofertas_servicio FOR SELECT TO authenticated
  USING ((SELECT privado.es_superadmin()) OR privado.gestiona_establecimiento(establecimiento_id)
    OR privado.es_cliente_de_solicitud(solicitud_id));

COMMIT;
