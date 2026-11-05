/* ============================================
   AUTOTECH PRO — tests/modo-demo.test.mjs
   Modo demostración en PostgreSQL real (supabase/migrations/20261103_modo_demo.sql).
   ============================================
   Con modo_demo apagado los datos es_demo no existen para el público ni se
   pueden comprar; con modo_demo encendido aparecen y los pedidos quedan
   marcados es_demo. Sin binarios de PostgreSQL las pruebas quedan OMITIDAS.
   ============================================ */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVOS = [
  'tests/sql/supabase-shim.sql',
  'tests/sql/esquema-base.sql',
  'supabase/migrations/20261102_endurecimiento_rls.sql',
  'supabase/migrations/20261103_checkout_servidor.sql',
  'supabase/migrations/20261103_rls_rendimiento.sql',
  'supabase/migrations/20261103_modo_demo.sql',
  'supabase/migrations/20261104_personal_por_refaccionaria.sql',
  'supabase/migrations/20261105_administracion_personal.sql',
  'supabase/migrations/20261105_bandeja_pedidos_negocio.sql',
  'supabase/migrations/20261106_comisiones.sql',
  'supabase/migrations/20261106_reservas_y_estados.sql',
  'supabase/migrations/20261107_vencimientos_y_limites.sql',
].map((relativa) => path.join(RAIZ, relativa));

const CLIENTE = '00000000-0000-0000-0000-00000000000a';
const comoCliente = { rol: 'authenticated', usuario: CLIENTE };
const comoAnon = { rol: 'anon' };

const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL (initdb/pg_ctl/psql); define AUTOTECH_PG_BIN para ejecutarlas.';
let pg = null;

before(async () => { if (!omitir) pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS }); });
after(() => { pg?.detener(); });

beforeEach(() => {
  if (omitir) return;
  const r = pg.ejecutar(`
    TRUNCATE public.pedido_items, public.sub_ordenes_envio, public.pedidos, public.movimientos_inventario,
             public.direcciones_clientes, public.productos, public.establecimientos_servicio, public.refaccionarias,
             public.categorias, public.resenas_ecosistema, public.profiles, auth.users RESTART IDENTITY CASCADE;
    ${readFileSync(path.join(RAIZ, 'tests/sql/datos-checkout.sql'), 'utf8')}
    -- Un negocio, un producto y una reseña de demostración (sin verificar).
    INSERT INTO public.refaccionarias (id, nombre_comercial, direccion_base, latitud, longitud, es_demo) VALUES (9, 'DEMO · Sucursal', 'Demo', 25.67, -100.31, true);
    INSERT INTO public.productos (id, refaccionaria_id, sku, nombre, precio_venta_publico, stock_actual, es_demo) VALUES (90, 9, 'DEMO-90', 'DEMO · Pieza', 100, 5, true);
    INSERT INTO public.establecimientos_servicio (id, tipo, nombre, latitud, longitud, recibe_piezas_autotech, activo, verificado, es_demo)
      VALUES (90, 'taller_mecanico', 'DEMO · Taller', 25.68, -100.32, true, true, false, true);
    INSERT INTO public.resenas_ecosistema (id, estrellas, establecimiento_id, es_demo) VALUES (90, 5, 90, true);
    UPDATE public.configuracion_publica SET valor = 'false' WHERE clave = 'modo_demo';`);
  assert.ok(r.ok, r.mensaje);
});

const filas = (sql, sesion) => {
  const r = pg.ejecutar(sql, sesion);
  assert.ok(r.ok, r.mensaje);
  return r.salida === '' ? [] : r.salida.split('\n');
};
const encenderDemo = () => pg.valor("UPDATE public.configuracion_publica SET valor = 'true' WHERE clave = 'modo_demo' RETURNING clave");
const crear = (solicitud) => {
  const r = pg.ejecutar(`SELECT public.checkout_crear_pedido($sol$${JSON.stringify(solicitud)}$sol$::jsonb);`, comoCliente);
  return r.ok ? { ok: true, datos: JSON.parse(r.salida) } : r;
};

test('[modo demo] una base nueva arranca con el modo apagado', { skip: omitir }, () => {
  const limpio = pg.ejecutar("DELETE FROM public.configuracion_publica; INSERT INTO public.configuracion_publica (clave, valor) VALUES ('modo_demo', 'false') ON CONFLICT DO NOTHING; SELECT public.modo_demo_activo();");
  assert.equal(limpio.salida, 'f');
});

test('[modo demo] apagado: lo demo no se ve ni se compra', { skip: omitir }, () => {
  for (const sesion of [comoAnon, comoCliente]) {
    assert.deepEqual(filas('SELECT id FROM public.productos WHERE es_demo;', sesion), []);
    assert.deepEqual(filas('SELECT id FROM public.refaccionarias WHERE es_demo;', sesion), []);
    assert.deepEqual(filas('SELECT id FROM public.establecimientos_servicio WHERE es_demo;', sesion), []);
    assert.deepEqual(filas('SELECT id FROM public.resenas_ecosistema WHERE es_demo;', sesion), []);
  }
  assert.equal(filas('SELECT count(*) FROM public.productos;', comoAnon)[0], '4', 'los productos reales siguen visibles');

  const pieza = crear({ partidas: [{ producto_id: 90, cantidad: 1, destino: { tipo: 'recoger_tienda' } }] });
  assert.equal(pieza.codigo, 'producto_no_disponible');
  const aTallerDemo = crear({ partidas: [{ producto_id: 1, cantidad: 1, destino: { tipo: 'taller', establecimiento_id: 90 } }] });
  assert.equal(aTallerDemo.codigo, 'destino_invalido');
  assert.equal(pg.valor('SELECT stock_actual FROM public.productos WHERE id = 90'), '5');
});

test('[modo demo] encendido: lo demo se ve y se compra, y el pedido queda marcado', { skip: omitir }, () => {
  encenderDemo();
  assert.deepEqual(filas('SELECT id FROM public.productos WHERE es_demo;', comoAnon), ['90']);
  assert.deepEqual(filas('SELECT id FROM public.establecimientos_servicio WHERE es_demo;', comoAnon), ['90'], 'demo visible aunque no esté verificado');
  assert.deepEqual(filas('SELECT id FROM public.resenas_ecosistema WHERE es_demo;', comoAnon), ['90']);

  const r = crear({ partidas: [{ producto_id: 90, cantidad: 2, destino: { tipo: 'taller', establecimiento_id: 90 } }] });
  assert.ok(r.ok, r.mensaje);
  assert.equal(pg.valor(`SELECT es_demo FROM public.pedidos WHERE id = ${r.datos.pedido_id}`), 't');
  assert.equal(pg.valor('SELECT stock_actual FROM public.productos WHERE id = 90'), '3');
});

test('[modo demo] un establecimiento real sin verificar sigue oculto aunque el modo esté encendido', { skip: omitir }, () => {
  encenderDemo();
  assert.deepEqual(filas('SELECT id FROM public.establecimientos_servicio WHERE id = 2;', comoAnon), [], 'el 2 es real y no verificado');
});

test('[modo demo] nadie fuera del SQL Editor cambia el interruptor', { skip: omitir }, () => {
  for (const sesion of [comoAnon, comoCliente]) {
    const r = pg.ejecutar("UPDATE public.configuracion_publica SET valor = 'true';", sesion);
    assert.match(r.codigo, /permission denied/);
  }
  assert.equal(filas('SELECT valor FROM public.configuracion_publica WHERE clave = \'modo_demo\';', comoAnon)[0], 'false');
});
