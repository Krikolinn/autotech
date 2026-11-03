// ============================================
// AUTOTECH PRO — asesor-ia / proveedores.js
// Adaptadores de proveedores de IA intercambiables + cadena de respaldo.
// ============================================
// JavaScript puro (sin Deno.* ni globals): index.ts lo usa en la Edge Function y
// tests/asesor-ia-proveedores.test.mjs lo prueba en Node con fetch simulado.
//
// Contrato con el navegador (no cambia): formato generateContent de Gemini.
//   solicitud: { contents: [{ role: 'user'|'model', parts }], systemInstruction?, tools? }
//   respuesta: { content: { role: 'model', parts }, finishReason }
// Cada adaptador traduce ese formato al de su API. Añadir un proveedor = añadir una
// entrada en ADAPTADORES; ejecutarConRespaldo no conoce a ninguno por nombre.
//
// Las llamadas al modelo NO tienen efectos secundarios (las herramientas se ejecutan
// en el navegador después de la respuesta), así que pasar al siguiente candidato
// tras un fallo nunca repite una acción del usuario.
// ============================================

/** Tipos de fallo normalizados. `siguiente` indica si tiene sentido probar otro candidato. */
export const FALLOS = Object.freeze({
  auth: { siguiente: true, saltarProveedor: true },          // clave inválida o sin permiso
  rate_limit: { siguiente: true },                           // 429 / capacidad agotada
  timeout: { siguiente: true },
  caido: { siguiente: true },                                // 5xx o red
  modelo_no_disponible: { siguiente: true },                 // 404 / modelo retirado
  respuesta_invalida: { siguiente: true },                   // JSON roto o sin contenido
  tool_call_invalido: { siguiente: true },                   // herramienta inexistente o argumentos no JSON
  solicitud_rechazada: { siguiente: true },                  // 400/422 del proveedor (p. ej. esquema que no acepta)
  imagen_no_soportada: { siguiente: true },                  // el modelo no acepta imágenes
  demasiado_grande: { siguiente: false },                    // 413: otro modelo tampoco la aceptará
});

export class ErrorProveedor extends Error {
  /**
   * @param {keyof typeof FALLOS} codigo
   * @param {{ estado?: number|null, detalle?: string }} [extra]
   */
  constructor(codigo, { estado = null, detalle = '' } = {}) {
    super(`${codigo}${detalle ? `: ${detalle}` : ''}`);
    this.name = 'ErrorProveedor';
    this.codigo = codigo;
    this.estado = estado;
  }
}

/**
 * Capacidades conocidas por modelo (verificadas en la documentación de Groq, 2026-11-03).
 * Un modelo no listado se trata como solo texto y sin llamadas paralelas.
 */
export const CAPACIDADES_MODELO = Object.freeze({
  'openai/gpt-oss-120b': { imagenes: false, paralelas: false },
  'openai/gpt-oss-20b': { imagenes: false, paralelas: false },
  'qwen/qwen3.8-27b': { imagenes: true, paralelas: true },
});
const CAPACIDADES_POR_DEFECTO = Object.freeze({ imagenes: false, paralelas: false });

export function capacidadesDe(proveedor, modelo) {
  if (CAPACIDADES_MODELO[modelo]) return CAPACIDADES_MODELO[modelo];
  return ADAPTADORES[proveedor]?.capacidadesPorDefecto ?? CAPACIDADES_POR_DEFECTO;
}

// ── Utilidades ──

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Fallo normalizado a partir de una respuesta HTTP de error. */
function falloHttp(estado, cuerpo) {
  const codigo = String(cuerpo?.error?.code ?? '');
  if (estado === 401 || estado === 403) return new ErrorProveedor('auth', { estado });
  if (estado === 404) return new ErrorProveedor('modelo_no_disponible', { estado });
  if (estado === 413) return new ErrorProveedor('demasiado_grande', { estado });
  if (estado === 429 || estado === 498) return new ErrorProveedor('rate_limit', { estado });
  if (codigo === 'tool_use_failed') return new ErrorProveedor('tool_call_invalido', { estado, detalle: 'tool_use_failed' });
  if (codigo === 'model_not_found' || codigo === 'model_decommissioned') return new ErrorProveedor('modelo_no_disponible', { estado });
  if (estado === 400 || estado === 422) return new ErrorProveedor('solicitud_rechazada', { estado, detalle: codigo });
  return new ErrorProveedor('caido', { estado });
}

/** fetch con tope de tiempo; errores de red y de tiempo se normalizan. */
async function pedir(fetchFn, url, init, timeoutMs) {
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), timeoutMs);
  let respuesta;
  try {
    respuesta = await fetchFn(url, { ...init, signal: controlador.signal });
  } catch (err) {
    if (controlador.signal.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
      throw new ErrorProveedor('timeout');
    }
    throw new ErrorProveedor('caido', { detalle: 'red' });
  } finally {
    clearTimeout(temporizador);
  }
  let cuerpo = null;
  try {
    cuerpo = await respuesta.json();
  } catch {
    if (!respuesta.ok) throw falloHttp(respuesta.status, null);
    throw new ErrorProveedor('respuesta_invalida', { estado: respuesta.status, detalle: 'json' });
  }
  if (!respuesta.ok) throw falloHttp(respuesta.status, cuerpo);
  return cuerpo;
}

const textoDeParts = (parts) => (Array.isArray(parts) ? parts : [])
  .filter((p) => typeof p?.text === 'string' && !p.thought).map((p) => p.text).join('');

/** ¿La solicitud trae imágenes (inlineData)? */
export function tieneImagenes(solicitud) {
  return (solicitud.contents ?? []).some((t) => (t.parts ?? []).some((p) => p?.inlineData));
}

/** Nombres de herramientas declaradas, para rechazar llamadas a herramientas inexistentes. */
function nombresHerramientas(solicitud) {
  return new Set((solicitud.tools ?? []).flatMap((t) => (t.functionDeclarations ?? []).map((f) => f.name)));
}

/** Valida y normaliza una llamada a herramienta propuesta por cualquier modelo. */
function llamadaValida(nombre, args, declaradas) {
  if (typeof nombre !== 'string' || !declaradas.has(nombre)) {
    throw new ErrorProveedor('tool_call_invalido', { detalle: 'herramienta desconocida' });
  }
  if (!esObjeto(args)) throw new ErrorProveedor('tool_call_invalido', { detalle: 'argumentos no son objeto' });
  return { functionCall: { name: nombre, args } };
}

// ── Esquemas: Gemini (OBJECT, STRING…) → JSON Schema (object, string…) ──

export function esquemaJson(esquema) {
  if (Array.isArray(esquema)) return esquema.map(esquemaJson);
  if (!esObjeto(esquema)) return esquema;
  const salida = {};
  for (const [clave, valor] of Object.entries(esquema)) {
    if (clave === 'nullable') continue;
    if (clave === 'type' && typeof valor === 'string') salida.type = valor.toLowerCase();
    else if (clave === 'properties' && esObjeto(valor)) {
      salida.properties = Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, esquemaJson(v)]));
    } else if (clave === 'items') salida.items = esquemaJson(valor);
    else salida[clave] = valor;
  }
  return salida;
}

// ── Adaptador compatible con OpenAI (Groq) ──

/**
 * Traduce el historial de Gemini a mensajes de chat completions. Las llamadas de un
 * turno del modelo reciben ids `call_{turno}_{i}`; las respuestas del turno siguiente
 * se emparejan por orden (así las genera ejecutarCicloAgente). Groq rechaza
 * `messages[].name`, por eso los mensajes `tool` solo llevan `tool_call_id`.
 */
export function aMensajesOpenAI(solicitud, { imagenes }) {
  const mensajes = [];
  const sistema = textoDeParts(solicitud.systemInstruction?.parts);
  if (sistema) mensajes.push({ role: 'system', content: sistema });
  let idsPendientes = [];
  (solicitud.contents ?? []).forEach((turno, t) => {
    const parts = Array.isArray(turno.parts) ? turno.parts : [];
    if (turno.role === 'model') {
      const llamadas = parts.filter((p) => p?.functionCall).map((p, i) => ({
        id: `call_${t}_${i}`,
        type: 'function',
        function: { name: String(p.functionCall.name ?? ''), arguments: JSON.stringify(p.functionCall.args ?? {}) },
      }));
      idsPendientes = llamadas.map((l) => l.id);
      const mensaje = { role: 'assistant', content: textoDeParts(parts) || null };
      if (llamadas.length > 0) mensaje.tool_calls = llamadas;
      mensajes.push(mensaje);
      return;
    }
    const respuestas = parts.filter((p) => p?.functionResponse);
    if (respuestas.length > idsPendientes.length) throw new ErrorProveedor('solicitud_rechazada', { detalle: 'respuesta de herramienta sin llamada' });
    respuestas.forEach((p, i) => mensajes.push({
      role: 'tool',
      tool_call_id: idsPendientes[i],
      content: JSON.stringify(p.functionResponse.response ?? null),
    }));
    idsPendientes = [];
    const contenido = [];
    for (const p of parts) {
      if (typeof p?.text === 'string' && p.text) contenido.push({ type: 'text', text: p.text });
      else if (p?.inlineData) {
        if (!imagenes) throw new ErrorProveedor('imagen_no_soportada');
        contenido.push({ type: 'image_url', image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` } });
      }
    }
    if (contenido.length > 0) {
      mensajes.push({ role: 'user', content: contenido.every((c) => c.type === 'text') ? contenido.map((c) => c.text).join('\n') : contenido });
    }
  });
  return mensajes;
}

/** Respuesta de chat completions → turno del modelo en formato Gemini. */
export function deRespuestaOpenAI(cuerpo, declaradas) {
  const eleccion = cuerpo?.choices?.[0];
  const mensaje = eleccion?.message;
  if (!esObjeto(mensaje)) throw new ErrorProveedor('respuesta_invalida', { detalle: 'sin message' });
  const parts = [];
  if (typeof mensaje.content === 'string') {
    // Por si un modelo de razonamiento devuelve el pensamiento en línea: nunca se muestra.
    const texto = mensaje.content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (texto) parts.push({ text: texto });
  }
  for (const llamada of Array.isArray(mensaje.tool_calls) ? mensaje.tool_calls : []) {
    if (llamada?.type !== 'function' || !esObjeto(llamada.function)) throw new ErrorProveedor('tool_call_invalido', { detalle: 'tipo' });
    let args;
    try {
      args = JSON.parse(llamada.function.arguments || '{}');
    } catch {
      throw new ErrorProveedor('tool_call_invalido', { detalle: 'argumentos no JSON' });
    }
    parts.push(llamadaValida(llamada.function.name, args, declaradas));
  }
  if (parts.length === 0) throw new ErrorProveedor('respuesta_invalida', { detalle: 'vacía' });
  return {
    content: { role: 'model', parts },
    finishReason: eleccion.finish_reason === 'length' ? 'MAX_TOKENS' : 'STOP',
    uso: { entrada: cuerpo.usage?.prompt_tokens ?? null, salida: cuerpo.usage?.completion_tokens ?? null },
  };
}

/** Parámetros por familia de modelo (razonamiento), como datos y no como ramas. */
const PERFILES_OPENAI = [
  // gpt-oss: el razonamiento no se usa en la respuesta; se pide bajo y se excluye.
  { prefijo: 'openai/gpt-oss', parametros: (cfg) => ({ include_reasoning: false, reasoning_effort: cfg.esfuerzoRazonamiento }) },
  // Qwen 3.x: modo instrucción (sin pensamiento); con herramientas Groq exige parsed u hidden.
  { prefijo: 'qwen/qwen3', parametros: () => ({ reasoning_format: 'hidden', reasoning_effort: 'none' }) },
];

function adaptadorOpenAICompatible({ nombre, urlBase }) {
  return {
    nombre,
    capacidadesPorDefecto: CAPACIDADES_POR_DEFECTO,
    async generar(solicitud, { modelo, clave, fetch: fetchFn, timeoutMs, maxTokens, esfuerzoRazonamiento }) {
      const capacidades = capacidadesDe(nombre, modelo);
      const herramientas = (solicitud.tools ?? []).flatMap((t) => (t.functionDeclarations ?? []).map((f) => ({
        type: 'function',
        function: { name: f.name, description: f.description ?? '', parameters: esquemaJson(f.parameters ?? { type: 'OBJECT', properties: {} }) },
      })));
      const perfil = PERFILES_OPENAI.find((p) => modelo.startsWith(p.prefijo));
      const cuerpo = {
        model: modelo,
        messages: aMensajesOpenAI(solicitud, capacidades),
        temperature: 0.3,
        max_completion_tokens: maxTokens,
        ...(herramientas.length > 0 ? { tools: herramientas, tool_choice: 'auto' } : {}),
        ...(perfil ? perfil.parametros({ esfuerzoRazonamiento }) : {}),
      };
      const json = await pedir(fetchFn, `${urlBase}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${clave}` },
        body: JSON.stringify(cuerpo),
      }, timeoutMs);
      return deRespuestaOpenAI(json, nombresHerramientas(solicitud));
    },
  };
}

// ── Adaptador Gemini (respaldo opcional) ──

const adaptadorGemini = {
  nombre: 'gemini',
  capacidadesPorDefecto: Object.freeze({ imagenes: true, paralelas: true }),
  async generar(solicitud, { modelo, clave, fetch: fetchFn, timeoutMs, maxTokens }) {
    const cuerpo = {
      contents: solicitud.contents,
      generationConfig: { temperature: 0.3, maxOutputTokens: maxTokens },
      ...(solicitud.systemInstruction ? { systemInstruction: solicitud.systemInstruction } : {}),
      ...(Array.isArray(solicitud.tools) ? { tools: solicitud.tools } : {}),
    };
    const json = await pedir(fetchFn,
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave }, body: JSON.stringify(cuerpo) },
      timeoutMs);
    const candidato = json?.candidates?.[0];
    const parts = Array.isArray(candidato?.content?.parts) ? candidato.content.parts : null;
    if (!parts || parts.length === 0) throw new ErrorProveedor('respuesta_invalida', { detalle: json?.promptFeedback?.blockReason ?? 'sin contenido' });
    const declaradas = nombresHerramientas(solicitud);
    const validadas = parts.map((p) => (p?.functionCall ? llamadaValida(p.functionCall.name, p.functionCall.args ?? {}, declaradas) : p));
    return {
      content: { role: 'model', parts: validadas },
      finishReason: candidato.finishReason ?? null,
      uso: { entrada: json.usageMetadata?.promptTokenCount ?? null, salida: json.usageMetadata?.candidatesTokenCount ?? null },
    };
  },
};

/** Registro de proveedores: nombre → adaptador y secret que necesita. */
export const ADAPTADORES = Object.freeze({
  groq: { ...adaptadorOpenAICompatible({ nombre: 'groq', urlBase: 'https://api.groq.com/openai/v1' }), secreto: 'GROQ_API_KEY' },
  gemini: { ...adaptadorGemini, secreto: 'GEMINI_API_KEY' },
});

const MODELO_GEMINI_POR_DEFECTO = 'gemini-2.5-flash';

/**
 * Cadena de candidatos a partir de variables de entorno:
 *   AI_PROVIDER (groq), AI_PRIMARY_MODEL (openai/gpt-oss-120b), AI_FALLBACK_MODEL (qwen/qwen3.8-27b),
 *   GEMINI_API_KEY opcional → Gemini al final como último respaldo (GEMINI_MODEL).
 * Los candidatos sin su secret se omiten. Nunca devuelve claves fuera del objeto candidato.
 * @param {(nombre: string) => string | undefined} leerEnv
 * @returns {Array<{ proveedor: string, modelo: string, clave: string }>}
 */
export function construirCadena(leerEnv) {
  const proveedor = (leerEnv('AI_PROVIDER') || 'groq').trim().toLowerCase();
  const candidatos = [];
  const agregar = (prov, modelo) => {
    const adaptador = ADAPTADORES[prov];
    const clave = adaptador ? (leerEnv(adaptador.secreto) || '').trim() : '';
    if (!adaptador || !modelo || !clave) return;
    if (candidatos.some((c) => c.proveedor === prov && c.modelo === modelo)) return;
    candidatos.push({ proveedor: prov, modelo, clave });
  };
  const primario = (leerEnv('AI_PRIMARY_MODEL') || (proveedor === 'gemini' ? (leerEnv('GEMINI_MODEL') || MODELO_GEMINI_POR_DEFECTO) : 'openai/gpt-oss-120b')).trim();
  const respaldo = (leerEnv('AI_FALLBACK_MODEL') ?? (proveedor === 'groq' ? 'qwen/qwen3.8-27b' : '')).trim();
  agregar(proveedor, primario);
  agregar(proveedor, respaldo);
  agregar('gemini', (leerEnv('GEMINI_MODEL') || MODELO_GEMINI_POR_DEFECTO).trim());
  return candidatos;
}

/**
 * Prueba los candidatos en orden hasta que uno responda.
 * - Si la solicitud trae imágenes, salta los modelos que no las aceptan.
 * - Tras un fallo `auth`, no vuelve a usar ese proveedor (misma clave).
 * - Respeta un presupuesto total de tiempo.
 * - Registra una métrica por intento: proveedor, modelo, latencia, éxito, código y tokens.
 *   Nunca registra el contenido ni la clave.
 * @returns {Promise<{ ok: true, respuesta: object, candidato: object } | { ok: false, codigo: string }>}
 */
export async function ejecutarConRespaldo(solicitud, {
  candidatos, fetch: fetchFn, ahora = () => Date.now(), registrar = () => {},
  timeoutMs = 20000, presupuestoMs = 45000, maxTokens = 1024, esfuerzoRazonamiento = 'low',
}) {
  if (candidatos.length === 0) return { ok: false, codigo: 'sin_proveedor' };
  const inicio = ahora();
  const conImagenes = tieneImagenes(solicitud);
  const proveedoresSinAcceso = new Set();
  let ultimoCodigo = 'sin_proveedor';
  for (const [intento, candidato] of candidatos.entries()) {
    const base = { evento: 'asesor_ia.intento', intento: intento + 1, proveedor: candidato.proveedor, modelo: candidato.modelo };
    if (proveedoresSinAcceso.has(candidato.proveedor)) continue;
    if (conImagenes && !capacidadesDe(candidato.proveedor, candidato.modelo).imagenes) {
      registrar({ ...base, ok: false, codigo: 'imagen_no_soportada', latencia_ms: 0 });
      ultimoCodigo = 'imagen_no_soportada';
      continue;
    }
    const restante = presupuestoMs - (ahora() - inicio);
    if (restante <= 1000) { ultimoCodigo = 'timeout'; break; }
    const t0 = ahora();
    try {
      const respuesta = await ADAPTADORES[candidato.proveedor].generar(solicitud, {
        modelo: candidato.modelo, clave: candidato.clave, fetch: fetchFn,
        timeoutMs: Math.min(timeoutMs, restante), maxTokens, esfuerzoRazonamiento,
      });
      registrar({ ...base, ok: true, codigo: null, latencia_ms: ahora() - t0, tokens_entrada: respuesta.uso?.entrada ?? null, tokens_salida: respuesta.uso?.salida ?? null });
      return { ok: true, respuesta, candidato: { proveedor: candidato.proveedor, modelo: candidato.modelo } };
    } catch (err) {
      const fallo = err instanceof ErrorProveedor ? err : new ErrorProveedor('respuesta_invalida', { detalle: 'excepción' });
      registrar({ ...base, ok: false, codigo: fallo.codigo, estado_http: fallo.estado, latencia_ms: ahora() - t0 });
      ultimoCodigo = fallo.codigo;
      if (FALLOS[fallo.codigo]?.saltarProveedor) proveedoresSinAcceso.add(candidato.proveedor);
      if (!FALLOS[fallo.codigo]?.siguiente) break;
    }
  }
  return { ok: false, codigo: ultimoCodigo };
}
