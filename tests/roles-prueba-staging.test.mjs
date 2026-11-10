/* ============================================
   AUTOTECH PRO — tests/roles-prueba-staging.test.mjs
   supabase/staging/03_roles_prueba.sql: solo actúa en staging, exige cuentas confirmadas y distintas, y da a cada
   cuenta de prueba el mínimo privilegio (negocio DEMO 1 únicamente; superadmin solo si se pide).
   Sin binarios PostgreSQL quedan OMITIDAS, nunca aprobadas.
   ============================================ */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(RAIZ, 'supabase/staging/03_roles_prueba.sql');
const binarios = buscarBinarios();
const omitir = binarios ? false : 'No hay binarios de PostgreSQL (initdb/pg_ctl/psql); define AUTOTECH_PG_BIN para ejecutarlas.';

// Lo mínimo de staging que usa el script: Auth, perfiles, membresías y los negocios ficticios.
const ESQUEMA = `
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz);
CREATE TABLE public.profiles (id uuid PRIMARY KEY REFERENCES auth.users(id), email text, full_name text,
  rol text NOT NULL DEFAULT 'cliente' CHECK (rol IN ('cliente','empleado','admin_refaccionaria','superadmin')));
CREATE TABLE public.refaccionarias (id bigint PRIMARY KEY, nombre_comercial text, es_demo boolean);
CREATE TABLE public.establecimientos_servicio (id bigint PRIMARY KEY, nombre text, es_demo boolean);
CREATE TABLE public.personal_refaccionaria (usuario_id uuid, refaccionaria_id bigint, rol_negocio text, activo boolean,
  PRIMARY KEY (usuario_id, refaccionaria_id));
CREATE TABLE public.personal_establecimiento (usuario_id uuid, establecimiento_id bigint, rol_negocio text, activo boolean,
  PRIMARY KEY (usuario_id, establecimiento_id));
INSERT INTO public.refaccionarias VALUES (1, 'DEMO · Refacciones Norte Staging', true), (2, 'DEMO · Autopartes Sur Staging', true);
INSERT INTO public.establecimientos_servicio VALUES (1, 'DEMO · Taller Móvil Staging', true), (2, 'DEMO · Llantera Staging', true);
INSERT INTO auth.users VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'Prueba+Cliente@ejemplo.test', now()),
  ('00000000-0000-0000-0000-0000000000b1', 'prueba+tienda@ejemplo.test', now()),
  ('00000000-0000-0000-0000-0000000000e1', 'prueba+prestador@ejemplo.test', now()),
  ('00000000-0000-0000-0000-0000000000a1', 'prueba+admin@ejemplo.test', now()),
  ('00000000-0000-0000-0000-0000000000f1', 'prueba+sinconfirmar@ejemplo.test', NULL);
-- La tienda ya había entrado a la app (perfil existente) y tenía una membresía inactiva.
INSERT INTO public.profiles (id, email) VALUES ('00000000-0000-0000-0000-0000000000b1', 'prueba+tienda@ejemplo.test');
INSERT INTO public.personal_refaccionaria VALUES ('00000000-0000-0000-0000-0000000000b1', 1, 'empleado', false);`;

const BASICOS = { cliente: 'prueba+cliente@ejemplo.test', tienda: 'prueba+tienda@ejemplo.test', prestador: 'prueba+prestador@ejemplo.test' };
let pg = null;

function asignar(variables) {
  const args = ['-X', '-q', '-At', '-h', '127.0.0.1', '-p', String(pg.puerto), '-U', 'postgres', '-d', 'postgres'];
  for (const [nombre, valor] of Object.entries(variables)) args.push('-v', `${nombre}=${valor}`);
  return spawnSync(path.join(binarios, 'psql'), [...args, '-f', SCRIPT], { encoding: 'utf8' });
}

const estado = () => pg.valor(`SELECT string_agg(p.email || ':' || p.rol, ' ' ORDER BY p.email) FROM public.profiles p`);
const membresias = () => pg.valor(`SELECT coalesce(string_agg(x, ' ' ORDER BY x), '') FROM (
  SELECT 'r' || refaccionaria_id || ':' || usuario_id || ':' || rol_negocio || ':' || activo AS x FROM public.personal_refaccionaria
  UNION ALL SELECT 'e' || establecimiento_id || ':' || usuario_id || ':' || rol_negocio || ':' || activo FROM public.personal_establecimiento) m`);

before(async () => {
  if (omitir) return;
  pg = await crearPostgresLocal({ binarios, archivos: [] });
  pg.valor(ESQUEMA);
});

after(() => pg?.detener());

test('[roles staging] rechaza correos sin cuenta confirmada o repetidos sin cambiar nada', { skip: omitir }, () => {
  const antes = [estado(), membresias()];
  const sinConfirmar = asignar({ ...BASICOS, cliente: 'prueba+sinconfirmar@ejemplo.test' });
  assert.notEqual(sinConfirmar.status, 0);
  assert.match(sinConfirmar.stderr, /No hay una cuenta confirmada con el correo prueba\+sinconfirmar@ejemplo\.test/);
  const repetido = asignar({ ...BASICOS, prestador: BASICOS.tienda });
  assert.notEqual(repetido.status, 0);
  assert.match(repetido.stderr, /Usa un correo distinto para cada rol de prueba/);
  assert.deepEqual([estado(), membresias()], antes);
});

test('[roles staging] mínimo privilegio: negocio DEMO 1 para tienda y prestador, sin superadmin si no se pide', { skip: omitir }, () => {
  const r = asignar(BASICOS);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(estado(), [
    // El correo se compara sin distinguir mayúsculas; el perfil conserva el de Auth.
    'Prueba+Cliente@ejemplo.test:cliente', 'prueba+prestador@ejemplo.test:empleado', 'prueba+tienda@ejemplo.test:empleado',
  ].join(' '));
  assert.equal(membresias(), [
    'e1:00000000-0000-0000-0000-0000000000e1:admin:true', 'r1:00000000-0000-0000-0000-0000000000b1:admin:true',
  ].join(' '));
  assert.match(r.stdout, /prueba\+tienda@ejemplo\.test\|empleado\|refaccionaria 1 \(admin\)\|/);
});

test('[roles staging] superadmin solo para la cuenta indicada y repetir el script no duplica nada', { skip: omitir }, () => {
  const r = asignar({ ...BASICOS, admin: 'prueba+admin@ejemplo.test' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(estado(), /prueba\+admin@ejemplo\.test:superadmin/);
  assert.equal(pg.valor(`SELECT count(*) FROM public.profiles WHERE rol = 'superadmin'`), '1');
  assert.equal(pg.valor(`SELECT count(*) FROM public.personal_refaccionaria`), '1');
  assert.equal(pg.valor(`SELECT count(*) FROM public.personal_establecimiento`), '1');
});

test('[roles staging] tienda2 opcional, confirmada, distinta y solo DEMO 2', { skip: omitir }, () => {
  const correo = 'prueba+tienda2@ejemplo.test';
  pg.valor(`INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-0000000000b2', '${correo}', now())`);
  assert.notEqual(asignar({ ...BASICOS, tienda2: BASICOS.tienda }).status, 0);
  assert.notEqual(asignar({ ...BASICOS, tienda2: 'prueba+sinconfirmar@ejemplo.test' }).status, 0);
  pg.valor(`UPDATE public.refaccionarias SET es_demo = false WHERE id = 2`);
  assert.notEqual(asignar({ ...BASICOS, tienda2: correo }).status, 0);
  pg.valor(`UPDATE public.refaccionarias SET es_demo = true, nombre_comercial = 'Real' WHERE id = 2`);
  assert.notEqual(asignar({ ...BASICOS, tienda2: correo }).status, 0);
  pg.valor(`UPDATE public.refaccionarias SET nombre_comercial = 'DEMO · Sur Staging' WHERE id = 2`);
  const r = asignar({ ...BASICOS, tienda2: correo });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(asignar({ ...BASICOS, tienda2: correo }).status, 0);
  assert.equal(pg.valor(`SELECT rol FROM profiles WHERE email = '${correo}'`), 'empleado');
  assert.equal(pg.valor(`SELECT count(*) FROM personal_refaccionaria WHERE usuario_id = '00000000-0000-0000-0000-0000000000b2' AND activo AND refaccionaria_id = 2 AND rol_negocio = 'admin'`), '1');
  assert.equal(pg.valor(`SELECT count(*) FROM personal_refaccionaria WHERE usuario_id = '00000000-0000-0000-0000-0000000000b2' AND activo AND refaccionaria_id <> 2`), '0');
});

test('[roles staging] fuera de staging no asigna ningún rol', { skip: omitir }, () => {
  pg.valor(`UPDATE public.refaccionarias SET nombre_comercial = 'Refaccionaria Real' WHERE id = 1`);
  const antes = [estado(), membresias()];
  const r = asignar(BASICOS);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Esta base no es AutoTech Staging/);
  assert.deepEqual([estado(), membresias()], antes);
});
