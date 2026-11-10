/* ============================================
   AUTOTECH PRO — tests/preparar-staging.test.mjs
   scripts/preparar-staging.sh contra dos bases locales con los nombres de los proyectos (producción y staging):
   omite los privilegios por defecto de supabase_admin, no hereda los de fábrica de Supabase, conserva GRANT/REVOKE,
   RLS y políticas, y revierte todo si los permisos restaurados no son idénticos a producción.
   Sin binarios PostgreSQL quedan OMITIDAS, nunca aprobadas.
   ============================================ */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(RAIZ, 'scripts/preparar-staging.sh');
const PROD = 'uiizllxjrsstefjesmny';
const STAGING = 'xoucakowjzuqaybawgoy';
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL (initdb/pg_ctl/psql); define AUTOTECH_PG_BIN para ejecutarlas.';

// Privilegios por defecto que Supabase pone en cada proyecto (producción y staging los traen de fábrica).
const FABRICA_SUPABASE = `
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;`;

// Event trigger de proyectos nuevos de Supabase: activa RLS en cada tabla nueva de public.
const RLS_AUTOMATICO = `
CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE cmd record;
BEGIN
  FOR cmd IN SELECT * FROM pg_event_trigger_ddl_commands() WHERE command_tag = 'CREATE TABLE' AND schema_name = 'public' LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', cmd.object_identity);
  END LOOP;
END $$;
CREATE EVENT TRIGGER ensure_rls ON ddl_command_end EXECUTE FUNCTION public.rls_auto_enable();`;

// Producción en miniatura: lo que anon NO debe poder usar, permisos por columna, RLS con política y tabla privada sin RLS.
const ESQUEMA_PRODUCCION = `${FABRICA_SUPABASE}
CREATE SCHEMA privado;
GRANT USAGE ON SCHEMA privado TO authenticated;
CREATE TABLE public.pedidos (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, dueno uuid NOT NULL, total numeric, nota text);
ALTER TABLE public.pedidos ENABLE ROW LEVEL SECURITY;
CREATE POLICY pedidos_propios ON public.pedidos FOR SELECT TO authenticated USING (dueno = '00000000-0000-0000-0000-000000000001'::uuid);
REVOKE ALL ON public.pedidos FROM anon, authenticated;
GRANT SELECT (id, total) ON public.pedidos TO authenticated;
CREATE FUNCTION public.cerrar_pedido(p bigint) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$ SELECT 1 $$;
REVOKE ALL ON FUNCTION public.cerrar_pedido(bigint) FROM PUBLIC, anon;
CREATE FUNCTION public.catalogo_publico() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;
CREATE TABLE privado.ajustes (clave text PRIMARY KEY);
-- Referencias a otros esquemas: PostgreSQL las escribe con o sin esquema según el search_path de quien consulta.
CREATE TABLE public.carritos (id bigint PRIMARY KEY, dueno uuid NOT NULL);
ALTER TABLE public.carritos ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.modo_demo_activo() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE POLICY carritos_propios ON public.carritos FOR ALL TO authenticated
  USING (public.modo_demo_activo() AND EXISTS (SELECT 1 FROM public.pedidos p WHERE p.id = carritos.id))
  WITH CHECK (public.modo_demo_activo());
CREATE FUNCTION privado.carrito_vigente(c public.carritos) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT c.id > 0 $$;
REVOKE ALL ON FUNCTION privado.carrito_vigente(public.carritos) FROM PUBLIC;`;

let pg = null;
let dir = null;
let envoltorio = null;

function sql(base, texto) {
  return execFileSync(path.join(binarios, 'psql'), ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(pg.puerto),
    '-U', 'postgres', '-d', base], { input: texto, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

function crearBase(nombre, texto) {
  pg.valor(`CREATE DATABASE ${nombre}`);
  if (texto) sql(nombre, texto);
}

const url = (base) => `postgresql://postgres@127.0.0.1:${pg.puerto}/${base}`;

/** Ejecuta el script real. Los pasos que necesitan Supabase (extensiones, datos semilla, cron, authenticator) se omiten. */
function preparar(prod, staging) {
  return spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, PG_BIN: envoltorio, PROD_DB_URL: url(prod), STAGING_DB_URL: url(staging) },
  });
}

const tablas = (base) => Number(sql(base, "SELECT count(*) FROM pg_tables WHERE schemaname IN ('public','privado')"));
const huellaPermisos = (base) => sql(base, fs.readFileSync(path.join(RAIZ, 'supabase/staging/huella_permisos.sql'), 'utf8'));

before(async () => {
  if (omitir) return;
  pg = await crearPostgresLocal({ binarios, archivos: [] });
  pg.valor('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN; CREATE ROLE supabase_admin NOLOGIN; CREATE ROLE otro_rol NOLOGIN;');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autotech-staging-'));
  envoltorio = path.join(dir, 'bin');
  fs.mkdirSync(envoltorio);
  fs.symlinkSync(path.join(binarios, 'pg_dump'), path.join(envoltorio, 'pg_dump'));
  fs.writeFileSync(path.join(envoltorio, 'psql'), `#!/usr/bin/env bash
for a in "$@"; do
  case "$a" in *"CREATE EXTENSION"*|*01_referencia.sql|*02_negocios_ficticios.sql|*"ALTER ROLE authenticator"*|*"Datos staging"*) exit 0;; esac
done
exec "${path.join(binarios, 'psql')}" "$@"
`, { mode: 0o755 });

  crearBase(PROD, ESQUEMA_PRODUCCION);
  crearBase(STAGING, FABRICA_SUPABASE + RLS_AUTOMATICO);
});

after(() => {
  pg?.detener();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('[staging] restaura sin tocar supabase_admin y con los mismos permisos, RLS y políticas que producción', { skip: omitir }, () => {
  const r = preparar(PROD, STAGING);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Privilegios por defecto de supabase_admin omitidos \(los administra Supabase\): [1-9]/);
  assert.match(r.stdout, /OK: staging tiene las mismas funciones que producción\./);
  assert.equal(huellaPermisos(STAGING), huellaPermisos(PROD));
  assert.equal(sql(STAGING, `SELECT has_function_privilege('anon', 'public.cerrar_pedido(bigint)', 'EXECUTE')`), 'f');
  assert.equal(sql(STAGING, `SELECT has_function_privilege('authenticated', 'public.cerrar_pedido(bigint)', 'EXECUTE')`), 't');
  assert.equal(sql(STAGING, `SELECT has_function_privilege('anon', 'public.catalogo_publico()', 'EXECUTE')`), 't');
  assert.equal(sql(STAGING, `SELECT has_table_privilege('anon', 'public.pedidos', 'SELECT')`), 'f');
  assert.equal(sql(STAGING, `SELECT has_column_privilege('authenticated', 'public.pedidos', 'total', 'SELECT')
    || ' ' || has_column_privilege('authenticated', 'public.pedidos', 'nota', 'SELECT')`), 'true false');
  assert.equal(sql(STAGING, `SELECT relrowsecurity FROM pg_class WHERE oid = 'privado.ajustes'::regclass`), 'f');
  assert.equal(sql(STAGING, `SELECT count(*) FROM pg_policies WHERE policyname = 'pedidos_propios'`), '1');
  // Los privilegios por defecto vuelven a ser los de fábrica, iguales a producción.
  assert.equal(sql(STAGING, `SELECT count(*) FROM pg_default_acl WHERE defaclrole = 'postgres'::regrole`), '3');
});

test('[staging] sin el paso previo, el volcado heredaría los privilegios de fábrica y abriría funciones a anon', { skip: omitir }, () => {
  crearBase('sin_paso_previo', FABRICA_SUPABASE);
  const volcado = execFileSync(path.join(binarios, 'pg_dump'), [url(PROD), '--schema-only', '--schema=public', '--schema=privado', '--no-owner'],
    { encoding: 'utf8' }).split('\n').filter((l) => !/^ALTER DEFAULT PRIVILEGES|^CREATE SCHEMA public;$|^COMMENT ON SCHEMA public /.test(l)).join('\n');
  sql('sin_paso_previo', volcado);
  assert.equal(sql('sin_paso_previo', `SELECT has_function_privilege('anon', 'public.cerrar_pedido(bigint)', 'EXECUTE')`), 't');
});

test('[staging] si los permisos difieren de producción, la restauración completa se revierte', { skip: omitir }, () => {
  const base = `${STAGING}_divergente`;
  // Staging sin los privilegios por defecto de supabase_admin para funciones: no puede igualar a producción.
  crearBase(base, FABRICA_SUPABASE.split('\n').filter((l) => !/supabase_admin .*FUNCTIONS/.test(l)).join('\n'));
  const r = preparar(PROD, base);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Los permisos, RLS o políticas restaurados no coinciden con producción/);
  assert.match(r.stderr, /se revirtió completa; staging sigue sin tablas/);
  assert.equal(tablas(base), 0);
  assert.equal(sql(base, `SELECT count(*) FROM pg_namespace WHERE nspname = 'privado'`), '0');
  // Reintentar tras corregir la causa es seguro: staging quedó vacío.
  sql(base, `ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;`);
  const reintento = preparar(PROD, base);
  assert.equal(reintento.status, 0, reintento.stderr);
});

test('[staging] se detiene ante privilegios por defecto de un rol que no es postgres ni supabase_admin', { skip: omitir }, () => {
  const prod = `${PROD}_otro_rol`;
  const staging = `${STAGING}_otro_rol`;
  crearBase(prod, `${ESQUEMA_PRODUCCION}\nALTER DEFAULT PRIVILEGES FOR ROLE otro_rol IN SCHEMA public GRANT ALL ON TABLES TO anon;`);
  crearBase(staging, FABRICA_SUPABASE);
  const r = preparar(prod, staging);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /cambia privilegios por defecto de un rol que no es postgres/);
  assert.equal(tablas(staging), 0);
});

test('[staging] candados: staging no puede ser producción y no se sobrescribe un staging con tablas', { skip: omitir }, () => {
  const contraProd = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { ...process.env, PG_BIN: envoltorio,
    PROD_DB_URL: url(PROD), STAGING_DB_URL: `${url(STAGING)}?x=${PROD}` } });
  assert.notEqual(contraProd.status, 0);
  assert.match(contraProd.stderr, /STAGING_DB_URL apunta a producción/);
  // STAGING ya quedó restaurado en la primera prueba.
  const repetido = preparar(PROD, STAGING);
  assert.notEqual(repetido.status, 0);
  assert.match(repetido.stderr, /staging ya tiene \d+ tablas/);
});

test('[staging] el script no descarta permisos al exportar', () => {
  const fuente = fs.readFileSync(SCRIPT, 'utf8');
  assert.doesNotMatch(fuente, /--no-acl|--no-privileges|-x\b/);
  assert.match(fuente, /--single-transaction/);
  assert.match(fuente, /ON_ERROR_STOP=1/);
});
