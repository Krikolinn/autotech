// Verifica que un respaldo de staging sea recuperable: lo restaura en un Postgres efímero local (aislado, sin red) y
// escribe el conteo de filas por tabla de public y privado en JSON. El conteo se compara después con el de staging.
// Uso: node scripts/verificar-respaldo.mjs respaldos/<archivo>.dump > respaldos/<archivo>.conteos.json
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { buscarBinarios, crearPostgresLocal } from '../tests/helpers/postgres-local.mjs';

const archivo = process.argv[2];
if (!archivo || !statSync(archivo).isFile()) { console.error('Indica el archivo .dump'); process.exit(2); }
const binarios = buscarBinarios();
if (!binarios) { console.error('Faltan binarios de PostgreSQL'); process.exit(2); }
const pg = await crearPostgresLocal({ binarios, archivos: [] });
try {
  // Roles y extensiones que las tablas y políticas referencian; lo exclusivo de la plataforma (cron, vault) no aplica.
  pg.valor(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
  END $$;
  -- pg_restore -n no crea los esquemas filtrados: se crean antes.
  CREATE SCHEMA IF NOT EXISTS privado; CREATE SCHEMA IF NOT EXISTS auth; CREATE SCHEMA IF NOT EXISTS storage; CREATE SCHEMA IF NOT EXISTS extensions; SELECT 1;`);
  let errores = 0;
  try {
    execFileSync(`${binarios}/pg_restore`, ['-h', '127.0.0.1', '-p', String(pg.puerto), '-U', 'postgres', '-d', 'postgres',
      '--no-owner', '--no-privileges', '-n', 'public', '-n', 'privado', '-n', 'auth', '-n', 'storage', '-n', 'extensions', archivo], { stdio: 'pipe' });
  } catch (e) {
    errores = (String(e.stderr).match(/^pg_restore: error:/gm) || []).length;
  }
  const conteos = JSON.parse(pg.valor(`SELECT coalesce(jsonb_object_agg(t, n),'{}')::text FROM (SELECT c.oid::regclass::text t,
    (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) n FROM %s', c.oid::regclass), false, true, '')))[1]::text::bigint n
    FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname IN ('public','privado') AND c.relkind='r') x;`));
  process.stdout.write(JSON.stringify({ archivo, bytes: statSync(archivo).size, errores_restauracion: errores, tablas: Object.keys(conteos).length, conteos }, null, 1) + '\n');
} finally { pg.detener(); }
