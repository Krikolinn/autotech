-- Eliminar primero los objetos del bucket mediante Storage; esta reversión se niega si quedan archivos.
BEGIN;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='repartidor-documentos') THEN RAISE EXCEPTION 'Vacía repartidor-documentos mediante Storage antes de revertir' USING ERRCODE='22023'; END IF; END; $$;
DELETE FROM public.notificaciones WHERE evento LIKE 'delivery_%';
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT * FROM privado.delivery_comercial_respaldo WHERE clave NOT IN ('notificaciones_evento_check','notificaciones_entidad_check') LOOP EXECUTE r.definicion; END LOOP;
 ALTER TABLE public.notificaciones DROP CONSTRAINT notificaciones_evento_check;
 ALTER TABLE public.notificaciones DROP CONSTRAINT notificaciones_entidad_check;
 FOR r IN SELECT * FROM privado.delivery_comercial_respaldo WHERE clave IN ('notificaciones_evento_check','notificaciones_entidad_check') LOOP EXECUTE 'ALTER TABLE public.notificaciones ADD CONSTRAINT '||quote_ident(r.clave)||' '||r.definicion; END LOOP;
END; $$;
DROP POLICY delivery_documentos_limite_leer ON storage.objects;
DROP POLICY delivery_documentos_limite_borrar ON storage.objects;
DROP POLICY delivery_documentos_limite_subir ON storage.objects;
DROP POLICY delivery_documentos_limite_actualizar ON storage.objects;
DROP POLICY delivery_documentos_leer ON storage.objects;
DROP POLICY delivery_documentos_subir ON storage.objects;
DROP POLICY delivery_documentos_borrar ON storage.objects;
-- Supabase bloquea borrar filas de Storage por SQL (storage.protect_delete); se permite solo en esta transacción y
-- únicamente porque arriba se comprobó que el bucket está vacío (sin objetos huérfanos).
SELECT set_config('storage.allow_delete_query','true',true);
DELETE FROM storage.buckets WHERE id='repartidor-documentos';
DROP FUNCTION public.interno_listar_liquidaciones();
DROP FUNCTION public.interno_anular_liquidacion(bigint);
DROP FUNCTION public.interno_marcar_liquidacion_pagada(bigint,text);
DROP FUNCTION public.interno_aprobar_liquidacion(bigint);
DROP FUNCTION privado.delivery_cambiar_liquidacion(bigint,text,text);
DROP FUNCTION public.interno_generar_liquidaciones(date,date);
DROP FUNCTION public.admin_guardar_tarifa_delivery(text,numeric,numeric,numeric,numeric,timestamptz,boolean,bigint);
DROP FUNCTION public.negocio_guardar_tarifa_delivery(bigint,text,numeric,numeric,numeric,numeric,timestamptz,boolean,bigint);
DROP FUNCTION privado.delivery_guardar_tarifa(bigint,text,numeric,numeric,numeric,numeric,timestamptz,boolean,bigint);
DROP FUNCTION privado.delivery_supervisor();
DROP FUNCTION public.repartidor_adjuntar_documento(text,text,date);
DROP FUNCTION public.delivery_puede_leer_documentos();
ALTER TABLE public.ofertas_entrega DROP COLUMN tarifa_id;
ALTER TABLE public.entregas DROP COLUMN tarifa_id;
ALTER TABLE public.repartidor_documentos DROP COLUMN archivo_ruta;
DROP FUNCTION public.interno_listar_repartidores();
DROP TABLE public.delivery_liquidacion_partidas,public.delivery_liquidaciones,public.delivery_tarifas;
DELETE FROM privado.delivery_definiciones_previas WHERE firma='public.negocio_solicitar_repartidor(bigint)';
DROP TABLE privado.delivery_comercial_respaldo;
COMMIT;
