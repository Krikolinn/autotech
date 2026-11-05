-- Esquema de la base en vivo (uiizllxjrsstefjesmny) ANTES de las migraciones de supabase/migrations/,
-- con las columnas, CHECK, FK, trigger y políticas leídos de information_schema / pg_policies el
-- 2026-11-03. Solo se usa en tests/checkout-servidor.test.mjs para aplicar encima las migraciones reales.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text UNIQUE,
  full_name text,
  rol text CHECK (rol = ANY (ARRAY['cliente', 'empleado', 'admin_refaccionaria', 'superadmin'])),
  telefono text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE public.categorias (id serial PRIMARY KEY, nombre text);

CREATE TABLE public.refaccionarias (
  id bigserial PRIMARY KEY,
  propietario_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  nombre_comercial text NOT NULL,
  razon_social text,
  rfc text UNIQUE,
  direccion_base text NOT NULL,
  latitud double precision DEFAULT 25.6714,
  longitud double precision DEFAULT -100.3090,
  telefono text,
  email_contacto text,
  activa boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  horario_atencion text,
  abierto_24h boolean DEFAULT false,
  calificacion_promedio numeric DEFAULT 4.80,
  total_resenas integer DEFAULT 12,
  resenas_base_total integer NOT NULL DEFAULT 0,
  resenas_base_suma numeric NOT NULL DEFAULT 0
);

CREATE TABLE public.productos (
  id bigserial PRIMARY KEY,
  refaccionaria_id bigint DEFAULT 1 REFERENCES public.refaccionarias(id) ON DELETE CASCADE,
  sku text,
  numero_parte text,
  nombre text NOT NULL,
  marca_pieza text DEFAULT 'OEM',
  categoria_id integer NOT NULL DEFAULT 1 REFERENCES public.categorias(id),
  marca_vehiculo text NOT NULL DEFAULT 'Universal',
  modelo_vehiculo text DEFAULT '',
  anos_compatible text DEFAULT '2015-2025',
  modelo_ano text DEFAULT '2015-2025',
  precio numeric DEFAULT 0,
  precio_venta_publico numeric DEFAULT 0,
  stock integer DEFAULT 0 CHECK (stock >= 0),
  stock_actual integer DEFAULT 0 CHECK (stock_actual >= 0),
  stock_minimo integer DEFAULT 5,
  imagen_url text,
  descripcion text,
  activo boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE (sku, refaccionaria_id)
);

-- Trigger de sincronización de columnas gemelas (copia literal de la base en vivo).
CREATE OR REPLACE FUNCTION public.sync_productos_columns()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.sku IS NULL AND NEW.numero_parte IS NOT NULL THEN
    NEW.sku := NEW.numero_parte;
  ELSIF NEW.numero_parte IS NULL AND NEW.sku IS NOT NULL THEN
    NEW.numero_parte := NEW.sku;
  ELSIF NEW.sku IS NULL AND NEW.numero_parte IS NULL THEN
    NEW.sku := 'SKU-' || floor(random() * 1000000)::text;
    NEW.numero_parte := NEW.sku;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF (NEW.precio IS NULL OR NEW.precio = 0) AND NEW.precio_venta_publico > 0 THEN
      NEW.precio := NEW.precio_venta_publico;
    ELSIF (NEW.precio_venta_publico IS NULL OR NEW.precio_venta_publico = 0) AND NEW.precio > 0 THEN
      NEW.precio_venta_publico := NEW.precio;
    END IF;
    IF (NEW.stock IS NULL OR NEW.stock = 0) AND NEW.stock_actual > 0 THEN
      NEW.stock := NEW.stock_actual;
    ELSIF (NEW.stock_actual IS NULL OR NEW.stock_actual = 0) AND NEW.stock > 0 THEN
      NEW.stock_actual := NEW.stock;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.stock IS DISTINCT FROM OLD.stock AND NEW.stock_actual IS NOT DISTINCT FROM OLD.stock_actual THEN
      NEW.stock_actual := NEW.stock;
    ELSIF NEW.stock_actual IS DISTINCT FROM OLD.stock_actual AND NEW.stock IS NOT DISTINCT FROM OLD.stock THEN
      NEW.stock := NEW.stock_actual;
    END IF;
    IF NEW.precio IS DISTINCT FROM OLD.precio AND NEW.precio_venta_publico IS NOT DISTINCT FROM OLD.precio_venta_publico THEN
      NEW.precio_venta_publico := NEW.precio;
    ELSIF NEW.precio_venta_publico IS DISTINCT FROM OLD.precio_venta_publico AND NEW.precio IS NOT DISTINCT FROM OLD.precio THEN
      NEW.precio := NEW.precio_venta_publico;
    END IF;
  END IF;
  IF NEW.refaccionaria_id IS NULL THEN NEW.refaccionaria_id := 1; END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$function$;
CREATE TRIGGER trg_sync_productos BEFORE INSERT OR UPDATE ON public.productos
  FOR EACH ROW EXECUTE FUNCTION public.sync_productos_columns();

CREATE TABLE public.productos_costos (id bigserial PRIMARY KEY, producto_id bigint REFERENCES public.productos(id), costo numeric);
CREATE TABLE public.lotes_importacion_excel (id bigserial PRIMARY KEY, nombre text);

CREATE TABLE public.movimientos_inventario (
  id bigserial PRIMARY KEY,
  producto_id bigint REFERENCES public.productos(id) ON DELETE CASCADE,
  tipo_movimiento text NOT NULL CHECK (tipo_movimiento = ANY (ARRAY['entrada_compra', 'entrada_ajuste', 'salida_venta', 'salida_ajuste'])),
  cantidad integer NOT NULL,
  precio_unitario numeric,
  lote_id bigint REFERENCES public.lotes_importacion_excel(id) ON DELETE SET NULL,
  pedido_id bigint,
  usuario_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  notas text,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE public.establecimientos_servicio (
  id bigserial PRIMARY KEY,
  propietario_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  tipo text NOT NULL CHECK (tipo = ANY (ARRAY['taller_mecanico', 'vulcanizadora', 'grua', 'electrico_automotriz'])),
  nombre text NOT NULL,
  especialidades text NOT NULL DEFAULT '',
  direccion text NOT NULL DEFAULT '',
  latitud double precision NOT NULL,
  longitud double precision NOT NULL,
  telefono text NOT NULL DEFAULT '',
  horario_atencion text NOT NULL DEFAULT 'Lun-Sáb 8:30 AM - 7:30 PM',
  abierto_24h boolean DEFAULT false,
  servicio_a_domicilio_auxilio boolean DEFAULT false,
  recibe_piezas_autotech boolean DEFAULT true,
  tarifa_base_servicio numeric DEFAULT 200.00,
  costo_por_km numeric DEFAULT 0.00,
  calificacion_promedio numeric DEFAULT 5.00,
  total_resenas integer DEFAULT 1,
  activo boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  resenas_base_total integer NOT NULL DEFAULT 0,
  resenas_base_suma numeric NOT NULL DEFAULT 0,
  verificado boolean NOT NULL DEFAULT false
);

CREATE TABLE public.direcciones_clientes (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  alias text NOT NULL,
  direccion_completa text NOT NULL,
  latitud double precision,
  longitud double precision,
  codigo_postal text,
  notas text,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE public.pedidos (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  total numeric NOT NULL DEFAULT 0,
  subtotal_productos numeric DEFAULT 0,
  subtotal_envios numeric DEFAULT 0,
  impuestos numeric DEFAULT 0,
  estado text NOT NULL DEFAULT 'Pendiente',
  metodo_pago text DEFAULT 'Tarjeta',
  stripe_payment_intent_id text UNIQUE,
  items jsonb,
  metodo_entrega text,
  direccion text,
  notas_cliente text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  subtotal_servicios numeric NOT NULL DEFAULT 0
);

CREATE TABLE public.sub_ordenes_envio (
  id bigserial PRIMARY KEY,
  pedido_id bigint REFERENCES public.pedidos(id) ON DELETE CASCADE,
  destino_tipo text NOT NULL DEFAULT 'direccion_guardada',
  destino_direccion_id bigint REFERENCES public.direcciones_clientes(id) ON DELETE SET NULL,
  destino_gps_lat double precision,
  destino_gps_lng double precision,
  destino_texto text,
  modalidad_entrega text NOT NULL DEFAULT 'envio_directo',
  costo_envio numeric NOT NULL DEFAULT 0,
  distancia_km numeric,
  estado text NOT NULL DEFAULT 'Pendiente',
  tracking_url text,
  repartidor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  tipo_suborden text NOT NULL DEFAULT 'refacciones' CONSTRAINT sub_ordenes_tipo_chk CHECK (tipo_suborden = ANY (ARRAY['refacciones', 'servicio'])),
  refaccionaria_id bigint REFERENCES public.refaccionarias(id) ON DELETE SET NULL,
  establecimiento_id bigint REFERENCES public.establecimientos_servicio(id) ON DELETE SET NULL,
  origen_lat double precision,
  origen_lng double precision
);

CREATE TABLE public.pedido_items (
  id bigserial PRIMARY KEY,
  pedido_id bigint REFERENCES public.pedidos(id) ON DELETE CASCADE,
  sub_orden_id bigint REFERENCES public.sub_ordenes_envio(id) ON DELETE SET NULL,
  producto_id bigint REFERENCES public.productos(id) ON DELETE SET NULL,
  nombre_producto text NOT NULL,
  sku text,
  cantidad integer NOT NULL,
  precio_unitario numeric NOT NULL,
  subtotal numeric NOT NULL,
  created_at timestamptz DEFAULT now(),
  tipo_item text NOT NULL DEFAULT 'refaccion' CONSTRAINT pedido_items_tipo_chk CHECK (tipo_item = ANY (ARRAY['refaccion', 'servicio_grua', 'servicio_diagnostico_movil', 'servicio_vulcanizadora_movil'])),
  establecimiento_id bigint REFERENCES public.establecimientos_servicio(id) ON DELETE SET NULL
);

CREATE TABLE public.carritos (id bigserial PRIMARY KEY, user_id uuid);
CREATE TABLE public.carrito_items (id bigserial PRIMARY KEY, carrito_id bigint REFERENCES public.carritos(id), producto_id bigint);
CREATE TABLE public.mensajes_chat (id bigserial PRIMARY KEY, user_id uuid, remitente text, mensaje text, created_at timestamptz DEFAULT now());
CREATE TABLE public.resenas_ecosistema (id bigserial PRIMARY KEY, user_id uuid, estrellas int, establecimiento_id bigint, refaccionaria_id bigint);

CREATE OR REPLACE FUNCTION public.reducir_stock_producto(p_producto_id bigint, p_cantidad integer)
RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN RETURN false; END; $$;
CREATE OR REPLACE FUNCTION public.trg_resenas_recalcular() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN RETURN NEW; END; $$;

CREATE VIEW public.vista_productos_marketplace AS SELECT id, nombre FROM public.productos;
CREATE VIEW public.vista_dashboard_refaccionaria AS SELECT refaccionaria_id, count(*) AS productos FROM public.productos GROUP BY 1;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['profiles', 'categorias', 'refaccionarias', 'productos', 'productos_costos', 'lotes_importacion_excel',
    'movimientos_inventario', 'establecimientos_servicio', 'direcciones_clientes', 'pedidos', 'sub_ordenes_envio',
    'pedido_items', 'carritos', 'carrito_items', 'mensajes_chat', 'resenas_ecosistema'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- Políticas tal como estaban en vivo antes del endurecimiento.
CREATE POLICY "Usuarios insertan su propio perfil" ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);
CREATE POLICY "Usuarios ven su propio perfil" ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);
CREATE POLICY "Usuarios actualizan su propio perfil" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
CREATE POLICY "Lectura pública de categorías" ON public.categorias FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Lectura pública de productos activos" ON public.productos FOR SELECT TO anon, authenticated USING (activo = true);
CREATE POLICY "Insertar productos autenticado" ON public.productos FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Actualizar productos autenticado" ON public.productos FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Eliminar productos autenticado" ON public.productos FOR DELETE TO authenticated USING (true);
CREATE POLICY "Ver costos autenticado" ON public.productos_costos FOR SELECT TO authenticated USING (true);
CREATE POLICY "Gestionar costos autenticado" ON public.productos_costos FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Gestionar lotes excel" ON public.lotes_importacion_excel FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Gestionar movimientos inventario" ON public.movimientos_inventario FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Lectura pública de refaccionarias" ON public.refaccionarias FOR SELECT TO anon, authenticated USING (activa = true);
CREATE POLICY "Admins crean refaccionarias" ON public.refaccionarias FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Propietarios editan su refaccionaria" ON public.refaccionarias FOR UPDATE TO authenticated USING (propietario_id = auth.uid() OR propietario_id IS NULL);
CREATE POLICY "Lectura pública de servicios" ON public.establecimientos_servicio FOR SELECT TO anon, authenticated USING (activo = true);
CREATE POLICY "fase4_establecimientos_lectura" ON public.establecimientos_servicio FOR SELECT TO anon, authenticated USING ((activo = true AND verificado = true) OR propietario_id = auth.uid());
CREATE POLICY "Alta de servicios autenticado" ON public.establecimientos_servicio FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Edición de servicios autenticado" ON public.establecimientos_servicio FOR UPDATE TO authenticated USING (true);
CREATE POLICY "Usuarios gestionan sus direcciones" ON public.direcciones_clientes FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Usuarios ven y crean sus pedidos" ON public.pedidos FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Usuarios ven sus sub_ordenes" ON public.sub_ordenes_envio FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.pedidos p WHERE p.id = sub_ordenes_envio.pedido_id AND p.user_id = auth.uid()));
CREATE POLICY "Usuarios ven sus pedido_items" ON public.pedido_items FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.pedidos p WHERE p.id = pedido_items.pedido_id AND p.user_id = auth.uid()));
CREATE POLICY "Usuarios gestionan su carrito" ON public.carritos FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Usuarios gestionan items de su carrito" ON public.carrito_items FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.carritos c WHERE c.id = carrito_items.carrito_id AND c.user_id = auth.uid()));
CREATE POLICY "Acceso a mensajes_chat" ON public.mensajes_chat FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Lectura pública de reseñas" ON public.resenas_ecosistema FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Crear reseñas autenticado" ON public.resenas_ecosistema FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "fase4_resenas_lectura_publica" ON public.resenas_ecosistema FOR SELECT TO anon, authenticated USING (true);

-- Objetos mínimos que ya existen en vivo y requiere 20261103_rls_rendimiento.sql.
-- Sin ellos esa migración aborta antes de poder probar NEG-1 / NEG-2.
CREATE TABLE public.conversaciones_agente_ia (id bigserial PRIMARY KEY, user_id uuid);
CREATE TABLE public.garage_vehiculos (id bigserial PRIMARY KEY, user_id uuid);
CREATE TABLE public.historial_busquedas (id bigserial PRIMARY KEY, user_id uuid);
CREATE TABLE public.productos_vistos (id bigserial PRIMARY KEY, user_id uuid);
ALTER TABLE public.conversaciones_agente_ia ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.garage_vehiculos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historial_busquedas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.productos_vistos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios gestionan conversaciones IA" ON public.conversaciones_agente_ia
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Usuarios gestionan su garage" ON public.garage_vehiculos
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Usuarios gestionan su historial" ON public.historial_busquedas
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Usuarios gestionan productos vistos" ON public.productos_vistos
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "fase4_establecimientos_insert_propietario" ON public.establecimientos_servicio
  FOR INSERT TO authenticated WITH CHECK (propietario_id = auth.uid() AND verificado = false
    AND COALESCE(total_resenas, 0) = 0 AND COALESCE(calificacion_promedio, 0) = 0
    AND resenas_base_total = 0 AND resenas_base_suma = 0);
CREATE POLICY "fase4_resenas_insert_autenticado" ON public.resenas_ecosistema
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND estrellas BETWEEN 1 AND 5);
