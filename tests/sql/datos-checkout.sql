-- Datos mínimos para las pruebas de checkout (se ejecutan como superusuario, sin RLS).
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'cliente-a@prueba.test'),
  ('00000000-0000-0000-0000-00000000000b', 'cliente-b@prueba.test');
INSERT INTO public.categorias (id, nombre) VALUES (1, 'Frenos');
INSERT INTO public.refaccionarias (id, nombre_comercial, direccion_base, latitud, longitud, activa) VALUES
  (1, 'Sucursal Centro', 'Centro', 25.6714, -100.309, true),
  (2, 'Sucursal Norte', 'Norte', 25.7485, -100.3015, true),
  (3, 'Sucursal Cerrada', 'Cerrada', 25.654, -100.185, false);
INSERT INTO public.productos (id, refaccionaria_id, sku, nombre, precio_venta_publico, stock_actual, activo) VALUES
  (1, 1, 'BAL-001', 'Balatas', 450, 5, true),
  (2, 2, 'AMO-002', 'Amortiguador', 950, 2, true),
  (3, 1, 'INA-003', 'Inactivo', 100, 10, false),
  (4, 3, 'CER-004', 'De sucursal cerrada', 100, 10, true),
  (5, 1, 'SINP-005', 'Sin precio', 0, 10, true);
INSERT INTO public.direcciones_clientes (id, user_id, alias, direccion_completa, latitud, longitud) VALUES
  (1, '00000000-0000-0000-0000-00000000000a', 'Casa A', 'Calle A', 25.6866, -100.3161),
  (2, '00000000-0000-0000-0000-00000000000b', 'Casa B', 'Calle B', 25.70, -100.30),
  (3, '00000000-0000-0000-0000-00000000000a', 'Sin coordenadas', 'Calle sin GPS', NULL, NULL);
INSERT INTO public.establecimientos_servicio (id, tipo, nombre, latitud, longitud, servicio_a_domicilio_auxilio, recibe_piezas_autotech,
                                              tarifa_base_servicio, costo_por_km, activo, verificado) VALUES
  (1, 'taller_mecanico', 'Taller Verificado', 25.68, -100.32, true, true, 200, 12, true, true),
  (2, 'taller_mecanico', 'Taller Sin Verificar', 25.68, -100.32, true, true, 200, 12, true, false),
  (4, 'vulcanizadora', 'Vulcanizadora Móvil', 25.66, -100.29, true, false, 180, 10, true, true),
  (6, 'grua', 'Grúa Express', 25.65, -100.28, true, false, 450, 22, true, true);
SELECT setval('public.productos_id_seq', 100);
SELECT setval('public.direcciones_clientes_id_seq', 100);
SELECT setval('public.establecimientos_servicio_id_seq', 100);
