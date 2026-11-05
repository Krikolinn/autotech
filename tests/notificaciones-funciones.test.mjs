import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHmac, webcrypto } from 'node:crypto';
import * as core from '../notificaciones-core.js';

const baseEnv = { NOTIF_CRON_SECRET: 'cron-local', NOTIF_PROVEEDOR: 'resend', NOTIF_CORREO_ACTIVO: 'true', RESEND_API_KEY: 'api-local', NOTIF_REMITENTE: 'AutoTech <avisos@example.test>', NOTIF_APP_URL: 'https://app.example.test', SUPABASE_URL: 'https://local.invalid', SUPABASE_SERVICE_ROLE_KEY: 'service-local', RESEND_WEBHOOK_SECRET: 'whsec_' + Buffer.from('secreto-local-webhook').toString('base64') };
const fila = id => ({ id, evento: 'pedido_nuevo', datos: { pedido: 8, token: 'no-mostrar-cuerpo' }, clave_idempotencia: `pedido:${id}`, correo: 'persona@example.test', reclamo_id: 'lease-local' });
function cargar(nombre, { env = {}, rpc, fetch: fetchLocal, ahora } = {}) {
  let handler; const llamadas = [], logs = [], clientes = [];
  const cliente = { rpc: async (nombre, parametros) => { llamadas.push({ nombre, parametros: JSON.parse(JSON.stringify(parametros)) }); return rpc?.(nombre, parametros) ?? { data: [] }; } };
  const contexto = { Request, Response, URL, TextEncoder, AbortController, setTimeout, clearTimeout, crypto: webcrypto, core,
    Date: ahora ? class extends Date { static now() { return ahora(); } } : Date,
    Deno: { env: { get: n => ({ ...baseEnv, ...env })[n] }, serve: fn => { handler = fn; } },
    createClient: (...args) => { clientes.push(args); return cliente; },
    fetch: fetchLocal ?? (async () => new Response('{"id":"mensaje-local"}')),
    console: { log: (...v) => logs.push(v.join(' ')), error: (...v) => logs.push(v.join(' ')), warn: (...v) => logs.push(v.join(' ')) },
  };
  const fuente = readFileSync(new URL(`../supabase/functions/${nombre}/index.ts`, import.meta.url), 'utf8')
    .replace(/^import \{ createClient \}.*;$/m, '')
    .replace(/^import \{([^}]+)\}.*;$/m, 'const {$1} = core;');
  // Los handlers solo usan estas anotaciones; compatible con Node compilado sin TypeScript.
  const javascript = fuente.replace('status: number, datos: unknown', 'status, datos').replace('TIPOS: Record<string, string>', 'TIPOS');
  runInNewContext(javascript, contexto);
  return { handler, llamadas, logs, clientes, cliente };
}
const post = (cabeceras = { Authorization: 'Bearer cron-local' }) => new Request('https://local.invalid', { method: 'POST', headers: cabeceras });
function solicitudWebhook(tipo = 'email.delivered', { id = 'evt-local', invalida = false, cuerpo: contenido } = {}) {
  const cuerpo = contenido ?? JSON.stringify({ type: tipo, data: { email_id: 'mensaje-local', to: ['persona@example.test'], token: 'no-mostrar-cuerpo' } });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const firma = createHmac('sha256', Buffer.from(baseEnv.RESEND_WEBHOOK_SECRET.slice(6), 'base64')).update(`${id}.${timestamp}.${cuerpo}`).digest('base64');
  return new Request('https://local.invalid', { method: 'POST', body: cuerpo, headers: { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${invalida ? 'incorrecta' : firma}` } });
}
test('NOTIF-3 funciones: POST, falta secreto o autorización inválida, sin acceso a Supabase', async () => {
  for (const nombre of ['enviar-notificaciones', 'webhook-correo']) {
    const f = cargar(nombre, { env: { NOTIF_CRON_SECRET: undefined, RESEND_WEBHOOK_SECRET: undefined } });
    assert.equal((await f.handler(new Request('https://local.invalid'))).status, 405);
    assert.equal((await f.handler(post())).status, 401);
    assert.equal(f.clientes.length, 0);
  }
  const f = cargar('enviar-notificaciones'); assert.equal((await f.handler(post({ Authorization: 'Bearer otra' }))).status, 401);
});
test('NOTIF-3 despacho: canal inactivo, proveedor desactivado o configuración incompleta no reclama', async () => {
  for (const env of [{ NOTIF_CORREO_ACTIVO: 'false' }, { NOTIF_CORREO_ACTIVO: undefined }, { NOTIF_PROVEEDOR: undefined }, { RESEND_API_KEY: undefined }]) {
    const f = cargar('enviar-notificaciones', { env });
    assert.equal((await f.handler(post())).status, 200); assert.equal(f.llamadas.length, 0);
  }
  const f = cargar('enviar-notificaciones', { env: { NOTIF_APP_URL: undefined } });
  assert.equal((await f.handler(post())).status, 503); assert.equal(f.llamadas.length, 0);
});
test('NOTIF-3 despacho: aceptada/temporal/permanente, contrato exacto del lease y logs mínimos', async () => {
  for (const [status, resultado] of [[200, 'aceptada'], [429, 'temporal'], [500, 'temporal'], [422, 'permanente'], [409, 'permanente']]) {
    const f = cargar('enviar-notificaciones', { rpc: n => n === 'notificaciones_reclamar' ? { data: [fila(12)] } : { data: null }, fetch: async (_, init) => { assert.equal(init.headers['Idempotency-Key'], 'notificacion:12:pedido:12'); return new Response(JSON.stringify(status === 200 ? { id: 'mensaje-local' } : { message: 'persona@example.test token=no-mostrar-cuerpo' }), { status }); } });
    // Usar el adaptador real con el fetch simulado, sin sustituir su implementación.
    {
      const r = await f.handler(post()); assert.equal(r.status, 200);
      const conteos = await r.json(); assert.equal(conteos.registradas, 1);
      assert.deepEqual(f.llamadas[0].parametros, { p_canal: 'correo', p_limite: 25, p_lease_segundos: 120 });
      assert.equal(f.llamadas[1].nombre, 'notificaciones_registrar_intento');
      const p = f.llamadas[1].parametros;
      assert.equal(p.p_id, 12); assert.equal(p.p_reclamo_id, 'lease-local'); assert.equal(p.p_resultado, resultado);
      assert.equal(p.p_id_mensaje, status === 200 ? 'mensaje-local' : null);
      assert.equal(p.p_codigo_error, status === 200 ? null : `http_${status}`);
      assert.deepEqual(Object.keys(JSON.parse(f.logs[0])), ['id', 'evento', 'resultado']);
      assert.doesNotMatch(f.logs.join(' '), /persona@|api-local|cron-local|service-local|no-mostrar|lease-local/);
      assert.equal(f.clientes[0][1], 'service-local');
    }
  }
});
test('NOTIF-3 despacho: límite total, máximo 25, leases restantes recuperables y fallo al registrar', async () => {
  let ms = 0;
  const f = cargar('enviar-notificaciones', { env: { NOTIF_PROVEEDOR: 'registro', NOTIF_PERMITIR_REGISTRO: 'true' }, ahora: () => ms,
    rpc: n => { if (n === 'notificaciones_reclamar') return { data: Array.from({ length: 30 }, (_, i) => fila(i + 1)) }; ms += 13000; return { data: null }; } });
  const r = await (await f.handler(post())).json();
  assert.equal(r.reclamadas, 25); assert.equal(r.registradas, 3); assert.equal(r.limiteTiempo, true);
  assert.equal(f.llamadas.length, 4);
  const fallo = cargar('enviar-notificaciones', { env: { NOTIF_PROVEEDOR: 'registro', NOTIF_PERMITIR_REGISTRO: 'true' }, rpc: n => n === 'notificaciones_reclamar' ? { data: [fila(1), fila(2)] } : { error: { message: 'persona@example.test' } } });
  assert.equal((await fallo.handler(post())).status, 503); assert.equal(fallo.llamadas.length, 2);
  assert.doesNotMatch(fallo.logs.join(' '), /persona@/);
});
test('NOTIF-3 webhook: firma alterada 401 y evento inválido no toca el cliente', async () => {
  const f = cargar('webhook-correo');
  assert.equal((await f.handler(solicitudWebhook('email.delivered', { invalida: true }))).status, 401);
  assert.equal((await f.handler(solicitudWebhook('email.delivered', { cuerpo: '{' }))).status, 400);
  assert.equal(f.llamadas.length, 0);
});
test('NOTIF-3 webhook: mapeo completo, sent sin cambio, dedupe SQL y errores reintentables', async () => {
  const vistos = new Set(); let mutaciones = 0;
  const f = cargar('webhook-correo', { rpc: (_, p) => { if (!vistos.has(p.p_id_evento)) { mutaciones++; vistos.add(p.p_id_evento); } return { data: null }; } });
  for (const tipo of ['delivered', 'bounced', 'complained', 'delivery_delayed']) {
    const id = `evt-${tipo}`;
    assert.equal((await f.handler(solicitudWebhook(`email.${tipo}`, { id }))).status, 200);
    assert.equal((await f.handler(solicitudWebhook(`email.${tipo}`, { id }))).status, 200);
    const p = f.llamadas.at(-1).parametros;
    assert.equal(p.p_tipo, tipo); assert.equal(p.p_id_evento, id); assert.equal(p.p_id_mensaje, 'mensaje-local');
  }
  assert.equal(mutaciones, 4); assert.equal(f.llamadas.length, 8);
  assert.equal((await f.handler(solicitudWebhook('email.sent'))).status, 200); assert.equal(f.llamadas.length, 8);
  assert.equal(f.logs.length, 0);
  const carrera = cargar('webhook-correo', { rpc: () => ({ error: { code: '22023', message: 'Mensaje desconocido persona@example.test' } }) });
  assert.equal((await carrera.handler(solicitudWebhook())).status, 503); assert.equal(carrera.logs.length, 0);
});

test('NOTIF-3 despacho registra red como temporal sin contenido sensible', async () => {
  const f = cargar('enviar-notificaciones', { rpc: n => n === 'notificaciones_reclamar' ? { data: [fila(1)] } : { data: null }, fetch: async () => { throw Error('persona@example.test token=privado cuerpo'); } });
  assert.equal((await f.handler(post())).status, 200);
  assert.equal(f.llamadas[1].parametros.p_resultado, 'temporal');
  assert.equal(f.llamadas[1].parametros.p_codigo_error, 'red');
  assert.doesNotMatch(f.logs.join(' '), /persona@|privado|cuerpo/);
});
