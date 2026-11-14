BEGIN;
LOCK TABLE public.incidentes,public.reportes_conducta IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.incidentes) OR EXISTS(SELECT 1 FROM public.reportes_conducta) THEN RAISE EXCEPTION 'Con incidentes o reportes no se revierte' USING ERRCODE='P0001'; END IF; END $$;
-- Se niega también ante archivos huérfanos para no destruir evidencias.
LOCK TABLE storage.objects IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='incidentes-evidencia') THEN RAISE EXCEPTION 'Con evidencias no se revierte' USING ERRCODE='P0001'; END IF; END $$;
DO $$ DECLARE r record; t text; BEGIN
 FOR r IN SELECT * FROM privado.incidentes_conducta_respaldo LOOP
 IF r.clave LIKE 'public.%' THEN EXECUTE r.definicion;
 ELSE
 t:=CASE r.clave WHEN 'operadores_internos_permiso_check' THEN 'operadores_internos' ELSE 'notificaciones' END;
 IF t='notificaciones' THEN DELETE FROM public.notificaciones WHERE evento='delivery_incidente'; END IF;
 -- No borrar permisos concedidos silenciosamente: retirar atender_conducta antes de revertir.
 IF t='operadores_internos' AND EXISTS(SELECT 1 FROM public.operadores_internos WHERE permiso='atender_conducta') THEN RAISE EXCEPTION 'Retira atender_conducta antes de revertir' USING ERRCODE='P0001'; END IF;
 EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',t,r.clave);
 EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I ',t,r.clave)||r.definicion;
 END IF; END LOOP;
END $$;
DROP POLICY incidentes_archivos_subir ON storage.objects;
DROP POLICY incidentes_archivos_limite_subir ON storage.objects;
DROP POLICY incidentes_archivos_leer ON storage.objects;
DROP POLICY incidentes_archivos_limite_leer ON storage.objects;
DROP POLICY incidentes_archivos_no_actualizar ON storage.objects;
DROP POLICY incidentes_archivos_no_borrar ON storage.objects;
-- Supabase bloquea borrar filas de Storage por SQL (storage.protect_delete); se permite solo en esta transacción y
-- únicamente porque arriba se comprobó que el bucket está vacío (sin objetos huérfanos).
SELECT set_config('storage.allow_delete_query','true',true);
DELETE FROM storage.buckets WHERE id='incidentes-evidencia';
DROP TABLE public.incidentes_evidencias,public.incidentes_eventos,public.restricciones_asignacion,public.reportes_conducta_historial;
DROP TABLE public.incidentes,public.reportes_conducta;
DROP TABLE public.incidentes_plazos;
DO $$ DECLARE r record; BEGIN FOR r IN SELECT firma FROM privado.incidentes_conducta_funciones LOOP EXECUTE 'DROP FUNCTION '||r.firma; END LOOP; END $$;
DROP TABLE privado.incidentes_conducta_funciones,privado.incidentes_conducta_respaldo;
COMMIT;
