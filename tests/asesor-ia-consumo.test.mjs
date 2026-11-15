// AT-SEC-7 · asesor-ia: cliente de las RPC de consumo, clasificación de intentos, mensajes diferenciados y orden de la
// reserva en la Edge Function (sin red real ni tokens). La parte de base de datos vive en tests/consumo-ia.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  estimarTokensTexto, contarImagenes, intentosDesdeMetricas, crearControlConsumo, RESPUESTA_CONTROL, IDEMPOTENCIA_VALIDA, CARACTERES_POR_TOKEN,
} from '../supabase/functions/asesor-ia/consumo.js';
import { mensajeErrorAsesor, claveIdempotencia } from '../ai-agent-core.js';
import { ejecutarConRespaldo } from '../supabase/functions/asesor-ia/proveedores.js';

const leer = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('[consumo] estimación: cuenta instrucciones, historial, herramientas y resultados; las fotos aparte', () => {
  const solicitud = {
    systemInstruction: { parts: [{ text: 'a'.repeat(300) }] },
    contents: [{ role: 'user', parts: [{ text: 'b'.repeat(30) }, { inlineData: { mimeType: 'image/jpeg', data: 'x'.repeat(9000) } }] },
      { role: 'model', parts: [{ functionCall: { name: 'f', args: { q: 'c' } } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'f', response: { r: 1 } } }] }],
    tools: [{ functionDeclarations: [{ name: 'f' }] }],
  };
  const esperado = Math.ceil((300 + 30 + JSON.stringify({ name: 'f', args: { q: 'c' } }).length
    + JSON.stringify({ name: 'f', response: { r: 1 } }).length + JSON.stringify(solicitud.tools).length) / CARACTERES_POR_TOKEN);
  assert.equal(estimarTokensTexto(solicitud), esperado, 'la imagen no se cuenta como texto');
  assert.equal(contarImagenes(solicitud), 1);
  assert.equal(estimarTokensTexto({}), 1, 'sin nada: solo «[]» de herramientas');
});

test('[consumo] intentos: éxito con tokens; rechazo definitivo sin consumo; timeout, red, 5xx o respuesta rota inciertos', () => {
  const m = (ok, codigo, extra = {}) => ({ evento: 'asesor_ia.intento', proveedor: 'groq', modelo: 'x', ok, codigo, ...extra });
  const intentos = intentosDesdeMetricas([m(true, null, { tokens_entrada: 10, tokens_salida: 2 }), { evento: 'asesor_ia.resultado' },
    ...['rate_limit', 'auth', 'modelo_no_disponible', 'solicitud_rechazada', 'demasiado_grande', 'imagen_no_soportada'].map((c) => m(false, c)),
    ...['timeout', 'caido', 'respuesta_invalida', 'tool_call_invalido'].map((c) => m(false, c))]);
  assert.deepEqual(intentos.map((i) => i.resultado), ['ok', ...Array(6).fill('sin_consumo'), ...Array(4).fill('incierto')]);
  assert.deepEqual(intentos[0], { proveedor: 'groq', modelo: 'x', resultado: 'ok', tokens_entrada: 10, tokens_salida: 2 });
});

test('[consumo] cliente RPC: clave de servicio solo en encabezados, sin claves de proveedor; falla cerrada', async () => {
  const pedidas = [];
  const control = crearControlConsumo({ url: 'https://ref.supabase.co', claveServicio: 'clave-servicio', fetch: async (url, init) => {
    pedidas.push({ url, init }); return { ok: true, status: 200, json: async () => ({ ok: true, reserva: 'r1' }) };
  } });
  const r = await control.reservar({ usuario: 'u1', idempotencia: 'abcdefgh', candidatos: [{ proveedor: 'groq', modelo: 'm', clave: 'gsk_secreta' }], tokensTexto: 5, imagenes: 0, maxSalida: 10 });
  assert.deepEqual(r, { ok: true, reserva: 'r1' });
  assert.equal(pedidas[0].url, 'https://ref.supabase.co/rest/v1/rpc/ia_reservar_consumo');
  assert.equal(pedidas[0].init.headers.Authorization, 'Bearer clave-servicio');
  assert.ok(!pedidas[0].init.body.includes('gsk_secreta'), 'la clave del proveedor no viaja a la base');
  assert.deepEqual(JSON.parse(pedidas[0].init.body).p_candidatos, [{ proveedor: 'groq', modelo: 'm' }]);
  for (const fetchFalso of [async () => { throw new Error('red'); }, async () => ({ ok: false, status: 404, json: async () => ({}) }), async () => ({ ok: true, status: 200, json: async () => null })]) {
    await assert.rejects(crearControlConsumo({ url: 'u', claveServicio: 'k', fetch: fetchFalso }).finalizar('r', []), { codigo: 'control_no_disponible' });
  }
  await assert.rejects(crearControlConsumo({ url: 'u', claveServicio: '', fetch: async () => assert.fail('no debe llamar') }).reservar({ candidatos: [] }), { codigo: 'control_no_disponible' });
});

test('[consumo] todo código que devuelve la base tiene mensaje; ninguno expone datos internos', () => {
  const migracion = leer('supabase/migrations/20261205_consumo_ia.sql');
  const codigos = new Set([...migracion.matchAll(/'codigo',\s*(?:CASE[^']*THEN\s*)?'([a-z_]+)'/g)].map((m) => m[1])
    .concat([...migracion.matchAll(/ELSE '([a-z_]+)' END\)/g)].map((m) => m[1])));
  codigos.delete('reserva_inexistente');   // solo del cierre, nunca llega a la persona
  assert.ok(codigos.size >= 10, [...codigos].join(','));
  for (const c of codigos) assert.ok(RESPUESTA_CONTROL[c], `sin mensaje: ${c}`);
  for (const [estado, mensaje] of Object.values(RESPUESTA_CONTROL)) {
    assert.ok([409, 413, 429, 503].includes(estado));
    assert.doesNotMatch(mensaje, /token|usd|presupuesto_|reserva|postgres|rpc|groq|qwen|gemini/i);
  }
  assert.ok(IDEMPOTENCIA_VALIDA.test(claveIdempotencia()));
  assert.equal(claveIdempotencia(() => 'a-b_c!d'), 'abcd');
});

test('[consumo] mensajes diferenciados: límite personal, presupuesto global, proveedor saturado y error técnico', () => {
  const porEstado = { 429: 'genérico 429', 502: 'técnico 502', 503: 'no disponible 503' };
  assert.equal(mensajeErrorAsesor(429, { codigo: 'limite_usuario_dia', error: RESPUESTA_CONTROL.limite_usuario_dia[1] }, porEstado), RESPUESTA_CONTROL.limite_usuario_dia[1]);
  assert.match(mensajeErrorAsesor(429, { codigo: 'limite_usuario_minuto', error: 'Espera.', reintentar_s: 12 }, porEstado), /Espera\. Intenta de nuevo en 12 segundos\./);
  assert.equal(mensajeErrorAsesor(503, { codigo: 'presupuesto_global', error: RESPUESTA_CONTROL.presupuesto_global[1] }, porEstado), RESPUESTA_CONTROL.presupuesto_global[1]);
  assert.match(mensajeErrorAsesor(429, { codigo: 'rate_limit', reintentar_s: 1 }, porEstado), /servicio de IA está saturado.*1 segundo\./);
  assert.match(mensajeErrorAsesor(429, { codigo: 'rate_limit' }, porEstado), /saturado.*unos momentos/);
  assert.equal(mensajeErrorAsesor(502, { codigo: 'caido', error: 'detalle interno' }, porEstado), 'técnico 502', 'códigos ajenos no muestran el texto del servidor');
  assert.equal(mensajeErrorAsesor(503, { codigo: 'modelo_no_disponible', error: 'El modelo de IA no está disponible por ahora.' }, porEstado), 'El modelo de IA no está disponible por ahora.');
  assert.equal(mensajeErrorAsesor(500, null, porEstado), 'El Agente IA no está disponible en este momento.');
  assert.equal(mensajeErrorAsesor(429, { codigo: 'limite_usuario_dia', error: 'x'.repeat(300) }, porEstado), 'genérico 429', 'textos anómalos no se muestran');
});

test('[consumo] asesor-ia: reserva tras sesión y validación, antes del proveedor; cierre en finally; sin id de usuario en logs', () => {
  const fuente = leer('supabase/functions/asesor-ia/index.ts');
  const pos = (t) => { const i = fuente.indexOf(t); assert.ok(i >= 0, t); return i; };
  assert.ok(pos('auth.getUser()') < pos('control.reservar('));
  assert.ok(pos('Demasiadas herramientas declaradas') < pos('control.reservar('), 'se valida el cuerpo antes de reservar');
  assert.ok(pos('candidatoUnicoPrueba(candidatos, { contents: turnos })') < pos('control.reservar('), 'en staging se reserva el candidato real');
  assert.ok(pos('control.reservar(') < pos('await ejecutarConRespaldo('));
  assert.ok(pos('if (ES_STAGING) llamadasStaging += 1;') > pos('if (!reserva.ok || !reserva.reserva)'), 'el tope de staging no cuenta solicitudes rechazadas por el control');
  assert.ok(pos('} finally {') < pos('control.finalizar(') && pos('await ejecutarConRespaldo(') < pos('} finally {'));
  assert.match(fuente, /if \(excepcion\) intentos\.push\(\{ [^}]*resultado: 'incierto' \}\)/, 'una excepción a mitad del intento no libera presupuesto');
  assert.match(fuente, /reserva = \{ ok: false, codigo: 'control_no_disponible' \}/, 'falla cerrada');
  for (const linea of fuente.split('\n').filter((l) => l.includes('console.log('))) assert.doesNotMatch(linea, /user\.(id|email)/, linea.trim());
  assert.doesNotMatch(leer('ai-agent.js'), /SERVICE_ROLE/, 'la clave de servicio nunca está en el navegador');
});

test('[consumo] respaldo: autorizarIntento decide antes de cada intento; negado, no hay llamada ni intento registrado', async () => {
  const candidatos = [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', clave: 'a' }, { proveedor: 'groq', modelo: 'qwen/qwen3.8-27b', clave: 'b' }];
  const solicitud = { contents: [{ role: 'user', parts: [{ text: 'hola' }] }] };
  const llamadas = [];
  const caido = async (url, init) => { llamadas.push(JSON.parse(init.body).model); return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) }; };
  for (const [permitir, esperadas] of [[false, 1], [true, 2]]) {
    llamadas.length = 0;
    const metricas = [], consultas = [];
    const r = await ejecutarConRespaldo(solicitud, { candidatos, fetch: caido, registrar: (m) => metricas.push(m), timeoutMs: 100, presupuestoMs: 2000, esperaMaxS: 0,
      autorizarIntento: async (candidato, previos) => { consultas.push([candidato.modelo, previos.length]); return previos.length === 0 || permitir; } });
    assert.equal(llamadas.length, esperadas);
    assert.deepEqual(consultas.map(([, n]) => n), permitir ? [0, 1] : [0, 1], 'se consulta con los intentos previos');
    assert.equal(r.ok, false);
    assert.equal(intentosDesdeMetricas(metricas).length, esperadas, 'el intento negado no se registra como intento');
    assert.equal(metricas.some((m) => m.evento === 'asesor_ia.respaldo_denegado'), !permitir);
    assert.ok(!JSON.stringify(consultas).includes('"b"'), 'la clave del proveedor no se expone al hook más allá del candidato');
  }
  const sinHook = await ejecutarConRespaldo(solicitud, { candidatos, fetch: caido, registrar: () => {}, timeoutMs: 100, presupuestoMs: 2000, esperaMaxS: 0 });
  assert.equal(sinHook.ok, false, 'sin hook la cadena se comporta como antes');
});

test('[consumo] asesor-ia: tras un intento que pudo consumir, el respaldo exige ampliar la reserva (20261206)', () => {
  const fuente = leer('supabase/functions/asesor-ia/index.ts');
  assert.match(fuente, /intentosDesdeMetricas\(previos\)\.filter\(\(i\) => i\.resultado !== 'sin_consumo'\)\.length < intentosReservados/);
  assert.match(fuente, /const ampliada = await control\.ampliar\(reserva\.reserva, candidato\);/);
  assert.match(fuente, /autorizarIntento,\n/);
  assert.ok(fuente.indexOf('return false;\n  };') > fuente.indexOf('control.ampliar('), 'si la ampliación falla o el control no responde, no hay respaldo');
});
