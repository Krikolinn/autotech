-- Reversión de 20261204_catalogo_fotos. Se niega si ya hay fotos (filas o archivos) o productos con marca vacía:
-- esos datos no se borran ni se rellenan con valores inventados para poder revertir.
BEGIN;
LOCK TABLE storage.objects IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'catalogo-fotos') OR EXISTS (SELECT 1 FROM public.producto_fotos) THEN
    RAISE EXCEPTION 'Con fotos registradas no se revierte' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM public.productos WHERE marca_vehiculo IS NULL) THEN
    RAISE EXCEPTION 'Hay productos sin marca de vehículo: no se restaura NOT NULL inventando un valor' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM public.operadores_internos WHERE permiso = 'revisar_catalogo') THEN
    RAISE EXCEPTION 'Hay permisos revisar_catalogo otorgados: revócalos y archívalos antes de revertir' USING ERRCODE = 'P0001'; END IF;
END $$;

DROP POLICY catalogo_fotos_leer ON storage.objects;
DROP POLICY catalogo_fotos_subir ON storage.objects;
DROP POLICY catalogo_fotos_borrar ON storage.objects;
DROP POLICY catalogo_fotos_limite_leer ON storage.objects;
DROP POLICY catalogo_fotos_limite_subir ON storage.objects;
DROP POLICY catalogo_fotos_no_actualizar ON storage.objects;
DROP POLICY catalogo_fotos_limite_borrar ON storage.objects;
DROP FUNCTION public.interno_revisar_foto_producto(uuid, boolean, text);
DROP FUNCTION public.interno_fotos_pendientes(int);
DROP FUNCTION public.negocio_retirar_foto_producto(uuid);
DROP FUNCTION public.negocio_ordenar_fotos_producto(bigint, uuid[]);
DROP FUNCTION public.negocio_fotos_producto(bigint);
DROP FUNCTION public.negocio_registrar_foto_producto(bigint, text, text, text, boolean);
DROP FUNCTION public.catalogo_foto_puede_borrar(text);
DROP FUNCTION public.catalogo_foto_puede_subir(text);
DROP FUNCTION public.catalogo_foto_puede_leer(text);
DROP FUNCTION privado.administra_fotos_producto(bigint);
DROP TABLE public.producto_fotos;
SELECT set_config('storage.allow_delete_query', 'true', true);
DELETE FROM storage.buckets WHERE id = 'catalogo-fotos';

DO $$
DECLARE
  d text := pg_get_functiondef('public.admin_otorgar_permiso_interno(uuid,text)'::regprocedure);
  nuevo constant text := $a$'atender_arco','revisar_repartidores','revisar_catalogo')$a$;
BEGIN
  IF (length(d) - length(replace(d, nuevo, ''))) / length(nuevo) <> 1 THEN RAISE EXCEPTION 'Reversión: lista de permisos inesperada'; END IF;
  EXECUTE replace(d, nuevo, $a$'atender_arco','revisar_repartidores')$a$);
END $$;
ALTER TABLE public.operadores_internos DROP CONSTRAINT operadores_internos_permiso_check;
ALTER TABLE public.operadores_internos ADD CONSTRAINT operadores_internos_permiso_check CHECK (
  (permiso = ANY (ARRAY['revisar_negocios'::text, 'revisar_prestadores'::text, 'soporte_pedidos'::text, 'disputas'::text,
                        'supervisor_operaciones'::text, 'atender_arco'::text, 'revisar_repartidores'::text]))
  OR (permiso = 'atender_conducta'::text));

DO $$
DECLARE
  d text := pg_get_functiondef('public.negocio_importar_inventario(bigint,jsonb,text)'::regprocedure);
  cambios constant text[][] := ARRAY[
    ARRAY[$a$'marca_vehiculo',nullif(btrim(v_fila->>'marca_vehiculo'),''),$a$,
          $a$'marca_vehiculo',coalesce(nullif(btrim(v_fila->>'marca_vehiculo'),''),'Universal'),$a$],
    ARRAY[$a$'anos_compatible',nullif(btrim(v_fila->>'anos_compatible'),''),$a$,
          $a$'anos_compatible',coalesce(nullif(btrim(v_fila->>'anos_compatible'),''),'2015-2025'),$a$],
    ARRAY[$a$IF v_anos IS NOT NULL AND v_anos !~ '^[0-9]{4}$a$, $a$IF v_anos !~ '^[0-9]{4}$a$],
    ARRAY[$a$FOREACH v_rango IN ARRAY coalesce(string_to_array(v_anos,','),'{}'::text[]) LOOP$a$,
          $a$FOREACH v_rango IN ARRAY string_to_array(v_anos,',') LOOP$a$],
    ARRAY[$a$AND v_producto.modelo_ano IS NOT DISTINCT FROM v_datos->>'anos_compatible'$a$,
          $a$AND v_producto.modelo_ano=v_datos->>'anos_compatible'$a$]];
  i int;
BEGIN
  FOR i IN 1..array_length(cambios, 1) LOOP
    IF (length(d) - length(replace(d, cambios[i][1], ''))) / length(cambios[i][1]) <> 1 THEN
      RAISE EXCEPTION 'Reversión de importación %: texto inesperado', i; END IF;
    d := replace(d, cambios[i][1], cambios[i][2]);
  END LOOP;
  EXECUTE d;
END $$;

DROP VIEW privado.productos_vehiculo_por_revisar;
ALTER TABLE public.productos ALTER COLUMN modelo_ano SET DEFAULT '2015-2025';
ALTER TABLE public.productos ALTER COLUMN anos_compatible SET DEFAULT '2015-2025';
ALTER TABLE public.productos ALTER COLUMN marca_vehiculo SET NOT NULL;
ALTER TABLE public.productos ALTER COLUMN marca_vehiculo SET DEFAULT 'Universal';
COMMIT;
