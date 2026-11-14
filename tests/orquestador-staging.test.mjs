// Orquestador de staging sin red: credenciales reales de systemd-creds en un directorio temporal y un psql simulado
// que, a propósito, imprime la cadena de conexión para comprobar que el informe y la salida la tachan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, chmodSync, statSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanear } from '../scripts/sanear-salida.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hayCreds = (() => { try { execFileSync('systemd-creds', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// Valores ficticios armados en tiempo de ejecución para que el escáner de secretos no los confunda con reales.
const URL_FALSA = ['postgresql://postgres.xoucakowjzuqaybawgoy', 'ClaveDePrueba123@staging.invalid:5432/postgres'].join(':');
const SR_FALSA = ['sb', 'secret', 'ClaveServicioDePrueba123'].join('_');

test('sanear tacha secretos del entorno y patrones genéricos', () => {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = [b64({ alg: 'HS256' }), b64({ role: 'service_role' }), 'firmafirmafirma'].join('.');
  const linea = `a ${URL_FALSA} b ClaveDePrueba123 c ${SR_FALSA} d ${jwt} e autotech-e2e-cliente-11111111-2222-4333-8444-555555555555@example.com`;
  const s = sanear(linea, [URL_FALSA, 'ClaveDePrueba123', SR_FALSA]);
  for (const x of ['ClaveDePrueba123', SR_FALSA, jwt, 'postgresql://', '@example.com']) assert.ok(!s.includes(x), x);
  assert.equal(sanear('PASA 1: destino exclusivo'), 'PASA 1: destino exclusivo');
});

function preparar({ url = URL_FALSA, sr = SR_FALSA, sinCreds = false } = {}) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'autotech-orq-'));
  const dir = path.join(tmp, 'autotech', 'credenciales');
  execFileSync('mkdir', ['-p', dir]);
  if (!sinCreds) for (const [n, v] of [['staging_db_url', url], ['staging_service_role', sr]])
    execFileSync('systemd-creds', ['encrypt', '--user', `--name=autotech_${n}`, '--not-after=+1h', '-', path.join(dir, `${n}.cred`)], { input: v });
  // psql simulado: imprime la conexión recibida (debe tacharse) y responde lo mínimo a cada consulta.
  const bin = path.join(tmp, 'bin'); execFileSync('mkdir', ['-p', bin]);
  writeFileSync(path.join(bin, 'psql'), `#!/usr/bin/env bash
echo "argumentos: $*" >> "$(dirname "$0")/registro"; echo "entorno: host=\${PGHOST:-} clave=\${PGPASSWORD:+definida}" >> "$(dirname "$0")/registro"
args="$*"
if [[ "$args" == *cuentas_no_desactivadas* ]]; then echo BEGIN; echo '{"delivery_habilitado": 0, "cuentas_no_desactivadas": 0, "cuentas_no_bloqueadas": 0, "perfiles_privilegiados": 0, "membresias_activas": 0, "permisos_internos_vigentes": 0, "repartidores_operativos": 0, "ofertas_vigentes": 0}'; echo COMMIT; exit 0; fi
if [[ "$args" == *migraciones* ]]; then echo BEGIN; echo '{"delivery_habilitado": false}'; echo COMMIT; exit 0; fi
if [[ "$args" == *e2e_limpieza.sql* || "$args" == *"habilitado=false"* ]]; then exit 0; fi
echo f
`);
  chmodSync(path.join(bin, 'psql'), 0o755);
  return { tmp, env: { ...process.env, XDG_CONFIG_HOME: tmp, PG_BIN: bin, STAGING_DB_URL: '', E2E_SERVICE_ROLE_KEY: '', E2E_SUPABASE_URL: 'http://127.0.0.1:9' } };
}
const informes = antes => readdirSync(path.join(RAIZ, 'reportes')).filter(f => !antes.includes(f));

test('orquestador: preflight fallido detiene Delivery, verifica al final y no filtra credenciales', { skip: hayCreds ? false : 'sin systemd-creds' }, () => {
  const { tmp, env } = preparar();
  execFileSync('mkdir', ['-p', path.join(RAIZ, 'reportes')]);
  const antes = readdirSync(path.join(RAIZ, 'reportes'));
  try {
    const r = spawnSync('bash', ['scripts/staging-orquestador.sh'], { cwd: RAIZ, env, encoding: 'utf8', timeout: 120000 });
    const nuevos = informes(antes); assert.equal(nuevos.length, 1);
    const archivo = path.join(RAIZ, 'reportes', nuevos[0]);
    const informe = readFileSync(archivo, 'utf8'), salida = r.stdout + r.stderr;
    assert.equal(r.status, 1);
    assert.match(informe, /FALLA preflight/); assert.match(informe, /Omitida: la E2E Marketplace falló/);
    assert.match(informe, /Verificación final/); assert.match(informe, /\*\*Veredicto: NO APROBADA\*\*/); assert.match(informe, /Delivery apagado: si/);
    assert.match(informe, /Auth legible: no \(sin respuesta\)/);
    for (const x of ['ClaveDePrueba123', SR_FALSA, 'postgresql://']) { assert.ok(!informe.includes(x), x); assert.ok(!salida.includes(x), x); }
    // La contraseña nunca viaja como argumento de psql (visible en ps): solo por entorno de libpq.
    const registro = readFileSync(path.join(tmp, 'bin', 'registro'), 'utf8');
    assert.ok(registro.includes('entorno: host=staging.invalid clave=definida'));
    assert.ok(!registro.split('\n').filter(l => l.startsWith('argumentos:')).some(l => l.includes('ClaveDePrueba123') || l.includes('postgresql://')));
    assert.equal(statSync(archivo).mode & 0o777, 0o600);
    rmSync(archivo);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('orquestador: sin credenciales o con credencial de producción se detiene antes de cualquier conexión', { skip: hayCreds ? false : 'sin systemd-creds' }, () => {
  for (const opts of [{ sinCreds: true }, { url: 'postgresql://postgres.uiizllxjrsstefjesmny:x@db.invalid/postgres' }]) {
    const { tmp, env } = preparar(opts);
    const antes = readdirSync(path.join(RAIZ, 'reportes'));
    try {
      const r = spawnSync('bash', ['scripts/staging-orquestador.sh'], { cwd: RAIZ, env, encoding: 'utf8', timeout: 60000 });
      assert.equal(r.status, 2); assert.match(r.stderr, /ALTO/); assert.ok(!existsSync(path.join(tmp, 'bin', 'registro')), 'no debió invocar psql');
      for (const f of informes(antes)) rmSync(path.join(RAIZ, 'reportes', f));
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }
});

test('credenciales-staging.sh rechaza producción sin guardar nada', { skip: hayCreds ? false : 'sin systemd-creds' }, () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'autotech-cred-'));
  try {
    const r = spawnSync('bash', ['scripts/credenciales-staging.sh', 'guardar'], { cwd: RAIZ, env: { ...process.env, XDG_CONFIG_HOME: tmp },
      input: 'postgresql://postgres.uiizllxjrsstefjesmny:x@db/postgres\n', encoding: 'utf8' });
    assert.equal(r.status, 2); assert.match(r.stderr, /producción/);
    assert.deepEqual(readdirSync(path.join(tmp, 'autotech', 'credenciales')), []);
    const ok = spawnSync('bash', ['scripts/credenciales-staging.sh', 'guardar'], { cwd: RAIZ, env: { ...process.env, XDG_CONFIG_HOME: tmp },
      input: `${URL_FALSA}\n${SR_FALSA}\n`, encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr); assert.ok(!(ok.stdout + ok.stderr).includes('ClaveDePrueba123'));
    const est = spawnSync('bash', ['scripts/credenciales-staging.sh', 'estado'], { cwd: RAIZ, env: { ...process.env, XDG_CONFIG_HOME: tmp }, encoding: 'utf8' });
    assert.match(est.stdout, /staging_db_url: vigente/); assert.ok(!est.stdout.includes('ClaveDePrueba123'));
    // El archivo en disco está cifrado: no contiene la contraseña en claro.
    assert.ok(!readFileSync(path.join(tmp, 'autotech', 'credenciales', 'staging_db_url.cred'), 'latin1').includes('ClaveDePrueba123'));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('pg-entorno: contraseñas con comillas, @ y $ se exportan exactas sin pasar por argumentos', () => {
  const clave = "a'b\"c@d$e%f";
  const url = `postgresql://postgres.xoucakowjzuqaybawgoy:${encodeURIComponent(clave)}@aws-0.pooler.supabase.com:6543/postgres?sslmode=require`;
  const r = spawnSync('bash', ['-c', 'source scripts/pg-entorno.sh; pg_entorno_desde_url; printf "%s|%s|%s|%s|%s|%s" "$PGHOST" "$PGPORT" "$PGDATABASE" "$PGUSER" "$PGPASSWORD" "$PGSSLMODE"'],
    { cwd: RAIZ, env: { ...process.env, STAGING_DB_URL: url }, encoding: 'utf8' });
  assert.equal(r.stdout, `aws-0.pooler.supabase.com|6543|postgres|postgres.xoucakowjzuqaybawgoy|${clave}|require`);
});

test('orquestador respaldo: etiqueta inválida se detiene antes de conectar y sin generar informe E2E', { skip: hayCreds ? false : 'sin systemd-creds' }, () => {
  const { tmp, env } = preparar();
  const antes = readdirSync(path.join(RAIZ, 'reportes'));
  try {
    const r = spawnSync('bash', ['scripts/staging-orquestador.sh', 'respaldo', '../fuera'], { cwd: RAIZ, env, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 2); assert.match(r.stdout + r.stderr, /etiqueta de respaldo inválida/);
    assert.ok(!existsSync(path.join(tmp, 'bin', 'registro')), 'no debió invocar psql');
    assert.deepEqual(informes(antes), []);
    assert.ok(!(r.stdout + r.stderr).includes('ClaveDePrueba123'));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('humo anónimo: acepta lo público abierto y lo privado cerrado; falla si algo privado se abre', async () => {
  const { humo, COMPROBACIONES } = await import('../scripts/humo-anonimo-staging.mjs');
  const respuesta = (ok, status, cuerpo) => ({ ok, status, json: async () => cuerpo });
  const sano = async u => /productos|refaccionarias/.test(u) ? respuesta(true, 200, [{ id: 1 }])
    : /entregas|aceptaciones/.test(u) ? respuesta(true, 200, []) : /health/.test(u) ? respuesta(true, 200, {}) : respuesta(false, 401, {});
  const lineas = [];
  assert.equal(await humo({ anon: 'clave-anon', fetch: sano, salida: l => lineas.push(l) }), 0);
  assert.equal(lineas.at(-1), `${COMPROBACIONES.length}/${COMPROBACIONES.length} comprobaciones anónimas OK`);
  const abierto = async (u, o) => /entregas/.test(u) ? respuesta(true, 200, [{ id: 9 }]) : sano(u, o);
  assert.equal(await humo({ anon: 'clave-anon', fetch: abierto, salida: () => {} }), 1);
  await assert.rejects(humo({ url: 'https://uiizllxjrsstefjesmny.supabase.co', anon: 'x', fetch: sano }));
});

test('validar-ensayo: solo una transacción que nunca se confirma, dentro de supabase/staging/ensayos', async () => {
  const { validarEnsayo, rutaPermitida } = await import('../scripts/validar-ensayo.mjs');
  for (const malo of ['BEGIN; SELECT 1; COMMIT; -- ENSAYO_OK', 'BEGIN; SELECT 1; end -- ENSAYO_OK', 'SELECT 1; -- ENSAYO_OK',
    'BEGIN; ROLLBACK; BEGIN; SELECT 1; -- ENSAYO_OK', 'BEGIN;\n\\! touch x\n-- ENSAYO_OK', "BEGIN; PREPARE TRANSACTION 'x'; -- ENSAYO_OK",
    'BEGIN; SAVEPOINT a; -- ENSAYO_OK', 'BEGIN; START TRANSACTION; -- ENSAYO_OK', 'BEGIN; SELECT 1;'])
    assert.notEqual(validarEnsayo(malo), null, malo);
  // COMMIT dentro de cuerpos con dólar o cadenas no es una sentencia (y en un bloque explícito Postgres lo prohíbe).
  assert.equal(validarEnsayo("BEGIN; CREATE TEMP TABLE t(x int) ON COMMIT DROP; SELECT 'COMMIT; END'; DO $f$ BEGIN NULL; END $f$; -- ENSAYO_OK"), null);
  assert.equal(rutaPermitida('/tmp/x.sql'), null);
  assert.equal(rutaPermitida('supabase/migrations/20261129_operaciones_repartidores.sql'), null);
  assert.equal(rutaPermitida('supabase/staging/ensayos/../../migrations/x.sql'), null);
  assert.ok(rutaPermitida('supabase/staging/ensayos/ensayo_20261129.sql'));
});

test('cuentas-navegador: «mostrar» nunca imprime credenciales fuera de una terminal interactiva', { skip: hayCreds ? false : 'sin systemd-creds' }, () => {
  const { tmp, env } = preparar();
  try {
    execFileSync('systemd-creds', ['encrypt', '--user', '--name=autotech_navegador_cuentas', '--not-after=+1h', '-',
      path.join(tmp, 'autotech', 'credenciales', 'navegador_cuentas.cred')], { input: '[{"papel":"cliente","correo":"x","contrasena":"SecretoNavegador123"}]' });
    const r = spawnSync('bash', ['scripts/staging-orquestador.sh', 'cuentas-navegador', 'mostrar'], { cwd: RAIZ, env, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 2); assert.match(r.stderr, /solo funciona en tu terminal/);
    assert.ok(!(r.stdout + r.stderr).includes('SecretoNavegador123'));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('cuentas-navegador: crear arma 3 papeles con permisos mínimos, sin permisos internos, cifra y nunca imprime contraseñas', async () => {
  const { crear, PAPELES } = await import('../scripts/cuentas-navegador-staging.mjs');
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'autotech-nav-'));
  const llamadas = []; let n = 0, cifrado = null; const lineas = [];
  const fetch = async (url, op) => {
    const cuerpo = op.body ? JSON.parse(op.body) : null; llamadas.push({ ruta: new URL(url).pathname, cuerpo });
    const datos = new URL(url).pathname === '/auth/v1/admin/users' ? { id: `00000000-0000-4000-8000-00000000000${++n}` } : {};
    return { ok: true, status: 200, json: async () => datos };
  };
  const env = { HOME: tmp, XDG_CONFIG_HOME: tmp, E2E_SUPABASE_URL: 'https://xoucakowjzuqaybawgoy.supabase.co',
    E2E_SUPABASE_ANON_KEY: 'sb_publishable_prueba', E2E_SERVICE_ROLE_KEY: 'sb_secret_prueba', STAGING_DB_URL: 'postgresql://x.xoucakowjzuqaybawgoy:y@h/db' };
  try {
    assert.equal(await crear({ env, fetch, salida: (l) => lineas.push(l), cifrar: (destino, texto) => { cifrado = { destino, texto }; execFileSync('mkdir', ['-p', path.dirname(destino)]); writeFileSync(destino, 'x'); } }), 0);
    const cuentas = JSON.parse(cifrado.texto);
    assert.deepEqual(cuentas.map((c) => c.papel), PAPELES.map((p) => p.rol));
    assert.ok(cuentas.every((c) => /^autotech-e2e-(cliente|tienda|prestador)-[0-9a-f-]{36}@example\.com$/.test(c.correo) && c.contrasena.length >= 40));
    for (const c of cuentas) assert.ok(!lineas.join('\n').includes(c.contrasena), 'la contraseña no se imprime');
    const ids = Object.fromEntries(cuentas.map((c, i) => [c.papel, `00000000-0000-4000-8000-00000000000${i + 1}`]));
    const pr = llamadas.filter((l) => l.ruta === '/rest/v1/personal_refaccionaria');
    const pe = llamadas.filter((l) => l.ruta === '/rest/v1/personal_establecimiento');
    const op = llamadas.filter((l) => l.ruta === '/rest/v1/operadores_internos');
    assert.deepEqual(pr.map((l) => [l.cuerpo.usuario_id, l.cuerpo.refaccionaria_id]), [[ids.tienda, 1]]);
    assert.deepEqual(pe.map((l) => [l.cuerpo.usuario_id, l.cuerpo.establecimiento_id]), [[ids.prestador, 1]]);
    // Nunca registra permisos internos: atribuiría el otorgamiento a quien no lo hizo.
    assert.deepEqual(op, []);
    assert.ok(llamadas.some((l) => l.ruta === '/rest/v1/auditoria_administrativa' && l.cuerpo.accion === 'qa_navegador_preparacion'));
    const perfiles = llamadas.filter((l) => l.ruta === '/rest/v1/profiles').map((l) => l.cuerpo.rol);
    assert.ok(!perfiles.includes('superadmin'), 'ninguna identidad es superadmin');
    // Segunda vez con la credencial aún presente: se niega a duplicar.
    assert.equal(await crear({ env, fetch, salida: () => {}, cifrar: () => {} }), 2);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('cuentas-navegador: limpiar revoca sesiones, aplica e2e_limpieza y borra la credencial', async () => {
  const { limpiar } = await import('../scripts/cuentas-navegador-staging.mjs');
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'autotech-nav-'));
  const bin = path.join(tmp, 'bin'); execFileSync('mkdir', ['-p', bin, path.join(tmp, 'autotech', 'credenciales')]);
  writeFileSync(path.join(bin, 'psql'), '#!/usr/bin/env bash\necho "$*" >> "$(dirname "$0")/registro"\n'); chmodSync(path.join(bin, 'psql'), 0o755);
  const cred = path.join(tmp, 'autotech', 'credenciales', 'navegador_cuentas.cred'); writeFileSync(cred, 'x');
  try {
    const env = { HOME: tmp, XDG_CONFIG_HOME: tmp, PG_BIN: bin, STAGING_DB_URL: 'postgresql://x.xoucakowjzuqaybawgoy:y@h/db' };
    assert.equal(await limpiar({ env, salida: () => {} }), 0);
    const registro = readFileSync(path.join(bin, 'registro'), 'utf8');
    assert.match(registro, /privado\.bloquear_acceso/); assert.match(registro, /e2e_limpieza\.sql/);
    assert.ok(!existsSync(cred));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
