// AT-QA-2 · Ejecutor de QA en navegador: solo staging, red vigilada y credenciales aisladas de los recorridos editables.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validarFrontend, hostPermitido } from '../scripts/qa-navegador/ejecutor.mjs';
import { RECORRIDOS } from '../scripts/qa-navegador/recorridos.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (r) => readFileSync(path.join(RAIZ, r), 'utf8');
const STAGING = 'https://xoucakowjzuqaybawgoy.supabase.co';
const PROD = ['uiizllxjrs', 'stefjesmny'].join('');
const hayCreds = (() => { try { execFileSync('systemd-creds', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('[qa-navegador] solo acepta un frontend local que apunte únicamente a staging', () => {
  const config = `export const CONFIG_SUPABASE = {"url":"${STAGING}"}`;
  validarFrontend('http://127.0.0.1:5600', config);
  validarFrontend('http://localhost:5600', config);
  for (const url of ['https://autotech.mx', 'http://192.168.1.5:5600', 'http://127.0.0.1.nip.io:5600', 'https://127.0.0.1:5600'])
    assert.throws(() => validarFrontend(url, config), /local/, url);
  assert.throws(() => validarFrontend('http://127.0.0.1:5600', `{"url":"https://${PROD}.supabase.co"}`), /staging/);
  assert.throws(() => validarFrontend('http://127.0.0.1:5600', `${config} // respaldo ${PROD}`), /staging/);
  assert.throws(() => validarFrontend('http://127.0.0.1:5600', '{"url":"https://otroproyecto0000000000.supabase.co"}'), /staging/);
});

test('[qa-navegador] la red bloquea producción y cualquier otro proyecto de Supabase', () => {
  const f = 'http://127.0.0.1:5600';
  for (const url of [`https://${PROD}.supabase.co/rest/v1/x`, `wss://${PROD}.supabase.co/realtime/v1`, 'https://otroproyecto0000000000.supabase.co/auth/v1/token',
    `https://cdn.ejemplo.mx/?ref=${PROD}`]) assert.equal(hostPermitido(url, f), false, url);
  for (const url of [`${STAGING}/auth/v1/token`, 'wss://xoucakowjzuqaybawgoy.supabase.co/realtime/v1', `${f}/app.js`, 'https://cdnjs.cloudflare.com/x.css', 'data:image/png;base64,AA'])
    assert.equal(hostPermitido(url, f), true, url);
});

test('[qa-navegador] los recorridos editables no tocan credenciales ni el descifrado', () => {
  const recorridos = leer('scripts/qa-navegador/recorridos.mjs');
  assert.doesNotMatch(recorridos, /^\s*import\s|\bimport\(|\brequire\(/m, 'sin imports: solo reciben la página');
  assert.doesNotMatch(recorridos, /systemd-creds|contrasena|password|\.cred\b|login-pass|signInWithPassword|service_role|process\.env/i);
  assert.deepEqual(Object.keys(RECORRIDOS).sort(), ['cliente', 'prestador', 'tienda'], 'sin recorrido de operador hasta una concesión legítima');
  const ejecutor = leer('scripts/qa-navegador/ejecutor.mjs');
  // La página que recibe el recorrido se construye sin la cuenta.
  assert.match(ejecutor, /recorridos\[papel\]\(crearPagina\(nav, \{ carpeta, papel, registrar \}\)\)/);
  // Recorridos del video: tampoco tocan credenciales; la grabación empieza después del inicio de sesión.
  const video = leer('scripts/qa-navegador/recorridos-video.mjs');
  assert.doesNotMatch(video, /^\s*import\s|\bimport\(|\brequire\(/m);
  assert.doesNotMatch(video, /systemd-creds|contrasena|password|\.cred\b|login-pass|signInWithPassword|service_role|process\.env/i);
  assert.ok(ejecutor.indexOf('const grabacion = process.env.QA_GRABAR') > ejecutor.indexOf("registrar('inicio de sesión', 'PASA'"), 'graba solo con la sesión ya iniciada');
  assert.match(ejecutor, /'cuenta demo'/, 'la grabación enmascara el correo temporal');
  // La contraseña solo viaja por CDP al campo del formulario y a la lista de secretos que se tachan.
  const usos = ejecutor.split('\n').filter((l) => /\.contrasena\b/.test(l));
  assert.equal(usos.length, 2);
  assert.ok(usos.some((l) => /Input\.insertText', \{ text: cuenta\.contrasena \}/.test(l)));
  assert.ok(usos.some((l) => /secretos = cuentas\.flatMap/.test(l)));
  assert.doesNotMatch(ejecutor, /console\.(log|error)\([^)]*cuenta/);
});

test('[qa-navegador] ejecutar corre sin credenciales de base de datos ni service_role en el entorno', () => {
  const orq = leer('scripts/staging-orquestador.sh');
  const bloque = orq.slice(orq.indexOf('if [[ "${1:-}" == qa-navegador && "${2:-}" == ejecutar ]]'), orq.indexOf('descifrar() {'));
  assert.ok(bloque.length > 100, 'el modo ejecutar va antes de descifrar las credenciales de staging');
  assert.match(bloque, /env -u STAGING_DB_URL -u E2E_SERVICE_ROLE_KEY QA_FRONTEND=/);
  assert.match(bloque, /--bind 127\.0\.0\.1/);
  assert.match(bloque, /grep -rqF uiizllxjrsstefjesmny dist-staging/);
  assert.match(bloque, /sanear-salida\.mjs/);
  assert.doesNotMatch(bloque, /systemd-creds decrypt/);
});

test('[qa-navegador] sin cuentas vigentes se detiene antes de empaquetar o conectar', { skip: hayCreds ? false : 'sin systemd-creds' }, () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'autotech-qa-'));
  try {
    const env = { ...process.env, XDG_CONFIG_HOME: tmp, PG_BIN: path.join(tmp, 'bin'), STAGING_DB_URL: '', E2E_SERVICE_ROLE_KEY: '' };
    const r = spawnSync('bash', ['scripts/staging-orquestador.sh', 'qa-navegador', 'ejecutar'], { cwd: RAIZ, env, encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /No hay cuentas temporales vigentes/);
    assert.doesNotMatch(r.stderr, /credenciales de staging/, 'no necesita ni intenta las credenciales de la base');
    const u = spawnSync('bash', ['scripts/staging-orquestador.sh', 'qa-navegador', 'borrar'], { cwd: RAIZ, env, encoding: 'utf8', timeout: 30000 });
    assert.notEqual(u.status, 0);
    assert.ok(!existsSync(path.join(tmp, 'bin', 'registro')));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
