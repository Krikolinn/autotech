-- ============================================================================
-- AUTOTECH PRO - ESQUEMA COMPLETO DE PRODUCCIÓN (CORREGIDO Y SINCRONIZADO)
-- ============================================================================

-- ── 0. LIMPIEZA TOTAL DE TABLAS Y VISTAS PREVIAS ─────────────────────────────
DROP VIEW IF EXISTS vista_dashboard_refaccionaria CASCADE;
DROP VIEW IF EXISTS vista_productos_marketplace CASCADE;

DROP TABLE IF EXISTS
  pedido_items,
  sub_ordenes_envio,
  pedidos,
  carrito_items,
  carritos,
  productos_vistos,
  historial_busquedas,
  garage_vehiculos,
  direcciones_clientes,
  movimientos_inventario,
  lotes_importacion_excel,
  productos_costos,
  productos,
  categorias,
  refaccionarias,
  conversaciones_agente_ia,
  mensajes_chat,
  profiles
CASCADE;

-- ── 1. EXTENSIONES ───────────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- ── 2. TABLA: CATEGORIAS ─────────────────────────────────────────────────────
CREATE TABLE categorias (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE,
  icono TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE categorias ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lectura pública de categorías" ON categorias FOR SELECT TO anon, authenticated USING (true);

INSERT INTO categorias (id, nombre, icono) VALUES
  (1, 'Frenos', 'fa-compact-disc'),
  (2, 'Suspensión', 'fa-car-burst'),
  (3, 'Motor', 'fa-gears'),
  (4, 'Eléctrico', 'fa-bolt'),
  (5, 'Combustible', 'fa-gas-pump')
ON CONFLICT (id) DO NOTHING;

-- ── 3. TABLA: PROFILES (USUARIOS Y ROLES) ────────────────────────────────────
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT,
  rol TEXT NOT NULL CHECK (rol IN ('cliente', 'empleado', 'admin_refaccionaria', 'superadmin')) DEFAULT 'cliente',
  telefono TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Usuarios ven su propio perfil" ON profiles FOR SELECT TO authenticated USING (auth.uid() = id);
CREATE POLICY "Usuarios actualizan su propio perfil" ON profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
CREATE POLICY "Usuarios insertan su propio perfil" ON profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);

-- ── 4. TABLA: REFACCIONARIAS ─────────────────────────────────────────────────
CREATE TABLE refaccionarias (
  id BIGSERIAL PRIMARY KEY,
  propietario_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  nombre_comercial TEXT NOT NULL,
  razon_social TEXT,
  rfc TEXT UNIQUE,
  direccion_base TEXT NOT NULL,
  latitud DOUBLE PRECISION DEFAULT 25.6714,
  longitud DOUBLE PRECISION DEFAULT -100.3090,
  telefono TEXT,
  email_contacto TEXT,
  activa BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE refaccionarias ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Lectura pública de refaccionarias" ON refaccionarias FOR SELECT TO anon, authenticated USING (activa = TRUE);
CREATE POLICY "Admins crean refaccionarias" ON refaccionarias FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Propietarios editan su refaccionaria" ON refaccionarias FOR UPDATE TO authenticated USING (propietario_id = auth.uid() OR propietario_id IS NULL);

-- ── 5. TABLA: PRODUCTOS (COMPATIBLE CON APP.JS Y ERP EXCEL) ──────────────────
CREATE TABLE productos (
  id BIGSERIAL PRIMARY KEY,
  refaccionaria_id BIGINT REFERENCES refaccionarias(id) ON DELETE CASCADE DEFAULT 1,
  sku TEXT,
  numero_parte TEXT,
  nombre TEXT NOT NULL,
  marca_pieza TEXT DEFAULT 'OEM',
  categoria_id INTEGER NOT NULL DEFAULT 1 REFERENCES categorias(id),
  marca_vehiculo TEXT NOT NULL DEFAULT 'Universal',
  modelo_vehiculo TEXT DEFAULT '',
  anos_compatible TEXT DEFAULT '2015-2025',
  modelo_ano TEXT DEFAULT '2015-2025', -- Tipo TEXT para soportar rangos como '2015-2023'
  precio NUMERIC(10,2) DEFAULT 0,
  precio_venta_publico NUMERIC(10,2) DEFAULT 0,
  stock INTEGER DEFAULT 0 CHECK (stock >= 0),
  stock_actual INTEGER DEFAULT 0 CHECK (stock_actual >= 0),
  stock_minimo INTEGER DEFAULT 5,
  imagen_url TEXT,
  descripcion TEXT,
  activo BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(sku, refaccionaria_id)
);

-- Trigger para mantener sincronizadas las columnas de app.js y del nuevo ERP
CREATE OR REPLACE FUNCTION sync_productos_columns()
RETURNS TRIGGER AS $$
BEGIN
  -- Sincronizar sku y numero_parte
  IF NEW.sku IS NULL AND NEW.numero_parte IS NOT NULL THEN
    NEW.sku := NEW.numero_parte;
  ELSIF NEW.numero_parte IS NULL AND NEW.sku IS NOT NULL THEN
    NEW.numero_parte := NEW.sku;
  ELSIF NEW.sku IS NULL AND NEW.numero_parte IS NULL THEN
    NEW.sku := 'SKU-' || floor(random() * 1000000)::text;
    NEW.numero_parte := NEW.sku;
  END IF;

  -- Sincronizar precio y precio_venta_publico
  IF (NEW.precio IS NULL OR NEW.precio = 0) AND NEW.precio_venta_publico > 0 THEN
    NEW.precio := NEW.precio_venta_publico;
  ELSIF (NEW.precio_venta_publico IS NULL OR NEW.precio_venta_publico = 0) AND NEW.precio > 0 THEN
    NEW.precio_venta_publico := NEW.precio;
  END IF;

  -- Sincronizar stock y stock_actual
  IF (NEW.stock IS NULL OR NEW.stock = 0) AND NEW.stock_actual > 0 THEN
    NEW.stock := NEW.stock_actual;
  ELSIF (NEW.stock_actual IS NULL OR NEW.stock_actual = 0) AND NEW.stock > 0 THEN
    NEW.stock_actual := NEW.stock;
  END IF;

  -- Sincronizar modelo_ano y anos_compatible
  IF NEW.modelo_ano IS NULL AND NEW.anos_compatible IS NOT NULL THEN
    NEW.modelo_ano := NEW.anos_compatible;
  ELSIF NEW.anos_compatible IS NULL AND NEW.modelo_ano IS NOT NULL THEN
    NEW.anos_compatible := NEW.modelo_ano;
  END IF;

  IF NEW.refaccionaria_id IS NULL THEN
    NEW.refaccionaria_id := 1;
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sync_productos
BEFORE INSERT OR UPDATE ON productos
FOR EACH ROW EXECUTE FUNCTION sync_productos_columns();

CREATE INDEX idx_productos_categoria ON productos(categoria_id);
CREATE INDEX idx_productos_marca_vehiculo ON productos(marca_vehiculo);
CREATE INDEX idx_productos_sku ON productos(sku);
CREATE INDEX idx_productos_nombre_trgm ON productos USING gin(nombre gin_trgm_ops);

ALTER TABLE productos ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Lectura pública de productos activos" ON productos FOR SELECT TO anon, authenticated USING (activo = TRUE);
CREATE POLICY "Insertar productos autenticado" ON productos FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Actualizar productos autenticado" ON productos FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Eliminar productos autenticado" ON productos FOR DELETE TO authenticated USING (true);

-- ── 6. TABLA: PRODUCTOS_COSTOS (PRIVADA PARA REFACCIONARIAS) ─────────────────
CREATE TABLE productos_costos (
  producto_id BIGINT PRIMARY KEY REFERENCES productos(id) ON DELETE CASCADE,
  precio_compra_mayorista NUMERIC(10,2) NOT NULL DEFAULT 0,
  proveedor TEXT DEFAULT 'Mayorista General',
  fecha_compra DATE DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE productos_costos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Ver costos autenticado" ON productos_costos FOR SELECT TO authenticated USING (true);
CREATE POLICY "Gestionar costos autenticado" ON productos_costos FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ── 7. TABLA: LOTES_IMPORTACION_EXCEL ────────────────────────────────────────
CREATE TABLE lotes_importacion_excel (
  id BIGSERIAL PRIMARY KEY,
  refaccionaria_id BIGINT REFERENCES refaccionarias(id) ON DELETE CASCADE DEFAULT 1,
  nombre_archivo TEXT NOT NULL,
  usuario_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  piezas_nuevas INTEGER DEFAULT 0,
  piezas_actualizadas INTEGER DEFAULT 0,
  inversion_total NUMERIC(12,2) DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE lotes_importacion_excel ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Gestionar lotes excel" ON lotes_importacion_excel FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ── 8. TABLA: MOVIMIENTOS_INVENTARIO ─────────────────────────────────────────
CREATE TABLE movimientos_inventario (
  id BIGSERIAL PRIMARY KEY,
  producto_id BIGINT REFERENCES productos(id) ON DELETE CASCADE,
  tipo_movimiento TEXT NOT NULL CHECK (tipo_movimiento IN ('entrada_compra', 'entrada_ajuste', 'salida_venta', 'salida_ajuste')),
  cantidad INTEGER NOT NULL,
  precio_unitario NUMERIC(10,2),
  lote_id BIGINT REFERENCES lotes_importacion_excel(id) ON DELETE SET NULL,
  pedido_id BIGINT,
  usuario_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notas TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE movimientos_inventario ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Gestionar movimientos inventario" ON movimientos_inventario FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ── 9. TABLA: DIRECCIONES_CLIENTES ───────────────────────────────────────────
CREATE TABLE direcciones_clientes (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  direccion_completa TEXT NOT NULL,
  latitud DOUBLE PRECISION,
  longitud DOUBLE PRECISION,
  codigo_postal TEXT,
  notas TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE direcciones_clientes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios gestionan sus direcciones" ON direcciones_clientes FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- ── 10. TABLA: GARAGE_VEHICULOS ──────────────────────────────────────────────
CREATE TABLE garage_vehiculos (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  apodo TEXT,
  marca TEXT NOT NULL,
  modelo TEXT NOT NULL,
  ano TEXT NOT NULL,
  placas TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE garage_vehiculos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios gestionan su garage" ON garage_vehiculos FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- ── 11. TABLA: HISTORIAL_BUSQUEDAS Y PRODUCTOS_VISTOS ────────────────────────
CREATE TABLE historial_busquedas (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  termino_busqueda TEXT NOT NULL,
  filtros_aplicados JSONB,
  resultados_encontrados INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE historial_busquedas ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios gestionan su historial" ON historial_busquedas FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE TABLE productos_vistos (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  producto_id BIGINT REFERENCES productos(id) ON DELETE CASCADE,
  visto_en TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, producto_id)
);

ALTER TABLE productos_vistos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios gestionan productos vistos" ON productos_vistos FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- ── 12. TABLAS: CARRITOS Y CARRITO_ITEMS ─────────────────────────────────────
CREATE TABLE carritos (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE carritos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios gestionan su carrito" ON carritos FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE TABLE carrito_items (
  id BIGSERIAL PRIMARY KEY,
  carrito_id BIGINT REFERENCES carritos(id) ON DELETE CASCADE,
  producto_id BIGINT REFERENCES productos(id) ON DELETE CASCADE,
  cantidad INTEGER NOT NULL CHECK (cantidad > 0),
  destino_tipo TEXT CHECK (destino_tipo IN ('gps', 'direccion_guardada', 'recoger_tienda')) DEFAULT 'envio_directo',
  destino_direccion_id BIGINT REFERENCES direcciones_clientes(id) ON DELETE SET NULL,
  destino_gps_lat DOUBLE PRECISION,
  destino_gps_lng DOUBLE PRECISION,
  modalidad_entrega TEXT CHECK (modalidad_entrega IN ('auxilio_vial_express', 'envio_directo', 'recoger_tienda')) DEFAULT 'envio_directo',
  regla_precio_max NUMERIC(10,2),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(carrito_id, producto_id)
);

ALTER TABLE carrito_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios gestionan items de su carrito" ON carrito_items FOR ALL TO authenticated USING (
  EXISTS (SELECT 1 FROM carritos c WHERE c.id = carrito_items.carrito_id AND c.user_id = auth.uid())
);

-- ── 13. TABLAS: PEDIDOS, SUB_ORDENES_ENVIO Y PEDIDO_ITEMS ────────────────────
CREATE TABLE pedidos (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  total NUMERIC(12,2) NOT NULL DEFAULT 0,
  subtotal_productos NUMERIC(12,2) DEFAULT 0,
  subtotal_envios NUMERIC(12,2) DEFAULT 0,
  impuestos NUMERIC(12,2) DEFAULT 0,
  estado TEXT NOT NULL DEFAULT 'Pendiente',
  metodo_pago TEXT DEFAULT 'Tarjeta',
  stripe_payment_intent_id TEXT UNIQUE,
  items JSONB,
  metodo_entrega TEXT,
  direccion TEXT,
  notas_cliente TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE pedidos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios ven y crean sus pedidos" ON pedidos FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE TABLE sub_ordenes_envio (
  id BIGSERIAL PRIMARY KEY,
  pedido_id BIGINT REFERENCES pedidos(id) ON DELETE CASCADE,
  destino_tipo TEXT NOT NULL DEFAULT 'direccion_guardada',
  destino_direccion_id BIGINT REFERENCES direcciones_clientes(id) ON DELETE SET NULL,
  destino_gps_lat DOUBLE PRECISION,
  destino_gps_lng DOUBLE PRECISION,
  destino_texto TEXT,
  modalidad_entrega TEXT NOT NULL DEFAULT 'envio_directo',
  costo_envio NUMERIC(10,2) NOT NULL DEFAULT 0,
  distancia_km NUMERIC(6,2),
  estado TEXT NOT NULL DEFAULT 'Pendiente',
  tracking_url TEXT,
  repartidor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE sub_ordenes_envio ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios ven sus sub_ordenes" ON sub_ordenes_envio FOR ALL TO authenticated USING (
  EXISTS (SELECT 1 FROM pedidos p WHERE p.id = sub_ordenes_envio.pedido_id AND p.user_id = auth.uid())
);

CREATE TABLE pedido_items (
  id BIGSERIAL PRIMARY KEY,
  pedido_id BIGINT REFERENCES pedidos(id) ON DELETE CASCADE,
  sub_orden_id BIGINT REFERENCES sub_ordenes_envio(id) ON DELETE SET NULL,
  producto_id BIGINT REFERENCES productos(id) ON DELETE SET NULL,
  nombre_producto TEXT NOT NULL,
  sku TEXT,
  cantidad INTEGER NOT NULL,
  precio_unitario NUMERIC(10,2) NOT NULL,
  subtotal NUMERIC(10,2) NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE pedido_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios ven sus pedido_items" ON pedido_items FOR ALL TO authenticated USING (
  EXISTS (SELECT 1 FROM pedidos p WHERE p.id = pedido_items.pedido_id AND p.user_id = auth.uid())
);

-- ── 14. TABLAS: CONVERSACIONES_AGENTE_IA Y MENSAJES_CHAT ─────────────────────
CREATE TABLE conversaciones_agente_ia (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  comando_usuario TEXT NOT NULL,
  respuesta_agente TEXT,
  cotizacion_generada JSONB,
  pedido_temporal_id TEXT,
  estado_autorizacion TEXT DEFAULT 'pendiente',
  pedido_id BIGINT REFERENCES pedidos(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE conversaciones_agente_ia ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Usuarios gestionan conversaciones IA" ON conversaciones_agente_ia FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE TABLE mensajes_chat (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  remitente TEXT NOT NULL,
  mensaje TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE mensajes_chat ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Acceso a mensajes_chat" ON mensajes_chat FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- ── 15. FUNCIONES Y VISTAS DE NEGOCIO ────────────────────────────────────────
CREATE OR REPLACE FUNCTION reducir_stock_producto(p_producto_id BIGINT, p_cantidad INTEGER)
RETURNS BOOLEAN AS $$
DECLARE
  v_stock INTEGER;
BEGIN
  SELECT stock_actual INTO v_stock FROM productos WHERE id = p_producto_id FOR UPDATE;
  IF v_stock >= p_cantidad THEN
    UPDATE productos
    SET stock_actual = stock_actual - p_cantidad,
        stock = stock - p_cantidad
    WHERE id = p_producto_id;
    RETURN TRUE;
  ELSE
    RETURN FALSE;
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE VIEW vista_productos_marketplace AS
SELECT
  p.id,
  p.sku,
  p.numero_parte,
  p.nombre,
  p.marca_pieza,
  p.categoria_id,
  p.marca_vehiculo,
  p.modelo_vehiculo,
  p.anos_compatible,
  p.modelo_ano,
  p.precio,
  p.precio_venta_publico,
  p.stock,
  p.stock_actual,
  p.imagen_url,
  p.descripcion,
  r.nombre_comercial AS refaccionaria,
  r.latitud AS refaccionaria_lat,
  r.longitud AS refaccionaria_lng
FROM productos p
LEFT JOIN refaccionarias r ON p.refaccionaria_id = r.id
WHERE p.activo = TRUE;

CREATE OR REPLACE VIEW vista_dashboard_refaccionaria AS
SELECT
  r.id AS refaccionaria_id,
  r.nombre_comercial,
  COUNT(p.id) AS total_piezas,
  COALESCE(SUM(p.stock_actual), 0) AS stock_total_unidades,
  COALESCE(SUM(pc.precio_compra_mayorista * p.stock_actual), 0) AS inversion_acumulada,
  COALESCE(SUM(p.precio_venta_publico * p.stock_actual), 0) AS valor_comercial,
  COALESCE(SUM((p.precio_venta_publico - COALESCE(pc.precio_compra_mayorista, 0)) * p.stock_actual), 0) AS margen_utilidad_bruta,
  COUNT(CASE WHEN p.stock_actual <= p.stock_minimo THEN 1 END) AS piezas_stock_bajo
FROM refaccionarias r
LEFT JOIN productos p ON r.id = p.refaccionaria_id AND p.activo = TRUE
LEFT JOIN productos_costos pc ON p.id = pc.producto_id
WHERE r.activa = TRUE
GROUP BY r.id, r.nombre_comercial;

-- ── 16. DATOS SEMILLA (1 REFACCIONARIA + 10 PRODUCTOS + COSTOS MAYORISTAS) ───
INSERT INTO refaccionarias (id, nombre_comercial, razon_social, rfc, direccion_base, latitud, longitud, telefono, activa)
VALUES (1, 'AutoTech Central Monterrey', 'AutoTech Autopartes S.A. de C.V.', 'AUT260101XYZ', 'Av. Juárez 1050, Centro, Nuevo León', 25.6714, -100.3090, '8112345678', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO productos (
  id, refaccionaria_id, sku, numero_parte, nombre, marca_pieza, categoria_id,
  marca_vehiculo, modelo_vehiculo, anos_compatible, modelo_ano,
  precio, precio_venta_publico, stock, stock_actual, imagen_url, descripcion
) VALUES
  (1, 1, 'BAL-001-CER', 'BAL-001-CER', 'Balatas Delanteras Cerámicas', 'Wagner', 1, 'Nissan Versa', 'Versa', '2015-2023', '2015-2023', 720.00, 720.00, 25, 25, 'https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?w=600', 'Balatas cerámicas de alto rendimiento y bajo ruido para Nissan Versa'),
  (2, 1, 'BAL-002-BRE', 'BAL-002-BRE', 'Balatas Delanteras Brembo Premium', 'Brembo', 1, 'Nissan Versa', 'Versa', '2018-2024', '2018-2024', 950.00, 950.00, 12, 12, 'https://images.unsplash.com/photo-1558981806-ec527fa84c39?w=600', 'Frenado de alto desempeño para exigencia severa'),
  (3, 1, 'BUJ-NGK-7092', 'BUJ-NGK-7092', 'Kit 4 Bujías NGK Platino G-Power', 'NGK', 3, 'Nissan Versa', 'Versa', '2015-2023', '2015-2023', 450.00, 450.00, 40, 40, 'https://images.unsplash.com/photo-1619642751034-765dfdf7c58e?w=600', 'Bujías de platino para encendido óptimo y ahorro de combustible'),
  (4, 1, 'RAD-DEN-104', 'RAD-DEN-104', 'Radiador de Aluminio de Alto Flujo', 'Denso', 3, 'Nissan Versa', 'Versa', '2016-2023', '2016-2023', 2450.00, 2450.00, 8, 8, 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=600', 'Radiador completo de aluminio listo para instalar'),
  (5, 1, 'AMO-KYB-201', 'AMO-KYB-201', 'Par de Amortiguadores Delanteros Gas', 'KYB', 2, 'Volkswagen Jetta', 'Jetta', '2019-2024', '2019-2024', 2100.00, 2100.00, 14, 14, 'https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?w=600', 'Amortiguadores presurizados con gas nitrógeno KYB Excel-G'),
  (6, 1, 'BAT-LTH-500', 'BAT-LTH-500', 'Batería Automotriz LTH L-47-600', 'LTH', 4, 'Chevrolet Aveo', 'Aveo', '2018-2024', '2018-2024', 2350.00, 2350.00, 18, 18, 'https://images.unsplash.com/photo-1620714223084-8fcacc6dfd8d?w=600', 'Batería de 600 CCA ideal para auxilio vial inmediato'),
  (7, 1, 'ALT-BOS-302', 'ALT-BOS-302', 'Alternador 120 Amp Original', 'Bosch', 4, 'Ford F-150', 'F-150', '2017-2022', '2017-2022', 3890.00, 3890.00, 5, 5, 'https://images.unsplash.com/photo-1580273916550-e323be2ae537?w=600', 'Alternador reforzado con regulador electrónico integrado'),
  (8, 1, 'BOM-BOS-401', 'BOM-BOS-401', 'Bomba de Gasolina Eléctrica Completa', 'Bosch', 5, 'Chevrolet Aveo', 'Aveo', '2016-2023', '2016-2023', 1480.00, 1480.00, 10, 10, 'https://images.unsplash.com/photo-1517524008697-84bbe3c3fd98?w=600', 'Módulo completo con flotador y filtro de alta presión'),
  (9, 1, 'INY-DEL-405', 'INY-DEL-405', 'Inyector de Combustible Multipunto', 'Delphi', 5, 'Toyota Corolla', 'Corolla', '2018-2024', '2018-2024', 890.00, 890.00, 20, 20, 'https://images.unsplash.com/photo-1530046339160-ce3e530c7d2f?w=600', 'Pulverización precisa con estándares de equipo original'),
  (10, 1, 'DIS-BRE-010', 'DIS-BRE-010', 'Disco de Freno Ventilado Delantero', 'Brembo', 1, 'Toyota Corolla', 'Corolla', '2018-2024', '2018-2024', 1250.00, 1250.00, 16, 16, 'https://images.unsplash.com/photo-1600706432502-77a0e2e32796?w=600', 'Disco ventilado con recubrimiento UV anticorrosión');

-- Ajustar la secuencia del ID de productos para futuras inserciones manuales o por Excel
SELECT setval(pg_get_serial_sequence('productos', 'id'), (SELECT MAX(id) FROM productos));

-- Insertar los costos mayoristas de prueba (para el dashboard financiero)
INSERT INTO productos_costos (producto_id, precio_compra_mayorista, proveedor) VALUES
  (1, 410.00, 'Mayorista Frenos MX'),
  (2, 580.00, 'Brembo Distribuidor Oficial'),
  (3, 240.00, 'NGK Spark Plugs México'),
  (4, 1450.00, 'Denso Thermal Systems'),
  (5, 1250.00, 'KYB Americas'),
  (6, 1420.00, 'Clarios LTH Mayorista'),
  (7, 2400.00, 'Bosch Automotive'),
  (8, 860.00, 'Bosch Automotive'),
  (9, 490.00, 'Delphi Technologies'),
  (10, 730.00, 'Brembo Distribuidor Oficial')
ON CONFLICT (producto_id) DO NOTHING;