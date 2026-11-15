/* ============================================
   AUTOTECH PRO — tests/asesor-ia-proveedores.test.mjs
   Proveedores de IA intercambiables de la Edge Function `asesor-ia`
   (supabase/functions/asesor-ia/proveedores.js) con fetch simulado.
   ============================================ */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  construirCadena, ejecutarConRespaldo, aMensajesOpenAI, deRespuestaOpenAI, esquemaJson, capacidadesDe, ErrorProveedor, datosRateLimit, candidatoUnicoPrueba, CUENTA_PRUEBA_STAGING, encabezadosLimite, sondearModelo } from '../supabase/functions/asesor-ia/proveedores.js';
import { herramientasParaGemini, ejecutarCicloAgente, HERRAMIENTAS_AGENTE } from '../ai-agent-core.js';

const CLAVE_GROQ = 'clave-groq-de-prueba';
const CLAVE_GEMINI = 'clave-gemini-de-prueba';
const env = (valores) => (nombre) => valores[nombre];
const CADENA_COMPLETA = construirCadena(env({ GROQ_API_KEY: CLAVE_GROQ, GEMINI_API_KEY: CLAVE_GEMINI }));
const SOLICITUD = {
  systemInstruction: { parts: [{ text: 'Eres el Agente IA de AutoTech.' }] },
  contents: [{ role: 'user', parts: [{ text: 'Busca balatas para Versa' }] }],
  tools: herramientasParaGemini(),
};

const json = (estado, cuerpo, cabeceras = {}) => ({
  ok: estado >= 200 && estado < 300, status: estado, json: async () => cuerpo,
  headers: { get: (n) => cabeceras[n.toLowerCase()] ?? null },
});
const respuestaGroq = (mensaje, uso = { prompt_tokens: 120, completion_tokens: 15 }) =>
  json(200, { choices: [{ message: mensaje, finish_reason: mensaje.tool_calls ? 'tool_calls' : 'stop' }], usage: uso });
const respuestaGemini = (parts) => json(200, { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 90, candidatesTokenCount: 9 } });

/** fetch simulado: cada llamada consume la siguiente respuesta y queda registrada. */
function fetchGuionado(guion) {
  const llamadas = [];
  const fn = async (url, init) => {
    llamadas.push({ url, cuerpo: JSON.parse(init.body), headers: init.headers });
    const paso = guion.shift();
    if (!paso) throw new Error('fetch inesperado');
    return typeof paso === 'function' ? paso(init) : paso;
  };
  return { fn, llamadas };
}

async function ejecutar(guion, opciones = {}) {
  const { fn, llamadas } = fetchGuionado(guion);
  const metricas = [];
  const resultado = await ejecutarConRespaldo(opciones.solicitud ?? SOLICITUD, {
    candidatos: opciones.candidatos ?? CADENA_COMPLETA, fetch: fn, registrar: (m) => metricas.push(m),
    timeoutMs: opciones.timeoutMs ?? 2000, presupuestoMs: opciones.presupuestoMs ?? 10000,
    esperar: opciones.esperar ?? (async () => {}), ahora: opciones.ahora,
  });
  return { resultado, llamadas, metricas };
}

// ── Configuración ──

test('[asesor-ia] cadena: Groq gpt-oss → Groq Qwen → Gemini opcional; sin claves no hay candidatos', () => {
  assert.deepEqual(CADENA_COMPLETA.map((c) => `${c.proveedor}:${c.modelo}`), ['groq:openai/gpt-oss-120b', 'groq:qwen/qwen3.8-27b', 'gemini:gemini-2.5-flash']);
  assert.deepEqual(construirCadena(env({ GROQ_API_KEY: CLAVE_GROQ })).map((c) => c.modelo), ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'], 'Gemini no es obligatorio');
  assert.deepEqual(construirCadena(env({})), [], 'falta de API key: ningún candidato');
  assert.deepEqual(construirCadena(env({ GEMINI_API_KEY: CLAVE_GEMINI })).map((c) => c.proveedor), ['gemini'], 'sin GROQ_API_KEY se omite Groq');
  const personalizada = construirCadena(env({ GROQ_API_KEY: CLAVE_GROQ, AI_PRIMARY_MODEL: 'qwen/qwen3.8-27b', AI_FALLBACK_MODEL: '' }));
  assert.deepEqual(personalizada.map((c) => c.modelo), ['qwen/qwen3.8-27b']);
  const soloGemini = construirCadena(env({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: CLAVE_GEMINI, GROQ_API_KEY: CLAVE_GROQ }));
  assert.deepEqual(soloGemini.map((c) => c.proveedor), ['gemini']);
});

test('[asesor-ia] ningún proveedor disponible: resultado sin_proveedor y sin llamadas de red', async () => {
  const { resultado, llamadas } = await ejecutar([], { candidatos: [] });
  assert.deepEqual(resultado, { ok: false, codigo: 'sin_proveedor' });
  assert.equal(llamadas.length, 0);
});

// ── Proveedor principal ──

test('[asesor-ia] proveedor principal: Groq gpt-oss responde texto; petición correcta y métricas sin contenido', async () => {
  const { resultado, llamadas, metricas } = await ejecutar([respuestaGroq({ role: 'assistant', content: '¡Claro! ¿De qué año es tu Versa?' })]);
  assert.equal(resultado.ok, true);
  assert.deepEqual(resultado.respuesta.content, { role: 'model', parts: [{ text: '¡Claro! ¿De qué año es tu Versa?' }] });
  assert.deepEqual(resultado.candidato, { proveedor: 'groq', modelo: 'openai/gpt-oss-120b' });

  const [peticion] = llamadas;
  assert.equal(peticion.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(peticion.headers.Authorization, `Bearer ${CLAVE_GROQ}`);
  assert.equal(peticion.cuerpo.model, 'openai/gpt-oss-120b');
  assert.equal(peticion.cuerpo.include_reasoning, false);
  assert.equal(peticion.cuerpo.reasoning_effort, 'low');
  assert.equal(peticion.cuerpo.max_completion_tokens, 1024);
  assert.equal(peticion.cuerpo.tools.length, HERRAMIENTAS_AGENTE.length, 'se conservan las 14 herramientas');
  assert.deepEqual(peticion.cuerpo.messages.map((m) => m.role), ['system', 'user']);

  assert.deepEqual(metricas, [{ evento: 'asesor_ia.intento', ronda: 1, intento: 1, proveedor: 'groq', modelo: 'openai/gpt-oss-120b', ok: true, codigo: null, latencia_ms: metricas[0].latencia_ms, tokens_entrada: 120, tokens_salida: 15 }]);
  const textoMetricas = JSON.stringify(metricas);
  assert.doesNotMatch(textoMetricas, /balatas|Versa|clave-groq|AutoTech/, 'las métricas no llevan contenido ni claves');
});

test('[asesor-ia] Qwen como modelo: modo instrucción con razonamiento oculto (requisito de Groq con herramientas)', async () => {
  const candidatos = construirCadena(env({ GROQ_API_KEY: CLAVE_GROQ, AI_PRIMARY_MODEL: 'qwen/qwen3.8-27b', AI_FALLBACK_MODEL: '' }));
  const { llamadas } = await ejecutar([respuestaGroq({ role: 'assistant', content: 'ok' })], { candidatos });
  assert.equal(llamadas[0].cuerpo.reasoning_format, 'hidden');
  assert.equal(llamadas[0].cuerpo.reasoning_effort, 'none');
  assert.equal(llamadas[0].cuerpo.include_reasoning, undefined, 'include_reasoning y reasoning_format son excluyentes');
});

// ── Tool calling ──

test('[asesor-ia] esquemas Gemini → JSON Schema en minúsculas, conservando enum, required y anidación', () => {
  for (const h of HERRAMIENTAS_AGENTE) {
    const texto = JSON.stringify(esquemaJson(h.parameters));
    assert.doesNotMatch(texto, /"type":"(OBJECT|STRING|INTEGER|NUMBER|ARRAY|BOOLEAN)"/, h.name);
  }
  const buscar = esquemaJson(HERRAMIENTAS_AGENTE.find((h) => h.name === 'buscar_refacciones_multirefaccionaria').parameters);
  assert.equal(buscar.type, 'object');
  assert.ok(Array.isArray(buscar.properties.ordenar_por.enum));
});

test('[asesor-ia] tool calling ida y vuelta con el ciclo real del agente: llamadas paralelas emparejadas por id y sin `name`', async () => {
  // Turno 1: Qwen pide dos herramientas a la vez; turno 2: responde con texto.
  const candidatos = construirCadena(env({ GROQ_API_KEY: CLAVE_GROQ, AI_PRIMARY_MODEL: 'qwen/qwen3.8-27b', AI_FALLBACK_MODEL: '' }));
  const { fn, llamadas } = fetchGuionado([
    respuestaGroq({ role: 'assistant', content: null, tool_calls: [
      { id: 'x1', type: 'function', function: { name: 'obtener_ubicacion_actual_gps', arguments: '{}' } },
      { id: 'x2', type: 'function', function: { name: 'buscar_refacciones_multirefaccionaria', arguments: '{"query":"balatas"}' } },
    ] }),
    respuestaGroq({ role: 'assistant', content: 'Encontré balatas a $522.00 con IVA.' }),
  ]);
  const ejecutadas = [];
  const ciclo = await ejecutarCicloAgente({
    contents: SOLICITUD.contents,
    llamarModelo: async (contents) => {
      const r = await ejecutarConRespaldo({ ...SOLICITUD, contents }, { candidatos, fetch: fn });
      assert.equal(r.ok, true);
      return r.respuesta.content;
    },
    ejecutarHerramienta: async (nombre) => { ejecutadas.push(nombre); return { ok: true }; },
  });
  assert.equal(ciclo.texto, 'Encontré balatas a $522.00 con IVA.');
  assert.deepEqual(ejecutadas, ['obtener_ubicacion_actual_gps', 'buscar_refacciones_multirefaccionaria']);
  const mensajes = llamadas[1].cuerpo.messages;
  const asistente = mensajes.find((m) => m.role === 'assistant');
  const herramientas = mensajes.filter((m) => m.role === 'tool');
  assert.deepEqual(herramientas.map((m) => m.tool_call_id), asistente.tool_calls.map((c) => c.id));
  assert.ok(herramientas.every((m) => !('name' in m)), 'Groq rechaza messages[].name');
  assert.deepEqual(JSON.parse(asistente.tool_calls[1].function.arguments), { query: 'balatas' });
});

test('[asesor-ia] tool call inválido (herramienta inexistente o argumentos no JSON) pasa al siguiente modelo', async () => {
  for (const llamada of [
    { id: 'a', type: 'function', function: { name: 'borrar_base_de_datos', arguments: '{}' } },
    { id: 'b', type: 'function', function: { name: 'buscar_refacciones_multirefaccionaria', arguments: '{query: balatas' } },
    { id: 'c', type: 'function', function: { name: 'buscar_refacciones_multirefaccionaria', arguments: '[1,2]' } },
  ]) {
    const { resultado, metricas } = await ejecutar([
      respuestaGroq({ role: 'assistant', content: null, tool_calls: [llamada] }),
      respuestaGroq({ role: 'assistant', content: 'Respuesta del respaldo' }),
    ]);
    assert.equal(resultado.ok, true, llamada.id);
    assert.equal(resultado.candidato.modelo, 'qwen/qwen3.8-27b');
    assert.equal(metricas[0].codigo, 'tool_call_invalido');
  }
  // Groq señala con 400 tool_use_failed cuando el modelo genera mal la llamada.
  const { resultado, metricas } = await ejecutar([
    json(400, { error: { message: 'Failed to call a function', type: 'invalid_request_error', code: 'tool_use_failed' } }),
    respuestaGroq({ role: 'assistant', content: 'ok' }),
  ]);
  assert.equal(resultado.ok, true);
  assert.equal(metricas[0].codigo, 'tool_call_invalido');
});

// ── Fallos y respaldo ──

test('[asesor-ia] fallback: modelo no disponible y proveedor caído pasan al siguiente; Gemini al final', async () => {
  const { resultado, llamadas, metricas } = await ejecutar([
    json(404, { error: { message: 'model not found', code: 'model_not_found' } }),
    json(503, { error: { message: 'over capacity' } }),
    respuestaGemini([{ text: 'Respuesta de Gemini' }]),
  ]);
  assert.equal(resultado.ok, true);
  assert.deepEqual(resultado.candidato, { proveedor: 'gemini', modelo: 'gemini-2.5-flash' });
  assert.deepEqual(metricas.map((m) => [m.modelo, m.codigo, m.estado_http ?? null]), [
    ['openai/gpt-oss-120b', 'modelo_no_disponible', 404], ['qwen/qwen3.8-27b', 'caido', 503], ['gemini-2.5-flash', null, null],
  ]);
  assert.equal(llamadas[2].headers['x-goog-api-key'], CLAVE_GEMINI);
});

test('[asesor-ia] rate limit (429 y 498) del principal usa el respaldo; si todos limitan, el resultado es rate_limit', async () => {
  const conRespaldo = await ejecutar([json(429, { error: { message: 'rate limit' } }), respuestaGroq({ role: 'assistant', content: 'ok' })]);
  assert.equal(conRespaldo.resultado.ok, true);
  assert.equal(conRespaldo.metricas[0].codigo, 'rate_limit');
  const todos = await ejecutar([json(429, {}), json(498, {}), json(429, {})]);
  assert.deepEqual(todos.resultado, { ok: false, codigo: 'rate_limit', reintentarS: null });
});

// Mensaje real de Groq (con el id de organización sustituido): nunca debe llegar a las métricas.
const LIMITE_TPM_GROQ = { error: { code: 'rate_limit_exceeded', type: 'tokens', message: 'Rate limit reached for model `openai/gpt-oss-120b` in organization `org_PRIVADO123` service tier `on_demand` on tokens per minute (TPM): Limit 8000, Used 7210, Requested 2950. Please try again in 1.62s. Need more tokens? Upgrade to Dev Tier today.' } };

test('[asesor-ia] rate limit: se registra la cuota agotada y la espera, sin el id de organización', async () => {
  assert.deepEqual(datosRateLimit(undefined, LIMITE_TPM_GROQ), { limite: 'TPM', reintentarS: 1.6 });
  assert.deepEqual(datosRateLimit({ get: (n) => (n === 'retry-after' ? '7' : null) }, {}), { limite: null, reintentarS: 7 });
  assert.deepEqual(datosRateLimit(undefined, { error: { message: '... (RPD) ... try again in 2m5.5s.' } }), { limite: 'RPD', reintentarS: 125.5 });
  const { metricas } = await ejecutar([json(429, LIMITE_TPM_GROQ), respuestaGroq({ role: 'assistant', content: 'ok' })]);
  assert.equal(metricas[0].limite, 'TPM');
  assert.equal(metricas[0].reintentar_s, 1.6);
  assert.ok(!JSON.stringify(metricas).includes('org_'), 'el id de organización no se registra');
});

test('[asesor-ia] métricas: tokens en caché y cuota TPM restante (sin contenido)', async () => {
  const conUso = json(200, {
    choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 3000, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 2560 } },
  }, { 'x-ratelimit-remaining-tokens': '4960' });
  const { metricas } = await ejecutar([conUso]);
  assert.equal(metricas[0].tokens_cache, 2560);
  assert.equal(metricas[0].tpm_restantes, 4960);
});

test('[asesor-ia] rate limit en toda la cadena con espera corta: espera una vez y reintenta', async () => {
  const esperas = [];
  const { resultado, metricas } = await ejecutar(
    [json(429, LIMITE_TPM_GROQ), json(429, LIMITE_TPM_GROQ), json(429, LIMITE_TPM_GROQ), respuestaGroq({ role: 'assistant', content: 'tras esperar' })],
    { esperar: async (ms) => { esperas.push(ms); } },
  );
  assert.equal(resultado.ok, true);
  assert.equal(resultado.respuesta.content.parts[0].text, 'tras esperar');
  assert.deepEqual(esperas, [1850], 'espera lo que pide el proveedor + margen, una sola vez');
  assert.deepEqual(metricas.map((m) => [m.ronda, m.modelo]), [
    [1, 'openai/gpt-oss-120b'], [1, 'qwen/qwen3.8-27b'], [1, 'gemini-2.5-flash'], [2, 'openai/gpt-oss-120b'],
  ]);
});

test('[asesor-ia] rate limit con espera larga (cuota diaria) o sin presupuesto: no reintenta y devuelve la espera', async () => {
  const diario = { error: { message: 'on requests per day (RPD): Limit 1000, Used 1000. Please try again in 14m2s.' } };
  const esperas = [];
  const largo = await ejecutar([json(429, diario), json(429, diario), json(429, diario)], { esperar: async (ms) => { esperas.push(ms); } });
  assert.deepEqual(largo.resultado, { ok: false, codigo: 'rate_limit', reintentarS: 842 });
  assert.deepEqual(esperas, []);
  let reloj = 0;
  const sinTiempo = await ejecutar([json(429, LIMITE_TPM_GROQ), json(429, LIMITE_TPM_GROQ), json(429, LIMITE_TPM_GROQ)],
    { presupuestoMs: 6000, ahora: () => (reloj += 400), esperar: async (ms) => { esperas.push(ms); } });
  assert.equal(sinTiempo.resultado.codigo, 'rate_limit');
  assert.deepEqual(esperas, [], 'no espera si después no quedaría tiempo para responder');
});

test('[asesor-ia] timeout: un proveedor que no responde se aborta y se pasa al siguiente', async () => {
  const colgado = (init) => new Promise((_, rechazar) => init.signal.addEventListener('abort', () => rechazar(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  const { resultado, metricas } = await ejecutar([colgado, respuestaGroq({ role: 'assistant', content: 'a tiempo' })], { timeoutMs: 50 });
  assert.equal(resultado.ok, true);
  assert.equal(metricas[0].codigo, 'timeout');
  const sinTiempo = await ejecutar([colgado, colgado, colgado], { timeoutMs: 30 });
  assert.deepEqual(sinTiempo.resultado, { ok: false, codigo: 'timeout' });
});

test('[asesor-ia] respuesta corrupta (JSON roto, sin choices, vacía) pasa al siguiente', async () => {
  const roto = { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token'); } };
  for (const corrupta of [roto, json(200, { choices: [] }), json(200, { choices: [{ message: { role: 'assistant', content: '   ' } }] }), json(200, 'texto')]) {
    const { resultado, metricas } = await ejecutar([corrupta, respuestaGroq({ role: 'assistant', content: 'ok' })]);
    assert.equal(resultado.ok, true);
    assert.equal(metricas[0].codigo, 'respuesta_invalida');
  }
});

test('[asesor-ia] 401 de un proveedor salta todos sus modelos (misma clave) y prueba el siguiente proveedor', async () => {
  const { resultado, llamadas, metricas } = await ejecutar([json(401, { error: { message: 'Invalid API Key' } }), respuestaGemini([{ text: 'ok' }])]);
  assert.equal(resultado.ok, true);
  assert.equal(resultado.candidato.proveedor, 'gemini');
  assert.equal(llamadas.length, 2, 'no se intenta Qwen con la misma clave inválida');
  assert.equal(metricas[0].codigo, 'auth');
  const soloGroq = await ejecutar([json(401, {})], { candidatos: construirCadena(env({ GROQ_API_KEY: CLAVE_GROQ })) });
  assert.deepEqual(soloGroq.resultado, { ok: false, codigo: 'auth' });
});

test('[asesor-ia] 413 no se reintenta con otro modelo', async () => {
  const { resultado, llamadas } = await ejecutar([json(413, {})]);
  assert.deepEqual(resultado, { ok: false, codigo: 'demasiado_grande' });
  assert.equal(llamadas.length, 1);
});

test('[asesor-ia] fotos: se saltan los modelos solo-texto y van a Qwen con image_url', async () => {
  assert.equal(capacidadesDe('groq', 'openai/gpt-oss-120b').imagenes, false);
  const solicitud = { ...SOLICITUD, contents: [{ role: 'user', parts: [{ text: '¿Qué pieza es?' }, { inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } }] }] };
  const { resultado, llamadas, metricas } = await ejecutar([respuestaGroq({ role: 'assistant', content: 'Es una bujía.' })], { solicitud });
  assert.equal(resultado.candidato.modelo, 'qwen/qwen3.8-27b');
  assert.equal(metricas[0].codigo, 'imagen_no_soportada');
  assert.equal(llamadas.length, 1, 'gpt-oss ni siquiera se llama');
  const contenido = llamadas[0].cuerpo.messages.find((m) => m.role === 'user').content;
  assert.deepEqual(contenido, [{ type: 'text', text: '¿Qué pieza es?' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } }]);
  const sinVision = await ejecutar([], { solicitud, candidatos: construirCadena(env({ GROQ_API_KEY: CLAVE_GROQ, AI_FALLBACK_MODEL: '' })) });
  assert.deepEqual(sinVision.resultado, { ok: false, codigo: 'imagen_no_soportada' });
});

test('[asesor-ia] traducción: razonamiento en línea nunca se muestra y respuesta de herramienta sin llamada se rechaza', () => {
  const r = deRespuestaOpenAI({ choices: [{ message: { content: '<think>calculo...</think>Listo.' } }] }, new Set());
  assert.deepEqual(r.content.parts, [{ text: 'Listo.' }]);
  assert.throws(() => aMensajesOpenAI({ contents: [{ role: 'user', parts: [{ functionResponse: { name: 'x', response: {} } }] }] }, { imagenes: false }), ErrorProveedor);
});

test('[asesor-ia] ninguna clave de IA en el navegador ni proveedores fijos en la Edge Function', async () => {
  const { readFileSync } = await import('node:fs');
  const indice = readFileSync(new URL('../supabase/functions/asesor-ia/index.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(indice, /generativelanguage|api\.groq\.com|provider ===|proveedor ===/, 'index.ts no conoce proveedores concretos');
  assert.ok(indice.indexOf('auth.getUser()') < indice.indexOf('construirCadena('), 'la sesión se valida antes de leer la configuración');
  for (const archivo of ['../ai-agent.js', '../config-publica.js', '../index.html']) {
    const fuente = readFileSync(new URL(archivo, import.meta.url), 'utf8');
    assert.doesNotMatch(fuente, /GROQ_API_KEY|gsk_[A-Za-z0-9]{10,}|api\.groq\.com/, archivo);
  }
});

test('[asesor-ia] staging: un solo intento por solicitud, con modelo apto para fotos', () => {
  const cadena = [{ proveedor: 'groq', modelo: 'openai/gpt-oss-120b', clave: 'x' }, { proveedor: 'groq', modelo: 'qwen/qwen3.8-27b', clave: 'x' },
    { proveedor: 'gemini', modelo: 'gemini-2.5-flash', clave: 'y' }];
  const texto = { contents: [{ role: 'user', parts: [{ text: 'balatas' }] }] };
  const foto = { contents: [{ role: 'user', parts: [{ text: 'qué es' }, { inlineData: { mimeType: 'image/jpeg', data: 'AA' } }] }] };
  assert.deepEqual(candidatoUnicoPrueba(cadena, texto).map((c) => c.modelo), ['openai/gpt-oss-120b']);
  assert.deepEqual(candidatoUnicoPrueba(cadena, foto).map((c) => c.modelo), ['qwen/qwen3.8-27b']);
  assert.deepEqual(candidatoUnicoPrueba([cadena[0]], foto), [], 'sin modelo con visión no hay llamada');
  assert.deepEqual(candidatoUnicoPrueba([], texto), []);
  assert.equal(CUENTA_PRUEBA_STAGING.test('autotech-e2e-cliente-0b6b9f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b@example.com'), true);
  for (const correo of ['dueno@gmail.com', 'autotech-e2e-admin-0b6b9f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b@example.com', 'autotech-e2e-cliente-x@example.com.mx', ''])
    assert.equal(CUENTA_PRUEBA_STAGING.test(correo), false, correo);
  const fuente = readFileSync(new URL('../supabase/functions/asesor-ia/index.ts', import.meta.url), 'utf8');
  assert.match(fuente, /const ES_STAGING = \(Deno\.env\.get\('SUPABASE_URL'\) \?\? ''\)\.includes\('xoucakowjzuqaybawgoy'\);/);
  assert.match(fuente, /const MAX_LLAMADAS_STAGING = 2;/);
  assert.match(fuente, /if \(ES_STAGING\) return new Set\(\[\.\.\.configurados, \.\.\.ORIGENES_POR_DEFECTO\]\);/, 'solo staging suma los orígenes locales');
  assert.match(fuente, /\.\.\.\(ES_STAGING \? \{ esperaMaxS: 0 \} : \{\}\)/);
});

test('[asesor-ia] 429: se registran tipo y encabezados de cuota (por día y por minuto), sin datos de la cuenta', async () => {
  const cabeceras = { 'retry-after': '42', 'x-ratelimit-limit-requests': '1000', 'x-ratelimit-remaining-requests': '0',
    'x-ratelimit-reset-requests': '2h1m', 'x-ratelimit-remaining-tokens': '8000', 'x-organization': 'org_PRIVADO123' };
  const limite = json(429, { error: { type: 'requests', message: 'Rate limit reached in organization `org_PRIVADO123`' } }, cabeceras);
  const { metricas } = await ejecutar([limite, limite, limite]);
  assert.equal(metricas[0].tipo, 'requests');
  assert.deepEqual(metricas[0].encabezados, { 'retry-after': '42', 'x-ratelimit-limit-requests': '1000', 'x-ratelimit-remaining-requests': '0',
    'x-ratelimit-reset-requests': '2h1m', 'x-ratelimit-remaining-tokens': '8000' });
  assert.ok(!JSON.stringify(metricas).includes('org_'), 'ni el id ni encabezados ajenos a la cuota');
  assert.deepEqual(encabezadosLimite(undefined), {});
});

test('[asesor-ia] sondeo del modelo visual: GET /models sin generar, sin exponer la clave', async () => {
  const pedidas = [];
  const fetchFalso = async (url, init) => { pedidas.push({ url, init }); return json(200, { id: 'qwen/qwen3.8-27b' }, { 'x-ratelimit-remaining-requests': '999' }); };
  const r = await sondearModelo({ proveedor: 'groq', modelo: 'qwen/qwen3.8-27b', clave: CLAVE_GROQ }, { fetch: fetchFalso });
  assert.deepEqual(r, { estado_http: 200, disponible: true, encabezados: { 'x-ratelimit-remaining-requests': '999' } });
  assert.equal(pedidas[0].url, 'https://api.groq.com/openai/v1/models/qwen/qwen3.8-27b');
  assert.equal(pedidas[0].init.method, undefined, 'GET: no hay cuerpo ni generación');
  assert.ok(!JSON.stringify(r).includes(CLAVE_GROQ));
  const sinAcceso = await sondearModelo({ proveedor: 'groq', modelo: 'qwen/qwen3.8-27b', clave: 'x' }, { fetch: async () => json(404, {}) });
  assert.equal(sinAcceso.disponible, false);
  assert.equal(await sondearModelo({ proveedor: 'gemini', modelo: 'gemini-2.5-flash', clave: 'y' }, { fetch: fetchFalso }), null, 'Gemini no se sondea');
  const fuente = readFileSync(new URL('../supabase/functions/asesor-ia/index.ts', import.meta.url), 'utf8');
  assert.match(fuente, /if \(ES_STAGING && cuerpo\?\.sondeo === 'modelo_visual'\)/, 'el sondeo solo existe en staging');
  assert.match(fuente, /const reintentarS = !ES_STAGING && /, 'en staging el navegador no recibe espera y no reintenta');
});
