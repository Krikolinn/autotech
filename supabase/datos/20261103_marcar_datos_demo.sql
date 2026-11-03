-- ============================================
-- AUTOTECH — Marcar los datos semilla como DEMOSTRACIÓN (proyecto uiizllxjrsstefjesmny)
-- ============================================
-- Específico de este proyecto: todas estas filas se crearon como datos de prueba
-- (auditoría del 2026-11-03, CHECKLIST_LANZAMIENTO_AUTOTECH.md §2.2). No borra filas;
-- quita lo que podía parecer real y deja todo identificado como demo:
--   - nombres con prefijo «DEMO · »;
--   - sin razón social, RFC, teléfono ni correo inventados;
--   - domicilios reales de calles sustituidos por «Ubicación de demostración»
--     (las coordenadas se conservan para calcular distancias en la demo);
--   - establecimientos sin «verificado» (nunca hubo verificación real);
--   - contadores de reseñas sembrados en 0: la calificación sale solo de reseñas
--     existentes, que también quedan marcadas como demo;
--   - productos sin foto de stock (imagen_url NULL → «Sin foto»).
-- Requiere supabase/migrations/20261103_modo_demo.sql. Idempotente.
-- Para producción: dejar modo_demo en false (o borrar estas filas cuando haya datos reales).
-- ============================================

BEGIN;

UPDATE public.refaccionarias SET
  es_demo = true,
  nombre_comercial = CASE WHEN nombre_comercial LIKE 'DEMO · %' THEN nombre_comercial ELSE 'DEMO · ' || nombre_comercial END,
  razon_social = NULL, rfc = NULL, telefono = NULL, email_contacto = NULL,
  direccion_base = 'Ubicación de demostración (no es un domicilio real)',
  resenas_base_total = 0, resenas_base_suma = 0
WHERE id IN (1, 2, 3);

UPDATE public.establecimientos_servicio SET
  es_demo = true,
  verificado = false,
  nombre = CASE WHEN nombre LIKE 'DEMO · %' THEN nombre ELSE 'DEMO · ' || nombre END,
  telefono = '',
  direccion = 'Ubicación de demostración (no es un domicilio real)',
  resenas_base_total = 0, resenas_base_suma = 0
WHERE id IN (1, 2, 3, 4, 5, 6, 7);

UPDATE public.productos SET
  es_demo = true,
  nombre = CASE WHEN nombre LIKE 'DEMO · %' THEN nombre ELSE 'DEMO · ' || nombre END,
  imagen_url = NULL
WHERE id BETWEEN 1 AND 13;

UPDATE public.resenas_ecosistema SET es_demo = true WHERE id IN (1, 2, 3);

-- Recalcular calificaciones sin los contadores sembrados.
SELECT public.actualizar_calificacion_destino(id, NULL) FROM public.establecimientos_servicio WHERE id IN (1, 2, 3, 4, 5, 6, 7);
SELECT public.actualizar_calificacion_destino(NULL, id) FROM public.refaccionarias WHERE id IN (1, 2, 3);

-- Este proyecto es el entorno de demostración.
UPDATE public.configuracion_publica SET valor = 'true', actualizado_en = now() WHERE clave = 'modo_demo';

COMMIT;
