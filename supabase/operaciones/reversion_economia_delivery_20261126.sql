-- Reversión de 20261126. Borra parámetros, subsidios y consumos: respaldarlos antes (respaldos/). Se niega si hay
-- subsidios comprometidos en entregas vigentes. Revertir antes que 20261125.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.delivery_subsidios_consumos WHERE liberado_en IS NULL) THEN RAISE EXCEPTION 'Hay subsidios comprometidos; cancela o liquida esas entregas antes de revertir'; END IF;
END $$;
DROP TRIGGER economia_entrega_despues ON public.entregas;
DROP TRIGGER economia_entrega_antes ON public.entregas;
DROP TRIGGER economia_oferta ON public.ofertas_entrega;
DROP TRIGGER economia_parametros_inmutables ON public.economia_parametros;
DROP FUNCTION public.admin_simular_economia_envio(bigint,text,numeric,numeric);
DROP FUNCTION privado.delivery_pago_simulado(bigint,text,numeric,numeric);
DROP FUNCTION privado.economia_entrega_despues();
DROP FUNCTION privado.economia_entrega_antes();
DROP FUNCTION privado.economia_oferta();
DROP FUNCTION public.admin_desactivar_subsidio_delivery(bigint);
DROP FUNCTION public.negocio_desactivar_subsidio_delivery(bigint);
DROP FUNCTION privado.economia_desactivar_subsidio(bigint,boolean);
DROP FUNCTION public.admin_crear_subsidio_delivery(numeric,numeric,timestamptz);
DROP FUNCTION public.negocio_crear_subsidio_delivery(bigint,numeric,numeric,timestamptz);
DROP FUNCTION privado.economia_crear_subsidio(bigint,numeric,numeric,timestamptz);
DROP FUNCTION privado.delivery_subsidio_disponible(bigint,numeric,boolean);
DROP FUNCTION privado.economia_envio(numeric,numeric,timestamptz);
DROP FUNCTION public.admin_guardar_parametro_economico(text,numeric,timestamptz,text);
DROP FUNCTION privado.economia_parametro_inmutable();
DROP FUNCTION privado.economia_parametro(text,timestamptz);
ALTER TABLE public.entregas DROP COLUMN condiciones_economicas;
ALTER TABLE public.ofertas_entrega DROP COLUMN condiciones_economicas;
DROP TABLE public.delivery_subsidios_consumos;
DROP TABLE public.delivery_subsidios;
DROP TABLE public.economia_parametros;
DROP FUNCTION public.economia_puede_supervisar();
COMMIT;
