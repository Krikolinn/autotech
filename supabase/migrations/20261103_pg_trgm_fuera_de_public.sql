-- ============================================
-- AUTOTECH — pg_trgm fuera del esquema expuesto (advisor 0014_extension_in_public)
-- ============================================
-- Las funciones de pg_trgm en public quedaban expuestas por la API. El único
-- uso es el índice idx_productos_nombre_trgm (gin_trgm_ops); la clase de
-- operadores se mueve con la extensión y el índice sigue funcionando.
-- Ninguna función ni el navegador llaman a similarity() ni a % directamente.
-- Idempotente: no hace nada si la extensión no está en public.
-- ============================================

CREATE SCHEMA IF NOT EXISTS extensions;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
     WHERE e.extname = 'pg_trgm' AND n.nspname = 'public'
  ) THEN
    ALTER EXTENSION pg_trgm SET SCHEMA extensions;
  END IF;
END $$;
