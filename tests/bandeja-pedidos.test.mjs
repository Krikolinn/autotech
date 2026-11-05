import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRACION = 'supabase/migrations/20261104_personal_por_refaccionaria.sql';
const ARCHIVOS = [
  'tests/sql/supabase-shim.sql',
  'tests/sql/esquema-base.sql',
  'supabase/migrations/20261102_endurecimiento_rls.sql',
  'supabase/migrations/20261103_checkout_servidor.sql',
  'supabase/migrations/20261103_rls_rendimiento.sql',
  'supabase/migrations/20261103_modo_demo.sql',
  MIGRACION,
  'supabase/migrations/20261105_administracion_personal.sql',
  'supabase/migrations/20261105_bandeja_pedidos_negocio.sql',
  'supabase/migrations/20261106_comisiones.sql',
  'supabase/migrations/20261106_reservas_y_estados.sql',
].map((relativa) => path.join(RAIZ, relativa));

const usuarios = {
  empleado: '00000000-0000-0000-0000-000000000001',
  admin: '00000000-0000-0000-0000-000000000002',
  sinMembresia: '00000000-0000-0000-0000-000000000003',
  empleadoB: '00000000-0000-0000-0000-000000000004',
  cliente: '00000000-0000-0000-0000-000000000005',
  superadmin: '00000000-0000-0000-0000-000000000006',
  otroSuperadmin: '00000000-0000-0000-0000-000000000007',
  clienteB: '00000000-0000-0000-0000-000000000008',
};
const como = (nombre) => ({ rol: 'authenticated', usuario: usuarios[nombre] });
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL; define AUTOTECH_PG_BIN para ejecutarlas.';
let pg = null;
before(async () => { if (!omitir) pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS }); });
after(() => { pg?.detener(); });
function filas(sql, sesion) {
  const r = pg.ejecutar(sql, sesion);
  assert.ok(r.ok, r.mensaje);
  return r.salida ? r.salida.split('\n') : [];
}
// Comprueba el SQLSTATE en PostgreSQL sin depender del formato/localización de psql.
function rechaza(sql, sesion, codigo = '42501') {
  filas(`DO $prueba$ BEGIN
    BEGIN EXECUTE $consulta$${sql}$consulta$;
    EXCEPTION WHEN SQLSTATE '${codigo}' THEN RETURN; END;
    RAISE EXCEPTION 'La consulta debió fallar con SQLSTATE ${codigo}';
  END $prueba$;`, sesion);
}
const prueba = (nombre, fn) => test(nombre, { skip: omitir }, fn);
beforeEach(() => {
  if (omitir) return;
  filas(`
    TRUNCATE public.refaccionarias, public.categorias, public.profiles, auth.users RESTART IDENTITY CASCADE;
    INSERT INTO auth.users (id, email) VALUES
      ${Object.entries(usuarios).map(([nombre, id]) => `('${id}', '${nombre}@negocio.test')`).join(',')};
    INSERT INTO public.profiles (id, email, full_name, rol) VALUES
      ${Object.entries(usuarios).map(([nombre, id]) => {
        const rol = nombre.includes('Superadmin') || nombre === 'superadmin' ? 'superadmin'
          : nombre === 'admin' ? 'admin_refaccionaria' : nombre.startsWith('cliente') ? 'cliente' : 'empleado';
        return `('${id}', '${nombre}@negocio.test', '${nombre}', '${rol}')`;
      }).join(',')};
    INSERT INTO public.categorias (id, nombre) VALUES (1, 'Prueba');
    INSERT INTO public.refaccionarias (id, nombre_comercial, direccion_base)
      VALUES (1, 'A', 'Dirección A'), (2, 'B', 'Dirección B');
    INSERT INTO public.personal_refaccionaria (usuario_id, refaccionaria_id, rol_negocio) VALUES
      ('${usuarios.empleado}', 1, 'empleado'), ('${usuarios.admin}', 1, 'admin'),
      ('${usuarios.empleadoB}', 2, 'empleado');
    INSERT INTO public.productos (id, refaccionaria_id, nombre, sku) VALUES
      (1, 1, 'Pieza A', 'A-1'), (2, 2, 'Pieza B', 'B-1');
    UPDATE public.configuracion_publica SET valor = 'false' WHERE clave = 'modo_demo';
  `);
});

beforeEach(() => {
  if (omitir) return;
  filas(`
    INSERT INTO public.pedidos (id, user_id, estado, es_demo, direccion, metodo_pago, stripe_payment_intent_id, items, notas_cliente)
      VALUES (1, '${usuarios.cliente}', 'Pendiente', false, 'Privada 1', 'Tarjeta', 'pi_privado_1', '{"secreto": true}', 'Entregar por la tarde'),
             (2, '${usuarios.clienteB}', 'Pagado', true, 'Privada 2', 'Efectivo', 'pi_privado_2', '{"secreto": true}', 'Recogeré');
    INSERT INTO public.sub_ordenes_envio
      (id, pedido_id, refaccionaria_id, modalidad_entrega, destino_texto, destino_gps_lat, destino_gps_lng,
       costo_envio, distancia_km, created_at, tipo_suborden, origen_lat, origen_lng, repartidor_id)
      VALUES
      (1, 1, 1, 'envio_directo', 'Punto de entrega A', 25.1, -100.1, 50, 5, '2026-11-01 10:00:00+00', 'refacciones', 24, -99, '${usuarios.empleado}'),
      (2, 1, 2, 'envio_directo', 'Punto de entrega B', 25.2, -100.2, 60, 6, '2026-11-02 10:00:00+00', 'refacciones', 24, -99, NULL),
      (3, 2, 2, 'recoger_tienda', 'Recoger en B', 25.3, -100.3, 0, 0, '2026-11-03 10:00:00+00', 'refacciones', 24, -99, NULL),
      (4, 1, 1, 'envio_directo', 'Servicio excluido', 25.4, -100.4, 70, 7, '2026-11-04 10:00:00+00', 'servicio', 24, -99, NULL);
    INSERT INTO public.pedido_items (id, pedido_id, sub_orden_id, producto_id, nombre_producto, sku, cantidad, precio_unitario, subtotal)
      VALUES (1, 1, 1, 1, 'Pieza A', 'A-1', 2, 100, 200),
             (2, 1, 2, 2, 'Pieza B', 'B-1', 1, 300, 300),
             (3, 2, 3, 2, 'Otra B', 'B-2', 3, 40, 120),
             (4, 1, 1, 1, 'Segunda A', 'A-2', 1, 20, 20),
             (5, 1, 4, NULL, 'Servicio excluido', 'S-1', 1, 500, 500);
    INSERT INTO public.productos_costos (producto_id, costo) VALUES (1, 17), (2, 29);
  `);
});
const bandeja = (nombre, negocio = 'NULL', limite = 50) =>
  JSON.parse(filas(`SELECT public.negocio_bandeja_pedidos(${negocio}, ${limite});`, como(nombre))[0]);

prueba('NEG-4: aislamiento de subórdenes e items y lectura global ordenada', () => {
  const a = bandeja('empleado', 1);
  const b = bandeja('empleadoB', 2);
  const todas = bandeja('superadmin');
  assert.deepEqual(a.map(r => r.sub_orden_id), [1]);
  assert.deepEqual(b.map(r => r.sub_orden_id), [3, 2]);
  assert.deepEqual(todas.map(r => r.sub_orden_id), [3, 2, 1]);
  assert.deepEqual(a[0].items.map(i => i.nombre_producto), ['Pieza A', 'Segunda A']);
  assert.deepEqual(b.map(r => r.items.map(i => i.nombre_producto)), [['Otra B'], ['Pieza B']]);
  assert.deepEqual(bandeja('admin', 1), a);
  assert.deepEqual(bandeja('superadmin', 1), a);
  assert.equal(a[0].refaccionaria, 'A');
  assert.equal(a[0].pedido_id, 1);
  assert.equal(a[0].destino_lat, 25.1);
  assert.equal(a[0].destino_lng, -100.1);
  assert.equal(a[0].notas_cliente, 'Entregar por la tarde');
  assert.equal(a[0].costo_envio, 50);
  assert.equal(b[0].es_demo, true);
  assert.equal(b[1].es_demo, false);
});

prueba('NEG-4: deniega negocios ajenos, alcance global, cliente, anon y membresías ausentes/inactivas', () => {
  rechaza('SELECT public.negocio_bandeja_pedidos(2);', como('empleado'));
  rechaza('SELECT public.negocio_bandeja_pedidos();', como('empleado'));
  for (const nombre of ['sinMembresia', 'cliente']) {
    rechaza('SELECT public.negocio_bandeja_pedidos(1);', como(nombre));
    rechaza('SELECT public.negocio_bandeja_pedidos();', como(nombre));
  }
  for (const sql of ['SELECT public.negocio_bandeja_pedidos(1);', 'SELECT public.negocio_bandeja_pedidos();'])
    rechaza(sql, { rol: 'anon' });
  filas(`UPDATE public.personal_refaccionaria SET activo = false WHERE usuario_id = '${usuarios.empleado}';`);
  rechaza('SELECT public.negocio_bandeja_pedidos(1);', como('empleado'));
  // Una membresía activa por sí sola no convierte al comprador en personal.
  filas(`INSERT INTO public.personal_refaccionaria (usuario_id, refaccionaria_id) VALUES ('${usuarios.cliente}', 1);`);
  rechaza('SELECT public.negocio_bandeja_pedidos(1);', como('cliente'));
});

prueba('NEG-4: contrato cerrado de JSON y recogida sin coordenadas', () => {
  const claves = ['sub_orden_id', 'pedido_id', 'refaccionaria_id', 'refaccionaria', 'creado_en',
    'estado_sub_orden', 'estado_pedido', 'es_demo', 'modalidad_entrega', 'destino_tipo', 'destino_texto',
    'destino_lat', 'destino_lng', 'distancia_km', 'costo_envio', 'notas_cliente', 'items',
    // RES-1..3 (20261106_reservas_y_estados.sql): estado operativo, nunca el código de entrega.
    'expira_en', 'entregada_en', 'cobro_reportado', 'transiciones_permitidas'].sort();
  const clavesItem = ['producto_id', 'nombre_producto', 'sku', 'cantidad', 'precio_unitario', 'subtotal'].sort();
  for (const r of bandeja('superadmin')) {
    assert.deepEqual(Object.keys(r).sort(), claves);
    for (const item of r.items) assert.deepEqual(Object.keys(item).sort(), clavesItem);
    if (r.modalidad_entrega === 'recoger_tienda') {
      assert.equal(r.destino_lat, null);
      assert.equal(r.destino_lng, null);
    }
  }
  // Suborden sin items conserva un array vacío, no null.
  filas('DELETE FROM public.pedido_items WHERE sub_orden_id = 1;');
  assert.deepEqual(bandeja('empleado', 1)[0].items, []);
});

prueba('NEG-4: tablas del comprador conservan RLS y los compradores conservan sus filas', () => {
  for (const nombre of ['empleado', 'empleadoB', 'admin', 'superadmin']) {
    for (const tabla of ['pedidos', 'sub_ordenes_envio', 'pedido_items'])
      assert.deepEqual(filas(`SELECT id FROM public.${tabla};`, como(nombre)), []);
  }
  assert.deepEqual(filas('SELECT id FROM public.pedidos ORDER BY id;', como('cliente')), ['1']);
  assert.deepEqual(filas('SELECT id FROM public.sub_ordenes_envio ORDER BY id;', como('cliente')), ['1', '2', '4']);
  assert.deepEqual(filas('SELECT id FROM public.pedido_items ORDER BY id;', como('clienteB')), ['3']);
});

prueba('NEG-4: límite acotado a 1..200, predeterminado 50 y bandeja vacía', () => {
  assert.deepEqual(bandeja('empleadoB', 2, 0).map(r => r.sub_orden_id), [3]);
  assert.equal(bandeja('superadmin', 'NULL', -5).length, 1);
  filas(`INSERT INTO public.sub_ordenes_envio (id, pedido_id, refaccionaria_id, created_at)
    SELECT 100 + n, 2, 2, '2026-10-01'::timestamptz + n * interval '1 minute'
    FROM generate_series(1, 205) n;`);
  assert.equal(bandeja('empleadoB', 2, 1000).length, 200);
  assert.equal(bandeja('superadmin', 'NULL', 1000).length, 200);
  assert.equal(JSON.parse(filas('SELECT public.negocio_bandeja_pedidos(2);', como('empleadoB'))[0]).length, 50);
  assert.equal(bandeja('empleadoB', 2, 'NULL').length, 50);
  filas('DELETE FROM public.sub_ordenes_envio WHERE refaccionaria_id = 1;');
  assert.deepEqual(bandeja('empleado', 1), []);
});
