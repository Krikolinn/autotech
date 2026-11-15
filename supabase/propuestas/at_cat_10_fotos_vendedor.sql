-- PROPUESTA (NO APLICAR sin autorización): AT-CAT-10 + fotos de vendedor en Storage.
-- Fuera de supabase/migrations/ a propósito: ningún script la aplica. Ensayo previsto en staging con
-- `staging-orquestador.sh ensayo` y `aplicar` (respaldo, huella y verificación), nunca directo en producción.
-- Datos existentes: NO se reescriben. Los valores heredados se siguen ocultando en la interfaz
-- (vehiculoIndicadoPorVendedor) y en el asesor IA (rangoAnos ignora '2015-2025').
BEGIN;

-- ── 1. AT-CAT-10: sin valores por defecto engañosos ───────────────────────────────────────────
ALTER TABLE public.productos ALTER COLUMN marca_vehiculo DROP DEFAULT;
ALTER TABLE public.productos ALTER COLUMN marca_vehiculo DROP NOT NULL;   -- vacío = el vendedor no lo indicó
ALTER TABLE public.productos ALTER COLUMN anos_compatible DROP DEFAULT;
ALTER TABLE public.productos ALTER COLUMN modelo_ano DROP DEFAULT;
-- La función de importación 20261116 se recrea idéntica salvo dos líneas (reemplazo exacto, se verifica con md5):
--   'marca_vehiculo', coalesce(nullif(btrim(v_fila->>'marca_vehiculo'),''),'Universal')   →  nullif(btrim(v_fila->>'marca_vehiculo'),'')
--   'anos_compatible', coalesce(nullif(btrim(v_fila->>'anos_compatible'),''),'2015-2025') →  nullif(btrim(v_fila->>'anos_compatible'),'')
-- (el bloque se genera con scripts/generar-ensayo.mjs a partir de la definición vigente, como en 20261201).

-- ── 2. Fotos auténticas del vendedor ─────────────────────────────────────────────────────────
-- Bucket público de lectura (las fotos de catálogo son públicas), escritura solo personal activo del negocio.
INSERT INTO storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
VALUES ('catalogo-fotos', 'catalogo-fotos', true, 1048576, ARRAY['image/webp','image/jpeg','image/png'])
ON CONFLICT (id) DO NOTHING;

CREATE TABLE public.producto_fotos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id   bigint NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  ruta          text   NOT NULL UNIQUE,                       -- {refaccionaria_id}/{producto_id}/{uuid}.webp
  origen        text   NOT NULL CHECK (origen IN ('propia','fabricante_con_permiso','distribuidor_autorizado')),
  fuente        text   CHECK (char_length(fuente) <= 300),     -- obligatoria salvo 'propia'
  estado        text   NOT NULL DEFAULT 'publicada' CHECK (estado IN ('publicada','retirada')),
  orden         smallint NOT NULL DEFAULT 0 CHECK (orden BETWEEN 0 AND 7),
  subida_por    uuid   NOT NULL REFERENCES auth.users(id),
  creada_en     timestamptz NOT NULL DEFAULT now(),
  CHECK (origen = 'propia' OR fuente IS NOT NULL)
);
CREATE INDEX producto_fotos_producto ON public.producto_fotos(producto_id) WHERE estado = 'publicada';
ALTER TABLE public.producto_fotos ENABLE ROW LEVEL SECURITY;

-- Pertenencia: personal activo (admin o empleado con permiso de inventario) del negocio dueño del producto.
CREATE FUNCTION privado.puede_editar_fotos_producto(p_producto_id bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.productos p JOIN public.personal_refaccionaria r
                   ON r.refaccionaria_id = p.refaccionaria_id
                  WHERE p.id = p_producto_id AND r.usuario_id = (SELECT auth.uid()) AND r.activo);
$$;
REVOKE ALL ON FUNCTION privado.puede_editar_fotos_producto(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION privado.puede_editar_fotos_producto(bigint) TO authenticated;

CREATE POLICY producto_fotos_leer ON public.producto_fotos FOR SELECT TO anon, authenticated USING (estado = 'publicada');
CREATE POLICY producto_fotos_alta ON public.producto_fotos FOR INSERT TO authenticated
  WITH CHECK (subida_por = (SELECT auth.uid()) AND privado.puede_editar_fotos_producto(producto_id)
              AND ruta ~ ('^[0-9]+/' || producto_id || '/[0-9a-f-]{36}\.(webp|jpg|png)$'));
CREATE POLICY producto_fotos_retirar ON public.producto_fotos FOR UPDATE TO authenticated
  USING (privado.puede_editar_fotos_producto(producto_id)) WITH CHECK (estado IN ('publicada','retirada'));

-- Storage: lectura pública por ser bucket público; subir/borrar solo en la carpeta de un producto propio.
CREATE POLICY catalogo_fotos_subir ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'catalogo-fotos'
              AND name ~ '^[0-9]+/[0-9]+/[0-9a-f-]{36}\.(webp|jpg|png)$'
              AND privado.puede_editar_fotos_producto(split_part(name, '/', 2)::bigint)
              AND EXISTS (SELECT 1 FROM public.productos p WHERE p.id = split_part(name, '/', 2)::bigint
                            AND p.refaccionaria_id = split_part(name, '/', 1)::bigint));
CREATE POLICY catalogo_fotos_borrar ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'catalogo-fotos' AND privado.puede_editar_fotos_producto(split_part(name, '/', 2)::bigint));
-- Sin UPDATE: una foto se reemplaza subiendo otra y retirando la anterior (historial auditable).

-- Auditoría: cada alta/retiro queda en auditoria_administrativa mediante disparador (mismo patrón que 20261130).
COMMIT;
