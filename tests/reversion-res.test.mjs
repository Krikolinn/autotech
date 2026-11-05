/* ============================================
   AUTOTECH PRO — tests/reversion-res.test.mjs
   La reversión de RES-1/2/3 + COM-1 (supabase/operaciones/reversion_res_20261106.sql)
   devuelve lo reservado al disponible, restaura el checkout anterior y retira el acceso
   a las RPC nuevas sin borrar datos.
   Sin binarios PostgreSQL quedan OMITIDAS, nunca aprobadas.
   ============================================ */

import { test, before, after } from 'node:test';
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
  'tests/sql/pg-cron-shim.sql',
  'supabase/migrations/20261107_vencimientos_y_limites.sql',
].map((relativa) => path.join(RAIZ, relativa));
const REVERSION = path.join(RAIZ, 'supabase/operaciones/reversion_res_20261106.sql');

const CLIENTE = '00000000-0000-0000-0000-0000000000c1';
const SUPERADMIN = '00000000-0000-0000-0000-0000000000a1';
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL (initdb/pg_ctl/psql); define AUTOTECH_PG_BIN para ejecutarlas.';
let pg = null;

before(async () => {
  if (omitir) return;
  pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS });
  // Una sub-orden con 3 piezas reservadas (stock disponible 7, reservado 3 → físico 10).
  const r = pg.ejecutar(`
    INSERT INTO auth.users (id, email) VALUES ('${CLIENTE}', 'cliente@res.test'), ('${SUPERADMIN}', 'super@res.test');
    INSERT INTO public.profiles (id, rol) VALUES ('${CLIENTE}', 'cliente'), ('${SUPERADMIN}', 'superadmin');
    INSERT INTO public.categorias (id, nombre) VALUES (1, 'Prueba') ON CONFLICT DO NOTHING;
    INSERT INTO public.refaccionarias (id, nombre_comercial, direccion_base) VALUES (1, 'A', 'Dirección A') ON CONFLICT DO NOTHING;
    INSERT INTO public.productos (id, refaccionaria_id, nombre, sku, stock, stock_actual, stock_reservado)
      VALUES (500, 1, 'Pieza reservada', 'RES-500', 7, 7, 3);
    INSERT INTO public.pedidos (id, user_id, total, estado) VALUES (900, '${CLIENTE}', 100, 'Pendiente');
    INSERT INTO public.sub_ordenes_envio (id, pedido_id, refaccionaria_id, tipo_suborden, modalidad_entrega, estado, expira_en)
      VALUES (901, 900, 1, 'refacciones', 'recoger_tienda', 'Pendiente', now() + interval '1 day');
    INSERT INTO public.pedido_items (id, pedido_id, sub_orden_id, producto_id, nombre_producto, cantidad, precio_unitario, subtotal)
      VALUES (902, 900, 901, 500, 'Pieza reservada', 3, 10, 30);
    INSERT INTO public.reservas_stock (pedido_id, sub_orden_id, pedido_item_id, producto_id, refaccionaria_id, cantidad, estado, expira_en)
      VALUES (900, 901, 902, 500, 1, 3, 'activa', now() + interval '1 day');
  `);
  assert.ok(r.ok, r.mensaje);
});
after(() => { pg?.detener(); });

function ejecutar(sql, sesion) {
  const r = pg.ejecutar(sql, sesion);
  assert.ok(r.ok, r.mensaje);
  return r.salida;
}

test('[reversión RES] lo reservado vuelve al disponible y las reservas quedan liberadas, sin borrar nada', { skip: omitir }, () => {
  ejecutar(readFileSync(REVERSION, 'utf8'));
  assert.equal(ejecutar('SELECT stock_actual || \'|\' || stock || \'|\' || stock_reservado FROM public.productos WHERE id = 500;'), '10|10|0');
  assert.equal(ejecutar("SELECT estado || '|' || motivo_cierre FROM public.reservas_stock WHERE sub_orden_id = 901;"), 'liberada|Reversión RES');
  assert.equal(ejecutar('SELECT count(*) FROM public.reservas_stock;'), '1');
});

test('[reversión RES] el checkout vuelve a registrar la venta al crear el pedido', { skip: omitir }, () => {
  const fuente = ejecutar("SELECT prosrc FROM pg_proc WHERE proname = 'checkout_crear_pedido';");
  assert.match(fuente, /'salida_venta'/);
  assert.doesNotMatch(fuente, /stock_reservado/);
  assert.doesNotMatch(fuente, /reservas_stock/);
});

test('[reversión RES] las RPC de estados, entrega y comisiones quedan sin acceso', { skip: omitir }, () => {
  for (const [sql, usuario] of [
    ['SELECT public.cliente_cancelar_suborden(901, NULL);', CLIENTE],
    ['SELECT public.liberar_reservas_vencidas();', SUPERADMIN],
    ["SELECT public.admin_crear_regla_comision('refacciones', 'global', 0.05);", SUPERADMIN],
  ]) {
    const r = pg.ejecutar(sql, { rol: 'authenticated', usuario });
    assert.equal(r.ok, false, `${sql} debe quedar sin permiso`);
    assert.match(r.mensaje, /permission denied/);
  }
});

test('[reversión RES] retira el job de pg_cron y los triggers de plazo de 20261107', { skip: omitir }, () => {
  assert.equal(ejecutar("SELECT count(*) FROM cron.job WHERE jobname = 'autotech_liberar_reservas';"), '0');
  assert.equal(ejecutar("SELECT count(*) FROM pg_trigger WHERE tgname IN ('res5_respuesta_suborden', 'res5_vencimiento_reserva');"), '0');
});
