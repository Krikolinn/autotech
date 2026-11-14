// 20261203: Supabase Auth no puede leer banned_until='infinity' (HTTP 500 al cerrar sesión o administrar la cuenta).
// Se prueba en dos estados reales: el de staging hoy (cadena hasta 20261127) y la cadena completa con 20261201,
// donde la anonimización vive en anonimizar_cuenta_base. Postgres real local, sin conexiones remotas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = f => readFileSync(path.join(RAIZ, f), 'utf8');
const CADENA = [...leer('tests/salud-operativa.test.mjs').matchAll(/^  '([^']+\.sql)',$/gm)].map(m => m[1]);
const MIGRACION = 'supabase/migrations/20261203_bloqueo_compatible_auth.sql';
const HASTA_STAGING = CADENA.slice(0, CADENA.indexOf('supabase/migrations/20261127_seguridad_documentos_sesiones.sql') + 1);
const binarios = buscarBinarios(), skip = binarios ? false : 'Faltan binarios PostgreSQL: no cuenta como aprobada.';
const U = { previo: '00000000-0000-0000-0000-0000000000a1', suspender: '00000000-0000-0000-0000-0000000000a2', anonimizar: '00000000-0000-0000-0000-0000000000a3' };
let staging, completa;
const sql = (pg, s) => { const r = pg.ejecutar(s); assert.ok(r.ok, r.mensaje); return r.salida; };
const usuarios = (pg, ...ns) => sql(pg, `INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ${ns.map(n => `('${U[n]}','${n}@local.test',now())`).join(',')};
  INSERT INTO public.profiles(id,rol) VALUES ${ns.map(n => `('${U[n]}','cliente')`).join(',')};`);
// Finito, de unos 100 años y legible como fecha normal (lo que Auth necesita para escanearlo).
const baneoFinito = (pg, n) => assert.equal(sql(pg, `SELECT isfinite(banned_until) AND banned_until>now()+interval '99 years' AND banned_until<now()+interval '101 years' FROM auth.users WHERE id='${U[n]}';`), 't');
const firma = pg => sql(pg, `SELECT string_agg(p.oid::regprocedure||' '||p.prosecdef||' '||coalesce(array_to_string(p.proconfig,','),'')||' '||coalesce(array_to_string(p.proacl,','),'')||' '||pg_get_userbyid(p.proowner),E'\\n' ORDER BY 1)
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='privado' AND p.proname IN ('bloquear_acceso','anonimizar_cuenta','anonimizar_cuenta_base');`);
const conInfinito = pg => sql(pg, `SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','privado') AND p.prosrc LIKE '%banned_until=''infinity''%';`);

before(async () => {
  if (skip) return;
  [staging, completa] = await Promise.all([
    crearPostgresLocal({ binarios, archivos: HASTA_STAGING.map(f => path.join(RAIZ, f)) }),
    crearPostgresLocal({ binarios, archivos: CADENA.map(f => path.join(RAIZ, f)) }),
  ]);
});
after(() => { staging?.detener(); completa?.detener(); });

test('estado de staging (hasta 20261127): corrige ambas funciones, conserva su seguridad y repara cuentas previas', { skip }, () => {
  assert.equal(conInfinito(staging), '2', 'el defecto existe antes de la migración');
  usuarios(staging, 'previo', 'suspender', 'anonimizar');
  sql(staging, `SELECT privado.bloquear_acceso('${U.previo}');`);
  assert.equal(sql(staging, `SELECT banned_until='infinity' FROM auth.users WHERE id='${U.previo}';`), 't');
  const antes = firma(staging);
  sql(staging, leer(MIGRACION));
  assert.equal(conInfinito(staging), '0');
  assert.equal(firma(staging), antes, 'dueño, SECURITY DEFINER, search_path y privilegios intactos');
  baneoFinito(staging, 'previo');
  sql(staging, `SELECT privado.bloquear_acceso('${U.suspender}'); SELECT privado.anonimizar_cuenta('${U.anonimizar}');`);
  baneoFinito(staging, 'suspender'); baneoFinito(staging, 'anonimizar');
  // Reaplicarla no cambia nada ni falla.
  sql(staging, leer(MIGRACION));
  assert.equal(firma(staging), antes);
});

test('cadena completa: suspensión y anonimización (anonimizar_cuenta_base) dejan baneos finitos', { skip }, () => {
  assert.equal(conInfinito(completa), '0');
  usuarios(completa, 'suspender', 'anonimizar');
  sql(completa, `SELECT privado.bloquear_acceso('${U.suspender}'); SELECT privado.anonimizar_cuenta('${U.anonimizar}');`);
  baneoFinito(completa, 'suspender'); baneoFinito(completa, 'anonimizar');
  assert.equal(sql(completa, `SELECT count(*) FROM auth.users WHERE banned_until='infinity';`), '0');
});
