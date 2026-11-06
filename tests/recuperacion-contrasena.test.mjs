/* ============================================
   AUTOTECH PRO — tests/recuperacion-contrasena.test.mjs
   Recuperación de contraseña: reglas puras (auth-core.js) y el adaptador real
   (auth.js) con un cliente de Supabase simulado.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { leerRetornoAuth, validarCorreo, validarNuevaContrasena, mensajeErrorAuth, LONGITUD_MINIMA_CONTRASENA } from '../auth-core.js';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));

// ── Reglas puras ──

test('[recuperación] leerRetornoAuth distingue enlace de recuperación, error y nada', () => {
  assert.deepEqual(leerRetornoAuth('#access_token=abc&refresh_token=r&type=recovery&expires_in=3600'), { tipo: 'recuperacion' });
  const expirado = leerRetornoAuth('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  assert.equal(expirado.tipo, 'error');
  assert.equal(expirado.codigo, 'otp_expired');
  assert.match(expirado.mensaje, /expiró/);
  assert.doesNotMatch(expirado.mensaje, /invalid|Email link/, 'sin texto técnico en inglés');
  for (const hash of ['', '#', '#catalogo', '#type=recovery', '#access_token=abc&type=signup', undefined, null]) {
    assert.deepEqual(leerRetornoAuth(hash), { tipo: null }, String(hash));
  }
});

test('[recuperación] validaciones de correo y contraseña nueva', () => {
  assert.equal(validarCorreo('persona@correo.mx'), null);
  for (const malo of ['', '   ', 'sin-arroba', 'a@b', null]) assert.ok(validarCorreo(malo), String(malo));
  const larga = 'x'.repeat(LONGITUD_MINIMA_CONTRASENA);
  assert.equal(validarNuevaContrasena(larga, larga), null);
  assert.equal(validarNuevaContrasena(' espacio con frase ', ' espacio con frase '), null, 'los espacios cuentan');
  assert.match(validarNuevaContrasena('corta', 'corta'), /al menos 8/);
  assert.match(validarNuevaContrasena(larga, larga + 'x'), /no coinciden/);
  assert.match(validarNuevaContrasena('        ', '        '), /espacios/);
  assert.match(validarNuevaContrasena('x'.repeat(73), 'x'.repeat(73)), /72/);
  assert.match(validarNuevaContrasena('', ''), /Escribe/);
});

test('[recuperación] mensajeErrorAuth no expone texto técnico ni si el correo existe', () => {
  assert.equal(mensajeErrorAuth({ code: 'invalid_credentials', message: 'Invalid login credentials', status: 400 }), 'Correo o contraseña incorrectos.');
  assert.match(mensajeErrorAuth({ code: 'same_password', message: 'New password should be different from the old password.' }), /distinta/);
  assert.match(mensajeErrorAuth({ code: 'weak_password', message: 'Password is known to be weak' }), /débil/);
  assert.match(mensajeErrorAuth({ code: 'over_email_send_rate_limit', status: 429 }), /demasiados intentos/);
  assert.match(mensajeErrorAuth({ name: 'AuthSessionMissingError', message: 'Auth session missing!' }), /expiró/);
  assert.match(mensajeErrorAuth(new TypeError('Failed to fetch')), /conexión/);
  assert.doesNotMatch(mensajeErrorAuth({ message: 'relation auth.users does not exist' }), /relation|auth\.users/);
});

// ── Adaptador real con Supabase simulado ──

function crearElemento(id) {
  const clases = new Set(['nueva-contrasena-modal', 'form-recuperar', 'recuperar-aviso', 'auth-modal'].includes(id) ? ['hidden'] : []);
  return {
    id, value: '', textContent: '', innerHTML: '', disabled: false,
    classList: {
      add: (...n) => n.forEach((x) => clases.add(x)),
      remove: (...n) => n.forEach((x) => clases.delete(x)),
      contains: (n) => clases.has(n),
      toggle(n, f) { const on = f === undefined ? !clases.has(n) : Boolean(f); if (on) clases.add(n); else clases.delete(n); return on; },
    },
    focus() {}, setAttribute() {}, addEventListener() {},
  };
}

async function conAuthAislado({ retorno = { tipo: null }, respuestas = {} }, verificar) {
  const temporal = await mkdtemp(join(tmpdir(), 'autotech-auth-'));
  const fuente = (await readFile(join(RAIZ, 'auth.js'), 'utf8')).replace(/\.\/(app|logistics-core|auth-core|comprobante-core)\.js/g, './$1.mjs');
  await Promise.all([
    writeFile(join(temporal, 'auth.mjs'), fuente),
    writeFile(join(temporal, 'dialogos.js'), await readFile(join(RAIZ, 'dialogos.js'), 'utf8')),
    writeFile(join(temporal, 'ui-sistema-diseno.js'), await readFile(join(RAIZ, 'ui-sistema-diseno.js'), 'utf8')),
    writeFile(join(temporal, 'auth-core.mjs'), await readFile(join(RAIZ, 'auth-core.js'), 'utf8')),
    writeFile(join(temporal, 'logistics-core.mjs'), await readFile(join(RAIZ, 'logistics-core.js'), 'utf8')),
    writeFile(join(temporal, 'comprobante-core.mjs'), (await readFile(join(RAIZ, 'comprobante-core.js'), 'utf8')).replace('./logistics-core.js', './logistics-core.mjs')),
    writeFile(join(temporal, 'app.mjs'), `
      export const llamadas = [];
      export const toasts = [];
      export const respuestas = ${JSON.stringify(respuestas)};
      export let oyente = null;
      export const RETORNO_AUTH = ${JSON.stringify(retorno)};
      export function showToast(mensaje, tipo) { toasts.push({ mensaje, tipo }); }
      const responder = (n) => ({ data: {}, error: respuestas[n] ?? null });
      export const supabaseClient = {
        auth: {
          async resetPasswordForEmail(email, opciones) { llamadas.push(['reset', email, opciones]); return responder('reset'); },
          async updateUser(datos) { llamadas.push(['updateUser', datos]); return responder('updateUser'); },
          async signOut(opciones) { llamadas.push(['signOut', opciones]); return responder('signOut'); },
          async getSession() { return { data: { session: null } }; },
          async getUser() { return { data: { user: null }, error: null }; },
          onAuthStateChange(fn) { oyente = fn; return { data: { subscription: { unsubscribe() {} } } }; },
        },
        from() { throw new Error('no se esperan consultas'); },
      };
      export function __disparar(evento) { oyente?.(evento, null); }
    `),
  ]);
  const elementos = new Map();
  const elemento = (id) => { if (!elementos.has(id)) elementos.set(id, crearElemento(id)); return elementos.get(id); };
  const previos = ['window', 'document', 'history', 'sessionStorage'].map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]);
  const historial = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: { location: { origin: 'http://127.0.0.1:5501', pathname: '/index.html', search: '', reload() {} }, dispatchEvent() {} } });
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: { getElementById: elemento } });
  Object.defineProperty(globalThis, 'history', { configurable: true, writable: true, value: { replaceState: (...a) => historial.push(a) } });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, writable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
  try {
    const modulo = await import(`${pathToFileURL(join(temporal, 'auth.mjs')).href}?c=${Math.random()}`);
    const app = await import(pathToFileURL(join(temporal, 'app.mjs')).href);
    await verificar({ modulo, app, elemento, historial });
  } finally {
    for (const [n, d] of previos) { if (d) Object.defineProperty(globalThis, n, d); else delete globalThis[n]; }
    await rm(temporal, { recursive: true, force: true });
  }
}

test('[recuperación] solicitar enlace: redirige a esta página y responde igual exista o no la cuenta', async () => {
  await conAuthAislado({}, async ({ modulo, app, elemento }) => {
    elemento('recuperar-email').value = 'malo';
    await modulo.solicitarRecuperacion();
    assert.equal(app.llamadas.length, 0, 'un correo inválido no llega a Supabase');

    elemento('recuperar-email').value = '  persona@correo.mx ';
    await modulo.solicitarRecuperacion();
    assert.deepEqual(app.llamadas[0], ['reset', 'persona@correo.mx', { redirectTo: 'http://127.0.0.1:5501/index.html' }]);
    assert.match(elemento('recuperar-aviso').textContent, /Si existe una cuenta con ese correo/);
    assert.equal(elemento('recuperar-aviso').classList.contains('hidden'), false);
  });
});

test('[recuperación] límite de envíos: mensaje comprensible', async () => {
  await conAuthAislado({ respuestas: { reset: { code: 'over_email_send_rate_limit', status: 429, message: 'email rate limit exceeded' } } }, async ({ modulo, app, elemento }) => {
    elemento('recuperar-email').value = 'persona@correo.mx';
    await modulo.solicitarRecuperacion();
    assert.match(app.toasts.at(-1).mensaje, /demasiados intentos/);
  });
});

test('[recuperación] PASSWORD_RECOVERY abre el diálogo; guardar valida, actualiza y cierra otras sesiones', async () => {
  await conAuthAislado({}, async ({ modulo, app, elemento }) => {
    await modulo.verificarSesionInicial();
    app.__disparar('PASSWORD_RECOVERY');
    assert.equal(elemento('nueva-contrasena-modal').classList.contains('hidden'), false);

    elemento('nueva-contrasena').value = 'corta';
    elemento('nueva-contrasena-confirmar').value = 'corta';
    await modulo.guardarNuevaContrasena();
    assert.equal(app.llamadas.length, 0, 'una contraseña inválida no llega a Supabase');

    elemento('nueva-contrasena').value = 'frase segura 2026';
    elemento('nueva-contrasena-confirmar').value = 'frase segura 2026';
    await modulo.guardarNuevaContrasena();
    assert.deepEqual(app.llamadas, [['updateUser', { password: 'frase segura 2026' }], ['signOut', { scope: 'others' }]]);
    assert.equal(elemento('nueva-contrasena-modal').classList.contains('hidden'), true);
    assert.equal(elemento('nueva-contrasena').value, '', 'el campo se limpia');
    assert.match(app.toasts.at(-1).mensaje, /se actualizó/);
  });
});

test('[recuperación] sesión de recuperación vencida al guardar: no cierra el diálogo y explica qué hacer', async () => {
  await conAuthAislado({ respuestas: { updateUser: { name: 'AuthSessionMissingError', message: 'Auth session missing!' } } }, async ({ modulo, app, elemento }) => {
    elemento('nueva-contrasena-modal').classList.remove('hidden');
    elemento('nueva-contrasena').value = 'frase segura 2026';
    elemento('nueva-contrasena-confirmar').value = 'frase segura 2026';
    await modulo.guardarNuevaContrasena();
    assert.equal(app.llamadas.some(([n]) => n === 'signOut'), false);
    assert.equal(elemento('nueva-contrasena-modal').classList.contains('hidden'), false);
    assert.match(app.toasts.at(-1).mensaje, /expiró/);
  });
});

test('[recuperación] enlace expirado: limpia la URL, abre «Olvidé mi contraseña» y lo explica', async () => {
  const retorno = leerRetornoAuth('#error=access_denied&error_code=otp_expired&error_description=x');
  await conAuthAislado({ retorno }, async ({ modulo, app, elemento, historial }) => {
    await modulo.verificarSesionInicial();
    assert.deepEqual(historial.at(-1), [null, '', '/index.html']);
    assert.equal(elemento('form-recuperar').classList.contains('hidden'), false);
    assert.match(app.toasts.at(-1).mensaje, /expiró/);
  });
});
