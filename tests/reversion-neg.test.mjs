/* ============================================
   AUTOTECH PRO — tests/reversion-neg.test.mjs
   La reversión de NEG-1/2/4/5 (supabase/operaciones/reversion_neg_20261105.sql)
   devuelve el acceso anterior sin borrar datos. Es el plan B de la activación en
   producción: si falla, el ERP anterior debe volver a funcionar.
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
].map((relativa) => path.join(RAIZ, relativa));
const REVERSION = path.join(RAIZ, 'supabase/operaciones/reversion_neg_20261105.sql');

const EMPLEADO = '00000000-0000-0000-0000-0000000000e1';
const SUPERADMIN = '00000000-0000-0000-0000-0000000000a1';
const comoEmpleado = { rol: 'authenticated', usuario: EMPLEADO };
const comoSuperadmin = { rol: 'authenticated', usuario: SUPERADMIN };
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL (initdb/pg_ctl/psql); define AUTOTECH_PG_BIN para ejecutarlas.';
let pg = null;

before(async () => {
  if (omitir) return;
  pg = await crearPostgresLocal({ binarios, archivos: ARCHIVOS });
  const r = pg.ejecutar(`
    INSERT INTO auth.users (id, email) VALUES ('${EMPLEADO}', 'empleado@negocio.test'), ('${SUPERADMIN}', 'super@negocio.test');
    INSERT INTO public.profiles (id, rol) VALUES ('${EMPLEADO}', 'empleado'), ('${SUPERADMIN}', 'superadmin');
    INSERT INTO public.categorias (id, nombre) VALUES (1, 'Prueba') ON CONFLICT DO NOTHING;
    INSERT INTO public.refaccionarias (id, nombre_comercial, direccion_base) VALUES (1, 'A', 'Dirección A') ON CONFLICT DO NOTHING;
    INSERT INTO public.auditoria_administrativa (accion, detalle) VALUES ('prueba', '{}');
  `);
  assert.ok(r.ok, r.mensaje);
});
after(() => { pg?.detener(); });

function ejecutar(sql, sesion) {
  const r = pg.ejecutar(sql, sesion);
  assert.ok(r.ok, r.mensaje);
  return r.salida;
}

test('[reversión] antes: un empleado sin membresía no escribe; después de revertir vuelve a escribir sin enviar negocio', { skip: omitir }, () => {
  const antes = pg.ejecutar("INSERT INTO public.productos (refaccionaria_id, nombre) VALUES (1, 'Antes');", comoEmpleado);
  assert.equal(antes.ok, false, 'con NEG aplicado, sin membresía no debe escribir');

  ejecutar(readFileSync(REVERSION, 'utf8'));

  assert.equal(ejecutar("INSERT INTO public.productos (nombre) VALUES ('Después') RETURNING refaccionaria_id;", comoEmpleado), '1');
  assert.match(ejecutar('SELECT count(*) FROM public.productos_costos;', comoEmpleado), /^\d+$/);
});

test('[reversión] las RPC nuevas quedan sin acceso y los datos administrativos se conservan', { skip: omitir }, () => {
  for (const sql of ['SELECT public.admin_listar_personal();', 'SELECT public.negocio_bandeja_pedidos(NULL, 10);']) {
    const r = pg.ejecutar(sql, comoSuperadmin);
    assert.equal(r.ok, false, `${sql} debe quedar sin permiso`);
    assert.match(r.mensaje, /permission denied/);
  }
  assert.equal(ejecutar('SELECT count(*) FROM public.auditoria_administrativa;'), '1');
  assert.equal(ejecutar("SELECT count(*) FROM information_schema.tables WHERE table_name = 'personal_refaccionaria';"), '1');
});

test('[reversión] el trigger de rol vuelve a impedir cualquier cambio con sesión', { skip: omitir }, () => {
  ejecutar(`UPDATE public.profiles SET rol = 'superadmin' WHERE id = '${EMPLEADO}';`, comoEmpleado);
  assert.equal(ejecutar(`SELECT rol FROM public.profiles WHERE id = '${EMPLEADO}';`), 'empleado');
});
