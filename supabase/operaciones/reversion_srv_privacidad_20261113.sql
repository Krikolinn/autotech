-- AUTOTECH — Reversión de 20261113_srv_privacidad_columnas.
-- Restaura la lectura completa de las tablas SRV y la política de ofertas de 20261111.
-- No toca datos. Si 20261115/20261114 están aplicadas, revertirlas antes no es necesario:
-- son independientes de estas tablas. Pruebas locales: tests/reversion-privacidad.test.mjs.
BEGIN;
DROP POLICY IF EXISTS ofertas_servicio_lectura ON public.ofertas_servicio;
CREATE POLICY ofertas_servicio_lectura ON public.ofertas_servicio FOR SELECT TO authenticated
  USING ((SELECT privado.es_superadmin()) OR privado.gestiona_establecimiento(establecimiento_id)
    OR EXISTS (SELECT 1 FROM public.solicitudes_servicio s
      WHERE s.id = ofertas_servicio.solicitud_id AND s.cliente_id = (SELECT auth.uid())));
DROP FUNCTION IF EXISTS privado.es_cliente_de_solicitud(bigint);
-- Un GRANT de tabla no retira los privilegios de columna: se revocan explícitamente.
REVOKE SELECT (id, categoria, descripcion, latitud, longitud, referencia_ubicacion,
  en_via_rapida, hay_peligro, estado, motivo_estado, establecimiento_id,
  oferta_aceptada_id, es_demo, creada_en, expira_en, aceptada_en, completada_en,
  cobro_reportado, ubicacion_minimizada_en) ON public.solicitudes_servicio FROM authenticated;
REVOKE SELECT (id, solicitud_id, estado_anterior, estado_nuevo, motivo, ocurrido_en)
  ON public.historial_solicitud_servicio FROM authenticated;
REVOKE SELECT (id, solicitud_id, establecimiento_id, precio, traslada_iva, importe_neto,
  iva, tasa_iva, alcance, tiempo_estimado_min, condiciones, estado, creada_en,
  expira_en, cerrada_en) ON public.ofertas_servicio FROM authenticated;
GRANT SELECT ON public.solicitudes_servicio, public.historial_solicitud_servicio,
  public.ofertas_servicio TO authenticated;
COMMIT;
