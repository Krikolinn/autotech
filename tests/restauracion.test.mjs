// Fase 6: ensayo de restauración REAL y aislado (local). Respalda un clúster con la cadena completa y datos, lo
// restaura en un clúster vacío distinto y comprueba esquema, privilegios, conteos por tabla y una consulta con RLS.
// Mide el tiempo de restauración local. No toca staging ni producción.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buscarBinarios, crearPostgresLocal } from './helpers/postgres-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fuente = readFileSync(path.join(RAIZ, 'tests/salud-operativa.test.mjs'), 'utf8');
const CADENA = [...fuente.matchAll(/^  '([^']+\.sql)',$/gm)].map(m => path.join(RAIZ, m[1]));
const HUELLA = readFileSync(path.join(RAIZ, 'tests/cadena-reversion.test.mjs'), 'utf8').match(/const HUELLA = `([\s\S]*?)`;/)[1].replaceAll('\\n', '\n');
const binarios = buscarBinarios(), skip = binarios ? false : 'Faltan binarios PostgreSQL: no cuenta como aprobada.';
let origen, destino, dir;
const conexion = pg => ['-h', '127.0.0.1', '-p', String(pg.puerto), '-U', 'postgres'];
const CONTEOS = `SELECT string_agg(t||'='||n, E'\\n' ORDER BY t) FROM (SELECT c.oid::regclass::text t,
 (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) n FROM %s', c.oid::regclass), false, true, '')))[1]::text n
 FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname IN ('public','privado','auth','storage') AND c.relkind='r') x;`;

before(async () => {
  if (skip) return;
  dir = mkdtempSync(path.join(os.tmpdir(), 'autotech-respaldo-'));
  [origen, destino] = await Promise.all([crearPostgresLocal({ binarios, archivos: CADENA }), crearPostgresLocal({ binarios, archivos: [] })]);
  origen.valor(`${readFileSync(path.join(RAIZ, 'tests/sql/datos-checkout.sql'), 'utf8')}
   INSERT INTO auth.users(id,email) VALUES('00000000-0000-0000-0000-0000000000aa','cliente@local.test');
   INSERT INTO public.pedidos(id,user_id,estado) VALUES(900,'00000000-0000-0000-0000-0000000000aa','En proceso');
   INSERT INTO public.economia_parametros(clave,valor,creado_por) VALUES('seguro_entrega',5,'00000000-0000-0000-0000-0000000000aa');`);
});
after(() => { origen?.detener(); destino?.detener(); if (dir) rmSync(dir, { recursive: true, force: true }); });

test('respaldo → restauración en clúster vacío: esquema, privilegios, datos y RLS idénticos', { skip }, () => {
  const archivo = path.join(dir, 'autotech.dump');
  // Roles del clúster primero (en Supabase existen de antemano); luego el respaldo lógico completo.
  const roles = execFileSync(path.join(binarios, 'pg_dumpall'), [...conexion(origen), '--roles-only'], { encoding: 'utf8' })
    .split('\n').filter(l => !/ROLE postgres\b/.test(l)).join('\n');
  assert.ok(destino.ejecutar(roles).ok);
  execFileSync(path.join(binarios, 'pg_dump'), [...conexion(origen), '-d', 'postgres', '-Fc', '-f', archivo]);
  assert.ok(statSync(archivo).size > 10000, 'respaldo no vacío');
  const inicio = process.hrtime.bigint();
  execFileSync(path.join(binarios, 'pg_restore'), [...conexion(destino), '-d', 'postgres', '--exit-on-error', '--no-owner', '--role=postgres', archivo], { stdio: 'pipe' });
  const segundos = Number(process.hrtime.bigint() - inicio) / 1e9;
  // Equivalencias exactas y acotadas: una ACL solo del dueño se restaura como NULL (= predeterminada del dueño) y
  // PostgreSQL vuelve a parentizar los CHECK al recrearlos. Cualquier otra diferencia hace fallar la prueba.
  const normalizar = x => x.startsWith('rel ') ? x.replace(/ (postgres=arwdDxtm\/postgres|postgres=rwU\/postgres)$/, ' ')
    : x.startsWith('con ') ? x.replace(/[()]/g, '') : x;
  const h = pg => pg.valor(`SET search_path=''; ${HUELLA}`).split('\n').map(normalizar);
  const [a, b] = [h(origen), h(destino)];
  assert.deepEqual({ sobran: b.filter(x => !a.includes(x)), faltan: a.filter(x => !b.includes(x)) }, { sobran: [], faltan: [] }, 'esquema y privilegios');
  assert.equal(destino.valor(CONTEOS), origen.valor(CONTEOS), 'conteo por tabla');
  // La restauración funciona, no solo existe: RLS y una RPC de lectura responden igual.
  const comoCliente = "BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-0000000000aa'; SELECT count(*) FROM public.pedidos; COMMIT;";
  assert.equal(destino.ejecutar(comoCliente).salida, origen.ejecutar(comoCliente).salida);
  assert.equal(destino.valor("SELECT habilitado FROM privado.ajustes_delivery;"), 'f');
  console.log(`# restauración local en ${segundos.toFixed(2)} s, respaldo de ${statSync(archivo).size} bytes`);
});
