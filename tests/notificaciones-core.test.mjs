import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, webcrypto } from 'node:crypto';
import { EVENTOS_NOTIFICACION, PIE_AVISO, crearPlantilla, escaparHTML, clasificarRespuestaProveedor, sanearError, verificarFirmaWebhook, seleccionarAdaptador, compararConstante, claveCorreoNotificacion } from '../notificaciones-core.js';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const env = valores => nombre => valores[nombre];
const secreto = 'whsec_' + Buffer.from('secreto local solo para pruebas').toString('base64');
const timestamp = String(Math.floor(Date.now() / 1000));
const cuerpo = '{"type":"email.delivered","data":{"email_id":"mensaje-local"}}';
const firma = (texto = cuerpo, ts = timestamp) => 'v1,' + createHmac('sha256', Buffer.from(secreto.slice(6), 'base64')).update(`evt-local.${ts}.${texto}`).digest('base64');

test('NOTIF-3 plantillas: todos los eventos, español, mínimo necesario y pie honesto', () => {
  assert.equal(Object.keys(EVENTOS_NOTIFICACION).length, 29);
  for (const evento of Object.keys(EVENTOS_NOTIFICACION)) {
    const datos = { pedido: 15, solicitud: 22, token: 'token-super-secreto', latitud: 25.68212, longitud: -100.52131, correo: 'tercero@example.test', rfc: 'XAXX010101000', clabe: '012345678901234567', motivo: 'token=privado correo@prueba.test', descripcion: 'secreto' };
    const p = crearPlantilla(evento, datos, 'https://app.example.test/?token=no-copiar#secreto');
    assert.ok(p.asunto && p.cuerpo && p.html && p.texto);
    assert.ok(p.texto.includes(PIE_AVISO));
    assert.match(p.enlace, /^https:\/\/app.example.test\/#avisos=/);
    for (const prohibido of ['token-super-secreto', '25.68212', '-100.52131', 'tercero@', 'XAXX', '012345678901234567', 'no-copiar', 'privado', 'secreto']) assert.ok(!JSON.stringify(p).includes(prohibido), `${evento}: ${prohibido}`);
  }
  const invitacion = crearPlantilla('invitacion_personal', {}, 'https://app.example.test');
  assert.match(invitacion.cuerpo, /administrador comparte el enlace/);
  assert.doesNotMatch(invitacion.texto, /token/i);
  assert.throws(() => crearPlantilla('otro', {}, 'https://app.example.test'));
  for (const base of ['', 'javascript:alert(1)', 'https://usuario:clave@app.example.test']) assert.throws(() => crearPlantilla('pedido_nuevo', {}, base));
});
test('NOTIF-3 HTML escapa entrada y sanea nombres libres', () => {
  assert.equal(escaparHTML('<b a="x">&\'hola'), '&lt;b a=&quot;x&quot;&gt;&amp;&#39;hola');
  const p = crearPlantilla('invitacion_personal', { negocio: '<img src=x onerror="x"> & Equipo' }, 'https://app.example.test');
  assert.doesNotMatch(p.html, /<img/); assert.match(p.html, /&lt;img/);
  const privado = crearPlantilla('invitacion_personal', { negocio: 'correo@ajeno.test token=privado XAXX010101000 012345678901234567 25.68212' }, 'https://app.example.test');
  assert.doesNotMatch(privado.texto, /correo@|privado|XAXX|012345678901234567|25\.68212/);
});
test('NOTIF-3 clasificación y errores sin datos sensibles', () => {
  for (const [status, esperado] of [[200, 'aceptada'], [202, 'aceptada'], [409, 'permanente'], [422, 'permanente'], [401, 'permanente'], [429, 'temporal'], [500, 'temporal'], [undefined, 'temporal'], [0, 'temporal']]) assert.equal(clasificarRespuestaProveedor(status, {}), esperado);
  assert.equal(clasificarRespuestaProveedor(409, { name: 'invalid_idempotent_request' }), 'permanente');
  assert.equal(clasificarRespuestaProveedor(409, { name: 'concurrent_idempotent_requests' }), 'temporal');
  assert.equal(clasificarRespuestaProveedor(null, new DOMException('timeout', 'TimeoutError')), 'temporal');
  const s = sanearError('usuario@dominio.test token=secreto Bearer clave-privada 01234567-89ab-cdef-0123-456789abcdef aabbccddeeff001122334455 RFC=XAXX010101000 clabe=012345678901234567 ' + 'z'.repeat(300));
  assert.ok(s.length <= 200); assert.doesNotMatch(s, /usuario@|secreto|clave-privada|01234567|aabbcc|XAXX/);
  assert.equal(sanearError(null), '');
  assert.equal(compararConstante('abc', 'abc'), true); assert.equal(compararConstante('abc', 'abcd'), false);
});
test('NOTIF-3 Svix válida, alterada, vencida, futura, múltiples firmas y entrada malformada', async () => {
  // Reloj fijo: sin `ahora`, una suspensión o salto de reloj > 300 s entre cargar el archivo y esta prueba la hacía fallar.
  const base = { id: 'evt-local', timestamp, firma: firma(), cuerpo, secreto, ahora: Number(timestamp) * 1000 };
  assert.equal(await verificarFirmaWebhook(base), true);
  for (const cambio of [{ cuerpo: cuerpo + ' ' }, { id: 'otro' }, { firma: 'v1,invalida' }, { secreto: 'whsec_?' }, { secreto: '' }, { timestamp: 'NaN' }, { ahora: Number(timestamp) * 1000 + 301000 }, { ahora: Number(timestamp) * 1000 - 301000 }]) assert.equal(await verificarFirmaWebhook({ ...base, ...cambio }), false);
  assert.equal(await verificarFirmaWebhook({ ...base, firma: `v1,invalida v2,otra ${firma()} v1,tambienincorrecta` }), true);
});
test('NOTIF-3 selección segura y registro sin Internet ni payload en id sintético', async () => {
  let llamadas = 0;
  const opciones = { fetch: async () => { llamadas++; throw Error(); } };
  for (const valor of [undefined, 'desactivado', 'desconocido']) assert.equal(seleccionarAdaptador(env({ NOTIF_PROVEEDOR: valor }), opciones).activo, false);
  assert.equal(seleccionarAdaptador(env({ NOTIF_PROVEEDOR: 'resend' }), opciones).activo, false);
  assert.equal(seleccionarAdaptador(env({ NOTIF_PROVEEDOR: 'registro' }), opciones).activo, false);
  const a = seleccionarAdaptador(env({ NOTIF_PROVEEDOR: 'registro', NOTIF_PERMITIR_REGISTRO: 'true' }), opciones);
  const uno = await a.enviar({ claveIdempotencia: 'clave-local-correo@ejemplo.test' });
  assert.equal(uno.resultado, 'aceptada'); assert.match(uno.idMensaje, /^registro-[a-f\d]{64}$/);
  assert.deepEqual(uno, await a.enviar({ claveIdempotencia: 'clave-local-correo@ejemplo.test' }));
  assert.equal(llamadas, 0);
});
test('NOTIF-3 Resend petición exacta, idempotencia y ningún registro sensible', async () => {
  const llamadas = [], logs = [];
  const anterior = console.log; console.log = (...v) => logs.push(v);
  try {
    const a = seleccionarAdaptador(env({ NOTIF_PROVEEDOR: 'resend', RESEND_API_KEY: 'clave-local-no-real', NOTIF_REMITENTE: 'AutoTech <avisos@example.test>' }), { fetch: async (url, init) => { llamadas.push({ url, init }); return new Response('{"id":"mensaje-1"}', { status: 200 }); } });
    assert.deepEqual(await a.enviar({ para: 'destino@example.test', asunto: 'Asunto', texto: 'Texto', html: '<p>Texto</p>', claveIdempotencia: 'notif:15' }), { resultado: 'aceptada', idMensaje: 'mensaje-1', codigoError: null, detalle: null });
    assert.equal(llamadas[0].url, 'https://api.resend.com/emails');
    assert.equal(llamadas[0].init.method, 'POST');
    assert.deepEqual(llamadas[0].init.headers, { Authorization: 'Bearer clave-local-no-real', 'Content-Type': 'application/json', 'Idempotency-Key': 'notif:15' });
    assert.deepEqual(JSON.parse(llamadas[0].init.body), { from: 'AutoTech <avisos@example.test>', to: ['destino@example.test'], subject: 'Asunto', text: 'Texto', html: '<p>Texto</p>' });
    assert.ok(llamadas[0].init.signal instanceof AbortSignal);
    assert.equal((await a.enviar({ claveIdempotencia: 'x'.repeat(257) })).codigoError, 'idempotencia_invalida');
    assert.equal(llamadas.length, 1); assert.deepEqual(logs, []);
  } finally { console.log = anterior; }
});
test('NOTIF-3 Resend errores HTTP, red, respuesta malformada y timeout abortable', async () => {
  const valores = env({ NOTIF_PROVEEDOR: 'resend', RESEND_API_KEY: 'clave-local', NOTIF_REMITENTE: 'avisos@example.test' });
  for (const [status, esperado] of [[409, 'permanente'], [422, 'permanente'], [429, 'temporal'], [500, 'temporal']]) {
    const a = seleccionarAdaptador(valores, { fetch: async () => new Response('{"message":"token=privado persona@ejemplo.test"}', { status }) });
    const r = await a.enviar({ claveIdempotencia: 'notif:1' });
    assert.equal(r.resultado, esperado); assert.doesNotMatch(JSON.stringify(r), /privado|persona@/);
  }
  const red = seleccionarAdaptador(valores, { fetch: async () => { throw Error('token=privado'); } });
  assert.equal((await red.enviar({ claveIdempotencia: 'notif:1' })).codigoError, 'red');
  const sinId = seleccionarAdaptador(valores, { fetch: async () => new Response('{}') });
  assert.equal((await sinId.enviar({ claveIdempotencia: 'notif:1' })).resultado, 'temporal');
  const timeout = seleccionarAdaptador(valores, { timeoutMs: 5, fetch: (_, init) => new Promise((_, rechazar) => init.signal.addEventListener('abort', () => rechazar(Error('timeout')))) });
  assert.equal((await timeout.enviar({ claveIdempotencia: 'notif:1' })).codigoError, 'timeout');
});

test('NOTIF-3 idempotencia por notificación, destinatarios distintos y claves extensas', async () => {
  const uno = await claveCorreoNotificacion({ id: 1, clave_idempotencia: 'pedido:8:nuevo' });
  assert.equal(uno, 'notificacion:1:pedido:8:nuevo');
  assert.notEqual(uno, await claveCorreoNotificacion({ id: 2, clave_idempotencia: 'pedido:8:nuevo' }));
  const largo = { id: 3, clave_idempotencia: 'x'.repeat(1000) };
  assert.ok((await claveCorreoNotificacion(largo)).length <= 256);
  assert.equal(await claveCorreoNotificacion(largo), await claveCorreoNotificacion(largo));
});
