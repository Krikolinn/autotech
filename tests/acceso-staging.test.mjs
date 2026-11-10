import { test } from 'node:test';
import assert from 'node:assert/strict';
import puerta, { crearSesion, sesionValida, igualesEnTiempoConstante } from '../despliegue/acceso-staging.js';
import { readFileSync } from 'node:fs';

const env = { STAGING_CLAVE: 'clave-de-prueba-larga-123456', STAGING_FIRMA: 'f'.repeat(40),
  ASSETS: { fetch: async () => new Response('<html>AutoTech</html>', { headers: { 'Content-Type': 'text/html' } }) } };
const pedir = (ruta, init = {}) => puerta.fetch(new Request('https://autotech-staging.ejemplo.workers.dev' + ruta, init), env);

test('sin sesión no se entrega ningún archivo: HTML redirige al acceso y lo demás responde 401', async () => {
  for (const ruta of ['/', '/index.html', '/app.js?v=abc', '/version.json', '/privacidad.html', '/%2e%2e/index.html']) {
    const html = await pedir(ruta, { headers: { Accept: 'text/html' } });
    const otro = await pedir(ruta);
    assert.ok([303, 401].includes(html.status), ruta);
    assert.equal(otro.status, 401, ruta);
    assert.doesNotMatch(await otro.text(), /AutoTech<\/html>/);
  }
});
test('clave incorrecta rechazada; correcta crea cookie HttpOnly, Secure, SameSite=Strict y __Host-', async () => {
  const mala = await pedir('/__acceso', { method: 'POST', body: new URLSearchParams({ clave: 'otra' }) });
  assert.equal(mala.status, 401); assert.equal(mala.headers.get('Set-Cookie'), null);
  const buena = await pedir('/__acceso', { method: 'POST', body: new URLSearchParams({ clave: env.STAGING_CLAVE }) });
  assert.equal(buena.status, 303);
  const cookie = buena.headers.get('Set-Cookie');
  assert.match(cookie, /^__Host-autotech_staging=\d+\.[\w-]+; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict$/);
  const valor = cookie.split(';')[0];
  const con = await pedir('/app.js', { headers: { Cookie: valor } });
  assert.equal(con.status, 200); assert.equal(con.headers.get('X-Robots-Tag'), 'noindex, nofollow');
});
test('cookie alterada, vencida o firmada con otro secreto no sirve', async () => {
  const s = await crearSesion(env.STAGING_FIRMA);
  assert.equal(await sesionValida(s, env.STAGING_FIRMA), true);
  assert.equal(await sesionValida(s.replace(/.$/, c => c === 'A' ? 'B' : 'A'), env.STAGING_FIRMA), false);
  assert.equal(await sesionValida(s, 'g'.repeat(40)), false);
  assert.equal(await sesionValida(s, env.STAGING_FIRMA, Date.now() + 13 * 3600e3), false);
  assert.equal(await sesionValida('9999999999.x', env.STAGING_FIRMA), false);
  assert.equal(await sesionValida(undefined, env.STAGING_FIRMA), false);
});
test('sin secretos robustos el entorno queda cerrado; HTTP plano rechazado', async () => {
  const r = await puerta.fetch(new Request('https://x.workers.dev/'), { ...env, STAGING_CLAVE: 'corta' });
  assert.equal(r.status, 503);
  const http = await puerta.fetch(new Request('http://x.workers.dev/'), env);
  assert.equal(http.status, 403);
  assert.equal(igualesEnTiempoConstante('abc', 'abd'), false); assert.equal(igualesEnTiempoConstante('abc', 'abc'), true);
});
test('wrangler: staging pasa todo por el Worker y sin URL de vista previa; producción sigue estática', () => {
  const w = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(w.main, undefined);
  assert.equal(w.env.staging.main, './despliegue/acceso-staging.js');
  assert.equal(w.env.staging.assets.run_worker_first, true);
  assert.equal(w.env.staging.preview_urls, false);
  const fuente = readFileSync(new URL('../despliegue/acceso-staging.js', import.meta.url), 'utf8');
  assert.doesNotMatch(fuente, /STAGING_CLAVE\s*[:=]\s*['"]/); // la clave nunca está en el código
});

test('wrangler: el piloto es privado, solo en el dominio propio y con la puerta de acceso', async () => {
  const w = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  const p = w.env.piloto;
  assert.equal(p.main, './despliegue/acceso-staging.js');
  assert.equal(p.assets.run_worker_first, true);
  assert.equal(p.workers_dev, false);
  assert.equal(p.preview_urls, false);
  assert.deepEqual(p.routes, [{ pattern: 'autotechmx.com', custom_domain: true }]);
  assert.equal(p.vars.ACCESO_ENTORNO, 'piloto');
  const pagina = await puerta.fetch(new Request('https://autotechmx.com/'), { ...env, ACCESO_ENTORNO: 'piloto' });
  assert.notEqual(pagina.status, 200);
  const acceso = await puerta.fetch(new Request('https://autotechmx.com/__acceso'), { ...env, ACCESO_ENTORNO: 'piloto' });
  assert.match(await acceso.text(), /AutoTech · piloto privado/);
});
