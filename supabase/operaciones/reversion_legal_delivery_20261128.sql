-- Reversión de 20261128. Se niega si hay documentos o aceptaciones con las claves/contexto nuevos (son evidencia de
-- consentimiento: deben conservarse). Revertir antes que 20261127.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.documentos_legales WHERE clave IN ('acuerdo_repartidor','politica_gestion_algoritmica','consentimiento_ubicacion_repartidor'))
  OR EXISTS(SELECT 1 FROM public.aceptaciones_documentos WHERE contexto='repartidor') THEN
  RAISE EXCEPTION 'Existen documentos o aceptaciones de repartidores; no se revierte';
 END IF;
END $$;
DROP FUNCTION privado.exportar_datos(uuid);
DROP FUNCTION privado.exportar_datos_delivery(uuid);
ALTER FUNCTION privado.exportar_datos_base(uuid) RENAME TO exportar_datos;
DO $$ DECLARE r record; BEGIN
 ALTER TABLE public.documentos_legales DROP CONSTRAINT documentos_legales_clave_check;
 ALTER TABLE public.aceptaciones_documentos DROP CONSTRAINT aceptaciones_documentos_contexto_check;
 FOR r IN SELECT * FROM privado.legal_delivery_respaldo LOOP
  EXECUTE 'ALTER TABLE '||CASE r.clave WHEN 'documentos_legales_clave_check' THEN 'public.documentos_legales' ELSE 'public.aceptaciones_documentos' END||' ADD CONSTRAINT '||quote_ident(r.clave)||' '||r.definicion;
 END LOOP;
END $$;
DROP TABLE privado.legal_delivery_respaldo;
COMMIT;
