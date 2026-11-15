-- AT-CAT-10 · Compatibilidad sin valores por defecto engañosos + fotografías auténticas del vendedor con revisión previa.
-- Reversión: supabase/operaciones/reversion_catalogo_fotos_20261204.sql
-- Diseño:
--  · Bucket PRIVADO `catalogo-fotos` (≤ 1 MB, WebP/JPEG/PNG). Un archivo solo se puede leer si su foto está aprobada,
--    o si quien lee es personal del negocio dueño o revisor con permiso interno `revisar_catalogo`. Las pendientes y
--    rechazadas nunca son públicas; el catálogo usa URL firmadas que Storage solo emite si la política lo permite.
--  · `producto_fotos` sin escritura directa: todo pasa por funciones SECURITY DEFINER auditadas.
--  · Aprobación solo con `revisar_catalogo` (otorgado por superadmin con la función existente) y nunca de la propia foto.
--  · No existe origen «ilustrativa»: la persona declara que la foto muestra la pieza exacta que vende.
--  · Productos existentes: sin reescribir. `privado.productos_vehiculo_por_revisar` lista los valores ambiguos.
BEGIN;

-- ── 1. Compatibilidad: sin defaults engañosos en productos nuevos ────────────────────────────────────────
ALTER TABLE public.productos ALTER COLUMN marca_vehiculo DROP DEFAULT;
ALTER TABLE public.productos ALTER COLUMN marca_vehiculo DROP NOT NULL;
ALTER TABLE public.productos ALTER COLUMN anos_compatible DROP DEFAULT;
ALTER TABLE public.productos ALTER COLUMN modelo_ano DROP DEFAULT;

-- Valores históricos que pudieron venir del default y no de un vendedor: se listan para revisión, no se alteran.
CREATE VIEW privado.productos_vehiculo_por_revisar WITH (security_invoker = true) AS
  SELECT id, refaccionaria_id, nombre, marca_vehiculo, anos_compatible, modelo_ano
    FROM public.productos
   WHERE marca_vehiculo = 'Universal' OR anos_compatible = '2015-2025' OR modelo_ano = '2015-2025';
REVOKE ALL ON privado.productos_vehiculo_por_revisar FROM PUBLIC, anon, authenticated;

-- Importación: una celda vacía guarda vacío. Parche textual verificado sobre la definición vigente.
DO $$
DECLARE
  d text := pg_get_functiondef('public.negocio_importar_inventario(bigint,jsonb,text)'::regprocedure);
  cambios constant text[][] := ARRAY[
    ARRAY[$a$'marca_vehiculo',coalesce(nullif(btrim(v_fila->>'marca_vehiculo'),''),'Universal'),$a$,
          $a$'marca_vehiculo',nullif(btrim(v_fila->>'marca_vehiculo'),''),$a$],
    ARRAY[$a$'anos_compatible',coalesce(nullif(btrim(v_fila->>'anos_compatible'),''),'2015-2025'),$a$,
          $a$'anos_compatible',nullif(btrim(v_fila->>'anos_compatible'),''),$a$],
    ARRAY[$a$IF v_anos !~ '^[0-9]{4}$a$, $a$IF v_anos IS NOT NULL AND v_anos !~ '^[0-9]{4}$a$],
    ARRAY[$a$FOREACH v_rango IN ARRAY string_to_array(v_anos,',') LOOP$a$,
          $a$FOREACH v_rango IN ARRAY coalesce(string_to_array(v_anos,','),'{}'::text[]) LOOP$a$],
    ARRAY[$a$AND v_producto.modelo_ano=v_datos->>'anos_compatible'$a$,
          $a$AND v_producto.modelo_ano IS NOT DISTINCT FROM v_datos->>'anos_compatible'$a$]];
  i int;
BEGIN
  FOR i IN 1..array_length(cambios, 1) LOOP
    IF (length(d) - length(replace(d, cambios[i][1], ''))) / length(cambios[i][1]) <> 1 THEN
      RAISE EXCEPTION 'Parche de importación %: el texto esperado no aparece exactamente una vez', i;
    END IF;
    d := replace(d, cambios[i][1], cambios[i][2]);
  END LOOP;
  EXECUTE d;
END $$;

-- ── 2. Permiso interno de revisión del catálogo ───────────────────────────────────────────────────────────
ALTER TABLE public.operadores_internos DROP CONSTRAINT operadores_internos_permiso_check;
ALTER TABLE public.operadores_internos ADD CONSTRAINT operadores_internos_permiso_check CHECK (
  permiso = ANY (ARRAY['revisar_negocios','revisar_prestadores','soporte_pedidos','disputas','supervisor_operaciones',
                       'atender_arco','revisar_repartidores','atender_conducta','revisar_catalogo']));
DO $$
DECLARE
  d text := pg_get_functiondef('public.admin_otorgar_permiso_interno(uuid,text)'::regprocedure);
  viejo constant text := $a$'atender_arco','revisar_repartidores')$a$;
BEGIN
  IF (length(d) - length(replace(d, viejo, ''))) / length(viejo) <> 1 THEN
    RAISE EXCEPTION 'Parche de admin_otorgar_permiso_interno: lista de permisos inesperada';
  END IF;
  EXECUTE replace(d, viejo, $a$'atender_arco','revisar_repartidores','revisar_catalogo')$a$);
END $$;

-- ── 3. Fotografías ────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
VALUES ('catalogo-fotos', 'catalogo-fotos', false, 1048576, ARRAY['image/webp','image/jpeg','image/png']);

CREATE TABLE public.producto_fotos (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id        bigint NOT NULL REFERENCES public.productos(id) ON DELETE RESTRICT,
  refaccionaria_id   bigint NOT NULL REFERENCES public.refaccionarias(id) ON DELETE RESTRICT,
  ruta               text   NOT NULL UNIQUE CHECK (ruta ~ '^[0-9]+/[0-9]+/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$'),
  mime               text   NOT NULL CHECK (mime IN ('image/webp','image/jpeg','image/png')),
  bytes              integer NOT NULL CHECK (bytes BETWEEN 1 AND 1048576),
  origen             text   NOT NULL CHECK (origen IN ('propia','fabricante_con_permiso','distribuidor_autorizado')),
  fuente             text   CHECK (char_length(fuente) BETWEEN 3 AND 300),
  declaracion_exacta boolean NOT NULL CHECK (declaracion_exacta),
  estado             text   NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobada','rechazada','retirada')),
  orden              smallint NOT NULL DEFAULT 0 CHECK (orden BETWEEN 0 AND 7),
  subida_por         uuid   NOT NULL REFERENCES auth.users(id),
  creada_en          timestamptz NOT NULL DEFAULT clock_timestamp(),
  revisada_por       uuid   REFERENCES auth.users(id),
  revisada_en        timestamptz,
  motivo_rechazo     text   CHECK (char_length(motivo_rechazo) BETWEEN 3 AND 300),
  retirada_por       uuid   REFERENCES auth.users(id),
  retirada_en        timestamptz,
  CHECK (origen = 'propia' OR fuente IS NOT NULL),
  CHECK (split_part(ruta, '/', 1) = refaccionaria_id::text AND split_part(ruta, '/', 2) = producto_id::text),
  CHECK ((estado IN ('aprobada','rechazada')) = (revisada_por IS NOT NULL AND revisada_en IS NOT NULL) OR estado = 'retirada'),
  CHECK (estado <> 'rechazada' OR motivo_rechazo IS NOT NULL),
  CHECK ((estado = 'retirada') = (retirada_en IS NOT NULL)),
  CHECK (revisada_por IS NULL OR revisada_por <> subida_por)
);
CREATE INDEX producto_fotos_producto_activas ON public.producto_fotos(producto_id, orden) WHERE estado IN ('pendiente','aprobada');
CREATE INDEX producto_fotos_pendientes ON public.producto_fotos(creada_en) WHERE estado = 'pendiente';
ALTER TABLE public.producto_fotos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.producto_fotos FROM PUBLIC, anon, authenticated, service_role;
-- Lectura pública solo de columnas de presentación y solo de fotos aprobadas.
GRANT SELECT (id, producto_id, ruta, orden, origen, fuente) ON public.producto_fotos TO anon, authenticated;
CREATE POLICY producto_fotos_aprobadas ON public.producto_fotos FOR SELECT TO anon, authenticated USING (estado = 'aprobada');

-- Quién administra las fotos de un producto: personal activo del negocio dueño (o superadmin, como el resto del ERP).
CREATE FUNCTION privado.administra_fotos_producto(p_producto_id bigint) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.refaccionaria_id FROM public.productos p
   WHERE p.id = p_producto_id AND privado.gestiona_refaccionaria(p.refaccionaria_id);
$$;
-- Lectura de un archivo del bucket según su ruta (public: la evalúa la política de Storage también para anon) «{refaccionaria}/{producto}/{uuid}.ext».
CREATE FUNCTION public.catalogo_foto_puede_leer(p_ruta text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.producto_fotos f WHERE f.ruta = p_ruta AND f.estado = 'aprobada')
      OR (p_ruta ~ '^[0-9]{1,18}/' AND privado.gestiona_refaccionaria(split_part(p_ruta, '/', 1)::bigint))
      OR privado.tiene_permiso_interno('revisar_catalogo');
$$;
-- Subir: ruta exacta de un producto real del negocio de quien sube.
CREATE FUNCTION public.catalogo_foto_puede_subir(p_ruta text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_ruta ~ '^[0-9]{1,18}/[0-9]{1,18}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$'
     AND EXISTS (SELECT 1 FROM public.productos p
                  WHERE p.id = split_part(p_ruta, '/', 2)::bigint
                    AND p.refaccionaria_id = split_part(p_ruta, '/', 1)::bigint
                    AND privado.gestiona_refaccionaria(p.refaccionaria_id));
$$;
-- Borrar un archivo: solo el negocio dueño y solo si ninguna foto pendiente o aprobada lo usa (sin huérfanos activos).
CREATE FUNCTION public.catalogo_foto_puede_borrar(p_ruta text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.catalogo_foto_puede_subir(p_ruta)
     AND NOT EXISTS (SELECT 1 FROM public.producto_fotos f WHERE f.ruta = p_ruta AND f.estado IN ('pendiente','aprobada'));
$$;
-- Las funciones usadas por las políticas de Storage viven en public (anon no tiene USAGE sobre privado).
REVOKE ALL ON FUNCTION privado.administra_fotos_producto(bigint), public.catalogo_foto_puede_leer(text),
  public.catalogo_foto_puede_subir(text), public.catalogo_foto_puede_borrar(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.catalogo_foto_puede_leer(text), public.catalogo_foto_puede_subir(text),
  public.catalogo_foto_puede_borrar(text) TO anon, authenticated;

CREATE POLICY catalogo_fotos_leer ON storage.objects FOR SELECT TO anon, authenticated
  USING (bucket_id = 'catalogo-fotos' AND public.catalogo_foto_puede_leer(name));
CREATE POLICY catalogo_fotos_subir ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'catalogo-fotos' AND public.catalogo_foto_puede_subir(name));
CREATE POLICY catalogo_fotos_borrar ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'catalogo-fotos' AND public.catalogo_foto_puede_borrar(name));
-- Restrictivas (defensa en profundidad, mismo patrón que los otros buckets privados).
CREATE POLICY catalogo_fotos_limite_leer ON storage.objects AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (bucket_id <> 'catalogo-fotos' OR public.catalogo_foto_puede_leer(name));
CREATE POLICY catalogo_fotos_limite_subir ON storage.objects AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id <> 'catalogo-fotos' OR (public.sesion_vigente() AND public.catalogo_foto_puede_subir(name)));
CREATE POLICY catalogo_fotos_no_actualizar ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon, authenticated
  USING (bucket_id <> 'catalogo-fotos') WITH CHECK (bucket_id <> 'catalogo-fotos');
CREATE POLICY catalogo_fotos_limite_borrar ON storage.objects AS RESTRICTIVE FOR DELETE TO anon, authenticated
  USING (bucket_id <> 'catalogo-fotos' OR (public.sesion_vigente() AND public.catalogo_foto_puede_borrar(name)));

-- Registrar una foto ya subida. Comprueba en Storage el archivo real (dueño, tamaño y tipo) y el límite de 8.
CREATE FUNCTION public.negocio_registrar_foto_producto(p_producto_id bigint, p_ruta text, p_origen text,
  p_fuente text, p_declaracion_exacta boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ref bigint; v_obj record; v_activas int; v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.sesion_vigente() THEN RAISE EXCEPTION 'Inicia sesión' USING ERRCODE = '42501'; END IF;
  v_ref := privado.administra_fotos_producto(p_producto_id);
  IF v_ref IS NULL THEN RAISE EXCEPTION 'Sin permiso sobre este producto' USING ERRCODE = '42501'; END IF;
  IF p_declaracion_exacta IS NOT TRUE THEN RAISE EXCEPTION 'Confirma que la foto muestra la pieza exacta que vendes' USING ERRCODE = '22023'; END IF;
  IF NOT public.catalogo_foto_puede_subir(p_ruta) OR split_part(p_ruta, '/', 2) <> p_producto_id::text THEN
    RAISE EXCEPTION 'Ruta de foto inválida' USING ERRCODE = '22023'; END IF;
  SELECT o.owner_id, (o.metadata->>'size')::bigint AS bytes, o.metadata->>'mimetype' AS mime INTO v_obj
    FROM storage.objects o WHERE o.bucket_id = 'catalogo-fotos' AND o.name = p_ruta;
  IF NOT FOUND THEN RAISE EXCEPTION 'Primero sube el archivo' USING ERRCODE = '22023'; END IF;
  IF v_obj.owner_id IS DISTINCT FROM auth.uid()::text THEN
    RAISE EXCEPTION 'El archivo no es tuyo' USING ERRCODE = '42501'; END IF;
  IF coalesce(v_obj.mime, '') NOT IN ('image/webp','image/jpeg','image/png') OR v_obj.bytes IS NULL OR v_obj.bytes > 1048576
     OR (v_obj.mime = 'image/webp') <> (p_ruta LIKE '%.webp') OR (v_obj.mime = 'image/png') <> (p_ruta LIKE '%.png') THEN
    RAISE EXCEPTION 'Formato o tamaño no permitido (WebP, JPEG o PNG de hasta 1 MB)' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM public.productos WHERE id = p_producto_id FOR UPDATE;   -- serializa el conteo del límite
  SELECT count(*) INTO v_activas FROM public.producto_fotos WHERE producto_id = p_producto_id AND estado IN ('pendiente','aprobada');
  IF v_activas >= 8 THEN RAISE EXCEPTION 'Máximo 8 fotos por producto' USING ERRCODE = '23514'; END IF;
  INSERT INTO public.producto_fotos(producto_id, refaccionaria_id, ruta, mime, bytes, origen, fuente, declaracion_exacta, orden, subida_por)
  VALUES (p_producto_id, v_ref, p_ruta, v_obj.mime, v_obj.bytes, p_origen, nullif(btrim(p_fuente), ''), true, v_activas, auth.uid())
  RETURNING id INTO v_id;
  INSERT INTO public.auditoria_administrativa(actor_id, accion, refaccionaria_id, detalle)
  VALUES (auth.uid(), 'foto_producto_registrada', v_ref, jsonb_build_object('foto', v_id, 'producto', p_producto_id, 'origen', p_origen));
  RETURN jsonb_build_object('id', v_id, 'estado', 'pendiente', 'orden', v_activas);
END $$;

-- Fotos de un producto para su negocio (todas, con estado y motivo).
CREATE FUNCTION public.negocio_fotos_producto(p_producto_id bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF privado.administra_fotos_producto(p_producto_id) IS NULL THEN RAISE EXCEPTION 'Sin permiso sobre este producto' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'ruta', ruta, 'estado', estado, 'orden', orden, 'origen', origen,
      'fuente', fuente, 'motivo_rechazo', motivo_rechazo, 'creada_en', creada_en, 'revisada_en', revisada_en) ORDER BY estado <> 'retirada' DESC, orden, creada_en)
    FROM public.producto_fotos WHERE producto_id = p_producto_id AND estado <> 'retirada'), '[]'::jsonb);
END $$;

-- Orden y principal (orden 0) de las fotos activas: la lista debe contener exactamente las activas del producto.
CREATE FUNCTION public.negocio_ordenar_fotos_producto(p_producto_id bigint, p_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ref bigint;
BEGIN
  v_ref := privado.administra_fotos_producto(p_producto_id);
  IF v_ref IS NULL OR NOT public.sesion_vigente() THEN RAISE EXCEPTION 'Sin permiso sobre este producto' USING ERRCODE = '42501'; END IF;
  IF p_ids IS NULL OR cardinality(p_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_ids) x)
     OR (SELECT array_agg(id ORDER BY id) FROM public.producto_fotos WHERE producto_id = p_producto_id AND estado IN ('pendiente','aprobada'))
        IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(p_ids) x) THEN
    RAISE EXCEPTION 'La lista debe incluir exactamente las fotos activas del producto' USING ERRCODE = '22023'; END IF;
  UPDATE public.producto_fotos f SET orden = o.n - 1 FROM unnest(p_ids) WITH ORDINALITY o(id, n) WHERE f.id = o.id;
  INSERT INTO public.auditoria_administrativa(actor_id, accion, refaccionaria_id, detalle)
  VALUES (auth.uid(), 'fotos_producto_ordenadas', v_ref, jsonb_build_object('producto', p_producto_id, 'orden', to_jsonb(p_ids)));
END $$;

-- Retirar una foto (el negocio). El archivo se puede borrar después: ya no la usa ninguna foto activa.
CREATE FUNCTION public.negocio_retirar_foto_producto(p_foto_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_foto public.producto_fotos;
BEGIN
  SELECT * INTO v_foto FROM public.producto_fotos WHERE id = p_foto_id FOR UPDATE;
  IF NOT FOUND OR privado.administra_fotos_producto(v_foto.producto_id) IS NULL OR NOT public.sesion_vigente() THEN
    RAISE EXCEPTION 'Sin permiso sobre esta foto' USING ERRCODE = '42501'; END IF;
  IF v_foto.estado = 'retirada' THEN RETURN; END IF;
  UPDATE public.producto_fotos SET estado = 'retirada', retirada_por = auth.uid(), retirada_en = clock_timestamp() WHERE id = p_foto_id;
  INSERT INTO public.auditoria_administrativa(actor_id, accion, refaccionaria_id, detalle)
  VALUES (auth.uid(), 'foto_producto_retirada', v_foto.refaccionaria_id, jsonb_build_object('foto', p_foto_id, 'estado_previo', v_foto.estado));
END $$;

-- Revisión: solo `revisar_catalogo` (o superadmin) y nunca la foto propia.
CREATE FUNCTION public.interno_fotos_pendientes(p_limite int DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT privado.tiene_permiso_interno('revisar_catalogo') OR NOT public.sesion_vigente() THEN
    RAISE EXCEPTION 'Requiere permiso revisar_catalogo' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x->>'creada_en') FROM (
    SELECT jsonb_build_object('id', f.id, 'ruta', f.ruta, 'producto_id', f.producto_id, 'producto', p.nombre, 'sku', p.sku,
      'negocio', r.nombre_comercial, 'origen', f.origen, 'fuente', f.fuente, 'creada_en', f.creada_en) x
      FROM public.producto_fotos f JOIN public.productos p ON p.id = f.producto_id JOIN public.refaccionarias r ON r.id = f.refaccionaria_id
     WHERE f.estado = 'pendiente' ORDER BY f.creada_en LIMIT least(greatest(coalesce(p_limite, 50), 1), 200)) s), '[]'::jsonb);
END $$;

CREATE FUNCTION public.interno_revisar_foto_producto(p_foto_id uuid, p_aprobar boolean, p_motivo text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_foto public.producto_fotos;
BEGIN
  IF NOT privado.tiene_permiso_interno('revisar_catalogo') OR NOT public.sesion_vigente() THEN
    RAISE EXCEPTION 'Requiere permiso revisar_catalogo' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_foto FROM public.producto_fotos WHERE id = p_foto_id FOR UPDATE;
  IF NOT FOUND OR v_foto.estado <> 'pendiente' THEN RAISE EXCEPTION 'La foto no está pendiente' USING ERRCODE = '22023'; END IF;
  IF v_foto.subida_por = auth.uid() THEN RAISE EXCEPTION 'No puedes revisar tu propia foto' USING ERRCODE = '42501'; END IF;
  IF p_aprobar IS NULL OR (NOT p_aprobar AND char_length(btrim(coalesce(p_motivo, ''))) < 3) THEN
    RAISE EXCEPTION 'Indica la decisión y, si rechazas, el motivo' USING ERRCODE = '22023'; END IF;
  UPDATE public.producto_fotos
     SET estado = CASE WHEN p_aprobar THEN 'aprobada' ELSE 'rechazada' END, revisada_por = auth.uid(), revisada_en = clock_timestamp(),
         motivo_rechazo = CASE WHEN p_aprobar THEN NULL ELSE btrim(p_motivo) END
   WHERE id = p_foto_id;
  INSERT INTO public.auditoria_administrativa(actor_id, accion, refaccionaria_id, detalle)
  VALUES (auth.uid(), CASE WHEN p_aprobar THEN 'foto_producto_aprobada' ELSE 'foto_producto_rechazada' END, v_foto.refaccionaria_id,
          jsonb_build_object('foto', p_foto_id, 'producto', v_foto.producto_id, 'motivo', CASE WHEN p_aprobar THEN NULL ELSE btrim(p_motivo) END));
END $$;

REVOKE ALL ON FUNCTION public.negocio_registrar_foto_producto(bigint,text,text,text,boolean), public.negocio_fotos_producto(bigint),
  public.negocio_ordenar_fotos_producto(bigint,uuid[]), public.negocio_retirar_foto_producto(uuid),
  public.interno_fotos_pendientes(int), public.interno_revisar_foto_producto(uuid,boolean,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.negocio_registrar_foto_producto(bigint,text,text,text,boolean), public.negocio_fotos_producto(bigint),
  public.negocio_ordenar_fotos_producto(bigint,uuid[]), public.negocio_retirar_foto_producto(uuid),
  public.interno_fotos_pendientes(int), public.interno_revisar_foto_producto(uuid,boolean,text) TO authenticated;
COMMIT;
