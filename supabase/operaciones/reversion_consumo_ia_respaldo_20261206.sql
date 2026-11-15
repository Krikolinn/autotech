-- Reversión de 20261206 (ampliación de reservas para respaldos). Se niega si hay reservas abiertas: una ampliada perdería
-- el registro de cuántos intentos cubre. Antes de revertir, desplegar una asesor-ia que no llame a ia_ampliar_reserva.
BEGIN;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM privado.ia_reservas WHERE estado = 'reservada') THEN
   RAISE EXCEPTION 'Hay reservas de IA abiertas; espera a que venzan o se cierren';
 END IF;
END $$;
DROP FUNCTION public.ia_ampliar_reserva(uuid, text, text);
ALTER TABLE privado.ia_reservas DROP COLUMN intentos_reservados;
COMMIT;
