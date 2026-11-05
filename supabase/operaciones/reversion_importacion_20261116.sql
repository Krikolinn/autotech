-- Retira solamente el punto de entrada. Conserva productos, costos, lotes,
-- movimientos y auditoría: revertir la migración no deshace inventario aplicado.
BEGIN;
DROP FUNCTION IF EXISTS public.negocio_importar_inventario(bigint,jsonb,text);
COMMIT;
