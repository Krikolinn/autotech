-- Reversión de 20261205 (AT-SEC-7). Se niega si hay reservas abiertas: su consumo aún no se conoce.
-- Antes de revertir, desplegar la versión de asesor-ia sin control de consumo (o pausarla): la actual falla cerrada sin estas RPC.
BEGIN;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM privado.ia_reservas WHERE estado = 'reservada') THEN
   RAISE EXCEPTION 'Hay reservas de IA abiertas; espera a que venzan o se cierren';
 END IF;
END $$;
DROP FUNCTION public.admin_consumo_ia(int);
DROP FUNCTION public.ia_finalizar_consumo(uuid, jsonb);
DROP FUNCTION public.ia_reservar_consumo(uuid, text, jsonb, int, int, int);
DROP FUNCTION privado.ia_sumar(uuid, date, date, int, int, bigint, numeric);
DROP FUNCTION privado.ia_contador(text, text, date);
DROP FUNCTION privado.ia_tarifa(text, text);
DROP TABLE privado.ia_contadores;
DROP TABLE privado.ia_reservas;
DROP TABLE privado.ia_tarifas;
DROP TABLE privado.ia_config;
COMMIT;
