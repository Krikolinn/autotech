-- El fixture general de RLS usa tablas abreviadas. Completa las columnas y
-- restricciones REALES de supabase_schema.sql solo para esta suite.
ALTER TABLE public.productos_costos
  ADD COLUMN precio_compra_mayorista numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN proveedor text DEFAULT 'Mayorista General',
  ADD COLUMN fecha_compra date DEFAULT current_date,
  ADD COLUMN created_at timestamptz DEFAULT now(),
  ADD UNIQUE(producto_id);
ALTER TABLE public.lotes_importacion_excel
  ADD COLUMN nombre_archivo text NOT NULL,
  ADD COLUMN usuario_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN piezas_nuevas integer DEFAULT 0,
  ADD COLUMN piezas_actualizadas integer DEFAULT 0,
  ADD COLUMN inversion_total numeric(12,2) DEFAULT 0,
  ADD COLUMN created_at timestamptz DEFAULT now();
ALTER TABLE public.productos
  ALTER COLUMN precio TYPE numeric(10,2),
  ALTER COLUMN precio_venta_publico TYPE numeric(10,2);
