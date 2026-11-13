-- Reversión de 20261202. Se niega si hay incidentes técnicos registrados (son historia operativa). Revertir antes que 20261201.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.incidentes_tecnicos) THEN RAISE EXCEPTION 'Hay incidentes técnicos registrados; no se revierte'; END IF;
END $$;
DROP FUNCTION public.admin_salud_operativa();
DROP FUNCTION public.interno_incidente_tecnico(bigint,text,text,text,text,text,timestamptz);
DROP TABLE public.incidentes_tecnicos_historial;
DROP TABLE public.incidentes_tecnicos;
DROP FUNCTION privado.salud_inmutable();
DROP TRIGGER limite_uso ON public.incidentes;
DROP TRIGGER limite_uso ON public.reportes_conducta;
DROP TRIGGER limite_uso ON public.reembolsos;
DROP TRIGGER limite_uso ON public.incidentes_evidencias;
DROP TRIGGER limite_uso ON public.repartidor_eventos;
DROP FUNCTION privado.limite_insercion();
DROP FUNCTION privado.limitar(text,int,int);
DROP TABLE privado.limites_uso;
COMMIT;
