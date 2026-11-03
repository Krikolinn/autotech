/* ============================================
   AUTOTECH PRO — tests/rls-erp.test.mjs
   Autorización del ERP y del perfil en PostgreSQL real.
   ============================================
   Aplica las mismas migraciones que la base en vivo sobre un Postgres efímero
   y comprueba con rol `authenticated` + claim `sub` que solo el personal
   escribe catálogo, costos e inventario; que nadie se autoasigna rol; y que
   anon solo lee lo público. Sin binarios de PostgreSQL quedan OMITIDAS.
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
  'supabase/migrations/20261103_modo_demo.sql',
].map((relativa) => path.join(RAIZ, relativa));

const CLIENTE = '00000000-0000-0000-0000-00000000000a';
const EMPLEADO = '00000000-0000-0000-0000-0000000000e1';
const comoCliente = { rol: 'authenticated', usuario: CLIENTE };
const comoEmpleado = { rol: 'authenticated', usuario: EMPLEADO };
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
             public.productos_costos, public.direcciones_clientes, public.productos, public.establecimientos_servicio,
             public.refaccionarias, public.categorias, public.mensajes_chat, public.profiles, auth.users RESTART IDENTITY CASCADE;
    ${readFileSync(path.join(RAIZ, 'tests/sql/datos-checkout.sql'), 'utf8')}
    INSERT INTO auth.users (id, email) VALUES ('${EMPLEADO}', 'empleado@prueba.test');
    -- Sin claim (como el SQL Editor): el trigger deja asignar roles.
    INSERT INTO public.profiles (id, email, rol) VALUES ('${CLIENTE}', 'cliente-a@prueba.test', 'cliente'), ('${EMPLEADO}', 'empleado@prueba.test', 'empleado');
    INSERT INTO public.productos_costos (producto_id, costo) VALUES (1, 300);
    INSERT INTO public.mensajes_chat (user_id, remitente, mensaje) VALUES ('${CLIENTE}', 'Cliente', 'hola'), ('${EMPLEADO}', 'Cliente', 'privado');`);
  assert.ok(r.ok, r.mensaje);
});

const filas = (sql, sesion) => {
  const r = pg.ejecutar(sql, sesion);
  assert.ok(r.ok, r.mensaje);
  return r.salida === '' ? [] : r.salida.split('\n');
};

test('[RLS ERP] el personal da de alta, edita y desactiva productos y costos', { skip: omitir }, () => {
  assert.equal(filas("INSERT INTO public.productos (nombre, sku, precio_venta_publico, stock_actual) VALUES ('Nueva', 'N-1', 100, 3) RETURNING id;", comoEmpleado).length, 1);
  assert.deepEqual(filas('UPDATE public.productos SET precio_venta_publico = 130, stock_actual = 9 WHERE id = 1 RETURNING precio_venta_publico, stock_actual;', comoEmpleado), ['130|9']);
  assert.equal(filas('UPDATE public.productos SET activo = false WHERE id = 2 RETURNING id;', comoEmpleado).length, 1);
  assert.equal(filas('UPDATE public.productos_costos SET costo = 310 WHERE producto_id = 1 RETURNING costo;', comoEmpleado)[0], '310');
  assert.equal(filas('SELECT count(*) FROM public.productos WHERE activo = false;', comoEmpleado)[0], '2', 'el ERP ve los inactivos');
  assert.equal(filas("INSERT INTO public.movimientos_inventario (producto_id, tipo_movimiento, cantidad) VALUES (1, 'entrada_ajuste', 2) RETURNING id;", comoEmpleado).length, 1);
});

test('[RLS ERP] un cliente no escribe catálogo, costos ni inventario y no ve costos ni inactivos', { skip: omitir }, () => {
  assert.match(pg.ejecutar("INSERT INTO public.productos (nombre, sku) VALUES ('X', 'X-1');", comoCliente).codigo, /row-level security/);
  assert.deepEqual(filas('UPDATE public.productos SET precio_venta_publico = 1 WHERE id = 1 RETURNING id;', comoCliente), []);
  assert.deepEqual(filas('DELETE FROM public.productos WHERE id = 1 RETURNING id;', comoCliente), []);
  assert.deepEqual(filas('SELECT costo FROM public.productos_costos;', comoCliente), []);
  assert.match(pg.ejecutar('INSERT INTO public.productos_costos (producto_id, costo) VALUES (1, 1);', comoCliente).codigo, /row-level security/);
  assert.match(pg.ejecutar("INSERT INTO public.movimientos_inventario (producto_id, tipo_movimiento, cantidad) VALUES (1, 'entrada_ajuste', 99);", comoCliente).codigo, /row-level security/);
  assert.equal(filas('SELECT count(*) FROM public.productos WHERE activo = false;', comoCliente)[0], '0');
  assert.equal(pg.valor('SELECT precio_venta_publico FROM public.productos WHERE id = 1'), '450');
});

test('[RLS perfil] nadie se autoasigna rol: el alta nace cliente y el cambio se ignora', { skip: omitir }, () => {
  const nuevo = '00000000-0000-0000-0000-0000000000c2';
  pg.valor(`INSERT INTO auth.users (id, email) VALUES ('${nuevo}', 'nuevo@prueba.test')`);
  // Igual que syncUserProfile tras registrarse pidiendo "empleado".
  filas(`INSERT INTO public.profiles (id, email, rol) VALUES ('${nuevo}', 'nuevo@prueba.test', 'empleado');`, { rol: 'authenticated', usuario: nuevo });
  assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${nuevo}'`), 'cliente');
  filas("UPDATE public.profiles SET rol = 'superadmin', full_name = 'Cambio permitido' RETURNING id;", comoCliente);
  assert.equal(pg.valor(`SELECT rol || '|' || full_name FROM public.profiles WHERE id = '${CLIENTE}'`), 'cliente|Cambio permitido');
  filas("UPDATE public.profiles SET rol = 'superadmin';", comoEmpleado);
  assert.equal(pg.valor(`SELECT rol FROM public.profiles WHERE id = '${EMPLEADO}'`), 'empleado', 'ni el personal se asciende a sí mismo');
  assert.equal(filas('SELECT count(*) FROM public.profiles;', comoCliente)[0], '1', 'solo ve su propio perfil');
});

test('[RLS público] anon solo lee catálogo activo y no ve chat, costos ni dashboard', { skip: omitir }, () => {
  assert.equal(filas('SELECT count(*) FROM public.productos;', comoAnon)[0], '4', 'anon ve los 4 productos activos, no el inactivo');
  assert.equal(filas('SELECT count(*) FROM public.mensajes_chat;', comoAnon)[0], '0');
  assert.equal(filas('SELECT count(*) FROM public.mensajes_chat;', comoCliente)[0], '1', 'cada quien ve solo sus mensajes');
  assert.deepEqual(filas('SELECT costo FROM public.productos_costos;', comoAnon), [], 'sin política para anon: cero filas');
  assert.match(pg.ejecutar('SELECT * FROM public.vista_dashboard_refaccionaria;', comoAnon).codigo, /permission denied/);
  assert.match(pg.ejecutar("INSERT INTO public.mensajes_chat (user_id, mensaje) VALUES (null, 'spam');", comoAnon).codigo, /row-level security|permission denied/);
});
