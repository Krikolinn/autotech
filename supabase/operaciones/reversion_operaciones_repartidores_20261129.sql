BEGIN;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.repartidor_cierres) OR EXISTS(SELECT 1 FROM public.repartidor_impugnaciones) THEN RAISE EXCEPTION 'Con cierres o impugnaciones no se revierte' USING ERRCODE='P0001'; END IF; END $$;
DROP TRIGGER operaciones_documento_decision ON public.repartidor_documentos;
DROP TRIGGER operaciones_disponibilidad ON public.repartidores;
DROP TRIGGER operaciones_entrega ON public.entregas;
DROP TRIGGER operaciones_cuenta ON public.cuentas_estado;
DROP FUNCTION public.repartidor_registrar_actividad(text,uuid);
DELETE FROM privado.operaciones_repartidores_funciones WHERE firma='public.repartidor_registrar_actividad(text,uuid)';
DROP TABLE public.repartidor_impugnaciones_historial;
DROP TABLE public.repartidor_impugnaciones;
DROP TABLE public.repartidor_cierres;
DROP TABLE public.repartidor_ajustes_ingreso;
DROP TABLE public.repartidor_eventos;
DROP TABLE public.parametros_operativos_historial;
DROP TABLE public.parametros_operativos;
DO $$ DECLARE r record; BEGIN
FOR r IN SELECT * FROM privado.operaciones_repartidores_respaldo LOOP
IF r.clave='admin_guardar_parametro_economico' THEN EXECUTE r.definicion;
ELSE
IF r.clave='notificaciones_evento_check' THEN
DELETE FROM public.notificaciones WHERE evento='delivery_impugnacion';
EXECUTE format('ALTER TABLE public.notificaciones DROP CONSTRAINT %I',r.clave);
EXECUTE format('ALTER TABLE public.notificaciones ADD CONSTRAINT %I ',r.clave)||r.definicion;
ELSE
EXECUTE format('ALTER TABLE public.economia_parametros DROP CONSTRAINT %I',r.clave);
EXECUTE format('ALTER TABLE public.economia_parametros ADD CONSTRAINT %I ',r.clave)||r.definicion;
END IF; END IF; END LOOP;
END $$;
DO $$ DECLARE r record; BEGIN FOR r IN SELECT firma FROM privado.operaciones_repartidores_funciones ORDER BY firma LOOP EXECUTE 'DROP FUNCTION '||r.firma; END LOOP; END $$;
DROP TABLE privado.operaciones_repartidores_funciones,privado.operaciones_repartidores_respaldo;
COMMIT;
