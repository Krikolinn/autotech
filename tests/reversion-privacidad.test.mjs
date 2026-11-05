// Reversión conjunta de 20261113, 20261114 y 20261115: PostgreSQL efímero, sin Supabase remoto.
// Aplica las tres, revierte en orden inverso y exige políticas, privilegios y funciones idénticos a antes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = p => readFileSync(path.join(RAIZ, p), 'utf8');
const BASE = [
  'tests/sql/supabase-shim.sql',
  'tests/sql/esquema-base.sql',
  'supabase/migrations/20261102_endurecimiento_rls.sql',
  'supabase/migrations/20261103_checkout_servidor.sql',
  'supabase/migrations/20261103_pg_trgm_fuera_de_public.sql',
  'supabase/migrations/20261103_rls_rendimiento.sql',
  'supabase/migrations/20261103_modo_demo.sql',
  'supabase/migrations/20261104_personal_por_refaccionaria.sql',
  'supabase/migrations/20261105_administracion_personal.sql',
  'supabase/migrations/20261105_bandeja_pedidos_negocio.sql',
  'supabase/migrations/20261106_comisiones.sql',
  'supabase/migrations/20261106_reservas_y_estados.sql',
  'tests/sql/pg-cron-shim.sql',
  'supabase/migrations/20261107_vencimientos_y_limites.sql',
  'supabase/migrations/20261108_datos_fiscales_y_conciliacion.sql',
  'supabase/migrations/20261109_horarios_negocio.sql',
  'supabase/migrations/20261110_proveedores_auxilio.sql',
  'supabase/migrations/20261111_solicitudes_servicio.sql',
  'supabase/migrations/20261112_srv_mantenimiento_cron.sql',
].map(p => path.join(RAIZ, p));
const NUEVAS = ['20261113_srv_privacidad_columnas', '20261114_proteccion_negocios', '20261115_alta_comercial',
  '20261116_importacion_inventario', '20261117_demo_y_publicacion']
  .map(n => leer(`supabase/migrations/${n}.sql`));
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL; define AUTOTECH_PG_BIN para ejecutarlas.';

function ejecutar(pg, consulta) {
  const r = pg.ejecutar(consulta);
  assert.ok(r.ok, r.mensaje);
  return r.salida;
}
const estado = pg => ejecutar(pg, `SELECT jsonb_build_object(
  'politicas', (SELECT jsonb_agg(jsonb_build_array(tablename, policyname, cmd, permissive, roles, qual, with_check)
     ORDER BY tablename, policyname) FROM pg_policies WHERE schemaname = 'public'),
  'tablas', (SELECT jsonb_agg(jsonb_build_array(table_name, grantee, privilege_type) ORDER BY 1, 2, 3)
     FROM information_schema.role_table_grants WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')),
  'columnas', (SELECT jsonb_agg(jsonb_build_array(table_name, column_name, grantee, privilege_type) ORDER BY 1, 2, 3, 4)
     FROM information_schema.column_privileges WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')
       AND table_name IN ('solicitudes_servicio', 'ofertas_servicio', 'historial_solicitud_servicio', 'historial_estados_suborden')),
  'funciones', (SELECT jsonb_agg(p.oid::regprocedure::text ORDER BY 1) FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public', 'privado')),
  'triggers', (SELECT jsonb_agg(tgname ORDER BY 1) FROM pg_trigger WHERE NOT tgisinternal),
  'tablas_publicas', (SELECT jsonb_agg(table_name ORDER BY 1) FROM information_schema.tables WHERE table_schema = 'public'));`);
// Conjuntos ordenados en JS: el orden de jsonb_agg no forma parte del estado comparado.
const normalizar = salida => Object.fromEntries(Object.entries(JSON.parse(salida))
  .map(([clave, valores]) => [clave, (valores ?? []).map(v => JSON.stringify(v)).sort()]));

test('[ACT] 20261113–17 se revierten en orden inverso sin residuos y se reaplican', { skip: omitir }, async (t) => {
  const pg = await crearPostgresLocal({ binarios, archivos: BASE });
  t.after(() => pg.detener());
  const antes = estado(pg);
  for (const sql of NUEVAS) ejecutar(pg, sql);
  assert.notDeepEqual(normalizar(estado(pg)), normalizar(antes));
  ejecutar(pg, leer('supabase/operaciones/reversion_demo_publicacion_20261117.sql'));
  ejecutar(pg, leer('supabase/operaciones/reversion_importacion_20261116.sql'));
  ejecutar(pg, leer('supabase/operaciones/reversion_alta_20261115.sql'));
  ejecutar(pg, leer('supabase/operaciones/reversion_srv_privacidad_20261113.sql'));
  assert.deepEqual(normalizar(estado(pg)), normalizar(antes));
  for (const sql of NUEVAS) ejecutar(pg, sql);
});
